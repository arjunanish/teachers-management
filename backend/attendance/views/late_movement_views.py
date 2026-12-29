from datetime import date as dt_date, datetime, time as dt_time
from django.db.models import Q
from django.utils import timezone
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import CustomUser
from academics.models import AcademicClass, Department
from common.utils import (
    get_active_hod_department,
    get_hod_managed_department_ids,
    resolve_hod_stream_context,
)
from faculty.models import (
    ApprovalStatusChoices,
    ClassTeacherAssignment,
    FacultyLeaveRequest,
    TeacherProfile,
)
from faculty.views.utils import resolve_active_class_for_class_teacher
from students.models import (
    ParentStudentLink,
    StudentAcademicEnrollment,
    StudentMaster,
)
from ..models import LateRecord, MovementRequest
from ..services import ensure_late_records_backfilled


def _parse_time_input(raw_val):
    if not raw_val:
        return None
    val = str(raw_val).strip()
    for fmt in ("%H:%M", "%H:%M:%S", "%I:%M %p", "%I:%M%p"):
        try:
            return datetime.strptime(val, fmt).time()
        except ValueError:
            continue
    return None


def _format_time_disp(t_obj):
    if not t_obj:
        return "—"
    return t_obj.strftime("%I:%M %p").lstrip("0")


def _format_duration(mins):
    if mins is None:
        return "—"
    m = int(mins)
    if m < 60:
        return f"{m} min"
    hrs, rem = divmod(m, 60)
    return f"{hrs}h {rem}m" if rem else f"{hrs}h"


def _get_student_batch_class_teachers(student, academic_class=None):
    """
    Returns (list_of_teacher_profile_ids, list_of_user_ids) of designated Class Teachers
    for the student's batch/cohort.
    """
    ac = academic_class
    if not ac:
        enr = (
            StudentAcademicEnrollment.objects.filter(
                student=student,
                status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
            )
            .select_related("academic_class")
            .first()
        )
        ac = enr.academic_class if enr else None
    if not ac:
        return set(), set()

    batch_classes = list(
        AcademicClass.objects.filter(
            course_id=ac.course_id,
            academic_year_id=ac.academic_year_id,
            is_active=True,
        ).select_related("class_teacher__user")
    )
    tp_ids = set()
    user_ids = set()
    for bc in batch_classes:
        if bc.class_teacher_id:
            tp_ids.add(bc.class_teacher_id)
            if bc.class_teacher and bc.class_teacher.user_id:
                user_ids.add(bc.class_teacher.user_id)

    for cta in ClassTeacherAssignment.objects.filter(
        academic_class__in=batch_classes
    ).select_related("faculty__teacher_profile"):
        if cta.faculty_id:
            user_ids.add(cta.faculty_id)
            tp = getattr(cta.faculty, "teacher_profile", None)
            if tp:
                tp_ids.add(tp.id)

    return tp_ids, user_ids


def _is_class_teacher_on_leave_for_date(ct_tp_ids, target_date):
    if not ct_tp_ids:
        return False
    check_dates = [target_date] if target_date else [timezone.localdate()]
    today_dt = timezone.localdate()
    if today_dt not in check_dates:
        check_dates.append(today_dt)

    for d in check_dates:
        if (
            FacultyLeaveRequest.objects.filter(
                requester_id__in=ct_tp_ids,
                hod_status=ApprovalStatusChoices.APPROVED,
                from_date__lte=d,
                to_date__gte=d,
            )
            .exclude(principal_status=ApprovalStatusChoices.REJECTED)
            .exists()
        ):
            return True
    return False


