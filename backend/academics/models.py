import re
import secrets
from decimal import Decimal
from django.db import models
from django.conf import settings
from django.core.validators import MinValueValidator, MaxValueValidator
from django.core.exceptions import ValidationError


class AcademicLevel(models.TextChoices):
    UG = 'UG', 'Undergraduate'
    PG = 'PG', 'Postgraduate'


class Department(models.Model):
    name = models.CharField(max_length=150, unique=True)
    code = models.CharField(max_length=20, unique=True)
    academic_level = models.CharField(
        max_length=5,
        choices=AcademicLevel.choices,
        default=AcademicLevel.UG,
        db_index=True,
        help_text="Programme track level for this department (UG or PG)"
    )
    hod = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='headed_departments',
        limit_choices_to={'role': 'HOD'}
    )
    is_language_department = models.BooleanField(
        default=False,
        help_text="Designates whether this is an institution-wide Language department"
    )
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['name']
        constraints = [
            models.CheckConstraint(
                condition=models.Q(academic_level__in=['UG', 'PG']),
                name='check_department_academic_level'
            )
        ]
        indexes = [
            models.Index(fields=['academic_level', 'is_active'], name='dept_lvl_act_idx'),
        ]

    def __str__(self):
        return f"{self.name} ({self.code})"

    @property
    def current_hod_assignment(self):
        return self.hod_assignments.filter(is_active=True).first()


class DepartmentHODAssignment(models.Model):
    """
    Preserves historical tenures of HOD appointments per department.
    Enforces that only one active HOD assignment exists per department.
    """
    department = models.ForeignKey(
        Department,
        on_delete=models.CASCADE,
        related_name='hod_assignments'
    )
    hod = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name='hod_tenures',
        limit_choices_to={'role': 'HOD'}
    )
    start_date = models.DateField(auto_now_add=True)
    end_date = models.DateField(null=True, blank=True)
    academic_level = models.CharField(
        max_length=5,
        choices=AcademicLevel.choices,
        default=AcademicLevel.UG,
        db_index=True,
    )
    is_active = models.BooleanField(default=True)
    assigned_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name='hod_appointments_made'
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-start_date']
        constraints = [
            models.UniqueConstraint(
                fields=['department'],
                condition=models.Q(is_active=True),
                name='unique_active_hod_per_department'
            ),
            models.CheckConstraint(
                condition=models.Q(academic_level__in=['UG', 'PG']),
                name='check_hod_assign_academic_level'
            ),
        ]
        indexes = [
            models.Index(fields=['academic_level', 'is_active'], name='hod_lvl_act_idx'),
        ]

    def save(self, *args, **kwargs):
        if self.department_id and getattr(self, 'department', None):
            self.academic_level = self.department.academic_level
        super().save(*args, **kwargs)

    def __str__(self):
        status_text = "Active" if self.is_active else f"Ended ({self.end_date})"
        return f"{self.department.code} - {self.hod.get_full_name() or self.hod.username} [{status_text}]"


class Course(models.Model):
    department = models.ForeignKey(
        Department,
        on_delete=models.PROTECT,
        related_name='courses'
    )
    academic_level = models.CharField(
        max_length=5,
        choices=AcademicLevel.choices,
        default=AcademicLevel.UG,
        db_index=True,
    )
    code = models.CharField(max_length=10, unique=True)
    name = models.CharField(max_length=100)
    total_semesters = models.PositiveSmallIntegerField(
        default=6,
        validators=[MinValueValidator(1)]
    )
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['code']
        verbose_name = 'Course'
        verbose_name_plural = 'Courses'
        constraints = [
            models.CheckConstraint(
                condition=models.Q(total_semesters__gt=0),
                name='check_course_total_semesters_positive'
            ),
            models.CheckConstraint(
                condition=models.Q(academic_level__in=['UG', 'PG']),
                name='check_course_academic_level'
            ),
        ]
        indexes = [
            models.Index(fields=['department', 'academic_level', 'is_active'], name='crs_dept_lvl_act_idx'),
        ]

    def save(self, *args, **kwargs):
        if (
            self._state.adding
            and self.department_id
            and self.academic_level == AcademicLevel.UG
            and getattr(self.department, 'academic_level', AcademicLevel.UG) == AcademicLevel.PG
        ):
            self.academic_level = AcademicLevel.PG
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.code} - {self.name}"


class AcademicYear(models.Model):
    name = models.CharField(max_length=20, db_index=True, help_text="e.g., 2024-2028")
    academic_level = models.CharField(
        max_length=5,
        choices=AcademicLevel.choices,
        default=AcademicLevel.UG,
        db_index=True,
    )
    semester_count = models.PositiveSmallIntegerField(
        default=8,
        validators=[MinValueValidator(1), MaxValueValidator(12)],
        help_text="Total semesters configured for this batch track (8 for UG, 4 for PG)"
    )
    start_date = models.DateField()
    end_date = models.DateField()
    is_current = models.BooleanField(default=False)
    is_archived = models.BooleanField(
        default=False,
        help_text="If True, hidden from HOD/Principal/Faculty/Student portals until Admin unlocks."
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-start_date']
        verbose_name = 'Academic Year'
        verbose_name_plural = 'Academic Years'
        constraints = [
            models.UniqueConstraint(
                fields=['name', 'academic_level'],
                name='unique_academic_year_name_level'
            ),
            models.CheckConstraint(
                condition=models.Q(end_date__gt=models.F('start_date')),
                name='check_academic_year_date_range'
            ),
            models.CheckConstraint(
                condition=models.Q(academic_level__in=['UG', 'PG']),
                name='check_ay_academic_level'
            ),
            models.CheckConstraint(
                condition=models.Q(semester_count__gt=0),
                name='check_ay_semester_count_positive'
            ),
        ]
        indexes = [
            models.Index(fields=['academic_level', 'is_archived', '-start_date'], name='ay_lvl_arch_start_idx'),
            models.Index(fields=['academic_level', 'is_current'], name='ay_lvl_curr_idx'),
        ]

    def clean(self):
        super().clean()
        if self.start_date and self.end_date and self.end_date <= self.start_date:
            raise ValidationError({'end_date': 'End date must be strictly after start date.'})
        if self.academic_level == AcademicLevel.PG and self.semester_count and self.semester_count > 4:
            raise ValidationError({'semester_count': 'PG batches support at most 4 semesters.'})
        if self.academic_level == AcademicLevel.UG and self.semester_count and self.semester_count > 8:
            raise ValidationError({'semester_count': 'UG batches support at most 8 semesters.'})

    def save(self, *args, **kwargs):
        if self._state.adding and self.academic_level == AcademicLevel.PG and self.semester_count == 8:
            self.semester_count = 4
        # Keep one active current batch per academic track (UG vs PG) without cross-mixing
        if self.is_current:
            AcademicYear.objects.filter(
                is_current=True,
                academic_level=self.academic_level,
            ).exclude(pk=self.pk).update(is_current=False)
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.name} ({self.academic_level}) {'(Current)' if self.is_current else ''}".strip()


