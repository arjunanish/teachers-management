import re
from datetime import timedelta
from django.db.models import Q
from django.apps import apps
from django.db import transaction
from django.utils import timezone
from rest_framework import serializers

from accounts.models import CustomUser
from common.utils import get_active_hod_department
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


def normalize_subject_type(raw_type):
    """
    Dynamically maps manual text inputs (e.g., 'Core', 'Minor 1', 'Practical')
    to valid choice keys defined on Subject.subject_type (e.g., THEORY, PRACTICAL).
    """
    if not raw_type:
        raw_type = "THEORY"
    val = str(raw_type).strip()

    try:
        field = Subject._meta.get_field('subject_type')
        choices = getattr(field, 'choices', None)
        if not choices:
            return val.upper()

        val_upper = val.upper()
        # 1. Exact match against choice key
        for k, _ in choices:
            if str(k).upper() == val_upper:
                return k

        # 2. Match against choice label
        for k, lbl in choices:
            if str(lbl).upper() == val_upper:
                return k

        # 3. Fuzzy match for practical / lab / project / seminar
        clean = re.sub(r'[^a-zA-Z]', '', val.lower())
        if any(x in clean for x in ['prac', 'lab']):
            for k, _ in choices:
                if 'PRAC' in str(k).upper():
                    return k
        if 'proj' in clean:
            for k, _ in choices:
                if 'PROJ' in str(k).upper():
                    return k
        if 'sem' in clean:
            for k, _ in choices:
                if 'SEM' in str(k).upper():
                    return k

        # 4. Fallback to THEORY or first choice
        for k, _ in choices:
            if str(k).upper() in ['THEORY', 'CORE']:
                return k
        return choices[0][0]
    except Exception:
        return 'THEORY'


def normalize_paper_type(raw_type):
    """
    Strict 1-to-1 canonical mapper for CourseBasketItem.paper_type choice keys.
    Preserves exact individual categories (CORE, DSE, SEC, VAC, MDC, ELECTIVE,
    MINOR 1, MINOR 2, AEC, LANGUAGE, PRACTICAL) without cross-collapsing.
    """
    if not raw_type:
        return 'CORE'

    val_clean = str(raw_type).strip().upper()

    # Canonical dictionary mapping
    canonical_map = {
        'CORE': 'CORE',
        'MAJOR': 'CORE',
        'CORE / MAJOR': 'CORE',
        'CORE/MAJOR': 'CORE',
        'DSC': 'CORE',
        'DSE': 'DSE',
        'DISCIPLINE SPECIFIC ELECTIVE': 'DSE',
        'ELECTIVE': 'ELECTIVE',
        'GENERIC ELECTIVE': 'ELECTIVE',
        'OPEN ELECTIVE': 'ELECTIVE',
        'SEC': 'SEC',
        'SKILL ENHANCEMENT': 'SEC',
        'SKILL ENHANCEMENT COURSE': 'SEC',
        'VAC': 'VAC',
        'VALUE ADDED': 'VAC',
        'VALUE ADDED COURSE': 'VAC',
        'MDC': 'MDC',
        'MULTIDISCIPLINARY': 'MDC',
        'MULTIDISCIPLINARY COURSE': 'MDC',
        'AEC': 'AEC',
        'ABILITY ENHANCEMENT': 'AEC',
        'ENGLISH': 'AEC',
        'AEC / ENGLISH': 'AEC',
        'LANGUAGE': 'LANGUAGE',
        'SECOND LANGUAGE': 'LANGUAGE',
        'OTHER LANGUAGE': 'LANGUAGE',
        'MINOR 1': 'MINOR 1',
        'MINOR-1': 'MINOR 1',
        'MINOR1': 'MINOR 1',
        'M1': 'MINOR 1',
        'MINOR 2': 'MINOR 2',
        'MINOR-2': 'MINOR 2',
        'MINOR2': 'MINOR 2',
        'M2': 'MINOR 2',
        'MINOR': 'MINOR 1',
        'PRACTICAL': 'PRACTICAL',
        'LAB': 'PRACTICAL',
        'FOUNDATION': 'FOUNDATION',
    }

    if val_clean in canonical_map:
        return canonical_map[val_clean]

    # Regex normalized fallback for composite or dirty text
    clean_stripped = re.sub(r'[^A-Z0-9]', '', val_clean)

    if 'MINOR1' in clean_stripped or clean_stripped == 'M1':
        return 'MINOR 1'
    if 'MINOR2' in clean_stripped or clean_stripped == 'M2':
        return 'MINOR 2'
    if 'DSE' in clean_stripped:
        return 'DSE'
    if 'SEC' in clean_stripped or 'SKILL' in clean_stripped:
        return 'SEC'
    if 'VAC' in clean_stripped or 'VALUE' in clean_stripped:
        return 'VAC'
    if 'MDC' in clean_stripped or 'MULTI' in clean_stripped:
        return 'MDC'
    if 'AEC' in clean_stripped or 'ABILITY' in clean_stripped:
        return 'AEC'
    if 'LANG' in clean_stripped:
        return 'LANGUAGE'
    if 'ELEC' in clean_stripped:
        return 'ELECTIVE'
    if 'PRAC' in clean_stripped or 'LAB' in clean_stripped:
        return 'PRACTICAL'
    if any(k in clean_stripped for k in ['CORE', 'MAJOR', 'MAIN', 'DSC']):
        return 'CORE'

    return 'CORE'


