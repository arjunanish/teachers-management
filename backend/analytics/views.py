from django.shortcuts import render

# Create your views here.
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied
from common.utils import get_active_hod_department
from accounts.models import CustomUser
from academics.models import AcademicClass
from students.models import StudentAcademicEnrollment, StudentMaster
from .services import calculate_student_attendance, calculate_batch_student_attendance, generate_student_grade_card


def _can_view_enrollment(user, enrollment):
    if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
        return True
    if user.role == CustomUser.Role.STUDENT:
        return enrollment.student.user_id == user.id
    if user.role == CustomUser.Role.HOD:
        department = get_active_hod_department(user, raise_exception=False)
        return bool(
            department
            and enrollment.academic_class.course.department_id == department.id
        )
    if user.role == CustomUser.Role.TEACHER:
        profile = getattr(user, 'teacher_profile', None)
        if not profile:
            return False
        if profile.primary_classes.filter(id=enrollment.academic_class_id).exists():
            return True
        assignments = profile.subject_assignments.filter(
            is_active=True,
            academic_class_id=enrollment.academic_class_id
        )
        if assignments.filter(course_basket_item__isnull=True).exists():
            return True
        return enrollment.subject_registrations.filter(
            course_basket_item__teacher_assignments__teacher=profile,
            course_basket_item__teacher_assignments__is_active=True,
            status='REGISTERED'
        ).exists()
    return False

class StudentAttendanceAnalyticsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, enrollment_id=None):
        """
        GET /api/v1/analytics/attendance/student/<enrollment_id>/
        Returns total classes, attended classes, percentage, and shortage flag.
        """
        try:
            enrollment = StudentAcademicEnrollment.objects.select_related('student__user').get(id=enrollment_id)
        except StudentAcademicEnrollment.DoesNotExist:
            return Response({"error": "Enrollment not found."}, status=status.HTTP_404_NOT_FOUND)

        if not _can_view_enrollment(request.user, enrollment):
            raise PermissionDenied("You are not authorized to view this enrollment's attendance.")

        data = calculate_student_attendance(enrollment.id)
        data["student_name"] = enrollment.student.user.get_full_name()
        data["roll_number"] = enrollment.roll_number
        return Response(data, status=status.HTTP_200_OK)


class StudentGradeCardView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, enrollment_id=None):
        """
        GET /api/v1/analytics/grades/student/<enrollment_id>/
        Returns aggregated marksheet and percentage.
        """
        try:
            enrollment = StudentAcademicEnrollment.objects.select_related('student__user').get(id=enrollment_id)
        except StudentAcademicEnrollment.DoesNotExist:
            return Response({"error": "Enrollment not found."}, status=status.HTTP_404_NOT_FOUND)

        if not _can_view_enrollment(request.user, enrollment):
            raise PermissionDenied("You are not authorized to view this enrollment's grades.")

        data = generate_student_grade_card(enrollment.id)
        return Response(data, status=status.HTTP_200_OK)


class ClassAttendanceSummaryView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, class_id=None):
        """
        GET /api/v1/analytics/attendance/class/<class_id>/
        Returns attendance metrics for all active students in a cohort.
        """
        if request.user.role == CustomUser.Role.STUDENT:
            return Response({"error": "Unauthorized."}, status=status.HTTP_403_FORBIDDEN)

        if request.user.role == CustomUser.Role.HOD:
            department = get_active_hod_department(request.user, raise_exception=True)
            if not AcademicClass.objects.filter(
                id=class_id,
                course__department=department
            ).exists():
                raise PermissionDenied("You cannot view attendance outside your department.")
        elif request.user.role == CustomUser.Role.TEACHER:
            profile = getattr(request.user, 'teacher_profile', None)
            if not profile or not profile.primary_classes.filter(id=class_id).exists():
                raise PermissionDenied("Class attendance overview is restricted to its Class Teacher.")
        elif request.user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            raise PermissionDenied("You are not authorized to view class attendance.")

        enrollments = list(StudentAcademicEnrollment.objects.filter(
            academic_class_id=class_id,
            status='ENROLLED'
        ).select_related('student__user').order_by('roll_number'))

        enrollment_ids = [e.id for e in enrollments]
        batch_stats = calculate_batch_student_attendance(enrollment_ids)

        roster_analytics = []
        for e in enrollments:
            stats = batch_stats.get(e.id, calculate_student_attendance(e.id))
            stats["enrollment_id"] = e.id
            stats["roll_number"] = e.roll_number
            stats["student_name"] = e.student.user.get_full_name()
            roster_analytics.append(stats)

        return Response(roster_analytics, status=status.HTTP_200_OK)