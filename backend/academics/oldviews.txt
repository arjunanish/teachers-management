import logging
import re
from datetime import timedelta

logger = logging.getLogger(__name__)
from django.utils import timezone
from django.db.models import Count, Q
from django.db.models.deletion import ProtectedError
from django.db import transaction, models
from django.apps import apps
from django.shortcuts import get_object_or_404
from django.core.exceptions import ValidationError as DjangoValidationError

from rest_framework import viewsets, status, permissions
from rest_framework.views import APIView
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError as DRFValidationError
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.filters import SearchFilter
from rest_framework import serializers as drf_serializers
from django_filters.rest_framework import DjangoFilterBackend

from accounts.models import CustomUser
from faculty.models import TeacherAssignment, TeacherProfile
from notifications.models import Notification
from common.utils import get_active_hod_department
from common.permissions import IsAdminOrReadOnly

from .models import (
    Department,
    DepartmentHODAssignment,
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
    normalize_paper_type,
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


class HodCrossAllocationViewSet(viewsets.ViewSet):
    permission_classes = [IsAuthenticated, IsHODOrAdminUser]

    @action(detail=False, methods=['get'], url_path='cross-language-workload')
    def get_cross_language_workload(self, request):
        """
        Returns all active degree classes (BCA, BBA, B.Com, etc.) for junior semesters (1-3)
        that require English or Second Language faculty allocation.
        """
        try:
            semester = int(request.query_params.get('semester', 1))
        except (ValueError, TypeError):
            return Response(
                {"detail": "Invalid semester parameter."},
                status=status.HTTP_400_BAD_REQUEST
            )

        # 1. Fetch all non-language junior classes
        classes = AcademicClass.objects.filter(
            is_active=True
        ).exclude(
            course__department__is_language_department=True
        ).select_related('course__department', 'academic_year')

        # 2. Fetch language faculty
        lang_dept = Department.objects.filter(
            Q(is_language_department=True) | Q(code__in=['LANG', 'ENG']),
            is_active=True
        ).first()

        teachers = (
            TeacherProfile.objects.filter(department=lang_dept, is_active=True).select_related('user')
            if lang_dept else TeacherProfile.objects.none()
        )

        teacher_list = [
            {
                "id": t.id,
                "name": f"{t.user.first_name} {t.user.last_name}".strip() or t.user.username,
                "subject_specialization": getattr(t, 'specialization', 'Language')
            }
            for t in teachers
        ]

        # 3. Build class-wise language requirements
        class_cards = []
        for cls in classes:
            item_filter = Q(paper_type__in=['AEC', 'SECOND_LANG', 'MDC'])
            if lang_dept:
                item_filter |= Q(subject__course__department=lang_dept)

            items = CourseBasketItem.objects.filter(
                course_basket__academic_class=cls,
                course_basket__semester_number=semester,
                is_active=True
            ).filter(item_filter).select_related('subject')

            if not items.exists():
                continue

            item_ids = list(items.values_list('id', flat=True))
            assignments_map = {
                ta.course_basket_item_id: ta
                for ta in TeacherAssignment.objects.filter(
                    academic_class=cls,
                    course_basket_item_id__in=item_ids,
                    is_active=True
                ).select_related('teacher__user')
            }

            slots = []
            for it in items:
                current_assign = assignments_map.get(it.id)
                slots.append({
                    "basket_item_id": it.id,
                    "subject_code": it.subject.code,
                    "subject_name": it.subject.name,
                    "paper_type": it.paper_type,
                    "assigned_teacher_id": current_assign.teacher_id if current_assign else None,
                    "assigned_teacher_name": (
                        f"{current_assign.teacher.user.first_name} {current_assign.teacher.user.last_name}".strip()
                        or current_assign.teacher.user.username
                        if current_assign and current_assign.teacher else None
                    )
                })

            class_cards.append({
                "class_id": cls.id,
                "class_name": str(cls),
                "department_name": cls.course.department.name,
                "department_code": cls.course.department.code,
                "slots": slots
            })

        return Response({
            "semester": semester,
            "language_teachers": teacher_list,
            "classes": class_cards
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='save-cross-allocation')
    def save_cross_allocation(self, request):
        """
        Payload:
        {
            "allocations": [
                {"class_id": 31, "basket_item_id": 42, "teacher_id": 5},
                ...
            ]
        }
        """
        allocations = request.data.get('allocations', [])
        if not isinstance(allocations, list):
            return Response(
                {"detail": "'allocations' must be a list."},
                status=status.HTTP_400_BAD_REQUEST
            )

        saved_count = 0
        with transaction.atomic():
            for entry in allocations:
                class_id = entry.get('class_id')
                basket_item_id = entry.get('basket_item_id')
                teacher_id = entry.get('teacher_id')

                if not (class_id and basket_item_id):
                    continue

                if teacher_id:
                    basket_item = CourseBasketItem.objects.filter(id=basket_item_id).select_related('subject').first()
                    defaults = {
                        'teacher_id': teacher_id,
                        'is_active': True,
                    }
                    if basket_item and basket_item.subject_id:
                        defaults['subject_id'] = basket_item.subject_id

                    TeacherAssignment.objects.update_or_create(
                        academic_class_id=class_id,
                        course_basket_item_id=basket_item_id,
                        defaults=defaults
                    )
                    saved_count += 1
                else:
                    TeacherAssignment.objects.filter(
                        academic_class_id=class_id,
                        course_basket_item_id=basket_item_id
                    ).delete()

        return Response({
            "status": "success",
            "message": f"Successfully updated {saved_count} language faculty assignments."
        }, status=status.HTTP_200_OK)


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
                qs = qs.filter(
                    Q(academic_class__course__department=dept) | Q(academic_class__isnull=True)
                )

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
        if self.action in [
            'create', 'update', 'partial_update', 'destroy',
            'delete_semester_basket', 'manual_create_subject',
            'save_cohort_package', 'add_mdc_language_subject',
            'reset_allocation', 'remove_assignment'
        ]:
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

        items = instance.items.all() if hasattr(instance, 'items') else instance.coursebasketitem_set.all()
        item_ids = list(items.values_list('id', flat=True))

        with transaction.atomic():
            try:
                AttendanceSession = apps.get_model('attendance', 'AttendanceSession')
                if AttendanceSession:
                    for app in ['faculty', 'teachers', 'academics']:
                        try:
                            TA = apps.get_model(app, 'TeacherAssignment')
                            if TA and item_ids:
                                ta_ids = list(TA.objects.filter(course_basket_item_id__in=item_ids).values_list('id', flat=True))
                                if ta_ids and hasattr(AttendanceSession, 'assignment_id'):
                                    AttendanceSession.objects.filter(assignment_id__in=ta_ids).delete()
                        except LookupError:
                            pass
                    if hasattr(AttendanceSession, 'course_basket_item_id') and item_ids:
                        AttendanceSession.objects.filter(course_basket_item_id__in=item_ids).delete()
            except LookupError:
                pass

            try:
                TimetableSlot = apps.get_model('timetable', 'TimetableSlot')
                if TimetableSlot and item_ids:
                    TimetableSlot.objects.filter(course_basket_item_id__in=item_ids).delete()
            except LookupError:
                pass

            for app in ['faculty', 'teachers', 'academics']:
                try:
                    TA = apps.get_model(app, 'TeacherAssignment')
                    if TA and item_ids:
                        TA.objects.filter(course_basket_item_id__in=item_ids).delete()
                except LookupError:
                    pass

            try:
                StudentEnrollment = apps.get_model('students', 'StudentSubjectEnrollment')
                if StudentEnrollment and item_ids:
                    StudentEnrollment.objects.filter(course_basket_item_id__in=item_ids).delete()
            except LookupError:
                pass

            items.delete()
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

    @action(detail=True, methods=['delete'], url_path='delete-semester-basket')
    def delete_semester_basket(self, request, pk=None):
        try:
            basket = CourseBasket.objects.filter(pk=pk).first()
            if not basket:
                return Response(
                    {"detail": f"Course basket with ID {pk} does not exist."},
                    status=status.HTTP_404_NOT_FOUND
                )

            user = request.user
            user_role = getattr(user, 'role', '')
            if user_role == getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD') or user_role == 'HOD':
                dept = get_safe_hod_department(user)
                if (
                    dept
                    and basket.academic_class
                    and hasattr(basket.academic_class, 'course')
                    and getattr(basket.academic_class.course, 'department_id', None)
                    and basket.academic_class.course.department_id != dept.id
                ):
                    raise PermissionDenied("You cannot delete course baskets belonging to another department.")

            if hasattr(basket, 'items'):
                items_qs = basket.items.all()
            elif hasattr(basket, 'coursebasketitem_set'):
                items_qs = basket.coursebasketitem_set.all()
            else:
                items_qs = CourseBasketItem.objects.filter(course_basket=basket)

            item_ids = list(items_qs.values_list('id', flat=True))

            try:
                StudentEnrollment = apps.get_model('students', 'StudentSubjectEnrollment')
                if StudentEnrollment and item_ids:
                    active_registered = StudentEnrollment.objects.filter(
                        course_basket_item_id__in=item_ids,
                        status='REGISTERED'
                    )
                    if active_registered.exists():
                        sem_label = getattr(basket, 'semester_number', getattr(basket, 'semester', 'Unknown'))
                        return Response(
                            {
                                "detail": (
                                    f"Cannot delete Semester {sem_label} basket because "
                                    f"{active_registered.count()} student(s) have confirmed registrations."
                                )
                            },
                            status=status.HTTP_400_BAD_REQUEST
                        )

                    StudentEnrollment.objects.filter(course_basket_item_id__in=item_ids).delete()
            except LookupError:
                pass

            with transaction.atomic():
                ta_ids = []
                for app in ['faculty', 'teachers', 'academics']:
                    try:
                        TA = apps.get_model(app, 'TeacherAssignment')
                        if TA and item_ids:
                            ta_ids.extend(list(TA.objects.filter(course_basket_item_id__in=item_ids).values_list('id', flat=True)))
                    except LookupError:
                        pass

                try:
                    AttendanceSession = apps.get_model('attendance', 'AttendanceSession')
                    if AttendanceSession:
                        if ta_ids and hasattr(AttendanceSession, 'assignment_id'):
                            AttendanceSession.objects.filter(assignment_id__in=ta_ids).delete()
                        if item_ids and hasattr(AttendanceSession, 'course_basket_item_id'):
                            AttendanceSession.objects.filter(course_basket_item_id__in=item_ids).delete()
                except LookupError:
                    pass

                try:
                    TimetableSlot = apps.get_model('timetable', 'TimetableSlot')
                    if TimetableSlot and item_ids:
                        TimetableSlot.objects.filter(course_basket_item_id__in=item_ids).delete()
                except LookupError:
                    pass

                for app in ['faculty', 'teachers', 'academics']:
                    try:
                        TA = apps.get_model(app, 'TeacherAssignment')
                        if TA and item_ids:
                            TA.objects.filter(course_basket_item_id__in=item_ids).delete()
                    except LookupError:
                        pass

                items_qs.delete()
                sem_label = getattr(basket, 'semester_number', getattr(basket, 'semester', 'Unknown'))
                basket_id = basket.id
                basket.delete()

            return Response(
                {"detail": f"Semester {sem_label} basket (ID: {basket_id}) deleted successfully."},
                status=status.HTTP_200_OK
            )

        except ProtectedError as pe:
            protected_names = [str(x) for x in pe.protected_objects][:3]
            return Response(
                {
                    "detail": f"Cannot delete basket due to protected database dependencies: {', '.join(protected_names)}"
                },
                status=status.HTTP_400_BAD_REQUEST
            )
        except Exception as e:
            logger.error("Failed to delete course basket: %s", e, exc_info=True)
            return Response({"detail": "Failed to delete course basket due to an internal error."}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=False, methods=['get'], url_path='college-catalogue')
    def college_catalogue(self, request):
        try:
            user = getattr(request, 'user', None)
            dept = get_safe_hod_department(user)

            qs = CourseBasket.objects.filter(is_active=True).select_related(
                'academic_class__academic_year',
                'academic_class__course__department'
            ).order_by('semester_number', 'id')

            if dept:
                qs = qs.filter(Q(academic_class__course__department=dept) | Q(academic_class__isnull=True))

            data = []
            for b in qs:
                if hasattr(b, 'items'):
                    items_qs = b.items.filter(is_active=True).select_related('subject')
                elif hasattr(b, 'coursebasketitem_set'):
                    items_qs = b.coursebasketitem_set.filter(is_active=True).select_related('subject')
                else:
                    items_qs = CourseBasketItem.objects.filter(course_basket=b, is_active=True).select_related('subject')

                items_data = []
                for item in items_qs:
                    sub = getattr(item, 'subject', None)
                    if sub:
                        items_data.append({
                            "item_id": item.id,
                            "subject_id": sub.id,
                            "code": getattr(sub, 'code', 'N/A') or 'N/A',
                            "name": getattr(sub, 'name', 'Untitled') or 'Untitled',
                            "credits": getattr(sub, 'credits', 4) or 4,
                            "paper_type": getattr(item, 'paper_type', 'CORE') or 'CORE'
                        })

                acad_year = "College Level"
                dept_name = "College Common"
                dept_code = "ALL"

                if b.academic_class:
                    ac = b.academic_class
                    if getattr(ac, 'academic_year', None):
                        acad_year = getattr(ac.academic_year, 'name', 'College Level') or "College Level"
                    if getattr(ac, 'course', None) and getattr(ac.course, 'department', None):
                        dept_name = getattr(ac.course.department, 'name', 'College Common') or "College Common"
                        dept_code = getattr(ac.course.department, 'code', 'ALL') or "ALL"

                sem_num = getattr(b, 'semester_number', 1) or 1
                basket_name = getattr(b, 'name', '') or f"Semester {sem_num} Basket"

                scheme = "2025 scheme"
                if ' - ' in basket_name:
                    scheme = basket_name.split(' - ')[-1].strip()
                elif hasattr(b, 'curriculum_scheme') and b.curriculum_scheme:
                    scheme = b.curriculum_scheme

                data.append({
                    "id": b.id,
                    "name": basket_name,
                    "semester_number": sem_num,
                    "curriculum_scheme": scheme,
                    "academic_year": acad_year,
                    "department": dept_name,
                    "department_code": dept_code,
                    "subjects_count": len(items_data),
                    "subjects": items_data
                })

            return Response(data, status=status.HTTP_200_OK)
        except Exception as e:
            logger.error("Failed to load college catalogue: %s", e, exc_info=True)
            return Response({"detail": "Failed to load college catalogue due to an internal error."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=True, methods=['post'], url_path='save-cohort-package')
    def save_cohort_package(self, request, pk=None):
        basket = self.get_object()
        allocations = request.data.get('allocations', [])
        
        if not isinstance(allocations, list) or len(allocations) == 0:
            return Response(
                {"detail": "Please select at least one subject for this semester basket."},
                status=status.HTTP_400_BAD_REQUEST
            )

        sem_number = getattr(basket, 'semester_number', 1) or 1
        required_count = getattr(basket, 'required_courses_count', None)

        # Junior semesters (FYUGP S1-S3): Department basket contains core/foundation papers (e.g., 3-5),
        # while external Minors and MDC are registered separately.
        if sem_number <= 3:
            if required_count != len(allocations):
                basket.required_courses_count = len(allocations)
                basket.save(update_fields=['required_courses_count'])
        else:
            # Senior semesters (S4+) follow the strict college basket requirement (defaults to 6)
            expected_count = required_count or 6
            if len(allocations) != expected_count:
                return Response(
                    {"detail": f"You can only select exactly {expected_count} subjects for this semester basket."},
                    status=status.HTTP_400_BAD_REQUEST
                )

        with transaction.atomic():
            CourseBasketItem.objects.filter(course_basket=basket).update(is_active=False)
            for entry in allocations:
                item_id = int(entry.get('basket_item_id') or entry.get('id'))
                raw_type = entry.get('paper_type') or 'CORE'
                clean_type = normalize_paper_type(raw_type)
                CourseBasketItem.objects.filter(id=item_id, course_basket=basket).update(
                    paper_type=clean_type,
                    is_active=True
                )

            # Automatic Semester Promotion for this cohort
            if basket.academic_class:
                ac = basket.academic_class
                calc_year = max(1, min(4, (sem_number - 1) // 2 + 1))

                # Check if another AcademicClass row already occupies (academic_year_id, course_id, calc_year)
                existing_target = None
                if ac.course_id and ac.academic_year_id:
                    existing_target = AcademicClass.objects.filter(
                        course_id=ac.course_id,
                        academic_year_id=ac.academic_year_id,
                        year_number=calc_year
                    ).exclude(pk=ac.pk).first()

                if existing_target:
                    # Point this basket to the existing class for that year and update its semester
                    existing_target.active_semester = sem_number
                    existing_target.save(update_fields=['active_semester'])
                    basket.academic_class = existing_target
                    basket.save(update_fields=['academic_class'])
                else:
                    ac.active_semester = sem_number
                    ac.year_number = calc_year
                    ac.save(update_fields=['active_semester', 'year_number'])

        serializer = self.get_serializer(basket)
        return Response({
            "detail": "Cohort package saved successfully.",
            "basket": serializer.data
        }, status=status.HTTP_200_OK)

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
        if not dept:
            if hasattr(user, 'teacher_profile') and user.teacher_profile and user.teacher_profile.department:
                dept = user.teacher_profile.department
        class_id = request.query_params.get('academic_class') or request.query_params.get('academic_class_id')
        if not class_id and hasattr(user, 'teacher_profile') and user.teacher_profile:
            assigned_class = AcademicClass.objects.filter(class_teacher=user.teacher_profile, is_active=True).first()
            if assigned_class:
                class_id = assigned_class.id
                if not dept:
                    dept = getattr(assigned_class.course, 'department', None)
        batch_name = request.query_params.get('admission_batch') or request.query_params.get('academic_year')
        semester_param = request.query_params.get('semester')
        scheme_param = request.query_params.get('scheme') or request.query_params.get('curriculum_scheme')
        qs = CourseBasket.objects.filter(is_active=True).select_related(
            'academic_class__course__department',
            'academic_class__academic_year'
        )
        if dept:
            qs = qs.filter(academic_class__course__department=dept)
        if class_id:
            class_obj = AcademicClass.objects.filter(id=class_id).first()
            if class_obj and semester_param:
                try:
                    sem_val = parse_semester_number(semester_param)
                    if not qs.filter(academic_class_id=class_id, semester_number=sem_val).exists():
                        qs = qs.filter(
                            academic_class__course=class_obj.course,
                            academic_class__academic_year=class_obj.academic_year,
                            semester_number=sem_val
                        )
                    else:
                        qs = qs.filter(academic_class_id=class_id, semester_number=sem_val)
                except Exception:
                    qs = qs.filter(academic_class_id=class_id)
            else:
                qs = qs.filter(academic_class_id=class_id)
        elif semester_param:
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
            ).filter(
                Q(is_active=True) | Q(approval_status='PENDING')
            ).select_related('teacher__department', 'teacher__user', 'academic_class__course__department')
            for ea in existing_ta:
                assignment_map[ea.course_basket_item_id] = ea

        items_qs = CourseBasketItem.objects.filter(
            course_basket=basket
        ).select_related('subject', 'course_basket__academic_class__academic_year')
        all_items = []
        allocated_items = []
        unallocated_items = []
        for it in items_qs:
            assigned = assignment_map.get(it.id)
            is_cross = bool(
                assigned and assigned.teacher and getattr(assigned.teacher, 'department_id', None) and
                basket.academic_class and hasattr(basket.academic_class, 'course') and
                getattr(basket.academic_class.course, 'department_id', None) and
                assigned.teacher.department_id != basket.academic_class.course.department_id
            )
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
                "is_active": bool(it.is_active),
                "is_allocated": assigned is not None,
                "assignment_id": assigned.id if assigned else None,
                "assigned_teacher_id": assigned.teacher_id if assigned else None,
                "assigned_teacher_name": get_teacher_display_name(assigned.teacher) if assigned else None,
                "approval_status": getattr(assigned, 'approval_status', 'APPROVED') if assigned else None,
                "is_cross_department": is_cross,
                "teacher_department": (
                    assigned.teacher.department.name
                    if (assigned and assigned.teacher and assigned.teacher.department)
                    else None
                ),
            }
            all_items.append(item_data)
            if it.is_active:
                allocated_items.append(item_data)
            else:
                unallocated_items.append(item_data)

        # Dynamic required course count calculation
        sem_num = basket.semester_number or 1
        db_required = getattr(basket, 'required_courses_count', None)
        if sem_num <= 3:
            effective_required = len(allocated_items) if len(allocated_items) > 0 else (db_required or 4)
        else:
            effective_required = db_required or 6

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
        data['required_courses_count'] = effective_required
        return Response(data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='reset-allocation')
    def reset_allocation(self, request):
        user = request.user
        academic_class_id = request.data.get('academic_class_id')
        semester_number = request.data.get('semester_number')
        if not academic_class_id:
            return Response({"detail": "academic_class_id is required."}, status=status.HTTP_400_BAD_REQUEST)

        academic_class = AcademicClass.objects.filter(id=academic_class_id).select_related('course__department').first()
        if not academic_class:
            return Response({"detail": "Academic class not found."}, status=status.HTTP_404_NOT_FOUND)

        user_role = getattr(user, 'role', '')
        if user_role == getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD') or user_role == 'HOD':
            dept = get_safe_hod_department(user)
            if dept and academic_class.course.department_id != dept.id:
                raise PermissionDenied("You cannot reset faculty allocations for a class outside your department.")
        elif not (user.is_superuser or user_role in ['ADMIN', 'PRINCIPAL']):
            raise PermissionDenied("Unauthorized to reset allocations.")

        TeacherAssignment = self._get_teacher_assignment_model()
        if not TeacherAssignment:
            return Response({"detail": "TeacherAssignment model not found."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
        qs = TeacherAssignment.objects.filter(
            academic_class_id=academic_class_id
        ).filter(
            Q(is_active=True) | Q(approval_status='PENDING')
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
        user = request.user
        assignment_id = request.data.get('assignment_id')
        basket_item_id = request.data.get('course_basket_item_id')
        TeacherAssignment = self._get_teacher_assignment_model()
        if not TeacherAssignment:
            return Response({"detail": "TeacherAssignment model not found."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
        qs = TeacherAssignment.objects.filter(
            Q(is_active=True) | Q(approval_status='PENDING')
        ).select_related('academic_class__course__department')
        if assignment_id:
            qs = qs.filter(id=assignment_id)
        elif basket_item_id:
            qs = qs.filter(course_basket_item_id=basket_item_id)
        else:
            return Response({"detail": "assignment_id or course_basket_item_id is required."}, status=status.HTTP_400_BAD_REQUEST)
        assignment = qs.first()
        if assignment:
            user_role = getattr(user, 'role', '')
            if user_role == getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD') or user_role == 'HOD':
                dept = get_safe_hod_department(user)
                if (
                    dept and
                    assignment.academic_class and
                    assignment.academic_class.course and
                    assignment.academic_class.course.department_id != dept.id
                ):
                    raise PermissionDenied("You cannot remove faculty allocations for a class outside your department.")
            elif not (user.is_superuser or user_role in ['ADMIN', 'PRINCIPAL']):
                raise PermissionDenied("Unauthorized to remove allocations.")

            assignment.is_active = False
            assignment.save(update_fields=['is_active'])
            return Response({"detail": "Assignment successfully removed."}, status=status.HTTP_200_OK)
        return Response({"detail": "Assignment not found."}, status=status.HTTP_404_NOT_FOUND)

    @action(detail=False, methods=['post'], url_path='add-mdc-language-subject')
    def add_mdc_language_subject(self, request):
        user = request.user
        name = request.data.get('name', '').strip()
        code = request.data.get('code', '').strip().upper()
        credits_val = request.data.get('credits', 3)
        semester = request.data.get('semester', 3)
        dept_id = request.data.get('department_id')
        if not name or not code:
            return Response(
                {"detail": "Both subject 'name' and 'code' are required."},
                status=status.HTTP_400_BAD_REQUEST
            )
        try:
            credits_int = int(credits_val)
            sem_int = int(semester)
        except (ValueError, TypeError):
            return Response(
                {"detail": "Credits and semester must be valid integers."},
                status=status.HTTP_400_BAD_REQUEST
            )

        dept = None
        if dept_id:
            dept = Department.objects.filter(id=dept_id, is_active=True).first()
        if not dept:
            dept = (
                Department.objects.filter(is_language_department=True, is_active=True).first()
                or Department.objects.filter(
                    Q(name__icontains='English') | Q(name__icontains='Language') | Q(code__icontains='ENG'),
                    is_active=True
                ).first()
                or get_safe_hod_department(user)
                or Department.objects.filter(is_active=True).first()
            )

        course = Course.objects.filter(department=dept, is_active=True).first()
        if not course:
            course = Course.objects.create(
                department=dept,
                name=f"{dept.name} Curriculum",
                code=f"{dept.code[:8]}",
                is_active=True
            )

        with transaction.atomic():
            subject, _ = Subject.objects.update_or_create(
                code=code,
                defaults={
                    'name': name,
                    'course': course,
                    'credits': credits_int,
                    'semester_number': sem_int,
                    'subject_type': Subject.SubjectType.THEORY,
                    'is_active': True
                }
            )
            active_baskets = CourseBasket.objects.filter(
                semester_number=sem_int,
                is_active=True
            )
            created_items_count = 0
            for b in active_baskets:
                item, item_created = CourseBasketItem.objects.get_or_create(
                    course_basket=b,
                    subject=subject,
                    defaults={
                        'paper_type': CourseBasketItem.PaperType.MDC,
                        'is_active': True
                    }
                )
                if not item_created and (item.paper_type != CourseBasketItem.PaperType.MDC or not item.is_active):
                    item.paper_type = CourseBasketItem.PaperType.MDC
                    item.is_active = True
                    item.save(update_fields=['paper_type', 'is_active'])
                if item_created:
                    created_items_count += 1

        return Response({
            "status": "success",
            "message": f"Language subject '{name}' ({code}) registered into Semester {sem_int} MDC pool.",
            "subject": {
                "id": subject.id,
                "name": subject.name,
                "code": subject.code,
                "credits": subject.credits,
                "department": dept.name if dept else "Languages"
            },
            "baskets_updated": active_baskets.count(),
            "items_created": created_items_count
        }, status=status.HTTP_201_CREATED)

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
            logger.error("Failed to save course basket items: %s", e, exc_info=True)
            return Response({"detail": "Failed to save course basket items due to an internal error."}, status=status.HTTP_400_BAD_REQUEST)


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
            'course_basket__academic_class__academic_year',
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

        basket_param = self.request.query_params.get('course_basket')
        if basket_param:
            qs = qs.filter(course_basket_id=basket_param)

        user_role = getattr(user, 'role', '')
        if user.is_superuser or user_role in ['ADMIN', 'PRINCIPAL']:
            return qs

        if user_role == getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD') or user_role == 'HOD':
            dept = get_safe_hod_department(user)
            if dept:
                return qs.filter(
                    Q(course_basket__academic_class__course__department=dept) |
                    Q(subject__course__department=dept) |
                    Q(course_basket__academic_class__isnull=True)
                ).distinct()

        return qs

    def _validate_department_access(self, basket_item):
        user = self.request.user
        if not user or not user.is_authenticated:
            raise PermissionDenied("Authentication credentials were not provided.")

        if user.is_superuser or getattr(user, 'is_staff', False):
            return

        user_role = getattr(user, 'role', '')
        admin_roles = [
            getattr(getattr(CustomUser, 'Role', None), 'ADMIN', 'ADMIN'),
            getattr(getattr(CustomUser, 'Role', None), 'PRINCIPAL', 'PRINCIPAL'),
            'ADMIN',
            'PRINCIPAL',
        ]
        if user_role in admin_roles:
            return

        is_hod = (
            user_role == getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD')
            or user_role == 'HOD'
        )

        if is_hod and basket_item:
            dept = get_safe_hod_department(user)
            if not dept:
                raise PermissionDenied("No authorized department found for this HOD profile.")

            course_basket = getattr(basket_item, 'course_basket', None)
            if not course_basket:
                return

            academic_class = getattr(course_basket, 'academic_class', None)
            if academic_class is None:
                return

            class_dept_id = None
            if getattr(academic_class, 'course', None):
                class_dept_id = getattr(academic_class.course, 'department_id', None)

            subject_dept_id = None
            subject = getattr(basket_item, 'subject', None)
            if subject and getattr(subject, 'course', None):
                subject_dept_id = getattr(subject.course, 'department_id', None)

            is_class_authorized = class_dept_id is not None and class_dept_id == dept.id
            is_subject_authorized = subject_dept_id is not None and subject_dept_id == dept.id

            if not is_class_authorized and not is_subject_authorized:
                raise PermissionDenied("You cannot modify courses outside your assigned department.")

    def perform_create(self, serializer):
        item = serializer.save()
        self._validate_department_access(item)

    def perform_update(self, serializer):
        item = serializer.save()
        self._validate_department_access(item)

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        self._validate_department_access(instance)

        ta_ids = []
        for app_label in ['faculty', 'teachers', 'academics']:
            try:
                TA = apps.get_model(app_label, 'TeacherAssignment')
                if TA:
                    ta_ids.extend(list(TA.objects.filter(course_basket_item=instance).values_list('id', flat=True)))
            except LookupError:
                pass

        has_enrollments = False
        student_count = 0
        try:
            StudentEnrollment = apps.get_model('students', 'StudentSubjectEnrollment')
            if StudentEnrollment:
                active_enrs = StudentEnrollment.objects.filter(course_basket_item=instance, status='REGISTERED')
                student_count = active_enrs.count()
                has_enrollments = student_count > 0
        except LookupError:
            pass

        if has_enrollments:
            instance.is_active = False
            instance.save(update_fields=['is_active'])
            return Response(
                {
                    "detail": f"Course archived from active basket. {student_count} registered student record(s) preserved."
                },
                status=status.HTTP_200_OK
            )

        with transaction.atomic():
            try:
                AttendanceSession = apps.get_model('attendance', 'AttendanceSession')
                if AttendanceSession:
                    if ta_ids and hasattr(AttendanceSession, 'assignment_id'):
                        AttendanceSession.objects.filter(assignment_id__in=ta_ids).delete()
                    if hasattr(AttendanceSession, 'course_basket_item_id'):
                        AttendanceSession.objects.filter(course_basket_item=instance).delete()
            except LookupError:
                pass

            try:
                TimetableSlot = apps.get_model('timetable', 'TimetableSlot')
                if TimetableSlot:
                    TimetableSlot.objects.filter(course_basket_item=instance).delete()
            except LookupError:
                pass

            for app_label in ['faculty', 'teachers', 'academics']:
                try:
                    TA = apps.get_model(app_label, 'TeacherAssignment')
                    if TA:
                        TA.objects.filter(course_basket_item=instance).delete()
                except LookupError:
                    pass

            try:
                StudentEnrollment = apps.get_model('students', 'StudentSubjectEnrollment')
                if StudentEnrollment:
                    StudentEnrollment.objects.filter(course_basket_item=instance).delete()
            except LookupError:
                pass

            try:
                instance.delete()
                return Response(status=status.HTTP_204_NO_CONTENT)
            except ProtectedError:
                instance.is_active = False
                instance.save(update_fields=['is_active'])
                return Response(
                    {
                        "detail": "Course has protected records (marks/grades). It has been archived from the basket."
                    },
                    status=status.HTTP_200_OK
                )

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
        qs = TeacherAssignment.objects.filter(
            Q(is_active=True) | Q(approval_status='PENDING')
        ).select_related(
            'academic_class__course__department',
            'academic_class__academic_year',
            'course_basket_item__subject',
            'course_basket_item__course_basket',
            'teacher__user',
            'teacher__department'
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
                "teacher_department": a.teacher.department.name if (a.teacher and a.teacher.department) else "—",
                "is_cross_department": (
                    bool(a.teacher and a.teacher.department_id and
                         a.academic_class and a.academic_class.course and
                         a.academic_class.course.department_id and
                         a.teacher.department_id != a.academic_class.course.department_id)
                ),
                "approval_status": getattr(a, 'approval_status', 'APPROVED'),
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
            academic_class_id=academic_class_id
        ).filter(
            Q(is_active=True) | Q(approval_status='PENDING')
        ).select_related('course_basket_item__subject', 'teacher__user')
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
        ).filter(
            Q(is_active=True) | Q(approval_status='PENDING')
        ).select_related('course_basket_item__subject', 'teacher__user')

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

        TeacherProfileModel = apps.get_model('faculty', 'TeacherProfile')
        class_dept_id = getattr(academic_class.course, 'department_id', None) or getattr(academic_class, 'department_id', None)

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

                teacher_profile = TeacherProfileModel.objects.select_related('department').filter(id=item['teacher_id']).first()
                teacher_dept_id = teacher_profile.department_id if teacher_profile else None

                is_cross_dept = bool(teacher_dept_id and class_dept_id and teacher_dept_id != class_dept_id)

                existing_item_assignment = TeacherAssignment.objects.filter(
                    academic_class=academic_class,
                    course_basket_item=basket_item
                ).first()

                existing_tuple = None
                if not existing_item_assignment:
                    existing_tuple = TeacherAssignment.objects.filter(
                        teacher_id=item['teacher_id'],
                        academic_class=academic_class,
                        subject=basket_item.subject
                    ).first()

                prior_assign = existing_item_assignment or existing_tuple
                is_same_approved_teacher = bool(
                    prior_assign and
                    prior_assign.teacher_id == item['teacher_id'] and
                    prior_assign.approval_status == 'APPROVED'
                )

                if is_same_approved_teacher:
                    assigned_status = 'APPROVED'
                    approved_by_user = prior_assign.approved_by or request.user
                    approval_date_val = prior_assign.approval_date or timezone.now()
                    is_active_val = True
                elif is_cross_dept:
                    assigned_status = 'PENDING'
                    approved_by_user = None
                    approval_date_val = None
                    is_active_val = False
                else:
                    assigned_status = 'APPROVED'
                    approved_by_user = request.user
                    approval_date_val = timezone.now()
                    is_active_val = True

                if existing_item_assignment:
                    existing_item_assignment.subject = basket_item.subject
                    existing_item_assignment.teacher_id = item['teacher_id']
                    existing_item_assignment.is_active = is_active_val
                    existing_item_assignment.approval_status = assigned_status
                    existing_item_assignment.approved_by = approved_by_user
                    existing_item_assignment.approval_date = approval_date_val
                    existing_item_assignment.save()
                    assignment = existing_item_assignment
                elif existing_tuple:
                    existing_tuple.course_basket_item = basket_item
                    existing_tuple.is_active = is_active_val
                    existing_tuple.approval_status = assigned_status
                    existing_tuple.approved_by = approved_by_user
                    existing_tuple.approval_date = approval_date_val
                    existing_tuple.save()
                    assignment = existing_tuple
                else:
                    assignment = TeacherAssignment.objects.create(
                        academic_class=academic_class,
                        course_basket_item=basket_item,
                        subject=basket_item.subject,
                        teacher_id=item['teacher_id'],
                        is_active=is_active_val,
                        approval_status=assigned_status,
                        approved_by=approved_by_user,
                        approval_date=approval_date_val
                    )

                sub_name = basket_item.subject.name if (basket_item and basket_item.subject) else getattr(basket_item, 'name', '')
                sub_code = basket_item.subject.code if (basket_item and basket_item.subject) else getattr(basket_item, 'code', '')

                if is_cross_dept and assigned_status == 'PENDING':
                    try:
                        target_dept = teacher_profile.department if teacher_profile else None
                        if target_dept:
                            target_hod_ids = list(DepartmentHODAssignment.objects.filter(
                                department=target_dept, is_active=True
                            ).values_list('hod_id', flat=True))
                            if not target_hod_ids and target_dept.hod_id:
                                target_hod_ids = [target_dept.hod_id]

                            teacher_name_str = get_teacher_display_name(assignment.teacher)
                            dept_code_str = target_dept.code or target_dept.name

                            for hid in target_hod_ids:
                                recent_notif = Notification.objects.filter(
                                    recipient_id=hid,
                                    notification_type=Notification.NotificationType.SYSTEM,
                                    is_read=False,
                                    title="Cross-Department Faculty Teaching Request",
                                    message__icontains=str(sub_code)
                                ).first()
                                if not recent_notif:
                                    Notification.objects.create(
                                        recipient_id=hid,
                                        sender=request.user,
                                        title="Cross-Department Faculty Teaching Request",
                                        message=(
                                            f"A cross-department teaching request has been submitted for faculty member "
                                            f"{teacher_name_str} ({dept_code_str}) for course {sub_name} ({sub_code}) in {academic_class}."
                                        ),
                                        notification_type=Notification.NotificationType.SYSTEM,
                                        status='PUBLISHED'
                                    )
                    except Exception as notif_err:
                        logger.warning(f"Could not create cross-department notification for target HOD: {notif_err}")

                saved_pairs.append({
                    "course_basket_item_id": basket_item.id,
                    "subject_name": sub_name,
                    "subject_code": sub_code,
                    "teacher_id": item['teacher_id'],
                    "teacher_name": get_teacher_display_name(assignment.teacher),
                    "is_cross_department": is_cross_dept,
                    "approval_status": assigned_status,
                    "is_active": is_active_val
                })

        return Response({
            "message": "Subject allocations saved successfully.",
            "total_assigned": len(saved_pairs),
            "saved_pairs": saved_pairs
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='reset-allocation')
    def reset_allocation(self, request):
        user = request.user
        academic_class_id = request.data.get('academic_class_id')
        semester_number = request.data.get('semester_number')
        if not academic_class_id:
            return Response({"detail": "academic_class_id is required."}, status=status.HTTP_400_BAD_REQUEST)

        academic_class = AcademicClass.objects.filter(id=academic_class_id).select_related('course__department').first()
        if not academic_class:
            return Response({"detail": "Academic class not found."}, status=status.HTTP_404_NOT_FOUND)

        user_role = getattr(user, 'role', '')
        if user_role == getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD') or user_role == 'HOD':
            dept = get_safe_hod_department(user)
            if dept and academic_class.course.department_id != dept.id:
                raise PermissionDenied("You cannot reset faculty allocations for a class outside your department.")
        elif not (user.is_superuser or user_role in ['ADMIN', 'PRINCIPAL']):
            raise PermissionDenied("Unauthorized to reset allocations.")

        TeacherAssignment = self._get_teacher_assignment_model()
        if not TeacherAssignment:
            return Response({"detail": "TeacherAssignment model not found."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
        qs = TeacherAssignment.objects.filter(
            academic_class_id=academic_class_id
        ).filter(
            Q(is_active=True) | Q(approval_status='PENDING')
        )
        if semester_number:
            qs = qs.filter(course_basket_item__course_basket__semester_number=semester_number)
        count = qs.count()
        qs.update(is_active=False)
        return Response({
            "detail": f"Successfully reset {count} assignments for this cohort.",
            "reset_count": count
        }, status=status.HTTP_200_OK)


class DepartmentPapersView(APIView):
    """
    GET /api/v1/academics/department-papers/?department_id=<id>&semester=<sem>&stream=<MINOR_1|MINOR_2|MDC>
    Returns strictly segregated papers for a given department, semester, and stream.
    """
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        dept_id = request.query_params.get('department_id')
        sem_param = request.query_params.get('semester')
        raw_stream = request.query_params.get('stream', '')
        stream = raw_stream.upper().strip().replace(' ', '_')

        if not dept_id:
            return Response({"detail": "department_id is required."}, status=status.HTTP_400_BAD_REQUEST)

        dept = Department.objects.filter(id=dept_id, is_active=True).first()
        if not dept:
            return Response({"detail": "Department not found or inactive."}, status=status.HTTP_404_NOT_FOUND)

        sem_int = None
        if sem_param and str(sem_param).isdigit():
            sem_int = int(sem_param)

        if stream in ['MINOR_1', 'MINOR1', 'MINOR']:
            valid_types = [CourseBasketItem.PaperType.MINOR_1, 'MINOR 1', 'MINOR_1', CourseBasketItem.PaperType.MINOR, 'MINOR']
            exclude_types = [CourseBasketItem.PaperType.MINOR_2, 'MINOR 2', 'MINOR_2', 'CORE', 'ELECTIVE', 'MDC', 'VAC', 'SEC', 'AEC', 'PRACTICAL', 'FOUNDATION']
        elif stream in ['MINOR_2', 'MINOR2']:
            valid_types = [CourseBasketItem.PaperType.MINOR_2, 'MINOR 2', 'MINOR_2']
            exclude_types = [CourseBasketItem.PaperType.MINOR_1, 'MINOR 1', 'MINOR_1', CourseBasketItem.PaperType.MINOR, 'MINOR', 'CORE', 'ELECTIVE', 'MDC', 'VAC', 'SEC', 'AEC', 'PRACTICAL', 'FOUNDATION']
        elif stream in ['MDC']:
            valid_types = [CourseBasketItem.PaperType.MDC, 'MDC']
            exclude_types = ['CORE', 'ELECTIVE', 'MINOR', 'MINOR 1', 'MINOR_1', 'MINOR 2', 'MINOR_2', 'VAC', 'SEC', 'AEC', 'PRACTICAL', 'FOUNDATION']
        else:
            return Response(
                {"detail": f"Invalid stream '{stream}'. Must be one of MINOR_1, MINOR_2, MDC."},
                status=status.HTTP_400_BAD_REQUEST
            )

        items_qs = CourseBasketItem.objects.filter(
            is_active=True
        ).filter(
            Q(course_basket__academic_class__course__department=dept) |
            Q(subject__course__department=dept)
        ).filter(
            paper_type__in=valid_types
        ).exclude(
            paper_type__in=exclude_types
        ).select_related('subject', 'course_basket')

        if sem_int:
            sem_items = items_qs.filter(course_basket__semester_number=sem_int)
            if sem_items.exists():
                items_qs = sem_items

        items_list = list(items_qs)
        item_ids = [it.id for it in items_list]
        subject_ids = [it.subject_id for it in items_list if it.subject_id]

        # Prefetch active teacher assignments in bulk to avoid N+1 queries
        item_teacher_map = {}
        subject_teacher_map = {}
        if item_ids or subject_ids:
            active_assignments = TeacherAssignment.objects.filter(
                Q(course_basket_item_id__in=item_ids) | Q(subject_id__in=subject_ids),
                is_active=True
            ).select_related('teacher__user')
            for ta in active_assignments:
                if ta.course_basket_item_id and ta.course_basket_item_id not in item_teacher_map:
                    item_teacher_map[ta.course_basket_item_id] = get_teacher_display_name(ta.teacher)
                if ta.subject_id and ta.subject_id not in subject_teacher_map:
                    subject_teacher_map[ta.subject_id] = get_teacher_display_name(ta.teacher)

        papers = []
        seen_subject_ids = set()

        for it in items_list:
            sub = it.subject
            if not sub or sub.id in seen_subject_ids:
                continue
            faculty_name = (
                item_teacher_map.get(it.id)
                or subject_teacher_map.get(sub.id)
                or "Faculty Assigned"
            )
            papers.append({
                "id": it.id,
                "basket_item_id": it.id,
                "item_id": str(it.id),
                "subject_id": sub.id,
                "code": sub.code,
                "name": sub.name,
                "paper_type": it.paper_type,
                "credits": getattr(sub, 'credits', 3) or 3,
                "department_id": dept.id,
                "department_name": dept.name,
                "faculty_name": faculty_name
            })
            seen_subject_ids.add(sub.id)

        if stream == 'MDC' and (getattr(dept, 'is_language_department', False) or 'language' in dept.name.lower()):
            lang_subs = Subject.objects.filter(
                course__department=dept,
                is_active=True
            ).select_related('course__department')
            if sem_int:
                sem_lang = lang_subs.filter(semester_number=sem_int)
                if sem_lang.exists():
                    lang_subs = sem_lang

            lang_subs_list = list(lang_subs)
            unseen_lang_ids = [s.id for s in lang_subs_list if s.id not in seen_subject_ids]
            existing_items_map = {}
            if unseen_lang_ids:
                for b_it in CourseBasketItem.objects.filter(subject_id__in=unseen_lang_ids, is_active=True):
                    if b_it.subject_id not in existing_items_map:
                        existing_items_map[b_it.subject_id] = b_it.id

            for lsub in lang_subs_list:
                if lsub.id not in seen_subject_ids:
                    item_id = existing_items_map.get(lsub.id)
                    papers.append({
                        "id": item_id,
                        "basket_item_id": item_id,
                        "item_id": str(item_id) if item_id else "",
                        "subject_id": lsub.id,
                        "code": lsub.code,
                        "name": lsub.name,
                        "paper_type": "MDC",
                        "credits": getattr(lsub, 'credits', 3) or 3,
                        "department_id": dept.id,
                        "department_name": dept.name,
                        "faculty_name": "Language Faculty"
                    })
                    seen_subject_ids.add(lsub.id)

        return Response({
            "department_id": dept.id,
            "department_name": dept.name,
            "department_code": dept.code,
            "semester": sem_int,
            "stream": stream,
            "count": len(papers),
            "papers": papers
        }, status=status.HTTP_200_OK)