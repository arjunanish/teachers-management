from datetime import date
from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied
from django.db.models import Q
from common.utils import get_active_hod_department
from common.permissions import IsActiveHODUser
from django.utils import timezone
from accounts.models import CustomUser
from .models import AttendanceSession, AttendanceRecord
from rest_framework.views import APIView

from .serializers import (
    AttendanceSessionSerializer,
    BulkAttendanceCreateSerializer,
    
)
class TodayLateComersView(APIView):
    """
    GET /api/v1/attendance/today-late/
    Returns late-coming students belonging to the HOD's active department for today.
    """
    permission_classes = [IsActiveHODUser]

    def get(self, request):
        dept = get_active_hod_department(request.user)
        today = timezone.now().date()

        records = AttendanceRecord.objects.filter(
            status='LATE',
            session__session_date=today if hasattr(AttendanceSession, 'session_date') else today,
            student__department=dept
        ).select_related('student__user', 'session__academic_class')

        data = []
        for r in records:
            cls_name = str(r.session.academic_class) if r.session and r.session.academic_class else "Class"
            data.append({
                "id": str(r.id),
                "name": r.student.user.get_full_name() or r.student.user.username,
                "semester": f"Sem {getattr(r.session.academic_class, 'semester', 1)}",
                "time": r.created_at.strftime("%I:%M %p") if hasattr(r, 'created_at') else "Late",
                "display": f"{r.student.user.get_full_name() or r.student.user.username} - {cls_name}"
            })

        return Response(data, status=status.HTTP_200_OK)

class AttendanceSessionViewSet(viewsets.ModelViewSet):
    queryset = AttendanceSession.objects.select_related(
        'assignment__subject',
        'assignment__academic_class__course__department',
        'assignment__academic_class__academic_year',
        'assignment__teacher__user'
    ).prefetch_related('records__enrollment__student__user').all()
    filterset_fields = ['assignment', 'session_date', 'period_number', 'is_locked']

    def get_serializer_class(self):
        if self.action in ['create', 'bulk_mark']:
            return BulkAttendanceCreateSerializer
        return AttendanceSessionSerializer

    def get_queryset(self):
        user = self.request.user
        if not user.is_authenticated:
            return AttendanceSession.objects.none()

        if user.role == CustomUser.Role.ADMIN:
            return self.queryset

        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            return self.queryset.filter(
                assignment__academic_class__course__department=dept
            )
        if user.role == CustomUser.Role.PRINCIPAL:
            return self.queryset

        if user.role == CustomUser.Role.TEACHER:
            return self.queryset.filter(assignment__teacher__user=user)

        if user.role == CustomUser.Role.STUDENT:
            return self.queryset.filter(
                Q(
                    assignment__course_basket_item__isnull=True,
                    assignment__academic_class__student_roster__student__user=user
                )
                | Q(
                    assignment__course_basket_item__student_enrollments__student_academic_enrollment__student__user=user,
                    assignment__course_basket_item__student_enrollments__status='REGISTERED',
                    assignment__course_basket_item__student_enrollments__student_academic_enrollment__status='ENROLLED'
                )
            ).distinct()

        return AttendanceSession.objects.none()

    def perform_create(self, serializer):
        user = self.request.user
        assignment = serializer.validated_data['assignment']

        if user.role == CustomUser.Role.TEACHER:
            if assignment.teacher.user != user or not assignment.is_active:
                raise PermissionDenied("You are not authorized to mark attendance for this assignment.")
        elif user.role not in [
            CustomUser.Role.ADMIN,
            CustomUser.Role.PRINCIPAL,
            CustomUser.Role.HOD
        ]:
            raise PermissionDenied("Only an authorized subject teacher or administrator can mark attendance.")
        elif user.role == CustomUser.Role.HOD:
            department = get_active_hod_department(user, raise_exception=True)
            if assignment.academic_class.course.department_id != department.id:
                raise PermissionDenied("You cannot mark attendance outside your department.")
        
        serializer.save()

    def perform_update(self, serializer):
        instance = self.get_object()
        if instance.is_locked and self.request.user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.HOD]:
            raise PermissionDenied("This attendance session is locked and cannot be modified.")
        serializer.save()

    @action(detail=True, methods=['patch'], permission_classes=[IsAuthenticated])
    def lock(self, request, pk=None):
        session = self.get_object()
        session.is_locked = True
        session.save(update_fields=['is_locked'])
        return Response({"status": "Session successfully locked."})

    @action(detail=False, methods=['post'], url_path='bulk-mark')
    def bulk_mark(self, request, *args, **kwargs):
        return self.create(request, *args, **kwargs)

    # =========================================================================
    # REAL DATABASE QUERY: GET /api/v1/attendance/sessions/late-comers/
    # =========================================================================
    @action(detail=False, methods=['get'], url_path='late-comers', permission_classes=[IsAuthenticated])
    def late_comers(self, request):
        today = date.today()
        target_date_str = request.query_params.get('date')
        if target_date_str:
            try:
                target_date = date.fromisoformat(target_date_str)
            except ValueError:
                target_date = today
        else:
            target_date = today

        # Fetch sessions for the target date filtered by HOD's department scope
        sessions = self.get_queryset().filter(session_date=target_date)

        # Pull real AttendanceRecord rows marked LATE
        records = AttendanceRecord.objects.filter(
            session__in=sessions,
            status__iexact='LATE'
        ).select_related(
            'enrollment__student__user',
            'enrollment__academic_class',
            'session'
        ).order_by('id')

        results = []
        for rec in records:
            student_user = rec.enrollment.student.user
            name = student_user.get_full_name() or student_user.username
            aclass = rec.enrollment.academic_class
            
            # Determine semester from academic class year_number
            sem = f"S{aclass.year_number * 2 - 1}" if (aclass and hasattr(aclass, 'year_number')) else "S1"
            
            # Use recorded arrival time or session creation time if present
            time_str = "Late"
            if hasattr(rec, 'check_in_time') and rec.check_in_time:
                time_str = rec.check_in_time.strftime("%I:%M %p").lower()
            elif hasattr(rec, 'created_at') and rec.created_at:
                time_str = rec.created_at.strftime("%I:%M %p").lower()

            results.append({
                "id": rec.id,
                "student_id": rec.enrollment.student.id,
                "name": name,
                "semester": sem,
                "time": time_str,
                "roll_number": rec.enrollment.roll_number,
                "display": f"{name} - {sem} - {time_str}"
            })

        return Response(results, status=status.HTTP_200_OK)