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
from ..models import AcademicClass, AcademicYear, Course, CourseBasket, Department, Semester


def get_hod_department_scope(user):
    """
    Returns (primary_dept, target_depts_list) for an HOD/Admin/Principal user.
    Preserves strict single-department scoping for standard HODs while supporting
    multi-stream/counterpart departments (e.g., English BA_CE & BA_LIT) under one HOD.
    Returns (None, []) when an HOD has not yet been assigned any department.
    """
    if user and getattr(user, 'role', '') == 'HOD':
        managed = get_hod_managed_departments(user, raise_exception=False)
        if managed:
            return managed[0], managed
        return None, []
    dept = get_safe_hod_department(user)
    return dept, ([dept] if dept else [])


def resolve_college_basket_scope(user, request=None):
    """
    Strictly resolves College Basket / Subject Allocation department scope for the logged-in user.
    Returns (is_privileged_oversight, primary_dept, target_depts_list, deny_reason).
    Non-admin/non-principal users without an assigned department always receive target_depts_list=[]
    with a non-empty deny_reason and must never fall back to other departments' data.
    """
    if not user or not getattr(user, 'is_authenticated', False):
        return False, None, [], "Authentication credentials were not provided."

    user_role = str(getattr(user, 'role', '') or '').upper()
    if getattr(user, 'is_superuser', False) or getattr(user, 'is_staff', False) or user_role in ('ADMIN', 'PRINCIPAL'):
        from common.utils import resolve_principal_scoped_department
        scoped = resolve_principal_scoped_department(user, request=request)
        if scoped:
            return True, scoped, [scoped], None
        return True, None, [], None

    if user_role == 'HOD':
        if getattr(user, 'account_status', None) != 'ACTIVE':
            return False, None, [], "Your HOD account is not active yet."
        managed = get_hod_managed_departments(user, raise_exception=False, request=request)
        if managed:
            return False, managed[0], managed, None
        return (
            False,
            None,
            [],
            "No department has been assigned to your HOD account yet. Wait for the Principal to assign your department.",
        )

    if 'TEACHER' in user_role:
        profile = getattr(user, 'teacher_profile', None)
        dept = getattr(profile, 'department', None) if profile else None
        if dept and getattr(dept, 'is_active', True):
            return False, dept, [dept], None

        # Fallback only to active classes explicitly assigned to this authenticated faculty user
        ct_class = AcademicClass.objects.filter(
            class_teacher_mapping__faculty=user,
            is_active=True,
            course__department__is_active=True,
        ).select_related('course__department').first()
        if not ct_class and profile:
            ct_class = AcademicClass.objects.filter(
                class_teacher=profile,
                is_active=True,
                course__department__is_active=True,
            ).select_related('course__department').first()
        if ct_class and getattr(ct_class.course, 'department', None):
            resolved_dept = ct_class.course.department
            return False, resolved_dept, [resolved_dept], None

        return (
            False,
            None,
            [],
            "No department has been assigned to your faculty account yet. Wait for department assignment.",
        )

    return False, None, [], "You do not have permission to access College Basket records."


