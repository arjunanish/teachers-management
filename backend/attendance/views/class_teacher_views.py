from datetime import date, timedelta
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import status
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied

from accounts.models import CustomUser
from academics.models import AcademicClass, CourseBasket
from common.utils import get_admin_enabled_semesters_for_class
from faculty.models import ApprovalStatusChoices, ClassTeacherAssignment, FacultyLeaveRequest
from students.models import StudentAcademicEnrollment
from ..models import AttendanceSession, AttendanceRecord
from .utils import _resolve_target_class_for_daily_attendance


def _resolve_semester_scoped_class(base_class, requested_sem_raw):
    """
    Resolves the AcademicClass corresponding to `requested_sem_raw` within the SAME batch & course.
    """
    if not base_class or not requested_sem_raw or not str(requested_sem_raw).isdigit():
        sem_num = (
            base_class.active_semester
            if (base_class and getattr(base_class, 'active_semester', None))
            else ((base_class.year_number * 2 - 1) if base_class and base_class.year_number else 1)
        )
        return base_class, int(sem_num)

    sem_num = int(requested_sem_raw)
    yr_num = (sem_num - 1) // 2 + 1
    sem_class = (
        AcademicClass.objects.filter(
            course_id=base_class.course_id,
            academic_year_id=base_class.academic_year_id,
            year_number=yr_num,
            is_active=True
        ).first()
        or base_class
    )
    return sem_class, sem_num


def _filter_daily_session_for_semester(qs, target_class, sem_num):
    """
    Prevents odd-semester (e.g. Sem 3) CLASS_DAILY sessions from leaking into
    even-semester (e.g. Sem 4) views when both share the same AcademicClass.
    """
    sem_tag = f"[SEM:{sem_num}]"
    tagged_qs = qs.filter(remarks__contains=sem_tag)
    if tagged_qs.exists():
        return tagged_qs

    # Fallback for legacy untagged sessions: check CourseBasket start date or odd/even parity
    basket = CourseBasket.objects.filter(
        academic_class=target_class,
        semester_number=sem_num
    ).first()
    if basket and basket.registration_start:
        return qs.filter(
            session_date__gte=basket.registration_start.date()
        ).exclude(remarks__contains="[SEM:")

    odd_sem_for_year = (target_class.year_number * 2 - 1) if target_class.year_number else 1
    if sem_num == odd_sem_for_year:
        return qs.exclude(remarks__contains="[SEM:")

    # Even semester with no tagged sessions or basket start date yet -> isolated empty queryset
    return qs.none()


def _get_teacher_approved_leave(user, target_date):
    """Return active approved FacultyLeaveRequest for user covering target_date, or None."""
    if not user or not target_date:
        return None
    return (
        FacultyLeaveRequest.objects.filter(
            requester__user=user,
            from_date__lte=target_date,
            to_date__gte=target_date,
        )
        .filter(
            Q(hod_status=ApprovalStatusChoices.APPROVED)
            | Q(principal_status=ApprovalStatusChoices.APPROVED)
        )
        .exclude(hod_status=ApprovalStatusChoices.REJECTED)
        .exclude(principal_status=ApprovalStatusChoices.REJECTED)
        .order_by('-id')
        .first()
    )


def _is_teacher_on_approved_leave(user, target_date):
    """Return True if a TEACHER user has an active approved leave covering target_date."""
    if not user or user.role != CustomUser.Role.TEACHER or not target_date:
        return False
    return _get_teacher_approved_leave(user, target_date) is not None


def _resolve_designated_class_teacher_user(target_class):
    """Resolve the assigned Class Teacher user for target_class or sibling year cohort."""
    if not target_class:
        return None
    ct_obj = getattr(target_class, 'class_teacher', None)
    ct_user = getattr(ct_obj, 'user', None) if ct_obj else None
    if ct_user:
        return ct_user

    ct_map = (
        ClassTeacherAssignment.objects.filter(academic_class=target_class)
        .select_related('faculty')
        .order_by('-updated_at', '-id')
        .first()
    )
    if ct_map and ct_map.faculty:
        return ct_map.faculty

    if target_class.course_id and target_class.academic_year_id:
        sibling_map = (
            ClassTeacherAssignment.objects.filter(
                academic_class__course_id=target_class.course_id,
                academic_class__academic_year_id=target_class.academic_year_id,
                academic_class__year_number=target_class.year_number,
            )
            .select_related('faculty')
            .order_by('-updated_at', '-id')
            .first()
        )
        if sibling_map and sibling_map.faculty:
            return sibling_map.faculty

        sibling_cls = (
            AcademicClass.objects.filter(
                course_id=target_class.course_id,
                academic_year_id=target_class.academic_year_id,
                year_number=target_class.year_number,
                class_teacher__isnull=False,
            )
            .select_related('class_teacher__user')
            .first()
        )
        if sibling_cls and sibling_cls.class_teacher and sibling_cls.class_teacher.user:
            return sibling_cls.class_teacher.user

    return None