def _evaluate_movement_reviewer(user, movement_obj):
    """
    Evaluates strict RBAC & fallback approval eligibility for a MovementRequest.
    Returns dict: {can_review, is_student_ct, is_dept_hod, is_same_dept_faculty, ct_on_leave, role_label, deny_reason}
    """
    role = getattr(user, "role", "")
    if role in (CustomUser.Role.STUDENT, CustomUser.Role.PARENT, CustomUser.Role.PRINCIPAL):
        return {
            "can_review": False,
            "is_student_ct": False,
            "is_dept_hod": False,
            "is_same_dept_faculty": False,
            "ct_on_leave": False,
            "role_label": "",
            "deny_reason": "Only authorized faculty, Class Teacher, or HOD can approve movement requests.",
        }

    ct_tp_ids, ct_user_ids = _get_student_batch_class_teachers(
        movement_obj.student, movement_obj.academic_class
    )
    ct_on_leave = _is_class_teacher_on_leave_for_date(ct_tp_ids, movement_obj.movement_date)
    is_student_ct = user.id in ct_user_ids

    if role == CustomUser.Role.ADMIN:
        return {
            "can_review": True,
            "is_student_ct": False,
            "is_dept_hod": False,
            "is_same_dept_faculty": False,
            "ct_on_leave": ct_on_leave,
            "role_label": "Admin",
            "deny_reason": "",
        }

    if role == CustomUser.Role.HOD:
        managed_ids = get_hod_managed_department_ids(user, raise_exception=False)
        is_dept_hod = movement_obj.department_id in managed_ids
        if not is_dept_hod:
            return {
                "can_review": False,
                "is_student_ct": False,
                "is_dept_hod": False,
                "is_same_dept_faculty": False,
                "ct_on_leave": ct_on_leave,
                "role_label": "HOD",
                "deny_reason": "You cannot review movement requests for students outside your department.",
            }
        return {
            "can_review": True,
            "is_student_ct": is_student_ct,
            "is_dept_hod": True,
            "is_same_dept_faculty": True,
            "ct_on_leave": ct_on_leave,
            "role_label": "HOD",
            "deny_reason": "",
        }

    if role == CustomUser.Role.TEACHER:
        profile = TeacherProfile.objects.filter(user=user, is_active=True).select_related("department").first()
        is_same_dept = bool(profile and profile.department_id == movement_obj.department_id)
        if is_student_ct:
            return {
                "can_review": True,
                "is_student_ct": True,
                "is_dept_hod": False,
                "is_same_dept_faculty": is_same_dept,
                "ct_on_leave": ct_on_leave,
                "role_label": "Class Teacher",
                "deny_reason": "",
            }
        if not is_same_dept:
            return {
                "can_review": False,
                "is_student_ct": False,
                "is_dept_hod": False,
                "is_same_dept_faculty": False,
                "ct_on_leave": ct_on_leave,
                "role_label": "Subject Teacher",
                "deny_reason": "Access denied: Only faculty belonging to the student's own department may review movement requests.",
            }

        fallback_active = (
            ct_on_leave
            or bool(movement_obj.allow_department_fallback)
            or (len(ct_user_ids) == 0)
        )
        if not fallback_active:
            return {
                "can_review": False,
                "is_student_ct": False,
                "is_dept_hod": False,
                "is_same_dept_faculty": True,
                "ct_on_leave": ct_on_leave,
                "role_label": "Subject Teacher",
                "deny_reason": "Pending Class Teacher review (same-department fallback activates when the Class Teacher is on leave or fallback is enabled).",
            }
        return {
            "can_review": True,
            "is_student_ct": False,
            "is_dept_hod": False,
            "is_same_dept_faculty": True,
            "ct_on_leave": ct_on_leave,
            "role_label": "Subject Teacher",
            "deny_reason": "",
        }

    return {
        "can_review": False,
        "is_student_ct": False,
        "is_dept_hod": False,
        "is_same_dept_faculty": False,
        "ct_on_leave": False,
        "role_label": "",
        "deny_reason": "Unauthorized role.",
    }


def _serialize_movement(obj, viewer_user=None):
    st = obj.student
    u = st.user if st else None
    enr = obj.enrollment
    dept = obj.department
    ac = obj.academic_class or (enr.academic_class if enr else None)
    batch_name = ac.academic_year.name if (ac and ac.academic_year) else ""
    course_name = ac.course.name if (ac and ac.course) else ""
    course_code = ac.course.code if (ac and ac.course) else ""

    approver_name = ""
    if obj.approved_by:
        approver_name = obj.approved_by.get_full_name() or obj.approved_by.username
    creator_name = ""
    if obj.created_by:
        creator_name = obj.created_by.get_full_name() or obj.created_by.username

    approved_by_display = ""
    if obj.status == MovementRequest.Status.APPROVED and approver_name:
        role_suffix = f" ({obj.approved_by_role})" if obj.approved_by_role else ""
        approved_by_display = f"Approved by {approver_name}{role_suffix}"
    elif obj.status == MovementRequest.Status.REJECTED and approver_name:
        role_suffix = f" ({obj.approved_by_role})" if obj.approved_by_role else ""
        approved_by_display = f"Rejected by {approver_name}{role_suffix}"

    rev_info = (
        _evaluate_movement_reviewer(viewer_user, obj)
        if viewer_user and obj.status == MovementRequest.Status.PENDING
        else {"can_review": False, "ct_on_leave": False}
    )

    from accounts.principal_portal_helpers import resolve_department_academic_level

    mv_level = (
        "PG"
        if (ac and getattr(ac, "academic_level", None) == "PG")
        else (
            resolve_department_academic_level(dept or (ac.course.department if (ac and ac.course) else None))
            if (dept or (ac and ac.course and ac.course.department))
            else (getattr(obj, "academic_level", "UG") or "UG")
        )
    )

    return {
        "id": obj.id,
        "student_id": str(st.id) if st else None,
        "student_name": (u.get_full_name() or u.username) if u else "Student",
        "roll_number": (enr.roll_number if enr else "") or (st.admission_number if st else ""),
        "admission_number": st.admission_number if st else "",
        "register_number": (st.register_number or st.admission_number) if st else "",
        "department_id": dept.id if dept else None,
        "department_code": dept.code if dept else "",
        "department_name": dept.name if dept else "",
        "academic_level": mv_level,
        "academic_class_id": ac.id if ac else None,
        "class_name": str(ac) if ac else "",
        "batch_name": batch_name,
        "year_number": ac.year_number if ac else None,
        "course_name": course_name,
        "course_code": course_code,
        "semester_number": obj.semester_number,
        "movement_date": obj.movement_date.isoformat(),
        "exit_time": obj.exit_time.strftime("%H:%M") if obj.exit_time else None,
        "exit_time_display": _format_time_disp(obj.exit_time),
        "return_time_or_session": obj.return_time_or_session,
        "reason": obj.reason,
        "status": obj.status,
        "allow_department_fallback": obj.allow_department_fallback,
        "class_teacher_on_leave": bool(rev_info.get("ct_on_leave", False)),
        "can_review": bool(rev_info.get("can_review", False) and obj.status == MovementRequest.Status.PENDING),
        "created_by_name": creator_name,
        "created_by_role": obj.created_by_role,
        "approved_by_name": approver_name,
        "approved_by_role": obj.approved_by_role,
        "approved_by_display": approved_by_display,
        "approved_at": obj.approved_at.isoformat() if obj.approved_at else None,
        "approval_remarks": obj.approval_remarks,
        "created_at": obj.created_at.isoformat() if obj.created_at else None,
    }


