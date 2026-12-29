from datetime import date, timedelta
from django.db import transaction
from django.utils import timezone
from django.db.models import Count, Q
from django.core.exceptions import ValidationError
from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied

from accounts.models import CustomUser
from academics.models import AcademicClass, CourseBasket
from faculty.models import (
    ApprovalStatusChoices,
    ClassTeacherAssignment,
    FacultyLeaveRequest,
    FacultyLeaveSubstitution,
    TeacherAssignment,
)
from common.utils import get_active_hod_department, get_admin_enabled_semesters_for_class
from timetable.models import TimetableSlot
from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment
from ..models import AttendanceSession, AttendanceRecord
from ..serializers import (
    AttendanceSessionSerializer,
    BulkAttendanceCreateSerializer,
)
from ..services import (
    DAY_TO_CODE,
    get_configured_periods_for_date,
    is_session_editable_by_teacher,
    resolve_period_leave_authority,
    resolve_period_timing,
    resolve_substitution_context,
    resolve_timetable_periods_for_assignment,
    sync_digital_logbook_entry,
)


def _is_assignment_semester_enabled_by_admin(assignment, role_key=None):
    """
    Checks whether an assignment's resolved semester is currently enabled by Admin.
    Respects unconfigured legacy unit-test fixtures that omit governance settings.
    """
    if not assignment or not getattr(assignment, 'academic_class', None):
        return False

    ac = assignment.academic_class
    if getattr(ac, 'is_active', True) is False:
        return False
    ay = getattr(ac, 'academic_year', None)
    if ay and getattr(ay, 'is_archived', False):
        return False

    sem_num = _resolve_assignment_semester(assignment)
    has_gov_cfg = bool(
        getattr(ac, 'active_semesters', None)
        or getattr(ac, 'active_semester', None) is not None
        or getattr(ac, 'portal_sync_config', None)
    )
    enabled_sems = get_admin_enabled_semesters_for_class(ac, role_key=role_key)

    if (
        sem_num not in enabled_sems
        and getattr(assignment, 'target_department_id', None)
        and getattr(getattr(ac, 'course', None), 'department', None)
        and ac.course.department.is_language_department
    ):
        target_cls_qs = AcademicClass.objects.filter(
            course__department_id=assignment.target_department_id,
            academic_year_id=ac.academic_year_id,
            is_active=True,
        )
        for tc in target_cls_qs:
            if getattr(tc, 'active_semesters', None) or getattr(tc, 'active_semester', None) is not None or getattr(tc, 'portal_sync_config', None):
                has_gov_cfg = True
            if sem_num in get_admin_enabled_semesters_for_class(tc, role_key=role_key):
                return True

    if not has_gov_cfg:
        return True

    return sem_num in enabled_sems


def _get_class_teacher_owned_classes(user):
    """Returns active AcademicClass records assigned to `user` as Class Teacher."""
    if not user or not getattr(user, 'is_authenticated', False):
        return AcademicClass.objects.none()
    return AcademicClass.objects.filter(
        Q(class_teacher__user=user) | Q(class_teacher_mapping__faculty=user),
        is_active=True,
        academic_year__is_archived=False,
    ).select_related('course__department', 'academic_year').distinct()


def _get_class_teacher_batch_classes(user, requested_class_id=None):
    """
    Resolves the Class Teacher's active section/class and all active cohorts in that batch.
    Raises PermissionDenied if an explicit unowned class_id is requested.
    """
    owned_qs = _get_class_teacher_owned_classes(user)
    ct_class = None
    if requested_class_id is not None and str(requested_class_id).strip().isdigit():
        ct_class = owned_qs.filter(id=int(requested_class_id)).first()
        if not ct_class:
            raise PermissionDenied("You do not have Class Teacher access to the requested academic class.")
    else:
        from faculty.views.utils import resolve_active_class_for_class_teacher
        ct_class = resolve_active_class_for_class_teacher(user, getattr(user, 'teacher_profile', None))
        if ct_class and (not ct_class.course_id or not ct_class.academic_year_id):
            ct_class = owned_qs.first()

    if not ct_class:
        return None, []

    ct_batch_classes = list(
        AcademicClass.objects.filter(
            course_id=ct_class.course_id,
            academic_year_id=ct_class.academic_year_id,
            is_active=True,
        ).select_related('course__department', 'academic_year')
    )
    return ct_class, ct_batch_classes


def _class_teacher_assignment_scope_q(ct_class, ct_batch_classes, target_semester=None):
    """
    Builds a TeacherAssignment Q filter strictly scoped to the Class Teacher's assigned
    class/section, optional target semester, and active subjects registered by students
    enrolled in that section. Excludes unrelated Subject Teacher assignments and other cohorts.
    """
    if not ct_class or not ct_batch_classes:
        return Q(pk__in=[])

    scoped_classes = list(ct_batch_classes)
    if target_semester is not None:
        target_yr = (int(target_semester) - 1) // 2 + 1
        yr_matches = [c for c in scoped_classes if getattr(c, 'year_number', None) == target_yr]
        if yr_matches:
            scoped_classes = yr_matches

    ct_dept_id = ct_class.course.department_id if ct_class.course else None
    batch_class_ids = [c.id for c in scoped_classes]

    # 1. Direct assignments on this section/cohort (excluding shared allocations aimed strictly at other departments)
    scope_q = Q(academic_class_id__in=batch_class_ids) & (
        Q(target_department__isnull=True)
        | (Q(target_department_id=ct_dept_id) if ct_dept_id else Q(pk__in=[]))
    )

    # 2. Outward shared assignments explicitly targeting this Class Teacher's department/course in same batch
    if ct_dept_id:
        scope_q |= Q(
            target_department_id=ct_dept_id,
            academic_class__academic_year_id=ct_class.academic_year_id,
        ) & (Q(target_course__isnull=True) | Q(target_course_id=ct_class.course_id))

    # 3. Cross-department subjects registered by students enrolled in this Class Teacher's section
    reg_qs = StudentSubjectEnrollment.objects.filter(
        student_academic_enrollment__academic_class_id__in=batch_class_ids,
        student_academic_enrollment__status__in=['ENROLLED', 'ACTIVE'],
        status__in=['REGISTERED', 'ENROLLED', 'APPROVED'],
        course_basket_item__is_active=True,
        course_basket_item__course_basket__is_active=True,
    )
    if target_semester is not None:
        reg_qs = reg_qs.filter(course_basket_item__course_basket__semester_number=int(target_semester))

    reg_pairs = list(
        reg_qs.values_list(
            'course_basket_item_id',
            'course_basket_item__course_basket__academic_class_id',
            'course_basket_item__subject_id',
        )
    )
    reg_cbi_ids = {cbi_id for cbi_id, _, _ in reg_pairs if cbi_id}
    legacy_ac_subj_pairs = {(ac_id, sid) for _, ac_id, sid in reg_pairs if ac_id and sid}

    if reg_cbi_ids:
        cbi_target_q = Q(target_department__isnull=True)
        if ct_dept_id:
            cbi_target_q |= Q(target_department_id=ct_dept_id)
        scope_q |= Q(course_basket_item_id__in=reg_cbi_ids) & cbi_target_q

    # Scope legacy unlinked assignments strictly to the offering basket's academic_class, never college-wide
    for offer_ac_id, subj_id in legacy_ac_subj_pairs:
        scope_q |= Q(
            academic_class_id=offer_ac_id,
            subject_id=subj_id,
            course_basket_item__isnull=True,
            target_department__isnull=True,
        )

    return scope_q


def _deduplicate_ct_subject_assignments(candidate_rows, user, ct_class, ct_batch_classes):
    """
    Removes stale/duplicate TeacherAssignment rows for the same subject in Class Teacher view
    and annotates genuine co-taught/split subjects with grouped co-teacher metadata.
    candidate_rows: list of (assignment, sem_num, sem_enabled, is_open)
    Returns: list of (assignment, sem_num, sem_enabled, is_open, co_teach_meta)
    """
    if not candidate_rows:
        return []

    ct_dept_id = ct_class.course.department_id if (ct_class and ct_class.course) else None
    batch_by_year = {getattr(c, 'year_number', None): c.id for c in (ct_batch_classes or [])}

    grouped = {}
    for row in candidate_rows:
        a = row[0]
        sem_num = row[1]
        subj_id = getattr(a, 'subject_id', None) or getattr(getattr(a, 'subject', None), 'id', None)
        key = (subj_id, sem_num)
        grouped.setdefault(key, []).append(row)

    # Identify subjects with multiple distinct teachers to batch-check active TimetableSlot usage once
    multi_teacher_ta_ids = []
    for rows in grouped.values():
        teacher_ids = {
            getattr(r[0], 'teacher_id', None) or getattr(getattr(r[0], 'teacher', None), 'id', None)
            for r in rows
            if getattr(r[0], 'teacher_id', None) or getattr(getattr(r[0], 'teacher', None), 'id', None)
        }
        if len(teacher_ids) > 1:
            multi_teacher_ta_ids.extend(r[0].id for r in rows if r[0].id)

    scheduled_ta_ids = set()
    if multi_teacher_ta_ids:
        scheduled_ta_ids = set(
            TimetableSlot.objects.filter(
                teacher_assignment_id__in=multi_teacher_ta_ids,
                is_active=True,
            ).values_list('teacher_assignment_id', flat=True)
        )

    def _row_rank(row):
        a = row[0]
        sem_num = row[1]
        yr_for_sem = (sem_num - 1) // 2 + 1
        target_ac_id = batch_by_year.get(yr_for_sem) or (ct_class.id if ct_class else None)
        is_target_ac = 1 if (target_ac_id and a.academic_class_id == target_ac_id) else 0
        is_scheduled = 1 if a.id in scheduled_ta_ids else 0
        has_basket = 1 if getattr(a, 'course_basket_item_id', None) else 0
        is_exact_dept = 1 if (ct_dept_id and getattr(a, 'target_department_id', None) == ct_dept_id) else 0
        is_pri = 1 if getattr(a, 'is_primary', True) else 0
        is_own = 1 if (a.teacher and a.teacher.user_id == user.id) else 0
        upd = getattr(a, 'updated_at', None)
        upd_ts = upd.timestamp() if upd else 0.0
        return (is_target_ac, is_scheduled, has_basket, is_exact_dept, is_pri, is_own, upd_ts, getattr(a, 'id', 0) or 0)

    resolved = []
    for (_subj_id, sem_num), rows in grouped.items():
        yr_for_sem = (sem_num - 1) // 2 + 1
        target_ac_id = batch_by_year.get(yr_for_sem) or (ct_class.id if ct_class else None)

        # Prefer rows anchored directly to the section's AcademicClass when available
        if target_ac_id and any(r[0].academic_class_id == target_ac_id for r in rows):
            rows = [r for r in rows if r[0].academic_class_id == target_ac_id]

        # Drop unlinked stale rows if an active CourseBasketItem-linked assignment exists
        if any(getattr(r[0], 'course_basket_item_id', None) for r in rows):
            rows = [r for r in rows if getattr(r[0], 'course_basket_item_id', None)]

        # Collapse duplicate rows belonging to the exact same teacher
        by_teacher = {}
        for r in rows:
            tid = (
                getattr(r[0], 'teacher_id', None)
                or getattr(getattr(r[0], 'teacher', None), 'id', None)
                or f"ta-{r[0].id}"
            )
            if tid not in by_teacher or _row_rank(r) > _row_rank(by_teacher[tid]):
                by_teacher[tid] = r
        unique_rows = list(by_teacher.values())

        if len(unique_rows) == 1:
            r = unique_rows[0]
            resolved.append((r[0], r[1], r[2], r[3], None))
            continue

        # Multiple distinct teachers: keep all ONLY when genuinely co-taught (Mix roles) or multi-scheduled in timetable
        tas = [r[0] for r in unique_rows]
        has_mix_roles = any(getattr(t, 'is_primary', True) for t in tas) and any(
            not getattr(t, 'is_primary', True) for t in tas
        )
        scheduled_in_group = sum(1 for t in tas if t.id in scheduled_ta_ids)
        is_genuinely_cotaught = has_mix_roles or (scheduled_in_group >= 2)

        if not is_genuinely_cotaught:
            winner = max(unique_rows, key=_row_rank)
            resolved.append((winner[0], winner[1], winner[2], winner[3], None))
            continue

        # Order co-taught rows deterministically: own subject first, then primary, then teacher name
        sorted_cotaught = sorted(
            unique_rows,
            key=lambda r: (
                0 if (r[0].teacher and r[0].teacher.user_id == user.id) else 1,
                0 if getattr(r[0], 'is_primary', True) else 1,
                (
                    (r[0].teacher.user.get_full_name() or r[0].teacher.user.username)
                    if (r[0].teacher and getattr(r[0].teacher, 'user', None))
                    else ''
                ).lower(),
                getattr(r[0], 'id', 0) or 0,
            ),
        )
        all_names = [
            (r[0].teacher.user.get_full_name() or r[0].teacher.user.username)
            if (r[0].teacher and getattr(r[0].teacher, 'user', None))
            else 'Faculty'
            for r in sorted_cotaught
        ]
        for r in sorted_cotaught:
            a = r[0]
            is_pri = bool(getattr(a, 'is_primary', True))
            meta = {
                'is_co_taught': True,
                'co_teacher_count': len(sorted_cotaught),
                'co_teacher_names': all_names,
                'co_teacher_role': 'Primary Faculty' if is_pri else 'Co-Teacher',
            }
            resolved.append((a, r[1], r[2], r[3], meta))

    return resolved


def _is_class_teacher_for_assignment(user, assignment):
    """
    Determines whether a teacher is designated as Class Teacher for the cohort/section
    served by `assignment` (direct cohort, shared target cohort, or student course registration),
    enabling read-only supervision of other faculty subjects.
    """
    if not user or not getattr(user, 'is_authenticated', False) or not assignment or not assignment.academic_class_id:
        return False

    ac = assignment.academic_class
    target_dept_id = getattr(assignment, 'target_department_id', None)
    target_course_id = getattr(assignment, 'target_course_id', None)

    if target_dept_id:
        batch_q = Q(course__department_id=target_dept_id, academic_year_id=ac.academic_year_id)
        if target_course_id:
            batch_q &= Q(course_id=target_course_id)
        if ac.course and ac.course.department_id == target_dept_id:
            batch_q |= Q(course_id=ac.course_id, academic_year_id=ac.academic_year_id)
    else:
        batch_q = Q(course_id=ac.course_id, academic_year_id=ac.academic_year_id)

    matching_classes = AcademicClass.objects.filter(batch_q, is_active=True)
    if (
        matching_classes.filter(class_teacher__user=user).exists()
        or ClassTeacherAssignment.objects.filter(academic_class__in=matching_classes, faculty=user).exists()
    ):
        return True

    # Also permit read-only visibility when students in the Class Teacher's own section registered for this subject
    owned_ids = list(_get_class_teacher_owned_classes(user).filter(academic_year_id=ac.academic_year_id).values_list('id', flat=True))
    if not owned_ids:
        return False

    reg_qs = StudentSubjectEnrollment.objects.filter(
        student_academic_enrollment__academic_class_id__in=owned_ids,
        student_academic_enrollment__status__in=['ENROLLED', 'ACTIVE'],
        status__in=['REGISTERED', 'ENROLLED', 'APPROVED'],
    )
    if assignment.course_basket_item_id and reg_qs.filter(
        course_basket_item_id=assignment.course_basket_item_id,
        course_basket_item__is_active=True,
    ).exists():
        return True
    if (
        not target_dept_id
        and not assignment.course_basket_item_id
        and assignment.subject_id
        and reg_qs.filter(
            course_basket_item__subject_id=assignment.subject_id,
            course_basket_item__course_basket__academic_class_id=assignment.academic_class_id,
            course_basket_item__is_active=True,
        ).exists()
    ):
        return True
    return False


def _is_assignment_attendance_open(assignment):
    if not assignment or not getattr(assignment, 'is_active', True):
        return False

    approval_status = getattr(assignment, 'approval_status', 'APPROVED')
    if approval_status and str(approval_status).upper() not in ('APPROVED', 'ACTIVE'):
        return False

    ac = getattr(assignment, 'academic_class', None)
    if ac:
        if getattr(ac, 'is_active', True) is False:
            return False
        if getattr(ac, 'attendance_enabled', True) is False:
            return False
        course = getattr(ac, 'course', None)
        if course:
            if getattr(course, 'is_active', True) is False:
                return False
            dept = getattr(course, 'department', None)
            if dept and getattr(dept, 'is_active', True) is False:
                return False

    basket_item = getattr(assignment, 'course_basket_item', None)
    if basket_item:
        if getattr(basket_item, 'is_active', True) is False:
            return False
        basket = getattr(basket_item, 'course_basket', None)
        if basket and getattr(basket, 'is_active', True) is False:
            return False

    if not _is_assignment_semester_enabled_by_admin(assignment):
        return False

    return True


