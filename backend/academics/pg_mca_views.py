"""
PG MCA HOD Department Basket & Faculty Subject Allocation APIs (/api/pg/mca/*).
Strictly isolated to active PG MCA departments; does not alter MBA, MSW, MCom, or UG logic.
"""
from datetime import timedelta
import re
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import CustomUser
from common.utils import (
    get_active_hod_department,
    get_admin_enabled_semesters_for_class,
    resolve_principal_scoped_department,
)
from faculty.models import ClassTeacherAssignment, TeacherAssignment, TeacherProfile
from faculty.views.utils import resolve_safe_hod_department
from students.models import StudentAcademicEnrollment, StudentMaster, StudentSubjectEnrollment

from .models import (
    AcademicClass,
    AcademicLevel,
    AcademicYear,
    Course,
    CourseBasket,
    CourseBasketItem,
    Department,
    McaSchemeConfig,
    McaStudentEnrollment,
    Subject,
    is_mca_pg_department,
)

MCA_PAPER_CATEGORY_MAP = {
    "CORE": CourseBasketItem.PaperType.CORE,
    "PRACTICAL": CourseBasketItem.PaperType.CORE,
    "LAB": CourseBasketItem.PaperType.CORE,
    "ELECTIVE": CourseBasketItem.PaperType.ELECTIVE,
    "PROJECT": CourseBasketItem.PaperType.CORE,
    "SEMINAR": CourseBasketItem.PaperType.CORE,
}


def _find_requested_department(request):
    raw_dept = (
        request.query_params.get("department_id")
        or request.data.get("department_id")
        or request.headers.get("X-Department-Id")
    )
    if raw_dept is None or str(raw_dept).strip() == "":
        return None
    if not str(raw_dept).strip().isdigit():
        raise ValidationError({"detail": "department_id must be a valid integer ID."})
    dept = Department.objects.filter(id=int(str(raw_dept).strip()), is_active=True).first()
    if not dept:
        raise NotFound("Requested department not found.")
    return dept


def _resolve_hod_mca_dept(user, request=None):
    """
    Resolves the active PG MCA department among all departments managed by this HOD user.
    Supports a single PG HOD managing both MBA and MCA without cross-contamination.
    """
    from common.utils import get_hod_managed_departments
    managed = get_hod_managed_departments(user, raise_exception=False, ignore_scoped_header=True)
    mca_dept = next((d for d in managed if is_mca_pg_department(d)), None)
    if mca_dept:
        return mca_dept
    fallback = resolve_safe_hod_department(user, request=request) or get_active_hod_department(user, raise_exception=False, request=request)
    return fallback if (fallback and is_mca_pg_department(fallback)) else None


def _resolve_mca_dept_for_management(request, write=False):
    """
    Strictly resolves active PG MCA department for HOD, Admin, or read-only Principal.
    Non-MCA or unauthorized roles receive HTTP 403.
    """
    user = request.user
    if not user or not user.is_authenticated:
        raise PermissionDenied("Authentication required.")

    role = str(getattr(user, "role", "") or "").upper()
    explicit_dept = _find_requested_department(request)

    if role == CustomUser.Role.HOD:
        if getattr(user, "account_status", None) != CustomUser.AccountStatus.ACTIVE:
            raise PermissionDenied("Your HOD account is not active.")
        dept = _resolve_hod_mca_dept(user, request=request)
        if not dept or not is_mca_pg_department(dept):
            raise PermissionDenied("Access restricted strictly to PG MCA department HOD.")
        if explicit_dept and explicit_dept.id != dept.id:
            raise PermissionDenied("You cannot access or modify another department's MCA scheme.")
        return dept, False

    if role == CustomUser.Role.PRINCIPAL and not getattr(user, "is_superuser", False):
        if write:
            raise PermissionDenied("Principals have strictly view-only oversight and cannot modify MCA baskets.")
        scoped = explicit_dept or resolve_principal_scoped_department(user, request=request)
        if scoped:
            if not is_mca_pg_department(scoped):
                raise PermissionDenied("MCA scheme configuration is restricted to the PG MCA department.")
            return scoped, True
        mca_depts = [
            d for d in Department.objects.filter(is_active=True, academic_level=AcademicLevel.PG)
            if is_mca_pg_department(d)
        ]
        if not mca_depts:
            raise PermissionDenied("No active PG MCA department is configured.")
        return mca_depts[0], True

    if role == CustomUser.Role.ADMIN or getattr(user, "is_superuser", False) or getattr(user, "is_staff", False):
        if explicit_dept:
            if not is_mca_pg_department(explicit_dept):
                raise PermissionDenied("MCA scheme configuration is restricted to the PG MCA department.")
            return explicit_dept, False
        mca_depts = [
            d for d in Department.objects.filter(is_active=True, academic_level=AcademicLevel.PG)
            if is_mca_pg_department(d)
        ]
        if not mca_depts:
            raise PermissionDenied("No active PG MCA department is configured.")
        return mca_depts[0], False

    raise PermissionDenied("Only authorized PG MCA HOD or Administrators can access MCA course schemes.")


def _resolve_batch_pg(batch_param):
    if batch_param is None or str(batch_param).strip() == "":
        return None
    raw = str(batch_param).strip()
    if raw.isdigit():
        ay = AcademicYear.objects.filter(
            id=int(raw),
            academic_level=AcademicLevel.PG,
            is_archived=False,
        ).first()
    else:
        stripped = re.sub(r"\s*\((?:PG|UG|Current|Archived)\)", "", raw, flags=re.IGNORECASE).strip()
        clean_dash = stripped.replace("–", "-").replace("—", "-")
        variants = {raw, stripped, clean_dash}
        parts = clean_dash.split("-")
        if len(parts) == 2:
            y1, y2 = parts[0].strip(), parts[1].strip()
            if len(y2) == 4 and len(y1) == 4 and y2.startswith(y1[:2]):
                variants.add(f"{y1}-{y2[2:]}")
            elif len(y2) == 2 and len(y1) == 4:
                variants.add(f"{y1}-{y1[:2]}{y2}")
        q_match = Q()
        for v in variants:
            if v:
                q_match |= Q(name__iexact=v)
        ay = (
            AcademicYear.objects.filter(
                q_match,
                academic_level=AcademicLevel.PG,
                is_archived=False,
            )
            .order_by("-is_current", "-start_date", "-id")
            .first()
        )
    if not ay:
        raise NotFound({
            "code": "BATCH_NOT_FOUND",
            "field": "batch",
            "detail": "Requested PG academic year/batch was not found.",
        })
    return ay


def _parse_pg_semester(sem_param, required=False):
    if sem_param is None or str(sem_param).strip() == "":
        if required:
            raise ValidationError({
                "code": "INVALID_SEMESTER",
                "field": "semester",
                "detail": "semester is required (1 to 4).",
            })
        return None
    raw = str(sem_param).strip()
    if not raw.isdigit():
        raise ValidationError({
            "code": "INVALID_SEMESTER",
            "field": "semester",
            "detail": "semester must be an integer between 1 and 4.",
        })
    sem_val = int(raw)
    if sem_val < 1 or sem_val > 4:
        raise ValidationError({
            "code": "INVALID_SEMESTER",
            "field": "semester",
            "detail": "PG MCA semester must be between 1 and 4.",
        })
    return sem_val


