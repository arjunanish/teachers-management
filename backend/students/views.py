import csv
import io
from django.db import transaction, IntegrityError
from django.db.models import Q, Count
from django.apps import apps
from rest_framework import viewsets, status
from rest_framework.views import APIView
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.filters import SearchFilter
from django_filters.rest_framework import DjangoFilterBackend
from django.utils import timezone
from django.shortcuts import get_object_or_404

from accounts.models import CustomUser
from academics.models import AcademicClass, CourseBasket, CourseBasketItem
from common.utils import get_active_hod_department
from common.permissions import IsHODUserRole, IsActiveHODUser
from attendance.models import AttendanceRecord, AttendanceSession
from faculty.models import TeacherProfile

from .models import (
    ParentStudentLink,
    StudentMaster,
    StudentAcademicEnrollment,
    StudentSubjectEnrollment,
)
from .serializers import (
    StudentMasterSerializer,
    StudentAcademicEnrollmentSerializer,
    ClassRosterSerializer,
    StudentSubjectEnrollmentSerializer,
)


def get_grading_mark_model():
    """Dynamically resolves the marks/grading model without hardcoded import crashes."""
    candidates = ['StudentMark', 'InternalMark', 'Marks', 'Mark', 'StudentAssessmentScore', 'AssessmentResult']
    for name in candidates:
        try:
            return apps.get_model('grading', name)
        except LookupError:
            continue
    return None


# =============================================================================
# PHASE 4: CLASS TEACHER ROSTER & STUDENT HISTORICAL DOSSIER VIEWS
# =============================================================================

