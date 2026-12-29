import uuid
from django.db import models
from django.conf import settings
from django.core.exceptions import ValidationError
from django.utils import timezone
from academics.models import Department, AcademicClass, Course


class StudentMaster(models.Model):
    class AcademicStatus(models.TextChoices):
        PENDING = 'PENDING', 'Pending Verification'
        ACTIVE = 'ACTIVE', 'Active / Enrolled'
        SUSPENDED = 'SUSPENDED', 'Suspended'
        DISCONTINUED = 'DISCONTINUED', 'Discontinued'
        ALUMNI = 'ALUMNI', 'Graduated / Alumni'

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='student_profile',
        limit_choices_to={'role': 'STUDENT'}
    )
    admission_number = models.CharField(max_length=50, unique=True)
    register_number = models.CharField(max_length=50, unique=True)
    apaar_id = models.CharField(
        max_length=20,
        null=True,
        blank=True,
        unique=True,
        help_text="12-digit APAAR / Academic Bank of Credits ID used for exam marks & credit uploads"
    )
    department = models.ForeignKey(
        Department,
        on_delete=models.PROTECT,
        related_name='students'
    )
    course = models.ForeignKey(
        Course,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='students'
    )
    date_of_birth = models.DateField(null=True, blank=True)
    gender = models.CharField(
        max_length=10,
        choices=[('Male', 'Male'), ('Female', 'Female'), ('Other', 'Other')],
        default='Male',
        blank=True
    )
    blood_group = models.CharField(max_length=10, blank=True, default='')
    emergency_contact = models.CharField(max_length=15, blank=True)
    government_id = models.CharField(
        max_length=50,
        blank=True,
        default='',
        help_text="Aadhaar / National ID / Govt ID"
    )
    father_name = models.CharField(max_length=150, blank=True, default='')
    mother_name = models.CharField(max_length=150, blank=True, default='')
    guardian_relationship = models.CharField(max_length=50, blank=True, default='Parent / Guardian')
    guardian_email = models.EmailField(blank=True, default='')
    guardian_phone = models.CharField(max_length=20, blank=True, default='')
    address = models.TextField(blank=True, default='')
    photo = models.TextField(blank=True, default='', help_text="Base64 or URL of student photo")
    is_approved = models.BooleanField(default=False, db_index=True)
    academic_status = models.CharField(
        max_length=20,
        choices=AcademicStatus.choices,
        default=AcademicStatus.PENDING
    )
    admission_date = models.DateField(auto_now_add=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['admission_number']
        verbose_name = 'Student Master'
        verbose_name_plural = 'Students Master Records'
        indexes = [
            models.Index(fields=['department', 'is_approved', 'academic_status'], name='sm_dept_app_st_idx'),
        ]

    @property
    def latest_enrollment(self):
        return (
            self.enrollments.filter(status__in=['ENROLLED', 'ACTIVE'])
            .order_by('-academic_class__year_number', '-created_at')
            .first()
            or self.enrollments.order_by('-academic_class__year_number', '-created_at').first()
        )

    @property
    def academic_class(self):
        enr = self.latest_enrollment
        return enr.academic_class if enr else None

    @property
    def batch(self):
        ac = self.academic_class
        return ac.academic_year if ac else None

    @property
    def admission_batch(self):
        return self.batch

    @property
    def current_semester(self):
        ac = self.academic_class
        return ac.current_semester if ac else 1

    @property
    def class_teacher(self):
        ac = self.academic_class
        return ac.class_teacher if ac else None

    @property
    def age(self):
        if self.date_of_birth:
            today = timezone.now().date()
            return today.year - self.date_of_birth.year - (
                (today.month, today.day) < (self.date_of_birth.month, self.date_of_birth.day)
            )
        return None

    def __str__(self):
        return f"{self.register_number} - {self.user.get_full_name() or self.user.username}"


class StudentAcademicEnrollment(models.Model):
    class EnrollmentStatus(models.TextChoices):
        PENDING = 'PENDING', 'Pending Verification'
        ENROLLED = 'ENROLLED', 'Enrolled'
        PROMOTED = 'PROMOTED', 'Promoted'
        DETAINED = 'DETAINED', 'Detained / Repeating'
        WITHDRAWN = 'WITHDRAWN', 'Withdrawn'

    student = models.ForeignKey(
        StudentMaster,
        on_delete=models.PROTECT,
        related_name='enrollments'
    )
    academic_class = models.ForeignKey(
        AcademicClass,
        on_delete=models.PROTECT,
        related_name='student_roster'
    )
    roll_number = models.CharField(max_length=20)
    status = models.CharField(
        max_length=20,
        choices=EnrollmentStatus.choices,
        default=EnrollmentStatus.PENDING
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['academic_class', 'roll_number']
        verbose_name = 'Student Academic Enrollment'
        verbose_name_plural = 'Student Academic Enrollments'
        constraints = [
            models.UniqueConstraint(
                fields=['student', 'academic_class'],
                name='unique_student_class_enrollment'
            ),
            models.UniqueConstraint(
                fields=['academic_class', 'roll_number'],
                name='unique_roll_number_per_class'
            )
        ]
        indexes = [
            models.Index(fields=['academic_class', 'status', 'student'], name='sae_cls_st_stu_idx'),
            models.Index(fields=['student', 'status', '-created_at'], name='sae_stu_st_crt_idx'),
        ]

    def clean(self):
        super().clean()
        if self.roll_number:
            self.roll_number = self.roll_number.upper().strip()

    def save(self, *args, **kwargs):
        if self.roll_number:
            self.roll_number = self.roll_number.upper().strip()
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.roll_number} - {self.student.user.username} ({self.academic_class})"


class StudentSubjectEnrollment(models.Model):
    class Status(models.TextChoices):
        REGISTERED = 'REGISTERED', 'Registered'
        WITHDRAWN = 'WITHDRAWN', 'Withdrawn'

    student_academic_enrollment = models.ForeignKey(
        StudentAcademicEnrollment,
        on_delete=models.PROTECT,
        related_name='subject_registrations'
    )
    course_basket_item = models.ForeignKey(
        'academics.CourseBasketItem',
        on_delete=models.PROTECT,
        related_name='student_enrollments'
    )
    status = models.CharField(
        max_length=12,
        choices=Status.choices,
        default=Status.REGISTERED
    )
    registered_at = models.DateTimeField(default=timezone.now)
    dropped_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['course_basket_item__paper_type', 'course_basket_item__subject__code']
        constraints = [
            models.UniqueConstraint(
                fields=['student_academic_enrollment', 'course_basket_item'],
                name='unique_student_basket_item_registration'
            )
        ]
        indexes = [
            models.Index(
                fields=['course_basket_item', 'status', 'student_academic_enrollment'],
                name='sse_cbi_st_enr_idx',
            ),
            models.Index(fields=['student_academic_enrollment', 'status'], name='sse_enr_st_idx'),
        ]

    def clean(self):
        super().clean()
        if self.student_academic_enrollment_id and self.course_basket_item_id:
            paper_type = str(self.course_basket_item.paper_type).upper().strip()
            student_class = self.student_academic_enrollment.academic_class
            basket = self.course_basket_item.course_basket

            # Core & Elective must belong to student's own cohort
            if paper_type in ['CORE', 'ELECTIVE']:
                if (
                    student_class.id != basket.academic_class_id
                    and student_class.course.department_id != basket.academic_class.course.department_id
                ):
                    raise ValidationError(
                        {'course_basket_item': 'Core and Elective papers must belong to the student department cohort.'}
                    )

            # Permitted cross-departmental papers under FYUGP
            elif any(k in paper_type for k in ['MINOR', 'MDC', 'SEC', 'VAC', 'AEC', 'LANGUAGE', 'SECOND_LANG', 'LANG']):
                pass

    def save(self, *args, **kwargs):
        if self.status == self.Status.WITHDRAWN:
            self.dropped_at = self.dropped_at or timezone.now()
        else:
            self.dropped_at = None
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.student_academic_enrollment.student.register_number} - {self.course_basket_item.subject.code} ({self.status})"


