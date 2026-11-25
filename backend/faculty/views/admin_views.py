# faculty/views/admin_views.py
from rest_framework import status
from rest_framework.views import APIView
from rest_framework.response import Response
from common.permissions import IsAdminUserRole
from accounts.models import CustomUser
from academics.models import Department, AcademicClass


class AdminSystemOverviewView(APIView):
    permission_classes = [IsAdminUserRole]

    def get(self, request):
        return Response({
            "total_users": CustomUser.objects.filter(is_active=True).count(),
            "total_departments": Department.objects.filter(is_active=True).count(),
            "active_classes": AcademicClass.objects.filter(is_active=True).count(),
        }, status=status.HTTP_200_OK)