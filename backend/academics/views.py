import re
from datetime import timedelta
from django.db.models import Count, Q
from django.db.models.deletion import ProtectedError
from django.db import transaction
from django.apps import apps
from django.shortcuts import get_object_or_404
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import viewsets, status, permissions
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError as DRFValidationError
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.filters import SearchFilter
from rest_framework import serializers as drf_serializers
from django_filters.rest_framework import DjangoFilterBackend

from common.utils import get_active_hod_department
from common.permissions import IsAdminOrReadOnly
from accounts.models import CustomUser

from .models import (
    Department,
    Course,
    AcademicYear,
    Semester,
    Subject,
    AcademicClass,
    CourseBasket,
    CourseBasketItem,
)
from .serializers import (
    DepartmentSerializer,
    CourseSerializer,
    AcademicYearSerializer,
    SemesterSerializer,
    SubjectSerializer,
    AcademicClassSerializer,
    CourseBasketSerializer,
    CourseBasketItemSerializer,
    BulkSubjectAllocationSerializer,
    ManualSubjectCreationSerializer,
    parse_year_of_study,
    parse_semester_number,
)


def get_safe_hod_department(user):
    dept = None
    try:
        dept = get_active_hod_department(user, raise_exception=False)
    except Exception:
        dept = None

    if not dept and user and user.is_authenticated:
        if hasattr(user, 'headed_departments') and user.headed_departments.exists():
            dept = user.headed_departments.first()
        elif hasattr(user, 'department') and user.department:
            dept = user.department
        elif hasattr(user, 'teacher_profile') and getattr(user.teacher_profile, 'department', None):
            dept = user.teacher_profile.department
        elif (
            getattr(user, 'role', '') in [
                getattr(getattr(CustomUser, 'Role', None), 'ADMIN', 'ADMIN'),
                getattr(getattr(CustomUser, 'Role', None), 'PRINCIPAL', 'PRINCIPAL'),
                'ADMIN',
                'PRINCIPAL',
            ]
            or user.is_superuser
        ):
            dept = Department.objects.filter(is_active=True).first()
    return dept


def get_teacher_display_name(teacher):
    if not teacher:
        return "Unknown Faculty"
    user_obj = getattr(teacher, 'user', teacher)
    if hasattr(user_obj, 'get_full_name') and user_obj.get_full_name():
        return user_obj.get_full_name().strip()
    return getattr(user_obj, 'username', str(user_obj))


class IsHODOrAdminUser(permissions.BasePermission):
    def has_permission(self, request, view):
        if not (request.user and request.user.is_authenticated):
            return False
        user_role = getattr(request.user, 'role', '')
        allowed_roles = [
            getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD'),
            getattr(getattr(CustomUser, 'Role', None), 'ADMIN', 'ADMIN'),
            getattr(getattr(CustomUser, 'Role', None), 'PRINCIPAL', 'PRINCIPAL'),
            'HOD',
            'ADMIN',
            'PRINCIPAL',
        ]
        return user_role in allowed_roles or request.user.is_superuser or request.user.is_staff


class IsAdminOrPrincipalOrReadOnly(permissions.BasePermission):
    def has_permission(self, request, view):
        if request.method in permissions.SAFE_METHODS:
            return True
        if not (request.user and request.user.is_authenticated):
            return False
        user_role = getattr(request.user, 'role', '')
        allowed_roles = [
            getattr(getattr(CustomUser, 'Role', None), 'ADMIN', 'ADMIN'),
            getattr(getattr(CustomUser, 'Role', None), 'PRINCIPAL', 'PRINCIPAL'),
            'ADMIN',
            'PRINCIPAL',
        ]
        return user_role in allowed_roles or request.user.is_superuser or request.user.is_staff


class IsAdminOrPrincipalOrHODOrReadOnly(permissions.BasePermission):
    def has_permission(self, request, view):
        if request.method in permissions.SAFE_METHODS:
            return True
        if not (request.user and request.user.is_authenticated):
            return False
        user_role = getattr(request.user, 'role', '')
        allowed_roles = [
            getattr(getattr(CustomUser, 'Role', None), 'ADMIN', 'ADMIN'),
            getattr(getattr(CustomUser, 'Role', None), 'PRINCIPAL', 'PRINCIPAL'),
            getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD'),
            'ADMIN',
            'PRINCIPAL',
            'HOD',
        ]
        return user_role in allowed_roles or request.user.is_superuser or request.user.is_staff


