from django.shortcuts import render, get_object_or_404
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied, ValidationError

from common.utils import get_active_hod_department
from common.permissions import IsHODUserRole
from accounts.models import CustomUser
from faculty.models import TeacherProfile
from academics.models import AcademicClass
from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment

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
        'assignment__academic_class__academic_year',
        'assignment__teacher__user'
    ).prefetch_related('marks__enrollment__student__user').all()
    serializer_class = AssessmentSerializer
    filterset_fields = ['assignment', 'assessment_type', 'status']
    search_fields = ['title', 'assignment__subject__code', 'assignment__subject__name']

    def get_queryset(self):
        user = self.request.user
        if not user.is_authenticated:
            return Assessment.objects.none()

        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return self.queryset

        if user.role == CustomUser.Role.HOD:
            department = get_active_hod_department(user, raise_exception=True)
            return self.queryset.filter(
                assignment__academic_class__course__department=department
            )

        if user.role == CustomUser.Role.TEACHER:
            # Subject Teachers see their own assignments; Class Teachers can view their cohort's assessments
            return self.queryset.filter(
                Q(assignment__teacher__user=user) |
                Q(assignment__academic_class__class_teacher__user=user)
            ).distinct()

        if user.role == CustomUser.Role.STUDENT:
            submitted_status = getattr(Assessment.Status, 'SUBMITTED', 'SUBMITTED')
            locked_status = getattr(Assessment.Status, 'LOCKED', 'LOCKED')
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
                status__in=[submitted_status, locked_status]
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
        user = self.request.user

        # 1. Class Teachers cannot modify assessments belonging to other teachers
        if user.role == CustomUser.Role.TEACHER and instance.assignment.teacher.user != user:
            raise PermissionDenied("Only the allocated subject teacher can modify this assessment.")

        # 2. Check lock status
        locked_status = getattr(Assessment.Status, 'LOCKED', 'LOCKED')
        if instance.status == locked_status and user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.HOD]:
            raise PermissionDenied("This assessment is locked and cannot be edited by teachers.")

        serializer.save()

    @action(detail=True, methods=['get'], url_path='marksheet', permission_classes=[IsAuthenticated])
    def marksheet(self, request, pk=None):
        """
        GET /api/v1/grading/assessments/<id>/marksheet/
        Returns the full student roster (core cohort or registered elective basket)
        merged with any existing marks entered for this assessment.
        """
        assessment = self.get_object()
        user = request.user

        # Permission check: Assigned teacher, class teacher, HOD, or Admin
        if user.role == CustomUser.Role.TEACHER:
            is_assigned = (assessment.assignment.teacher.user == user)
            is_class_teacher = (
                assessment.assignment.academic_class.class_teacher and
                assessment.assignment.academic_class.class_teacher.user == user
            )
            if not is_assigned and not is_class_teacher:
                raise PermissionDenied("You are not authorized to view this marksheet.")

        # Determine eligible roster based on FYUGP Basket vs Core Class
        assignment = assessment.assignment
        if assignment.course_basket_item_id:
            enrollments = StudentAcademicEnrollment.objects.filter(
                status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
                subject_registrations__course_basket_item=assignment.course_basket_item,
                subject_registrations__status=StudentSubjectEnrollment.Status.REGISTERED
            ).select_related('student__user', 'academic_class').distinct().order_by('roll_number')
        else:
            enrollments = StudentAcademicEnrollment.objects.filter(
                academic_class=assignment.academic_class,
                status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
            ).select_related('student__user', 'academic_class').order_by('roll_number')

        # Existing marks map
        existing_marks = {
            m.enrollment_id: m
            for m in StudentMark.objects.filter(assessment=assessment).select_related('enrollment')
        }

        roster_data = []
        for e in enrollments:
            mark_obj = existing_marks.get(e.id)
            roster_data.append({
                "enrollment_id": e.id,
                "student_id": e.student.id,
                "roll_number": e.roll_number,
                "student_name": e.student.user.get_full_name() or e.student.user.username,
                "marks_obtained": float(mark_obj.marks_obtained) if mark_obj and mark_obj.marks_obtained is not None else None,
                "is_absent": getattr(mark_obj, 'is_absent', False) if mark_obj else False,
                "status": getattr(mark_obj, 'status', 'NOT_ENTERED') if mark_obj else 'NOT_ENTERED',
                "remarks": getattr(mark_obj, 'remarks', '') if mark_obj else ''
            })

        return Response({
            "assessment_id": assessment.id,
            "title": getattr(assessment, 'title', getattr(assessment, 'name', 'Assessment')),
            "assessment_type": getattr(assessment, 'assessment_type', 'INTERNAL'),
            "max_marks": float(getattr(assessment, 'max_marks', 50)),
            "status": assessment.status,
            "subject_code": assignment.subject.code,
            "subject_name": assignment.subject.name,
            "academic_class_name": str(assignment.academic_class),
            "teacher_name": assignment.teacher.user.get_full_name() or assignment.teacher.user.username,
            "roster": roster_data
        }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='submit-marks')
    def submit_marks(self, request, pk=None):
        """
        POST /api/v1/grading/assessments/<id>/submit-marks/
        Atomic bulk upsert of marks for an assessment.
        """
        assessment = self.get_object()
        locked_status = getattr(Assessment.Status, 'LOCKED', 'LOCKED')

        if assessment.status == locked_status and request.user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.HOD]:
            return Response(
                {"error": "Marks submission is locked for this assessment."},
                status=status.HTTP_403_FORBIDDEN
            )

        if request.user.role == CustomUser.Role.TEACHER and assessment.assignment.teacher.user != request.user:
            return Response(
                {"error": "Unauthorized to submit marks for this assessment. Only the assigned subject teacher can enter marks."},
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

    @action(detail=True, methods=['post'], url_path='submit-for-approval', permission_classes=[IsAuthenticated])
    def submit_for_approval(self, request, pk=None):
        """
        POST /api/v1/grading/assessments/<id>/submit-for-approval/
        Subject teacher submits marks to HOD for formal approval.
        """
        assessment = self.get_object()
        if request.user.role == CustomUser.Role.TEACHER and assessment.assignment.teacher.user != request.user:
            return Response({"error": "Only the assigned subject teacher can submit marks for approval."}, status=status.HTTP_403_FORBIDDEN)

        submitted_status = getattr(Assessment.Status, 'SUBMITTED', 'SUBMITTED')
        with transaction.atomic():
            assessment.status = submitted_status
            assessment.save(update_fields=['status'])
            # Update marks to submitted
            StudentMark.objects.filter(assessment=assessment).update(status='SUBMITTED')

        return Response({"message": "Assessment marks submitted to HOD for review.", "status": assessment.status}, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='approve', permission_classes=[IsAuthenticated])
    def approve(self, request, pk=None):
        """
        POST /api/v1/grading/assessments/<id>/approve/
        HOD / Admin approves assessment marks.
        """
        if request.user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.HOD, CustomUser.Role.PRINCIPAL]:
            return Response({"error": "Only HODs or Administrators can approve marks."}, status=status.HTTP_403_FORBIDDEN)

        assessment = self.get_object()
        if request.user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(request.user, raise_exception=True)
            if assessment.assignment.academic_class.course.department_id != dept.id:
                raise PermissionDenied("You cannot approve marks outside your department.")

        approved_status = getattr(Assessment.Status, 'APPROVED', getattr(Assessment.Status, 'LOCKED', 'APPROVED'))
        with transaction.atomic():
            assessment.status = approved_status
            assessment.save(update_fields=['status'])
            StudentMark.objects.filter(assessment=assessment).update(status='APPROVED')

        return Response({"message": "Assessment marks approved successfully.", "status": assessment.status}, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='reject', permission_classes=[IsAuthenticated])
    def reject(self, request, pk=None):
        """
        POST /api/v1/grading/assessments/<id>/reject/
        HOD rejects marks with remarks, returning it to DRAFT for the teacher to correct.
        """
        if request.user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.HOD]:
            return Response({"error": "Only HODs or Administrators can reject marks."}, status=status.HTTP_403_FORBIDDEN)

        assessment = self.get_object()
        remarks = request.data.get('remarks', 'Marks returned for corrections.')
        draft_status = getattr(Assessment.Status, 'DRAFT', 'DRAFT')

        with transaction.atomic():
            assessment.status = draft_status
            assessment.save(update_fields=['status'])
            StudentMark.objects.filter(assessment=assessment).update(status='REJECTED', remarks=remarks)

        return Response({"message": "Assessment returned to teacher for revision.", "remarks": remarks}, status=status.HTTP_200_OK)

    @action(detail=True, methods=['patch'], permission_classes=[IsAuthenticated])
    def lock(self, request, pk=None):
        """Locks an assessment to prevent further modifications."""
        assessment = self.get_object()
        if request.user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.HOD]:
            return Response({"error": "Only HODs or Admins can lock assessments."}, status=status.HTTP_403_FORBIDDEN)

        locked_status = getattr(Assessment.Status, 'LOCKED', 'LOCKED')
        assessment.status = locked_status
        assessment.save(update_fields=['status'])
        return Response({"message": "Assessment locked successfully."})


