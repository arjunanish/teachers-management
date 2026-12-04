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
from faculty.models import TeacherAssignment
from common.utils import get_active_hod_department, get_admin_enabled_semesters_for_class
from timetable.models import TimetableSlot
from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment
from ..models import AttendanceSession, AttendanceRecord
from ..serializers import (
    AttendanceSessionSerializer,
    BulkAttendanceCreateSerializer,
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
        'timetable_slot',
        'assignment__subject',
        'assignment__academic_class__course__department',
        'assignment__academic_class__academic_year',
        'assignment__teacher__user'
    ).prefetch_related('records__enrollment__student__user').all()
    filterset_fields = ['timetable_slot', 'assignment', 'session_date', 'period_number', 'is_locked', 'session_type']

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
                Q(assignment__academic_class__course__department=dept) |
                Q(academic_class__course__department=dept)
            ).distinct()

        if user.role == CustomUser.Role.PRINCIPAL:
            return self.queryset

        if user.role == CustomUser.Role.TEACHER:
            return self.queryset.filter(
                Q(assignment__teacher__user=user) |
                Q(timetable_slot__substitute_teacher__user=user) |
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

        if user.role == CustomUser.Role.TEACHER:
            is_assigned = (assignment.teacher.user == user)
            is_sub = bool(slot and slot.substitute_teacher and slot.substitute_teacher.user == user)
            if not (is_assigned or is_sub) or not assignment.is_active:
                raise PermissionDenied("You are not authorized to mark attendance for this assignment.")
            if not _is_assignment_attendance_open(assignment):
                raise PermissionDenied("Attendance is currently disabled for this subject or semester.")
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

        is_privileged = user.role in [CustomUser.Role.ADMIN, CustomUser.Role.HOD, CustomUser.Role.PRINCIPAL]

        if not is_privileged:
            if instance.assignment and not _is_assignment_attendance_open(instance.assignment):
                raise PermissionDenied("Attendance editing is currently disabled for this subject or semester.")

            lock_deadline = instance.created_at + timedelta(hours=24)
            if timezone.now() > lock_deadline:
                raise PermissionDenied(
                    "The 24-hour editing window for this attendance session has expired. "
                    "Changes require HOD approval."
                )

            if instance.is_locked:
                raise PermissionDenied("This attendance session is locked and cannot be modified.")

        with transaction.atomic():
            updated_session = serializer.save()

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
        user = request.user
        if user.role == CustomUser.Role.STUDENT:
            raise PermissionDenied("Students are not permitted to lock attendance sessions.")

        session = self.get_object()
        if user.role == CustomUser.Role.TEACHER:
            is_assigned = bool(session.assignment and session.assignment.teacher and session.assignment.teacher.user == user)
            is_ct = bool(
                (session.academic_class and session.academic_class.class_teacher and session.academic_class.class_teacher.user == user) or
                (session.assignment and session.assignment.academic_class and session.assignment.academic_class.class_teacher and session.assignment.academic_class.class_teacher.user == user)
            )
            is_marker = bool(session.marked_by == user)
            if not (is_assigned or is_ct or is_marker):
                raise PermissionDenied("You are not authorized to lock this attendance session.")
        elif user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            target_class = session.academic_class or (session.assignment.academic_class if session.assignment else None)
            if target_class and target_class.course.department_id != dept.id:
                raise PermissionDenied("This session does not belong to your department.")
        elif user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            raise PermissionDenied("Unauthorized.")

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
                status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, 'ACTIVE'],
                subject_registrations__course_basket_item_id=slot.course_basket_item_id,
                subject_registrations__status=StudentSubjectEnrollment.Status.REGISTERED
            ).select_related('student__user', 'academic_class').distinct().order_by('roll_number')
        else:
            enrollments = StudentAcademicEnrollment.objects.filter(
                academic_class=slot.academic_class,
                status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, 'ACTIVE']
            ).select_related('student__user', 'academic_class').order_by('roll_number')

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

            expired_24h = bool(s.created_at and (now > s.created_at + timedelta(hours=24)))
            is_locked_effective = bool(s.is_locked or expired_24h)
            can_edit = not is_locked_effective

            results.append({
                "id": s.id,
                "session_date": s.session_date.isoformat(),
                "period_number": s.period_number,
                "subject_code": s.assignment.subject.code if s.assignment and s.assignment.subject else "—",
                "subject_name": s.assignment.subject.name if s.assignment and s.assignment.subject else "—",
                "class_name": str(s.assignment.academic_class) if s.assignment and s.assignment.academic_class else "—",
                "is_locked": is_locked_effective,
                "expired_24h": expired_24h,
                "can_edit": can_edit,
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
                if existing_session.is_locked:
                    raise PermissionDenied('This attendance session is locked and cannot be modified.')
                deadline = existing_session.created_at + timedelta(hours=24)
                if now > deadline:
                    raise PermissionDenied('The 24-hour editing window for this attendance session has expired. Only HOD can modify.')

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
            'course_basket_item__course_basket'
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
                dept = get_active_hod_department(user, raise_exception=True)
                assignments_qs = assignments_qs.filter(academic_class__course__department=dept)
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

            item = {
                "assignment_id": a.id,
                "subject_id": a.subject.id,
                "subject_code": a.subject.code,
                "subject_name": a.subject.name,
                "academic_class_id": a.academic_class.id,
                "class_name": str(a.academic_class),
                "course_code": course_code,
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

        return Response({
            "years": sorted(years_map.values(), key=lambda x: x["year_number"]),
            "semesters": sorted(semesters_by_year.values(), key=lambda x: (x["year_number"], x["semester_number"])),
            "subjects": options,
            "total_assigned_count": total_assigned_count,
            "disabled_by_admin_count": len(inactive_details),
            "inactive_details": inactive_details,
            "status_message": status_message,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='subject-roster', permission_classes=[IsAuthenticated])
    def subject_roster(self, request):
        assignment_id = request.query_params.get('assignment_id')
        session_id = request.query_params.get('session_id')
        date_str = request.query_params.get('date')

        session_obj = None
        if session_id:
            session_obj = self.get_queryset().filter(id=session_id).first()
            if not session_obj:
                return Response({"detail": "Attendance session not found."}, status=status.HTTP_404_NOT_FOUND)
            assignment = session_obj.assignment
            target_date = session_obj.session_date
        else:
            if not assignment_id:
                return Response({"detail": "assignment_id is required."}, status=status.HTTP_400_BAD_REQUEST)
            assignment = TeacherAssignment.objects.select_related(
                'subject', 'academic_class__course', 'academic_class__academic_year',
                'teacher__user', 'course_basket_item'
            ).filter(id=assignment_id, is_active=True).first()
            if not assignment:
                return Response({"detail": "Teacher assignment not found."}, status=status.HTTP_404_NOT_FOUND)

            user = request.user
            if user.role == CustomUser.Role.TEACHER and assignment.teacher.user_id != user.id:
                raise PermissionDenied("You are not assigned to this subject class.")

            try:
                target_date = date.fromisoformat(date_str) if date_str else timezone.localdate()
            except ValueError:
                target_date = timezone.localdate()

            session_obj = AttendanceSession.objects.filter(
                assignment=assignment,
                session_date=target_date
            ).order_by('-period_number', '-id').first()

        if not assignment:
            return Response({"detail": "Assignment missing for this session."}, status=status.HTTP_400_BAD_REQUEST)

        if assignment.course_basket_item_id:
            enrollments = StudentAcademicEnrollment.objects.filter(
                status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, 'ACTIVE'],
                subject_registrations__course_basket_item=assignment.course_basket_item,
                subject_registrations__status=StudentSubjectEnrollment.Status.REGISTERED
            ).select_related('student__user', 'academic_class').distinct().order_by('roll_number')
        else:
            enrollments = StudentAcademicEnrollment.objects.filter(
                academic_class=assignment.academic_class,
                status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, 'ACTIVE']
            ).select_related('student__user', 'academic_class').order_by('roll_number')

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
        expired_24h = bool(session_obj and (now > session_obj.created_at + timedelta(hours=24)))
        is_locked = bool(session_obj and (session_obj.is_locked or expired_24h))
        can_edit = bool(is_open and not is_locked)

        sem_num = _resolve_assignment_semester(assignment)
        yr_num = _resolve_assignment_year(assignment, sem_num)

        return Response({
            "session_id": session_obj.id if session_obj else None,
            "session_date": target_date.isoformat(),
            "period_number": session_obj.period_number if session_obj else 1,
            "is_recorded": bool(session_obj and session_obj.records.exists()),
            "is_locked": is_locked,
            "expired_24h": expired_24h,
            "can_edit": can_edit,
            "is_attendance_enabled": is_open,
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
            dept = get_active_hod_department(user, raise_exception=True)
            target_class = session.academic_class or (session.assignment.academic_class if session.assignment else None)
            if target_class and target_class.course.department_id != dept.id:
                raise PermissionDenied("Session does not belong to your department.")

        now = timezone.now()
        session.is_locked = False
        session.created_at = now
        session.save(update_fields=['is_locked', 'created_at', 'updated_at'])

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
            "message": "Attendance session unlocked for editing.",
            "session_id": session.id,
            "is_locked": False,
            "can_edit": True,
        }, status=status.HTTP_200_OK)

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