class ClassTeacherRosterView(APIView):
    """
    GET /api/v1/students/class-roster/
    Returns the complete student roster for the authenticated Class Teacher's active cohort,
    including cumulative attendance percentages, sessions attended, and shortage (<75%) flags.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if user.role != CustomUser.Role.TEACHER and not user.is_staff:
            raise PermissionDenied("Access restricted to faculty members.")

        try:
            profile = TeacherProfile.objects.get(user=user)
        except TeacherProfile.DoesNotExist:
            return Response(
                {"detail": "Teacher profile not found."},
                status=status.HTTP_404_NOT_FOUND
            )

        # 1. Identify active class cohort where the teacher is designated Class Teacher
        active_class = AcademicClass.objects.filter(
            class_teacher=profile,
            academic_year__is_current=True,
            is_active=True
        ).select_related('course', 'academic_year').first()

        if not active_class:
            return Response({
                "is_class_teacher": False,
                "message": "You are not assigned as a Class Teacher for any active cohort.",
                "students": []
            }, status=status.HTTP_200_OK)

        # 2. Query all active enrolled students in this class cohort
        enrollments = StudentAcademicEnrollment.objects.filter(
            academic_class=active_class,
            status='ENROLLED'
        ).select_related('student__user', 'student__department').order_by('roll_number')

        roster = []
        for e in enrollments:
            # Query attendance records belonging to sessions conducted for this class cohort
            class_records = AttendanceRecord.objects.filter(
                enrollment=e,
                session__assignment__academic_class=active_class
            )
            total_sessions = class_records.count()
            attended_sessions = class_records.filter(status__in=['PRESENT', 'LATE']).count()
            att_percentage = round((attended_sessions / total_sessions * 100), 1) if total_sessions > 0 else 100.0

            roster.append({
                "enrollment_id": e.id,
                "student_id": e.student.id,
                "admission_number": e.student.admission_number,
                "roll_number": e.roll_number,
                "full_name": e.student.user.get_full_name() or e.student.user.username,
                "email": e.student.user.email,
                "phone": getattr(e.student.user, 'phone_number', '') or '',
                "total_sessions": total_sessions,
                "attended_sessions": attended_sessions,
                "attendance_percentage": att_percentage,
                "has_shortage": total_sessions >= 5 and att_percentage < 75.0,
            })

        return Response({
            "is_class_teacher": True,
            "class_id": active_class.id,
            "class_name": str(active_class),
            "course_name": active_class.course.name,
            "year_number": active_class.year_number,
            "total_students": len(roster),
            "students": roster
        }, status=status.HTTP_200_OK)


class StudentHistoricalDossierView(APIView):
    """
    GET /api/v1/students/<int:student_id>/dossier/
    Returns full multi-semester progression, attendance rates, and published internal marks.
    Access strictly permitted to: Admin, Principal, Department HOD, or the student's Class Teacher.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, student_id):
        user = request.user
        try:
            student = StudentMaster.objects.select_related('department', 'user').get(id=student_id)
        except StudentMaster.DoesNotExist:
            return Response({"detail": "Student record not found."}, status=status.HTTP_404_NOT_FOUND)

        # Security Guard: verify authorization
        is_admin = user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]
        is_dept_hod = False
        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=False)
            is_dept_hod = dept and (student.department_id == dept.id)

        is_authorized_class_teacher = False
        if user.role == CustomUser.Role.TEACHER:
            profile = TeacherProfile.objects.filter(user=user).first()
            if profile:
                is_authorized_class_teacher = AcademicClass.objects.filter(
                    class_teacher=profile,
                    student_roster__student=student,
                    student_roster__status='ENROLLED'
                ).exists()

        if not (is_admin or is_dept_hod or is_authorized_class_teacher):
            raise PermissionDenied("You can only inspect historical dossiers for students in your assigned class.")

        # Aggregate progression history across all registered semesters without modifying past records
        enrollment_history = StudentAcademicEnrollment.objects.filter(
            student=student
        ).select_related(
            'academic_class__academic_year',
            'academic_class__course'
        ).order_by('academic_class__year_number')

        progression = []
        MarkModel = get_grading_mark_model()

        for enr in enrollment_history:
            cls = enr.academic_class
            
            # Attendance metrics for this specific semester enrollment
            sem_records = AttendanceRecord.objects.filter(enrollment=enr)
            tot_sessions = sem_records.count()
            pres_sessions = sem_records.filter(status__in=['PRESENT', 'LATE']).count()
            sem_att_pct = round((pres_sessions / tot_sessions * 100), 1) if tot_sessions > 0 else 100.0

            # Approved & published internal marks for this semester
            marks_data = []
            if MarkModel:
                try:
                    marks_qs = MarkModel.objects.filter(
                        enrollment=enr,
                        status__in=['APPROVED', 'PUBLISHED']
                    ).select_related('assessment__subject')

                    for m in marks_qs:
                        subj_name = "Subject"
                        subj_code = "—"
                        if hasattr(m, 'assessment') and getattr(m.assessment, 'subject', None):
                            subj_name = m.assessment.subject.name
                            subj_code = m.assessment.subject.code
                        elif hasattr(m, 'subject'):
                            subj_name = m.subject.name
                            subj_code = m.subject.code

                        obtained = getattr(m, 'marks_obtained', getattr(m, 'obtained_marks', getattr(m, 'marks', 0)))
                        max_marks = 50
                        if hasattr(m, 'assessment') and hasattr(m.assessment, 'max_marks'):
                            max_marks = m.assessment.max_marks

                        marks_data.append({
                            "subject_code": subj_code,
                            "subject_name": subj_name,
                            "assessment_name": getattr(m.assessment, 'name', 'Internal Assessment') if hasattr(m, 'assessment') else 'Internal',
                            "marks_obtained": float(obtained) if obtained is not None else 0.0,
                            "max_marks": float(max_marks) if max_marks is not None else 50.0
                        })
                except Exception:
                    marks_data = []

            progression.append({
                "enrollment_id": enr.id,
                "academic_year": cls.academic_year.name,
                "class_name": str(cls),
                "year_number": cls.year_number,
                "roll_number": enr.roll_number,
                "status": enr.status,
                "attendance_percentage": sem_att_pct,
                "total_sessions": tot_sessions,
                "marks": marks_data
            })

        return Response({
            "student_id": student.id,
            "admission_number": student.admission_number,
            "register_number": getattr(student, 'register_number', '') or '',
            "full_name": student.user.get_full_name() or student.user.username,
            "email": student.user.email,
            "department": student.department.name,
            "progression_history": progression
        }, status=status.HTTP_200_OK)