class Semester(models.Model):
    course = models.ForeignKey(
        Course,
        on_delete=models.PROTECT,
        related_name='semesters'
    )
    academic_level = models.CharField(
        max_length=5,
        choices=AcademicLevel.choices,
        default=AcademicLevel.UG,
        db_index=True,
    )
    semester_number = models.PositiveSmallIntegerField(
        validators=[MinValueValidator(1)]
    )
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['course', 'semester_number']
        verbose_name = 'Semester'
        verbose_name_plural = 'Semesters'
        constraints = [
            models.UniqueConstraint(
                fields=['course', 'semester_number'],
                name='unique_course_semester'
            ),
            models.CheckConstraint(
                condition=models.Q(semester_number__gt=0),
                name='check_semester_number_positive'
            ),
            models.CheckConstraint(
                condition=models.Q(academic_level__in=['UG', 'PG']),
                name='check_sem_academic_level'
            ),
            models.CheckConstraint(
                condition=models.Q(academic_level='UG') | models.Q(academic_level='PG', semester_number__lte=4),
                name='check_sem_level_bounds'
            ),
        ]
        indexes = [
            models.Index(fields=['academic_level', 'is_active', 'semester_number'], name='sem_lvl_act_num_idx'),
        ]

    def clean(self):
        super().clean()
        if self.course and self.semester_number:
            if self.semester_number > self.course.total_semesters:
                raise ValidationError({
                    'semester_number': f'Semester number cannot exceed course total ({self.course.total_semesters}).'
                })
        if self.academic_level == AcademicLevel.PG and self.semester_number and self.semester_number > 4:
            raise ValidationError({'semester_number': 'PG semesters cannot exceed Semester 4.'})

    def save(self, *args, **kwargs):
        if self.course_id and getattr(self, 'course', None):
            self.academic_level = self.course.academic_level
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.course.code} Semester {self.semester_number}"


class Subject(models.Model):
    class SubjectType(models.TextChoices):
        THEORY = 'THEORY', 'Theory'
        PRACTICAL = 'PRACTICAL', 'Practical'
        PROJECT = 'PROJECT', 'Project'
        SEMINAR = 'SEMINAR', 'Seminar'

    class EvaluationType(models.TextChoices):
        STANDARD_100 = 'STANDARD_100', 'Standard (CA 25 + ESE 75)'
        MOOC_PASS_ONLY = 'MOOC_PASS_ONLY', 'MOOC (Pass Only)'
        INTERNSHIP_100 = 'INTERNSHIP_100', 'Internship (100 Marks)'
        PROJECT_VIVA = 'PROJECT_VIVA', 'Project & Viva'

    course = models.ForeignKey(
        Course,
        on_delete=models.PROTECT,
        related_name='subjects'
    )
    semester_number = models.PositiveSmallIntegerField(
        validators=[MinValueValidator(1)],
        help_text="Designated semester in the curriculum"
    )
    code = models.CharField(max_length=20, unique=True, help_text="e.g., BCA301")
    name = models.CharField(max_length=150)
    subject_type = models.CharField(
        max_length=15,
        choices=SubjectType.choices,
        default=SubjectType.THEORY
    )
    evaluation_type = models.CharField(
        max_length=25,
        choices=EvaluationType.choices,
        default=EvaluationType.STANDARD_100,
        db_index=True,
        help_text="PG MBA evaluation mode (Standard 100, MOOC Pass Only, Internship 100, Project & Viva)"
    )
    credits = models.PositiveSmallIntegerField(default=3)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['course', 'semester_number', 'code']
        verbose_name = 'Subject'
        verbose_name_plural = 'Subjects'
        constraints = [
            models.CheckConstraint(
                condition=models.Q(semester_number__gt=0),
                name='check_subject_semester_number_positive'
            ),
            models.CheckConstraint(
                condition=models.Q(credits__gte=0),
                name='check_subject_credits_non_negative'
            )
        ]

    def clean(self):
        super().clean()
        if self.course and self.semester_number:
            if self.semester_number > self.course.total_semesters:
                raise ValidationError({
                    'semester_number': f'Semester number cannot exceed course total ({self.course.total_semesters}).'
                })

    def save(self, *args, **kwargs):
        self.code = self.code.upper().strip()
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.code} - {self.name} (Sem {self.semester_number})"


def generate_class_join_code(academic_class=None, course_code=None, batch_year=None):
    if academic_class:
        if getattr(academic_class, 'course', None):
            course_code = academic_class.course.code
        elif getattr(academic_class, 'course_id', None):
            from academics.models import Course
            course_code = Course.objects.filter(id=academic_class.course_id).values_list('code', flat=True).first()
        if getattr(academic_class, 'academic_year', None):
            batch_year = academic_class.academic_year.name[:4]
        elif getattr(academic_class, 'academic_year_id', None):
            from academics.models import AcademicYear
            batch_name = AcademicYear.objects.filter(id=academic_class.academic_year_id).values_list('name', flat=True).first()
            if batch_name:
                batch_year = batch_name[:4]

    c_prefix = ((course_code or 'CLS')[:4]).upper()
    b_suffix = (str(batch_year)[-2:] if batch_year else '24')
    prefix = f"{c_prefix}{b_suffix}-"
    alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
    for _ in range(50):
        suffix = ''.join(secrets.choice(alphabet) for _ in range(5))
        candidate = f"{prefix}{suffix}"
        if not AcademicClass.objects.filter(join_code=candidate).exists():
            return candidate
    return f"{prefix}{secrets.token_hex(3).upper()}"


