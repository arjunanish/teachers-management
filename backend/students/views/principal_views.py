# students/views/principal_views.py
from rest_framework import generics
from rest_framework.permissions import IsAuthenticated
from rest_framework.filters import SearchFilter
from django_filters.rest_framework import DjangoFilterBackend

from accounts.models import CustomUser
from ..models import StudentMaster
from ..serializers import StudentMasterSerializer, annotate_student_master_queryset


class IsPrincipalReadOnly(IsAuthenticated):
    def has_permission(self, request, view):
        if not super().has_permission(request, view):
            return False
        if request.method not in ['GET', 'HEAD', 'OPTIONS']:
            return False
        role = str(getattr(request.user, 'role', '')).upper()
        return role in [CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN] or request.user.is_superuser


class PrincipalStudentDirectoryView(generics.ListAPIView):
    """
    Read-only institution-wide student directory for Principal. No delete or modify allowed.
    """
    permission_classes = [IsPrincipalReadOnly]
    serializer_class = StudentMasterSerializer
    filter_backends = [DjangoFilterBackend, SearchFilter]
    filterset_fields = ['department', 'course', 'academic_status']
    search_fields = ['admission_number', 'register_number', 'user__first_name', 'user__last_name', 'user__email']

    def get_queryset(self):
        return annotate_student_master_queryset(
            StudentMaster.objects.all().select_related('user', 'department', 'course')
        ).order_by('department__name', 'admission_number')