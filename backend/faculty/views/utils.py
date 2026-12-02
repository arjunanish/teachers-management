from django.db.models import Q
from academics.models import Department, DepartmentHODAssignment, AcademicClass
from ..models import TeacherProfile, ClassTeacherAssignment


def resolve_safe_hod_department(user):
    """Safely resolves the active Department for an HOD user."""
    if not user or not getattr(user, 'is_authenticated', False):
        return None

    assignment = (
        DepartmentHODAssignment.objects.filter(hod=user, is_active=True)
        .select_related('department')
        .first()
    )
    if assignment and assignment.department and getattr(assignment.department, 'is_active', True):
        return assignment.department

    dept = (
        Department.objects.filter(
            Q(hod=user) | Q(headed_departments=user),
            is_active=True
        ).first()
        if hasattr(Department, 'hod')
        else Department.objects.filter(
            headed_departments=user,
            is_active=True
        ).first()
    )
    if dept:
        return dept

    user_dept = getattr(user, 'department', None)
    if user_dept and getattr(user_dept, 'is_active', True):
        return user_dept

    profile = TeacherProfile.objects.filter(user=user).select_related('department').first()
    if profile and profile.department and getattr(profile.department, 'is_active', True):
        return profile.department

    return None


def sync_batch_class_teachers(dept=None):
    """Keeps AcademicClass.class_teacher and ClassTeacherAssignment in sync."""
    qs = AcademicClass.objects.filter(
        is_active=True, class_teacher__isnull=False
    ).select_related('class_teacher__user', 'course__department')
    if dept is not None:
        qs = qs.filter(course__department=dept)

    for ac in qs:
        fac_user = getattr(ac.class_teacher, 'user', None)
        if fac_user:
            ClassTeacherAssignment.objects.get_or_create(
                academic_class=ac,
                defaults={'faculty': fac_user}
            )