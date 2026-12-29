import csv
import io
import uuid
import logging
from decimal import Decimal

from django.db import transaction, IntegrityError
from django.db.models import Q, Count
from django.utils import timezone

from rest_framework import viewsets, status
from rest_framework.decorators import APIView, action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.filters import SearchFilter
from django_filters.rest_framework import DjangoFilterBackend
from rest_framework import permissions
from accounts.models import CustomUser
from academics.models import AcademicClass, CourseBasket, CourseBasketItem
from .utils import get_grading_mark_model
from common.utils import (
    get_active_hod_department,
    get_hod_managed_department_ids,
    get_assignment_target_students_queryset,
)
from common.permissions import IsHODUserRole
from faculty.models import ClassTeacherAssignment, TeacherAssignment

from ..models import (
    ParentStudentLink,
    ParentProfile,
    StudentFine,
    StudentMaster,
    StudentAcademicEnrollment,
    StudentSubjectEnrollment,
)
from ..serializers import (
    StudentMasterSerializer,
    StudentAcademicEnrollmentSerializer,
    ClassRosterSerializer,
    StudentSubjectEnrollmentSerializer,
    annotate_student_master_queryset,
)

logger = logging.getLogger(__name__)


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

        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            qs = StudentMaster.objects.filter(department=dept).select_related('user', 'department')
            if class_id:
                qs = qs.filter(
                    enrollments__academic_class_id=class_id,
                    enrollments__status='ENROLLED'
                )
            return annotate_student_master_queryset(qs).distinct().order_by('id')

        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            from common.utils import resolve_principal_scoped_department
            scoped_d = resolve_principal_scoped_department(user, request=self.request)
            qs = StudentMaster.objects.all().select_related('user', 'department')
            dept_id = self.request.query_params.get('department') or (scoped_d.id if scoped_d else None)
            if dept_id:
                qs = qs.filter(department_id=dept_id)
            if class_id:
                qs = qs.filter(
                    enrollments__academic_class_id=class_id,
                    enrollments__status='ENROLLED'
                )
            return annotate_student_master_queryset(qs).distinct().order_by('id')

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
                    enrollments__subject_registrations__status='REGISTERED',
                    enrollments__status='ENROLLED'
                )
            ).select_related('user', 'department').distinct().order_by('id')

            if class_id:
                qs = qs.filter(enrollments__academic_class_id=class_id)
            return annotate_student_master_queryset(qs)

        if user.role == CustomUser.Role.STUDENT:
            return annotate_student_master_queryset(
                StudentMaster.objects.filter(user=user).select_related('user', 'department')
            ).order_by('id')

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

    @action(detail=False, methods=['get', 'patch'], permission_classes=[IsAuthenticated])
    def me(self, request):
        try:
            profile = StudentMaster.objects.select_related('user', 'department', 'course').get(user=request.user)
            if request.method.lower() == 'patch':
                data = request.data
                if 'photo' in data:
                    profile.photo = str(data['photo'] or '').strip()
                if 'emergency_contact' in data:
                    profile.emergency_contact = str(data['emergency_contact'] or '').strip()
                if 'address' in data:
                    profile.address = str(data['address'] or '').strip()
                if 'phone_number' in data or 'phone' in data:
                    p_val = str(data.get('phone_number') or data.get('phone') or '').strip()
                    if hasattr(profile.user, 'phone_number'):
                        profile.user.phone_number = p_val
                        profile.user.save(update_fields=['phone_number'])
                profile.save()
            serializer = self.get_serializer(profile)
            return Response(serializer.data, status=status.HTTP_200_OK)
        except StudentMaster.DoesNotExist:
            return Response(
                {"error": "No student profile associated with this account."},
                status=status.HTTP_404_NOT_FOUND
            )

    @action(detail=True, methods=['patch', 'put'], url_path='teacher-update')
    def teacher_update(self, request, pk=None):
        student = self.get_object()
        user = request.user
        if user.role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot edit student profiles.")

        is_admin = user.role == CustomUser.Role.ADMIN or user.is_staff or user.is_superuser
        is_teacher = False
        is_hod = False

        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=False)
            if dept and (student.department_id == dept.id or student.enrollments.filter(academic_class__course__department=dept).exists()):
                is_hod = True

        if user.role == CustomUser.Role.TEACHER:
            teacher_prof = getattr(user, 'teacher_profile', None)
            ct_q = Q(class_teacher_mapping__faculty=user)
            if teacher_prof:
                ct_q = ct_q | Q(class_teacher=teacher_prof)
            is_teacher = AcademicClass.objects.filter(
                ct_q,
                student_roster__student=student,
                student_roster__status__in=['ENROLLED', 'ACTIVE']
            ).exists()

        if not (is_admin or is_teacher or is_hod):
            raise PermissionDenied("You can only edit profiles of students in your assigned class or department.")

        data = request.data
        s_user = student.user
        if 'name' in data or 'full_name' in data:
            new_name = (data.get('name') or data.get('full_name') or '').strip()
            if new_name:
                parts = new_name.split(' ', 1)
                s_user.first_name = parts[0]
                s_user.last_name = parts[1] if len(parts) > 1 else ''
        if 'phone' in data:
            if hasattr(s_user, 'phone_number'):
                s_user.phone_number = data['phone']
        if 'email' in data and data['email']:
            s_user.email = data['email']
        s_user.save()

        if 'emergency_contact' in data:
            student.emergency_contact = data['emergency_contact']
        elif 'phone' in data and not student.emergency_contact:
            student.emergency_contact = data['phone']

        dob_val = data.get('date_of_birth') or data.get('dob')
        if dob_val:
            student.date_of_birth = dob_val

        if 'apaar_id' in data:
            raw_apaar = str(data['apaar_id'] or '').strip().replace(' ', '').replace('-', '') or None
            if raw_apaar and StudentMaster.objects.filter(apaar_id=raw_apaar).exclude(id=student.id).exists():
                return Response({"detail": "This APAAR ID / ABC ID is already assigned to another student."}, status=status.HTTP_400_BAD_REQUEST)
            student.apaar_id = raw_apaar

        if 'gender' in data and data['gender'] in ['Male', 'Female', 'Other']:
            student.gender = data['gender']

        if 'admission_number' in data and data['admission_number']:
            student.admission_number = str(data['admission_number']).strip().upper()
        if 'register_number' in data and data['register_number']:
            student.register_number = str(data['register_number']).strip().upper()
        if 'government_id' in data:
            student.government_id = str(data['government_id']).strip()

        if 'father_name' in data and data['father_name']:
            student.father_name = str(data['father_name']).strip()
        elif 'guardian_name' in data and data['guardian_name']:
            student.father_name = str(data['guardian_name']).strip()

        if 'mother_name' in data:
            student.mother_name = str(data['mother_name']).strip()

        if 'guardian_phone' in data and data['guardian_phone']:
            student.guardian_phone = str(data['guardian_phone']).strip()
        elif 'guardian_mobile' in data and data['guardian_mobile']:
            student.guardian_phone = str(data['guardian_mobile']).strip()

        if 'guardian_email' in data:
            student.guardian_email = str(data['guardian_email']).strip()

        if 'address' in data:
            student.address = str(data['address']).strip()
        elif 'home_city' in data and data['home_city']:
            student.address = str(data['home_city']).strip()

        if 'academic_status' in data and data['academic_status']:
            student.academic_status = data['academic_status']

        student.save()

        if 'roll_number' in data and data['roll_number']:
            enr = student.enrollments.order_by('-created_at').first()
            if enr:
                enr.roll_number = str(data['roll_number']).strip().upper()
                enr.save(update_fields=['roll_number'])

        from .utils import sync_student_parent_account
        sync_student_parent_account(student, data)

        return Response({"detail": "Student profile updated successfully."}, status=status.HTTP_200_OK)


