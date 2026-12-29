"""
PG MBA Course Basket & Specialization Selection APIs (/api/pg/mba/*).
Strictly scoped to active PG MBA departments only; does not alter MCA, MSW, MCom, or UG logic.
"""
import re
from django.db import transaction
from django.db.models import Q
from rest_framework import serializers, status
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import CustomUser
from common.utils import get_active_hod_department, resolve_principal_scoped_department
from faculty.models import ClassTeacherAssignment, TeacherAssignment, TeacherProfile
from faculty.views.utils import resolve_safe_hod_department
from students.models import StudentAcademicEnrollment, StudentMaster, StudentSubjectEnrollment

from .models import (
    AcademicClass,
    AcademicLevel,
    AcademicYear,
    CourseBasket,
    CourseBasketItem,
    Department,
    MbaSchemeConfig,
    MbaSpecializationTrack,
    MbaStudentEnrollment,
    Subject,
    is_mba_pg_department,
)


class _MbaErrorResponse(Exception):
    """Carries structured HTTP 400 validation codes without DRF envelope flattening."""

    def __init__(self, code, detail, field=None, http_status=status.HTTP_400_BAD_REQUEST):
        self.code = code
        self.detail = detail
        self.field = field
        self.http_status = http_status
        super().__init__(detail)


def _serialize_subject(sub):
    return {
        "id": sub.id,
        "subject_id": sub.id,
        "code": sub.code,
        "name": sub.name,
        "credits": sub.credits,
        "subject_type": sub.subject_type,
        "evaluation_type": getattr(sub, "evaluation_type", Subject.EvaluationType.STANDARD_100)
        or Subject.EvaluationType.STANDARD_100,
        "semester_number": sub.semester_number,
        "course_id": sub.course_id,
    }


def _serialize_track(track, all_tracks=None, core_count=0):
    major_pool = list(track.major_pool_subjects.all())
    minor_pool = list(track.minor_pool_subjects.all())
    internship_pool = (
        list(track.internship_pool_subjects.all())
        if hasattr(track, "internship_pool_subjects")
        else []
    )

    major_req = int(track.major_required_count)
    minor_req = int(track.minor_required_count)
    disallow_self = bool(track.disallow_self_minor)

    eligible_minor_subjects = []
    if all_tracks is not None:
        self_minor_ids = {s.id for s in minor_pool}
        self_major_ids = {s.id for s in major_pool}
        other_minor_ids = {
            s.id
            for other in all_tracks
            if other.id != track.id
            for s in other.minor_pool_subjects.all()
        }
        seen_sub_ids = set()
        for other in all_tracks:
            if disallow_self and other.id == track.id:
                continue
            for sub in other.minor_pool_subjects.all():
                if not sub.is_active:
                    continue
                if disallow_self and (
                    sub.id in self_minor_ids
                    or (sub.id in self_major_ids and sub.id not in other_minor_ids)
                ):
                    continue
                if sub.id in seen_sub_ids:
                    continue
                seen_sub_ids.add(sub.id)
                row = _serialize_subject(sub)
                row["source_track_id"] = other.id
                row["source_track_code"] = other.code
                row["source_track_name"] = other.name
                eligible_minor_subjects.append(row)

    payload = {
        "id": track.id,
        "scheme_id": track.scheme_id,
        "code": track.code,
        "name": track.name,
        "major_required_count": major_req,
        "minor_required_count": minor_req,
        "disallow_self_minor": disallow_self,
        "major_pool_size": len(major_pool),
        "minor_pool_size": len(minor_pool),
        "major_pool_subjects": [_serialize_subject(s) for s in major_pool if s.is_active],
        "minor_pool_subjects": [_serialize_subject(s) for s in minor_pool if s.is_active],
        "internship_pool_subjects": [_serialize_subject(s) for s in internship_pool if s.is_active],
        "core_count": core_count,
        "expected_total_papers": int(core_count) + major_req + minor_req,
        "is_active": track.is_active,
    }
    if all_tracks is not None:
        payload["eligible_minor_subjects"] = eligible_minor_subjects
    return payload


def _serialize_scheme(scheme):
    core_list = [s for s in scheme.core_subjects.all() if s.is_active]
    active_tracks = [t for t in scheme.tracks.all() if t.is_active]
    core_count = len(core_list)
    return {
        "id": scheme.id,
        "department_id": scheme.department_id,
        "department_code": scheme.department.code,
        "department_name": scheme.department.name,
        "academic_level": AcademicLevel.PG,
        "academic_year_id": scheme.academic_year_id,
        "batch_id": scheme.academic_year_id,
        "batch_name": scheme.academic_year.name,
        "semester": scheme.semester,
        "is_common_flow": bool(scheme.is_common_flow),
        "requires_specialization": not bool(scheme.is_common_flow),
        "core_count": core_count,
        "core_subjects": [_serialize_subject(s) for s in core_list],
        "tracks": [_serialize_track(t, all_tracks=active_tracks, core_count=core_count) for t in active_tracks],
        "is_active": scheme.is_active,
        "created_at": scheme.created_at,
        "updated_at": scheme.updated_at,
    }


def _serialize_enrollment(enrollment):
    scheme = enrollment.scheme
    core_count = scheme.core_subjects.filter(is_active=True).count()
    minors = [s for s in enrollment.selected_minor_subjects.all() if s.is_active]
    major_track = enrollment.major_track
    major_count = int(major_track.major_required_count) if major_track else 0
    return {
        "id": enrollment.id,
        "student_id": str(enrollment.student_id),
        "scheme_id": enrollment.scheme_id,
        "batch_name": scheme.academic_year.name,
        "semester": scheme.semester,
        "is_common_flow": bool(scheme.is_common_flow),
        "major_track_id": enrollment.major_track_id,
        "major_track_code": major_track.code if major_track else None,
        "major_track_name": major_track.name if major_track else None,
        "selected_minor_subject_ids": [s.id for s in minors],
        "selected_minor_subjects": [_serialize_subject(s) for s in minors],
        "core_count": core_count,
        "major_count": major_count,
        "minor_count": len(minors),
        "total_papers": core_count + major_count + len(minors),
        "status": enrollment.status,
        "created_at": enrollment.created_at,
        "updated_at": enrollment.updated_at,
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


def _resolve_hod_mba_dept(user, request=None):
    """
    Resolves the active PG MBA department among all departments managed by this HOD user.
    Supports a single PG HOD managing both MBA and MCA without cross-contamination.
    """
    from common.utils import get_hod_managed_departments
    managed = get_hod_managed_departments(user, raise_exception=False, ignore_scoped_header=True)
    mba_dept = next((d for d in managed if is_mba_pg_department(d)), None)
    if mba_dept:
        return mba_dept
    fallback = resolve_safe_hod_department(user, request=request) or get_active_hod_department(user, raise_exception=False, request=request)
    return fallback if (fallback and is_mba_pg_department(fallback)) else None


def _resolve_mba_dept_for_management(request, write=False):
    """
    Strictly resolves the active PG MBA department for HOD, Admin, or read-only Principal.
    Non-MBA or unauthorized roles always receive HTTP 403.
    """
    user = request.user
    if not user or not user.is_authenticated:
        raise PermissionDenied("Authentication required.")

    role = str(getattr(user, "role", "") or "").upper()
    explicit_dept = _find_requested_department(request)

    if role == CustomUser.Role.HOD:
        if getattr(user, "account_status", None) != CustomUser.AccountStatus.ACTIVE:
            raise PermissionDenied("Your HOD account is not active.")
        dept = _resolve_hod_mba_dept(user, request=request)
        if not dept or not is_mba_pg_department(dept):
            raise PermissionDenied("Access restricted strictly to PG MBA department HOD.")
        if explicit_dept and explicit_dept.id != dept.id:
            raise PermissionDenied("You cannot access or modify another department's MBA scheme.")
        return dept, False

    if role == CustomUser.Role.PRINCIPAL and not getattr(user, "is_superuser", False):
        if write:
            raise PermissionDenied("Principals have strictly view-only oversight and cannot modify MBA schemes.")
        scoped = explicit_dept or resolve_principal_scoped_department(user, request=request)
        if scoped:
            if not is_mba_pg_department(scoped):
                raise PermissionDenied("MBA scheme configuration is restricted to the PG MBA department.")
            return scoped, True
        mba_depts = [d for d in Department.objects.filter(is_active=True, academic_level=AcademicLevel.PG) if is_mba_pg_department(d)]
        if not mba_depts:
            raise PermissionDenied("No active PG MBA department is configured.")
        return mba_depts[0], True

    if role == CustomUser.Role.ADMIN or getattr(user, "is_superuser", False) or getattr(user, "is_staff", False):
        if explicit_dept:
            if not is_mba_pg_department(explicit_dept):
                raise PermissionDenied("MBA scheme configuration is restricted to the PG MBA department.")
            return explicit_dept, False
        mba_depts = [d for d in Department.objects.filter(is_active=True, academic_level=AcademicLevel.PG) if is_mba_pg_department(d)]
        if not mba_depts:
            raise PermissionDenied("No active PG MBA department is configured.")
        return mba_depts[0], False

    raise PermissionDenied("Only authorized PG MBA HOD or Administrators can access MBA course schemes.")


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
        # Accept clean year strings ('2025-2027', '2025-27') and display labels ('2025-2027 (PG) (Current)')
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
            "detail": "PG MBA semester must be between 1 and 4.",
        })
    return sem_val