class AcademicClass(models.Model):
    class YearLevel(models.IntegerChoices):
        FIRST_YEAR = 1, '1st Year'
        SECOND_YEAR = 2, '2nd Year'
        THIRD_YEAR = 3, '3rd Year'
        FOURTH_YEAR = 4, '4th Year'

    academic_year = models.ForeignKey(
        AcademicYear,
        on_delete=models.PROTECT,
        related_name='academic_classes'
    )
    course = models.ForeignKey(
        Course,
        on_delete=models.PROTECT,
        related_name='academic_classes'
    )
    class_teacher = models.ForeignKey(
        'faculty.TeacherProfile',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='primary_classes'
    )
    year_number = models.PositiveSmallIntegerField(
        choices=YearLevel.choices,
        help_text="Academic year level (1, 2, 3, etc.)"
    )
    academic_level = models.CharField(
        max_length=5,
        choices=AcademicLevel.choices,
        default=AcademicLevel.UG,
        db_index=True,
    )
    join_code = models.CharField(
        max_length=20,
        unique=True,
        null=True,
        blank=True,
        db_index=True,
        help_text="Unique Class Join Code for student self-registration"
    )
    active_semester = models.PositiveSmallIntegerField(
        null=True,
        blank=True,
        help_text="Primary active semester number for this cohort (e.g. 6)"
    )
    active_semesters = models.JSONField(
        default=list,
        blank=True,
        help_text="List of concurrently active semester numbers (e.g., [5, 6] during Nov-Dec exams)"
    )
    university_start_date = models.DateField(
        null=True,
        blank=True,
        help_text="Scheduled start date set by Admin for the active semester"
    )
    portal_sync_config = models.JSONField(
        default=dict,
        blank=True,
        help_text="Per-portal visibility toggles: {'hod': True, 'principal': True, 'faculty': True, 'student': True, 'parent': True}"
    )
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ['academic_year', 'course', 'year_number']
        verbose_name = 'Academic Class'
        verbose_name_plural = 'Academic Classes'
        constraints = [
            models.UniqueConstraint(
                fields=['academic_year', 'course', 'year_number'],
                name='unique_course_year_per_academic_year'
            ),
            models.CheckConstraint(
                condition=models.Q(academic_level__in=['UG', 'PG']),
                name='check_ac_academic_level'
            ),
        ]
        indexes = [
            models.Index(fields=['is_active', 'academic_year', 'year_number'], name='ac_act_ay_yr_idx'),
            models.Index(fields=['course', 'is_active', 'year_number'], name='ac_crs_act_yr_idx'),
            models.Index(fields=['academic_level', 'is_active', 'academic_year', 'year_number'], name='ac_lvl_act_ay_yr_idx'),
        ]

    def clean(self):
        super().clean()
        if self.academic_year_id and self.course_id:
            ay_lvl = getattr(self.academic_year, 'academic_level', AcademicLevel.UG)
            crs_lvl = getattr(self.course, 'academic_level', AcademicLevel.UG)
            if ay_lvl and crs_lvl and ay_lvl != crs_lvl:
                raise ValidationError({
                    'course': f'Cannot link a {crs_lvl} course to a {ay_lvl} batch.'
                })

    @property
    def current_semester(self):
        # Always prioritize the true configured active semester directly from the database
        valid_enabled = [
            int(s)
            for s in (self.active_semesters or [])
            if str(s).isdigit() and (not self.year_number or ((int(s) - 1) // 2 + 1) == self.year_number)
        ]
        if self.active_semester and (not valid_enabled or int(self.active_semester) in valid_enabled):
            return self.active_semester
        if valid_enabled:
            return max(valid_enabled)

        # Check if configured with an active CourseBasket
        try:
            basket = self.course_baskets.filter(is_active=True).order_by('-semester_number').first()
            if basket and basket.semester_number:
                return basket.semester_number
        except Exception:
            pass

        # Default to year level if no active semester is configured
        year_num = self.year_number or 1
        return (year_num * 2) - 1

    def save(self, *args, **kwargs):
        # 0. Sync academic_level from batch/course track
        if self.academic_year_id and getattr(self, 'academic_year', None):
            self.academic_level = getattr(self.academic_year, 'academic_level', AcademicLevel.UG)
        elif self.course_id and getattr(self, 'course', None):
            self.academic_level = getattr(self.course, 'academic_level', AcademicLevel.UG)

        # 0.1 Auto-assign join_code if not set
        if not self.join_code:
            self.join_code = generate_class_join_code(self)

        # 0.1 Auto-set active_semester if not set
        if not self.active_semester:
            try:
                basket = self.course_baskets.filter(is_active=True).order_by('-semester_number').first() if self.pk else None
                if basket and basket.semester_number:
                    self.active_semester = basket.semester_number
                elif self.year_number:
                    self.active_semester = (self.year_number * 2) - 1
            except Exception:
                pass
        # 1. Auto-inherit Class Teacher from existing sibling in same batch if unassigned
        if not self.class_teacher_id and self.course_id and self.academic_year_id:
            sibling = AcademicClass.objects.filter(
                course_id=self.course_id,
                academic_year_id=self.academic_year_id,
                class_teacher__isnull=False
            ).exclude(pk=self.pk).select_related('class_teacher').first()
            if sibling and sibling.class_teacher:
                self.class_teacher = sibling.class_teacher

        super().save(*args, **kwargs)

        # 2. Batch-wide Class Teacher propagation
        if self.class_teacher_id and self.class_teacher and self.course_id and self.academic_year_id:
            # Sync ClassTeacherAssignment for self
            try:
                from faculty.models import ClassTeacherAssignment
                if getattr(self.class_teacher, 'user', None):
                    ClassTeacherAssignment.objects.update_or_create(
                        academic_class=self,
                        defaults={'faculty': self.class_teacher.user}
                    )
            except Exception:
                pass

            # Sync class_teacher and ClassTeacherAssignment to all sibling classes in this batch
            siblings = AcademicClass.objects.filter(
                course_id=self.course_id,
                academic_year_id=self.academic_year_id
            ).exclude(pk=self.pk)

            for sib in siblings:
                if sib.class_teacher_id != self.class_teacher_id:
                    AcademicClass.objects.filter(pk=sib.pk).update(class_teacher=self.class_teacher)
                try:
                    from faculty.models import ClassTeacherAssignment
                    if getattr(self.class_teacher, 'user', None):
                        ClassTeacherAssignment.objects.update_or_create(
                            academic_class=sib,
                            defaults={'faculty': self.class_teacher.user}
                        )
                except Exception:
                    pass
        elif not self.class_teacher_id and self.course_id and self.academic_year_id:
            # If still unassigned, check if any sibling has a ClassTeacherAssignment
            try:
                from faculty.models import ClassTeacherAssignment
                sibling_cta = ClassTeacherAssignment.objects.filter(
                    academic_class__course_id=self.course_id,
                    academic_class__academic_year_id=self.academic_year_id
                ).exclude(academic_class=self).select_related('faculty__teacher_profile').first()
                if sibling_cta and sibling_cta.faculty:
                    ClassTeacherAssignment.objects.update_or_create(
                        academic_class=self,
                        defaults={'faculty': sibling_cta.faculty}
                    )
                    tp = getattr(sibling_cta.faculty, 'teacher_profile', None)
                    if tp:
                        AcademicClass.objects.filter(pk=self.pk).update(class_teacher=tp)
                        self.class_teacher = tp
            except Exception:
                pass

    def __str__(self):
        return f"{self.course.code} S{self.current_semester} {self.get_year_number_display()} ({self.academic_year.name})"


class CourseBasket(models.Model):
    name = models.CharField(
        max_length=100,
        default='General Basket',
        help_text="Configurable basket name (e.g., 'Minor 1', 'Minor 2', 'MDC', or curriculum-specific label)"
    )
    academic_class = models.ForeignKey(
        AcademicClass,
        on_delete=models.PROTECT,
        related_name='course_baskets'
    )
    semester_number = models.PositiveSmallIntegerField(
        validators=[MinValueValidator(1)]
    )
    registration_start = models.DateTimeField()
    registration_end = models.DateTimeField()
    required_courses_count = models.PositiveSmallIntegerField(
        default=6,
        validators=[MinValueValidator(1), MaxValueValidator(15)],
        help_text="Configurable required courses count per semester cohort basket"
    )
    has_common_subjects = models.BooleanField(
        default=False,
        help_text="Indicates whether this basket marks subjects as common/shared across departments"
    )
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['academic_class', 'semester_number', 'name']
        verbose_name = 'Course Basket'
        verbose_name_plural = 'Course Baskets'
        constraints = [
            models.UniqueConstraint(
                fields=['academic_class', 'semester_number', 'name'],
                condition=models.Q(is_active=True),
                name='unique_active_class_semester_basket_name'
            ),
            models.CheckConstraint(
                condition=models.Q(semester_number__gt=0),
                name='check_course_basket_semester_positive'
            ),
            models.CheckConstraint(
                condition=models.Q(registration_end__gt=models.F('registration_start')),
                name='check_course_basket_registration_window'
            )
        ]
        indexes = [
            models.Index(fields=['academic_class', 'semester_number', 'is_active'], name='cb_cls_sem_act_idx'),
        ]

    def clean(self):
        super().clean()
        if self.academic_class_id and self.semester_number:
            class_year = self.academic_class.year_number
            semester_year = (self.semester_number - 1) // 2 + 1
            if self.semester_number > self.academic_class.course.total_semesters:
                raise ValidationError({
                    'semester_number': 'Semester cannot exceed the course total semesters.'
                })
            if semester_year != class_year:
                raise ValidationError({
                    'semester_number': 'Semester must belong to the academic class year.'
                })
        if self.registration_start and self.registration_end:
            if self.registration_end <= self.registration_start:
                raise ValidationError({
                    'registration_end': 'Registration end must be after registration start.'
                })

    def save(self, *args, **kwargs):
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.name} - {self.academic_class} (Sem {self.semester_number})"


class CourseBasketItem(models.Model):
    class PaperType(models.TextChoices):
        CORE = 'CORE', 'Core'
        ELECTIVE = 'ELECTIVE', 'Elective'
        MINOR = 'MINOR', 'Minor'
        MINOR_1 = 'MINOR 1', 'Minor 1'
        MINOR_2 = 'MINOR 2', 'Minor 2'
        MDC = 'MDC', 'Multidisciplinary Course'
        SEC = 'SEC', 'Skill Enhancement Course'
        DES = 'DES', 'Discipline Elective Subject'
        DSE = 'DSE', 'Discipline Specific Elective'
        AEC = 'AEC', 'Ability Enhancement Course'
        LANGUAGE = 'LANGUAGE', 'Language / Second Language'
        VAC = 'VAC', 'Value Added Course'
        PRACTICAL = 'PRACTICAL', 'Practical / Lab'
        FOUNDATION = 'FOUNDATION', 'Foundation'

    # Legacy compatibility alias
    PAPER_TYPE_CHOICES = PaperType.choices

    course_basket = models.ForeignKey(
        CourseBasket,
        on_delete=models.PROTECT,
        related_name='items'
    )
    subject = models.ForeignKey(
        Subject,
        on_delete=models.PROTECT,
        related_name='basket_items'
    )
    paper_type = models.CharField(
        max_length=30,
        choices=PaperType.choices,
        default=PaperType.CORE,
        help_text="Course type in basket (Core, Elective, Minor, MDC, SEC, AEC, VAC, etc.)"
    )
    is_common_subject = models.BooleanField(
        default=False,
        help_text="Marks this basket subject as common/shared across departments"
    )
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['paper_type', 'subject__code']
        constraints = [
            models.UniqueConstraint(
                fields=['course_basket', 'subject'],
                name='unique_subject_per_course_basket'
            )
        ]
        indexes = [
            models.Index(fields=['course_basket', 'is_active', 'paper_type'], name='cbi_bsk_act_pt_idx'),
            models.Index(fields=['subject', 'is_active', 'paper_type'], name='cbi_sub_act_pt_idx'),
        ]

    def __str__(self):
        return f"{self.get_paper_type_display()}: {self.subject.code} ({self.course_basket})"


def is_mba_pg_department(dept):
    """
    Strictly identifies an active PG MBA department without matching MCA, MSW, MCom, or UG BBA.
    """
    if not dept or not getattr(dept, 'is_active', True):
        return False
    if getattr(dept, 'academic_level', AcademicLevel.UG) != AcademicLevel.PG:
        return False
    code = str(getattr(dept, 'code', '') or '').strip().upper()
    if code == 'MBA' or code.startswith('MBA'):
        return True
    name_upper = str(getattr(dept, 'name', '') or '').strip().upper()
    if 'MASTER OF BUSINESS ADMINISTRATION' in name_upper:
        return True
    tokens = re.findall(r'[A-Z0-9]+', name_upper)
    return 'MBA' in tokens


class MbaSchemeConfig(models.Model):
    """
    PG MBA semester-level course scheme configuration.
    Semesters 1 & 2 enforce common-flow subjects (is_common_flow=True).
    Semester 3+ enables configurable Major/Minor specialization tracks via MbaSpecializationTrack.
    """
    department = models.ForeignKey(
        Department,
        on_delete=models.PROTECT,
        related_name='mba_schemes'
    )
    academic_year = models.ForeignKey(
        AcademicYear,
        on_delete=models.PROTECT,
        related_name='mba_schemes'
    )
    semester = models.PositiveSmallIntegerField(
        validators=[MinValueValidator(1), MaxValueValidator(4)],
        help_text="PG MBA semester number (1 to 4)"
    )
    is_common_flow = models.BooleanField(
        default=True,
        help_text="True for Semesters 1 & 2 common curriculum; False for specialization matrix"
    )
    core_subjects = models.ManyToManyField(
        Subject,
        blank=True,
        related_name='mba_core_schemes'
    )
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-academic_year__start_date', 'semester', 'id']
        verbose_name = 'MBA Scheme Config'
        verbose_name_plural = 'MBA Scheme Configs'
        constraints = [
            models.UniqueConstraint(
                fields=['department', 'academic_year', 'semester'],
                name='unique_mba_scheme_dept_ay_sem'
            ),
            models.CheckConstraint(
                condition=models.Q(semester__gte=1, semester__lte=4),
                name='check_mba_scheme_pg_semester'
            ),
        ]
        indexes = [
            models.Index(fields=['department', 'academic_year', 'semester'], name='mba_sch_dept_ay_sem_idx'),
        ]

    def clean(self):
        super().clean()
        if self.department_id and getattr(self, 'department', None):
            if not is_mba_pg_department(self.department):
                raise ValidationError({
                    'department': 'MBA scheme configuration is restricted to an active PG MBA department.'
                })
        if self.academic_year_id and getattr(self, 'academic_year', None):
            if getattr(self.academic_year, 'academic_level', AcademicLevel.UG) != AcademicLevel.PG:
                raise ValidationError({
                    'academic_year': 'MBA scheme must belong to a PG academic year/batch.'
                })
        if self.semester is not None:
            if self.semester < 1 or self.semester > 4:
                raise ValidationError({'semester': 'PG MBA semester must be between 1 and 4.'})
            if self.semester in (1, 2) and not self.is_common_flow:
                raise ValidationError({
                    'is_common_flow': 'Semesters 1 and 2 must use common subjects flow (is_common_flow=True).'
                })

    def save(self, *args, **kwargs):
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        flow_label = 'Common' if self.is_common_flow else 'Specialization'
        return f"{self.department.code} {self.academic_year.name} Sem {self.semester} ({flow_label})"


class MbaSpecializationTrack(models.Model):
    """
    Configurable PG MBA specialization track (e.g., FIN, HR, MKT, OPS) per scheme.
    Decouples subject pool sizes from student required pick counts.
    """
    scheme = models.ForeignKey(
        MbaSchemeConfig,
        on_delete=models.CASCADE,
        related_name='tracks'
    )
    code = models.CharField(max_length=20)
    name = models.CharField(max_length=100)
    major_pool_subjects = models.ManyToManyField(
        Subject,
        blank=True,
        related_name='mba_major_tracks'
    )
    minor_pool_subjects = models.ManyToManyField(
        Subject,
        blank=True,
        related_name='mba_minor_tracks'
    )
    internship_pool_subjects = models.ManyToManyField(
        Subject,
        blank=True,
        related_name='mba_internship_tracks'
    )
    major_required_count = models.PositiveSmallIntegerField(
        default=3,
        validators=[MinValueValidator(0)],
        help_text="Configured number of Major papers for this track"
    )
    minor_required_count = models.PositiveSmallIntegerField(
        default=2,
        validators=[MinValueValidator(0)],
        help_text="Configured number of Minor papers a student majoring in this track must select"
    )
    disallow_self_minor = models.BooleanField(
        default=True,
        help_text="When True, students majoring in this track cannot pick minor papers from this track"
    )
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['scheme', 'code', 'id']
        verbose_name = 'MBA Specialization Track'
        verbose_name_plural = 'MBA Specialization Tracks'
        constraints = [
            models.UniqueConstraint(
                fields=['scheme', 'code'],
                name='unique_mba_track_code_per_scheme'
            ),
        ]
        indexes = [
            models.Index(fields=['scheme', 'is_active', 'code'], name='mba_trk_sch_act_cd_idx'),
        ]

    def clean(self):
        super().clean()
        self.code = str(self.code or '').strip().upper()
        self.name = str(self.name or '').strip()
        if not self.code:
            raise ValidationError({'code': 'Track code is required.'})
        if not self.name:
            raise ValidationError({'name': 'Track name is required.'})
        if self.scheme_id and getattr(self, 'scheme', None) and self.scheme.is_common_flow:
            raise ValidationError({
                'scheme': 'Specialization tracks cannot be configured on a common-flow scheme.'
            })

    def save(self, *args, **kwargs):
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.code} - {self.name} ({self.scheme})"


