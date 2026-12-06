from datetime import date, timedelta
from django.db import transaction
from django.utils import timezone
from django.db.models import Q
from django.core.exceptions import ValidationError
from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied

from accounts.models import CustomUser
from academics.models import AcademicClass, CourseBasket
from faculty.models import (
    ApprovalStatusChoices,
    FacultyLeaveRequest,
    FacultyLeaveSubstitution,
    TeacherAssignment,
)
from common.utils import get_active_hod_department, get_admin_enabled_semesters_for_class
from timetable.models import TimetableSlot
from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment
from ..models import AttendanceSession, AttendanceRecord
from ..serializers import (
    AttendanceSessionSerializer,
    BulkAttendanceCreateSerializer,
)
from ..services import (
    DAY_TO_CODE,
    is_session_editable_by_teacher,
    resolve_period_leave_authority,
    resolve_period_timing,
    resolve_substitution_context,
    sync_digital_logbook_entry,
)


def _is_assignment_attendance_open(assignment):
    if not assignment or not getattr(assignment, 'is_active', True):
        return False

    approval_status = getattr(assignment, 'approval_status', 'APPROVED')
    if approval_status and str(approval_status).upper() not in ('APPROVED', 'ACTIVE'):
        return False

    ac = getattr(assignment, 'academic_class', None)
    if ac:
        if getattr(ac, 'is_active', True) is False:
            return False
        if getattr(ac, 'attendance_enabled', True) is False:
            return False
        course = getattr(ac, 'course', None)
        if course:
            if getattr(course, 'is_active', True) is False:
                return False
            dept = getattr(course, 'department', None)
            if dept and getattr(dept, 'is_active', True) is False:
                return False

    basket_item = getattr(assignment, 'course_basket_item', None)
    if basket_item:
        if getattr(basket_item, 'is_active', True) is False:
            return False
        basket = getattr(basket_item, 'course_basket', None)
        if basket and getattr(basket, 'is_active', True) is False:
            return False

    return True


def _resolve_assignment_semester(assignment):
    sub = getattr(assignment, 'subject', None)
    ac = getattr(assignment, 'academic_class', None)
    basket_item = getattr(assignment, 'course_basket_item', None)
    basket = getattr(basket_item, 'course_basket', None) if basket_item else None
    sem = (
        getattr(basket, 'semester_number', None)
        or getattr(basket_item, 'semester_number', None)
        or getattr(sub, 'semester_number', None)
        or (getattr(ac, 'active_semester', None) if ac else None)
        or ((ac.year_number * 2 - 1) if (ac and ac.year_number) else 1)
    )
    return int(sem or 1)


def _resolve_assignment_year(assignment, sem_num):
    ac = getattr(assignment, 'academic_class', None)
    if ac and getattr(ac, 'year_number', None):
        return int(ac.year_number)
    return (sem_num - 1) // 2 + 1