def _generate_unique_department_course_code(dept, fallback_prefix='DEPT'):
    base_code = re.sub(r'[^A-Z0-9_]', '', (getattr(dept, 'code', None) or fallback_prefix).upper()) or fallback_prefix
    candidates = [
        base_code[:10],
        f"{base_code[:6]}_PG"[:10] if len(base_code) > 6 else f"{base_code}_CR"[:10],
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
    return f"DP{dept.id}"[:10]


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
                    code=_generate_unique_department_course_code(dept, fallback_prefix='LANG'),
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


def ensure_default_periods_for_academic_year(academic_year):
    """
    Seed standard daily periods (MON-FRI, Periods 1-5) for an AcademicYear only when
    no PeriodDefinition rows exist for that batch yet (fresh PostgreSQL database safety).
    Never overwrites customized college period schedules.
    """
    if not academic_year:
        return 0
    from timetable.models import PeriodDefinition
    if PeriodDefinition.objects.filter(academic_year=academic_year).exists():
        return 0

    default_schedule = [
        (1, dt_mod.time(9, 30), dt_mod.time(10, 25), 'Period 1', False),
        (2, dt_mod.time(10, 25), dt_mod.time(11, 20), 'Period 2', False),
        (3, dt_mod.time(11, 35), dt_mod.time(12, 30), 'Period 3', False),
        (4, dt_mod.time(13, 30), dt_mod.time(14, 25), 'Period 4', False),
        (5, dt_mod.time(14, 25), dt_mod.time(15, 20), 'Period 5', False),
    ]
    created_count = 0
    for day_code in ['MON', 'TUE', 'WED', 'THU', 'FRI']:
        for p_num, s_time, e_time, p_name, is_brk in default_schedule:
            _, created = PeriodDefinition.objects.get_or_create(
                academic_year=academic_year,
                day_of_week=day_code,
                period_number=p_num,
                defaults={
                    'start_time': s_time,
                    'end_time': e_time,
                    'name': p_name,
                    'is_break': is_brk,
                },
            )
            if created:
                created_count += 1
    return created_count


def ensure_department_courses(departments=None, min_semesters=8, academic_level=None):
    """
    Ensure every targeted active Department (Standard or Language) has at least one active Course
    so Admin-enabled batches, cohorts, and College/Department Baskets inherit automatically.
    Respects UG (8-sem) vs PG (4-sem) track boundaries without cross-mixing.
    """
    dept_qs = Department.objects.filter(is_active=True).order_by('id')
    if academic_level in ('UG', 'PG'):
        dept_qs = dept_qs.filter(academic_level=academic_level)
    if departments is not None:
        dept_ids = [getattr(d, 'id', d) for d in departments if d]
        dept_qs = dept_qs.filter(id__in=dept_ids) if dept_ids else Department.objects.none()

    results = []
    ug_depts = [d for d in dept_qs if getattr(d, 'academic_level', 'UG') != 'PG']
    lang_results = ensure_language_department_courses(
        departments=ug_depts, min_semesters=max(6, int(min_semesters or 8))
    ) if ug_depts else []
    lang_by_id = {d.id: (d, info, courses) for d, info, courses in lang_results}

    for dept in dept_qs:
        if dept.id in lang_by_id:
            results.append(lang_by_id[dept.id])
            continue

        dept_level = getattr(dept, 'academic_level', 'UG') or 'UG'
        target_sems = 4 if dept_level == 'PG' else max(6, int(min_semesters or 8))

        cls_info = classify_language_department(dept)
        active_courses = list(Course.objects.filter(department=dept, is_active=True).order_by('id'))
        if not active_courses:
            inactive_course = Course.objects.filter(department=dept).order_by('id').first()
            if inactive_course:
                inactive_course.is_active = True
                inactive_course.academic_level = dept_level
                inactive_course.total_semesters = (
                    min(inactive_course.total_semesters or target_sems, 4)
                    if dept_level == 'PG'
                    else max(inactive_course.total_semesters or 0, target_sems)
                )
                inactive_course.save(update_fields=['is_active', 'academic_level', 'total_semesters', 'updated_at'])
                active_courses = [inactive_course]
            else:
                course = Course.objects.create(
                    department=dept,
                    academic_level=dept_level,
                    code=_generate_unique_department_course_code(dept, fallback_prefix='PG' if dept_level == 'PG' else 'DEPT'),
                    name=dept.name[:100],
                    total_semesters=target_sems,
                    is_active=True,
                )
                active_courses = [course]
        else:
            for course in active_courses:
                updated_fields = []
                if getattr(course, 'academic_level', 'UG') != dept_level:
                    course.academic_level = dept_level
                    updated_fields.append('academic_level')
                if dept_level == 'UG' and (course.total_semesters or 0) < target_sems:
                    course.total_semesters = target_sems
                    updated_fields.append('total_semesters')
                elif dept_level == 'PG' and (not course.total_semesters or course.total_semesters > 4):
                    course.total_semesters = target_sems
                    updated_fields.append('total_semesters')
                if updated_fields:
                    updated_fields.append('updated_at')
                    course.save(update_fields=updated_fields)

        results.append((dept, cls_info, active_courses))

    return results


def _build_institutional_year_state_map(years, target_dept_ids=None):
    """
    Collects college-wide Admin-enabled semester and role toggles per (academic_year_id, year_number)
    strictly within each AcademicYear's UG or PG track boundary.
    """
    all_active_depts = list(Department.objects.filter(is_active=True).order_by('id'))
    all_lang_dept_ids = {
        d.id for d in all_active_depts
        if getattr(d, 'is_language_department', False) or classify_language_department(d).get('is_language_department')
    }

    year_state_map = {}
    max_sem_seen = 6
    target_set = set(target_dept_ids or [])

    for ay in years:
        ay_level = getattr(ay, 'academic_level', 'UG') or 'UG'
        ay_sem_cap = min(
            int(getattr(ay, 'semester_count', None) or (4 if ay_level == 'PG' else 8)),
            4 if ay_level == 'PG' else 8,
        )
        ay_yr_cap = 2 if ay_level == 'PG' else 4

        all_ay_classes = list(
            AcademicClass.objects.filter(academic_year=ay, course__academic_level=ay_level).select_related('course')
        )
        # Prefer standard institutional classes excluding unsynced target departments when building authority state
        if target_set:
            non_target_std = [
                c for c in all_ay_classes
                if getattr(c.course, 'department_id', None) not in all_lang_dept_ids
                and getattr(c.course, 'department_id', None) not in target_set
            ]
            non_target_any = [
                c for c in all_ay_classes
                if getattr(c.course, 'department_id', None) not in target_set
            ]
        else:
            non_target_std = [
                c for c in all_ay_classes
                if getattr(c.course, 'department_id', None) not in all_lang_dept_ids
            ]
            non_target_any = all_ay_classes

        authority_pool = non_target_std or non_target_any or all_ay_classes

        by_yr = {}
        for cls in authority_pool:
            if 1 <= (cls.year_number or 1) <= ay_yr_cap:
                by_yr.setdefault(cls.year_number, []).append(cls)

        all_by_yr = {}
        for cls in all_ay_classes:
            if 1 <= (cls.year_number or 1) <= ay_yr_cap:
                all_by_yr.setdefault(cls.year_number, []).append(cls)

        active_basket_sems_by_yr = {}
        for sem_num in CourseBasket.objects.filter(
            academic_class__academic_year=ay,
            academic_class__course__academic_level=ay_level,
            semester_number__lte=ay_sem_cap,
            is_active=True,
        ).values_list('semester_number', flat=True).distinct():
            if sem_num and 1 <= int(sem_num) <= ay_sem_cap:
                yr_val = max(1, min(ay_yr_cap, (int(sem_num) - 1) // 2 + 1))
                active_basket_sems_by_yr.setdefault(yr_val, set()).add(int(sem_num))

        candidate_years = sorted(set(by_yr.keys()) | set(all_by_yr.keys()) | set(active_basket_sems_by_yr.keys()))
        for yr in candidate_years:
            yr_auth = by_yr.get(yr, []) or all_by_yr.get(yr, [])
            source_classes = [c for c in yr_auth if c.is_active]
            has_authority = bool(yr_auth)

            enabled_sems = set()
            sem_roles = {}
            u_start_date = None
            for cls in source_classes:
                if isinstance(cls.active_semesters, list):
                    for s in cls.active_semesters:
                        if str(s).isdigit() and 1 <= int(s) <= ay_sem_cap and ((int(s) - 1) // 2 + 1) == yr:
                            enabled_sems.add(int(s))
                cfg = cls.portal_sync_config or {}
                raw_roles = cfg.get('semester_roles', {}) if isinstance(cfg, dict) else {}
                if isinstance(raw_roles, dict):
                    for k, v in raw_roles.items():
                        if str(k).isdigit() and 1 <= int(k) <= ay_sem_cap and ((int(k) - 1) // 2 + 1) == yr and isinstance(v, list):
                            existing_r = sem_roles.get(str(k), [])
                            sem_roles[str(k)] = list(dict.fromkeys([*existing_r, *v]))
                if cls.university_start_date and (u_start_date is None or cls.university_start_date > u_start_date):
                    u_start_date = cls.university_start_date

            # Union active CourseBaskets if class active_semesters was not populated
            if not enabled_sems and yr in active_basket_sems_by_yr:
                enabled_sems.update(active_basket_sems_by_yr[yr])

            default_roles = ['HOD', 'PRINCIPAL', 'CLASS_TEACHER', 'SUBJECT_TEACHER', 'STUDENT', 'PARENT']
            sem_roles = {str(s): sem_roles.get(str(s), default_roles) for s in sorted(enabled_sems)}
            if enabled_sems:
                max_sem_seen = max(max_sem_seen, max(enabled_sems))

            if has_authority or enabled_sems:
                year_state_map[(ay.id, yr)] = (ay, enabled_sems, sem_roles, u_start_date, has_authority)

    return year_state_map, max_sem_seen


def sync_departments_with_admin_semesters(academic_year=None, departments=None, ensure_baskets=True):
    """
    Synchronize target active Departments (Standard or Language) with Admin batch, semester,
    role-visibility, and College Basket toggles strictly within matching UG or PG tracks.
    """
    if academic_year is not None:
        years = [academic_year] if not getattr(academic_year, 'is_archived', False) else []
    else:
        years = list(AcademicYear.objects.filter(is_archived=False).order_by('-start_date', '-id'))

    if not years:
        return []

    dept_qs = Department.objects.filter(is_active=True).order_by('id')
    if departments is not None:
        req_ids = [getattr(d, 'id', d) for d in departments if d]
        target_depts = list(dept_qs.filter(id__in=req_ids)) if req_ids else []
    else:
        target_depts = list(dept_qs)

    if not target_depts:
        return []

    target_dept_ids = {d.id for d in target_depts}
    year_state_map, max_sem_seen = _build_institutional_year_state_map(years, target_dept_ids=target_dept_ids)

    has_any_enabled = any(bool(entry[1]) for entry in year_state_map.values())
    has_deactivations = any(bool(entry[4] and not entry[1]) for entry in year_state_map.values())
    if not has_any_enabled and not has_deactivations and not ensure_baskets:
        return []

    if has_any_enabled or ensure_baskets:
        dept_bundles = ensure_department_courses(departments=target_depts, min_semesters=max(8, max_sem_seen))
    else:
        dept_bundles = [
            (d, classify_language_department(d), list(Course.objects.filter(department=d, is_active=True).order_by('id')))
            for d in target_depts
        ]
    if not dept_bundles:
        return []

    synced_classes = []
    class_fields = {f.name for f in AcademicClass._meta.get_fields()}
    basket_fields = {f.name for f in CourseBasket._meta.get_fields()}
    now_aware = timezone.now()

    with transaction.atomic():
        for (_ay_id, yr), (ay, enabled_sems, sem_roles, u_start_date, _has_auth) in year_state_map.items():
            ay_level = getattr(ay, 'academic_level', 'UG') or 'UG'
            sorted_sems = sorted(list(enabled_sems))
            if sorted_sems:
                ensure_default_periods_for_academic_year(ay)
            reg_start = timezone.make_aware(dt_mod.datetime.combine(ay.start_date, dt_mod.time.min)) if ay.start_date else now_aware
            reg_end = timezone.make_aware(dt_mod.datetime.combine(ay.end_date, dt_mod.time.max)) if ay.end_date else (reg_start + dt_mod.timedelta(days=180))
            if reg_end <= reg_start:
                reg_end = reg_start + dt_mod.timedelta(days=180)

            all_roles_active = set()
            for r_list in sem_roles.values():
                if isinstance(r_list, list):
                    all_roles_active.update(r_list)

            for dept, _cls_info, courses in dept_bundles:
                dept_level = getattr(dept, 'academic_level', 'UG') or 'UG'
                # Strictly isolate UG and PG pools: never pair a UG department with a PG batch or vice versa
                if dept_level != ay_level:
                    continue
                for course in courses:
                    course_level = getattr(course, 'academic_level', dept_level) or dept_level
                    if course_level != ay_level:
                        continue
                    existing_cls = AcademicClass.objects.filter(
                        academic_year=ay,
                        course=course,
                        year_number=yr,
                    ).first()

                    if not sorted_sems:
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

                    target_cfg_flags = {
                        'hod': 'HOD' in all_roles_active,
                        'principal': 'PRINCIPAL' in all_roles_active,
                        'faculty': ('CLASS_TEACHER' in all_roles_active or 'SUBJECT_TEACHER' in all_roles_active),
                        'student': 'STUDENT' in all_roles_active,
                        'parent': 'PARENT' in all_roles_active,
                        'semester_roles': sem_roles,
                    }

                    if not existing_cls:
                        create_kwargs = {
                            'academic_year': ay,
                            'course': course,
                            'year_number': yr,
                            'is_active': True,
                        }
                        if 'academic_level' in class_fields:
                            create_kwargs['academic_level'] = ay_level
                        if 'active_semesters' in class_fields:
                            create_kwargs['active_semesters'] = sorted_sems
                        if 'active_semester' in class_fields:
                            create_kwargs['active_semester'] = max(sorted_sems)
                        if 'university_start_date' in class_fields and u_start_date:
                            create_kwargs['university_start_date'] = u_start_date
                        if 'portal_sync_config' in class_fields:
                            create_kwargs['portal_sync_config'] = target_cfg_flags
                        existing_cls = AcademicClass.objects.create(**create_kwargs)
                    else:
                        existing_cfg = dict(existing_cls.portal_sync_config or {})
                        existing_roles = existing_cfg.get('semester_roles', {}) if isinstance(existing_cfg, dict) else {}
                        needs_update = (
                            not existing_cls.is_active
                            or getattr(existing_cls, 'academic_level', 'UG') != ay_level
                            or sorted([int(s) for s in (existing_cls.active_semesters or []) if str(s).isdigit()]) != sorted_sems
                            or existing_roles != sem_roles
                            or existing_cls.active_semester != max(sorted_sems)
                            or (u_start_date and existing_cls.university_start_date != u_start_date)
                        )
                        if needs_update:
                            existing_cfg.update(target_cfg_flags)
                            update_kwargs = {'is_active': True}
                            if 'academic_level' in class_fields:
                                update_kwargs['academic_level'] = ay_level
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

                    for sem_num in sorted_sems:
                        Semester.objects.update_or_create(
                            course=course,
                            semester_number=sem_num,
                            defaults={'is_active': True, 'academic_level': course_level},
                        )

                    if ensure_baskets:
                        for sem_num in sorted_sems:
                            existing_basket = CourseBasket.objects.filter(
                                academic_class=existing_cls,
                                semester_number=sem_num,
                            ).order_by('-is_active', 'id').first()
                            if existing_basket:
                                if not existing_basket.is_active:
                                    existing_basket.is_active = True
                                    existing_basket.save(update_fields=['is_active', 'updated_at'])
                            else:
                                cb_kwargs = {
                                    'academic_class': existing_cls,
                                    'semester_number': sem_num,
                                    'name': f"{course.code} Semester {sem_num} Basket",
                                    'required_courses_count': 6 if sem_num >= 4 else 4,
                                    'is_active': True,
                                }
                                if 'registration_start' in basket_fields:
                                    cb_kwargs['registration_start'] = reg_start
                                if 'registration_end' in basket_fields:
                                    cb_kwargs['registration_end'] = reg_end
                                CourseBasket.objects.create(**cb_kwargs)

    return synced_classes


def sync_language_departments_with_admin_semesters(academic_year=None, departments=None, ensure_baskets=False):
    """
    Mirror System Admin's active batch & semester governance onto all active Language
    Departments (English, Malayalam, Hindi, Arabic, and any is_language_department=True dept).
    """
    all_active_depts = list(Department.objects.filter(is_active=True).order_by('id'))
    all_lang_depts = [
        d for d in all_active_depts
        if getattr(d, 'is_language_department', False) or classify_language_department(d).get('is_language_department')
    ]
    if departments is not None:
        req_ids = {getattr(d, 'id', d) for d in departments if d}
        target_depts = [d for d in all_lang_depts if d.id in req_ids]
    else:
        target_depts = all_lang_depts

    if not target_depts:
        return []
    return sync_departments_with_admin_semesters(
        academic_year=academic_year,
        departments=target_depts,
        ensure_baskets=ensure_baskets,
    )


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
        user_role = getattr(user, 'role', '')
        if hasattr(user, 'headed_departments') and user.headed_departments.exists():
            dept = user.headed_departments.filter(is_active=True).first()
        elif user_role != 'HOD' and hasattr(user, 'department') and user.department:
            dept = user.department
        elif user_role != 'HOD' and hasattr(user, 'teacher_profile') and getattr(user.teacher_profile, 'department', None):
            dept = user.teacher_profile.department
        elif (
            user_role in [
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


def cleanup_superseded_assignments(old_assignments, replacement_by_target=None):
    """
    Cleans up TimetableSlot and TeacherAssignment rows when existing faculty allocations
    are replaced or removed in Faculty Allocation:
    - Active slots whose replacement assignment is active/approved and clash-free are rebound
      smoothly to the new TeacherAssignment; clashing/unreplaced slots without attendance history
      are deleted (or archived if attendance sessions exist).
    - Superseded TeacherAssignment rows with no historical attendance/grading/logbook/slot
      references are deleted from PostgreSQL; referenced historical rows are deactivated.
    """
    from django.apps import apps
    from django.db.models import Q

    old_list = list(old_assignments) if old_assignments else []
    if not old_list:
        return 0

    replacement_by_target = replacement_by_target or {}
    TimetableSlot = apps.get_model('timetable', 'TimetableSlot')
    AttendanceSession = None
    Assessment = None
    FYUGPMarkRecord = None
    DigitalLogBookEntry = None
    for app_label, model_name in [
        ('attendance', 'AttendanceSession'),
        ('grading', 'Assessment'),
        ('grading', 'FYUGPMarkRecord'),
        ('attendance', 'DigitalLogBookEntry'),
    ]:
        try:
            m = apps.get_model(app_label, model_name)
            if model_name == 'AttendanceSession':
                AttendanceSession = m
            elif model_name == 'Assessment':
                Assessment = m
            elif model_name == 'FYUGPMarkRecord':
                FYUGPMarkRecord = m
            elif model_name == 'DigitalLogBookEntry':
                DigitalLogBookEntry = m
        except LookupError:
            pass

    cleaned_count = 0
    for old_ta in old_list:
        old_target_key = (getattr(old_ta, 'target_department_id', None), getattr(old_ta, 'target_course_id', None))
        repl = (
            replacement_by_target.get(old_target_key)
            or replacement_by_target.get(getattr(old_ta, 'target_department_id', None))
        )
        if not repl and getattr(old_ta, 'target_department_id', None) is None and len(replacement_by_target) == 1:
            only_repl = next(iter(replacement_by_target.values()))
            if getattr(only_repl, 'is_active', False) and getattr(only_repl, 'approval_status', 'APPROVED') in ('APPROVED', 'ACTIVE', '', None):
                repl = only_repl

        if TimetableSlot:
            linked_slots = list(
                TimetableSlot.objects.filter(teacher_assignment_id=old_ta.id).select_related('period')
            )
            for sl in linked_slots:
                can_rebind = bool(
                    sl.is_active
                    and repl
                    and repl.id != old_ta.id
                    and getattr(repl, 'is_active', False)
                    and getattr(repl, 'approval_status', 'APPROVED') in ('APPROVED', 'ACTIVE', '', None)
                    and sl.period_id
                )
                if can_rebind:
                    clash_exists = TimetableSlot.objects.filter(
                        period__day_of_week=sl.period.day_of_week,
                        period__period_number=sl.period.period_number,
                        teacher_assignment__teacher_id=repl.teacher_id,
                        teacher_assignment__is_active=True,
                        is_active=True,
                    ).exclude(pk=sl.pk).exists()
                    if not clash_exists:
                        sl.teacher_assignment = repl
                        sl.save(update_fields=['teacher_assignment', 'updated_at'])
                        continue

                has_slot_sessions = bool(
                    AttendanceSession and AttendanceSession.objects.filter(timetable_slot_id=sl.id).exists()
                )
                if has_slot_sessions:
                    if sl.is_active:
                        sl.is_active = False
                        sl.save(update_fields=['is_active', 'updated_at'])
                else:
                    sl.delete()

        has_refs = False
        if TimetableSlot and TimetableSlot.objects.filter(teacher_assignment_id=old_ta.id).exists():
            has_refs = True
        if not has_refs and AttendanceSession and AttendanceSession.objects.filter(assignment_id=old_ta.id).exists():
            has_refs = True
        if not has_refs and Assessment and Assessment.objects.filter(assignment_id=old_ta.id).exists():
            has_refs = True
        if not has_refs and FYUGPMarkRecord and FYUGPMarkRecord.objects.filter(assignment_id=old_ta.id).exists():
            has_refs = True
        if not has_refs and DigitalLogBookEntry and DigitalLogBookEntry.objects.filter(assignment_id=old_ta.id).exists():
            has_refs = True

        if not has_refs:
            old_ta.delete()
        else:
            old_ta.is_active = False
            old_ta.is_primary = False
            if old_ta.approval_status in ('PENDING', 'DRAFT'):
                old_ta.approval_status = 'REJECTED'
                old_ta.save(update_fields=['is_active', 'is_primary', 'approval_status', 'updated_at'])
            else:
                old_ta.save(update_fields=['is_active', 'is_primary', 'updated_at'])
        cleaned_count += 1

    return cleaned_count