from django.db.models import Q
from django.db.models.deletion import ProtectedError
from rest_framework import viewsets, status, permissions
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework.filters import SearchFilter
from django_filters.rest_framework import DjangoFilterBackend

from accounts.models import CustomUser
from ..models import (
    Department,
    Course,
    AcademicYear,
    Semester,
    Subject,
    AcademicClass,
)
from ..serializers import (
    PublicDepartmentSerializer,
    DepartmentSerializer,
    CourseSerializer,
    AcademicYearSerializer,
    SemesterSerializer,
    SubjectSerializer,
    AcademicClassSerializer,
)
from .utils import (
    get_safe_hod_department,
    IsAdminOrPrincipalReadOnly,
    IsAdminOrHODOrReadOnly,
)


class DepartmentViewSet(viewsets.ModelViewSet):
    queryset = Department.objects.all().order_by('name')
    serializer_class = DepartmentSerializer
    permission_classes = [IsAdminOrPrincipalReadOnly]
    filter_backends = [DjangoFilterBackend, SearchFilter]
    filterset_fields = ['is_active', 'academic_level']
    search_fields = ['name', 'code']

    def get_permissions(self):
        if self.action in ['list', 'retrieve']:
            return [permissions.AllowAny()]
        return [IsAdminOrPrincipalReadOnly()]

    def get_serializer_class(self):
        if not (self.request and self.request.user and self.request.user.is_authenticated):
            return PublicDepartmentSerializer
        return DepartmentSerializer

    def perform_create(self, serializer):
        from .utils import sync_departments_with_admin_semesters
        dept = serializer.save(is_active=True)
        sync_departments_with_admin_semesters(departments=[dept], ensure_baskets=True)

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
    permission_classes = [IsAdminOrPrincipalReadOnly]
    filterset_fields = ['department', 'is_active', 'academic_level']
    search_fields = ['name', 'code']

    def perform_create(self, serializer):
        from .utils import sync_departments_with_admin_semesters
        course = serializer.save(is_active=True)
        if course.department_id:
            sync_departments_with_admin_semesters(departments=[course.department], ensure_baskets=True)


class AcademicYearViewSet(viewsets.ModelViewSet):
    queryset = AcademicYear.objects.all().order_by('-start_date')
    serializer_class = AcademicYearSerializer
    permission_classes = [IsAdminOrHODOrReadOnly]
    filterset_fields = ['is_current', 'academic_level']
    search_fields = ['name']

    def get_queryset(self):
        qs = AcademicYear.objects.all().order_by('-start_date')
        user = self.request.user
        if user and user.is_authenticated and hasattr(AcademicYear, 'is_archived'):
            if getattr(user, 'role', '') != 'ADMIN' and not user.is_superuser:
                qs = qs.filter(is_archived=False)
        return qs


class SemesterViewSet(viewsets.ModelViewSet):
    queryset = Semester.objects.select_related('course').all()
    serializer_class = SemesterSerializer
    permission_classes = [IsAdminOrPrincipalReadOnly]
    filterset_fields = ['course', 'semester_number', 'is_active', 'academic_level']


class SubjectViewSet(viewsets.ModelViewSet):
    queryset = Subject.objects.select_related('course', 'course__department').all()
    serializer_class = SubjectSerializer
    permission_classes = [IsAdminOrPrincipalReadOnly]
    filter_backends = [DjangoFilterBackend, SearchFilter]
    filterset_fields = ['course', 'semester_number', 'subject_type', 'is_active']
    search_fields = ['name', 'code']


class AcademicClassViewSet(viewsets.ModelViewSet):
    serializer_class = AcademicClassSerializer
    permission_classes = [IsAdminOrHODOrReadOnly]
    filter_backends = [DjangoFilterBackend, SearchFilter]
    filterset_fields = ['academic_year', 'course', 'year_number', 'is_active', 'academic_level']
    search_fields = ['course__name', 'course__code']

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return AcademicClass.objects.none()
        qs = AcademicClass.objects.select_related('course', 'academic_year')
        user_role = getattr(user, 'role', '')
        if user_role != 'ADMIN' and not user.is_superuser and hasattr(AcademicYear, 'is_archived'):
            qs = qs.filter(academic_year__is_archived=False)

        if user_role == getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD') or user_role == 'HOD':
            from common.utils import get_hod_managed_departments, resolve_hod_stream_context
            managed_depts, _, stream_course = resolve_hod_stream_context(user, self.request)
            all_streams = str(self.request.query_params.get('all_streams', '')).lower() in ('1', 'true', 'yes')
            if stream_course and not all_streams:
                return qs.filter(course=stream_course, is_active=True).distinct()
            if not managed_depts:
                managed_depts = get_hod_managed_departments(user, raise_exception=False)
            if not managed_depts:
                dept = get_safe_hod_department(user)
                managed_depts = [dept] if dept else []
            if not managed_depts:
                return AcademicClass.objects.none()
            if hasattr(AcademicClass, 'department'):
                return qs.filter(Q(department__in=managed_depts) | Q(course__department__in=managed_depts), is_active=True).distinct()
            return qs.filter(course__department__in=managed_depts, is_active=True).distinct()
        if user_role in ['ADMIN', 'PRINCIPAL'] or user.is_superuser:
            from common.utils import resolve_principal_scoped_department
            scoped_d = resolve_principal_scoped_department(user, request=self.request)
            dept_id = self.request.query_params.get('department') or (str(scoped_d.id) if scoped_d else None)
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
            ).filter(
                Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
            ).values_list('academic_class_id', flat=True)
            primary_ids = teacher_profile.primary_classes.values_list('id', flat=True)
            ct_map_ids = AcademicClass.objects.filter(class_teacher_mapping__faculty=user, is_active=True).values_list('id', flat=True)
            return qs.filter(id__in=set(taught_ids) | set(primary_ids) | set(ct_map_ids), is_active=True).distinct()
        if user_role == getattr(getattr(CustomUser, 'Role', None), 'STUDENT', 'STUDENT') or user_role == 'STUDENT':
            return qs.filter(
                student_roster__student__user=user,
                student_roster__status='ENROLLED',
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

    def perform_update(self, serializer):
        user = self.request.user
        user_role = getattr(user, 'role', '')
        if user_role == getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD') or user_role == 'HOD':
            from common.utils import get_hod_managed_department_ids
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False)
            if not managed_ids:
                dept = get_safe_hod_department(user)
                managed_ids = {dept.id} if dept else set()
            course = serializer.validated_data.get('course', getattr(serializer.instance, 'course', None))
            if not managed_ids or (course and getattr(course, 'department_id', None) not in managed_ids):
                raise PermissionDenied(
                    "You cannot modify classes or move courses outside your assigned department."
                )
        serializer.save()