def _serialize_late_record(obj):
    st = obj.student
    u = st.user if st else None
    enr = obj.enrollment
    dept = obj.department
    ac = obj.academic_class or (enr.academic_class if enr else None)
    sub = obj.subject
    logged_by_name = ""
    if obj.logged_by:
        logged_by_name = obj.logged_by.get_full_name() or obj.logged_by.username

    source_label = "Daily Roll Call"
    if obj.source_type == "SUBJECT_LECTURE":
        if sub and obj.period_number:
            source_label = f"{sub.code} (P{obj.period_number})"
        elif sub:
            source_label = sub.code
        elif obj.period_number:
            source_label = f"Period {obj.period_number}"
        else:
            source_label = "Subject Lecture"

    from accounts.principal_portal_helpers import resolve_department_academic_level

    late_level = (
        "PG"
        if (ac and getattr(ac, "academic_level", None) == "PG")
        else (
            resolve_department_academic_level(dept or (ac.course.department if (ac and ac.course) else None))
            if (dept or (ac and ac.course and ac.course.department))
            else (getattr(obj, "academic_level", "UG") or "UG")
        )
    )

    return {
        "id": obj.id,
        "attendance_record_id": obj.attendance_record_id,
        "attendance_session_id": obj.attendance_session_id,
        "student_id": str(st.id) if st else None,
        "student_name": (u.get_full_name() or u.username) if u else "Student",
        "roll_number": (enr.roll_number if enr else "") or (st.admission_number if st else ""),
        "admission_number": st.admission_number if st else "",
        "register_number": (st.register_number or st.admission_number) if st else "",
        "department_id": dept.id if dept else None,
        "department_code": dept.code if dept else "",
        "department_name": dept.name if dept else "",
        "academic_level": late_level,
        "academic_class_id": ac.id if ac else None,
        "class_name": str(ac) if ac else "",
        "batch_name": ac.academic_year.name if (ac and ac.academic_year) else "",
        "year_number": ac.year_number if ac else None,
        "course_name": ac.course.name if (ac and ac.course) else "",
        "course_code": ac.course.code if (ac and ac.course) else "",
        "semester_number": obj.semester_number,
        "late_date": obj.late_date.isoformat(),
        "arrival_time": obj.arrival_time.strftime("%H:%M") if obj.arrival_time else None,
        "arrival_time_display": _format_time_disp(obj.arrival_time),
        "late_duration_minutes": obj.late_duration_minutes,
        "late_duration_display": _format_duration(obj.late_duration_minutes),
        "period_number": obj.period_number,
        "subject_id": sub.id if sub else None,
        "subject_code": sub.code if sub else "",
        "subject_name": sub.name if sub else "",
        "source_type": obj.source_type,
        "source_label": source_label,
        "logged_by_name": logged_by_name,
        "remarks": obj.remarks or "",
    }


