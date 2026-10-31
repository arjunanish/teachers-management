from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from django.db.models import Q
from django.contrib.auth import get_user_model
from .models import Notification
from .serializers import NotificationSerializer
from students.models import StudentAcademicEnrollment
from faculty.models import TeacherProfile
from academics.models import AcademicClass

User = get_user_model()

class NotificationViewSet(viewsets.ModelViewSet):
    serializer_class = NotificationSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        u = self.request.user
        # ടീച്ചറുടെ മാനേജ്‌മെന്റ് ബോർഡിൽ ഡ്യൂപ്ലിക്കേഷൻ ഒഴിവാക്കാൻ:
        # 1. സ്വന്തമായി ഉണ്ടാക്കിയ മാസ്റ്റർ നോട്ടീസുകൾ (sender=u, recipient=u)
        # 2. HOD/പ്രിൻസിപ്പൽ അയച്ച ഇൻകമിംഗ് നോട്ടീസുകൾ (recipient=u, sender!=u)
        return Notification.objects.filter(
            Q(sender=u, recipient=u) | Q(recipient=u, sender__isnull=False)
        ).distinct().order_by('-is_pinned', '-created_at')

    @action(detail=False, methods=['get'], url_path='class-students')
    def class_students(self, request):
        tp = TeacherProfile.objects.filter(user=request.user).first()
        ac = AcademicClass.objects.filter(class_teacher=tp).first() if tp else None
        
        # ക്ലാസ് ടീച്ചർ അല്ലെങ്കിൽ ലഭ്യമായ ആദ്യ ക്ലാസ്സ് എടുക്കുന്നു
        if not ac:
            ac = AcademicClass.objects.first()

        if not ac:
            return Response([], status=status.HTTP_200_OK)

        enrolls = StudentAcademicEnrollment.objects.filter(academic_class=ac).select_related('student__user')
        data = []
        for e in enrolls:
            if e.student and e.student.user:
                su = e.student.user
                data.append({
                    'id': str(su.id),           # User ID (ഫ്രണ്ട്‌എൻഡ് സെലക്ഷന്)
                    'student_id': str(e.student.id),
                    'name': f"{su.first_name} {su.last_name}".strip() or su.username,
                    'admission_number': getattr(e.student, 'admission_number', '') or getattr(e.student, 'roll_number', '') or 'BCA'
                })
        return Response(data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='create-notice')
    def create_notice(self, request):
        u = request.user
        title = request.data.get('title', '').strip()
        message = request.data.get('message', '').strip()
        status_val = request.data.get('status', 'PUBLISHED')
        is_pinned = bool(request.data.get('is_pinned', False))
        target_audience = request.data.get('target_audience', 'ENTIRE_CLASS')
        target_summary = request.data.get('target_summary', '')
        scheduled_at = request.data.get('scheduled_at', None)
        selected_student_ids = request.data.get('selected_student_ids', [])

        if not title or not message:
            return Response({'detail': 'Title and message are required.'}, status=status.HTTP_400_BAD_REQUEST)

        # 1. ടീച്ചറുടെ നോട്ടീസ് ബോർഡിലെ റെക്കോർഡിനായി മാസ്റ്റർ കോപ്പി സേവ് ചെയ്യുന്നു
        master_notice = Notification.objects.create(
            recipient=u,
            sender=u,
            title=title,
            message=message,
            notification_type=Notification.NotificationType.ANNOUNCEMENT,
            is_read=True,
            status=status_val,
            is_pinned=is_pinned,
            target_audience=target_audience,
            target_summary=target_summary,
            scheduled_at=scheduled_at
        )

        # DRAFT ആണെങ്കിൽ മറ്റുള്ളവർക്ക് ഡിസ്പാച്ച് ചെയ്യേണ്ടതില്ല
        if status_val == 'DRAFT':
            return Response(self.get_serializer(master_notice).data, status=status.HTTP_201_CREATED)

        # 2. റോൾ അടിസ്ഥാനമാക്കി സ്വീകർത്താക്കളെ കണ്ടെത്തുന്നു (Multi-role Dispatch)
        recipients = set()
        tp = TeacherProfile.objects.filter(user=u).first()
        dept = tp.department if tp else None

        if target_audience == 'ENTIRE_CLASS':
            ac = AcademicClass.objects.filter(class_teacher=tp).first() if tp else AcademicClass.objects.first()
            if ac:
                enrolls = StudentAcademicEnrollment.objects.filter(academic_class=ac).select_related('student__user')
                for e in enrolls:
                    if e.student and e.student.user and e.student.user != u:
                        recipients.add(e.student.user)

        elif target_audience == 'SELECTED_STUDENTS':
            for uid in selected_student_ids:
                user_obj = User.objects.filter(id=uid).first()
                if user_obj and user_obj != u:
                    recipients.add(user_obj)

        elif target_audience == 'HOD_ONLY':
            hod_users = User.objects.filter(role='HOD')
            if dept:
                # ഡിപ്പാർട്ട്മെന്റ് HOD മാത്രം
                dept_hods = hod_users.filter(teacher_profile__department=dept)
                hod_users = dept_hods if dept_hods.exists() else hod_users
            for hu in hod_users:
                if hu != u:
                    recipients.add(hu)

        elif target_audience == 'DEPT_FACULTY':
            fac_users = User.objects.filter(role__in=['TEACHER', 'HOD'])
            if dept:
                dept_fac = fac_users.filter(teacher_profile__department=dept)
                fac_users = dept_fac if dept_fac.exists() else fac_users
            for fu in fac_users:
                if fu != u:
                    recipients.add(fu)

        elif target_audience == 'PRINCIPAL':
            principal_users = User.objects.filter(role__in=['PRINCIPAL', 'ADMIN'])
            for pu in principal_users:
                if pu != u:
                    recipients.add(pu)

        elif target_audience == 'COLLEGE_ALL':
            all_users = User.objects.filter(is_active=True).exclude(id=u.id)
            for au in all_users:
                recipients.add(au)

        # 3. ബാച്ച് ആയി ഒരേസമയം നോട്ടിഫിക്കേഷനുകൾ നിർമ്മിക്കുന്നു
        notifications_batch = [
            Notification(
                recipient=target_user,
                sender=u,
                title=title,
                message=message,
                notification_type=Notification.NotificationType.ANNOUNCEMENT,
                is_read=False,
                status='PUBLISHED',
                is_pinned=is_pinned,
                target_audience=target_audience,
                target_summary=target_summary,
                scheduled_at=scheduled_at
            )
            for target_user in recipients
        ]
        if notifications_batch:
            Notification.objects.bulk_create(notifications_batch)

        return Response(self.get_serializer(master_notice).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['patch', 'post'], url_path='toggle-pin')
    def toggle_pin(self, request, pk=None):
        n = self.get_object()
        n.is_pinned = not n.is_pinned
        n.save(update_fields=['is_pinned'])
        return Response({'is_pinned': n.is_pinned}, status=status.HTTP_200_OK)

    @action(detail=True, methods=['patch'], url_path='mark-read')
    def mark_read(self, request, pk=None):
        n = self.get_object()
        n.is_read = True
        n.save(update_fields=['is_read'])
        return Response({'message': 'Marked as read'}, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='mark-all-read')
    def mark_all_read(self, request):
        self.get_queryset().filter(recipient=request.user, is_read=False).update(is_read=True)
        return Response({'message': 'All marked as read'}, status=status.HTTP_200_OK)

    def destroy(self, request, *args, **kwargs):
        notice = self.get_object()
        # അധ്യാപിക സ്വന്തം നോട്ടീസ് ഡിലീറ്റ് ചെയ്യുമ്പോൾ സ്വീകർത്താക്കൾക്ക് പോയ നോട്ടീസുകളും ക്ലിയർ ചെയ്യുന്നു
        if notice.sender == request.user:
            Notification.objects.filter(
                sender=request.user,
                title=notice.title,
                created_at__date=notice.created_at.date()
            ).delete()
        else:
            notice.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)