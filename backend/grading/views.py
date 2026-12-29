from decimal import Decimal, ROUND_HALF_UP

from django.shortcuts import render, get_object_or_404

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction

from django.db.models import Q

from django.utils import timezone

from rest_framework import viewsets, status

from rest_framework.decorators import action

from rest_framework.response import Response

from rest_framework.permissions import IsAuthenticated

from rest_framework.exceptions import PermissionDenied, ValidationError, NotFound

from common.utils import (
    get_active_hod_department,
    get_hod_managed_department_ids,
    get_assignment_target_students_queryset,
)

from common.permissions import IsHODUserRole

from accounts.models import CustomUser

from faculty.models import TeacherProfile, TeacherAssignment

from faculty.views.utils import resolve_safe_hod_department, resolve_active_class_for_class_teacher

from academics.models import AcademicClass

from students.models import ParentStudentLink, StudentAcademicEnrollment, StudentSubjectEnrollment

from .models import Assessment, StudentMark, CourseCreditConfig, FYUGPMarkRecord

from .fyugp import compute_fyugp_scheme, default_credit_split, compute_subject_result_row
from .internals import (
    ASSIGNMENT_ASSESSMENT_TYPES,
    MODEL_EXAM_ASSESSMENT_TYPES,
    compute_subject_internal_breakdown,
    compute_semester_internal_summary,
)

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
            from common.utils import get_hod_managed_department_ids
            department = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {department.id}
            return self.queryset.filter(
                Q(assignment__academic_class__course__department_id__in=managed_ids) |
                Q(assignment__target_department_id__in=managed_ids) |
                Q(assignment__teacher__user=user)
            ).distinct()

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

        if user.role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot modify assessments.")

        assignment = serializer.validated_data['assignment']

        if user.role == CustomUser.Role.TEACHER:
            if assignment.teacher.user != user or not assignment.is_active:
                raise PermissionDenied("You are not assigned to this subject/cohort.")
            _can_ta, is_primary, _shared, primary_name = _resolve_marks_context(assignment)
            if not is_primary:
                raise PermissionDenied(
                    f"Marks entry is restricted to the designated Primary faculty ({primary_name or 'Primary Faculty'})."
                )

        elif user.role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            department = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {department.id}
            is_own_teaching = bool(assignment.teacher and assignment.teacher.user_id == user.id)
            if not is_own_teaching and assignment.academic_class.course.department_id not in managed_ids:
                raise PermissionDenied("You cannot manage assessments outside your department.")

        elif user.role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot create assessments.")
        elif user.role != CustomUser.Role.ADMIN:

            raise PermissionDenied("Only an authorized subject teacher or administrator can create assessments.")

        serializer.save()

    def perform_update(self, serializer):

        instance = self.get_object()

        user = self.request.user

        if user.role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot modify assessments.")

        # 1. Class Teachers cannot modify assessments belonging to other teachers

        if user.role == CustomUser.Role.TEACHER:
            if instance.assignment.teacher.user != user:
                raise PermissionDenied("Only the allocated subject teacher can modify this assessment.")
            _can_ta, is_primary, _shared, primary_name = _resolve_marks_context(instance.assignment)
            if not is_primary:
                raise PermissionDenied(
                    f"Marks entry is restricted to the designated Primary faculty ({primary_name or 'Primary Faculty'})."
                )

        # 2. Check lock status

        locked_status = getattr(Assessment.Status, 'LOCKED', 'LOCKED')

        if instance.status == locked_status and user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.HOD]:

            raise PermissionDenied("This assessment is locked and cannot be edited by teachers.")

        serializer.save()

    def perform_destroy(self, instance):
        user = self.request.user
        role = getattr(user, 'role', None)
        if role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot delete assessments.")
        if role == CustomUser.Role.TEACHER:
            if not instance.assignment or not instance.assignment.teacher or instance.assignment.teacher.user_id != user.id:
                raise PermissionDenied("Only the allocated subject teacher can delete this assessment.")
            _can_ta, is_primary, _shared, primary_name = _resolve_marks_context(instance.assignment)
            if not is_primary:
                raise PermissionDenied(
                    f"Assessment deletion is restricted to the designated Primary faculty ({primary_name or 'Primary Faculty'})."
                )
        elif role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            dept = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
            is_own_teaching = bool(instance.assignment and instance.assignment.teacher and instance.assignment.teacher.user_id == user.id)
            class_dept_id = (
                instance.assignment.academic_class.course.department_id
                if (instance.assignment and instance.assignment.academic_class and instance.assignment.academic_class.course)
                else None
            )
            if not is_own_teaching and class_dept_id not in managed_ids and getattr(instance.assignment, 'target_department_id', None) not in managed_ids:
                raise PermissionDenied("You cannot delete assessments outside your department.")
        elif role != CustomUser.Role.ADMIN and not getattr(user, 'is_superuser', False):
            raise PermissionDenied("You do not have permission to delete this assessment.")

        locked_status = getattr(Assessment.Status, 'LOCKED', 'LOCKED')
        if instance.status == locked_status and role not in [CustomUser.Role.ADMIN, CustomUser.Role.HOD] and not getattr(user, 'is_superuser', False):
            raise PermissionDenied("This assessment is locked and cannot be deleted by teachers.")

        instance.delete()

    def marksheet(self, request, pk=None):

        """

        GET /api/v1/grading/assessments/<id>/marksheet/

        Returns the full student roster (core cohort or registered elective basket)

        merged with any existing marks entered for this assessment.

        """

        assessment = self.get_object()

        user = request.user

        # Permission check: Assigned teacher, class teacher, HOD, or Admin
        if user.role == CustomUser.Role.STUDENT:
            raise PermissionDenied("Students are not permitted to view cohort marksheets.")
        elif user.role == CustomUser.Role.TEACHER:
            is_assigned = bool(assessment.assignment.teacher and assessment.assignment.teacher.user == user)
            is_class_teacher = bool(
                assessment.assignment.academic_class.class_teacher and
                assessment.assignment.academic_class.class_teacher.user == user
            )
            if not is_assigned and not is_class_teacher:
                raise PermissionDenied("You are not authorized to view this marksheet.")
        elif user.role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            dept = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
            is_own_teaching = bool(assessment.assignment.teacher and assessment.assignment.teacher.user_id == user.id)
            if (
                not is_own_teaching
                and assessment.assignment.academic_class.course.department_id not in managed_ids
                and getattr(assessment.assignment, 'target_department_id', None) not in managed_ids
            ):
                raise PermissionDenied("Assessment does not belong to your department.")
        elif user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            raise PermissionDenied("Unauthorized to view this marksheet.")

        # Determine eligible roster based on FYUGP Basket vs Core Class

        assignment = assessment.assignment

        from common.utils import get_assignment_target_students_queryset, get_enrollment_department_meta
        enrollments = get_assignment_target_students_queryset(assignment)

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
                "admission_number": getattr(e.student, 'admission_number', '') or '',
                "roll_number": e.roll_number,
                "student_name": e.student.user.get_full_name() or e.student.user.username,
                "username": e.student.user.username,
                "email": e.student.user.email,
                **get_enrollment_department_meta(e),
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

        user = request.user
        if user.role == CustomUser.Role.STUDENT:
            raise PermissionDenied("Students are not permitted to submit assessment marks.")

        assessment = self.get_object()

        if user.role not in [CustomUser.Role.TEACHER, CustomUser.Role.HOD, CustomUser.Role.ADMIN]:
            raise PermissionDenied("Only assigned teachers, HODs, or Administrators can submit marks.")

        locked_status = getattr(Assessment.Status, 'LOCKED', 'LOCKED')

        if assessment.status == locked_status and user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.HOD]:

            return Response(

                {"error": "Marks submission is locked for this assessment."},

                status=status.HTTP_403_FORBIDDEN

            )

        if user.role == CustomUser.Role.TEACHER:
            if assessment.assignment.teacher.user != user:
                return Response(
                    {"error": "Unauthorized to submit marks for this assessment. Only the assigned subject teacher can enter marks."},
                    status=status.HTTP_403_FORBIDDEN
                )
            _can_ta, is_primary, _shared, primary_name = _resolve_marks_context(assessment.assignment)
            if not is_primary:
                return Response(
                    {"detail": f"Marks entry is restricted to the designated Primary faculty ({primary_name or 'Primary Faculty'})."},
                    status=status.HTTP_403_FORBIDDEN
                )

        if user.role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            dept = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
            is_own_teaching = bool(assessment.assignment.teacher and assessment.assignment.teacher.user_id == user.id)
            if not is_own_teaching and assessment.assignment.academic_class.course.department_id not in managed_ids:
                raise PermissionDenied("Cannot submit marks for a class outside your department.")

        serializer = BulkMarksSubmissionSerializer(

            data=request.data,

            context={'assessment': assessment}

        )

        serializer.is_valid(raise_exception=True)

        try:
            serializer.save()
        except DjangoValidationError as exc:
            raise _as_drf_validation_error(exc)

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
        user = request.user
        if user.role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot submit marks for approval.")
        if user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.HOD, CustomUser.Role.TEACHER]:
            raise PermissionDenied("You are not authorized to submit marks for approval.")

        assessment = self.get_object()

        if user.role == CustomUser.Role.TEACHER:
            if assessment.assignment.teacher.user != user:
                raise PermissionDenied("Only the assigned subject teacher can submit marks for approval.")
            _can_ta, is_primary, _shared, primary_name = _resolve_marks_context(assessment.assignment)
            if not is_primary:
                raise PermissionDenied(
                    f"Marks submission is restricted to the designated Primary faculty ({primary_name or 'Primary Faculty'})."
                )
        elif user.role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            dept = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
            is_own_teaching = bool(assessment.assignment.teacher and assessment.assignment.teacher.user_id == user.id)
            if not is_own_teaching and assessment.assignment.academic_class.course.department_id not in managed_ids:
                raise PermissionDenied("You cannot submit marks outside your department.")

        submitted_status = getattr(Assessment.Status, 'SUBMITTED', 'SUBMITTED')

        with transaction.atomic():
            assessment.status = submitted_status
            assessment.save(update_fields=['status'])

        return Response({"message": "Assessment marks submitted to HOD for review.", "status": assessment.status}, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='approve', permission_classes=[IsAuthenticated])

    def approve(self, request, pk=None):

        """

        POST /api/v1/grading/assessments/<id>/approve/

        HOD / Admin approves assessment marks.

        """

        if request.user.role == CustomUser.Role.PRINCIPAL:
            return Response({"error": "Principals have view-only access and cannot approve marks."}, status=status.HTTP_403_FORBIDDEN)
        if request.user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.HOD]:

            return Response({"error": "Only HODs or Administrators can approve marks."}, status=status.HTTP_403_FORBIDDEN)

        assessment = self.get_object()

        if request.user.role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            dept = get_active_hod_department(request.user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(request.user, raise_exception=False) or {dept.id}
            if (
                assessment.assignment.academic_class.course.department_id not in managed_ids
                and getattr(assessment.assignment, 'target_department_id', None) not in managed_ids
            ):
                raise PermissionDenied("You cannot approve marks outside your department.")

        approved_status = getattr(Assessment.Status, 'APPROVED', getattr(Assessment.Status, 'LOCKED', 'APPROVED'))

        with transaction.atomic():

            assessment.status = approved_status

            assessment.save(update_fields=['status'])

            # status tracked on Assessment model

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

    serializer_class = StudentMarkSerializer

    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        user = self.request.user

        if user.role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot modify assessments.")
        if not user or not user.is_authenticated:
            return StudentMark.objects.none()

        qs = StudentMark.objects.select_related(
            'assessment__assignment__subject',
            'assessment__assignment__teacher__user',
            'enrollment__student__user',
            'enrollment__academic_class'
        )

        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return qs

        if user.role == CustomUser.Role.STUDENT:
            return qs.filter(enrollment__student__user=user)

        if user.role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            dept = get_active_hod_department(user, raise_exception=False)
            if not dept:
                return StudentMark.objects.none()
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
            return qs.filter(
                Q(assessment__assignment__academic_class__course__department_id__in=managed_ids) |
                Q(assessment__assignment__target_department_id__in=managed_ids)
            ).distinct()

        if user.role == CustomUser.Role.TEACHER:
            from faculty.models import ClassTeacherAssignment
            ct_class_ids = list(ClassTeacherAssignment.objects.filter(faculty=user).values_list('academic_class_id', flat=True))
            if hasattr(user, 'teacher_profile') and user.teacher_profile:
                ct_class_ids += list(AcademicClass.objects.filter(class_teacher=user.teacher_profile).values_list('id', flat=True))

            return qs.filter(
                Q(assessment__assignment__teacher__user=user) |
                Q(enrollment__academic_class_id__in=ct_class_ids)
            ).distinct()

        return StudentMark.objects.none()

    @action(detail=False, methods=['get'], url_path='class-performance')
    def class_performance(self, request):
        """
        Returns class students with aggregated marks and Assignment + Model Exam internal summaries.
        Supports ?class_id=X or ?year=Y&semester=S with strict RBAC protection.
        """
        user = request.user
        if user.role in [CustomUser.Role.STUDENT, CustomUser.Role.PARENT]:
            raise PermissionDenied("Students and parents are not permitted to view class performance rosters.")

        class_id = request.query_params.get('class_id') or request.query_params.get('academic_class_id')
        req_year = str(request.query_params.get('year') or '').strip()
        req_semester = str(request.query_params.get('semester') or '').strip()
        from faculty.models import ClassTeacherAssignment, TeacherAssignment

        target_class = None
        allowed_subject_ids = None

        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            qs = AcademicClass.objects.filter(is_active=True)
            if class_id:
                target_class = qs.filter(id=class_id).first()
            else:
                if req_year.isdigit():
                    qs = qs.filter(year_number=int(req_year))
                elif req_semester.isdigit():
                    qs = qs.filter(year_number=(int(req_semester) - 1) // 2 + 1)
                target_class = qs.first()
        elif user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user) or get_active_hod_department(user, raise_exception=True)
            qs = AcademicClass.objects.filter(course__department=dept, is_active=True)
            if class_id:
                target_class = qs.filter(id=class_id).first()
                if not target_class:
                    raise PermissionDenied("Class does not belong to your department.")
            else:
                if req_year.isdigit():
                    qs = qs.filter(year_number=int(req_year))
                elif req_semester.isdigit():
                    qs = qs.filter(year_number=(int(req_semester) - 1) // 2 + 1)
                target_class = qs.first()
        elif user.role == CustomUser.Role.TEACHER:
            if class_id:
                target_class = AcademicClass.objects.filter(id=class_id, is_active=True).first()
                if not target_class:
                    return Response({"class_name": "", "students": []}, status=status.HTTP_404_NOT_FOUND)
                is_ct = (
                    (target_class.class_teacher and target_class.class_teacher.user == user) or
                    ClassTeacherAssignment.objects.filter(academic_class=target_class, faculty=user).exists()
                )
                ta_qs = TeacherAssignment.objects.filter(academic_class=target_class, teacher__user=user, is_active=True)
                is_st = ta_qs.exists()
                if not is_ct and not is_st:
                    raise PermissionDenied("You are not authorized to view performance data for this class.")
                if not is_ct:
                    allowed_subject_ids = set(ta_qs.values_list('subject_id', flat=True))
            else:
                target_class = resolve_active_class_for_class_teacher(user)
                if not target_class:
                    ct_assign = ClassTeacherAssignment.objects.filter(
                        faculty=user,
                        academic_class__is_active=True,
                        academic_class__academic_year__is_archived=False,
                    ).first()
                    if ct_assign:
                        target_class = ct_assign.academic_class
                    else:
                        target_class = AcademicClass.objects.filter(
                            class_teacher__user=user,
                            is_active=True,
                            academic_year__is_archived=False,
                        ).first()
                if not target_class:
                    ta = TeacherAssignment.objects.filter(
                        teacher__user=user,
                        is_active=True,
                        academic_class__is_active=True,
                        academic_class__academic_year__is_archived=False,
                    ).first()
                    if ta:
                        target_class = ta.academic_class
                        allowed_subject_ids = set(
                            TeacherAssignment.objects.filter(
                                academic_class=target_class, teacher__user=user, is_active=True
                            ).values_list('subject_id', flat=True)
                        )

        if not target_class:
            return Response({"class_id": None, "class_name": "", "enabled_semesters": [], "semesters_available": [], "active_semester": None, "students": []}, status=status.HTTP_200_OK)

        from students.views.class_teacher_views import get_batch_enabled_semesters
        perf_role_key = 'CLASS_TEACHER' if user.role == CustomUser.Role.TEACHER else ('HOD' if user.role == CustomUser.Role.HOD else None)
        enabled_sems = get_batch_enabled_semesters(target_class, role_key=perf_role_key)

        effective_sem = None
        if req_semester.isdigit():
            effective_sem = int(req_semester)
        elif enabled_sems:
            effective_sem = (
                int(target_class.active_semester)
                if (target_class.active_semester and int(target_class.active_semester) in enabled_sems)
                else int(enabled_sems[-1])
            )
        else:
            effective_sem = getattr(target_class, 'active_semester', None) or getattr(target_class, 'current_semester', None)

        display_class = target_class
        if effective_sem:
            sem_yr = (int(effective_sem) - 1) // 2 + 1
            sem_cls = AcademicClass.objects.filter(
                course_id=target_class.course_id,
                academic_year_id=target_class.academic_year_id,
                year_number=sem_yr,
                is_active=True,
            ).select_related('course', 'academic_year').first()
            if sem_cls:
                display_class = sem_cls

        enrollments = StudentAcademicEnrollment.objects.filter(
            academic_class=display_class,
            status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, 'ACTIVE']
        ).select_related('student__user').order_by('roll_number')
        if not enrollments.exists():
            enrollments = StudentAcademicEnrollment.objects.filter(
                academic_class__course_id=target_class.course_id,
                academic_class__academic_year_id=target_class.academic_year_id,
                status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, 'ACTIVE']
            ).select_related('student__user').order_by('roll_number')

        unique_enrollments = []
        seen_student_ids = set()
        for enr in enrollments:
            if enr.student_id not in seen_student_ids:
                seen_student_ids.add(enr.student_id)
                unique_enrollments.append(enr)
        enrollments = unique_enrollments
        batch_student_ids = [e.student_id for e in enrollments if e.student_id]

        marks_qs = StudentMark.objects.filter(
            enrollment__student_id__in=batch_student_ids,
            enrollment__academic_class__course_id=target_class.course_id,
            enrollment__academic_class__academic_year_id=target_class.academic_year_id,
        ).select_related('enrollment', 'assessment__assignment__subject', 'assessment__assignment__course_basket_item__course_basket')
        if allowed_subject_ids is not None:
            marks_qs = marks_qs.filter(assessment__assignment__subject_id__in=allowed_subject_ids)
        if effective_sem:
            marks_qs = marks_qs.filter(
                Q(assessment__assignment__subject__semester_number=int(effective_sem))
                | Q(assessment__assignment__course_basket_item__course_basket__semester_number=int(effective_sem))
            )

        assessments_qs = Assessment.objects.filter(
            assignment__academic_class__course_id=target_class.course_id,
            assignment__academic_class__academic_year_id=target_class.academic_year_id,
        ).select_related('assignment__subject', 'assignment__course_basket_item__course_basket')
        if allowed_subject_ids is not None:
            assessments_qs = assessments_qs.filter(assignment__subject_id__in=allowed_subject_ids)
        if effective_sem:
            assessments_qs = assessments_qs.filter(
                Q(assignment__subject__semester_number=int(effective_sem))
                | Q(assignment__course_basket_item__course_basket__semester_number=int(effective_sem))
            )

        fyugp_qs = FYUGPMarkRecord.objects.filter(
            enrollment__student_id__in=batch_student_ids,
            enrollment__academic_class__course_id=target_class.course_id,
            enrollment__academic_class__academic_year_id=target_class.academic_year_id,
        ).select_related(
            'enrollment',
            'assignment__subject',
            'assignment__course_basket_item__course_basket',
            'assignment__fyugp_mark_config'
        )
        if allowed_subject_ids is not None:
            fyugp_qs = fyugp_qs.filter(assignment__subject_id__in=allowed_subject_ids)
        if effective_sem:
            fyugp_qs = fyugp_qs.filter(
                Q(assignment__subject__semester_number=int(effective_sem))
                | Q(assignment__course_basket_item__course_basket__semester_number=int(effective_sem))
            )

        student_marks_map = {}
        for m in marks_qs:
            student_marks_map.setdefault(m.enrollment.student_id, []).append(m)

        assessments_by_subj = {}
        subject_objs_by_id = {}
        subject_item_id_map = {}
        for a in assessments_qs:
            ta = getattr(a, 'assignment', None)
            if ta and ta.subject_id:
                assessments_by_subj.setdefault(ta.subject_id, []).append(a)
                subject_objs_by_id[ta.subject_id] = ta.subject
                if ta.course_basket_item_id:
                    subject_item_id_map[ta.subject_id] = str(ta.course_basket_item_id)

        student_fyugp_map = {}
        for fr in fyugp_qs:
            student_fyugp_map.setdefault(fr.enrollment.student_id, []).append(fr)

        roster = []
        for e in enrollments:
            su = e.student.user if e.student else None
            student_name = f"{su.first_name} {su.last_name}".strip() or su.username if su else "Student"
            roll_no = e.roll_number or (e.student.admission_number if e.student else "N/A")

            s_marks = student_marks_map.get(e.student_id, [])
            valid_marks = [m for m in s_marks if m.marks_obtained is not None]
            total_obtained = sum(float(m.marks_obtained) for m in valid_marks)
            total_max = sum(float(m.assessment.max_marks or 50) for m in valid_marks)

            subject_marks = {}
            subject_grades = {}
            subject_internals = {}

            # Group StudentMark by subject_id for combined Assignment + Model Exam breakdown
            marks_by_subj = {}
            for m in s_marks:
                ta = getattr(getattr(m, 'assessment', None), 'assignment', None)
                if not ta or not ta.subject_id:
                    continue
                marks_by_subj.setdefault(ta.subject_id, []).append(m)
                subject_objs_by_id[ta.subject_id] = ta.subject
                if ta.course_basket_item_id:
                    subject_item_id_map[ta.subject_id] = str(ta.course_basket_item_id)

            int_obtained = 0.0
            int_max = 0.0
            int_evaluated_count = 0

            all_known_subj_ids = set(marks_by_subj.keys()) | set(assessments_by_subj.keys())
            for sid in all_known_subj_ids:
                sub_obj = subject_objs_by_id.get(sid)
                if not sub_obj:
                    continue
                breakdown = compute_subject_internal_breakdown(
                    subject=sub_obj,
                    student_marks=marks_by_subj.get(sid, []),
                    subject_assessments=assessments_by_subj.get(sid, []),
                    semester_number=req_semester if req_semester.isdigit() else None,
                    year_number=target_class.year_number,
                )
                sub_key = str(sid)
                item_id = subject_item_id_map.get(sid)

                if breakdown["internal_total"] is not None:
                    subject_marks[sub_key] = breakdown["internal_total"]
                    subject_grades[sub_key] = breakdown["grade"]
                    int_obtained += float(breakdown["internal_total"])
                    int_max += float(breakdown["internal_max"] or 0.0)
                    int_evaluated_count += 1
                    if item_id:
                        subject_marks[item_id] = breakdown["internal_total"]
                        subject_grades[item_id] = breakdown["grade"]

                int_entry = {
                    "assignment": breakdown["assignment_obtained"],
                    "assignment_max": breakdown["assignment_max"],
                    "model_exam": breakdown["model_exam_obtained"],
                    "model_exam_max": breakdown["model_exam_max"],
                    "test": breakdown["model_exam_obtained"],
                    "total": breakdown["internal_total"],
                    "max": breakdown["internal_max"],
                    "percentage": breakdown["percentage"],
                    "grade": breakdown["grade"],
                }
                subject_internals[sub_key] = int_entry
                if item_id:
                    subject_internals[item_id] = int_entry

            # Include FYUGP CCA + ESE records (also supplying internal fallback if no StudentMark exists)
            s_fyugp = student_fyugp_map.get(e.student_id, [])
            fyugp_eval_count = 0
            for fr in s_fyugp:
                ta = fr.assignment
                sub = getattr(ta, 'subject', None)
                if not sub:
                    continue
                cfg = getattr(ta, 'fyugp_mark_config', None)
                row = compute_subject_result_row(sub, cfg, fr)
                sub_id = str(sub.id)
                item_id = str(ta.course_basket_item_id) if ta.course_basket_item_id else None

                cca_tot = row.get('cca_total')
                ese_tot = row.get('ese_total')
                course_tot = row.get('course_total')

                disp_score = course_tot
                disp_max = row.get('grand_max') or 80
                if disp_score is None:
                    parts = [v for v in [cca_tot, ese_tot] if v is not None]
                    if parts:
                        disp_score = round(sum(parts), 2)
                        disp_max = (row.get('cca_max') or 0) if ese_tot is None else disp_max
                if disp_score is not None:
                    fyugp_eval_count += 1
                    total_obtained += float(disp_score)
                    total_max += float(disp_max or 0)
                    subject_marks[sub_id] = disp_score
                    subject_grades[sub_id] = row.get('grade') or 'Ongoing'
                    if item_id:
                        subject_marks[item_id] = disp_score
                        subject_grades[item_id] = subject_grades[sub_id]

                existing_int = subject_internals.get(sub_id)
                if cca_tot is not None and (not existing_int or existing_int.get("total") is None):
                    fa_sum = (row.get('cca_theory_fa') or 0) + (row.get('cca_practical_fa') or 0)
                    sa_sum = (row.get('cca_theory_sa') or 0) + (row.get('cca_practical_sa') or 0)
                    int_entry = {
                        'assignment': round(fa_sum, 2),
                        'assignment_max': float(row.get('cca_max') or 20) / 2,
                        'model_exam': round(sa_sum, 2),
                        'model_exam_max': float(row.get('cca_max') or 20) / 2,
                        'test': round(sa_sum, 2),
                        'total': cca_tot,
                        'max': row.get('cca_max') or 20,
                    }
                    subject_internals[sub_id] = int_entry
                    if item_id:
                        subject_internals[item_id] = int_entry
                    int_obtained += float(cca_tot)
                    int_max += float(row.get('cca_max') or 20)

            avg_pct = round((total_obtained / total_max * 100), 1) if total_max > 0 else None
            int_avg = round((int_obtained / int_max * 20), 1) if int_max > 0 and (int_evaluated_count > 0 or int_obtained > 0) else None
            int_pct = round((int_obtained / int_max * 100), 1) if int_max > 0 and (int_evaluated_count > 0 or int_obtained > 0) else None

            performance_tier = "Not Evaluated"
            if avg_pct is not None:
                if avg_pct >= 75:
                    performance_tier = "Distinction"
                elif avg_pct >= 60:
                    performance_tier = "First Class"
                elif avg_pct >= 40:
                    performance_tier = "Pass"
                else:
                    performance_tier = "Needs Attention"

            internal_status = "Pending"
            if int_pct is not None:
                internal_status = "Eligible" if int_pct >= 40 else "Needs Attention"

            roster.append({
                "enrollment_id": str(e.id),
                "student_id": str(e.student.id) if e.student else str(e.id),
                "name": student_name,
                "roll_number": roll_no,
                "admission_number": e.student.admission_number if e.student else roll_no,
                "assessments_count": len(valid_marks) + fyugp_eval_count,
                "total_obtained": round(total_obtained, 2),
                "total_max": round(total_max, 2),
                "overall_percentage": avg_pct,
                "performance_tier": performance_tier,
                "total_internal_obtained": round(int_obtained, 2) if (int_evaluated_count > 0 or int_obtained > 0) else None,
                "total_internal_max": round(int_max, 2) if int_max > 0 else None,
                "internal_percentage": int_pct,
                "internal_score": int_avg,
                "internal_average": int_avg,
                "internal_status": internal_status,
                "subject_marks": subject_marks,
                "subject_grades": subject_grades,
                "subject_internals": subject_internals
            })

        return Response({
            "class_id": str(display_class.id),
            "class_name": str(display_class),
            "year_number": display_class.year_number,
            "active_semester": effective_sem,
            "enabled_semesters": enabled_sems,
            "semesters_available": enabled_sems,
            "students": roster
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='student-sheet')
    def student_sheet(self, request):
        """
        Detailed drill-down marksheet and internal split-up for a single student.
        ?enrollment_id=<id>
        """
        enrollment_id = request.query_params.get('enrollment_id')
        if not enrollment_id:
            return Response({"detail": "enrollment_id is required."}, status=status.HTTP_400_BAD_REQUEST)

        enrollment = StudentAcademicEnrollment.objects.filter(id=enrollment_id).select_related(
            'student__user', 'academic_class'
        ).first()

        if not enrollment:
            return Response({"detail": "Student enrollment not found."}, status=status.HTTP_404_NOT_FOUND)

        user = request.user
        role = getattr(user, 'role', None)
        authorized_subject_ids = None

        if role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL] or getattr(user, 'is_superuser', False):
            pass
        elif role == CustomUser.Role.STUDENT:
            if enrollment.student.user_id != user.id:
                raise PermissionDenied("You can only view your own marksheet.")
        elif role == CustomUser.Role.PARENT:
            if not ParentStudentLink.objects.filter(parent__user=user, student=enrollment.student).exists():
                raise PermissionDenied("Parents can only view marksheets for linked students.")
        elif role == CustomUser.Role.TEACHER:
            from faculty.models import ClassTeacherAssignment, TeacherAssignment
            is_ct = (
                (enrollment.academic_class.class_teacher and enrollment.academic_class.class_teacher.user_id == user.id) or
                ClassTeacherAssignment.objects.filter(academic_class=enrollment.academic_class, faculty=user).exists()
            )
            if not is_ct:
                user_tas = TeacherAssignment.objects.filter(
                    teacher__user=user,
                    is_active=True,
                ).select_related('academic_class', 'course_basket_item', 'subject')
                authorized_subject_ids = {
                    ta.subject_id
                    for ta in user_tas
                    if ta.subject_id and get_assignment_target_students_queryset(ta).filter(id=enrollment.id).exists()
                }
                if not authorized_subject_ids:
                    raise PermissionDenied("You are not authorized to view this student's marksheet.")
        elif role == CustomUser.Role.HOD:
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False)
            if not managed_ids:
                dept = get_active_hod_department(user, raise_exception=True)
                managed_ids = {dept.id}
            class_dept_id = (
                enrollment.academic_class.course.department_id
                if (enrollment.academic_class and enrollment.academic_class.course)
                else None
            )
            in_own_dept = (
                (enrollment.student and enrollment.student.department_id in managed_ids)
                or (class_dept_id in managed_ids)
            )
            in_offered_subject = StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment=enrollment,
                status='REGISTERED',
                course_basket_item__subject__course__department_id__in=managed_ids,
            ).exists()
            if not in_own_dept and not in_offered_subject:
                raise PermissionDenied("Student does not belong to your department.")
        else:
            raise PermissionDenied("You are not authorized to view this marksheet.")

        su = enrollment.student.user if enrollment.student else None
        student_info = {
            "name": f"{su.first_name} {su.last_name}".strip() or su.username if su else "Student",
            "roll_number": enrollment.roll_number or enrollment.student.admission_number,
            "admission_number": enrollment.student.admission_number if enrollment.student else "",
            "class_name": str(enrollment.academic_class)
        }

        marks_qs = StudentMark.objects.filter(
            enrollment=enrollment
        ).select_related(
            'assessment__assignment__subject',
            'assessment__assignment__teacher__user'
        ).order_by('-assessment__created_at')

        if authorized_subject_ids is not None:
            marks_qs = marks_qs.filter(assessment__assignment__subject_id__in=authorized_subject_ids)

        records = []
        for m in marks_qs:
            sub = m.assessment.assignment.subject
            teacher_user = m.assessment.assignment.teacher.user if m.assessment.assignment.teacher else None
            teacher_name = f"{teacher_user.first_name} {teacher_user.last_name}".strip() if teacher_user else "Faculty"

            max_m = float(m.assessment.max_marks or 50)
            obt_m = float(m.marks_obtained) if m.marks_obtained is not None else None
            pct = round((obt_m / max_m * 100), 1) if obt_m is not None and max_m > 0 else None

            records.append({
                "mark_id": str(m.id),
                "assessment_id": str(m.assessment.id),
                "subject_code": sub.code,
                "subject_name": sub.name,
                "faculty_name": teacher_name,
                "assessment_title": m.assessment.title,
                "assessment_type": m.assessment.assessment_type,
                "max_marks": max_m,
                "marks_obtained": obt_m,
                "percentage": pct,
                "status": m.assessment.status,
                "remarks": getattr(m, 'remarks', '') or 'Good progress'
            })

        return Response({
            "student": student_info,
            "marks": records
        }, status=status.HTTP_200_OK)


