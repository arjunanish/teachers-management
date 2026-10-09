from django.db.models.signals import pre_save, post_save
from django.dispatch import receiver
from .models import Assessment
from notifications.models import Notification
from notifications.services import send_notification
from students.models import StudentAcademicEnrollment

@receiver(pre_save, sender=Assessment)
def track_assessment_status_change(sender, instance, **kwargs):
    if instance.pk:
        previous = Assessment.objects.filter(pk=instance.pk).values('status').first()
        instance._previous_status = previous['status'] if previous else None
    else:
        instance._previous_status = None

@receiver(post_save, sender=Assessment)
def notify_students_on_marks_submitted(sender, instance, created, **kwargs):
    previous_status = getattr(instance, '_previous_status', None)
    
    # Trigger when status transitions to SUBMITTED
    if instance.status == Assessment.Status.SUBMITTED and previous_status != Assessment.Status.SUBMITTED:
        academic_class = instance.assignment.academic_class
        enrollments = StudentAcademicEnrollment.objects.filter(
            academic_class=academic_class,
            status='ENROLLED'
        ).select_related('student__user')

        subject_name = instance.assignment.subject.name
        title = f"Marks Published: {instance.title}"
        message = (
            f"Marks for '{instance.title}' in {subject_name} have been submitted and published. "
            f"Check your student grade card for details."
        )

        for enrollment in enrollments:
            send_notification(
                recipient=enrollment.student.user,
                title=title,
                message=message,
                notification_type=Notification.NotificationType.MARKS_PUBLISHED
            )