

from django.db.models import Q
from rest_framework import viewsets, permissions, status
from rest_framework.decorators import action
from rest_framework.response import Response

from accounts.models import CustomUser
from academics.views import get_active_hod_department
from faculty.models import TeacherProfile
from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment
from timetable.models import Classroom, PeriodDefinition, TimetableSlot
from timetable.serializers import (
    ClassroomSerializer,
    PeriodDefinitionSerializer,
    TimetableSlotReadSerializer,
    TimetableSlotWriteSerializer,
)
from timetable.services import TimetableConflictService

class IsHODOrAdminOrReadOnly(permissions.BasePermission):
    def has_permission(self, request, view):
        if request.method in permissions.SAFE_METHODS:
            return bool(request.user and request.user.is_authenticated)
        return bool(
            request.user and request.user.is_authenticated and
            request.user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL, CustomUser.Role.HOD]
        )
class ClassroomViewSet(viewsets.ModelViewSet):
    serializer_class = ClassroomSerializer
    permission_classes = [IsHODOrAdminOrReadOnly]

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return Classroom.objects.none()

        qs = Classroom.objects.select_related('department').filter(is_active=True)

        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return qs

        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=False)
            if dept:
                # Department classrooms or shared college halls (department=None)
                return qs.filter(Q(department=dept) | Q(department__isnull=True))
            return Classroom.objects.none()

        # Teachers and Students can view active rooms
        return qs


class PeriodDefinitionViewSet(viewsets.ModelViewSet):
    serializer_class = PeriodDefinitionSerializer
    permission_classes = [IsHODOrAdminOrReadOnly]
    filterset_fields = ['academic_year', 'day_of_week', 'is_break']

    def get_queryset(self):
        return PeriodDefinition.objects.select_related('academic_year').all()

    def get_permissions(self):
        if self.action in ['create', 'update', 'partial_update', 'destroy']:
            if self.request.user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
                self.permission_classes = [permissions.IsAdminUser]
        return super().get_permissions()


class TimetableSlotViewSet(viewsets.ModelViewSet):
    permission_classes = [IsHODOrAdminOrReadOnly]
    filterset_fields = ['period', 'slot_type', 'academic_class', 'course_category', 'classroom']

    def get_serializer_class(self):
        if self.action in ['create', 'update', 'partial_update']:
            return TimetableSlotWriteSerializer
        return TimetableSlotReadSerializer

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return TimetableSlot.objects.none()

        qs = TimetableSlot.objects.select_related(
            'period',
            'period__academic_year',
            'classroom',
            'academic_class',
            'academic_class__course__department',
            'teacher_assignment__teacher__user',
            'teacher_assignment__subject',
            'course_basket_item__course_basket'
        ).filter(is_active=True)

        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return qs

        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=False)
            if not dept:
                return TimetableSlot.objects.none()
            # Slots where the home/offering class belongs to the HOD's department
            return qs.filter(academic_class__course__department=dept)

        if user.role == CustomUser.Role.TEACHER:
            teacher_profile = getattr(user, 'teacher_profile', None)
            if not teacher_profile:
                return TimetableSlot.objects.none()
            return qs.filter(teacher_assignment__teacher=teacher_profile, teacher_assignment__is_active=True)

        if user.role == CustomUser.Role.STUDENT:
            return self._get_student_schedule_queryset(user, qs)

        return TimetableSlot.objects.none()

    def _get_student_schedule_queryset(self, user, base_qs):
        # 1. Core slots for the student's enrolled academic classes
        enrolled_class_ids = StudentAcademicEnrollment.objects.filter(
            student__user=user,
            status='ENROLLED'
        ).values_list('academic_class_id', flat=True)

        # 2. Elective basket slots for the specific basket items the student selected
        enrolled_basket_item_ids = StudentSubjectEnrollment.objects.filter(
            student_academic_enrollment__student__user=user,
            status='REGISTERED',
            course_basket_item__isnull=False
        ).values_list('course_basket_item_id', flat=True)

        return base_qs.filter(
            Q(slot_type=TimetableSlot.SlotType.CORE, academic_class_id__in=enrolled_class_ids) |
            Q(slot_type=TimetableSlot.SlotType.BASKET_ELECTIVE, course_basket_item_id__in=enrolled_basket_item_ids)
        ).distinct()

    @action(detail=False, methods=['post'], url_path='check-conflict')
    def check_conflict(self, request):
        """
        Dry-run conflict validation endpoint.
        """
        serializer = TimetableSlotWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        conflicts = TimetableConflictService.check_conflicts(
            period=data.get('period'),
            teacher_assignment=data.get('teacher_assignment'),
            slot_type=data.get('slot_type'),
            academic_class=data.get('academic_class'),
            course_basket_item=data.get('course_basket_item'),
            classroom=data.get('classroom'),
            instance_id=request.data.get('id')
        )

        return Response({
            'has_conflicts': len(conflicts) > 0,
            'conflict_count': len(conflicts),
            'conflicts': conflicts
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='my-schedule')
    def my_schedule(self, request):
        """
        Unified endpoint returning the authenticated user's schedule.
        Works for Teachers (their assigned periods) and Students (Core + Registered Electives).
        """
        qs = self.get_queryset().order_by('period__day_of_week', 'period__period_number')
        serializer = TimetableSlotReadSerializer(qs, many=True)
        return Response({
            'count': qs.count(),
            'schedule': serializer.data
        }, status=status.HTTP_200_OK)