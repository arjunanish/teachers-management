from collections import defaultdict
from rest_framework import status
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied

from accounts.models import CustomUser
from common.utils import (
    get_active_hod_department,
    get_hod_managed_department_ids,
    get_assignment_target_students_queryset,
)
from faculty.models import ClassTeacherAssignment, TeacherAssignment
from students.models import (
    ParentStudentLink,
    StudentAcademicEnrollment,
    StudentSubjectEnrollment,
)
from ..models import AttendanceSession, AttendanceRecord


def _authorize_attendance_detail_access(user, enrollment):
    """Enforces strict role and object-level ownership for student attendance detail views."""
    role = getattr(user, 'role', None)
    if role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL] or getattr(user, 'is_superuser', False):
        return

    if role == CustomUser.Role.STUDENT:
        if enrollment.student.user_id != user.id:
            raise PermissionDenied("You can only view your own attendance records.")
        return

    if role == CustomUser.Role.PARENT:
        if not ParentStudentLink.objects.filter(parent__user=user, student=enrollment.student).exists():
            raise PermissionDenied("Parents can only view attendance records for linked students.")
        return

    if role == CustomUser.Role.HOD:
        managed_ids = get_hod_managed_department_ids(user, raise_exception=False)
        if not managed_ids:
            dept = get_active_hod_department(user, raise_exception=False)
            managed_ids = {dept.id} if dept else set()
        if not managed_ids:
            raise PermissionDenied("Active HOD department could not be resolved.")
        class_dept_id = (
            enrollment.academic_class.course.department_id
            if (enrollment.academic_class and enrollment.academic_class.course)
            else None
        )
        in_own_dept = (
            (enrollment.student.department_id in managed_ids)
            or (class_dept_id in managed_ids)
        )
        if in_own_dept:
            return
        in_offered_subject = StudentSubjectEnrollment.objects.filter(
            student_academic_enrollment=enrollment,
            status='REGISTERED',
            course_basket_item__subject__course__department_id__in=managed_ids,
        ).exists()
        if not in_offered_subject:
            raise PermissionDenied("This student does not belong to your department.")
        return

    if role == CustomUser.Role.TEACHER:
        ac = enrollment.academic_class
        is_ct = bool(
            ac and (
                (ac.class_teacher and ac.class_teacher.user_id == user.id)
                or ClassTeacherAssignment.objects.filter(academic_class=ac, faculty=user).exists()
            )
        )
        if is_ct:
            return
        user_tas = TeacherAssignment.objects.filter(
            teacher__user=user,
            is_active=True,
        ).select_related('academic_class', 'course_basket_item', 'subject')
        for ta in user_tas:
            if get_assignment_target_students_queryset(ta).filter(id=enrollment.id).exists():
                return
        raise PermissionDenied("You are not authorized to view this student's attendance records.")

    raise PermissionDenied("You are not authorized to view student attendance records.")


