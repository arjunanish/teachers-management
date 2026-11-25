from django.utils import timezone
from django.db.models import Q
from rest_framework import status
from rest_framework.views import APIView
from rest_framework.response import Response

from common.utils import get_active_hod_department
from common.permissions import IsActiveHODUser
from ..models import AttendanceRecord


class TodayLateComersView(APIView):
    """
    GET /api/v1/attendance/today-late/
    Returns late-coming students belonging to the HOD's active department for today.
    """
    permission_classes = [IsActiveHODUser]

    def get(self, request):
        dept = get_active_hod_department(request.user)
        today = timezone.now().date()

        records = AttendanceRecord.objects.filter(
            status='LATE',
            session__session_date=today
        ).filter(
            Q(enrollment__student__department=dept) |
            Q(session__academic_class__course__department=dept) |
            Q(session__assignment__academic_class__course__department=dept)
        ).select_related(
            'enrollment__student__user',
            'enrollment__academic_class__course',
            'enrollment__academic_class__academic_year',
            'session__assignment__academic_class__course',
            'session__assignment__academic_class__academic_year',
            'session__academic_class__course',
            'session__academic_class__academic_year'
        ).distinct()

        data = []
        for r in records:
            cls_obj = r.session.academic_class or (r.session.assignment.academic_class if r.session and r.session.assignment else None) or (r.enrollment.academic_class if r.enrollment else None)
            course_code = cls_obj.course.code if cls_obj and cls_obj.course else "BCA"
            course_name = cls_obj.course.name if cls_obj and cls_obj.course else ""
            year_num = cls_obj.year_number if cls_obj and hasattr(cls_obj, 'year_number') else 1
            year_of_study = f"Year {year_num}"
            admission_batch = cls_obj.academic_year.name if cls_obj and cls_obj.academic_year else ""
            sem_num = getattr(cls_obj, 'current_semester', None) or (year_num * 2 - 1)
            semester = f"Sem {sem_num}"
            academic_class_id = cls_obj.id if cls_obj else None
            class_name = f"{course_code} {semester}" if course_code else str(cls_obj)
            cohort_display = f"{course_code} · {year_of_study} · {semester}"
            full_name = r.enrollment.student.user.get_full_name() or r.enrollment.student.user.username
            arrival_time = r.late_time.strftime("%I:%M %p").lstrip('0') if r.late_time else (r.created_at.strftime("%I:%M %p").lstrip('0') if hasattr(r, 'created_at') and r.created_at else "Late")
            display = f"{full_name} — {cohort_display} · Late at {arrival_time}"
            data.append({
                "id": str(r.id),
                "student_id": str(r.enrollment.student.id) if r.enrollment else str(r.id),
                "name": full_name,
                "course_code": course_code,
                "course_name": course_name,
                "class_name": class_name,
                "year_of_study": year_of_study,
                "admission_batch": admission_batch,
                "semester_number": sem_num,
                "semester": semester,
                "cohort_display": cohort_display,
                "academic_class_id": academic_class_id,
                "time": arrival_time,
                "arrival_time": arrival_time,
                "late_time": r.late_time.strftime("%H:%M") if r.late_time else None,
                "display": display
            })

        return Response(data, status=status.HTTP_200_OK)