def _build_daily_class_teacher_meta(target_class, target_date, session, is_recorded):
    """Build Class Teacher assignment, approved-leave status, and marking metadata."""
    ct_user = _resolve_designated_class_teacher_user(target_class)
    designated_ct_name = (
        (ct_user.get_full_name() or ct_user.username)
        if ct_user
        else None
    )
    ct_leave = _get_teacher_approved_leave(ct_user, target_date) if ct_user else None
    class_teacher_on_leave = bool(ct_leave)
    if not ct_user:
        ct_leave_status = 'UNASSIGNED'
    elif class_teacher_on_leave:
        ct_leave_status = 'ON_LEAVE'
    else:
        ct_leave_status = 'PRESENT'

    ct_leave_info = (
        {
            "id": ct_leave.id,
            "leave_type": ct_leave.leave_type,
            "leave_type_display": ct_leave.get_leave_type_display(),
            "from_date": ct_leave.from_date.isoformat(),
            "to_date": ct_leave.to_date.isoformat(),
            "hod_status": ct_leave.hod_status,
            "principal_status": ct_leave.principal_status,
        }
        if ct_leave
        else None
    )

    marked_by_user = session.marked_by if (session and is_recorded) else None
    marked_by_name = (
        (marked_by_user.get_full_name() or marked_by_user.username)
        if marked_by_user
        else None
    )
    marked_by_role = getattr(marked_by_user, 'role', None) if marked_by_user else None
    marked_ts = (session.updated_at or session.created_at) if (session and is_recorded) else None
    marked_at_display = (
        timezone.localtime(marked_ts).strftime("%I:%M %p, %d %b %Y").lstrip("0")
        if marked_ts
        else None
    )
    marked_by_is_ct = bool(
        is_recorded
        and marked_by_user
        and (
            (ct_user and marked_by_user.id == ct_user.id)
            or marked_by_role == CustomUser.Role.TEACHER
        )
    )

    if not is_recorded:
        ct_status = 'NOT_MARKED'
        if class_teacher_on_leave:
            hod_action_required = True
            ct_name_display = designated_ct_name or 'Assigned Class Teacher'
            ct_status_label = (
                f"Class Teacher ({ct_name_display}) is on Leave — HOD Action Required to Mark Daily Attendance"
            )
        else:
            hod_action_required = False
            ct_status_label = 'Not Marked by Class Teacher yet'
    elif marked_by_is_ct:
        ct_status = 'MARKED'
        hod_action_required = False
        ct_status_label = (
            f"Marked by Class Teacher ({marked_by_name}"
            f"{f' · {marked_at_display}' if marked_at_display else ''})"
        )
    else:
        ct_status = 'MARKED_BY_HOD'
        hod_action_required = False
        role_lbl = (
            'HOD'
            if marked_by_role == CustomUser.Role.HOD
            else ('Principal' if marked_by_role == CustomUser.Role.PRINCIPAL else 'Admin')
        )
        ct_status_label = (
            f"Marked by {role_lbl} ({marked_by_name})"
            f"{f' · {marked_at_display}' if marked_at_display else ''}"
        )

    return {
        "marked_by": marked_by_name,
        "marked_by_role": marked_by_role,
        "marked_at": marked_ts.isoformat() if marked_ts else None,
        "marked_at_display": marked_at_display,
        "marked_by_is_class_teacher": marked_by_is_ct,
        "designated_class_teacher_name": designated_ct_name,
        "class_teacher_on_leave": class_teacher_on_leave,
        "class_teacher_leave_status": ct_leave_status,
        "class_teacher_leave": ct_leave_info,
        "hod_action_required": hod_action_required,
        "class_teacher_status": ct_status,
        "class_teacher_status_label": ct_status_label,
    }


