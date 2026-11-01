from rest_framework import serializers
from timetable.models import Classroom, PeriodDefinition, TimetableSlot
from timetable.services import TimetableConflictService
from academics.models import AcademicClass, CourseBasketItem
from faculty.models import TeacherAssignment


class ClassroomSerializer(serializers.ModelSerializer):
    department_code = serializers.CharField(source='department.code', read_only=True)
    department_name = serializers.CharField(source='department.name', read_only=True)

    class Meta:
        model = Classroom
        fields = [
            'id',
            'room_number',
            'building',
            'capacity',
            'department',
            'department_code',
            'department_name',
            'is_active',
            'created_at',
            'updated_at',
        ]


class PeriodDefinitionSerializer(serializers.ModelSerializer):
    academic_year_name = serializers.CharField(source='academic_year.name', read_only=True)
    day_name = serializers.CharField(source='get_day_of_week_display', read_only=True)

    class Meta:
        model = PeriodDefinition
        fields = [
            'id',
            'academic_year',
            'academic_year_name',
            'day_of_week',
            'day_name',
            'period_number',
            'start_time',
            'end_time',
            'is_break',
            'name',
        ]

    def validate(self, attrs):
        start = attrs.get('start_time') or (self.instance.start_time if self.instance else None)
        end = attrs.get('end_time') or (self.instance.end_time if self.instance else None)
        if start and end and start >= end:
            raise serializers.ValidationError({'end_time': 'End time must be strictly after start time.'})
        return attrs
class TimetableSlotReadSerializer(serializers.ModelSerializer):
    period_detail = PeriodDefinitionSerializer(source='period', read_only=True)
    classroom_number = serializers.CharField(source='classroom.room_number', read_only=True, default=None)
    academic_class_name = serializers.SerializerMethodField()
    subject_code = serializers.CharField(source='teacher_assignment.subject.code', read_only=True)
    subject_name = serializers.CharField(source='teacher_assignment.subject.name', read_only=True)
    teacher_name = serializers.SerializerMethodField()
    basket_name = serializers.CharField(source='course_basket_item.course_basket.name', read_only=True, default=None)

    class Meta:
        model = TimetableSlot
        fields = [
            'id',
            'period',
            'period_detail',
            'slot_type',
            'course_category',
            'academic_class',
            'academic_class_name',
            'teacher_assignment',
            'subject_code',
            'subject_name',
            'teacher_name',
            'course_basket_item',
            'basket_name',
            'classroom',
            'classroom_number',
            'is_active',
            'created_at',
        ]

    def get_teacher_name(self, obj):
        if obj.teacher_assignment and obj.teacher_assignment.teacher:
            user = obj.teacher_assignment.teacher.user
            return user.get_full_name() or user.username
        return 'TBD'

    def get_academic_class_name(self, obj):
        return str(obj.academic_class) if obj.academic_class else None


class TimetableSlotWriteSerializer(serializers.ModelSerializer):
    classroom = serializers.PrimaryKeyRelatedField(
        queryset=Classroom.objects.all(),
        required=False,
        allow_null=True
    )
    course_basket_item = serializers.PrimaryKeyRelatedField(
        queryset=CourseBasketItem.objects.all(),
        required=False,
        allow_null=True
    )

    class Meta:
        model = TimetableSlot
        fields = [
            'id',
            'period',
            'slot_type',
            'academic_class',
            'teacher_assignment',
            'course_basket_item',
            'course_category',
            'classroom',
            'is_active',
        ]
        extra_kwargs = {
            'classroom': {'required': False, 'allow_null': True},
            'course_basket_item': {'required': False, 'allow_null': True},
            'course_category': {'required': False, 'allow_null': True},
        }

    def validate(self, attrs):
        slot_type = attrs.get('slot_type') or (self.instance.slot_type if self.instance else TimetableSlot.SlotType.CORE)
        course_basket_item = attrs.get('course_basket_item') or (self.instance.course_basket_item if self.instance else None)
        academic_class = attrs.get('academic_class') or (self.instance.academic_class if self.instance else None)
        teacher_assignment = attrs.get('teacher_assignment') or (self.instance.teacher_assignment if self.instance else None)
        period = attrs.get('period') or (self.instance.period if self.instance else None)
        classroom = attrs.get('classroom') if 'classroom' in attrs else (self.instance.classroom if self.instance else None)

        # 1. FYUGP അലോക്കേഷൻ സിങ്കിംഗ്: ടീച്ചർ അസൈൻമെന്റിൽ ബാസ്കറ്റ് ഉണ്ടെങ്കിൽ അത് ഓട്ടോമാറ്റിക് ആയി ലിങ്ക് ചെയ്യുന്നു
        if teacher_assignment and not course_basket_item:
            if hasattr(teacher_assignment, 'course_basket_item') and teacher_assignment.course_basket_item:
                course_basket_item = teacher_assignment.course_basket_item
                attrs['course_basket_item'] = course_basket_item

        # 2. സ്ട്രക്ചറൽ വാലിഡേഷൻ
        if slot_type == TimetableSlot.SlotType.BASKET_ELECTIVE:
            if not course_basket_item:
                raise serializers.ValidationError({'course_basket_item': 'Required for elective basket slots.'})
            if teacher_assignment and teacher_assignment.course_basket_item_id != course_basket_item.id:
                raise serializers.ValidationError({
                    'teacher_assignment': 'Selected teacher assignment does not correspond to the selected course basket item.'
                })
        elif slot_type == TimetableSlot.SlotType.CORE:
            if not academic_class:
                raise serializers.ValidationError({'academic_class': 'Academic Class is mandatory for Core slots.'})
            # Core സ്ലോട്ടുകളിൽ course_basket_item ബ്ലോക്ക് ചെയ്തിരുന്ന തെറ്റായ പഴയ ചെക്ക് പൂർണ്ണമായി നീക്കം ചെയ്തു!

        # 3. ടൈംടേബിൾ കോൺഫ്ലിക്റ്റ് ഡിറ്റക്ഷൻ (ക്ലാഷ് ഉണ്ടെങ്കിൽ മാത്രം)
        exclude_id = self.instance.id if self.instance else None
        conflicts = TimetableConflictService.check_conflicts(
            period=period,
            teacher_assignment=teacher_assignment,
            slot_type=slot_type,
            academic_class=academic_class,
            course_basket_item=course_basket_item,
            classroom=classroom,
            exclude_slot_id=exclude_id
        )

        if conflicts:
            raise serializers.ValidationError({
                'non_field_errors': [c['message'] for c in conflicts],
                'details': conflicts
            })

        return attrs