# =============================================================================
# HOD MODULAR STUDENT DETAIL VIEW
# =============================================================================

class HODStudentDetailModularView(APIView):
    """
    GET /api/v1/students/hod/<uuid:student_id>/modules/
    Provides modular breakdown for student detail drawers strictly isolated to HOD's department.
    """
    permission_classes = [IsActiveHODUser]

    def get(self, request, student_id=None, student_uuid=None):
        target_id = student_id or student_uuid
        dept = get_active_hod_department(request.user, raise_exception=True)

        try:
            student = StudentMaster.objects.select_related('user', 'department').get(
                id=target_id,
                department=dept
            )
        except StudentMaster.DoesNotExist:
            return Response(
                {"detail": f"Student not found within {dept.name}."},
                status=status.HTTP_404_NOT_FOUND
            )

        enrollment = student.enrollments.filter(status='ENROLLED').select_related(
            'academic_class', 'academic_class__course'
        ).first()
        academic_class = enrollment.academic_class if enrollment else None

        # 1. Profile Module
        profile_data = {
            "id": str(student.id),
            "full_name": student.user.get_full_name() or student.user.username,
            "username": student.user.username,
            "email": student.user.email,
            "admission_number": getattr(student, 'admission_number', ''),
            "roll_number": enrollment.roll_number if enrollment else '',
            "department": dept.name,
            "department_code": dept.code,
            "course": academic_class.course.name if academic_class and hasattr(academic_class, 'course') else '',
            "semester": getattr(academic_class, 'semester', 1) if academic_class else 1,
            "academic_status": student.academic_status,
        }

        # 2. Attendance Module (Filtered strictly through enrollment)
        if enrollment:
            att_qs = AttendanceRecord.objects.filter(enrollment=enrollment)
        else:
            att_qs = AttendanceRecord.objects.filter(enrollment__student=student)

        total_records = att_qs.count()
        present_records = att_qs.filter(status='PRESENT').count()
        late_records = att_qs.filter(status='LATE').count()
        pct = round(((present_records + late_records) / total_records * 100), 1) if total_records > 0 else 100.0

        attendance_data = {
            "total_sessions": total_records,
            "attended_sessions": present_records + late_records,
            "percentage": pct,
            "status_flag": "NORMAL" if pct >= 75.0 else "SHORTAGE"
        }

        # 3. Internals Module (Resilient lookup via enrollment)
        internals_data = []
        MarkModel = get_grading_mark_model()
        if MarkModel and enrollment:
            try:
                marks_records = MarkModel.objects.filter(
                    enrollment=enrollment
                ).select_related('assessment__assignment__subject')

                for m in marks_records:
                    subject_name = "Subject"
                    if hasattr(m, 'assessment') and getattr(m.assessment, 'assignment', None) and getattr(m.assessment.assignment, 'subject', None):
                        subject_name = m.assessment.assignment.subject.name
                    elif hasattr(m, 'subject'):
                        subject_name = m.subject.name

                    assessment_name = getattr(m, 'assessment_name', None) or (
                        m.assessment.title if hasattr(m, 'assessment') and hasattr(m.assessment, 'title') else (
                            m.assessment.name if hasattr(m, 'assessment') and hasattr(m.assessment, 'name') else 'Internal'
                        )
                    )
                    obtained = getattr(m, 'marks_obtained', getattr(m, 'obtained_marks', getattr(m, 'marks', 0)))
                    max_marks = 50
                    if hasattr(m, 'assessment') and hasattr(m.assessment, 'max_marks'):
                        max_marks = m.assessment.max_marks

                    internals_data.append({
                        "id": getattr(m, 'id', None),
                        "subject": subject_name,
                        "assessment_name": assessment_name,
                        "obtained": float(obtained) if obtained is not None else 0.0,
                        "maximum": float(max_marks) if max_marks is not None else 50.0,
                    })
            except Exception:
                internals_data = []

        # 4. FYUGP registered papers
        enrolled_subjects = []
        if enrollment:
            enrolled_subjects = [
                {
                    "name": registration.course_basket_item.subject.name,
                    "code": registration.course_basket_item.subject.code,
                    "credits": getattr(registration.course_basket_item.subject, 'credits', 4),
                    "paper_type": registration.course_basket_item.paper_type,
                    "status": registration.status,
                }
                for registration in StudentSubjectEnrollment.objects.filter(
                    student_academic_enrollment=enrollment,
                    status=StudentSubjectEnrollment.Status.REGISTERED
                ).select_related('course_basket_item__subject')
            ]

        return Response({
            "profile": profile_data,
            "attendance": attendance_data,
            "internals": internals_data,
            "results": {"gpa": getattr(student, 'current_gpa', 'N/A'), "status": "In Progress"},
            "course_registration": enrolled_subjects,
            "notes": [],
            "disciplinary": []
        }, status=status.HTTP_200_OK)


