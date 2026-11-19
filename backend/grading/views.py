from decimal import Decimal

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
            dept = get_active_hod_department(user, raise_exception=True)
            if assessment.assignment.academic_class.course.department_id != dept.id:
                raise PermissionDenied("Assessment does not belong to your department.")
        elif user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            raise PermissionDenied("Unauthorized to view this marksheet.")

        # Determine eligible roster based on FYUGP Basket vs Core Class

        assignment = assessment.assignment

        if assignment.course_basket_item_id:

            enrollments = StudentAcademicEnrollment.objects.filter(
                status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, 'ACTIVE'],
                subject_registrations__course_basket_item=assignment.course_basket_item,
                subject_registrations__status=StudentSubjectEnrollment.Status.REGISTERED
            ).select_related('student__user', 'academic_class').distinct().order_by('roll_number')
        else:
            enrollments = StudentAcademicEnrollment.objects.filter(
                academic_class=assignment.academic_class,
                status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, 'ACTIVE']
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
                "admission_number": getattr(e.student, 'admission_number', '') or '',
                "roll_number": e.roll_number,
                "student_name": e.student.user.get_full_name() or e.student.user.username,
                "username": e.student.user.username,
                "email": e.student.user.email,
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

        if user.role == CustomUser.Role.TEACHER and assessment.assignment.teacher.user != user:

            return Response(

                {"error": "Unauthorized to submit marks for this assessment. Only the assigned subject teacher can enter marks."},

                status=status.HTTP_403_FORBIDDEN

            )

        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            if assessment.assignment.academic_class.course.department_id != dept.id:
                raise PermissionDenied("Cannot submit marks for a class outside your department.")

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
        user = request.user
        if user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL, CustomUser.Role.HOD, CustomUser.Role.TEACHER]:
            raise PermissionDenied("You are not authorized to submit marks for approval.")

        assessment = self.get_object()

        if user.role == CustomUser.Role.TEACHER:
            if assessment.assignment.teacher.user != user:
                raise PermissionDenied("Only the assigned subject teacher can submit marks for approval.")
        elif user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            if assessment.assignment.academic_class.course.department_id != dept.id:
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
            dept = get_active_hod_department(user, raise_exception=False)
            if not dept:
                return StudentMark.objects.none()
            return qs.filter(assessment__assignment__academic_class__course__department=dept)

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
        Returns class students with aggregated marks and internal summaries.
        Supports ?class_id=X or ?academic_class_id=X with BOLA/IDOR protection.
        """
        user = request.user
        if user.role == CustomUser.Role.STUDENT:
            raise PermissionDenied("Students are not permitted to view class performance rosters.")
        class_id = request.query_params.get('class_id') or request.query_params.get('academic_class_id')
        from faculty.models import ClassTeacherAssignment, TeacherAssignment

        target_class = None
        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            if class_id:
                target_class = AcademicClass.objects.filter(id=class_id, is_active=True).first()
            else:
                target_class = AcademicClass.objects.filter(is_active=True).first()
        elif user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            if class_id:
                target_class = AcademicClass.objects.filter(id=class_id, course__department=dept, is_active=True).first()
                if not target_class:
                    raise PermissionDenied("Class does not belong to your department.")
            else:
                target_class = AcademicClass.objects.filter(course__department=dept, is_active=True).first()
        elif user.role == CustomUser.Role.TEACHER:
            if class_id:
                target_class = AcademicClass.objects.filter(id=class_id, is_active=True).first()
                if not target_class:
                    return Response({"class_name": "", "students": []}, status=status.HTTP_404_NOT_FOUND)
                is_ct = (
                    (target_class.class_teacher and target_class.class_teacher.user == user) or
                    ClassTeacherAssignment.objects.filter(academic_class=target_class, faculty=user).exists()
                )
                is_st = TeacherAssignment.objects.filter(academic_class=target_class, teacher__user=user, is_active=True).exists()
                if not is_ct and not is_st:
                    raise PermissionDenied("You are not authorized to view performance data for this class.")
            else:
                ct_assign = ClassTeacherAssignment.objects.filter(faculty=user, academic_class__is_active=True).first()
                if ct_assign:
                    target_class = ct_assign.academic_class
                else:
                    target_class = AcademicClass.objects.filter(class_teacher__user=user, is_active=True).first()
                if not target_class:
                    ta = TeacherAssignment.objects.filter(teacher__user=user, is_active=True, academic_class__is_active=True).first()
                    if ta:
                        target_class = ta.academic_class

        if not target_class:
            return Response({"class_id": None, "class_name": "", "students": []}, status=status.HTTP_200_OK)

        enrollments = StudentAcademicEnrollment.objects.filter(
            academic_class=target_class,
            status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
        ).select_related('student__user').order_by('roll_number')

        marks_qs = StudentMark.objects.filter(
            enrollment__academic_class=target_class
        ).select_related('assessment__assignment__subject')

        student_marks_map = {}
        for m in marks_qs:
            eid = m.enrollment_id
            if eid not in student_marks_map:
                student_marks_map[eid] = []
            student_marks_map[eid].append(m)

        roster = []
        for e in enrollments:
            su = e.student.user if e.student else None
            student_name = f"{su.first_name} {su.last_name}".strip() or su.username if su else "Student"
            roll_no = e.roll_number or (e.student.admission_number if e.student else "N/A")

            s_marks = student_marks_map.get(e.id, [])
            valid_marks = [m for m in s_marks if m.marks_obtained is not None]
            total_obtained = sum(float(m.marks_obtained) for m in valid_marks)
            total_max = sum(float(m.assessment.max_marks or 50) for m in valid_marks)
            avg_pct = round((total_obtained / total_max * 100), 1) if total_max > 0 else None

            subject_marks = {}
            subject_grades = {}
            subject_internals = {}
            for m in s_marks:
                sub_id = str(m.assessment.assignment.subject_id)
                if m.marks_obtained is not None:
                    val = float(m.marks_obtained)
                    subject_marks[sub_id] = val
                    pass_threshold = float(m.assessment.pass_marks or (m.assessment.max_marks * Decimal('0.4')))
                    subject_grades[sub_id] = "Pass" if val >= pass_threshold else "Fail"

                if m.assessment.assessment_type in ['INTERNAL', 'CLASS_TEST', 'ASSIGNMENT']:
                    if sub_id not in subject_internals:
                        subject_internals[sub_id] = {'assignment': None, 'test': None, 'total': None}
                    if m.assessment.assessment_type == 'ASSIGNMENT' and m.marks_obtained is not None:
                        subject_internals[sub_id]['assignment'] = float(m.marks_obtained)
                    elif m.assessment.assessment_type in ['INTERNAL', 'CLASS_TEST'] and m.marks_obtained is not None:
                        subject_internals[sub_id]['test'] = float(m.marks_obtained)

                    a_val = subject_internals[sub_id]['assignment']
                    t_val = subject_internals[sub_id]['test']
                    if a_val is not None or t_val is not None:
                        subject_internals[sub_id]['total'] = round((a_val or 0) + (t_val or 0), 1)

            internal_records = [m for m in s_marks if m.assessment.assessment_type in ['INTERNAL', 'CLASS_TEST', 'ASSIGNMENT'] and m.marks_obtained is not None]
            int_obtained = sum(float(m.marks_obtained) for m in internal_records)
            int_max = sum(float(m.assessment.max_marks or 20) for m in internal_records)
            int_avg = round((int_obtained / int_max * 20), 1) if int_max > 0 else None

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
            if int_avg is not None:
                internal_status = "Eligible" if int_avg >= 8 else "Needs Attention"

            roster.append({
                "enrollment_id": str(e.id),
                "student_id": str(e.student.id) if e.student else str(e.id),
                "name": student_name,
                "roll_number": roll_no,
                "admission_number": e.student.admission_number if e.student else roll_no,
                "assessments_count": len(valid_marks),
                "total_obtained": total_obtained,
                "total_max": total_max,
                "overall_percentage": avg_pct,
                "performance_tier": performance_tier,
                "internal_score": int_avg,
                "internal_status": internal_status,
                "subject_marks": subject_marks,
                "subject_grades": subject_grades,
                "subject_internals": subject_internals
            })

        return Response({
            "class_id": str(target_class.id),
            "class_name": str(target_class),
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
        if user.role == CustomUser.Role.STUDENT:
            if enrollment.student.user != user:
                raise PermissionDenied("You can only view your own marksheet.")
        elif user.role == CustomUser.Role.TEACHER:
            from faculty.models import ClassTeacherAssignment, TeacherAssignment
            is_ct = (
                (enrollment.academic_class.class_teacher and enrollment.academic_class.class_teacher.user == user) or
                ClassTeacherAssignment.objects.filter(academic_class=enrollment.academic_class, faculty=user).exists()
            )
            is_st = TeacherAssignment.objects.filter(academic_class=enrollment.academic_class, teacher__user=user, is_active=True).exists()
            if not is_ct and not is_st:
                raise PermissionDenied("You are not authorized to view this student's marksheet.")
        elif user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            if enrollment.academic_class.course.department_id != dept.id:
                raise PermissionDenied("Student does not belong to your department.")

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