class MbaStudentEnrollment(models.Model):
    """
    PG MBA student specialization and minor subject enrollment per MbaSchemeConfig.
    """
    class Status(models.TextChoices):
        DRAFT = 'DRAFT', 'Draft'
        SUBMITTED = 'SUBMITTED', 'Submitted'
        CONFIRMED = 'CONFIRMED', 'Confirmed'
        WITHDRAWN = 'WITHDRAWN', 'Withdrawn'

    student = models.ForeignKey(
        'students.StudentMaster',
        on_delete=models.CASCADE,
        related_name='mba_enrollments'
    )
    scheme = models.ForeignKey(
        MbaSchemeConfig,
        on_delete=models.PROTECT,
        related_name='student_enrollments'
    )
    major_track = models.ForeignKey(
        MbaSpecializationTrack,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name='major_enrollments'
    )
    selected_minor_subjects = models.ManyToManyField(
        Subject,
        blank=True,
        related_name='mba_minor_enrollments'
    )
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.SUBMITTED
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at', 'id']
        verbose_name = 'MBA Student Enrollment'
        verbose_name_plural = 'MBA Student Enrollments'
        constraints = [
            models.UniqueConstraint(
                fields=['student', 'scheme'],
                name='unique_mba_enrollment_per_student_scheme'
            ),
        ]
        indexes = [
            models.Index(fields=['scheme', 'status'], name='mba_enr_sch_st_idx'),
            models.Index(fields=['student', 'scheme'], name='mba_enr_stu_sch_idx'),
        ]

    def clean(self):
        super().clean()
        if self.student_id and getattr(self, 'student', None) and self.scheme_id and getattr(self, 'scheme', None):
            if self.student.department_id != self.scheme.department_id or not is_mba_pg_department(self.scheme.department):
                raise ValidationError({
                    'student': 'Student must belong to the PG MBA department of the selected scheme.'
                })
        if self.scheme_id and getattr(self, 'scheme', None):
            if self.scheme.is_common_flow and self.major_track_id:
                raise ValidationError({
                    'major_track': 'Specialization tracks cannot be submitted on common-flow schemes.'
                })
            if self.major_track_id and getattr(self, 'major_track', None):
                if self.major_track.scheme_id != self.scheme_id:
                    raise ValidationError({
                        'major_track': 'Selected major track does not belong to this scheme.'
                    })

    def save(self, *args, **kwargs):
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        track_label = self.major_track.code if self.major_track else 'COMMON'
        return f"{self.student_id} - {self.scheme} [{track_label}]"


