"""
backend/common/utils.py

Single source of truth for HOD Department Resolution and Object-Level Scoping.
"""
from rest_framework.exceptions import PermissionDenied
from academics.models import Department, DepartmentHODAssignment


def get_active_hod_department(user, raise_exception=True):
    """
    Returns the active Department instance for the given HOD user.
    Authoritative Source: DepartmentHODAssignment where is_active=True.
    
    Rules:
    1. User must be authenticated.
    2. User role must be 'HOD'.
    3. User account_status must be 'ACTIVE'.
    4. There must exist an active DepartmentHODAssignment record.
    5. Never silently fall back to request.user.department or Department.objects.first().
    """
    if not user or not user.is_authenticated:
        if raise_exception:
            raise PermissionDenied("Authentication credentials were not provided.")
        return None

    if getattr(user, 'role', None) != 'HOD':
        if raise_exception:
            raise PermissionDenied("User does not have HOD role privileges.")
        return None

    if getattr(user, 'account_status', None) != 'ACTIVE':
        if raise_exception:
            raise PermissionDenied("HOD account is not in ACTIVE status.")
        return None

    assignment = DepartmentHODAssignment.objects.filter(
        hod=user,
        is_active=True,
        department__is_active=True
    ).select_related('department').first()

    if not assignment or not assignment.department:
        if raise_exception:
            raise PermissionDenied("No active department assignment found for this HOD. Contact the Principal.")
        return None

    return assignment.department


def get_active_hod_department_id(user, raise_exception=True):
    """Returns the primary key (id) of the active assigned department."""
    dept = get_active_hod_department(user, raise_exception=raise_exception)
    return dept.id if dept else None


def is_hod_of_department(user, department):
    """Verifies whether the given user is the currently active HOD of the specified department."""
    if not user or not department:
        return False
    active_dept = get_active_hod_department(user, raise_exception=False)
    if not active_dept:
        return False
    return active_dept.id == department.id


def ensure_hod_teacher_profile(user, department):
    """
    Ensures that an active HOD has an active TeacherProfile linked to their department.
    Guarantees HODs are eligible for subject allocations, class assignments, and workload views.
    """
    if not user or not department:
        return None
    from faculty.models import TeacherProfile
    profile = TeacherProfile.objects.filter(user=user).first()
    if not profile:
        try:
            profile = TeacherProfile.objects.create(
                user=user,
                department=department,
                employee_id=getattr(user, 'username', f"HOD_{user.id}"),
                is_active=True
            )
        except Exception:
            profile = TeacherProfile.objects.filter(user=user).first()
    else:
        changed = False
        if not profile.is_active:
            profile.is_active = True
            changed = True
        if profile.department_id != department.id:
            profile.department = department
            changed = True
        if changed:
            try:
                profile.save(update_fields=['is_active', 'department', 'updated_at'])
            except Exception:
                pass
    return profile


def get_admin_enabled_semesters_for_class(academic_class, role_key=None):
    """
    Returns sorted list of semester numbers explicitly enabled by System Admin
    for the given AcademicClass (and optional portal role key such as
    'HOD', 'CLASS_TEACHER', 'SUBJECT_TEACHER', 'STUDENT', 'PARENT', 'PRINCIPAL').
    Returns an empty list when Admin has not enabled any semesters or the
    cohort/year is inactive/archived.
    """
    if not academic_class or not getattr(academic_class, 'is_active', True):
        return []

    ay = getattr(academic_class, 'academic_year', None)
    if ay and getattr(ay, 'is_archived', False):
        return []

    raw_active = getattr(academic_class, 'active_semesters', None)
    if not isinstance(raw_active, list) or not raw_active:
        return []

    year_num = getattr(academic_class, 'year_number', None)
    sem_nums = sorted({
        int(s) for s in raw_active
        if str(s).isdigit() and (not year_num or ((int(s) - 1) // 2 + 1) == int(year_num))
    })
    if not sem_nums:
        return []

    if not role_key:
        return sem_nums

    cfg = getattr(academic_class, 'portal_sync_config', None) or {}
    sem_roles = cfg.get('semester_roles') if isinstance(cfg, dict) else None
    if not isinstance(sem_roles, dict):
        return sem_nums

    norm_role = str(role_key).upper().strip()
    allowed = []
    for s in sem_nums:
        roles_for_sem = sem_roles.get(str(s))
        if roles_for_sem is None or norm_role in roles_for_sem:
            allowed.append(s)
    return allowed


def is_semester_enabled_by_admin(academic_class, semester_number, role_key=None):
    """Checks whether a specific semester_number is enabled by Admin for the class/role."""
    if semester_number is None or not str(semester_number).isdigit():
        return False
    return int(semester_number) in get_admin_enabled_semesters_for_class(
        academic_class, role_key=role_key
    )
