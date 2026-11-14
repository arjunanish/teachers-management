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
    emergency_contact = models.CharField(max_length=15, blank=True)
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