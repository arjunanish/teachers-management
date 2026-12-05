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
from faculty.models import ApprovalStatusChoices, FacultyLeaveRequest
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


def _is_teacher_on_approved_leave(user, target_date):
    """Return True if a TEACHER user has an active HOD-approved leave covering target_date."""
    if not user or user.role != CustomUser.Role.TEACHER or not target_date:
        return False
    return (
        FacultyLeaveRequest.objects.filter(
            requester__user=user,
            hod_status=ApprovalStatusChoices.APPROVED,
            from_date__lte=target_date,
            to_date__gte=target_date,
        )
        .exclude(principal_status=ApprovalStatusChoices.REJECTED)
        .exists()
    )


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
        can_edit = True
        if session:
            can_edit = (not session.is_locked) and (now <= (session.unlocked_at or session.created_at) + timedelta(hours=24))

        blocked_by_leave = False
        blocked_reason = ""
        if _is_teacher_on_approved_leave(user, target_date):
            blocked_by_leave = True
            blocked_reason = "You are on approved leave for this date and cannot mark or edit attendance."
            can_edit = False

        return Response({
            "class_info": {
                "id": target_class.id,
                "name": str(target_class),
                "year_number": target_class.year_number,
                "semester": sem_num,
                "academic_year": str(target_class.academic_year) if target_class.academic_year else "",
                "total_students": total_students
            },
            "session_date": target_date.isoformat(),
            "session_type": AttendanceSession.SessionType.CLASS_DAILY,
            "session_id": session.id if session else None,
            "is_recorded": is_recorded,
            "is_locked": session.is_locked if session else False,
            "can_edit": can_edit,
            "blocked_by_leave": blocked_by_leave,
            "blocked_reason": blocked_reason,
            "marked_by": session.marked_by.get_full_name() if (session and session.marked_by) else None,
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
        if user.role not in [CustomUser.Role.TEACHER, CustomUser.Role.HOD, CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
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

        base_class, err = _resolve_target_class_for_daily_attendance(user, class_id)
        if err:
            return Response(
                {"detail": err},
                status=status.HTTP_400_BAD_REQUEST if "not found" in err else status.HTTP_403_FORBIDDEN
            )

        if _is_teacher_on_approved_leave(user, target_date):
            raise PermissionDenied("You cannot mark or edit attendance while on approved leave for this date.")

        target_class, sem_num = _resolve_semester_scoped_class(base_class, requested_sem)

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
                status_val = rec.get('status', 'PRESENT')
                late_time_val = rec.get('late_time') if status_val == 'LATE' else None
                remarks_val = rec.get('remarks', '')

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

        return Response({
            "message": f"Daily class attendance for Semester {sem_num} recorded successfully.",
            "session_id": session_obj.id,
            "semester": sem_num,
            "session_date": target_date.isoformat(),
            "records_count": saved_count
        }, status=status.HTTP_200_OK)   