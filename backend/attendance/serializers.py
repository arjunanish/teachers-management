from rest_framework import serializers
from django.db import transaction
from .models import AttendanceSession, AttendanceRecord
from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment

class AttendanceRecordItemSerializer(serializers.Serializer):
    enrollment = serializers.PrimaryKeyRelatedField(
        queryset=StudentAcademicEnrollment.objects.all()
    )
    status = serializers.ChoiceField(choices=AttendanceRecord.Status.choices)
    remarks = serializers.CharField(max_length=150, required=False, allow_blank=True)


class AttendanceRecordSerializer(serializers.ModelSerializer):
    roll_number = serializers.CharField(source='enrollment.roll_number', read_only=True)
    student_name = serializers.CharField(source='enrollment.student.user.get_full_name', read_only=True)

    class Meta:
        model = AttendanceRecord
        fields = ['id', 'enrollment', 'roll_number', 'student_name', 'status', 'remarks']
        read_only_fields = ['id']


class AttendanceSessionSerializer(serializers.ModelSerializer):
    records = AttendanceRecordSerializer(many=True, read_only=True)
    subject_code = serializers.CharField(source='assignment.subject.code', read_only=True)
    subject_name = serializers.CharField(source='assignment.subject.name', read_only=True)
    academic_class_name = serializers.CharField(source='assignment.academic_class.__str__', read_only=True)

    class Meta:
        model = AttendanceSession
        fields = [
            'id', 'assignment', 'subject_code', 'subject_name',
            'academic_class_name', 'session_date', 'period_number',
            'is_locked', 'remarks', 'records', 'created_at'
        ]
        read_only_fields = ['id', 'created_at']


class BulkAttendanceCreateSerializer(serializers.ModelSerializer):
    records = AttendanceRecordItemSerializer(many=True, write_only=True)

    class Meta:
        model = AttendanceSession
        fields = ['id', 'assignment', 'session_date', 'period_number', 'remarks', 'records']
        read_only_fields = ['id']

    def validate(self, attrs):
        assignment = attrs.get('assignment')
        records = attrs.get('records', [])
        
        valid_enrollment_ids = set(
            StudentAcademicEnrollment.objects.filter(
                academic_class=assignment.academic_class
            ).values_list('id', flat=True)
        )
        if assignment.course_basket_item_id:
            valid_enrollment_ids = set(
                StudentSubjectEnrollment.objects.filter(
                    course_basket_item=assignment.course_basket_item,
                    status=StudentSubjectEnrollment.Status.REGISTERED,
                    student_academic_enrollment__status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
                ).values_list('student_academic_enrollment_id', flat=True)
            )

        submitted_enrollment_ids = [r['enrollment'].id for r in records]
        
        if len(submitted_enrollment_ids) != len(set(submitted_enrollment_ids)):
            raise serializers.ValidationError({"records": "Duplicate student enrollment IDs in submitted roster."})

        for eid in submitted_enrollment_ids:
            if eid not in valid_enrollment_ids:
                raise serializers.ValidationError({
                    "records": f"Student enrollment ID {eid} does not belong to class '{assignment.academic_class}'."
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
                    remarks=item.get('remarks', '')
                )
                for item in records_data
            ]
            AttendanceRecord.objects.bulk_create(record_objects)

        return session