import uuid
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
    academic_level = models.CharField(
        max_length=5,
        choices=[('UG', 'Undergraduate'), ('PG', 'Postgraduate')],
        null=True,
        blank=True,
        db_index=True,
        help_text="Optional UG/PG track scope (null applies across tracks)"
    )
    scheduled_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']
        constraints = [
            models.CheckConstraint(
                condition=models.Q(academic_level__isnull=True) | models.Q(academic_level__in=['UG', 'PG']),
                name='check_notif_academic_level',
            ),
        ]
        indexes = [
            models.Index(
                fields=['recipient', 'status', 'is_read', '-is_pinned', '-created_at'],
                name='ntf_rcp_st_rd_p_idx',
            ),
            models.Index(
                fields=['due_date'],
                condition=models.Q(notification_type='SYSTEM', is_read=False),
                name='ntf_sys_unrd_due_idx',
            ),
            models.Index(
                fields=['academic_level', 'status', '-created_at'],
                name='ntf_lvl_st_crt_idx',
            ),
        ]

    def __str__(self):
        return f'{self.title} ({self.status})'


class PrincipalFacultyConversation(models.Model):
    """
    Direct conversation thread between the Principal and a Department Faculty member or HOD.
    """
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    principal = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='principal_faculty_conversations',
    )
    department = models.ForeignKey(
        'academics.Department',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='principal_conversations',
    )
    faculty_user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='faculty_principal_conversations',
    )
    academic_level = models.CharField(
        max_length=4,
        choices=[('UG', 'UG (FYUGP)'), ('PG', 'PG (Postgraduate)')],
        default='UG',
        db_index=True,
    )
    last_message_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-last_message_at', '-updated_at']
        constraints = [
            models.UniqueConstraint(
                fields=['principal', 'faculty_user', 'academic_level'],
                name='unique_principal_faculty_level_thread',
            ),
            models.CheckConstraint(
                condition=models.Q(academic_level__in=['UG', 'PG']),
                name='check_pfc_academic_level',
            ),
        ]
        indexes = [
            models.Index(
                fields=['principal', 'academic_level', '-last_message_at'],
                name='pfc_prin_lvl_last_idx',
            ),
        ]

    def __str__(self):
        return f"Principal ({self.principal.username}) <-> {self.faculty_user.username}"


class PrincipalFacultyMessage(models.Model):
    """Individual message persisted in PostgreSQL inside a PrincipalFacultyConversation."""
    class SenderType(models.TextChoices):
        PRINCIPAL = 'PRINCIPAL', 'Principal'
        FACULTY = 'FACULTY', 'Faculty / HOD'

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    conversation = models.ForeignKey(
        PrincipalFacultyConversation,
        on_delete=models.CASCADE,
        related_name='messages',
    )
    sender_user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='sent_principal_faculty_messages',
    )
    sender_type = models.CharField(max_length=15, choices=SenderType.choices)
    body = models.TextField(blank=True, default='')
    attachment = models.FileField(upload_to='principal_messages/%Y/%m/', null=True, blank=True)
    attachment_name = models.CharField(max_length=255, blank=True, default='')
    is_read_by_principal = models.BooleanField(default=False)
    is_read_by_faculty = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['created_at', 'id']

    def __str__(self):
        return f"[{self.sender_type}] {self.sender_user.username}: {self.body[:40]}"