class MbaStudentMarkRecord(models.Model):
    """
    Stores PG MBA per-student marks under the Kerala MBA 4-semester scheme:
      - CA (max 25) + ESE (max 75) = 100
      - Pass rule: total >= 50 and ESE >= 38 (STANDARD_100 / INTERNSHIP_100), or total >= 50 (PROJECT_VIVA)
      - MOOC_PASS_ONLY stores PENDING/PASSED/FAILED without numeric marks or consolidated totals
    """
    class MoocStatus(models.TextChoices):
        PENDING = 'PENDING', 'Pending'
        PASSED = 'PASSED', 'Passed'
        FAILED = 'FAILED', 'Failed'

    class RecordStatus(models.TextChoices):
        DRAFT = 'DRAFT', 'Draft'
        SUBMITTED = 'SUBMITTED', 'Submitted'

    student = models.ForeignKey(
        'students.StudentMaster',
        on_delete=models.CASCADE,
        related_name='mba_mark_records'
    )
    subject = models.ForeignKey(
        Subject,
        on_delete=models.PROTECT,
        related_name='mba_mark_records'
    )
    academic_class = models.ForeignKey(
        AcademicClass,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name='mba_mark_records'
    )
    scheme = models.ForeignKey(
        MbaSchemeConfig,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name='mark_records'
    )
    semester = models.PositiveSmallIntegerField(
        validators=[MinValueValidator(1), MaxValueValidator(4)],
        db_index=True
    )
    teacher_assignment = models.ForeignKey(
        'faculty.TeacherAssignment',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='mba_mark_records'
    )
    evaluation_type = models.CharField(
        max_length=25,
        choices=Subject.EvaluationType.choices,
        default=Subject.EvaluationType.STANDARD_100
    )
    ca_marks = models.DecimalField(
        max_digits=5,
        decimal_places=2,
        null=True,
        blank=True,
        validators=[MinValueValidator(Decimal('0')), MaxValueValidator(Decimal('25'))]
    )
    ese_marks = models.DecimalField(
        max_digits=5,
        decimal_places=2,
        null=True,
        blank=True,
        validators=[MinValueValidator(Decimal('0')), MaxValueValidator(Decimal('75'))]
    )
    total_marks = models.DecimalField(
        max_digits=6,
        decimal_places=2,
        null=True,
        blank=True
    )
    mooc_status = models.CharField(
        max_length=15,
        choices=MoocStatus.choices,
        default=MoocStatus.PENDING
    )
    is_passed = models.BooleanField(default=False)
    is_absent = models.BooleanField(default=False)
    s4_project_cleared = models.BooleanField(default=False)
    status = models.CharField(
        max_length=15,
        choices=RecordStatus.choices,
        default=RecordStatus.DRAFT
    )
    entered_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='entered_mba_marks'
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['semester', 'subject__code', 'id']
        verbose_name = 'MBA Student Mark Record'
        verbose_name_plural = 'MBA Student Mark Records'
        constraints = [
            models.UniqueConstraint(
                fields=['student', 'subject', 'semester'],
                name='unique_mba_mark_stu_subj_sem'
            ),
            models.CheckConstraint(
                condition=models.Q(semester__gte=1, semester__lte=4),
                name='check_mba_mark_semester_bounds'
            ),
            models.CheckConstraint(
                condition=models.Q(ca_marks__isnull=True) | models.Q(ca_marks__gte=0, ca_marks__lte=25),
                name='check_mba_ca_marks_bounds'
            ),
            models.CheckConstraint(
                condition=models.Q(ese_marks__isnull=True) | models.Q(ese_marks__gte=0, ese_marks__lte=75),
                name='check_mba_ese_marks_bounds'
            ),
        ]
        indexes = [
            models.Index(fields=['student', 'semester'], name='mba_mrk_stu_sem_idx'),
            models.Index(fields=['semester', 'subject'], name='mba_mrk_sem_sub_idx'),
            models.Index(fields=['academic_class', 'semester'], name='mba_mrk_cls_sem_idx'),
        ]

    def clean(self):
        super().clean()
        if self.student_id and getattr(self, 'student', None):
            if not is_mba_pg_department(getattr(self.student, 'department', None)):
                raise ValidationError({
                    'student': 'MBA mark records are strictly restricted to active PG MBA students.'
                })
        if self.semester is None or self.semester < 1 or self.semester > 4:
            raise ValidationError({'semester': 'PG MBA semester must be between 1 and 4.'})

        ev = self.evaluation_type or (self.subject.evaluation_type if self.subject_id else Subject.EvaluationType.STANDARD_100)
        self.evaluation_type = ev

        if ev == Subject.EvaluationType.MOOC_PASS_ONLY:
            # MOOC papers never hold numeric CA/ESE scores or count toward mark totals
            self.ca_marks = None
            self.ese_marks = None
            self.total_marks = None
            self.is_absent = False
            self.is_passed = (self.mooc_status == self.MoocStatus.PASSED)
            self.s4_project_cleared = False
            return

        if self.ca_marks is not None and (self.ca_marks < Decimal('0') or self.ca_marks > Decimal('25')):
            raise ValidationError({'ca_marks': 'CA marks must be between 0 and 25.'})
        if self.ese_marks is not None and (self.ese_marks < Decimal('0') or self.ese_marks > Decimal('75')):
            raise ValidationError({'ese_marks': 'ESE marks must be between 0 and 75.'})

        if self.is_absent:
            self.total_marks = (self.ca_marks or Decimal('0'))
            self.is_passed = False
            self.s4_project_cleared = False
            return

        if self.ca_marks is None and self.ese_marks is None:
            self.total_marks = None
            self.is_passed = False
            self.s4_project_cleared = False
            return

        ca_val = self.ca_marks if self.ca_marks is not None else Decimal('0')
        ese_val = self.ese_marks if self.ese_marks is not None else Decimal('0')
        self.total_marks = ca_val + ese_val

        if ev == Subject.EvaluationType.PROJECT_VIVA:
            self.is_passed = self.total_marks >= Decimal('50')
        else:
            ese_ok = (self.ese_marks is not None and self.ese_marks >= Decimal('38'))
            self.is_passed = bool(ese_ok and self.total_marks >= Decimal('50'))
        if not self.is_passed:
            self.s4_project_cleared = False

    def save(self, *args, **kwargs):
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.student_id} · {self.subject_id} · S{self.semester} [{self.evaluation_type}]"


