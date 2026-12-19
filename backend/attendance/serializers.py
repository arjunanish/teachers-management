from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied
from django.db import transaction
from django.utils import timezone

from accounts.models import CustomUser
from faculty.models import ApprovalStatusChoices, FacultyLeaveSubstitution, TeacherAssignment
from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment
from timetable.models import TimetableSlot
from .models import AttendanceSession, AttendanceRecord
from .services import (
    resolve_period_leave_authority,
    resolve_period_timing,
    resolve_substitution_context,
    sync_digital_logbook_entry,
    sync_late_records_for_session,
)


class AttendanceRecordItemSerializer(serializers.Serializer):
    enrollment = serializers.PrimaryKeyRelatedField(
        queryset=StudentAcademicEnrollment.objects.all()
    )
    status = serializers.ChoiceField(choices=AttendanceRecord.Status.choices)
    late_time = serializers.TimeField(required=False, allow_null=True)
    remarks = serializers.CharField(max_length=150, required=False, allow_blank=True)


class AttendanceRecordSerializer(serializers.ModelSerializer):
    roll_number = serializers.CharField(source='enrollment.roll_number', read_only=True)
    student_name = serializers.CharField(source='enrollment.student.user.get_full_name', read_only=True)

    class Meta:
        model = AttendanceRecord
        fields = ['id', 'enrollment', 'roll_number', 'student_name', 'status', 'late_time', 'remarks']
        read_only_fields = ['id']


class AttendanceSessionSerializer(serializers.ModelSerializer):
    records = AttendanceRecordSerializer(many=True, read_only=True)
    subject_code = serializers.CharField(source='assignment.subject.code', read_only=True)
    subject_name = serializers.CharField(source='assignment.subject.name', read_only=True)
    academic_class_name = serializers.CharField(source='assignment.academic_class.__str__', read_only=True)
    substitute_teacher_name = serializers.SerializerMethodField()
    absent_teacher_name = serializers.SerializerMethodField()
    is_substitution = serializers.SerializerMethodField()
    period_timing = serializers.SerializerMethodField()
    log_entry_id = serializers.SerializerMethodField()
    can_edit = serializers.SerializerMethodField()
    can_unlock = serializers.SerializerMethodField()
    is_read_only = serializers.SerializerMethodField()

    class Meta:
        model = AttendanceSession
        fields = [
            'id', 'timetable_slot', 'assignment', 'subject_code', 'subject_name',
            'academic_class_name', 'session_date', 'period_number', 'period_timing',
            'session_type', 'is_locked', 'unlocked_at', 'remarks',
            'substitute_teacher_name', 'absent_teacher_name', 'substitute_teacher',
            'is_substitution', 'log_entry_id', 'can_edit', 'can_unlock', 'is_read_only',
            'records', 'created_at'
        ]
        read_only_fields = ['id', 'created_at', 'unlocked_at']

    def _get_request_role(self):
        req = self.context.get('request') if hasattr(self, 'context') and self.context else None
        user = getattr(req, 'user', None)
        return getattr(user, 'role', None)

    def get_can_edit(self, obj):
        role = self._get_request_role()
        if role == 'PRINCIPAL':
            return False
        if role in ('HOD', 'ADMIN'):
            return True
        return not bool(obj.is_locked)

    def get_can_unlock(self, obj):
        return self._get_request_role() in ('HOD', 'ADMIN')

    def get_is_read_only(self, obj):
        return not self.get_can_edit(obj)

    def get_substitute_teacher_name(self, obj):
        if obj.substitute_teacher and obj.substitute_teacher.user:
            return obj.substitute_teacher.user.get_full_name() or obj.substitute_teacher.user.username
        return None

    def get_absent_teacher_name(self, obj):
        if self.get_is_substitution(obj) and obj.assignment and obj.assignment.teacher and obj.assignment.teacher.user:
            return obj.assignment.teacher.user.get_full_name() or obj.assignment.teacher.user.username
        return None

    def get_is_substitution(self, obj):
        return bool(
            (obj.substitute_teacher_id and obj.assignment_id and obj.substitute_teacher_id != obj.assignment.teacher_id)
            or obj.leave_substitution_id
        )

    def get_period_timing(self, obj):
        return resolve_period_timing(
            obj.period_number,
            slot=obj.timetable_slot,
            academic_class=obj.academic_class or (obj.assignment.academic_class if obj.assignment else None),
            target_date=obj.session_date,
        )

    def get_log_entry_id(self, obj):
        log_entry = getattr(obj, 'log_entry', None)
        return log_entry.id if log_entry else None