def _as_drf_validation_error(exc):
    """Convert a Django model ValidationError into a structured DRF HTTP 400 ValidationError."""
    if hasattr(exc, 'message_dict'):
        return ValidationError(exc.message_dict)
    if hasattr(exc, 'messages'):
        return ValidationError({"detail": exc.messages[0] if len(exc.messages) == 1 else exc.messages})
    return ValidationError({"detail": str(exc)})


def _resolve_marks_context(assignment):
    """
    Resolve sibling Primary assignment metadata when multiple faculty share a subject ("Mix").
    In Sharing mode (`is_sharing=True`), per-target-department allocations are independent
    so each shared teacher has full marks access for their mapped cohort unless two teachers
    share the exact same `(academic_class, subject, target_department)`.
    """
    ac_id = getattr(assignment, 'academic_class_id', None)
    sub_id = getattr(assignment, 'subject_id', None)
    if not isinstance(ac_id, int) or not isinstance(sub_id, int):
        return assignment, bool(getattr(assignment, 'is_primary', True)), False, ""

    siblings = list(
        TeacherAssignment.objects.filter(
            academic_class_id=ac_id,
            subject_id=sub_id,
            target_department_id=getattr(assignment, 'target_department_id', None),
            is_active=True,
        ).select_related('teacher__user').order_by('-is_primary', 'id')
    )
    is_sharing_mode = bool(getattr(assignment, 'is_sharing', False))
    if is_sharing_mode:
        t_name = (
            (assignment.teacher.user.get_full_name() or assignment.teacher.user.username)
            if (assignment.teacher and assignment.teacher.user)
            else ""
        )
        return assignment, True, False, t_name

    primary_ta = next((st for st in siblings if getattr(st, 'is_primary', True)), None)
    pending_primary = None
    if primary_ta is None:
        pending_primary = (
            TeacherAssignment.objects.filter(
                academic_class_id=assignment.academic_class_id,
                subject_id=assignment.subject_id,
                target_department_id=getattr(assignment, 'target_department_id', None),
                approval_status='PENDING',
                is_primary=True,
            )
            .select_related('teacher__user')
            .order_by('id')
            .first()
        )
        primary_ta = pending_primary or (siblings[0] if siblings else assignment)

    is_shared = (len(siblings) > 1) or bool(pending_primary)
    is_primary = bool(getattr(assignment, 'is_primary', True)) and (
        not is_shared or primary_ta.id == assignment.id
    )
    primary_name = (
        (primary_ta.teacher.user.get_full_name() or primary_ta.teacher.user.username)
        if (primary_ta and primary_ta.teacher and primary_ta.teacher.user)
        else ""
    )
    return primary_ta, is_primary, is_shared, primary_name


