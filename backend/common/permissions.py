from rest_framework.permissions import BasePermission
from accounts.models import CustomUser
from rest_framework.permissions import SAFE_METHODS
from rest_framework import permissions
from common.utils import get_active_hod_department, resolve_principal_scoped_department


class IsActiveHODUser(permissions.BasePermission):
    """
    Grants access to active HODs with an assigned department, or active
    Principal/Admin users explicitly scoped to an active department via X-Department-Id.
    """
    message = "Access restricted to active Head of Departments with an active department assignment."

    def has_permission(self, request, view):
        if not (request.user and request.user.is_authenticated):
            return False
        if request.user.account_status != CustomUser.AccountStatus.ACTIVE:
            return False

        if request.user.role in (CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN) or request.user.is_superuser:
            dept = resolve_principal_scoped_department(request.user, request=request)
            if not dept:
                return False
            request.hod_department = dept
            return True

        if request.user.role != CustomUser.Role.HOD:
            return False

        dept = get_active_hod_department(request.user, raise_exception=False)
        if not dept:
            return False

        request.hod_department = dept
        return True


class IsActiveHODOfTargetDepartment(permissions.BasePermission):
    """
    Object-level permission ensuring an HOD can only access objects belonging
    to their assigned department.
    """
    message = "You are not authorized to view or modify records from another department."

    def has_object_permission(self, request, view, obj):
        dept = getattr(request, 'hod_department', None) or get_active_hod_department(request.user, raise_exception=False)
        if not dept:
            return False

        # Support various object department relationships
        if hasattr(obj, 'department'):
            return obj.department_id == dept.id
        if hasattr(obj, 'academic_class') and hasattr(obj.academic_class, 'course'):
            return obj.academic_class.course.department_id == dept.id
        if hasattr(obj, 'course'):
            return obj.course.department_id == dept.id
        if hasattr(obj, 'teacher_profile'):
            return obj.teacher_profile.department_id == dept.id
        return False
class IsAdminUserRole(BasePermission):
    def has_permission(self, request, view):
        user = request.user
        return bool(
            user
            and user.is_authenticated
            and (getattr(user, 'role', None) == 'ADMIN' or getattr(user, 'is_superuser', False))
        )

class IsHODUserRole(permissions.BasePermission):
    """
    Allows access to users with HOD role (or ADMIN).
    """
    message = "Access restricted to Head of Department (HOD) role."

    def has_permission(self, request, view):
        if not (request.user and request.user.is_authenticated):
            return False
        return request.user.role in [
            CustomUser.Role.HOD,
            CustomUser.Role.ADMIN,
        ]


class IsHODOrPrincipalReadOnly(permissions.BasePermission):
    """
    Allows HOD and ADMIN full access; grants PRINCIPAL read-only (SAFE_METHODS) oversight.
    """
    message = "Access restricted to HOD or Admin (Principals have read-only oversight)."

    def has_permission(self, request, view):
        if not (request.user and request.user.is_authenticated):
            return False
        role = getattr(request.user, 'role', None)
        if role in [CustomUser.Role.HOD, CustomUser.Role.ADMIN] or getattr(request.user, 'is_superuser', False):
            return True
        if role == CustomUser.Role.PRINCIPAL and request.method in permissions.SAFE_METHODS:
            return True
        return False


class IsTeacherUserRole(BasePermission):
    """Allows access to Teachers, HODs, or Admins."""
    def has_permission(self, request, view):
        return bool(
            request.user and request.user.is_authenticated and 
            request.user.role in [CustomUser.Role.ADMIN, CustomUser.Role.HOD, CustomUser.Role.TEACHER]
        )


class IsStudentUserRole(BasePermission):
    """Allows access only to Students."""
    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.role == CustomUser.Role.STUDENT)


class IsParentUserRole(BasePermission):
    """Allows access only to Parents."""
    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.role == CustomUser.Role.PARENT)

    from rest_framework.permissions import SAFE_METHODS

class IsAdminOrReadOnly(BasePermission):
    """
    Allows read-only access (GET, HEAD, OPTIONS) to any authenticated user.
    Write access (POST, PUT, PATCH, DELETE) is restricted to Admins.
    """
    def has_permission(self, request, view):
        if not (request.user and request.user.is_authenticated):
            return False
        if request.method in SAFE_METHODS:
            return True
        return request.user.role == CustomUser.Role.ADMIN

class IsPrincipalUserRole(permissions.BasePermission):
    """
    Grants access only to authenticated users with role PRINCIPAL and ACTIVE status.
    """
    def has_permission(self, request, view):
        return bool(
            request.user and 
            request.user.is_authenticated and 
            request.user.role == CustomUser.Role.PRINCIPAL and
            request.user.account_status == CustomUser.AccountStatus.ACTIVE
        )


class IsPrincipalOrAdmin(permissions.BasePermission):
    """
    Grants access to either Institutional ADMIN or college PRINCIPAL.
    """
    def has_permission(self, request, view):
        return bool(
            request.user and 
            request.user.is_authenticated and 
            request.user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL] and
            request.user.account_status == CustomUser.AccountStatus.ACTIVE
        )    