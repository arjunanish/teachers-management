from django.db.models import Count, Q
from django.db.models.deletion import ProtectedError
from rest_framework import viewsets, status, permissions
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.filters import SearchFilter
from django_filters.rest_framework import DjangoFilterBackend

from common.utils import get_active_hod_department
from common.permissions import IsAdminOrReadOnly, IsHODUserRole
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
)


class IsAdminOrPrincipalOrReadOnly(permissions.BasePermission):
    """
    Allows read-only access to any authenticated/safe request,
    but restricts create/update/delete to ADMIN and PRINCIPAL roles.
    """
    def has_permission(self, request, view):
        if request.method in permissions.SAFE_METHODS:
            return True
        if not (request.user and request.user.is_authenticated):
            return False
        return (
            getattr(request.user, 'role', None) in ['ADMIN', 'PRINCIPAL']
            or request.user.is_superuser
            or request.user.is_staff
        )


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
    queryset = AcademicYear.objects.all()
    serializer_class = AcademicYearSerializer
    permission_classes = [IsAdminOrReadOnly]
    filterset_fields = ['is_current']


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
    """
    Academic Class / Batch Management ViewSet.
    Strictly scoped by department to prevent HOD cross-department batch access.
    """
    serializer_class = AcademicClassSerializer
    permission_classes = [IsAdminOrPrincipalOrReadOnly]
    filter_backends = [DjangoFilterBackend, SearchFilter]
    filterset_fields = ['academic_year', 'course', 'year_number', 'is_active']
    search_fields = ['course__name', 'course__code']

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return AcademicClass.objects.none()

        qs = AcademicClass.objects.select_related('course', 'academic_year')

        # 1. HOD: Filter classes belonging to the HOD's assigned department
        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            if hasattr(AcademicClass, 'department'):
                return qs.filter(department=dept, is_active=True)
            return qs.filter(course__department=dept, is_active=True)

        # 2. Institutional Admin & Principal: College-wide access
        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            dept_id = self.request.query_params.get('department')
            if dept_id:
                if hasattr(AcademicClass, 'department'):
                    qs = qs.filter(department_id=dept_id)
                else:
                    qs = qs.filter(course__department_id=dept_id)
            return qs

        # 3. Teacher: Classes assigned to this faculty member
        if user.role == CustomUser.Role.TEACHER:
            teacher_profile = getattr(user, 'teacher_profile', None)
            if not teacher_profile:
                return AcademicClass.objects.none()
            taught_ids = teacher_profile.subject_assignments.filter(
                is_active=True
            ).values_list('academic_class_id', flat=True)
            primary_ids = teacher_profile.primary_classes.values_list('id', flat=True)
            return qs.filter(id__in=set(taught_ids) | set(primary_ids), is_active=True).distinct()

        # 4. Student: Enrolled class only
        if user.role == CustomUser.Role.STUDENT:
            return qs.filter(
                enrollments__student__user=user,
                enrollments__status='ENROLLED',
                is_active=True
            ).distinct()

        return AcademicClass.objects.none()

    def perform_create(self, serializer):
        user = self.request.user
        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            course = serializer.validated_data.get('course')
            if course and hasattr(course, 'department') and course.department != dept:
                raise PermissionDenied(
                    "You cannot create classes for courses outside your assigned department."
                )
            if hasattr(AcademicClass, 'department'):
                serializer.save(department=dept)
                return
        serializer.save()


class CourseBasketViewSet(viewsets.ModelViewSet):
    """
    FYUGP Course Basket Management.
    Enforces department boundary on creation, update, and deletion.
    """
    serializer_class = CourseBasketSerializer
    permission_classes = [IsAuthenticated]
    filter_backends = [DjangoFilterBackend, SearchFilter]
    filterset_fields = ['academic_class', 'semester_number', 'is_active']
    search_fields = ['name', 'academic_class__course__name']

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return CourseBasket.objects.none()

        qs = CourseBasket.objects.select_related(
            'academic_class__course__department',
            'academic_class__academic_year'
        ).annotate(
            items_count=Count('items', filter=Q(items__is_active=True))
        ).order_by('academic_class', 'semester_number', 'name')

        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            return qs.filter(academic_class__course__department=dept)

        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return qs

        if user.role == CustomUser.Role.STUDENT:
            return qs.filter(
                academic_class__enrollments__student__user=user,
                academic_class__enrollments__status='ENROLLED',
                is_active=True
            ).distinct()

        return CourseBasket.objects.none()

    def get_permissions(self):
        if self.action in ['create', 'update', 'partial_update', 'destroy']:
            return [IsAuthenticated(), IsHODUserRole()]
        return [IsAuthenticated()]

    def _validate_destination_class(self, academic_class):
        user = self.request.user
        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            class_dept = getattr(academic_class.course, 'department', None) if academic_class else None
            if not academic_class or class_dept != dept:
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
        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            if instance.academic_class.course.department_id != dept.id:
                raise PermissionDenied(
                    "You cannot delete course baskets belonging to another department."
                )
        instance.delete()


class CourseBasketItemViewSet(viewsets.ModelViewSet):
    """
    FYUGP Course Basket Items (Papers).
    Supports cross-department subjects while ensuring basket ownership belongs to HOD's department.
    """
    serializer_class = CourseBasketItemSerializer
    permission_classes = [IsAuthenticated]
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

        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            return qs.filter(course_basket__academic_class__course__department=dept)

        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return qs

        if user.role == CustomUser.Role.STUDENT:
            return qs.filter(
                course_basket__academic_class__enrollments__student__user=user,
                course_basket__academic_class__enrollments__status='ENROLLED',
                course_basket__is_active=True,
                is_active=True
            ).distinct()

        return CourseBasketItem.objects.none()

    def get_permissions(self):
        if self.action in ['create', 'update', 'partial_update', 'destroy']:
            return [IsAuthenticated(), IsHODUserRole()]
        return [IsAuthenticated()]

    def _validate_destination_basket(self, course_basket):
        user = self.request.user
        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            basket_dept = getattr(course_basket.academic_class.course, 'department', None) if course_basket else None
            if not course_basket or basket_dept != dept:
                raise PermissionDenied(
                    "Target course basket does not belong to your authorized department."
                )

    def perform_create(self, serializer):
        target_basket = serializer.validated_data.get('course_basket')
        self._validate_destination_basket(target_basket)
        serializer.save()

    def perform_update(self, serializer):
        target_basket = serializer.validated_data.get('course_basket')
        if target_basket is not None:
            self._validate_destination_basket(target_basket)
        serializer.save()

    def perform_destroy(self, instance):
        user = self.request.user
        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            if instance.course_basket.academic_class.course.department_id != dept.id:
                raise PermissionDenied(
                    "You cannot delete papers from another department's course basket."
                )
        instance.delete()

    @action(detail=True, methods=['get'], url_path='registrations')
    def registrations(self, request, pk=None):
        item = self.get_object()
        registrations = item.student_enrollments.filter(
            status='REGISTERED',
            student_academic_enrollment__status='ENROLLED'
        ).select_related(
            'student_academic_enrollment__student__user',
            'student_academic_enrollment__academic_class'
        ).order_by('student_academic_enrollment__roll_number')

        from students.serializers import StudentSubjectEnrollmentSerializer
        return Response(
            StudentSubjectEnrollmentSerializer(registrations, many=True).data,
            status=status.HTTP_200_OK
        )