def is_mca_pg_department(dept):
    """
    Strictly identifies an active PG MCA department without matching MBA, MSW, MCom, or UG BCA.
    """
    if not dept or not getattr(dept, 'is_active', True):
        return False
    if getattr(dept, 'academic_level', AcademicLevel.UG) != AcademicLevel.PG:
        return False
    code = str(getattr(dept, 'code', '') or '').strip().upper()
    if code == 'MCA' or code.startswith('MCA'):
        return True
    name_upper = str(getattr(dept, 'name', '') or '').strip().upper()
    if 'MASTER OF COMPUTER APPLICATIONS' in name_upper:
        return True
    tokens = re.findall(r'[A-Z0-9]+', name_upper)
    return 'MCA' in tokens


class McaSchemeConfig(models.Model):
    """
    Isolated PG MCA semester-level course basket/scheme configuration (Semesters 1 to 4).
    Strictly scoped by department, PG academic_year (batch), and semester_number.
    """
    department = models.ForeignKey(
        Department,
        on_delete=models.PROTECT,
        related_name='mca_schemes'
    )
    academic_year = models.ForeignKey(
        AcademicYear,
        on_delete=models.PROTECT,
        related_name='mca_schemes'
    )
    semester = models.PositiveSmallIntegerField(
        validators=[MinValueValidator(1), MaxValueValidator(4)],
        help_text="PG MCA semester number (1 to 4)"
    )
    curriculum_scheme = models.CharField(
        max_length=100,
        default='2024 scheme',
        blank=True
    )
    subjects = models.ManyToManyField(
        Subject,
        blank=True,
        related_name='mca_schemes'
    )
    paper_types = models.JSONField(
        default=dict,
        blank=True,
        help_text="Mapping of subject_id -> paper category (CORE, PRACTICAL, ELECTIVE, PROJECT, SEMINAR)"
    )
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-academic_year__start_date', 'semester', 'id']
        verbose_name = 'MCA Scheme Config'
        verbose_name_plural = 'MCA Scheme Configs'
        constraints = [
            models.UniqueConstraint(
                fields=['department', 'academic_year', 'semester'],
                name='unique_mca_scheme_dept_ay_sem'
            ),
            models.CheckConstraint(
                condition=models.Q(semester__gte=1, semester__lte=4),
                name='check_mca_scheme_pg_semester'
            ),
        ]
        indexes = [
            models.Index(fields=['department', 'academic_year', 'semester'], name='mca_sch_dept_ay_sem_idx'),
        ]

    def clean(self):
        super().clean()
        if self.department_id and getattr(self, 'department', None):
            if not is_mca_pg_department(self.department):
                raise ValidationError({
                    'department': 'MCA scheme configuration is restricted to an active PG MCA department.'
                })
        if self.academic_year_id and getattr(self, 'academic_year', None):
            if getattr(self.academic_year, 'academic_level', AcademicLevel.UG) != AcademicLevel.PG:
                raise ValidationError({
                    'academic_year': 'MCA scheme must belong to a PG academic year/batch.'
                })
        if self.semester is None or self.semester < 1 or self.semester > 4:
            raise ValidationError({'semester': 'PG MCA semester must be between 1 and 4.'})

    def save(self, *args, **kwargs):
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.department.code} {self.academic_year.name} Sem {self.semester}"


