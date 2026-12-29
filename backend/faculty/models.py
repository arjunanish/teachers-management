from decimal import Decimal
from django.conf import settings
from django.db import models
from django.core.exceptions import ValidationError
from django.utils import timezone
from academics.models import AcademicClass, AcademicLevel, Department, Subject


class LeaveTypeChoices(models.TextChoices):
    CASUAL = "CASUAL", "Casual Leave"
    MEDICAL = "MEDICAL", "Medical Leave"
    DUTY = "DUTY", "Duty Leave"


class LeaveDurationChoices(models.TextChoices):
    FULL_DAY = "FULL_DAY", "Full Day"
    HALF_DAY = "HALF_DAY", "Half Day"


class HalfDaySessionChoices(models.TextChoices):
    NONE = "", "Not Applicable"
    MORNING = "MORNING", "Morning (09:00-12:45)"
    AFTERNOON = "AFTERNOON", "Afternoon (13:00-15:30)"
    CUSTOM = "CUSTOM", "Custom Time Window"


class ApprovalStatusChoices(models.TextChoices):
    PENDING = "PENDING", "Pending"
    APPROVED = "APPROVED", "Approved"
    REJECTED = "REJECTED", "Rejected"


class TeacherProfile(models.Model):
    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='teacher_profile',
        limit_choices_to=models.Q(role__in=['TEACHER', 'HOD'])
    )
    department = models.ForeignKey(
        Department,
        on_delete=models.PROTECT,
        related_name='teachers'
    )
    academic_level = models.CharField(
        max_length=5,
        choices=AcademicLevel.choices,
        default=AcademicLevel.UG,
        db_index=True,
    )
    employee_id = models.CharField(max_length=50, unique=True, null=True, blank=True)
    designation = models.CharField(max_length=100, blank=True, default='')
    qualification = models.CharField(max_length=150, blank=True)
    specialization = models.CharField(max_length=150, blank=True)
    date_of_birth = models.DateField(null=True, blank=True)
    blood_group = models.CharField(max_length=15, blank=True, default='')
    office_location = models.CharField(max_length=150, blank=True, default='')
    certificates = models.TextField(blank=True, default='')
    bio = models.TextField(blank=True, default='')
    profile_picture = models.ImageField(upload_to='teacher_profiles/', null=True, blank=True)
    joining_date = models.DateField(null=True, blank=True)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=models.Q(academic_level__in=['UG', 'PG']),
                name='check_tp_academic_level'
            ),
        ]
        indexes = [
            models.Index(fields=['is_active', 'department'], name='tp_act_dept_idx'),
            models.Index(fields=['academic_level', 'is_active', 'department'], name='tp_lvl_act_dept_idx'),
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
        return f"{self.user.get_full_name() or self.user.username} - {self.department.code}"


class TeacherAssignment(models.Model):
    teacher = models.ForeignKey(
        TeacherProfile,
        on_delete=models.CASCADE,
        related_name='subject_assignments'
    )
    academic_class = models.ForeignKey(
        AcademicClass,
        on_delete=models.CASCADE,
        related_name='teacher_assignments'
    )
    subject = models.ForeignKey(
        Subject,
        on_delete=models.CASCADE,
        related_name='teacher_assignments'
    )
    course_basket_item = models.ForeignKey(
        'academics.CourseBasketItem',
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name='teacher_assignments'
    )
    assigned_date = models.DateField(default=timezone.now)
    approval_status = models.CharField(
        max_length=20,
        choices=[
            ('DRAFT', 'Saved (Not Routed)'),
            ('APPROVED', 'Approved'),
            ('PENDING', 'Pending Approval'),
            ('REJECTED', 'Rejected'),
        ],
        default='APPROVED',
        help_text="Approval status for cross-department faculty allocation"
    )
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='approved_teacher_assignments'
    )
    approval_date = models.DateTimeField(null=True, blank=True)
    is_primary = models.BooleanField(
        default=True,
        help_text="Designates the primary faculty responsible for marks entry when multiple faculty share a subject"
    )
    is_sharing = models.BooleanField(
        default=False,
        help_text="Indicates per-department shared faculty allocation mode without forcing a single Primary teacher"
    )
    target_department = models.ForeignKey(
        Department,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='shared_teaching_assignments',
        help_text="Target cohort department receiving this shared/common faculty allocation"
    )
    target_course = models.ForeignKey(
        'academics.Course',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='shared_course_teaching_assignments',
        help_text="Optional target programme/stream (e.g. BA Comm. English vs BA Literature) for shared faculty allocation"
    )
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=['teacher', 'academic_class', 'subject'],
                condition=models.Q(target_department__isnull=True),
                name='unique_teacher_class_subject_no_target'
            ),
            models.UniqueConstraint(
                fields=['teacher', 'academic_class', 'subject', 'target_department'],
                condition=models.Q(target_department__isnull=False, target_course__isnull=True),
                name='unique_teacher_class_subject_target'
            ),
            models.UniqueConstraint(
                fields=['teacher', 'academic_class', 'subject', 'target_department', 'target_course'],
                condition=models.Q(target_department__isnull=False, target_course__isnull=False),
                name='unique_teacher_class_subject_target_course'
            ),
        ]
        indexes = [
            models.Index(fields=['teacher', 'is_active', 'approval_status'], name='ta_tchr_act_st_idx'),
            models.Index(fields=['academic_class', 'is_active'], name='ta_cls_act_idx'),
            models.Index(fields=['target_department', 'is_active', 'approval_status'], name='ta_tdept_act_st_idx'),
        ]

    def clean(self):
        super().clean()
        if self.course_basket_item_id:
            item = self.course_basket_item
            if self.subject_id and item.subject_id != self.subject_id:
                raise ValidationError({
                    'course_basket_item': 'Basket item subject must match the assigned subject.'
                })
            if self.academic_class_id and item.course_basket.academic_class_id != self.academic_class_id:
                raise ValidationError({
                    'course_basket_item': 'Basket item cohort must match the assigned academic class.'
                })

    def save(self, *args, **kwargs):
        if self.course_basket_item_id:
            self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.teacher.user.username} -> {self.subject.code} ({self.academic_class})"