def _scope_late_queryset(qs, user, request):
    role = getattr(user, "role", "")
    if role == CustomUser.Role.STUDENT:
        st = StudentMaster.objects.filter(user=user).first()
        if not st:
            return qs.none()
        return qs.filter(student=st)

    if role == CustomUser.Role.PARENT:
        child_ids = list(
            ParentStudentLink.objects.filter(parent__user=user).values_list("student_id", flat=True)
        )
        return qs.filter(student_id__in=child_ids) if child_ids else qs.none()

    if role == CustomUser.Role.TEACHER:
        ct_class = resolve_active_class_for_class_teacher(user)
        profile = TeacherProfile.objects.filter(user=user, is_active=True).first()
        teacher_q = Q(logged_by=user)
        if ct_class:
            teacher_q |= Q(
                academic_class__course_id=ct_class.course_id,
                academic_class__academic_year_id=ct_class.academic_year_id,
            )
        if profile and profile.department_id:
            teacher_q |= Q(department_id=profile.department_id)
        return qs.filter(teacher_q).distinct()

    if role == CustomUser.Role.HOD:
        dept = get_active_hod_department(user, raise_exception=True)
        managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
        _, _, scoped_course = resolve_hod_stream_context(user, request=request)
        filtered = qs.filter(department_id__in=managed_ids)
        if scoped_course:
            filtered = filtered.filter(academic_class__course=scoped_course)
        return filtered

    if role in (CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN):
        return qs

    return qs.none()