class McaStudentMarkRecord(models.Model):
    """
    Isolated per-student mark storage for PG MCA (Semesters 1 to 4).
    Supports Standard Theory/Lab/Mini Project, S4 Dissertation (50 CA + 150 ESA = 200),
    S4 Comprehensive Course Viva (Max 50), and MCA-SE-* Pass/Fail courses (excluded from SGPA).
    """
    class PaperMode(models.TextChoices):
        STANDARD = 'STANDARD', 'Standard Theory / Lab / Mini Project'
        DISSERTATION = 'DISSERTATION', 'Semester 4 Dissertation Work (CA 50 + ESA 150)'
        VIVA = 'VIVA', 'Semester 4 Comprehensive Course Viva (Max 50)'
        SKILL_ENHANCEMENT = 'SKILL_ENHANCEMENT', 'Skill Enhancement / Audit / MOOC (Pass/Fail)'

    class SkillResult(models.TextChoices):
        PENDING = 'PENDING', 'Pending'
        PASSED = 'P', 'Passed'
        FAILED = 'F', 'Failed'

    class RecordStatus(models.TextChoices):
        DRAFT = 'DRAFT', 'Draft'
        SUBMITTED = 'SUBMITTED', 'Submitted'

    student = models.ForeignKey(
        'students.StudentMaster',
        on_delete=models.CASCADE,
        related_name='mca_mark_records'
    )
    subject = models.ForeignKey(
        Subject,
        on_delete=models.PROTECT,
        related_name='mca_mark_records'
    )
    academic_class = models.ForeignKey(
        AcademicClass,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name='mca_mark_records'
    )
    scheme = models.ForeignKey(
        McaSchemeConfig,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name='mark_records'
    )
    semester = models.PositiveSmallIntegerField(
        validators=[MinValueValidator(1), MaxValueValidator(4)],
        db_index=True
    )
    teacher_assignment = models.ForeignKey(
        'faculty.TeacherAssignment',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='mca_mark_records'
    )
    paper_mode = models.CharField(
        max_length=25,
        choices=PaperMode.choices,
        default=PaperMode.STANDARD
    )
    ca_max = models.DecimalField(
        max_digits=6,
        decimal_places=2,
        default=Decimal('50.00'),
        validators=[MinValueValidator(Decimal('0'))]
    )
    ese_max = models.DecimalField(
        max_digits=6,
        decimal_places=2,
        default=Decimal('100.00'),
        validators=[MinValueValidator(Decimal('0'))]
    )
    ca_min_pct = models.DecimalField(
        max_digits=5,
        decimal_places=2,
        null=True,
        blank=True,
        validators=[MinValueValidator(Decimal('0')), MaxValueValidator(Decimal('100'))]
    )
    ese_min_pct = models.DecimalField(
        max_digits=5,
        decimal_places=2,
        null=True,
        blank=True,
        validators=[MinValueValidator(Decimal('0')), MaxValueValidator(Decimal('100'))]
    )
    ca_marks = models.DecimalField(
        max_digits=6,
        decimal_places=2,
        null=True,
        blank=True,
        validators=[MinValueValidator(Decimal('0'))]
    )
    ese_marks = models.DecimalField(
        max_digits=6,
        decimal_places=2,
        null=True,
        blank=True,
        validators=[MinValueValidator(Decimal('0'))]
    )
    is_absent = models.BooleanField(default=False)
    is_incomplete = models.BooleanField(default=False)
    skill_result = models.CharField(
        max_length=10,
        choices=SkillResult.choices,
        default=SkillResult.PENDING
    )
    total_marks = models.DecimalField(
        max_digits=6,
        decimal_places=2,
        null=True,
        blank=True
    )
    max_marks = models.DecimalField(
        max_digits=6,
        decimal_places=2,
        default=Decimal('150.00')
    )
    percentage = models.DecimalField(
        max_digits=6,
        decimal_places=2,
        null=True,
        blank=True
    )
    grade = models.CharField(max_length=10, blank=True, default='')
    grade_point = models.DecimalField(
        max_digits=4,
        decimal_places=2,
        null=True,
        blank=True
    )
    result_status = models.CharField(max_length=10, default='PENDING')
    is_passed = models.BooleanField(default=False)
    exam_type = models.CharField(
        max_length=5,
        choices=[('R', 'Regular'), ('S', 'Supplementary')],
        default='R'
    )
    exam_month_year = models.CharField(max_length=40, blank=True, default='')
    status = models.CharField(
        max_length=15,
        choices=RecordStatus.choices,
        default=RecordStatus.DRAFT
    )
    entered_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='entered_mca_marks'
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['semester', 'subject__code', 'id']
        verbose_name = 'MCA Student Mark Record'
        verbose_name_plural = 'MCA Student Mark Records'
        constraints = [
            models.UniqueConstraint(
                fields=['student', 'subject', 'semester'],
                name='unique_mca_mark_stu_subj_sem'
            ),
            models.CheckConstraint(
                condition=models.Q(semester__gte=1, semester__lte=4),
                name='check_mca_mark_semester_bounds'
            ),
            models.CheckConstraint(
                condition=models.Q(ca_marks__isnull=True) | models.Q(ca_marks__gte=0),
                name='check_mca_ca_nonneg'
            ),
            models.CheckConstraint(
                condition=models.Q(ese_marks__isnull=True) | models.Q(ese_marks__gte=0),
                name='check_mca_ese_nonneg'
            ),
        ]
        indexes = [
            models.Index(fields=['student', 'semester'], name='mca_mrk_stu_sem_idx'),
            models.Index(fields=['semester', 'subject'], name='mca_mrk_sem_sub_idx'),
            models.Index(fields=['academic_class', 'semester'], name='mca_mrk_cls_sem_idx'),
        ]

    def clean(self):
        super().clean()
        if self.student_id and getattr(self, 'student', None):
            if not is_mca_pg_department(getattr(self.student, 'department', None)):
                raise ValidationError({
                    'student': 'MCA mark records are strictly restricted to active PG MCA students.'
                })
        if self.semester is None or self.semester < 1 or self.semester > 4:
            raise ValidationError({'semester': 'PG MCA semester must be between 1 and 4.'})

        from .pg_mca_marks_views import compute_mca_course_result

        if self.paper_mode == self.PaperMode.SKILL_ENHANCEMENT:
            self.ca_max = Decimal('0.00')
            self.ese_max = Decimal('0.00')
            self.ca_marks = None
            self.ese_marks = None
        else:
            if self.ca_marks is not None and self.ca_marks > self.ca_max:
                raise ValidationError({'ca_marks': f'CA marks cannot exceed {self.ca_max}.'})
            if self.ese_marks is not None and self.ese_marks > self.ese_max:
                raise ValidationError({'ese_marks': f'ESA marks cannot exceed {self.ese_max}.'})

        computed = compute_mca_course_result(
            paper_mode=self.paper_mode,
            ca_marks=self.ca_marks,
            ese_marks=self.ese_marks,
            ca_max=self.ca_max,
            ese_max=self.ese_max,
            ca_min_pct=self.ca_min_pct,
            ese_min_pct=self.ese_min_pct,
            is_absent=self.is_absent,
            is_incomplete=self.is_incomplete,
            skill_result=self.skill_result,
        )
        self.total_marks = computed['total_marks']
        self.max_marks = computed['max_marks']
        self.percentage = computed['percentage']
        self.grade = computed['grade'] or ''
        self.grade_point = computed['grade_point']
        self.result_status = computed['result']
        self.is_passed = computed['is_passed']

    def save(self, *args, **kwargs):
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.student_id} · {self.subject_id} · S{self.semester} [{self.paper_mode}]"


class McaStudentEnrollment(models.Model):
    """
    Isolated direct S1-S4 PG MCA student course registration record against the HOD's saved McaSchemeConfig.
    No Major/Minor tracks; shared as a single PostgreSQL source of truth between Student and Class Teacher portals.
    """
    class Status(models.TextChoices):
        REGISTERED = 'REGISTERED', 'Registered'
        CONFIRMED = 'CONFIRMED', 'Confirmed'
        WITHDRAWN = 'WITHDRAWN', 'Withdrawn'

    student = models.ForeignKey(
        'students.StudentMaster',
        on_delete=models.CASCADE,
        related_name='mca_enrollments'
    )
    academic_class = models.ForeignKey(
        AcademicClass,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name='mca_enrollments'
    )
    scheme = models.ForeignKey(
        McaSchemeConfig,
        on_delete=models.PROTECT,
        related_name='student_enrollments'
    )
    semester = models.PositiveSmallIntegerField(
        validators=[MinValueValidator(1), MaxValueValidator(4)],
        db_index=True
    )
    selected_subjects = models.ManyToManyField(
        Subject,
        blank=True,
        related_name='mca_student_enrollments'
    )
    status = models.CharField(
        max_length=15,
        choices=Status.choices,
        default=Status.REGISTERED
    )
    registered_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='registered_mca_enrollments'
    )
    registered_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['semester', '-updated_at', 'id']
        verbose_name = 'MCA Student Enrollment'
        verbose_name_plural = 'MCA Student Enrollments'
        constraints = [
            models.UniqueConstraint(
                fields=['student', 'scheme'],
                name='unique_mca_enr_stu_scheme'
            ),
            models.CheckConstraint(
                condition=models.Q(semester__gte=1, semester__lte=4),
                name='check_mca_enr_semester_bounds'
            ),
        ]
        indexes = [
            models.Index(fields=['student', 'semester'], name='mca_enr_stu_sem_idx'),
            models.Index(fields=['scheme', 'status'], name='mca_enr_sch_st_idx'),
        ]

    def clean(self):
        super().clean()
        if self.student_id and getattr(self, 'student', None):
            if not is_mca_pg_department(getattr(self.student, 'department', None)):
                raise ValidationError({
                    'student': 'MCA student enrollments are strictly restricted to active PG MCA students.'
                })
        if self.scheme_id and getattr(self, 'scheme', None):
            self.semester = self.scheme.semester
        if self.semester is None or self.semester < 1 or self.semester > 4:
            raise ValidationError({'semester': 'PG MCA semester must be between 1 and 4.'})

    def save(self, *args, **kwargs):
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.student_id} · Sem {self.semester} [{self.status}]"