class BulkAttendanceCreateSerializer(serializers.ModelSerializer):
    timetable_slot = serializers.PrimaryKeyRelatedField(
        queryset=TimetableSlot.objects.filter(is_active=True),
        required=False,
        allow_null=True
    )
    assignment = serializers.PrimaryKeyRelatedField(
        queryset=TeacherAssignment.objects.all(),
        required=False,
        allow_null=True
    )
    session_date = serializers.DateField(required=False)
    period_number = serializers.IntegerField(
        required=False,
        allow_null=True,
        min_value=1,
        max_value=10
    )
    substitution_id = serializers.IntegerField(
        required=False,
        allow_null=True,
        write_only=True
    )
    records = AttendanceRecordItemSerializer(many=True)
    log_entry_id = serializers.SerializerMethodField(read_only=True)

    class Meta:
        model = AttendanceSession
        fields = [
            'id', 'timetable_slot', 'assignment', 'session_date',
            'period_number', 'substitution_id', 'remarks', 'records', 'log_entry_id'
        ]
        read_only_fields = ['id', 'log_entry_id']
        validators = []  # Bypass DRF's auto-validator so slot-bound extraction works seamlessly

    def get_log_entry_id(self, obj):
        log_entry = getattr(obj, 'log_entry', None)
        return log_entry.id if log_entry else None

    def validate(self, attrs):
        request = self.context.get('request')
        user = request.user if request else None
        instance = self.instance

        if instance is not None:
            if 'assignment' in attrs and attrs['assignment'] != instance.assignment:
                raise PermissionDenied("Cannot change the subject assignment on an existing attendance session.")
            if 'timetable_slot' in attrs and attrs['timetable_slot'] != instance.timetable_slot:
                raise PermissionDenied("Cannot change the timetable slot on an existing attendance session.")

        slot = attrs.get('timetable_slot', instance.timetable_slot if instance else None)
        session_date = attrs.get('session_date', instance.session_date if instance else None)
        assignment = attrs.get('assignment', instance.assignment if instance else None)
        period_number = attrs.get('period_number', instance.period_number if instance else None)
        substitution_id = attrs.get('substitution_id')
        records = attrs.get('records', [])

        if not session_date:
            raise serializers.ValidationError({'session_date': 'Session date is required.'})
        today_local = timezone.localdate()
        if session_date > today_local:
            raise serializers.ValidationError({'session_date': 'Attendance cannot be recorded or edited for a future date.'})
        if user and user.role == CustomUser.Role.TEACHER:
            if not instance and session_date != today_local:
                raise PermissionDenied("Teachers can only mark lecture attendance for today's date.")
            if instance and session_date != today_local:
                now_ts = timezone.now()
                unlocked_valid = bool(
                    not instance.is_locked
                    and instance.unlocked_at
                    and now_ts <= instance.unlocked_at + timezone.timedelta(hours=24)
                )
                if not unlocked_valid:
                    raise PermissionDenied("Previous dates are Read-Only unless unlocked by HOD. Only today's attendance can be modified.")
        attrs['session_date'] = session_date

        # Resolve assignment/date/period when substitution_id is supplied directly
        explicit_leave_sub = None
        if substitution_id:
            explicit_leave_sub = (
                FacultyLeaveSubstitution.objects.filter(
                    id=substitution_id,
                    leave_request__hod_status=ApprovalStatusChoices.APPROVED,
                )
                .exclude(leave_request__principal_status=ApprovalStatusChoices.REJECTED)
                .select_related('leave_request__requester__user', 'substitute_teacher__user')
                .first()
            )
            if not explicit_leave_sub:
                raise serializers.ValidationError({'substitution_id': 'Approved substitution record not found.'})

            sub_ta, sub_slot, _ac, _subj, _sem, _yr = resolve_substitution_context(explicit_leave_sub)
            if not assignment and sub_ta:
                assignment = sub_ta
            if not slot and sub_slot and sub_slot.is_active:
                slot = sub_slot
            if not period_number:
                period_number = explicit_leave_sub.period
            if not attrs.get('session_date'):
                session_date = explicit_leave_sub.date
                attrs['session_date'] = session_date

        # 1. Authoritative slot binding
        if slot:
            assignment = slot.teacher_assignment
            period_number = slot.period.period_number
            attrs['timetable_slot'] = slot
            attrs['assignment'] = assignment
            attrs['period_number'] = period_number

            day_map = {0: 'MON', 1: 'TUE', 2: 'WED', 3: 'THU', 4: 'FRI', 5: 'SAT', 6: 'SUN'}
            expected_day = day_map.get(session_date.weekday())
            if expected_day != slot.period.day_of_week:
                raise serializers.ValidationError({
                    'session_date': f'Selected date {session_date} ({expected_day}) does not match timetable day ({slot.period.day_of_week}).'
                })

            slot_dup_qs = AttendanceSession.objects.filter(timetable_slot=slot, session_date=session_date)
            if instance:
                slot_dup_qs = slot_dup_qs.exclude(pk=instance.pk)
            if slot_dup_qs.exists():
                raise serializers.ValidationError({
                    'timetable_slot': 'An attendance session has already been recorded for this timetable slot on this date.'
                })

        if not assignment:
            raise serializers.ValidationError({'assignment': 'A valid teaching assignment or timetable slot is required.'})
        attrs['assignment'] = assignment

        if not period_number:
            raise serializers.ValidationError({'period_number': 'Period number is required.'})
        attrs['period_number'] = period_number

        dup_qs = AttendanceSession.objects.filter(
            assignment=assignment,
            session_date=session_date,
            period_number=period_number,
        )
        if instance:
            dup_qs = dup_qs.exclude(pk=instance.pk)
        if dup_qs.exists():
            raise serializers.ValidationError({
                'non_field_errors': f'Attendance session already recorded for this assignment on {session_date} period {period_number}.'
            })

        # 2. Leave & substitution ownership resolution
        authority = resolve_period_leave_authority(
            assignment,
            session_date,
            period_number=period_number,
            slot=slot,
        )
        if explicit_leave_sub and explicit_leave_sub.substitute_teacher_id:
            authority['leave_substitution'] = explicit_leave_sub
            authority['substitute_teacher'] = explicit_leave_sub.substitute_teacher
            authority['is_substituted'] = bool(
                explicit_leave_sub.substitute_teacher_id != assignment.teacher_id
            )

        if user and user.role == CustomUser.Role.TEACHER:
            is_assigned_teacher = bool(assignment.teacher and assignment.teacher.user_id == user.id)
            sub_profile = authority.get('substitute_teacher')
            is_assigned_sub = bool(sub_profile and sub_profile.user_id == user.id)

            if authority.get('is_substituted'):
                if is_assigned_teacher and not is_assigned_sub:
                    raise PermissionDenied(
                        'You cannot mark or edit attendance for this period because a substitute teacher is assigned for your leave.'
                    )
                if not is_assigned_sub:
                    raise PermissionDenied('You are not authorized to mark attendance for this substituted period.')
            else:
                if authority.get('absent_on_leave') and is_assigned_teacher:
                    raise PermissionDenied('You cannot mark or edit attendance while on approved leave for this date.')
                if not is_assigned_teacher:
                    raise PermissionDenied('You are not authorized to mark attendance for this subject period.')

        attrs['_resolved_substitute_teacher'] = authority.get('substitute_teacher') if authority.get('is_substituted') else None
        attrs['_resolved_leave_substitution'] = authority.get('leave_substitution') if authority.get('is_substituted') else None
        if not slot and authority.get('resolved_slot') and authority['resolved_slot'].is_active:
            attrs['timetable_slot'] = authority['resolved_slot']

        # 3. Authoritative roster validation
        from common.utils import get_assignment_target_students_queryset
        valid_enrollment_ids = set(
            get_assignment_target_students_queryset(assignment).values_list('id', flat=True)
        )

        submitted_enrollment_ids = [r['enrollment'].id for r in records]
        if len(submitted_enrollment_ids) != len(set(submitted_enrollment_ids)):
            raise serializers.ValidationError({'records': 'Duplicate student enrollment IDs in submitted roster.'})

        for eid in submitted_enrollment_ids:
            if eid not in valid_enrollment_ids:
                raise serializers.ValidationError({
                    'records': f'Student enrollment ID {eid} is not an active, registered student for this course.'
                })

        return attrs

    def create(self, validated_data):
        records_data = validated_data.pop('records')
        validated_data.pop('substitution_id', None)
        sub_teacher = validated_data.pop('_resolved_substitute_teacher', None)
        leave_sub = validated_data.pop('_resolved_leave_substitution', None)
        request = self.context.get('request')
        user = request.user if request and request.user.is_authenticated else None

        assignment = validated_data.get('assignment')
        if assignment and not validated_data.get('academic_class'):
            validated_data['academic_class'] = assignment.academic_class
        if user and not validated_data.get('marked_by'):
            validated_data['marked_by'] = user
        if sub_teacher:
            validated_data['substitute_teacher'] = sub_teacher
        if leave_sub:
            validated_data['leave_substitution'] = leave_sub

        with transaction.atomic():
            session = AttendanceSession.objects.create(**validated_data)
            record_objects = [
                AttendanceRecord(
                    session=session,
                    enrollment=item['enrollment'],
                    status=item['status'],
                    late_time=item.get('late_time') if item['status'] == AttendanceRecord.Status.LATE else None,
                    remarks=item.get('remarks', '')
                )
                for item in records_data
            ]
            AttendanceRecord.objects.bulk_create(record_objects)
            sync_digital_logbook_entry(session)
            sync_late_records_for_session(session)
        return session

    def update(self, instance, validated_data):
        records_data = validated_data.pop('records', None)
        validated_data.pop('substitution_id', None)
        sub_teacher = validated_data.pop('_resolved_substitute_teacher', None)
        leave_sub = validated_data.pop('_resolved_leave_substitution', None)
        request = self.context.get('request')
        user = request.user if request and request.user.is_authenticated else None

        with transaction.atomic():
            if 'remarks' in validated_data:
                instance.remarks = validated_data['remarks']
            if sub_teacher is not None:
                instance.substitute_teacher = sub_teacher
            if leave_sub is not None:
                instance.leave_substitution = leave_sub
            if user and not instance.marked_by:
                instance.marked_by = user
            instance.save()

            if records_data is not None:
                existing_map = {r.enrollment_id: r for r in instance.records.all()}
                for item in records_data:
                    enr = item['enrollment']
                    status_val = item['status']
                    late_val = item.get('late_time') if status_val == AttendanceRecord.Status.LATE else None
                    rem_val = item.get('remarks', '')
                    rec = existing_map.get(enr.id)
                    if rec:
                        rec.status = status_val
                        rec.late_time = late_val
                        rec.remarks = rem_val
                        rec.save(update_fields=['status', 'late_time', 'remarks', 'updated_at'])
                    else:
                        AttendanceRecord.objects.create(
                            session=instance,
                            enrollment=enr,
                            status=status_val,
                            late_time=late_val,
                            remarks=rem_val,
                        )

            sync_digital_logbook_entry(instance)
            sync_late_records_for_session(instance)
        return instance