from django.shortcuts import render

# Create your views here.
from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied
from django.db.models import Q
from common.utils import get_active_hod_department
from accounts.models import CustomUser
from .models import Assessment, StudentMark
from .serializers import (
    AssessmentSerializer,
    StudentMarkSerializer,
    BulkMarksSubmissionSerializer
)

class AssessmentViewSet(viewsets.ModelViewSet):
    queryset = Assessment.objects.select_related(
        'assignment__subject',
        'assignment__academic_class__course__department',
        'assignment__teacher__user'
    ).prefetch_related('marks__enrollment__student__user').all()
    serializer_class = AssessmentSerializer
    filterset_fields = ['assignment', 'assessment_type', 'status']
    search_fields = ['title', 'assignment__subject__code', 'assignment__subject__name']

    def get_queryset(self):
        user = self.request.user
        if not user.is_authenticated:
            return Assessment.objects.none()

        if user.role == CustomUser.Role.ADMIN:
            return self.queryset
        if user.role == CustomUser.Role.PRINCIPAL:
            return self.queryset

        if user.role == CustomUser.Role.HOD:
            department = get_active_hod_department(user, raise_exception=True)
            return self.queryset.filter(
                assignment__academic_class__course__department=department
            )

        if user.role == CustomUser.Role.TEACHER:
            return self.queryset.filter(assignment__teacher__user=user)

        if user.role == CustomUser.Role.STUDENT:
            return self.queryset.filter(
                Q(
                    assignment__course_basket_item__isnull=True,
                    assignment__academic_class__student_roster__student__user=user
                )
                | Q(
                    assignment__course_basket_item__student_enrollments__student_academic_enrollment__student__user=user,
                    assignment__course_basket_item__student_enrollments__status='REGISTERED',
                    assignment__course_basket_item__student_enrollments__student_academic_enrollment__status='ENROLLED'
                ),
                status__in=[Assessment.Status.SUBMITTED, Assessment.Status.LOCKED]
            ).distinct()

        return Assessment.objects.none()

    def perform_create(self, serializer):
        user = self.request.user
        assignment = serializer.validated_data['assignment']

        if user.role == CustomUser.Role.TEACHER:
            if assignment.teacher.user != user or not assignment.is_active:
                raise PermissionDenied("You are not assigned to this subject/cohort.")
        elif user.role == CustomUser.Role.HOD:
            department = get_active_hod_department(user, raise_exception=True)
            if assignment.academic_class.course.department_id != department.id:
                raise PermissionDenied("You cannot manage assessments outside your department.")
        elif user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            raise PermissionDenied("Only an authorized subject teacher or administrator can create assessments.")
        serializer.save()

    def perform_update(self, serializer):
        instance = self.get_object()
        if instance.status == Assessment.Status.LOCKED and self.request.user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.HOD]:
            raise PermissionDenied("This assessment is locked and cannot be edited by teachers.")
        serializer.save()

    @action(detail=True, methods=['post'], url_path='submit-marks')
    def submit_marks(self, request, pk=None):
        """
        POST /api/v1/grading/assessments/<id>/submit-marks/
        Atomic bulk upsert of marks for an assessment.
        """
        assessment = self.get_object()

        if assessment.status == Assessment.Status.LOCKED and request.user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.HOD]:
            return Response(
                {"error": "Marks submission is locked for this assessment."},
                status=status.HTTP_403_FORBIDDEN
            )

        if request.user.role == CustomUser.Role.TEACHER and assessment.assignment.teacher.user != request.user:
            return Response(
                {"error": "Unauthorized to submit marks for this assessment."},
                status=status.HTTP_403_FORBIDDEN
            )

        serializer = BulkMarksSubmissionSerializer(
            data=request.data,
            context={'assessment': assessment}
        )
        serializer.is_valid(raise_exception=True)
        serializer.save()

        return Response(
            {"message": "Marks recorded successfully.", "assessment_id": assessment.id},
            status=status.HTTP_200_OK
        )

    @action(detail=True, methods=['patch'], permission_classes=[IsAuthenticated])
    def lock(self, request, pk=None):
        """Locks an assessment to prevent further modifications."""
        assessment = self.get_object()
        if request.user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.HOD]:
            return Response({"error": "Only HODs or Admins can lock assessments."}, status=status.HTTP_403_FORBIDDEN)
        
        assessment.status = Assessment.Status.LOCKED
        assessment.save(update_fields=['status'])
        return Response({"message": "Assessment locked successfully."})