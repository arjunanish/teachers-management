from django.db.models import Q
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied
from accounts.models import CustomUser
from common.utils import (
    get_admin_enabled_semesters_for_class,
    get_hod_managed_department_ids,
    is_semester_enabled_by_admin,
)
from timetable.models import Classroom, PeriodDefinition, TimetableSlot
from timetable.services import TimetableConflictService
from academics.models import AcademicClass, CourseBasketItem
from faculty.models import TeacherAssignment


def resolve_subject_category_display(raw_paper_type, teacher_dept=None, class_dept=None, subject_code=''):
    """
    Canonical uppercase Subject Type label for Principal Master Timetable:
    CORE, MINOR 1, MINOR 2, SECOND LANGUAGE, AEC, MDC, ELECTIVE, SEC, VAC, DSE.
    Never exposes individual language/course titles or faculty names.
    """
    pt = str(raw_paper_type or '').strip().upper().replace('_', ' ')
    pt = ' '.join(pt.split())

    def _dept_flags(dept_obj):
        if not dept_obj:
            return False, False
        code = str(getattr(dept_obj, 'code', '') or '').upper()
        name = str(getattr(dept_obj, 'name', '') or '').upper()
        is_lang = bool(getattr(dept_obj, 'is_language_department', False))
        is_eng = ('ENG' in code or 'ENGLISH' in name)
        return is_lang, is_eng

    t_is_lang, t_is_eng = _dept_flags(teacher_dept)
    c_is_lang, c_is_eng = _dept_flags(class_dept)
    s_code = str(subject_code or '').strip().upper()
    is_english_context = t_is_eng or c_is_eng or s_code.startswith('ENG')
    is_second_lang_context = (t_is_lang and not t_is_eng) or (c_is_lang and not c_is_eng)

    if pt in ('LANGUAGE', 'SECOND LANG', 'SECOND LANGUAGE', 'SECOND LANGUAGE AEC'):
        if is_english_context and not is_second_lang_context:
            return 'AEC'
        return 'SECOND LANGUAGE'
    if pt in ('AEC', 'ENGLISH', 'ENGLISH AEC'):
        if is_second_lang_context:
            return 'SECOND LANGUAGE'
        return 'AEC'
    if pt in ('MULTI', 'MULTIDISCIPLINARY', 'MULTI-DISCIPLINARY'):
        return 'MDC'
    if pt in ('MINOR1', 'MINOR 1'):
        return 'MINOR 1'
    if pt in ('MINOR2', 'MINOR 2'):
        return 'MINOR 2'
    return pt or 'CORE'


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
    classroom_building = serializers.CharField(source='classroom.building', read_only=True, default=None)
    academic_class_name = serializers.SerializerMethodField()
    course_code = serializers.CharField(source='academic_class.course.code', read_only=True, default='')
    course_name = serializers.CharField(source='academic_class.course.name', read_only=True, default='')
    year_number = serializers.IntegerField(source='academic_class.year_number', read_only=True, default=None)
    year_display = serializers.SerializerMethodField()
    academic_year_id = serializers.IntegerField(source='academic_class.academic_year_id', read_only=True, default=None)
    academic_year_name = serializers.CharField(source='academic_class.academic_year.name', read_only=True, default='')
    semester_number = serializers.SerializerMethodField()
    subject_id = serializers.IntegerField(source='teacher_assignment.subject_id', read_only=True, default=None)
    subject_code = serializers.CharField(source='teacher_assignment.subject.code', read_only=True, default='')
    subject_name = serializers.CharField(source='teacher_assignment.subject.name', read_only=True, default='')
    teacher_id = serializers.IntegerField(source='teacher_assignment.teacher_id', read_only=True, default=None)
    teacher_name = serializers.SerializerMethodField()
    teacher_department = serializers.CharField(source='teacher_assignment.teacher.department.name', read_only=True, default='')
    teacher_department_code = serializers.CharField(source='teacher_assignment.teacher.department.code', read_only=True, default='')
    is_cross_department = serializers.SerializerMethodField()
    approval_status = serializers.CharField(
        source='teacher_assignment.approval_status',
        read_only=True,
        default='APPROVED'
    )
    is_pending_approval = serializers.SerializerMethodField()
    is_substitute = serializers.SerializerMethodField()
    original_teacher_name = serializers.SerializerMethodField()
    substitute_teacher_name = serializers.SerializerMethodField()
    basket_name = serializers.CharField(source='course_basket_item.course_basket.name', read_only=True, default=None)
    paper_type = serializers.SerializerMethodField()
    subject_category_display = serializers.SerializerMethodField()
    target_department_id = serializers.IntegerField(source='teacher_assignment.target_department_id', read_only=True, default=None)
    target_department_name = serializers.CharField(source='teacher_assignment.target_department.name', read_only=True, default=None)
    target_department_code = serializers.CharField(source='teacher_assignment.target_department.code', read_only=True, default=None)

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
            'course_code',
            'course_name',
            'year_number',
            'year_display',
            'academic_year_id',
            'academic_year_name',
            'semester_number',
            'teacher_assignment',
            'subject_id',
            'subject_code',
            'subject_name',
            'teacher_id',
            'teacher_name',
            'teacher_department',
            'teacher_department_code',
            'target_department_id',
            'target_department_name',
            'target_department_code',
            'is_cross_department',
            'approval_status',
            'is_pending_approval',
            'is_locked',
            'scheduled_by_role',
            'is_substitute',
            'original_teacher_name',
            'substitute_teacher',
            'substitute_teacher_name',
            'course_basket_item',
            'basket_name',
            'paper_type',
            'subject_category_display',
            'classroom',
            'classroom_number',
            'classroom_building',
            'is_active',
            'created_at',
        ]

    def get_teacher_name(self, obj):
        if obj.substitute_teacher and obj.substitute_teacher.user:
            sub_user = obj.substitute_teacher.user
            return sub_user.get_full_name() or sub_user.username
        if obj.teacher_assignment and obj.teacher_assignment.teacher and obj.teacher_assignment.teacher.user:
            user = obj.teacher_assignment.teacher.user
            return user.get_full_name() or user.username
        return 'TBD'

    def get_is_substitute(self, obj):
        return bool(obj.substitute_teacher_id)

    def get_original_teacher_name(self, obj):
        if obj.teacher_assignment and obj.teacher_assignment.teacher and obj.teacher_assignment.teacher.user:
            u = obj.teacher_assignment.teacher.user
            return u.get_full_name() or u.username
        return None

    def get_substitute_teacher_name(self, obj):
        if obj.substitute_teacher and obj.substitute_teacher.user:
            u = obj.substitute_teacher.user
            return u.get_full_name() or u.username
        return None

    def get_academic_class_name(self, obj):
        return str(obj.academic_class) if obj.academic_class else None

    def get_year_display(self, obj):
        yr = getattr(obj.academic_class, 'year_number', None) if obj.academic_class else None
        if not yr:
            return ''
        suffix_map = {1: '1st Year', 2: '2nd Year', 3: '3rd Year', 4: '4th Year'}
        return suffix_map.get(yr, f'{yr} Year')

    def get_semester_number(self, obj):
        if obj.course_basket_item and obj.course_basket_item.course_basket_id:
            return obj.course_basket_item.course_basket.semester_number
        if obj.teacher_assignment:
            ta = obj.teacher_assignment
            if ta.course_basket_item and ta.course_basket_item.course_basket_id:
                return ta.course_basket_item.course_basket.semester_number
            if ta.subject and getattr(ta.subject, 'semester_number', None):
                return ta.subject.semester_number
        if obj.academic_class:
            return getattr(obj.academic_class, 'current_semester', None) or (
                obj.academic_class.year_number * 2 - 1 if obj.academic_class.year_number else None
            )
        return None

    def get_is_cross_department(self, obj):
        class_dept_id = (
            obj.academic_class.course.department_id
            if obj.academic_class and obj.academic_class.course else None
        )
        teacher_dept_id = (
            obj.teacher_assignment.teacher.department_id
            if obj.teacher_assignment and obj.teacher_assignment.teacher else None
        )
        return bool(class_dept_id and teacher_dept_id and class_dept_id != teacher_dept_id)

    def get_is_pending_approval(self, obj):
        if not obj.is_active:
            ta = getattr(obj, 'teacher_assignment', None)
            if ta and getattr(ta, 'approval_status', None) == 'PENDING':
                return True
        return bool(
            obj.teacher_assignment
            and self.get_is_cross_department(obj)
            and getattr(obj.teacher_assignment, 'approval_status', None) == 'PENDING'
        )

    def get_paper_type(self, obj):
        if obj.course_basket_item and getattr(obj.course_basket_item, 'paper_type', None):
            return obj.course_basket_item.paper_type
        if obj.teacher_assignment and obj.teacher_assignment.course_basket_item:
            return getattr(obj.teacher_assignment.course_basket_item, 'paper_type', None) or obj.course_category or 'CORE'
        if obj.teacher_assignment and obj.teacher_assignment.subject_id:
            paper_type_map = self.context.get('paper_type_map')
            if paper_type_map is not None:
                # Use preloaded class/course paper-type mappings to avoid N+1 BasketItem lookups.
                if obj.academic_class_id:
                    matched = paper_type_map.get('by_class', {}).get((obj.academic_class_id, obj.teacher_assignment.subject_id))
                    if matched:
                        return matched
                course_id = getattr(obj.academic_class, 'course_id', None)
                academic_year_id = getattr(obj.academic_class, 'academic_year_id', None)
                if course_id and academic_year_id:
                    matched = paper_type_map.get('by_course_year', {}).get(
                        (course_id, academic_year_id, obj.teacher_assignment.subject_id)
                    )
                    if matched:
                        return matched
                return obj.course_category or 'CORE'
            if obj.academic_class_id:
                matched_type = (
                    CourseBasketItem.objects.filter(
                        course_basket__academic_class_id=obj.academic_class_id,
                        subject_id=obj.teacher_assignment.subject_id,
                        is_active=True,
                    )
                    .values_list('paper_type', flat=True)
                    .first()
                )
                if matched_type:
                    return matched_type
            if getattr(obj.academic_class, 'course_id', None) and getattr(obj.academic_class, 'academic_year_id', None):
                matched_type = (
                    CourseBasketItem.objects.filter(
                        course_basket__academic_class__course_id=obj.academic_class.course_id,
                        course_basket__academic_class__academic_year_id=obj.academic_class.academic_year_id,
                        subject_id=obj.teacher_assignment.subject_id,
                        is_active=True,
                    )
                    .values_list('paper_type', flat=True)
                    .first()
                )
                if matched_type:
                    return matched_type
        return obj.course_category or 'CORE'

    def get_subject_category_display(self, obj):
        raw_pt = self.get_paper_type(obj)
        ta = getattr(obj, 'teacher_assignment', None)
        t_dept = getattr(getattr(ta, 'teacher', None), 'department', None) if ta else None
        c_dept = getattr(getattr(obj.academic_class, 'course', None), 'department', None) if obj.academic_class else None
        ta_cls_dept = (
            getattr(getattr(getattr(ta, 'academic_class', None), 'course', None), 'department', None)
            if ta
            else None
        )
        s_code = getattr(getattr(ta, 'subject', None), 'code', '') if ta else ''
        return resolve_subject_category_display(
            raw_pt,
            teacher_dept=t_dept or ta_cls_dept,
            class_dept=c_dept or ta_cls_dept,
            subject_code=s_code,
        )