def parse_year_of_study(value):
    if isinstance(value, int):
        return value
    val_str = re.sub(r'\s+', ' ', str(value).strip().lower())

    digits = re.findall(r'\d+', val_str)
    if digits:
        num = int(digits[0])
        if 1 <= num <= 10:
            return num

    word_map = {
        'first': 1, '1st': 1, 'one': 1,
        'second': 2, '2nd': 2, 'two': 2,
        'third': 3, '3rd': 3, 'three': 3,
        'fourth': 4, '4th': 4, 'four': 4,
        'fifth': 5, '5th': 5, 'five': 5,
        'sixth': 6, '6th': 6, 'six': 6,
        'seventh': 7, '7th': 7, 'seven': 7,
        'eighth': 8, '8th': 8, 'eight': 8,
        'ninth': 9, '9th': 9, 'nine': 9,
        'tenth': 10, '10th': 10, 'ten': 10,
    }
    for word, yr in word_map.items():
        if word in val_str:
            return yr

    roman_map = {
        'x': 10, 'ix': 9, 'viii': 8, 'vii': 7, 'vi': 6,
        'v': 5, 'iv': 4, 'iii': 3, 'ii': 2, 'i': 1
    }
    tokens = val_str.replace('year', '').strip().split()
    for token in tokens:
        if token in roman_map:
            return roman_map[token]

    raise serializers.ValidationError({
        "year_of_study": f"Invalid Year of Study: '{value}'. Expected values like 'First Year', 'Second Year', or 'Year 3'."
    })


def parse_semester_number(value):
    if isinstance(value, int):
        return value
    val_str = re.sub(r'\s+', ' ', str(value).strip().lower())

    digits = re.findall(r'\d+', val_str)
    if digits:
        num = int(digits[0])
        if 1 <= num <= 20:
            return num

    word_map = {
        'first': 1, 'one': 1, 'second': 2, 'two': 2, 'third': 3, 'three': 3,
        'fourth': 4, 'four': 4, 'fifth': 5, 'five': 5, 'sixth': 6, 'six': 6,
        'seventh': 7, 'seven': 7, 'eighth': 8, 'eight': 8, 'ninth': 9, 'nine': 9,
        'tenth': 10, 'ten': 10,
    }
    for k, v in word_map.items():
        if k in val_str:
            return v

    roman_map = {
        'x': 10, 'ix': 9, 'viii': 8, 'vii': 7, 'vi': 6,
        'v': 5, 'iv': 4, 'iii': 3, 'ii': 2, 'i': 1
    }
    tokens = val_str.replace('semester', '').replace('sem', '').strip().split()
    for token in tokens:
        if token in roman_map:
            return roman_map[token]

    raise serializers.ValidationError({
        "semester": f"Invalid Semester: '{value}'. Expected values like 'Semester 1', 'Semester 3', or 'Sem 4'."
    })


class DepartmentHODAssignmentSerializer(serializers.ModelSerializer):
    hod_name = serializers.CharField(source='hod.get_full_name', read_only=True)
    hod_email = serializers.CharField(source='hod.email', read_only=True)

    class Meta:
        model = DepartmentHODAssignment
        fields = ['id', 'hod', 'hod_name', 'hod_email', 'start_date', 'end_date', 'is_active']
        read_only_fields = fields


class PublicDepartmentSerializer(serializers.ModelSerializer):
    """Minimal department representation for unauthenticated registration dropdowns."""
    is_english_department = serializers.SerializerMethodField()
    is_second_language_department = serializers.SerializerMethodField()
    language_code = serializers.SerializerMethodField()

    class Meta:
        model = Department
        fields = [
            'id', 'name', 'code', 'academic_level', 'is_language_department',
            'is_english_department', 'is_second_language_department', 'language_code', 'is_active',
        ]
        read_only_fields = fields

    def _get_lang_meta(self, obj):
        from common.utils import classify_language_department
        return classify_language_department(obj)

    def get_is_english_department(self, obj):
        return self._get_lang_meta(obj)['is_english_department']

    def get_is_second_language_department(self, obj):
        return self._get_lang_meta(obj)['is_second_language_department']

    def get_language_code(self, obj):
        return self._get_lang_meta(obj)['language_code']


class DepartmentSerializer(serializers.ModelSerializer):
    current_hod = serializers.SerializerMethodField()
    is_english_department = serializers.SerializerMethodField()
    is_second_language_department = serializers.SerializerMethodField()
    language_code = serializers.SerializerMethodField()
    total_teachers = serializers.SerializerMethodField()
    total_students = serializers.SerializerMethodField()

    class Meta:
        model = Department
        fields = [
            'id', 'name', 'code', 'academic_level', 'is_language_department',
            'is_english_department', 'is_second_language_department', 'language_code',
            'current_hod', 'total_teachers', 'total_students',
            'is_active', 'created_at', 'updated_at',
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']

    def _get_lang_meta(self, obj):
        from common.utils import classify_language_department
        return classify_language_department(obj)

    def get_is_english_department(self, obj):
        return self._get_lang_meta(obj)['is_english_department']

    def get_is_second_language_department(self, obj):
        return self._get_lang_meta(obj)['is_second_language_department']

    def get_language_code(self, obj):
        return self._get_lang_meta(obj)['language_code']

    def get_total_teachers(self, obj):
        from faculty.models import TeacherProfile
        return TeacherProfile.objects.filter(department=obj, is_active=True).count()

    def get_total_students(self, obj):
        from students.models import StudentMaster, StudentSubjectEnrollment
        direct_count = (
            StudentMaster.objects.filter(
                Q(department=obj)
                | Q(course__department=obj)
                | Q(enrollments__academic_class__course__department=obj, enrollments__status__in=['ENROLLED', 'ACTIVE'])
            )
            .exclude(academic_status__in=[StudentMaster.AcademicStatus.DISCONTINUED, StudentMaster.AcademicStatus.ALUMNI])
            .distinct()
            .count()
        )
        if direct_count > 0:
            return direct_count
        lang_meta = self._get_lang_meta(obj)
        if lang_meta.get('is_second_language_department') or lang_meta.get('is_language_department'):
            return (
                StudentSubjectEnrollment.objects.filter(
                    course_basket_item__subject__course__department=obj,
                    status__in=['REGISTERED', 'ENROLLED', 'ACTIVE'],
                )
                .values('student_academic_enrollment__student_id')
                .distinct()
                .count()
            )
        return 0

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
            'id', 'department', 'department_name', 'department_code', 'academic_level',
            'name', 'code', 'total_semesters', 'is_active',
            'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']