class DailyAttendanceSessionView(APIView):
    """
    GET /api/v1/attendance/daily-session/?academic_class_id=<id>&date=YYYY-MM-DD&semester=4
    Returns the class roll list with current marked status for daily roll-call attendance.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        class_id = request.query_params.get('academic_class_id') or request.query_params.get('class_id')
        date_str = request.query_params.get('date')
        requested_sem = request.query_params.get('semester') or request.query_params.get('semester_number')

        base_class, err = _resolve_target_class_for_daily_attendance(user, class_id)
        if err:
            return Response(
                {"detail": err},
                status=status.HTTP_400_BAD_REQUEST if "not found" in err else status.HTTP_403_FORBIDDEN
            )

        target_class, sem_num = _resolve_semester_scoped_class(base_class, requested_sem)

        try:
            target_date = date.fromisoformat(date_str) if date_str else timezone.localdate()
        except ValueError:
            target_date = timezone.localdate()

        if target_date > timezone.localdate():
            return Response(
                {"detail": "Attendance cannot be viewed or marked for a future date."},
                status=status.HTTP_400_BAD_REQUEST
            )

        base_session_qs = AttendanceSession.objects.filter(
            academic_class=target_class,
            session_date=target_date,
            session_type=AttendanceSession.SessionType.CLASS_DAILY
        )
        session = _filter_daily_session_for_semester(base_session_qs, target_class, sem_num).first()

        enrollments = target_class.student_roster.filter(
            status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, 'ACTIVE']
        ).select_related('student__user').order_by('roll_number')

        # Fallback to batch roster if target year class has not been explicitly populated yet
        if not enrollments.exists():
            enrollments = StudentAcademicEnrollment.objects.filter(
                academic_class__course_id=target_class.course_id,
                academic_class__academic_year_id=target_class.academic_year_id,
                status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, 'ACTIVE']
            ).select_related('student__user').order_by('roll_number')

        existing_records = {}
        if session:
            existing_records = {r.enrollment_id: r for r in session.records.all()}

        records_data = []
        present_count = 0
        absent_count = 0
        late_count = 0
        excused_count = 0

        is_recorded = bool(session and session.records.exists())

        seen_students = set()
        for enr in enrollments:
            if enr.student_id in seen_students:
                continue
            seen_students.add(enr.student_id)

            rec = existing_records.get(enr.id)
            current_status = rec.status if rec else None
            late_time_str = rec.late_time.strftime("%H:%M") if (rec and rec.late_time) else None
            remarks = rec.remarks if rec else ''

            if current_status == 'PRESENT':
                present_count += 1
            elif current_status == 'ABSENT':
                absent_count += 1
            elif current_status == 'LATE':
                late_count += 1
            elif current_status == 'EXCUSED':
                excused_count += 1

            su = enr.student.user if enr.student else None
            full_name = su.get_full_name() or getattr(su, 'username', 'Student') if su else 'Student'
            avatar_url = getattr(su, 'profile_picture', None) or getattr(enr.student, 'profile_picture', None) or None

            records_data.append({
                "enrollment_id": enr.id,
                "student_id": getattr(enr.student, 'admission_number', '') or enr.roll_number,
                "admission_number": getattr(enr.student, 'admission_number', '') or '',
                "roll_number": enr.roll_number,
                "name": full_name,
                "username": getattr(su, 'username', '') if su else '',
                "email": getattr(su, 'email', '') if su else '',
                "avatar": avatar_url,
                "status": current_status,
                "late_time": late_time_str,
                "remarks": remarks
            })

        total_students = len(records_data)
        attendance_rate = (
            round(((present_count + late_count) / total_students * 100), 1)
            if (is_recorded and total_students > 0)
            else 0.0
        )

        now = timezone.now()
        today_local = timezone.localdate()
        is_privileged = user.role in [CustomUser.Role.HOD, CustomUser.Role.ADMIN]
        is_principal = user.role == CustomUser.Role.PRINCIPAL
        has_gov_cfg = bool(
            getattr(target_class, 'active_semesters', None)
            or getattr(target_class, 'active_semester', None) is not None
            or getattr(target_class, 'portal_sync_config', None)
        )
        enabled_for_cls = get_admin_enabled_semesters_for_class(target_class, role_key='CLASS_TEACHER')
        is_active_semester = True if not has_gov_cfg else (sem_num in enabled_for_cls)
        if not getattr(target_class, 'is_active', True) or (
            getattr(target_class, 'academic_year', None) and getattr(target_class.academic_year, 'is_archived', False)
        ):
            is_active_semester = False

        # Class Teachers can only mark or edit attendance for today's date; HOD/Admin can manage past dates; Principal is view-only
        if is_principal:
            can_edit = False
        elif is_privileged:
            can_edit = bool(target_date <= today_local)
        else:
            can_edit = bool(is_active_semester and target_date == today_local)
            if session and can_edit:
                can_edit = (not session.is_locked) and (now <= (session.unlocked_at or session.created_at) + timedelta(hours=24))

        blocked_by_leave = False
        blocked_reason = ""
        if user.role == CustomUser.Role.TEACHER and _is_teacher_on_approved_leave(user, target_date):
            blocked_by_leave = True
            blocked_reason = "You are on approved leave for this date and cannot mark or edit attendance."
            can_edit = False

        ct_meta = _build_daily_class_teacher_meta(target_class, target_date, session, is_recorded)

        return Response({
            "class_info": {
                "id": target_class.id,
                "name": str(target_class),
                "year_number": target_class.year_number,
                "semester": sem_num,
                "is_active_semester": is_active_semester,
                "academic_year": str(target_class.academic_year) if target_class.academic_year else "",
                "total_students": total_students
            },
            "session_date": target_date.isoformat(),
            "session_type": AttendanceSession.SessionType.CLASS_DAILY,
            "session_id": session.id if session else None,
            "is_recorded": is_recorded,
            "is_locked": session.is_locked if session else False,
            "can_edit": can_edit,
            "is_read_only": not can_edit,
            "blocked_by_leave": blocked_by_leave,
            "blocked_reason": blocked_reason,
            **ct_meta,
            "statistics": {
                "total_students": total_students,
                "present": (present_count + late_count) if is_recorded else 0,
                "raw_present": present_count if is_recorded else 0,
                "absent": absent_count if is_recorded else 0,
                "late": late_count if is_recorded else 0,
                "excused": excused_count if is_recorded else 0,
                "unmarked": (
                    total_students - (present_count + absent_count + late_count + excused_count)
                ) if is_recorded else total_students,
                "attendance_rate": attendance_rate if is_recorded else 0.0
            },
            "records": records_data
        }, status=status.HTTP_200_OK)


class DailyAttendanceMarkView(APIView):
    """
    POST /api/v1/attendance/daily-session/mark/
    Atomically updates or creates AttendanceRecords under a semester-scoped CLASS_DAILY session.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        user = request.user
        if user.role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot mark or edit class attendance.")
        if user.role not in [CustomUser.Role.TEACHER, CustomUser.Role.HOD, CustomUser.Role.ADMIN]:
            raise PermissionDenied("Only authorized faculty and administrators can mark class attendance.")
        data = request.data
        class_id = data.get('academic_class_id') or data.get('class_id')
        date_str = data.get('date') or data.get('session_date')
        requested_sem = data.get('semester') or data.get('semester_number')
        records_data = data.get('records', [])

        if not date_str:
            return Response({"detail": "date is required (YYYY-MM-DD)."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            target_date = date.fromisoformat(date_str)
        except ValueError:
            return Response({"detail": "Invalid date format. Use YYYY-MM-DD."}, status=status.HTTP_400_BAD_REQUEST)

        today_local = timezone.localdate()
        if target_date > today_local:
            return Response(
                {"detail": "Attendance cannot be recorded or edited for a future date."},
                status=status.HTTP_400_BAD_REQUEST
            )

        if user.role == CustomUser.Role.TEACHER and target_date != today_local:
            raise PermissionDenied(
                "Class Teachers can only mark or edit daily attendance for today's date. Previous dates are Read-Only."
            )

        base_class, err = _resolve_target_class_for_daily_attendance(user, class_id)
        if err:
            return Response(
                {"detail": err},
                status=status.HTTP_400_BAD_REQUEST if "not found" in err else status.HTTP_403_FORBIDDEN
            )

        if user.role == CustomUser.Role.TEACHER and _is_teacher_on_approved_leave(user, target_date):
            raise PermissionDenied("You cannot mark or edit attendance while on approved leave for this date.")

        target_class, sem_num = _resolve_semester_scoped_class(base_class, requested_sem)
        if user.role == CustomUser.Role.TEACHER:
            has_gov_cfg = bool(
                getattr(target_class, 'active_semesters', None)
                or getattr(target_class, 'active_semester', None) is not None
                or getattr(target_class, 'portal_sync_config', None)
            )
            enabled_for_cls = get_admin_enabled_semesters_for_class(target_class, role_key='CLASS_TEACHER')
            if (
                not getattr(target_class, 'is_active', True)
                or (getattr(target_class, 'academic_year', None) and getattr(target_class.academic_year, 'is_archived', False))
                or (has_gov_cfg and sem_num not in enabled_for_cls)
            ):
                raise PermissionDenied(f"Semester {sem_num} is currently inactive or archived in Admin settings. Attendance marking is disabled.")

        if not records_data:
            return Response({"detail": "records list cannot be empty."}, status=status.HTTP_400_BAD_REQUEST)

        base_session_qs = AttendanceSession.objects.filter(
            academic_class=target_class,
            session_date=target_date,
            session_type=AttendanceSession.SessionType.CLASS_DAILY
        )
        existing_session = _filter_daily_session_for_semester(base_session_qs, target_class, sem_num).first()

        now = timezone.now()
        if existing_session:
            if user.role == CustomUser.Role.TEACHER:
                if existing_session.is_locked:
                    raise PermissionDenied("This attendance session is locked and cannot be modified.")
                deadline = existing_session.created_at + timedelta(hours=24)
                if now > deadline:
                    raise PermissionDenied("The 24-hour editing window for this attendance session has expired. Only HOD can modify.")

        valid_enrollment_ids = set(
            target_class.student_roster.filter(
                status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, 'ACTIVE']
            ).values_list('id', flat=True)
        )
        if not valid_enrollment_ids:
            valid_enrollment_ids = set(
                StudentAcademicEnrollment.objects.filter(
                    academic_class__course_id=target_class.course_id,
                    academic_class__academic_year_id=target_class.academic_year_id,
                    status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, 'ACTIVE']
                ).values_list('id', flat=True)
            )

        sem_tag = f"[SEM:{sem_num}]"
        raw_remarks = str(data.get('remarks') or '').strip()
        tagged_remarks = raw_remarks if sem_tag in raw_remarks else f"{sem_tag} {raw_remarks}".strip()

        saved_count = 0
        with transaction.atomic():
            if existing_session:
                session_obj = existing_session
                session_obj.marked_by = user
                session_obj.remarks = tagged_remarks
                session_obj.save(update_fields=['marked_by', 'remarks', 'updated_at'])
            else:
                session_obj = AttendanceSession.objects.create(
                    academic_class=target_class,
                    session_date=target_date,
                    session_type=AttendanceSession.SessionType.CLASS_DAILY,
                    marked_by=user,
                    period_number=None,
                    assignment=None,
                    timetable_slot=None,
                    remarks=tagged_remarks
                )

            existing_records_map = {r.enrollment_id: r for r in session_obj.records.all()}

            for rec in records_data:
                enr_id = rec.get('enrollment_id') or rec.get('enrollment')
                status_val = str(rec.get('status') or 'PRESENT').upper()
                if status_val not in ('PRESENT', 'ABSENT', 'LATE', 'EXCUSED'):
                    status_val = 'PRESENT'
                late_time_val = rec.get('late_time') if status_val == 'LATE' else None
                remarks_val = str(rec.get('remarks') or '')

                if not enr_id or int(enr_id) not in valid_enrollment_ids:
                    continue

                enr_id = int(enr_id)
                if enr_id in existing_records_map:
                    rec_item = existing_records_map[enr_id]
                    rec_item.status = status_val
                    rec_item.late_time = late_time_val
                    rec_item.remarks = remarks_val
                    rec_item.save(update_fields=['status', 'late_time', 'remarks', 'updated_at'])
                    saved_count += 1
                else:
                    AttendanceRecord.objects.create(
                        session=session_obj,
                        enrollment_id=enr_id,
                        status=status_val,
                        late_time=late_time_val,
                        remarks=remarks_val
                    )
                    saved_count += 1

            from ..services import sync_late_records_for_session
            sync_late_records_for_session(session_obj)

            try:
                from common.models import AuditLog
                AuditLog.objects.create(
                    user=user,
                    action='ATTENDANCE_SESSION_UPDATED' if existing_session else 'ATTENDANCE_SESSION_CREATED',
                    module='ATTENDANCE',
                    object_type='AttendanceSession',
                    object_id=str(session_obj.id),
                    metadata={
                        'class_id': target_class.id,
                        'class_name': str(target_class),
                        'semester': sem_num,
                        'session_date': target_date.isoformat(),
                        'session_type': 'CLASS_DAILY',
                        'marked_by': user.username,
                        'total_records': saved_count
                    }
                )
            except Exception:
                pass

        ct_meta = _build_daily_class_teacher_meta(
            target_class,
            target_date,
            session_obj,
            bool(session_obj and session_obj.records.exists()),
        )

        return Response({
            "message": f"Daily class attendance for Semester {sem_num} recorded successfully.",
            "session_id": session_obj.id,
            "semester": sem_num,
            "session_date": target_date.isoformat(),
            "records_count": saved_count,
            **ct_meta,
        }, status=status.HTTP_200_OK)