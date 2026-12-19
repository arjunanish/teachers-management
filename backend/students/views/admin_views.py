# students/views/admin_views.py
from rest_framework import viewsets
from rest_framework.filters import SearchFilter
from django_filters.rest_framework import DjangoFilterBackend

from common.permissions import IsAdminUserRole
from ..models import StudentMaster
from ..serializers import StudentMasterSerializer, annotate_student_master_queryset


class AdminStudentManagementViewSet(viewsets.ModelViewSet):
    """
    Full CRUD for Institutional System Admin (to be expanded when building Admin portal).
    """
    permission_classes = [IsAdminUserRole]
    serializer_class = StudentMasterSerializer
    queryset = annotate_student_master_queryset(
        StudentMaster.objects.all().select_related('user', 'department', 'course')
    ).order_by('-created_at')
    filter_backends = [DjangoFilterBackend, SearchFilter]
    filterset_fields = ['department', 'course', 'academic_status', 'is_approved']
    search_fields = ['admission_number', 'register_number', 'user__first_name', 'user__last_name', 'user__email']