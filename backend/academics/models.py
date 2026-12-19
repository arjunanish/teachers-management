import secrets
from django.db import models
from django.conf import settings
from django.core.validators import MinValueValidator, MaxValueValidator
from django.core.exceptions import ValidationError


class Department(models.Model):
    name = models.CharField(max_length=150, unique=True)
    code = models.CharField(max_length=20, unique=True)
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
            )
        ]

    def __str__(self):
        status_text = "Active" if self.is_active else f"Ended ({self.end_date})"
        return f"{self.department.code} - {self.hod.get_full_name() or self.hod.username} [{status_text}]"


class Course(models.Model):
    department = models.ForeignKey(
        Department,
        on_delete=models.PROTECT,
        related_name='courses'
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
            )
        ]

    def __str__(self):
        return f"{self.code} - {self.name}"


class AcademicYear(models.Model):
    name = models.CharField(max_length=20, unique=True, help_text="e.g., 2024-2028")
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
            models.CheckConstraint(
                condition=models.Q(end_date__gt=models.F('start_date')),
                name='check_academic_year_date_range'
            )
        ]

    def clean(self):
        super().clean()
        if self.start_date and self.end_date and self.end_date <= self.start_date:
            raise ValidationError({'end_date': 'End date must be strictly after start date.'})

    def save(self, *args, **kwargs):
        # Enforce that only one AcademicYear can have is_current=True at any time
        if self.is_current:
            AcademicYear.objects.filter(is_current=True).exclude(pk=self.pk).update(is_current=False)
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.name} {'(Current)' if self.is_current else ''}".strip()


class Semester(models.Model):
    course = models.ForeignKey(
        Course,
        on_delete=models.PROTECT,
        related_name='semesters'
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
            )
        ]
        indexes = [
            models.Index(fields=['is_active', 'academic_year', 'year_number'], name='ac_act_ay_yr_idx'),
            models.Index(fields=['course', 'is_active', 'year_number'], name='ac_crs_act_yr_idx'),
        ]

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
        # 0. Auto-assign join_code if not set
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