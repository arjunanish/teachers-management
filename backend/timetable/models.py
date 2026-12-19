from django.db import models
from django.core.exceptions import ValidationError
from academics.models import AcademicYear, AcademicClass, CourseBasketItem, Department
from faculty.models import TeacherAssignment


class Classroom(models.Model):
    room_number = models.CharField(max_length=50, unique=True)
    building = models.CharField(max_length=100, blank=True, default='')
    capacity = models.PositiveIntegerField(default=60)
    department = models.ForeignKey(
        Department,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='classrooms',
        help_text='Nullable for common institution halls/labs'
    )
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'timetable_classroom'
        ordering = ['room_number']

    def __str__(self):
        return f"{self.room_number} ({self.building or 'Main'}) - Cap: {self.capacity}"


class PeriodDefinition(models.Model):
    class DayOfWeek(models.TextChoices):
        MONDAY = 'MON', 'Monday'
        TUESDAY = 'TUE', 'Tuesday'
        WEDNESDAY = 'WED', 'Wednesday'
        THURSDAY = 'THU', 'Thursday'
        FRIDAY = 'FRI', 'Friday'
        SATURDAY = 'SAT', 'Saturday'

    academic_year = models.ForeignKey(
        AcademicYear,
        on_delete=models.CASCADE,
        related_name='period_definitions'
    )
    day_of_week = models.CharField(max_length=3, choices=DayOfWeek.choices)
    period_number = models.PositiveSmallIntegerField(help_text='Period slot index, e.g., 1, 2, 3')
    start_time = models.TimeField()
    end_time = models.TimeField()
    is_break = models.BooleanField(default=False)
    name = models.CharField(max_length=50, blank=True, default='', help_text='e.g., Period 1, Lunch Break')

    class Meta:
        db_table = 'timetable_period_definition'
        unique_together = ('academic_year', 'day_of_week', 'period_number')
        ordering = ['academic_year', 'day_of_week', 'period_number']
        indexes = [
            models.Index(fields=['day_of_week', 'period_number'], name='pd_day_period_idx'),
            models.Index(fields=['academic_year', 'day_of_week', 'period_number'], name='pd_ay_day_period_idx'),
        ]

    def clean(self):
        if self.start_time and self.end_time and self.start_time >= self.end_time:
            raise ValidationError({'end_time': 'End time must be strictly after start time.'})

    def __str__(self):
        return f"{self.get_day_of_week_display()} P{self.period_number} ({self.start_time.strftime('%H:%M')} - {self.end_time.strftime('%H:%M')})"


class TimetableSlot(models.Model):
    class SlotType(models.TextChoices):
        CORE = 'CORE', 'Core Curriculum'
        BASKET_ELECTIVE = 'BASKET_ELECTIVE', 'FYUGP Course Basket Offering'

    period = models.ForeignKey(
        PeriodDefinition,
        on_delete=models.CASCADE,
        related_name='timetable_slots'
    )
    slot_type = models.CharField(
        max_length=20,
        choices=SlotType.choices,
        default=SlotType.CORE
    )
    academic_class = models.ForeignKey(
        AcademicClass,
        on_delete=models.CASCADE,
        related_name='timetable_slots',
        help_text='Home class for CORE; Offering class for BASKET_ELECTIVE'
    )
    teacher_assignment = models.ForeignKey(
        TeacherAssignment,
        on_delete=models.CASCADE,
        related_name='timetable_slots'
    )
    course_basket_item = models.ForeignKey(
        CourseBasketItem,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name='timetable_slots',
        help_text='Populated if slot_type is BASKET_ELECTIVE'
    )
    course_category = models.CharField(
        max_length=50,
        blank=True,
        default='CORE',
        help_text='Configurable category: CORE, MAJOR, MINOR, MDC, AEC, SEC, VAC, etc. No hardcoded enums.'
    )
    substitute_teacher = models.ForeignKey(
        'faculty.TeacherProfile',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='substitute_slots',
        help_text='Authorized substitute teacher for this lecture slot'
    )
    classroom = models.ForeignKey(
        Classroom,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='timetable_slots'
    )
    is_locked = models.BooleanField(
        default=False,
        help_text="Locks Principal Master Timetable (Sem 1-3) faculty scheduling across the weekly grid"
    )
    scheduled_by_role = models.CharField(
        max_length=20,
        blank=True,
        default='HOD',
        help_text="Role that scheduled this slot (PRINCIPAL for Sem 1-3 Master Timetable, HOD for Sem 4+)"
    )
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'timetable_slot'
        ordering = ['period', 'academic_class']
        constraints = [
            models.UniqueConstraint(
                fields=['period', 'academic_class'],
                condition=models.Q(is_active=True),
                name='unique_active_class_period_slot'
            ),
            models.UniqueConstraint(
                fields=['period', 'classroom'],
                condition=models.Q(is_active=True, classroom__isnull=False),
                name='unique_active_classroom_period_slot'
            ),
        ]
        indexes = [
            models.Index(fields=['is_active', 'period', 'slot_type'], name='tt_act_per_type_idx'),
            models.Index(fields=['academic_class', 'is_active', 'is_locked'], name='tt_cls_act_lock_idx'),
            models.Index(fields=['is_active', 'teacher_assignment'], name='tt_act_assign_idx'),
            models.Index(
                fields=['substitute_teacher'],
                condition=models.Q(is_active=True, substitute_teacher__isnull=False),
                name='tt_act_sub_part_idx',
            ),
        ]

    def clean(self):
        if self.slot_type == self.SlotType.BASKET_ELECTIVE and not self.course_basket_item:
            raise ValidationError({'course_basket_item': 'Course basket item must be specified for elective slots.'})
        if self.slot_type == self.SlotType.CORE and self.course_basket_item:
            raise ValidationError({'course_basket_item': 'Core slots cannot link to a course basket item.'})

    def __str__(self):
        subject_name = self.teacher_assignment.subject.code if self.teacher_assignment else 'TBD'
        return f"[{self.slot_type}] {self.period} - {subject_name} ({self.academic_class})"