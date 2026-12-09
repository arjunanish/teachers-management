from django.db import models
from rest_framework.permissions import BasePermission
from .models import CustomUser
from academics.models import Department


class IsInstitutionalAdmin(BasePermission):
    """
    Allows access only to authenticated users with role == 'ADMIN'.
    """
    def has_permission(self, request, view):
        return bool(
            request.user and
            request.user.is_authenticated and
            request.user.role == CustomUser.Role.ADMIN and
            request.user.account_status == CustomUser.AccountStatus.ACTIVE
        )


class IsCollegePrincipal(BasePermission):
    """
    Grants access only to authenticated users with role == 'PRINCIPAL' and status == 'ACTIVE'.
    """
    def has_permission(self, request, view):
        return bool(
            request.user and
            request.user.is_authenticated and
            request.user.role == CustomUser.Role.PRINCIPAL and
            request.user.account_status == CustomUser.AccountStatus.ACTIVE
        )
class IsActiveTeacher(BasePermission):
    """
    Grants access only to authenticated users with role == 'TEACHER' and status == 'ACTIVE'.
    """
    def has_permission(self, request, view):
        return bool(
            request.user and
            request.user.is_authenticated and
            request.user.role == CustomUser.Role.TEACHER and
            request.user.account_status == CustomUser.AccountStatus.ACTIVE and
            hasattr(request.user, 'teacher_profile') and
            request.user.teacher_profile.is_active
        )    


class IsActiveHOD(BasePermission):
    """
    Grants access to active HODs assigned to a Department, or active
    Principal/Admin users explicitly scoped to a Department via X-Department-Id.
    """
    def has_permission(self, request, view):
        if not (
            request.user and
            request.user.is_authenticated and
            request.user.account_status == CustomUser.AccountStatus.ACTIVE
        ):
            return False

        if request.user.role in (CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN) or request.user.is_superuser:
            from common.utils import resolve_principal_scoped_department
            return bool(resolve_principal_scoped_department(request.user, request=request))

        if request.user.role != CustomUser.Role.HOD:
            return False

        return Department.objects.filter(
            models.Q(hod=request.user) |
            models.Q(hod_assignments__hod=request.user, hod_assignments__is_active=True),
            is_active=True
        ).exists()