def _resolve_authorized_assignment(user, assignment_id, require_primary_for_teacher=False):
    """
    Resolves an active TeacherAssignment and enforces strict role-based access:
    - TEACHER: must be the assigned subject teacher (403 otherwise). When
      require_primary_for_teacher=True on write actions, co-teachers on Mix subjects receive 403.
    - HOD: must belong to HOD's department (403 otherwise).
    - ADMIN / PRINCIPAL: full access.
    - STUDENT / PARENT: always 403.
    """
    if not assignment_id:
        raise ValidationError({"detail": "assignment_id is required."})

    assignment = TeacherAssignment.objects.select_related(
        'teacher__user',
        'subject__course__department',
        'academic_class__course__department',
        'course_basket_item__course_basket',
    ).filter(id=assignment_id, is_active=True).first()

    if not assignment:
        raise NotFound("Subject assignment not found.")

    if user.role in [CustomUser.Role.STUDENT, CustomUser.Role.PARENT]:
        raise PermissionDenied("Students and parents cannot access subject marks entry.")

    if user.role == CustomUser.Role.TEACHER:
        if not assignment.teacher or assignment.teacher.user_id != user.id:
            raise PermissionDenied(
                "You are not assigned to this subject/class. Only the assigned Subject Teacher can access or modify marks."
            )
        if require_primary_for_teacher:
            _canonical, is_primary, _is_shared, primary_name = _resolve_marks_context(assignment)
            if not is_primary:
                raise PermissionDenied(
                    f"Marks entry is restricted to the designated Primary faculty member ({primary_name or 'Primary Faculty'}). Co-teachers have read-only access."
                )
    elif user.role == CustomUser.Role.HOD:
        from common.utils import get_hod_managed_department_ids
        dept = resolve_safe_hod_department(user) or get_active_hod_department(user, raise_exception=False)
        if not dept:
            raise PermissionDenied("Active HOD department could not be resolved.")
        managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
        is_own_teaching = bool(assignment.teacher and assignment.teacher.user_id == user.id)
        class_dept_id = assignment.academic_class.course.department_id if assignment.academic_class and assignment.academic_class.course else None
        subj_dept_id = assignment.subject.course.department_id if assignment.subject and assignment.subject.course else None
        target_dept_id = getattr(assignment, 'target_department_id', None)
        if not is_own_teaching and not (managed_ids & {class_dept_id, subj_dept_id, target_dept_id}):
            raise PermissionDenied("This subject assignment belongs to another department.")
    elif user.role == CustomUser.Role.PRINCIPAL:
        if require_primary_for_teacher:
            raise PermissionDenied("Principals have view-only access and cannot modify or clear marks.")
    elif user.role != CustomUser.Role.ADMIN:
        raise PermissionDenied("Unauthorized role.")

    return assignment


