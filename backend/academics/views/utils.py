import datetime as dt_mod
import re
from django.db import transaction
from django.utils import timezone
from rest_framework import permissions
from accounts.models import CustomUser
from common.utils import (
    classify_language_department,
    ensure_english_department_streams,
    get_active_hod_department,
    get_hod_managed_departments,
)
from ..models import AcademicClass, AcademicYear, Course, CourseBasket, Department


def get_hod_department_scope(user):
    """
    Returns (primary_dept, target_depts_list) for an HOD/Admin/Principal user.
    Preserves strict single-department scoping for standard HODs while supporting
    multi-stream/counterpart departments (e.g., English BA_CE & BA_LIT) under one HOD.
    """
    if user and getattr(user, 'role', '') == 'HOD':
        managed = get_hod_managed_departments(user, raise_exception=False)
        if managed:
            return managed[0], managed
    dept = get_safe_hod_department(user)
    return dept, ([dept] if dept else [])


def _generate_unique_language_course_code(dept):
    base_code = re.sub(r'[^A-Z0-9_]', '', (getattr(dept, 'code', None) or 'LANG').upper()) or 'LANG'
    candidates = [
        base_code[:10],
        f"{base_code[:6]}_LG"[:10],
        f"{base_code[:5]}_LNG"[:10],
    ]
    for cand in candidates:
        if not Course.objects.filter(code__iexact=cand).exists():
            return cand
    prefix = f"{base_code[:4]}_{dept.id}"[:10]
    if not Course.objects.filter(code__iexact=prefix).exists():
        return prefix
    idx = 1
    while idx < 100:
        cand = f"{base_code[:3]}{dept.id}_{idx}"[:10]
        if not Course.objects.filter(code__iexact=cand).exists():
            return cand
        idx += 1
    return f"LG{dept.id}"[:10]


def ensure_language_department_courses(departments=None, min_semesters=6):
    """
    Ensure every targeted active Language Department (English, Malayalam, Hindi, Arabic, etc.)
    has active Course records so Admin batch/semester toggles and HOD baskets attach cleanly.
    Returns list of (department, lang_meta_dict, list_of_active_courses).
    """
    dept_qs = Department.objects.filter(is_active=True).order_by('id')
    if departments is not None:
        dept_ids = [getattr(d, 'id', d) for d in departments if d]
        dept_qs = dept_qs.filter(id__in=dept_ids) if dept_ids else Department.objects.none()

    results = []
    min_sems = max(6, int(min_semesters or 6))

    for dept in dept_qs:
        cls_info = classify_language_department(dept)
        is_lang = bool(getattr(dept, 'is_language_department', False) or cls_info.get('is_language_department'))
        if not is_lang:
            continue

        if not dept.is_language_department:
            dept.is_language_department = True
            dept.save(update_fields=['is_language_department', 'updated_at'])

        if cls_info.get('is_english_department'):
            streams = ensure_english_department_streams(dept, hod_user=getattr(dept, 'hod', None))
            active_courses = list(Course.objects.filter(department=dept, is_active=True).order_by('id'))
            if not active_courses and streams:
                active_courses = [c for c in streams if getattr(c, 'is_active', True)]
        else:
            active_courses = list(Course.objects.filter(department=dept, is_active=True).order_by('id'))
            if not active_courses:
                course = Course.objects.create(
                    department=dept,
                    code=_generate_unique_language_course_code(dept),
                    name=f"{dept.name} Language"[:100],
                    total_semesters=min_sems,
                    is_active=True,
                )
                active_courses = [course]

        for course in active_courses:
            if (course.total_semesters or 0) < min_sems:
                course.total_semesters = min_sems
                course.save(update_fields=['total_semesters', 'updated_at'])

        results.append((dept, cls_info, active_courses))

    return results


