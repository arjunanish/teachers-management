from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied
from django.db import transaction

from accounts.models import CustomUser
from faculty.models import TeacherAssignment
from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment
from timetable.models import TimetableSlot
from .models import AttendanceSession, AttendanceRecord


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

    class Meta:
        model = AttendanceSession
        fields = [
            'id', 'timetable_slot', 'assignment', 'subject_code', 'subject_name',
            'academic_class_name', 'session_date', 'period_number', 'session_type',
            'is_locked', 'remarks', 'records', 'created_at'
        ]
        read_only_fields = ['id', 'created_at']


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
    period_number = serializers.IntegerField(
        required=False,
        allow_null=True,
        min_value=1,
        max_value=10
    )
    records = AttendanceRecordItemSerializer(many=True, write_only=True)

    class Meta:
        model = AttendanceSession
        fields = ['id', 'timetable_slot', 'assignment', 'session_date', 'period_number', 'remarks', 'records']
        read_only_fields = ['id']
        validators = []  # Bypass DRF's auto-validator so slot-bound extraction works seamlessly

    def validate(self, attrs):
        request = self.context.get('request')
        user = request.user if request else None
        slot = attrs.get('timetable_slot')
        session_date = attrs.get('session_date')
        records = attrs.get('records', [])

        # 1. Authoritative slot binding
        if slot:
            attrs['assignment'] = slot.teacher_assignment
            attrs['period_number'] = slot.period.period_number

            day_map = {0: 'MON', 1: 'TUE', 2: 'WED', 3: 'THU', 4: 'FRI', 5: 'SAT', 6: 'SUN'}
            expected_day = day_map.get(session_date.weekday())
            if expected_day != slot.period.day_of_week:
                raise serializers.ValidationError({
                    'session_date': f'Selected date {session_date} ({expected_day}) does not match timetable day ({slot.period.day_of_week}).'
                })

            if AttendanceSession.objects.filter(timetable_slot=slot, session_date=session_date).exists():
                raise serializers.ValidationError({
                    'timetable_slot': 'An attendance session has already been recorded for this timetable slot on this date.'
                })

            if user and user.role == CustomUser.Role.TEACHER:
                is_assigned = (slot.teacher_assignment.teacher.user_id == user.id)
                is_substitute = bool(slot.substitute_teacher and slot.substitute_teacher.user_id == user.id)
                if not is_assigned and not is_substitute:
                    raise PermissionDenied('You are not authorized to mark attendance for this timetable slot.')

        assignment = attrs.get('assignment')
        if not assignment:
            raise serializers.ValidationError({'assignment': 'A valid teaching assignment or timetable slot is required.'})

        period_number = attrs.get('period_number')
        if not period_number:
            raise serializers.ValidationError({'period_number': 'Period number is required.'})

        if AttendanceSession.objects.filter(assignment=assignment, session_date=session_date, period_number=period_number).exists():
            raise serializers.ValidationError({
                'non_field_errors': f'Attendance session already recorded for this assignment on {session_date} period {period_number}.'
            })

        # 2. Authoritative roster validation
        if assignment.course_basket_item_id:
            valid_enrollment_ids = set(
                StudentSubjectEnrollment.objects.filter(
                    course_basket_item=assignment.course_basket_item,
                    status=StudentSubjectEnrollment.Status.REGISTERED,
                    student_academic_enrollment__status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
                ).values_list('student_academic_enrollment_id', flat=True)
            )
        else:
            valid_enrollment_ids = set(
                StudentAcademicEnrollment.objects.filter(
                    academic_class=assignment.academic_class,
                    status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
                ).values_list('id', flat=True)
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
        return session