def validate_mba_selection_rules(scheme, major_track_id, raw_minor_ids, student=None):
    """
    Validates PG MBA specialization & minor subject selection against live PostgreSQL config.
    Raises _MbaErrorResponse with structured HTTP 400 error codes and field context:
      - COMMON_FLOW_SCHEME
      - INVALID_MAJOR_TRACK
      - SELF_MINOR_NOT_ALLOWED
      - OUT_OF_POOL_SUBJECT
      - INVALID_MINOR_COUNT
    """
    if scheme.is_common_flow or scheme.semester in (1, 2):
        raise _MbaErrorResponse(
            "COMMON_FLOW_SCHEME",
            "Specialization track selection is not permitted on Semesters 1 & 2 common-flow schemes.",
            field="semester",
        )

    if student is not None:
        if student.department_id != scheme.department_id or not is_mba_pg_department(scheme.department):
            raise PermissionDenied("Student does not belong to this PG MBA department.")

    if (
        major_track_id is None
        or isinstance(major_track_id, bool)
        or str(major_track_id).strip() == ""
        or not str(major_track_id).strip().isdigit()
        or int(str(major_track_id).strip()) <= 0
    ):
        raise _MbaErrorResponse(
            "INVALID_MAJOR_TRACK",
            "A valid active Major specialization track ID is required.",
            field="major_track_id",
        )

    active_tracks = list(
        MbaSpecializationTrack.objects.filter(scheme=scheme, is_active=True)
        .prefetch_related("major_pool_subjects", "minor_pool_subjects")
    )
    major_track = next((t for t in active_tracks if t.id == int(str(major_track_id).strip())), None)
    if not major_track:
        raise _MbaErrorResponse(
            "INVALID_MAJOR_TRACK",
            "Selected major track does not belong to the active MBA scheme.",
            field="major_track_id",
        )

    if raw_minor_ids is None:
        raw_minor_ids = []
    if not isinstance(raw_minor_ids, list):
        raise _MbaErrorResponse(
            "OUT_OF_POOL_SUBJECT",
            "selected_minor_subject_ids must be a list of valid Subject IDs.",
            field="selected_minor_subject_ids",
        )

    parsed_minor_ids = []
    for raw_sid in raw_minor_ids:
        if isinstance(raw_sid, bool):
            raise _MbaErrorResponse(
                "OUT_OF_POOL_SUBJECT",
                "selected_minor_subject_ids must contain positive integer Subject IDs only.",
                field="selected_minor_subject_ids",
            )
        s_str = str(raw_sid).strip() if raw_sid is not None else ""
        if not s_str.isdigit() or int(s_str) <= 0:
            raise _MbaErrorResponse(
                "OUT_OF_POOL_SUBJECT",
                "selected_minor_subject_ids must contain integer Subject IDs only.",
                field="selected_minor_subject_ids",
            )
        parsed_minor_ids.append(int(s_str))

    self_minor_ids = {s.id for s in major_track.minor_pool_subjects.all() if s.is_active}
    self_major_ids = {s.id for s in major_track.major_pool_subjects.all() if s.is_active}
    other_minor_ids = {
        s.id
        for t in active_tracks
        if t.id != major_track.id
        for s in t.minor_pool_subjects.all()
        if s.is_active
    }
    all_minor_ids = {
        s.id
        for t in active_tracks
        for s in t.minor_pool_subjects.all()
        if s.is_active
    }

    disallow_self = bool(major_track.disallow_self_minor)
    for sid in parsed_minor_ids:
        if disallow_self:
            if sid in self_minor_ids or (sid in self_major_ids and sid not in other_minor_ids):
                raise _MbaErrorResponse(
                    "SELF_MINOR_NOT_ALLOWED",
                    f"Minor subject (ID {sid}) belongs to your chosen Major track '{major_track.name}'. "
                    "Self-minor selection is disallowed.",
                    field="selected_minor_subject_ids",
                )
            if sid not in other_minor_ids:
                raise _MbaErrorResponse(
                    "OUT_OF_POOL_SUBJECT",
                    f"Subject ID {sid} is outside the eligible Minor pools for this scheme.",
                    field="selected_minor_subject_ids",
                )
        else:
            if sid not in all_minor_ids:
                raise _MbaErrorResponse(
                    "OUT_OF_POOL_SUBJECT",
                    f"Subject ID {sid} is outside the configured Minor pools for this scheme.",
                    field="selected_minor_subject_ids",
                )

    required_minors = int(major_track.minor_required_count)
    if len(parsed_minor_ids) != len(set(parsed_minor_ids)):
        raise _MbaErrorResponse(
            "INVALID_MINOR_COUNT",
            "Duplicate minor subjects are not allowed.",
            field="selected_minor_subject_ids",
        )
    if len(parsed_minor_ids) != required_minors:
        raise _MbaErrorResponse(
            "INVALID_MINOR_COUNT",
            f"Major track '{major_track.name}' requires exactly {required_minors} minor subject(s); "
            f"received {len(parsed_minor_ids)}.",
            field="selected_minor_subject_ids",
        )

    return major_track, parsed_minor_ids


class MbaTrackInputSerializer(serializers.Serializer):
    id = serializers.IntegerField(required=False, allow_null=True)
    code = serializers.CharField(max_length=20)
    name = serializers.CharField(max_length=100)
    major_required_count = serializers.IntegerField(min_value=0)
    minor_required_count = serializers.IntegerField(min_value=0)
    disallow_self_minor = serializers.BooleanField(default=True)
    major_pool_subject_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1),
        required=False,
        default=list,
    )
    minor_pool_subject_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1),
        required=False,
        default=list,
    )
    internship_pool_subject_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1),
        required=False,
        default=list,
    )


def _apply_subject_evaluation_types(raw_eval_map, dept):
    """Updates Subject.evaluation_type for PG MBA subjects when explicitly passed in scheme save."""
    if not isinstance(raw_eval_map, dict) or not raw_eval_map:
        return None
    valid_types = set(Subject.EvaluationType.values)
    updates = {}
    for raw_sid, raw_ev in raw_eval_map.items():
        sid_str = str(raw_sid).strip()
        if not sid_str.isdigit() or int(sid_str) <= 0:
            return {
                "code": "INVALID_SUBJECT_ID",
                "field": "subject_evaluation_types",
                "detail": f"Invalid subject ID '{raw_sid}' in subject_evaluation_types.",
            }
        ev = str(raw_ev or "").strip().upper()
        if ev not in valid_types:
            return {
                "code": "INVALID_EVALUATION_TYPE",
                "field": "subject_evaluation_types",
                "detail": f"Unsupported evaluation_type '{ev}'. Allowed: {sorted(valid_types)}.",
            }
        updates[int(sid_str)] = ev

    subjects = list(_find_mba_active_subjects_qs(dept).filter(id__in=list(updates.keys())))
    if len(subjects) != len(updates):
        found_ids = {s.id for s in subjects}
        missing = sorted(set(updates.keys()) - found_ids)
        return {
            "code": "INVALID_SUBJECT_SCOPE",
            "field": "subject_evaluation_types",
            "detail": f"Subject IDs {missing} do not belong to active PG MBA department.",
        }
    for sub in subjects:
        target_ev = updates[sub.id]
        if sub.evaluation_type != target_ev:
            sub.evaluation_type = target_ev
            sub.save(update_fields=["evaluation_type", "updated_at"])
    return None


