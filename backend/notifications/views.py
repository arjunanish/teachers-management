from rest_framework import viewsets, status, exceptions
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied
from django.db.models import Q
from django.contrib.auth import get_user_model

from accounts.models import CustomUser
from .models import Notification
from .serializers import NotificationSerializer
from students.models import StudentAcademicEnrollment
from faculty.models import TeacherProfile, ClassTeacherAssignment
from academics.models import AcademicClass

User = get_user_model()


class NotificationViewSet(viewsets.ModelViewSet):
    serializer_class = NotificationSerializer
    permission_classes = [IsAuthenticated]

    def _get_teacher_assigned_class(self, user):
        """ലോഗിൻ ചെയ്ത അധ്യാപകന് നൽകിയിട്ടുള്ള കൃത്യമായ ക്ലാസ്സ് കണ്ടെത്തുന്നു."""
        # 1. ClassTeacherAssignment ടേബിൾ പരിശോധിക്കുന്നു
        ct_map = ClassTeacherAssignment.objects.filter(faculty=user).select_related('academic_class').first()
        if ct_map and ct_map.academic_class:
            return ct_map.academic_class

        # 2. TeacherProfile വഴിയുള്ള അസൈൻമെന്റ് പരിശോധിക്കുന്നു
        tp = TeacherProfile.objects.filter(user=user).first()
        if tp:
            ac = AcademicClass.objects.filter(class_teacher=tp, is_active=True).first()
            if ac:
                return ac

        return None

    def get_queryset(self):
        u = self.request.user
        scope = self.request.query_params.get('scope', None)

        # നോട്ടീസ് മാനേജ് ചെയ്യുന്ന പേജിൽ (Manage / Edit / Delete ചെയ്യാൻ):
        # ലോഗിൻ ചെയ്ത അധ്യാപിക സ്വന്തമായി നിർമ്മിച്ച നോട്ടീസുകൾ മാത്രം കാണിക്കുന്നു
        if scope in ['manage', 'my_notices']:
            return Notification.objects.filter(sender=u, recipient=u).order_by('-is_pinned', '-created_at')

        # ഇൻബോക്സ് / നോട്ടീസ് ബോർഡിൽ വായിക്കാൻ ഉള്ളവ:
        # 1. അധ്യാപിക ഉണ്ടാക്കിയ മാസ്റ്റർ കോപ്പികൾ
        # 2. മറ്റുള്ളവർ ഈ അധ്യാപികയ്ക്ക് അയച്ച നോട്ടീസുകൾ
        return Notification.objects.filter(
            Q(sender=u, recipient=u) | Q(recipient=u)
        ).distinct().order_by('-is_pinned', '-created_at')

    @action(detail=False, methods=['get'], url_path='class-students')
    def class_students(self, request):
        ac = self._get_teacher_assigned_class(request.user)

        # ക്ലാസ് ടീച്ചർ അല്ലെങ്കിൽ കുട്ടികളുടെ ലിസ്റ്റ് നൽകേണ്ടതില്ല
        if not ac:
            return Response([], status=status.HTTP_200_OK)

        enrolls = StudentAcademicEnrollment.objects.filter(
            academic_class=ac,
            status='ENROLLED'
        ).select_related('student__user')

        data = []
        for e in enrolls:
            if e.student and e.student.user:
                su = e.student.user
                data.append({
                    'id': str(su.id),
                    'student_id': str(e.student.id),
                    'name': f"{su.first_name} {su.last_name}".strip() or su.username,
                    'admission_number': getattr(e.student, 'admission_number', '') or getattr(e.student, 'roll_number', '') or 'BCA'
                })
        return Response(data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='create-notice')
    def create_notice(self, request):
        u = request.user
        if getattr(u, 'role', '') == CustomUser.Role.STUDENT:
            raise PermissionDenied("Students are not permitted to publish notices.")

        target_audience = request.data.get('target_audience', 'ENTIRE_CLASS')
        if target_audience in ['COLLEGE_ALL', 'PRINCIPAL', 'HOD_ONLY', 'DEPT_FACULTY']:
            if getattr(u, 'role', '') not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL, CustomUser.Role.HOD]:
                raise PermissionDenied(f"You do not have permission to broadcast notices to {target_audience}.")

        title = request.data.get('title', '').strip()
        message = request.data.get('message', '').strip()
        status_val = request.data.get('status', 'PUBLISHED')
        is_pinned = bool(request.data.get('is_pinned', False))
        target_summary = request.data.get('target_summary', '')
        scheduled_at = request.data.get('scheduled_at', None)
        selected_student_ids = request.data.get('selected_student_ids', [])

        if not title or not message:
            return Response({'detail': 'Title and message are required.'}, status=status.HTTP_400_BAD_REQUEST)

        # 1. ടീച്ചറുടെ നോട്ടീസ് മാനേജ്‌മെന്റിനായി മാസ്റ്റർ കോപ്പി സേവ് ചെയ്യുന്നു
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

        if status_val == 'DRAFT':
            return Response(self.get_serializer(master_notice).data, status=status.HTTP_201_CREATED)

        # 2. സ്വീകർത്താക്കളെ കണ്ടെത്തുന്നു
        recipients = set()
        tp = TeacherProfile.objects.filter(user=u).first()
        dept = getattr(tp, 'department', None)

        if target_audience == 'ENTIRE_CLASS':
            ac = self._get_teacher_assigned_class(u)
            if ac:
                enrolls = StudentAcademicEnrollment.objects.filter(
                    academic_class=ac,
                    status='ENROLLED'
                ).select_related('student__user')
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

        # 3. ബാച്ച് ഡിസ്പാച്ച് (മറ്റുള്ളവർക്ക് ഇൻബോക്സ് മെസ്സേജ് ആയി നൽകുന്നു)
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
        if n.sender != request.user and request.user.role not in ['HOD', 'ADMIN']:
            raise exceptions.PermissionDenied("You can only pin your own notices.")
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

    def update(self, request, *args, **kwargs):
        notice = self.get_object()
        # മറ്റൊരാൾ ഉണ്ടാക്കിയ നോട്ടീസ് എഡിറ്റ് ചെയ്യാൻ ശ്രമിച്ചാൽ തടയുന്നു
        if notice.sender != request.user and request.user.role not in ['HOD', 'ADMIN']:
            raise exceptions.PermissionDenied("You can only edit notices created by you.")
        return super().update(request, *args, **kwargs)


    def destroy(self, request, *args, **kwargs):
        notice = self.get_object()
        user = request.user
        user_role = str(getattr(user, 'role', '')).upper()

        # 1. HOD അല്ലെങ്കിൽ ADMIN ആണെങ്കിൽ ഏത് നോട്ടീസും ഡിലീറ്റ് ചെയ്യാം
        is_admin_or_hod = any(r in user_role for r in ['HOD', 'ADMIN', 'PRINCIPAL'])

        # 2. Sender ID താരതമ്യം ചെയ്യുന്നു (UUID string ആയി കൺവേർട്ട് ചെയ്ത് സേഫ് ചെക്ക്)
        notice_sender_id = str(getattr(notice, 'sender_id', None) or (notice.sender.id if notice.sender else ''))
        current_user_id = str(user.id)
        is_owner = (notice_sender_id == current_user_id)

        if not (is_owner or is_admin_or_hod):
            raise exceptions.PermissionDenied("You are only authorized to delete notices created by your account.")

        # നോട്ടീസ് ഉണ്ടാക്കിയ ആളാണെങ്കിൽ ബാച്ച് ആയി ഡിസ്പാച്ച് ചെയ്ത മറ്റു കോപ്പികളും നീക്കം ചെയ്യുന്നു
        if is_owner:
            Notification.objects.filter(
                sender=user,
                title=notice.title,
                created_at__date=notice.created_at.date()
            ).delete()
        else:
            notice.delete()

        return Response(status=status.HTTP_204_NO_CONTENT)
