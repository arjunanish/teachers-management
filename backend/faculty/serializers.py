from rest_framework import serializers
from academics.models import AcademicClass, Subject, CourseBasketItem, Department
from .models import TeacherProfile, TeacherAssignment


class TeacherProfileSerializer(serializers.ModelSerializer):
    username = serializers.CharField(source='user.username', read_only=True)
    email = serializers.EmailField(source='user.email', read_only=True)
    full_name = serializers.SerializerMethodField()
    department_name = serializers.CharField(source='department.name', read_only=True)
    class_teacher_classes = serializers.SerializerMethodField()

    class Meta:
        model = TeacherProfile
        fields = [
            'id', 'user', 'username', 'email', 'full_name',
            'employee_id', 'department', 'department_name',
            'qualification', 'specialization', 'joining_date', 'is_active',
            'class_teacher_classes',
            'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']

    def get_full_name(self, obj):
        return obj.user.get_full_name() or obj.user.username

    def get_class_teacher_classes(self, obj):
        return [
            {
                'id': academic_class.id,
                'name': str(academic_class),
                'course_code': academic_class.course.code,
                'year_number': academic_class.year_number,
                'academic_year': academic_class.academic_year.name,
            }
            for academic_class in obj.primary_classes.select_related(
                'course', 'academic_year'
            ).all()
        ]

    def validate_employee_id(self, value):
        return value.upper().strip() if value else None


class TeacherAssignmentSerializer(serializers.ModelSerializer):
    teacher_name = serializers.SerializerMethodField()
    teacher_employee_id = serializers.CharField(source='teacher.employee_id', read_only=True)
    academic_class_name = serializers.CharField(source='academic_class.__str__', read_only=True)
    subject_code = serializers.CharField(source='subject.code', read_only=True)
    subject_name = serializers.CharField(source='subject.name', read_only=True)
    paper_type = serializers.CharField(source='course_basket_item.paper_type', read_only=True)
    basket_item_name = serializers.CharField(source='course_basket_item.subject.name', read_only=True)

    class Meta:
        model = TeacherAssignment
        fields = [
            'id', 'teacher', 'teacher_name', 'teacher_employee_id',
            'academic_class', 'academic_class_name',
            'subject', 'subject_code', 'subject_name',
            'course_basket_item', 'paper_type', 'basket_item_name',
            'is_active', 'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']

    def get_teacher_name(self, obj):
        return obj.teacher.user.get_full_name() or obj.teacher.user.username

    def validate(self, attrs):
        subject = attrs.get('subject') or (self.instance.subject if self.instance else None)
        academic_class = attrs.get('academic_class') or (self.instance.academic_class if self.instance else None)
        course_basket_item = attrs.get(
            'course_basket_item',
            self.instance.course_basket_item if self.instance else None
        )

        if subject and academic_class:
            if course_basket_item:
                if course_basket_item.subject_id != subject.id:
                    raise serializers.ValidationError({
                        "course_basket_item": "Basket item subject must match the assigned subject."
                    })
                if course_basket_item.course_basket.academic_class_id != academic_class.id:
                    raise serializers.ValidationError({
                        "course_basket_item": "Basket item cohort must match the assigned academic class."
                    })
                if not course_basket_item.is_active or not course_basket_item.course_basket.is_active:
                    raise serializers.ValidationError({
                        "course_basket_item": "Only active basket items can be assigned."
                    })
            elif subject.course != academic_class.course:
                raise serializers.ValidationError({
                    "subject": f"Subject '{subject.code}' does not belong to course '{academic_class.course.code}'."
                })
        return attrs