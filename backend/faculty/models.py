from django.conf import settings
from django.db import models
from django.core.exceptions import ValidationError
from django.utils import timezone
from academics.models import Department, AcademicClass, Subject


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
    employee_id = models.CharField(max_length=50, unique=True, null=True, blank=True)
    qualification = models.CharField(max_length=150, blank=True)
    specialization = models.CharField(max_length=150, blank=True)
    joining_date = models.DateField(null=True, blank=True)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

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
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=['teacher', 'academic_class', 'subject'],
                name='unique_teacher_class_subject'
            )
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
    module = models.CharField(max_length=50, default='Module 1')  # Module 1, Module 2, Revision, etc.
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
    assigned_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'faculty_class_teacher_assignment'
        verbose_name = 'Class Teacher Assignment'
        verbose_name_plural = 'Class Teacher Assignments'

    def __str__(self):
        return f"{self.academic_class} - {self.faculty.get_full_name() or self.faculty.username}"
    
    
    
    