class MovementRequestViewSet(viewsets.ViewSet):
    """
    Role-scoped Movement Request workflow:
    - GET /api/v1/attendance/movement-requests/
    - POST /api/v1/attendance/movement-requests/ (Student & Class Teacher only; HOD blocked)
    - POST /api/v1/attendance/movement-requests/<id>/approve/
    - POST /api/v1/attendance/movement-requests/<id>/reject/
    - POST /api/v1/attendance/movement-requests/<id>/toggle-fallback/
    """
    permission_classes = [IsAuthenticated]

    def _base_queryset(self):
        return MovementRequest.objects.select_related(
            "student__user",
            "student__department",
            "enrollment__academic_class__course__department",
            "enrollment__academic_class__academic_year",
            "academic_class__course__department",
            "academic_class__academic_year",
            "department",
            "created_by",
            "approved_by",
        )

    def _scoped_queryset(self, request):
        user = request.user
        role = getattr(user, "role", "")
        qs = self._base_queryset()

        if role == CustomUser.Role.STUDENT:
            st = StudentMaster.objects.filter(user=user).first()
            return qs.filter(student=st) if st else qs.none()

        if role == CustomUser.Role.PARENT:
            child_ids = list(
                ParentStudentLink.objects.filter(parent__user=user).values_list("student_id", flat=True)
            )
            return qs.filter(student_id__in=child_ids) if child_ids else qs.none()

        if role == CustomUser.Role.TEACHER:
            profile = TeacherProfile.objects.filter(user=user, is_active=True).first()
            ct_class = resolve_active_class_for_class_teacher(user, profile)
            q_filter = Q()
            if ct_class:
                q_filter |= Q(
                    academic_class__course_id=ct_class.course_id,
                    academic_class__academic_year_id=ct_class.academic_year_id,
                )
            if profile and profile.department_id:
                q_filter |= Q(department_id=profile.department_id)
            if not q_filter:
                return qs.none()
            return qs.filter(q_filter).distinct()

        if role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
            _, _, scoped_course = resolve_hod_stream_context(user, request=request)
            filtered = qs.filter(department_id__in=managed_ids)
            if scoped_course:
                filtered = filtered.filter(academic_class__course=scoped_course)
            return filtered

        if role in (CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN):
            return qs

        raise PermissionDenied("Not authorized to view movement requests.")

    def list(self, request):
        from accounts.principal_portal_helpers import (
            normalize_academic_level_param,
            resolve_department_academic_level,
        )

        user = request.user
        role = getattr(user, "role", "")
        raw_lvl = request.query_params.get("academic_level") or request.query_params.get("level")
        level_param = normalize_academic_level_param(raw_lvl, allow_all=True) if raw_lvl not in (None, "") else "ALL"
        if level_param == "__INVALID__":
            return Response(
                {"detail": "academic_level must be 'UG', 'PG', or 'ALL'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        qs = self._scoped_queryset(request)

        req_sem = (request.query_params.get("semester") or "").strip()
        req_date = (request.query_params.get("date") or "").strip()
        req_status = (request.query_params.get("status") or "").upper().strip()
        req_dept = (request.query_params.get("department_id") or "").strip()
        req_search = (request.query_params.get("search") or "").strip()

        if level_param in ("UG", "PG"):
            lvl_dept_ids = [
                d.id for d in Department.objects.filter(is_active=True)
                if resolve_department_academic_level(d) == level_param
            ]
            qs = qs.filter(
                Q(academic_class__academic_level=level_param)
                | Q(department_id__in=lvl_dept_ids)
                | Q(department__isnull=True, academic_level=level_param)
            )

        if req_dept and req_dept.upper() != "ALL" and req_dept.isdigit():
            qs = qs.filter(department_id=int(req_dept))
        if req_sem and req_sem.upper() != "ALL" and req_sem.isdigit():
            qs = qs.filter(semester_number=int(req_sem))
        if req_date:
            try:
                parsed_d = dt_date.fromisoformat(req_date)
                qs = qs.filter(movement_date=parsed_d)
            except ValueError:
                pass
        if req_status and req_status in ("PENDING", "APPROVED", "REJECTED"):
            qs = qs.filter(status=req_status)
        if req_search:
            qs = qs.filter(
                Q(student__user__first_name__icontains=req_search)
                | Q(student__user__last_name__icontains=req_search)
                | Q(student__user__username__icontains=req_search)
                | Q(student__admission_number__icontains=req_search)
                | Q(enrollment__roll_number__icontains=req_search)
                | Q(reason__icontains=req_search)
            )

        items = list(qs.order_by("-movement_date", "-exit_time", "-id"))
        serialized = [_serialize_movement(obj, viewer_user=user) for obj in items]

        # Determine if caller can submit new movement requests (Student or active Class Teacher only)
        can_create = False
        students_options = []
        if role == CustomUser.Role.STUDENT:
            can_create = True
        elif role == CustomUser.Role.TEACHER:
            ct_class = resolve_active_class_for_class_teacher(user)
            if ct_class:
                can_create = True
                enrs = (
                    StudentAcademicEnrollment.objects.filter(
                        academic_class__course_id=ct_class.course_id,
                        academic_class__academic_year_id=ct_class.academic_year_id,
                        status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
                    )
                    .select_related("student__user")
                    .order_by("roll_number", "student__admission_number")
                )
                seen_st = set()
                for e in enrs:
                    if not e.student_id or e.student_id in seen_st:
                        continue
                    seen_st.add(e.student_id)
                    su = e.student.user
                    students_options.append({
                        "student_id": str(e.student_id),
                        "enrollment_id": e.id,
                        "name": (su.get_full_name() or su.username) if su else "Student",
                        "roll_number": e.roll_number or e.student.admission_number or "",
                        "semester_number": ct_class.active_semester or ct_class.current_semester,
                    })

        dept_options = []
        if role in (CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN):
            dept_qs = (
                Department.objects.filter(is_active=True)
                .filter(Q(is_language_department=False) | Q(students__isnull=False))
                .distinct()
                .order_by("name")
            )
            for d in dept_qs:
                d_lvl = resolve_department_academic_level(d)
                if level_param in ("UG", "PG") and d_lvl != level_param:
                    continue
                dept_options.append({
                    "id": d.id,
                    "code": d.code,
                    "name": d.name,
                    "academic_level": d_lvl,
                })

        max_sem = 4 if level_param == "PG" else 8

        return Response({
            "role": role,
            "academic_level": level_param,
            "can_create": can_create,
            "students_options": students_options,
            "filter_options": {
                "departments": dept_options,
                "semesters": list(range(1, max_sem + 1)),
            },
            "summary": {
                "total": len(serialized),
                "pending": sum(1 for r in serialized if r["status"] == "PENDING"),
                "approved": sum(1 for r in serialized if r["status"] == "APPROVED"),
                "rejected": sum(1 for r in serialized if r["status"] == "REJECTED"),
            },
            "results": serialized,
        }, status=status.HTTP_200_OK)

    def create(self, request):
        user = request.user
        role = getattr(user, "role", "")

        if role == CustomUser.Role.HOD:
            raise PermissionDenied("HOD has a View All monitoring role and cannot create movement requests.")
        if role in (CustomUser.Role.PRINCIPAL, CustomUser.Role.PARENT):
            raise PermissionDenied("Your role is not permitted to submit movement requests.")

        student = None
        enr = None
        creator_role = "Student"

        if role == CustomUser.Role.STUDENT:
            student = StudentMaster.objects.filter(user=user).select_related("department", "course__department").first()
            if not student:
                return Response({"detail": "Student profile not found."}, status=status.HTTP_404_NOT_FOUND)
            enr = (
                StudentAcademicEnrollment.objects.filter(
                    student=student,
                    status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
                )
                .select_related("academic_class__course__department", "academic_class__academic_year")
                .order_by("-academic_class__year_number", "-id")
                .first()
            )
            creator_role = "Student"
        elif role == CustomUser.Role.TEACHER:
            ct_class = resolve_active_class_for_class_teacher(user)
            if not ct_class:
                raise PermissionDenied("Only Students or assigned Class Teachers may submit movement requests.")
            req_st_id = request.data.get("student_id") or request.data.get("student")
            req_enr_id = request.data.get("enrollment_id")
            if req_enr_id:
                enr = (
                    StudentAcademicEnrollment.objects.filter(
                        id=req_enr_id,
                        academic_class__course_id=ct_class.course_id,
                        academic_class__academic_year_id=ct_class.academic_year_id,
                    )
                    .select_related("student__department", "academic_class__course__department")
                    .first()
                )
                student = enr.student if enr else None
            elif req_st_id:
                student = StudentMaster.objects.filter(id=req_st_id).select_related("department").first()
                if student:
                    enr = (
                        StudentAcademicEnrollment.objects.filter(
                            student=student,
                            academic_class__course_id=ct_class.course_id,
                            academic_class__academic_year_id=ct_class.academic_year_id,
                            status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
                        )
                        .select_related("academic_class__course__department")
                        .first()
                    )
            if not student or not enr:
                raise PermissionDenied("Student does not belong to your assigned Class Teacher cohort.")
            creator_role = "Class Teacher"
        else:
            raise PermissionDenied("Not authorized to submit movement requests.")

        raw_date = request.data.get("movement_date")
        if raw_date:
            try:
                mv_date = dt_date.fromisoformat(str(raw_date).strip())
            except ValueError:
                raise ValidationError({"movement_date": "Invalid date format. Use YYYY-MM-DD."})
        else:
            mv_date = timezone.localdate()

        exit_t = _parse_time_input(request.data.get("exit_time"))
        if not exit_t:
            raise ValidationError({"exit_time": "Valid exit time is required (e.g., 11:30 or 11:30 AM)."})

        return_val = str(request.data.get("return_time_or_session") or request.data.get("return_time") or "").strip()
        if not return_val:
            raise ValidationError({"return_time_or_session": "Expected return time or session (e.g., Half-day AN / 02:30 PM) is required."})

        reason_val = str(request.data.get("reason") or "").strip()
        if not reason_val:
            raise ValidationError({"reason": "Movement reason is required."})

        ac = enr.academic_class if enr else None
        dept = student.department or (ac.course.department if (ac and ac.course) else None)
        if not dept:
            raise ValidationError({"detail": "Student department could not be resolved."})

        req_sem = request.data.get("semester_number") or request.data.get("semester")
        if req_sem and str(req_sem).isdigit():
            sem_num = int(req_sem)
        else:
            sem_num = (
                (ac.active_semester if ac and ac.active_semester else None)
                or (getattr(ac, "current_semester", None) if ac else None)
                or 1
            )

        allow_fallback = bool(request.data.get("allow_department_fallback", False))
        auto_approve = bool(role == CustomUser.Role.TEACHER and request.data.get("auto_approve", False))

        mv = MovementRequest.objects.create(
            student=student,
            enrollment=enr,
            department=dept,
            academic_class=ac,
            semester_number=sem_num,
            movement_date=mv_date,
            exit_time=exit_t,
            return_time_or_session=return_val[:80],
            reason=reason_val,
            status=MovementRequest.Status.APPROVED if auto_approve else MovementRequest.Status.PENDING,
            allow_department_fallback=allow_fallback,
            created_by=user,
            created_by_role=creator_role,
            approved_by=user if auto_approve else None,
            approved_by_role="Class Teacher" if auto_approve else "",
            approved_at=timezone.now() if auto_approve else None,
        )
        return Response(_serialize_movement(mv, viewer_user=user), status=status.HTTP_201_CREATED)

    def retrieve(self, request, pk=None):
        """
        GET /api/v1/attendance/movement-requests/<pk>/
        Strictly resolves a single MovementRequest by database PK within the caller's authorized scope.
        """
        if pk is None or not str(pk).strip().isdigit():
            return Response({"detail": "Movement request not found."}, status=status.HTTP_404_NOT_FOUND)
        obj = self._base_queryset().filter(pk=int(pk)).first()
        if not obj:
            return Response({"detail": "Movement request not found."}, status=status.HTTP_404_NOT_FOUND)
        if not self._scoped_queryset(request).filter(pk=obj.pk).exists():
            raise PermissionDenied("You are not authorized to inspect this movement request.")
        return Response(_serialize_movement(obj, viewer_user=request.user), status=status.HTTP_200_OK)

    def _handle_review(self, request, pk, target_status):
        obj = self._base_queryset().filter(pk=pk).first()
        if not obj:
            return Response({"detail": "Movement request not found."}, status=status.HTTP_404_NOT_FOUND)

        rev = _evaluate_movement_reviewer(request.user, obj)
        if not rev["can_review"]:
            raise PermissionDenied(rev["deny_reason"])

        if obj.status != MovementRequest.Status.PENDING:
            return Response(
                {"detail": f"Movement request is already {obj.status}."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        obj.status = target_status
        obj.approved_by = request.user
        obj.approved_by_role = rev["role_label"] or "Faculty"
        obj.approved_at = timezone.now()
        obj.approval_remarks = str(request.data.get("remarks") or "").strip()[:255]
        obj.save(
            update_fields=[
                "status",
                "approved_by",
                "approved_by_role",
                "approved_at",
                "approval_remarks",
                "updated_at",
            ]
        )
        return Response(_serialize_movement(obj, viewer_user=request.user), status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="approve")
    def approve(self, request, pk=None):
        return self._handle_review(request, pk, MovementRequest.Status.APPROVED)

    @action(detail=True, methods=["post"], url_path="reject")
    def reject(self, request, pk=None):
        return self._handle_review(request, pk, MovementRequest.Status.REJECTED)

    @action(detail=True, methods=["post"], url_path="toggle-fallback")
    def toggle_fallback(self, request, pk=None):
        obj = self._base_queryset().filter(pk=pk).first()
        if not obj:
            return Response({"detail": "Movement request not found."}, status=status.HTTP_404_NOT_FOUND)

        user = request.user
        role = getattr(user, "role", "")
        is_allowed = False
        if role == CustomUser.Role.ADMIN:
            is_allowed = True
        elif role == CustomUser.Role.HOD:
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False)
            is_allowed = obj.department_id in managed_ids
        elif role == CustomUser.Role.TEACHER:
            _, ct_user_ids = _get_student_batch_class_teachers(obj.student, obj.academic_class)
            is_allowed = user.id in ct_user_ids

        if not is_allowed:
            raise PermissionDenied("Only the student's Class Teacher or Department HOD may toggle fallback approval.")

        next_val = not obj.allow_department_fallback
        if "enabled" in request.data:
            next_val = bool(request.data.get("enabled"))
        obj.allow_department_fallback = next_val
        obj.save(update_fields=["allow_department_fallback", "updated_at"])
        return Response(_serialize_movement(obj, viewer_user=user), status=status.HTTP_200_OK)


class LateRecordListView(APIView):
    """
    GET /api/v1/attendance/late-records/
    View-only date-sorted late history backed by LateRecord rows automatically
    logged whenever daily or subject attendance marks a student as LATE.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        from accounts.principal_portal_helpers import (
            normalize_academic_level_param,
            resolve_department_academic_level,
        )

        ensure_late_records_backfilled()

        user = request.user
        role = getattr(user, "role", "")
        if role not in (
            CustomUser.Role.STUDENT,
            CustomUser.Role.PARENT,
            CustomUser.Role.TEACHER,
            CustomUser.Role.HOD,
            CustomUser.Role.PRINCIPAL,
            CustomUser.Role.ADMIN,
        ):
            raise PermissionDenied("Not authorized to view late records.")

        raw_lvl = request.query_params.get("academic_level") or request.query_params.get("level")
        level_param = normalize_academic_level_param(raw_lvl, allow_all=True) if raw_lvl not in (None, "") else "ALL"
        if level_param == "__INVALID__":
            return Response(
                {"detail": "academic_level must be 'UG', 'PG', or 'ALL'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        qs = LateRecord.objects.select_related(
            "student__user",
            "student__department",
            "enrollment__academic_class__academic_year",
            "academic_class__academic_year",
            "academic_class__course__department",
            "department",
            "subject",
            "logged_by",
        )
        qs = _scope_late_queryset(qs, user, request)

        if level_param in ("UG", "PG"):
            lvl_dept_ids = [
                d.id for d in Department.objects.filter(is_active=True)
                if resolve_department_academic_level(d) == level_param
            ]
            qs = qs.filter(
                Q(academic_class__academic_level=level_param)
                | Q(department_id__in=lvl_dept_ids)
                | Q(department__isnull=True, academic_level=level_param)
            )

        req_dept = (request.query_params.get("department_id") or "").strip()
        req_sem = (request.query_params.get("semester") or "").strip()
        req_date = (request.query_params.get("date") or "").strip()
        req_search = (request.query_params.get("search") or "").strip()

        if req_dept and req_dept.upper() != "ALL" and req_dept.isdigit():
            qs = qs.filter(department_id=int(req_dept))
        if req_sem and req_sem.upper() != "ALL" and req_sem.isdigit():
            qs = qs.filter(semester_number=int(req_sem))
        if req_date:
            try:
                qs = qs.filter(late_date=dt_date.fromisoformat(req_date))
            except ValueError:
                pass
        if req_search:
            qs = qs.filter(
                Q(student__user__first_name__icontains=req_search)
                | Q(student__user__last_name__icontains=req_search)
                | Q(student__user__username__icontains=req_search)
                | Q(student__admission_number__icontains=req_search)
                | Q(enrollment__roll_number__icontains=req_search)
                | Q(subject__code__icontains=req_search)
                | Q(subject__name__icontains=req_search)
            )

        records = list(qs.order_by("-late_date", "-arrival_time", "-id"))
        serialized = [_serialize_late_record(r) for r in records]

        today = timezone.localdate()
        total_duration = sum((r.late_duration_minutes or 0) for r in records)
        today_records = [row for row in serialized if row["late_date"] == today.isoformat()]

        dept_options = []
        if role in (CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN):
            dept_qs = (
                Department.objects.filter(is_active=True)
                .filter(Q(is_language_department=False) | Q(students__isnull=False))
                .distinct()
                .order_by("name")
            )
            for d in dept_qs:
                d_lvl = resolve_department_academic_level(d)
                if level_param in ("UG", "PG") and d_lvl != level_param:
                    continue
                dept_options.append({
                    "id": d.id,
                    "code": d.code,
                    "name": d.name,
                    "academic_level": d_lvl,
                })

        max_sem = 4 if level_param == "PG" else 8

        return Response({
            "role": role,
            "academic_level": level_param,
            "summary": {
                "total_late_instances": len(serialized),
                "total_late_duration_minutes": total_duration,
                "total_late_duration_display": _format_duration(total_duration),
                "today_late_count": len(today_records),
            },
            "filter_options": {
                "departments": dept_options,
                "semesters": list(range(1, max_sem + 1)),
            },
            "today_late": today_records,
            "results": serialized,
        }, status=status.HTTP_200_OK)


class ParentLateMovementView(APIView):
    """
    GET /api/v1/parent/late-movement/ (and /api/v1/attendance/parent/late-movement/)
    Dedicated Parent Portal API exposing linked children's read-only late history,
    semester late totals, and approved/pending movement requests.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        ensure_late_records_backfilled()

        user = request.user
        role = getattr(user, "role", "")
        req_student_id = (request.query_params.get("student_id") or "").strip()
        req_sem = (request.query_params.get("semester") or "").strip()
        req_date = (request.query_params.get("date") or "").strip()

        target_students = []
        if role == CustomUser.Role.PARENT:
            links = (
                ParentStudentLink.objects.filter(parent__user=user)
                .select_related("student__user", "student__department")
                .order_by("-is_primary_contact", "id")
            )
            linked_students = [lk.student for lk in links if lk.student]
            if req_student_id:
                matched = [s for s in linked_students if str(s.id) == req_student_id]
                if not matched:
                    raise PermissionDenied("You are only authorized to view records of your linked student(s).")
                target_students = matched
            else:
                target_students = linked_students
        elif role == CustomUser.Role.STUDENT:
            own = StudentMaster.objects.filter(user=user).select_related("user", "department").first()
            if not own:
                return Response({"detail": "Student profile not found."}, status=status.HTTP_404_NOT_FOUND)
            if req_student_id and str(own.id) != req_student_id:
                raise PermissionDenied("Students may only view their own late & movement history.")
            target_students = [own]
        elif role in (CustomUser.Role.HOD, CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN):
            if not req_student_id:
                return Response({"detail": "student_id is required."}, status=status.HTTP_400_BAD_REQUEST)
            st = StudentMaster.objects.filter(id=req_student_id).select_related("user", "department").first()
            if not st:
                return Response({"detail": "Student not found."}, status=status.HTTP_404_NOT_FOUND)
            if role == CustomUser.Role.HOD:
                managed_ids = get_hod_managed_department_ids(user, raise_exception=False)
                if st.department_id not in managed_ids:
                    raise PermissionDenied("Student does not belong to your department.")
            target_students = [st]
        else:
            raise PermissionDenied("Not authorized to access the parent late & movement endpoint.")

        student_ids = [s.id for s in target_students]
        late_qs = LateRecord.objects.filter(student_id__in=student_ids).select_related(
            "student__user", "student__department", "enrollment", "academic_class__academic_year", "department", "subject", "logged_by"
        )
        mv_qs = MovementRequest.objects.filter(student_id__in=student_ids).select_related(
            "student__user", "student__department", "enrollment", "academic_class__academic_year", "department", "created_by", "approved_by"
        )

        if req_sem and req_sem.upper() != "ALL" and req_sem.isdigit():
            late_qs = late_qs.filter(semester_number=int(req_sem))
            mv_qs = mv_qs.filter(semester_number=int(req_sem))
        if req_date:
            try:
                parsed_d = dt_date.fromisoformat(req_date)
                late_qs = late_qs.filter(late_date=parsed_d)
                mv_qs = mv_qs.filter(movement_date=parsed_d)
            except ValueError:
                pass

        late_rows = list(late_qs.order_by("-late_date", "-arrival_time", "-id"))
        mv_rows = list(mv_qs.order_by("-movement_date", "-exit_time", "-id"))
        total_mins = sum((r.late_duration_minutes or 0) for r in late_rows)

        children = []
        for s in target_students:
            su = s.user
            children.append({
                "student_id": str(s.id),
                "name": (su.get_full_name() or su.username) if su else "Student",
                "admission_number": s.admission_number or "",
                "register_number": s.register_number or "",
                "department_code": s.department.code if s.department else "",
                "department_name": s.department.name if s.department else "",
            })

        return Response({
            "role": role,
            "children": children,
            "late_summary": {
                "total_late_instances": len(late_rows),
                "total_late_duration_minutes": total_mins,
                "total_late_duration_display": _format_duration(total_mins),
            },
            "late_records": [_serialize_late_record(r) for r in late_rows],
            "movement_requests": [_serialize_movement(m, viewer_user=user) for m in mv_rows],
        }, status=status.HTTP_200_OK)