class ParentProfile(models.Model):
    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='parent_profile',
        limit_choices_to={'role': 'PARENT'}
    )
    occupation = models.CharField(max_length=100, blank=True)
    alternate_phone = models.CharField(max_length=15, blank=True)
    address = models.TextField(blank=True, default='')
    email_notifications = models.BooleanField(default=True)
    attendance_alerts = models.BooleanField(default=True)
    event_reminders = models.BooleanField(default=True)
    password_updated_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"Parent: {self.user.get_full_name() or self.user.username}"


class ParentStudentLink(models.Model):
    class RelationshipType(models.TextChoices):
        FATHER = 'FATHER', 'Father'
        MOTHER = 'MOTHER', 'Mother'
        GUARDIAN = 'GUARDIAN', 'Legal Guardian'

    parent = models.ForeignKey(
        ParentProfile,
        on_delete=models.CASCADE,
        related_name='children_links'
    )
    student = models.ForeignKey(
        StudentMaster,
        on_delete=models.CASCADE,
        related_name='parent_links'
    )
    relationship_type = models.CharField(
        max_length=20,
        choices=RelationshipType.choices,
        default=RelationshipType.GUARDIAN
    )
    is_primary_contact = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = 'Parent Student Link'
        verbose_name_plural = 'Parent Student Links'
        constraints = [
            models.UniqueConstraint(
                fields=['parent', 'student'],
                name='unique_parent_student_relationship'
            )
        ]

    def __str__(self):
        return f"{self.parent.user.username} -> {self.student.admission_number} ({self.relationship_type})"


