from decimal import Decimal
from rest_framework import serializers
from django.db import transaction
from .models import Assessment, StudentMark
from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment

class StudentMarkItemSerializer(serializers.Serializer):
    enrollment = serializers.PrimaryKeyRelatedField(
        queryset=StudentAcademicEnrollment.objects.all()
    )
    marks_obtained = serializers.DecimalField(
        max_digits=5,
        decimal_places=2,
        required=False,
        allow_null=True
    )
    is_absent = serializers.BooleanField(default=False)
    remarks = serializers.CharField(max_length=150, required=False, allow_blank=True)


class StudentMarkSerializer(serializers.ModelSerializer):
    student_name = serializers.CharField(source='enrollment.student.user.get_full_name', read_only=True)
    roll_number = serializers.CharField(source='enrollment.roll_number', read_only=True)
    register_number = serializers.CharField(source='enrollment.student.register_number', read_only=True)

    class Meta:
        model = StudentMark
        fields = [
            'id', 'enrollment', 'student_name', 'roll_number',
            'register_number', 'marks_obtained', 'is_absent',
            'remarks', 'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']


class AssessmentSerializer(serializers.ModelSerializer):
    subject_code = serializers.CharField(source='assignment.subject.code', read_only=True)
    subject_name = serializers.CharField(source='assignment.subject.name', read_only=True)
    class_name = serializers.CharField(source='assignment.academic_class.__str__', read_only=True)
    paper_type = serializers.CharField(
        source='assignment.course_basket_item.paper_type',
        read_only=True,
        allow_null=True
    )
    marks = StudentMarkSerializer(many=True, read_only=True)

    class Meta:
        model = Assessment
        fields = [
            'id', 'assignment', 'subject_code', 'subject_name',
            'class_name', 'paper_type', 'title', 'assessment_type',
            'max_marks', 'pass_marks', 'assessment_date',
            'status', 'marks', 'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']

    def validate(self, attrs):
        max_marks = attrs.get('max_marks') or (self.instance.max_marks if self.instance else None)
        pass_marks = attrs.get('pass_marks') or (self.instance.pass_marks if self.instance else None)

        if max_marks is not None and pass_marks is not None:
            if pass_marks > max_marks:
                raise serializers.ValidationError({
                    "pass_marks": "Pass marks cannot exceed maximum marks."
                })
        return attrs


class BulkMarksSubmissionSerializer(serializers.Serializer):
    marks = StudentMarkItemSerializer(many=True)

    def validate(self, attrs):
        assessment = self.context['assessment']
        marks_data = attrs.get('marks', [])

        valid_enrollment_ids = set(
            StudentAcademicEnrollment.objects.filter(
                academic_class=assessment.assignment.academic_class,
                status='ENROLLED'
            ).values_list('id', flat=True)
        )
        if assessment.assignment.course_basket_item_id:
            valid_enrollment_ids = set(
                StudentSubjectEnrollment.objects.filter(
                    course_basket_item=assessment.assignment.course_basket_item,
                    status=StudentSubjectEnrollment.Status.REGISTERED,
                    student_academic_enrollment__status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
                ).values_list('student_academic_enrollment_id', flat=True)
            )

        submitted_ids = [m['enrollment'].id for m in marks_data]
        if len(submitted_ids) != len(set(submitted_ids)):
            raise serializers.ValidationError({"marks": "Duplicate student enrollments submitted."})

        for item in marks_data:
            eid = item['enrollment'].id
            if eid not in valid_enrollment_ids:
                raise serializers.ValidationError({
                    "marks": f"Student enrollment ID {eid} does not belong to class '{assessment.assignment.academic_class}'."
                })

            if not item.get('is_absent', False):
                obtained = item.get('marks_obtained')
                if obtained is None:
                    raise serializers.ValidationError({
                        "marks": f"Marks must be specified for enrollment {eid} unless absent."
                    })
                if obtained > assessment.max_marks:
                    raise serializers.ValidationError({
                        "marks": f"Marks ({obtained}) for enrollment {eid} exceed maximum marks ({assessment.max_marks})."
                    })
                if obtained < 0:
                    raise serializers.ValidationError({
                        "marks": f"Marks for enrollment {eid} cannot be negative."
                    })

        return attrs

    def save(self):
        assessment = self.context['assessment']
        marks_data = self.validated_data['marks']

        with transaction.atomic():
            for item in marks_data:
                enrollment = item['enrollment']
                is_absent = item.get('is_absent', False)
                marks_obtained = Decimal('0.00') if is_absent else item.get('marks_obtained')
                remarks = item.get('remarks', '')

                StudentMark.objects.update_or_create(
                    assessment=assessment,
                    enrollment=enrollment,
                    defaults={
                        'marks_obtained': marks_obtained,
                        'is_absent': is_absent,
                        'remarks': remarks
                    }
                )
        return assessment