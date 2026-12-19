from rest_framework import serializers
from django.utils import timezone
from accounts.models import CustomUser
from academics.validators import validate_minor_selection
from django.core.exceptions import ValidationError as DjangoValidationError
from academics.models import AcademicClass, CourseBasket, CourseBasketItem
from .models import (
    StudentMaster,
    StudentAcademicEnrollment,
    StudentSubjectEnrollment,
    ParentProfile,
    ParentStudentLink,
)


class CourseBasketSerializer(serializers.ModelSerializer):
    class_name = serializers.CharField(source='academic_class.__str__', read_only=True)

    class Meta:
        model = CourseBasket
        fields = [
            'id', 'academic_class', 'class_name',
            'registration_start', 'registration_end',
            'is_active', 'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']

    def validate_registration_start(self, value):
        if value is None:
            return value
        if value.tzinfo is None:
            value = timezone.make_aware(value)
        return value

    def validate_registration_end(self, value):
        if value is None:
            return value
        if value.tzinfo is None:
            value = timezone.make_aware(value)
        return value

    def validate(self, attrs):
        start = attrs.get('registration_start', getattr(self.instance, 'registration_start', None))
        end = attrs.get('registration_end', getattr(self.instance, 'registration_end', None))

        if start and end and start > end:
            raise serializers.ValidationError({
                'registration_end': 'Registration end must be later than or equal to registration start.'
            })

        return attrs


def annotate_student_master_queryset(queryset):
    """Annotates latest cohort class/semester/roll via Subquery and prefetches historical marks."""
    from django.db.models import OuterRef, Prefetch, Subquery
    from .models import HistoricalSemesterMark

    latest_enr = StudentAcademicEnrollment.objects.filter(
        student_id=OuterRef('pk')
    ).order_by('-created_at')
    return queryset.annotate(
        _latest_roll_number=Subquery(latest_enr.values('roll_number')[:1]),
        _latest_ac_course_code=Subquery(latest_enr.values('academic_class__course__code')[:1]),
        _latest_ac_year_name=Subquery(latest_enr.values('academic_class__academic_year__name')[:1]),
        _latest_ac_year_number=Subquery(latest_enr.values('academic_class__year_number')[:1]),
        _latest_ac_active_semester=Subquery(latest_enr.values('academic_class__active_semester')[:1]),
        _latest_ac_active_semesters=Subquery(latest_enr.values('academic_class__active_semesters')[:1]),
    ).prefetch_related(
        Prefetch('historical_marks', queryset=HistoricalSemesterMark.objects.order_by('semester_number'))
    )