# Maintain backwards-compatible alias
HODStudentModulesView = HODStudentDetailModularView


# =============================================================================
# STUDENT MASTER VIEWSET
# =============================================================================

class StudentMasterViewSet(viewsets.ModelViewSet):
    """
    Student Master Management ViewSet.
    Strictly enforces role-based and department-based isolation.
    """
    serializer_class = StudentMasterSerializer
    filter_backends = [DjangoFilterBackend, SearchFilter]
    filterset_fields = ['academic_status']
    search_fields = ['admission_number', 'register_number', 'user__first_name', 'user__last_name', 'user__email']

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return StudentMaster.objects.none()

        class_id = self.request.query_params.get('class_id') or self.request.query_params.get('academic_class')

        # 1. HOD: Strictly scoped to active DepartmentHODAssignment
        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            qs = StudentMaster.objects.filter(department=dept).select_related('user', 'department')
            if class_id:
                qs = qs.filter(
                    enrollments__academic_class_id=class_id,
                    enrollments__status='ENROLLED'
                )
            return qs.distinct().order_by('id')

        # 2. Institutional Admin & Principal: College-wide access
        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            qs = StudentMaster.objects.all().select_related('user', 'department')
            dept_id = self.request.query_params.get('department')
            if dept_id:
                qs = qs.filter(department_id=dept_id)
            if class_id:
                qs = qs.filter(
                    enrollments__academic_class_id=class_id,
                    enrollments__status='ENROLLED'
                )
            return qs.distinct().order_by('id')

        # 3. Teacher: Scoped to classes they teach or class tutor roles
        if user.role == CustomUser.Role.TEACHER:
            teacher_profile = getattr(user, 'teacher_profile', None)
            if not teacher_profile:
                return StudentMaster.objects.none()
            primary_classes = teacher_profile.primary_classes.values_list('id', flat=True)
            assignments = teacher_profile.subject_assignments.filter(is_active=True)
            ordinary_classes = assignments.filter(
                course_basket_item__isnull=True
            ).values_list('academic_class_id', flat=True)
            basket_items = assignments.filter(
                course_basket_item__isnull=False
            ).values_list('course_basket_item_id', flat=True)
            qs = StudentMaster.objects.filter(
                Q(
                    enrollments__academic_class_id__in=primary_classes,
                    enrollments__status='ENROLLED'
                )
                | Q(
                    enrollments__academic_class_id__in=ordinary_classes,
                    enrollments__status='ENROLLED'
                )
                | Q(
                    enrollments__subject_registrations__course_basket_item_id__in=basket_items,
                    enrollments__subject_registrations__status=StudentSubjectEnrollment.Status.REGISTERED,
                    enrollments__status='ENROLLED'
                )
            ).select_related('user', 'department').distinct().order_by('id')

            if class_id:
                qs = qs.filter(enrollments__academic_class_id=class_id)
            return qs

        # 4. Student: Own record only
        if user.role == CustomUser.Role.STUDENT:
            return StudentMaster.objects.filter(user=user).select_related('user', 'department').order_by('id')

        return StudentMaster.objects.none()

    def get_permissions(self):
        if self.action in ['create', 'update', 'partial_update', 'destroy']:
            return [IsAuthenticated(), IsHODUserRole()]
        return [IsAuthenticated()]

    def perform_create(self, serializer):
        user = self.request.user
        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            serializer.save(department=dept)
        else:
            serializer.save()

    @action(detail=False, methods=['get'], permission_classes=[IsAuthenticated])
    def me(self, request):
        try:
            profile = StudentMaster.objects.select_related('user', 'department').get(user=request.user)
            serializer = self.get_serializer(profile)
            return Response(serializer.data, status=status.HTTP_200_OK)
        except StudentMaster.DoesNotExist:
            return Response(
                {"error": "No student profile associated with this account."},
                status=status.HTTP_404_NOT_FOUND
            )