def sync_language_departments_with_admin_semesters(academic_year=None, departments=None, ensure_baskets=False):
    """
    Mirror System Admin's active batch & semester governance onto all active Language
    Departments (English, Malayalam, Hindi, Arabic, and any is_language_department=True dept).
    No-ops quickly when already synchronized.
    """
    if academic_year is not None:
        years = [academic_year] if not getattr(academic_year, 'is_archived', False) else []
    else:
        years = list(AcademicYear.objects.filter(is_archived=False).order_by('-start_date', '-id'))

    if not years:
        return []

    all_active_depts = list(Department.objects.filter(is_active=True).order_by('id'))
    all_lang_dept_ids = {
        d.id for d in all_active_depts
        if getattr(d, 'is_language_department', False) or classify_language_department(d).get('is_language_department')
    }

    if departments is not None:
        req_ids = {getattr(d, 'id', d) for d in departments if d}
        target_depts = [d for d in all_active_depts if d.id in req_ids and d.id in all_lang_dept_ids]
    else:
        target_depts = [d for d in all_active_depts if d.id in all_lang_dept_ids]

    if not target_depts:
        return []

    # Build institutional governance snapshot per (academic_year_id, year_number)
    year_state_map = {}
    max_sem_seen = 6

    for ay in years:
        std_classes = list(
            AcademicClass.objects.filter(academic_year=ay)
            .exclude(course__department_id__in=all_lang_dept_ids)
        )
        lang_classes_all = list(
            AcademicClass.objects.filter(academic_year=ay, course__department_id__in=all_lang_dept_ids)
        )

        # Group classes by year_number
        std_by_yr = {}
        for cls in std_classes:
            std_by_yr.setdefault(cls.year_number, []).append(cls)

        lang_by_yr = {}
        for cls in lang_classes_all:
            lang_by_yr.setdefault(cls.year_number, []).append(cls)

        candidate_years = sorted(set(std_by_yr.keys()) | set(lang_by_yr.keys()))
        for yr in candidate_years:
            yr_std = std_by_yr.get(yr, [])
            yr_lang = lang_by_yr.get(yr, [])

            if yr_std:
                source_classes = [c for c in yr_std if c.is_active]
                has_std_authority = True
            else:
                source_classes = [c for c in yr_lang if c.is_active]
                has_std_authority = False

            enabled_sems = set()
            sem_roles = {}
            u_start_date = None
            for cls in source_classes:
                if isinstance(cls.active_semesters, list):
                    for s in cls.active_semesters:
                        if str(s).isdigit() and ((int(s) - 1) // 2 + 1) == yr:
                            enabled_sems.add(int(s))
                cfg = cls.portal_sync_config or {}
                raw_roles = cfg.get('semester_roles', {}) if isinstance(cfg, dict) else {}
                if isinstance(raw_roles, dict):
                    for k, v in raw_roles.items():
                        if str(k).isdigit() and ((int(k) - 1) // 2 + 1) == yr and isinstance(v, list):
                            existing_r = sem_roles.get(str(k), [])
                            merged_r = list(dict.fromkeys([*existing_r, *v]))
                            sem_roles[str(k)] = merged_r
                if cls.university_start_date and (u_start_date is None or cls.university_start_date > u_start_date):
                    u_start_date = cls.university_start_date

            # Keep only sem_roles entries for active enabled_sems
            sem_roles = {str(s): sem_roles.get(str(s), ['HOD', 'PRINCIPAL', 'CLASS_TEACHER', 'SUBJECT_TEACHER', 'STUDENT', 'PARENT']) for s in sorted(enabled_sems)}
            if enabled_sems:
                max_sem_seen = max(max_sem_seen, max(enabled_sems))

            if has_std_authority or enabled_sems:
                year_state_map[(ay.id, yr)] = (ay, enabled_sems, sem_roles, u_start_date, has_std_authority)

    has_any_enabled = any(bool(entry[1]) for entry in year_state_map.values())
    if not has_any_enabled and not ensure_baskets:
        # Still deactivate stale language classes if standard classes turned everything off
        stale_deactivations = False
        for (ay_id, yr), (ay, enabled_sems, sem_roles, u_start_date, has_std_authority) in year_state_map.items():
            if has_std_authority and not enabled_sems:
                stale_deactivations = True
                break
        if not stale_deactivations:
            return []

    lang_bundles = ensure_language_department_courses(departments=target_depts, min_semesters=max_sem_seen)
    if not lang_bundles:
        return []

    synced_classes = []
    class_fields = {f.name for f in AcademicClass._meta.get_fields()}
    now_aware = timezone.now()

    with transaction.atomic():
        for (ay_id, yr), (ay, enabled_sems, sem_roles, u_start_date, has_std_authority) in year_state_map.items():
            sorted_sems = sorted(list(enabled_sems))
            reg_start = timezone.make_aware(dt_mod.datetime.combine(ay.start_date, dt_mod.time.min)) if ay.start_date else now_aware
            reg_end = timezone.make_aware(dt_mod.datetime.combine(ay.end_date, dt_mod.time.max)) if ay.end_date else (reg_start + dt_mod.timedelta(days=180))
            if reg_end <= reg_start:
                reg_end = reg_start + dt_mod.timedelta(days=180)

            for _dept, _cls_info, courses in lang_bundles:
                for course in courses:
                    existing_cls = AcademicClass.objects.filter(
                        academic_year=ay,
                        course=course,
                        year_number=yr,
                    ).first()

                    if not sorted_sems:
                        # Admin disabled all semesters for this (batch, year); sync disabled state cleanly
                        if existing_cls and (existing_cls.is_active or existing_cls.active_semesters):
                            update_kwargs = {'is_active': False}
                            if 'active_semesters' in class_fields:
                                update_kwargs['active_semesters'] = []
                            if 'active_semester' in class_fields:
                                update_kwargs['active_semester'] = None
                            if 'portal_sync_config' in class_fields:
                                cfg = dict(existing_cls.portal_sync_config or {})
                                cfg['semester_roles'] = {}
                                update_kwargs['portal_sync_config'] = cfg
                            AcademicClass.objects.filter(pk=existing_cls.pk).update(**update_kwargs)
                        continue

                    if not existing_cls:
                        create_kwargs = {
                            'academic_year': ay,
                            'course': course,
                            'year_number': yr,
                            'is_active': True,
                        }
                        if 'active_semesters' in class_fields:
                            create_kwargs['active_semesters'] = sorted_sems
                        if 'active_semester' in class_fields:
                            create_kwargs['active_semester'] = max(sorted_sems)
                        if 'university_start_date' in class_fields and u_start_date:
                            create_kwargs['university_start_date'] = u_start_date
                        if 'portal_sync_config' in class_fields:
                            create_kwargs['portal_sync_config'] = {'semester_roles': sem_roles}
                        existing_cls = AcademicClass.objects.create(**create_kwargs)
                    else:
                        existing_cfg = dict(existing_cls.portal_sync_config or {})
                        existing_roles = existing_cfg.get('semester_roles', {}) if isinstance(existing_cfg, dict) else {}
                        needs_update = (
                            not existing_cls.is_active
                            or sorted([int(s) for s in (existing_cls.active_semesters or []) if str(s).isdigit()]) != sorted_sems
                            or existing_roles != sem_roles
                            or existing_cls.active_semester != max(sorted_sems)
                            or (u_start_date and existing_cls.university_start_date != u_start_date)
                        )
                        if needs_update:
                            existing_cfg['semester_roles'] = sem_roles
                            update_kwargs = {
                                'is_active': True,
                            }
                            if 'active_semesters' in class_fields:
                                update_kwargs['active_semesters'] = sorted_sems
                            if 'active_semester' in class_fields:
                                update_kwargs['active_semester'] = max(sorted_sems)
                            if 'portal_sync_config' in class_fields:
                                update_kwargs['portal_sync_config'] = existing_cfg
                            if 'university_start_date' in class_fields and u_start_date:
                                update_kwargs['university_start_date'] = u_start_date
                            AcademicClass.objects.filter(pk=existing_cls.pk).update(**update_kwargs)

                    synced_classes.append(existing_cls)

                    if ensure_baskets:
                        for sem_num in sorted_sems:
                            if not CourseBasket.objects.filter(academic_class=existing_cls, semester_number=sem_num).exists():
                                CourseBasket.objects.create(
                                    academic_class=existing_cls,
                                    semester_number=sem_num,
                                    name=f"Semester {sem_num} Basket - 2024 scheme",
                                    registration_start=reg_start,
                                    registration_end=reg_end,
                                    required_courses_count=6 if sem_num >= 4 else 4,
                                    is_active=True,
                                )

    return synced_classes


def get_safe_hod_department(user):
    from common.utils import resolve_principal_scoped_department
    scoped = resolve_principal_scoped_department(user)
    if scoped:
        return scoped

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