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
    substitute_teacher = models.ForeignKey(
        'faculty.TeacherProfile',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='substituted_attendance_sessions'
    )
    leave_substitution = models.ForeignKey(
        'faculty.FacultyLeaveSubstitution',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='attendance_sessions'
    )
    unlocked_at = models.DateTimeField(
        null=True,
        blank=True,
        help_text="Timestamp when an authorized HOD/Admin unlocked this session for editing"
    )
    unlocked_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='unlocked_attendance_sessions'
    )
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
        indexes = [
            models.Index(fields=['academic_class', 'session_date', 'session_type'], name='ats_cls_dt_type_idx'),
            models.Index(fields=['assignment', 'session_date'], name='ats_asg_dt_idx'),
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
        indexes = [
            models.Index(fields=['session', 'status'], name='atr_sess_st_idx'),
            models.Index(fields=['enrollment', 'status'], name='atr_enr_st_idx'),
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


class DigitalLogBookEntry(models.Model):
    attendance_session = models.OneToOneField(
        AttendanceSession,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name='log_entry'
    )
    academic_class = models.ForeignKey(
        'academics.AcademicClass',
        on_delete=models.CASCADE,
        related_name='logbook_entries'
    )
    subject = models.ForeignKey(
        'academics.Subject',
        on_delete=models.CASCADE,
        related_name='logbook_entries'
    )
    assignment = models.ForeignKey(
        TeacherAssignment,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='logbook_entries'
    )
    timetable_slot = models.ForeignKey(
        'timetable.TimetableSlot',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='logbook_entries'
    )
    faculty = models.ForeignKey(
        'faculty.TeacherProfile',
        on_delete=models.CASCADE,
        related_name='logbook_entries'
    )
    absent_faculty = models.ForeignKey(
        'faculty.TeacherProfile',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='substituted_out_logbook_entries'
    )
    is_substitution = models.BooleanField(default=False)
    log_date = models.DateField()
    period_number = models.PositiveSmallIntegerField(
        validators=[MinValueValidator(1), MaxValueValidator(10)]
    )
    period_timing = models.CharField(max_length=50, blank=True, default='')
    semester_number = models.PositiveSmallIntegerField(null=True, blank=True)
    year_number = models.PositiveSmallIntegerField(null=True, blank=True)
    topics_taught = models.TextField(blank=True, default='')
    remarks = models.CharField(max_length=255, blank=True, default='')
    logged_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-log_date', '-period_number', '-id']
        verbose_name = 'Digital Log Book Entry'
        verbose_name_plural = 'Digital Log Book Entries'
        constraints = [
            models.UniqueConstraint(
                fields=['attendance_session'],
                condition=models.Q(attendance_session__isnull=False),
                name='unique_log_entry_per_attendance_session'
            ),
        ]

    def __str__(self):
        return f"Log #{self.id} | {self.log_date} P{self.period_number} | {self.subject.code if self.subject else ''}"


class MovementRequest(models.Model):
    class Status(models.TextChoices):
        PENDING = 'PENDING', 'Pending'
        APPROVED = 'APPROVED', 'Approved'
        REJECTED = 'REJECTED', 'Rejected'

    student = models.ForeignKey(
        'students.StudentMaster',
        on_delete=models.CASCADE,
        related_name='movement_requests'
    )
    enrollment = models.ForeignKey(
        StudentAcademicEnrollment,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='movement_requests'
    )
    department = models.ForeignKey(
        'academics.Department',
        on_delete=models.PROTECT,
        related_name='movement_requests'
    )
    academic_class = models.ForeignKey(
        'academics.AcademicClass',
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name='movement_requests'
    )
    academic_level = models.CharField(
        max_length=5,
        choices=[('UG', 'Undergraduate'), ('PG', 'Postgraduate')],
        default='UG',
        db_index=True,
    )
    semester_number = models.PositiveSmallIntegerField(null=True, blank=True)
    movement_date = models.DateField()
    exit_time = models.TimeField()
    return_time_or_session = models.CharField(
        max_length=80,
        help_text="Expected return time (e.g., 02:30 PM) or session (e.g., Half-day (AN), Half-day (FN))"
    )
    reason = models.TextField()
    status = models.CharField(
        max_length=15,
        choices=Status.choices,
        default=Status.PENDING
    )
    allow_department_fallback = models.BooleanField(
        default=False,
        help_text="Allows own-department faculty to approve/reject alongside Class Teacher and HOD"
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name='created_movement_requests'
    )
    created_by_role = models.CharField(max_length=30, blank=True, default='')
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='reviewed_movement_requests'
    )
    approved_by_role = models.CharField(max_length=40, blank=True, default='')
    approved_at = models.DateTimeField(null=True, blank=True)
    approval_remarks = models.CharField(max_length=255, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-movement_date', '-exit_time', '-id']
        verbose_name = 'Movement Request'
        verbose_name_plural = 'Movement Requests'
        constraints = [
            models.CheckConstraint(
                condition=models.Q(academic_level__in=['UG', 'PG']),
                name='check_mv_academic_level',
            ),
        ]
        indexes = [
            models.Index(fields=['academic_level', '-movement_date', 'status'], name='mv_lvl_dt_st_idx'),
        ]

    def save(self, *args, **kwargs):
        if self._state.adding and self.academic_level == 'UG':
            inferred = None
            if self.academic_class_id and getattr(self, 'academic_class', None):
                inferred = getattr(self.academic_class, 'academic_level', None)
            elif self.department_id and getattr(self, 'department', None):
                inferred = getattr(self.department, 'academic_level', None)
            if inferred == 'PG':
                self.academic_level = 'PG'
        super().save(*args, **kwargs)

    def __str__(self):
        return f"Movement #{self.id} | {self.student_id} | {self.movement_date} ({self.status})"


class LateRecord(models.Model):
    attendance_record = models.OneToOneField(
        AttendanceRecord,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name='late_log'
    )
    attendance_session = models.ForeignKey(
        AttendanceSession,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name='late_logs'
    )
    student = models.ForeignKey(
        'students.StudentMaster',
        on_delete=models.CASCADE,
        related_name='late_records'
    )
    enrollment = models.ForeignKey(
        StudentAcademicEnrollment,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='late_records'
    )
    department = models.ForeignKey(
        'academics.Department',
        on_delete=models.PROTECT,
        related_name='late_records'
    )
    academic_class = models.ForeignKey(
        'academics.AcademicClass',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='late_records'
    )
    academic_level = models.CharField(
        max_length=5,
        choices=[('UG', 'Undergraduate'), ('PG', 'Postgraduate')],
        default='UG',
        db_index=True,
    )
    semester_number = models.PositiveSmallIntegerField(null=True, blank=True)
    late_date = models.DateField()
    arrival_time = models.TimeField(null=True, blank=True)
    late_duration_minutes = models.PositiveIntegerField(null=True, blank=True)
    period_number = models.PositiveSmallIntegerField(null=True, blank=True)
    subject = models.ForeignKey(
        'academics.Subject',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='late_records'
    )
    source_type = models.CharField(
        max_length=20,
        choices=AttendanceSession.SessionType.choices,
        default=AttendanceSession.SessionType.CLASS_DAILY
    )
    logged_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='logged_late_records'
    )
    remarks = models.CharField(max_length=255, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-late_date', '-arrival_time', '-id']
        verbose_name = 'Late Record'
        verbose_name_plural = 'Late Records'
        constraints = [
            models.CheckConstraint(
                condition=models.Q(academic_level__in=['UG', 'PG']),
                name='check_late_academic_level',
            ),
        ]
        indexes = [
            models.Index(fields=['academic_level', '-late_date', 'department'], name='late_lvl_dt_dept_idx'),
        ]

    def save(self, *args, **kwargs):
        if self._state.adding and self.academic_level == 'UG':
            inferred = None
            if self.academic_class_id and getattr(self, 'academic_class', None):
                inferred = getattr(self.academic_class, 'academic_level', None)
            elif self.department_id and getattr(self, 'department', None):
                inferred = getattr(self.department, 'academic_level', None)
            if inferred == 'PG':
                self.academic_level = 'PG'
        super().save(*args, **kwargs)

    def __str__(self):
        return f"Late #{self.id} | {self.student_id} | {self.late_date}"