class AttendanceSessionViewSet(viewsets.ModelViewSet):
    queryset = AttendanceSession.objects.select_related(
        'timetable_slot__period',
        'assignment__subject',
        'assignment__academic_class__course__department',
        'assignment__academic_class__academic_year',
        'assignment__teacher__user',
        'academic_class__course__department',
        'substitute_teacher__user',
        'leave_substitution__leave_request__requester__user',
        'unlocked_by',
        'log_entry',
    ).prefetch_related('records__enrollment__student__user').all()
    filterset_fields = ['timetable_slot', 'assignment', 'session_date', 'period_number', 'is_locked', 'session_type']

    def get_serializer_class(self):
        if self.action in ['create', 'bulk_mark', 'update', 'partial_update']:
            return BulkAttendanceCreateSerializer
        return AttendanceSessionSerializer

    def get_queryset(self):
        user = self.request.user
        if not user.is_authenticated:
            return AttendanceSession.objects.none()

        if user.role == CustomUser.Role.ADMIN:
            return self.queryset

        if user.role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            dept = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
            return self.queryset.filter(
                Q(assignment__academic_class__course__department_id__in=managed_ids)
                | Q(academic_class__course__department_id__in=managed_ids)
                | Q(assignment__teacher__user=user)
                | Q(timetable_slot__substitute_teacher__user=user)
                | Q(substitute_teacher__user=user)
                | Q(leave_substitution__substitute_teacher__user=user)
                | Q(marked_by=user)
            ).distinct()

        if user.role == CustomUser.Role.PRINCIPAL:
            return self.queryset

        if user.role == CustomUser.Role.TEACHER:
            return self.queryset.filter(
                Q(assignment__teacher__user=user) |
                Q(timetable_slot__substitute_teacher__user=user) |
                Q(substitute_teacher__user=user) |
                Q(leave_substitution__substitute_teacher__user=user) |
                Q(academic_class__class_teacher__user=user) |
                Q(marked_by=user)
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
        session_date = serializer.validated_data.get('session_date')
        period_number = serializer.validated_data.get('period_number')

        if user.role == CustomUser.Role.TEACHER:
            sub_teacher = serializer.validated_data.get('_resolved_substitute_teacher')
            authority = resolve_period_leave_authority(
                assignment,
                session_date,
                period_number=period_number,
                slot=slot,
            )
            effective_sub = sub_teacher or authority.get('substitute_teacher')
            is_sub = bool(
                (effective_sub and effective_sub.user_id == user.id)
                or (slot and slot.substitute_teacher and slot.substitute_teacher.user_id == user.id)
            )
            is_assigned = bool(assignment.teacher and assignment.teacher.user_id == user.id)
            if not is_assigned and not is_sub:
                raise PermissionDenied("You are not authorized to mark attendance for this assignment.")
            if not assignment.is_active:
                raise PermissionDenied("This teaching assignment is currently inactive.")
            if not _is_assignment_attendance_open(assignment):
                raise PermissionDenied("Attendance is currently disabled for this subject or semester.")
        elif user.role not in [
            CustomUser.Role.ADMIN,
            CustomUser.Role.PRINCIPAL,
            CustomUser.Role.HOD
        ]:
            raise PermissionDenied("Only an authorized subject teacher or administrator can mark attendance.")
        elif user.role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            department = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {department.id}
            is_own_teaching = bool(assignment.teacher and assignment.teacher.user_id == user.id)
            if not is_own_teaching and assignment.academic_class.course.department_id not in managed_ids:
                raise PermissionDenied("You cannot mark attendance outside your department.")

        created_session = serializer.save()
        sync_digital_logbook_entry(created_session)
        # Clear any pending substitute notification once the substitute teacher records attendance
        if created_session.substitute_teacher_id and created_session.session_date:
            try:
                from notifications.models import Notification
                sub_user = getattr(created_session.substitute_teacher, 'user', None)
                if sub_user:
                    Notification.objects.filter(
                        recipient=sub_user,
                        notification_type=Notification.NotificationType.SYSTEM,
                        title="Substitute Class Assigned",
                        is_read=False,
                        message__icontains=created_session.session_date.isoformat(),
                    ).filter(
                        message__icontains=f"(Period {created_session.period_number})"
                    ).update(is_read=True)
            except Exception:
                pass

    def perform_update(self, serializer):
        instance = self.get_object()
        user = self.request.user

        is_privileged = user.role in [CustomUser.Role.ADMIN, CustomUser.Role.HOD, CustomUser.Role.PRINCIPAL]

        if user.role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            department = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {department.id}
            is_own_teaching = bool(instance.assignment and instance.assignment.teacher and instance.assignment.teacher.user_id == user.id)
            target_class = instance.academic_class or (instance.assignment.academic_class if instance.assignment else None)
            if not is_own_teaching and target_class and target_class.course.department_id not in managed_ids:
                raise PermissionDenied("You cannot edit attendance outside your department.")
        elif not is_privileged:
            if instance.assignment and not _is_assignment_attendance_open(instance.assignment):
                raise PermissionDenied("Attendance editing is currently disabled for this subject or semester.")

            can_edit, is_locked_eff, expired_24h, _deadline = is_session_editable_by_teacher(instance)
            if instance.is_locked:
                raise PermissionDenied("This attendance session is locked and cannot be modified.")
            if expired_24h or not can_edit:
                raise PermissionDenied(
                    "The 24-hour editing window for this attendance session has expired. "
                    "Changes require HOD unlock."
                )

            if instance.assignment:
                authority = resolve_period_leave_authority(
                    instance.assignment,
                    instance.session_date,
                    period_number=instance.period_number,
                    slot=instance.timetable_slot,
                )
                is_assigned = bool(instance.assignment.teacher and instance.assignment.teacher.user_id == user.id)
                effective_sub = authority.get('substitute_teacher') or instance.substitute_teacher
                is_sub = bool(effective_sub and effective_sub.user_id == user.id)
                if authority.get('is_substituted') and is_assigned and not is_sub:
                    raise PermissionDenied(
                        "You cannot edit attendance for a period covered by a substitute teacher while you are on leave."
                    )
                if authority.get('absent_on_leave') and is_assigned and not is_sub:
                    raise PermissionDenied("You cannot edit attendance while on approved leave.")

        with transaction.atomic():
            updated_session = serializer.save()
            sync_digital_logbook_entry(updated_session)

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

    @action(detail=True, methods=['patch', 'post'], permission_classes=[IsAuthenticated])
    def lock(self, request, pk=None):
        user = request.user
        if user.role not in [CustomUser.Role.HOD, CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            raise PermissionDenied("Only HOD, Principal, or Admin can lock attendance sessions.")

        session = self.get_object()
        if user.role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            dept = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
            target_class = session.academic_class or (session.assignment.academic_class if session.assignment else None)
            assign_target_dept_id = getattr(session.assignment, 'target_department_id', None) if session.assignment else None
            if target_class and target_class.course.department_id not in managed_ids and assign_target_dept_id not in managed_ids:
                raise PermissionDenied("This session does not belong to your department.")

        session.is_locked = True
        session.unlocked_at = None
        session.unlocked_by = None
        session.save(update_fields=['is_locked', 'unlocked_at', 'unlocked_by', 'updated_at'])

        try:
            from common.models import AuditLog
            AuditLog.objects.create(
                user=user,
                action="ATTENDANCE_SESSION_LOCKED",
                module="ATTENDANCE",
                object_type="AttendanceSession",
                object_id=str(session.id),
                metadata={"locked_by": user.username, "session_date": session.session_date.isoformat()}
            )
        except Exception:
            pass

        return Response({
            "status": "Session successfully locked.",
            "message": "Attendance session locked.",
            "session_id": session.id,
            "is_locked": True,
            "can_edit": False,
        }, status=status.HTTP_200_OK)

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
            from common.utils import get_hod_managed_department_ids
            dept = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
            assign_target_dept_id = getattr(slot.teacher_assignment, 'target_department_id', None) if slot.teacher_assignment else None
            if slot.academic_class.course.department_id not in managed_ids and assign_target_dept_id not in managed_ids:
                raise PermissionDenied('Slot does not belong to your department.')

        try:
            target_date = date.fromisoformat(target_date_str) if target_date_str else date.today()
        except ValueError:
            target_date = date.today()

        already_recorded = AttendanceSession.objects.filter(timetable_slot=slot, session_date=target_date).exists()
        assignment = slot.teacher_assignment
        leave_auth = resolve_period_leave_authority(
            assignment,
            target_date,
            period_number=slot.period.period_number if slot.period else None,
            slot=slot,
        )
        blocked_by_leave = False
        blocked_reason = ''
        if user.role == CustomUser.Role.TEACHER and assignment.teacher and assignment.teacher.user_id == user.id:
            sub_p = leave_auth.get('substitute_teacher')
            if not sub_p or sub_p.user_id != user.id:
                if leave_auth.get('is_substituted'):
                    sub_n = (sub_p.user.get_full_name() or sub_p.user.username) if (sub_p and sub_p.user) else 'substitute faculty'
                    blocked_by_leave = True
                    blocked_reason = f"You are on approved leave and Period {slot.period.period_number} is covered by {sub_n}."
                elif leave_auth.get('absent_on_leave'):
                    blocked_by_leave = True
                    blocked_reason = "You are on approved leave for this date and cannot mark attendance."

        from common.utils import get_assignment_target_students_queryset
        enrollments = get_assignment_target_students_queryset(assignment)

        roster_data = [
            {
                'id': e.id,
                'roll_number': e.roll_number,
                'admission_number': getattr(e.student, 'admission_number', '') or '',
                'student_name': e.student.user.get_full_name() or e.student.user.username,
                'username': e.student.user.username,
                'email': e.student.user.email,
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
            'blocked_by_leave': blocked_by_leave,
            'blocked_reason': blocked_reason,
            'can_edit': not blocked_by_leave,
            'is_substitution': bool(leave_auth.get('is_substituted')),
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
            'enrollment__academic_class__course',
            'enrollment__academic_class__academic_year',
            'session__academic_class__course',
            'session__academic_class__academic_year',
            'session__assignment__academic_class__course',
            'session__assignment__academic_class__academic_year'
        ).order_by('id')

        results = []
        for rec in records:
            student_user = rec.enrollment.student.user
            name = student_user.get_full_name() or student_user.username
            cls_obj = rec.session.academic_class or (rec.session.assignment.academic_class if rec.session and rec.session.assignment else None) or (rec.enrollment.academic_class if rec.enrollment else None)
            course_code = cls_obj.course.code if cls_obj and cls_obj.course else "BCA"
            course_name = cls_obj.course.name if cls_obj and cls_obj.course else ""
            year_num = cls_obj.year_number if cls_obj and hasattr(cls_obj, 'year_number') else 1
            year_of_study = f"Year {year_num}"
            admission_batch = cls_obj.academic_year.name if cls_obj and cls_obj.academic_year else ""
            sem_num = getattr(cls_obj, 'current_semester', None) or (year_num * 2 - 1)
            semester = f"Sem {sem_num}"
            academic_class_id = cls_obj.id if cls_obj else None
            class_name = f"{course_code} {semester}" if course_code else str(cls_obj)
            cohort_display = f"{course_code} · {year_of_study} · {semester}"

            time_str = "Late"
            if rec.late_time:
                time_str = rec.late_time.strftime("%I:%M %p").lstrip('0')
            elif hasattr(rec, 'check_in_time') and rec.check_in_time:
                time_str = rec.check_in_time.strftime("%I:%M %p").lstrip('0')
            elif hasattr(rec, 'created_at') and rec.created_at:
                time_str = rec.created_at.strftime("%I:%M %p").lstrip('0')

            display = f"{name} — {cohort_display} · Late at {time_str}"

            results.append({
                "id": rec.id,
                "student_id": rec.enrollment.student.id,
                "name": name,
                "course_code": course_code,
                "course_name": course_name,
                "class_name": class_name,
                "year_of_study": year_of_study,
                "admission_batch": admission_batch,
                "semester_number": sem_num,
                "semester": semester,
                "cohort_display": cohort_display,
                "academic_class_id": academic_class_id,
                "time": time_str,
                "arrival_time": time_str,
                "late_time": rec.late_time.strftime("%H:%M") if rec.late_time else None,
                "roll_number": rec.enrollment.roll_number,
                "display": display
            })

        return Response(results, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='my-history', permission_classes=[IsAuthenticated])
    def my_history(self, request):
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

        sessions = qs.order_by('-session_date', '-period_number', '-id')[:60]
        now = timezone.now()
        is_privileged = user.role in [CustomUser.Role.HOD, CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]

        results = []
        for s in sessions:
            records = s.records.all()
            total = records.count()
            present = records.filter(status='PRESENT').count()
            late = records.filter(status='LATE').count()
            absent = records.filter(status='ABSENT').count()

            can_edit, is_locked_effective, expired_24h, _deadline = is_session_editable_by_teacher(s, now=now)
            is_sub = bool(
                (s.substitute_teacher_id and s.assignment_id and s.substitute_teacher_id != s.assignment.teacher_id)
                or s.leave_substitution_id
            )
            absent_teacher_name = None
            substitute_teacher_name = None
            is_absent_original = False
            if is_sub:
                if s.substitute_teacher and s.substitute_teacher.user:
                    substitute_teacher_name = s.substitute_teacher.user.get_full_name() or s.substitute_teacher.user.username
                if s.assignment and s.assignment.teacher and s.assignment.teacher.user:
                    absent_teacher_name = s.assignment.teacher.user.get_full_name() or s.assignment.teacher.user.username
                    if user.role == CustomUser.Role.TEACHER and s.assignment.teacher.user_id == user.id and (
                        not s.substitute_teacher or s.substitute_teacher.user_id != user.id
                    ):
                        is_absent_original = True
                        can_edit = False

            log_entry = getattr(s, 'log_entry', None)
            timing = resolve_period_timing(
                s.period_number,
                slot=s.timetable_slot,
                academic_class=s.academic_class or (s.assignment.academic_class if s.assignment else None),
                target_date=s.session_date,
            )

            results.append({
                "id": s.id,
                "assignment_id": s.assignment_id,
                "session_date": s.session_date.isoformat(),
                "period_number": s.period_number,
                "period_timing": timing,
                "subject_code": s.assignment.subject.code if s.assignment and s.assignment.subject else "—",
                "subject_name": s.assignment.subject.name if s.assignment and s.assignment.subject else "—",
                "class_name": str(s.academic_class or (s.assignment.academic_class if s.assignment else "—")),
                "is_locked": is_locked_effective,
                "db_is_locked": s.is_locked,
                "expired_24h": expired_24h,
                "can_edit": can_edit if not is_privileged else True,
                "can_unlock": is_privileged,
                "is_substitution": is_sub,
                "substitute_teacher_name": substitute_teacher_name,
                "absent_teacher_name": absent_teacher_name,
                "leave_status": "Leave" if is_absent_original else None,
                "blocked_by_leave": is_absent_original,
                "log_entry_id": log_entry.id if log_entry else None,
                "unlocked_at": s.unlocked_at.isoformat() if s.unlocked_at else None,
                "total_students": total,
                "present_count": present,
                "late_count": late,
                "absent_count": absent,
                "attendance_percentage": round(((present + late) / total * 100), 1) if total > 0 else 0.0,
                "created_at": s.created_at.strftime("%I:%M %p, %d %b %Y") if hasattr(s, 'created_at') and s.created_at else "",
            })

        return Response(results, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='class-register', permission_classes=[IsAuthenticated])
    def class_register(self, request):
        user = request.user
        target_date_str = request.query_params.get('date')
        requested_sem_raw = request.query_params.get('semester') or request.query_params.get('semester_number')

        if target_date_str:
            try:
                target_date = date.fromisoformat(target_date_str)
            except ValueError:
                target_date = timezone.now().date()
        else:
            target_date = timezone.now().date()

        from faculty.models import ClassTeacherAssignment

        class_id = request.query_params.get('class_id') or request.query_params.get('academic_class_id')
        base_class = None
        if class_id:
            base_class = AcademicClass.objects.filter(id=class_id).select_related('course__department', 'academic_year').first()
            if not base_class:
                return Response({'detail': 'Academic class not found.'}, status=status.HTTP_404_NOT_FOUND)
            if user.role == CustomUser.Role.STUDENT:
                raise PermissionDenied("Students are not authorized to view the class register.")
            elif user.role == CustomUser.Role.TEACHER:
                is_ct = (
                    (base_class.class_teacher and base_class.class_teacher.user == user) or
                    ClassTeacherAssignment.objects.filter(academic_class=base_class, faculty=user).exists()
                )
                if not is_ct:
                    raise PermissionDenied("You are not the designated Class Teacher for this class.")
            elif user.role == CustomUser.Role.HOD:
                dept = get_active_hod_department(user, raise_exception=True)
                if base_class.course.department_id != dept.id:
                    raise PermissionDenied("Class does not belong to your department.")
            elif user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
                raise PermissionDenied("Unauthorized to view class register.")
        elif user.role == CustomUser.Role.TEACHER:
            ct_assign = ClassTeacherAssignment.objects.filter(faculty=user, academic_class__is_active=True).select_related('academic_class__course__department', 'academic_class__academic_year').first()
            base_class = ct_assign.academic_class if ct_assign else AcademicClass.objects.filter(class_teacher__user=user, is_active=True).select_related('course__department', 'academic_year').first()
            if not base_class:
                ta = TeacherAssignment.objects.filter(teacher__user=user, is_active=True).select_related('academic_class__course__department', 'academic_class__academic_year').first()
                if ta:
                    base_class = ta.academic_class
        elif user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            base_class = AcademicClass.objects.filter(course__department=dept, is_active=True).select_related('course__department', 'academic_year').first()
        elif user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            base_class = AcademicClass.objects.filter(is_active=True).select_related('course__department', 'academic_year').first()
        else:
            raise PermissionDenied("Unauthorized to view class register.")

        if not base_class:
            return Response({'detail': 'No class assigned to current user.'}, status=status.HTTP_404_NOT_FOUND)

        if requested_sem_raw and str(requested_sem_raw).isdigit():
            sem_num = int(requested_sem_raw)
        elif getattr(base_class, 'active_semester', None):
            sem_num = int(base_class.active_semester)
        else:
            sem_num = (base_class.year_number * 2 - 1) if base_class.year_number else 1

        target_year_for_sem = (sem_num - 1) // 2 + 1
        target_class = (
            AcademicClass.objects.filter(
                course_id=base_class.course_id,
                academic_year_id=base_class.academic_year_id,
                year_number=target_year_for_sem,
                is_active=True
            ).select_related('course__department', 'academic_year').first()
            or base_class
        )

        enrollments = target_class.student_roster.filter(
            status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, 'ACTIVE']
        ).select_related('student__user').order_by('roll_number')

        if not enrollments.exists():
            enrollments = StudentAcademicEnrollment.objects.filter(
                academic_class__course_id=target_class.course_id,
                academic_class__academic_year_id=target_class.academic_year_id,
                status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, 'ACTIVE']
            ).select_related('student__user').order_by('roll_number')

        unique_enrollments = []
        seen_students = set()
        for enr in enrollments:
            if enr.student_id not in seen_students:
                seen_students.add(enr.student_id)
                unique_enrollments.append(enr)

        total_students = len(unique_enrollments)

        raw_class_sessions = AttendanceSession.objects.filter(
            Q(academic_class=target_class) |
            Q(timetable_slot__academic_class=target_class) |
            Q(assignment__academic_class=target_class)
        ).distinct()

        sem_tag = f"[SEM:{sem_num}]"
        sem_basket = CourseBasket.objects.filter(
            academic_class=target_class,
            semester_number=sem_num
        ).first()
        odd_sem_for_year = (target_class.year_number * 2 - 1) if target_class.year_number else 1

        lecture_sem_q = (
            Q(assignment__subject__semester_number=sem_num) |
            Q(assignment__course_basket_item__course_basket__semester_number=sem_num)
        )
        daily_sem_q = Q(assignment__isnull=True, remarks__contains=sem_tag)

        if sem_basket and sem_basket.registration_start:
            daily_sem_q |= Q(
                assignment__isnull=True,
                session_date__gte=sem_basket.registration_start.date()
            ) & ~Q(remarks__contains="[SEM:")
        elif sem_num == odd_sem_for_year:
            daily_sem_q |= Q(assignment__isnull=True) & ~Q(remarks__contains="[SEM:")

        class_sessions = raw_class_sessions.filter(lecture_sem_q | daily_sem_q).distinct()

        today_session = (
            class_sessions.filter(session_date=target_date, session_type=AttendanceSession.SessionType.CLASS_DAILY).first() or
            class_sessions.filter(session_date=target_date).order_by('-period_number').first()
        )
        today_records = today_session.records.all() if today_session else AttendanceRecord.objects.none()
        today_record_map = {r.enrollment_id: r for r in today_records}

        present_today = today_records.filter(status__in=['PRESENT', 'LATE']).count()
        late_today = today_records.filter(status='LATE').count()
        absent_today = today_records.filter(status='ABSENT').count()
        marked_today = today_records.count()
        today_pct = round((present_today / marked_today * 100), 1) if marked_today > 0 else 0.0

        first_of_month = target_date.replace(day=1)
        month_sessions = class_sessions.filter(session_date__gte=first_of_month, session_date__lte=target_date)
        month_records = AttendanceRecord.objects.filter(session__in=month_sessions)
        total_month_recs = month_records.count()
        present_month_recs = month_records.filter(status__in=['PRESENT', 'LATE']).count()
        monthly_pct = round((present_month_recs / total_month_recs * 100), 1) if total_month_recs > 0 else 0.0

        past_sessions = class_sessions.filter(session_date__lte=target_date)

        student_list = []
        shortage_list = []

        now = timezone.now()
        can_edit = True
        if today_session:
            can_edit = (not today_session.is_locked) and (now <= today_session.created_at + timedelta(hours=24))

        for enr in unique_enrollments:
            student_obj = enr.student
            user_obj = student_obj.user
            adm_no = getattr(student_obj, 'admission_number', None) or f'BCA{enr.roll_number}'

            today_rec = today_record_map.get(enr.id)
            today_status = today_rec.status if today_rec else 'NOT_MARKED'
            today_late_time = today_rec.late_time.strftime("%I:%M %p").lstrip('0') if (today_rec and today_rec.late_time) else None
            today_remarks = today_rec.remarks if today_rec else ''

            enr_records = AttendanceRecord.objects.filter(enrollment=enr, session__in=past_sessions)
            enr_total = enr_records.count()
            enr_present = enr_records.filter(status__in=['PRESENT', 'LATE']).count()
            enr_late = enr_records.filter(status='LATE').count()
            enr_absent = enr_records.filter(status='ABSENT').count()
            enr_pct = round((enr_present / enr_total * 100), 1) if enr_total > 0 else 0.0

            is_shortage = enr_total >= 5 and enr_pct < 75.0

            item = {
                'enrollment_id': enr.id,
                'roll_number': enr.roll_number,
                'student_id': adm_no,
                'admission_number': adm_no,
                'name': user_obj.get_full_name() or user_obj.username,
                'username': user_obj.username,
                'email': user_obj.email,
                'today_status': today_status,
                'today_late_time': today_late_time,
                'remarks': today_remarks,
                'attendance_percentage': enr_pct,
                'total_sessions': enr_total,
                'present_count': enr_present,
                'late_count': enr_late,
                'absent_count': enr_absent,
                'total_conducted': enr_total,
                'is_shortage': is_shortage
            }
            student_list.append(item)
            if is_shortage:
                shortage_list.append(item)

        daily_chart = []
        distinct_dates = list(month_sessions.values_list('session_date', flat=True).distinct().order_by('session_date'))
        for d in distinct_dates:
            day_recs = AttendanceRecord.objects.filter(session__session_date=d, session__in=month_sessions)
            d_tot = day_recs.count()
            d_pres = day_recs.filter(status__in=['PRESENT', 'LATE']).count()
            d_late = day_recs.filter(status='LATE').count()
            d_abs = day_recs.filter(status='ABSENT').count()
            d_pct = round((d_pres / d_tot * 100), 1) if d_tot > 0 else 0.0
            daily_chart.append({
                'date': d.isoformat(),
                'day_label': d.strftime('%d %b'),
                'present': d_pres,
                'late': d_late,
                'absent': d_abs,
                'percentage': d_pct
            })

        date_wise_history = []
        for s in class_sessions.order_by('-session_date', '-period_number')[:20]:
            s_recs = s.records.all()
            s_tot = s_recs.count()
            s_pres = s_recs.filter(status__in=['PRESENT', 'LATE']).count()
            s_late = s_recs.filter(status='LATE').count()
            s_abs = s_recs.filter(status='ABSENT').count()
            s_can_edit = (not s.is_locked) and (now <= s.created_at + timedelta(hours=24))
            date_wise_history.append({
                'session_id': s.id,
                'date': s.session_date.isoformat(),
                'period': s.period_number,
                'subject': s.assignment.subject.name if s.assignment and s.assignment.subject else f'Class Attendance (Sem {sem_num})',
                'present': s_pres,
                'late': s_late,
                'absent': s_abs,
                'percentage': round((s_pres / s_tot * 100), 1) if s_tot > 0 else 0.0,
                'can_edit': s_can_edit,
                'is_locked': s.is_locked
            })

        response_data = {
            'class_info': {
                'id': target_class.id,
                'name': str(target_class),
                'course_code': target_class.course.code if target_class.course else '',
                'course_name': target_class.course.name if target_class.course else '',
                'year_number': target_class.year_number,
                'semester': sem_num,
                'academic_year': target_class.academic_year.name if target_class.academic_year else '',
                'total_students': total_students
            },
            'kpi': {
                'present_today': present_today,
                'absent_today': absent_today,
                'late_today': late_today,
                'total_students': total_students,
                'today_percentage': today_pct,
                'monthly_percentage': monthly_pct,
                'shortage_count': len(shortage_list),
                'is_recorded_today': bool(today_session and marked_today > 0)
            },
            'today_session': {
                'id': today_session.id if today_session else None,
                'session_date': target_date.isoformat(),
                'can_edit': can_edit,
                'is_locked': today_session.is_locked if today_session else False,
                'created_at': today_session.created_at.isoformat() if today_session else None
            },
            'students': student_list,
            'monthly_chart': daily_chart,
            'date_wise_history': date_wise_history,
            'shortage_alerts': shortage_list
        }
        return Response(response_data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='class-mark', permission_classes=[IsAuthenticated])
    def class_mark(self, request):
        user = request.user
        if user.role not in [CustomUser.Role.TEACHER, CustomUser.Role.HOD, CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            raise PermissionDenied("Only authorized faculty and administrators can mark class attendance.")
        data = request.data
        session_date_str = data.get('session_date')
        if not session_date_str:
            return Response({'detail': 'session_date is required.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            session_date = date.fromisoformat(session_date_str)
        except ValueError:
            return Response({'detail': 'Invalid date format. Use YYYY-MM-DD.'}, status=status.HTTP_400_BAD_REQUEST)

        records_data = data.get('records', [])
        if not records_data:
            return Response({'detail': 'records list cannot be empty.'}, status=status.HTTP_400_BAD_REQUEST)

        from faculty.models import ClassTeacherAssignment

        class_id = data.get('class_id')
        target_class = None
        if class_id:
            target_class = AcademicClass.objects.filter(id=class_id).first()
        elif user.role == CustomUser.Role.TEACHER:
            target_class = AcademicClass.objects.filter(class_teacher__user=user).first()
            if not target_class:
                ta = TeacherAssignment.objects.filter(teacher__user=user, is_active=True).first()
                if ta:
                    target_class = ta.academic_class

        if not target_class:
            return Response({'detail': 'Target academic class not found.'}, status=status.HTTP_404_NOT_FOUND)

        if user.role == CustomUser.Role.TEACHER:
            is_class_teacher = (
                (target_class.class_teacher and target_class.class_teacher.user == user) or
                ClassTeacherAssignment.objects.filter(academic_class=target_class, faculty=user).exists()
            )
            if not is_class_teacher:
                raise PermissionDenied("Only the designated Class Teacher, HOD, or Administrator can mark daily class attendance.")
            on_approved_leave = (
                FacultyLeaveRequest.objects.filter(
                    requester__user=user,
                    hod_status=ApprovalStatusChoices.APPROVED,
                    from_date__lte=session_date,
                    to_date__gte=session_date,
                )
                .exclude(principal_status=ApprovalStatusChoices.REJECTED)
                .exists()
            )
            if on_approved_leave:
                raise PermissionDenied("You cannot mark attendance while on approved leave for this date.")

        slot_id = data.get('slot_id')
        slot = None
        if slot_id:
            slot = TimetableSlot.objects.filter(id=slot_id, is_active=True).first()

        assignment = None
        if slot and slot.teacher_assignment:
            assignment = slot.teacher_assignment
        else:
            assignment = TeacherAssignment.objects.filter(
                academic_class=target_class,
                teacher__user=user,
                course_basket_item__isnull=True,
                is_active=True
            ).first()

            if not assignment:
                assignment = TeacherAssignment.objects.filter(
                    academic_class=target_class,
                    teacher__user=user,
                    course_basket_item__isnull=True
                ).first()

            if not assignment:
                assignment = TeacherAssignment.objects.filter(
                    academic_class=target_class,
                    course_basket_item__isnull=True,
                    is_active=True
                ).first()

            if not assignment:
                assignment = TeacherAssignment.objects.filter(
                    academic_class=target_class,
                    course_basket_item__isnull=True
                ).first()

            if not assignment:
                assignment = TeacherAssignment.objects.filter(academic_class=target_class).first()

        if not assignment:
            return Response({'detail': 'No active teacher assignment found for this class.'}, status=status.HTTP_400_BAD_REQUEST)

        period_number = data.get('period_number', 1)
        if slot and slot.period:
            period_number = slot.period.period_number

        existing_session = AttendanceSession.objects.filter(
            assignment=assignment,
            session_date=session_date,
            period_number=period_number
        ).first()

        now = timezone.now()

        if existing_session:
            if user.role == CustomUser.Role.TEACHER:
                can_edit_daily, _locked, expired_daily, _dl = is_session_editable_by_teacher(existing_session, now=now)
                if existing_session.is_locked:
                    raise PermissionDenied('This attendance session is locked and cannot be modified.')
                if expired_daily or not can_edit_daily:
                    raise PermissionDenied('The 24-hour editing window for this attendance session has expired. Only HOD can unlock and modify.')

        saved_count = 0
        with transaction.atomic():
            if existing_session:
                session_obj = existing_session
                session_obj.remarks = data.get('remarks', session_obj.remarks)
                session_obj.save(update_fields=['remarks', 'updated_at'])
            else:
                session_obj = AttendanceSession.objects.create(
                    timetable_slot=slot,
                    assignment=assignment,
                    session_date=session_date,
                    period_number=period_number,
                    session_type=AttendanceSession.SessionType.CLASS_DAILY,
                    remarks=data.get('remarks', '')
                )

            existing_records = {r.enrollment_id: r for r in session_obj.records.all()}
            for rec in records_data:
                enrollment_id = rec.get('enrollment') or rec.get('enrollment_id')
                status_val = rec.get('status', 'PRESENT')
                late_time_val = rec.get('late_time') if status_val == 'LATE' else None
                remarks_val = rec.get('remarks', '')

                if not enrollment_id:
                    continue

                try:
                    if enrollment_id in existing_records:
                        rec_item = existing_records[enrollment_id]
                        rec_item.status = status_val
                        rec_item.late_time = late_time_val
                        rec_item.remarks = remarks_val
                        rec_item.save(update_fields=['status', 'late_time', 'remarks', 'updated_at'])
                        saved_count += 1
                    else:
                        AttendanceRecord.objects.create(
                            session=session_obj,
                            enrollment_id=enrollment_id,
                            status=status_val,
                            late_time=late_time_val,
                            remarks=remarks_val
                        )
                        saved_count += 1
                except ValidationError:
                    continue

            try:
                from common.models import AuditLog
                AuditLog.objects.create(
                    user=user,
                    action='ATTENDANCE_SESSION_UPDATED' if existing_session else 'ATTENDANCE_SESSION_CREATED',
                    module='ATTENDANCE',
                    object_type='AttendanceSession',
                    object_id=str(session_obj.id),
                    metadata={
                        'class_id': target_class.id,
                        'class_name': str(target_class),
                        'session_date': session_date.isoformat(),
                        'period_number': period_number,
                        'updated_by': user.username,
                        'total_records': saved_count
                    }
                )
            except Exception:
                pass

        return Response({
            'message': 'Attendance saved successfully.',
            'session_id': session_obj.id,
            'session_date': session_date.isoformat(),
            'records_count': saved_count
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='subject-options', permission_classes=[IsAuthenticated])
    def subject_options(self, request):
        user = request.user
        assignments_qs = TeacherAssignment.objects.filter(
            is_active=True
        ).filter(
            Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
        ).select_related(
            'teacher__user',
            'subject',
            'academic_class__course__department',
            'academic_class__academic_year',
            'course_basket_item__course_basket',
            'target_department',
        )

        role_key = None
        if user.role == CustomUser.Role.TEACHER:
            assignments_qs = assignments_qs.filter(teacher__user=user)
            scope_param = str(request.query_params.get('scope') or '').lower().strip()
            role_key = 'CLASS_TEACHER' if scope_param == 'class_teacher' else 'SUBJECT_TEACHER'
        elif user.role == CustomUser.Role.HOD:
            scope_param = str(request.query_params.get('scope') or '').lower().strip()
            if scope_param == 'subject_teacher':
                assignments_qs = assignments_qs.filter(teacher__user=user)
                role_key = 'SUBJECT_TEACHER'
            else:
                from common.utils import get_hod_managed_department_ids
                dept = get_active_hod_department(user, raise_exception=True)
                managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
                assignments_qs = assignments_qs.filter(academic_class__course__department_id__in=managed_ids)
                role_key = 'HOD'
        elif user.role == CustomUser.Role.PRINCIPAL:
            role_key = 'PRINCIPAL'
        elif user.role != CustomUser.Role.ADMIN:
            raise PermissionDenied("Not authorized to view subject options.")

        options = []
        years_map = {}
        semesters_by_year = {}
        total_assigned_count = 0
        inactive_details = []

        for a in assignments_qs:
            if not a.subject or not a.academic_class:
                continue
            total_assigned_count += 1
            sem_num = _resolve_assignment_semester(a)
            enabled_sems = get_admin_enabled_semesters_for_class(a.academic_class, role_key=role_key)
            if sem_num not in enabled_sems:
                ay = getattr(a.academic_class, 'academic_year', None)
                if ay and getattr(ay, 'is_archived', False):
                    reason = f"Batch {ay.name} is archived in Admin settings"
                elif not getattr(a.academic_class, 'is_active', True):
                    reason = "Class is currently inactive in Admin settings"
                else:
                    reason = f"Semester {sem_num} is currently inactive in Admin settings"
                inactive_details.append({
                    "assignment_id": a.id,
                    "subject_code": a.subject.code,
                    "subject_name": a.subject.name,
                    "class_name": str(a.academic_class),
                    "semester_number": sem_num,
                    "reason": reason,
                })
                continue
            yr_num = _resolve_assignment_year(a, sem_num)
            is_open = _is_assignment_attendance_open(a)
            course_code = a.academic_class.course.code if a.academic_class.course else ""
            batch_name = a.academic_class.academic_year.name if a.academic_class.academic_year else ""

            sibling_tas = list(
                TeacherAssignment.objects.filter(
                    academic_class=a.academic_class,
                    subject=a.subject,
                    target_department_id=getattr(a, 'target_department_id', None),
                    is_active=True,
                ).select_related('teacher__user')
            )
            is_sharing_mode = bool(getattr(a, 'is_sharing', False))
            is_shared_subject = (not is_sharing_mode) and len(sibling_tas) > 1
            effective_primary = bool(getattr(a, 'is_primary', True)) or is_sharing_mode
            primary_ta = a if is_sharing_mode else next((st for st in sibling_tas if getattr(st, 'is_primary', True)), sibling_tas[0] if sibling_tas else a)
            primary_teacher_name = (
                (primary_ta.teacher.user.get_full_name() or primary_ta.teacher.user.username)
                if (primary_ta and primary_ta.teacher and primary_ta.teacher.user)
                else ""
            )

            target_dept_obj = getattr(a, 'target_department', None)
            display_class_name = (
                f"{target_dept_obj.name} ({batch_name})"
                if target_dept_obj
                else str(a.academic_class)
            )
            item = {
                "assignment_id": a.id,
                "subject_id": a.subject.id,
                "subject_code": a.subject.code,
                "subject_name": a.subject.name,
                "academic_class_id": a.academic_class.id,
                "class_name": display_class_name,
                "target_department_id": a.target_department_id,
                "target_department_name": target_dept_obj.name if target_dept_obj else None,
                "course_code": target_dept_obj.code if target_dept_obj else course_code,
                "academic_year": batch_name,
                "year_number": yr_num,
                "year_label": f"Year {yr_num}",
                "semester_number": sem_num,
                "semester_label": f"Semester {sem_num}",
                "is_elective": bool(a.course_basket_item_id),
                "paper_type": a.course_basket_item.paper_type if a.course_basket_item else "CORE",
                "credits": getattr(a.subject, 'credits', 4) or 4,
                "subject_type": getattr(a.subject, 'subject_type', 'THEORY'),
                "is_attendance_enabled": is_open,
                "is_primary": effective_primary,
                "is_sharing": is_sharing_mode,
                "is_shared_subject": is_shared_subject,
                "primary_teacher_name": primary_teacher_name,
            }
            options.append(item)

            if yr_num not in years_map:
                years_map[yr_num] = {
                    "year_number": yr_num,
                    "label": f"Year {yr_num}",
                    "is_attendance_enabled": is_open,
                }
            elif is_open:
                years_map[yr_num]["is_attendance_enabled"] = True

            sem_key = (yr_num, sem_num)
            if sem_key not in semesters_by_year:
                semesters_by_year[sem_key] = {
                    "year_number": yr_num,
                    "semester_number": sem_num,
                    "label": f"Semester {sem_num}",
                    "is_attendance_enabled": is_open,
                }
            elif is_open:
                semesters_by_year[sem_key]["is_attendance_enabled"] = True

        status_message = ""
        if not options:
            if total_assigned_count > 0:
                status_message = (
                    "Your assigned subjects belong to semesters currently disabled or archived "
                    "in Admin Batch & Semester Settings."
                )
            else:
                status_message = "No active subject allocations are currently assigned to your account."

        today = timezone.localdate()
        active_leaves = []
        if user.role in [CustomUser.Role.TEACHER, CustomUser.Role.HOD]:
            active_lrs = (
                FacultyLeaveRequest.objects.filter(
                    requester__user=user,
                    hod_status=ApprovalStatusChoices.APPROVED,
                    from_date__lte=today,
                    to_date__gte=today,
                )
                .exclude(principal_status=ApprovalStatusChoices.REJECTED)
                .order_by('from_date')
            )
            active_leaves = [
                {
                    "id": lr.id,
                    "from_date": lr.from_date.isoformat(),
                    "to_date": lr.to_date.isoformat(),
                    "leave_type": lr.leave_type,
                    "leave_type_label": lr.get_leave_type_display(),
                }
                for lr in active_lrs
            ]

        substitutions = []
        if user.role in [CustomUser.Role.TEACHER, CustomUser.Role.HOD]:
            sub_qs = (
                FacultyLeaveSubstitution.objects.filter(
                    substitute_teacher__user=user,
                    leave_request__hod_status=ApprovalStatusChoices.APPROVED,
                    date__gte=today - timedelta(days=1),
                )
                .exclude(leave_request__principal_status=ApprovalStatusChoices.REJECTED)
                .select_related(
                    'leave_request__requester__user',
                    'substitute_teacher__user',
                )
                .order_by('-date', 'period')
            )
            for sub in sub_qs:
                ta, matched_slot, ac, subj, s_num, y_num = resolve_substitution_context(sub)
                if not ta or not ac or not subj:
                    continue
                enabled_sems = get_admin_enabled_semesters_for_class(ac, role_key=role_key)
                if s_num and s_num not in enabled_sems:
                    continue
                is_open = _is_assignment_attendance_open(ta)
                existing_sess = AttendanceSession.objects.filter(
                    assignment=ta,
                    session_date=sub.date,
                    period_number=sub.period,
                ).select_related('log_entry').first()
                can_edit_sub = is_open
                is_locked_sub = False
                if existing_sess:
                    can_edit_eff, is_locked_sub, _exp, _dl = is_session_editable_by_teacher(existing_sess)
                    can_edit_sub = bool(is_open and can_edit_eff)

                req_user = sub.leave_request.requester.user if sub.leave_request and sub.leave_request.requester else None
                absent_name = (req_user.get_full_name() or req_user.username) if req_user else "Faculty"
                substitutions.append({
                    "substitution_id": sub.id,
                    "date": sub.date.isoformat(),
                    "period_number": sub.period,
                    "period_timing": resolve_period_timing(sub.period, slot=matched_slot, academic_class=ac, target_date=sub.date),
                    "assignment_id": ta.id,
                    "subject_id": subj.id,
                    "subject_code": subj.code,
                    "subject_name": subj.name,
                    "academic_class_id": ac.id,
                    "class_name": str(ac),
                    "year_number": y_num,
                    "year_label": f"Year {y_num}" if y_num else "",
                    "semester_number": s_num,
                    "semester_label": f"Semester {s_num}" if s_num else "",
                    "absent_teacher_name": absent_name,
                    "session_id": existing_sess.id if existing_sess else None,
                    "log_entry_id": existing_sess.log_entry.id if (existing_sess and getattr(existing_sess, 'log_entry', None)) else None,
                    "is_recorded": bool(existing_sess and existing_sess.records.exists()),
                    "is_locked": is_locked_sub,
                    "can_edit": can_edit_sub,
                    "is_attendance_enabled": is_open,
                })

        return Response({
            "years": sorted(years_map.values(), key=lambda x: x["year_number"]),
            "semesters": sorted(semesters_by_year.values(), key=lambda x: (x["year_number"], x["semester_number"])),
            "subjects": options,
            "substitutions": substitutions,
            "active_leaves": active_leaves,
            "total_assigned_count": total_assigned_count,
            "disabled_by_admin_count": len(inactive_details),
            "inactive_details": inactive_details,
            "status_message": status_message,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='subject-roster', permission_classes=[IsAuthenticated])
    def subject_roster(self, request):
        user = request.user
        assignment_id = request.query_params.get('assignment_id')
        session_id = request.query_params.get('session_id')
        substitution_id = request.query_params.get('substitution_id')
        date_str = request.query_params.get('date')
        period_param = request.query_params.get('period_number')
        parsed_period = int(period_param) if (period_param and str(period_param).isdigit()) else None

        session_obj = None
        explicit_sub = None
        if session_id:
            session_obj = self.get_queryset().filter(id=session_id).first()
            if not session_obj:
                return Response({"detail": "Attendance session not found."}, status=status.HTTP_404_NOT_FOUND)
            assignment = session_obj.assignment
            target_date = session_obj.session_date
            parsed_period = session_obj.period_number
        elif substitution_id:
            explicit_sub = (
                FacultyLeaveSubstitution.objects.filter(
                    id=substitution_id,
                    leave_request__hod_status=ApprovalStatusChoices.APPROVED,
                )
                .exclude(leave_request__principal_status=ApprovalStatusChoices.REJECTED)
                .select_related('leave_request__requester__user', 'substitute_teacher__user')
                .first()
            )
            if not explicit_sub:
                return Response({"detail": "Approved substitution record not found."}, status=status.HTTP_404_NOT_FOUND)
            if user.role == CustomUser.Role.TEACHER and (
                not explicit_sub.substitute_teacher or explicit_sub.substitute_teacher.user_id != user.id
            ):
                raise PermissionDenied("You are not the assigned substitute teacher for this period.")

            assignment, _slot, _ac, _subj, _sem, _yr = resolve_substitution_context(explicit_sub)
            if not assignment:
                return Response({"detail": "Unable to resolve teaching assignment for this substitution."}, status=status.HTTP_400_BAD_REQUEST)
            target_date = explicit_sub.date
            parsed_period = explicit_sub.period
            session_obj = AttendanceSession.objects.filter(
                assignment=assignment,
                session_date=target_date,
                period_number=parsed_period,
            ).select_related('substitute_teacher__user', 'leave_substitution', 'log_entry').first()
        else:
            if not assignment_id:
                return Response({"detail": "assignment_id is required."}, status=status.HTTP_400_BAD_REQUEST)
            assignment = TeacherAssignment.objects.select_related(
                'subject', 'academic_class__course', 'academic_class__academic_year',
                'teacher__user', 'course_basket_item'
            ).filter(id=assignment_id, is_active=True).first()
            if not assignment:
                return Response({"detail": "Teacher assignment not found."}, status=status.HTTP_404_NOT_FOUND)

            try:
                target_date = date.fromisoformat(date_str) if date_str else timezone.localdate()
            except ValueError:
                target_date = timezone.localdate()

            session_qs = AttendanceSession.objects.filter(
                assignment=assignment,
                session_date=target_date,
            ).select_related('substitute_teacher__user', 'leave_substitution', 'log_entry')
            if parsed_period:
                session_obj = session_qs.filter(period_number=parsed_period).first()
            else:
                session_obj = session_qs.order_by('-period_number', '-id').first()
                if session_obj and not parsed_period:
                    parsed_period = session_obj.period_number

            if user.role == CustomUser.Role.TEACHER:
                is_owner = (assignment.teacher.user_id == user.id)
                auth_check = resolve_period_leave_authority(assignment, target_date, period_number=parsed_period)
                sub_p = auth_check.get('substitute_teacher')
                is_sub_user = bool(sub_p and sub_p.user_id == user.id) or bool(
                    session_obj and session_obj.substitute_teacher and session_obj.substitute_teacher.user_id == user.id
                )
                if not is_owner and not is_sub_user:
                    raise PermissionDenied("You are not assigned to this subject class.")

        if not assignment:
            return Response({"detail": "Assignment missing for this session."}, status=status.HTTP_400_BAD_REQUEST)

        from common.utils import get_assignment_target_students_queryset
        enrollments = get_assignment_target_students_queryset(assignment)

        existing_map = {}
        if session_obj:
            for r in session_obj.records.select_related('enrollment__student__user'):
                existing_map[r.enrollment_id] = r

        roster = []
        seen_ids = set()
        for enr in enrollments:
            if enr.id in seen_ids:
                continue
            seen_ids.add(enr.id)
            rec = existing_map.get(enr.id)
            su = enr.student.user if enr.student else None
            full_name = (su.get_full_name() or su.username) if su else "Student"
            roster.append({
                "enrollment_id": enr.id,
                "student_uuid": str(enr.student.id) if enr.student_id else "",
                "student_id": getattr(enr.student, 'admission_number', '') or enr.roll_number,
                "roll_number": enr.roll_number,
                "name": full_name,
                "email": getattr(su, 'email', '') if su else "",
                "status": rec.status if rec else "PRESENT",
                "late_time": rec.late_time.strftime("%H:%M") if (rec and rec.late_time) else None,
                "remarks": rec.remarks if rec else "",
            })

        now = timezone.now()
        is_open = _is_assignment_attendance_open(assignment)
        effective_period = session_obj.period_number if session_obj else (parsed_period or 1)
        leave_authority = resolve_period_leave_authority(
            assignment,
            target_date,
            period_number=parsed_period if (parsed_period or session_obj) else None,
            slot=session_obj.timetable_slot if session_obj else None,
        )
        if explicit_sub and explicit_sub.substitute_teacher_id:
            leave_authority['substitute_teacher'] = explicit_sub.substitute_teacher
            leave_authority['leave_substitution'] = explicit_sub
            leave_authority['is_substituted'] = bool(explicit_sub.substitute_teacher_id != assignment.teacher_id)

        blocked_by_leave = False
        blocked_reason = ""
        sub_profile = leave_authority.get('substitute_teacher') or (session_obj.substitute_teacher if session_obj else None)
        is_substituted = bool(
            leave_authority.get('is_substituted')
            or (session_obj and session_obj.substitute_teacher_id and session_obj.substitute_teacher_id != assignment.teacher_id)
        )
        sub_name = (sub_profile.user.get_full_name() or sub_profile.user.username) if (sub_profile and sub_profile.user) else None
        absent_name = (assignment.teacher.user.get_full_name() or assignment.teacher.user.username) if (assignment.teacher and assignment.teacher.user) else None

        if user.role == CustomUser.Role.TEACHER and assignment.teacher and assignment.teacher.user_id == user.id:
            if not sub_profile or sub_profile.user_id != user.id:
                if is_substituted:
                    blocked_by_leave = True
                    blocked_reason = (
                        f"You are on approved leave and Period {effective_period} is assigned to "
                        f"substitute faculty {sub_name or 'colleague'}. Attendance cannot be marked or edited by you."
                    )
                elif leave_authority.get('absent_on_leave'):
                    blocked_by_leave = True
                    blocked_reason = "You are on approved leave for this date and cannot mark attendance."

        if session_obj:
            can_edit_window, is_locked, expired_24h, lock_deadline = is_session_editable_by_teacher(session_obj, now=now)
        else:
            can_edit_window, is_locked, expired_24h, lock_deadline = True, False, False, None

        is_privileged = user.role in [CustomUser.Role.HOD, CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]
        can_edit = bool(is_open and (can_edit_window or is_privileged) and not blocked_by_leave)

        sem_num = _resolve_assignment_semester(assignment)
        yr_num = _resolve_assignment_year(assignment, sem_num)
        log_entry = getattr(session_obj, 'log_entry', None) if session_obj else None
        period_timing = resolve_period_timing(
            effective_period,
            slot=session_obj.timetable_slot if session_obj else leave_authority.get('resolved_slot'),
            academic_class=assignment.academic_class,
            target_date=target_date,
        )

        return Response({
            "session_id": session_obj.id if session_obj else None,
            "substitution_id": (
                explicit_sub.id if explicit_sub
                else (leave_authority['leave_substitution'].id if leave_authority.get('leave_substitution') else None)
            ),
            "session_date": target_date.isoformat(),
            "period_number": effective_period,
            "period_timing": period_timing,
            "is_recorded": bool(session_obj and session_obj.records.exists()),
            "is_locked": is_locked,
            "db_is_locked": bool(session_obj.is_locked) if session_obj else False,
            "expired_24h": expired_24h,
            "can_edit": can_edit,
            "is_attendance_enabled": is_open,
            "blocked_by_leave": blocked_by_leave,
            "blocked_reason": blocked_reason,
            "leave_status": "Leave" if blocked_by_leave else None,
            "is_substitution": is_substituted,
            "substitute_teacher_name": sub_name if is_substituted else None,
            "absent_teacher_name": absent_name if is_substituted else None,
            "unlocked_at": session_obj.unlocked_at.isoformat() if (session_obj and session_obj.unlocked_at) else None,
            "lock_deadline": lock_deadline.isoformat() if lock_deadline else None,
            "log_entry_id": log_entry.id if log_entry else None,
            "assignment": {
                "id": assignment.id,
                "subject_id": assignment.subject.id,
                "subject_code": assignment.subject.code,
                "subject_name": assignment.subject.name,
                "academic_class_id": assignment.academic_class.id,
                "class_name": str(assignment.academic_class),
                "year_number": yr_num,
                "semester_number": sem_num,
            },
            "roster": roster,
        }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='unlock', permission_classes=[IsAuthenticated])
    def unlock_session(self, request, pk=None):
        user = request.user
        if user.role not in [CustomUser.Role.HOD, CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            raise PermissionDenied("Only HOD, Principal, or Admin can unlock attendance sessions.")

        session = self.get_object()
        if user.role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            dept = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
            target_class = session.academic_class or (session.assignment.academic_class if session.assignment else None)
            if target_class and target_class.course.department_id not in managed_ids:
                raise PermissionDenied("Session does not belong to your department.")

        now = timezone.now()
        session.is_locked = False
        session.unlocked_at = now
        session.unlocked_by = user
        session.save(update_fields=['is_locked', 'unlocked_at', 'unlocked_by', 'updated_at'])

        try:
            from common.models import AuditLog
            AuditLog.objects.create(
                user=user,
                action="ATTENDANCE_SESSION_UNLOCKED",
                module="ATTENDANCE",
                object_type="AttendanceSession",
                object_id=str(session.id),
                metadata={"unlocked_by": user.username, "session_date": session.session_date.isoformat()}
            )
        except Exception:
            pass

        return Response({
            "message": "Attendance session unlocked for editing (24-hour window reopened).",
            "session_id": session.id,
            "is_locked": False,
            "unlocked_at": now.isoformat(),
            "can_edit": True,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='department-sessions', permission_classes=[IsAuthenticated])
    def department_sessions(self, request):
        user = request.user
        if user.role not in [CustomUser.Role.HOD, CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            raise PermissionDenied("Only HOD, Principal, or Admin can monitor department attendance sessions.")

        qs = self.get_queryset().filter(session_type=AttendanceSession.SessionType.SUBJECT_LECTURE)
        date_str = request.query_params.get('date')
        faculty_id = request.query_params.get('faculty_id')
        class_id = request.query_params.get('academic_class_id')
        status_filter = str(request.query_params.get('lock_status') or 'ALL').upper()

        if date_str:
            qs = qs.filter(session_date=date_str)
        if faculty_id and str(faculty_id).isdigit():
            qs = qs.filter(
                Q(substitute_teacher_id=int(faculty_id)) |
                Q(substitute_teacher__isnull=True, assignment__teacher_id=int(faculty_id))
            )
        if class_id and str(class_id).isdigit():
            qs = qs.filter(
                Q(academic_class_id=int(class_id)) |
                Q(assignment__academic_class_id=int(class_id))
            )

        sessions = qs.order_by('-session_date', '-period_number', '-id')[:120]
        now = timezone.now()
        results = []
        for s in sessions:
            can_edit, is_locked_eff, expired_24h, lock_deadline = is_session_editable_by_teacher(s, now=now)
            if status_filter == 'LOCKED' and not is_locked_eff:
                continue
            if status_filter == 'UNLOCKED' and is_locked_eff:
                continue

            recs = s.records.all()
            total = recs.count()
            present = recs.filter(status='PRESENT').count()
            late = recs.filter(status='LATE').count()
            absent = recs.filter(status='ABSENT').count()

            is_sub = bool(
                (s.substitute_teacher_id and s.assignment_id and s.substitute_teacher_id != s.assignment.teacher_id)
                or s.leave_substitution_id
            )
            teaching_teacher = s.substitute_teacher or (s.assignment.teacher if s.assignment else None)
            faculty_name = (
                teaching_teacher.user.get_full_name() or teaching_teacher.user.username
                if (teaching_teacher and teaching_teacher.user) else "—"
            )
            absent_faculty_name = (
                s.assignment.teacher.user.get_full_name() or s.assignment.teacher.user.username
                if (is_sub and s.assignment and s.assignment.teacher and s.assignment.teacher.user) else None
            )
            ac = s.academic_class or (s.assignment.academic_class if s.assignment else None)
            sem_num = _resolve_assignment_semester(s.assignment) if s.assignment else None
            yr_num = _resolve_assignment_year(s.assignment, sem_num) if (s.assignment and sem_num) else (ac.year_number if ac else None)
            log_entry = getattr(s, 'log_entry', None)

            results.append({
                "id": s.id,
                "session_date": s.session_date.isoformat(),
                "period_number": s.period_number,
                "period_timing": resolve_period_timing(s.period_number, slot=s.timetable_slot, academic_class=ac, target_date=s.session_date),
                "subject_code": s.assignment.subject.code if (s.assignment and s.assignment.subject) else "—",
                "subject_name": s.assignment.subject.name if (s.assignment and s.assignment.subject) else "—",
                "class_name": str(ac) if ac else "—",
                "year_number": yr_num,
                "semester_number": sem_num,
                "faculty_name": faculty_name,
                "absent_faculty_name": absent_faculty_name,
                "is_substitution": is_sub,
                "is_locked": is_locked_eff,
                "db_is_locked": s.is_locked,
                "expired_24h": expired_24h,
                "can_teacher_edit": can_edit,
                "unlocked_at": s.unlocked_at.isoformat() if s.unlocked_at else None,
                "unlocked_by_name": (s.unlocked_by.get_full_name() or s.unlocked_by.username) if s.unlocked_by else None,
                "lock_deadline": lock_deadline.isoformat() if lock_deadline else None,
                "total_students": total,
                "present_count": present,
                "late_count": late,
                "absent_count": absent,
                "log_entry_id": log_entry.id if log_entry else None,
                "created_at": s.created_at.strftime("%I:%M %p, %d %b %Y") if s.created_at else "",
            })

        return Response(results, status=status.HTTP_200_OK)

    @action(detail=True, methods=['get'], url_path='print-sheet', permission_classes=[IsAuthenticated])
    def print_sheet(self, request, pk=None):
        session = self.get_object()
        records_qs = session.records.select_related('enrollment__student__user').order_by('enrollment__roll_number')

        rows = []
        present_cnt = 0
        absent_cnt = 0
        late_cnt = 0
        excused_cnt = 0

        for idx, r in enumerate(records_qs, start=1):
            if r.status == 'PRESENT':
                present_cnt += 1
            elif r.status == 'ABSENT':
                absent_cnt += 1
            elif r.status == 'LATE':
                late_cnt += 1
            elif r.status == 'EXCUSED':
                excused_cnt += 1

            su = r.enrollment.student.user if (r.enrollment and r.enrollment.student) else None
            rows.append({
                "index": idx,
                "roll_number": r.enrollment.roll_number if r.enrollment else "",
                "admission_number": getattr(r.enrollment.student, 'admission_number', '') if (r.enrollment and r.enrollment.student) else "",
                "student_name": (su.get_full_name() or su.username) if su else "Student",
                "status": r.status,
                "late_time": r.late_time.strftime("%I:%M %p").lstrip('0') if r.late_time else "",
                "remarks": r.remarks or "",
            })

        total = len(rows)
        pct = round(((present_cnt + late_cnt + excused_cnt) / total * 100), 1) if total > 0 else 0.0
        assignment = session.assignment
        ac = session.academic_class or (assignment.academic_class if assignment else None)

        return Response({
            "session_id": session.id,
            "session_date": session.session_date.isoformat(),
            "period_number": session.period_number,
            "subject_code": assignment.subject.code if (assignment and assignment.subject) else "",
            "subject_name": assignment.subject.name if (assignment and assignment.subject) else "",
            "class_name": str(ac) if ac else "",
            "department_name": ac.course.department.name if (ac and ac.course and ac.course.department) else "",
            "marked_by": (session.marked_by.get_full_name() or session.marked_by.username) if session.marked_by else "",
            "summary": {
                "total": total,
                "present": present_cnt,
                "absent": absent_cnt,
                "late": late_cnt,
                "excused": excused_cnt,
                "attendance_percentage": pct,
            },
            "rows": rows,
        }, status=status.HTTP_200_OK)