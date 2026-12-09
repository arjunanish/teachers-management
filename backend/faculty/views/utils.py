from collections import defaultdict
from django.db.models import Q
from django.utils import timezone
from academics.models import Department, DepartmentHODAssignment, AcademicClass
from ..models import TeacherProfile, ClassTeacherAssignment


def resolve_safe_hod_department(user):
    """Safely resolves the active Department for an HOD user or scoped Principal."""
    if not user or not getattr(user, 'is_authenticated', False):
        return None

    from common.utils import resolve_principal_scoped_department
    scoped = resolve_principal_scoped_department(user)
    if scoped:
        return scoped

    assignment = (
        DepartmentHODAssignment.objects.filter(hod=user, is_active=True)
        .select_related('department')
        .first()
    )
    if assignment and assignment.department and getattr(assignment.department, 'is_active', True):
        return assignment.department

    dept = Department.objects.filter(hod=user, is_active=True).first()
    if dept:
        return dept

    user_dept = getattr(user, 'department', None)
    if user_dept and getattr(user_dept, 'is_active', True):
        return user_dept

    profile = TeacherProfile.objects.filter(user=user).select_related('department').first()
    if profile and profile.department and getattr(profile.department, 'is_active', True):
        return profile.department

    return None


def sync_batch_class_teachers(dept=None, course_id=None, academic_year_id=None):
    """
    Synchronizes Class Teacher assignments across all semester/year classes
    within each (course, academic_year) admission batch so enabling a new
    semester automatically retains the batch's existing Class Teacher.
    """
    qs = AcademicClass.objects.select_related(
        'class_teacher__user', 'course__department', 'academic_year'
    )
    if dept is not None:
        qs = qs.filter(course__department=dept)
    if course_id is not None:
        qs = qs.filter(course_id=course_id)
    if academic_year_id is not None:
        qs = qs.filter(academic_year_id=academic_year_id)

    batches = defaultdict(list)
    class_ids = []
    for ac in qs:
        batches[(ac.course_id, ac.academic_year_id)].append(ac)
        class_ids.append(ac.id)

    if not class_ids:
        return

    assignments_by_class = {}
    assign_qs = (
        ClassTeacherAssignment.objects.filter(academic_class_id__in=class_ids)
        .select_related('faculty')
        .order_by('-updated_at', '-id')
    )
    for assign in assign_qs:
        assignments_by_class[assign.academic_class_id] = assign

    profile_cache = {}
    for (_, _), batch_classes in batches.items():
        batch_assigns = [
            assignments_by_class[ac.id]
            for ac in batch_classes
            if ac.id in assignments_by_class
        ]
        canonical_user = None
        canonical_profile = None

        if batch_assigns:
            # Prefer the most recently updated ClassTeacherAssignment; tie-break by active class and year
            class_map = {ac.id: ac for ac in batch_classes}
            batch_assigns.sort(
                key=lambda a: (
                    getattr(a, 'updated_at', None) or timezone.now(),
                    1 if getattr(class_map.get(a.academic_class_id), 'is_active', False) else 0,
                    getattr(class_map.get(a.academic_class_id), 'year_number', 0) or 0,
                    a.id,
                ),
                reverse=True,
            )
            canonical_user = batch_assigns[0].faculty
            if canonical_user.id not in profile_cache:
                profile_cache[canonical_user.id] = (
                    TeacherProfile.objects.filter(user=canonical_user).first()
                )
            canonical_profile = profile_cache[canonical_user.id]
        else:
            teacher_classes = [ac for ac in batch_classes if ac.class_teacher_id]
            if not teacher_classes:
                continue
            teacher_classes.sort(
                key=lambda c: (1 if c.is_active else 0, c.year_number or 0, c.id),
                reverse=True,
            )
            canonical_profile = teacher_classes[0].class_teacher
            canonical_user = getattr(canonical_profile, 'user', None)

        if not canonical_user:
            continue

        for ac in batch_classes:
            existing_assign = assignments_by_class.get(ac.id)
            if not existing_assign or existing_assign.faculty_id != canonical_user.id:
                ClassTeacherAssignment.objects.update_or_create(
                    academic_class=ac,
                    defaults={'faculty': canonical_user},
                )
            if canonical_profile and ac.class_teacher_id != canonical_profile.id:
                AcademicClass.objects.filter(pk=ac.pk).update(class_teacher=canonical_profile)


def resolve_active_class_for_class_teacher(user, profile=None):
    """
    Resolves the most relevant active, non-archived AcademicClass for a faculty member
    acting as Class Teacher, prioritizing Admin-enabled semesters on the cohort.
    """
    if not user or not getattr(user, 'is_authenticated', False):
        return None

    if profile is None:
        profile = TeacherProfile.objects.filter(user=user).select_related('department').first()

    direct_filter = Q(class_teacher_mapping__faculty=user)
    if profile is not None:
        direct_filter |= Q(class_teacher=profile)

    direct_classes = list(
        AcademicClass.objects.filter(direct_filter)
        .select_related('course__department', 'academic_year')
        .distinct()
    )
    if not direct_classes:
        return None

    batch_pairs = {(ac.course_id, ac.academic_year_id) for ac in direct_classes}
    pair_q = Q()
    for cid, ayid in batch_pairs:
        pair_q |= Q(course_id=cid, academic_year_id=ayid)

    candidates = list(
        AcademicClass.objects.filter(pair_q, is_active=True, academic_year__is_archived=False)
        .select_related('course__department', 'academic_year')
        .distinct()
    )
    if not candidates:
        return None

    today = timezone.localdate()

    def _score_class(ac):
        ay = getattr(ac, 'academic_year', None)
        is_not_past = 1 if (not ay or not ay.end_date or ay.end_date >= today) else 0
        valid_sems = [
            int(s)
            for s in (getattr(ac, 'active_semesters', None) or [])
            if str(s).isdigit() and ((int(s) - 1) // 2 + 1) == (ac.year_number or 1)
        ]
        cfg = getattr(ac, 'portal_sync_config', None) or {}
        sem_roles = cfg.get('semester_roles') if isinstance(cfg, dict) else None
        ct_allowed_sems = []
        if valid_sems:
            for sem in valid_sems:
                allowed = sem_roles.get(str(sem)) if isinstance(sem_roles, dict) else None
                if allowed is None or 'CLASS_TEACHER' in allowed:
                    ct_allowed_sems.append(sem)
        has_ct_allowed = 1 if ct_allowed_sems else 0
        has_enabled = 1 if valid_sems else 0
        is_current_ay = 1 if (ay and getattr(ay, 'is_current', False)) else 0
        max_sem = (
            max(ct_allowed_sems)
            if ct_allowed_sems
            else (max(valid_sems) if valid_sems else (getattr(ac, 'active_semester', None) or 0))
        )
        return (is_not_past, has_ct_allowed, has_enabled, is_current_ay, max_sem, ac.year_number or 0, ac.id)

    candidates.sort(key=_score_class, reverse=True)
    return candidates[0]
