from datetime import date, timedelta
from django.db import transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied

from accounts.models import CustomUser
from students.models import StudentAcademicEnrollment
from ..models import AttendanceSession, AttendanceRecord
from .utils import _resolve_target_class_for_daily_attendance


class DailyAttendanceSessionView(APIView):
    """
    GET /api/v1/attendance/daily-session/?academic_class_id=<id>&date=YYYY-MM-DD
    Returns the class roll list with current marked status for daily roll-call attendance.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        class_id = request.query_params.get('academic_class_id') or request.query_params.get('class_id')
        date_str = request.query_params.get('date')

        target_class, err = _resolve_target_class_for_daily_attendance(user, class_id)
        if err:
            return Response({"detail": err}, status=status.HTTP_400_BAD_REQUEST if "not found" in err else status.HTTP_403_FORBIDDEN)

        try:
            target_date = date.fromisoformat(date_str) if date_str else timezone.localdate()
        except ValueError:
            target_date = timezone.localdate()

        session = AttendanceSession.objects.filter(
            academic_class=target_class,
            session_date=target_date,
            session_type=AttendanceSession.SessionType.CLASS_DAILY
        ).first()

        enrollments = target_class.student_roster.filter(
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

        for enr in enrollments:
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

        total_students = enrollments.count()
        attendance_rate = round(((present_count + late_count) / total_students * 100), 1) if (is_recorded and total_students > 0) else 0.0

        now = timezone.now()
        can_edit = True
        if session:
            can_edit = (not session.is_locked) and (now <= session.created_at + timedelta(hours=24))

        return Response({
            "class_info": {
                "id": target_class.id,
                "name": str(target_class),
                "year_number": target_class.year_number,
                "academic_year": str(target_class.academic_year) if target_class.academic_year else "2026-27",
                "total_students": total_students
            },
            "session_date": target_date.isoformat(),
            "session_type": AttendanceSession.SessionType.CLASS_DAILY,
            "session_id": session.id if session else None,
            "is_recorded": is_recorded,
            "is_locked": session.is_locked if session else False,
            "can_edit": can_edit,
            "marked_by": session.marked_by.get_full_name() if (session and session.marked_by) else None,
            "statistics": {
                "total_students": total_students,
                "present": (present_count + late_count) if is_recorded else 0,
                "raw_present": present_count if is_recorded else 0,
                "absent": absent_count if is_recorded else 0,
                "late": late_count if is_recorded else 0,
                "excused": excused_count if is_recorded else 0,
                "unmarked": (total_students - (present_count + absent_count + late_count + excused_count)) if is_recorded else total_students,
                "attendance_rate": attendance_rate if is_recorded else 0.0
            },
            "records": records_data
        }, status=status.HTTP_200_OK)


class DailyAttendanceMarkView(APIView):
    """
    POST /api/v1/attendance/daily-session/mark/
    Atomically updates or creates AttendanceRecords under a CLASS_DAILY session.
    Payload: { "academic_class_id": <id>, "date": "YYYY-MM-DD", "records": [{ "enrollment_id": <id>, "status": "PRESENT", "remarks": "" }] }
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        user = request.user
        if user.role not in [CustomUser.Role.TEACHER, CustomUser.Role.HOD, CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            raise PermissionDenied("Only authorized faculty and administrators can mark class attendance.")
        data = request.data
        class_id = data.get('academic_class_id') or data.get('class_id')
        date_str = data.get('date') or data.get('session_date')
        records_data = data.get('records', [])

        if not date_str:
            return Response({"detail": "date is required (YYYY-MM-DD)."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            target_date = date.fromisoformat(date_str)
        except ValueError:
            return Response({"detail": "Invalid date format. Use YYYY-MM-DD."}, status=status.HTTP_400_BAD_REQUEST)

        target_class, err = _resolve_target_class_for_daily_attendance(user, class_id)
        if err:
            return Response({"detail": err}, status=status.HTTP_400_BAD_REQUEST if "not found" in err else status.HTTP_403_FORBIDDEN)

        if not records_data:
            return Response({"detail": "records list cannot be empty."}, status=status.HTTP_400_BAD_REQUEST)

        existing_session = AttendanceSession.objects.filter(
            academic_class=target_class,
            session_date=target_date,
            session_type=AttendanceSession.SessionType.CLASS_DAILY
        ).first()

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
                status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
            ).values_list('id', flat=True)
        )

        saved_count = 0
        with transaction.atomic():
            if existing_session:
                session_obj = existing_session
                session_obj.marked_by = user
                session_obj.remarks = data.get('remarks', session_obj.remarks)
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
                    remarks=data.get('remarks', '')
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
                        'session_date': target_date.isoformat(),
                        'session_type': 'CLASS_DAILY',
                        'marked_by': user.username,
                        'total_records': saved_count
                    }
                )
            except Exception:
                pass

        return Response({
            "message": "Daily class attendance recorded successfully.",
            "session_id": session_obj.id,
            "session_date": target_date.isoformat(),
            "records_count": saved_count
        }, status=status.HTTP_200_OK)