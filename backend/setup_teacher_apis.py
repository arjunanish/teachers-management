import os
import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from pathlib import Path

# 1. Update Notification Model
p_m = Path('notifications/models.py')
m_code = p_m.read_text(encoding='utf-8')
if 'is_pinned' not in m_code:
    addition = """
    is_pinned = models.BooleanField(default=False)
    status = models.CharField(max_length=20, default='PUBLISHED', choices=[('PUBLISHED', 'Published'), ('DRAFT', 'Draft')])
    target_audience = models.CharField(max_length=50, default='ENTIRE_CLASS')
    target_summary = models.CharField(max_length=150, blank=True, default='')
    scheduled_at = models.DateTimeField(null=True, blank=True)
    sender = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name='sent_notifications')
"""
    idx = m_code.find('class Meta:')
    if idx != -1:
        p_m.write_text(m_code[:idx] + addition + '\n' + m_code[idx:], encoding='utf-8')
        print('1. Updated notifications/models.py')
        os.system(r'..\venv\Scripts\python.exe manage.py makemigrations notifications')
        os.system(r'..\venv\Scripts\python.exe manage.py migrate')

# 2. Update notifications/views.py
p_nv = Path('notifications/views.py')
nv_code = """from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from django.db.models import Q
from .models import Notification
from .serializers import NotificationSerializer
from students.models import StudentAcademicEnrollment
from faculty.models import TeacherProfile
from academics.models import AcademicClass

class NotificationViewSet(viewsets.ModelViewSet):
    serializer_class = NotificationSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        u = self.request.user
        return Notification.objects.filter(Q(recipient=u) | Q(sender=u)).distinct().order_by('-created_at')

    @action(detail=False, methods=['get'], url_path='class-students')
    def class_students(self, request):
        tp = TeacherProfile.objects.filter(user=request.user).first()
        ac = AcademicClass.objects.filter(class_teacher=tp).first() if tp else None
        if not ac:
            return Response([], status=200)
        enrolls = StudentAcademicEnrollment.objects.filter(academic_class=ac).select_related('student__user')
        data = []
        for e in enrolls:
            su = e.student.user
            data.append({
                'id': str(e.student.id),
                'user_id': str(su.id),
                'name': f"{su.first_name} {su.last_name}".strip() or su.username,
                'admission_number': e.student.admission_number
            })
        return Response(data, status=200)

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

        if not title or not message:
            return Response({'detail': 'Title and message are required.'}, status=400)

        notice = Notification.objects.create(
            recipient=u,
            sender=u,
            title=title,
            message=message,
            notification_type='ANNOUNCEMENT',
            is_read=True,
            status=status_val,
            is_pinned=is_pinned,
            target_audience=target_audience,
            target_summary=target_summary,
            scheduled_at=scheduled_at
        )
        return Response(self.get_serializer(notice).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['patch'], url_path='toggle-pin')
    def toggle_pin(self, request, pk=None):
        n = self.get_object()
        n.is_pinned = not n.is_pinned
        n.save(update_fields=['is_pinned'])
        return Response({'is_pinned': n.is_pinned})

    @action(detail=True, methods=['patch'], url_path='mark-read')
    def mark_read(self, request, pk=None):
        n = self.get_object()
        n.is_read = True
        n.save(update_fields=['is_read'])
        return Response({'message': 'Marked as read'})

    @action(detail=False, methods=['post'], url_path='mark-all-read')
    def mark_all_read(self, request):
        self.get_queryset().filter(recipient=request.user, is_read=False).update(is_read=True)
        return Response({'message': 'All marked as read'})
"""
p_nv.write_text(nv_code, encoding='utf-8')
print('2. Updated notifications/views.py')

# 3. Update notifications/serializers.py
p_ns = Path('notifications/serializers.py')
ns_code = """from rest_framework import serializers
from .models import Notification

class NotificationSerializer(serializers.ModelSerializer):
    sender_name = serializers.SerializerMethodField()

    class Meta:
        model = Notification
        fields = [
            'id', 'title', 'message', 'notification_type', 'is_read', 
            'status', 'is_pinned', 'target_audience', 'target_summary', 
            'scheduled_at', 'sender', 'sender_name', 'created_at'
        ]
        read_only_fields = ['id', 'created_at']

    def get_sender_name(self, obj):
        if obj.sender:
            return f"{obj.sender.first_name} {obj.sender.last_name}".strip() or obj.sender.username
        return 'Administration'
"""
p_ns.write_text(ns_code, encoding='utf-8')
print('3. Updated notifications/serializers.py')

# 4. Add /teachers/me/ to faculty/views.py for live Profile
p_fv = Path('faculty/views.py')
fv_code = p_fv.read_text(encoding='utf-8')
if "url_path='me'" not in fv_code:
    me_action = """
    @action(detail=False, methods=['get', 'patch'], url_path='me')
    def me(self, request):
        profile = TeacherProfile.objects.filter(user=request.user).first()
        if not profile:
            return Response({'detail': 'Teacher profile not found.'}, status=404)
        if request.method == 'PATCH':
            user_data = request.data.get('user', {})
            if 'first_name' in user_data:
                request.user.first_name = user_data['first_name']
            if 'last_name' in user_data:
                request.user.last_name = user_data['last_name']
            if 'phone_number' in user_data:
                request.user.phone_number = user_data['phone_number']
            request.user.save()

            if 'qualification' in request.data:
                profile.qualification = request.data['qualification']
            if 'specialization' in request.data:
                profile.specialization = request.data['specialization']
            profile.save()
        serializer = self.get_serializer(profile)
        return Response(serializer.data)
"""
    idx = fv_code.find('class TeacherProfileViewSet(')
    if idx != -1:
        end_idx = fv_code.find('\nclass ', idx + 10)
        if end_idx == -1: end_idx = len(fv_code)
        fv_code = fv_code[:end_idx] + me_action + '\n' + fv_code[end_idx:]
        p_fv.write_text(fv_code, encoding='utf-8')
        print('4. Added /teachers/me/ endpoint to faculty/views.py')
print('Backend setup complete.')