def _find_mca_pool_subjects_qs(dept, ay=None, sem=None):
    """
    Loads active MCA pool subjects strictly scoped to the selected PG MCA batch & semester
    so switching semesters never leaks subjects from another semester or batch.
    """
    qs = Subject.objects.filter(
        Q(course__department=dept)
        | Q(basket_items__course_basket__academic_class__course__department=dept),
        is_active=True,
    )
    if sem is not None:
        basket_q = Q(
            basket_items__course_basket__academic_class__course__department=dept,
            basket_items__course_basket__semester_number=sem,
            basket_items__course_basket__is_active=True,
            basket_items__is_active=True,
        )
        if ay is not None:
            basket_q &= Q(basket_items__course_basket__academic_class__academic_year=ay)
        qs = qs.filter(Q(course__department=dept, semester_number=sem) | basket_q)
    elif ay is not None:
        qs = qs.filter(
            Q(course__department=dept)
            | Q(
                basket_items__course_basket__academic_class__course__department=dept,
                basket_items__course_basket__academic_class__academic_year=ay,
                basket_items__course_basket__is_active=True,
                basket_items__is_active=True,
            )
        )
    return qs.distinct().order_by("semester_number", "code")


def _serialize_mca_subject(sub, paper_types_map=None):
    pt_map = paper_types_map if isinstance(paper_types_map, dict) else {}
    default_cat = (
        "PRACTICAL"
        if getattr(sub, "subject_type", "") == Subject.SubjectType.PRACTICAL
        else "PROJECT"
        if getattr(sub, "subject_type", "") == Subject.SubjectType.PROJECT
        else "SEMINAR"
        if getattr(sub, "subject_type", "") == Subject.SubjectType.SEMINAR
        else "CORE"
    )
    cat = str(pt_map.get(str(sub.id)) or default_cat).upper()
    return {
        "id": sub.id,
        "subject_id": sub.id,
        "code": sub.code,
        "name": sub.name,
        "credits": sub.credits,
        "subject_type": sub.subject_type,
        "paper_category": cat,
        "semester_number": sub.semester_number,
        "course_id": sub.course_id,
    }


def _serialize_mca_scheme(scheme):
    pt_map = scheme.paper_types if isinstance(scheme.paper_types, dict) else {}
    subs = [s for s in scheme.subjects.all() if s.is_active]
    return {
        "id": scheme.id,
        "department_id": scheme.department_id,
        "department_code": scheme.department.code,
        "department_name": scheme.department.name,
        "academic_level": AcademicLevel.PG,
        "evaluation_scope": "PG_MCA",
        "academic_year_id": scheme.academic_year_id,
        "batch_id": scheme.academic_year_id,
        "batch_name": scheme.academic_year.name,
        "semester": scheme.semester,
        "curriculum_scheme": scheme.curriculum_scheme or "2024 scheme",
        "subject_count": len(subs),
        "subject_ids": [s.id for s in subs],
        "paper_types": pt_map,
        "subjects": [_serialize_mca_subject(s, pt_map) for s in subs],
        "is_active": scheme.is_active,
        "created_at": scheme.created_at,
        "updated_at": scheme.updated_at,
    }


def _resolve_mca_cohort_class_and_basket(dept, ay, sem_num, create_if_missing=False):
    yr_num = 1 if sem_num <= 2 else 2
    course = Course.objects.filter(department=dept, is_active=True).order_by("id").first()
    if not course and create_if_missing:
        course = Course.objects.create(
            department=dept,
            academic_level=AcademicLevel.PG,
            code=dept.code or "MCA",
            name=dept.name or "MCA PG",
            total_semesters=4,
            is_active=True,
        )
    if not course:
        return None, None

    ac = AcademicClass.objects.filter(
        course=course,
        academic_year=ay,
        year_number=yr_num,
        is_active=True,
    ).first()
    if not ac and create_if_missing:
        ac = AcademicClass.objects.create(
            academic_year=ay,
            course=course,
            year_number=yr_num,
            academic_level=AcademicLevel.PG,
            active_semester=sem_num,
            active_semesters=[sem_num],
            is_active=True,
        )
    if not ac:
        return None, None

    basket = CourseBasket.objects.filter(
        academic_class=ac,
        semester_number=sem_num,
        is_active=True,
    ).order_by("id").first()
    if not basket and create_if_missing:
        now = timezone.now()
        basket = CourseBasket.objects.create(
            academic_class=ac,
            semester_number=sem_num,
            name=f"Semester {sem_num} basket - MCA",
            registration_start=now,
            registration_end=now + timedelta(days=365),
            is_active=True,
        )
    return ac, basket


