from rest_framework import serializers
from django.apps import apps

from .models import (
    Department,
    Course,
    AcademicYear,
    Semester,
    Subject,
    AcademicClass,
    DepartmentHODAssignment,
    CourseBasket,
    CourseBasketItem,
)


class DepartmentHODAssignmentSerializer(serializers.ModelSerializer):
    hod_name = serializers.CharField(source='hod.get_full_name', read_only=True)
    hod_email = serializers.CharField(source='hod.email', read_only=True)

    class Meta:
        model = DepartmentHODAssignment
        fields = ['id', 'hod', 'hod_name', 'hod_email', 'start_date', 'end_date', 'is_active']
        read_only_fields = fields


class DepartmentSerializer(serializers.ModelSerializer):
    current_hod = serializers.SerializerMethodField()

    class Meta:
        model = Department
        fields = ['id', 'name', 'code', 'current_hod', 'is_active', 'created_at', 'updated_at']
        read_only_fields = ['id', 'created_at', 'updated_at']

    def get_current_hod(self, obj):
        assignment = obj.current_hod_assignment
        if assignment and assignment.hod:
            return {
                "id": str(assignment.hod.id),
                "name": assignment.hod.get_full_name() or assignment.hod.username,
                "email": assignment.hod.email,
                "start_date": assignment.start_date
            }
        return None


class CourseSerializer(serializers.ModelSerializer):
    department_name = serializers.CharField(source='department.name', read_only=True)
    department_code = serializers.CharField(source='department.code', read_only=True)

    class Meta:
        model = Course
        fields = [
            'id', 'department', 'department_name', 'department_code',
            'name', 'code', 'total_semesters', 'is_active',
            'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']


class AcademicYearSerializer(serializers.ModelSerializer):
    class Meta:
        model = AcademicYear
        fields = ['id', 'name', 'start_date', 'end_date', 'is_current', 'created_at', 'updated_at']
        read_only_fields = ['id', 'created_at', 'updated_at']


class SemesterSerializer(serializers.ModelSerializer):
    course_code = serializers.CharField(source='course.code', read_only=True)

    class Meta:
        model = Semester
        fields = ['id', 'course', 'course_code', 'semester_number', 'is_active', 'created_at', 'updated_at']
        read_only_fields = ['id', 'created_at', 'updated_at']


class SubjectSerializer(serializers.ModelSerializer):
    course_code = serializers.CharField(source='course.code', read_only=True)
    department_name = serializers.CharField(source='course.department.name', read_only=True)

    class Meta:
        model = Subject
        fields = [
            'id', 'course', 'course_code', 'department_name', 'semester_number',
            'name', 'code', 'subject_type', 'credits', 'is_active',
            'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']


class AcademicClassSerializer(serializers.ModelSerializer):
    course_name = serializers.CharField(source='course.name', read_only=True)
    course_code = serializers.CharField(source='course.code', read_only=True)
    academic_year_name = serializers.CharField(source='academic_year.name', read_only=True)
    year_display = serializers.CharField(source='get_year_number_display', read_only=True)
    class_teacher_name = serializers.SerializerMethodField()

    class Meta:
        model = AcademicClass
        fields = [
            'id',
            'course',
            'course_name',
            'course_code',
            'academic_year',
            'academic_year_name',
            'year_number',
            'year_display',
            'class_teacher',
            'class_teacher_name',
            'is_active',
            'created_at',
            'updated_at',
        ]
        read_only_fields = ['id', 'class_teacher', 'class_teacher_name', 'created_at', 'updated_at']

    def get_class_teacher_name(self, obj):
        if not obj.class_teacher_id:
            return None
        return obj.class_teacher.user.get_full_name() or obj.class_teacher.user.username


class CourseBasketSerializer(serializers.ModelSerializer):
    academic_class_name = serializers.CharField(source='academic_class.__str__', read_only=True)
    course_name = serializers.CharField(source='academic_class.course.name', read_only=True)
    academic_year_name = serializers.CharField(source='academic_class.academic_year.name', read_only=True)
    items_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = CourseBasket
        fields = [
            'id',
            'name',
            'academic_class',
            'academic_class_name',
            'course_name',
            'academic_year_name',
            'semester_number',
            'registration_start',
            'registration_end',
            'is_active',
            'items_count',
            'created_at',
            'updated_at',
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']

    def validate_name(self, value):
        cleaned = value.strip()
        if not cleaned:
            raise serializers.ValidationError("Basket name cannot be blank.")
        return cleaned

    def validate(self, attrs):
        instance = getattr(self, 'instance', None)
        academic_class = attrs.get('academic_class', instance.academic_class if instance else None)
        semester_number = attrs.get('semester_number', instance.semester_number if instance else None)
        reg_start = attrs.get('registration_start', instance.registration_start if instance else None)
        reg_end = attrs.get('registration_end', instance.registration_end if instance else None)

        if academic_class and semester_number:
            class_year = academic_class.year_number
            semester_year = (semester_number - 1) // 2 + 1
            if semester_year != class_year:
                raise serializers.ValidationError({
                    'semester_number': f"Semester {semester_number} does not match Year {class_year} of the selected class."
                })

            if semester_number not in [1, 2, 3]:
                raise serializers.ValidationError({
                    'semester_number': "Offerings are currently restricted to Semester 1, Semester 2, or Semester 3."
                })

        if reg_start and reg_end and reg_end <= reg_start:
            raise serializers.ValidationError({
                'registration_end': "Registration end date must be strictly after registration start date."
            })

        return attrs


class CourseBasketItemSerializer(serializers.ModelSerializer):
    subject_code = serializers.CharField(source='subject.code', read_only=True)
    subject_name = serializers.CharField(source='subject.name', read_only=True)
    subject_department = serializers.CharField(source='subject.course.department.name', read_only=True)
    credits = serializers.IntegerField(source='subject.credits', read_only=True)
    registered_count = serializers.SerializerMethodField()

    class Meta:
        model = CourseBasketItem
        fields = [
            'id',
            'course_basket',
            'subject',
            'subject_code',
            'subject_name',
            'subject_department',
            'credits',
            'paper_type',
            'is_active',
            'registered_count',
            'created_at',
            'updated_at',
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']

    def get_registered_count(self, obj):
        # 1. Read from annotated field if pre-aggregated by ViewSet for O(1) performance
        if hasattr(obj, 'annotated_registered_count'):
            return obj.annotated_registered_count

        # 2. Resilient fallback using dynamic model resolution (prevents circular imports)
        EnrollmentModel = apps.get_model('students', 'StudentSubjectEnrollment')
        if EnrollmentModel:
            return EnrollmentModel.objects.filter(
                course_basket_item=obj,
                status=EnrollmentModel.Status.REGISTERED
            ).count()
        return 0