def _find_mba_active_subjects_qs(dept):
    """Returns active Subject queryset scoped strictly to this PG MBA department."""
    return Subject.objects.filter(
        Q(course__department=dept)
        | Q(basket_items__course_basket__academic_class__course__department=dept),
        is_active=True,
    ).distinct()


def _parse_and_validate_mba_subject_ids(raw_ids, dept, field_name="core_subject_ids"):
    """
    Normalizes a list of Subject primary keys and validates every ID belongs to an active
    Subject under the target PG MBA department.
    Returns (ordered_subjects_list, ordered_ids_list, subject_map, error_payload_or_None).
    """
    if raw_ids is None:
        raw_ids = []
    if not isinstance(raw_ids, list):
        return (
            [],
            [],
            {},
            {
                "code": "INVALID_SUBJECT_ID",
                "field": field_name,
                "invalid_ids": [],
                "detail": f"{field_name} must be a list of positive integer Subject IDs.",
            },
        )

    parsed_ids = []
    bad_raw = []
    for raw_val in raw_ids:
        if isinstance(raw_val, bool):
            bad_raw.append(raw_val)
            continue
        if isinstance(raw_val, int):
            if raw_val > 0:
                parsed_ids.append(raw_val)
            else:
                bad_raw.append(raw_val)
            continue
        raw_str = str(raw_val).strip() if raw_val is not None else ""
        if raw_str.isdigit() and int(raw_str) > 0:
            parsed_ids.append(int(raw_str))
        else:
            bad_raw.append(raw_val)

    if bad_raw:
        return (
            [],
            [],
            {},
            {
                "code": "INVALID_SUBJECT_ID",
                "field": field_name,
                "invalid_ids": bad_raw,
                "detail": f"{field_name} must contain positive integer Subject IDs only (invalid: {bad_raw}).",
            },
        )

    clean_ids = list(dict.fromkeys(parsed_ids))
    if not clean_ids:
        return [], [], {}, None

    valid_map = {
        s.id: s
        for s in _find_mba_active_subjects_qs(dept).filter(id__in=clean_ids)
    }
    missing_ids = [sid for sid in clean_ids if sid not in valid_map]
    if missing_ids:
        basket_item_ids = list(
            CourseBasketItem.objects.filter(id__in=missing_ids).values_list("id", flat=True)
        )
        prefix = (
            "All core subjects must be active subjects belonging to the PG MBA department."
            if field_name == "core_subject_ids"
            else f"All subjects in {field_name} must be active subjects belonging to the PG MBA department ({dept.code})."
        )
        hint = (
            f" Invalid Subject ID(s): {missing_ids}."
            + (
                f" Note: ID(s) {basket_item_ids} match CourseBasketItem rows rather than Subject IDs."
                if basket_item_ids
                else ""
            )
        )
        return (
            [],
            clean_ids,
            valid_map,
            {
                "code": "OUT_OF_POOL_SUBJECT",
                "field": field_name,
                "invalid_ids": missing_ids,
                "detail": f"{prefix}{hint}",
            },
        )

    return [valid_map[sid] for sid in clean_ids], clean_ids, valid_map, None