def _sync_mca_student_enrollment_to_basket(*, student, dept, scheme, mca_enrollment, ac=None, basket=None):
    """
    Materializes active StudentAcademicEnrollment on target cohort AcademicClass (`ac`)
    and syncs CourseBasketItem + StudentSubjectEnrollment rows for every selected PG MCA course.
    Keeps Subject Teacher workspace, Attendance rosters (including shared Mix faculty),
    HOD views, and Principal views 100% synchronized without altering legacy UG flows.
    """
    if not student or not scheme:
        return
    if ac is None or basket is None:
        ac, basket = _resolve_mca_cohort_class_and_basket(
            dept, scheme.academic_year, scheme.semester, create_if_missing=True
        )
    if not ac or not basket:
        return

    base_enr = (
        StudentAcademicEnrollment.objects.filter(
            student=student,
            academic_class__course__department=dept,
            academic_class__academic_year=scheme.academic_year,
            status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
        )
        .order_by("-academic_class__year_number", "-id")
        .first()
    )
    ac_enr = StudentAcademicEnrollment.objects.filter(
        student=student,
        academic_class=ac,
    ).first()
    if ac_enr:
        if ac_enr.status not in [StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"]:
            ac_enr.status = StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
            ac_enr.save(update_fields=["status"])
    elif base_enr:
        ac_enr = StudentAcademicEnrollment.objects.create(
            student=student,
            academic_class=ac,
            roll_number=base_enr.roll_number or "",
            status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
        )
    else:
        return

    pt = scheme.paper_types if isinstance(scheme.paper_types, dict) else {}
    selected_subs = list(mca_enrollment.selected_subjects.filter(is_active=True)) if mca_enrollment else []
    target_enrs = [ac_enr]
    if base_enr and base_enr.id != ac_enr.id:
        target_enrs.append(base_enr)

    keep_item_ids = []
    for sub in selected_subs:
        raw_cat = pt.get(str(sub.id))
        cat = str(raw_cat.get("category") if isinstance(raw_cat, dict) else (raw_cat or "CORE")).upper()
        p_type = MCA_PAPER_CATEGORY_MAP.get(cat, CourseBasketItem.PaperType.CORE)
        cbi, _ = CourseBasketItem.objects.get_or_create(
            course_basket=basket,
            subject=sub,
            defaults={"paper_type": p_type, "is_active": True},
        )
        if not cbi.is_active:
            cbi.is_active = True
            cbi.save(update_fields=["is_active", "updated_at"])
        keep_item_ids.append(cbi.id)
        for target_enr in target_enrs:
            StudentSubjectEnrollment.objects.update_or_create(
                student_academic_enrollment=target_enr,
                course_basket_item=cbi,
                defaults={"status": StudentSubjectEnrollment.Status.REGISTERED, "dropped_at": None},
            )

    for target_enr in target_enrs:
        StudentSubjectEnrollment.objects.filter(
            student_academic_enrollment=target_enr,
            course_basket_item__course_basket=basket,
            status=StudentSubjectEnrollment.Status.REGISTERED,
        ).exclude(course_basket_item_id__in=keep_item_ids).update(
            status=StudentSubjectEnrollment.Status.WITHDRAWN
        )


def _get_mca_enabled_semesters_for_batch(dept, ay):
    if not ay:
        return [1, 2, 3, 4]
    acs = list(
        AcademicClass.objects.filter(
            course__department=dept,
            academic_year=ay,
            is_active=True,
        )
    )
    if not acs:
        return [1, 2, 3, 4]
    enabled = set()
    for ac in acs:
        sems = get_admin_enabled_semesters_for_class(ac, role_key="HOD")
        for s in sems:
            if 1 <= int(s) <= 4:
                enabled.add(int(s))
    return sorted(enabled) if enabled else [1, 2, 3, 4]


def _get_teacher_display_name(tp):
    if not tp:
        return ""
    u = getattr(tp, "user", None)
    if u:
        return (u.get_full_name() or u.username or "").strip()
    return f"Faculty #{tp.id}"


class McaSchemeListCreateView(APIView):
    """
    GET  /api/pg/mca/schemes/?batch=<batch>&semester=<sem>
    POST /api/pg/mca/schemes/
    Strictly isolated to PG MCA HOD, Admin, or read-only Principal.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        dept, is_read_only = _resolve_mca_dept_for_management(request, write=False)
        ay = _resolve_batch_pg(request.query_params.get("batch") or request.query_params.get("academic_year"))
        sem = _parse_pg_semester(request.query_params.get("semester"), required=False)

        batches_qs = AcademicYear.objects.filter(
            academic_level=AcademicLevel.PG,
            is_archived=False,
        ).order_by("-start_date", "-id")
        available_batches = [
            {
                "id": b.id,
                "name": b.name,
                "semester_count": min(int(b.semester_count or 4), 4),
                "is_current": b.is_current,
            }
            for b in batches_qs
        ]

        active_ay = ay
        if active_ay is None and available_batches:
            active_ay = batches_qs.first()

        schemes_qs = (
            McaSchemeConfig.objects.filter(department=dept, is_active=True)
            .select_related("department", "academic_year")
            .prefetch_related("subjects")
            .order_by("-academic_year__start_date", "semester", "id")
        )
        if active_ay:
            schemes_qs = schemes_qs.filter(academic_year=active_ay)
        if sem is not None:
            schemes_qs = schemes_qs.filter(semester=sem)

        schemes = [_serialize_mca_scheme(s) for s in schemes_qs]
        enabled_semesters = _get_mca_enabled_semesters_for_batch(dept, active_ay)

        available_subjects_qs = _find_mca_pool_subjects_qs(dept, ay=active_ay, sem=sem)
        available_subjects = [_serialize_mca_subject(s) for s in available_subjects_qs]

        return Response({
            "department": {
                "id": dept.id,
                "code": dept.code,
                "name": dept.name,
                "academic_level": AcademicLevel.PG,
            },
            "evaluation_scope": "PG_MCA",
            "read_only": is_read_only,
            "schemes": schemes,
            "scheme": schemes[0] if (active_ay is not None and sem is not None and schemes) else None,
            "available_batches": available_batches,
            "available_semesters": [1, 2, 3, 4],
            "enabled_semesters": enabled_semesters,
            "available_subjects": available_subjects,
        }, status=status.HTTP_200_OK)

    def post(self, request):
        dept, _ = _resolve_mca_dept_for_management(request, write=True)
        batch_val = request.data.get("batch") or request.data.get("academic_year_id") or request.data.get("academic_year")
        if not batch_val:
            return Response({"detail": "batch (or academic_year_id) is required."}, status=status.HTTP_400_BAD_REQUEST)
        ay = _resolve_batch_pg(batch_val)
        sem = _parse_pg_semester(request.data.get("semester"), required=True)

        raw_ids = request.data.get("subject_ids")
        if raw_ids is None:
            raw_ids = request.data.get("core_subject_ids", [])
        if not isinstance(raw_ids, list):
            return Response(
                {
                    "code": "INVALID_SUBJECT_ID",
                    "field": "subject_ids",
                    "detail": "subject_ids must be a list of positive integer Subject IDs.",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        clean_ids = []
        bad_raw = []
        for raw_val in raw_ids:
            if isinstance(raw_val, bool):
                bad_raw.append(raw_val)
                continue
            s_str = str(raw_val).strip() if raw_val is not None else ""
            if s_str.isdigit() and int(s_str) > 0:
                clean_ids.append(int(s_str))
            else:
                bad_raw.append(raw_val)

        if bad_raw:
            return Response(
                {
                    "code": "INVALID_SUBJECT_ID",
                    "field": "subject_ids",
                    "detail": f"Invalid Subject IDs: {bad_raw}.",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        clean_ids = list(dict.fromkeys(clean_ids))
        valid_pool_qs = _find_mca_pool_subjects_qs(dept, ay=ay, sem=sem)
        valid_by_id = {s.id: s for s in valid_pool_qs}
        out_of_scope = [sid for sid in clean_ids if sid not in valid_by_id]
        if out_of_scope:
            return Response(
                {
                    "code": "OUT_OF_SCOPE_SUBJECT",
                    "field": "subject_ids",
                    "invalid_ids": out_of_scope,
                    "detail": (
                        f"Subject IDs {out_of_scope} do not belong to active PG MCA "
                        f"Semester {sem} pool for batch {ay.name}."
                    ),
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        raw_pt = request.data.get("paper_types")
        if raw_pt is None:
            raw_pt = {}
        if not isinstance(raw_pt, dict):
            return Response(
                {"detail": "paper_types must be a dictionary of subject_id -> category."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        normalized_pt = {}
        for sid in clean_ids:
            sub_obj = valid_by_id[sid]
            raw_cat = str(raw_pt.get(str(sid)) or raw_pt.get(sid) or "").strip().upper()
            if raw_cat not in MCA_PAPER_CATEGORY_MAP:
                raw_cat = (
                    "PRACTICAL"
                    if sub_obj.subject_type == Subject.SubjectType.PRACTICAL
                    else "PROJECT"
                    if sub_obj.subject_type == Subject.SubjectType.PROJECT
                    else "SEMINAR"
                    if sub_obj.subject_type == Subject.SubjectType.SEMINAR
                    else "CORE"
                )
            normalized_pt[str(sid)] = raw_cat

        curr_scheme = str(request.data.get("curriculum_scheme") or "2024 scheme").strip() or "2024 scheme"
        ordered_subs = [valid_by_id[sid] for sid in clean_ids]

        with transaction.atomic():
            scheme, created = McaSchemeConfig.objects.update_or_create(
                department=dept,
                academic_year=ay,
                semester=sem,
                defaults={
                    "curriculum_scheme": curr_scheme,
                    "paper_types": normalized_pt,
                    "is_active": True,
                },
            )
            scheme.subjects.set(ordered_subs)

            # Sync CourseBasket / CourseBasketItem cleanly for this PG MCA (batch, semester)
            ac, basket = _resolve_mca_cohort_class_and_basket(dept, ay, sem, create_if_missing=True)
            if basket:
                if ordered_subs:
                    CourseBasketItem.objects.filter(course_basket=basket).exclude(
                        subject_id__in=clean_ids
                    ).update(is_active=False)
                else:
                    CourseBasketItem.objects.filter(course_basket=basket).update(is_active=False)

                for sid in clean_ids:
                    sub_obj = valid_by_id[sid]
                    pt_val = MCA_PAPER_CATEGORY_MAP.get(
                        normalized_pt.get(str(sid), "CORE"),
                        CourseBasketItem.PaperType.CORE,
                    )
                    CourseBasketItem.objects.update_or_create(
                        course_basket=basket,
                        subject=sub_obj,
                        defaults={"paper_type": pt_val, "is_active": True},
                    )

        scheme = (
            McaSchemeConfig.objects.select_related("department", "academic_year")
            .prefetch_related("subjects")
            .get(pk=scheme.pk)
        )
        return Response(
            _serialize_mca_scheme(scheme),
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


class McaSchemeAllocationsView(APIView):
    """
    GET  /api/pg/mca/allocations/?batch=<batch>&semester=<sem>
    POST /api/pg/mca/allocations/
    Isolated PG MCA Faculty Subject Allocation supporting:
      - Own MCA department faculty + Cross-department teachers
      - Mix mode (multiple faculty, one Primary for marks entry, attendance enabled per PG MCA rules)
    """
    permission_classes = [IsAuthenticated]

    def _build_allocations_payload(self, dept, scheme, is_read_only):
        scheme_data = _serialize_mca_scheme(scheme)
        pt_map = scheme.paper_types if isinstance(scheme.paper_types, dict) else {}
        subs = [s for s in scheme.subjects.all() if s.is_active]
        sub_ids = [s.id for s in subs]

        ac, _ = _resolve_mca_cohort_class_and_basket(
            dept,
            scheme.academic_year,
            scheme.semester,
            create_if_missing=False,
        )

        tas_by_subj = {}
        if ac and sub_ids:
            tas = (
                TeacherAssignment.objects.filter(
                    academic_class=ac,
                    subject_id__in=sub_ids,
                    target_department__isnull=True,
                )
                .filter(Q(is_active=True) | Q(approval_status__in=["PENDING", "DRAFT"]))
                .select_related("teacher__user", "teacher__department")
                .order_by("-is_primary", "id")
            )
            for ta in tas:
                tas_by_subj.setdefault(ta.subject_id, []).append(ta)

        enriched_subjects = []
        grouped = {
            "CORE": [],
            "PRACTICAL": [],
            "ELECTIVE": [],
            "PROJECT": [],
        }

        for sub in subs:
            row = _serialize_mca_subject(sub, pt_map)
            tas = tas_by_subj.get(sub.id, [])
            assigned = []
            for ta in tas:
                assigned.append({
                    "assignment_id": ta.id,
                    "teacher_id": ta.teacher_id,
                    "teacher_name": _get_teacher_display_name(ta.teacher),
                    "is_primary": bool(ta.is_primary),
                    "approval_status": ta.approval_status,
                    "is_active": bool(ta.is_active),
                    "can_take_attendance": bool(ta.is_active and ta.approval_status == "APPROVED"),
                    "can_enter_marks": bool(ta.is_primary and ta.is_active and ta.approval_status == "APPROVED"),
                    "teacher_department": (
                        ta.teacher.department.name
                        if (ta.teacher and ta.teacher.department)
                        else None
                    ),
                })

            primary = next((x for x in assigned if x["is_primary"]), assigned[0] if assigned else None)
            assigned_teacher_ids = list(
                dict.fromkeys(x["teacher_id"] for x in assigned if x.get("teacher_id"))
            )
            primary_teacher_id = primary["teacher_id"] if primary else None
            is_shared = len(assigned_teacher_ids) > 1

            row["assigned_teachers"] = assigned
            row["assigned_teacher_ids"] = assigned_teacher_ids
            row["primary_teacher_id"] = primary_teacher_id
            row["is_shared"] = is_shared
            row["is_mix"] = is_shared
            row["assigned_teacher_id"] = primary_teacher_id
            row["assigned_teacher_name"] = primary["teacher_name"] if primary else None
            row["approval_status"] = primary["approval_status"] if primary else None
            row["is_allocated"] = len(assigned) > 0
            row["evaluation_scope"] = "PG_MCA"
            enriched_subjects.append(row)

            cat = row["paper_category"]
            if cat in ("PRACTICAL", "LAB"):
                grouped["PRACTICAL"].append(row)
            elif cat == "ELECTIVE":
                grouped["ELECTIVE"].append(row)
            elif cat in ("PROJECT", "SEMINAR"):
                grouped["PROJECT"].append(row)
            else:
                grouped["CORE"].append(row)

        return {
            "department": {
                "id": dept.id,
                "code": dept.code,
                "name": dept.name,
                "academic_level": AcademicLevel.PG,
            },
            "evaluation_scope": "PG_MCA",
            "read_only": is_read_only,
            "scheme_id": scheme.id,
            "academic_class_id": ac.id if ac else None,
            "batch_name": scheme.academic_year.name,
            "semester": scheme.semester,
            "scheme": scheme_data,
            "subjects": enriched_subjects,
            "grouped_subjects": grouped,
        }

    def get(self, request):
        dept, is_read_only = _resolve_mca_dept_for_management(request, write=False)
        ay = _resolve_batch_pg(request.query_params.get("batch") or request.query_params.get("academic_year"))
        sem = _parse_pg_semester(request.query_params.get("semester"), required=False)
        scheme_id_param = request.query_params.get("scheme_id")

        batches_qs = AcademicYear.objects.filter(
            academic_level=AcademicLevel.PG,
            is_archived=False,
        ).order_by("-start_date", "-id")
        available_batches = [
            {
                "id": b.id,
                "name": b.name,
                "semester_count": min(int(b.semester_count or 4), 4),
                "is_current": b.is_current,
            }
            for b in batches_qs
        ]

        scheme_qs = (
            McaSchemeConfig.objects.filter(department=dept, is_active=True)
            .select_related("department", "academic_year")
            .prefetch_related("subjects")
            .order_by("-academic_year__start_date", "semester", "id")
        )
        if scheme_id_param and str(scheme_id_param).isdigit():
            scheme_qs = scheme_qs.filter(id=int(scheme_id_param))
        else:
            if ay:
                scheme_qs = scheme_qs.filter(academic_year=ay)
            if sem is not None:
                scheme_qs = scheme_qs.filter(semester=sem)

        scheme = scheme_qs.first()
        if not scheme:
            return Response({
                "department": {
                    "id": dept.id,
                    "code": dept.code,
                    "name": dept.name,
                    "academic_level": AcademicLevel.PG,
                },
                "evaluation_scope": "PG_MCA",
                "read_only": is_read_only,
                "scheme": None,
                "scheme_id": None,
                "subjects": [],
                "grouped_subjects": {"CORE": [], "PRACTICAL": [], "ELECTIVE": [], "PROJECT": []},
                "available_batches": available_batches,
                "available_semesters": [1, 2, 3, 4],
            }, status=status.HTTP_200_OK)

        payload = self._build_allocations_payload(dept, scheme, is_read_only)
        payload["available_batches"] = available_batches
        payload["available_semesters"] = [1, 2, 3, 4]
        return Response(payload, status=status.HTTP_200_OK)

    def post(self, request):
        dept, _ = _resolve_mca_dept_for_management(request, write=True)
        scheme_id_param = request.data.get("scheme_id")
        batch_param = request.data.get("batch") or request.data.get("academic_year") or request.data.get("academic_year_id")
        sem_param = request.data.get("semester")

        scheme_qs = (
            McaSchemeConfig.objects.filter(department=dept, is_active=True)
            .select_related("department", "academic_year")
            .prefetch_related("subjects")
        )
        if scheme_id_param and str(scheme_id_param).isdigit():
            scheme = scheme_qs.filter(id=int(scheme_id_param)).first()
        else:
            ay = _resolve_batch_pg(batch_param)
            sem = _parse_pg_semester(sem_param, required=True)
            scheme = scheme_qs.filter(academic_year=ay, semester=sem).first()

        if not scheme:
            raise NotFound("Save the MCA Department Basket for this batch & semester before assigning faculty.")

        raw_allocs = request.data.get("allocations")
        if not isinstance(raw_allocs, list):
            return Response({"detail": "allocations must be a list."}, status=status.HTTP_400_BAD_REQUEST)

        pt_map = scheme.paper_types if isinstance(scheme.paper_types, dict) else {}
        subject_meta = {
            s.id: (
                s,
                MCA_PAPER_CATEGORY_MAP.get(str(pt_map.get(str(s.id)) or "CORE").upper(), CourseBasketItem.PaperType.CORE),
            )
            for s in scheme.subjects.all()
            if s.is_active
        }
        if not subject_meta:
            return Response(
                {"detail": "Configure MCA scheme subjects before assigning faculty."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        requested_by_subj = {}
        all_teacher_ids = set()

        for entry in raw_allocs:
            if not isinstance(entry, dict):
                return Response({"detail": "Each allocation item must be an object."}, status=status.HTTP_400_BAD_REQUEST)
            sid_raw = entry.get("subject_id")
            if not sid_raw or not str(sid_raw).isdigit():
                return Response({"detail": "Valid subject_id is required."}, status=status.HTTP_400_BAD_REQUEST)
            sid = int(sid_raw)
            if sid not in subject_meta:
                return Response(
                    {"code": "OUT_OF_POOL_SUBJECT", "detail": f"Subject ID {sid} is not part of this MCA semester basket."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            raw_tids = entry.get("teacher_ids")
            if raw_tids is None and entry.get("teacher_id") not in (None, ""):
                raw_tids = [entry.get("teacher_id")]
            raw_tids = raw_tids or []
            if not isinstance(raw_tids, list) or any(
                isinstance(x, bool) or not str(x).strip().isdigit() or int(str(x).strip()) <= 0
                for x in raw_tids
            ):
                return Response(
                    {"detail": "teacher_ids must be a list of valid integer TeacherProfile IDs."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            tids = list(dict.fromkeys(int(str(x).strip()) for x in raw_tids))

            raw_primary = entry.get("primary_teacher_id")
            explicit_primary_tid = None
            if raw_primary not in (None, ""):
                if isinstance(raw_primary, bool) or not str(raw_primary).strip().isdigit() or int(str(raw_primary).strip()) <= 0:
                    return Response(
                        {"code": "INVALID_PRIMARY_TEACHER", "detail": "primary_teacher_id must be a valid integer TeacherProfile ID."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                explicit_primary_tid = int(str(raw_primary).strip())
                if tids and explicit_primary_tid not in tids:
                    return Response(
                        {"code": "INVALID_PRIMARY_TEACHER", "detail": "primary_teacher_id must be one of the assigned teacher_ids."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                if not tids:
                    tids = [explicit_primary_tid]

            raw_is_shared = entry.get("is_shared")
            if "is_shared" in entry and raw_is_shared is not None:
                if isinstance(raw_is_shared, str):
                    is_shared_flag = raw_is_shared.strip().lower() in ("true", "1", "yes")
                else:
                    is_shared_flag = bool(raw_is_shared)
            else:
                is_shared_flag = len(tids) > 1

            if not is_shared_flag:
                single_tid = explicit_primary_tid if explicit_primary_tid in tids else (tids[0] if tids else None)
                tids = [single_tid] if single_tid else []
                primary_tid = single_tid
            else:
                primary_tid = explicit_primary_tid if explicit_primary_tid in tids else (tids[0] if tids else None)

            requested_by_subj[sid] = (tids, primary_tid)
            all_teacher_ids.update(tids)

        tp_map = {
            tp.id: tp
            for tp in TeacherProfile.objects.select_related("department", "user").filter(
                id__in=all_teacher_ids,
                is_active=True,
            )
        }
        missing_tps = sorted(all_teacher_ids - set(tp_map.keys()))
        if missing_tps:
            return Response(
                {"detail": f"Invalid or inactive faculty IDs: {missing_tps}."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        with transaction.atomic():
            ac, basket = _resolve_mca_cohort_class_and_basket(
                dept,
                scheme.academic_year,
                scheme.semester,
                create_if_missing=True,
            )
            now = timezone.now()

            cbi_by_subj = {}
            for sid, (sub, p_type) in subject_meta.items():
                cbi, _ = CourseBasketItem.objects.get_or_create(
                    course_basket=basket,
                    subject=sub,
                    defaults={"paper_type": p_type, "is_active": True},
                )
                if not cbi.is_active:
                    cbi.is_active = True
                    cbi.save(update_fields=["is_active", "updated_at"])
                cbi_by_subj[sid] = cbi

            for sid, (tids, primary_tid) in requested_by_subj.items():
                sub = subject_meta[sid][0]
                cbi = cbi_by_subj[sid]
                desired_set = set(tids)

                excluded_qs = TeacherAssignment.objects.filter(
                    academic_class=ac,
                    subject=sub,
                    target_department__isnull=True,
                ).exclude(teacher_id__in=desired_set)
                excluded_qs.filter(approval_status__in=["PENDING", "DRAFT"]).update(
                    approval_status="REJECTED",
                    is_active=False,
                    is_primary=False,
                    is_sharing=False,
                )
                excluded_qs.update(is_active=False, is_primary=False, is_sharing=False)

                for tid in tids:
                    tp = tp_map[tid]
                    is_cross = bool(tp.department_id and tp.department_id != dept.id)
                    existing = TeacherAssignment.objects.filter(
                        academic_class=ac,
                        subject=sub,
                        teacher=tp,
                        target_department__isnull=True,
                    ).first()
                    if existing and existing.is_active and existing.approval_status == "APPROVED":
                        appr_status = "APPROVED"
                        is_act = True
                    elif is_cross:
                        appr_status = "PENDING"
                        is_act = False
                    else:
                        appr_status = "APPROVED"
                        is_act = True

                    TeacherAssignment.objects.update_or_create(
                        academic_class=ac,
                        subject=sub,
                        teacher=tp,
                        target_department=None,
                        defaults={
                            "course_basket_item": cbi,
                            "is_primary": (tid == primary_tid),
                            "is_sharing": False,
                            "is_active": is_act,
                            "approval_status": appr_status,
                            "approved_by": request.user if appr_status == "APPROVED" else None,
                            "approval_date": now if appr_status == "APPROVED" else None,
                        },
                    )

            # Sync existing McaStudentEnrollment rows onto ac/basket for Subject Teacher roster visibility
            for existing_mca_e in (
                McaStudentEnrollment.objects.filter(scheme=scheme)
                .exclude(status=McaStudentEnrollment.Status.WITHDRAWN)
                .select_related("student")
                .prefetch_related("selected_subjects")
            ):
                _sync_mca_student_enrollment_to_basket(
                    student=existing_mca_e.student,
                    dept=dept,
                    scheme=scheme,
                    mca_enrollment=existing_mca_e,
                    ac=ac,
                    basket=basket,
                )

        payload = self._build_allocations_payload(dept, scheme, False)
        payload["message"] = "MCA subject faculty allocations saved successfully."
        return Response(payload, status=status.HTTP_200_OK)


def _resolve_mca_student_lookup(ident):
    if not ident:
        return None
    val = str(ident).strip()
    import uuid as _uuid
    try:
        _uuid.UUID(val)
        st = StudentMaster.objects.select_related("user", "department", "course").filter(
            Q(id=val) | Q(user_id=val)
        ).first()
        if st:
            return st
    except ValueError:
        pass
    q = Q(admission_number__iexact=val) | Q(register_number__iexact=val)
    if val.isdigit():
        q |= Q(enrollments__id=int(val))
    st = StudentMaster.objects.select_related("user", "department", "course").filter(q).distinct().first()
    if st:
        return st
    enr = StudentAcademicEnrollment.objects.select_related(
        "student__user", "student__department", "student__course"
    ).filter(roll_number__iexact=val).first()
    return enr.student if enr else None


def _resolve_mca_registration_actor(request, write=False):
    """
    Resolves (dept, target_student_or_None, academic_class_or_None, cohort_enrollments, is_read_only, viewer_role).
    Strictly isolates PG MCA direct S1-S4 registration for Student, Class Teacher, HOD, Principal (read-only), Admin.
    """
    user = request.user
    if not user or not user.is_authenticated:
        raise PermissionDenied("Authentication required.")

    role = str(getattr(user, "role", "") or "").upper()
    req_student_id = (
        request.query_params.get("student_id")
        or (request.data.get("student_id") if isinstance(request.data, dict) else None)
    )
    req_batch = (
        request.query_params.get("batch")
        or request.query_params.get("academic_year")
        or (request.data.get("batch") if isinstance(request.data, dict) else None)
    )

    if role == CustomUser.Role.STUDENT:
        own = StudentMaster.objects.select_related("user", "department", "course").filter(user=user).first()
        if not own or not is_mca_pg_department(own.department):
            raise PermissionDenied("MCA direct registration is restricted strictly to PG MCA students.")
        if req_student_id:
            queried = _resolve_mca_student_lookup(req_student_id)
            if not queried or queried.id != own.id:
                raise PermissionDenied("Students can only view or submit their own MCA course registration.")
        enr = (
            StudentAcademicEnrollment.objects.filter(
                student=own,
                status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
            )
            .select_related("academic_class__academic_year", "academic_class__course__department")
            .order_by("-academic_class__year_number", "-created_at", "-id")
            .first()
        )
        ac = enr.academic_class if enr else None
        return own.department, own, ac, ([enr] if enr else []), False, "STUDENT"

    mca_depts = [
        d for d in Department.objects.filter(is_active=True, academic_level=AcademicLevel.PG)
        if is_mca_pg_department(d)
    ]
    if not mca_depts:
        raise NotFound("No active PG MCA department is configured.")

    if role == CustomUser.Role.TEACHER:
        tp = TeacherProfile.objects.filter(user=user, is_active=True).first()
        if not tp:
            raise PermissionDenied("Active teacher profile required.")
        ct_class_ids = set(
            ClassTeacherAssignment.objects.filter(
                faculty=user,
                academic_class__course__department__in=mca_depts,
                academic_class__is_active=True,
            ).values_list("academic_class_id", flat=True)
        ) | set(
            AcademicClass.objects.filter(
                class_teacher=tp,
                course__department__in=mca_depts,
                is_active=True,
            ).values_list("id", flat=True)
        )
        if not ct_class_ids:
            raise PermissionDenied("Only assigned PG MCA Class Teachers can manage MCA student registrations.")

        classes_qs = AcademicClass.objects.filter(id__in=ct_class_ids).select_related(
            "academic_year", "course__department"
        ).order_by("-academic_year__start_date", "year_number", "id")
        if req_batch:
            ay = _resolve_batch_pg(req_batch)
            if ay:
                classes_qs = classes_qs.filter(academic_year=ay)

        target_stu = None
        target_ac = None
        if req_student_id:
            target_stu = _resolve_mca_student_lookup(req_student_id)
            if not target_stu:
                raise NotFound("Student not found.")
            if not is_mca_pg_department(target_stu.department):
                raise PermissionDenied("Student does not belong to PG MCA.")
            stu_enr = (
                StudentAcademicEnrollment.objects.filter(
                    student=target_stu,
                    academic_class_id__in=ct_class_ids,
                )
                .select_related("academic_class__academic_year", "academic_class__course__department")
                .order_by("-academic_class__year_number", "-id")
                .first()
            )
            if not stu_enr:
                raise PermissionDenied("This student is not enrolled in your assigned PG MCA class.")
            target_ac = stu_enr.academic_class

        cohort_classes = [target_ac] if target_ac else list(classes_qs)
        if not cohort_classes:
            raise NotFound("No active PG MCA class found for the selected batch.")
        dept = cohort_classes[0].course.department
        enrs = list(
            StudentAcademicEnrollment.objects.filter(
                academic_class__in=cohort_classes,
                status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
            )
            .select_related("student__user", "student__department", "academic_class__academic_year")
            .order_by("roll_number", "student__admission_number", "id")
        )
        return dept, target_stu, (target_ac or cohort_classes[0]), enrs, False, "CLASS_TEACHER"

    # HOD / Principal / Admin
    dept, is_ro = _resolve_mca_dept_for_management(request, write=write)
    if write and role == CustomUser.Role.HOD:
        # HODs oversee/view MCA registrations (Class Teacher & Student submit directly)
        is_ro = False
    classes_qs = AcademicClass.objects.filter(
        course__department=dept,
        is_active=True,
        academic_year__is_archived=False,
    ).select_related("academic_year", "course").order_by("-academic_year__start_date", "year_number", "id")
    if req_batch:
        ay = _resolve_batch_pg(req_batch)
        if ay:
            classes_qs = classes_qs.filter(academic_year=ay)

    target_stu = None
    target_ac = None
    if req_student_id:
        target_stu = _resolve_mca_student_lookup(req_student_id)
        if not target_stu:
            raise NotFound("Student not found.")
        if target_stu.department_id != dept.id:
            raise PermissionDenied("Student does not belong to the PG MCA department.")
        stu_enr = (
            StudentAcademicEnrollment.objects.filter(student=target_stu, academic_class__course__department=dept)
            .select_related("academic_class__academic_year", "academic_class__course__department")
            .order_by("-academic_class__year_number", "-id")
            .first()
        )
        target_ac = stu_enr.academic_class if stu_enr else None

    cohort_classes = [target_ac] if target_ac else list(classes_qs)
    enrs = list(
        StudentAcademicEnrollment.objects.filter(
            academic_class__in=cohort_classes,
            status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
        )
        .select_related("student__user", "student__department", "academic_class__academic_year")
        .order_by("roll_number", "student__admission_number", "id")
    ) if cohort_classes else []
    return dept, target_stu, (target_ac or (cohort_classes[0] if cohort_classes else None)), enrs, is_ro, role


def _serialize_mca_scheme_courses_for_reg(dept, scheme, ac, selected_ids_set=None):
    """Returns exact HOD Department Basket subjects for MCA registration (no Major/Minor splits)."""
    if not scheme:
        return []
    subs = sorted([s for s in scheme.subjects.all() if s.is_active], key=lambda s: (s.code or "", s.id))
    pt = scheme.paper_types if isinstance(scheme.paper_types, dict) else {}

    ta_by_subj = {}
    if ac:
        tas = (
            TeacherAssignment.objects.filter(
                academic_class=ac,
                subject__in=subs,
                is_active=True,
                approval_status="APPROVED",
            )
            .select_related("teacher__user")
            .order_by("-is_primary", "id")
        )
        for ta in tas:
            u = getattr(ta.teacher, "user", None) if ta.teacher else None
            tname = (u.get_full_name() or u.username) if u else ""
            if tname:
                ta_by_subj.setdefault(ta.subject_id, []).append(tname)

    courses = []
    for s in subs:
        raw_cat = pt.get(str(s.id))
        cat = str(raw_cat.get("category") if isinstance(raw_cat, dict) else (raw_cat or s.subject_type or "CORE")).upper()
        code_up = str(s.code or "").upper()
        is_se = code_up.startswith("MCA-SE") or s.evaluation_type == Subject.EvaluationType.MOOC_PASS_ONLY or cat in ("SKILL_ENHANCEMENT", "SKILL", "AUDIT", "MOOC")
        courses.append({
            "subject_id": s.id,
            "code": s.code,
            "name": s.name,
            "credits": int(s.credits or 0),
            "category": "MCA-SE" if is_se else cat,
            "is_skill_enhancement": is_se,
            "faculty_name": ", ".join(dict.fromkeys(ta_by_subj.get(s.id, []))) or "Faculty Assigned",
            "is_selected": (s.id in selected_ids_set) if selected_ids_set is not None else True,
        })
    return courses


class McaCourseRegistrationOptionsView(APIView):
    """
    GET /api/pg/mca/registration-options/?semester=...&batch=...&student_id=...
    Direct PG MCA S1-S4 course registration options & roster synced strictly with McaSchemeConfig + McaStudentEnrollment.
    No Major/Minor tracks. Both Student and Class Teacher read from the same McaStudentEnrollment record.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        dept, target_stu, ac, enrs, is_ro, viewer_role = _resolve_mca_registration_actor(request, write=False)

        req_sem = _parse_pg_semester(request.query_params.get("semester"), required=False)
        sem_num = req_sem or (int(getattr(ac, "current_semester", None) or 1))
        sem_num = min(max(sem_num, 1), 4)

        batch_param = request.query_params.get("batch") or request.query_params.get("academic_year")
        batch_ay = _resolve_batch_pg(batch_param) if batch_param else (ac.academic_year if ac else None)
        if not batch_ay:
            batch_ay = (
                AcademicYear.objects.filter(academic_level=AcademicLevel.PG, is_archived=False)
                .order_by("-is_current", "-start_date", "id")
                .first()
            )

        if target_stu and batch_ay:
            # Resolve cohort class matching target semester for accurate TeacherAssignment faculty names
            yr_num = 1 if sem_num <= 2 else 2
            sem_ac = (
                AcademicClass.objects.filter(
                    course__department=dept,
                    academic_year=batch_ay,
                    year_number=yr_num,
                    is_active=True,
                )
                .first()
                or ac
            )
        elif batch_ay:
            yr_num = 1 if sem_num <= 2 else 2
            sem_ac = (
                AcademicClass.objects.filter(
                    course__department=dept,
                    academic_year=batch_ay,
                    year_number=yr_num,
                    is_active=True,
                )
                .first()
                or ac
            )
        else:
            sem_ac = ac

        scheme = None
        if batch_ay:
            scheme = (
                McaSchemeConfig.objects.filter(
                    department=dept,
                    academic_year=batch_ay,
                    semester=sem_num,
                    is_active=True,
                )
                .prefetch_related("subjects")
                .first()
            )
            if scheme:
                resolved_ac, _ = _resolve_mca_cohort_class_and_basket(
                    dept, scheme.academic_year, scheme.semester, create_if_missing=False
                )
                if resolved_ac:
                    sem_ac = resolved_ac

        enabled_sems = []
        if ac and batch_ay:
            # Find sibling PG MCA classes in the same batch for Admin-enabled semester list
            batch_classes = list(
                AcademicClass.objects.filter(
                    course__department=dept,
                    academic_year=batch_ay,
                    is_active=True,
                )
            )
            sem_set = set()
            for bc in batch_classes:
                for es in (bc.active_semesters or []):
                    try:
                        sn = int(es)
                        if 1 <= sn <= 4:
                            sem_set.add(sn)
                    except (TypeError, ValueError):
                        pass
            if sem_set:
                enabled_sems = sorted(sem_set)
        if not enabled_sems and batch_ay:
            scheme_sems = sorted(
                McaSchemeConfig.objects.filter(
                    department=dept,
                    academic_year=batch_ay,
                    is_active=True,
                ).values_list("semester", flat=True)
            )
            enabled_sems = scheme_sems or [1, 2, 3, 4]

        # Resolve target student's existing enrollment (if viewing/editing a student)
        existing_enr = None
        selected_ids_set = None
        semester_registrations = {}

        if target_stu:
            all_stu_mca_enrs = list(
                McaStudentEnrollment.objects.filter(student=target_stu)
                .exclude(status=McaStudentEnrollment.Status.WITHDRAWN)
                .select_related("scheme", "registered_by")
                .prefetch_related("selected_subjects")
                .order_by("semester")
            )
            enr_by_sem = {me.semester: me for me in all_stu_mca_enrs}
            existing_enr = enr_by_sem.get(sem_num)
            if existing_enr:
                selected_ids_set = {s.id for s in existing_enr.selected_subjects.all()}

            if batch_ay:
                batch_schemes = {
                    sc.semester: sc
                    for sc in McaSchemeConfig.objects.filter(
                        department=dept,
                        academic_year=batch_ay,
                        is_active=True,
                    ).prefetch_related("subjects")
                }
            else:
                batch_schemes = {}

            for s_idx in range(1, 5):
                me = enr_by_sem.get(s_idx)
                sc = me.scheme if me else batch_schemes.get(s_idx)
                sel_set = {sub.id for sub in me.selected_subjects.all()} if me else set()
                sem_courses = []
                if me:
                    # Exact registered subjects synced from McaStudentEnrollment
                    raw_courses = _serialize_mca_scheme_courses_for_reg(dept, sc, sem_ac or ac, sel_set)
                    sem_courses = [c for c in raw_courses if c["subject_id"] in sel_set]
                semester_registrations[str(s_idx)] = {
                    "semester": s_idx,
                    "is_registered": bool(me and len(sem_courses) > 0),
                    "status": me.status if me else "PENDING",
                    "scheme_configured": bool(sc and sc.subjects.exists()),
                    "courses": sem_courses,
                    "credits": sum(int(c["credits"] or 0) for c in sem_courses),
                }

        scheme_courses = _serialize_mca_scheme_courses_for_reg(dept, scheme, sem_ac or ac, selected_ids_set)

        # Build cohort roster for Class Teacher / HOD / Principal across batch_ay (deduplicated)
        roster_enrs = list(enrs)
        if batch_ay and viewer_role != "STUDENT" and not target_stu:
            batch_wide = list(
                StudentAcademicEnrollment.objects.filter(
                    academic_class__course__department=dept,
                    academic_class__academic_year=batch_ay,
                    status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
                )
                .select_related("student__user", "student__department", "academic_class__academic_year")
                .order_by("-academic_class__year_number", "roll_number", "student__admission_number", "id")
            )
            by_sid = {e.student_id: e for e in roster_enrs if e.student_id}
            for be in batch_wide:
                if be.student_id and be.student_id not in by_sid:
                    by_sid[be.student_id] = be
            roster_enrs = sorted(
                by_sid.values(),
                key=lambda e: (str(e.roll_number or ""), str(getattr(e.student, "admission_number", "") or ""), e.id),
            )

        roster_out = []
        if viewer_role != "STUDENT" and not target_stu:
            stu_ids = [e.student_id for e in roster_enrs if e.student_id]
            mca_enr_by_stu = {}
            if stu_ids:
                for me in (
                    McaStudentEnrollment.objects.filter(student_id__in=stu_ids, semester=sem_num)
                    .exclude(status=McaStudentEnrollment.Status.WITHDRAWN)
                    .select_related("registered_by")
                    .prefetch_related("selected_subjects")
                ):
                    mca_enr_by_stu[me.student_id] = me

            seen = set()
            for e in roster_enrs:
                st = e.student
                if not st or st.id in seen:
                    continue
                seen.add(st.id)
                u = getattr(st, "user", None)
                me = mca_enr_by_stu.get(st.id)
                subs = list(me.selected_subjects.all().order_by("code")) if me else []
                is_reg = bool(me and subs)
                roster_out.append({
                    "student_id": str(st.id),
                    "enrollment_id": e.id,
                    "full_name": (u.get_full_name() or u.username) if u else (st.admission_number or str(st.id)),
                    "admission_number": st.admission_number or "",
                    "register_number": st.register_number or "",
                    "roll_number": e.roll_number or "",
                    "status": "Registered" if is_reg else "Pending",
                    "enrollment_status": me.status if me else "PENDING",
                    "registered_count": len(subs),
                    "registered_subject_ids": [s.id for s in subs],
                    "registered_package": [f"{s.code} · {s.name}" for s in subs],
                })

        student_payload = None
        if target_stu:
            tu = getattr(target_stu, "user", None)
            stu_enr = enrs[0] if enrs else None
            student_payload = {
                "student_id": str(target_stu.id),
                "full_name": (tu.get_full_name() or tu.username) if tu else (target_stu.admission_number or str(target_stu.id)),
                "admission_number": target_stu.admission_number or "",
                "register_number": target_stu.register_number or "",
                "roll_number": (stu_enr.roll_number if stu_enr else "") or "",
                "batch_name": batch_ay.name if batch_ay else "",
                "class_name": str(ac) if ac else "",
                "department_code": dept.code,
                "department_name": dept.name,
                "academic_level": AcademicLevel.PG,
                "current_semester": int(getattr(ac, "current_semester", None) or sem_num or 1),
            }

        return Response({
            "viewer_role": viewer_role,
            "is_read_only": is_ro,
            "has_major_minor": False,
            "department": {
                "id": dept.id,
                "code": dept.code,
                "name": dept.name,
                "academic_level": AcademicLevel.PG,
            },
            "batch_name": batch_ay.name if batch_ay else "",
            "class_name": str(ac) if ac else "",
            "academic_class_id": ac.id if ac else None,
            "semester": sem_num,
            "available_semesters": enabled_sems,
            "scheme": {
                "id": scheme.id if scheme else None,
                "semester": sem_num,
                "batch_name": batch_ay.name if batch_ay else "",
                "courses": scheme_courses,
                "total_credits": sum(int(c["credits"] or 0) for c in scheme_courses),
            },
            "enrollment": {
                "id": existing_enr.id,
                "status": existing_enr.status,
                "selected_subject_ids": sorted(list(selected_ids_set)) if selected_ids_set is not None else [],
                "registered_at": existing_enr.registered_at.isoformat() if existing_enr.registered_at else None,
            } if existing_enr else None,
            "student": student_payload,
            "semester_registrations": semester_registrations,
            "roster": roster_out,
        }, status=status.HTTP_200_OK)


class McaCourseRegistrationSubmitView(APIView):
    """
    POST /api/pg/mca/register/
    Persists direct PG MCA semester course registration to McaStudentEnrollment.
    Both Student and Class Teacher write to the exact same McaStudentEnrollment row.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        data = request.data or {}
        dept, target_stu, ac, _enrs, is_ro, viewer_role = _resolve_mca_registration_actor(request, write=True)
        if is_ro:
            raise PermissionDenied("Read-only roles cannot modify MCA course registrations.")
        if not target_stu:
            raise ValidationError({"student_id": "student_id is required when registering on behalf of a student."})

        sem_num = _parse_pg_semester(data.get("semester"), required=True)
        batch_param = data.get("batch") or data.get("academic_year")
        batch_ay = _resolve_batch_pg(batch_param) if batch_param else (ac.academic_year if ac else None)
        if not batch_ay:
            batch_ay = (
                AcademicYear.objects.filter(academic_level=AcademicLevel.PG, is_archived=False)
                .order_by("-is_current", "-start_date", "id")
                .first()
            )
        if not batch_ay:
            raise ValidationError({"batch": "No active PG batch found for MCA course registration."})

        scheme = (
            McaSchemeConfig.objects.filter(
                department=dept,
                academic_year=batch_ay,
                semester=sem_num,
                is_active=True,
            )
            .prefetch_related("subjects")
            .first()
        )
        if not scheme or not scheme.subjects.filter(is_active=True).exists():
            raise ValidationError({
                "detail": f"MCA HOD has not saved active courses in Department Basket for Batch {batch_ay.name} Semester {sem_num} yet."
            })

        scheme_subs_by_id = {s.id: s for s in scheme.subjects.filter(is_active=True)}
        raw_ids = data.get("selected_subject_ids")
        if raw_ids is None:
            selected_subs = list(scheme_subs_by_id.values())
        else:
            if not isinstance(raw_ids, list) or not raw_ids:
                raise ValidationError({"selected_subject_ids": "Select at least one active MCA course from the semester basket."})
            selected_subs = []
            seen_ids = set()
            for val in raw_ids:
                if not str(val).strip().isdigit():
                    raise ValidationError({"selected_subject_ids": f"Invalid subject ID '{val}'."})
                sid = int(str(val).strip())
                if sid not in scheme_subs_by_id:
                    raise ValidationError({
                        "selected_subject_ids": f"Subject ID {sid} does not belong to MCA Department Basket for Semester {sem_num}."
                    })
                if sid not in seen_ids:
                    seen_ids.add(sid)
                    selected_subs.append(scheme_subs_by_id[sid])

        with transaction.atomic():
            enr_ac, basket = _resolve_mca_cohort_class_and_basket(
                dept, scheme.academic_year, scheme.semester, create_if_missing=True
            )
            enr_obj, _created = McaStudentEnrollment.objects.update_or_create(
                student=target_stu,
                scheme=scheme,
                defaults={
                    "academic_class": enr_ac or ac,
                    "semester": sem_num,
                    "status": McaStudentEnrollment.Status.REGISTERED,
                    "registered_by": request.user,
                },
            )
            enr_obj.selected_subjects.set(selected_subs)
            _sync_mca_student_enrollment_to_basket(
                student=target_stu,
                dept=dept,
                scheme=scheme,
                mca_enrollment=enr_obj,
                ac=enr_ac or ac,
                basket=basket,
            )

        sel_set = {s.id for s in selected_subs}
        courses_out = _serialize_mca_scheme_courses_for_reg(dept, scheme, ac, sel_set)
        return Response({
            "message": f"Registered {len(selected_subs)} PG MCA course(s) for Semester {sem_num}.",
            "viewer_role": viewer_role,
            "semester": sem_num,
            "enrollment": {
                "id": enr_obj.id,
                "student_id": str(target_stu.id),
                "scheme_id": scheme.id,
                "semester": sem_num,
                "status": enr_obj.status,
                "selected_subject_ids": sorted(list(sel_set)),
            },
            "courses": courses_out,
        }, status=status.HTTP_200_OK)