def _eligible_enrollment_ids(assignment):
    """Returns valid StudentAcademicEnrollment IDs for the given TeacherAssignment."""
    from common.utils import get_assignment_target_students_queryset
    return set(get_assignment_target_students_queryset(assignment).values_list('id', flat=True))


def _get_effective_config_dict(assignment):
    """Returns either saved CourseCreditConfig values or FYUGP defaults from Subject credits."""
    config = CourseCreditConfig.objects.filter(assignment=assignment).first()
    if config:
        scheme = compute_fyugp_scheme(config.theory_credits, config.practical_credits)
        return {
            "config": config,
            "total_credits": config.total_credits,
            "theory_credits": config.theory_credits,
            "practical_credits": config.practical_credits,
            "lecture_scale": float(config.cca_theory_fa_max + config.cca_theory_sa_max),
            "practical_scale": float(config.cca_practical_fa_max + config.cca_practical_sa_max),
            "cca_theory_fa_max": float(config.cca_theory_fa_max),
            "cca_theory_sa_max": float(config.cca_theory_sa_max),
            "cca_practical_fa_max": float(config.cca_practical_fa_max),
            "cca_practical_sa_max": float(config.cca_practical_sa_max),
            "ese_theory_max": float(config.ese_theory_max),
            "ese_practical_program_max": float(config.ese_practical_program_max),
            "ese_practical_output_max": float(config.ese_practical_output_max),
            "ese_practical_viva_max": float(config.ese_practical_viva_max),
            "ese_practical_record_max": float(config.ese_practical_record_max),
            "ese_practical_max": float(config.ese_practical_max),
            "scheme": scheme,
        }

    total_credits = max(1, int(getattr(assignment.subject, 'credits', 4) or 4))
    sub_type = getattr(assignment.subject, 'subject_type', 'THEORY')
    t_cred, p_cred = default_credit_split(total_credits, sub_type)
    scheme = compute_fyugp_scheme(t_cred, p_cred)
    return {
        "config": None,
        "total_credits": scheme["total_credits"],
        "theory_credits": scheme["theory_credits"],
        "practical_credits": scheme["practical_credits"],
        "lecture_scale": scheme["cca_theory_max"],
        "practical_scale": scheme["cca_practical_max"],
        "cca_theory_fa_max": scheme["cca_theory_fa_max"],
        "cca_theory_sa_max": scheme["cca_theory_sa_max"],
        "cca_practical_fa_max": scheme["cca_practical_fa_max"],
        "cca_practical_sa_max": scheme["cca_practical_sa_max"],
        "ese_theory_max": scheme["ese_theory_max"],
        "ese_practical_program_max": scheme["ese_practical_program_max"],
        "ese_practical_output_max": scheme["ese_practical_output_max"],
        "ese_practical_viva_max": scheme["ese_practical_viva_max"],
        "ese_practical_record_max": scheme["ese_practical_record_max"],
        "ese_practical_max": scheme["ese_practical_max"],
        "scheme": scheme,
    }


def _to_dec(val, field_label="Mark"):
    if val is None:
        return None
    s = str(val).strip()
    if s == "" or s.lower() in ("null", "undefined", "nan"):
        return None
    try:
        d = Decimal(s).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    except Exception:
        raise ValidationError({"detail": f"Invalid numeric value for {field_label}."})
    if d < Decimal("0.00"):
        raise ValidationError({"detail": f"{field_label} cannot be negative."})
    return d


def _to_int(val, default=0, field_label="Credits"):
    if val is None:
        return default
    s = str(val).strip()
    if s == "" or s.lower() in ("null", "undefined", "nan"):
        return default
    try:
        return int(Decimal(s))
    except Exception:
        raise ValidationError({"detail": f"Invalid integer value for {field_label}."})


def _is_fyugp_record_empty(rec):
    return all(
        getattr(rec, f) is None
        for f in (
            "cca_theory_fa",
            "cca_theory_sa",
            "cca_practical_fa",
            "cca_practical_sa",
            "ese_theory",
            "ese_practical_program",
            "ese_practical_output",
            "ese_practical_viva",
            "ese_practical_record",
            "ese_practical_total",
        )
    ) and not rec.ese_theory_absent and not rec.ese_practical_absent