def _resolve_mba_cohort_class_and_basket(dept, scheme, create_if_missing=False):
    """
    Resolves (academic_class, course_basket) for an MBA MbaSchemeConfig semester so TeacherAssignments
    and StudentSubjectEnrollments integrate directly with Subject Teacher and Student portals.
    """
    import datetime as dt_mod
    from django.utils import timezone
    from .models import Course, CourseBasket

    yr_num = max(1, min(2, (int(scheme.semester) - 1) // 2 + 1))
    ac = (
        AcademicClass.objects.filter(
            course__department=dept,
            academic_year=scheme.academic_year,
            year_number=yr_num,
            is_active=True,
        )
        .select_related("course", "academic_year")
        .order_by("id")
        .first()
    )
    if not ac and create_if_missing:
        course = (
            Course.objects.filter(department=dept, is_active=True)
            .order_by("id")
            .first()
        )
        if not course:
            course = Course.objects.create(
                department=dept,
                academic_level=AcademicLevel.PG,
                code=(dept.code or "MBA")[:10].upper(),
                name=dept.name,
                total_semesters=4,
                is_active=True,
            )
        ac, _ = AcademicClass.objects.get_or_create(
            academic_year=scheme.academic_year,
            course=course,
            year_number=yr_num,
            defaults={
                "academic_level": AcademicLevel.PG,
                "active_semester": int(scheme.semester),
                "active_semesters": [int(scheme.semester)],
                "is_active": True,
            },
        )
    if ac and create_if_missing:
        sems = list(ac.active_semesters or [])
        if int(scheme.semester) not in [int(s) for s in sems if str(s).isdigit()]:
            sems.append(int(scheme.semester))
            ac.active_semesters = sorted(set(int(s) for s in sems if str(s).isdigit()))
            if not ac.active_semester:
                ac.active_semester = int(scheme.semester)
            ac.save(update_fields=["active_semesters", "active_semester"])

    basket = None
    if ac:
        basket = (
            CourseBasket.objects.filter(
                academic_class=ac,
                semester_number=int(scheme.semester),
                is_active=True,
            )
            .order_by("id")
            .first()
        )
        if not basket and create_if_missing:
            ay = scheme.academic_year
            now_aware = timezone.now()
            reg_start = (
                timezone.make_aware(dt_mod.datetime.combine(ay.start_date, dt_mod.time.min))
                if (ay and ay.start_date)
                else now_aware
            )
            reg_end = (
                timezone.make_aware(dt_mod.datetime.combine(ay.end_date, dt_mod.time.max))
                if (ay and ay.end_date)
                else (reg_start + dt_mod.timedelta(days=180))
            )
            if reg_end <= reg_start:
                reg_end = reg_start + dt_mod.timedelta(days=180)
            basket, _ = CourseBasket.objects.get_or_create(
                academic_class=ac,
                semester_number=int(scheme.semester),
                name=f"MBA Semester {scheme.semester} Basket",
                defaults={
                    "registration_start": reg_start,
                    "registration_end": reg_end,
                    "required_courses_count": 6,
                    "is_active": True,
                },
            )
    return ac, basket


def _sync_mba_student_enrollment_to_basket(*, student, dept, scheme, mba_enrollment, ac=None, basket=None):
    """
    Materializes active StudentAcademicEnrollment on the target cohort AcademicClass (`ac`)
    and syncs CourseBasketItem + StudentSubjectEnrollment rows for every effective MBA subject:
      - Common Core + Compulsory MOOC / Internship / Project & Viva
      - Selected Major track pool subjects
      - Track-specific Internship pool subjects (where configured)
      - Selected Minor subjects
    Keeps Subject Teacher workspace, Attendance rosters, and Marks lists 100% synced.
    """
    if not student or not scheme:
        return
    if ac is None or basket is None:
        ac, basket = _resolve_mba_cohort_class_and_basket(dept, scheme, create_if_missing=True)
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

    desired_pairs = []
    seen_sub_ids = set()
    for sub in scheme.core_subjects.filter(is_active=True):
        if sub.id not in seen_sub_ids:
            seen_sub_ids.add(sub.id)
            desired_pairs.append((sub, CourseBasketItem.PaperType.CORE))

    major_track = getattr(mba_enrollment, "major_track", None) if mba_enrollment else None
    if not scheme.is_common_flow and major_track:
        for sub in major_track.major_pool_subjects.filter(is_active=True):
            if sub.id not in seen_sub_ids:
                seen_sub_ids.add(sub.id)
                desired_pairs.append((sub, CourseBasketItem.PaperType.CORE))
        for sub in major_track.internship_pool_subjects.filter(is_active=True):
            if sub.id not in seen_sub_ids:
                seen_sub_ids.add(sub.id)
                desired_pairs.append((sub, CourseBasketItem.PaperType.CORE))
        for sub in mba_enrollment.selected_minor_subjects.filter(is_active=True):
            if sub.id not in seen_sub_ids:
                seen_sub_ids.add(sub.id)
                desired_pairs.append((sub, CourseBasketItem.PaperType.MINOR_1))

    target_enrs = [ac_enr]
    if base_enr and base_enr.id != ac_enr.id:
        target_enrs.append(base_enr)

    keep_item_ids = []
    for sub, p_type in desired_pairs:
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


class MbaSchemeListCreateView(APIView):
    """
    GET  /api/pg/mba/schemes/?batch=<batch>&semester=<sem>
    POST /api/pg/mba/schemes/
    Restricted strictly to PG MBA HOD, Admin, or read-only Principal.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        dept, is_read_only = _resolve_mba_dept_for_management(request, write=False)
        ay = _resolve_batch_pg(request.query_params.get("batch") or request.query_params.get("academic_year"))
        sem = _parse_pg_semester(request.query_params.get("semester"), required=False)

        schemes_qs = (
            MbaSchemeConfig.objects.filter(department=dept, is_active=True)
            .select_related("department", "academic_year")
            .prefetch_related(
                "core_subjects",
                "tracks__major_pool_subjects",
                "tracks__minor_pool_subjects",
                "tracks__internship_pool_subjects",
            )
            .order_by("-academic_year__start_date", "semester", "id")
        )
        if ay:
            schemes_qs = schemes_qs.filter(academic_year=ay)
        if sem is not None:
            schemes_qs = schemes_qs.filter(semester=sem)

        schemes = [_serialize_scheme(s) for s in schemes_qs]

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

        base_sub_qs = _find_mba_active_subjects_qs(dept).order_by("semester_number", "code")
        if sem is not None:
            basket_filter = Q(
                basket_items__course_basket__academic_class__course__department=dept,
                basket_items__course_basket__semester_number=sem,
                basket_items__course_basket__is_active=True,
            )
            if ay is not None:
                basket_filter &= Q(basket_items__course_basket__academic_class__academic_year=ay)
            subjects_qs = (
                base_sub_qs.filter(
                    Q(course__department=dept, semester_number=sem) | basket_filter
                )
                .distinct()
                .order_by("semester_number", "code")
            )
        else:
            subjects_qs = base_sub_qs
        available_subjects = [_serialize_subject(s) for s in subjects_qs]

        return Response({
            "department": {
                "id": dept.id,
                "code": dept.code,
                "name": dept.name,
                "academic_level": AcademicLevel.PG,
            },
            "read_only": is_read_only,
            "schemes": schemes,
            "scheme": schemes[0] if (ay is not None and sem is not None and schemes) else None,
            "available_batches": available_batches,
            "available_semesters": [1, 2, 3, 4],
            "available_subjects": available_subjects,
        }, status=status.HTTP_200_OK)

    def post(self, request):
        dept, _ = _resolve_mba_dept_for_management(request, write=True)
        batch_val = request.data.get("batch") or request.data.get("academic_year_id") or request.data.get("academic_year")
        if not batch_val:
            return Response({"detail": "batch (or academic_year_id) is required."}, status=status.HTTP_400_BAD_REQUEST)
        ay = _resolve_batch_pg(batch_val)
        sem = _parse_pg_semester(request.data.get("semester"), required=True)

        if "is_common_flow" in request.data:
            is_common = bool(request.data.get("is_common_flow"))
        else:
            is_common = sem in (1, 2)

        if sem in (1, 2) and not is_common:
            return Response(
                {
                    "code": "COMMON_FLOW_REQUIRED",
                    "detail": "Semesters 1 and 2 must remain common-flow (is_common_flow=True).",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        valid_subjects, _, _, core_err = _parse_and_validate_mba_subject_ids(
            request.data.get("core_subject_ids", []),
            dept,
            field_name="core_subject_ids",
        )
        if core_err:
            return Response(core_err, status=status.HTTP_400_BAD_REQUEST)

        eval_map_raw = request.data.get("subject_evaluation_types")
        with transaction.atomic():
            if eval_map_raw is not None:
                ev_err = _apply_subject_evaluation_types(eval_map_raw, dept)
                if ev_err:
                    return Response(ev_err, status=status.HTTP_400_BAD_REQUEST)
            scheme, created = MbaSchemeConfig.objects.update_or_create(
                department=dept,
                academic_year=ay,
                semester=sem,
                defaults={"is_common_flow": is_common, "is_active": True},
            )
            if "core_subject_ids" in request.data:
                scheme.core_subjects.set(valid_subjects)

        scheme = (
            MbaSchemeConfig.objects.select_related("department", "academic_year")
            .prefetch_related(
                "core_subjects",
                "tracks__major_pool_subjects",
                "tracks__minor_pool_subjects",
                "tracks__internship_pool_subjects",
            )
            .get(pk=scheme.pk)
        )
        return Response(
            _serialize_scheme(scheme),
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


class MbaSchemeTracksUpdateView(APIView):
    """
    PUT /api/pg/mba/schemes/<scheme_id>/tracks/
    HOD/Admin endpoint to configure specialization tracks & pick counts for a non-common MBA scheme.
    """
    permission_classes = [IsAuthenticated]

    def put(self, request, scheme_id):
        scheme = (
            MbaSchemeConfig.objects.select_related("department", "academic_year")
            .filter(pk=scheme_id, is_active=True)
            .first()
        )
        if not scheme:
            raise NotFound("MBA scheme configuration not found.")

        dept, _ = _resolve_mba_dept_for_management(request, write=True)
        if scheme.department_id != dept.id:
            raise PermissionDenied("You cannot modify an MBA scheme belonging to another department.")

        if scheme.is_common_flow or scheme.semester in (1, 2):
            return Response(
                {
                    "code": "COMMON_FLOW_SCHEME",
                    "detail": "Semesters 1 & 2 common-flow schemes do not support specialization tracks.",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        raw_tracks = request.data.get("tracks")
        if not isinstance(raw_tracks, list):
            return Response({"detail": "tracks must be a list of track configurations."}, status=status.HTTP_400_BAD_REQUEST)

        track_ser = MbaTrackInputSerializer(data=raw_tracks, many=True)
        if not track_ser.is_valid():
            return Response({"detail": "Invalid track payload.", "errors": track_ser.errors}, status=status.HTTP_400_BAD_REQUEST)

        cleaned_tracks = track_ser.validated_data
        seen_codes = set()
        dept_subjects_map = {}
        for idx, t in enumerate(cleaned_tracks):
            code_u = t["code"].strip().upper()
            if code_u in seen_codes:
                return Response(
                    {
                        "code": "DUPLICATE_TRACK_CODE",
                        "field": f"tracks[{idx}].code",
                        "detail": f"Duplicate specialization track code '{code_u}' is not allowed.",
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            seen_codes.add(code_u)
            t["code"] = code_u
            t["name"] = t["name"].strip()

            _, maj_ids, maj_map, maj_err = _parse_and_validate_mba_subject_ids(
                t.get("major_pool_subject_ids", []),
                dept,
                field_name=f"tracks[{idx}].major_pool_subject_ids",
            )
            if maj_err:
                return Response(maj_err, status=status.HTTP_400_BAD_REQUEST)
            t["major_pool_subject_ids"] = maj_ids
            dept_subjects_map.update(maj_map)

            _, min_ids, min_map, min_err = _parse_and_validate_mba_subject_ids(
                t.get("minor_pool_subject_ids", []),
                dept,
                field_name=f"tracks[{idx}].minor_pool_subject_ids",
            )
            if min_err:
                return Response(min_err, status=status.HTTP_400_BAD_REQUEST)
            t["minor_pool_subject_ids"] = min_ids
            dept_subjects_map.update(min_map)

            _, intern_ids, intern_map, intern_err = _parse_and_validate_mba_subject_ids(
                t.get("internship_pool_subject_ids", []),
                dept,
                field_name=f"tracks[{idx}].internship_pool_subject_ids",
            )
            if intern_err:
                return Response(intern_err, status=status.HTTP_400_BAD_REQUEST)
            t["internship_pool_subject_ids"] = intern_ids
            dept_subjects_map.update(intern_map)

        has_core_update = "core_subject_ids" in request.data
        core_ids = []
        if has_core_update:
            _, core_ids, core_map, core_err = _parse_and_validate_mba_subject_ids(
                request.data.get("core_subject_ids", []),
                dept,
                field_name="core_subject_ids",
            )
            if core_err:
                return Response(core_err, status=status.HTTP_400_BAD_REQUEST)
            dept_subjects_map.update(core_map)

        eval_map_raw = request.data.get("subject_evaluation_types")
        with transaction.atomic():
            if eval_map_raw is not None:
                ev_err = _apply_subject_evaluation_types(eval_map_raw, dept)
                if ev_err:
                    return Response(ev_err, status=status.HTTP_400_BAD_REQUEST)
            if has_core_update:
                scheme.core_subjects.set([dept_subjects_map[sid] for sid in core_ids])

            existing_tracks = list(MbaSpecializationTrack.objects.filter(scheme=scheme))
            by_id = {et.id: et for et in existing_tracks}
            by_code = {et.code.upper(): et for et in existing_tracks}
            kept_ids = set()

            for item in cleaned_tracks:
                track_obj = None
                if item.get("id") and item["id"] in by_id:
                    track_obj = by_id[item["id"]]
                elif item["code"] in by_code:
                    track_obj = by_code[item["code"]]

                if track_obj:
                    track_obj.code = item["code"]
                    track_obj.name = item["name"]
                    track_obj.major_required_count = item["major_required_count"]
                    track_obj.minor_required_count = item["minor_required_count"]
                    track_obj.disallow_self_minor = item["disallow_self_minor"]
                    track_obj.is_active = True
                    track_obj.save()
                else:
                    track_obj = MbaSpecializationTrack.objects.create(
                        scheme=scheme,
                        code=item["code"],
                        name=item["name"],
                        major_required_count=item["major_required_count"],
                        minor_required_count=item["minor_required_count"],
                        disallow_self_minor=item["disallow_self_minor"],
                        is_active=True,
                    )

                kept_ids.add(track_obj.id)
                major_subs = [dept_subjects_map[sid] for sid in dict.fromkeys(item.get("major_pool_subject_ids", []))]
                minor_subs = [dept_subjects_map[sid] for sid in dict.fromkeys(item.get("minor_pool_subject_ids", []))]
                intern_subs = [dept_subjects_map[sid] for sid in dict.fromkeys(item.get("internship_pool_subject_ids", []))]
                track_obj.major_pool_subjects.set(major_subs)
                track_obj.minor_pool_subjects.set(minor_subs)
                track_obj.internship_pool_subjects.set(intern_subs)

            # Deactivate omitted tracks safely if referenced by enrollments, or delete if unreferenced
            for old_t in existing_tracks:
                if old_t.id not in kept_ids:
                    if old_t.major_enrollments.exists():
                        if old_t.is_active:
                            old_t.is_active = False
                            old_t.save(update_fields=["is_active", "updated_at"])
                    else:
                        old_t.delete()

        scheme = (
            MbaSchemeConfig.objects.select_related("department", "academic_year")
            .prefetch_related(
                "core_subjects",
                "tracks__major_pool_subjects",
                "tracks__minor_pool_subjects",
                "tracks__internship_pool_subjects",
            )
            .get(pk=scheme.pk)
        )
        return Response(_serialize_scheme(scheme), status=status.HTTP_200_OK)


def _resolve_mba_student_and_dept(request, require_student_for_write=False):
    """
    Resolves (mba_department, target_student_or_None) for selection-options & selection endpoints.
    Enforces strict MBA PG scoping and blocks cross-department or unauthorized callers with HTTP 403.
    """
    user = request.user
    if not user or not user.is_authenticated:
        raise PermissionDenied("Authentication required.")

    role = str(getattr(user, "role", "") or "").upper()
    req_student_id = request.query_params.get("student_id") or request.data.get("student_id")

    if role == CustomUser.Role.STUDENT:
        student = (
            StudentMaster.objects.select_related("department", "course", "user")
            .filter(user=user)
            .first()
        )
        if not student or not is_mba_pg_department(student.department):
            raise PermissionDenied("MBA specialization selection is restricted to PG MBA students.")
        if req_student_id and str(req_student_id).strip() != str(student.id):
            raise PermissionDenied("Students may only view or submit their own specialization selection.")
        return student.department, student

    if role == CustomUser.Role.TEACHER:
        # Check whether user belongs to MBA PG department and, for writes, is an active Class Teacher
        tp = getattr(user, "teacher_profile", None)
        tp_dept = getattr(tp, "department", None) if tp else None
        mba_ct_class = (
            AcademicClass.objects.filter(
                Q(class_teacher__user=user) | Q(class_teacher_mapping__faculty=user),
                is_active=True,
                academic_year__is_archived=False,
                course__department__academic_level=AcademicLevel.PG,
            )
            .select_related("course__department", "academic_year")
            .first()
        )
        ct_dept = (
            mba_ct_class.course.department
            if (mba_ct_class and mba_ct_class.course and is_mba_pg_department(mba_ct_class.course.department))
            else None
        )
        if require_student_for_write and not ct_dept:
            raise PermissionDenied("Only PG MBA Class Teachers or HODs may submit student selections.")

        dept = ct_dept or (tp_dept if is_mba_pg_department(tp_dept) else None)
        if not dept:
            mba_ta = (
                TeacherAssignment.objects.filter(teacher__user=user, is_active=True)
                .select_related("academic_class__course__department")
                .first()
            )
            if mba_ta and mba_ta.academic_class and mba_ta.academic_class.course:
                cand = mba_ta.academic_class.course.department
                if is_mba_pg_department(cand):
                    dept = cand
        if not dept:
            raise PermissionDenied("Access restricted strictly to PG MBA faculty.")

        student = None
        if req_student_id:
            student = StudentMaster.objects.select_related("department", "user").filter(id=req_student_id).first()
            if not student or student.department_id != dept.id:
                raise PermissionDenied("Requested student does not belong to your PG MBA department.")
            if require_student_for_write and mba_ct_class:
                in_batch = StudentAcademicEnrollment.objects.filter(
                    student=student,
                    academic_class__course=mba_ct_class.course,
                    academic_class__academic_year=mba_ct_class.academic_year,
                    status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
                ).exists()
                if not in_batch:
                    raise PermissionDenied("Selected student is not enrolled in your MBA class cohort.")
        elif require_student_for_write:
            raise ValidationError({"detail": "student_id is required when saving as Class Teacher."})
        return dept, student

    # HOD, PRINCIPAL (read-only), ADMIN
    dept, _ = _resolve_mba_dept_for_management(request, write=require_student_for_write)
    student = None
    if req_student_id:
        student = StudentMaster.objects.select_related("department", "user").filter(id=req_student_id).first()
        if not student:
            raise NotFound("Requested student not found.")
        if student.department_id != dept.id:
            raise PermissionDenied("Requested student does not belong to the PG MBA department.")
    elif require_student_for_write:
        raise ValidationError({"detail": "student_id is required when submitting on behalf of an MBA student."})
    return dept, student


def _resolve_scheme_for_selection(dept, batch_param, sem_param, scheme_id_param=None):
    base_qs = MbaSchemeConfig.objects.filter(
        department=dept,
        is_active=True,
    ).select_related("department", "academic_year").prefetch_related(
        "core_subjects",
        "tracks__major_pool_subjects",
        "tracks__minor_pool_subjects",
    )

    if scheme_id_param:
        if not str(scheme_id_param).isdigit():
            raise ValidationError({"detail": "scheme_id must be a valid integer ID."})
        scheme = base_qs.filter(id=int(scheme_id_param)).first()
        if not scheme:
            raise NotFound("Requested MBA scheme was not found for this department.")
        return scheme

    ay = _resolve_batch_pg(batch_param)
    sem = _parse_pg_semester(sem_param, required=False)

    qs = base_qs
    if ay:
        qs = qs.filter(academic_year=ay)
    if sem is not None:
        qs = qs.filter(semester=sem)

    scheme = qs.first()
    if not scheme:
        raise NotFound("No active MBA scheme found for the specified batch and semester.")
    return scheme


class MbaSelectionOptionsView(APIView):
    """
    GET /api/pg/mba/selection-options/?batch=<batch>&semester=<sem>
    Returns semester scheme metadata, shared core subjects, configurable Major tracks,
    and per-track eligible Minor pools enforcing disallow_self_minor.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        dept, student = _resolve_mba_student_and_dept(request, require_student_for_write=False)

        batch_param = request.query_params.get("batch") or request.query_params.get("academic_year")
        sem_param = request.query_params.get("semester")
        scheme_id_param = request.query_params.get("scheme_id")

        if not batch_param and student:
            enr = (
                StudentAcademicEnrollment.objects.filter(
                    student=student,
                    status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
                )
                .select_related("academic_class__academic_year")
                .order_by("-academic_class__year_number", "-created_at")
                .first()
            )
            if enr and enr.academic_class and enr.academic_class.academic_year:
                batch_param = enr.academic_class.academic_year_id
                if not sem_param:
                    sem_param = enr.academic_class.current_semester

        scheme = _resolve_scheme_for_selection(dept, batch_param, sem_param, scheme_id_param=scheme_id_param)
        scheme_data = _serialize_scheme(scheme)

        current_selection = None
        if student:
            existing = (
                MbaStudentEnrollment.objects.filter(student=student, scheme=scheme)
                .select_related("major_track", "scheme__academic_year")
                .prefetch_related("selected_minor_subjects")
                .first()
            )
            if existing:
                current_selection = _serialize_enrollment(existing)

        roster = []
        if getattr(request.user, "role", "") != CustomUser.Role.STUDENT:
            batch_enrs = list(
                StudentAcademicEnrollment.objects.filter(
                    academic_class__course__department=dept,
                    academic_class__academic_year=scheme.academic_year,
                    status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
                )
                .select_related("student__user", "academic_class")
                .order_by("-academic_class__year_number", "roll_number", "student__admission_number")
            )
            stu_ids = [e.student_id for e in batch_enrs if e.student_id]
            mba_enr_by_stu = {}
            if stu_ids:
                for mba_e in (
                    MbaStudentEnrollment.objects.filter(scheme=scheme, student_id__in=stu_ids)
                    .select_related("major_track", "scheme__academic_year")
                    .prefetch_related("selected_minor_subjects")
                ):
                    mba_enr_by_stu[mba_e.student_id] = mba_e
            seen_stu = set()
            for enr in batch_enrs:
                if not enr.student_id or enr.student_id in seen_stu:
                    continue
                seen_stu.add(enr.student_id)
                st = enr.student
                u = st.user if st else None
                mba_e = mba_enr_by_stu.get(st.id)
                ser_mba = _serialize_enrollment(mba_e) if mba_e else None
                is_reg = bool(ser_mba) or bool(scheme_data["is_common_flow"])
                roster.append({
                    "student_id": str(st.id),
                    "enrollment_id": enr.id,
                    "full_name": (u.get_full_name() or u.username) if u else st.admission_number,
                    "admission_number": st.admission_number or "",
                    "roll_number": enr.roll_number or "",
                    "status": "Registered" if is_reg else "Pending",
                    "is_registered": is_reg,
                    "major_track_id": ser_mba["major_track_id"] if ser_mba else None,
                    "major_track_code": ser_mba["major_track_code"] if ser_mba else None,
                    "major_track_name": ser_mba["major_track_name"] if ser_mba else None,
                    "selected_minor_subject_ids": ser_mba["selected_minor_subject_ids"] if ser_mba else [],
                    "selected_minor_subjects": ser_mba["selected_minor_subjects"] if ser_mba else [],
                    "total_papers": ser_mba["total_papers"] if ser_mba else len(scheme_data["core_subjects"]),
                })

        # Attach primary approved faculty name per subject for read-only display
        ac, _ = _resolve_mba_cohort_class_and_basket(dept, scheme, create_if_missing=False)
        faculty_by_sub = {}
        if ac:
            for ta in (
                TeacherAssignment.objects.filter(
                    academic_class=ac,
                    is_active=True,
                    approval_status="APPROVED",
                )
                .select_related("teacher__user")
                .order_by("-is_primary", "id")
            ):
                if ta.subject_id not in faculty_by_sub and ta.teacher and ta.teacher.user:
                    faculty_by_sub[ta.subject_id] = (
                        ta.teacher.user.get_full_name() or ta.teacher.user.username
                    ).strip()

        def _attach_faculty(rows):
            for r in rows:
                sid = r.get("subject_id") or r.get("id")
                r["faculty_name"] = faculty_by_sub.get(sid) or "Faculty Assignment Pending"
            return rows

        _attach_faculty(scheme_data["core_subjects"])
        for t_row in scheme_data["tracks"]:
            _attach_faculty(t_row.get("major_pool_subjects", []))
            _attach_faculty(t_row.get("minor_pool_subjects", []))
            _attach_faculty(t_row.get("eligible_minor_subjects", []))

        return Response({
            "department": {
                "id": dept.id,
                "code": dept.code,
                "name": dept.name,
                "academic_level": AcademicLevel.PG,
            },
            "scheme_id": scheme.id,
            "scheme": scheme_data,
            "is_common_flow": scheme_data["is_common_flow"],
            "requires_specialization": scheme_data["requires_specialization"],
            "core_subjects": scheme_data["core_subjects"],
            "tracks": [] if scheme_data["is_common_flow"] else scheme_data["tracks"],
            "current_selection": current_selection,
            "roster": roster,
        }, status=status.HTTP_200_OK)


class MbaSelectionSubmitView(APIView):
    """
    POST /api/pg/mba/selection/
    Submits or updates a PG MBA student's specialization track & selected minor papers.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        dept, student = _resolve_mba_student_and_dept(request, require_student_for_write=True)

        scheme_id_param = request.data.get("scheme_id")
        batch_param = request.data.get("batch") or request.data.get("academic_year") or request.data.get("academic_year_id")
        sem_param = request.data.get("semester")

        if not scheme_id_param and not batch_param and student:
            enr = (
                StudentAcademicEnrollment.objects.filter(
                    student=student,
                    status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
                )
                .select_related("academic_class__academic_year")
                .order_by("-academic_class__year_number", "-created_at")
                .first()
            )
            if enr and enr.academic_class and enr.academic_class.academic_year:
                batch_param = enr.academic_class.academic_year_id
                if not sem_param:
                    sem_param = enr.academic_class.current_semester

        scheme = _resolve_scheme_for_selection(dept, batch_param, sem_param, scheme_id_param=scheme_id_param)

        major_track_id = request.data.get("major_track_id")
        raw_minor_ids = request.data.get("selected_minor_subject_ids")
        if raw_minor_ids is None:
            raw_minor_ids = request.data.get("minor_subject_ids")
        if raw_minor_ids is None:
            raw_minor_ids = []

        try:
            major_track, valid_minor_ids = validate_mba_selection_rules(
                scheme,
                major_track_id,
                raw_minor_ids,
                student=student,
            )
        except _MbaErrorResponse as err:
            payload = {
                "code": err.code,
                "field": err.field,
                "detail": err.detail,
            }
            if err.field:
                payload["errors"] = {err.field: [err.detail]}
            return Response(payload, status=err.http_status)

        status_val = str(request.data.get("status") or MbaStudentEnrollment.Status.SUBMITTED).strip().upper()
        if status_val not in set(MbaStudentEnrollment.Status.values):
            return Response(
                {
                    "code": "INVALID_STATUS",
                    "field": "status",
                    "detail": f"Invalid status '{status_val}'.",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        minor_subjects = list(Subject.objects.filter(id__in=valid_minor_ids, is_active=True))

        with transaction.atomic():
            enrollment, created = MbaStudentEnrollment.objects.update_or_create(
                student=student,
                scheme=scheme,
                defaults={
                    "major_track": major_track,
                    "status": status_val,
                },
            )
            enrollment.selected_minor_subjects.set(minor_subjects)

            # Ensure active StudentAcademicEnrollment on target class ac and materialize all effective subjects
            ac, basket = _resolve_mba_cohort_class_and_basket(dept, scheme, create_if_missing=True)
            _sync_mba_student_enrollment_to_basket(
                student=student,
                dept=dept,
                scheme=scheme,
                mba_enrollment=enrollment,
                ac=ac,
                basket=basket,
            )

        enrollment = (
            MbaStudentEnrollment.objects.select_related("major_track", "scheme__academic_year", "student")
            .prefetch_related("selected_minor_subjects")
            .get(pk=enrollment.pk)
        )
        return Response(
            {
                "message": "MBA specialization and minor course selection saved successfully.",
                "enrollment": _serialize_enrollment(enrollment),
            },
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


def _get_teacher_display_name(tp):
    if not tp:
        return None
    u = getattr(tp, "user", None)
    if u:
        return (u.get_full_name() or u.username).strip()
    return f"Faculty #{tp.id}"


class MbaSchemeAllocationsView(APIView):
    """
    GET  /api/pg/mba/allocations/?batch=<batch>&semester=<sem>
    POST /api/pg/mba/allocations/
    Isolated PG MBA Faculty Subject Allocation grouped into Common Core + per-Track Major/Minor.
    Persists real CourseBasket/CourseBasketItem/TeacherAssignment rows so assigned subjects appear
    immediately inside the respective Subject Teacher portals.
    """
    permission_classes = [IsAuthenticated]

    def _collect_scheme_subjects(self, scheme):
        groups = []
        subject_meta = {}
        core_subs = [s for s in scheme.core_subjects.all() if s.is_active]
        for s in core_subs:
            subject_meta[s.id] = (s, CourseBasketItem.PaperType.CORE)

        tracks_list = [t for t in scheme.tracks.all() if t.is_active] if not scheme.is_common_flow else []
        for t in tracks_list:
            for s in t.major_pool_subjects.all():
                if s.is_active:
                    subject_meta.setdefault(s.id, (s, CourseBasketItem.PaperType.CORE))
            for s in t.minor_pool_subjects.all():
                if s.is_active:
                    subject_meta.setdefault(s.id, (s, CourseBasketItem.PaperType.MINOR_1))
            for s in t.internship_pool_subjects.all():
                if s.is_active:
                    subject_meta.setdefault(s.id, (s, CourseBasketItem.PaperType.CORE))
        return core_subs, tracks_list, subject_meta

    def _build_allocations_payload(self, dept, scheme, is_read_only):
        scheme_data = _serialize_scheme(scheme)
        core_subs, tracks_list, subject_meta = self._collect_scheme_subjects(scheme)
        ac, _ = _resolve_mba_cohort_class_and_basket(dept, scheme, create_if_missing=False)

        tas_by_subj = {}
        if ac and subject_meta:
            tas = (
                TeacherAssignment.objects.filter(
                    academic_class=ac,
                    subject_id__in=list(subject_meta.keys()),
                    target_department__isnull=True,
                )
                .filter(Q(is_active=True) | Q(approval_status__in=["PENDING", "DRAFT"]))
                .select_related("teacher__user", "teacher__department")
                .order_by("-is_primary", "id")
            )
            for ta in tas:
                tas_by_subj.setdefault(ta.subject_id, []).append(ta)

        def _enrich_paper(sub, category_label):
            row = _serialize_subject(sub)
            row["paper_category"] = category_label
            tas = tas_by_subj.get(sub.id, [])
            assigned = []
            for ta in tas:
                assigned.append({
                    "assignment_id": ta.id,
                    "teacher_id": ta.teacher_id,
                    "teacher_name": _get_teacher_display_name(ta.teacher),
                    "is_primary": bool(ta.is_primary),
                    "approval_status": ta.approval_status,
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
            row["assigned_teacher_id"] = primary_teacher_id
            row["assigned_teacher_name"] = primary["teacher_name"] if primary else None
            row["approval_status"] = primary["approval_status"] if primary else None
            row["is_allocated"] = len(assigned) > 0
            return row

        common_core = [_enrich_paper(s, "COMMON_CORE") for s in core_subs]
        grouped_tracks = []
        for t in tracks_list:
            grouped_tracks.append({
                "id": t.id,
                "code": t.code,
                "name": t.name,
                "major_required_count": t.major_required_count,
                "minor_required_count": t.minor_required_count,
                "disallow_self_minor": t.disallow_self_minor,
                "major_papers": [_enrich_paper(s, "MAJOR") for s in t.major_pool_subjects.all() if s.is_active],
                "minor_papers": [_enrich_paper(s, "MINOR") for s in t.minor_pool_subjects.all() if s.is_active],
                "internship_papers": [_enrich_paper(s, "INTERNSHIP") for s in t.internship_pool_subjects.all() if s.is_active],
            })

        return {
            "department": {
                "id": dept.id,
                "code": dept.code,
                "name": dept.name,
                "academic_level": AcademicLevel.PG,
            },
            "read_only": is_read_only,
            "scheme_id": scheme.id,
            "academic_class_id": ac.id if ac else None,
            "batch_name": scheme.academic_year.name,
            "semester": scheme.semester,
            "is_common_flow": bool(scheme.is_common_flow),
            "scheme": scheme_data,
            "common_core": common_core,
            "tracks": grouped_tracks,
        }

    def get(self, request):
        dept, is_read_only = _resolve_mba_dept_for_management(request, write=False)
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
            MbaSchemeConfig.objects.filter(department=dept, is_active=True)
            .select_related("department", "academic_year")
            .prefetch_related(
                "core_subjects",
                "tracks__major_pool_subjects",
                "tracks__minor_pool_subjects",
                "tracks__internship_pool_subjects",
            )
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
                "read_only": is_read_only,
                "scheme": None,
                "scheme_id": None,
                "common_core": [],
                "tracks": [],
                "available_batches": available_batches,
                "available_semesters": [1, 2, 3, 4],
            }, status=status.HTTP_200_OK)

        payload = self._build_allocations_payload(dept, scheme, is_read_only)
        payload["available_batches"] = available_batches
        payload["available_semesters"] = [1, 2, 3, 4]
        return Response(payload, status=status.HTTP_200_OK)

    def post(self, request):
        from django.utils import timezone

        dept, _ = _resolve_mba_dept_for_management(request, write=True)
        scheme_id_param = request.data.get("scheme_id")
        batch_param = request.data.get("batch") or request.data.get("academic_year") or request.data.get("academic_year_id")
        sem_param = request.data.get("semester")
        scheme = _resolve_scheme_for_selection(dept, batch_param, sem_param, scheme_id_param=scheme_id_param)

        raw_allocs = request.data.get("allocations")
        if not isinstance(raw_allocs, list):
            return Response({"detail": "allocations must be a list."}, status=status.HTTP_400_BAD_REQUEST)

        _, _, subject_meta = self._collect_scheme_subjects(scheme)
        if not subject_meta:
            return Response(
                {"detail": "Configure MBA scheme subjects before assigning faculty."},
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
                    {"code": "OUT_OF_POOL_SUBJECT", "detail": f"Subject ID {sid} is not part of this MBA scheme."},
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

            # When is_shared is false, keep only the single designated primary teacher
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
            ac, basket = _resolve_mba_cohort_class_and_basket(dept, scheme, create_if_missing=True)
            now = timezone.now()

            # Ensure CourseBasketItem exists and is active for every paper in this scheme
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

            # Sync TeacherAssignments cleanly per subject in the scheme
            for sid, (tids, primary_tid) in requested_by_subj.items():
                sub = subject_meta[sid][0]
                cbi = cbi_by_subj[sid]
                desired_set = set(tids)

                # Deactivate superseded assignments and clear stale pending/draft approvals for this (class, subject)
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

            # Ensure all already-registered MBA students in this scheme have active StudentSubjectEnrollments on ac/basket
            for existing_mba_e in (
                MbaStudentEnrollment.objects.filter(scheme=scheme)
                .exclude(status=MbaStudentEnrollment.Status.WITHDRAWN)
                .select_related("student", "major_track")
                .prefetch_related("selected_minor_subjects")
            ):
                _sync_mba_student_enrollment_to_basket(
                    student=existing_mba_e.student,
                    dept=dept,
                    scheme=scheme,
                    mba_enrollment=existing_mba_e,
                    ac=ac,
                    basket=basket,
                )

        payload = self._build_allocations_payload(dept, scheme, False)
        payload["message"] = "MBA subject faculty allocations saved successfully."
        return Response(payload, status=status.HTTP_200_OK)


class MbaTrackRosterView(APIView):
    """
    GET /api/pg/mba/track-roster/?batch=<batch>&semester=<sem>
    Inter-Departmental (Specialization Track & Cross-Track Minor) student roster for PG MBA HOD,
    Class Teacher, and read-only Principal/Admin. No External UG department leakage.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        role = str(getattr(request.user, "role", "") or "").upper()
        if role in (CustomUser.Role.STUDENT, CustomUser.Role.PARENT):
            raise PermissionDenied("Track roster is restricted to MBA faculty, HOD, and leadership.")

        dept, _ = _resolve_mba_student_and_dept(request, require_student_for_write=False)
        batch_param = request.query_params.get("batch") or request.query_params.get("academic_year")
        sem_param = request.query_params.get("semester")

        batches_qs = AcademicYear.objects.filter(
            academic_level=AcademicLevel.PG,
            is_archived=False,
        ).order_by("-start_date", "-id")
        available_batches = [
            {"id": b.id, "name": b.name, "is_current": b.is_current}
            for b in batches_qs
        ]

        ay = _resolve_batch_pg(batch_param)
        sem = _parse_pg_semester(sem_param, required=False)

        scheme_qs = (
            MbaSchemeConfig.objects.filter(department=dept, is_active=True)
            .select_related("department", "academic_year")
            .prefetch_related(
                "core_subjects",
                "tracks__major_pool_subjects",
                "tracks__minor_pool_subjects",
            )
            .order_by("-academic_year__start_date", "-semester", "id")
        )
        if ay:
            scheme_qs = scheme_qs.filter(academic_year=ay)
        if sem is not None:
            scheme_qs = scheme_qs.filter(semester=sem)
        else:
            spec_scheme = scheme_qs.filter(is_common_flow=False).first()
            if spec_scheme:
                scheme_qs = scheme_qs.filter(pk=spec_scheme.pk)

        scheme = scheme_qs.first()
        if not scheme:
            return Response({
                "department": {
                    "id": dept.id,
                    "code": dept.code,
                    "name": dept.name,
                    "academic_level": AcademicLevel.PG,
                },
                "scheme_id": None,
                "batch_name": ay.name if ay else (available_batches[0]["name"] if available_batches else ""),
                "semester": sem or 3,
                "is_common_flow": False,
                "available_batches": available_batches,
                "available_semesters": [1, 2, 3, 4],
                "tracks": [],
                "unregistered_students": [],
                "summary": {
                    "total_students": 0,
                    "registered_count": 0,
                    "pending_count": 0,
                    "track_count": 0,
                },
            }, status=status.HTTP_200_OK)

        # Cohort enrollment queryset (scoped to MBA Class Teacher cohort if caller is TEACHER)
        batch_enrs_qs = StudentAcademicEnrollment.objects.filter(
            academic_class__course__department=dept,
            academic_class__academic_year=scheme.academic_year,
            status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
        )
        if role == CustomUser.Role.TEACHER:
            ct_class = (
                AcademicClass.objects.filter(
                    Q(class_teacher__user=request.user) | Q(class_teacher_mapping__faculty=request.user),
                    is_active=True,
                    course__department=dept,
                    academic_year=scheme.academic_year,
                )
                .order_by("-year_number", "id")
                .first()
            )
            if ct_class:
                batch_enrs_qs = batch_enrs_qs.filter(academic_class__academic_year=ct_class.academic_year)

        batch_enrs = list(
            batch_enrs_qs.select_related("student__user", "academic_class")
            .order_by("-academic_class__year_number", "roll_number", "student__admission_number")
        )
        stu_rows_by_id = {}
        for enr in batch_enrs:
            if enr.student_id and enr.student_id not in stu_rows_by_id:
                stu_rows_by_id[enr.student_id] = enr

        enrollments = list(
            MbaStudentEnrollment.objects.filter(scheme=scheme)
            .exclude(status=MbaStudentEnrollment.Status.WITHDRAWN)
            .select_related("student__user", "major_track")
            .prefetch_related("selected_minor_subjects")
        )
        enr_by_stu = {e.student_id: e for e in enrollments}

        # Map each minor Subject ID -> list of track objects that offer it in their minor_pool
        active_tracks = [t for t in scheme.tracks.all() if t.is_active]
        tracks_by_minor_sub = {}
        for t in active_tracks:
            for sub in t.minor_pool_subjects.all():
                if sub.is_active:
                    tracks_by_minor_sub.setdefault(sub.id, []).append(t)

        track_data_by_id = {}
        for t in active_tracks:
            track_data_by_id[t.id] = {
                "id": t.id,
                "code": t.code,
                "name": t.name,
                "major_required_count": t.major_required_count,
                "minor_required_count": t.minor_required_count,
                "major_pool_count": len([s for s in t.major_pool_subjects.all() if s.is_active]),
                "minor_pool_count": len([s for s in t.minor_pool_subjects.all() if s.is_active]),
                "major_students": [],
                "minor_takers": [],
            }

        unregistered_students = []
        for sid, ac_enr in stu_rows_by_id.items():
            st = ac_enr.student
            u = st.user if st else None
            full_name = (u.get_full_name() or u.username) if u else (st.admission_number or f"Student {sid}")
            mba_e = enr_by_stu.get(sid)

            if not mba_e or not mba_e.major_track_id or mba_e.major_track_id not in track_data_by_id:
                unregistered_students.append({
                    "student_id": str(sid),
                    "roll_number": ac_enr.roll_number or "",
                    "admission_number": st.admission_number or "",
                    "full_name": full_name,
                    "status": "Registered" if scheme.is_common_flow else "Pending",
                })
                continue

            maj_track = mba_e.major_track
            minor_choices = []
            taken_by_source_track = {}

            for min_sub in mba_e.selected_minor_subjects.all():
                if not min_sub.is_active:
                    continue
                candidate_sources = tracks_by_minor_sub.get(min_sub.id, [])
                # Prefer a source track distinct from student's own major track
                src_track = next(
                    (ct for ct in candidate_sources if ct.id != maj_track.id),
                    candidate_sources[0] if candidate_sources else None,
                )
                sub_entry = {
                    "subject_id": min_sub.id,
                    "code": min_sub.code,
                    "name": min_sub.name,
                    "source_track_id": src_track.id if src_track else None,
                    "source_track_code": src_track.code if src_track else None,
                    "source_track_name": src_track.name if src_track else "Other Track",
                }
                minor_choices.append(sub_entry)
                if src_track and src_track.id in track_data_by_id:
                    taken_by_source_track.setdefault(src_track.id, []).append(sub_entry)

            track_data_by_id[maj_track.id]["major_students"].append({
                "student_id": str(sid),
                "roll_number": ac_enr.roll_number or "",
                "admission_number": st.admission_number or "",
                "full_name": full_name,
                "major_track_id": maj_track.id,
                "major_track_code": maj_track.code,
                "major_track_name": maj_track.name,
                "minor_choices": minor_choices,
                "status": mba_e.status,
            })

            for src_tid, subs_taken in taken_by_source_track.items():
                track_data_by_id[src_tid]["minor_takers"].append({
                    "student_id": str(sid),
                    "roll_number": ac_enr.roll_number or "",
                    "admission_number": st.admission_number or "",
                    "full_name": full_name,
                    "home_major_track_id": maj_track.id,
                    "home_major_track_code": maj_track.code,
                    "home_major_track_name": maj_track.name,
                    "taken_minor_subjects": subs_taken,
                })

        tracks_out = list(track_data_by_id.values())
        total_students = len(stu_rows_by_id)
        registered_count = total_students if scheme.is_common_flow else (total_students - len(unregistered_students))

        return Response({
            "department": {
                "id": dept.id,
                "code": dept.code,
                "name": dept.name,
                "academic_level": AcademicLevel.PG,
            },
            "scheme_id": scheme.id,
            "batch_name": scheme.academic_year.name,
            "semester": scheme.semester,
            "is_common_flow": bool(scheme.is_common_flow),
            "available_batches": available_batches,
            "available_semesters": [1, 2, 3, 4],
            "tracks": tracks_out,
            "unregistered_students": unregistered_students,
            "summary": {
                "total_students": total_students,
                "registered_count": registered_count,
                "pending_count": max(0, total_students - registered_count),
                "track_count": len(tracks_out),
            },
        }, status=status.HTTP_200_OK)