class SubjectNote(models.Model):
    academic_class = models.ForeignKey(
        'academics.AcademicClass',
        on_delete=models.CASCADE,
        related_name='subject_notes'
    )
    subject = models.ForeignKey(
        'academics.Subject',
        on_delete=models.CASCADE,
        related_name='notes'
    )
    uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='uploaded_notes'
    )
    title = models.CharField(max_length=200)
    module = models.CharField(max_length=100, blank=True, default='')
    semester_number = models.PositiveSmallIntegerField(null=True, blank=True)
    category = models.CharField(max_length=60, blank=True, default='Lecture Notes')
    reference_type = models.CharField(max_length=60, blank=True, default='Reference Book')
    file_type = models.CharField(max_length=20, blank=True, default='')
    file_size = models.BigIntegerField(default=0)
    description = models.TextField(blank=True, default='')
    file = models.FileField(upload_to='subject_notes/%Y/%m/', null=True, blank=True)
    file_url = models.URLField(max_length=500, blank=True, null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f"{self.subject.code} - {self.title} ({self.module})"


class ClassTeacherAssignment(models.Model):
    academic_class = models.OneToOneField(
        AcademicClass,
        on_delete=models.CASCADE,
        related_name='class_teacher_mapping'
    )
    faculty = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='class_teacher_assignments',
        limit_choices_to=models.Q(role__in=['TEACHER', 'HOD'])
    )
    approval_status = models.CharField(
        max_length=20,
        choices=[
            ('APPROVED', 'Approved'),
            ('PENDING', 'Pending Approval'),
            ('REJECTED', 'Rejected'),
        ],
        default='APPROVED',
        help_text="Approval status when assigning class teachers across streams or counterpart departments"
    )
    source_department = models.ForeignKey(
        Department,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='outgoing_class_teacher_requests'
    )
    source_stream = models.CharField(max_length=40, blank=True, default='')
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='approved_class_teacher_assignments'
    )
    approval_date = models.DateTimeField(null=True, blank=True)
    assigned_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'faculty_class_teacher_assignment'
        verbose_name = 'Class Teacher Assignment'
        verbose_name_plural = 'Class Teacher Assignments'

    def __str__(self):
        return f"{self.academic_class} - {self.faculty.get_full_name() or self.faculty.username}"


class LeaveQuotaPolicy(models.Model):
    department = models.ForeignKey(
        Department,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name='leave_quota_policies',
    )
    leave_type = models.CharField(max_length=20, choices=LeaveTypeChoices.choices)
    monthly_quota = models.PositiveIntegerField(null=True, blank=True)
    annual_quota = models.PositiveIntegerField(null=True, blank=True)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'faculty_leave_quota_policy'
        constraints = [
            models.UniqueConstraint(
                fields=['department', 'leave_type'],
                name='unique_dept_leave_type_policy'
            )
        ]

    def __str__(self):
        dept_code = self.department.code if self.department else 'GLOBAL'
        return f"{self.get_leave_type_display()} ({dept_code})"