class DepartmentViewSet(viewsets.ModelViewSet):
    queryset = Department.objects.all().order_by('name')
    serializer_class = DepartmentSerializer
    permission_classes = [IsAdminOrPrincipalOrReadOnly]
    filterset_fields = ['is_active']
    search_fields = ['name', 'code']

    def perform_create(self, serializer):
        serializer.save(is_active=True)

    def destroy(self, request, *args, **kwargs):
        try:
            return super().destroy(request, *args, **kwargs)
        except ProtectedError:
            return Response(
                {"error": "Cannot delete department: active courses are linked to it."},
                status=status.HTTP_400_BAD_REQUEST
            )


class CourseViewSet(viewsets.ModelViewSet):
    queryset = Course.objects.select_related('department').all()
    serializer_class = CourseSerializer
    permission_classes = [IsAdminOrReadOnly]
    filterset_fields = ['department', 'is_active']
    search_fields = ['name', 'code']


class AcademicYearViewSet(viewsets.ModelViewSet):
    queryset = AcademicYear.objects.all().order_by('-start_date')
    serializer_class = AcademicYearSerializer
    permission_classes = [IsAdminOrPrincipalOrHODOrReadOnly]
    filterset_fields = ['is_current']
    search_fields = ['name']


class SemesterViewSet(viewsets.ModelViewSet):
    queryset = Semester.objects.select_related('course').all()
    serializer_class = SemesterSerializer
    permission_classes = [IsAdminOrReadOnly]
    filterset_fields = ['course', 'semester_number', 'is_active']


class SubjectViewSet(viewsets.ModelViewSet):
    queryset = Subject.objects.select_related('course', 'course__department').all()
    serializer_class = SubjectSerializer
    permission_classes = [IsAdminOrReadOnly]
    filter_backends = [DjangoFilterBackend, SearchFilter]
    filterset_fields = ['course', 'semester_number', 'subject_type', 'is_active']
    search_fields = ['name', 'code']


class AcademicClassViewSet(viewsets.ModelViewSet):
    serializer_class = AcademicClassSerializer
    permission_classes = [IsAdminOrPrincipalOrHODOrReadOnly]
    filter_backends = [DjangoFilterBackend, SearchFilter]
    filterset_fields = ['academic_year', 'course', 'year_number', 'is_active']
    search_fields = ['course__name', 'course__code']

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return AcademicClass.objects.none()

        qs = AcademicClass.objects.select_related('course', 'academic_year')
        user_role = getattr(user, 'role', '')

        if user_role == getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD') or user_role == 'HOD':
            dept = get_safe_hod_department(user)
            if dept:
                if hasattr(AcademicClass, 'department'):
                    return qs.filter(department=dept, is_active=True)
                return qs.filter(course__department=dept, is_active=True)

        if user_role in ['ADMIN', 'PRINCIPAL'] or user.is_superuser:
            dept_id = self.request.query_params.get('department')
            if dept_id:
                if hasattr(AcademicClass, 'department'):
                    qs = qs.filter(department_id=dept_id)
                else:
                    qs = qs.filter(course__department_id=dept_id)
            return qs

        if user_role == getattr(getattr(CustomUser, 'Role', None), 'TEACHER', 'TEACHER') or user_role == 'TEACHER':
            teacher_profile = getattr(user, 'teacher_profile', None)
            if not teacher_profile:
                return AcademicClass.objects.none()
            taught_ids = teacher_profile.subject_assignments.filter(
                is_active=True
            ).values_list('academic_class_id', flat=True)
            primary_ids = teacher_profile.primary_classes.values_list('id', flat=True)
            return qs.filter(id__in=set(taught_ids) | set(primary_ids), is_active=True).distinct()

        if user_role == getattr(getattr(CustomUser, 'Role', None), 'STUDENT', 'STUDENT') or user_role == 'STUDENT':
            return qs.filter(
                enrollments__student__user=user,
                enrollments__status='ENROLLED',
                is_active=True
            ).distinct()

        return AcademicClass.objects.none()

    def perform_create(self, serializer):
        user = self.request.user
        user_role = getattr(user, 'role', '')
        if user_role == getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD') or user_role == 'HOD':
            dept = get_safe_hod_department(user)
            course = serializer.validated_data.get('course')
            if dept and course and hasattr(course, 'department') and course.department != dept:
                raise PermissionDenied(
                    "You cannot create classes for courses outside your assigned department."
                )
            if dept and hasattr(AcademicClass, 'department'):
                serializer.save(department=dept)
                return
        serializer.save()


