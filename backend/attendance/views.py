from datetime import date, timedelta
from django.db import transaction
from django.utils import timezone
from django.db.models import Q
from rest_framework import viewsets, status
from rest_framework.views import APIView
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied

from accounts.models import CustomUser
from common.utils import get_active_hod_department
from common.permissions import IsActiveHODUser
from timetable.models import TimetableSlot
from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment
from .models import AttendanceSession, AttendanceRecord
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
            session__session_date=today,
            enrollment__student__department=dept
        ).select_related('enrollment__student__user', 'session__assignment__academic_class')

        data = []
        for r in records:
            cls_name = str(r.session.assignment.academic_class) if r.session and r.session.assignment else "Class"
            full_name = r.enrollment.student.user.get_full_name() or r.enrollment.student.user.username
            data.append({
                "id": str(r.id),
                "name": full_name,
                "semester": f"Sem {getattr(r.session.assignment.academic_class, 'semester', 1)}",
                "time": r.created_at.strftime("%I:%M %p") if hasattr(r, 'created_at') and r.created_at else "Late",
                "display": f"{full_name} - {cls_name}"
            })

        return Response(data, status=status.HTTP_200_OK)


class AttendanceSessionViewSet(viewsets.ModelViewSet):
    queryset = AttendanceSession.objects.select_related(
        'timetable_slot',
        'assignment__subject',
        'assignment__academic_class__course__department',
        'assignment__academic_class__academic_year',
        'assignment__teacher__user'
    ).prefetch_related('records__enrollment__student__user').all()
    filterset_fields = ['timetable_slot', 'assignment', 'session_date', 'period_number', 'is_locked']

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
            return self.queryset.filter(
                Q(assignment__teacher__user=user) |
                Q(timetable_slot__substitute_teacher__user=user)
            ).distinct()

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
        slot = serializer.validated_data.get('timetable_slot')

        if user.role == CustomUser.Role.TEACHER:
            is_assigned = (assignment.teacher.user == user)
            is_sub = bool(slot and slot.substitute_teacher and slot.substitute_teacher.user == user)
            if not (is_assigned or is_sub) or not assignment.is_active:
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
        user = self.request.user

        # 1. Admin, Principal, and HOD can override the lock window
        is_privileged = user.role in [CustomUser.Role.ADMIN, CustomUser.Role.HOD, CustomUser.Role.PRINCIPAL]

        if not is_privileged:
            # 2. Enforce 24-Hour editing cutoff for regular teachers
            lock_deadline = instance.created_at + timedelta(hours=24)
            if timezone.now() > lock_deadline:
                raise PermissionDenied(
                    "The 24-hour editing window for this attendance session has expired. "
                    "Changes require HOD approval."
                )

            # 3. Check explicit lock flag
            if instance.is_locked:
                raise PermissionDenied("This attendance session is locked and cannot be modified.")

        with transaction.atomic():
            updated_session = serializer.save()

            # 4. Record audit entry if AuditLog is available
            try:
                from common.models import AuditLog
                AuditLog.objects.create(
                    user=user,
                    action="ATTENDANCE_SESSION_UPDATED",
                    module="ATTENDANCE",
                    object_type="AttendanceSession",
                    object_id=str(updated_session.id),
                    metadata={
                        "session_date": updated_session.session_date.isoformat(),
                        "period_number": updated_session.period_number,
                        "updated_by": user.username,
                    }
                )
            except Exception:
                pass

    @action(detail=True, methods=['patch'], permission_classes=[IsAuthenticated])
    def lock(self, request, pk=None):
        session = self.get_object()
        session.is_locked = True
        session.save(update_fields=['is_locked'])
        return Response({"status": "Session successfully locked."})

    @action(detail=False, methods=['post'], url_path='bulk-mark')
    def bulk_mark(self, request, *args, **kwargs):
        return self.create(request, *args, **kwargs)

    @action(detail=False, methods=['get'], url_path='slot-roster', permission_classes=[IsAuthenticated])
    def slot_roster(self, request):
        slot_id = request.query_params.get('slot_id')
        target_date_str = request.query_params.get('date')
        if not slot_id:
            return Response({'detail': 'slot_id query parameter is required.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            slot = TimetableSlot.objects.select_related(
                'period', 'period__academic_year', 'academic_class',
                'teacher_assignment__teacher__user', 'teacher_assignment__subject',
                'substitute_teacher__user', 'course_basket_item'
            ).get(id=slot_id, is_active=True)
        except TimetableSlot.DoesNotExist:
            return Response({'detail': 'Timetable slot not found.'}, status=status.HTTP_404_NOT_FOUND)

        user = request.user
        if user.role == CustomUser.Role.TEACHER:
            is_assigned = (slot.teacher_assignment.teacher.user_id == user.id)
            is_sub = bool(slot.substitute_teacher and slot.substitute_teacher.user_id == user.id)
            if not is_assigned and not is_sub:
                raise PermissionDenied('You are not authorized for this timetable slot.')
        elif user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            if slot.academic_class.course.department_id != dept.id:
                raise PermissionDenied('Slot does not belong to your department.')

        try:
            target_date = date.fromisoformat(target_date_str) if target_date_str else date.today()
        except ValueError:
            target_date = date.today()

        already_recorded = AttendanceSession.objects.filter(timetable_slot=slot, session_date=target_date).exists()
        assignment = slot.teacher_assignment

        if slot.course_basket_item_id:
            enrollments = StudentAcademicEnrollment.objects.filter(
                status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
                subject_registrations__course_basket_item_id=slot.course_basket_item_id,
                subject_registrations__status=StudentSubjectEnrollment.Status.REGISTERED
            ).select_related('student__user', 'academic_class').distinct().order_by('roll_number')
        else:
            enrollments = StudentAcademicEnrollment.objects.filter(
                academic_class=slot.academic_class,
                status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
            ).select_related('student__user', 'academic_class').order_by('roll_number')

        roster_data = [
            {
                'id': e.id,
                'roll_number': e.roll_number,
                'student_name': e.student.user.get_full_name() or e.student.user.username,
                'academic_class_name': str(e.academic_class),
            }
            for e in enrollments
        ]

        return Response({
            'slot_id': slot.id,
            'assignment_id': assignment.id,
            'subject_code': assignment.subject.code,
            'subject_name': assignment.subject.name,
            'academic_class_id': slot.academic_class.id,
            'academic_class_name': str(slot.academic_class),
            'period_number': slot.period.period_number,
            'start_time': slot.period.start_time.strftime('%H:%M') if slot.period.start_time else None,
            'end_time': slot.period.end_time.strftime('%H:%M') if slot.period.end_time else None,
            'slot_type': slot.slot_type,
            'already_recorded': already_recorded,
            'session_date': target_date.isoformat(),
            'roster': roster_data
        }, status=status.HTTP_200_OK)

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

        sessions = self.get_queryset().filter(session_date=target_date)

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
            sem = f"S{aclass.year_number * 2 - 1}" if (aclass and hasattr(aclass, 'year_number')) else "S1"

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

    @action(detail=False, methods=['get'], url_path='my-history', permission_classes=[IsAuthenticated])
    def my_history(self, request):
        """
        GET /api/v1/attendance/sessions/my-history/?assignment_id=X&date_from=Y&date_to=Z
        Returns past attendance sessions conducted by the authenticated teacher,
        including attendance counts, percentages, and edit eligibility flags.
        """
        user = request.user
        qs = self.get_queryset()

        assignment_id = request.query_params.get('assignment_id')
        date_from = request.query_params.get('date_from')
        date_to = request.query_params.get('date_to')

        if assignment_id:
            qs = qs.filter(assignment_id=assignment_id)
        if date_from:
            qs = qs.filter(session_date__gte=date_from)
        if date_to:
            qs = qs.filter(session_date__lte=date_to)

        sessions = qs.order_by('-session_date', '-period_number')[:50]
        now = timezone.now()

        results = []
        for s in sessions:
            records = s.records.all()
            total = records.count()
            present = records.filter(status='PRESENT').count()
            late = records.filter(status='LATE').count()
            absent = records.filter(status='ABSENT').count()

            # Check if within 24-hour edit window
            can_edit = (
                not s.is_locked and
                (now <= s.created_at + timedelta(hours=24))
            )

            results.append({
                "id": s.id,
                "session_date": s.session_date.isoformat(),
                "period_number": s.period_number,
                "subject_code": s.assignment.subject.code if s.assignment and s.assignment.subject else "—",
                "subject_name": s.assignment.subject.name if s.assignment and s.assignment.subject else "—",
                "class_name": str(s.assignment.academic_class) if s.assignment and s.assignment.academic_class else "—",
                "is_locked": s.is_locked,
                "can_edit": can_edit,
                "total_students": total,
                "present_count": present,
                "late_count": late,
                "absent_count": absent,
                "attendance_percentage": round(((present + late) / total * 100), 1) if total > 0 else 0.0,
                "created_at": s.created_at.strftime("%I:%M %p, %d %b %Y") if hasattr(s, 'created_at') and s.created_at else "",
            })

        return Response(results, status=status.HTTP_200_OK)