class StudentMarkViewSet(viewsets.ReadOnlyModelViewSet):
    """
    Read-only viewset for inspecting recorded student marks.
    Subject teachers view marks for their assigned subjects;
    Class teachers view published marks for students in their assigned class.
    """
    queryset = StudentMark.objects.select_related(
        'assessment__assignment__subject',
        'assessment__assignment__academic_class',
        'enrollment__student__user'
    ).all()
    serializer_class = StudentMarkSerializer
    permission_classes = [IsAuthenticated]
    filterset_fields = ['assessment', 'enrollment', 'status']

    def get_queryset(self):
        user = self.request.user
        if not user.is_authenticated:
            return StudentMark.objects.none()

        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return self.queryset

        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            return self.queryset.filter(
                assessment__assignment__academic_class__course__department=dept
            )

        if user.role == CustomUser.Role.TEACHER:
            return self.queryset.filter(
                Q(assessment__assignment__teacher__user=user) |
                Q(enrollment__academic_class__class_teacher__user=user, status__in=['APPROVED', 'PUBLISHED', 'SUBMITTED'])
            ).distinct()

        if user.role == CustomUser.Role.STUDENT:
            return self.queryset.filter(
                enrollment__student__user=user,
                status__in=['APPROVED', 'PUBLISHED']
            )

        return StudentMark.objects.none()