def _resolve_assignment_semester(assignment):
    sub = getattr(assignment, 'subject', None)
    ac = getattr(assignment, 'academic_class', None)
    basket_item = getattr(assignment, 'course_basket_item', None)
    basket = getattr(basket_item, 'course_basket', None) if basket_item else None
    sem = (
        getattr(basket, 'semester_number', None)
        or getattr(basket_item, 'semester_number', None)
        or getattr(sub, 'semester_number', None)
        or (getattr(ac, 'active_semester', None) if ac else None)
        or ((ac.year_number * 2 - 1) if (ac and ac.year_number) else 1)
    )
    return int(sem or 1)


def _resolve_assignment_year(assignment, sem_num):
    ac = getattr(assignment, 'academic_class', None)
    if ac and getattr(ac, 'year_number', None):
        return int(ac.year_number)
    return (sem_num - 1) // 2 + 1


class AttendanceSessionViewSet(viewsets.ModelViewSet):
    queryset = AttendanceSession.objects.select_related(
        'timetable_slot__period',
        'assignment__subject',
        'assignment__academic_class__course__department',
        'assignment__academic_class__academic_year',
        'assignment__teacher__user',
        'academic_class__course__department',
        'substitute_teacher__user',
        'leave_substitution__leave_request__requester__user',
        'unlocked_by',
        'log_entry',
    ).prefetch_related('records__enrollment__student__user').all()
    filterset_fields = ['timetable_slot', 'assignment', 'session_date', 'period_number', 'is_locked', 'session_type']

    def get_serializer_class(self):
        if self.action in ['create', 'bulk_mark', 'update', 'partial_update']:
            return BulkAttendanceCreateSerializer
        return AttendanceSessionSerializer

    def get_queryset(self):
        user = self.request.user
        if not user.is_authenticated:
            return AttendanceSession.objects.none()

        if user.role == CustomUser.Role.ADMIN:
            return self.queryset

        if user.role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            dept = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
            return self.queryset.filter(
                Q(assignment__academic_class__course__department_id__in=managed_ids)
                | Q(academic_class__course__department_id__in=managed_ids)
                | Q(assignment__teacher__user=user)
                | Q(timetable_slot__substitute_teacher__user=user)
                | Q(substitute_teacher__user=user)
                | Q(leave_substitution__substitute_teacher__user=user)
                | Q(marked_by=user)
            ).distinct()

        if user.role == CustomUser.Role.PRINCIPAL:
            return self.queryset

        if user.role == CustomUser.Role.TEACHER:
            ct_class, ct_batch_classes = _get_class_teacher_batch_classes(user)
            teacher_q = (
                Q(assignment__teacher__user=user) |
                Q(timetable_slot__substitute_teacher__user=user) |
                Q(substitute_teacher__user=user) |
                Q(leave_substitution__substitute_teacher__user=user) |
                Q(academic_class__class_teacher__user=user) |
                Q(academic_class__class_teacher_mapping__faculty=user) |
                Q(marked_by=user)
            )
            if ct_class and ct_batch_classes:
                ct_dept_id = ct_class.course.department_id if ct_class.course else None
                batch_ids = [c.id for c in ct_batch_classes]
                teacher_q |= (
                    Q(assignment__academic_class_id__in=batch_ids)
                    & (
                        Q(assignment__target_department__isnull=True)
                        | (Q(assignment__target_department_id=ct_dept_id) if ct_dept_id else Q(pk__in=[]))
                    )
                )
                if ct_dept_id:
                    teacher_q |= (
                        Q(
                            assignment__target_department_id=ct_dept_id,
                            assignment__academic_class__academic_year_id=ct_class.academic_year_id,
                        )
                        & (
                            Q(assignment__target_course__isnull=True)
                            | Q(assignment__target_course_id=ct_class.course_id)
                        )
                    )
                ct_reg_pairs = list(
                    StudentSubjectEnrollment.objects.filter(
                        student_academic_enrollment__academic_class_id__in=batch_ids,
                        student_academic_enrollment__status__in=['ENROLLED', 'ACTIVE'],
                        status__in=['REGISTERED', 'ENROLLED', 'APPROVED'],
                        course_basket_item__is_active=True,
                        course_basket_item__course_basket__is_active=True,
                    ).values_list(
                        'course_basket_item_id',
                        'course_basket_item__course_basket__academic_class_id',
                        'course_basket_item__subject_id',
                    )
                )
                ct_cbi_ids = {cbi_id for cbi_id, _, _ in ct_reg_pairs if cbi_id}
                ct_legacy_pairs = {(ac_id, sid) for _, ac_id, sid in ct_reg_pairs if ac_id and sid}
                if ct_cbi_ids:
                    cbi_target_q = Q(assignment__target_department__isnull=True)
                    if ct_dept_id:
                        cbi_target_q |= Q(assignment__target_department_id=ct_dept_id)
                    teacher_q |= Q(assignment__course_basket_item_id__in=ct_cbi_ids) & cbi_target_q
                for offer_ac_id, subj_id in ct_legacy_pairs:
                    teacher_q |= Q(
                        assignment__academic_class_id=offer_ac_id,
                        assignment__subject_id=subj_id,
                        assignment__course_basket_item__isnull=True,
                        assignment__target_department__isnull=True,
                    )
            return self.queryset.filter(teacher_q).distinct()

        if user.role == CustomUser.Role.STUDENT:
            return self.queryset.filter(
                Q(
                    assignment__course_basket_item__isnull=True,
                    assignment__academic_class__student_roster__student__user=user
                )
                | Q(
                    assignment__course_basket_item__student_enrollments__student_academic_enrollment__student__user=user,
                    assignment__course_basket_item__student_enrollments__status='REGISTERED',
                    assignment__course_basket_item__student_enrollments__student_academic_enrollment__status='ENROLLED'
                )
            ).distinct()

        return AttendanceSession.objects.none()

    def perform_create(self, serializer):
        user = self.request.user
        assignment = serializer.validated_data['assignment']
        slot = serializer.validated_data.get('timetable_slot')
        session_date = serializer.validated_data.get('session_date')
        period_number = serializer.validated_data.get('period_number')

        if user.role == CustomUser.Role.TEACHER:
            sub_teacher = serializer.validated_data.get('_resolved_substitute_teacher')
            authority = resolve_period_leave_authority(
                assignment,
                session_date,
                period_number=period_number,
                slot=slot,
            )
            effective_sub = sub_teacher or authority.get('substitute_teacher')
            is_sub = bool(
                (effective_sub and effective_sub.user_id == user.id)
                or (slot and slot.substitute_teacher and slot.substitute_teacher.user_id == user.id)
            )
            is_assigned = bool(assignment.teacher and assignment.teacher.user_id == user.id)
            if not is_assigned and not is_sub:
                raise PermissionDenied("You are not authorized to mark attendance for this assignment.")
            if not assignment.is_active:
                raise PermissionDenied("This teaching assignment is currently inactive.")
            if not _is_assignment_attendance_open(assignment):
                raise PermissionDenied("Attendance is currently disabled for this subject or semester.")
        elif user.role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot mark subject lecture attendance.")
        elif user.role not in [
            CustomUser.Role.ADMIN,
            CustomUser.Role.HOD
        ]:
            raise PermissionDenied("Only an authorized subject teacher or administrator can mark attendance.")
        elif user.role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            department = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {department.id}
            is_own_teaching = bool(assignment.teacher and assignment.teacher.user_id == user.id)
            if not is_own_teaching and assignment.academic_class.course.department_id not in managed_ids:
                raise PermissionDenied("You cannot mark attendance outside your department.")

        created_session = serializer.save()
        sync_digital_logbook_entry(created_session)
        # Clear any pending substitute notification once the substitute teacher records attendance
        if created_session.substitute_teacher_id and created_session.session_date:
            try:
                from notifications.models import Notification
                sub_user = getattr(created_session.substitute_teacher, 'user', None)
                if sub_user:
                    Notification.objects.filter(
                        recipient=sub_user,
                        notification_type=Notification.NotificationType.SYSTEM,
                        title="Substitute Class Assigned",
                        is_read=False,
                        message__icontains=created_session.session_date.isoformat(),
                    ).filter(
                        message__icontains=f"(Period {created_session.period_number})"
                    ).update(is_read=True)
            except Exception:
                pass

    def perform_update(self, serializer):
        instance = self.get_object()
        user = self.request.user

        if user.role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot edit attendance sessions.")

        is_privileged = user.role in [CustomUser.Role.ADMIN, CustomUser.Role.HOD]

        if user.role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            department = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {department.id}
            is_own_teaching = bool(instance.assignment and instance.assignment.teacher and instance.assignment.teacher.user_id == user.id)
            target_class = instance.academic_class or (instance.assignment.academic_class if instance.assignment else None)
            if not is_own_teaching and target_class and target_class.course.department_id not in managed_ids:
                raise PermissionDenied("You cannot edit attendance outside your department.")
        elif not is_privileged:
            if instance.assignment and not _is_assignment_attendance_open(instance.assignment):
                raise PermissionDenied("Attendance editing is currently disabled for this subject or semester.")

            can_edit, is_locked_eff, expired_24h, _deadline = is_session_editable_by_teacher(instance)
            if instance.is_locked:
                raise PermissionDenied("This attendance session is locked and cannot be modified.")
            if expired_24h or not can_edit:
                raise PermissionDenied(
                    "The 24-hour editing window for this attendance session has expired. "
                    "Changes require HOD unlock."
                )

            if instance.session_type == AttendanceSession.SessionType.CLASS_DAILY and not instance.assignment_id:
                target_ac = instance.academic_class
                if not target_ac or not _get_class_teacher_owned_classes(user).filter(id=target_ac.id).exists():
                    raise PermissionDenied("Only the assigned Class Teacher can modify daily attendance.")
            elif instance.assignment:
                authority = resolve_period_leave_authority(
                    instance.assignment,
                    instance.session_date,
                    period_number=instance.period_number,
                    slot=instance.timetable_slot,
                )
                is_assigned = bool(instance.assignment.teacher and instance.assignment.teacher.user_id == user.id)
                effective_sub = authority.get('substitute_teacher') or instance.substitute_teacher
                is_sub = bool(effective_sub and effective_sub.user_id == user.id)
                if not is_assigned and not is_sub:
                    raise PermissionDenied(
                        "Class Teachers have read-only visibility for other faculty subjects. "
                        "Only the assigned Subject Teacher or approved substitute can modify this session."
                    )
                if authority.get('is_substituted') and is_assigned and not is_sub:
                    raise PermissionDenied(
                        "You cannot edit attendance for a period covered by a substitute teacher while you are on leave."
                    )
                if authority.get('absent_on_leave') and is_assigned and not is_sub:
                    raise PermissionDenied("You cannot edit attendance while on approved leave.")
            else:
                raise PermissionDenied("You are not authorized to modify this attendance session.")

        with transaction.atomic():
            updated_session = serializer.save()
            sync_digital_logbook_entry(updated_session)

            try:
                from common.models import AuditLog
                AuditLog.objects.create(
                    user=user,
                    action="ATTENDANCE_SESSION_UPDATED",
                    module="ATTENDANCE",
                    object_type="AttendanceSession",
                    object_id=str(updated_session.id),
                    metadata={
                        "session_date": updated_session.session_date.isoformat(),
                        "period_number": updated_session.period_number,
                        "updated_by": user.username,
                    }
                )
            except Exception:
                pass

        if user.role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot delete attendance sessions.")
        if user.role not in [CustomUser.Role.HOD, CustomUser.Role.ADMIN]:
            raise PermissionDenied("Only HOD or Admin can delete attendance sessions.")

    @action(detail=True, methods=['patch', 'post'], permission_classes=[IsAuthenticated])
    def lock(self, request, pk=None):
        user = request.user
        if user.role not in [CustomUser.Role.HOD, CustomUser.Role.ADMIN]:
            raise PermissionDenied("Only HOD or Admin can lock attendance sessions.")

        session = self.get_object()
        if user.role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            dept = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
            target_class = session.academic_class or (session.assignment.academic_class if session.assignment else None)
            assign_target_dept_id = getattr(session.assignment, 'target_department_id', None) if session.assignment else None
            if target_class and target_class.course.department_id not in managed_ids and assign_target_dept_id not in managed_ids:
                raise PermissionDenied("This session does not belong to your department.")

        session.is_locked = True
        session.unlocked_at = None
        session.unlocked_by = None
        session.save(update_fields=['is_locked', 'unlocked_at', 'unlocked_by', 'updated_at'])

        try:
            from common.models import AuditLog
            AuditLog.objects.create(
                user=user,
                action="ATTENDANCE_SESSION_LOCKED",
                module="ATTENDANCE",
                object_type="AttendanceSession",
                object_id=str(session.id),
                metadata={"locked_by": user.username, "session_date": session.session_date.isoformat()}
            )
        except Exception:
            pass

        return Response({
            "status": "Session successfully locked.",
            "message": "Attendance session locked.",
            "session_id": session.id,
            "is_locked": True,
            "can_edit": False,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='bulk-mark')
    def bulk_mark(self, request, *args, **kwargs):
        return self.create(request, *args, **kwargs)

    @action(detail=False, methods=['get'], url_path='slot-roster', permission_classes=[IsAuthenticated])
    def slot_roster(self, request):
        slot_id = request.query_params.get('slot_id')
        target_date_str = request.query_params.get('date')
        if not slot_id:
            return Response({'detail': 'slot_id query parameter is required.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            slot = TimetableSlot.objects.select_related(
                'period', 'period__academic_year', 'academic_class',
                'teacher_assignment__teacher__user', 'teacher_assignment__subject',
                'substitute_teacher__user', 'course_basket_item'
            ).get(id=slot_id, is_active=True)
        except TimetableSlot.DoesNotExist:
            return Response({'detail': 'Timetable slot not found.'}, status=status.HTTP_404_NOT_FOUND)

        user = request.user
        role = getattr(user, 'role', None)
        allowed_roster_roles = [
            CustomUser.Role.TEACHER,
            CustomUser.Role.HOD,
            CustomUser.Role.ADMIN,
            CustomUser.Role.PRINCIPAL,
        ]
        if role not in allowed_roster_roles and not getattr(user, 'is_superuser', False):
            raise PermissionDenied('Students and parents are not authorized to access class rosters.')

        if role == CustomUser.Role.TEACHER:
            is_assigned = bool(
                slot.teacher_assignment
                and slot.teacher_assignment.teacher
                and slot.teacher_assignment.teacher.user_id == user.id
            )
            is_sub = bool(slot.substitute_teacher and slot.substitute_teacher.user_id == user.id)
            if not is_assigned and not is_sub:
                raise PermissionDenied('You are not authorized for this timetable slot.')
        elif role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            dept = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
            assign_target_dept_id = getattr(slot.teacher_assignment, 'target_department_id', None) if slot.teacher_assignment else None
            if slot.academic_class.course.department_id not in managed_ids and assign_target_dept_id not in managed_ids:
                raise PermissionDenied('Slot does not belong to your department.')

        try:
            target_date = date.fromisoformat(target_date_str) if target_date_str else timezone.localdate()
        except ValueError:
            target_date = timezone.localdate()

        if target_date > timezone.localdate():
            return Response({'detail': 'Attendance cannot be viewed or marked for a future date.'}, status=status.HTTP_400_BAD_REQUEST)

        already_recorded = AttendanceSession.objects.filter(timetable_slot=slot, session_date=target_date).exists()
        assignment = slot.teacher_assignment
        leave_auth = resolve_period_leave_authority(
            assignment,
            target_date,
            period_number=slot.period.period_number if slot.period else None,
            slot=slot,
        )
        blocked_by_leave = False
        blocked_reason = ''
        if user.role == CustomUser.Role.TEACHER and assignment.teacher and assignment.teacher.user_id == user.id:
            sub_p = leave_auth.get('substitute_teacher')
            if not sub_p or sub_p.user_id != user.id:
                if leave_auth.get('is_substituted'):
                    sub_n = (sub_p.user.get_full_name() or sub_p.user.username) if (sub_p and sub_p.user) else 'substitute faculty'
                    blocked_by_leave = True
                    blocked_reason = f"You are on approved leave and Period {slot.period.period_number} is covered by {sub_n}."
                elif leave_auth.get('absent_on_leave'):
                    blocked_by_leave = True
                    blocked_reason = "You are on approved leave for this date and cannot mark attendance."

        from common.utils import get_assignment_target_students_queryset, get_enrollment_department_meta
        enrollments = get_assignment_target_students_queryset(assignment)

        roster_data = [
            {
                'id': e.id,
                'enrollment_id': e.id,
                'roll_number': e.roll_number,
                'admission_number': getattr(e.student, 'admission_number', '') or '',
                'student_name': e.student.user.get_full_name() or e.student.user.username,
                'username': e.student.user.username,
                'email': e.student.user.email,
                **get_enrollment_department_meta(e),
            }
            for e in enrollments
        ]

        return Response({
            'slot_id': slot.id,
            'assignment_id': assignment.id,
            'subject_code': assignment.subject.code,
            'subject_name': assignment.subject.name,
            'academic_class_id': slot.academic_class.id,
            'academic_class_name': str(slot.academic_class),
            'period_number': slot.period.period_number,
            'start_time': slot.period.start_time.strftime('%H:%M') if slot.period.start_time else None,
            'end_time': slot.period.end_time.strftime('%H:%M') if slot.period.end_time else None,
            'slot_type': slot.slot_type,
            'already_recorded': already_recorded,
            'blocked_by_leave': blocked_by_leave,
            'blocked_reason': blocked_reason,
            'can_edit': not blocked_by_leave,
            'is_substitution': bool(leave_auth.get('is_substituted')),
            'session_date': target_date.isoformat(),
            'roster': roster_data
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='late-comers', permission_classes=[IsAuthenticated])
    def late_comers(self, request):
        today = date.today()
        target_date_str = request.query_params.get('date')
        if target_date_str:
            try:
                target_date = date.fromisoformat(target_date_str)
            except ValueError:
                target_date = today
        else:
            target_date = today

        sessions = self.get_queryset().filter(session_date=target_date)

        records = AttendanceRecord.objects.filter(
            session__in=sessions,
            status__iexact='LATE'
        ).select_related(
            'enrollment__student__user',
            'enrollment__academic_class__course',
            'enrollment__academic_class__academic_year',
            'session__academic_class__course',
            'session__academic_class__academic_year',
            'session__assignment__academic_class__course',
            'session__assignment__academic_class__academic_year'
        ).order_by('id')

        results = []
        for rec in records:
            student_user = rec.enrollment.student.user
            name = student_user.get_full_name() or student_user.username
            cls_obj = rec.session.academic_class or (rec.session.assignment.academic_class if rec.session and rec.session.assignment else None) or (rec.enrollment.academic_class if rec.enrollment else None)
            course_code = cls_obj.course.code if cls_obj and cls_obj.course else "BCA"
            course_name = cls_obj.course.name if cls_obj and cls_obj.course else ""
            year_num = cls_obj.year_number if cls_obj and hasattr(cls_obj, 'year_number') else 1
            year_of_study = f"Year {year_num}"
            admission_batch = cls_obj.academic_year.name if cls_obj and cls_obj.academic_year else ""
            sem_num = getattr(cls_obj, 'current_semester', None) or (year_num * 2 - 1)
            semester = f"Sem {sem_num}"
            academic_class_id = cls_obj.id if cls_obj else None
            class_name = f"{course_code} {semester}" if course_code else str(cls_obj)
            cohort_display = f"{course_code} · {year_of_study} · {semester}"

            time_str = "Late"
            if rec.late_time:
                time_str = rec.late_time.strftime("%I:%M %p").lstrip('0')
            elif hasattr(rec, 'check_in_time') and rec.check_in_time:
                time_str = rec.check_in_time.strftime("%I:%M %p").lstrip('0')
            elif hasattr(rec, 'created_at') and rec.created_at:
                time_str = rec.created_at.strftime("%I:%M %p").lstrip('0')

            display = f"{name} — {cohort_display} · Late at {time_str}"

            results.append({
                "id": rec.id,
                "student_id": rec.enrollment.student.id,
                "name": name,
                "course_code": course_code,
                "course_name": course_name,
                "class_name": class_name,
                "year_of_study": year_of_study,
                "admission_batch": admission_batch,
                "semester_number": sem_num,
                "semester": semester,
                "cohort_display": cohort_display,
                "academic_class_id": academic_class_id,
                "time": time_str,
                "arrival_time": time_str,
                "late_time": rec.late_time.strftime("%H:%M") if rec.late_time else None,
                "roll_number": rec.enrollment.roll_number,
                "display": display
            })

        return Response(results, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='my-history', permission_classes=[IsAuthenticated])
    def my_history(self, request):
        user = request.user
        qs = (
            self.get_queryset()
            .prefetch_related(None)
            .select_related(
                'academic_class__academic_year',
                'assignment__course_basket_item__course_basket',
            )
        )

        assignment_id = request.query_params.get('assignment_id')
        date_from = request.query_params.get('date_from')
        date_to = request.query_params.get('date_to')

        if assignment_id:
            qs = qs.filter(assignment_id=assignment_id)
        if date_from:
            qs = qs.filter(session_date__gte=date_from)
        if date_to:
            qs = qs.filter(session_date__lte=date_to)

        sessions = list(qs.order_by('-session_date', '-period_number', '-id')[:60])
        session_ids = [s.id for s in sessions]
        counts_by_session = (
            {
                row['session_id']: row
                for row in AttendanceRecord.objects.filter(session_id__in=session_ids)
                .values('session_id')
                .annotate(
                    total=Count('id'),
                    present=Count('id', filter=Q(status='PRESENT')),
                    late=Count('id', filter=Q(status='LATE')),
                    absent=Count('id', filter=Q(status='ABSENT')),
                )
            }
            if session_ids
            else {}
        )
        now = timezone.now()
        today_local = timezone.localdate()
        is_privileged = user.role in [CustomUser.Role.HOD, CustomUser.Role.ADMIN]
        is_principal = user.role == CustomUser.Role.PRINCIPAL
        assignment_open_cache = {}
        timing_cache = {}

        results = []
        for s in sessions:
            sess_counts = counts_by_session.get(s.id) or {}
            total = sess_counts.get('total', 0)
            present = sess_counts.get('present', 0)
            late = sess_counts.get('late', 0)
            absent = sess_counts.get('absent', 0)

            can_edit, is_locked_effective, expired_24h, _deadline = is_session_editable_by_teacher(s, now=now)
            is_owner = bool(s.assignment and s.assignment.teacher and s.assignment.teacher.user_id == user.id)
            is_sub_actor = bool(s.substitute_teacher and s.substitute_teacher.user_id == user.id)
            if user.role == CustomUser.Role.TEACHER:
                unlocked_valid = bool(
                    not is_locked_effective
                    and s.unlocked_at
                    and now <= s.unlocked_at + timedelta(hours=24)
                )
                if s.assignment_id and s.assignment_id not in assignment_open_cache:
                    assignment_open_cache[s.assignment_id] = _is_assignment_attendance_open(s.assignment)
                assignment_open = assignment_open_cache.get(s.assignment_id, True) if s.assignment_id else True
                if (not is_owner and not is_sub_actor) or (s.assignment and not assignment_open):
                    can_edit = False
                elif s.session_date and s.session_date != today_local and not unlocked_valid:
                    can_edit = False
            is_sub = bool(
                (s.substitute_teacher_id and s.assignment_id and s.substitute_teacher_id != s.assignment.teacher_id)
                or s.leave_substitution_id
            )
            absent_teacher_name = None
            substitute_teacher_name = None
            is_absent_original = False
            if is_sub:
                if s.substitute_teacher and s.substitute_teacher.user:
                    substitute_teacher_name = s.substitute_teacher.user.get_full_name() or s.substitute_teacher.user.username
                if s.assignment and s.assignment.teacher and s.assignment.teacher.user:
                    absent_teacher_name = s.assignment.teacher.user.get_full_name() or s.assignment.teacher.user.username
                    if user.role == CustomUser.Role.TEACHER and s.assignment.teacher.user_id == user.id and (
                        not s.substitute_teacher or s.substitute_teacher.user_id != user.id
                    ):
                        is_absent_original = True
                        can_edit = False

            log_entry = getattr(s, 'log_entry', None)
            target_ac = s.academic_class or (s.assignment.academic_class if s.assignment else None)
            if s.timetable_slot and getattr(s.timetable_slot, 'period', None):
                timing = resolve_period_timing(
                    s.period_number,
                    slot=s.timetable_slot,
                    academic_class=target_ac,
                    target_date=s.session_date,
                )
            else:
                timing_key = (
                    s.period_number,
                    getattr(target_ac, 'academic_year_id', None),
                    s.session_date.weekday() if s.session_date else None,
                )
                if timing_key not in timing_cache:
                    timing_cache[timing_key] = resolve_period_timing(
                        s.period_number,
                        slot=None,
                        academic_class=target_ac,
                        target_date=s.session_date,
                    )
                timing = timing_cache[timing_key]

            assigned_teacher_name = (
                (s.assignment.teacher.user.get_full_name() or s.assignment.teacher.user.username)
                if (s.assignment and s.assignment.teacher and s.assignment.teacher.user)
                else "—"
            )
            results.append({
                "id": s.id,
                "assignment_id": s.assignment_id,
                "session_date": s.session_date.isoformat(),
                "period_number": s.period_number,
                "period_timing": timing,
                "subject_code": s.assignment.subject.code if s.assignment and s.assignment.subject else "—",
                "subject_name": s.assignment.subject.name if s.assignment and s.assignment.subject else "—",
                "class_name": str(s.academic_class or (s.assignment.academic_class if s.assignment else "—")),
                "assigned_teacher_name": assigned_teacher_name,
                "is_own_assignment": is_owner,
                "is_read_only": True if is_principal else (not (can_edit if not is_privileged else True)),
                "is_locked": is_locked_effective,
                "db_is_locked": s.is_locked,
                "expired_24h": expired_24h,
                "can_edit": False if is_principal else (can_edit if not is_privileged else True),
                "can_unlock": is_privileged,
                "is_substitution": is_sub,
                "substitute_teacher_name": substitute_teacher_name,
                "absent_teacher_name": absent_teacher_name,
                "leave_status": "Leave" if is_absent_original else None,
                "blocked_by_leave": is_absent_original,
                "log_entry_id": log_entry.id if log_entry else None,
                "unlocked_at": s.unlocked_at.isoformat() if s.unlocked_at else None,
                "total_students": total,
                "present_count": present,
                "late_count": late,
                "absent_count": absent,
                "attendance_percentage": round(((present + late) / total * 100), 1) if total > 0 else 0.0,
                "created_at": s.created_at.strftime("%I:%M %p, %d %b %Y") if hasattr(s, 'created_at') and s.created_at else "",
            })

        return Response(results, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='class-register', permission_classes=[IsAuthenticated])
    def class_register(self, request):
        user = request.user
        target_date_str = request.query_params.get('date')
        requested_sem_raw = request.query_params.get('semester') or request.query_params.get('semester_number')

        if target_date_str:
            try:
                target_date = date.fromisoformat(target_date_str)
            except ValueError:
                target_date = timezone.localdate()
        else:
            target_date = timezone.localdate()

        if target_date > timezone.localdate():
            return Response(
                {'detail': 'Attendance cannot be viewed or marked for a future date.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        from faculty.models import ClassTeacherAssignment

        class_id = request.query_params.get('class_id') or request.query_params.get('academic_class_id')
        base_class = None
        if class_id:
            base_class = AcademicClass.objects.filter(id=class_id).select_related('course__department', 'academic_year').first()
            if not base_class:
                return Response({'detail': 'Academic class not found.'}, status=status.HTTP_404_NOT_FOUND)
            if user.role == CustomUser.Role.STUDENT:
                raise PermissionDenied("Students are not authorized to view the class register.")
            elif user.role == CustomUser.Role.TEACHER:
                is_ct = (
                    (base_class.class_teacher and base_class.class_teacher.user == user) or
                    ClassTeacherAssignment.objects.filter(academic_class=base_class, faculty=user).exists()
                )
                if not is_ct:
                    raise PermissionDenied("You are not the designated Class Teacher for this class.")
            elif user.role == CustomUser.Role.HOD:
                dept = get_active_hod_department(user, raise_exception=True)
                if base_class.course.department_id != dept.id:
                    raise PermissionDenied("Class does not belong to your department.")
            elif user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
                raise PermissionDenied("Unauthorized to view class register.")
        elif user.role == CustomUser.Role.TEACHER:
            ct_assign = ClassTeacherAssignment.objects.filter(faculty=user, academic_class__is_active=True).select_related('academic_class__course__department', 'academic_class__academic_year').first()
            base_class = ct_assign.academic_class if ct_assign else AcademicClass.objects.filter(class_teacher__user=user, is_active=True).select_related('course__department', 'academic_year').first()
            if not base_class:
                ta = TeacherAssignment.objects.filter(teacher__user=user, is_active=True).select_related('academic_class__course__department', 'academic_class__academic_year').first()
                if ta:
                    base_class = ta.academic_class
        elif user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            base_class = AcademicClass.objects.filter(course__department=dept, is_active=True).select_related('course__department', 'academic_year').first()
        elif user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            base_class = AcademicClass.objects.filter(is_active=True).select_related('course__department', 'academic_year').first()
        else:
            raise PermissionDenied("Unauthorized to view class register.")

        if not base_class:
            return Response({'detail': 'No class assigned to current user.'}, status=status.HTTP_404_NOT_FOUND)

        if requested_sem_raw and str(requested_sem_raw).isdigit():
            sem_num = int(requested_sem_raw)
        elif getattr(base_class, 'active_semester', None):
            sem_num = int(base_class.active_semester)
        else:
            sem_num = (base_class.year_number * 2 - 1) if base_class.year_number else 1

        target_year_for_sem = (sem_num - 1) // 2 + 1
        target_class = (
            AcademicClass.objects.filter(
                course_id=base_class.course_id,
                academic_year_id=base_class.academic_year_id,
                year_number=target_year_for_sem,
                is_active=True
            ).select_related('course__department', 'academic_year').first()
            or base_class
        )

        enrollments = target_class.student_roster.filter(
            status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, 'ACTIVE']
        ).select_related('student__user').order_by('roll_number')

        if not enrollments.exists():
            enrollments = StudentAcademicEnrollment.objects.filter(
                academic_class__course_id=target_class.course_id,
                academic_class__academic_year_id=target_class.academic_year_id,
                status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, 'ACTIVE']
            ).select_related('student__user').order_by('roll_number')

        unique_enrollments = []
        seen_students = set()
        for enr in enrollments:
            if enr.student_id not in seen_students:
                seen_students.add(enr.student_id)
                unique_enrollments.append(enr)

        total_students = len(unique_enrollments)

        raw_class_sessions = AttendanceSession.objects.filter(
            Q(academic_class=target_class) |
            Q(timetable_slot__academic_class=target_class) |
            Q(assignment__academic_class=target_class)
        ).distinct()

        sem_tag = f"[SEM:{sem_num}]"
        sem_basket = CourseBasket.objects.filter(
            academic_class=target_class,
            semester_number=sem_num
        ).first()
        odd_sem_for_year = (target_class.year_number * 2 - 1) if target_class.year_number else 1

        lecture_sem_q = (
            Q(assignment__subject__semester_number=sem_num) |
            Q(assignment__course_basket_item__course_basket__semester_number=sem_num)
        )
        daily_sem_q = Q(assignment__isnull=True, remarks__contains=sem_tag)

        if sem_basket and sem_basket.registration_start:
            daily_sem_q |= Q(
                assignment__isnull=True,
                session_date__gte=sem_basket.registration_start.date()
            ) & ~Q(remarks__contains="[SEM:")
        elif sem_num == odd_sem_for_year:
            daily_sem_q |= Q(assignment__isnull=True) & ~Q(remarks__contains="[SEM:")

        class_sessions = raw_class_sessions.filter(lecture_sem_q | daily_sem_q).distinct()

        today_session = (
            class_sessions.filter(session_date=target_date, session_type=AttendanceSession.SessionType.CLASS_DAILY).first() or
            class_sessions.filter(session_date=target_date).order_by('-period_number').first()
        )
        today_records_list = list(today_session.records.all()) if today_session else []
        today_record_map = {r.enrollment_id: r for r in today_records_list}

        marked_today = len(today_records_list)
        late_today = sum(1 for r in today_records_list if r.status == 'LATE')
        absent_today = sum(1 for r in today_records_list if r.status == 'ABSENT')
        present_today = sum(1 for r in today_records_list if r.status in ('PRESENT', 'LATE'))
        today_pct = round((present_today / marked_today * 100), 1) if marked_today > 0 else 0.0

        first_of_month = target_date.replace(day=1)
        month_sessions = class_sessions.filter(session_date__gte=first_of_month, session_date__lte=target_date)
        month_session_ids = list(month_sessions.values_list('id', flat=True))
        distinct_dates = list(month_sessions.values_list('session_date', flat=True).distinct().order_by('session_date'))
        daily_stats_map = (
            {
                row['session__session_date']: row
                for row in AttendanceRecord.objects.filter(session_id__in=month_session_ids)
                .values('session__session_date')
                .annotate(
                    total=Count('id'),
                    present=Count('id', filter=Q(status__in=['PRESENT', 'LATE'])),
                    late=Count('id', filter=Q(status='LATE')),
                    absent=Count('id', filter=Q(status='ABSENT')),
                )
            }
            if month_session_ids
            else {}
        )
        total_month_recs = sum(row['total'] for row in daily_stats_map.values())
        present_month_recs = sum(row['present'] for row in daily_stats_map.values())
        monthly_pct = round((present_month_recs / total_month_recs * 100), 1) if total_month_recs > 0 else 0.0

        past_session_ids = list(class_sessions.filter(session_date__lte=target_date).values_list('id', flat=True))
        enrollment_ids = [enr.id for enr in unique_enrollments]
        student_stats_map = (
            {
                row['enrollment_id']: row
                for row in AttendanceRecord.objects.filter(
                    enrollment_id__in=enrollment_ids,
                    session_id__in=past_session_ids,
                )
                .values('enrollment_id')
                .annotate(
                    total=Count('id'),
                    present=Count('id', filter=Q(status__in=['PRESENT', 'LATE'])),
                    late=Count('id', filter=Q(status='LATE')),
                    absent=Count('id', filter=Q(status='ABSENT')),
                )
            }
            if (enrollment_ids and past_session_ids)
            else {}
        )

        student_list = []
        shortage_list = []

        now = timezone.now()
        today_local = timezone.localdate()
        is_privileged = user.role in [CustomUser.Role.HOD, CustomUser.Role.ADMIN]
        is_principal = user.role == CustomUser.Role.PRINCIPAL
        blocked_by_leave = False
        blocked_reason = ""
        if is_principal:
            can_edit = False
        elif is_privileged:
            can_edit = bool(target_date <= today_local)
        else:
            can_edit = bool(target_date == today_local)
            if today_session and can_edit:
                can_edit = (not today_session.is_locked) and (now <= today_session.created_at + timedelta(hours=24))
            if user.role == CustomUser.Role.TEACHER:
                on_leave_req = (
                    FacultyLeaveRequest.objects.filter(
                        requester__user=user,
                        from_date__lte=target_date,
                        to_date__gte=target_date,
                    )
                    .filter(
                        Q(hod_status=ApprovalStatusChoices.APPROVED)
                        | Q(principal_status=ApprovalStatusChoices.APPROVED)
                    )
                    .exclude(hod_status=ApprovalStatusChoices.REJECTED)
                    .exclude(principal_status=ApprovalStatusChoices.REJECTED)
                    .exists()
                )
                if on_leave_req:
                    blocked_by_leave = True
                    blocked_reason = "You are on approved leave for this date and cannot mark or edit daily attendance."
                    can_edit = False

        for enr in unique_enrollments:
            student_obj = enr.student
            user_obj = student_obj.user
            adm_no = getattr(student_obj, 'admission_number', None) or f'BCA{enr.roll_number}'

            today_rec = today_record_map.get(enr.id)
            today_status = today_rec.status if today_rec else 'NOT_MARKED'
            today_late_time = today_rec.late_time.strftime("%I:%M %p").lstrip('0') if (today_rec and today_rec.late_time) else None
            today_remarks = today_rec.remarks if today_rec else ''

            st_stats = student_stats_map.get(enr.id) or {}
            enr_total = st_stats.get('total', 0)
            enr_present = st_stats.get('present', 0)
            enr_late = st_stats.get('late', 0)
            enr_absent = st_stats.get('absent', 0)
            enr_pct = round((enr_present / enr_total * 100), 1) if enr_total > 0 else 0.0

            is_shortage = enr_total >= 5 and enr_pct < 75.0

            item = {
                'enrollment_id': enr.id,
                'roll_number': enr.roll_number,
                'student_id': adm_no,
                'admission_number': adm_no,
                'name': user_obj.get_full_name() or user_obj.username,
                'username': user_obj.username,
                'email': user_obj.email,
                'today_status': today_status,
                'today_late_time': today_late_time,
                'remarks': today_remarks,
                'attendance_percentage': enr_pct,
                'total_sessions': enr_total,
                'present_count': enr_present,
                'late_count': enr_late,
                'absent_count': enr_absent,
                'total_conducted': enr_total,
                'is_shortage': is_shortage
            }
            student_list.append(item)
            if is_shortage:
                shortage_list.append(item)

        daily_chart = []
        for d in distinct_dates:
            day_stats = daily_stats_map.get(d) or {}
            d_tot = day_stats.get('total', 0)
            d_pres = day_stats.get('present', 0)
            d_late = day_stats.get('late', 0)
            d_abs = day_stats.get('absent', 0)
            d_pct = round((d_pres / d_tot * 100), 1) if d_tot > 0 else 0.0
            daily_chart.append({
                'date': d.isoformat(),
                'day_label': d.strftime('%d %b'),
                'present': d_pres,
                'late': d_late,
                'absent': d_abs,
                'percentage': d_pct
            })

        history_sessions = list(
            class_sessions.select_related('assignment__subject')
            .order_by('-session_date', '-period_number', '-id')[:60]
        )
        history_session_ids = [s.id for s in history_sessions]
        history_stats_map = (
            {
                row['session_id']: row
                for row in AttendanceRecord.objects.filter(session_id__in=history_session_ids)
                .values('session_id')
                .annotate(
                    total=Count('id'),
                    present=Count('id', filter=Q(status__in=['PRESENT', 'LATE'])),
                    late=Count('id', filter=Q(status='LATE')),
                    absent=Count('id', filter=Q(status='ABSENT')),
                )
            }
            if history_session_ids
            else {}
        )

        date_wise_history = []
        for s in history_sessions:
            s_stats = history_stats_map.get(s.id) or {}
            s_tot = s_stats.get('total', 0)
            s_pres = s_stats.get('present', 0)
            s_late = s_stats.get('late', 0)
            s_abs = s_stats.get('absent', 0)
            s_can_edit = False if is_principal else ((not s.is_locked) and (now <= s.created_at + timedelta(hours=24)))
            date_wise_history.append({
                'session_id': s.id,
                'date': s.session_date.isoformat(),
                'period': s.period_number,
                'subject': s.assignment.subject.name if s.assignment and s.assignment.subject else f'Class Attendance (Sem {sem_num})',
                'present': s_pres,
                'late': s_late,
                'absent': s_abs,
                'percentage': round((s_pres / s_tot * 100), 1) if s_tot > 0 else 0.0,
                'can_edit': s_can_edit,
                'is_locked': s.is_locked
            })

        date_wise_history.sort(
            key=lambda row: (row['date'], row.get('period') or 0, row.get('session_id') or 0),
            reverse=True
        )

        response_data = {
            'class_info': {
                'id': target_class.id,
                'name': str(target_class),
                'course_code': target_class.course.code if target_class.course else '',
                'course_name': target_class.course.name if target_class.course else '',
                'year_number': target_class.year_number,
                'semester': sem_num,
                'academic_year': target_class.academic_year.name if target_class.academic_year else '',
                'total_students': total_students
            },
            'kpi': {
                'present_today': present_today,
                'absent_today': absent_today,
                'late_today': late_today,
                'total_students': total_students,
                'today_percentage': today_pct,
                'monthly_percentage': monthly_pct,
                'shortage_count': len(shortage_list),
                'is_recorded_today': bool(today_session and marked_today > 0)
            },
            'today_session': {
                'id': today_session.id if today_session else None,
                'session_date': target_date.isoformat(),
                'can_edit': can_edit,
                'blocked_by_leave': blocked_by_leave,
                'blocked_reason': blocked_reason,
                'is_locked': today_session.is_locked if today_session else False,
                'created_at': today_session.created_at.isoformat() if today_session else None
            },
            'students': student_list,
            'monthly_chart': daily_chart,
            'date_wise_history': date_wise_history,
            'shortage_alerts': shortage_list
        }
        return Response(response_data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='class-mark', permission_classes=[IsAuthenticated])
    def class_mark(self, request):
        user = request.user
        if user.role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot mark class attendance.")
        if user.role not in [CustomUser.Role.TEACHER, CustomUser.Role.HOD, CustomUser.Role.ADMIN]:
            raise PermissionDenied("Only authorized faculty and administrators can mark class attendance.")
        data = request.data
        session_date_str = data.get('session_date')
        if not session_date_str:
            return Response({'detail': 'session_date is required.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            session_date = date.fromisoformat(session_date_str)
        except ValueError:
            return Response({'detail': 'Invalid date format. Use YYYY-MM-DD.'}, status=status.HTTP_400_BAD_REQUEST)

        today_local = timezone.localdate()
        if session_date > today_local:
            return Response(
                {'detail': 'Attendance cannot be recorded or edited for a future date.'},
                status=status.HTTP_400_BAD_REQUEST
            )
        if user.role == CustomUser.Role.TEACHER and session_date != today_local:
            raise PermissionDenied(
                "Class Teachers can only mark or edit daily attendance for today's date. Previous dates are Read-Only."
            )

        records_data = data.get('records', [])
        if not records_data:
            return Response({'detail': 'records list cannot be empty.'}, status=status.HTTP_400_BAD_REQUEST)

        from faculty.models import ClassTeacherAssignment

        class_id = data.get('class_id')
        target_class = None
        if class_id:
            target_class = AcademicClass.objects.filter(id=class_id).first()
        elif user.role == CustomUser.Role.TEACHER:
            target_class = AcademicClass.objects.filter(class_teacher__user=user).first()
            if not target_class:
                ta = TeacherAssignment.objects.filter(teacher__user=user, is_active=True).first()
                if ta:
                    target_class = ta.academic_class

        if not target_class:
            return Response({'detail': 'Target academic class not found.'}, status=status.HTTP_404_NOT_FOUND)

        if user.role == CustomUser.Role.TEACHER:
            is_class_teacher = (
                (target_class.class_teacher and target_class.class_teacher.user == user) or
                ClassTeacherAssignment.objects.filter(academic_class=target_class, faculty=user).exists()
            )
            if not is_class_teacher:
                raise PermissionDenied("Only the designated Class Teacher, HOD, or Administrator can mark daily class attendance.")
            on_approved_leave = (
                FacultyLeaveRequest.objects.filter(
                    requester__user=user,
                    from_date__lte=session_date,
                    to_date__gte=session_date,
                )
                .filter(
                    Q(hod_status=ApprovalStatusChoices.APPROVED)
                    | Q(principal_status=ApprovalStatusChoices.APPROVED)
                )
                .exclude(hod_status=ApprovalStatusChoices.REJECTED)
                .exclude(principal_status=ApprovalStatusChoices.REJECTED)
                .exists()
            )
            if on_approved_leave:
                raise PermissionDenied("You cannot mark attendance while on approved leave for this date.")

        slot_id = data.get('slot_id')
        slot = None
        if slot_id:
            slot = TimetableSlot.objects.filter(id=slot_id, is_active=True).first()

        assignment = None
        if slot and slot.teacher_assignment:
            assignment = slot.teacher_assignment
        else:
            assignment = TeacherAssignment.objects.filter(
                academic_class=target_class,
                teacher__user=user,
                course_basket_item__isnull=True,
                is_active=True
            ).first()

            if not assignment:
                assignment = TeacherAssignment.objects.filter(
                    academic_class=target_class,
                    teacher__user=user,
                    course_basket_item__isnull=True
                ).first()

            if not assignment:
                assignment = TeacherAssignment.objects.filter(
                    academic_class=target_class,
                    course_basket_item__isnull=True,
                    is_active=True
                ).first()

            if not assignment:
                assignment = TeacherAssignment.objects.filter(
                    academic_class=target_class,
                    course_basket_item__isnull=True
                ).first()

            if not assignment:
                assignment = TeacherAssignment.objects.filter(academic_class=target_class).first()

        if not assignment:
            return Response({'detail': 'No active teacher assignment found for this class.'}, status=status.HTTP_400_BAD_REQUEST)

        period_number = data.get('period_number', 1)
        if slot and slot.period:
            period_number = slot.period.period_number

        existing_session = AttendanceSession.objects.filter(
            assignment=assignment,
            session_date=session_date,
            period_number=period_number
        ).first()

        now = timezone.now()

        if existing_session:
            if user.role == CustomUser.Role.TEACHER:
                can_edit_daily, _locked, expired_daily, _dl = is_session_editable_by_teacher(existing_session, now=now)
                if existing_session.is_locked:
                    raise PermissionDenied('This attendance session is locked and cannot be modified.')
                if expired_daily or not can_edit_daily:
                    raise PermissionDenied('The 24-hour editing window for this attendance session has expired. Only HOD can unlock and modify.')

        saved_count = 0
        with transaction.atomic():
            if existing_session:
                session_obj = existing_session
                session_obj.remarks = data.get('remarks', session_obj.remarks)
                session_obj.save(update_fields=['remarks', 'updated_at'])
            else:
                session_obj = AttendanceSession.objects.create(
                    timetable_slot=slot,
                    assignment=assignment,
                    session_date=session_date,
                    period_number=period_number,
                    session_type=AttendanceSession.SessionType.CLASS_DAILY,
                    remarks=data.get('remarks', '')
                )

            existing_records = {r.enrollment_id: r for r in session_obj.records.all()}
            for rec in records_data:
                enrollment_id = rec.get('enrollment') or rec.get('enrollment_id')
                status_val = rec.get('status', 'PRESENT')
                late_time_val = rec.get('late_time') if status_val == 'LATE' else None
                remarks_val = rec.get('remarks', '')

                if not enrollment_id:
                    continue

                try:
                    if enrollment_id in existing_records:
                        rec_item = existing_records[enrollment_id]
                        rec_item.status = status_val
                        rec_item.late_time = late_time_val
                        rec_item.remarks = remarks_val
                        rec_item.save(update_fields=['status', 'late_time', 'remarks', 'updated_at'])
                        saved_count += 1
                    else:
                        AttendanceRecord.objects.create(
                            session=session_obj,
                            enrollment_id=enrollment_id,
                            status=status_val,
                            late_time=late_time_val,
                            remarks=remarks_val
                        )
                        saved_count += 1
                except ValidationError:
                    continue

            from ..services import sync_late_records_for_session
            sync_late_records_for_session(session_obj)

            try:
                from common.models import AuditLog
                AuditLog.objects.create(
                    user=user,
                    action='ATTENDANCE_SESSION_UPDATED' if existing_session else 'ATTENDANCE_SESSION_CREATED',
                    module='ATTENDANCE',
                    object_type='AttendanceSession',
                    object_id=str(session_obj.id),
                    metadata={
                        'class_id': target_class.id,
                        'class_name': str(target_class),
                        'session_date': session_date.isoformat(),
                        'period_number': period_number,
                        'updated_by': user.username,
                        'total_records': saved_count
                    }
                )
            except Exception:
                pass

        return Response({
            'message': 'Attendance saved successfully.',
            'session_id': session_obj.id,
            'session_date': session_date.isoformat(),
            'records_count': saved_count
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='subject-options', permission_classes=[IsAuthenticated])
    def subject_options(self, request):
        user = request.user
        assignments_qs = TeacherAssignment.objects.filter(
            is_active=True
        ).filter(
            Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
        ).select_related(
            'teacher__user',
            'subject',
            'academic_class__course__department',
            'academic_class__academic_year',
            'course_basket_item__course_basket',
            'target_department',
        )

        role_key = None
        scope_param = str(request.query_params.get('scope') or '').lower().strip()
        is_ct_scope = (scope_param == 'class_teacher')
        req_sem_raw = str(
            request.query_params.get('semester') or request.query_params.get('semester_number') or ''
        ).strip()
        requested_sem = int(req_sem_raw) if req_sem_raw.isdigit() else None
        show_all_sems = (req_sem_raw.lower() == 'all')
        ct_class = None
        ct_batch_classes = []
        ct_active_sem = None
        effective_ct_sem = None

        if user.role == CustomUser.Role.TEACHER:
            if is_ct_scope:
                role_key = 'CLASS_TEACHER'
                req_class_id = request.query_params.get('class_id') or request.query_params.get('academic_class_id')
                ct_class, ct_batch_classes = _get_class_teacher_batch_classes(user, requested_class_id=req_class_id)
                if ct_class and ct_batch_classes:
                    from students.views.class_teacher_views import get_batch_enabled_semesters
                    batch_sems = get_batch_enabled_semesters(ct_class, role_key='CLASS_TEACHER')
                    if getattr(ct_class, 'active_semester', None) and (
                        not batch_sems or int(ct_class.active_semester) in batch_sems
                    ):
                        ct_active_sem = int(ct_class.active_semester)
                    elif batch_sems:
                        ct_active_sem = int(batch_sems[-1])
                    elif getattr(ct_class, 'active_semester', None):
                        ct_active_sem = int(ct_class.active_semester)
                    else:
                        ct_active_sem = (ct_class.year_number * 2 - 1) if ct_class.year_number else 1

                    effective_ct_sem = requested_sem if requested_sem is not None else (None if show_all_sems else ct_active_sem)
                    assignments_qs = assignments_qs.filter(
                        _class_teacher_assignment_scope_q(ct_class, ct_batch_classes, target_semester=effective_ct_sem)
                    ).filter(
                        academic_class__is_active=True,
                        academic_class__academic_year__is_archived=False,
                        subject__is_active=True,
                    ).distinct()
                else:
                    # Strictly return empty when user has no assigned Class Teacher cohort in CT scope
                    assignments_qs = assignments_qs.none()
                    batch_sems = []
            else:
                assignments_qs = assignments_qs.filter(teacher__user=user)
                role_key = 'SUBJECT_TEACHER'
                batch_sems = []
        elif user.role == CustomUser.Role.HOD:
            if scope_param == 'subject_teacher':
                assignments_qs = assignments_qs.filter(teacher__user=user)
                role_key = 'SUBJECT_TEACHER'
            else:
                from common.utils import get_hod_managed_department_ids
                dept = get_active_hod_department(user, raise_exception=True)
                managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
                assignments_qs = assignments_qs.filter(
                    Q(academic_class__course__department_id__in=managed_ids)
                    | Q(target_department_id__in=managed_ids)
                    | Q(teacher__department_id__in=managed_ids)
                ).distinct()
                role_key = 'HOD'
        elif user.role in (CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN):
            role_key = 'PRINCIPAL' if user.role == CustomUser.Role.PRINCIPAL else 'ADMIN'
            from academics.models import Department
            from accounts.principal_portal_helpers import (
                normalize_academic_level_param,
                resolve_department_academic_level,
            )
            from common.utils import resolve_principal_scoped_department
            scoped_d = resolve_principal_scoped_department(user, request=request) if user.role == CustomUser.Role.PRINCIPAL else None
            req_dept = request.query_params.get('department_id') or request.query_params.get('department')
            eff_dept_id = int(req_dept) if (req_dept and str(req_dept).isdigit()) else (scoped_d.id if scoped_d else None)
            if eff_dept_id:
                assignments_qs = assignments_qs.filter(
                    Q(academic_class__course__department_id=eff_dept_id)
                    | Q(target_department_id=eff_dept_id)
                    | Q(teacher__department_id=eff_dept_id)
                ).distinct()
            raw_lvl = request.query_params.get('academic_level') or request.query_params.get('level')
            level_param = normalize_academic_level_param(raw_lvl, allow_all=True) if raw_lvl else 'ALL'
            if level_param in ('UG', 'PG'):
                matched_dept_ids = [
                    d.id for d in Department.objects.filter(is_active=True)
                    if resolve_department_academic_level(d) == level_param
                ]
                assignments_qs = assignments_qs.filter(
                    Q(academic_class__academic_level=level_param)
                    | Q(academic_class__course__department_id__in=matched_dept_ids)
                )
        else:
            raise PermissionDenied("Not authorized to view subject options.")

        options = []
        years_map = {}
        semesters_by_year = {}
        total_assigned_count = 0
        inactive_details = []

        if is_ct_scope and ct_class:
            for s in batch_sems:
                yr_for_s = (int(s) - 1) // 2 + 1
                cls_for_s = next((c for c in ct_batch_classes if c.year_number == yr_for_s), ct_class)
                sem_active = bool(
                    cls_for_s
                    and getattr(cls_for_s, 'is_active', True)
                    and not (getattr(cls_for_s, 'academic_year', None) and getattr(cls_for_s.academic_year, 'is_archived', False))
                    and (
                        int(s) in get_admin_enabled_semesters_for_class(cls_for_s, role_key='CLASS_TEACHER')
                        or (
                            not getattr(cls_for_s, 'active_semesters', None)
                            and getattr(cls_for_s, 'active_semester', None) is None
                            and not getattr(cls_for_s, 'portal_sync_config', None)
                        )
                    )
                )
                sem_key = (yr_for_s, int(s))
                semesters_by_year[sem_key] = {
                    "year_number": yr_for_s,
                    "semester_number": int(s),
                    "label": f"Semester {int(s)}",
                    "is_attendance_enabled": sem_active,
                    "is_active_semester": sem_active,
                }
                if yr_for_s not in years_map:
                    years_map[yr_for_s] = {
                        "year_number": yr_for_s,
                        "label": f"Year {yr_for_s}",
                        "is_attendance_enabled": sem_active,
                    }

        assignments_list = list(assignments_qs)
        if is_ct_scope:
            ct_candidates = []
            for a in assignments_list:
                if not a.subject or not a.academic_class:
                    continue
                if getattr(a.subject, 'is_active', True) is False:
                    continue
                sem_num = _resolve_assignment_semester(a)
                if effective_ct_sem is not None and sem_num != effective_ct_sem:
                    continue
                sem_enabled = _is_assignment_semester_enabled_by_admin(a, role_key='CLASS_TEACHER')
                att_open = _is_assignment_attendance_open(a)
                # Exclude stale/deactivated assignments, and exclude disabled semesters unless explicitly requested
                if not att_open:
                    continue
                if not sem_enabled and requested_sem is None:
                    continue
                ct_candidates.append((a, sem_num, sem_enabled, bool(att_open and sem_enabled)))

            total_assigned_count = len(ct_candidates)
            processed_rows = _deduplicate_ct_subject_assignments(ct_candidates, user, ct_class, ct_batch_classes)
        else:
            processed_rows = []
            for a in assignments_list:
                if not a.subject or not a.academic_class:
                    continue
                total_assigned_count += 1
                sem_num = _resolve_assignment_semester(a)
                is_own_assignment = bool(a.teacher and a.teacher.user_id == user.id)
                eff_role = 'SUBJECT_TEACHER' if is_own_assignment else role_key
                sem_enabled = _is_assignment_semester_enabled_by_admin(a, role_key=eff_role)
                if not sem_enabled and scope_param != 'hod_subject':
                    ay = getattr(a.academic_class, 'academic_year', None)
                    if ay and getattr(ay, 'is_archived', False):
                        reason = f"Batch {ay.name} is archived in Admin settings"
                    elif not getattr(a.academic_class, 'is_active', True):
                        reason = "Class is currently inactive in Admin settings"
                    else:
                        reason = f"Semester {sem_num} is currently inactive in Admin settings"
                    inactive_details.append({
                        "assignment_id": a.id,
                        "subject_code": a.subject.code,
                        "subject_name": a.subject.name,
                        "class_name": str(a.academic_class),
                        "semester_number": sem_num,
                        "reason": reason,
                    })
                    continue
                is_open = bool(_is_assignment_attendance_open(a) and sem_enabled)
                processed_rows.append((a, sem_num, sem_enabled, is_open, None))

        sibling_map = {}
        if is_ct_scope:
            for a, _sem, _se, _io, _cm in processed_rows:
                a_subj_id = getattr(a, 'subject_id', None) or getattr(getattr(a, 'subject', None), 'id', None)
                a_cls_id = getattr(a, 'academic_class_id', None) or getattr(getattr(a, 'academic_class', None), 'id', None)
                skey = (a_cls_id, a_subj_id, getattr(a, 'target_department_id', None))
                sibling_map.setdefault(skey, []).append(a)

        for a, sem_num, sem_enabled, is_open, co_teach_meta in processed_rows:
            is_own_assignment = bool(a.teacher and a.teacher.user_id == user.id)
            yr_num = _resolve_assignment_year(a, sem_num)
            course_code = a.academic_class.course.code if a.academic_class.course else ""
            batch_name = a.academic_class.academic_year.name if a.academic_class.academic_year else ""

            if is_ct_scope:
                a_subj_id = getattr(a, 'subject_id', None) or getattr(getattr(a, 'subject', None), 'id', None)
                a_cls_id = getattr(a, 'academic_class_id', None) or getattr(getattr(a, 'academic_class', None), 'id', None)
                skey = (a_cls_id, a_subj_id, getattr(a, 'target_department_id', None))
                sibling_tas = sibling_map.get(skey, [a])
            else:
                sibling_tas = list(
                    TeacherAssignment.objects.filter(
                        academic_class=a.academic_class,
                        subject=a.subject,
                        target_department_id=getattr(a, 'target_department_id', None),
                        is_active=True,
                    ).select_related('teacher__user')
                )
            is_sharing_mode = bool(getattr(a, 'is_sharing', False))
            is_shared_subject = (not is_sharing_mode) and len(sibling_tas) > 1
            effective_primary = bool(getattr(a, 'is_primary', True)) or is_sharing_mode
            primary_ta = a if is_sharing_mode else next((st for st in sibling_tas if getattr(st, 'is_primary', True)), sibling_tas[0] if sibling_tas else a)
            primary_teacher_name = (
                (primary_ta.teacher.user.get_full_name() or primary_ta.teacher.user.username)
                if (primary_ta and primary_ta.teacher and primary_ta.teacher.user)
                else ""
            )
            assigned_teacher_name = (
                (a.teacher.user.get_full_name() or a.teacher.user.username)
                if (a.teacher and getattr(a.teacher, 'user', None))
                else "Faculty"
            )
            can_take_attendance = bool(
                is_open and sem_enabled and (is_own_assignment or user.role in (CustomUser.Role.HOD, CustomUser.Role.ADMIN))
            )

            target_dept_obj = getattr(a, 'target_department', None)
            class_dept_obj = getattr(getattr(a.academic_class, 'course', None), 'department', None)
            from academics.models import is_mba_pg_department, is_mca_pg_department, Subject as AcademicSubject
            display_class_name = (
                f"{target_dept_obj.name} ({batch_name})"
                if target_dept_obj
                else str(a.academic_class)
            )
            item = {
                "assignment_id": a.id,
                "id": a.id,
                "subject_id": a.subject.id,
                "subject_code": a.subject.code,
                "subject_name": a.subject.name,
                "academic_class_id": a.academic_class.id,
                "class_name": display_class_name,
                "department_id": class_dept_obj.id if class_dept_obj else None,
                "department_code": class_dept_obj.code if class_dept_obj else course_code,
                "department_name": class_dept_obj.name if class_dept_obj else None,
                "academic_level": getattr(class_dept_obj, 'academic_level', None) or getattr(a.academic_class, 'academic_level', None),
                "is_mba_pg": bool(class_dept_obj and is_mba_pg_department(class_dept_obj)),
                "is_mca_pg": bool(class_dept_obj and is_mca_pg_department(class_dept_obj)),
                "target_department_id": a.target_department_id,
                "target_department_name": target_dept_obj.name if target_dept_obj else None,
                "course_code": target_dept_obj.code if target_dept_obj else course_code,
                "academic_year": batch_name,
                "year_number": yr_num,
                "year_label": f"Year {yr_num}",
                "semester_number": sem_num,
                "semester_label": f"Semester {sem_num}",
                "is_elective": bool(a.course_basket_item_id),
                "paper_type": a.course_basket_item.paper_type if a.course_basket_item else "CORE",
                "credits": getattr(a.subject, 'credits', 4) or 4,
                "subject_type": getattr(a.subject, 'subject_type', 'THEORY'),
                "evaluation_type": getattr(a.subject, 'evaluation_type', AcademicSubject.EvaluationType.STANDARD_100),
                "is_attendance_enabled": is_open,
                "is_active_semester": sem_enabled,
                "is_own_assignment": is_own_assignment,
                "can_take_attendance": can_take_attendance,
                "assigned_teacher_name": assigned_teacher_name,
                "teacher_name": assigned_teacher_name,
                "is_primary": effective_primary,
                "is_sharing": is_sharing_mode,
                "is_shared_subject": is_shared_subject,
                "primary_teacher_name": primary_teacher_name,
                "is_co_taught": bool(co_teach_meta and co_teach_meta.get('is_co_taught')),
                "co_teacher_count": co_teach_meta.get('co_teacher_count', 1) if co_teach_meta else 1,
                "co_teacher_names": co_teach_meta.get('co_teacher_names', [assigned_teacher_name]) if co_teach_meta else [assigned_teacher_name],
                "co_teacher_role": co_teach_meta.get('co_teacher_role') if co_teach_meta else None,
            }
            options.append(item)

            if yr_num not in years_map:
                years_map[yr_num] = {
                    "year_number": yr_num,
                    "label": f"Year {yr_num}",
                    "is_attendance_enabled": is_open,
                }
            elif is_open:
                years_map[yr_num]["is_attendance_enabled"] = True

            sem_key = (yr_num, sem_num)
            if sem_key not in semesters_by_year:
                semesters_by_year[sem_key] = {
                    "year_number": yr_num,
                    "semester_number": sem_num,
                    "label": f"Semester {sem_num}",
                    "is_attendance_enabled": is_open,
                    "is_active_semester": sem_enabled,
                }
            else:
                if is_open:
                    semesters_by_year[sem_key]["is_attendance_enabled"] = True
                if sem_enabled:
                    semesters_by_year[sem_key]["is_active_semester"] = True

        status_message = ""
        if not options:
            if total_assigned_count > 0:
                status_message = (
                    "Your assigned subjects belong to semesters currently disabled or archived "
                    "in Admin Batch & Semester Settings."
                )
            else:
                status_message = (
                    f"No active subject allocations found for this class section"
                    f"{f' in Semester {effective_ct_sem}' if effective_ct_sem else ''}."
                    if is_ct_scope
                    else "No active subject allocations are currently assigned to your account."
                )

        today = timezone.localdate()
        active_leaves = []
        if user.role in [CustomUser.Role.TEACHER, CustomUser.Role.HOD]:
            active_lrs = (
                FacultyLeaveRequest.objects.filter(
                    requester__user=user,
                    hod_status=ApprovalStatusChoices.APPROVED,
                    from_date__lte=today,
                    to_date__gte=today,
                )
                .exclude(principal_status=ApprovalStatusChoices.REJECTED)
                .order_by('from_date')
            )
            active_leaves = [
                {
                    "id": lr.id,
                    "from_date": lr.from_date.isoformat(),
                    "to_date": lr.to_date.isoformat(),
                    "leave_type": lr.leave_type,
                    "leave_type_label": lr.get_leave_type_display(),
                }
                for lr in active_lrs
            ]

        substitutions = []
        if user.role in [CustomUser.Role.TEACHER, CustomUser.Role.HOD]:
            sub_qs = (
                FacultyLeaveSubstitution.objects.filter(
                    substitute_teacher__user=user,
                    leave_request__hod_status=ApprovalStatusChoices.APPROVED,
                    date__gte=today - timedelta(days=1),
                )
                .exclude(leave_request__principal_status=ApprovalStatusChoices.REJECTED)
                .select_related(
                    'leave_request__requester__user',
                    'substitute_teacher__user',
                )
                .order_by('-date', 'period')
            )
            for sub in sub_qs:
                ta, matched_slot, ac, subj, s_num, y_num = resolve_substitution_context(sub)
                if not ta or not ac or not subj:
                    continue
                enabled_sems = get_admin_enabled_semesters_for_class(ac, role_key=role_key)
                if s_num and s_num not in enabled_sems:
                    continue
                is_open = _is_assignment_attendance_open(ta)
                existing_sess = AttendanceSession.objects.filter(
                    assignment=ta,
                    session_date=sub.date,
                    period_number=sub.period,
                ).select_related('log_entry').first()
                can_edit_sub = is_open
                is_locked_sub = False
                if existing_sess:
                    can_edit_eff, is_locked_sub, _exp, _dl = is_session_editable_by_teacher(existing_sess)
                    can_edit_sub = bool(is_open and can_edit_eff)

                req_user = sub.leave_request.requester.user if sub.leave_request and sub.leave_request.requester else None
                absent_name = (req_user.get_full_name() or req_user.username) if req_user else "Faculty"
                substitutions.append({
                    "substitution_id": sub.id,
                    "date": sub.date.isoformat(),
                    "period_number": sub.period,
                    "period_timing": resolve_period_timing(sub.period, slot=matched_slot, academic_class=ac, target_date=sub.date),
                    "assignment_id": ta.id,
                    "subject_id": subj.id,
                    "subject_code": subj.code,
                    "subject_name": subj.name,
                    "academic_class_id": ac.id,
                    "class_name": str(ac),
                    "year_number": y_num,
                    "year_label": f"Year {y_num}" if y_num else "",
                    "semester_number": s_num,
                    "semester_label": f"Semester {s_num}" if s_num else "",
                    "absent_teacher_name": absent_name,
                    "session_id": existing_sess.id if existing_sess else None,
                    "log_entry_id": existing_sess.log_entry.id if (existing_sess and getattr(existing_sess, 'log_entry', None)) else None,
                    "is_recorded": bool(existing_sess and existing_sess.records.exists()),
                    "is_locked": is_locked_sub,
                    "can_edit": can_edit_sub,
                    "is_attendance_enabled": is_open,
                })

        return Response({
            "years": sorted(years_map.values(), key=lambda x: x["year_number"]),
            "semesters": sorted(semesters_by_year.values(), key=lambda x: (x["year_number"], x["semester_number"])),
            "active_semester": ct_active_sem,
            "selected_semester": effective_ct_sem,
            "subjects": options,
            "substitutions": substitutions,
            "active_leaves": active_leaves,
            "total_assigned_count": total_assigned_count,
            "disabled_by_admin_count": len(inactive_details),
            "inactive_details": inactive_details,
            "status_message": status_message,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='subject-roster', permission_classes=[IsAuthenticated])
    def subject_roster(self, request):
        user = request.user
        assignment_id = request.query_params.get('assignment_id')
        session_id = request.query_params.get('session_id')
        substitution_id = request.query_params.get('substitution_id')
        date_str = request.query_params.get('date')
        period_param = request.query_params.get('period_number')
        parsed_period = int(period_param) if (period_param and str(period_param).isdigit()) else None

        session_obj = None
        explicit_sub = None
        if session_id:
            session_obj = self.get_queryset().filter(id=session_id).first()
            if not session_obj:
                return Response({"detail": "Attendance session not found."}, status=status.HTTP_404_NOT_FOUND)
            assignment = session_obj.assignment
            target_date = session_obj.session_date
            parsed_period = session_obj.period_number
        elif substitution_id:
            explicit_sub = (
                FacultyLeaveSubstitution.objects.filter(
                    id=substitution_id,
                    leave_request__hod_status=ApprovalStatusChoices.APPROVED,
                )
                .exclude(leave_request__principal_status=ApprovalStatusChoices.REJECTED)
                .select_related('leave_request__requester__user', 'substitute_teacher__user')
                .first()
            )
            if not explicit_sub:
                return Response({"detail": "Approved substitution record not found."}, status=status.HTTP_404_NOT_FOUND)
            if user.role == CustomUser.Role.TEACHER and (
                not explicit_sub.substitute_teacher or explicit_sub.substitute_teacher.user_id != user.id
            ):
                raise PermissionDenied("You are not the assigned substitute teacher for this period.")

            assignment, _slot, _ac, _subj, _sem, _yr = resolve_substitution_context(explicit_sub)
            if not assignment:
                return Response({"detail": "Unable to resolve teaching assignment for this substitution."}, status=status.HTTP_400_BAD_REQUEST)
            target_date = explicit_sub.date
            parsed_period = explicit_sub.period
            session_obj = AttendanceSession.objects.filter(
                assignment=assignment,
                session_date=target_date,
                period_number=parsed_period,
            ).select_related('substitute_teacher__user', 'leave_substitution', 'log_entry').first()
        else:
            if not assignment_id:
                return Response({"detail": "assignment_id is required."}, status=status.HTTP_400_BAD_REQUEST)
            assignment = TeacherAssignment.objects.select_related(
                'subject', 'academic_class__course', 'academic_class__academic_year',
                'teacher__user', 'course_basket_item'
            ).filter(id=assignment_id, is_active=True).first()
            if not assignment:
                return Response({"detail": "Teacher assignment not found."}, status=status.HTTP_404_NOT_FOUND)

            try:
                target_date = date.fromisoformat(date_str) if date_str else timezone.localdate()
            except ValueError:
                target_date = timezone.localdate()

            if target_date > timezone.localdate():
                return Response(
                    {"detail": "Attendance cannot be viewed or marked for a future date."},
                    status=status.HTTP_400_BAD_REQUEST
                )

            timetable_info = resolve_timetable_periods_for_assignment(
                assignment,
                target_date,
                requesting_user=user,
            )

            session_qs = AttendanceSession.objects.filter(
                assignment=assignment,
                session_date=target_date,
            ).select_related('substitute_teacher__user', 'leave_substitution', 'log_entry')

            recorded_periods_on_date = [
                {
                    "session_id": s.id,
                    "period_number": s.period_number,
                    "is_locked": s.is_locked,
                }
                for s in session_qs.order_by('period_number', 'id')
            ]

            auto_period = timetable_info.get('auto_detected_period')
            if parsed_period:
                session_obj = session_qs.filter(period_number=parsed_period).first()
                period_source = (
                    timetable_info.get('period_source')
                    if (auto_period and parsed_period == auto_period)
                    else 'manual'
                )
            elif auto_period:
                parsed_period = auto_period
                session_obj = session_qs.filter(period_number=parsed_period).first()
                period_source = timetable_info.get('period_source') or 'timetable'
            else:
                session_obj = session_qs.order_by('-period_number', '-id').first()
                if session_obj:
                    parsed_period = session_obj.period_number
                    period_source = 'session'
                else:
                    parsed_period = 1
                    period_source = 'default'

            is_owner_teacher = False
            is_sub_teacher = False
            is_ct_viewer = False
            if user.role == CustomUser.Role.TEACHER:
                is_owner_teacher = bool(assignment.teacher and assignment.teacher.user_id == user.id)
                auth_check = resolve_period_leave_authority(assignment, target_date, period_number=parsed_period)
                sub_p = auth_check.get('substitute_teacher')
                is_sub_teacher = bool(sub_p and sub_p.user_id == user.id) or bool(
                    session_obj and session_obj.substitute_teacher and session_obj.substitute_teacher.user_id == user.id
                )
                is_ct_viewer = _is_class_teacher_for_assignment(user, assignment)
                if not is_owner_teacher and not is_sub_teacher and not is_ct_viewer:
                    raise PermissionDenied("You are not assigned to this subject class.")
            elif user.role == CustomUser.Role.HOD:
                from common.utils import get_hod_managed_department_ids
                managed_ids = get_hod_managed_department_ids(user, raise_exception=False)
                allowed_assign_depts = {
                    assignment.academic_class.course.department_id if assignment.academic_class and assignment.academic_class.course else None,
                    getattr(assignment, 'target_department_id', None),
                    assignment.teacher.department_id if assignment.teacher else None,
                }
                if not managed_ids or not (managed_ids & allowed_assign_depts):
                    raise PermissionDenied("You are not authorized to access this subject roster.")

        if not assignment:
            return Response({"detail": "Assignment missing for this session."}, status=status.HTTP_400_BAD_REQUEST)

        from common.utils import get_assignment_target_students_queryset, get_enrollment_department_meta
        enrollments = get_assignment_target_students_queryset(assignment)

        existing_map = {}
        if session_obj:
            for r in session_obj.records.select_related('enrollment__student__user'):
                existing_map[r.enrollment_id] = r

        roster = []
        seen_ids = set()
        for enr in enrollments:
            if enr.id in seen_ids:
                continue
            seen_ids.add(enr.id)
            rec = existing_map.get(enr.id)
            su = enr.student.user if enr.student else None
            full_name = (su.get_full_name() or su.username) if su else "Student"
            roster.append({
                "enrollment_id": enr.id,
                "student_uuid": str(enr.student.id) if enr.student_id else "",
                "student_id": getattr(enr.student, 'admission_number', '') or enr.roll_number,
                "roll_number": enr.roll_number,
                "name": full_name,
                "email": getattr(su, 'email', '') if su else "",
                **get_enrollment_department_meta(enr),
                "status": rec.status if rec else "PRESENT",
                "late_time": rec.late_time.strftime("%H:%M") if (rec and rec.late_time) else None,
                "remarks": rec.remarks if rec else "",
            })

        now = timezone.now()
        is_open = _is_assignment_attendance_open(assignment)
        effective_period = session_obj.period_number if session_obj else (parsed_period or 1)
        if 'timetable_info' not in locals():
            timetable_info = resolve_timetable_periods_for_assignment(
                assignment,
                target_date,
                requesting_user=user,
            )
            recorded_periods_on_date = [
                {
                    "session_id": s.id,
                    "period_number": s.period_number,
                    "is_locked": s.is_locked,
                }
                for s in AttendanceSession.objects.filter(
                    assignment=assignment,
                    session_date=target_date,
                ).order_by('period_number', 'id')
            ]
            period_source = 'substitution' if explicit_sub else ('session' if session_obj else 'manual')

        leave_authority = resolve_period_leave_authority(
            assignment,
            target_date,
            period_number=effective_period,
            slot=session_obj.timetable_slot if session_obj else None,
        )
        if explicit_sub and explicit_sub.substitute_teacher_id:
            leave_authority['substitute_teacher'] = explicit_sub.substitute_teacher
            leave_authority['leave_substitution'] = explicit_sub
            leave_authority['is_substituted'] = bool(explicit_sub.substitute_teacher_id != assignment.teacher_id)

        blocked_by_leave = False
        blocked_reason = ""
        sub_profile = leave_authority.get('substitute_teacher') or (session_obj.substitute_teacher if session_obj else None)
        is_substituted = bool(
            leave_authority.get('is_substituted')
            or (session_obj and session_obj.substitute_teacher_id and session_obj.substitute_teacher_id != assignment.teacher_id)
        )
        sub_name = (sub_profile.user.get_full_name() or sub_profile.user.username) if (sub_profile and sub_profile.user) else None
        absent_name = (assignment.teacher.user.get_full_name() or assignment.teacher.user.username) if (assignment.teacher and assignment.teacher.user) else None

        if user.role == CustomUser.Role.TEACHER and assignment.teacher and assignment.teacher.user_id == user.id:
            if not sub_profile or sub_profile.user_id != user.id:
                if is_substituted:
                    blocked_by_leave = True
                    blocked_reason = (
                        f"You are on approved leave and Period {effective_period} is assigned to "
                        f"substitute faculty {sub_name or 'colleague'}. Attendance cannot be marked or edited by you."
                    )
                elif leave_authority.get('absent_on_leave'):
                    blocked_by_leave = True
                    blocked_reason = "You are on approved leave for this date and cannot mark attendance."

        if session_obj:
            can_edit_window, is_locked, expired_24h, lock_deadline = is_session_editable_by_teacher(session_obj, now=now)
        else:
            can_edit_window, is_locked, expired_24h, lock_deadline = True, False, False, None

        is_privileged = user.role in [CustomUser.Role.HOD, CustomUser.Role.ADMIN]
        is_principal = user.role == CustomUser.Role.PRINCIPAL
        is_owner_or_sub = (
            user.role != CustomUser.Role.TEACHER
            or bool(assignment.teacher and assignment.teacher.user_id == user.id)
            or bool(sub_profile and sub_profile.user_id == user.id)
        )
        is_ct_readonly = bool(user.role == CustomUser.Role.TEACHER and not is_owner_or_sub)
        is_active_sem = _is_assignment_semester_enabled_by_admin(
            assignment,
            role_key='SUBJECT_TEACHER' if is_owner_or_sub else 'CLASS_TEACHER'
        )
        today_local = timezone.localdate()
        unlocked_past_edit = bool(
            session_obj
            and session_obj.unlocked_at
            and not session_obj.is_locked
            and now <= session_obj.unlocked_at + timedelta(hours=24)
        )
        teacher_date_allowed = (target_date == today_local) or unlocked_past_edit
        if is_principal:
            can_edit = False
        elif is_privileged:
            can_edit = bool(target_date <= today_local)
        else:
            can_edit = bool(
                is_open
                and is_active_sem
                and target_date <= today_local
                and teacher_date_allowed
                and can_edit_window
                and not blocked_by_leave
                and is_owner_or_sub
            )
        assigned_teacher_name = (
            (assignment.teacher.user.get_full_name() or assignment.teacher.user.username)
            if (assignment.teacher and getattr(assignment.teacher, 'user', None))
            else "Faculty"
        )

        sem_num = _resolve_assignment_semester(assignment)
        yr_num = _resolve_assignment_year(assignment, sem_num)
        log_entry = getattr(session_obj, 'log_entry', None) if session_obj else None
        period_timing = resolve_period_timing(
            effective_period,
            slot=session_obj.timetable_slot if session_obj else leave_authority.get('resolved_slot'),
            academic_class=assignment.academic_class,
            target_date=target_date,
        )

        return Response({
            "session_id": session_obj.id if session_obj else None,
            "substitution_id": (
                explicit_sub.id if explicit_sub
                else (leave_authority['leave_substitution'].id if leave_authority.get('leave_substitution') else None)
            ),
            "session_date": target_date.isoformat(),
            "period_number": effective_period,
            "auto_detected_period": timetable_info.get('auto_detected_period'),
            "period_source": period_source,
            "auto_detected_reason": timetable_info.get('auto_detected_reason', ''),
            "scheduled_periods": timetable_info.get('scheduled_periods', []),
            "configured_periods": timetable_info.get('configured_periods', []),
            "recorded_periods_on_date": recorded_periods_on_date,
            "period_timing": period_timing,
            "is_recorded": bool(session_obj and session_obj.records.exists()),
            "is_locked": is_locked,
            "db_is_locked": bool(session_obj.is_locked) if session_obj else False,
            "expired_24h": expired_24h,
            "can_edit": can_edit,
            "can_unlock": is_privileged,
            "is_read_only": not can_edit,
            "is_attendance_enabled": is_open,
            "is_active_semester": is_active_sem,
            "is_own_assignment": is_owner_or_sub,
            "is_class_teacher_readonly": is_ct_readonly,
            "assigned_teacher_name": assigned_teacher_name,
            "blocked_by_leave": blocked_by_leave,
            "blocked_reason": blocked_reason,
            "leave_status": "Leave" if blocked_by_leave else None,
            "is_substitution": is_substituted,
            "substitute_teacher_name": sub_name if is_substituted else None,
            "absent_teacher_name": absent_name if is_substituted else None,
            "unlocked_at": session_obj.unlocked_at.isoformat() if (session_obj and session_obj.unlocked_at) else None,
            "lock_deadline": lock_deadline.isoformat() if lock_deadline else None,
            "log_entry_id": log_entry.id if log_entry else None,
            "assignment": {
                "id": assignment.id,
                "subject_id": assignment.subject.id,
                "subject_code": assignment.subject.code,
                "subject_name": assignment.subject.name,
                "academic_class_id": assignment.academic_class.id,
                "class_name": str(assignment.academic_class),
                "year_number": yr_num,
                "semester_number": sem_num,
                "assigned_teacher_name": assigned_teacher_name,
                "is_own_assignment": is_owner_or_sub,
                "is_active_semester": is_active_sem,
            },
            "roster": roster,
        }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='unlock', permission_classes=[IsAuthenticated])
    def unlock_session(self, request, pk=None):
        user = request.user
        if user.role not in [CustomUser.Role.HOD, CustomUser.Role.ADMIN]:
            raise PermissionDenied("Only HOD or Admin can unlock attendance sessions.")

        session = self.get_object()
        if user.role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            dept = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
            target_class = session.academic_class or (session.assignment.academic_class if session.assignment else None)
            if target_class and target_class.course.department_id not in managed_ids:
                raise PermissionDenied("Session does not belong to your department.")

        now = timezone.now()
        session.is_locked = False
        session.unlocked_at = now
        session.unlocked_by = user
        session.save(update_fields=['is_locked', 'unlocked_at', 'unlocked_by', 'updated_at'])

        try:
            from common.models import AuditLog
            AuditLog.objects.create(
                user=user,
                action="ATTENDANCE_SESSION_UNLOCKED",
                module="ATTENDANCE",
                object_type="AttendanceSession",
                object_id=str(session.id),
                metadata={"unlocked_by": user.username, "session_date": session.session_date.isoformat()}
            )
        except Exception:
            pass

        return Response({
            "message": "Attendance session unlocked for editing (24-hour window reopened).",
            "session_id": session.id,
            "is_locked": False,
            "unlocked_at": now.isoformat(),
            "can_edit": True,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='department-sessions', permission_classes=[IsAuthenticated])
    def department_sessions(self, request):
        user = request.user
        if user.role not in [CustomUser.Role.HOD, CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            raise PermissionDenied("Only HOD, Principal, or Admin can monitor department attendance sessions.")

        qs = self.get_queryset().filter(session_type=AttendanceSession.SessionType.SUBJECT_LECTURE)
        date_str = request.query_params.get('date')
        faculty_id = request.query_params.get('faculty_id')
        class_id = request.query_params.get('academic_class_id')
        period_param = request.query_params.get('period_number')
        status_filter = str(request.query_params.get('lock_status') or 'ALL').upper()

        if date_str:
            qs = qs.filter(session_date=date_str)
        if user.role in [CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN]:
            from academics.models import Department
            from accounts.principal_portal_helpers import (
                normalize_academic_level_param,
                resolve_department_academic_level,
            )
            from common.utils import resolve_principal_scoped_department
            scoped_d = resolve_principal_scoped_department(user, request=request) if user.role == CustomUser.Role.PRINCIPAL else None
            req_dept = request.query_params.get('department_id') or request.query_params.get('department')
            eff_dept_id = int(req_dept) if (req_dept and str(req_dept).isdigit()) else (scoped_d.id if scoped_d else None)
            if eff_dept_id:
                qs = qs.filter(
                    Q(assignment__academic_class__course__department_id=eff_dept_id)
                    | Q(academic_class__course__department_id=eff_dept_id)
                )
            raw_lvl = request.query_params.get('academic_level') or request.query_params.get('level')
            level_param = normalize_academic_level_param(raw_lvl, allow_all=True) if raw_lvl else 'ALL'
            if level_param in ('UG', 'PG'):
                matched_dept_ids = [
                    d.id for d in Department.objects.filter(is_active=True)
                    if resolve_department_academic_level(d) == level_param
                ]
                qs = qs.filter(
                    Q(academic_class__academic_level=level_param)
                    | Q(academic_class__course__department_id__in=matched_dept_ids)
                    | Q(assignment__academic_class__academic_level=level_param)
                    | Q(assignment__academic_class__course__department_id__in=matched_dept_ids)
                )
        if period_param and str(period_param).upper() != 'ALL' and str(period_param).isdigit():
            qs = qs.filter(period_number=int(period_param))
        if faculty_id and str(faculty_id).isdigit():
            qs = qs.filter(
                Q(substitute_teacher_id=int(faculty_id)) |
                Q(substitute_teacher__isnull=True, assignment__teacher_id=int(faculty_id))
            )
        if class_id and str(class_id).isdigit():
            qs = qs.filter(
                Q(academic_class_id=int(class_id)) |
                Q(assignment__academic_class_id=int(class_id))
            )

        sessions = qs.order_by('-session_date', '-period_number', '-id')[:120]
        now = timezone.now()
        results = []
        for s in sessions:
            can_edit, is_locked_eff, expired_24h, lock_deadline = is_session_editable_by_teacher(s, now=now)
            if status_filter == 'LOCKED' and not is_locked_eff:
                continue
            if status_filter == 'UNLOCKED' and is_locked_eff:
                continue

            recs = s.records.all()
            total = recs.count()
            present = recs.filter(status='PRESENT').count()
            late = recs.filter(status='LATE').count()
            absent = recs.filter(status='ABSENT').count()

            is_sub = bool(
                (s.substitute_teacher_id and s.assignment_id and s.substitute_teacher_id != s.assignment.teacher_id)
                or s.leave_substitution_id
            )
            teaching_teacher = s.substitute_teacher or (s.assignment.teacher if s.assignment else None)
            faculty_name = (
                teaching_teacher.user.get_full_name() or teaching_teacher.user.username
                if (teaching_teacher and teaching_teacher.user) else "—"
            )
            absent_faculty_name = (
                s.assignment.teacher.user.get_full_name() or s.assignment.teacher.user.username
                if (is_sub and s.assignment and s.assignment.teacher and s.assignment.teacher.user) else None
            )
            ac = s.academic_class or (s.assignment.academic_class if s.assignment else None)
            sem_num = _resolve_assignment_semester(s.assignment) if s.assignment else None
            yr_num = _resolve_assignment_year(s.assignment, sem_num) if (s.assignment and sem_num) else (ac.year_number if ac else None)
            log_entry = getattr(s, 'log_entry', None)

            results.append({
                "id": s.id,
                "session_date": s.session_date.isoformat(),
                "period_number": s.period_number,
                "period_timing": resolve_period_timing(s.period_number, slot=s.timetable_slot, academic_class=ac, target_date=s.session_date),
                "subject_code": s.assignment.subject.code if (s.assignment and s.assignment.subject) else "—",
                "subject_name": s.assignment.subject.name if (s.assignment and s.assignment.subject) else "—",
                "class_name": str(ac) if ac else "—",
                "year_number": yr_num,
                "semester_number": sem_num,
                "faculty_name": faculty_name,
                "absent_faculty_name": absent_faculty_name,
                "is_substitution": is_sub,
                "is_locked": is_locked_eff,
                "db_is_locked": s.is_locked,
                "expired_24h": expired_24h,
                "can_teacher_edit": can_edit,
                "unlocked_at": s.unlocked_at.isoformat() if s.unlocked_at else None,
                "unlocked_by_name": (s.unlocked_by.get_full_name() or s.unlocked_by.username) if s.unlocked_by else None,
                "lock_deadline": lock_deadline.isoformat() if lock_deadline else None,
                "total_students": total,
                "present_count": present,
                "late_count": late,
                "absent_count": absent,
                "log_entry_id": log_entry.id if log_entry else None,
                "created_at": s.created_at.strftime("%I:%M %p, %d %b %Y") if s.created_at else "",
            })

        return Response(results, status=status.HTTP_200_OK)

    @action(detail=True, methods=['get'], url_path='print-sheet', permission_classes=[IsAuthenticated])
    def print_sheet(self, request, pk=None):
        session = self.get_object()
        records_qs = session.records.select_related('enrollment__student__user').order_by('enrollment__roll_number')

        rows = []
        present_cnt = 0
        absent_cnt = 0
        late_cnt = 0
        excused_cnt = 0

        for idx, r in enumerate(records_qs, start=1):
            if r.status == 'PRESENT':
                present_cnt += 1
            elif r.status == 'ABSENT':
                absent_cnt += 1
            elif r.status == 'LATE':
                late_cnt += 1
            elif r.status == 'EXCUSED':
                excused_cnt += 1

            su = r.enrollment.student.user if (r.enrollment and r.enrollment.student) else None
            rows.append({
                "index": idx,
                "roll_number": r.enrollment.roll_number if r.enrollment else "",
                "admission_number": getattr(r.enrollment.student, 'admission_number', '') if (r.enrollment and r.enrollment.student) else "",
                "student_name": (su.get_full_name() or su.username) if su else "Student",
                "status": r.status,
                "late_time": r.late_time.strftime("%I:%M %p").lstrip('0') if r.late_time else "",
                "remarks": r.remarks or "",
            })

        total = len(rows)
        pct = round(((present_cnt + late_cnt + excused_cnt) / total * 100), 1) if total > 0 else 0.0
        assignment = session.assignment
        ac = session.academic_class or (assignment.academic_class if assignment else None)

        return Response({
            "session_id": session.id,
            "session_date": session.session_date.isoformat(),
            "period_number": session.period_number,
            "subject_code": assignment.subject.code if (assignment and assignment.subject) else "",
            "subject_name": assignment.subject.name if (assignment and assignment.subject) else "",
            "class_name": str(ac) if ac else "",
            "department_name": ac.course.department.name if (ac and ac.course and ac.course.department) else "",
            "marked_by": (session.marked_by.get_full_name() or session.marked_by.username) if session.marked_by else "",
            "summary": {
                "total": total,
                "present": present_cnt,
                "absent": absent_cnt,
                "late": late_cnt,
                "excused": excused_cnt,
                "attendance_percentage": pct,
            },
            "rows": rows,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='hod-subject-attendance', permission_classes=[IsAuthenticated])
    def hod_subject_attendance(self, request):
        """
        GET /api/v1/attendance/sessions/hod-subject-attendance/?assignment_id=...&date=YYYY-MM-DD&session_id=...
        Returns all recorded lecture sessions on a given date plus full student-by-student attendance
        for HOD/Admin/Principal inspection and optional date-wise recording/override.
        """
        user = request.user
        if user.role not in [CustomUser.Role.HOD, CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            raise PermissionDenied("Only HOD, Principal, or Admin can inspect subject-wise department attendance.")

        assignment_id = request.query_params.get('assignment_id')
        if not assignment_id:
            return Response({"detail": "assignment_id query parameter is required."}, status=status.HTTP_400_BAD_REQUEST)

        assignment = TeacherAssignment.objects.select_related(
            'subject',
            'academic_class__course__department',
            'academic_class__academic_year',
            'teacher__user',
            'course_basket_item__course_basket',
            'target_department',
        ).filter(id=assignment_id, is_active=True).first()
        if not assignment:
            return Response({"detail": "Subject assignment not found."}, status=status.HTTP_404_NOT_FOUND)

        if user.role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            dept = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
            allowed_depts = {
                assignment.academic_class.course.department_id if assignment.academic_class and assignment.academic_class.course else None,
                getattr(assignment, 'target_department_id', None),
                assignment.teacher.department_id if assignment.teacher else None,
            }
            if not (managed_ids & allowed_depts):
                raise PermissionDenied("You are not authorized to view subject attendance outside your department.")

        date_str = request.query_params.get('date')
        try:
            target_date = date.fromisoformat(date_str) if date_str else timezone.localdate()
        except ValueError:
            return Response({"detail": "Invalid date format. Use YYYY-MM-DD."}, status=status.HTTP_400_BAD_REQUEST)

        if target_date > timezone.localdate():
            return Response(
                {"detail": "Attendance cannot be viewed or marked for a future date."},
                status=status.HTTP_400_BAD_REQUEST
            )

        sessions_qs = AttendanceSession.objects.filter(
            assignment=assignment,
            session_date=target_date,
        ).select_related(
            'marked_by',
            'substitute_teacher__user',
            'timetable_slot__period',
        ).order_by('period_number', 'id')

        sessions_list = []
        for s in sessions_qs:
            recs = s.records.all()
            s_tot = recs.count()
            s_pres = recs.filter(status='PRESENT').count()
            s_abs = recs.filter(status='ABSENT').count()
            s_late = recs.filter(status='LATE').count()
            s_exc = recs.filter(status='EXCUSED').count()
            fac_obj = s.substitute_teacher or assignment.teacher
            fac_user = getattr(fac_obj, 'user', None) if fac_obj else None
            fac_name = (fac_user.get_full_name() or fac_user.username) if fac_user else "Faculty"
            m_user = s.marked_by
            m_name = (m_user.get_full_name() or m_user.username) if m_user else fac_name
            m_ts = s.updated_at or s.created_at
            is_sub_sess = bool(
                (s.substitute_teacher_id and s.substitute_teacher_id != assignment.teacher_id)
                or s.leave_substitution_id
            )
            assigned_owner_name = (
                (assignment.teacher.user.get_full_name() or assignment.teacher.user.username)
                if (assignment.teacher and getattr(assignment.teacher, 'user', None))
                else "Faculty"
            )
            sessions_list.append({
                "id": s.id,
                "period_number": s.period_number,
                "period_timing": resolve_period_timing(
                    s.period_number,
                    slot=s.timetable_slot,
                    academic_class=s.academic_class or assignment.academic_class,
                    target_date=target_date,
                ),
                "faculty_name": fac_name,
                "assigned_teacher_name": assigned_owner_name,
                "absent_faculty_name": assigned_owner_name if is_sub_sess else None,
                "substitute_teacher_name": fac_name if is_sub_sess else None,
                "marked_by_name": m_name,
                "marked_by_role": getattr(m_user, 'role', None) if m_user else None,
                "marked_at_display": timezone.localtime(m_ts).strftime("%I:%M %p, %d %b %Y").lstrip("0") if m_ts else "",
                "is_substitution": is_sub_sess,
                "is_locked": s.is_locked,
                "remarks": s.remarks or "",
                "total_students": s_tot,
                "present_count": s_pres,
                "absent_count": s_abs,
                "late_count": s_late,
                "excused_count": s_exc,
            })

        req_session_id = request.query_params.get('session_id')
        req_period_raw = request.query_params.get('period_number')
        req_period_num = int(req_period_raw) if (req_period_raw and str(req_period_raw).isdigit()) else None

        timetable_info = resolve_timetable_periods_for_assignment(
            assignment,
            target_date,
            requesting_user=user,
        )

        active_session = None
        if req_session_id and str(req_session_id).isdigit():
            active_session = sessions_qs.filter(id=int(req_session_id)).first()
        elif req_period_num is not None:
            active_session = sessions_qs.filter(period_number=req_period_num).first()
        else:
            active_session = sessions_qs.first()

        filtered_sessions_list = (
            [s for s in sessions_list if s.get('period_number') == req_period_num]
            if req_period_num is not None
            else sessions_list
        )

        from common.utils import get_assignment_target_students_queryset, get_enrollment_department_meta
        enrollments = get_assignment_target_students_queryset(assignment)

        existing_map = {}
        if active_session:
            for r in active_session.records.all():
                existing_map[r.enrollment_id] = r

        is_recorded = bool(active_session and existing_map)
        roster = []
        seen_ids = set()
        present_cnt = 0
        absent_cnt = 0
        late_cnt = 0
        excused_cnt = 0
        not_marked_cnt = 0

        for enr in enrollments:
            if enr.id in seen_ids:
                continue
            seen_ids.add(enr.id)
            rec = existing_map.get(enr.id)
            status_val = rec.status if rec else 'NOT_MARKED'
            if status_val == 'PRESENT':
                present_cnt += 1
            elif status_val == 'ABSENT':
                absent_cnt += 1
            elif status_val == 'LATE':
                late_cnt += 1
            elif status_val == 'EXCUSED':
                excused_cnt += 1
            else:
                not_marked_cnt += 1

            su = enr.student.user if enr.student else None
            full_name = (su.get_full_name() or su.username) if su else "Student"
            roster.append({
                "enrollment_id": enr.id,
                "student_id": getattr(enr.student, 'admission_number', '') or enr.roll_number,
                "admission_number": getattr(enr.student, 'admission_number', '') or '',
                "roll_number": enr.roll_number,
                "name": full_name,
                "email": getattr(su, 'email', '') if su else "",
                **get_enrollment_department_meta(enr),
                "status": status_val,
                "late_time": rec.late_time.strftime("%H:%M") if (rec and rec.late_time) else None,
                "remarks": rec.remarks if rec else "",
            })

        total_roster = len(roster)
        attended_cnt = present_cnt + late_cnt
        att_pct = round((attended_cnt / total_roster * 100), 1) if (is_recorded and total_roster > 0) else 0.0

        recent_dates = [
            d.isoformat()
            for d in AttendanceSession.objects.filter(
                assignment=assignment,
                session_date__lte=timezone.localdate(),
            )
            .values_list('session_date', flat=True)
            .distinct()
            .order_by('-session_date')[:20]
        ]

        assigned_teacher_name = (
            (assignment.teacher.user.get_full_name() or assignment.teacher.user.username)
            if (assignment.teacher and getattr(assignment.teacher, 'user', None))
            else "Faculty"
        )
        sem_num = _resolve_assignment_semester(assignment)
        if active_session:
            m_info = next((s for s in sessions_list if s['id'] == active_session.id), None)
            marked_by_disp = m_info['marked_by_name'] if m_info else assigned_teacher_name
            marked_at_disp = m_info.get('marked_at_display', '') if m_info else ''
            time_suffix = f" · {marked_at_disp}" if marked_at_disp else ""
            sub_note = (
                f" (Sub for {assigned_teacher_name})"
                if (m_info and m_info.get('is_substitution'))
                else ""
            )
            m_label = f"Marked by {marked_by_disp}{sub_note} · Period {active_session.period_number}{time_suffix}"
        elif req_period_num is not None:
            m_label = f"No attendance recorded for Period {req_period_num} on {target_date.isoformat()}"
        else:
            m_label = f"Not marked by Subject Teacher yet for {target_date.isoformat()}"

        fallback_period = req_period_num or timetable_info.get('auto_detected_period') or 1
        recorded_period_set = {s.get('period_number') for s in sessions_list if s.get('period_number')}
        available_periods = []
        for cfg in timetable_info.get('configured_periods', []):
            p_num = cfg['period_number']
            available_periods.append({
                "period_number": p_num,
                "name": cfg['name'],
                "timing": cfg.get('timing', ''),
                "is_scheduled": cfg.get('is_scheduled', False),
                "has_session": p_num in recorded_period_set,
            })

        return Response({
            "assignment": {
                "id": assignment.id,
                "subject_code": assignment.subject.code,
                "subject_name": assignment.subject.name,
                "class_name": str(assignment.academic_class),
                "semester_number": sem_num,
                "assigned_teacher_name": assigned_teacher_name,
                "is_active_semester": _is_assignment_semester_enabled_by_admin(assignment),
            },
            "session_date": target_date.isoformat(),
            "is_recorded": is_recorded,
            "active_session_id": active_session.id if active_session else None,
            "period_number": active_session.period_number if active_session else fallback_period,
            "selected_period": req_period_num if req_period_num is not None else 'ALL',
            "auto_detected_period": timetable_info.get('auto_detected_period'),
            "scheduled_periods": timetable_info.get('scheduled_periods', []),
            "available_periods": available_periods,
            "marked_status_label": m_label,
            "can_edit": False if user.role == CustomUser.Role.PRINCIPAL else (target_date <= timezone.localdate()),
            "can_unlock": user.role in [CustomUser.Role.HOD, CustomUser.Role.ADMIN],
            "is_read_only": user.role == CustomUser.Role.PRINCIPAL,
            "sessions": filtered_sessions_list,
            "all_day_sessions": sessions_list,
            "recent_dates": recent_dates,
            "summary": {
                "total": total_roster,
                "present": attended_cnt,
                "raw_present": present_cnt,
                "absent": absent_cnt,
                "late": late_cnt,
                "excused": excused_cnt,
                "not_marked": not_marked_cnt,
                "percentage": att_pct,
            },
            "roster": roster,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='hod-period-attendance', permission_classes=[IsAuthenticated])
    def hod_period_attendance(self, request):
        """
        GET /api/v1/attendance/sessions/hod-period-attendance/?academic_class_id=...&semester=1&date=YYYY-MM-DD&period_number=ALL
        Returns period-by-period lecture sessions and scheduled timetable slots for a cohort/semester
        and date, with full student-level status breakdown for HOD inspection.
        """
        user = request.user
        if user.role not in [CustomUser.Role.HOD, CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            raise PermissionDenied("Only HOD, Principal, or Admin can inspect period-wise attendance.")

        class_id = request.query_params.get('academic_class_id') or request.query_params.get('class_id')
        requested_sem = request.query_params.get('semester') or request.query_params.get('semester_number')
        date_str = request.query_params.get('date')
        req_period_raw = request.query_params.get('period_number')
        req_period_num = int(req_period_raw) if (req_period_raw and str(req_period_raw).isdigit()) else None

        try:
            target_date = date.fromisoformat(date_str) if date_str else timezone.localdate()
        except ValueError:
            return Response({"detail": "Invalid date format. Use YYYY-MM-DD."}, status=status.HTTP_400_BAD_REQUEST)

        if target_date > timezone.localdate():
            return Response(
                {"detail": "Attendance cannot be viewed or marked for a future date."},
                status=status.HTTP_400_BAD_REQUEST
            )

        from common.utils import (
            get_assignment_target_students_queryset,
            get_enrollment_department_meta,
            get_hod_managed_department_ids,
        )

        if class_id and str(class_id).isdigit():
            base_class = AcademicClass.objects.select_related('course__department', 'academic_year').filter(
                id=int(class_id), is_active=True
            ).first()
            if not base_class:
                return Response({"detail": "Academic class not found."}, status=status.HTTP_404_NOT_FOUND)
        elif user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
            base_class = AcademicClass.objects.select_related('course__department', 'academic_year').filter(
                course__department_id__in=managed_ids, is_active=True
            ).first()
            if not base_class:
                return Response({"detail": "No active class found for your department."}, status=status.HTTP_404_NOT_FOUND)
        else:
            from academics.models import Department
            from accounts.principal_portal_helpers import (
                normalize_academic_level_param,
                resolve_department_academic_level,
            )
            from common.utils import resolve_principal_scoped_department
            scoped_d = resolve_principal_scoped_department(user, request=request) if user.role == CustomUser.Role.PRINCIPAL else None
            req_dept = request.query_params.get('department_id') or request.query_params.get('department')
            eff_dept_id = int(req_dept) if (req_dept and str(req_dept).isdigit()) else (scoped_d.id if scoped_d else None)
            base_qs = AcademicClass.objects.select_related('course__department', 'academic_year').filter(is_active=True)
            if eff_dept_id:
                base_qs = base_qs.filter(course__department_id=eff_dept_id)
            raw_lvl = request.query_params.get('academic_level') or request.query_params.get('level')
            level_param = normalize_academic_level_param(raw_lvl, allow_all=True) if raw_lvl else 'ALL'
            if level_param in ('UG', 'PG'):
                matched_dept_ids = [
                    d.id for d in Department.objects.filter(is_active=True)
                    if resolve_department_academic_level(d) == level_param
                ]
                base_qs = base_qs.filter(
                    Q(academic_level=level_param) | Q(course__department_id__in=matched_dept_ids)
                )
            base_class = base_qs.first()
            if not base_class:
                return Response({"detail": "No active class found."}, status=status.HTTP_404_NOT_FOUND)

        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
            if base_class.course.department_id not in managed_ids:
                raise PermissionDenied("You cannot inspect attendance for classes outside your department.")

        if requested_sem and str(requested_sem).isdigit():
            sem_num = int(requested_sem)
            yr_num = (sem_num - 1) // 2 + 1
            target_class = (
                AcademicClass.objects.select_related('course__department', 'academic_year').filter(
                    course_id=base_class.course_id,
                    academic_year_id=base_class.academic_year_id,
                    year_number=yr_num,
                    is_active=True,
                ).first()
                or base_class
            )
        else:
            target_class = base_class
            sem_num = (
                getattr(target_class, 'active_semester', None)
                or ((target_class.year_number * 2 - 1) if target_class.year_number else 1)
            )
            sem_num = int(sem_num)

        dept_id = target_class.course.department_id if target_class.course else None
        cohort_session_qs = AttendanceSession.objects.filter(
            session_type=AttendanceSession.SessionType.SUBJECT_LECTURE,
            assignment__isnull=False,
        ).filter(
            Q(academic_class=target_class)
            | Q(assignment__academic_class=target_class)
            | Q(
                academic_class__course_id=target_class.course_id,
                academic_class__academic_year_id=target_class.academic_year_id,
            )
            | Q(
                assignment__target_department_id=dept_id,
                assignment__academic_class__academic_year_id=target_class.academic_year_id,
            )
        ).select_related(
            'assignment__subject',
            'assignment__academic_class__course__department',
            'assignment__academic_class__academic_year',
            'assignment__course_basket_item__course_basket',
            'assignment__teacher__user',
            'marked_by',
            'substitute_teacher__user',
            'leave_substitution__leave_request__requester__user',
            'timetable_slot__period',
        ).distinct()

        day_sessions_all = [
            s for s in cohort_session_qs.filter(session_date=target_date).order_by('period_number', 'id')
            if _resolve_assignment_semester(s.assignment) == sem_num
        ]

        day_code = DAY_TO_CODE.get(target_date.weekday())
        scheduled_slots_for_day = []
        if day_code:
            raw_slots = list(
                TimetableSlot.objects.filter(
                    is_active=True,
                    period__day_of_week=day_code,
                    period__is_break=False,
                )
                .filter(
                    Q(academic_class=target_class)
                    | Q(
                        teacher_assignment__academic_class__course_id=target_class.course_id,
                        teacher_assignment__academic_class__academic_year_id=target_class.academic_year_id,
                    )
                    | Q(
                        teacher_assignment__target_department_id=dept_id,
                        teacher_assignment__academic_class__academic_year_id=target_class.academic_year_id,
                    )
                )
                .select_related(
                    'period',
                    'teacher_assignment__subject',
                    'teacher_assignment__academic_class__course__department',
                    'teacher_assignment__academic_class__academic_year',
                    'teacher_assignment__course_basket_item__course_basket',
                    'teacher_assignment__teacher__user',
                    'substitute_teacher__user',
                    'classroom',
                )
                .order_by('period__period_number', 'id')
            )
            scheduled_slots_for_day = [
                sl for sl in raw_slots
                if sl.teacher_assignment and _resolve_assignment_semester(sl.teacher_assignment) == sem_num
            ]

        period_cards = []
        recorded_slot_keys = set()

        for sess in day_sessions_all:
            if req_period_num is not None and sess.period_number != req_period_num:
                continue

            assignment = sess.assignment
            recorded_slot_keys.add((sess.period_number, assignment.id))

            enrollments = get_assignment_target_students_queryset(assignment)
            rec_map = {r.enrollment_id: r for r in sess.records.all()}
            roster_rows = []
            seen_enr = set()
            p_cnt = a_cnt = l_cnt = e_cnt = nm_cnt = 0

            for enr in enrollments:
                if enr.id in seen_enr:
                    continue
                seen_enr.add(enr.id)
                rec = rec_map.get(enr.id)
                st_val = rec.status if rec else 'NOT_MARKED'
                if st_val == 'PRESENT':
                    p_cnt += 1
                elif st_val == 'ABSENT':
                    a_cnt += 1
                elif st_val == 'LATE':
                    l_cnt += 1
                elif st_val == 'EXCUSED':
                    e_cnt += 1
                else:
                    nm_cnt += 1

                su = enr.student.user if enr.student else None
                roster_rows.append({
                    "enrollment_id": enr.id,
                    "student_id": getattr(enr.student, 'admission_number', '') or enr.roll_number,
                    "admission_number": getattr(enr.student, 'admission_number', '') or '',
                    "roll_number": enr.roll_number,
                    "name": (su.get_full_name() or su.username) if su else "Student",
                    **get_enrollment_department_meta(enr),
                    "status": st_val,
                    "late_time": rec.late_time.strftime("%H:%M") if (rec and rec.late_time) else None,
                    "remarks": rec.remarks if rec else "",
                })

            total_r = len(roster_rows)
            att_r = p_cnt + l_cnt
            pct_r = round((att_r / total_r * 100), 1) if total_r > 0 else 0.0

            is_sub = bool(
                (sess.substitute_teacher_id and assignment and sess.substitute_teacher_id != assignment.teacher_id)
                or sess.leave_substitution_id
            )
            assigned_fac_user = getattr(assignment.teacher, 'user', None) if (assignment and assignment.teacher) else None
            assigned_fac_name = (assigned_fac_user.get_full_name() or assigned_fac_user.username) if assigned_fac_user else "Faculty"
            cond_fac = sess.substitute_teacher or (assignment.teacher if assignment else None)
            cond_fac_user = getattr(cond_fac, 'user', None) if cond_fac else None
            cond_fac_name = (cond_fac_user.get_full_name() or cond_fac_user.username) if cond_fac_user else assigned_fac_name
            m_user = sess.marked_by
            m_name = (m_user.get_full_name() or m_user.username) if m_user else cond_fac_name
            m_ts = sess.updated_at or sess.created_at

            period_cards.append({
                "key": f"session-{sess.id}",
                "session_id": sess.id,
                "can_edit": user.role != CustomUser.Role.PRINCIPAL,
                "can_unlock": user.role in [CustomUser.Role.HOD, CustomUser.Role.ADMIN],
                "is_read_only": user.role == CustomUser.Role.PRINCIPAL,
                "period_number": sess.period_number,
                "period_timing": resolve_period_timing(
                    sess.period_number,
                    slot=sess.timetable_slot,
                    academic_class=sess.academic_class or target_class,
                    target_date=target_date,
                ),
                "assignment_id": assignment.id,
                "subject_code": assignment.subject.code if assignment.subject else "",
                "subject_name": assignment.subject.name if assignment.subject else "",
                "assigned_teacher_name": assigned_fac_name,
                "faculty_name": cond_fac_name,
                "marked_by_name": m_name,
                "marked_by_role": getattr(m_user, 'role', None) if m_user else None,
                "marked_at_display": timezone.localtime(m_ts).strftime("%I:%M %p, %d %b %Y").lstrip("0") if m_ts else "",
                "is_substitution": is_sub,
                "absent_faculty_name": assigned_fac_name if is_sub else None,
                "is_recorded": bool(rec_map),
                "is_locked": sess.is_locked,
                "remarks": sess.remarks or "",
                "summary": {
                    "total": total_r,
                    "present": att_r,
                    "raw_present": p_cnt,
                    "absent": a_cnt,
                    "late": l_cnt,
                    "excused": e_cnt,
                    "not_marked": nm_cnt,
                    "percentage": pct_r,
                },
                "roster": roster_rows,
            })

        # Also include scheduled TimetableSlots not yet recorded on target_date
        for sl in scheduled_slots_for_day:
            p_num = int(sl.period.period_number)
            ta = sl.teacher_assignment
            if req_period_num is not None and p_num != req_period_num:
                continue
            if (p_num, ta.id) in recorded_slot_keys:
                continue

            auth = resolve_period_leave_authority(ta, target_date, period_number=p_num, slot=sl)
            sub_p = auth.get('substitute_teacher') or sl.substitute_teacher
            is_sub = bool(sub_p and ta.teacher and sub_p.id != ta.teacher.id)
            assigned_fac_user = getattr(ta.teacher, 'user', None) if ta.teacher else None
            assigned_fac_name = (assigned_fac_user.get_full_name() or assigned_fac_user.username) if assigned_fac_user else "Faculty"
            cond_fac = sub_p or ta.teacher
            cond_fac_user = getattr(cond_fac, 'user', None) if cond_fac else None
            cond_fac_name = (cond_fac_user.get_full_name() or cond_fac_user.username) if cond_fac_user else assigned_fac_name

            enrollments = get_assignment_target_students_queryset(ta)
            roster_rows = []
            seen_enr = set()
            for enr in enrollments:
                if enr.id in seen_enr:
                    continue
                seen_enr.add(enr.id)
                su = enr.student.user if enr.student else None
                roster_rows.append({
                    "enrollment_id": enr.id,
                    "student_id": getattr(enr.student, 'admission_number', '') or enr.roll_number,
                    "admission_number": getattr(enr.student, 'admission_number', '') or '',
                    "roll_number": enr.roll_number,
                    "name": (su.get_full_name() or su.username) if su else "Student",
                    **get_enrollment_department_meta(enr),
                    "status": "NOT_MARKED",
                    "late_time": None,
                    "remarks": "",
                })

            period_cards.append({
                "key": f"slot-{sl.id}",
                "session_id": None,
                "period_number": p_num,
                "period_timing": resolve_period_timing(p_num, slot=sl, academic_class=target_class, target_date=target_date),
                "assignment_id": ta.id,
                "subject_code": ta.subject.code if ta.subject else "",
                "subject_name": ta.subject.name if ta.subject else "",
                "assigned_teacher_name": assigned_fac_name,
                "faculty_name": cond_fac_name,
                "marked_by_name": None,
                "marked_by_role": None,
                "marked_at_display": "",
                "is_substitution": is_sub,
                "absent_faculty_name": assigned_fac_name if is_sub else None,
                "is_recorded": False,
                "is_locked": False,
                "remarks": "",
                "summary": {
                    "total": len(roster_rows),
                    "present": 0,
                    "raw_present": 0,
                    "absent": 0,
                    "late": 0,
                    "excused": 0,
                    "not_marked": len(roster_rows),
                    "percentage": 0.0,
                },
                "roster": roster_rows,
            })

        period_cards.sort(key=lambda c: (c.get('period_number') or 99, c.get('subject_code') or ''))

        configured_periods = get_configured_periods_for_date(target_class, target_date)
        rec_p_set = {s.period_number for s in day_sessions_all if s.period_number}
        sched_p_set = {int(sl.period.period_number) for sl in scheduled_slots_for_day}
        max_seen_p = max(list(rec_p_set | sched_p_set) or [0])

        periods_by_num = {cfg['period_number']: cfg for cfg in configured_periods}
        for p_num in range(1, max(8, max_seen_p) + 1):
            if p_num not in periods_by_num:
                periods_by_num[p_num] = {
                    "period_number": p_num,
                    "name": f"Period {p_num}",
                    "timing": "",
                }

        available_periods = [
            {
                "period_number": k,
                "name": periods_by_num[k]["name"],
                "timing": periods_by_num[k].get("timing", ""),
                "has_session": k in rec_p_set,
                "is_scheduled": k in sched_p_set,
            }
            for k in sorted(periods_by_num.keys())
        ]

        recent_dates = [
            d.isoformat()
            for d in cohort_session_qs.filter(session_date__lte=timezone.localdate())
            .values_list('session_date', flat=True)
            .distinct()
            .order_by('-session_date')[:20]
        ]

        return Response({
            "is_read_only": user.role == CustomUser.Role.PRINCIPAL,
            "can_edit": user.role in [CustomUser.Role.HOD, CustomUser.Role.ADMIN],
            "can_unlock": user.role in [CustomUser.Role.HOD, CustomUser.Role.ADMIN],
            "class_info": {
                "id": target_class.id,
                "name": str(target_class),
                "course_code": target_class.course.code if target_class.course else "",
                "semester": sem_num,
                "academic_year": target_class.academic_year.name if target_class.academic_year else "",
            },
            "session_date": target_date.isoformat(),
            "day_of_week": target_date.strftime("%A"),
            "selected_period": req_period_num if req_period_num is not None else 'ALL',
            "available_periods": available_periods,
            "recent_dates": recent_dates,
            "summary": {
                "recorded_periods_count": len(day_sessions_all),
                "scheduled_periods_count": len(scheduled_slots_for_day),
                "total_periods_shown": len(period_cards),
            },
            "periods": period_cards,
        }, status=status.HTTP_200_OK)