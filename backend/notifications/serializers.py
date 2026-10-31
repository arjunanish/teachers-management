from rest_framework import serializers
from .models import Notification

class NotificationSerializer(serializers.ModelSerializer):
    sender_name = serializers.SerializerMethodField()

    class Meta:
        model = Notification
        fields = [
            'id',
            'title',
            'message',
            'notification_type',
            'is_read',
            'status',
            'is_pinned',
            'target_audience',
            'target_summary',
            'scheduled_at',
            'sender',
            'sender_name',
            'created_at'
        ]
        read_only_fields = ['id', 'created_at', 'sender', 'sender_name']

    def get_sender_name(self, obj):
        if obj.sender:
            name = f"{obj.sender.first_name} {obj.sender.last_name}".strip()
            return name if name else obj.sender.username
        return 'Academic Administration'