# =============================================================================
# STUDENT ACADEMIC ENROLLMENT VIEWSET
# =============================================================================

class StudentAcademicEnrollmentViewSet(viewsets.ModelViewSet):
    """
    Academic Enrollment Management ViewSet.
    Enforces that HODs only see and manage enrollments belonging to classes in their department.
    """
    serializer_class = StudentAcademicEnrollmentSerializer
    filterset_fields = ['academic_class', 'status']
    search_fields = ['roll_number', 'student__admission_number', 'student__register_number']

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return StudentAcademicEnrollment.objects.none()

        qs = StudentAcademicEnrollment.objects.select_related(
            'student__user',
            'academic_class__course__department',
            'academic_class__academic_year'
        ).order_by('id')

        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            return qs.filter(academic_class__course__department=dept)

        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return qs.all()

        if user.role == CustomUser.Role.TEACHER:
            teacher_profile = getattr(user, 'teacher_profile', None)
            if not teacher_profile:
                return StudentAcademicEnrollment.objects.none()
            assignments = teacher_profile.subject_assignments.filter(is_active=True)
            ordinary_classes = assignments.filter(
                course_basket_item__isnull=True
            ).values_list('academic_class_id', flat=True)
            basket_items = assignments.filter(
                course_basket_item__isnull=False
            ).values_list('course_basket_item_id', flat=True)
            primary_classes = teacher_profile.primary_classes.values_list('id', flat=True)
            return qs.filter(
                Q(academic_class_id__in=ordinary_classes)
                | Q(academic_class_id__in=primary_classes)
                | Q(
                    subject_registrations__course_basket_item_id__in=basket_items,
                    subject_registrations__status=StudentSubjectEnrollment.Status.REGISTERED
                )
            ).distinct()

        if user.role == CustomUser.Role.STUDENT:
            return qs.filter(student__user=user)

        return StudentAcademicEnrollment.objects.none()

    def get_permissions(self):
        if self.action in ['create', 'update', 'partial_update', 'destroy', 'bulk_csv_upload']:
            return [IsAuthenticated(), IsHODUserRole()]
        return [IsAuthenticated()]

    @action(detail=False, methods=['get'], url_path='by-class/(?P<class_id>[^/.]+)')
    def by_class(self, request, class_id=None):
        if request.user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(request.user, raise_exception=True)
            if not AcademicClass.objects.filter(id=class_id, course__department=dept).exists():
                return Response(
                    {"detail": "Class not found in your department."},
                    status=status.HTTP_404_NOT_FOUND
                )

        basket_item_id = request.query_params.get('course_basket_item')
        roster = self.get_queryset().filter(
            academic_class_id=class_id,
            status='ENROLLED'
        )
        if request.user.role == CustomUser.Role.TEACHER:
            profile = getattr(request.user, 'teacher_profile', None)
            if not profile:
                raise PermissionDenied('No teacher profile is associated with this account.')
            if basket_item_id:
                assignment_exists = profile.subject_assignments.filter(
                    is_active=True,
                    academic_class_id=class_id,
                    course_basket_item_id=basket_item_id,
                    course_basket_item__is_active=True,
                    course_basket_item__course_basket__is_active=True
                ).exists()
                if not assignment_exists:
                    raise PermissionDenied('You are not assigned to this basket paper and class.')
                roster = roster.filter(
                    subject_registrations__course_basket_item_id=basket_item_id,
                    subject_registrations__status=StudentSubjectEnrollment.Status.REGISTERED
                )
            else:
                is_class_teacher = profile.primary_classes.filter(id=class_id).exists()
                has_ordinary_assignment = profile.subject_assignments.filter(
                    is_active=True,
                    academic_class_id=class_id,
                    course_basket_item__isnull=True
                ).exists()
                if not is_class_teacher and not has_ordinary_assignment:
                    raise PermissionDenied(
                        'Basket subject teachers must request the roster for their assigned basket paper.'
                    )
        roster = roster.distinct().order_by('roll_number')
        serializer = ClassRosterSerializer(roster, many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='bulk-csv-upload')
    def bulk_csv_upload(self, request):
        if request.user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL, CustomUser.Role.HOD]:
            return Response({"error": "Unauthorized."}, status=status.HTTP_403_FORBIDDEN)

        class_id = request.data.get('class_id')
        csv_file = request.FILES.get('file')

        if not class_id or not csv_file:
            return Response(
                {"error": "Both 'class_id' and 'file' (.csv) are required."},
                status=status.HTTP_400_BAD_REQUEST
            )

        try:
            target_class = AcademicClass.objects.select_related('course__department').get(id=class_id)
        except AcademicClass.DoesNotExist:
            return Response({"error": "Target AcademicClass not found."}, status=status.HTTP_404_NOT_FOUND)

        if request.user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(request.user, raise_exception=True)
            if target_class.course.department_id != dept.id:
                return Response(
                    {"error": f"You can only upload students into classes belonging to {dept.name}."},
                    status=status.HTTP_403_FORBIDDEN
                )

        try:
            decoded_file = csv_file.read().decode('utf-8-sig')
            io_string = io.StringIO(decoded_file)
            reader = csv.DictReader(io_string)
        except Exception as e:
            return Response({"error": f"Failed to parse CSV file: {str(e)}"}, status=status.HTTP_400_BAD_REQUEST)

        created_count = 0
        errors = []

        with transaction.atomic():
            for row_idx, row in enumerate(reader, start=2):
                try:
                    username = row['username'].strip()
                    email = row.get('email', '').strip() or f"{username}@institution.edu"
                    first_name = row.get('first_name', '').strip()
                    last_name = row.get('last_name', '').strip()
                    admission_no = row['admission_no'].strip().upper()
                    register_no = row['register_no'].strip().upper()
                    roll_no = row['roll_no'].strip().upper()
                    dob = row.get('dob', '2005-01-01').strip()

                    user, user_created = CustomUser.objects.get_or_create(
                        username=username,
                        defaults={
                            'email': email,
                            'first_name': first_name,
                            'last_name': last_name,
                            'role': CustomUser.Role.STUDENT,
                            'account_status': CustomUser.AccountStatus.ACTIVE,
                            'is_active': True,
                        }
                    )
                    if user_created:
                        user.set_password(f"{username}@123")
                        user.save()

                    student, _ = StudentMaster.objects.get_or_create(
                        user=user,
                        defaults={
                            'department': target_class.course.department,
                            'admission_number': admission_no,
                            'register_number': register_no,
                            'date_of_birth': dob,
                            'academic_status': StudentMaster.AcademicStatus.ACTIVE,
                        }
                    )

                    StudentAcademicEnrollment.objects.update_or_create(
                        student=student,
                        academic_class=target_class,
                        defaults={
                            'roll_number': roll_no,
                            'status': StudentAcademicEnrollment.Status.ENROLLED
                        }
                    )
                    created_count += 1
                except Exception as row_err:
                    errors.append(f"Row {row_idx}: {str(row_err)}")

        if errors:
            return Response(
                {"warning": f"Enrolled {created_count} students with errors.", "errors": errors},
                status=status.HTTP_207_MULTI_STATUS
            )

        return Response(
            {"message": f"Successfully enrolled {created_count} students into {str(target_class)}."},
            status=status.HTTP_201_CREATED
        )