class CourseBasketViewSet(viewsets.ModelViewSet):
    serializer_class = CourseBasketSerializer
    permission_classes = [IsAuthenticated]
    filter_backends = [DjangoFilterBackend, SearchFilter]
    filterset_fields = ['academic_class', 'semester_number', 'is_active']
    search_fields = ['name', 'academic_class__course__name']

    def _get_teacher_assignment_model(self):
        for app_label in ['faculty', 'teachers', 'academics']:
            try:
                model = apps.get_model(app_label, 'TeacherAssignment')
                if model:
                    return model
            except LookupError:
                continue
        return None

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return CourseBasket.objects.none()

        qs = CourseBasket.objects.select_related(
            'academic_class__course__department',
            'academic_class__academic_year'
        ).annotate(
            items_count=Count('items', filter=Q(items__is_active=True))
        ).order_by('academic_class__year_number', 'semester_number', 'name')

        user_role = getattr(user, 'role', '')
        if user_role == getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD') or user_role == 'HOD':
            dept = get_safe_hod_department(user)
            if dept:
                qs = qs.filter(academic_class__course__department=dept)

        year_param = self.request.query_params.get('year_of_study') or self.request.query_params.get('year_number')
        if year_param:
            try:
                qs = qs.filter(academic_class__year_number=parse_year_of_study(year_param))
            except Exception:
                pass

        sem_param = self.request.query_params.get('semester') or self.request.query_params.get('semester_number')
        if sem_param:
            try:
                qs = qs.filter(semester_number=parse_semester_number(sem_param))
            except Exception:
                pass

        batch_param = self.request.query_params.get('admission_batch') or self.request.query_params.get('academic_year')
        if batch_param:
            clean_b = batch_param.strip().replace('–', '-').replace('—', '-')
            qs = qs.filter(
                Q(academic_class__academic_year__name__iexact=batch_param.strip()) |
                Q(academic_class__academic_year__name__iexact=clean_b)
            )

        scheme_param = self.request.query_params.get('curriculum_scheme') or self.request.query_params.get('scheme')
        if scheme_param:
            qs = qs.filter(name__icontains=scheme_param.strip())

        return qs

    def get_permissions(self):
        if self.action in ['create', 'update', 'partial_update', 'destroy', 'manual_create_subject']:
            return [IsAuthenticated(), IsHODOrAdminUser()]
        return [IsAuthenticated()]

    def _validate_destination_class(self, academic_class):
        user = self.request.user
        user_role = getattr(user, 'role', '')
        if user_role == getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD') or user_role == 'HOD':
            dept = get_safe_hod_department(user)
            class_dept = getattr(academic_class.course, 'department', None) if academic_class else None
            if dept and academic_class and class_dept and class_dept != dept:
                raise PermissionDenied(
                    "You cannot bind or reassign a course basket to an academic class outside your authorized department."
                )

    def perform_create(self, serializer):
        academic_class = serializer.validated_data.get('academic_class')
        self._validate_destination_class(academic_class)
        serializer.save()

    def perform_update(self, serializer):
        target_class = serializer.validated_data.get('academic_class')
        if target_class is not None:
            self._validate_destination_class(target_class)
        serializer.save()

    def perform_destroy(self, instance):
        user = self.request.user
        user_role = getattr(user, 'role', '')
        if user_role == getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD') or user_role == 'HOD':
            dept = get_safe_hod_department(user)
            if (
                dept
                and instance.academic_class
                and hasattr(instance.academic_class, 'course')
                and getattr(instance.academic_class.course, 'department_id', None) != dept.id
            ):
                raise PermissionDenied(
                    "You cannot delete course baskets belonging to another department."
                )

        # Cascading deletion to resolve ProtectedError
        with transaction.atomic():
            items = instance.items.all()
            
            # 1. Clean TimetableSlot dependencies
            try:
                TimetableSlot = apps.get_model('timetable', 'TimetableSlot')
                if TimetableSlot:
                    TimetableSlot.objects.filter(course_basket_item__in=items).delete()
            except LookupError:
                pass

            # 2. Clean TeacherAssignment dependencies
            TeacherAssignment = self._get_teacher_assignment_model()
            if TeacherAssignment:
                TeacherAssignment.objects.filter(course_basket_item__in=items).delete()

            # 3. Clean StudentSubjectEnrollment dependencies
            try:
                StudentEnrollment = apps.get_model('students', 'StudentSubjectEnrollment')
                if StudentEnrollment:
                    StudentEnrollment.objects.filter(course_basket_item__in=items).delete()
            except LookupError:
                pass

            # 4. Clean CourseBasketItem records
            items.delete()

            # 5. Delete the CourseBasket instance
            instance.delete()

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        basket_id = instance.id
        sem_num = instance.semester_number
        self.perform_destroy(instance)
        return Response(
            {"detail": f"Semester {sem_num} basket (ID: {basket_id}) deleted successfully."},
            status=status.HTTP_200_OK
        )

    @action(detail=False, methods=['get'], url_path='saved-structure')
    def saved_structure(self, request):
        user = request.user
        dept = get_safe_hod_department(user)

        qs = CourseBasket.objects.filter(is_active=True).select_related('academic_class__academic_year')
        if dept:
            qs = qs.filter(academic_class__course__department=dept)

        batches = sorted(list({b.academic_class.academic_year.name for b in qs if b.academic_class and b.academic_class.academic_year}))
        years = sorted(list({b.academic_class.year_number for b in qs if b.academic_class}))
        semesters = sorted(list({b.semester_number for b in qs}))

        schemes = set()
        for b in qs:
            if hasattr(b, 'curriculum_scheme') and b.curriculum_scheme:
                schemes.add(b.curriculum_scheme)
            elif ' - ' in b.name:
                schemes.add(b.name.split(' - ')[-1].strip())

        dept_data = {"id": dept.id, "name": dept.name, "code": dept.code} if dept else {"id": None, "name": "Department", "code": "DEPT"}

        return Response({
            "department": dept_data,
            "admission_batches": batches,
            "years_of_study": years,
            "semesters": semesters,
            "curriculum_schemes": sorted(list(schemes))
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='by-context')
    def by_context(self, request):
        user = request.user
        dept = get_safe_hod_department(user)

        class_id = request.query_params.get('academic_class') or request.query_params.get('academic_class_id')
        batch_name = request.query_params.get('admission_batch') or request.query_params.get('academic_year')
        year_param = request.query_params.get('year_of_study')
        semester_param = request.query_params.get('semester')
        scheme_param = request.query_params.get('scheme') or request.query_params.get('curriculum_scheme')

        qs = CourseBasket.objects.filter(is_active=True).select_related(
            'academic_class__course__department',
            'academic_class__academic_year'
        )
        if dept:
            qs = qs.filter(academic_class__course__department=dept)

        if class_id:
            qs = qs.filter(academic_class_id=class_id)

        if semester_param:
            try:
                sem_val = parse_semester_number(semester_param)
                qs = qs.filter(semester_number=sem_val)
            except Exception:
                return Response({"items": [], "subjects": [], "has_existing_allocation": False}, status=status.HTTP_200_OK)

        if batch_name:
            clean_b = str(batch_name).strip().replace('–', '-').replace('—', '-')
            parts = clean_b.split('-')
            variants = {str(batch_name).strip(), clean_b}
            if len(parts) == 2:
                y1, y2 = parts[0].strip(), parts[1].strip()
                if len(y2) == 4 and y2.startswith(y1[:2]):
                    variants.add(f"{y1}-{y2[2:]}")
                    variants.add(f"{y1}–{y2[2:]}")
                elif len(y2) == 2 and len(y1) == 4:
                    variants.add(f"{y1}-{y1[:2]}{y2}")
                    variants.add(f"{y1}–{y1[:2]}{y2}")

            q_batch = Q()
            for v in variants:
                q_batch |= Q(academic_class__academic_year__name__iexact=v)
            qs = qs.filter(q_batch)

        if scheme_param:
            scheme_clean = str(scheme_param).strip()
            if hasattr(CourseBasket, 'curriculum_scheme'):
                qs = qs.filter(Q(curriculum_scheme__iexact=scheme_clean) | Q(name__icontains=scheme_clean))
            else:
                qs = qs.filter(name__icontains=scheme_clean)

        basket = qs.first()
        if not basket:
            return Response(
                {"detail": "No basket configured for this context.", "items": [], "subjects": [], "has_existing_allocation": False},
                status=status.HTTP_200_OK
            )

        serializer = self.get_serializer(basket)
        data = serializer.data

        TeacherAssignment = self._get_teacher_assignment_model()
        assignment_map = {}
        if TeacherAssignment and basket.academic_class_id:
            existing_ta = TeacherAssignment.objects.filter(
                academic_class_id=basket.academic_class_id,
                course_basket_item__course_basket=basket,
                is_active=True
            ).select_related('teacher')
            for ea in existing_ta:
                assignment_map[ea.course_basket_item_id] = ea

        items_qs = CourseBasketItem.objects.filter(
            course_basket=basket,
            is_active=True
        ).select_related('subject', 'course_basket__academic_class__academic_year')

        all_items = []
        allocated_items = []
        unallocated_items = []

        for it in items_qs:
            assigned = assignment_map.get(it.id)
            item_data = {
                "id": it.id,
                "basket_item_id": it.id,
                "subject_id": it.subject.id if it.subject else None,
                "code": it.subject.code if it.subject else getattr(it, 'code', ''),
                "name": it.subject.name if it.subject else getattr(it, 'name', ''),
                "subject_type": it.paper_type or getattr(it.subject, 'subject_type', 'Core'),
                "paper_type": it.paper_type or "Core",
                "credits": it.subject.credits if it.subject else 4,
                "hours_per_week": it.subject.credits if it.subject else 4,
                "year_of_study": basket.academic_class.year_number if basket.academic_class else 1,
                "semester_number": basket.semester_number,
                "admission_batch": basket.academic_class.academic_year.name if (basket.academic_class and basket.academic_class.academic_year) else "",
                "is_allocated": assigned is not None,
                "assignment_id": assigned.id if assigned else None,
                "assigned_teacher_id": assigned.teacher_id if assigned else None,
                "assigned_teacher_name": get_teacher_display_name(assigned.teacher) if assigned else None,
            }
            all_items.append(item_data)
            if assigned is not None:
                allocated_items.append(item_data)
            else:
                unallocated_items.append(item_data)

        data['subjects'] = all_items
        data['items'] = all_items
        data['allocated_subjects'] = allocated_items
        data['unallocated_subjects'] = unallocated_items
        data['academic_class_id'] = basket.academic_class_id
        data['semester_number'] = basket.semester_number
        data['year_of_study'] = basket.academic_class.year_number if basket.academic_class else 1
        data['admission_batch'] = basket.academic_class.academic_year.name if (basket.academic_class and basket.academic_class.academic_year) else ""
        data['curriculum_scheme'] = serializer.data.get('curriculum_scheme', '2024 scheme')

        data['total_basket_subjects'] = len(all_items)
        data['allocated_count'] = len(allocated_items)
        data['unallocated_count'] = len(unallocated_items)
        data['has_existing_allocation'] = len(allocated_items) > 0

        return Response(data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='reset-allocation')
    def reset_allocation(self, request):
        academic_class_id = request.data.get('academic_class_id')
        semester_number = request.data.get('semester_number')

        TeacherAssignment = self._get_teacher_assignment_model()
        if not TeacherAssignment:
            return Response({"detail": "TeacherAssignment model not found."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        qs = TeacherAssignment.objects.filter(
            academic_class_id=academic_class_id,
            is_active=True
        )
        if semester_number:
            qs = qs.filter(course_basket_item__course_basket__semester_number=semester_number)

        count = qs.count()
        qs.update(is_active=False)

        return Response({
            "detail": f"Successfully reset {count} assignments for this cohort.",
            "reset_count": count
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='remove-assignment')
    def remove_assignment(self, request):
        assignment_id = request.data.get('assignment_id')
        basket_item_id = request.data.get('course_basket_item_id')

        TeacherAssignment = self._get_teacher_assignment_model()
        if not TeacherAssignment:
            return Response({"detail": "TeacherAssignment model not found."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        qs = TeacherAssignment.objects.filter(is_active=True)
        if assignment_id:
            qs = qs.filter(id=assignment_id)
        elif basket_item_id:
            qs = qs.filter(course_basket_item_id=basket_item_id)
        else:
            return Response({"detail": "assignment_id or course_basket_item_id is required."}, status=status.HTTP_400_BAD_REQUEST)

        assignment = qs.first()
        if assignment:
            assignment.is_active = False
            assignment.save(update_fields=['is_active'])
            return Response({"detail": "Assignment successfully removed."}, status=status.HTTP_200_OK)

        return Response({"detail": "Assignment not found."}, status=status.HTTP_404_NOT_FOUND)

    @action(detail=False, methods=['post'], url_path='manual-create-subject')
    def manual_create_subject(self, request):
        serializer = ManualSubjectCreationSerializer(data=request.data, context={'request': request})
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        try:
            result = serializer.save()
            if isinstance(result, CourseBasket):
                return Response(
                    CourseBasketSerializer(result).data,
                    status=status.HTTP_201_CREATED
                )
            return Response(
                CourseBasketItemSerializer(result).data,
                status=status.HTTP_201_CREATED
            )
        except (drf_serializers.ValidationError, DRFValidationError) as e:
            return Response(e.detail, status=status.HTTP_400_BAD_REQUEST)
        except DjangoValidationError as e:
            error_dict = e.message_dict if hasattr(e, 'message_dict') else {"detail": e.messages}
            return Response(error_dict, status=status.HTTP_400_BAD_REQUEST)
        except Exception as e:
            import traceback
            traceback.print_exc()
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)


class CourseBasketItemViewSet(viewsets.ModelViewSet):
    serializer_class = CourseBasketItemSerializer
    permission_classes = [IsAuthenticated, IsHODOrAdminUser]
    filter_backends = [DjangoFilterBackend, SearchFilter]
    filterset_fields = ['course_basket', 'paper_type', 'is_active']
    search_fields = ['subject__name', 'subject__code', 'subject__course__department__name']

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return CourseBasketItem.objects.none()

        qs = CourseBasketItem.objects.select_related(
            'course_basket__academic_class__course__department',
            'subject__course__department'
        ).annotate(
            annotated_registered_count=Count(
                'student_enrollments',
                filter=Q(student_enrollments__status='REGISTERED')
            )
        ).order_by('paper_type', 'subject__code')

        is_active_param = self.request.query_params.get('is_active')
        if is_active_param is None:
            qs = qs.filter(is_active=True)
        elif is_active_param.lower() in ['true', '1']:
            qs = qs.filter(is_active=True)
        elif is_active_param.lower() in ['false', '0']:
            qs = qs.filter(is_active=False)

        dept = get_safe_hod_department(user)
        user_role = getattr(user, 'role', '')
        if user_role == getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD') or user_role == 'HOD':
            if dept:
                return qs.filter(course_basket__academic_class__course__department=dept)

        if user_role in ['ADMIN', 'PRINCIPAL'] or user.is_superuser:
            return qs

        return qs

    def _validate_department_access(self, basket_item):
        user = self.request.user
        dept = get_safe_hod_department(user)
        user_role = getattr(user, 'role', '')
        if (user_role == getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD') or user_role == 'HOD') and dept and basket_item:
            try:
                item_dept = basket_item.course_basket.academic_class.course.department
                if item_dept and item_dept.id != dept.id:
                    raise PermissionDenied("You cannot modify courses outside your assigned department.")
            except AttributeError:
                pass

    def perform_create(self, serializer):
        item = serializer.save()
        self._validate_department_access(item)

    def perform_update(self, serializer):
        item = serializer.save()
        self._validate_department_access(item)

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        self._validate_department_access(instance)

        has_active_assignments = False
        teacher_names = []
        for app_label in ['faculty', 'teachers', 'academics']:
            try:
                TeacherAssignment = apps.get_model(app_label, 'TeacherAssignment')
                if TeacherAssignment:
                    assignments = TeacherAssignment.objects.filter(
                        course_basket_item=instance,
                        is_active=True
                    ).select_related('teacher')
                    if assignments.exists():
                        has_active_assignments = True
                        for a in assignments:
                            t = getattr(a, 'teacher', None)
                            user_obj = getattr(t, 'user', t)
                            name = getattr(user_obj, 'get_full_name', lambda: '')() or getattr(user_obj, 'username', str(user_obj))
                            teacher_names.append(name)
                        break
            except LookupError:
                continue

        has_enrollments = False
        student_count = 0
        try:
            StudentEnrollment = apps.get_model('students', 'StudentSubjectEnrollment')
            if StudentEnrollment:
                enrollments = StudentEnrollment.objects.filter(course_basket_item=instance)
                student_count = enrollments.count()
                has_enrollments = student_count > 0
        except LookupError:
            pass

        has_timetable_slots = False
        slot_count = 0
        try:
            TimetableSlot = apps.get_model('timetable', 'TimetableSlot')
            if TimetableSlot:
                slots = TimetableSlot.objects.filter(course_basket_item=instance)
                slot_count = slots.count()
                has_timetable_slots = slot_count > 0
        except LookupError:
            pass

        if has_active_assignments or has_enrollments or has_timetable_slots:
            instance.is_active = False
            instance.save(update_fields=['is_active'])

            reasons = []
            if has_active_assignments:
                reasons.append(f"faculty assignment: {', '.join(teacher_names)}")
            if has_enrollments:
                reasons.append(f"{student_count} student enrollment(s)")
            if has_timetable_slots:
                reasons.append(f"{slot_count} timetable slot(s)")

            return Response(
                {
                    "detail": f"Course archived from the active basket. Linked records preserved ({'; '.join(reasons)})."
                },
                status=status.HTTP_200_OK
            )

        try:
            instance.delete()
            return Response(status=status.HTTP_204_NO_CONTENT)
        except ProtectedError:
            instance.is_active = False
            instance.save(update_fields=['is_active'])
            return Response(
                {
                    "detail": "Course has protected historical records (marks/attendance). It has been archived from the basket."
                },
                status=status.HTTP_200_OK
            )
        except Exception as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=True, methods=['get'], url_path='registrations')
    def registrations(self, request, pk=None):
        item = self.get_object()
        try:
            StudentEnrollment = apps.get_model('students', 'StudentSubjectEnrollment')
            registrations = StudentEnrollment.objects.filter(
                course_basket_item=item,
                status='REGISTERED'
            ).select_related(
                'student_academic_enrollment__student__user',
                'student_academic_enrollment__academic_class'
            ).order_by('student_academic_enrollment__roll_number')

            from students.serializers import StudentSubjectEnrollmentSerializer
            return Response(
                StudentSubjectEnrollmentSerializer(registrations, many=True).data,
                status=status.HTTP_200_OK
            )
        except LookupError:
            return Response([], status=status.HTTP_200_OK)


class SubjectAllocationViewSet(viewsets.ViewSet):
    permission_classes = [IsAuthenticated, IsHODOrAdminUser]

    def _get_teacher_assignment_model(self):
        for app_label in ['faculty', 'teachers', 'academics']:
            try:
                model = apps.get_model(app_label, 'TeacherAssignment')
                if model:
                    return model
            except LookupError:
                continue
        return None

    @action(detail=False, methods=['get'], url_path='all-allocations')
    def all_allocations(self, request):
        user = request.user
        dept = get_safe_hod_department(user)

        TeacherAssignment = self._get_teacher_assignment_model()
        if not TeacherAssignment:
            return Response([], status=status.HTTP_200_OK)

        qs = TeacherAssignment.objects.filter(is_active=True).select_related(
            'academic_class__course__department',
            'academic_class__academic_year',
            'course_basket_item__subject',
            'course_basket_item__course_basket',
            'teacher__user'
        ).order_by(
            '-academic_class__academic_year__name',
            'academic_class__year_number',
            'course_basket_item__course_basket__semester_number',
            'course_basket_item__subject__code'
        )

        if dept:
            qs = qs.filter(academic_class__course__department=dept)

        results = []
        for a in qs:
            item = a.course_basket_item
            basket = getattr(item, 'course_basket', None)
            sub = getattr(item, 'subject', None) or getattr(a, 'subject', None)
            code = sub.code if sub else getattr(item, 'code', '—')
            name = sub.name if sub else getattr(item, 'name', '—')
            credits_val = sub.credits if sub else 4
            paper_type = getattr(item, 'paper_type', 'Core')

            sem_num = getattr(basket, 'semester_number', None)
            if not sem_num and a.academic_class:
                sem_num = a.academic_class.year_number * 2 - 1

            results.append({
                "id": a.id,
                "assignment_id": a.id,
                "course_basket_item_id": a.course_basket_item_id,
                "subject_code": code,
                "subject_name": name,
                "credits": credits_val,
                "paper_type": paper_type,
                "teacher_id": a.teacher_id,
                "teacher_name": get_teacher_display_name(a.teacher),
                "semester_number": sem_num or 1,
                "academic_year": a.academic_class.academic_year.name if (a.academic_class and a.academic_class.academic_year) else "—",
                "department": a.academic_class.course.department.name if (a.academic_class and a.academic_class.course and getattr(a.academic_class.course, 'department', None)) else "—"
            })

        return Response(results, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='check-existing')
    def check_existing(self, request):
        academic_class_id = request.query_params.get('academic_class_id')
        basket_id = request.query_params.get('basket_id')

        if not academic_class_id:
            return Response(
                {"detail": "academic_class_id parameter is required."},
                status=status.HTTP_400_BAD_REQUEST
            )

        TeacherAssignment = self._get_teacher_assignment_model()
        if not TeacherAssignment:
            return Response({"has_existing": False, "existing_assignments": []}, status=status.HTTP_200_OK)

        qs = TeacherAssignment.objects.filter(
            academic_class_id=academic_class_id,
            is_active=True
        ).select_related('course_basket_item__subject', 'teacher')

        if basket_id:
            qs = qs.filter(course_basket_item__course_basket_id=basket_id)

        assignments = []
        for ea in qs:
            item = ea.course_basket_item
            code = item.subject.code if (item and item.subject) else getattr(item, 'code', '')
            name = item.subject.name if (item and item.subject) else getattr(item, 'name', '')

            assignments.append({
                "assignment_id": ea.id,
                "course_basket_item_id": ea.course_basket_item_id,
                "subject_code": code,
                "subject_name": name,
                "teacher_id": ea.teacher_id,
                "teacher_name": get_teacher_display_name(ea.teacher)
            })

        return Response({
            "has_existing": len(assignments) > 0,
            "existing_assignments": assignments
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='bulk-save')
    def bulk_save(self, request):
        serializer = BulkSubjectAllocationSerializer(data=request.data, context={'request': request})
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        academic_class_id = data['academic_class_id']
        overwrite = data.get('overwrite', False)
        allocations = data['allocations']

        TeacherAssignment = self._get_teacher_assignment_model()
        if not TeacherAssignment:
            return Response(
                {"detail": "TeacherAssignment model not found in installed apps."},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

        academic_class = data.get('academic_class_obj') or get_object_or_404(
            AcademicClass.objects.select_related('course__department'),
            id=academic_class_id
        )

        dept = get_safe_hod_department(request.user)
        if dept and hasattr(academic_class.course, 'department') and academic_class.course.department != dept:
            raise PermissionDenied("You cannot allocate faculty to a class outside your assigned department.")

        submitted_basket_item_ids = [a['course_basket_item_id'] for a in allocations]

        basket_ids = list(CourseBasketItem.objects.filter(
            id__in=submitted_basket_item_ids
        ).values_list('course_basket_id', flat=True).distinct())

        cohort_assignments = TeacherAssignment.objects.filter(
            academic_class=academic_class,
            course_basket_item__course_basket_id__in=basket_ids,
            is_active=True
        ).select_related('course_basket_item__subject', 'teacher')

        if cohort_assignments.exists() and not overwrite:
            conflict_data = []
            for ea in cohort_assignments:
                item = ea.course_basket_item
                code = item.subject.code if (item and item.subject) else getattr(item, 'code', '')
                name = item.subject.name if (item and item.subject) else getattr(item, 'name', '')

                conflict_data.append({
                    "course_basket_item_id": ea.course_basket_item_id,
                    "subject_code": code,
                    "subject_name": name,
                    "teacher_name": get_teacher_display_name(ea.teacher)
                })

            return Response(
                {
                    "detail": "Existing faculty assignments detected for this cohort.",
                    "existing_assignments": conflict_data
                },
                status=status.HTTP_409_CONFLICT
            )

        saved_pairs = []
        with transaction.atomic():
            cohort_assignments.exclude(
                course_basket_item_id__in=submitted_basket_item_ids
            ).update(is_active=False)

            for item in allocations:
                basket_item = get_object_or_404(
                    CourseBasketItem.objects.select_related('subject', 'course_basket__academic_class'),
                    id=item['course_basket_item_id']
                )

                if basket_item.course_basket.academic_class_id != academic_class.id:
                    raise DRFValidationError(
                        f"Subject {basket_item.subject.code} belongs to basket ID {basket_item.course_basket_id}, "
                        f"which does not match Academic Class ID {academic_class.id}."
                    )

                existing_item_assignment = TeacherAssignment.objects.filter(
                    academic_class=academic_class,
                    course_basket_item=basket_item
                ).first()

                if existing_item_assignment:
                    existing_item_assignment.subject = basket_item.subject
                    existing_item_assignment.teacher_id = item['teacher_id']
                    existing_item_assignment.is_active = True
                    existing_item_assignment.save(update_fields=['subject', 'teacher', 'is_active'])
                    assignment = existing_item_assignment
                else:
                    assignment = TeacherAssignment.objects.create(
                        academic_class=academic_class,
                        course_basket_item=basket_item,
                        subject=basket_item.subject,
                        teacher_id=item['teacher_id'],
                        is_active=True
                    )

                sub_name = basket_item.subject.name if (basket_item and basket_item.subject) else getattr(basket_item, 'name', '')
                sub_code = basket_item.subject.code if (basket_item and basket_item.subject) else getattr(basket_item, 'code', '')

                saved_pairs.append({
                    "course_basket_item_id": basket_item.id,
                    "subject_name": sub_name,
                    "subject_code": sub_code,
                    "teacher_id": item['teacher_id'],
                    "teacher_name": get_teacher_display_name(assignment.teacher)
                })

        return Response({
            "message": "Subject allocations persisted successfully.",
            "total_assigned": len(saved_pairs),
            "saved_pairs": saved_pairs
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='reset-allocation')
    def reset_allocation(self, request):
        academic_class_id = request.data.get('academic_class_id')
        semester_number = request.data.get('semester_number')

        TeacherAssignment = self._get_teacher_assignment_model()
        if not TeacherAssignment:
            return Response({"detail": "TeacherAssignment model not found."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        qs = TeacherAssignment.objects.filter(
            academic_class_id=academic_class_id,
            is_active=True
        )
        if semester_number:
            qs = qs.filter(course_basket_item__course_basket__semester_number=semester_number)

        count = qs.count()
        qs.update(is_active=False)

        return Response({
            "detail": f"Successfully reset {count} assignments for this cohort.",
            "reset_count": count
        }, status=status.HTTP_200_OK)