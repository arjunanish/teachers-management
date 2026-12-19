from decimal import Decimal
from django.db import models
from django.core.validators import MinValueValidator
from django.core.exceptions import ValidationError
from faculty.models import TeacherAssignment
from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment

class Assessment(models.Model):
    class AssessmentType(models.TextChoices):
        INTERNAL = 'INTERNAL', 'Internal Assessment'
        CLASS_TEST = 'CLASS_TEST', 'Class Test'
        ASSIGNMENT = 'ASSIGNMENT', 'Assignment'
        PRACTICAL = 'PRACTICAL', 'Practical Lab'
        MIDTERM = 'MIDTERM', 'Mid-Term Exam'
        SEMINAR = 'SEMINAR', 'Seminar'

    class Status(models.TextChoices):
        DRAFT = 'DRAFT', 'Draft'
        SUBMITTED = 'SUBMITTED', 'Submitted to HOD'
        LOCKED = 'LOCKED', 'Finalized & Locked'

    assignment = models.ForeignKey(
        TeacherAssignment,
        on_delete=models.PROTECT,
        related_name='assessments'
    )
    title = models.CharField(max_length=100, help_text="e.g., Internal Assessment 1")
    assessment_type = models.CharField(
        max_length=20,
        choices=AssessmentType.choices,
        default=AssessmentType.INTERNAL
    )
    max_marks = models.DecimalField(
        max_digits=5,
        decimal_places=2,
        validators=[MinValueValidator(Decimal('0.01'))]
    )
    pass_marks = models.DecimalField(
        max_digits=5,
        decimal_places=2,
        validators=[MinValueValidator(Decimal('0.00'))]
    )
    assessment_date = models.DateField()
    status = models.CharField(
        max_length=15,
        choices=Status.choices,
        default=Status.DRAFT
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-assessment_date', 'title']
        verbose_name = 'Assessment'
        verbose_name_plural = 'Assessments'
        constraints = [
            models.UniqueConstraint(
                fields=['assignment', 'title'],
                name='unique_assessment_title_per_assignment'
            ),
            models.CheckConstraint(
                condition=models.Q(max_marks__gt=0),
                name='check_assessment_max_marks_positive'
            ),
            models.CheckConstraint(
                condition=models.Q(pass_marks__lte=models.F('max_marks')),
                name='check_assessment_pass_marks_valid'
            )
        ]
        indexes = [
            models.Index(fields=['assignment', 'assessment_type', '-updated_at'], name='asm_asg_type_upd_idx'),
        ]

    def clean(self):
        super().clean()
        if self.max_marks and self.pass_marks:
            if self.pass_marks > self.max_marks:
                raise ValidationError({'pass_marks': 'Pass marks cannot exceed maximum marks.'})

    def save(self, *args, **kwargs):
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.title} - {self.assignment.subject.code} ({self.get_status_display()})"


