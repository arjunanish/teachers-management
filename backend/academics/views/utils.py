from rest_framework import permissions
from accounts.models import CustomUser
from common.utils import get_active_hod_department
from ..models import Department


def get_safe_hod_department(user):
    dept = None
    try:
        dept = get_active_hod_department(user, raise_exception=False)
    except Exception:
        dept = None

    if not dept and user and user.is_authenticated:
        if hasattr(user, 'headed_departments') and user.headed_departments.exists():
            dept = user.headed_departments.first()
        elif hasattr(user, 'department') and user.department:
            dept = user.department
        elif hasattr(user, 'teacher_profile') and getattr(user.teacher_profile, 'department', None):
            dept = user.teacher_profile.department
        elif (
            getattr(user, 'role', '') in [
                getattr(getattr(CustomUser, 'Role', None), 'ADMIN', 'ADMIN'),
                getattr(getattr(CustomUser, 'Role', None), 'PRINCIPAL', 'PRINCIPAL'),
                'ADMIN',
                'PRINCIPAL',
            ]
            or user.is_superuser
        ):
            dept = Department.objects.filter(is_active=True).first()
    return dept


def get_teacher_display_name(teacher):
    if not teacher:
        return "Unknown Faculty"
    user_obj = getattr(teacher, 'user', teacher)
    if hasattr(user_obj, 'get_full_name') and user_obj.get_full_name():
        return user_obj.get_full_name().strip()
    return getattr(user_obj, 'username', str(user_obj))


class IsHODOrAdminUser(permissions.BasePermission):
    """
    HOD & Admin can read/write; Principal is strictly Read-Only.
    """
    def has_permission(self, request, view):
        if not (request.user and request.user.is_authenticated):
            return False
        user_role = getattr(request.user, 'role', '')
        if request.method in permissions.SAFE_METHODS and user_role == 'PRINCIPAL':
            return True
        allowed_roles = [
            getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD'),
            getattr(getattr(CustomUser, 'Role', None), 'ADMIN', 'ADMIN'),
            'HOD',
            'ADMIN',
        ]
        return user_role in allowed_roles or request.user.is_superuser


class IsAdminOrPrincipalReadOnly(permissions.BasePermission):
    """
    System Admin has full CRUD; Principal & all authenticated users have Read-Only access.
    """
    def has_permission(self, request, view):
        if request.method in permissions.SAFE_METHODS:
            return bool(request.user and request.user.is_authenticated)
        if not (request.user and request.user.is_authenticated):
            return False
        user_role = getattr(request.user, 'role', '')
        return user_role == 'ADMIN' or request.user.is_superuser


class IsAdminOrHODOrReadOnly(permissions.BasePermission):
    """
    Admin and HOD can modify (scoped to dept for HOD); Principal and others are Read-Only.
    """
    def has_permission(self, request, view):
        if request.method in permissions.SAFE_METHODS:
            return bool(request.user and request.user.is_authenticated)
        if not (request.user and request.user.is_authenticated):
            return False
        user_role = getattr(request.user, 'role', '')
        return user_role in ['ADMIN', 'HOD'] or request.user.is_superuser