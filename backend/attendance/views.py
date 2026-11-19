from datetime import date, timedelta
from django.db import transaction
from django.utils import timezone
from django.db.models import Q
from django.core.exceptions import ValidationError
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
            session__session_date=today
        ).filter(
            Q(enrollment__student__department=dept) |
            Q(session__academic_class__course__department=dept) |
            Q(session__assignment__academic_class__course__department=dept)
        ).select_related(
            'enrollment__student__user',
            'enrollment__academic_class__course',
            'enrollment__academic_class__academic_year',
            'session__assignment__academic_class__course',
            'session__assignment__academic_class__academic_year',
            'session__academic_class__course',
            'session__academic_class__academic_year'
        ).distinct()

        data = []
        for r in records:
            cls_obj = r.session.academic_class or (r.session.assignment.academic_class if r.session and r.session.assignment else None) or (r.enrollment.academic_class if r.enrollment else None)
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
            full_name = r.enrollment.student.user.get_full_name() or r.enrollment.student.user.username
            arrival_time = r.late_time.strftime("%I:%M %p").lstrip('0') if r.late_time else (r.created_at.strftime("%I:%M %p").lstrip('0') if hasattr(r, 'created_at') and r.created_at else "Late")
            display = f"{full_name} — {cohort_display} · Late at {arrival_time}"
            data.append({
                "id": str(r.id),
                "student_id": str(r.enrollment.student.id) if r.enrollment else str(r.id),
                "name": full_name,
                "course_code": course_code,
                "course_name": course_name,
                "class_name": class_name,
                "year_of_study": year_of_study,
                "admission_batch": admission_batch,
                "semester_number": sem_num,
                "semester": semester,
                "cohort_display": cohort_display,
                "academic_class_id": academic_class_id,
                "time": arrival_time,
                "arrival_time": arrival_time,
                "late_time": r.late_time.strftime("%H:%M") if r.late_time else None,
                "display": display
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
        """
        GET /api/v1/attendance/sessions/my-history/?assignment_id=X&date_from=Y&date_to=Z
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

    @action(detail=False, methods=['get'], url_path='class-register', permission_classes=[IsAuthenticated])
    def class_register(self, request):
        """
        GET /api/v1/attendance/sessions/class-register/?date=YYYY-MM-DD&class_id=X
        """
        user = request.user
        target_date_str = request.query_params.get('date')
        if target_date_str:
            try:
                target_date = date.fromisoformat(target_date_str)
            except ValueError:
                target_date = timezone.now().date()
        else:
            target_date = timezone.now().date()

        from academics.models import AcademicClass
        from faculty.models import TeacherAssignment

        class_id = request.query_params.get('class_id')
        target_class = None
        if class_id:
            target_class = AcademicClass.objects.filter(id=class_id).select_related('course__department').first()
            if not target_class:
                return Response({'detail': 'Academic class not found.'}, status=status.HTTP_404_NOT_FOUND)
            if user.role == CustomUser.Role.STUDENT:
                raise PermissionDenied("Students are not authorized to view the class register.")
            elif user.role == CustomUser.Role.TEACHER:
                from faculty.models import ClassTeacherAssignment
                is_ct = (
                    (target_class.class_teacher and target_class.class_teacher.user == user) or
                    ClassTeacherAssignment.objects.filter(academic_class=target_class, faculty=user).exists()
                )
                if not is_ct:
                    raise PermissionDenied("You are not the designated Class Teacher for this class.")
            elif user.role == CustomUser.Role.HOD:
                dept = get_active_hod_department(user, raise_exception=True)
                if target_class.course.department_id != dept.id:
                    raise PermissionDenied("Class does not belong to your department.")
            elif user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
                raise PermissionDenied("Unauthorized to view class register.")
        elif user.role == CustomUser.Role.TEACHER:
            target_class = AcademicClass.objects.filter(class_teacher__user=user).first()
            if not target_class:
                ta = TeacherAssignment.objects.filter(teacher__user=user, is_active=True).first()
                if ta:
                    target_class = ta.academic_class
        elif user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            target_class = AcademicClass.objects.filter(course__department=dept, is_active=True).first()
        elif user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            target_class = AcademicClass.objects.first()
        else:
            raise PermissionDenied("Unauthorized to view class register.")

        if not target_class:
            return Response({'detail': 'No class assigned to current user.'}, status=status.HTTP_404_NOT_FOUND)

        enrollments = target_class.student_roster.filter(status='ACTIVE').select_related('student__user').order_by('roll_number')
        if not enrollments.exists():
            enrollments = target_class.student_roster.select_related('student__user').order_by('roll_number')

        total_students = enrollments.count()

        class_sessions = AttendanceSession.objects.filter(
            Q(academic_class=target_class) |
            Q(timetable_slot__academic_class=target_class) |
            Q(assignment__academic_class=target_class)
        ).distinct()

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

        for enr in enrollments:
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
            enr_pct = round((enr_present / enr_total * 100), 1) if enr_total > 0 else (100.0 if today_status in ['PRESENT', 'LATE'] else 0.0)

            is_shortage = enr_pct < 75.0

            item = {
                'enrollment_id': enr.id,
                'roll_number': enr.roll_number,
                'student_id': adm_no,
                'name': user_obj.get_full_name() or user_obj.username,
                'today_status': today_status,
                'today_late_time': today_late_time,
                'remarks': today_remarks,
                'attendance_percentage': enr_pct,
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
                'subject': s.assignment.subject.name if s.assignment and s.assignment.subject else 'Class Attendance',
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
                'course_code': target_class.course.code if target_class.course else 'BCA',
                'course_name': target_class.course.name if target_class.course else 'Bachelor of Computer Applications',
                'year_number': target_class.year_number,
                'academic_year': target_class.academic_year.name if target_class.academic_year else '2026-27',
                'total_students': total_students
            },
            'kpi': {
                'present_today': present_today,
                'absent_today': absent_today,
                'late_today': late_today,
                'total_students': total_students,
                'today_percentage': today_pct,
                'monthly_percentage': monthly_pct,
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
        """
        POST /api/v1/attendance/sessions/class-mark/
        Records or updates attendance for class teacher with atomic save,
        24-hour edit restriction enforcement, and HOD audit logging.
        """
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

        from academics.models import AcademicClass
        from faculty.models import TeacherAssignment
        from timetable.models import TimetableSlot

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
            from faculty.models import ClassTeacherAssignment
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
            # ക്ലാസ് അറ്റൻഡൻസിനായി ബാസ്കറ്റ് അല്ലാത്ത കോർ അസൈൻമെന്റുകൾക്ക് മാത്രം കർശന മുൻഗണന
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

            # ഒരു കോർ അസൈൻമെന്റും ലഭ്യമല്ലെങ്കിൽ മാത്രം ഏതെങ്കിലും ഒന്ന് എടുക്കുന്നു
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
                except ValidationError as ve:
                    # ബാസ്‌കറ്റ് പേപ്പർ രജിസ്റ്റർ ചെയ്യാത്ത വിദ്യാർത്ഥികൾ ഉണ്ടെങ്കിൽ മൊത്തം റിക്വസ്റ്റ് 500 ആയി തകരാതിരിക്കാൻ സ്കിപ്പ് ചെയ്യുന്നു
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


def _resolve_target_class_for_daily_attendance(user, academic_class_id=None):
    from academics.models import AcademicClass
    from faculty.models import ClassTeacherAssignment

    if academic_class_id:
        target_class = AcademicClass.objects.filter(id=academic_class_id, is_active=True).first()
        if not target_class:
            return None, "Academic class not found."

        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return target_class, None
        elif user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            if target_class.course.department_id != dept.id:
                raise PermissionDenied("You cannot access attendance for cohorts outside your department.")
            return target_class, None
        elif user.role == CustomUser.Role.TEACHER:
            is_ct = (
                (target_class.class_teacher and target_class.class_teacher.user == user) or
                ClassTeacherAssignment.objects.filter(academic_class=target_class, faculty=user).exists()
            )
            if not is_ct:
                raise PermissionDenied("You are not the designated Class Teacher for this cohort.")
            return target_class, None
        else:
            raise PermissionDenied("Unauthorized to access class daily attendance.")
    else:
        if user.role == CustomUser.Role.TEACHER:
            ct_assign = ClassTeacherAssignment.objects.filter(faculty=user, academic_class__is_active=True).first()
            if ct_assign:
                return ct_assign.academic_class, None
            target_class = AcademicClass.objects.filter(class_teacher__user=user, is_active=True).first()
            if target_class:
                return target_class, None
            return None, "You are not designated as a Class Teacher for any active cohort."
        elif user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            target_class = AcademicClass.objects.filter(course__department=dept, is_active=True).first()
            return target_class, None
        elif user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            target_class = AcademicClass.objects.filter(is_active=True).first()
            return target_class, None
        else:
            raise PermissionDenied("Unauthorized.")


class DailyAttendanceSessionView(APIView):
    """
    GET /api/v1/attendance/daily-session/?academic_class_id=<id>&date=YYYY-MM-DD
    Returns the class roll list with current marked status for daily roll-call attendance.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        class_id = request.query_params.get('academic_class_id') or request.query_params.get('class_id')
        date_str = request.query_params.get('date')

        target_class, err = _resolve_target_class_for_daily_attendance(user, class_id)
        if err:
            return Response({"detail": err}, status=status.HTTP_400_BAD_REQUEST if "not found" in err else status.HTTP_403_FORBIDDEN)

        try:
            target_date = date.fromisoformat(date_str) if date_str else timezone.localdate()
        except ValueError:
            target_date = timezone.localdate()

        session = AttendanceSession.objects.filter(
            academic_class=target_class,
            session_date=target_date,
            session_type=AttendanceSession.SessionType.CLASS_DAILY
        ).first()

        enrollments = target_class.student_roster.filter(
            status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, 'ACTIVE']
        ).select_related('student__user').order_by('roll_number')

        existing_records = {}
        if session:
            existing_records = {r.enrollment_id: r for r in session.records.all()}

        records_data = []
        present_count = 0
        absent_count = 0
        late_count = 0
        excused_count = 0

        is_recorded = bool(session and session.records.exists())

        for enr in enrollments:
            rec = existing_records.get(enr.id)
            current_status = rec.status if rec else None
            late_time_str = rec.late_time.strftime("%H:%M") if (rec and rec.late_time) else None
            remarks = rec.remarks if rec else ''

            if current_status == 'PRESENT':
                present_count += 1
            elif current_status == 'ABSENT':
                absent_count += 1
            elif current_status == 'LATE':
                late_count += 1
            elif current_status == 'EXCUSED':
                excused_count += 1

            su = enr.student.user if enr.student else None
            full_name = su.get_full_name() or getattr(su, 'username', 'Student') if su else 'Student'
            avatar_url = getattr(su, 'profile_picture', None) or getattr(enr.student, 'profile_picture', None) or None

            records_data.append({
                "enrollment_id": enr.id,
                "student_id": getattr(enr.student, 'admission_number', '') or enr.roll_number,
                "admission_number": getattr(enr.student, 'admission_number', '') or '',
                "roll_number": enr.roll_number,
                "name": full_name,
                "username": getattr(su, 'username', '') if su else '',
                "email": getattr(su, 'email', '') if su else '',
                "avatar": avatar_url,
                "status": current_status,
                "late_time": late_time_str,
                "remarks": remarks
            })

        total_students = enrollments.count()
        attendance_rate = round(((present_count + late_count) / total_students * 100), 1) if (is_recorded and total_students > 0) else 0.0

        now = timezone.now()
        can_edit = True
        if session:
            can_edit = (not session.is_locked) and (now <= session.created_at + timedelta(hours=24))

        return Response({
            "class_info": {
                "id": target_class.id,
                "name": str(target_class),
                "year_number": target_class.year_number,
                "academic_year": str(target_class.academic_year) if target_class.academic_year else "2026-27",
                "total_students": total_students
            },
            "session_date": target_date.isoformat(),
            "session_type": AttendanceSession.SessionType.CLASS_DAILY,
            "session_id": session.id if session else None,
            "is_recorded": is_recorded,
            "is_locked": session.is_locked if session else False,
            "can_edit": can_edit,
            "marked_by": session.marked_by.get_full_name() if (session and session.marked_by) else None,
            "statistics": {
                "total_students": total_students,
                "present": (present_count + late_count) if is_recorded else 0,
                "raw_present": present_count if is_recorded else 0,
                "absent": absent_count if is_recorded else 0,
                "late": late_count if is_recorded else 0,
                "excused": excused_count if is_recorded else 0,
                "unmarked": (total_students - (present_count + absent_count + late_count + excused_count)) if is_recorded else total_students,
                "attendance_rate": attendance_rate if is_recorded else 0.0
            },
            "records": records_data
        }, status=status.HTTP_200_OK)


class DailyAttendanceMarkView(APIView):
    """
    POST /api/v1/attendance/daily-session/mark/
    Atomically updates or creates AttendanceRecords under a CLASS_DAILY session.
    Payload: { "academic_class_id": <id>, "date": "YYYY-MM-DD", "records": [{ "enrollment_id": <id>, "status": "PRESENT", "remarks": "" }] }
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        user = request.user
        if user.role not in [CustomUser.Role.TEACHER, CustomUser.Role.HOD, CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            raise PermissionDenied("Only authorized faculty and administrators can mark class attendance.")
        data = request.data
        class_id = data.get('academic_class_id') or data.get('class_id')
        date_str = data.get('date') or data.get('session_date')
        records_data = data.get('records', [])

        if not date_str:
            return Response({"detail": "date is required (YYYY-MM-DD)."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            target_date = date.fromisoformat(date_str)
        except ValueError:
            return Response({"detail": "Invalid date format. Use YYYY-MM-DD."}, status=status.HTTP_400_BAD_REQUEST)

        target_class, err = _resolve_target_class_for_daily_attendance(user, class_id)
        if err:
            return Response({"detail": err}, status=status.HTTP_400_BAD_REQUEST if "not found" in err else status.HTTP_403_FORBIDDEN)

        if not records_data:
            return Response({"detail": "records list cannot be empty."}, status=status.HTTP_400_BAD_REQUEST)

        existing_session = AttendanceSession.objects.filter(
            academic_class=target_class,
            session_date=target_date,
            session_type=AttendanceSession.SessionType.CLASS_DAILY
        ).first()

        now = timezone.now()
        if existing_session:
            if user.role == CustomUser.Role.TEACHER:
                if existing_session.is_locked:
                    raise PermissionDenied("This attendance session is locked and cannot be modified.")
                deadline = existing_session.created_at + timedelta(hours=24)
                if now > deadline:
                    raise PermissionDenied("The 24-hour editing window for this attendance session has expired. Only HOD can modify.")

        valid_enrollment_ids = set(
            target_class.student_roster.filter(
                status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
            ).values_list('id', flat=True)
        )

        saved_count = 0
        with transaction.atomic():
            if existing_session:
                session_obj = existing_session
                session_obj.marked_by = user
                session_obj.remarks = data.get('remarks', session_obj.remarks)
                session_obj.save(update_fields=['marked_by', 'remarks', 'updated_at'])
            else:
                session_obj = AttendanceSession.objects.create(
                    academic_class=target_class,
                    session_date=target_date,
                    session_type=AttendanceSession.SessionType.CLASS_DAILY,
                    marked_by=user,
                    period_number=None,
                    assignment=None,
                    timetable_slot=None,
                    remarks=data.get('remarks', '')
                )

            existing_records_map = {r.enrollment_id: r for r in session_obj.records.all()}

            for rec in records_data:
                enr_id = rec.get('enrollment_id') or rec.get('enrollment')
                status_val = rec.get('status', 'PRESENT')
                late_time_val = rec.get('late_time') if status_val == 'LATE' else None
                remarks_val = rec.get('remarks', '')

                if not enr_id or int(enr_id) not in valid_enrollment_ids:
                    continue

                enr_id = int(enr_id)
                if enr_id in existing_records_map:
                    rec_item = existing_records_map[enr_id]
                    rec_item.status = status_val
                    rec_item.late_time = late_time_val
                    rec_item.remarks = remarks_val
                    rec_item.save(update_fields=['status', 'late_time', 'remarks', 'updated_at'])
                    saved_count += 1
                else:
                    AttendanceRecord.objects.create(
                        session=session_obj,
                        enrollment_id=enr_id,
                        status=status_val,
                        late_time=late_time_val,
                        remarks=remarks_val
                    )
                    saved_count += 1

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
                        'session_date': target_date.isoformat(),
                        'session_type': 'CLASS_DAILY',
                        'marked_by': user.username,
                        'total_records': saved_count
                    }
                )
            except Exception:
                pass

        return Response({
            "message": "Daily class attendance recorded successfully.",
            "session_id": session_obj.id,
            "session_date": target_date.isoformat(),
            "records_count": saved_count
        }, status=status.HTTP_200_OK)



class StudentAttendanceDetailAPIView(APIView):
    """
    GET /api/v1/attendance/student/<enrollment_id>/
    Computes and returns 100% live, real attendance statistics, monthly breakdowns,
    and recent attendance sessions directly from AttendanceRecord models.
    Zero hardcoded numbers. Returns clean empty state (0 working days) when unrecorded.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, enrollment_id):
        from collections import defaultdict
        # Resolve enrollment
        enrollment = StudentAcademicEnrollment.objects.select_related(
            'student__user',
            'student__department',
            'academic_class__course',
            'academic_class__academic_year'
        ).filter(id=enrollment_id).first()

        if not enrollment:
            enrollment = StudentAcademicEnrollment.objects.select_related(
                'student__user',
                'student__department',
                'academic_class__course',
                'academic_class__academic_year'
            ).filter(student_id=enrollment_id).order_by('-created_at').first()

        if not enrollment:
            return Response({"detail": "Student academic enrollment not found."}, status=status.HTTP_404_NOT_FOUND)

        student = enrollment.student
        student_user = student.user
        student_name = student_user.get_full_name() or student_user.username
        acad_class = enrollment.academic_class
        session_label = f"Batch {acad_class.academic_year.name if acad_class and acad_class.academic_year else ''} · Semester {acad_class.current_semester if acad_class else 1}"

        # Fetch all attendance records for this enrollment
        records = list(AttendanceRecord.objects.filter(
            enrollment=enrollment
        ).select_related(
            'session',
            'session__assignment__subject'
        ).order_by('-session__session_date', '-session__period_number'))

        daily_records = [r for r in records if r.session.session_type == AttendanceSession.SessionType.CLASS_DAILY]
        lecture_records = [r for r in records if r.session.session_type == AttendanceSession.SessionType.SUBJECT_LECTURE]

        attended_statuses = {'PRESENT', 'LATE', 'EXCUSED'}

        # Calculate daily roll-call attendance
        daily_total = len(daily_records)
        daily_present = sum(1 for r in daily_records if r.status in attended_statuses)
        daily_absent = sum(1 for r in daily_records if r.status == 'ABSENT')
        daily_late = sum(1 for r in daily_records if r.status == 'LATE')
        daily_rate = round((daily_present / daily_total * 100), 2) if daily_total > 0 else 0.0

        # Calculate lecture attendance
        lecture_total = len(lecture_records)
        lecture_present = sum(1 for r in lecture_records if r.status in attended_statuses)
        lecture_absent = sum(1 for r in lecture_records if r.status == 'ABSENT')
        lecture_late = sum(1 for r in lecture_records if r.status == 'LATE')
        lecture_rate = round((lecture_present / lecture_total * 100), 2) if lecture_total > 0 else 0.0

        if daily_total > 0:
            total_working_days = daily_total
            present_days = daily_present
            absent_days = daily_absent
            late_days = daily_late
            overall_rate = daily_rate
        elif len(records) > 0:
            total_working_days = len(records)
            present_days = sum(1 for r in records if r.status in attended_statuses)
            absent_days = sum(1 for r in records if r.status == 'ABSENT')
            late_days = sum(1 for r in records if r.status == 'LATE')
            overall_rate = round((present_days / total_working_days * 100), 2) if total_working_days > 0 else 0.0
        else:
            total_working_days = 0
            present_days = 0
            absent_days = 0
            late_days = 0
            overall_rate = 0.0

        # 1. Real Monthly Breakdown
        month_groups = defaultdict(list)
        for r in records:
            s_date = r.session.session_date
            key = (s_date.year, s_date.month)
            month_groups[key].append(r)

        monthly_history = []
        for (year, month_num) in sorted(month_groups.keys()):
            m_records = month_groups[(year, month_num)]
            m_total = len(m_records)
            m_present = sum(1 for r in m_records if r.status in attended_statuses)
            m_absent = sum(1 for r in m_records if r.status == 'ABSENT')
            m_late = sum(1 for r in m_records if r.status == 'LATE')
            m_rate = round((m_present / m_total * 100), 2) if m_total > 0 else 0.0
            month_label = m_records[0].session.session_date.strftime("%B %Y")
            monthly_history.append({
                "month": month_label,
                "working_days": m_total,
                "present_days": m_present,
                "absent_days": m_absent,
                "late_days": m_late,
                "attendance_rate": m_rate
            })

        # 2. Real Recent Attendance (Last 5 to 10 records)
        recent_attendance = []
        for r in records[:10]:
            s_date = r.session.session_date
            sub_name = (
                r.session.assignment.subject.name
                if r.session.assignment and r.session.assignment.subject
                else ("Daily Roll-call" if r.session.session_type == "CLASS_DAILY" else "Class Session")
            )
            time_display = "—"
            if r.late_time:
                time_display = r.late_time.strftime("%I:%M %p").lstrip('0')
            elif r.status == 'PRESENT':
                time_display = "On time"

            disp_status = "Present"
            if r.status == 'ABSENT':
                disp_status = "Absent"
            elif r.status == 'LATE':
                disp_status = "Late"
            elif r.status == 'EXCUSED':
                disp_status = "Excused"

            recent_attendance.append({
                "date": s_date.strftime("%d %b %Y"),
                "status": disp_status,
                "time": time_display,
                "session_type": sub_name
            })

        # 3. Subject-wise lecture breakdown
        subject_groups = defaultdict(list)
        for r in lecture_records:
            if r.session.assignment and r.session.assignment.subject:
                sub = r.session.assignment.subject
                subject_groups[sub.id].append((sub, r))

        subject_breakdown = []
        for sub_id, items in subject_groups.items():
            sub_obj = items[0][0]
            s_recs = [it[1] for it in items]
            s_tot = len(s_recs)
            s_att = sum(1 for r in s_recs if r.status in attended_statuses)
            s_abs = sum(1 for r in s_recs if r.status == 'ABSENT')
            s_late = sum(1 for r in s_recs if r.status == 'LATE')
            s_pct = round((s_att / s_tot * 100), 2) if s_tot > 0 else 0.0
            subject_breakdown.append({
                "subject_id": sub_obj.id,
                "subject_code": sub_obj.code,
                "subject_name": sub_obj.name,
                "total_lectures": s_tot,
                "attended_lectures": s_att,
                "absent_lectures": s_abs,
                "late_lectures": s_late,
                "percentage": s_pct,
                "is_shortage": s_tot >= 5 and s_pct < 75.0
            })

        return Response({
            "enrollment_id": enrollment.id,
            "student_id": str(student.id),
            "student_name": student_name,
            "admission_number": student.admission_number,
            "roll_number": enrollment.roll_number or '',
            "session_label": session_label,

            # Direct metrics expected by HOD frontend:
            "total_working_days": total_working_days,
            "present_days": present_days,
            "absent_days": absent_days,
            "late_days": late_days,
            "attendance_rate": overall_rate,
            "overall_percentage": overall_rate,
            "is_shortage": total_working_days >= 5 and overall_rate < 75.0,

            # Breakdown containers:
            "daily_attendance": {
                "total_days": daily_total,
                "attended_days": daily_present,
                "absent_days": daily_absent,
                "late_days": daily_late,
                "percentage": daily_rate,
                "is_shortage": daily_total >= 5 and daily_rate < 75.0
            },
            "lecture_attendance": {
                "total_lectures": lecture_total,
                "attended_lectures": lecture_present,
                "absent_lectures": lecture_absent,
                "late_lectures": lecture_late,
                "percentage": lecture_rate,
                "is_shortage": lecture_total >= 5 and lecture_rate < 75.0
            },
            "monthly_history": monthly_history,
            "recent_attendance": recent_attendance,
            "subject_breakdown": subject_breakdown,
        }, status=status.HTTP_200_OK)