class StudentMasterSerializer(serializers.ModelSerializer):
    username = serializers.CharField(source='user.username', read_only=True)
    email = serializers.CharField(source='user.email', read_only=True)
    phone_number = serializers.CharField(source='user.phone_number', read_only=True)
    full_name = serializers.SerializerMethodField()
    department_code = serializers.CharField(source='department.code', read_only=True)
    age = serializers.IntegerField(read_only=True)
    current_class_name = serializers.SerializerMethodField()
    current_semester = serializers.SerializerMethodField()
    roll_number = serializers.SerializerMethodField()
    historical_marks = serializers.SerializerMethodField()

    class Meta:
        model = StudentMaster
        fields = [
            'id', 'user', 'username', 'email', 'phone_number', 'full_name',
            'admission_number', 'register_number', 'apaar_id',
            'department', 'department_code', 'course',
            'date_of_birth', 'gender', 'age', 'emergency_contact',
             'father_name', 'mother_name',
            'guardian_email', 'guardian_phone', 'address', 'photo', 'is_approved',
            'academic_status', 'admission_date',
            'current_class_name', 'current_semester', 'roll_number', 'historical_marks',
            'created_at', 'updated_at'
        ]
        read_only_fields = [
            'id', 'created_at', 'updated_at', 'age',
            'admission_number', 'register_number', 'is_approved',
            'academic_status', 'department', 'course'
        ]

    def get_full_name(self, obj):
        return obj.user.get_full_name() or obj.user.username

    def _get_latest_enrollment(self, obj):
        if not hasattr(obj, '_cached_latest_enrollment'):
            obj._cached_latest_enrollment = (
                obj.enrollments.select_related('academic_class__course', 'academic_class__academic_year')
                .order_by('-created_at')
                .first()
            )
        return obj._cached_latest_enrollment

    def _resolve_annotated_semester(self, obj):
        if not getattr(obj, '_latest_ac_course_code', None):
            return None
        yr = getattr(obj, '_latest_ac_year_number', None)
        active_sem = getattr(obj, '_latest_ac_active_semester', None)
        raw_sems = getattr(obj, '_latest_ac_active_semesters', None) or []
        valid_enabled = [
            int(s) for s in raw_sems
            if str(s).isdigit() and (not yr or ((int(s) - 1) // 2 + 1) == yr)
        ]
        if active_sem and (not valid_enabled or int(active_sem) in valid_enabled):
            return int(active_sem)
        if valid_enabled:
            return max(valid_enabled)
        return ((yr or 1) * 2) - 1

    def get_current_class_name(self, obj):
        if hasattr(obj, '_latest_ac_course_code'):
            code = obj._latest_ac_course_code
            if not code:
                return None
            sem = self._resolve_annotated_semester(obj)
            yr = getattr(obj, '_latest_ac_year_number', None)
            yr_disp = dict(AcademicClass.YearLevel.choices).get(yr, str(yr or ''))
            ay_name = getattr(obj, '_latest_ac_year_name', '') or ''
            return f"{code} S{sem} {yr_disp} ({ay_name})"
        enr = self._get_latest_enrollment(obj)
        return str(enr.academic_class) if (enr and enr.academic_class) else None

    def get_current_semester(self, obj):
        if hasattr(obj, '_latest_ac_course_code'):
            return self._resolve_annotated_semester(obj)
        enr = self._get_latest_enrollment(obj)
        if enr and enr.academic_class:
            return enr.academic_class.current_semester
        return None

    def get_roll_number(self, obj):
        if hasattr(obj, '_latest_roll_number'):
            return obj._latest_roll_number or ""
        enr = self._get_latest_enrollment(obj)
        return enr.roll_number if enr else ""

    def get_historical_marks(self, obj):
        cache = getattr(obj, '_prefetched_objects_cache', None)
        if cache and 'historical_marks' in cache:
            marks = obj.historical_marks.all()
        else:
            from .models import HistoricalSemesterMark
            marks = HistoricalSemesterMark.objects.filter(student=obj).order_by('semester_number')
        return [
            {
                "semester_number": m.semester_number,
                "sgpa": float(m.sgpa) if m.sgpa is not None else None,
                "total_marks": float(m.total_marks) if m.total_marks is not None else None,
                "max_marks": float(m.max_marks) if m.max_marks is not None else 600.0,
                "percentage": float(m.percentage) if m.percentage is not None else None,
                "credits_earned": float(m.credits_earned) if m.credits_earned is not None else None,
                "result_status": m.result_status,
                "subject_marks": m.subject_marks or [],
                "remarks": m.remarks or ""
            }
            for m in marks
        ]

    def validate_admission_number(self, value):
        return value.upper().strip()

    def validate_register_number(self, value):
        return value.upper().strip()


class StudentAcademicEnrollmentSerializer(serializers.ModelSerializer):
    student_name = serializers.CharField(source='student.user.get_full_name', read_only=True)
    admission_number = serializers.CharField(source='student.admission_number', read_only=True)
    register_number = serializers.CharField(source='student.register_number', read_only=True)
    class_name = serializers.CharField(source='academic_class.__str__', read_only=True)

    class Meta:
        model = StudentAcademicEnrollment
        fields = [
            'id', 'student', 'student_name', 'admission_number', 'register_number',
            'academic_class', 'class_name', 'roll_number',
            'status', 'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']

    def validate_roll_number(self, value):
        return value.upper().strip()

    def validate(self, attrs):
        student = attrs.get('student') or (self.instance.student if self.instance else None)
        academic_class = attrs.get('academic_class') or (self.instance.academic_class if self.instance else None)

        if student and academic_class:
            if student.department != academic_class.course.department:
                raise serializers.ValidationError({
                    "academic_class": f"Student department '{student.department.code}' does not match class department '{academic_class.course.department.code}'."
                })
        return attrs


class ClassRosterSerializer(serializers.ModelSerializer):
    student_id = serializers.UUIDField(source='student.id', read_only=True)
    student_name = serializers.CharField(source='student.user.get_full_name', read_only=True)
    register_number = serializers.CharField(source='student.register_number', read_only=True)
    admission_number = serializers.CharField(source='student.admission_number', read_only=True)

    class Meta:
        model = StudentAcademicEnrollment
        fields = ['id', 'student_id', 'roll_number', 'student_name', 'register_number', 'admission_number', 'status']


class StudentSubjectEnrollmentSerializer(serializers.ModelSerializer):
    student_name = serializers.CharField(
        source='student_academic_enrollment.student.user.get_full_name',
        read_only=True
    )
    roll_number = serializers.CharField(
        source='student_academic_enrollment.roll_number',
        read_only=True
    )
    subject_code = serializers.CharField(source='course_basket_item.subject.code', read_only=True)
    subject_name = serializers.CharField(source='course_basket_item.subject.name', read_only=True)
    paper_type = serializers.CharField(source='course_basket_item.paper_type', read_only=True)
    registration_start = serializers.DateTimeField(
        source='course_basket_item.course_basket.registration_start',
        read_only=True
    )
    registration_end = serializers.DateTimeField(
        source='course_basket_item.course_basket.registration_end',
        read_only=True
    )
    registration_open = serializers.SerializerMethodField()
    course_basket_item_id = serializers.PrimaryKeyRelatedField(
        source='course_basket_item',
        queryset=CourseBasketItem.objects.select_related('course_basket__academic_class', 'subject__course'),
        write_only=True
    )
    basket_item_id = serializers.IntegerField(source='course_basket_item_id', read_only=True)

    class Meta:
        model = StudentSubjectEnrollment
        fields = [
            'id', 'student_academic_enrollment', 'course_basket_item_id', 'basket_item_id',
            'subject_code', 'subject_name', 'paper_type', 'student_name',
            'roll_number', 'status', 'registered_at', 'dropped_at',
            'registration_start', 'registration_end', 'registration_open',
            'created_at', 'updated_at'
        ]
        read_only_fields = [
            'id', 'status', 'registered_at',
            'dropped_at', 'created_at', 'updated_at'
        ]

    def get_registration_open(self, obj):
        basket = obj.course_basket_item.course_basket
        now = timezone.now()
        return (
            basket.is_active
            and obj.course_basket_item.is_active
            and basket.registration_start <= now <= basket.registration_end
        )

    def validate(self, attrs):
        request = self.context.get('request')
        user = getattr(request, 'user', None)
        if not user or not user.is_authenticated or user.role != CustomUser.Role.STUDENT:
            raise serializers.ValidationError('Only authenticated students can register for papers.')

        try:
            student = user.student_profile
        except StudentMaster.DoesNotExist:
            raise serializers.ValidationError('No student profile is associated with this account.')

        if (
            not user.is_active
            or user.account_status != CustomUser.AccountStatus.ACTIVE
            or student.academic_status != StudentMaster.AcademicStatus.ACTIVE
        ):
            raise serializers.ValidationError('An active student account and profile are required.')

        enrollment = attrs.get('student_academic_enrollment')
        item = attrs.get('course_basket_item')
        if enrollment is None:
            raise serializers.ValidationError({
                'student_academic_enrollment': 'An active cohort enrollment is required.'
            })
        if enrollment.student_id != student.id:
            raise serializers.ValidationError({
                'student_academic_enrollment': 'You may only register using your own enrollment.'
            })
        if enrollment.status != StudentAcademicEnrollment.EnrollmentStatus.ENROLLED:
            raise serializers.ValidationError({
                'student_academic_enrollment': 'The cohort enrollment is not active.'
            })
        if item is None:
            raise serializers.ValidationError({
                'course_basket_item_id': 'A course basket paper is required.'
            })

        basket = item.course_basket
        student_class = enrollment.academic_class
        basket_class = basket.academic_class

        is_same_cohort = (
            student_class.academic_year_id == basket_class.academic_year_id
            and student_class.year_number == basket_class.year_number
        )

        if (
            not is_same_cohort
            or not basket.is_active
            or not item.is_active
            or not item.subject.is_active
        ):
            raise serializers.ValidationError({
                'course_basket_item_id': 'This paper is not available for your active cohort.'
            })

        now = timezone.now()
        if not basket.registration_start <= now <= basket.registration_end:
            raise serializers.ValidationError({
                'course_basket_item_id': 'The course basket registration window is closed.'
            })

        # --- FYUGP Allied / Self-Discipline Minor & MDC Exclusion Rule ---
        student_course_code = getattr(student_class.course, 'code', None)
        subject_course_code = getattr(item.subject.course, 'code', None)
        paper_type = item.paper_type

        try:
            validate_minor_selection(
                student_course_code=student_course_code,
                minor_subject_course_code=subject_course_code,
                paper_type=paper_type
            )
        except DjangoValidationError as exc:
            msg = exc.messages[0] if hasattr(exc, 'messages') and exc.messages else str(exc)
            raise serializers.ValidationError({
                'course_basket_item_id': msg
            })

        return attrs