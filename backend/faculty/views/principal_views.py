# faculty/views/principal_views.py
from django.db.models import Q
from django.utils import timezone
from rest_framework import status
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated

from accounts.models import CustomUser
from academics.models import Department
from students.models import StudentMaster
from attendance.models import AttendanceRecord
from ..models import TeacherProfile


class IsPrincipalRole(IsAuthenticated):
    def has_permission(self, request, view):
        if not super().has_permission(request, view):
            return False
        role = str(getattr(request.user, 'role', '')).upper()
        return role in [CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN] or request.user.is_superuser


class PrincipalDashboardSummaryView(APIView):
    permission_classes = [IsPrincipalRole]

    def get(self, request):
        today = timezone.localdate()
        departments_summary = []

        for dept in Department.objects.filter(is_active=True).order_by('name'):
            dept_faculty = TeacherProfile.objects.filter(department=dept, is_active=True).count()
            dept_students = StudentMaster.objects.filter(department=dept, academic_status='ACTIVE').count()

            dept_records = AttendanceRecord.objects.filter(
                Q(session__academic_class__course__department=dept) |
                Q(session__assignment__academic_class__course__department=dept),
                session__session_date=today
            )
            d_total = dept_records.count()
            d_present = dept_records.filter(status__in=['PRESENT', 'LATE']).count()
            d_rate = round((d_present / d_total * 100), 1) if d_total > 0 else 0.0

            departments_summary.append({
                "id": dept.id,
                "name": dept.name,
                "code": dept.code,
                "faculty_count": dept_faculty,
                "student_count": dept_students,
                "today_attendance_percentage": d_rate,
            })

        return Response({
            "counts": {
                "departments": Department.objects.filter(is_active=True).count(),
                "faculty": TeacherProfile.objects.filter(is_active=True).count(),
                "students": StudentMaster.objects.filter(academic_status='ACTIVE').count(),
                "pending_approvals": CustomUser.objects.filter(
                    role__in=[CustomUser.Role.HOD, CustomUser.Role.TEACHER],
                    account_status='PENDING'
                ).count(),
            },
            "departments": departments_summary,
            "date": today.strftime("%d %b %Y"),
        }, status=status.HTTP_200_OK)