class McaAssessmentRecord(models.Model):
    """
    Isolated PG MCA Assignments & Model Exam score storage per student, subject, semester, and kind.
    Strictly separated from UG grading.Assessment and FYUGPMarkRecord.
    """
    class Kind(models.TextChoices):
        ASSIGNMENT = 'ASSIGNMENT', 'Assignment'
        MODEL_EXAM = 'MODEL_EXAM', 'Model Exam'

    class RecordStatus(models.TextChoices):
        DRAFT = 'DRAFT', 'Draft'
        SUBMITTED = 'SUBMITTED', 'Submitted'

    student = models.ForeignKey(
        'students.StudentMaster',
        on_delete=models.CASCADE,
        related_name='mca_assessment_records'
    )
    subject = models.ForeignKey(
        Subject,
        on_delete=models.PROTECT,
        related_name='mca_assessment_records'
    )
    academic_class = models.ForeignKey(
        AcademicClass,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name='mca_assessment_records'
    )
    semester = models.PositiveSmallIntegerField(
        validators=[MinValueValidator(1), MaxValueValidator(4)],
        db_index=True
    )
    teacher_assignment = models.ForeignKey(
        'faculty.TeacherAssignment',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='mca_assessment_records'
    )
    kind = models.CharField(
        max_length=20,
        choices=Kind.choices,
        default=Kind.ASSIGNMENT
    )
    title = models.CharField(max_length=150, blank=True, default='')
    criteria = models.CharField(max_length=150, blank=True, default='')
    assessment_date = models.DateField(null=True, blank=True)
    max_marks = models.DecimalField(
        max_digits=6,
        decimal_places=2,
        default=Decimal('20.00'),
        validators=[MinValueValidator(Decimal('1'))]
    )
    marks_obtained = models.DecimalField(
        max_digits=6,
        decimal_places=2,
        null=True,
        blank=True,
        validators=[MinValueValidator(Decimal('0'))]
    )
    submission_status = models.CharField(max_length=20, blank=True, default='Pending')
    is_absent = models.BooleanField(default=False)
    remarks = models.CharField(max_length=255, blank=True, default='')
    status = models.CharField(
        max_length=15,
        choices=RecordStatus.choices,
        default=RecordStatus.DRAFT
    )
    entered_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='entered_mca_assessments'
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['semester', 'subject__code', 'kind', 'id']
        verbose_name = 'MCA Assessment Record'
        verbose_name_plural = 'MCA Assessment Records'
        constraints = [
            models.UniqueConstraint(
                fields=['student', 'subject', 'semester', 'kind'],
                name='unique_mca_asm_stu_sub_sem_kind'
            ),
            models.CheckConstraint(
                condition=models.Q(semester__gte=1, semester__lte=4),
                name='check_mca_asm_semester_bounds'
            ),
        ]
        indexes = [
            models.Index(fields=['student', 'semester', 'kind'], name='mca_asm_stu_sem_k_idx'),
            models.Index(fields=['subject', 'semester', 'kind'], name='mca_asm_sub_sem_k_idx'),
        ]

    def clean(self):
        super().clean()
        if self.student_id and getattr(self, 'student', None):
            if not is_mca_pg_department(getattr(self.student, 'department', None)):
                raise ValidationError({
                    'student': 'MCA assessment records are strictly restricted to active PG MCA students.'
                })
        if self.semester is None or self.semester < 1 or self.semester > 4:
            raise ValidationError({'semester': 'PG MCA semester must be between 1 and 4.'})
        if self.marks_obtained is not None and self.marks_obtained > self.max_marks:
            raise ValidationError({
                'marks_obtained': f'Marks obtained ({self.marks_obtained}) cannot exceed {self.max_marks}.'
            })

    def save(self, *args, **kwargs):
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.student_id} · {self.subject_id} · S{self.semester} [{self.kind}]"


class PgTimetableSlot(models.Model):
    """
    Isolated PG Timetable Slot (MBA and MCA only).
    Single source of truth scoped strictly by programme, department, academic_year (batch), and semester.
    Supports Mix/shared multiple faculty via `teachers` + designated `primary_teacher`.
    Never alters or touches UG/MSW/MCom timetable_slot records.
    """
    class Programme(models.TextChoices):
        MBA = 'MBA', 'PG MBA'
        MCA = 'MCA', 'PG MCA'

    class DayOfWeek(models.TextChoices):
        MONDAY = 'MON', 'Monday'
        TUESDAY = 'TUE', 'Tuesday'
        WEDNESDAY = 'WED', 'Wednesday'
        THURSDAY = 'THU', 'Thursday'
        FRIDAY = 'FRI', 'Friday'
        SATURDAY = 'SAT', 'Saturday'

    programme = models.CharField(
        max_length=10,
        choices=Programme.choices,
        db_index=True,
    )
    department = models.ForeignKey(
        Department,
        on_delete=models.CASCADE,
        related_name='pg_timetable_slots',
    )
    academic_year = models.ForeignKey(
        AcademicYear,
        on_delete=models.CASCADE,
        related_name='pg_timetable_slots',
    )
    academic_class = models.ForeignKey(
        AcademicClass,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='pg_timetable_slots',
    )
    semester = models.PositiveSmallIntegerField(
        validators=[MinValueValidator(1), MaxValueValidator(4)],
        db_index=True,
    )
    day_of_week = models.CharField(
        max_length=3,
        choices=DayOfWeek.choices,
        db_index=True,
    )
    period_number = models.PositiveSmallIntegerField(
        validators=[MinValueValidator(1), MaxValueValidator(12)],
    )
    start_time = models.TimeField(null=True, blank=True)
    end_time = models.TimeField(null=True, blank=True)
    subject = models.ForeignKey(
        Subject,
        on_delete=models.CASCADE,
        related_name='pg_timetable_slots',
    )
    paper_category = models.CharField(
        max_length=30,
        blank=True,
        default='CORE',
    )
    teachers = models.ManyToManyField(
        'faculty.TeacherProfile',
        blank=True,
        related_name='pg_timetable_slots',
    )
    primary_teacher = models.ForeignKey(
        'faculty.TeacherProfile',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='primary_pg_timetable_slots',
    )
    room = models.CharField(max_length=60, blank=True, default='')
    notes = models.CharField(max_length=255, blank=True, default='')
    is_active = models.BooleanField(default=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='updated_pg_timetable_slots',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['day_of_week', 'period_number', 'subject__code', 'id']
        verbose_name = 'PG Timetable Slot'
        verbose_name_plural = 'PG Timetable Slots'
        constraints = [
            models.UniqueConstraint(
                fields=[
                    'programme',
                    'department',
                    'academic_year',
                    'semester',
                    'day_of_week',
                    'period_number',
                    'subject',
                ],
                condition=models.Q(is_active=True),
                name='uniq_pg_tt_dept_batch_sem_day_per_sub',
            ),
            models.CheckConstraint(
                condition=models.Q(programme__in=['MBA', 'MCA']),
                name='check_pg_tt_programme',
            ),
            models.CheckConstraint(
                condition=models.Q(semester__gte=1, semester__lte=4),
                name='check_pg_tt_semester_bounds',
            ),
        ]
        indexes = [
            models.Index(
                fields=['programme', 'department', 'academic_year', 'semester', 'is_active'],
                name='pg_tt_prog_dept_b_s_act_idx',
            ),
            models.Index(
                fields=['academic_year', 'semester', 'day_of_week', 'period_number', 'is_active'],
                name='pg_tt_b_s_day_per_act_idx',
            ),
            models.Index(
                fields=['primary_teacher', 'is_active'],
                name='pg_tt_pri_act_idx',
            ),
        ]

    def clean(self):
        super().clean()
        if self.programme == self.Programme.MBA and self.department_id:
            if not is_mba_pg_department(self.department):
                raise ValidationError({'department': 'MBA timetable slots require an active PG MBA department.'})
        elif self.programme == self.Programme.MCA and self.department_id:
            if not is_mca_pg_department(self.department):
                raise ValidationError({'department': 'MCA timetable slots require an active PG MCA department.'})

        if self.academic_year_id and getattr(self.academic_year, 'academic_level', None) != AcademicLevel.PG:
            raise ValidationError({'academic_year': 'PG timetable slots require an active PG batch.'})

        if self.start_time and self.end_time and self.start_time >= self.end_time:
            raise ValidationError({'end_time': 'End time must be strictly after start time.'})

    def save(self, *args, **kwargs):
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.programme} · S{self.semester} · {self.day_of_week} P{self.period_number} · {self.subject_id}"