class TimetableSlotWriteSerializer(serializers.ModelSerializer):
    classroom = serializers.PrimaryKeyRelatedField(
        queryset=Classroom.objects.all(),
        required=False,
        allow_null=True,
        default=None,
    )
    course_basket_item = serializers.PrimaryKeyRelatedField(
        queryset=CourseBasketItem.objects.all(),
        required=False,
        allow_null=True,
        default=None,
    )
    replace_existing = serializers.BooleanField(required=False, default=False, write_only=True)

    class Meta:
        model = TimetableSlot
        validators = []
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
            'replace_existing',
        ]
        extra_kwargs = {
            'classroom': {'required': False, 'allow_null': True},
            'course_basket_item': {'required': False, 'allow_null': True},
            'course_category': {'required': False, 'allow_null': True},
        }

    def validate(self, attrs):
        replace_existing = bool(attrs.pop('replace_existing', False))
        self._replace_existing = replace_existing

        slot_type = attrs.get('slot_type') or (self.instance.slot_type if self.instance else TimetableSlot.SlotType.CORE)
        course_basket_item = attrs.get('course_basket_item') if 'course_basket_item' in attrs else (self.instance.course_basket_item if self.instance else None)
        academic_class = attrs.get('academic_class') or (self.instance.academic_class if self.instance else None)
        teacher_assignment = attrs.get('teacher_assignment') or (self.instance.teacher_assignment if self.instance else None)
        period = attrs.get('period') or (self.instance.period if self.instance else None)
        classroom = attrs.get('classroom') if 'classroom' in attrs else (self.instance.classroom if self.instance else None)

        # Resolve slot semester early so strict role & semester ownership runs before conflict checks
        eff_sem = None
        if course_basket_item and getattr(course_basket_item, 'course_basket_id', None):
            eff_sem = getattr(course_basket_item.course_basket, 'semester_number', None)
        elif teacher_assignment:
            if getattr(teacher_assignment, 'course_basket_item', None) and getattr(teacher_assignment.course_basket_item, 'course_basket_id', None):
                eff_sem = getattr(teacher_assignment.course_basket_item.course_basket, 'semester_number', None)
            elif getattr(teacher_assignment, 'subject', None) and getattr(teacher_assignment.subject, 'semester_number', None):
                eff_sem = teacher_assignment.subject.semester_number
        if eff_sem is None and academic_class:
            eff_sem = getattr(academic_class, 'active_semester', None)

        request = self.context.get('request') if hasattr(self, 'context') else None
        user = getattr(request, 'user', None) if request else None
        if user and getattr(user, 'is_authenticated', False):
            user_role = getattr(user, 'role', None)
            if user_role != CustomUser.Role.ADMIN and not getattr(user, 'is_superuser', False):
                if user_role == CustomUser.Role.HOD and academic_class:
                    managed_ids = get_hod_managed_department_ids(user, raise_exception=False)
                    class_dept_id = (
                        academic_class.course.department_id
                        if getattr(academic_class, 'course', None)
                        else None
                    )
                    if managed_ids and class_dept_id not in managed_ids:
                        raise PermissionDenied("Cannot modify timetable slots outside your department.")
                if self.instance and getattr(self.instance, 'is_locked', False) and user_role == CustomUser.Role.HOD:
                    raise PermissionDenied("This slot is locked by the Principal Master Timetable.")
                if eff_sem is not None:
                    sem_int = int(eff_sem)
                    if user_role == CustomUser.Role.HOD and sem_int <= 3:
                        raise PermissionDenied(
                            "Semesters 1 to 3 are governed by the Principal Master Timetable and are read-only for HODs."
                        )
                    if user_role == CustomUser.Role.PRINCIPAL and sem_int > 3:
                        raise PermissionDenied(
                            "Principal Master Timetable covers Semesters 1 to 3. Semester 4+ timetables are managed by the Department HOD."
                        )
                if user_role == CustomUser.Role.HOD and academic_class:
                    enabled_sems = get_admin_enabled_semesters_for_class(academic_class, role_key='HOD')
                    if not enabled_sems:
                        raise PermissionDenied(
                            "No active semester is currently enabled by System Admin for this cohort. Timetable editing is closed."
                        )
                    if eff_sem is not None and not is_semester_enabled_by_admin(academic_class, eff_sem, role_key='HOD'):
                        raise PermissionDenied(
                            f"Semester {eff_sem} is currently disabled by System Admin. Timetable editing is closed."
                        )

        # Align PeriodDefinition to the target AcademicClass AcademicYear if a period from another batch was sent
        if period and academic_class and getattr(academic_class, 'academic_year_id', None):
            if period.academic_year_id != academic_class.academic_year_id:
                matched_period = PeriodDefinition.objects.filter(
                    academic_year_id=academic_class.academic_year_id,
                    day_of_week=period.day_of_week,
                    period_number=period.period_number,
                ).first()
                if not matched_period:
                    matched_period = PeriodDefinition.objects.create(
                        academic_year_id=academic_class.academic_year_id,
                        day_of_week=period.day_of_week,
                        period_number=period.period_number,
                        start_time=period.start_time,
                        end_time=period.end_time,
                        is_break=period.is_break,
                        name=period.name,
                    )
                period = matched_period
                attrs['period'] = period

        # Link course_basket_item automatically for BASKET_ELECTIVE; keep NULL on CORE slots for clean model validation
        if slot_type == TimetableSlot.SlotType.CORE:
            course_basket_item = None
            attrs['course_basket_item'] = None
        elif teacher_assignment and not course_basket_item:
            if getattr(teacher_assignment, 'course_basket_item', None):
                course_basket_item = teacher_assignment.course_basket_item
                attrs['course_basket_item'] = course_basket_item

        # Persist resolved subject paper type into course_category when not explicitly overridden
        resolved_category = attrs.get('course_category')
        if not resolved_category or str(resolved_category).upper() == 'CORE':
            ref_cbi = course_basket_item or getattr(teacher_assignment, 'course_basket_item', None)
            if ref_cbi and getattr(ref_cbi, 'paper_type', None):
                attrs['course_category'] = ref_cbi.paper_type
            elif teacher_assignment and teacher_assignment.subject_id and academic_class:
                cbi_type = (
                    CourseBasketItem.objects.filter(
                        course_basket__academic_class=academic_class,
                        subject_id=teacher_assignment.subject_id,
                        is_active=True,
                    )
                    .values_list('paper_type', flat=True)
                    .first()
                )
                if cbi_type:
                    attrs['course_category'] = cbi_type

        if teacher_assignment and academic_class and teacher_assignment.academic_class_id != academic_class.id:
            ta_ac = getattr(teacher_assignment, 'academic_class', None)
            is_same_batch_programme = bool(
                ta_ac
                and getattr(ta_ac, 'course_id', None) == getattr(academic_class, 'course_id', None)
                and getattr(ta_ac, 'academic_year_id', None) == getattr(academic_class, 'academic_year_id', None)
            )
            if slot_type == TimetableSlot.SlotType.CORE and not is_same_batch_programme:
                class_dept_id = (
                    academic_class.course.department_id
                    if (academic_class and hasattr(academic_class, 'course') and academic_class.course)
                    else None
                )
                is_approved_status = getattr(teacher_assignment, 'approval_status', None) in ('APPROVED', 'ACTIVE', '', None)
                ta_t_dept = getattr(getattr(teacher_assignment, 'teacher', None), 'department', None)
                ta_cls_dept = (
                    getattr(getattr(ta_ac, 'course', None), 'department', None)
                )
                ta_cbi = getattr(teacher_assignment, 'course_basket_item', None) or course_basket_item
                ta_pt_up = str(getattr(ta_cbi, 'paper_type', '') or '').upper()
                is_second_language_item = bool(
                    ta_pt_up in ('LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE')
                    or (
                        getattr(ta_t_dept, 'is_language_department', False)
                        and 'ENG' not in str(getattr(ta_t_dept, 'code', '') or '').upper()
                        and 'ENGLISH' not in str(getattr(ta_t_dept, 'name', '') or '').upper()
                    )
                    or (
                        getattr(ta_cls_dept, 'is_language_department', False)
                        and 'ENG' not in str(getattr(ta_cls_dept, 'code', '') or '').upper()
                        and 'ENGLISH' not in str(getattr(ta_cls_dept, 'name', '') or '').upper()
                    )
                )
                is_language_common = bool(
                    is_second_language_item
                    or (
                        getattr(teacher_assignment, 'target_department_id', None) is None
                        and (
                            getattr(ta_t_dept, 'is_language_department', False)
                            or getattr(ta_cls_dept, 'is_language_department', False)
                            or getattr(ta_cbi, 'is_common_subject', False)
                        )
                    )
                )
                is_valid_shared_target = (
                    is_approved_status
                    and getattr(ta_ac, 'academic_year_id', None) == getattr(academic_class, 'academic_year_id', None)
                    and (
                        getattr(teacher_assignment, 'target_department_id', None) == class_dept_id
                        or is_language_common
                    )
                )
                if not is_valid_shared_target:
                    raise serializers.ValidationError({
                        'teacher_assignment': 'Selected teacher assignment does not belong to the chosen academic class.'
                    })

        # Reject slots referencing deactivated or rejected assignments cleanly
        if teacher_assignment and (not getattr(teacher_assignment, 'is_active', True) or getattr(teacher_assignment, 'approval_status', '') == 'REJECTED'):
            raise serializers.ValidationError({
                'teacher_assignment': 'Selected faculty allocation is inactive or superseded. Refresh and pick the active faculty.'
            })

        # Weekly faculty lock validation for active approved Master Timetable slots (Sem 1-3)
        if teacher_assignment and academic_class and teacher_assignment.subject_id:
            locked_q = (
                TimetableSlot.objects.filter(
                    academic_class=academic_class,
                    is_active=True,
                    is_locked=True,
                    teacher_assignment__is_active=True,
                    teacher_assignment__subject_id=teacher_assignment.subject_id,
                )
                .filter(
                    Q(teacher_assignment__approval_status__in=['APPROVED', 'ACTIVE'])
                    | Q(teacher_assignment__approval_status__isnull=True)
                    | Q(teacher_assignment__approval_status='')
                )
                .exclude(teacher_assignment__teacher_id=teacher_assignment.teacher_id)
            )
            if eff_sem is not None:
                sem_int = int(eff_sem)
                locked_q = locked_q.filter(
                    Q(course_basket_item__course_basket__semester_number=sem_int)
                    | Q(teacher_assignment__course_basket_item__course_basket__semester_number=sem_int)
                    | Q(teacher_assignment__subject__semester_number=sem_int)
                )
            if getattr(teacher_assignment, 'target_department_id', None):
                locked_q = locked_q.filter(
                    teacher_assignment__target_department_id=teacher_assignment.target_department_id
                )
            elif getattr(teacher_assignment, 'is_sharing', False):
                locked_q = locked_q.none()
            if self.instance:
                locked_q = locked_q.exclude(pk=self.instance.pk)
            if replace_existing and period and academic_class:
                locked_q = locked_q.exclude(
                    academic_class=academic_class,
                    period__day_of_week=period.day_of_week,
                    period__period_number=period.period_number,
                )
            locked_conflict = locked_q.select_related('teacher_assignment__teacher__user').first()
            if locked_conflict:
                locked_user = locked_conflict.teacher_assignment.teacher.user
                locked_name = locked_user.get_full_name() or locked_user.username
                raise serializers.ValidationError({
                    'teacher_assignment': (
                        f"Faculty for {teacher_assignment.subject.code} in {academic_class} is locked by "
                        f"Principal Master Timetable to {locked_name} across days of the week."
                    )
                })

        if teacher_assignment:
            class_dept_id = (
                academic_class.course.department_id
                if (academic_class and hasattr(academic_class, 'course') and academic_class.course)
                else None
            )
            teacher_dept_id = getattr(teacher_assignment.teacher, 'department_id', None)
            is_cross = bool(class_dept_id and teacher_dept_id and class_dept_id != teacher_dept_id)
            if is_cross and teacher_assignment.approval_status == 'REJECTED':
                raise serializers.ValidationError({
                    'teacher_assignment': 'This cross-department faculty allocation was rejected by their home department HOD.'
                })

        # Structural validation by slot type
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

        # Conflict detection across faculty, classroom, cohort, and student electives
        exclude_id = self.instance.id if self.instance else None
        conflicts = TimetableConflictService.check_conflicts(
            period=period,
            teacher_assignment=teacher_assignment,
            slot_type=slot_type,
            academic_class=academic_class,
            course_basket_item=course_basket_item,
            classroom=classroom,
            exclude_slot_id=exclude_id,
            replace_existing=replace_existing,
        )

        if conflicts:
            raise serializers.ValidationError({
                'non_field_errors': [c['message'] for c in conflicts],
                'conflicts': conflicts,
                'can_replace': any(bool(c.get('can_replace')) for c in conflicts),
            })

        return attrs

    def to_representation(self, instance):
        return TimetableSlotReadSerializer(instance, context=self.context).data