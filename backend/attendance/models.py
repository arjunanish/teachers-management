from django.db import models
from django.conf import settings
from django.core.validators import MinValueValidator, MaxValueValidator
from django.core.exceptions import ValidationError
from faculty.models import TeacherAssignment
from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment

class AttendanceSession(models.Model):
    class SessionType(models.TextChoices):
        SUBJECT_LECTURE = 'SUBJECT_LECTURE', 'Subject Lecture'
        CLASS_DAILY = 'CLASS_DAILY', 'Class Daily'

    academic_class = models.ForeignKey(
        'academics.AcademicClass',
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name='attendance_sessions'
    )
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
        null=True,
        blank=True,
        related_name='attendance_sessions'
    )
    marked_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='marked_attendance_sessions'
    )
    session_date = models.DateField()
    period_number = models.PositiveSmallIntegerField(
        validators=[MinValueValidator(1), MaxValueValidator(10)],
        null=True,
        blank=True,
        help_text="Class period slot (1 through 10)"
    )
    session_type = models.CharField(
        max_length=20,
        choices=SessionType.choices,
        default=SessionType.SUBJECT_LECTURE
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
                condition=models.Q(assignment__isnull=False),
                name='unique_assignment_session_slot'
            ),
            models.UniqueConstraint(
                fields=['timetable_slot', 'session_date'],
                condition=models.Q(timetable_slot__isnull=False),
                name='unique_timetable_slot_session_date'
            ),
            models.UniqueConstraint(
                fields=['academic_class', 'session_date', 'session_type'],
                condition=models.Q(session_type='CLASS_DAILY', academic_class__isnull=False),
                name='unique_class_daily_session'
            ),
        ]

    def save(self, *args, **kwargs):
        if not self.academic_class and self.assignment:
            self.academic_class = self.assignment.academic_class
        super().save(*args, **kwargs)

    def __str__(self):
        cls_name = self.academic_class or (self.assignment.academic_class if self.assignment else "Class")
        sub_code = self.assignment.subject.code if (self.assignment and self.assignment.subject) else self.get_session_type_display()
        period = f"Period {self.period_number}" if self.period_number else "Daily Roll"
        return f"{self.session_date} | {period} | {cls_name} ({sub_code})"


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
    late_time = models.TimeField(
        null=True,
        blank=True,
        help_text="Time of arrival if student arrived late"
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
            target_class = self.session.academic_class or (self.session.assignment.academic_class if self.session.assignment else None)
            basket_item = self.session.assignment.course_basket_item if self.session.assignment else None
            student_class = self.enrollment.academic_class
            if not basket_item and target_class and target_class != student_class:
                raise ValidationError({
                    'enrollment': f"Student enrolled in '{student_class}', cannot mark in session for '{target_class}'."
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