class StudentLeaveRequest(models.Model):
    class LeaveStatus(models.TextChoices):
        PENDING = 'PENDING', 'Pending'
        APPROVED = 'APPROVED', 'Approved'
        REJECTED = 'REJECTED', 'Rejected'

    enrollment = models.ForeignKey(
        StudentAcademicEnrollment,
        on_delete=models.CASCADE,
        related_name='leave_requests'
    )
    academic_level = models.CharField(
        max_length=5,
        choices=[('UG', 'Undergraduate'), ('PG', 'Postgraduate')],
        default='UG',
        db_index=True,
    )
    leave_type = models.CharField(max_length=50, default='Medical Leave')
    start_date = models.DateField(default=timezone.now)
    end_date = models.DateField(default=timezone.now)
    reason = models.TextField(default='Viral fever and doctor advised rest.')
    status = models.CharField(max_length=20, choices=LeaveStatus.choices, default=LeaveStatus.PENDING, db_index=True)
    reviewed_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True)
    review_remarks = models.TextField(blank=True, default='')
    reviewed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']
        constraints = [
            models.CheckConstraint(
                condition=models.Q(academic_level__in=['UG', 'PG']),
                name='check_slr_academic_level',
            ),
        ]
        indexes = [
            models.Index(fields=['academic_level', 'status', '-created_at'], name='slr_lvl_st_idx'),
        ]

    def save(self, *args, **kwargs):
        if self._state.adding and self.enrollment_id and self.academic_level == 'UG':
            ac = getattr(self.enrollment, 'academic_class', None)
            if ac and getattr(ac, 'academic_level', 'UG') == 'PG':
                self.academic_level = 'PG'
        super().save(*args, **kwargs)


class StudentFine(models.Model):
    class FineType(models.TextChoices):
        ID_REPLACEMENT = 'ID replacement', 'ID replacement'
        LATE_ARRIVAL = 'Late arrival', 'Late arrival'
        UNIFORM_VIOLATION = 'Uniform violation', 'Uniform violation'
        LIBRARY = 'Library', 'Library'
        LAB_DAMAGE = 'Lab damage', 'Lab damage'
        DISCIPLINARY = 'Disciplinary', 'Disciplinary'
        LATE_FEE = 'Late fee', 'Late fee'
        OTHER = 'Other', 'Other'

    class PaymentStatus(models.TextChoices):
        UNPAID = 'Unpaid', 'Unpaid'
        PAID = 'Paid', 'Paid'
        WAIVED = 'Waived', 'Waived'

    enrollment = models.ForeignKey(
        StudentAcademicEnrollment,
        on_delete=models.CASCADE,
        related_name='fines'
    )
    fine_type = models.CharField(max_length=50, default='Disciplinary')
    reason = models.TextField(blank=True, default='')
    amount = models.DecimalField(max_digits=10, decimal_places=2, default=100.00)
    date = models.DateField(default=timezone.now)
    status = models.CharField(
        max_length=20,
        choices=PaymentStatus.choices,
        default=PaymentStatus.UNPAID,
        db_index=True
    )
    receipt_number = models.CharField(max_length=50, blank=True, null=True)
    paid_at = models.DateTimeField(blank=True, null=True)
    issued_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='issued_fines'
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['status', '-date', '-created_at']

    def __str__(self):
        return f"{self.enrollment.student} - {self.fine_type} (₹{self.amount})"


