from rest_framework import serializers
from .models import Notification

class NotificationSerializer(serializers.ModelSerializer):
    sender_name = serializers.SerializerMethodField()
    sender_role = serializers.SerializerMethodField()
    academic_class_name = serializers.SerializerMethodField()
    department_name = serializers.CharField(source='department.name', read_only=True, default='')

    class Meta:
        model = Notification
        fields = [
            'id',
            'title',
            'message',
            'notification_type',
            'is_read',
            'status',
            'priority',
            'is_pinned',
            'target_audience',
            'target_summary',
            'due_date',
            'year_number',
            'semester_number',
            'academic_class',
            'academic_class_name',
            'department',
            'department_name',
            'academic_level',
            'scheduled_at',
            'sender',
            'sender_name',
            'sender_role',
            'created_at',
        ]
        read_only_fields = [
            'id', 'created_at', 'sender', 'sender_name', 'sender_role',
            'academic_class_name', 'department_name',
            'is_read', 'status', 'target_audience', 'target_summary',
            'year_number', 'semester_number', 'academic_class', 'department', 'academic_level',
            'scheduled_at',
        ]

    def get_sender_name(self, obj):
        if obj.sender:
            name = f"{obj.sender.first_name} {obj.sender.last_name}".strip()
            return name if name else obj.sender.username
        return 'Academic Administration'

    def get_sender_role(self, obj):
        if obj.sender:
            return getattr(obj.sender, 'role', '') or ''
        return 'SYSTEM'

    def get_academic_class_name(self, obj):
        return str(obj.academic_class) if obj.academic_class else ''