class StudentAttendanceDetailAPIView(APIView):
    """
    GET /api/v1/attendance/student/<enrollment_id>/
    Computes and returns 100% live, real attendance statistics, monthly breakdowns,
    and recent attendance sessions directly from AttendanceRecord models.
    Zero hardcoded numbers. Returns clean empty state (0 working days) when unrecorded.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, enrollment_id):
        user = request.user
        allowed_roles = [
            CustomUser.Role.ADMIN,
            CustomUser.Role.PRINCIPAL,
            CustomUser.Role.HOD,
            CustomUser.Role.TEACHER,
            CustomUser.Role.STUDENT,
            CustomUser.Role.PARENT,
        ]
        if getattr(user, 'role', None) not in allowed_roles and not getattr(user, 'is_superuser', False):
            raise PermissionDenied("You are not authorized to view student attendance records.")

        enrollment = StudentAcademicEnrollment.objects.select_related(
            'student__user',
            'student__department',
            'academic_class__course',
            'academic_class__academic_year'
        ).filter(id=enrollment_id).first()

        if not enrollment:
            enrollment = StudentAcademicEnrollment.objects.select_related(
                'student__user',
                'student__department',
                'academic_class__course',
                'academic_class__academic_year'
            ).filter(student_id=enrollment_id).order_by('-created_at').first()

        if not enrollment:
            return Response({"detail": "Student academic enrollment not found."}, status=status.HTTP_404_NOT_FOUND)

        _authorize_attendance_detail_access(user, enrollment)

        student = enrollment.student
        student_user = student.user
        student_name = student_user.get_full_name() or student_user.username
        acad_class = enrollment.academic_class
        session_label = f"Batch {acad_class.academic_year.name if acad_class and acad_class.academic_year else ''} · Semester {acad_class.current_semester if acad_class else 1}"

        records = list(AttendanceRecord.objects.filter(
            enrollment=enrollment
        ).select_related(
            'session',
            'session__assignment__subject'
        ).order_by('-session__session_date', '-session__period_number'))

        daily_records = [r for r in records if r.session.session_type == AttendanceSession.SessionType.CLASS_DAILY]
        lecture_records = [r for r in records if r.session.session_type == AttendanceSession.SessionType.SUBJECT_LECTURE]

        attended_statuses = {'PRESENT', 'LATE', 'EXCUSED'}

        daily_total = len(daily_records)
        daily_present = sum(1 for r in daily_records if r.status in attended_statuses)
        daily_absent = sum(1 for r in daily_records if r.status == 'ABSENT')
        daily_late = sum(1 for r in daily_records if r.status == 'LATE')
        daily_rate = round((daily_present / daily_total * 100), 2) if daily_total > 0 else 0.0

        lecture_total = len(lecture_records)
        lecture_present = sum(1 for r in lecture_records if r.status in attended_statuses)
        lecture_absent = sum(1 for r in lecture_records if r.status == 'ABSENT')
        lecture_late = sum(1 for r in lecture_records if r.status == 'LATE')
        lecture_rate = round((lecture_present / lecture_total * 100), 2) if lecture_total > 0 else 0.0

        if daily_total > 0:
            total_working_days = daily_total
            present_days = daily_present
            absent_days = daily_absent
            late_days = daily_late
            overall_rate = daily_rate
        elif len(records) > 0:
            total_working_days = len(records)
            present_days = sum(1 for r in records if r.status in attended_statuses)
            absent_days = sum(1 for r in records if r.status == 'ABSENT')
            late_days = sum(1 for r in records if r.status == 'LATE')
            overall_rate = round((present_days / total_working_days * 100), 2) if total_working_days > 0 else 0.0
        else:
            total_working_days = 0
            present_days = 0
            absent_days = 0
            late_days = 0
            overall_rate = 0.0

        month_groups = defaultdict(list)
        for r in records:
            s_date = r.session.session_date
            key = (s_date.year, s_date.month)
            month_groups[key].append(r)

        monthly_history = []
        for (year, month_num) in sorted(month_groups.keys()):
            m_records = month_groups[(year, month_num)]
            m_total = len(m_records)
            m_present = sum(1 for r in m_records if r.status in attended_statuses)
            m_absent = sum(1 for r in m_records if r.status == 'ABSENT')
            m_late = sum(1 for r in m_records if r.status == 'LATE')
            m_rate = round((m_present / m_total * 100), 2) if m_total > 0 else 0.0
            month_label = m_records[0].session.session_date.strftime("%B %Y")
            monthly_history.append({
                "month": month_label,
                "working_days": m_total,
                "present_days": m_present,
                "absent_days": m_absent,
                "late_days": m_late,
                "attendance_rate": m_rate
            })

        recent_attendance = []
        for r in records[:10]:
            s_date = r.session.session_date
            sub_name = (
                r.session.assignment.subject.name
                if r.session.assignment and r.session.assignment.subject
                else ("Daily Roll-call" if r.session.session_type == "CLASS_DAILY" else "Class Session")
            )
            time_display = "—"
            if r.late_time:
                time_display = r.late_time.strftime("%I:%M %p").lstrip('0')
            elif r.status == 'PRESENT':
                time_display = "On time"

            disp_status = "Present"
            if r.status == 'ABSENT':
                disp_status = "Absent"
            elif r.status == 'LATE':
                disp_status = "Late"
            elif r.status == 'EXCUSED':
                disp_status = "Excused"

            recent_attendance.append({
                "date": s_date.strftime("%d %b %Y"),
                "status": disp_status,
                "time": time_display,
                "session_type": sub_name
            })

        subject_groups = defaultdict(list)
        for r in lecture_records:
            if r.session.assignment and r.session.assignment.subject:
                sub = r.session.assignment.subject
                subject_groups[sub.id].append((sub, r))

        subject_breakdown = []
        for sub_id, items in subject_groups.items():
            sub_obj = items[0][0]
            s_recs = [it[1] for it in items]
            s_tot = len(s_recs)
            s_att = sum(1 for r in s_recs if r.status in attended_statuses)
            s_abs = sum(1 for r in s_recs if r.status == 'ABSENT')
            s_late = sum(1 for r in s_recs if r.status == 'LATE')
            s_pct = round((s_att / s_tot * 100), 2) if s_tot > 0 else 0.0
            subject_breakdown.append({
                "subject_id": sub_obj.id,
                "subject_code": sub_obj.code,
                "subject_name": sub_obj.name,
                "total_lectures": s_tot,
                "attended_lectures": s_att,
                "absent_lectures": s_abs,
                "late_lectures": s_late,
                "percentage": s_pct,
                "is_shortage": s_tot >= 5 and s_pct < 75.0
            })

        return Response({
            "enrollment_id": enrollment.id,
            "student_id": str(student.id),
            "student_name": student_name,
            "admission_number": student.admission_number,
            "roll_number": enrollment.roll_number or '',
            "session_label": session_label,
            "total_working_days": total_working_days,
            "present_days": present_days,
            "absent_days": absent_days,
            "late_days": late_days,
            "attendance_rate": overall_rate,
            "overall_percentage": overall_rate,
            "is_shortage": total_working_days >= 5 and overall_rate < 75.0,
            "daily_attendance": {
                "total_days": daily_total,
                "attended_days": daily_present,
                "absent_days": daily_absent,
                "late_days": daily_late,
                "percentage": daily_rate,
                "is_shortage": daily_total >= 5 and daily_rate < 75.0
            },
            "lecture_attendance": {
                "total_lectures": lecture_total,
                "attended_lectures": lecture_present,
                "absent_lectures": lecture_absent,
                "late_lectures": lecture_late,
                "percentage": lecture_rate,
                "is_shortage": lecture_total >= 5 and lecture_rate < 75.0
            },
            "monthly_history": monthly_history,
            "recent_attendance": recent_attendance,
            "subject_breakdown": subject_breakdown,
        }, status=status.HTTP_200_OK)