class HistoricalSemesterMark(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    student = models.ForeignKey(
        StudentMaster,
        on_delete=models.CASCADE,
        related_name='historical_marks'
    )
    semester_number = models.PositiveSmallIntegerField(
        help_text="Historical semester number (e.g. 1 to 5)"
    )
    sgpa = models.DecimalField(max_digits=4, decimal_places=2, null=True, blank=True)
    total_marks = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    max_marks = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True, default=600.00)
    percentage = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True)
    credits_earned = models.DecimalField(max_digits=4, decimal_places=1, null=True, blank=True)
    result_status = models.CharField(
        max_length=20,
        choices=[('PASSED', 'Passed'), ('FAILED', 'Failed / Backlog'), ('WITHHELD', 'Withheld')],
        default='PASSED'
    )
    subject_marks = models.JSONField(
        default=list,
        blank=True,
        help_text="Subject breakdown: [{'code': '...', 'title': '...', 'marks': 85, 'max_marks': 100, 'grade': 'A+'}]"
    )
    remarks = models.TextField(blank=True, default='')
    entered_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='entered_historical_marks'
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['student', 'semester_number']
        constraints = [
            models.UniqueConstraint(
                fields=['student', 'semester_number'],
                name='unique_student_historical_semester'
            )
        ]

    def __str__(self):
        return f"{self.student.admission_number} - Semester {self.semester_number} (SGPA: {self.sgpa})"


class ParentFacultyConversation(models.Model):
    """
    Direct conversation thread between a linked parent and an assigned faculty member
    (Class Teacher, Subject Teacher, or HOD) strictly scoped to a single student.
    """
    class FacultyRole(models.TextChoices):
        CLASS_TEACHER = 'CLASS_TEACHER', 'Class Teacher'
        SUBJECT_TEACHER = 'SUBJECT_TEACHER', 'Subject Teacher'
        HOD = 'HOD', 'Head of Department'

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    parent = models.ForeignKey(
        ParentProfile,
        on_delete=models.CASCADE,
        related_name='conversations'
    )
    student = models.ForeignKey(
        StudentMaster,
        on_delete=models.CASCADE,
        related_name='parent_conversations'
    )
    faculty_user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='parent_conversations'
    )
    faculty_role = models.CharField(
        max_length=20,
        choices=FacultyRole.choices,
        default=FacultyRole.SUBJECT_TEACHER
    )
    subject = models.ForeignKey(
        'academics.Subject',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='parent_conversations'
    )
    semester_number = models.PositiveSmallIntegerField(null=True, blank=True)
    last_message_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-last_message_at', '-updated_at']
        constraints = [
            models.UniqueConstraint(
                fields=['parent', 'student', 'faculty_user'],
                name='unique_parent_student_faculty_thread'
            )
        ]

    def __str__(self):
        return f"{self.parent.user.username} <-> {self.faculty_user.username} ({self.student.admission_number})"


class ParentFacultyMessage(models.Model):
    """Individual message persisted in PostgreSQL within a ParentFacultyConversation."""
    class SenderType(models.TextChoices):
        PARENT = 'PARENT', 'Parent'
        FACULTY = 'FACULTY', 'Faculty / HOD'

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    conversation = models.ForeignKey(
        ParentFacultyConversation,
        on_delete=models.CASCADE,
        related_name='messages'
    )
    sender_user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='sent_parent_faculty_messages'
    )
    sender_type = models.CharField(max_length=15, choices=SenderType.choices)
    body = models.TextField(blank=True, default='')
    attachment = models.FileField(upload_to='parent_messages/%Y/%m/', null=True, blank=True)
    attachment_name = models.CharField(max_length=255, blank=True, default='')
    is_read_by_parent = models.BooleanField(default=False)
    is_read_by_faculty = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['created_at', 'id']

    def __str__(self):
        return f"[{self.sender_type}] {self.sender_user.username}: {self.body[:40]}"


class ParentReportDownloadLog(models.Model):
    """Tracks real parent PDF report downloads for the Reports & Downloads recent history."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    parent = models.ForeignKey(
        ParentProfile,
        on_delete=models.CASCADE,
        related_name='report_downloads'
    )
    student = models.ForeignKey(
        StudentMaster,
        on_delete=models.CASCADE,
        related_name='parent_report_downloads'
    )
    report_type = models.CharField(max_length=50)
    document_name = models.CharField(max_length=200)
    academic_year = models.CharField(max_length=50, blank=True, default='')
    semester_number = models.PositiveSmallIntegerField(null=True, blank=True)
    file_size_bytes = models.PositiveIntegerField(default=0)
    status = models.CharField(max_length=30, default='Completed')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f"{self.document_name} ({self.student.admission_number})"
