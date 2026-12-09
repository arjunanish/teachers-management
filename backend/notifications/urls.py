from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import NotificationViewSet
from .principal_messaging import (
    PrincipalMessagingDirectoryView,
    PrincipalMessagingThreadView,
    FacultyPrincipalConversationsView,
    FacultyPrincipalMessagesView,
    PrincipalMessageAttachmentView,
)

router = DefaultRouter()
router.include_format_suffixes = False
router.register(r'', NotificationViewSet, basename='notification')

urlpatterns = [
    path('principal-messages/directory/', PrincipalMessagingDirectoryView.as_view(), name='principal-msg-directory'),
    path('principal-messages/thread/<uuid:faculty_id>/', PrincipalMessagingThreadView.as_view(), name='principal-msg-thread'),
    path('principal-messages/send/', PrincipalMessagingThreadView.as_view(), name='principal-msg-send'),
    path('principal-messages/attachment/<uuid:message_id>/', PrincipalMessageAttachmentView.as_view(), name='principal-msg-attachment'),
    path('faculty-principal/conversations/', FacultyPrincipalConversationsView.as_view(), name='faculty-principal-conversations'),
    path('faculty-principal/conversations/<uuid:conversation_id>/messages/', FacultyPrincipalMessagesView.as_view(), name='faculty-principal-messages'),
    path('', include(router.urls)),
]