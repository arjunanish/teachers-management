from django.db.models.signals import post_save
from django.dispatch import receiver
from .models import AttendanceRecord
from analytics.services import calculate_student_attendance
from notifications.models import Notification
from notifications.services import send_notification

@receiver(post_save, sender=AttendanceRecord)
def check_attendance_shortage_alert(sender, instance, created, **kwargs):
    if instance.status == AttendanceRecord.Status.ABSENT:
        enrollment = instance.enrollment
        stats = calculate_student_attendance(enrollment.id)
        
        if stats.get("is_shortage"):
            pct = stats.get("percentage")
            title = "Attendance Shortage Alert"
            message = (
                f"Warning: Your overall attendance has dropped to {pct}%, "
                f"which is below the required 75% threshold. Please meet your class advisor."
            )
            
            # Prevent spamming duplicate unread shortage notifications
            unread_exists = Notification.objects.filter(
                recipient=enrollment.student.user,
                notification_type=Notification.NotificationType.ATTENDANCE_SHORTAGE,
                is_read=False
            ).exists()

            if not unread_exists:
                send_notification(
                    recipient=enrollment.student.user,
                    title=title,
                    message=message,
                    notification_type=Notification.NotificationType.ATTENDANCE_SHORTAGE
                )