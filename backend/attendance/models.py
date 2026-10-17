from django.db import models
from django.core.validators import MinValueValidator, MaxValueValidator
from django.core.exceptions import ValidationError
from faculty.models import TeacherAssignment
from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment

class AttendanceSession(models.Model):
    timetable_slot = models.ForeignKey(
        'timetable.TimetableSlot',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='attendance_sessions'
    )
    assignment = models.ForeignKey(
        TeacherAssignment,
        on_delete=models.PROTECT,
        related_name='attendance_sessions'
    )
    session_date = models.DateField()
    period_number = models.PositiveSmallIntegerField(
        validators=[MinValueValidator(1), MaxValueValidator(10)],
        help_text="Class period slot (1 through 10)"
    )
    is_locked = models.BooleanField(
        default=False,
        help_text="Locked sessions cannot have records altered by teachers"
    )
    remarks = models.CharField(max_length=255, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-session_date', 'period_number']
        verbose_name = 'Attendance Session'
        verbose_name_plural = 'Attendance Sessions'
        constraints = [
            models.UniqueConstraint(
                fields=['assignment', 'session_date', 'period_number'],
                name='unique_assignment_session_slot'
            ),
            models.UniqueConstraint(
                fields=['timetable_slot', 'session_date'],
                condition=models.Q(timetable_slot__isnull=False),
                name='unique_timetable_slot_session_date'
            ),
        ]

    def __str__(self):
        return f"{self.session_date} | Period {self.period_number} | {self.assignment.academic_class} ({self.assignment.subject.code})"


class AttendanceRecord(models.Model):
    class Status(models.TextChoices):
        PRESENT = 'PRESENT', 'Present'
        ABSENT = 'ABSENT', 'Absent'
        LATE = 'LATE', 'Late'
        EXCUSED = 'EXCUSED', 'Excused / On Duty'

    session = models.ForeignKey(
        AttendanceSession,
        on_delete=models.CASCADE,
        related_name='records'
    )
    enrollment = models.ForeignKey(
        StudentAcademicEnrollment,
        on_delete=models.PROTECT,
        related_name='attendance_records'
    )
    status = models.CharField(
        max_length=15,
        choices=Status.choices,
        default=Status.PRESENT
    )
    remarks = models.CharField(max_length=150, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['enrollment__roll_number']
        verbose_name = 'Attendance Record'
        verbose_name_plural = 'Attendance Records'
        constraints = [
            models.UniqueConstraint(
                fields=['session', 'enrollment'],
                name='unique_student_session_record'
            )
        ]

    def clean(self):
        super().clean()
        if self.session and self.enrollment:
            basket_item = self.session.assignment.course_basket_item
            session_class = self.session.assignment.academic_class
            student_class = self.enrollment.academic_class
            if not basket_item and session_class != student_class:
                raise ValidationError({
                    'enrollment': f"Student enrolled in '{student_class}', cannot mark in session for '{session_class}'."
                })
            if basket_item and not StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment=self.enrollment,
                course_basket_item=basket_item,
                status=StudentSubjectEnrollment.Status.REGISTERED
            ).exists():
                raise ValidationError({
                    'enrollment': 'Student is not registered for this basket paper.'
                })

    def save(self, *args, **kwargs):
        if self.session.is_locked:
            raise ValidationError("This attendance session is locked and cannot be modified.")
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.enrollment.roll_number} - {self.status}"