class StudentAcademicEnrollmentViewSet(viewsets.ModelViewSet):
    """
    Academic Enrollment Management ViewSet.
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
            from common.utils import resolve_principal_scoped_department
            scoped_d = resolve_principal_scoped_department(user, request=self.request)
            if scoped_d:
                return qs.filter(academic_class__course__department=scoped_d)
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
                    subject_registrations__status='REGISTERED'
                )
            ).distinct()

        if user.role == CustomUser.Role.STUDENT:
            return qs.filter(student__user=user)

        return StudentAcademicEnrollment.objects.none()

    def get_permissions(self):
        if self.action in ['create', 'update', 'partial_update', 'destroy', 'bulk_csv_upload']:
            return [IsAuthenticated(), IsHODUserRole()]
        return [IsAuthenticated()]

    @action(detail=False, methods=['post'], url_path='withdraw-student')
    def withdraw_student(self, request):
        user = request.user
        role = getattr(user, 'role', None)
        if role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot withdraw students.")
        if role not in [CustomUser.Role.TEACHER, CustomUser.Role.HOD, CustomUser.Role.ADMIN] and not getattr(user, 'is_superuser', False):
            raise PermissionDenied("You do not have permission to withdraw students.")

        teacher = getattr(user, 'teacher_profile', None)
        if role == CustomUser.Role.TEACHER and not teacher:
            raise PermissionDenied("Teacher profile authorization required.")

        enrollment_id = request.data.get('enrollment_id')
        student_id = request.data.get('student_id')

        enrollment = None
        if enrollment_id:
            enrollment = StudentAcademicEnrollment.objects.select_related('academic_class__course', 'student__user').filter(id=enrollment_id).first()
        elif student_id:
            enrollment = StudentAcademicEnrollment.objects.select_related('academic_class__course', 'student__user').filter(student_id=student_id, status='ENROLLED').first()

        if not enrollment:
            return Response({"detail": "Active enrollment not found."}, status=status.HTTP_404_NOT_FOUND)

        if role == CustomUser.Role.TEACHER:
            ac = enrollment.academic_class
            is_ct = bool(
                ac and (
                    ac.class_teacher_id == teacher.id
                    or ClassTeacherAssignment.objects.filter(academic_class=ac, faculty=user).exists()
                )
            )
            if not is_ct:
                raise PermissionDenied("You can only drop students from your assigned class.")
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
            if class_dept_id not in managed_ids:
                raise PermissionDenied("You can only withdraw students belonging to your department.")

        enrollment.status = StudentAcademicEnrollment.EnrollmentStatus.WITHDRAWN
        enrollment.save(update_fields=['status', 'updated_at'])

        return Response({
            "detail": f"Student {enrollment.student.user.get_full_name()} has been successfully withdrawn from {enrollment.academic_class}."
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post', 'delete'], url_path='delete-student')
    def delete_student(self, request):
        user = request.user
        role = getattr(user, 'role', None)
        if role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot delete student records.")
        allowed_roles = [CustomUser.Role.TEACHER, CustomUser.Role.HOD, CustomUser.Role.ADMIN]
        if role not in allowed_roles and not getattr(user, 'is_superuser', False):
            raise PermissionDenied("You do not have permission to delete student records.")

        enrollment_id = request.data.get('enrollment_id')
        student_id = request.data.get('student_id')

        student = None
        if student_id:
            student = StudentMaster.objects.filter(id=student_id).select_related('user').first()
        elif enrollment_id:
            enr = StudentAcademicEnrollment.objects.filter(id=enrollment_id).select_related('student__user').first()
            if enr:
                student = enr.student

        if not student:
            return Response({"detail": "Student record not found."}, status=status.HTTP_404_NOT_FOUND)

        if role == CustomUser.Role.HOD:
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False)
            if not managed_ids:
                dept = get_active_hod_department(user, raise_exception=True)
                managed_ids = {dept.id}
            in_dept = (
                (student.department_id in managed_ids)
                if student.department_id is not None
                else student.enrollments.filter(academic_class__course__department_id__in=managed_ids).exists()
            )
            if not in_dept:
                raise PermissionDenied("You can only delete students belonging to your department.")
        elif role == CustomUser.Role.TEACHER:
            teacher = getattr(user, 'teacher_profile', None)
            enr_class_ids = list(student.enrollments.values_list('academic_class_id', flat=True))
            is_ct = bool(
                enr_class_ids and (
                    (teacher and AcademicClass.objects.filter(id__in=enr_class_ids, class_teacher=teacher).exists())
                    or ClassTeacherAssignment.objects.filter(academic_class_id__in=enr_class_ids, faculty=user).exists()
                )
            )
            if not is_ct:
                raise PermissionDenied("You can only delete students belonging to your assigned class cohort.")

        student_name = student.user.get_full_name() or student.user.username if student.user else student.admission_number
        auth_user = student.user

        from notifications.models import Notification
        with transaction.atomic():
            for en in student.enrollments.all():
                if hasattr(en, 'marks'):
                    en.marks.all().delete()
                if hasattr(en, 'attendance_records'):
                    en.attendance_records.all().delete()
                if hasattr(en, 'fines'):
                    en.fines.all().delete()
                if hasattr(en, 'leave_requests'):
                    en.leave_requests.all().delete()
                if hasattr(en, 'subject_registrations'):
                    en.subject_registrations.all().delete()
                en.delete()
            student.parent_links.all().delete()
            student.historical_marks.all().delete()
            student.delete()
            if auth_user:
                Notification.objects.filter(Q(recipient=auth_user) | Q(sender=auth_user)).delete()
                if hasattr(auth_user, 'password_otps'):
                    auth_user.password_otps.all().delete()
                auth_user.delete()

        return Response({
            "status": "success",
            "message": f"Student '{student_name}' permanently deleted."
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='by-class/(?P<class_id>[^/.]+)')
    def by_class(self, request, class_id=None):
        if request.user.role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            dept = get_active_hod_department(request.user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(request.user, raise_exception=False) or {dept.id}
            if not AcademicClass.objects.filter(id=class_id, course__department_id__in=managed_ids).exists():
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
                    subject_registrations__status='REGISTERED'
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
        if request.user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.HOD]:
            return Response({"error": "Unauthorized."}, status=status.HTTP_403_FORBIDDEN)

        class_id = request.data.get('class_id')
        csv_file = request.FILES.get('file')

        if not class_id or not csv_file:
            return Response(
                {"error": "Both 'class_id' and 'file' (.csv) are required."},
                status=status.HTTP_400_BAD_REQUEST
            )

        MAX_CSV_SIZE = 5 * 1024 * 1024
        file_name = getattr(csv_file, 'name', '').lower()
        if not file_name.endswith('.csv'):
            return Response({"error": "Invalid file format. Only .csv files are supported."}, status=status.HTTP_400_BAD_REQUEST)
        if csv_file.size > MAX_CSV_SIZE:
            return Response({"error": "File size exceeds maximum allowed limit of 5 MB."}, status=status.HTTP_400_BAD_REQUEST)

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
            logger.error("Failed to parse CSV file: %s", e, exc_info=True)
            return Response(
                {"error": "Failed to parse CSV file. Ensure the file is a valid UTF-8 encoded CSV."},
                status=status.HTTP_400_BAD_REQUEST
            )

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
                            'status': StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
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

    @action(detail=False, methods=['get'], url_path='promotion-sources')
    def promotion_sources(self, request):
        """
        GET /api/v1/students/enrollments/promotion-sources/?target_class_id=15&target_semester=4
        Returns:
        - `sources`: populated cohorts in the SAME batch & course (e.g. Sem 3 with 51 students)
        - `pending_target_semesters`: Admin-enabled semesters in this batch that have NOT been imported yet
          (e.g. [1, 2, 4] on initial software launch, or [5] when Admin later enables Sem 5).
        """
        from .class_teacher_views import get_batch_enabled_semesters, get_populated_semesters_for_batch

        user = request.user
        target_class_id = request.query_params.get('target_class_id')
        target_semester = request.query_params.get('target_semester')
        if not target_class_id:
            return Response({"sources": [], "pending_target_semesters": [], "target_enrolled_count": 0}, status=status.HTTP_200_OK)

        target_class = AcademicClass.objects.select_related('course__department', 'academic_year').filter(
            id=target_class_id
        ).first()
        if not target_class:
            return Response({"detail": "Target class not found."}, status=status.HTTP_404_NOT_FOUND)

        if user.role == CustomUser.Role.TEACHER:
            teacher_prof = getattr(user, 'teacher_profile', None)
            from faculty.models import ClassTeacherAssignment
            batch_class_ids = set(
                AcademicClass.objects.filter(
                    course_id=target_class.course_id,
                    academic_year_id=target_class.academic_year_id,
                ).values_list('id', flat=True)
            )
            assigned_ids = set(
                ClassTeacherAssignment.objects.filter(faculty=user).values_list('academic_class_id', flat=True)
            )
            if teacher_prof:
                assigned_ids.update(
                    AcademicClass.objects.filter(class_teacher=teacher_prof).values_list('id', flat=True)
                )
            if not (assigned_ids & batch_class_ids):
                raise PermissionDenied("Unauthorized.")
        elif user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            if target_class.course.department_id != dept.id:
                raise PermissionDenied("Class does not belong to your department.")
        elif user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            raise PermissionDenied("Unauthorized.")

        sem_role_key = 'CLASS_TEACHER' if user.role == CustomUser.Role.TEACHER else None
        enabled_sems = get_batch_enabled_semesters(target_class, role_key=sem_role_key)
        populated_sems = get_populated_semesters_for_batch(target_class)
        pending_target_sems = [s for s in enabled_sems if s not in populated_sems]

        batch_classes = AcademicClass.objects.filter(
            course_id=target_class.course_id,
            academic_year_id=target_class.academic_year_id,
            is_active=True
        ).select_related('academic_year', 'course').order_by('-year_number', '-active_semester')

        def serialize_roster_rows(enr_qs):
            rows = []
            for enr in enr_qs:
                st = enr.student
                s_user = st.user
                full_name = s_user.get_full_name() or s_user.username if s_user else st.admission_number
                phone = (getattr(s_user, 'phone_number', '') if s_user else '') or st.emergency_contact or ''
                total_att = enr.attendance_records.count() if hasattr(enr, 'attendance_records') else 0
                present_att = (
                    enr.attendance_records.filter(status__in=['PRESENT', 'LATE', 'EXCUSED']).count()
                    if total_att > 0
                    else 0
                )
                att_pct = round((present_att / total_att) * 100, 1) if total_att > 0 else 0.0
                has_shortage = total_att >= 5 and att_pct < 75.0
                rows.append({
                    "enrollment_id": enr.id,
                    "student_id": str(st.id),
                    "roll_number": enr.roll_number,
                    "admission_number": st.admission_number,
                    "full_name": full_name,
                    "phone": phone,
                    "email": s_user.email if s_user else "",
                    "attendance_percentage": att_pct,
                    "has_shortage": has_shortage,
                    "academic_status": st.academic_status,
                })
            return rows

        sources = []
        for cls in batch_classes:
            cls_enrs = StudentAcademicEnrollment.objects.filter(
                academic_class=cls,
                status__in=['ENROLLED', 'ACTIVE']
            ).select_related('student__user').order_by('roll_number')
            count = cls_enrs.count()
            if count == 0:
                continue

            # Determine which semester this populated roster represents
            cls_populated = [s for s in populated_sems if ((s - 1) // 2 + 1) == cls.year_number]
            src_sem = cls_populated[-1] if cls_populated else (cls.active_semester or (cls.year_number * 2 - 1))
            batch_label = cls.academic_year.name if cls.academic_year else ""

            sources.append({
                "id": cls.id,
                "source_semester": src_sem,
                "label": f"{cls.course.code} Semester {src_sem} ({batch_label}) · {count} Eligible Students",
                "short_name": f"{cls.course.code} Semester {src_sem} ({batch_label})",
                "batch_name": batch_label,
                "year_number": cls.year_number,
                "enrolled_count": count,
                "students": serialize_roster_rows(cls_enrs),
            })

        return Response({
            "target_class_id": target_class.id,
            "target_class_name": str(target_class),
            "target_batch_name": target_class.academic_year.name if target_class.academic_year else "",
            "enabled_semesters": enabled_sems,
            "populated_semesters": sorted(list(populated_sems)),
            "pending_target_semesters": pending_target_sems,
            "sources": sources,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='promote-cohort')
    def promote_cohort(self, request):
        """
        POST /api/v1/students/enrollments/promote-cohort/
        Payload: {
          "target_class_id": 15,
          "source_class_id": 12,
          "target_semesters": [4],   # list of target semester ints (or single target_semester)
          "selected_student_ids": [...],
          "edited_students": {...}
        }
        """
        user = request.user
        target_class_id = request.data.get('target_class_id')
        source_class_id = request.data.get('source_class_id')
        target_semesters = request.data.get('target_semesters')
        if not target_semesters and request.data.get('target_semester'):
            target_semesters = [int(request.data.get('target_semester'))]
        selected_student_ids = request.data.get('selected_student_ids')
        edited_students = request.data.get('edited_students') or {}

        if not target_class_id:
            return Response({"detail": "target_class_id is required."}, status=status.HTTP_400_BAD_REQUEST)

        base_class = AcademicClass.objects.select_related('course__department', 'academic_year').filter(
            id=target_class_id
        ).first()
        if not base_class:
            return Response({"detail": "Target class not found."}, status=status.HTTP_404_NOT_FOUND)

        if user.role == CustomUser.Role.TEACHER:
            teacher_prof = getattr(user, 'teacher_profile', None)
            from faculty.models import ClassTeacherAssignment
            batch_class_ids = set(
                AcademicClass.objects.filter(
                    course_id=base_class.course_id,
                    academic_year_id=base_class.academic_year_id,
                ).values_list('id', flat=True)
            )
            assigned_ids = set(
                ClassTeacherAssignment.objects.filter(faculty=user).values_list('academic_class_id', flat=True)
            )
            if teacher_prof:
                assigned_ids.update(
                    AcademicClass.objects.filter(class_teacher=teacher_prof).values_list('id', flat=True)
                )
            if not (assigned_ids & batch_class_ids):
                raise PermissionDenied("Only the assigned Class Teacher can import students into this cohort.")
        elif user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            if base_class.course.department_id != dept.id:
                raise PermissionDenied("Class does not belong to your department.")
        elif user.role != CustomUser.Role.ADMIN:
            raise PermissionDenied("Unauthorized.")

        # Resolve source class in the same batch & course
        if source_class_id:
            source_class = AcademicClass.objects.filter(
                id=source_class_id,
                course_id=base_class.course_id,
                academic_year_id=base_class.academic_year_id,
            ).first()
        else:
            source_class = (
                AcademicClass.objects.filter(
                    course_id=base_class.course_id,
                    academic_year_id=base_class.academic_year_id,
                )
                .annotate(
                    enrolled_count=Count(
                        'student_roster',
                        filter=Q(student_roster__status__in=['ENROLLED', 'ACTIVE'])
                    )
                )
                .filter(enrolled_count__gt=0)
                .order_by('-year_number')
                .first()
            )

        if not source_class:
            return Response(
                {"detail": "No source semester cohort with enrolled students found in this batch."},
                status=status.HTTP_400_BAD_REQUEST
            )

        source_enrollments = list(
            StudentAcademicEnrollment.objects.filter(
                academic_class=source_class,
                status__in=['ENROLLED', 'ACTIVE']
            ).select_related('student__user')
        )
        if not source_enrollments:
            return Response({"detail": "No active students found in source cohort."}, status=status.HTTP_400_BAD_REQUEST)

        clean_sems = sorted(list({int(s) for s in (target_semesters or []) if str(s).isdigit()}))
        if not clean_sems:
            clean_sems = [base_class.active_semester or (base_class.year_number * 2)]

        selected_set = set(str(x) for x in selected_student_ids) if selected_student_ids is not None else None

        def apply_student_edits(student_obj, enrollment_obj):
            sid = str(student_obj.id)
            edits = edited_students.get(sid)
            if not edits or not isinstance(edits, dict):
                return
            if edits.get('full_name') and student_obj.user:
                parts = str(edits['full_name']).strip().split(' ', 1)
                student_obj.user.first_name = parts[0]
                student_obj.user.last_name = parts[1] if len(parts) > 1 else ''
                student_obj.user.save(update_fields=['first_name', 'last_name'])
            if 'phone' in edits and student_obj.user and hasattr(student_obj.user, 'phone_number'):
                student_obj.user.phone_number = str(edits['phone'] or '').strip()
                student_obj.user.save(update_fields=['phone_number'])
            if edits.get('roll_number') and enrollment_obj:
                new_roll = str(edits['roll_number']).strip().upper()
                if enrollment_obj.roll_number != new_roll:
                    enrollment_obj.roll_number = new_roll
                    enrollment_obj.save(update_fields=['roll_number', 'updated_at'])

        total_imported = 0
        with transaction.atomic():
            for sem_num in clean_sems:
                yr_num = (sem_num - 1) // 2 + 1
                dest_class, created_cls = AcademicClass.objects.get_or_create(
                    course=base_class.course,
                    academic_year=base_class.academic_year,
                    year_number=yr_num,
                    defaults={
                        'class_teacher': base_class.class_teacher,
                        'active_semester': sem_num,
                        'active_semesters': [sem_num],
                        'is_active': True,
                    }
                )
                if not created_cls and not dest_class.is_active:
                    dest_class.is_active = True
                    dest_class.save(update_fields=['is_active', 'updated_at'])

                for enr in source_enrollments:
                    sid = str(enr.student_id)
                    if selected_set is not None and sid not in selected_set:
                        if dest_class.id == source_class.id and sem_num == max(clean_sems):
                            enr.status = StudentAcademicEnrollment.EnrollmentStatus.WITHDRAWN
                            enr.save(update_fields=['status', 'updated_at'])
                        continue

                    edits = edited_students.get(sid) or {}
                    roll_to_use = str(edits.get('roll_number') or enr.roll_number).strip().upper()

                    target_enr, created = StudentAcademicEnrollment.objects.get_or_create(
                        student=enr.student,
                        academic_class=dest_class,
                        defaults={
                            'roll_number': roll_to_use,
                            'status': StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
                        }
                    )
                    if target_enr.status == StudentAcademicEnrollment.EnrollmentStatus.WITHDRAWN:
                        target_enr.status = StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
                        target_enr.save(update_fields=['status', 'updated_at'])

                    apply_student_edits(enr.student, target_enr)
                    if created:
                        total_imported += 1

                # Record in portal_sync_config that this semester has been populated/imported
                cfg = dict(dest_class.portal_sync_config) if isinstance(dest_class.portal_sync_config, dict) else {}
                imp_list = set(int(x) for x in cfg.get('imported_semesters', []) if str(x).isdigit())
                imp_list.add(sem_num)
                cfg['imported_semesters'] = sorted(list(imp_list))
                AcademicClass.objects.filter(pk=dest_class.pk).update(portal_sync_config=cfg)

            if base_class.academic_year_id:
                from faculty.views.utils import sync_batch_class_teachers
                sync_batch_class_teachers(academic_year_id=base_class.academic_year_id)

        sem_labels = ", ".join(f"Sem {s}" for s in clean_sems)
        return Response({
            "status": "success",
            "message": f"Successfully imported student roster into {sem_labels} ({len(selected_set) if selected_set is not None else len(source_enrollments)} students).",
            "imported_semesters": clean_sems,
            "imported_count": total_imported,
        }, status=status.HTTP_200_OK)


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
                if registration and registration.status == 'REGISTERED':
                    raise ValidationError({'detail': 'You are already registered for this paper.'})

                if registration:
                    registration.status = 'REGISTERED'
                    registration.registered_at = now
                    registration.dropped_at = None
                    registration.save(update_fields=[
                        'status', 'registered_at', 'dropped_at', 'updated_at'
                    ])
                    created = False
                else:
                    registration = serializer.save(
                        status='REGISTERED',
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
            registration.status = 'WITHDRAWN'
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

    @action(detail=False, methods=['get'], url_path='class-audit')
    def class_audit(self, request):
        user = request.user
        if not user or not user.is_authenticated:
            raise PermissionDenied("Authentication required.")

        teacher = getattr(user, 'teacher_profile', None)
        requested_class_id = request.query_params.get('class_id') or request.query_params.get('academic_class_id')
        requested_semester = request.query_params.get('semester') or request.query_params.get('semester_number')
        if requested_semester and str(requested_semester).isdigit():
            requested_semester = int(requested_semester)
        else:
            requested_semester = None

        academic_class = None

        if requested_class_id:
            candidate = AcademicClass.objects.select_related(
                'course__department', 'academic_year', 'class_teacher__user'
            ).filter(id=requested_class_id, is_active=True).first()

            if candidate:
                if user.role == CustomUser.Role.TEACHER:
                    from faculty.models import ClassTeacherAssignment
                    is_ct = (
                        (candidate.class_teacher and candidate.class_teacher.user == user) or
                        ClassTeacherAssignment.objects.filter(academic_class=candidate, faculty=user).exists() or
                        ClassTeacherAssignment.objects.filter(
                            faculty=user,
                            academic_class__course=candidate.course,
                            academic_class__academic_year=candidate.academic_year
                        ).exists()
                    )
                    if not is_ct and not user.is_staff:
                        raise PermissionDenied("You are not authorized to view the course registration for this class.")
                    academic_class = candidate
                elif user.role == CustomUser.Role.HOD:
                    dept = get_active_hod_department(user, raise_exception=False)
                    if not dept and teacher:
                        dept = getattr(teacher, 'department', None)
                    if dept and candidate.course.department_id != dept.id:
                        raise PermissionDenied("Class does not belong to your department.")
                    academic_class = candidate
                else:
                    academic_class = candidate

        if not academic_class:
            if user.role == CustomUser.Role.TEACHER:
                if not teacher:
                    return Response({"detail": "Teacher profile not found."}, status=status.HTTP_404_NOT_FOUND)
                from faculty.models import ClassTeacherAssignment
                from faculty.views.utils import resolve_active_class_for_class_teacher

                resolved_primary = resolve_active_class_for_class_teacher(user, teacher)

                assigned_class_ids = set(
                    AcademicClass.objects.filter(
                        class_teacher=teacher,
                        is_active=True,
                        academic_year__is_archived=False,
                    ).values_list('id', flat=True)
                ) | set(
                    ClassTeacherAssignment.objects.filter(
                        faculty=user,
                        academic_class__is_active=True,
                        academic_class__academic_year__is_archived=False,
                    ).values_list('academic_class_id', flat=True)
                )

                candidate_classes = AcademicClass.objects.filter(
                    id__in=assigned_class_ids,
                    is_active=True,
                    academic_year__is_archived=False,
                ).select_related('course__department', 'academic_year', 'class_teacher__user').annotate(
                    enrolled_count=Count('student_roster', filter=Q(student_roster__status='ENROLLED'))
                )

                if requested_semester:
                    sem_class = candidate_classes.filter(
                        course_baskets__semester_number=requested_semester,
                        course_baskets__is_active=True
                    ).first()
                    if not sem_class:
                        target_year = (requested_semester - 1) // 2 + 1
                        sem_class = candidate_classes.filter(year_number=target_year).first()
                    if sem_class:
                        academic_class = sem_class

                if not academic_class:
                    academic_class = (
                        resolved_primary or
                        candidate_classes.filter(enrolled_count__gt=0).order_by('-enrolled_count', '-year_number').first() or
                        candidate_classes.filter(course_baskets__is_active=True).order_by('-year_number').first() or
                        candidate_classes.order_by('-year_number').first()
                    )

            elif user.role == CustomUser.Role.HOD:
                dept = get_active_hod_department(user, raise_exception=False)
                if not dept and teacher:
                    dept = getattr(teacher, 'department', None)
                if dept:
                    academic_class = (
                        AcademicClass.objects.filter(course__department=dept, year_number=3, is_active=True).first() or
                        AcademicClass.objects.filter(course__department=dept, is_active=True).order_by('-year_number').first()
                    )
            elif user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
                academic_class = AcademicClass.objects.filter(is_active=True).order_by('-year_number').first()

        if not academic_class:
            return Response(
                {"detail": "You are not assigned as a Class Teacher for any active class."},
                status=status.HTTP_403_FORBIDDEN
            )

        from students.views.class_teacher_views import get_batch_enabled_semesters
        role_key_audit = 'CLASS_TEACHER' if user.role == CustomUser.Role.TEACHER else ('HOD' if user.role == CustomUser.Role.HOD else None)
        batch_enabled_sems = get_batch_enabled_semesters(academic_class, role_key=role_key_audit)

        batch_classes = AcademicClass.objects.filter(
            course=academic_class.course,
            academic_year=academic_class.academic_year,
            is_active=True,
            academic_year__is_archived=False,
        )
        batch_baskets = CourseBasket.objects.filter(
            academic_class__in=batch_classes,
            is_active=True
        ).order_by('semester_number')

        basket_sem_numbers = list(batch_baskets.values_list('semester_number', flat=True).distinct())
        if batch_enabled_sems:
            batch_sem_numbers = sorted(list(set(batch_enabled_sems)))
        else:
            batch_sem_numbers = sorted(list(set(basket_sem_numbers)))

        current_sem = (
            academic_class.active_semester
            if (academic_class.active_semester and academic_class.active_semester in batch_sem_numbers)
            else (batch_sem_numbers[-1] if batch_sem_numbers else getattr(academic_class, 'current_semester', None))
        )

        if requested_semester and requested_semester in batch_sem_numbers:
            active_semester = requested_semester
        elif requested_semester:
            active_semester = requested_semester
        elif current_sem:
            active_semester = current_sem
        elif batch_sem_numbers:
            active_semester = batch_sem_numbers[-1]
        else:
            active_semester = None

        baskets = CourseBasket.objects.filter(
            academic_class__in=batch_classes,
            semester_number=active_semester,
            is_active=True
        )

        class_assignments = TeacherAssignment.objects.filter(
            academic_class__in=batch_classes,
            is_active=True
        ).select_related('subject', 'course_basket_item', 'teacher__user')

        faculty_map = {}
        for ca in class_assignments:
            t_user = getattr(getattr(ca, 'teacher', None), 'user', None)
            f_name = (t_user.get_full_name() or t_user.username) if t_user else 'Assigned Faculty'
            if ca.course_basket_item_id:
                faculty_map[ca.course_basket_item_id] = f_name
            if ca.subject_id:
                faculty_map[ca.subject_id] = f_name

        baskets_data = []
        for b in baskets:
            items = CourseBasketItem.objects.filter(
                course_basket=b,
                is_active=True
            ).select_related('subject', 'subject__course__department')

            baskets_data.append({
                "id": b.id,
                "name": b.name,
                "semester_number": b.semester_number,
                "registration_start": b.registration_start,
                "registration_end": b.registration_end,
                "is_active": b.is_active,
                "required_courses_count": getattr(b, 'required_courses_count', 6) or 6,
                "available_papers": [
                    {
                        "item_id": it.id,
                        "subject_id": it.subject_id,
                        "subject_name": it.subject.name,
                        "subject_code": it.subject.code,
                        "paper_type": it.paper_type,
                        "credits": getattr(it.subject, 'credits', 4) or 4,
                        "faculty_name": faculty_map.get(it.id) or faculty_map.get(it.subject_id) or "Faculty Assigned"
                    }
                    for it in items
                ]
            })

        enrollments = StudentAcademicEnrollment.objects.filter(
            academic_class=academic_class,
            status__in=['ENROLLED', 'ACTIVE']
        ).select_related('student__user', 'student__department').order_by('roll_number', 'student__admission_number')

        if not enrollments.exists():
            alt_enrollments = StudentAcademicEnrollment.objects.filter(
                academic_class__in=batch_classes,
                status__in=['ENROLLED', 'ACTIVE']
            ).select_related('student__user', 'student__department').order_by('roll_number', 'student__admission_number')
            if alt_enrollments.exists():
                enrollments = alt_enrollments

        reg_qs = StudentSubjectEnrollment.objects.filter(
            student_academic_enrollment__in=enrollments
        ).select_related(
            'course_basket_item__subject__course__department',
            'course_basket_item__course_basket',
            'student_academic_enrollment__student__department'
        )

        if active_semester:
            reg_qs = reg_qs.filter(
                course_basket_item__course_basket__semester_number=active_semester
            )

        dept_obj = academic_class.course.department if (academic_class.course and academic_class.course.department) else None
        from academics.models import MbaStudentEnrollment, is_mba_pg_department
        is_mba_pg = bool(dept_obj and is_mba_pg_department(dept_obj))

        reg_map = {}
        now = timezone.now()
        for reg in reg_qs:
            cbi = reg.course_basket_item
            if not cbi or not cbi.subject:
                continue

            sub = cbi.subject
            item_sem = cbi.course_basket.semester_number if cbi.course_basket else active_semester
            pt = (cbi.paper_type or '').upper()
            is_elective = any(k in pt for k in ['MINOR', 'MDC', 'MULTI'])

            sub_dept = getattr(getattr(sub, 'course', None), 'department', None)
            st_dept = getattr(reg.student_academic_enrollment.student, 'department', None)

            if not is_mba_pg and item_sem and item_sem <= 3 and is_elective and sub_dept and st_dept and sub_dept.id == st_dept.id:
                if reg.status != 'WITHDRAWN':
                    try:
                        StudentSubjectEnrollment.objects.filter(id=reg.id).update(
                            status=StudentSubjectEnrollment.Status.WITHDRAWN,
                            dropped_at=now
                        )
                    except Exception:
                        pass
                continue

            reg_map.setdefault(reg.student_academic_enrollment_id, []).append({
                "registration_id": reg.id,
                "basket_item_id": reg.course_basket_item_id,
                "item_id": reg.course_basket_item_id,
                "subject_id": reg.course_basket_item.subject_id,
                "subject_name": reg.course_basket_item.subject.name,
                "subject_code": reg.course_basket_item.subject.code,
                "paper_type": reg.course_basket_item.paper_type,
                "basket_name": reg.course_basket_item.course_basket.name,
                "status": reg.status,
                "registered_at": reg.registered_at
            })

        mba_enr_by_stu = {}
        if is_mba_pg and academic_class.academic_year_id and active_semester:
            stu_ids = [e.student_id for e in enrollments if e.student_id]
            if stu_ids:
                for mba_e in (
                    MbaStudentEnrollment.objects.filter(
                        student_id__in=stu_ids,
                        scheme__department=dept_obj,
                        scheme__academic_year_id=academic_class.academic_year_id,
                        scheme__semester=int(active_semester),
                        scheme__is_active=True,
                    )
                    .exclude(status=MbaStudentEnrollment.Status.WITHDRAWN)
                    .select_related('major_track', 'scheme')
                    .prefetch_related('selected_minor_subjects', 'major_track__major_pool_subjects', 'scheme__core_subjects')
                ):
                    mba_enr_by_stu[mba_e.student_id] = mba_e

        student_roster = []
        for enr in enrollments:
            st = enr.student
            st_regs = reg_map.get(enr.id, [])
            mba_e = mba_enr_by_stu.get(st.id) if is_mba_pg else None
            mba_pkg = []
            if mba_e:
                core_names = [s.name for s in mba_e.scheme.core_subjects.filter(is_active=True)]
                maj_names = [s.name for s in mba_e.major_track.major_pool_subjects.filter(is_active=True)] if mba_e.major_track else []
                min_names = [s.name for s in mba_e.selected_minor_subjects.filter(is_active=True)]
                mba_pkg = core_names + maj_names + min_names
            registered_pkg = mba_pkg if mba_e else [r['subject_name'] for r in st_regs if r['status'] == 'REGISTERED']
            is_completed = bool(mba_e) or (len(st_regs) > 0 and any(r['status'] == 'REGISTERED' for r in st_regs))
            student_roster.append({
                "enrollment_id": enr.id,
                "student_id": str(st.id),
                "full_name": st.user.get_full_name() or st.user.username,
                "student_name": st.user.get_full_name() or st.user.username,
                "username": st.user.username,
                "admission_number": st.admission_number,
                "roll_number": enr.roll_number,
                "apaar_id": getattr(st, 'apaar_id', None),
                "email": st.user.email,
                "phone": getattr(st.user, 'phone_number', '') or st.emergency_contact or '',
                "registered_package": registered_pkg,
                "registrations": st_regs,
                "is_completed": is_completed,
                "status": "Registered" if is_completed else "Pending"
            })

        total_students = len(student_roster)
        completed_count = sum(1 for s in student_roster if s["is_completed"])
        pending_count = total_students - completed_count

        return Response({
            "academic_class_id": academic_class.id,
            "class_name": str(academic_class),
            "academic_year": academic_class.academic_year.name if academic_class.academic_year else '',
            "academic_level": getattr(dept_obj, 'academic_level', 'UG') if dept_obj else 'UG',
            "department_code": dept_obj.code if dept_obj else '',
            "department_name": dept_obj.name if dept_obj else '',
            "course_name": academic_class.course.name if academic_class.course else '',
            "batch_name": academic_class.academic_year.name if academic_class.academic_year else '',
            "active_semester": active_semester,
            "enabled_semesters": batch_sem_numbers,
            "semesters_available": batch_sem_numbers,
            "total_students": total_students,
            "metrics": {
                "total_enrolled": total_students,
                "registered_count": completed_count,
                "pending_count": pending_count
            },
            "completed_count": completed_count,
            "pending_count": pending_count,
            "baskets": baskets_data,
            "students": student_roster,
            "student_roster": student_roster
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='teacher-allocate')
    def teacher_allocate(self, request):
        user = request.user
        if user.role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot modify student allocations.")
        teacher = getattr(user, 'teacher_profile', None)
        if not teacher and user.role != CustomUser.Role.ADMIN:
            raise PermissionDenied("Teacher profile authorization required.")

        student_id = request.data.get('student_id')
        enrollment_id = request.data.get('enrollment_id')
        basket_item_id = request.data.get('basket_item_id')
        action_type = request.data.get('action', 'ASSIGN')

        enrollment = None
        if enrollment_id:
            enrollment = StudentAcademicEnrollment.objects.filter(id=enrollment_id).first()
        elif student_id:
            enrollment = StudentAcademicEnrollment.objects.filter(student_id=student_id, status='ENROLLED').first()

        if not enrollment:
            return Response({"detail": "Active academic enrollment not found for this student."}, status=status.HTTP_404_NOT_FOUND)

        if user.role == CustomUser.Role.TEACHER:
            from faculty.models import ClassTeacherAssignment
            is_ct = (
                enrollment.academic_class.class_teacher_id == teacher.id or
                ClassTeacherAssignment.objects.filter(academic_class=enrollment.academic_class, faculty=user).exists() or
                ClassTeacherAssignment.objects.filter(
                    faculty=user,
                    academic_class__course=enrollment.academic_class.course,
                    academic_class__academic_year=enrollment.academic_class.academic_year
                ).exists()
            )
            if not is_ct:
                raise PermissionDenied("You can only manage course allocations for your assigned class.")

        item = CourseBasketItem.objects.filter(id=basket_item_id).first()
        if not item:
            return Response({"detail": "Course basket item not found."}, status=status.HTTP_404_NOT_FOUND)

        now = timezone.now()
        with transaction.atomic():
            if action_type == 'WITHDRAW':
                reg = StudentSubjectEnrollment.objects.filter(
                    student_academic_enrollment=enrollment,
                    course_basket_item=item
                ).first()
                if reg:
                    reg.status = 'WITHDRAWN'
                    reg.dropped_at = now
                    reg.save()
                return Response({"detail": f"Successfully withdrawn from {item.subject.name}."}, status=status.HTTP_200_OK)
            else:
                defaults_data = {
                    'status': 'REGISTERED',
                    'dropped_at': None
                }
                if hasattr(StudentSubjectEnrollment, 'registered_at'):
                    defaults_data['registered_at'] = now

                StudentSubjectEnrollment.objects.update_or_create(
                    student_academic_enrollment=enrollment,
                    course_basket_item=item,
                    defaults=defaults_data
                )
                return Response({"detail": f"Successfully allocated {item.subject.name}."}, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='registration-config')
    def registration_config(self, request):
        from academics.models import Department
        student_id = request.query_params.get('student_id')
        enrollment_id = request.query_params.get('enrollment_id')
        requested_sem = request.query_params.get('semester')
        class_id = request.query_params.get('academic_class_id') or request.query_params.get('class_id')

        enrollment = None
        target_class = None

        if class_id:
            target_class = AcademicClass.objects.select_related('course__department', 'academic_year').filter(id=class_id).first()

        if enrollment_id:
            enrollment = StudentAcademicEnrollment.objects.select_related(
                'academic_class__course__department',
                'academic_class__academic_year',
                'student__user'
            ).filter(id=enrollment_id).first()
        elif student_id:
            enrollment_qs = StudentAcademicEnrollment.objects.select_related(
                'academic_class__course__department',
                'academic_class__academic_year',
                'student__user'
            ).filter(student_id=student_id)
            if class_id:
                enrollment = enrollment_qs.filter(academic_class_id=class_id).first()
            if not enrollment:
                enrollment = enrollment_qs.filter(status='ENROLLED').first() or enrollment_qs.first()

        acad_class = target_class or (enrollment.academic_class if enrollment else None)

        if not acad_class and not enrollment:
            return Response(
                {"detail": "Academic Class or active student enrollment not found."},
                status=status.HTTP_404_NOT_FOUND
            )

        student_dept = getattr(acad_class.course, 'department', None) if acad_class and getattr(acad_class, 'course', None) else None
        academic_year = getattr(acad_class, 'academic_year', None) if acad_class else None

        if requested_sem and str(requested_sem).isdigit():
            semester_int = int(requested_sem)
        elif acad_class:
            raw_sem = getattr(acad_class, 'active_semester', None) or getattr(acad_class, 'current_semester', None)
            semester_int = int(raw_sem) if (raw_sem and str(raw_sem).isdigit()) else 1
        else:
            semester_int = 1

        is_junior_basket = semester_int <= 3
        is_senior = semester_int >= 4

        basket_qs = CourseBasket.objects.filter(
            academic_class=acad_class,
            semester_number=semester_int,
            is_active=True
        )
        if academic_year:
            basket_qs = basket_qs.filter(academic_class__academic_year=academic_year)
        if student_dept:
            basket_qs = basket_qs.filter(academic_class__course__department=student_dept)

        basket = basket_qs.order_by('-academic_class__academic_year__is_current', 'id').first()
        if not basket and acad_class and acad_class.course and acad_class.academic_year:
            basket = CourseBasket.objects.filter(
                academic_class__course=acad_class.course,
                academic_class__academic_year=acad_class.academic_year,
                semester_number=semester_int,
                is_active=True
            ).order_by('-academic_class__academic_year__is_current', 'id').first()

        if not basket and acad_class and acad_class.course:
            basket = CourseBasket.objects.filter(
                academic_class__course=acad_class.course,
                semester_number=semester_int,
                is_active=True
            ).order_by('-academic_class__academic_year__is_current', 'id').first()

        # Continue loading shared English, Second Language, Minor, and MDC options even if a home CourseBasket does not exist yet
        required_count = getattr(basket, 'required_courses_count', 6) or 6 if basket else 6

        def get_teacher_name_for_item(b_item):
            approved_q = Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
            student_course = getattr(acad_class, 'course', None) if acad_class else None
            if b_item and student_dept:
                mapped_qs = TeacherAssignment.objects.filter(
                    approved_q,
                    target_department=student_dept,
                    is_active=True,
                ).filter(
                    Q(course_basket_item=b_item) | Q(subject_id=b_item.subject_id)
                )
                if student_course:
                    stream_assign = mapped_qs.filter(target_course=student_course).select_related('teacher__user').order_by('-is_primary', 'id').first()
                    if stream_assign and stream_assign.teacher and getattr(stream_assign.teacher, 'user', None):
                        u = stream_assign.teacher.user
                        return f"{u.first_name} {u.last_name}".strip() or u.username
                mapped_assign = mapped_qs.filter(
                    Q(target_course=student_course) | Q(target_course__isnull=True) if student_course else Q()
                ).select_related('teacher__user').order_by('-is_primary', 'id').first()
                if mapped_assign and mapped_assign.teacher and getattr(mapped_assign.teacher, 'user', None):
                    u = mapped_assign.teacher.user
                    return f"{u.first_name} {u.last_name}".strip() or u.username

            if acad_class and b_item.subject_id:
                assign = TeacherAssignment.objects.filter(
                    approved_q,
                    academic_class=acad_class, subject=b_item.subject, is_active=True
                ).select_related('teacher__user').order_by('-is_primary', 'id').first()
                if assign and assign.teacher and getattr(assign.teacher, 'user', None):
                    u = assign.teacher.user
                    return f"{u.first_name} {u.last_name}".strip() or u.username

            assign = TeacherAssignment.objects.filter(
                approved_q,
                course_basket_item=b_item, target_department__isnull=True, is_active=True
            ).select_related('teacher__user').order_by('-is_primary', 'id').first()
            if not assign:
                assign = TeacherAssignment.objects.filter(
                    approved_q,
                    course_basket_item=b_item, is_active=True
                ).select_related('teacher__user').order_by('-is_primary', 'id').first()
            if assign and assign.teacher and getattr(assign.teacher, 'user', None):
                u = assign.teacher.user
                return f"{u.first_name} {u.last_name}".strip() or u.username
            return "Faculty Assigned"

        class_ta_item_ids = set(TeacherAssignment.objects.filter(
            academic_class=acad_class,
            is_active=True
        ).values_list('course_basket_item_id', flat=True)) if acad_class else set()

        approved_map_q = Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
        student_course = getattr(acad_class, 'course', None) if acad_class else None
        batch_year = getattr(acad_class, 'academic_year', None) if acad_class else None
        shared_target_item_ids = set()
        if student_dept:
            shared_tas_qs = TeacherAssignment.objects.filter(
                approved_map_q,
                target_department=student_dept,
                is_active=True,
                course_basket_item__isnull=False,
                course_basket_item__is_active=True,
                course_basket_item__course_basket__semester_number=semester_int,
            )
            if student_course:
                shared_tas_qs = shared_tas_qs.filter(Q(target_course=student_course) | Q(target_course__isnull=True))
            if batch_year:
                ay_shared_qs = shared_tas_qs.filter(academic_class__academic_year=batch_year)
                if ay_shared_qs.exists():
                    shared_tas_qs = ay_shared_qs
            shared_target_item_ids = set(shared_tas_qs.values_list('course_basket_item_id', flat=True))

        basket_item_filter = Q(id__in=shared_target_item_ids)
        if basket:
            basket_item_filter = Q(course_basket=basket) | basket_item_filter
        active_basket_items = CourseBasketItem.objects.filter(
            basket_item_filter,
            is_active=True
        ).filter(
            Q(subject__course__department=student_dept) |
            Q(id__in=class_ta_item_ids) |
            Q(id__in=shared_target_item_ids) |
            Q(paper_type__in=['AEC', 'SECOND_LANG', 'LANGUAGE'])
        ).select_related('subject', 'subject__course__department').order_by('id').distinct()

        COGNATE_GROUPS = [
            {'BCA', 'BCA1122', 'CS', 'BSC_CS', 'BSC1122', 'COMPUTER SCIENCE', 'IT'},
            {'EL1122', 'ELECTRONICS', 'EC', 'ECE'},
            {'BBA1122', 'BBA', 'COMMERCE', 'MANAGEMENT', 'FINANCE'},
            {'BA_CE', 'BA_LIT', 'COMMUNICATIVE ENGLISH', 'ENGLISH LITERATURE'},
            {'ENG', 'ENGLISH'},
        ]

        student_dept_code = (student_dept.code or '').upper().strip() if student_dept else ''
        student_dept_name = (student_dept.name or '').upper().strip() if student_dept else ''
        student_course_code = (acad_class.course.code or '').upper().strip() if acad_class and acad_class.course else ''

        excluded_dept_terms = {student_dept_code, student_dept_name, student_course_code}
        for grp in COGNATE_GROUPS:
            if any(term in excluded_dept_terms or term == student_dept_code or term == student_course_code for term in grp):
                excluded_dept_terms.update(grp)

        already_registered_ids = []
        if enrollment:
            active_regs = StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment=enrollment,
                status='REGISTERED'
            ).filter(
                Q(course_basket_item__course_basket__semester_number=semester_int) |
                Q(course_basket_item__subject__semester_number=semester_int)
            ).select_related(
                'course_basket_item__subject__course__department',
                'course_basket_item__course_basket'
            )
            now = timezone.now()
            for r in active_regs:
                cbi = r.course_basket_item
                if not cbi or not cbi.subject:
                    continue
                pt = (cbi.paper_type or '').upper()
                is_elective = any(k in pt for k in ['MINOR', 'MDC', 'MULTI'])
                off_dept = getattr(getattr(cbi.subject, 'course', None), 'department', None)
                if semester_int <= 3 and is_elective and off_dept:
                    off_code = (off_dept.code or '').upper().strip()
                    off_name = (off_dept.name or '').upper().strip()
                    if (student_dept and off_dept.id == student_dept.id) or off_code in excluded_dept_terms or off_name in excluded_dept_terms:
                        StudentSubjectEnrollment.objects.filter(id=r.id).update(
                            status=StudentSubjectEnrollment.Status.WITHDRAWN,
                            dropped_at=now
                        )
                        continue
                already_registered_ids.append(str(cbi.id))

        if is_senior:
            all_available_papers = []
            core_papers = []
            for it in active_basket_items:
                sub = it.subject
                canonical_type = str(it.paper_type or getattr(sub, 'subject_type', 'CORE')).upper().strip()
                item_dict = {
                    "item_id": str(it.id),
                    "basket_item_id": str(it.id),
                    "subject_id": str(sub.id) if sub else "",
                    "code": sub.code if sub else getattr(it, 'code', ''),
                    "name": sub.name if sub else getattr(it, 'name', ''),
                    "paper_type": canonical_type,
                    "credits": getattr(sub, 'credits', 4) or 4,
                    "faculty_name": get_teacher_name_for_item(it),
                    "department": student_dept.name if student_dept else "",
                    "is_mandatory": True
                }
                all_available_papers.append(item_dict)
                core_papers.append(item_dict)

            return Response({
                "is_senior": True,
                "is_junior_basket": False,
                "semester": semester_int,
                "class_name": str(acad_class),
                "department_name": student_dept.name if student_dept else "",
                "available_papers": all_available_papers,
                "core_papers": core_papers,
                "second_language_papers": [],
                "eligible_departments": [],
                "minor_1_departments": [],
                "minor_2_departments": [],
                "mdc_departments": [],
                "mdc_papers": [],
                "already_registered_ids": already_registered_ids,
                "required_count": required_count or len(all_available_papers)
            }, status=status.HTTP_200_OK)

        all_available_papers = []
        core_papers = []
        english_papers = []
        second_language_papers = []

        from common.utils import classify_language_department
        for it in active_basket_items:
            sub = it.subject
            canonical_type = str(it.paper_type or getattr(sub, 'subject_type', 'CORE')).upper().strip()
            is_outward_elective = (
                canonical_type in ['MINOR', 'MINOR 1', 'MINOR_1', 'MINOR 2', 'MINOR_2', 'MDC', 'MULTIDISCIPLINARY'] or
                'MINOR' in canonical_type or 'MDC' in canonical_type
            )
            if is_outward_elective and semester_int <= 3:
                continue
            sub_name_upper = (sub.name or '').upper() if sub else ''
            sub_code_upper = (sub.code or '').upper() if sub else ''
            off_dept = (
                getattr(getattr(sub, 'course', None), 'department', None)
                or getattr(getattr(getattr(it.course_basket, 'academic_class', None), 'course', None), 'department', None)
            )
            dept_meta = classify_language_department(off_dept) if off_dept else {}
            is_second_lang = bool(
                dept_meta.get('is_second_language_department')
                or canonical_type in ('SECOND_LANG', 'LANGUAGE', 'SECOND LANGUAGE')
                or any(sub_code_upper.startswith(p) for p in ['MAL', 'HIN', 'ARB', 'SAN'])
            )
            HOME_CORE_TYPES = {'CORE', 'DSC', 'MAJOR', 'FOUNDATION', 'PRACTICAL', 'SEC', 'VAC', 'DSE', 'DES', 'ELECTIVE'}
            is_english_subject = bool(
                not is_second_lang
                and (
                    canonical_type == 'AEC'
                    or bool(getattr(it, 'is_common_subject', False) and dept_meta.get('is_english_department'))
                    or (
                        canonical_type not in HOME_CORE_TYPES
                        and (dept_meta.get('is_english_department') or 'ENGLISH' in sub_name_upper or sub_code_upper.startswith('ENG'))
                    )
                )
            )

            # Defer shared/targeted Sem 1-2 English & Second Language items to collect_sem12_language_papers
            if semester_int in [1, 2] and it.id in shared_target_item_ids and (is_english_subject or is_second_lang):
                continue

            off_dept_name = off_dept.name if off_dept else (student_dept.name if student_dept else "")
            item_dict = {
                "item_id": str(it.id),
                "basket_item_id": str(it.id),
                "subject_id": str(sub.id) if sub else "",
                "code": sub.code if sub else getattr(it, 'code', ''),
                "name": sub.name if sub else getattr(it, 'name', ''),
                "paper_type": canonical_type,
                "language_code": dept_meta.get('language_code'),
                "credits": getattr(sub, 'credits', 4) or 4,
                "faculty_name": get_teacher_name_for_item(it),
                "department_id": off_dept.id if off_dept else None,
                "department": off_dept_name,
                "department_name": off_dept_name,
                "is_mandatory": False
            }
            all_available_papers.append(item_dict)

            if semester_int in [1, 2]:
                if is_second_lang:
                    second_language_papers.append(item_dict)
                elif is_english_subject:
                    english_papers.append(item_dict)
                elif canonical_type in ['CORE', 'FOUNDATION', 'PRACTICAL', 'SEC', 'VAC', 'DSE', 'ELECTIVE']:
                    item_dict["is_mandatory"] = True
                    core_papers.append(item_dict)
            elif semester_int == 3:
                if canonical_type in ['CORE', 'ELECTIVE', 'SEC', 'PRACTICAL', 'DSE', 'VAC', 'DSC', 'MAJOR', 'FOUNDATION', 'DES'] and not is_english_subject and not is_second_lang:
                    item_dict["is_mandatory"] = True
                    core_papers.append(item_dict)

        MINOR_1_TYPES = [CourseBasketItem.PaperType.MINOR_1, 'MINOR 1', 'MINOR_1', CourseBasketItem.PaperType.MINOR, 'MINOR']
        MINOR_2_TYPES = [CourseBasketItem.PaperType.MINOR_2, 'MINOR 2', 'MINOR_2']
        MDC_TYPES = [CourseBasketItem.PaperType.MDC, 'MDC']
        EXCLUDE_TYPES = ['CORE', 'ELECTIVE', 'VAC', 'SEC', 'AEC', 'PRACTICAL', 'FOUNDATION', 'SECOND_LANG', 'LANGUAGE']

        eligible_departments = []
        minor_1_departments = []
        minor_2_departments = []
        mdc_departments = []

        other_departments = Department.objects.filter(is_active=True).exclude(
            Q(code__in=excluded_dept_terms) | Q(name__in=excluded_dept_terms)
        ).order_by('name')

        for d in other_departments:
            dept_basket_items = CourseBasketItem.objects.filter(
                Q(course_basket__academic_class__course__department=d) | Q(subject__course__department=d),
                course_basket__is_active=True,
                is_active=True
            ).filter(
                Q(course_basket__academic_class__isnull=True)
                | (
                    Q(course_basket__academic_class__is_active=True)
                    & Q(course_basket__academic_class__academic_year__is_archived=False)
                )
            ).select_related('subject', 'course_basket__academic_class')

            sem_items = dept_basket_items.filter(course_basket__semester_number=semester_int)
            if batch_year:
                batch_sem_items = sem_items.filter(course_basket__academic_class__academic_year=batch_year)
                if batch_sem_items.exists():
                    sem_items = batch_sem_items
            if not sem_items.exists():
                batch_items = dept_basket_items.filter(course_basket__academic_class__academic_year=batch_year) if batch_year else CourseBasketItem.objects.none()
                sem_items = batch_items if batch_items.exists() else dept_basket_items

            sem_item_ids = list(sem_items.values_list('id', flat=True))
            restricted_away_ids = set()
            if sem_item_ids and student_dept:
                sem_tas = list(
                    TeacherAssignment.objects.filter(
                        approved_map_q,
                        course_basket_item_id__in=sem_item_ids,
                        is_active=True,
                    ).values('course_basket_item_id', 'target_department_id', 'target_course_id')
                )
                has_tgt = {t['course_basket_item_id'] for t in sem_tas if t['target_department_id']}
                has_glob = {t['course_basket_item_id'] for t in sem_tas if not t['target_department_id']}
                matched_for_stu = {
                    t['course_basket_item_id']
                    for t in sem_tas
                    if t['target_department_id'] == student_dept.id
                    and (not t['target_course_id'] or not student_course or t['target_course_id'] == student_course.id)
                }
                restricted_away_ids = (has_tgt - has_glob) - matched_for_stu
                if already_registered_ids:
                    reg_int_ids = {int(rid) for rid in already_registered_ids if str(rid).isdigit()}
                    restricted_away_ids -= reg_int_ids

            m1_papers = []
            m2_papers = []
            mdc_dept_papers = []
            all_dept_papers = []

            seen_m1 = set()
            for it in sem_items.filter(paper_type__in=MINOR_1_TYPES).exclude(paper_type__in=MINOR_2_TYPES + EXCLUDE_TYPES):
                sub = it.subject
                if sub and sub.id not in seen_m1 and it.id not in restricted_away_ids:
                    item_dict = {
                        "item_id": str(it.id),
                        "basket_item_id": str(it.id),
                        "subject_id": sub.id,
                        "code": sub.code,
                        "name": sub.name,
                        "paper_type": it.paper_type,
                        "credits": sub.credits or 3,
                        "faculty_name": get_teacher_name_for_item(it),
                        "department_id": d.id,
                        "department_name": d.name
                    }
                    m1_papers.append(item_dict)
                    all_dept_papers.append(item_dict)
                    seen_m1.add(sub.id)

            seen_m2 = set()
            for it in sem_items.filter(paper_type__in=MINOR_2_TYPES).exclude(paper_type__in=['MINOR 1', 'MINOR_1'] + EXCLUDE_TYPES):
                sub = it.subject
                if sub and sub.id not in seen_m2 and it.id not in restricted_away_ids:
                    item_dict = {
                        "item_id": str(it.id),
                        "basket_item_id": str(it.id),
                        "subject_id": sub.id,
                        "code": sub.code,
                        "name": sub.name,
                        "paper_type": it.paper_type,
                        "credits": sub.credits or 3,
                        "faculty_name": get_teacher_name_for_item(it),
                        "department_id": d.id,
                        "department_name": d.name
                    }
                    m2_papers.append(item_dict)
                    all_dept_papers.append(item_dict)
                    seen_m2.add(sub.id)

            seen_mdc = set()
            for it in sem_items.filter(paper_type__in=MDC_TYPES).exclude(paper_type__in=EXCLUDE_TYPES):
                sub = it.subject
                if sub and sub.id not in seen_mdc and it.id not in restricted_away_ids:
                    item_dict = {
                        "item_id": str(it.id),
                        "basket_item_id": str(it.id),
                        "subject_id": sub.id,
                        "code": sub.code,
                        "name": sub.name,
                        "paper_type": "MDC",
                        "credits": sub.credits or 3,
                        "faculty_name": get_teacher_name_for_item(it),
                        "department_id": d.id,
                        "department_name": d.name
                    }
                    mdc_dept_papers.append(item_dict)
                    all_dept_papers.append(item_dict)
                    seen_mdc.add(sub.id)

            if m1_papers:
                minor_1_departments.append({
                    "department_id": d.id,
                    "department_code": d.code,
                    "department_name": d.name,
                    "papers": m1_papers
                })
            if m2_papers:
                minor_2_departments.append({
                    "department_id": d.id,
                    "department_code": d.code,
                    "department_name": d.name,
                    "papers": m2_papers
                })
            if mdc_dept_papers:
                mdc_departments.append({
                    "department_id": d.id,
                    "department_code": d.code,
                    "department_name": d.name,
                    "papers": mdc_dept_papers
                })
            if all_dept_papers:
                eligible_departments.append({
                    "department_id": d.id,
                    "department_code": d.code,
                    "department_name": d.name,
                    "papers": all_dept_papers
                })

        mdc_language_pool = []
        sem3_language_mdc_streams = []
        sem3_mdc_departments = []

        if semester_int == 3:
            from .utils import build_sem3_mdc_data
            mdc_language_pool, sem3_language_mdc_streams, sem3_mdc_departments = build_sem3_mdc_data(
                acad_class,
                student_dept,
                excluded_dept_terms,
                get_teacher_name_for_item,
            )

        for mp in mdc_language_pool:
            if not any(ap['item_id'] == mp['item_id'] for ap in all_available_papers):
                all_available_papers.append(mp)

        # Collect active English AEC & Second Language groups BEFORE adding legacy/registered fallbacks
        second_language_groups = []
        if semester_int in [1, 2] and acad_class:
            from .utils import collect_sem12_language_papers
            second_language_groups = collect_sem12_language_papers(
                acad_class=acad_class,
                student_dept=student_dept,
                semester_int=semester_int,
                get_teacher_name_for_item=get_teacher_name_for_item,
                available_papers=all_available_papers,
                english_papers=english_papers,
                second_language_papers=second_language_papers,
                student_course=getattr(acad_class, 'course', None),
            )

        if already_registered_ids:
            from common.utils import classify_language_department
            from .utils import build_second_language_groups
            reg_items = CourseBasketItem.objects.filter(
                id__in=[int(i) for i in already_registered_ids if str(i).isdigit()]
            ).select_related('subject', 'subject__course__department', 'course_basket__academic_class__course__department')
            added_saved_lang = False
            for rit in reg_items:
                sub = rit.subject
                pt_up = str(rit.paper_type or getattr(sub, 'subject_type', 'ELECTIVE')).upper().strip()
                sub_code_up = (sub.code or '').upper() if sub else ''
                sub_name_up = (sub.name or '').upper() if sub else ''
                off_dept = (
                    getattr(getattr(sub, 'course', None), 'department', None)
                    or getattr(getattr(getattr(rit.course_basket, 'academic_class', None), 'course', None), 'department', None)
                )
                dept_meta = classify_language_department(off_dept) if off_dept else {}
                rit_dict = {
                    "id": rit.id,
                    "item_id": str(rit.id),
                    "basket_item_id": str(rit.id),
                    "subject_id": str(sub.id) if sub else "",
                    "code": sub.code if sub else "",
                    "name": sub.name if sub else "",
                    "paper_type": pt_up,
                    "language_code": dept_meta.get('language_code'),
                    "credits": getattr(sub, 'credits', 4) or 4,
                    "faculty_name": get_teacher_name_for_item(rit),
                    "department_id": off_dept.id if off_dept else None,
                    "department": off_dept.name if off_dept else "",
                    "department_name": off_dept.name if off_dept else "",
                    "is_mandatory": False,
                }
                if not any(ap['item_id'] == str(rit.id) for ap in all_available_papers):
                    all_available_papers.append(rit_dict)

                if semester_int in [1, 2]:
                    is_sl_saved = bool(
                        dept_meta.get('is_second_language_department')
                        or pt_up in ('SECOND_LANG', 'LANGUAGE', 'SECOND LANGUAGE')
                        or any(sub_code_up.startswith(p) for p in ('MAL', 'HIN', 'ARB', 'SAN'))
                    )
                    is_eng_saved = bool(
                        not is_sl_saved
                        and (dept_meta.get('is_english_department') or pt_up == 'AEC' or 'ENGLISH' in sub_name_up or sub_code_up.startswith('ENG'))
                    )
                    if is_eng_saved and not any(str(ep.get('item_id')) == str(rit.id) for ep in english_papers):
                        english_papers.append(rit_dict)
                    elif is_sl_saved and not any(str(sp.get('item_id')) == str(rit.id) for sp in second_language_papers):
                        second_language_papers.append(rit_dict)
                        added_saved_lang = True

            if added_saved_lang:
                second_language_groups = build_second_language_groups(second_language_papers)

        return Response({
            "is_senior": False,
            "is_junior_basket": True,
            "semester": semester_int,
            "class_name": str(acad_class),
            "department_name": student_dept.name if student_dept else "",
            "available_papers": all_available_papers,
            "core_papers": core_papers,
            "english_papers": english_papers,
            "second_language_papers": second_language_papers,
            "second_language_groups": second_language_groups,
            "eligible_departments": eligible_departments,
            "minor_1_departments": minor_1_departments,
            "minor_2_departments": minor_2_departments,
            "mdc_departments": mdc_departments if semester_int != 3 else (sem3_mdc_departments or mdc_departments),
            "mdc_papers": mdc_language_pool,
            "sem3_language_mdc_streams": sem3_language_mdc_streams,
            "already_registered_ids": already_registered_ids,
            "required_count": required_count
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='save-student-registration')
    def save_student_registration(self, request):
        enrollment_id = request.data.get('enrollment_id')
        student_id = request.data.get('student_id')
        selected_item_ids = request.data.get('selected_item_ids', [])

        enrollment = None
        if enrollment_id:
            enrollment = StudentAcademicEnrollment.objects.select_related('student__user', 'academic_class').filter(id=enrollment_id).first()
        elif student_id:
            enrollment = StudentAcademicEnrollment.objects.select_related('student__user', 'academic_class').filter(student_id=student_id, status='ENROLLED').first()

        if not enrollment:
            return Response({"detail": "Active enrollment not found."}, status=status.HTTP_404_NOT_FOUND)

        user = request.user
        if user.role == CustomUser.Role.STUDENT:
            if not enrollment.student or enrollment.student.user_id != user.id:
                raise PermissionDenied("You can only modify course registration for your own enrollment.")
        elif user.role == CustomUser.Role.TEACHER:
            from faculty.models import ClassTeacherAssignment
            is_ct = (
                (enrollment.academic_class.class_teacher and enrollment.academic_class.class_teacher.user == user) or
                ClassTeacherAssignment.objects.filter(academic_class=enrollment.academic_class, faculty=user).exists() or
                ClassTeacherAssignment.objects.filter(
                    faculty=user,
                    academic_class__course=enrollment.academic_class.course,
                    academic_class__academic_year=enrollment.academic_class.academic_year
                ).exists()
            )
            if not is_ct:
                raise PermissionDenied("Only the designated Class Teacher, HOD, or Administrator can modify student course registrations.")
        elif user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            if enrollment.academic_class.course.department_id != dept.id:
                raise PermissionDenied("You cannot modify course registrations for students outside your department.")
        elif user.role != CustomUser.Role.ADMIN:
            raise PermissionDenied("Unauthorized.")

        clean_item_ids = [int(x) for x in selected_item_ids if str(x).isdigit()]
        now = timezone.now()
        with transaction.atomic():
            req_sem = request.data.get('semester')
            semesters_saving = set(CourseBasketItem.objects.filter(
                id__in=clean_item_ids
            ).values_list('course_basket__semester_number', flat=True))
            if req_sem and str(req_sem).isdigit():
                semesters_saving.add(int(req_sem))
            elif enrollment.academic_class:
                cur_sem = getattr(enrollment.academic_class, 'current_semester', None)
                if cur_sem:
                    semesters_saving.add(cur_sem)

            withdraw_qs = StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment=enrollment,
                status='REGISTERED'
            ).filter(
                Q(course_basket_item__course_basket__semester_number__in=semesters_saving) |
                Q(course_basket_item__subject__semester_number__in=semesters_saving)
            ).exclude(course_basket_item_id__in=clean_item_ids)

            withdraw_qs.update(
                status='WITHDRAWN',
                dropped_at=now
            )

            for item_id in clean_item_ids:
                item = CourseBasketItem.objects.filter(id=item_id).first()
                if item:
                    defaults_data = {
                        'status': 'REGISTERED',
                        'dropped_at': None
                    }
                    if hasattr(StudentSubjectEnrollment, 'registered_at'):
                        defaults_data['registered_at'] = now

                    StudentSubjectEnrollment.objects.update_or_create(
                        student_academic_enrollment=enrollment,
                        course_basket_item=item,
                        defaults=defaults_data
                    )

        student_display_name = enrollment.student.user.get_full_name() or enrollment.student.user.username
        return Response({
            "status": "success",
            "message": f"Successfully allocated {len(clean_item_ids)} courses for {student_display_name}."
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='save-complete-registration')
    def save_complete_registration(self, request):
        return self.save_student_registration(request)


class StudentSemesterResultView(APIView):
    """
    GET /api/v1/students/results/<str:student_id>/?semester=X
    Returns live curriculum courses, credits, realistic marks, GPA and provisional outcome.
    """
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, student_id):
        semester_num = request.query_params.get('semester')

        student = None
        target_str = str(student_id or '').strip()
        is_uuid = False
        try:
            import uuid
            uuid.UUID(target_str)
            is_uuid = True
        except (ValueError, TypeError):
            is_uuid = False

        if is_uuid:
            student = StudentMaster.objects.select_related('user', 'department').filter(pk=target_str).first()
        elif target_str.isdigit():
            enr = StudentAcademicEnrollment.objects.filter(pk=int(target_str)).select_related(
                'student__user', 'student__department', 'academic_class'
            ).first()
            if enr:
                student = enr.student

        if not student and target_str:
            student = (
                StudentMaster.objects.select_related('user', 'department').filter(admission_number__iexact=target_str).first()
                or StudentMaster.objects.select_related('user', 'department').filter(register_number__iexact=target_str).first()
            )
        if not student and target_str:
            enr = StudentAcademicEnrollment.objects.filter(roll_number__iexact=target_str).select_related(
                'student__user', 'student__department', 'academic_class'
            ).first()
            if enr:
                student = enr.student

        if not student:
            return Response({"detail": "Student record not found."}, status=status.HTTP_404_NOT_FOUND)

        user = request.user
        role = getattr(user, 'role', None)
        teacher_authorized_subject_ids = None

        if role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL] or getattr(user, 'is_superuser', False):
            pass
        elif role == CustomUser.Role.STUDENT:
            if student.user_id != user.id:
                raise PermissionDenied("Students are only permitted to view their own semester results.")
        elif role == CustomUser.Role.PARENT:
            if not ParentStudentLink.objects.filter(parent__user=user, student=student).exists():
                raise PermissionDenied("Parents can only view semester results for linked students.")
        elif role == CustomUser.Role.HOD:
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False)
            if not managed_ids:
                dept = get_active_hod_department(user, raise_exception=False)
                managed_ids = {dept.id} if dept else set()
            if not managed_ids:
                raise PermissionDenied("Active HOD department could not be resolved.")
            belongs = (
                student.department_id in managed_ids
                or student.enrollments.filter(academic_class__course__department_id__in=managed_ids).exists()
                or StudentSubjectEnrollment.objects.filter(
                    student_academic_enrollment__student=student,
                    status='REGISTERED',
                    course_basket_item__subject__course__department_id__in=managed_ids,
                ).exists()
            )
            if not belongs:
                raise PermissionDenied("This student does not belong to your department.")
        elif role == CustomUser.Role.TEACHER:
            student_class_ids = list(
                StudentAcademicEnrollment.objects.filter(student=student).values_list('academic_class_id', flat=True)
            )
            is_ct = bool(
                student_class_ids and (
                    AcademicClass.objects.filter(
                        id__in=student_class_ids,
                        class_teacher__user=user,
                    ).exists()
                    or ClassTeacherAssignment.objects.filter(
                        academic_class_id__in=student_class_ids,
                        faculty=user,
                    ).exists()
                )
            )
            if not is_ct:
                user_tas = TeacherAssignment.objects.filter(
                    teacher__user=user,
                    is_active=True,
                ).select_related('academic_class', 'course_basket_item', 'subject')
                allowed_sids = set()
                for ta in user_tas:
                    if ta.subject_id and get_assignment_target_students_queryset(ta).filter(student=student).exists():
                        allowed_sids.add(ta.subject_id)
                if not allowed_sids:
                    raise PermissionDenied("You are not authorized to view this student's semester results.")
                teacher_authorized_subject_ids = allowed_sids
        else:
            raise PermissionDenied("You are not authorized to view semester results.")

        enrollment = StudentAcademicEnrollment.objects.filter(
            student=student, status='ENROLLED'
        ).select_related('academic_class__academic_year', 'academic_class__course').first()
        academic_class = enrollment.academic_class if enrollment else None

        sem = int(semester_num) if semester_num else (
            (academic_class.year_number * 2 - 1) if academic_class and academic_class.year_number else 1
        )

        basket_items = []
        if academic_class:
            basket_items = list(CourseBasketItem.objects.filter(
                course_basket__academic_class=academic_class,
                course_basket__semester_number=sem,
                is_active=True
            ).select_related('subject'))

            if not basket_items:
                basket_items = list(CourseBasketItem.objects.filter(
                    course_basket__academic_class__course=academic_class.course,
                    course_basket__semester_number=sem,
                    is_active=True
                ).select_related('subject'))

        if not basket_items and enrollment:
            registered_items = CourseBasketItem.objects.filter(
                registrations__student_academic_enrollment=enrollment,
                registrations__status='REGISTERED',
                course_basket__semester_number=sem,
                is_active=True
            ).select_related('subject').distinct()
            basket_items = list(registered_items)

        if teacher_authorized_subject_ids is not None:
            basket_items = [
                item for item in basket_items
                if item.subject_id in teacher_authorized_subject_ids
            ]

        courses_data = []
        total_weighted_points = 0
        total_credits = 0
        total_marks = 0
        passed_count = 0

        MarkModel = get_grading_mark_model()

        for item in basket_items:
            sub = item.subject
            if not sub:
                continue

            credits = getattr(sub, 'credits', 4) or 4

            subj_enroll = None
            if enrollment:
                subj_enroll = StudentSubjectEnrollment.objects.filter(
                    student_academic_enrollment=enrollment,
                    course_basket_item=item
                ).first()

            internal = None
            total = None

            if subj_enroll:
                internal = getattr(subj_enroll, 'internal_marks', None)
                total = getattr(subj_enroll, 'total_marks', None)

            if (internal is None or total is None) and MarkModel and enrollment:
                try:
                    m_rec = MarkModel.objects.filter(
                        enrollment=enrollment,
                        assessment__assignment__subject=sub
                    ).first()
                    if m_rec:
                        internal = getattr(m_rec, 'marks_obtained', getattr(m_rec, 'marks', None))
                except Exception:
                    pass

            if total is not None:
                total = int(total)
                internal = int(internal) if internal is not None else None
                marks_obtained = total
                status_eval = "EVALUATED"

                if total >= 85:
                    grade_point = 9
                    grade_str = "A+ / 9"
                elif total >= 75:
                    grade_point = 8
                    grade_str = "A / 8"
                elif total >= 60:
                    grade_point = 7
                    grade_str = "B+ / 7"
                elif total >= 50:
                    grade_point = 6
                    grade_str = "B / 6"
                else:
                    grade_point = 5
                    grade_str = "C / 5"

                result_str = "Pass" if total >= 40 else "Fail"
                if result_str == "Pass":
                    passed_count += 1

                total_weighted_points += (credits * grade_point)
                total_credits += credits
                total_marks += total
            else:
                internal = int(internal) if internal is not None else None
                marks_obtained = None
                status_eval = "PENDING_EVALUATION"
                grade_str = "—"
                result_str = "Pending"

            courses_data.append({
                "name": sub.name,
                "code": sub.code,
                "credits": credits,
                "internal": internal if internal is not None else "—",
                "total": total if total is not None else "—",
                "marks_obtained": marks_obtained,
                "status": status_eval,
                "gradePoint": grade_str,
                "result": result_str
            })

        max_marks = len(courses_data) * 100
        percentage = round((total_marks / max_marks) * 100, 2) if max_marks > 0 else 0.0
        gpa = round(total_weighted_points / total_credits, 2) if total_credits > 0 else 0.0

        acad_year_str = "2026–27"
        if academic_class and academic_class.academic_year:
            acad_year_str = getattr(academic_class.academic_year, 'name', str(academic_class.academic_year))

        return Response({
            "student_id": student.admission_number or str(student.id),
            "student_name": student.user.get_full_name() or student.user.username,
            "semester": sem,
            "academic_year": acad_year_str,
            "courses": courses_data,
            "summary": {
                "total_credits": total_credits,
                "total_marks": total_marks,
                "max_marks": max_marks,
                "percentage": percentage,
                "total_weighted_points": total_weighted_points,
                "gpa": gpa,
                "courses_passed": passed_count,
                "total_courses": len(courses_data),
                "overall_outcome": "Pass" if (passed_count == len(courses_data) and len(courses_data) > 0) else "Pending"
            }
        }, status=status.HTTP_200_OK)


class StudentDisciplinaryView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        user = request.user
        class_id = request.query_params.get('academic_class') or request.query_params.get('class_id')
        category = request.query_params.get('category')
        severity = request.query_params.get('severity')
        status_param = request.query_params.get('status')
        search = request.query_params.get('search', '').strip().lower()

        fines_qs = StudentFine.objects.select_related(
            'enrollment__student__user',
            'enrollment__academic_class__academic_year',
            'enrollment__academic_class__course__department',
            'issued_by'
        ).order_by('-date', '-created_at')

        if user.role == CustomUser.Role.STUDENT:
            fines_qs = fines_qs.filter(enrollment__student__user=user)
        elif user.role == CustomUser.Role.TEACHER:
            teacher_profile = getattr(user, 'teacher_profile', None)
            if not teacher_profile:
                return Response({"total_records": 0, "open_count": 0, "in_review_count": 0, "resolved_count": 0, "records": []}, status=status.HTTP_200_OK)
            from faculty.models import ClassTeacherAssignment
            ct_classes = list(ClassTeacherAssignment.objects.filter(faculty=user).values_list('academic_class_id', flat=True))
            if teacher_profile.primary_classes.exists():
                ct_classes.extend(teacher_profile.primary_classes.values_list('id', flat=True))
            if class_id:
                try:
                    c_id = int(class_id)
                except (ValueError, TypeError):
                    c_id = -1
                if c_id not in ct_classes:
                    raise PermissionDenied("You can only view disciplinary records for your assigned class cohort.")
                fines_qs = fines_qs.filter(enrollment__academic_class_id=c_id)
            else:
                fines_qs = fines_qs.filter(enrollment__academic_class_id__in=ct_classes)
        elif user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            if class_id:
                target_class = AcademicClass.objects.filter(id=class_id, course__department=dept).first()
                if not target_class:
                    raise PermissionDenied("Class does not belong to your department.")
                fines_qs = fines_qs.filter(enrollment__academic_class_id=class_id)
            else:
                fines_qs = fines_qs.filter(enrollment__academic_class__course__department=dept)
        elif user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            from academics.models import Department
            from accounts.principal_portal_helpers import (
                normalize_academic_level_param,
                resolve_department_academic_level,
            )
            from common.utils import resolve_principal_scoped_department
            raw_lvl = request.query_params.get('academic_level') or request.query_params.get('level')
            level_param = normalize_academic_level_param(raw_lvl, allow_all=True) if raw_lvl else 'ALL'
            if level_param == '__INVALID__':
                return Response({"detail": "academic_level must be 'UG', 'PG', or 'ALL'."}, status=status.HTTP_400_BAD_REQUEST)

            scoped_d = resolve_principal_scoped_department(user, request=request) if user.role == CustomUser.Role.PRINCIPAL else None
            req_dept = request.query_params.get('department_id') or request.query_params.get('department')
            eff_dept_id = int(req_dept) if (req_dept and str(req_dept).isdigit()) else (scoped_d.id if scoped_d else None)
            if eff_dept_id:
                fines_qs = fines_qs.filter(
                    Q(enrollment__academic_class__course__department_id=eff_dept_id)
                    | Q(enrollment__student__department_id=eff_dept_id)
                )
            if class_id and str(class_id).isdigit():
                fines_qs = fines_qs.filter(enrollment__academic_class_id=int(class_id))
            if level_param in ('UG', 'PG'):
                matched_dept_ids = [
                    d.id for d in Department.objects.filter(is_active=True)
                    if resolve_department_academic_level(d) == level_param
                ]
                fines_qs = fines_qs.filter(
                    Q(enrollment__academic_class__academic_level=level_param)
                    | Q(enrollment__academic_class__course__department_id__in=matched_dept_ids)
                    | Q(enrollment__student__department_id__in=matched_dept_ids)
                )
        else:
            raise PermissionDenied("Unauthorized.")

        records = []
        for f in fines_qs:
            enr = f.enrollment
            st = enr.student if enr else None
            s_user = st.user if st else None
            student_name = s_user.get_full_name() or s_user.username if s_user else "Student"
            student_id = (st.admission_number if st else (enr.roll_number if enr else "")) or "N/A"
            ac = enr.academic_class if enr else None
            c_name = str(ac) if ac else "Academic Class"
            b_name = getattr(getattr(ac, 'academic_year', None), 'name', 'Active Batch') if ac else "Active Batch"
            enr_semester = getattr(ac, 'current_semester', None) if ac else None
            
            is_resolved = (f.status in [StudentFine.PaymentStatus.PAID, StudentFine.PaymentStatus.WAIVED])
            display_status = "Resolved" if is_resolved else "Open"
            rec_num = f.receipt_number or (f"REC-{f.id:04d}" if isinstance(f.id, int) else f"REC-{str(f.id)[:6].upper()}")
            rec_id = f"DR26{f.id:04d}" if isinstance(f.id, int) else f"DR26{str(f.id)[:6].upper()}"

            records.append({
                "id": str(f.id),
                "record_id": rec_id,
                "student_id": str(st.id) if st else str(f.id),
                "enrollment_id": str(enr.id) if enr else "",
                "name": student_name,
                "studentId": student_id,
                "class_name": c_name,
                "batch_name": b_name,
                "semester": enr_semester,
                "date": f.date.strftime("%d %b %Y") if f.date else "Recent",
                "incident_date": f.date.strftime("%d %B %Y") if f.date else "Recent",
                "category": f.fine_type or "Disciplinary",
                "severity": "Moderate" if float(f.amount) >= 200 else "Low",
                "status": display_status,
                "reported_by": (f.issued_by.get_full_name() or f.issued_by.username) if f.issued_by else "Department Faculty",
                "case_advisor": "Class Teacher / Advisor",
                "description": f.reason or f"Disciplinary fine of ₹{f.amount} issued for {f.fine_type}.",
                "resolution_notes": f"Payment status: {f.status}. Receipt: {rec_num}" if is_resolved else f"Outstanding fine amount: ₹{f.amount}. Due immediately.",
                "closed_date": f.paid_at.strftime("%d %B %Y") if f.paid_at else None,
                "followup_badge": "Follow-up complete - Fine settled" if is_resolved else "Action required - Fine payment pending"
            })

        if category and category != 'ALL':
            records = [r for r in records if r['category'].lower() == category.lower()]
        if severity and severity != 'ALL':
            records = [r for r in records if r['severity'].lower() == severity.lower()]
        if status_param and status_param != 'ALL':
            records = [r for r in records if r['status'].lower() == status_param.lower()]
        if search:
            records = [r for r in records if search in r['name'].lower() or search in r['studentId'].lower() or search in r['record_id'].lower()]

        open_count = sum(1 for r in records if r['status'] == 'Open')
        in_review_count = sum(1 for r in records if r['status'] == 'In review')
        resolved_count = sum(1 for r in records if r['status'] == 'Resolved')

        student_obj = None
        if user.role == CustomUser.Role.STUDENT:
            student_obj = StudentMaster.objects.filter(user=user).select_related('user').first()

        outstanding_fines = 0.0
        for f in fines_qs:
            if f.status == StudentFine.PaymentStatus.UNPAID:
                try:
                    outstanding_fines += float(f.amount)
                except (TypeError, ValueError):
                    pass

        sem_set = sorted(set(r.get('semester') for r in records if r.get('semester') is not None))
        semester_tabs = [{'semester': s, 'label': f'Semester {s}'} for s in sem_set]

        return Response({
            'student': {
                'name': (student_obj.user.get_full_name() or student_obj.user.username) if student_obj else (user.get_full_name() or user.username),
                'admission_number': student_obj.admission_number if student_obj else '',
            } if user.role == CustomUser.Role.STUDENT else None,
            'summary': {
                'open_cases': open_count,
                'resolved_cases': resolved_count,
                'outstanding_fines': outstanding_fines,
                'status_label': 'Clear' if open_count == 0 and outstanding_fines == 0 else 'Action Required',
            },
            'semester_tabs': semester_tabs,
            "total_records": len(records),
            "open_count": open_count,
            "in_review_count": in_review_count,
            "resolved_count": resolved_count,
            "records": records
        }, status=status.HTTP_200_OK)

    def post(self, request):
        user = request.user
        role = getattr(user, 'role', '')
        if role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot record disciplinary incidents.")
        if role not in [CustomUser.Role.TEACHER, CustomUser.Role.HOD, CustomUser.Role.ADMIN]:
            raise PermissionDenied("Only faculty, HOD, or administrators can record disciplinary incidents.")

        student_ref = request.data.get('student') or request.data.get('student_id')
        class_id = request.data.get('academic_class') or request.data.get('academic_class_id')
        fine_type = str(
            request.data.get('category') or request.data.get('incident_type') or request.data.get('fine_type') or 'Disciplinary'
        ).strip()
        description = str(request.data.get('description') or request.data.get('reason') or '').strip()
        action_taken = str(request.data.get('resolution_notes') or request.data.get('action_taken') or '').strip()
        status_raw = str(request.data.get('status') or 'Open').strip().lower()
        date_raw = request.data.get('incident_date') or request.data.get('date')

        if not student_ref or not description:
            return Response({"detail": "Student and description are required."}, status=status.HTTP_400_BAD_REQUEST)

        enroll_qs = StudentAcademicEnrollment.objects.filter(
            Q(student_id=student_ref) | Q(id=student_ref) if str(student_ref).isdigit() else Q(student_id=student_ref)
        ).select_related('student__user', 'academic_class__course__department')
        if class_id:
            enroll_qs = enroll_qs.filter(academic_class_id=class_id)
        enrollment = enroll_qs.filter(status__in=['ENROLLED', 'ACTIVE']).first() or enroll_qs.first()
        if not enrollment:
            return Response({"detail": "Student enrollment not found."}, status=status.HTTP_404_NOT_FOUND)

        if role == CustomUser.Role.TEACHER:
            from faculty.models import ClassTeacherAssignment
            tp = getattr(user, 'teacher_profile', None)
            is_ct = ClassTeacherAssignment.objects.filter(academic_class=enrollment.academic_class, faculty=user).exists() or (
                tp and enrollment.academic_class.class_teacher_id == tp.id
            )
            if not is_ct:
                raise PermissionDenied("You can only record disciplinary incidents for your assigned class.")
        elif role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            if enrollment.academic_class.course.department_id != dept.id:
                raise PermissionDenied("Student does not belong to your department.")

        reason_text = f"{description} ({action_taken})" if action_taken else description
        pay_status = StudentFine.PaymentStatus.PAID if status_raw in ('resolved', 'paid') else (
            StudentFine.PaymentStatus.WAIVED if status_raw == 'waived' else StudentFine.PaymentStatus.UNPAID
        )
        inc_date = timezone.localdate()
        if date_raw:
            try:
                from datetime import date as dt_date
                inc_date = dt_date.fromisoformat(str(date_raw)[:10])
            except ValueError:
                pass

        fine_obj = StudentFine.objects.create(
            enrollment=enrollment,
            fine_type=fine_type[:50],
            reason=reason_text,
            amount=Decimal(str(request.data.get('amount') or 0)),
            date=inc_date,
            status=pay_status,
            issued_by=user,
            paid_at=timezone.now() if pay_status in (StudentFine.PaymentStatus.PAID, StudentFine.PaymentStatus.WAIVED) else None,
        )
        return Response({
            "message": "Disciplinary incident recorded successfully.",
            "id": str(fine_obj.id),
            "status": "Resolved" if pay_status in (StudentFine.PaymentStatus.PAID, StudentFine.PaymentStatus.WAIVED) else "Open",
        }, status=status.HTTP_201_CREATED)

    def patch(self, request, pk=None):
        if not pk:
            return Response({"detail": "Record ID is required."}, status=status.HTTP_400_BAD_REQUEST)
        user = request.user
        role = getattr(user, 'role', '')
        if role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot modify disciplinary records.")
        if role not in [CustomUser.Role.TEACHER, CustomUser.Role.HOD, CustomUser.Role.ADMIN]:
            raise PermissionDenied("Unauthorized to modify disciplinary records.")

        fine_obj = StudentFine.objects.select_related('enrollment__academic_class__course__department').filter(pk=pk).first()
        if not fine_obj:
            return Response({"detail": "Disciplinary record not found."}, status=status.HTTP_404_NOT_FOUND)

        if role == CustomUser.Role.TEACHER:
            from faculty.models import ClassTeacherAssignment
            tp = getattr(user, 'teacher_profile', None)
            is_ct = ClassTeacherAssignment.objects.filter(academic_class=fine_obj.enrollment.academic_class, faculty=user).exists() or (
                tp and fine_obj.enrollment.academic_class.class_teacher_id == tp.id
            )
            if not is_ct:
                raise PermissionDenied("You can only modify records for your assigned class.")
        elif role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            if fine_obj.enrollment.academic_class.course.department_id != dept.id:
                raise PermissionDenied("Record belongs to another department.")

        status_raw = str(request.data.get('status') or '').strip().lower()
        if status_raw in ('resolved', 'paid'):
            fine_obj.status = StudentFine.PaymentStatus.PAID
            fine_obj.paid_at = timezone.now()
        elif status_raw == 'waived':
            fine_obj.status = StudentFine.PaymentStatus.WAIVED
            fine_obj.paid_at = timezone.now()
        elif status_raw in ('open', 'unpaid'):
            fine_obj.status = StudentFine.PaymentStatus.UNPAID
            fine_obj.paid_at = None

        notes = request.data.get('resolution_notes')
        if notes is not None and str(notes).strip():
            fine_obj.reason = str(notes).strip()
        fine_obj.save()
        return Response({"message": "Disciplinary record updated.", "id": str(fine_obj.id)}, status=status.HTTP_200_OK)