class AcademicYearSerializer(serializers.ModelSerializer):
    class Meta:
        model = AcademicYear
        fields = [
            'id', 'name', 'academic_level', 'semester_count',
            'start_date', 'end_date', 'is_current', 'created_at', 'updated_at',
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']


class SemesterSerializer(serializers.ModelSerializer):
    course_code = serializers.CharField(source='course.code', read_only=True)

    class Meta:
        model = Semester
        fields = ['id', 'course', 'course_code', 'academic_level', 'semester_number', 'is_active', 'created_at', 'updated_at']
        read_only_fields = ['id', 'created_at', 'updated_at']


class SubjectSerializer(serializers.ModelSerializer):
    course_code = serializers.CharField(source='course.code', read_only=True)
    department_name = serializers.CharField(source='course.department.name', read_only=True)

    class Meta:
        model = Subject
        fields = [
            'id', 'course', 'course_code', 'department_name', 'semester_number',
            'name', 'code', 'subject_type', 'evaluation_type', 'credits', 'is_active',
            'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']


class AcademicClassSerializer(serializers.ModelSerializer):
    course_name = serializers.CharField(source='course.name', read_only=True)
    course_code = serializers.CharField(source='course.code', read_only=True)
    academic_year_name = serializers.CharField(source='academic_year.name', read_only=True)
    academic_year_is_archived = serializers.BooleanField(source='academic_year.is_archived', read_only=True)
    academic_year_end_date = serializers.DateField(source='academic_year.end_date', read_only=True)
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
            'academic_year_is_archived',
            'academic_year_end_date',
            'year_number',
            'year_display',
            'academic_level',
            'class_teacher',
            'class_teacher_name',
            'active_semester',
            'active_semesters',
            'is_active',
        ]
        read_only_fields = ['id', 'class_teacher', 'class_teacher_name']

    def validate(self, attrs):
        attrs = super().validate(attrs)
        request = self.context.get('request') if hasattr(self, 'context') else None
        user = getattr(request, 'user', None)
        is_admin = bool(
            user and user.is_authenticated
            and (getattr(user, 'role', '') == 'ADMIN' or getattr(user, 'is_superuser', False))
        )
        if self.instance is not None and not is_admin:
            admin_protected = (
                'course', 'academic_year', 'active_semester', 'active_semesters', 'is_active'
            )
            for field_name in admin_protected:
                if field_name in attrs and attrs[field_name] != getattr(self.instance, field_name):
                    raise serializers.ValidationError({
                        field_name: f"Only Administrators can modify '{field_name}' on an existing academic class."
                    })
        return attrs

    def get_class_teacher_name(self, obj):
        if not obj.class_teacher_id:
            return None
        return obj.class_teacher.user.get_full_name() or obj.class_teacher.user.username