# =============================================================================
# STUDENT SUBJECT ENROLLMENT VIEWSET (FYUGP BASKET ELECTIVES)
# =============================================================================

class StudentSubjectEnrollmentViewSet(viewsets.ModelViewSet):
    serializer_class = StudentSubjectEnrollmentSerializer
    http_method_names = ['get', 'post', 'delete', 'head', 'options']

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return StudentSubjectEnrollment.objects.none()
        if user.role == CustomUser.Role.STUDENT:
            try:
                student = user.student_profile
            except StudentMaster.DoesNotExist:
                return StudentSubjectEnrollment.objects.none()
            return StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment__student=student
            ).select_related(
                'student_academic_enrollment__academic_class',
                'course_basket_item__subject',
                'course_basket_item__course_basket'
            ).order_by('id')
        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return StudentSubjectEnrollment.objects.select_related(
                'student_academic_enrollment__student__user',
                'student_academic_enrollment__academic_class',
                'course_basket_item__subject',
                'course_basket_item__course_basket'
            ).order_by('id')
        return StudentSubjectEnrollment.objects.none()

    def create(self, request, *args, **kwargs):
        if request.user.role != CustomUser.Role.STUDENT:
            raise PermissionDenied("Only students can submit their own course registration.")

        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        enrollment = serializer.validated_data['student_academic_enrollment']
        item = serializer.validated_data['course_basket_item']

        try:
            with transaction.atomic():
                locked_enrollment = StudentAcademicEnrollment.objects.select_for_update().get(
                    pk=enrollment.pk
                )
                locked_item = CourseBasketItem.objects.select_for_update().get(pk=item.pk)
                locked_basket = CourseBasket.objects.select_for_update().get(
                    pk=locked_item.course_basket_id
                )
                now = timezone.now()
                if (
                    locked_enrollment.student_id != request.user.student_profile.id
                    or locked_enrollment.status != StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
                    or locked_enrollment.academic_class_id != locked_basket.academic_class_id
                    or not locked_basket.is_active
                    or not locked_item.is_active
                    or not locked_item.subject.is_active
                    or not locked_basket.registration_start <= now <= locked_basket.registration_end
                ):
                    raise ValidationError({
                        'course_basket_item_id': 'This paper is no longer available for registration.'
                    })

                serializer.validated_data['student_academic_enrollment'] = locked_enrollment
                serializer.validated_data['course_basket_item'] = locked_item
                registration = StudentSubjectEnrollment.objects.select_for_update().filter(
                    student_academic_enrollment=locked_enrollment,
                    course_basket_item=locked_item
                ).first()
                if registration and registration.status == StudentSubjectEnrollment.Status.REGISTERED:
                    raise ValidationError({'detail': 'You are already registered for this paper.'})

                if registration:
                    registration.status = StudentSubjectEnrollment.Status.REGISTERED
                    registration.registered_at = now
                    registration.dropped_at = None
                    registration.save(update_fields=[
                        'status', 'registered_at', 'dropped_at', 'updated_at'
                    ])
                    created = False
                else:
                    registration = serializer.save(
                        status=StudentSubjectEnrollment.Status.REGISTERED,
                        registered_at=now
                    )
                    created = True
        except IntegrityError as exc:
            raise ValidationError({
                'detail': 'A registration for this paper already exists.'
            }) from exc

        output = self.get_serializer(registration)
        return Response(
            output.data,
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK
        )

    def destroy(self, request, *args, **kwargs):
        if request.user.role != CustomUser.Role.STUDENT:
            raise PermissionDenied("Only students can withdraw their own course registration.")
        selected_registration = self.get_object()
        with transaction.atomic():
            StudentAcademicEnrollment.objects.select_for_update().get(
                pk=selected_registration.student_academic_enrollment_id
            )
            item = CourseBasketItem.objects.select_for_update().get(
                pk=selected_registration.course_basket_item_id
            )
            basket = CourseBasket.objects.select_for_update().get(pk=item.course_basket_id)
            registration = StudentSubjectEnrollment.objects.select_for_update().get(
                pk=selected_registration.pk
            )
            now = timezone.now()
            if (
                not basket.is_active
                or not item.is_active
                or not basket.registration_start <= now <= basket.registration_end
            ):
                raise ValidationError({
                    'detail': 'Registration can only be changed while the active basket window is open.'
                })
            registration.status = StudentSubjectEnrollment.Status.WITHDRAWN
            registration.dropped_at = now
            registration.save(update_fields=['status', 'dropped_at', 'updated_at'])
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=False, methods=['get'], url_path='available')
    def available(self, request):
        if request.user.role != CustomUser.Role.STUDENT:
            raise PermissionDenied("Only students can view eligible course basket papers.")
        try:
            student = request.user.student_profile
        except StudentMaster.DoesNotExist:
            raise PermissionDenied("No student profile is associated with this account.")
        if (
            not request.user.is_active
            or request.user.account_status != CustomUser.AccountStatus.ACTIVE
            or student.academic_status != StudentMaster.AcademicStatus.ACTIVE
        ):
            raise PermissionDenied("An active student account and profile are required.")

        enrollments = StudentAcademicEnrollment.objects.filter(
            student=student,
            status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
        ).select_related('academic_class__course', 'academic_class__academic_year')
        if not enrollments.exists():
            return Response([], status=status.HTTP_200_OK)

        enrollment_by_class = {enrollment.academic_class_id: enrollment for enrollment in enrollments}
        now = timezone.now()
        items = CourseBasketItem.objects.filter(
            course_basket__academic_class_id__in=enrollment_by_class.keys(),
            course_basket__is_active=True,
            course_basket__registration_start__lte=now,
            course_basket__registration_end__gte=now,
            is_active=True,
            subject__is_active=True
        ).select_related(
            'course_basket__academic_class__course',
            'course_basket__academic_class__academic_year',
            'subject__course__department'
        ).order_by('paper_type', 'subject__code')

        existing = {
            (registration.student_academic_enrollment_id, registration.course_basket_item_id): registration
            for registration in StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment__in=enrollments,
                course_basket_item__in=items
            )
        }
        data = []
        for item in items:
            enrollment = enrollment_by_class[item.course_basket.academic_class_id]
            registration = existing.get((enrollment.id, item.id))
            data.append({
                'id': item.id,
                'course_basket_id': item.course_basket_id,
                'student_academic_enrollment': enrollment.id,
                'academic_class': item.course_basket.academic_class_id,
                'class_name': str(item.course_basket.academic_class),
                'academic_year': item.course_basket.academic_class.academic_year.name,
                'semester_number': item.course_basket.semester_number,
                'subject_id': item.subject_id,
                'subject_code': item.subject.code,
                'subject_name': item.subject.name,
                'subject_department': item.subject.course.department.name,
                'paper_type': item.paper_type,
                'status': registration.status if registration else 'AVAILABLE',
                'registration_start': item.course_basket.registration_start,
                'registration_end': item.course_basket.registration_end,
            })
        return Response(data, status=status.HTTP_200_OK)