class InternalMarksViewSet(viewsets.ViewSet):
    """
    GET /api/v1/marks/internal/?assignment_id=...
    POST /api/v1/marks/internal/bulk-save/
    POST /api/v1/marks/internal/clear-all/
    Handles FYUGP CCA (Theory FA/SA & Practical FA/SA) marks per Subject Teacher assignment.
    """
    permission_classes = [IsAuthenticated]

    def list(self, request):
        assignment_id = request.query_params.get('assignment_id')
        assignment = _resolve_authorized_assignment(request.user, assignment_id)
        canonical_ta, is_primary, is_shared, primary_name = _resolve_marks_context(assignment)
        can_edit_marks = (request.user.role in [CustomUser.Role.HOD, CustomUser.Role.ADMIN]) or is_primary
        cfg = _get_effective_config_dict(canonical_ta)

        eligible_ids = _eligible_enrollment_ids(canonical_ta)
        records = FYUGPMarkRecord.objects.filter(
            assignment=canonical_ta,
            enrollment_id__in=eligible_ids
        ).select_related('enrollment')

        results = []
        for rec in records:
            has_cca = any(
                v is not None
                for v in (
                    rec.cca_theory_sa,
                    rec.cca_theory_fa,
                    rec.cca_practical_sa,
                    rec.cca_practical_fa,
                )
            )
            if not has_cca:
                continue
            results.append({
                "enrollment_id": rec.enrollment_id,
                "lecture_sa": float(rec.cca_theory_sa) if rec.cca_theory_sa is not None else None,
                "lecture_fa": float(rec.cca_theory_fa) if rec.cca_theory_fa is not None else None,
                "practical_sa": float(rec.cca_practical_sa) if rec.cca_practical_sa is not None else None,
                "practical_fa": float(rec.cca_practical_fa) if rec.cca_practical_fa is not None else None,
                "status": rec.cca_status,
            })

        return Response({
            "assignment_id": assignment.id,
            "is_primary": is_primary,
            "is_shared_subject": is_shared,
            "can_edit_marks": can_edit_marks,
            "primary_teacher_name": primary_name,
            "subject_type": getattr(assignment.subject, 'subject_type', 'THEORY'),
            "total_credits": cfg["total_credits"],
            "lecture_credits": cfg["theory_credits"],
            "practical_credits": cfg["practical_credits"],
            "lecture_scale": cfg["lecture_scale"],
            "practical_scale": cfg["practical_scale"],
            "max_marks": {
                "lecture_sa": cfg["cca_theory_sa_max"],
                "lecture_fa": cfg["cca_theory_fa_max"],
                "practical_sa": cfg["cca_practical_sa_max"],
                "practical_fa": cfg["cca_practical_fa_max"],
            },
            "results": results,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='bulk-save')
    def bulk_save(self, request):
        assignment_id = request.data.get('assignment_id')
        assignment = _resolve_authorized_assignment(request.user, assignment_id, require_primary_for_teacher=True)
        target_ta, _is_primary, _is_shared, _primary_name = _resolve_marks_context(assignment)
        assignment = target_ta

        mode = str(request.data.get('status') or 'DRAFT').upper().strip()
        if mode not in ['DRAFT', 'SUBMITTED', 'LOCKED']:
            mode = 'DRAFT'

        split = request.data.get('credit_split') or {}
        existing_cfg = CourseCreditConfig.objects.filter(assignment=assignment).first()
        sub_credits = _to_int(getattr(assignment.subject, 'credits', 4), 4, 'Subject Credits')
        default_total = existing_cfg.total_credits if existing_cfg else sub_credits
        total_credits = _to_int(split.get('total_credits'), default_total, 'Total Credits')
        raw_lec = split.get('lecture_credits') if split.get('lecture_credits') is not None else split.get('theory_credits')
        raw_prac = split.get('practical_credits')

        if raw_lec is not None and raw_prac is not None:
            lec_credits = _to_int(raw_lec, 0, 'Lecture Credits')
            prac_credits = _to_int(raw_prac, 0, 'Practical Credits')
            if split.get('total_credits') is None and (lec_credits + prac_credits) > 0:
                total_credits = lec_credits + prac_credits
        elif raw_lec is not None:
            lec_credits = _to_int(raw_lec, total_credits, 'Lecture Credits')
            prac_credits = max(0, total_credits - lec_credits)
        elif raw_prac is not None:
            prac_credits = _to_int(raw_prac, 0, 'Practical Credits')
            lec_credits = max(0, total_credits - prac_credits)
        elif existing_cfg and existing_cfg.total_credits == total_credits:
            lec_credits = existing_cfg.theory_credits
            prac_credits = existing_cfg.practical_credits
        else:
            sub_type = getattr(assignment.subject, 'subject_type', 'THEORY')
            lec_credits, prac_credits = default_credit_split(total_credits, sub_type)

        if total_credits < 1 or lec_credits < 0 or prac_credits < 0 or (lec_credits + prac_credits) != total_credits:
            raise ValidationError({
                "detail": f"Theory credits ({lec_credits}) + Practical credits ({prac_credits}) must equal Total credits ({total_credits})."
            })

        scheme = compute_fyugp_scheme(lec_credits, prac_credits)
        raw_max = request.data.get('max_marks') or {}

        lec_sa_max = _to_dec(raw_max.get('lecture_sa'), 'Lecture SA Max')
        lec_fa_max = _to_dec(raw_max.get('lecture_fa'), 'Lecture FA Max')
        prac_sa_max = _to_dec(raw_max.get('practical_sa'), 'Practical SA Max')
        prac_fa_max = _to_dec(raw_max.get('practical_fa'), 'Practical FA Max')

        if lec_sa_max is None:
            lec_sa_max = Decimal(str(scheme['cca_theory_sa_max']))
        if lec_fa_max is None:
            lec_fa_max = Decimal(str(scheme['cca_theory_fa_max']))
        if prac_sa_max is None:
            prac_sa_max = Decimal(str(scheme['cca_practical_sa_max']))
        if prac_fa_max is None:
            prac_fa_max = Decimal(str(scheme['cca_practical_fa_max']))

        marks_rows = request.data.get('marks') or []
        eligible_ids = _eligible_enrollment_ids(assignment)

        with transaction.atomic():
            config, created = CourseCreditConfig.objects.get_or_create(
                assignment=assignment,
                defaults={
                    "total_credits": total_credits,
                    "theory_credits": lec_credits,
                    "practical_credits": prac_credits,
                    "cca_theory_sa_max": lec_sa_max,
                    "cca_theory_fa_max": lec_fa_max,
                    "cca_practical_sa_max": prac_sa_max,
                    "cca_practical_fa_max": prac_fa_max,
                    "ese_theory_max": Decimal(str(scheme['ese_theory_max'])),
                    "ese_practical_program_max": Decimal(str(scheme['ese_practical_program_max'])),
                    "ese_practical_output_max": Decimal(str(scheme['ese_practical_output_max'])),
                    "ese_practical_viva_max": Decimal(str(scheme['ese_practical_viva_max'])),
                    "ese_practical_record_max": Decimal(str(scheme['ese_practical_record_max'])),
                    "ese_practical_max": Decimal(str(scheme['ese_practical_max'])),
                    "cca_status": mode,
                }
            )
            if not created:
                split_changed = (
                    config.total_credits != total_credits
                    or config.theory_credits != lec_credits
                    or config.practical_credits != prac_credits
                )
                config.total_credits = total_credits
                config.theory_credits = lec_credits
                config.practical_credits = prac_credits
                config.cca_theory_sa_max = lec_sa_max
                config.cca_theory_fa_max = lec_fa_max
                config.cca_practical_sa_max = prac_sa_max
                config.cca_practical_fa_max = prac_fa_max
                config.cca_status = mode
                if split_changed:
                    if config.ese_theory_status == 'DRAFT':
                        config.ese_theory_max = Decimal(str(scheme['ese_theory_max']))
                    if config.ese_practical_status == 'DRAFT':
                        config.ese_practical_program_max = Decimal(str(scheme['ese_practical_program_max']))
                        config.ese_practical_output_max = Decimal(str(scheme['ese_practical_output_max']))
                        config.ese_practical_viva_max = Decimal(str(scheme['ese_practical_viva_max']))
                        config.ese_practical_record_max = Decimal(str(scheme['ese_practical_record_max']))
                        config.ese_practical_max = Decimal(str(scheme['ese_practical_max']))
                config.save()

            validated_rows = []
            parsed_eids = set()
            for row in marks_rows:
                eid = row.get('enrollment_id')
                try:
                    eid_int = int(eid)
                except (TypeError, ValueError):
                    raise ValidationError({"detail": f"Invalid enrollment_id: {eid}."})
                if eid_int not in eligible_ids:
                    raise ValidationError({
                        "detail": f"Student enrollment {eid} does not belong to this assignment roster."
                    })

                l_sa = _to_dec(row.get('lecture_sa'), 'Lecture SA')
                l_fa = _to_dec(row.get('lecture_fa'), 'Lecture FA')
                p_sa = _to_dec(row.get('practical_sa'), 'Practical SA')
                p_fa = _to_dec(row.get('practical_fa'), 'Practical FA')

                if l_sa is not None and l_sa > lec_sa_max:
                    raise ValidationError({"detail": f"Lecture SA ({l_sa}) cannot exceed max ({lec_sa_max})."})
                if l_fa is not None and l_fa > lec_fa_max:
                    raise ValidationError({"detail": f"Lecture FA ({l_fa}) cannot exceed max ({lec_fa_max})."})
                if p_sa is not None and p_sa > prac_sa_max:
                    raise ValidationError({"detail": f"Practical SA ({p_sa}) cannot exceed max ({prac_sa_max})."})
                if p_fa is not None and p_fa > prac_fa_max:
                    raise ValidationError({"detail": f"Practical FA ({p_fa}) cannot exceed max ({prac_fa_max})."})

                row_status = str(row.get('status') or mode).upper().strip()
                if row_status not in ['DRAFT', 'SUBMITTED', 'LOCKED']:
                    row_status = mode

                parsed_eids.add(eid_int)
                validated_rows.append((eid_int, l_sa, l_fa, p_sa, p_fa, row_status))

            # Preload all existing records for submitted students in a single query
            existing_map = (
                {
                    rec.enrollment_id: rec
                    for rec in FYUGPMarkRecord.objects.select_for_update().filter(
                        assignment=assignment,
                        enrollment_id__in=parsed_eids,
                    )
                }
                if parsed_eids
                else {}
            )

            now_ts = timezone.now()
            to_create_by_eid = {}
            to_update_by_eid = {}
            delete_ids = set()
            saved_eids = set()

            for eid_int, l_sa, l_fa, p_sa, p_fa, row_status in validated_rows:
                all_blank = all(v is None for v in (l_sa, l_fa, p_sa, p_fa))
                existing = existing_map.get(eid_int)

                if all_blank:
                    saved_eids.discard(eid_int)
                    to_create_by_eid.pop(eid_int, None)
                    if existing:
                        existing.cca_theory_sa = None
                        existing.cca_theory_fa = None
                        existing.cca_practical_sa = None
                        existing.cca_practical_fa = None
                        existing.cca_status = 'DRAFT'
                        existing.updated_at = now_ts
                        if _is_fyugp_record_empty(existing):
                            to_update_by_eid.pop(eid_int, None)
                            delete_ids.add(existing.id)
                        else:
                            delete_ids.discard(existing.id)
                            to_update_by_eid[eid_int] = existing
                    continue

                saved_eids.add(eid_int)
                if existing:
                    delete_ids.discard(existing.id)
                    existing.cca_theory_sa = l_sa
                    existing.cca_theory_fa = l_fa
                    existing.cca_practical_sa = p_sa
                    existing.cca_practical_fa = p_fa
                    existing.cca_status = row_status
                    existing.updated_at = now_ts
                    to_update_by_eid[eid_int] = existing
                else:
                    to_create_by_eid[eid_int] = FYUGPMarkRecord(
                        assignment=assignment,
                        enrollment_id=eid_int,
                        cca_theory_sa=l_sa,
                        cca_theory_fa=l_fa,
                        cca_practical_sa=p_sa,
                        cca_practical_fa=p_fa,
                        cca_status=row_status,
                    )

            if delete_ids:
                FYUGPMarkRecord.objects.filter(id__in=delete_ids).delete()
            if to_update_by_eid:
                FYUGPMarkRecord.objects.bulk_update(
                    list(to_update_by_eid.values()),
                    [
                        'cca_theory_sa',
                        'cca_theory_fa',
                        'cca_practical_sa',
                        'cca_practical_fa',
                        'cca_status',
                        'updated_at',
                    ],
                )
            if to_create_by_eid:
                FYUGPMarkRecord.objects.bulk_create(list(to_create_by_eid.values()))

            saved_count = len(saved_eids)

        return Response({
            "message": "CCA marks saved successfully.",
            "assignment_id": assignment.id,
            "saved_count": saved_count,
            "status": mode,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='clear-all')
    def clear_all(self, request):
        """
        POST /api/v1/marks/internal/clear-all/
        Clears all CCA marks for the assignment in PostgreSQL and resets config status to DRAFT.
        """
        assignment_id = request.data.get('assignment_id')
        assignment = _resolve_authorized_assignment(request.user, assignment_id, require_primary_for_teacher=True)
        target_ta, _is_primary, _is_shared, _primary_name = _resolve_marks_context(assignment)
        assignment = target_ta

        with transaction.atomic():
            records = list(FYUGPMarkRecord.objects.select_for_update().filter(assignment=assignment))
            cleared_count = 0
            delete_ids = []
            to_update = []
            now_ts = timezone.now()

            for rec in records:
                had_cca = any(
                    getattr(rec, f) is not None
                    for f in ("cca_theory_fa", "cca_theory_sa", "cca_practical_fa", "cca_practical_sa")
                )
                if had_cca:
                    cleared_count += 1
                rec.cca_theory_fa = None
                rec.cca_theory_sa = None
                rec.cca_practical_fa = None
                rec.cca_practical_sa = None
                rec.cca_status = 'DRAFT'
                rec.updated_at = now_ts
                if _is_fyugp_record_empty(rec):
                    delete_ids.append(rec.id)
                else:
                    to_update.append(rec)

            if delete_ids:
                FYUGPMarkRecord.objects.filter(id__in=delete_ids).delete()
            if to_update:
                FYUGPMarkRecord.objects.bulk_update(
                    to_update,
                    [
                        'cca_theory_fa',
                        'cca_theory_sa',
                        'cca_practical_fa',
                        'cca_practical_sa',
                        'cca_status',
                        'updated_at',
                    ],
                )

            CourseCreditConfig.objects.filter(assignment=assignment).update(cca_status='DRAFT')

            # Also clear any legacy non-locked internal StudentMark records for this assignment
            StudentMark.objects.filter(
                assessment__assignment=assignment,
                assessment__assessment_type__in=['INTERNAL', 'CLASS_TEST', 'ASSIGNMENT', 'PRACTICAL'],
            ).exclude(assessment__status='LOCKED').delete()

        return Response({
            "message": "All CCA marks cleared successfully.",
            "assignment_id": assignment.id,
            "cleared_count": cleared_count,
        }, status=status.HTTP_200_OK)


class TermResultsViewSet(viewsets.ViewSet):
    """
    GET /api/v1/marks/term-results/?assignment_id=...
    POST /api/v1/marks/term-results/bulk-save/
    Handles FYUGP ESE Theory, ESE Practical, and Term/Model Exam marks.
    """
    permission_classes = [IsAuthenticated]

    def list(self, request):
        assignment_id = request.query_params.get('assignment_id')
        assignment = _resolve_authorized_assignment(request.user, assignment_id)
        canonical_ta, is_primary, is_shared, primary_name = _resolve_marks_context(assignment)
        can_edit_marks = (request.user.role in [CustomUser.Role.HOD, CustomUser.Role.ADMIN]) or is_primary
        cfg = _get_effective_config_dict(canonical_ta)

        eligible_ids = _eligible_enrollment_ids(canonical_ta)
        records = FYUGPMarkRecord.objects.filter(
            assignment=canonical_ta,
            enrollment_id__in=eligible_ids
        ).select_related('enrollment')

        practical_results = []
        theory_results = []
        for rec in records:
            practical_results.append({
                "enrollment_id": rec.enrollment_id,
                "program": float(rec.ese_practical_program) if rec.ese_practical_program is not None else None,
                "output": float(rec.ese_practical_output) if rec.ese_practical_output is not None else None,
                "viva": float(rec.ese_practical_viva) if rec.ese_practical_viva is not None else None,
                "record": float(rec.ese_practical_record) if rec.ese_practical_record is not None else None,
                "total": float(rec.ese_practical_total) if rec.ese_practical_total is not None else None,
                "status": rec.ese_practical_status,
            })
            theory_results.append({
                "enrollment_id": rec.enrollment_id,
                "marks": float(rec.ese_theory) if rec.ese_theory is not None else None,
                "theory_marks": float(rec.ese_theory) if rec.ese_theory is not None else None,
                "status": rec.ese_theory_status,
            })

        # Also return latest MIDTERM Assessment records and metadata if used by Model Exam view
        term_records = []
        term_meta = {}
        term_qs = Assessment.objects.filter(
            assignment=canonical_ta,
            assessment_type=Assessment.AssessmentType.MIDTERM,
        )
        req_term_code = str(request.query_params.get('term_code') or '').strip()
        if req_term_code:
            matched_term = term_qs.filter(title__startswith=f"{req_term_code} - ").order_by('-updated_at', '-id').first()
            latest_term = matched_term or term_qs.order_by('-updated_at', '-id').first()
        else:
            latest_term = term_qs.order_by('-updated_at', '-id').first()
        if latest_term:
            parts = latest_term.title.split(' - ', 1)
            term_meta = {
                "max_marks": float(latest_term.max_marks) if latest_term.max_marks is not None else None,
                "term_code": parts[0] if len(parts) > 0 else "",
                "criteria": parts[1] if len(parts) > 1 else latest_term.title,
                "exam_date": latest_term.assessment_date.isoformat() if latest_term.assessment_date else "",
                "term_status": latest_term.status,
            }
            for m in StudentMark.objects.filter(assessment=latest_term, enrollment_id__in=eligible_ids):
                term_records.append({
                    "enrollment_id": m.enrollment_id,
                    "marks_obtained": float(m.marks_obtained) if m.marks_obtained is not None else None,
                    "is_absent": m.is_absent,
                    "exam_status": "Absent" if m.is_absent else "Present",
                    "grade": m.remarks or "",
                })

        return Response({
            "assignment_id": assignment.id,
            "is_primary": is_primary,
            "is_shared_subject": is_shared,
            "can_edit_marks": can_edit_marks,
            "primary_teacher_name": primary_name,
            "subject_type": getattr(assignment.subject, 'subject_type', 'THEORY'),
            "total_credits": cfg["total_credits"],
            "theory_credits": cfg["theory_credits"],
            "practical_credits": cfg["practical_credits"],
            "cca_credits": cfg["theory_credits"],
            "ese_credits": cfg["practical_credits"],
            "theory_max": cfg["ese_theory_max"],
            "theory_results": theory_results,
            "practical_max": {
                "program": cfg["ese_practical_program_max"],
                "output": cfg["ese_practical_output_max"],
                "viva": cfg["ese_practical_viva_max"],
                "record": cfg["ese_practical_record_max"],
            },
            "results": practical_results,
            "records": term_records,
            **term_meta,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='bulk-save')
    def bulk_save(self, request):
        assignment_id = request.data.get('assignment_id')
        assignment = _resolve_authorized_assignment(request.user, assignment_id, require_primary_for_teacher=True)
        target_ta, _is_primary, _is_shared, _primary_name = _resolve_marks_context(assignment)
        assignment = target_ta
        eligible_ids = _eligible_enrollment_ids(assignment)

        exam_type = str(request.data.get('exam_type') or '').upper().strip()
        mode = str(request.data.get('status') or 'DRAFT').upper().strip()
        if mode not in ['DRAFT', 'SUBMITTED', 'LOCKED']:
            mode = 'DRAFT'

        if exam_type in ['UNIVERSITY_THEORY_ESE', 'UNIVERSITY_PRACTICAL_ESE']:
            split = request.data.get('credit_split') or {}
            existing_cfg = CourseCreditConfig.objects.filter(assignment=assignment).first()
            sub_credits = _to_int(getattr(assignment.subject, 'credits', 4), 4, 'Subject Credits')
            default_total = existing_cfg.total_credits if existing_cfg else sub_credits
            total_credits = _to_int(split.get('total_credits'), default_total, 'Total Credits')

            raw_t = split.get('theory_credits')
            if raw_t is None:
                raw_t = split.get('lecture_credits')
            if raw_t is None:
                raw_t = split.get('cca_credits')
            raw_p = split.get('practical_credits')
            if raw_p is None:
                raw_p = split.get('ese_credits')

            if raw_t is not None and raw_p is not None:
                t_cred = _to_int(raw_t, 0, 'Theory Credits')
                p_cred = _to_int(raw_p, 0, 'Practical Credits')
                if split.get('total_credits') is None and (t_cred + p_cred) > 0:
                    total_credits = t_cred + p_cred
            elif raw_t is not None:
                t_cred = _to_int(raw_t, total_credits, 'Theory Credits')
                p_cred = max(0, total_credits - t_cred)
            elif raw_p is not None:
                p_cred = _to_int(raw_p, 0, 'Practical Credits')
                t_cred = max(0, total_credits - p_cred)
            elif existing_cfg and existing_cfg.total_credits == total_credits:
                t_cred = existing_cfg.theory_credits
                p_cred = existing_cfg.practical_credits
            else:
                sub_type = getattr(assignment.subject, 'subject_type', 'THEORY')
                t_cred, p_cred = default_credit_split(total_credits, sub_type)

            if total_credits < 1 or t_cred < 0 or p_cred < 0 or (t_cred + p_cred) != total_credits:
                raise ValidationError({
                    "detail": f"Theory credits ({t_cred}) + Practical credits ({p_cred}) must equal Total credits ({total_credits})."
                })

            scheme = compute_fyugp_scheme(t_cred, p_cred)
            marks_rows = request.data.get('marks') or []

            with transaction.atomic():
                config, created = CourseCreditConfig.objects.get_or_create(
                    assignment=assignment,
                    defaults={
                        "total_credits": total_credits,
                        "theory_credits": t_cred,
                        "practical_credits": p_cred,
                        "cca_theory_fa_max": Decimal(str(scheme['cca_theory_fa_max'])),
                        "cca_theory_sa_max": Decimal(str(scheme['cca_theory_sa_max'])),
                        "cca_practical_fa_max": Decimal(str(scheme['cca_practical_fa_max'])),
                        "cca_practical_sa_max": Decimal(str(scheme['cca_practical_sa_max'])),
                        "ese_theory_max": Decimal(str(scheme['ese_theory_max'])),
                        "ese_practical_program_max": Decimal(str(scheme['ese_practical_program_max'])),
                        "ese_practical_output_max": Decimal(str(scheme['ese_practical_output_max'])),
                        "ese_practical_viva_max": Decimal(str(scheme['ese_practical_viva_max'])),
                        "ese_practical_record_max": Decimal(str(scheme['ese_practical_record_max'])),
                        "ese_practical_max": Decimal(str(scheme['ese_practical_max'])),
                    }
                )
                split_changed = (
                    config.total_credits != total_credits
                    or config.theory_credits != t_cred
                    or config.practical_credits != p_cred
                )
                config.total_credits = total_credits
                config.theory_credits = t_cred
                config.practical_credits = p_cred
                if split_changed and config.cca_status == 'DRAFT':
                    config.cca_theory_fa_max = Decimal(str(scheme['cca_theory_fa_max']))
                    config.cca_theory_sa_max = Decimal(str(scheme['cca_theory_sa_max']))
                    config.cca_practical_fa_max = Decimal(str(scheme['cca_practical_fa_max']))
                    config.cca_practical_sa_max = Decimal(str(scheme['cca_practical_sa_max']))

                if exam_type == 'UNIVERSITY_THEORY_ESE':
                    theory_max = _to_dec(request.data.get('theory_max'), 'ESE Theory Max')
                    if theory_max is None:
                        theory_max = Decimal(str(scheme['ese_theory_max']))
                    config.ese_theory_max = theory_max
                    config.ese_theory_status = mode
                    config.save()

                    parsed_rows = {}
                    for row in marks_rows:
                        eid = row.get('enrollment_id')
                        try:
                            eid_int = int(eid)
                        except (TypeError, ValueError):
                            raise ValidationError({"detail": f"Invalid enrollment_id: {eid}."})
                        if eid_int not in eligible_ids:
                            raise ValidationError({"detail": f"Student enrollment {eid} does not belong to this assignment roster."})
                        val = _to_dec(row.get('marks'), 'ESE Theory Mark')
                        if val is not None and val > theory_max:
                            raise ValidationError({"detail": f"ESE Theory mark ({val}) cannot exceed max ({theory_max})."})
                        row_status = str(row.get('status') or mode).upper().strip()
                        if row_status not in ['DRAFT', 'SUBMITTED', 'LOCKED']:
                            row_status = mode
                        parsed_rows[eid_int] = (val, row_status)

                    if parsed_rows:
                        now_ts = timezone.now()
                        existing_map = {
                            rec.enrollment_id: rec
                            for rec in FYUGPMarkRecord.objects.select_for_update().filter(
                                assignment=assignment,
                                enrollment_id__in=parsed_rows.keys(),
                            )
                        }
                        delete_ids = []
                        to_update = []
                        to_create = []
                        for eid_int, (val, row_status) in parsed_rows.items():
                            existing = existing_map.get(eid_int)
                            if val is None:
                                if existing:
                                    existing.ese_theory = None
                                    existing.ese_theory_absent = False
                                    existing.ese_theory_status = 'DRAFT'
                                    if _is_fyugp_record_empty(existing):
                                        delete_ids.append(existing.id)
                                    else:
                                        existing.updated_at = now_ts
                                        to_update.append(existing)
                            elif existing:
                                existing.ese_theory = val
                                existing.ese_theory_absent = False
                                existing.ese_theory_status = row_status
                                existing.updated_at = now_ts
                                to_update.append(existing)
                            else:
                                to_create.append(
                                    FYUGPMarkRecord(
                                        assignment=assignment,
                                        enrollment_id=eid_int,
                                        ese_theory=val,
                                        ese_theory_absent=False,
                                        ese_theory_status=row_status,
                                    )
                                )
                        if delete_ids:
                            FYUGPMarkRecord.objects.filter(id__in=delete_ids).delete()
                        if to_update:
                            FYUGPMarkRecord.objects.bulk_update(
                                to_update,
                                ['ese_theory', 'ese_theory_absent', 'ese_theory_status', 'updated_at'],
                            )
                        if to_create:
                            FYUGPMarkRecord.objects.bulk_create(to_create)
                else:
                    raw_pmax = request.data.get('practical_max') or {}
                    p_prog_max = _to_dec(raw_pmax.get('program'), 'Program Max')
                    p_out_max = _to_dec(raw_pmax.get('output'), 'Output Max')
                    p_viva_max = _to_dec(raw_pmax.get('viva'), 'Viva Max')
                    p_rec_max = _to_dec(raw_pmax.get('record'), 'Record Max')

                    if all(x is None for x in [p_prog_max, p_out_max, p_viva_max, p_rec_max]):
                        p_prog_max = Decimal(str(scheme['ese_practical_program_max']))
                        p_out_max = Decimal(str(scheme['ese_practical_output_max']))
                        p_viva_max = Decimal(str(scheme['ese_practical_viva_max']))
                        p_rec_max = Decimal(str(scheme['ese_practical_record_max']))
                    else:
                        p_prog_max = p_prog_max or Decimal('0.00')
                        p_out_max = p_out_max or Decimal('0.00')
                        p_viva_max = p_viva_max or Decimal('0.00')
                        p_rec_max = p_rec_max or Decimal('0.00')

                    prac_total_max = p_prog_max + p_out_max + p_viva_max + p_rec_max
                    config.ese_practical_program_max = p_prog_max
                    config.ese_practical_output_max = p_out_max
                    config.ese_practical_viva_max = p_viva_max
                    config.ese_practical_record_max = p_rec_max
                    config.ese_practical_max = prac_total_max
                    config.ese_practical_status = mode
                    config.save()

                    parsed_rows = {}
                    for row in marks_rows:
                        eid = row.get('enrollment_id')
                        try:
                            eid_int = int(eid)
                        except (TypeError, ValueError):
                            raise ValidationError({"detail": f"Invalid enrollment_id: {eid}."})
                        if eid_int not in eligible_ids:
                            raise ValidationError({"detail": f"Student enrollment {eid} does not belong to this assignment roster."})

                        prog = _to_dec(row.get('program'), 'Program Mark')
                        outp = _to_dec(row.get('output'), 'Output Mark')
                        viva = _to_dec(row.get('viva'), 'Viva Mark')
                        rec_m = _to_dec(row.get('record'), 'Record Mark')
                        row_tot = _to_dec(row.get('total'), 'Practical Total')

                        if prog is not None and prog > p_prog_max:
                            raise ValidationError({"detail": f"Program mark ({prog}) exceeds max ({p_prog_max})."})
                        if outp is not None and outp > p_out_max:
                            raise ValidationError({"detail": f"Output mark ({outp}) exceeds max ({p_out_max})."})
                        if viva is not None and viva > p_viva_max:
                            raise ValidationError({"detail": f"Viva mark ({viva}) exceeds max ({p_viva_max})."})
                        if rec_m is not None and rec_m > p_rec_max:
                            raise ValidationError({"detail": f"Record mark ({rec_m}) exceeds max ({p_rec_max})."})

                        entered = [x for x in [prog, outp, viva, rec_m] if x is not None]
                        tot = sum(entered) if entered else row_tot
                        if tot is not None and tot > prac_total_max:
                            raise ValidationError({"detail": f"Practical total ({tot}) exceeds max ({prac_total_max})."})

                        row_status = str(row.get('status') or mode).upper().strip()
                        if row_status not in ['DRAFT', 'SUBMITTED', 'LOCKED']:
                            row_status = mode
                        parsed_rows[eid_int] = (prog, outp, viva, rec_m, tot, row_status)

                    if parsed_rows:
                        now_ts = timezone.now()
                        existing_map = {
                            rec.enrollment_id: rec
                            for rec in FYUGPMarkRecord.objects.select_for_update().filter(
                                assignment=assignment,
                                enrollment_id__in=parsed_rows.keys(),
                            )
                        }
                        delete_ids = []
                        to_update = []
                        to_create = []
                        for eid_int, (prog, outp, viva, rec_m, tot, row_status) in parsed_rows.items():
                            existing = existing_map.get(eid_int)
                            if tot is None:
                                if existing:
                                    existing.ese_practical_program = None
                                    existing.ese_practical_output = None
                                    existing.ese_practical_viva = None
                                    existing.ese_practical_record = None
                                    existing.ese_practical_total = None
                                    existing.ese_practical_absent = False
                                    existing.ese_practical_status = 'DRAFT'
                                    if _is_fyugp_record_empty(existing):
                                        delete_ids.append(existing.id)
                                    else:
                                        existing.updated_at = now_ts
                                        to_update.append(existing)
                            elif existing:
                                existing.ese_practical_program = prog
                                existing.ese_practical_output = outp
                                existing.ese_practical_viva = viva
                                existing.ese_practical_record = rec_m
                                existing.ese_practical_total = tot
                                existing.ese_practical_absent = False
                                existing.ese_practical_status = row_status
                                existing.updated_at = now_ts
                                to_update.append(existing)
                            else:
                                to_create.append(
                                    FYUGPMarkRecord(
                                        assignment=assignment,
                                        enrollment_id=eid_int,
                                        ese_practical_program=prog,
                                        ese_practical_output=outp,
                                        ese_practical_viva=viva,
                                        ese_practical_record=rec_m,
                                        ese_practical_total=tot,
                                        ese_practical_absent=False,
                                        ese_practical_status=row_status,
                                    )
                                )
                        if delete_ids:
                            FYUGPMarkRecord.objects.filter(id__in=delete_ids).delete()
                        if to_update:
                            FYUGPMarkRecord.objects.bulk_update(
                                to_update,
                                [
                                    'ese_practical_program', 'ese_practical_output',
                                    'ese_practical_viva', 'ese_practical_record',
                                    'ese_practical_total', 'ese_practical_absent',
                                    'ese_practical_status', 'updated_at',
                                ],
                            )
                        if to_create:
                            FYUGPMarkRecord.objects.bulk_create(to_create)

            return Response({
                "message": "ESE marks saved successfully.",
                "assignment_id": assignment.id,
                "exam_type": exam_type,
                "status": mode,
            }, status=status.HTTP_200_OK)

        # Standard Model Exam / Term Exam persistence via Assessment + StudentMark
        term_code = str(request.data.get('term_code') or 'model_exam').strip()
        criteria = str(request.data.get('criteria') or 'Written test').strip()
        max_m = _to_dec(request.data.get('max_marks'), 'Max Marks') or Decimal('50.00')
        if max_m <= Decimal('0.00'):
            max_m = Decimal('50.00')
        exam_date = request.data.get('exam_date') or timezone.localdate()
        title = f"{term_code} - {criteria}"[:100]

        records = request.data.get('records') or []
        target_ta, _is_primary, _is_shared, _primary_name = _resolve_marks_context(assignment)
        if target_ta.id != assignment.id:
            eligible_ids = _eligible_enrollment_ids(target_ta)

        with transaction.atomic():
            try:
                assessment = Assessment.objects.filter(
                    assignment=target_ta,
                    assessment_type=Assessment.AssessmentType.MIDTERM,
                ).order_by('-updated_at', '-id').first()

                if (
                    assessment
                    and assessment.status == Assessment.Status.LOCKED
                    and request.user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.HOD]
                ):
                    raise PermissionDenied("This term exam assessment is locked.")

                pass_m = (max_m * Decimal('0.40')).quantize(Decimal('0.01'))
                target_status = mode if mode in ['DRAFT', 'SUBMITTED', 'LOCKED'] else 'DRAFT'
                if assessment:
                    assessment.title = title
                    assessment.max_marks = max_m
                    assessment.pass_marks = pass_m
                    assessment.assessment_date = exam_date
                    assessment.status = target_status
                    assessment.save()
                else:
                    assessment = Assessment.objects.create(
                        assignment=target_ta,
                        title=title,
                        assessment_type=Assessment.AssessmentType.MIDTERM,
                        max_marks=max_m,
                        pass_marks=pass_m,
                        assessment_date=exam_date,
                        status=target_status,
                    )
            except DjangoValidationError as exc:
                raise _as_drf_validation_error(exc)

            parsed_records = {}
            for row in records:
                eid = row.get('enrollment_id')
                eid_int = _to_int(eid, -1, 'enrollment_id')
                if eid_int not in eligible_ids:
                    raise ValidationError({"detail": f"Student enrollment {eid} does not belong to this assignment roster."})
                is_abs = str(row.get('exam_status') or '').upper() == 'ABSENT'
                obt = _to_dec(row.get('marks_obtained'), 'Marks Obtained')
                if not is_abs and obt is None:
                    parsed_records[eid_int] = None
                    continue
                if obt is not None and obt > max_m:
                    raise ValidationError({"detail": f"Marks ({obt}) exceed max marks ({max_m})."})
                parsed_records[eid_int] = (
                    Decimal('0.00') if is_abs else obt,
                    is_abs,
                    str(row.get('grade') or '')[:200],
                )

            if parsed_records:
                now_ts = timezone.now()
                existing_marks = {
                    m.enrollment_id: m
                    for m in StudentMark.objects.select_for_update().filter(
                        assessment=assessment,
                        enrollment_id__in=parsed_records.keys(),
                    )
                }
                delete_ids = []
                to_update = []
                to_create = []
                for eid_int, payload in parsed_records.items():
                    existing_mark = existing_marks.get(eid_int)
                    if payload is None:
                        if existing_mark:
                            delete_ids.append(existing_mark.id)
                    else:
                        marks_val, is_abs, remarks = payload
                        if existing_mark:
                            existing_mark.marks_obtained = marks_val
                            existing_mark.is_absent = is_abs
                            existing_mark.remarks = remarks
                            existing_mark.updated_at = now_ts
                            to_update.append(existing_mark)
                        else:
                            to_create.append(
                                StudentMark(
                                    assessment=assessment,
                                    enrollment_id=eid_int,
                                    marks_obtained=marks_val,
                                    is_absent=is_abs,
                                    remarks=remarks,
                                )
                            )
                if delete_ids:
                    StudentMark.objects.filter(id__in=delete_ids).delete()
                if to_update:
                    StudentMark.objects.bulk_update(
                        to_update,
                        ['marks_obtained', 'is_absent', 'remarks', 'updated_at'],
                    )
                if to_create:
                    StudentMark.objects.bulk_create(to_create)

        saved_count = sum(1 for payload in parsed_records.values() if payload is not None)
        return Response({
            "message": "Term exam results saved successfully.",
            "assignment_id": target_ta.id,
            "assessment_id": assessment.id,
            "max_marks": float(max_m),
            "saved_count": saved_count,
            "status": mode,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='clear-all')
    def clear_all(self, request):
        """
        POST /api/v1/marks/term-results/clear-all/
        Clears ESE Theory, ESE Practical, or Model Exam marks for the assignment in PostgreSQL.
        """
        assignment_id = request.data.get('assignment_id')
        assignment = _resolve_authorized_assignment(request.user, assignment_id, require_primary_for_teacher=True)
        target_ta, _is_primary, _is_shared, _primary_name = _resolve_marks_context(assignment)
        exam_type = str(request.data.get('exam_type') or 'ALL').upper().strip()

        with transaction.atomic():
            cleared_count = 0
            if exam_type in ['UNIVERSITY_THEORY_ESE', 'UNIVERSITY_PRACTICAL_ESE', 'ALL']:
                now_ts = timezone.now()
                recs = list(FYUGPMarkRecord.objects.select_for_update().filter(assignment=target_ta))
                delete_ids = []
                to_update = []
                update_fields = {'updated_at'}
                for rec in recs:
                    changed = False
                    if exam_type in ['UNIVERSITY_THEORY_ESE', 'ALL']:
                        if rec.ese_theory is not None or rec.ese_theory_absent:
                            changed = True
                        rec.ese_theory = None
                        rec.ese_theory_absent = False
                        rec.ese_theory_status = 'DRAFT'
                        update_fields.update(['ese_theory', 'ese_theory_absent', 'ese_theory_status'])
                    if exam_type in ['UNIVERSITY_PRACTICAL_ESE', 'ALL']:
                        if any(
                            getattr(rec, f) is not None
                            for f in (
                                'ese_practical_program',
                                'ese_practical_output',
                                'ese_practical_viva',
                                'ese_practical_record',
                                'ese_practical_total',
                            )
                        ) or rec.ese_practical_absent:
                            changed = True
                        rec.ese_practical_program = None
                        rec.ese_practical_output = None
                        rec.ese_practical_viva = None
                        rec.ese_practical_record = None
                        rec.ese_practical_total = None
                        rec.ese_practical_absent = False
                        rec.ese_practical_status = 'DRAFT'
                        update_fields.update([
                            'ese_practical_program', 'ese_practical_output',
                            'ese_practical_viva', 'ese_practical_record',
                            'ese_practical_total', 'ese_practical_absent',
                            'ese_practical_status',
                        ])
                    if changed:
                        cleared_count += 1
                    if _is_fyugp_record_empty(rec):
                        delete_ids.append(rec.id)
                    elif changed:
                        rec.updated_at = now_ts
                        to_update.append(rec)

                if delete_ids:
                    FYUGPMarkRecord.objects.filter(id__in=delete_ids).delete()
                if to_update:
                    FYUGPMarkRecord.objects.bulk_update(to_update, sorted(update_fields))

                cfg = CourseCreditConfig.objects.filter(assignment=target_ta).first()
                if cfg:
                    if exam_type in ['UNIVERSITY_THEORY_ESE', 'ALL']:
                        cfg.ese_theory_status = 'DRAFT'
                    if exam_type in ['UNIVERSITY_PRACTICAL_ESE', 'ALL']:
                        cfg.ese_practical_status = 'DRAFT'
                    cfg.save(update_fields=['ese_theory_status', 'ese_practical_status', 'updated_at'])

            if exam_type in ['MODEL_EXAM', 'TERM', 'ALL']:
                qs = StudentMark.objects.filter(
                    assessment__assignment=target_ta,
                    assessment__assessment_type=Assessment.AssessmentType.MIDTERM,
                ).exclude(assessment__status='LOCKED')
                deleted, _ = qs.delete()
                cleared_count += deleted

        return Response({
            "message": "Term / ESE marks cleared successfully.",
            "assignment_id": assignment.id,
            "exam_type": exam_type,
            "cleared_count": cleared_count,
        }, status=status.HTTP_200_OK)


class SubjectAssignmentViewSet(viewsets.ViewSet):
    """
    GET /api/v1/academics/assignments/?assignment_id=...
    POST /api/v1/academics/assignments/
    POST /api/v1/academics/assignments/clear-all/
    Persists Subject Teacher Assignment marks in PostgreSQL (Assessment + StudentMark)
    with strict subject-teacher ownership validation.
    """
    permission_classes = [IsAuthenticated]

    def list(self, request):
        assignment_id = request.query_params.get('assignment_id')
        assignment = _resolve_authorized_assignment(request.user, assignment_id)
        canonical_ta, is_primary, is_shared, primary_name = _resolve_marks_context(assignment)
        can_edit_marks = (request.user.role in [CustomUser.Role.HOD, CustomUser.Role.ADMIN]) or is_primary
        eligible_ids = _eligible_enrollment_ids(canonical_ta)

        assessments = Assessment.objects.filter(
            assignment=canonical_ta,
            assessment_type=Assessment.AssessmentType.ASSIGNMENT,
        ).order_by('-updated_at')

        payload = []
        for ass in assessments:
            marks = StudentMark.objects.filter(
                assessment=ass, enrollment_id__in=eligible_ids
            ).select_related('enrollment')
            submissions = []
            for m in marks:
                submissions.append({
                    "enrollment_id": m.enrollment_id,
                    "submission_status": "Submitted" if ass.status == Assessment.Status.SUBMITTED else "Evaluated",
                    "marks_obtained": float(m.marks_obtained) if m.marks_obtained is not None else None,
                    "remarks": m.remarks or "",
                    "submitted_at": m.updated_at.isoformat() if m.updated_at else "",
                })
            # Extract criteria / topic from title cleanly
            raw_title = ass.title or ""
            criteria_val = ""
            topic_val = raw_title
            if " :: " in raw_title:
                criteria_val, topic_val = raw_title.split(" :: ", 1)

            payload.append({
                "id": ass.id,
                "assignment_id": assignment.id,
                "is_primary": is_primary,
                "is_shared_subject": is_shared,
                "can_edit_marks": can_edit_marks,
                "primary_teacher_name": primary_name,
                "assessment_type": "FORMATIVE",
                "criteria": criteria_val or raw_title,
                "max_marks": float(ass.max_marks) if ass.max_marks is not None else 10.0,
                "title": topic_val,
                "topic": topic_val,
                "due_date": ass.assessment_date.isoformat() if ass.assessment_date else "",
                "status": ass.status,
                "submissions": submissions,
            })

        return Response(payload, status=status.HTTP_200_OK)

    def create(self, request):
        assignment_id = request.data.get('assignment_id')
        assignment = _resolve_authorized_assignment(request.user, assignment_id, require_primary_for_teacher=True)
        target_ta, _is_primary, _is_shared, _primary_name = _resolve_marks_context(assignment)
        assignment = target_ta
        eligible_ids = _eligible_enrollment_ids(assignment)

        mode = str(request.data.get('save_mode') or request.data.get('status') or 'DRAFT').upper().strip()
        if mode not in ['DRAFT', 'SUBMITTED', 'LOCKED']:
            mode = 'DRAFT'

        criteria = str(request.data.get('criteria') or 'Home Assignments').strip()
        topic = str(request.data.get('title') or request.data.get('topic') or '').strip()
        combined_title = f"{criteria} :: {topic}"[:100] if topic else criteria[:100]

        max_m = _to_dec(request.data.get('max_marks'), 'Max Marks') or Decimal('10.00')
        if max_m <= Decimal('0.00'):
            raise ValidationError({"detail": "Max Marks must be greater than zero."})
        due_date = request.data.get('due_date') or timezone.localdate()

        records = request.data.get('records') or []
        saved_count = 0

        with transaction.atomic():
            try:
                assessment = Assessment.objects.filter(
                    assignment=assignment,
                    assessment_type=Assessment.AssessmentType.ASSIGNMENT,
                ).order_by('-updated_at').first()

                pass_m = (max_m * Decimal('0.40')).quantize(Decimal('0.01'))
                if assessment:
                    assessment.title = combined_title
                    assessment.max_marks = max_m
                    assessment.pass_marks = pass_m
                    assessment.assessment_date = due_date
                    assessment.status = mode
                    assessment.save()
                else:
                    assessment = Assessment.objects.create(
                        assignment=assignment,
                        title=combined_title,
                        assessment_type=Assessment.AssessmentType.ASSIGNMENT,
                        max_marks=max_m,
                        pass_marks=pass_m,
                        assessment_date=due_date,
                        status=mode,
                    )

                for row in records:
                    eid = row.get('enrollment_id')
                    eid_int = _to_int(eid, -1, 'enrollment_id')
                    if eid_int not in eligible_ids:
                        raise ValidationError({
                            "detail": f"Student enrollment {eid} does not belong to this assignment roster."
                        })
                    obt = _to_dec(row.get('marks_obtained'), 'Assignment Mark')
                    if obt is None:
                        StudentMark.objects.filter(assessment=assessment, enrollment_id=eid_int).delete()
                        continue
                    if obt > max_m:
                        raise ValidationError({"detail": f"Assignment mark ({obt}) exceeds max marks ({max_m})."})
                    StudentMark.objects.update_or_create(
                        assessment=assessment,
                        enrollment_id=eid_int,
                        defaults={
                            "marks_obtained": obt,
                            "is_absent": False,
                            "remarks": str(row.get('remarks') or '')[:200],
                        }
                    )
                    saved_count += 1
            except DjangoValidationError as exc:
                raise _as_drf_validation_error(exc)

        return Response({
            "message": "Assignment marks saved successfully.",
            "assignment_id": assignment.id,
            "assessment_id": assessment.id,
            "max_marks": float(max_m),
            "saved_count": saved_count,
            "status": mode,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='clear-all')
    def clear_all(self, request):
        assignment_id = request.data.get('assignment_id')
        assignment = _resolve_authorized_assignment(request.user, assignment_id, require_primary_for_teacher=True)
        target_ta, _is_primary, _is_shared, _primary_name = _resolve_marks_context(assignment)
        assignment = target_ta

        with transaction.atomic():
            deleted, _ = StudentMark.objects.filter(
                assessment__assignment=assignment,
                assessment__assessment_type=Assessment.AssessmentType.ASSIGNMENT,
            ).exclude(assessment__status='LOCKED').delete()

        return Response({
            "message": "All assignment marks cleared successfully.",
            "assignment_id": assignment.id,
            "cleared_count": deleted,
        }, status=status.HTTP_200_OK)