class CourseBasketItemSerializer(serializers.ModelSerializer):
    basket_item_id = serializers.IntegerField(source='id', read_only=True)
    code = serializers.CharField(source='subject.code', read_only=True)
    name = serializers.CharField(source='subject.name', read_only=True)
    subject_code = serializers.CharField(source='subject.code', read_only=True)
    subject_name = serializers.CharField(source='subject.name', read_only=True)
    subject_department = serializers.CharField(source='subject.course.department.name', read_only=True)
    subject_type = serializers.CharField(source='paper_type', read_only=True)
    credits = serializers.IntegerField(source='subject.credits', read_only=True)
    year_of_study = serializers.IntegerField(source='course_basket.academic_class.year_number', read_only=True)
    semester_number = serializers.IntegerField(source='course_basket.semester_number', read_only=True)
    admission_batch = serializers.SerializerMethodField()
    registered_count = serializers.SerializerMethodField()
    is_common = serializers.BooleanField(source='is_common_subject', read_only=True)

    paper_type = serializers.CharField(required=False, max_length=50)

    class Meta:
        model = CourseBasketItem
        fields = [
            'id',
            'basket_item_id',
            'course_basket',
            'subject',
            'code',
            'name',
            'subject_code',
            'subject_name',
            'subject_department',
            'subject_type',
            'credits',
            'paper_type',
            'year_of_study',
            'semester_number',
            'admission_batch',
            'is_common_subject',
            'is_common',
            'is_active',
            'registered_count',
            'created_at',
            'updated_at',
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']

    def to_internal_value(self, data):
        if isinstance(data, dict) and 'paper_type' in data:
            data = data.copy()
            data['paper_type'] = normalize_paper_type(data['paper_type'])
        return super().to_internal_value(data)

    def validate_paper_type(self, value):
        return normalize_paper_type(value)

    def get_admission_batch(self, obj):
        try:
            return obj.course_basket.academic_class.academic_year.name
        except Exception:
            return ""

    def get_registered_count(self, obj):
        if hasattr(obj, 'annotated_registered_count'):
            return obj.annotated_registered_count

        EnrollmentModel = apps.get_model('students', 'StudentSubjectEnrollment')
        if EnrollmentModel:
            return EnrollmentModel.objects.filter(
                course_basket_item=obj,
                status=EnrollmentModel.Status.REGISTERED
            ).count()
        return 0

    def update(self, instance, validated_data):
        paper_type = validated_data.get('paper_type', instance.paper_type)
        instance.paper_type = normalize_paper_type(paper_type)
        update_cols = ['paper_type', 'updated_at']
        if 'is_active' in validated_data:
            instance.is_active = bool(validated_data['is_active'])
            update_cols.append('is_active')
        instance.save(update_fields=update_cols)

        request = self.context.get('request')
        if request and request.data and instance.subject:
            name = request.data.get('name')
            code = request.data.get('code')
            credits_val = request.data.get('credits')
            subject_type = request.data.get('subject_type') or request.data.get('paper_type') or paper_type

            updated_fields = []
            if name:
                instance.subject.name = str(name).strip()
                updated_fields.append('name')
            if code:
                instance.subject.code = str(code).strip().upper()
                updated_fields.append('code')
            if credits_val is not None:
                try:
                    instance.subject.credits = int(credits_val)
                    updated_fields.append('credits')
                except (ValueError, TypeError):
                    pass
            if subject_type:
                instance.subject.subject_type = normalize_subject_type(subject_type)
                updated_fields.append('subject_type')

            if updated_fields:
                updated_fields.append('updated_at')
                instance.subject.save(update_fields=updated_fields)

        return instance


class CourseBasketSerializer(serializers.ModelSerializer):
    academic_class_name = serializers.CharField(source='academic_class.__str__', read_only=True)
    course_name = serializers.CharField(source='academic_class.course.name', read_only=True)
    course_code = serializers.CharField(source='academic_class.course.code', read_only=True)
    department_name = serializers.CharField(source='academic_class.course.department.name', read_only=True)
    department_code = serializers.CharField(source='academic_class.course.department.code', read_only=True)
    academic_year_name = serializers.CharField(source='academic_class.academic_year.name', read_only=True)
    admission_batch = serializers.CharField(source='academic_class.academic_year.name', read_only=True)
    year_of_study = serializers.IntegerField(source='academic_class.year_number', read_only=True)
    year_display = serializers.CharField(source='academic_class.get_year_number_display', read_only=True)
    curriculum_scheme = serializers.SerializerMethodField()
    items_count = serializers.IntegerField(read_only=True, default=0)
    total_credits = serializers.SerializerMethodField()

    items = serializers.ListField(
        child=serializers.DictField(),
        write_only=True,
        required=False
    )

    class Meta:
        model = CourseBasket
        fields = [
            'id',
            'name',
            'academic_class',
            'academic_class_name',
            'course_name',
            'course_code',
            'department_name',
            'department_code',
            'academic_year_name',
            'admission_batch',
            'year_of_study',
            'year_display',
            'semester_number',
            'curriculum_scheme',
            'registration_start',
            'registration_end',
            'required_courses_count',
            'has_common_subjects',
            'is_active',
            'items_count',
            'total_credits',
            'items',
            'created_at',
            'updated_at',
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']

    def validate_name(self, value):
        cleaned = value.strip()
        if not cleaned:
            raise serializers.ValidationError("Basket name cannot be blank.")
        return cleaned

    def _get_active_items(self, obj):
        if hasattr(obj, '_prefetched_active_items'):
            return obj._prefetched_active_items
        cache = getattr(obj, '_prefetched_objects_cache', None)
        if cache and 'items' in cache:
            return [it for it in cache['items'] if it.is_active]
        items_mgr = getattr(obj, 'coursebasketitem_set', getattr(obj, 'items', None))
        if items_mgr is not None:
            return list(items_mgr.filter(is_active=True).select_related('subject', 'subject__course__department'))
        return []

    def get_total_credits(self, obj):
        active_items = self._get_active_items(obj)
        return sum((it.subject.credits or 0) for it in active_items if it.subject)

    def get_curriculum_scheme(self, obj):
        if hasattr(obj, 'curriculum_scheme') and obj.curriculum_scheme:
            return obj.curriculum_scheme
        if ' - ' in obj.name:
            return obj.name.split(' - ')[-1].strip()
        return "2025 scheme"

    def to_representation(self, instance):
        rep = super().to_representation(instance)
        active_items = self._get_active_items(instance)
        rep['items'] = CourseBasketItemSerializer(active_items, many=True).data if active_items else []
        return rep


class ManualSubjectCreationSerializer(serializers.Serializer):
    semester = serializers.CharField(max_length=50)
    year_of_study = serializers.CharField(max_length=50)
    admission_batch = serializers.CharField(max_length=50)
    curriculum_scheme = serializers.CharField(max_length=100, required=False, default="2025 scheme")
    subject_type = serializers.CharField(max_length=100, required=False, default="Core")
    evaluation_type = serializers.ChoiceField(
        choices=Subject.EvaluationType.choices,
        required=False,
        default=Subject.EvaluationType.STANDARD_100,
    )
    name = serializers.CharField(max_length=255, required=False, allow_blank=True)
    code = serializers.CharField(max_length=50, required=False, allow_blank=True)
    credits = serializers.IntegerField(min_value=1, max_value=20, required=False, default=4)
    course_id = serializers.IntegerField(required=False, allow_null=True)
    stream = serializers.CharField(max_length=50, required=False, allow_blank=True, default='')
    items = serializers.ListField(child=serializers.DictField(), required=False)

    @transaction.atomic
    def save(self, **kwargs):
        from common.utils import classify_language_department
        from academics.views.utils import (
            resolve_college_basket_scope,
            sync_departments_with_admin_semesters,
        )

        request = self.context['request']
        user = request.user

        is_privileged, dept, target_depts, deny_reason = resolve_college_basket_scope(user, request=request)

        if not dept and is_privileged:
            dept = Department.objects.filter(is_active=True).first()
            if dept and not target_depts:
                target_depts = [dept]

        if not dept or not target_depts:
            raise serializers.ValidationError({
                "department": deny_reason or "No department has been assigned to your account yet."
            })

        sem_int = parse_semester_number(self.validated_data['semester'])
        # Always derive canonical year_number from semester so Sem 1-2 -> Year 1, Sem 3-4 -> Year 2, Sem 5-6 -> Year 3
        year_int = max(1, min(4, (sem_int - 1) // 2 + 1))
        batch_str = self.validated_data['admission_batch'].strip()
        scheme_str = self.validated_data.get('curriculum_scheme', '2025 scheme').strip()

        clean_batch = batch_str.replace('–', '-').replace('—', '-').strip()
        parts = clean_batch.split('-')
        variants = {batch_str, clean_batch}
        if len(parts) == 2:
            y1, y2 = parts[0].strip(), parts[1].strip()
            if len(y2) == 4 and y2.startswith(y1[:2]):
                variants.add(f"{y1}-{y2[2:]}")
                variants.add(f"{y1}–{y2[2:]}")
            elif len(y2) == 2 and len(y1) == 4:
                variants.add(f"{y1}-{y1[:2]}{y2}")
                variants.add(f"{y1}–{y1[:2]}{y2}")

        q_batch = Q()
        for v in variants:
            q_batch |= Q(name__iexact=v)

        dept_level = getattr(dept, 'academic_level', 'UG') if dept else 'UG'
        batch_obj = AcademicYear.objects.filter(q_batch, academic_level=dept_level).first()
        if not batch_obj:
            batch_obj = AcademicYear.objects.filter(q_batch).first()

        if not batch_obj:
            if user and getattr(user, 'role', '') == CustomUser.Role.HOD:
                raise serializers.ValidationError({
                    "detail": f"Semester {sem_int} for batch {batch_str} is not enabled by System Admin for HOD."
                })
            digits = re.findall(r'\d{4}', clean_batch)
            start_yr = int(digits[0]) if digits else timezone.now().year
            end_yr = int(digits[-1]) if len(digits) > 1 else start_yr + max(2 if dept_level == 'PG' else 4, year_int)
            batch_obj = AcademicYear.objects.create(
                name=clean_batch,
                academic_level=dept_level,
                semester_count=4 if dept_level == 'PG' else 8,
                start_date=timezone.now().date().replace(year=start_yr, month=6, day=1),
                end_date=timezone.now().date().replace(year=end_yr, month=5, day=31),
                is_current=True
            )

        if target_depts:
            sync_departments_with_admin_semesters(
                academic_year=batch_obj,
                departments=target_depts,
                ensure_baskets=True,
            )

        courses = Course.objects.filter(department__in=target_depts, is_active=True).order_by('id')
        requested_course_id = self.validated_data.get('course_id')
        requested_stream = str(self.validated_data.get('stream') or '').strip().upper()
        if not requested_course_id:
            if requested_stream in ('LITERATURE', 'BA_LIT', 'LIT'):
                lit_c = courses.filter(code__iexact='BA_LIT').first() or courses.filter(name__icontains='Literature').first()
                if lit_c:
                    requested_course_id = lit_c.id
            elif requested_stream in ('COMM_ENGLISH', 'BA_CE', 'COMM'):
                ce_c = courses.filter(code__iexact='BA_CE').first() or courses.filter(name__icontains='Communicative').first()
                if ce_c:
                    requested_course_id = ce_c.id
        if not requested_course_id:
            from common.utils import resolve_hod_stream_context
            _, _, header_course = resolve_hod_stream_context(user, request=request)
            if header_course:
                requested_course_id = header_course.id

        if requested_course_id:
            course = courses.filter(id=requested_course_id).first()
            if not course:
                raise serializers.ValidationError({
                    "course_id": f"Course ID {requested_course_id} does not belong to department {dept.name}."
                })
        else:
            existing_class = AcademicClass.objects.filter(
                course__department__in=target_depts,
                academic_year=batch_obj,
                year_number=year_int,
                is_active=True,
            ).order_by('course__id', 'id').first()
            if not existing_class:
                existing_class = AcademicClass.objects.filter(
                    course__department__in=target_depts,
                    is_active=True,
                ).order_by('course__id', 'id').first()
            course = existing_class.course if existing_class else courses.first()

        if not course:
            course_fields = {f.name for f in Course._meta.get_fields()}
            course_kwargs = {
                'department': dept,
                'name': f"{dept.name} Curriculum"[:100],
                'code': f"{dept.code[:8]}",
                'is_active': True
            }
            if 'total_semesters' in course_fields:
                course_kwargs['total_semesters'] = max(8, sem_int)
            if 'duration_years' in course_fields:
                course_kwargs['duration_years'] = max(4, year_int)
            course = Course.objects.create(**course_kwargs)
        else:
            updated_course_fields = []
            if hasattr(course, 'duration_years') and course.duration_years and year_int > course.duration_years:
                course.duration_years = year_int
                updated_course_fields.append('duration_years')
            if hasattr(course, 'total_semesters') and course.total_semesters and sem_int > course.total_semesters:
                course.total_semesters = sem_int
                updated_course_fields.append('total_semesters')
            if updated_course_fields:
                course.save(update_fields=updated_course_fields)

        academic_class = AcademicClass.objects.filter(
            course=course,
            academic_year=batch_obj,
            year_number=year_int
        ).first()

        if user and getattr(user, 'role', '') == CustomUser.Role.HOD:
            from common.utils import is_semester_enabled_by_admin
            if not academic_class or not is_semester_enabled_by_admin(academic_class, sem_int, role_key='HOD'):
                raise serializers.ValidationError({
                    "detail": f"Semester {sem_int} for batch {batch_obj.name} is not enabled by System Admin for HOD."
                })

        if not academic_class:
            class_fields = {f.name for f in AcademicClass._meta.get_fields()}
            class_kwargs = {
                'course': course,
                'academic_year': batch_obj,
                'year_number': year_int,
                'is_active': True
            }
            if 'department' in class_fields:
                class_kwargs['department'] = dept
            if 'section' in class_fields:
                class_kwargs['section'] = 'A'

            academic_class = AcademicClass.objects.create(**class_kwargs)

        basket_name = f"Semester {sem_int} basket - {scheme_str}"
        basket = CourseBasket.objects.filter(
            academic_class__course=course,
            academic_class__academic_year=batch_obj,
            semester_number=sem_int
        ).first()

        basket_fields = {f.name for f in CourseBasket._meta.get_fields()}
        if not basket:
            basket_kwargs = {
                'academic_class': academic_class,
                'semester_number': sem_int,
                'name': basket_name,
                'required_courses_count': 6 if sem_int >= 4 else 4,
                'is_active': True
            }
            if 'curriculum_scheme' in basket_fields:
                basket_kwargs['curriculum_scheme'] = scheme_str
            if 'registration_start' in basket_fields:
                start_type = CourseBasket._meta.get_field('registration_start').get_internal_type()
                basket_kwargs['registration_start'] = timezone.now() if start_type == 'DateTimeField' else timezone.now().date()
            if 'registration_end' in basket_fields:
                end_type = CourseBasket._meta.get_field('registration_end').get_internal_type()
                basket_kwargs['registration_end'] = (timezone.now() + timedelta(days=180)) if end_type == 'DateTimeField' else (timezone.now().date() + timedelta(days=180))

            basket = CourseBasket.objects.create(**basket_kwargs)
        else:
            basket_updates = []
            if not basket.is_active:
                basket.is_active = True
                basket_updates.append('is_active')
            if basket.academic_class_id != academic_class.id:
                basket.academic_class = academic_class
                basket_updates.append('academic_class')
            if 'curriculum_scheme' in basket_fields and getattr(basket, 'curriculum_scheme', '') != scheme_str:
                basket.curriculum_scheme = scheme_str
                basket_updates.append('curriculum_scheme')
            target_cls_for_name = basket.academic_class or academic_class
            if scheme_str and scheme_str not in basket.name:
                has_name_collision = CourseBasket.objects.filter(
                    academic_class=target_cls_for_name,
                    semester_number=sem_int,
                    name=basket_name,
                    is_active=True,
                ).exclude(pk=basket.pk).exists()
                if not has_name_collision:
                    basket.name = basket_name
                    basket_updates.append('name')
            if basket_updates:
                basket.save(update_fields=basket_updates)

        incoming_items = self.validated_data.get('items', [])
        if not incoming_items and self.validated_data.get('name') and self.validated_data.get('code'):
            incoming_items = [{
                'code': self.validated_data['code'],
                'name': self.validated_data['name'],
                'subject_type': self.validated_data.get('subject_type', 'Core'),
                'credits': self.validated_data.get('credits', 4)
            }]

        if not incoming_items:
            raise serializers.ValidationError({
                "items": "Please enter at least one subject with both Subject Code and Title."
            })

        saved_basket_items = []
        for it in incoming_items:
            sub_code = str(it.get('code', '')).strip().upper()
            sub_name = str(it.get('name', '')).strip()
            raw_type = it.get('subject_type') or it.get('paper_type') or 'Core'
            try:
                sub_credits = max(1, min(20, int(it.get('credits', 4) or 4)))
            except (TypeError, ValueError):
                sub_credits = 4

            if not sub_code or not sub_name:
                raise serializers.ValidationError({
                    "items": "Both Subject Code and Title are required for every row."
                })
            if len(sub_code) > 20:
                raise serializers.ValidationError({
                    "code": f"Subject code '{sub_code}' exceeds 20 characters (max 20)."
                })

            model_type = normalize_subject_type(raw_type)
            paper_type = normalize_paper_type(raw_type)
            raw_eval = str(
                it.get('evaluation_type') or self.validated_data.get('evaluation_type') or Subject.EvaluationType.STANDARD_100
            ).strip().upper()
            eval_type = raw_eval if raw_eval in Subject.EvaluationType.values else Subject.EvaluationType.STANDARD_100

            subject = Subject.objects.filter(
                course=course, code__iexact=sub_code
            ).first()
            if not subject:
                other_stream_subject = Subject.objects.select_related('course').filter(
                    code__iexact=sub_code
                ).first()
                if other_stream_subject:
                    other_cname = other_stream_subject.course.name if other_stream_subject.course else 'another stream'
                    raise serializers.ValidationError({
                        "code": (
                            f"Subject code '{sub_code}' already belongs to '{other_cname}'. "
                            f"Use a distinct subject code for '{course.name}' so streams stay separate."
                        )
                    })

            if subject:
                subject.course = course
                subject.name = sub_name
                subject.subject_type = model_type
                subject.evaluation_type = eval_type
                subject.semester_number = sem_int
                subject.credits = sub_credits
                subject.is_active = True
                subject.save()
            else:
                subject = Subject.objects.create(
                    course=course,
                    code=sub_code,
                    name=sub_name,
                    subject_type=model_type,
                    evaluation_type=eval_type,
                    semester_number=sem_int,
                    credits=sub_credits,
                    is_active=True
                )

            basket_item = CourseBasketItem.objects.filter(
                course_basket=basket,
                subject=subject
            ).first()

            if basket_item:
                basket_item.paper_type = paper_type
                # Preserve existing selection state (do not force-overwrite HOD's Department Basket package)
                basket_item.save(update_fields=['paper_type', 'updated_at'])
            else:
                # Newly entered syllabus items start in the College Basket pool (`is_active=False`)
                # until HOD explicitly selects & saves them into the Department Offer Package.
                basket_item = CourseBasketItem.objects.create(
                    course_basket=basket,
                    subject=subject,
                    paper_type=paper_type,
                    is_active=False
                )
            saved_basket_items.append(basket_item)

        return saved_basket_items[0] if len(saved_basket_items) == 1 and not self.validated_data.get('items') else basket

class SubjectAllocationItemSerializer(serializers.Serializer):
    """
    Validates each individual subject-to-teacher mapping.
    Supports:
    - Single faculty assignment (`teacher_id`)
    - Standard Mix shared teaching (`is_mix=True`, `teacher_ids`, strict single `primary_teacher_id`)
    - Language/Common Sharing mode (`is_sharing=True`, `department_mappings` without single Primary restriction)
    """
    course_basket_item_id = serializers.IntegerField(required=False)
    basket_item_id = serializers.IntegerField(required=False)
    teacher_id = serializers.IntegerField(required=False, allow_null=True)
    is_mix = serializers.BooleanField(required=False, default=False)
    is_sharing = serializers.BooleanField(required=False, default=False)
    teacher_ids = serializers.ListField(
        child=serializers.IntegerField(),
        required=False,
        allow_empty=True,
    )
    department_mappings = serializers.ListField(
        child=serializers.DictField(),
        required=False,
        allow_empty=True,
    )
    primary_teacher_id = serializers.IntegerField(required=False, allow_null=True)
    source_stream = serializers.CharField(required=False, allow_blank=True, default='')
    route_for_approval = serializers.BooleanField(required=False, default=False)

    def validate(self, attrs):
        basket_item_id = attrs.get('course_basket_item_id') or attrs.get('basket_item_id')
        if not basket_item_id:
            raise serializers.ValidationError(
                "Either 'course_basket_item_id' or 'basket_item_id' must be provided."
            )
        attrs['course_basket_item_id'] = basket_item_id

        is_sharing = bool(attrs.get('is_sharing'))
        raw_mappings = attrs.get('department_mappings') or []
        is_mix = bool(attrs.get('is_mix'))
        raw_teacher_ids = attrs.get('teacher_ids') or []
        single_tid = attrs.get('teacher_id')
        primary_tid = attrs.get('primary_teacher_id')

        if is_sharing:
            entries = []
            seen_pairs = set()
            if raw_mappings:
                from academics.models import Course
                target_dept_ids = set()
                target_course_pairs = set()
                for row in raw_mappings:
                    if not isinstance(row, dict):
                        continue
                    tid_raw = row.get('teacher_id')
                    if tid_raw is None or str(tid_raw).strip() == '':
                        continue
                    try:
                        tid_int = int(tid_raw)
                    except (TypeError, ValueError):
                        raise serializers.ValidationError("Invalid teacher_id in department_mappings.")
                    dept_raw = row.get('target_department_id')
                    dept_int = None
                    if dept_raw is not None and str(dept_raw).strip() != '':
                        try:
                            dept_int = int(dept_raw)
                        except (TypeError, ValueError):
                            raise serializers.ValidationError("Invalid target_department_id in department_mappings.")
                        target_dept_ids.add(dept_int)
                    course_raw = row.get('target_course_id')
                    course_int = None
                    if course_raw is not None and str(course_raw).strip() != '':
                        try:
                            course_int = int(course_raw)
                        except (TypeError, ValueError):
                            raise serializers.ValidationError("Invalid target_course_id in department_mappings.")
                        if not dept_int:
                            raise serializers.ValidationError("target_department_id is required when specifying target_course_id.")
                        target_course_pairs.add((course_int, dept_int))
                    pair_key = (tid_int, dept_int, course_int)
                    if pair_key in seen_pairs:
                        raise serializers.ValidationError(
                            "Duplicate faculty and target department/stream mapping detected in Sharing allocation."
                        )
                    seen_pairs.add(pair_key)
                    entries.append({
                        "teacher_id": tid_int,
                        "target_department_id": dept_int,
                        "target_course_id": course_int,
                        "is_primary": True,
                        "source_stream": str(row.get('source_stream') or attrs.get('source_stream') or '').strip().upper(),
                        "route_for_approval": bool(row.get('route_for_approval', attrs.get('route_for_approval', False))),
                    })
                if target_dept_ids:
                    valid_dept_count = Department.objects.filter(id__in=target_dept_ids, is_active=True).count()
                    if valid_dept_count != len(target_dept_ids):
                        raise serializers.ValidationError("One or more selected target departments are invalid or inactive.")
                if target_course_pairs:
                    for cid, did in target_course_pairs:
                        if not Course.objects.filter(id=cid, department_id=did, is_active=True).exists():
                            raise serializers.ValidationError("Selected target stream/course does not belong to the chosen department.")
            else:
                fallback_ids = raw_teacher_ids or ([single_tid] if single_tid else [])
                for tid in fallback_ids:
                    if tid is None:
                        continue
                    tid_int = int(tid)
                    if (tid_int, None) not in seen_pairs:
                        seen_pairs.add((tid_int, None))
                        entries.append({
                            "teacher_id": tid_int,
                            "target_department_id": None,
                            "is_primary": True,
                            "source_stream": str(attrs.get('source_stream') or '').strip().upper(),
                            "route_for_approval": bool(attrs.get('route_for_approval', False)),
                        })

            if not entries:
                raise serializers.ValidationError(
                    "At least one faculty member must be mapped in Sharing mode."
                )

            attrs['is_sharing'] = True
            attrs['is_mix'] = False
            attrs['teacher_ids'] = [e['teacher_id'] for e in entries]
            attrs['primary_teacher_id'] = entries[0]['teacher_id'] if len(entries) == 1 else None
            attrs['teacher_id'] = entries[0]['teacher_id']
            attrs['teacher_entries'] = entries
            return attrs

        if not raw_teacher_ids and single_tid:
            raw_teacher_ids = [single_tid]

        dedup_ids = []
        for tid in raw_teacher_ids:
            if tid is None:
                continue
            tid_int = int(tid)
            if tid_int not in dedup_ids:
                dedup_ids.append(tid_int)

        if not dedup_ids:
            raise serializers.ValidationError(
                "At least one faculty member must be selected for this subject."
            )

        if is_mix or len(dedup_ids) > 1:
            if len(dedup_ids) < 2:
                raise serializers.ValidationError(
                    "Mix mode requires at least 2 faculty members. Turn off Mix for single-teacher assignment."
                )
            if not primary_tid:
                raise serializers.ValidationError(
                    "Please designate strictly one Primary faculty member for this Mix subject before saving."
                )
            primary_tid = int(primary_tid)
            if primary_tid not in dedup_ids:
                raise serializers.ValidationError(
                    "Designated Primary faculty member must be one of the selected Mix teachers."
                )
            attrs['is_mix'] = True
        else:
            primary_tid = dedup_ids[0]
            attrs['is_mix'] = False

        attrs['is_sharing'] = False
        attrs['teacher_ids'] = dedup_ids
        attrs['primary_teacher_id'] = primary_tid
        attrs['teacher_id'] = primary_tid
        attrs['teacher_entries'] = [
            {
                "teacher_id": tid,
                "target_department_id": None,
                "is_primary": (tid == primary_tid),
                "source_stream": str(attrs.get('source_stream') or '').strip().upper(),
                "route_for_approval": bool(attrs.get('route_for_approval', False)),
            }
            for tid in dedup_ids
        ]
        return attrs


class BulkSubjectAllocationSerializer(serializers.Serializer):
    academic_class_id = serializers.IntegerField(required=True)
    semester_number = serializers.IntegerField(required=False, allow_null=True)
    overwrite = serializers.BooleanField(default=False)
    defer_approval = serializers.BooleanField(required=False, default=False)
    allocations = SubjectAllocationItemSerializer(many=True, required=True)

    def validate_allocations(self, value):
        if not value:
            raise serializers.ValidationError("At least one faculty allocation mapping must be provided.")

        basket_item_ids = [item['course_basket_item_id'] for item in value]
        if len(basket_item_ids) != len(set(basket_item_ids)):
            duplicates = [str(x) for x in basket_item_ids if basket_item_ids.count(x) > 1]
            raise serializers.ValidationError(
                f"Duplicate allocations detected for course basket item ID(s): {', '.join(set(duplicates))}."
            )
        return value

    def validate(self, data):
        allocations = data.get('allocations', [])
        if not allocations:
            raise serializers.ValidationError({"allocations": "At least one faculty allocation mapping must be provided."})

        academic_class_id = data.get('academic_class_id')
        try:
            academic_class = AcademicClass.objects.select_related('course', 'academic_year').get(id=academic_class_id)
            data['academic_class_obj'] = academic_class
        except AcademicClass.DoesNotExist:
            raise serializers.ValidationError({
                "academic_class_id": f"Academic class with ID {academic_class_id} does not exist."
            })

        request = self.context.get('request')
        if request and request.user and request.user.is_authenticated:
            from academics.views.utils import resolve_college_basket_scope
            is_privileged, _, target_depts, deny_reason = resolve_college_basket_scope(request.user, request=request)
            allowed_ids = {d.id for d in target_depts}
            class_dept_id = getattr(academic_class.course, 'department_id', None) if academic_class.course else None
            if not is_privileged:
                if not allowed_ids:
                    raise serializers.ValidationError({
                        "department": deny_reason or "No department has been assigned to your account yet."
                    })
                if not class_dept_id or class_dept_id not in allowed_ids:
                    raise serializers.ValidationError({
                        "academic_class_id": "You cannot allocate faculty to a class outside your authorized department."
                    })

        semester_number = data.get('semester_number')
        if semester_number is not None:
            if semester_number < 1:
                raise serializers.ValidationError({"semester_number": "Semester number must be greater than 0."})
            if hasattr(academic_class.course, 'total_semesters') and semester_number > academic_class.course.total_semesters:
                raise serializers.ValidationError({
                    "semester_number": f"Semester {semester_number} exceeds course total semesters ({academic_class.course.total_semesters})."
                })

        return data