class FacultyLeaveRequest(models.Model):
    requester = models.ForeignKey(
        TeacherProfile,
        on_delete=models.CASCADE,
        related_name='leave_requests',
    )
    academic_level = models.CharField(
        max_length=5,
        choices=AcademicLevel.choices,
        default=AcademicLevel.UG,
        db_index=True,
    )
    from_date = models.DateField()
    to_date = models.DateField()
    days = models.DecimalField(max_digits=5, decimal_places=1, default=Decimal("1.0"))
    duration_type = models.CharField(
        max_length=15,
        choices=LeaveDurationChoices.choices,
        default=LeaveDurationChoices.FULL_DAY,
    )
    half_day_session = models.CharField(
        max_length=20,
        choices=HalfDaySessionChoices.choices,
        blank=True,
        default="",
    )
    start_time = models.TimeField(null=True, blank=True)
    end_time = models.TimeField(null=True, blank=True)
    leave_type = models.CharField(max_length=20, choices=LeaveTypeChoices.choices)
    reason = models.TextField()

    hod_status = models.CharField(
        max_length=15,
        choices=ApprovalStatusChoices.choices,
        default=ApprovalStatusChoices.PENDING,
        db_index=True,
    )
    hod_reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='hod_reviewed_faculty_leaves',
    )
    hod_reviewed_at = models.DateTimeField(null=True, blank=True)

    principal_status = models.CharField(
        max_length=15,
        choices=ApprovalStatusChoices.choices,
        default=ApprovalStatusChoices.PENDING,
        db_index=True,
    )
    principal_reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='principal_reviewed_faculty_leaves',
    )
    principal_reviewed_at = models.DateTimeField(null=True, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'faculty_leave_request'
        ordering = ['-created_at']
        constraints = [
            models.CheckConstraint(
                condition=models.Q(academic_level__in=['UG', 'PG']),
                name='check_flr_academic_level'
            ),
        ]
        indexes = [
            models.Index(fields=['academic_level', 'hod_status', 'principal_status', '-created_at'], name='flr_lvl_st_idx'),
        ]

    def clean(self):
        super().clean()
        if self.from_date and self.to_date and self.to_date < self.from_date:
            raise ValidationError({'to_date': 'To date cannot be earlier than From date.'})
        if self.days is not None and Decimal(str(self.days)) < Decimal('0.5'):
            raise ValidationError({'days': 'Leave duration must be at least 0.5 day.'})
        if self.duration_type == LeaveDurationChoices.HALF_DAY:
            if self.from_date and self.to_date and self.from_date != self.to_date:
                raise ValidationError({'to_date': 'Half-day leave must be on a single date.'})
            if self.start_time and self.end_time and self.end_time <= self.start_time:
                raise ValidationError({'end_time': 'End time must be after start time.'})

    def save(self, *args, **kwargs):
        if self._state.adding and self.requester_id and self.academic_level == AcademicLevel.UG:
            req_lvl = getattr(self.requester, 'academic_level', None) or (
                self.requester.department.academic_level if getattr(self.requester, 'department', None) else AcademicLevel.UG
            )
            if req_lvl == AcademicLevel.PG:
                self.academic_level = AcademicLevel.PG
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.requester} · {self.get_leave_type_display()} ({self.from_date} to {self.to_date})"


class FacultyLeaveSubstitution(models.Model):
    class SubstitutionStatusChoices(models.TextChoices):
        ACTIVE = 'ACTIVE', 'Active'
        DRAFT = 'DRAFT', 'Draft (Pending Target HOD)'
        REJECTED = 'REJECTED', 'Rejected'

    leave_request = models.ForeignKey(
        FacultyLeaveRequest,
        on_delete=models.CASCADE,
        related_name='substitutions',
    )
    date = models.DateField()
    period = models.PositiveIntegerField()
    slot_key = models.CharField(max_length=120)
    subject_name = models.CharField(max_length=200, blank=True, default='')
    class_name = models.CharField(max_length=200, blank=True, default='')

    substitute_teacher = models.ForeignKey(
        TeacherProfile,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='assigned_leave_substitutions',
    )
    is_cross_department = models.BooleanField(default=False)
    target_department = models.ForeignKey(
        Department,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='incoming_leave_substitutions',
    )
    substitution_status = models.CharField(
        max_length=20,
        choices=SubstitutionStatusChoices.choices,
        default=SubstitutionStatusChoices.ACTIVE,
        db_index=True,
    )
    target_hod_status = models.CharField(
        max_length=20,
        blank=True,
        default='',
        db_index=True,
    )
    target_hod_reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='reviewed_cross_dept_substitutions',
    )
    target_hod_reviewed_at = models.DateTimeField(null=True, blank=True)
    timetable_synced = models.BooleanField(default=False)
    notified_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = 'faculty_leave_substitution'
        constraints = [
            models.UniqueConstraint(
                fields=['leave_request', 'date', 'period'],
                name='unique_leave_request_date_period'
            )
        ]

    def clean(self):
        super().clean()
        if self.substitute_teacher_id and self.leave_request_id:
            if self.substitute_teacher_id == self.leave_request.requester_id:
                raise ValidationError({
                    'substitute_teacher': 'Requester cannot be assigned as their own substitute.'
                })

    def save(self, *args, **kwargs):
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.leave_request_id} · {self.date} P{self.period}"