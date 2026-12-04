from django.db import models
from django.conf import settings

class Notification(models.Model):
    class NotificationType(models.TextChoices):
        ATTENDANCE_SHORTAGE = 'ATTENDANCE_SHORTAGE', 'Attendance Shortage Alert'
        MARKS_PUBLISHED = 'MARKS_PUBLISHED', 'Marks Published'
        ANNOUNCEMENT = 'ANNOUNCEMENT', 'Announcement'
        SYSTEM = 'SYSTEM', 'System Alert'

    recipient = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='notifications')
    sender = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name='sent_notifications')
    title = models.CharField(max_length=200)
    message = models.TextField()
    notification_type = models.CharField(max_length=30, choices=NotificationType.choices, default=NotificationType.SYSTEM)
    is_read = models.BooleanField(default=False)
    is_pinned = models.BooleanField(default=False)
    status = models.CharField(max_length=20, default='PUBLISHED', choices=[('PUBLISHED', 'Published'), ('DRAFT', 'Draft')])
    priority = models.CharField(max_length=20, default='NORMAL', choices=[('NORMAL', 'Normal'), ('URGENT', 'Urgent'), ('EVENT', 'Event')])
    target_audience = models.CharField(max_length=50, default='ENTIRE_CLASS')
    target_summary = models.CharField(max_length=200, blank=True, default='')
    due_date = models.DateField(null=True, blank=True)
    year_number = models.PositiveSmallIntegerField(null=True, blank=True)
    semester_number = models.PositiveSmallIntegerField(null=True, blank=True)
    academic_class = models.ForeignKey(
        'academics.AcademicClass',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='notifications',
    )
    department = models.ForeignKey(
        'academics.Department',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='notifications',
    )
    scheduled_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f'{self.title} ({self.status})'