class StudentMark(models.Model):
    assessment = models.ForeignKey(
        Assessment,
        on_delete=models.CASCADE,
        related_name='marks'
    )
    enrollment = models.ForeignKey(
        StudentAcademicEnrollment,
        on_delete=models.PROTECT,
        related_name='marks'
    )
    marks_obtained = models.DecimalField(
        max_digits=5,
        decimal_places=2,
        null=True,
        blank=True,
        validators=[MinValueValidator(Decimal('0.00'))]
    )
    is_absent = models.BooleanField(default=False)
    remarks = models.CharField(max_length=200, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['enrollment__roll_number']
        verbose_name = 'Student Mark'
        verbose_name_plural = 'Student Marks'
        constraints = [
            models.UniqueConstraint(
                fields=['assessment', 'enrollment'],
                name='unique_mark_per_student_assessment'
            )
        ]
        indexes = [
            models.Index(fields=['enrollment', 'assessment'], name='smk_enr_asm_idx'),
        ]

    def clean(self):
        super().clean()
        if self.assessment and self.enrollment:
            # 1. Roster verification: Allow same-section enrollments and legitimately
            # registered cross-department / shared-subject enrollments resolved by the
            # shared assignment target queryset.
            assignment = self.assessment.assignment
            assessment_class = assignment.academic_class
            student_class = self.enrollment.academic_class
            basket_item = assignment.course_basket_item

            valid_reg_statuses = [
                StudentSubjectEnrollment.Status.REGISTERED,
                'ENROLLED',
                'APPROVED',
            ]

            if assessment_class != student_class:
                from common.utils import get_assignment_target_students_queryset
                if not get_assignment_target_students_queryset(assignment).filter(pk=self.enrollment_id).exists():
                    raise ValidationError({
                        'enrollment': (
                            f"Student section '{student_class}' does not match assessment section "
                            f"'{assessment_class}'."
                        )
                    })
            elif basket_item:
                reg_qs = StudentSubjectEnrollment.objects.filter(
                    student_academic_enrollment=self.enrollment,
                    status__in=valid_reg_statuses,
                )
                is_registered = reg_qs.filter(course_basket_item=basket_item).exists()
                if not is_registered and assignment.subject_id:
                    cross_cohort_keywords = ('MINOR', 'MDC', 'MULTI', 'SECOND_LANG', 'LANGUAGE', 'AEC')
                    paper_type = str(getattr(basket_item, 'paper_type', '') or '').upper().strip()
                    is_shared_or_cross = bool(
                        getattr(assignment, 'target_department_id', None)
                        or getattr(assignment, 'is_sharing', False)
                        or getattr(basket_item, 'is_common_subject', False)
                        or any(k in paper_type for k in cross_cohort_keywords)
                    )
                    if is_shared_or_cross:
                        is_registered = reg_qs.filter(
                            course_basket_item__subject_id=assignment.subject_id
                        ).exists()
                if not is_registered:
                    raise ValidationError({
                        'enrollment': 'Student is not registered for this basket paper.'
                    })

            # 2. Absence vs Marks Logic
            if self.is_absent:
                self.marks_obtained = Decimal('0.00')
            elif self.marks_obtained is None:
                raise ValidationError({'marks_obtained': 'Marks must be specified if the student is not absent.'})

            # 3. Maximum Marks Boundary Check
            if self.marks_obtained is not None and self.marks_obtained > self.assessment.max_marks:
                raise ValidationError({
                    'marks_obtained': f"Marks obtained ({self.marks_obtained}) cannot exceed maximum marks ({self.assessment.max_marks})."
                })

    def save(self, *args, **kwargs):
        # Prevent any edit if the parent assessment is finalized and locked
        if self.assessment.status == Assessment.Status.LOCKED:
            raise ValidationError("This assessment is locked. Marks cannot be modified.")
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        status_repr = "ABSENT" if self.is_absent else f"{self.marks_obtained}/{self.assessment.max_marks}"
        return f"{self.enrollment.roll_number} - {status_repr}"


class CourseCreditConfig(models.Model):
    """
    Stores the FYUGP credit split and configured maximum marks per TeacherAssignment.
    """
    class Status(models.TextChoices):
        DRAFT = 'DRAFT', 'Draft'
        SUBMITTED = 'SUBMITTED', 'Submitted'
        LOCKED = 'LOCKED', 'Locked'

    assignment = models.OneToOneField(
        TeacherAssignment,
        on_delete=models.CASCADE,
        related_name='fyugp_mark_config'
    )
    total_credits = models.PositiveSmallIntegerField(default=4)
    theory_credits = models.PositiveSmallIntegerField(default=4)
    practical_credits = models.PositiveSmallIntegerField(default=0)

    # CCA Maximum Marks (Teacher-adjustable, auto-filled from FYUGP credit split)
    cca_theory_fa_max = models.DecimalField(max_digits=6, decimal_places=2, default=Decimal('12.00'))
    cca_theory_sa_max = models.DecimalField(max_digits=6, decimal_places=2, default=Decimal('12.00'))
    cca_practical_fa_max = models.DecimalField(max_digits=6, decimal_places=2, default=Decimal('0.00'))
    cca_practical_sa_max = models.DecimalField(max_digits=6, decimal_places=2, default=Decimal('0.00'))

    # ESE Maximum Marks (Teacher-adjustable, auto-filled from FYUGP credit split)
    ese_theory_max = models.DecimalField(max_digits=6, decimal_places=2, default=Decimal('56.00'))
    ese_practical_program_max = models.DecimalField(max_digits=6, decimal_places=2, default=Decimal('0.00'))
    ese_practical_output_max = models.DecimalField(max_digits=6, decimal_places=2, default=Decimal('0.00'))
    ese_practical_viva_max = models.DecimalField(max_digits=6, decimal_places=2, default=Decimal('0.00'))
    ese_practical_record_max = models.DecimalField(max_digits=6, decimal_places=2, default=Decimal('0.00'))
    ese_practical_max = models.DecimalField(max_digits=6, decimal_places=2, default=Decimal('0.00'))

    cca_status = models.CharField(max_length=15, choices=Status.choices, default=Status.DRAFT)
    ese_theory_status = models.CharField(max_length=15, choices=Status.choices, default=Status.DRAFT)
    ese_practical_status = models.CharField(max_length=15, choices=Status.choices, default=Status.DRAFT)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = 'FYUGP Course Credit Config'
        verbose_name_plural = 'FYUGP Course Credit Configs'

    def clean(self):
        super().clean()
        if (self.theory_credits or 0) + (self.practical_credits or 0) != (self.total_credits or 0):
            raise ValidationError(
                'Theory credits plus practical credits must equal total credits.'
            )

    def save(self, *args, **kwargs):
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return (
            f"{self.assignment.subject.code} ({self.assignment.academic_class}) - "
            f"{self.total_credits} Cr (T:{self.theory_credits} + P:{self.practical_credits})"
        )


class FYUGPMarkRecord(models.Model):
    """
    Stores real FYUGP CCA (Theory FA/SA, Practical FA/SA) and ESE (Theory & Practical) marks
    for a student enrollment under a specific TeacherAssignment.
    """
    class Status(models.TextChoices):
        DRAFT = 'DRAFT', 'Draft'
        SUBMITTED = 'SUBMITTED', 'Submitted'
        LOCKED = 'LOCKED', 'Locked'

    assignment = models.ForeignKey(
        TeacherAssignment,
        on_delete=models.CASCADE,
        related_name='fyugp_marks'
    )
    enrollment = models.ForeignKey(
        StudentAcademicEnrollment,
        on_delete=models.PROTECT,
        related_name='fyugp_marks'
    )

    # CCA Components
    cca_theory_fa = models.DecimalField(
        max_digits=6, decimal_places=2, null=True, blank=True,
        validators=[MinValueValidator(Decimal('0.00'))]
    )
    cca_theory_sa = models.DecimalField(
        max_digits=6, decimal_places=2, null=True, blank=True,
        validators=[MinValueValidator(Decimal('0.00'))]
    )
    cca_practical_fa = models.DecimalField(
        max_digits=6, decimal_places=2, null=True, blank=True,
        validators=[MinValueValidator(Decimal('0.00'))]
    )
    cca_practical_sa = models.DecimalField(
        max_digits=6, decimal_places=2, null=True, blank=True,
        validators=[MinValueValidator(Decimal('0.00'))]
    )
    cca_status = models.CharField(max_length=15, choices=Status.choices, default=Status.DRAFT)

    # ESE Theory Component
    ese_theory = models.DecimalField(
        max_digits=6, decimal_places=2, null=True, blank=True,
        validators=[MinValueValidator(Decimal('0.00'))]
    )
    ese_theory_absent = models.BooleanField(default=False)
    ese_theory_status = models.CharField(max_length=15, choices=Status.choices, default=Status.DRAFT)

    # ESE Practical Components
    ese_practical_program = models.DecimalField(
        max_digits=6, decimal_places=2, null=True, blank=True,
        validators=[MinValueValidator(Decimal('0.00'))]
    )
    ese_practical_output = models.DecimalField(
        max_digits=6, decimal_places=2, null=True, blank=True,
        validators=[MinValueValidator(Decimal('0.00'))]
    )
    ese_practical_viva = models.DecimalField(
        max_digits=6, decimal_places=2, null=True, blank=True,
        validators=[MinValueValidator(Decimal('0.00'))]
    )
    ese_practical_record = models.DecimalField(
        max_digits=6, decimal_places=2, null=True, blank=True,
        validators=[MinValueValidator(Decimal('0.00'))]
    )
    ese_practical_total = models.DecimalField(
        max_digits=6, decimal_places=2, null=True, blank=True,
        validators=[MinValueValidator(Decimal('0.00'))]
    )
    ese_practical_absent = models.BooleanField(default=False)
    ese_practical_status = models.CharField(max_length=15, choices=Status.choices, default=Status.DRAFT)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['enrollment__roll_number']
        verbose_name = 'FYUGP Mark Record'
        verbose_name_plural = 'FYUGP Mark Records'
        constraints = [
            models.UniqueConstraint(
                fields=['assignment', 'enrollment'],
                name='unique_fyugp_mark_per_assignment_enrollment'
            )
        ]
        indexes = [
            models.Index(fields=['enrollment', 'assignment'], name='fyg_enr_asg_idx'),
        ]

    def __str__(self):
        return f"{self.enrollment.roll_number} - {self.assignment.subject.code}"