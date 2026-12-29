from datetime import date as dt_date, timedelta
from django.db import IntegrityError, transaction
from django.db.models import Q, Count, F, ProtectedError
from django.utils import timezone

from rest_framework import viewsets, status, exceptions
from rest_framework.views import APIView
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.filters import SearchFilter

from common.permissions import IsHODUserRole
from common.utils import ensure_hod_teacher_profile, get_admin_enabled_semesters_for_class
from accounts.serializers import find_users_by_phone, normalize_phone_digits

from accounts.models import CustomUser
from academics.models import (
    Subject,
    AcademicClass,
    AcademicYear,
    Department,
    DepartmentHODAssignment,
    CourseBasketItem,
)
from students.models import (
    StudentAcademicEnrollment,
    StudentSubjectEnrollment,
    StudentLeaveRequest,
)
from notifications.models import Notification
from attendance.models import AttendanceSession, AttendanceRecord
from timetable.models import TimetableSlot, PeriodDefinition
from timetable.serializers import PeriodDefinitionSerializer

from ..models import (
    ApprovalStatusChoices,
    TeacherProfile,
    TeacherAssignment,
    ClassTeacherAssignment,
    FacultyLeaveRequest,
    FacultyLeaveSubstitution,
)
from .leave_views import (
    compute_teacher_working_hours,
    compute_teacher_leave_summary,
    compute_teacher_monthly_workload_and_leave,
    build_teacher_timetable_schedule,
    expire_stale_leave_and_sub_notifications,
)
from ..serializers import (
    TeacherProfileSerializer,
    TeacherProfileListSerializer,
    TeacherProfileCompactSerializer,
    TeacherAssignmentSerializer,
)
from .utils import resolve_safe_hod_department, resolve_active_class_for_class_teacher


class TeacherProfileViewSet(viewsets.ModelViewSet):
    serializer_class = TeacherProfileSerializer
    permission_classes = [IsAuthenticated]
    filter_backends = [SearchFilter]
    search_fields = [
        'employee_id',
        'user__first_name',
        'user__last_name',
        'user__email',
        'specialization',
        'qualification',
        'department__name'
    ]

    def _enforce_staff_role(self, request, allow_teacher=True):
        user = request.user
        role = str(getattr(user, 'role', '') or '').upper()
        if user.is_staff or user.is_superuser or role in ['ADMIN', 'PRINCIPAL', 'HOD']:
            return
        if allow_teacher and 'TEACHER' in role:
            return
        raise exceptions.PermissionDenied("You do not have permission to access faculty records.")

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return TeacherProfile.objects.none()

        qs = TeacherProfile.objects.select_related('user', 'department').order_by('id')
        user_role = str(getattr(user, 'role', '')).upper()

        from accounts.principal_portal_helpers import (
            normalize_academic_level_param,
            resolve_department_academic_level,
        )
        raw_lvl = self.request.query_params.get('academic_level') or self.request.query_params.get('level')
        level_filter = normalize_academic_level_param(raw_lvl, allow_all=True) if raw_lvl not in (None, '') else 'ALL'
        if level_filter == '__INVALID__':
            raise exceptions.ValidationError({'academic_level': ["academic_level must be 'UG', 'PG', or 'ALL'."]})

        def _apply_level_filter(target_qs):
            if level_filter not in ('UG', 'PG'):
                return target_qs
            matching_dept_ids = [
                d.id for d in Department.objects.filter(is_active=True)
                if resolve_department_academic_level(d) == level_filter
            ]
            return target_qs.filter(
                Q(department_id__in=matching_dept_ids)
                | Q(department__isnull=True, academic_level=level_filter)
            )

        if 'HOD' in user_role:
            from common.utils import get_hod_managed_departments
            managed_depts = get_hod_managed_departments(user, raise_exception=False)
            dept = managed_depts[0] if managed_depts else resolve_safe_hod_department(user)
            target_depts = managed_depts if managed_depts else ([dept] if dept else [])
            if target_depts:
                active_hod_user_ids = list(
                    DepartmentHODAssignment.objects.filter(
                        department__in=target_depts, is_active=True
                    ).values_list('hod_id', flat=True)
                )
                hod_check_ids = list({user.id, *active_hod_user_ids})
                existing_hod_tp_ids = set(
                    TeacherProfile.objects.filter(user_id__in=hod_check_ids).values_list('user_id', flat=True)
                )
                missing_ids = [hid for hid in hod_check_ids if hid not in existing_hod_tp_ids]
                if missing_ids:
                    for h_user in CustomUser.objects.filter(id__in=missing_ids):
                        ensure_hod_teacher_profile(h_user, dept)

                scoped_hod_qs = qs.filter(
                    Q(department__in=target_depts) | Q(user=user) | Q(user_id__in=active_hod_user_ids)
                ).filter(is_active=True).distinct()
                return _apply_level_filter(scoped_hod_qs)

            return _apply_level_filter(qs.filter(user=user, is_active=True))

        if any(r in user_role for r in ['ADMIN', 'PRINCIPAL']) or user.is_staff or user.is_superuser:
            from common.utils import resolve_principal_scoped_department
            scoped_dept = resolve_principal_scoped_department(user, request=self.request)
            dept_id = (
                self.request.query_params.get('department')
                or self.request.query_params.get('department_id')
                or (scoped_dept.id if scoped_dept else None)
            )
            if dept_id and str(dept_id).isdigit():
                dept_id_int = int(dept_id)
                active_assigns = list(
                    DepartmentHODAssignment.objects.filter(
                        department_id=dept_id_int, is_active=True
                    ).select_related('hod', 'department')
                )
                active_hod_user_ids = [a.hod_id for a in active_assigns if a.hod_id]
                if active_hod_user_ids:
                    existing_hod_tp_ids = set(
                        TeacherProfile.objects.filter(user_id__in=active_hod_user_ids).values_list('user_id', flat=True)
                    )
                    for a in active_assigns:
                        if a.hod_id and a.hod_id not in existing_hod_tp_ids and a.hod:
                            ensure_hod_teacher_profile(a.hod, a.department)
                qs = qs.filter(Q(department_id=dept_id_int) | Q(user_id__in=active_hod_user_ids))
            return _apply_level_filter(qs.filter(is_active=True))

        if 'TEACHER' in user_role:
            return _apply_level_filter(qs.filter(user=user, is_active=True))

        return TeacherProfile.objects.none()

    def get_serializer_class(self):
        if self.action == 'list':
            compact_flag = str(self.request.query_params.get('compact') or '').strip().lower()
            if compact_flag in ('1', 'true', 'yes'):
                return TeacherProfileCompactSerializer
            return TeacherProfileListSerializer
        return TeacherProfileSerializer

    def _prefetch_directory_profiles(self, profiles, request):
        """
        Pre-populates primary classes, active subject assignments, timetable slot
        counts, and weekly working hours onto TeacherProfile instances in bulk
        queries so directory listing avoids N+1 database round-trips.
        """
        if not profiles:
            return

        from datetime import timedelta
        from academics.models import AcademicClass
        from attendance.models import AttendanceSession
        from timetable.models import TimetableSlot
        from .leave_views import (
            _compute_period_duration_hours,
            _extract_academic_context_params,
            assignment_matches_academic_context,
            compute_teacher_working_hours,
            slot_matches_academic_context,
        )
        from ..models import ApprovalStatusChoices, FacultyLeaveSubstitution

        profile_ids = [tp.id for tp in profiles]
        ay_id, yr_num, sem_num = _extract_academic_context_params(request)

        # 1. Bulk load primary Class Teacher classes
        primary_cls_map = {pid: [] for pid in profile_ids}
        for ac in AcademicClass.objects.filter(
            class_teacher_id__in=profile_ids,
            is_active=True,
        ).select_related('course', 'academic_year'):
            if ac.class_teacher_id in primary_cls_map:
                primary_cls_map[ac.class_teacher_id].append(ac)

        # 2. Bulk load active TeacherAssignments matching context
        assign_map = {pid: [] for pid in profile_ids}
        assign_seen = {pid: set() for pid in profile_ids}
        raw_assignments = (
            TeacherAssignment.objects.filter(
                teacher_id__in=profile_ids,
                is_active=True,
            )
            .filter(
                Q(approval_status__in=['APPROVED', 'ACTIVE'])
                | Q(approval_status__isnull=True)
                | Q(approval_status='')
            )
            .select_related(
                'subject',
                'academic_class__course',
                'academic_class__academic_year',
                'course_basket_item__course_basket',
            )
            .order_by('id')
        )
        for a in raw_assignments:
            if not assignment_matches_academic_context(
                a, academic_year_id=ay_id, year_number=yr_num, semester=sem_num
            ):
                continue
            key = (a.subject_id, a.academic_class_id)
            if key in assign_seen[a.teacher_id]:
                continue
            assign_seen[a.teacher_id].add(key)
            assign_map[a.teacher_id].append(a)

        # 3. Bulk load active TimetableSlots for slot counts & base weekly hours
        slot_counts_map = {pid: {"by_assignment": {}, "by_class": {}} for pid in profile_ids}
        base_hours_map = {pid: {"periods": 0, "hours": 0.0, "seen": set()} for pid in profile_ids}
        slots_qs = (
            TimetableSlot.objects.filter(
                is_active=True,
                teacher_assignment__teacher_id__in=profile_ids,
                teacher_assignment__is_active=True,
            )
            .exclude(teacher_assignment__approval_status='REJECTED')
            .select_related(
                'period',
                'academic_class',
                'teacher_assignment__academic_class',
                'teacher_assignment__subject',
                'teacher_assignment__course_basket_item__course_basket',
                'course_basket_item__course_basket',
            )
        )
        for slot in slots_qs:
            tid = slot.teacher_assignment.teacher_id
            if tid not in slot_counts_map:
                continue
            if not slot_matches_academic_context(
                slot, academic_year_id=ay_id, year_number=yr_num, semester=sem_num
            ):
                continue
            cell_key = (slot.period_id, slot.academic_class_id)
            bh = base_hours_map[tid]
            if cell_key in bh["seen"]:
                continue
            bh["seen"].add(cell_key)
            bh["periods"] += 1
            bh["hours"] += _compute_period_duration_hours(slot.period)

            sc = slot_counts_map[tid]
            if slot.teacher_assignment_id:
                sc["by_assignment"][slot.teacher_assignment_id] = sc["by_assignment"].get(slot.teacher_assignment_id, 0) + 1
            if slot.academic_class_id:
                sc["by_class"][slot.academic_class_id] = sc["by_class"].get(slot.academic_class_id, 0) + 1

        # 4. Identify teachers with active weekly substitutions so only those compute dynamic overrides
        ref_date = timezone.localdate()
        week_start = ref_date - timedelta(days=ref_date.weekday())
        week_end = week_start + timedelta(days=6)
        teachers_with_subs = set(
            FacultyLeaveSubstitution.objects.filter(
                substitute_teacher_id__in=profile_ids,
                leave_request__hod_status=ApprovalStatusChoices.APPROVED,
                date__gte=week_start,
                date__lte=week_end,
            )
            .exclude(leave_request__principal_status=ApprovalStatusChoices.REJECTED)
            .values_list('substitute_teacher_id', flat=True)
        )
        teachers_with_subs |= set(
            AttendanceSession.objects.filter(
                session_type=AttendanceSession.SessionType.SUBJECT_LECTURE,
                session_date__gte=week_start,
                session_date__lte=week_end,
                substitute_teacher_id__in=profile_ids,
            ).values_list('substitute_teacher_id', flat=True)
        )
        teachers_with_subs |= set(
            TimetableSlot.objects.filter(
                is_active=True,
                substitute_teacher_id__in=profile_ids,
            ).values_list('substitute_teacher_id', flat=True)
        )

        for tp in profiles:
            tp._cached_primary_classes = primary_cls_map.get(tp.id, [])
            tp._cached_active_assignments = assign_map.get(tp.id, [])
            tp._cached_slot_counts = slot_counts_map.get(tp.id, {"by_assignment": {}, "by_class": {}})
            if tp.id in teachers_with_subs:
                tp._cached_working_hours = compute_teacher_working_hours(
                    tp, target_date=ref_date, academic_year_id=ay_id, year_number=yr_num, semester=sem_num
                )
            else:
                bh = base_hours_map[tp.id]
                hrs = round(bh["hours"], 2)
                tp._cached_working_hours = {
                    "base_weekly_periods": bh["periods"],
                    "base_weekly_hours": hrs,
                    "weekly_substituted_periods": 0,
                    "weekly_substituted_hours": 0.0,
                    "substituted_periods": 0,
                    "substituted_hours": 0.0,
                    "total_weekly_periods": bh["periods"],
                    "total_weekly_hours": hrs,
                    "week_start": week_start.isoformat(),
                    "week_end": week_end.isoformat(),
                }

    def list(self, request, *args, **kwargs):
        self._enforce_staff_role(request, allow_teacher=True)
        compact_flag = str(request.query_params.get('compact') or '').strip().lower()
        is_compact = compact_flag in ('1', 'true', 'yes')

        queryset = self.filter_queryset(self.get_queryset())
        page = self.paginate_queryset(queryset)
        if page is not None:
            items = list(page)
            if not is_compact:
                self._prefetch_directory_profiles(items, request)
            serializer = self.get_serializer(items, many=True)
            return self.get_paginated_response(serializer.data)

        items = list(queryset)
        if not is_compact:
            self._prefetch_directory_profiles(items, request)
        serializer = self.get_serializer(items, many=True)
        return Response(serializer.data)

    @action(detail=False, methods=['get'], url_path='directory-stats')
    def directory_stats(self, request):
        self._enforce_staff_role(request, allow_teacher=False)
        from django.db.models import Count
        qs = self.get_queryset()
        agg = qs.aggregate(
            total_faculty=Count('id', distinct=True),
            active_profiles=Count('id', filter=Q(is_active=True), distinct=True),
            pending_review=Count(
                'id',
                filter=(
                    Q(qualification__isnull=True) | Q(qualification="") |
                    Q(specialization__isnull=True) | Q(specialization="")
                ),
                distinct=True,
            ),
        )
        total_faculty = agg['total_faculty'] or 0
        active_profiles = agg['active_profiles'] or 0
        pending_review = agg['pending_review'] or 0
        completion_pct = round((active_profiles / total_faculty * 100), 1) if total_faculty > 0 else 100
        return Response({
            "total_faculty": total_faculty,
            "active_profiles": active_profiles,
            "pending_review": pending_review,
            "completion_percentage": completion_pct
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='cross-department')
    def cross_department(self, request):
        self._enforce_staff_role(request, allow_teacher=True)
        dept_id = request.query_params.get('department_id') or request.query_params.get('department')
        include_own = str(request.query_params.get('include_own') or '').lower().strip() == 'true'
        qs = (
            TeacherProfile.objects.filter(is_active=True)
            .select_related('user', 'department')
            .annotate(
                active_subjects_count=Count(
                    'subject_assignments',
                    filter=Q(subject_assignments__is_active=True),
                )
            )
        )
        if dept_id and str(dept_id).lower() != 'all':
            qs = qs.filter(department_id=dept_id)
        elif not include_own and request.user.role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            own_ids = get_hod_managed_department_ids(request.user, raise_exception=False)
            if own_ids:
                qs = qs.exclude(department_id__in=own_ids)

        data = []
        for tp in qs.order_by('department__name', 'user__first_name'):
            user_obj = tp.user
            raw_name = user_obj.get_full_name() or user_obj.username
            desig = getattr(tp, 'designation', '') or getattr(user_obj, 'designation', '') or ''
            is_hod = (user_obj.role == CustomUser.Role.HOD) or ('HOD' in desig.upper() if desig else False)
            data.append({
                "id": tp.id,
                "name": f"{raw_name} (HOD)" if is_hod else raw_name,
                "raw_name": raw_name,
                "email": user_obj.email,
                "employee_id": tp.employee_id,
                "department_id": tp.department_id,
                "department_name": tp.department.name if tp.department else '',
                "department_code": tp.department.code if tp.department else '',
                "designation": desig or ('Head of Department' if is_hod else ''),
                "is_hod": is_hod,
                "initials": "".join([n[0] for n in raw_name.split() if n])[:2].upper() or 'FA',
                "active_subjects_count": getattr(tp, 'active_subjects_count', 0) or 0,
            })
        return Response(data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='departments-list')
    def departments_list(self, request):
        from academics.models import Course

        self._enforce_staff_role(request, allow_teacher=True)
        departments = list(Department.objects.filter(is_active=True).order_by('name'))
        dept_ids = [d.id for d in departments]
        courses_by_dept = {}
        for course in Course.objects.filter(department_id__in=dept_ids, is_active=True).order_by('id'):
            courses_by_dept.setdefault(course.department_id, []).append(course)

        faculty_counts = dict(
            TeacherProfile.objects.filter(department_id__in=dept_ids, is_active=True)
            .values('department_id')
            .annotate(cnt=Count('id'))
            .values_list('department_id', 'cnt')
        )

        data = []
        for d in departments:
            dept_courses = courses_by_dept.get(d.id, [])
            streams = []
            if len(dept_courses) > 1:
                for c in dept_courses:
                    c_code_up = str(c.code or '').upper().strip()
                    short_lbl = c.name
                    if c_code_up == 'BA_CE':
                        short_lbl = 'BA Comm. English'
                    elif c_code_up == 'BA_LIT':
                        short_lbl = 'BA Literature'
                    streams.append({
                        "course_id": c.id,
                        "course_code": c.code,
                        "course_name": c.name,
                        "label": short_lbl,
                    })
            data.append({
                "id": d.id,
                "name": d.name,
                "code": d.code,
                "academic_level": resolve_department_academic_level(d),
                "faculty_count": faculty_counts.get(d.id, 0),
                "streams": streams,
            })
        return Response(data, status=status.HTTP_200_OK)

    def _get_scoped_teacher_or_raise(self, request, pk, allow_teacher=True):
        self._enforce_staff_role(request, allow_teacher=allow_teacher)
        if pk is None or not str(pk).strip().isdigit():
            raise exceptions.NotFound("Faculty profile not found.")
        teacher_obj = TeacherProfile.objects.select_related('user', 'department').filter(pk=int(pk)).first()
        if not teacher_obj:
            raise exceptions.NotFound("Faculty profile not found.")
        self._enforce_profile_access(request, teacher_obj)
        return teacher_obj

    def _enforce_profile_access(self, request, teacher_obj):
        user = request.user
        role = str(getattr(user, 'role', '') or '').upper()
        if role in ['ADMIN', 'PRINCIPAL'] or user.is_staff or user.is_superuser:
            return
        if role == 'HOD':
            from common.utils import get_hod_managed_departments
            managed_depts = get_hod_managed_departments(user, raise_exception=False)
            allowed_dept_ids = {d.id for d in managed_depts if d} if managed_depts else set()
            dept = resolve_safe_hod_department(user)
            if dept:
                allowed_dept_ids.add(dept.id)
            if teacher_obj.user_id != user.id and teacher_obj.department_id not in allowed_dept_ids:
                raise exceptions.PermissionDenied("You cannot access faculty profiles outside your department.")
            return
        if teacher_obj.user_id != user.id:
            raise exceptions.PermissionDenied("You can only access your own faculty profile.")

    def retrieve(self, request, *args, **kwargs):
        instance = self._get_scoped_teacher_or_raise(request, kwargs.get('pk'))
        serializer = self.get_serializer(instance)
        return Response(serializer.data)

    def update(self, request, *args, **kwargs):
        partial = kwargs.pop('partial', False)
        instance = self._get_scoped_teacher_or_raise(request, kwargs.get('pk'))
        user = request.user
        role = str(getattr(user, 'role', '') or '').upper()
        if role == 'PRINCIPAL':
            raise exceptions.PermissionDenied("Principals have view-only access and cannot edit faculty profiles.")
        if role not in ['ADMIN', 'HOD'] and instance.user_id != user.id:
            raise exceptions.PermissionDenied("You do not have permission to modify this faculty profile.")
        portal_mode = (request.data.get('portal_mode') or request.headers.get('X-Portal-Mode') or '').strip().upper()
        if instance.user_id == user.id and role == 'HOD' and portal_mode != 'FACULTY':
            raise exceptions.PermissionDenied("HOD profile cannot be edited in HOD mode. Switch to Faculty mode to edit.")
        serializer = self.get_serializer(instance, data=request.data, partial=partial)
        serializer.is_valid(raise_exception=True)
        self.perform_update(serializer)
        return Response(serializer.data)

    def destroy(self, request, *args, **kwargs):
        """
        Safely remove or deactivate a faculty profile for authorized HOD/Admin users.
        Hard-deletes unreferenced profiles cleanly and falls back to deactivation when
        historical academic/attendance records reference the teacher via protected FKs.
        """
        user = request.user
        role = str(getattr(user, 'role', '') or '').upper()
        if role == 'PRINCIPAL':
            raise exceptions.PermissionDenied("Principals have view-only access and cannot remove faculty profiles.")
        if role not in ['ADMIN', 'HOD'] and not getattr(user, 'is_staff', False) and not getattr(user, 'is_superuser', False):
            raise exceptions.PermissionDenied("You do not have permission to delete faculty profiles.")

        instance = self._get_scoped_teacher_or_raise(request, kwargs.get('pk'), allow_teacher=False)
        target_user = getattr(instance, 'user', None)

        if instance.user_id == user.id:
            raise exceptions.PermissionDenied("You cannot delete your own faculty profile.")
        if str(getattr(target_user, 'role', '') or '').upper() == 'HOD' and role != 'ADMIN' and not getattr(user, 'is_superuser', False):
            raise exceptions.PermissionDenied("Department Head accounts cannot be removed from the faculty directory.")

        mode = 'deactivated'
        with transaction.atomic():
            AcademicClass.objects.filter(class_teacher=instance).update(class_teacher=None)
            if instance.user_id:
                ClassTeacherAssignment.objects.filter(faculty_id=instance.user_id).delete()

            try:
                with transaction.atomic():
                    TeacherAssignment.objects.filter(teacher=instance).delete()
                    instance.delete()
                    if target_user and not getattr(target_user, 'is_superuser', False):
                        target_user.delete()
                    mode = 'deleted'
            except (ProtectedError, IntegrityError):
                TeacherAssignment.objects.filter(teacher=instance).update(is_active=False)
                instance.is_active = False
                instance.employee_id = None
                instance.save(update_fields=['is_active', 'employee_id', 'updated_at'])
                if target_user and not getattr(target_user, 'is_superuser', False):
                    target_user.is_active = False
                    target_user.account_status = CustomUser.AccountStatus.SUSPENDED
                    target_user.save(update_fields=['is_active', 'account_status'])
                mode = 'deactivated'

        return Response(
            {"detail": "Faculty member removed successfully.", "mode": mode},
            status=status.HTTP_200_OK,
        )

    def perform_update(self, serializer):
        instance = serializer.instance
        user = self.request.user
        role = str(getattr(user, 'role', '') or '').upper()
        if role == 'PRINCIPAL':
            raise exceptions.PermissionDenied("Principals have view-only access and cannot edit faculty profiles.")
        if role not in ['ADMIN', 'HOD'] and instance.user_id != user.id:
            raise exceptions.PermissionDenied("You do not have permission to modify this faculty profile.")
        self._enforce_profile_access(self.request, instance)
        serializer.save()

    @action(detail=True, methods=['get'], url_path='workload')
    def workload(self, request, pk=None):
        teacher = self._get_scoped_teacher_or_raise(request, pk)
        user_obj = getattr(teacher, 'user', None)

        raw_assignments = list(
            TeacherAssignment.objects.filter(
                teacher=teacher,
                is_active=True
            )
            .filter(
                Q(approval_status__in=['APPROVED', 'ACTIVE'])
                | Q(approval_status__isnull=True)
                | Q(approval_status='')
            )
            .select_related(
                'subject',
                'academic_class__course',
                'academic_class__academic_year',
                'course_basket_item__course_basket'
            )
            .order_by('id')
        )

        from faculty.views.leave_views import (
            _extract_academic_context_params,
            assignment_matches_academic_context,
            slot_matches_academic_context,
        )
        ay_id_ctx, yr_num_ctx, sem_num_ctx = _extract_academic_context_params(request)

        # Deduplicate assignments by (subject_id, academic_class_id)
        assignments = []
        seen_ta_keys = set()
        for a in raw_assignments:
            if not assignment_matches_academic_context(
                a, academic_year_id=ay_id_ctx, year_number=yr_num_ctx, semester=sem_num_ctx
            ):
                continue
            key = (a.subject_id, a.academic_class_id)
            if key in seen_ta_keys:
                continue
            seen_ta_keys.add(key)
            assignments.append(a)

        month_param = request.query_params.get('month')
        year_param = request.query_params.get('year')
        wh = compute_teacher_working_hours(
            teacher,
            academic_year_id=ay_id_ctx,
            year_number=yr_num_ctx,
            semester=sem_num_ctx,
        )
        leave_summary = compute_teacher_leave_summary(teacher)
        monthly_workload = compute_teacher_monthly_workload_and_leave(
            teacher, month_param=month_param, year_param=year_param
        )
        timetable_schedule = build_teacher_timetable_schedule(
            teacher,
            academic_year_id=ay_id_ctx,
            year_number=yr_num_ctx,
            semester=sem_num_ctx,
        )

        # Count real deduplicated scheduled weekly periods per assignment, class, subject, and paper type
        regular_slots = list(
            TimetableSlot.objects.filter(
                is_active=True,
                teacher_assignment__teacher=teacher,
                teacher_assignment__is_active=True,
            )
            .exclude(teacher_assignment__approval_status='REJECTED')
            .select_related(
                'period',
                'academic_class__academic_year',
                'teacher_assignment__subject',
                'teacher_assignment__course_basket_item__course_basket',
                'course_basket_item__course_basket',
            )
        )

        seen_cells = set()
        periods_by_assignment = {}
        periods_by_class = {}
        periods_by_subject = {}
        core_periods_sum = 0
        elective_periods_sum = 0
        relevant_year_ids = set()
        year_names = set()
        semester_nums = set()

        for slot in regular_slots:
            if not slot_matches_academic_context(
                slot, academic_year_id=ay_id_ctx, year_number=yr_num_ctx, semester=sem_num_ctx
            ):
                continue
            cell_key = (slot.period_id, slot.academic_class_id)
            if cell_key in seen_cells:
                continue
            seen_cells.add(cell_key)

            ta = slot.teacher_assignment
            if slot.period and slot.period.academic_year_id:
                relevant_year_ids.add(slot.period.academic_year_id)
            if slot.academic_class:
                if slot.academic_class.academic_year:
                    year_names.add(slot.academic_class.academic_year.name)
                    relevant_year_ids.add(slot.academic_class.academic_year_id)
                enabled_sems = get_admin_enabled_semesters_for_class(slot.academic_class)
                if enabled_sems:
                    semester_nums.update(enabled_sems)
                elif slot.academic_class.active_semester:
                    semester_nums.add(slot.academic_class.active_semester)

            if ta:
                periods_by_assignment[ta.id] = periods_by_assignment.get(ta.id, 0) + 1
                sub_obj = getattr(ta, 'subject', None)
                if sub_obj:
                    periods_by_subject[sub_obj.id] = periods_by_subject.get(sub_obj.id, 0) + 1
            if slot.academic_class_id:
                periods_by_class[slot.academic_class_id] = periods_by_class.get(slot.academic_class_id, 0) + 1

            cbi = (ta.course_basket_item if ta and ta.course_basket_item else None) or slot.course_basket_item
            paper_type = str(getattr(cbi, 'paper_type', '') or 'CORE').upper()
            if 'CORE' in paper_type:
                core_periods_sum += 1
            else:
                elective_periods_sum += 1

        # Also incorporate substituted periods from timetable_schedule into core/elective distribution and chart bars
        sub_extra_periods = 0
        for s_item in timetable_schedule:
            if not s_item.get('is_substitute'):
                continue
            p_type = str(s_item.get('paper_type') or 'CORE').upper()
            if 'CORE' in p_type:
                core_periods_sum += 1
            else:
                elective_periods_sum += 1
            sub_extra_periods += 1

        for a in assignments:
            ac = getattr(a, 'academic_class', None)
            if ac:
                if ac.academic_year:
                    year_names.add(ac.academic_year.name)
                    relevant_year_ids.add(ac.academic_year_id)
                cbi = getattr(a, 'course_basket_item', None)
                if cbi and getattr(cbi, 'course_basket', None) and cbi.course_basket.semester_number:
                    semester_nums.add(cbi.course_basket.semester_number)
                else:
                    enabled_sems = get_admin_enabled_semesters_for_class(ac)
                    if enabled_sems:
                        semester_nums.update(enabled_sems)
                    elif ac.active_semester:
                        semester_nums.add(ac.active_semester)

        weekly_periods = wh['total_weekly_periods']
        total_workload = wh['total_weekly_hours']

        if weekly_periods == 0:
            status_text = "Unassigned"
        elif 14 <= weekly_periods <= 22:
            status_text = "Optimal"
        elif weekly_periods > 22:
            status_text = "Overload"
        else:
            status_text = "Normal"

        allocated_subjects = []
        assigned_classes_map = {}
        subject_chart_map = {}

        for a in assignments:
            sub = getattr(a, 'subject', None)
            item = getattr(a, 'course_basket_item', None)
            sub_name = getattr(sub, 'name', getattr(item, 'name', '')) if (sub or item) else ''
            sub_code = getattr(sub, 'code', getattr(item, 'code', '')) if (sub or item) else ''
            credits_val = getattr(sub, 'credits', 0) if sub and getattr(sub, 'credits', None) is not None else 0
            sched_periods = periods_by_assignment.get(a.id, 0)
            paper_type = getattr(item, 'paper_type', 'CORE') if item else 'CORE'

            allocated_subjects.append({
                "assignment_id": a.id,
                "subject_id": sub.id if sub else None,
                "subject_code": sub_code,
                "subject_name": sub_name,
                "name": sub_name,
                "code": sub_code,
                "credits": credits_val,
                "periods": sched_periods,
                "paper_type": paper_type,
                "approval_status": a.approval_status,
                "class_id": a.academic_class.id if getattr(a, 'academic_class', None) else None,
                "class_name": str(a.academic_class) if getattr(a, 'academic_class', None) else "",
                "assigned_date": a.assigned_date.strftime("%d %b %Y") if getattr(a, 'assigned_date', None) else ""
            })

            if sub and sched_periods > 0:
                if sub.id not in subject_chart_map:
                    short_lbl = ''.join([w[0].upper() for w in sub_name.split() if w])[:4] or sub_code[:4]
                    subject_chart_map[sub.id] = {
                        "label": short_lbl,
                        "subject_name": sub_name,
                        "subject_code": sub_code,
                        "periods": 0,
                    }
                subject_chart_map[sub.id]["periods"] += sched_periods

            ac = getattr(a, 'academic_class', None)
            if ac and ac.id not in assigned_classes_map:
                assigned_classes_map[ac.id] = {
                    "class_id": ac.id,
                    "class_name": str(ac),
                    "periods": periods_by_class.get(ac.id, 0),
                }

        if sub_extra_periods > 0:
            subject_chart_map["__sub__"] = {
                "label": "SUB",
                "subject_name": "Substituted Periods",
                "subject_code": "SUB",
                "periods": sub_extra_periods,
            }

        chart_entries = list(subject_chart_map.values())
        max_chart_p = max([e["periods"] for e in chart_entries] + [1])
        chart_bars = [
            {
                **e,
                "height_percentage": min(round((e["periods"] / max_chart_p) * 100), 100),
            }
            for e in chart_entries
        ]

        total_p = core_periods_sum + elective_periods_sum
        if total_p > 0:
            core_pct = round((core_periods_sum / total_p) * 100)
            elec_pct = 100 - core_pct
        else:
            core_pct = 0
            elec_pct = 0

        if not year_names:
            curr_ay = AcademicYear.objects.filter(is_archived=False, is_current=True).first()
            if curr_ay:
                year_names.add(curr_ay.name)

        periods_qs = PeriodDefinition.objects.filter(is_break=False)
        if relevant_year_ids:
            periods_qs = periods_qs.filter(academic_year_id__in=relevant_year_ids)
        else:
            periods_qs = periods_qs.filter(academic_year__is_archived=False)
        period_defs_data = PeriodDefinitionSerializer(
            periods_qs.order_by('day_of_week', 'period_number', 'id'),
            many=True
        ).data

        # Deduplicate period definitions by (day_of_week, period_number) for SquareTimetableGrid column headers
        seen_pd = set()
        deduped_periods = []
        for pd_item in period_defs_data:
            pk_key = (pd_item.get("day_of_week"), pd_item.get("period_number"))
            if pk_key in seen_pd:
                continue
            seen_pd.add(pk_key)
            deduped_periods.append(pd_item)

        user_name = user_obj.get_full_name() or user_obj.username if user_obj else f"Faculty #{teacher.id}"
        role_str = str(getattr(user_obj, 'role', '')).upper() if user_obj else ''
        designation_str = "HOD" if 'HOD' in role_str else (getattr(teacher, 'designation', '') or '')
        dept_name = teacher.department.name if getattr(teacher, 'department', None) else ""
        dept_code = teacher.department.code if getattr(teacher, 'department', None) else ""
        total_credits = sum((getattr(a.subject, 'credits', 0) or 0) for a in assignments if getattr(a, 'subject', None))

        return Response({
            "faculty": {
                "id": teacher.id,
                "name": user_name,
                "employee_id": teacher.employee_id,
                "email": getattr(user_obj, 'email', '') if user_obj else '',
                "phone_number": getattr(user_obj, 'phone_number', '') or '' if user_obj else '',
                "department": dept_name,
                "department_code": dept_code,
                "designation": designation_str,
                "qualification": teacher.qualification or "",
                "specialization": teacher.specialization or "",
                "joining_date": teacher.joining_date.isoformat() if teacher.joining_date else None,
                "is_active": teacher.is_active,
            },
            "summary": {
                "assigned_subjects_count": len(assignments),
                "assigned_classes_count": len(assigned_classes_map),
                "weekly_teaching_periods": weekly_periods,
                "total_workload": total_workload,
                "workload_status": status_text,
                "base_weekly_periods": wh['base_weekly_periods'],
                "base_weekly_hours": wh['base_weekly_hours'],
                "weekly_substituted_periods": wh['weekly_substituted_periods'],
                "weekly_substituted_hours": wh['weekly_substituted_hours'],
                "substituted_periods": wh['substituted_periods'],
                "substituted_hours": wh['substituted_hours'],
                "total_weekly_periods": wh['total_weekly_periods'],
                "total_weekly_hours": wh['total_weekly_hours'],
                "academic_year": ", ".join(sorted(year_names)),
                "semester": ", ".join([f"Sem {s}" for s in sorted(semester_nums)]),
            },
            "working_hours": wh,
            "leave_summary": leave_summary,
            "monthly_workload": monthly_workload,
            "distribution": {
                "core_percentage": core_pct,
                "core_periods": core_periods_sum,
                "elective_percentage": elec_pct,
                "elective_periods": elective_periods_sum,
            },
            "assigned_subjects": allocated_subjects,
            "assigned_classes": list(assigned_classes_map.values()),
            "chart_bars": chart_bars,
            "timetable_schedule": timetable_schedule,
            "periods": deduped_periods,
            "teacher": {
                "id": teacher.id,
                "employee_id": teacher.employee_id,
                "name": user_name,
                "email": getattr(user_obj, 'email', '') if user_obj else '',
                "qualification": teacher.qualification or "",
                "specialization": teacher.specialization or "",
                "is_active": teacher.is_active,
                "department": dept_name
            },
            "metrics": {
                "total_assignments": len(assignments),
                "total_credits": total_credits,
                "estimated_weekly_hours": total_workload,
            },
            "assignments": allocated_subjects
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get', 'patch'], url_path='me')
    def me(self, request):
        profile = TeacherProfile.objects.select_related('user', 'department').filter(user=request.user).first()
        if not profile and getattr(request.user, 'role', '') == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(request.user)
            if dept:
                profile = ensure_hod_teacher_profile(request.user, dept)
        if not profile:
            return Response({'detail': 'Teacher profile not found.'}, status=status.HTTP_404_NOT_FOUND)

        if request.method == 'PATCH':
            portal_mode = (
                request.data.get('portal_mode')
                or request.headers.get('X-Portal-Mode')
                or ''
            ).strip().upper()

            if portal_mode in ('HOD', 'CLASS_TEACHER'):
                raise exceptions.PermissionDenied(
                    "Profile editing is disabled in this portal view. Switch to Subject Teacher / Faculty mode to edit."
                )
            if getattr(request.user, 'role', '') == CustomUser.Role.HOD and portal_mode != 'FACULTY':
                raise exceptions.PermissionDenied(
                    "HOD profile is read-only in HOD mode. Switch to Faculty mode to edit your profile."
                )

            user_data = request.data.get('user')
            submitted_email = user_data.get('email') if isinstance(user_data, dict) else request.data.get('email')
            if submitted_email is not None and str(submitted_email).strip() and str(submitted_email).strip().lower() != (request.user.email or '').strip().lower():
                return Response(
                    {"detail": "Email address is locked and cannot be changed.", "email": "Email cannot be changed."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            submitted_username = user_data.get('username') if isinstance(user_data, dict) else request.data.get('username')
            if submitted_username is not None and str(submitted_username).strip() and str(submitted_username).strip().lower() != (request.user.username or '').strip().lower():
                return Response(
                    {"detail": "Username is locked and cannot be changed.", "username": "Username cannot be changed."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            with transaction.atomic():
                user_updated = False
                first_name_val = user_data.get('first_name') if isinstance(user_data, dict) and 'first_name' in user_data else request.data.get('first_name')
                last_name_val = user_data.get('last_name') if isinstance(user_data, dict) and 'last_name' in user_data else request.data.get('last_name')
                full_name_val = user_data.get('full_name') if isinstance(user_data, dict) and 'full_name' in user_data else request.data.get('full_name')
                phone_val = user_data.get('phone_number') if isinstance(user_data, dict) and 'phone_number' in user_data else request.data.get('phone_number')

                # Preserve exact user-entered casing; accept full_name fallback when first_name is omitted
                if first_name_val is None and full_name_val is not None:
                    raw_full = str(full_name_val).strip()
                    if raw_full:
                        parts = raw_full.split(None, 1)
                        first_name_val = parts[0]
                        if last_name_val is None:
                            last_name_val = parts[1] if len(parts) > 1 else ''

                if first_name_val is not None:
                    request.user.first_name = str(first_name_val).strip()
                    user_updated = True
                if last_name_val is not None:
                    request.user.last_name = str(last_name_val).strip()
                    user_updated = True
                if phone_val is not None:
                    clean_phone = str(phone_val).strip()
                    existing_phone = str(getattr(request.user, 'phone_number', '') or '').strip()
                    existing_digits = normalize_phone_digits(existing_phone)
                    new_digits = normalize_phone_digits(clean_phone)
                    phone_changed = (
                        clean_phone.lower() != existing_phone.lower()
                        and not (existing_digits and new_digits and existing_digits == new_digits)
                    )
                    if clean_phone:
                        if len(new_digits) < 7:
                            return Response(
                                {"detail": "Please enter a valid phone number (at least 7 digits).", "phone_number": "Invalid phone number."},
                                status=status.HTTP_400_BAD_REQUEST,
                            )
                        if phone_changed:
                            collisions = [
                                u for u in find_users_by_phone(clean_phone)
                                if u.pk != request.user.pk and getattr(u, 'is_active', True)
                            ]
                            if collisions:
                                return Response(
                                    {"detail": "A user with this phone number already exists.", "phone_number": "Phone number already in use."},
                                    status=status.HTTP_400_BAD_REQUEST,
                                )
                    request.user.phone_number = clean_phone
                    user_updated = True

                if user_updated:
                    request.user.save()

                if 'employee_id' in request.data:
                    raw_emp_id = request.data.get('employee_id')
                    clean_emp_id = None if raw_emp_id in (None, '', 'null') else (str(raw_emp_id).strip().upper() or None)
                    if clean_emp_id and TeacherProfile.objects.filter(employee_id__iexact=clean_emp_id).exclude(pk=profile.pk).exists():
                        return Response(
                            {"detail": "This Employee / Faculty ID is already assigned to another faculty member.", "employee_id": "Duplicate Employee ID."},
                            status=status.HTTP_400_BAD_REQUEST,
                        )
                    profile.employee_id = clean_emp_id

                for date_field, label in [('date_of_birth', 'Date of Birth'), ('joining_date', 'Joining Date')]:
                    if date_field in request.data and hasattr(profile, date_field):
                        raw_dt = request.data.get(date_field)
                        if raw_dt in (None, '', 'null'):
                            setattr(profile, date_field, None)
                        else:
                            try:
                                setattr(profile, date_field, dt_date.fromisoformat(str(raw_dt).strip()))
                            except ValueError:
                                return Response(
                                    {"detail": f"Invalid {label} format. Use YYYY-MM-DD.", date_field: "Invalid date."},
                                    status=status.HTTP_400_BAD_REQUEST,
                                )

                for text_field in ['qualification', 'specialization', 'designation', 'office_location', 'blood_group', 'certificates', 'bio']:
                    if text_field in request.data and hasattr(profile, text_field):
                        raw_val = request.data.get(text_field)
                        setattr(profile, text_field, '' if raw_val in (None, 'null') else str(raw_val).strip())

                if 'profile_picture' in request.FILES and hasattr(profile, 'profile_picture'):
                    profile.profile_picture = request.FILES['profile_picture']
                elif 'avatar' in request.FILES and hasattr(profile, 'profile_picture'):
                    profile.profile_picture = request.FILES['avatar']
                elif 'profile_picture' in request.data and request.data.get('profile_picture') in [None, '', 'null']:
                    if hasattr(profile, 'profile_picture'):
                        profile.profile_picture = None

                profile.save()

        serializer = self.get_serializer(profile)
        data = dict(serializer.data)

        from common.utils import get_admin_enabled_semesters_for_class, is_semester_enabled_by_admin
        ct_classes_qs = AcademicClass.objects.filter(
            Q(class_teacher=profile) | Q(class_teacher_mapping__faculty=request.user),
            is_active=True,
            academic_year__is_archived=False,
        ).select_related('course', 'academic_year').distinct()

        primary_ct_class = resolve_active_class_for_class_teacher(request.user, profile)
        raw_ct_list = list(ct_classes_qs)
        enabled_batches = {
            (c.course_id, c.academic_year_id)
            for c in raw_ct_list
            if get_admin_enabled_semesters_for_class(c, role_key='CLASS_TEACHER')
        }
        ordered_ct_classes = sorted(
            raw_ct_list,
            key=lambda c: (
                1 if (primary_ct_class and c.id == primary_ct_class.id) else 0,
                1 if get_admin_enabled_semesters_for_class(c, role_key='CLASS_TEACHER') else 0,
                c.year_number or 0,
            ),
            reverse=True,
        )

        ct_classes = []
        for c in ordered_ct_classes:
            enabled_sems = get_admin_enabled_semesters_for_class(c, role_key='CLASS_TEACHER')
            b_key = (c.course_id, c.academic_year_id)
            if b_key in enabled_batches and not enabled_sems:
                continue
            eff_sem = (
                c.active_semester
                if (c.active_semester and c.active_semester in enabled_sems)
                else (enabled_sems[-1] if enabled_sems else None)
            )
            ct_classes.append({
                "id": c.id,
                "name": str(c),
                "course_code": c.course.code if c.course else "",
                "course_name": c.course.name if c.course else "",
                "semester": eff_sem,
                "enabled_semesters": enabled_sems,
                "is_active_semester": bool(enabled_sems),
                "year_number": c.year_number,
                "academic_year": c.academic_year.name if c.academic_year else ""
            })
        is_class_teacher = len(ct_classes) > 0

        assignments_qs = (
            TeacherAssignment.objects.filter(teacher=profile)
            .select_related(
                'subject',
                'academic_class__course',
                'academic_class__academic_year',
                'course_basket_item__course_basket',
            )
            .order_by('-is_active', '-academic_class__year_number', 'subject__code')
        )

        assigned_subjects = []
        current_subjects = []
        historical_subjects = []
        active_academic_year = ct_classes[0]['academic_year'] if ct_classes else ""

        for a in assignments_qs:
            sub = a.subject
            ac = a.academic_class
            if not active_academic_year and ac and ac.academic_year:
                active_academic_year = ac.academic_year.name

            credits_val = getattr(sub, 'credits', 4) if sub else 4
            yr_num = ac.year_number if ac else None
            sem_num = (
                (a.course_basket_item.course_basket.semester_number if a.course_basket_item and a.course_basket_item.course_basket_id else None)
                or (getattr(sub, 'semester_number', None) if sub else None)
                or (yr_num * 2 - 1 if yr_num else None)
            )
            ay_name = ac.academic_year.name if (ac and ac.academic_year) else ""

            is_current_sem = False
            if a.is_active and ac and sem_num is not None:
                is_current_sem = bool(
                    getattr(ac, 'is_active', True)
                    and not (getattr(ac, 'academic_year', None) and getattr(ac.academic_year, 'is_archived', False))
                    and is_semester_enabled_by_admin(ac, int(sem_num), role_key='SUBJECT_TEACHER')
                )

            year_disp = {1: '1st Year', 2: '2nd Year', 3: '3rd Year', 4: '4th Year'}.get(yr_num, f'Year {yr_num}' if yr_num else '')
            item_data = {
                "id": a.id,
                "assignment_id": a.id,
                "subject_id": sub.id if sub else None,
                "name": sub.name if sub else "—",
                "code": sub.code if sub else "—",
                "paper_type": a.course_basket_item.paper_type if a.course_basket_item else "CORE",
                "class_id": ac.id if ac else None,
                "class_name": str(ac) if ac else "—",
                "course_code": ac.course.code if (ac and ac.course) else "",
                "course_name": ac.course.name if (ac and ac.course) else "",
                "year_number": yr_num,
                "year_display": year_disp,
                "semester_number": sem_num,
                "academic_year": ay_name,
                "credits": credits_val,
                "periods": credits_val,
                "is_active": a.is_active,
                "is_current": is_current_sem,
                "approval_status": a.approval_status,
            }
            assigned_subjects.append(item_data)
            if is_current_sem:
                current_subjects.append(item_data)
            else:
                historical_subjects.append(item_data)

        wh_summary = compute_teacher_working_hours(profile)
        lv_summary = compute_teacher_leave_summary(profile)

        from common.utils import (
            classify_language_department,
            get_hod_managed_departments,
            resolve_hod_subject_teacher_status,
        )
        from academics.models import Course

        full_name = request.user.get_full_name() or request.user.username
        dept_name = profile.department.name if profile.department else ""
        dept_code = profile.department.code if profile.department else ""
        managed_depts = get_hod_managed_departments(request.user, raise_exception=False) if request.user.role == CustomUser.Role.HOD else []
        primary_dept = (managed_depts[0] if managed_depts else None) or profile.department
        dept_courses = list(Course.objects.filter(department__in=managed_depts, is_active=True)) if managed_depts else (
            list(Course.objects.filter(department=primary_dept, is_active=True)) if primary_dept else []
        )
        lang_meta = classify_language_department(primary_dept, courses=dept_courses) if primary_dept else {
            'is_language_department': False,
            'is_english_department': False,
            'is_second_language_department': False,
            'class_teacher_disabled': False,
        }
        has_st_access, approved_subject_count = resolve_hod_subject_teacher_status(request.user, primary_dept)

        photo_url = None
        if getattr(profile, 'profile_picture', None):
            photo_url = request.build_absolute_uri(profile.profile_picture.url)

        data.update({
            "username": request.user.username or "",
            "full_name": full_name,
            "first_name": request.user.first_name or "",
            "last_name": request.user.last_name or "",
            "email": request.user.email or "",
            "phone_number": getattr(request.user, 'phone_number', '') or "",
            "department_id": primary_dept.id if primary_dept else None,
            "department_name": dept_name,
            "department_code": dept_code,
            "is_language_department": lang_meta['is_language_department'],
            "is_english_department": lang_meta['is_english_department'],
            "is_second_language_department": lang_meta['is_second_language_department'],
            "class_teacher_disabled": lang_meta['class_teacher_disabled'],
            "is_subject_teacher": has_st_access or request.user.role == CustomUser.Role.TEACHER,
            "has_subject_teacher_access": has_st_access or request.user.role == CustomUser.Role.TEACHER,
            "assigned_subjects_count": approved_subject_count,
            "managed_departments": [
                {"id": d.id, "name": d.name, "code": d.code, "is_language_department": d.is_language_department}
                for d in managed_depts
            ],
            "courses": [
                {"id": c.id, "code": c.code, "name": c.name, "department_id": c.department_id}
                for c in dept_courses
            ],
            "employee_id": profile.employee_id or "",
            "designation": getattr(profile, 'designation', '') or ("HOD" if request.user.role == CustomUser.Role.HOD else "Assistant Professor"),
            "qualification": getattr(profile, 'qualification', '') or "",
            "specialization": getattr(profile, 'specialization', '') or "",
            "date_of_birth": profile.date_of_birth.isoformat() if getattr(profile, 'date_of_birth', None) else "",
            "blood_group": getattr(profile, 'blood_group', '') or "",
            "certificates": getattr(profile, 'certificates', '') or "",
            "bio": getattr(profile, 'bio', '') or "",
            "office_location": getattr(profile, 'office_location', '') or "",
            "joining_date": profile.joining_date.strftime("%d %B %Y") if getattr(profile, 'joining_date', None) else (
                profile.created_at.strftime("%d %B %Y") if getattr(profile, 'created_at', None) else ""
            ),
            "profile_picture": photo_url,
            "is_class_teacher": is_class_teacher,
            "class_teacher_classes": ct_classes,
            "assigned_subjects": assigned_subjects,
            "current_subjects": current_subjects,
            "historical_subjects": historical_subjects,
            "working_hours": wh_summary,
            "leave_summary": lv_summary,
            "academic_year": active_academic_year
        })

        return Response(data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='subject-teacher-dashboard', permission_classes=[IsAuthenticated])
    def subject_teacher_dashboard(self, request):
        user = request.user
        profile = TeacherProfile.objects.select_related('user', 'department').filter(
            user=user, is_active=True
        ).first()
        if not profile:
            return Response(
                {"detail": "Active teacher profile not found."},
                status=status.HTTP_404_NOT_FOUND
            )

        today = timezone.localdate()
        day_map = {0: 'MON', 1: 'TUE', 2: 'WED', 3: 'THU', 4: 'FRI', 5: 'SAT', 6: 'SUN'}
        current_day_code = day_map.get(today.weekday(), 'MON')

        ct_classes_qs = AcademicClass.objects.filter(
            Q(class_teacher=profile) | Q(class_teacher_mapping__faculty=user),
            is_active=True
        ).select_related('course', 'academic_year').distinct()
        is_class_teacher = ct_classes_qs.exists()

        assignments = list(
            TeacherAssignment.objects.filter(
                teacher=profile,
                is_active=True
            ).filter(
                Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
            ).select_related(
                'subject',
                'academic_class__course',
                'academic_class__academic_year',
                'course_basket_item__course_basket'
            ).order_by('academic_class__year_number', 'subject__code')
        )

        unique_student_ids = set()
        my_subjects_classes = []
        performance_items = []
        pct_values = []

        for assign in assignments:
            sub = assign.subject
            ac = assign.academic_class
            if not sub or not ac:
                continue

            sem_num = (
                (assign.course_basket_item.course_basket.semester_number if assign.course_basket_item and assign.course_basket_item.course_basket_id else None)
                or getattr(sub, 'semester_number', None)
                or (ac.year_number * 2 - 1 if ac.year_number else 1)
            )
            from common.utils import get_assignment_target_students_queryset, is_semester_enabled_by_admin
            if (
                not getattr(ac, 'is_active', True)
                or (getattr(ac, 'academic_year', None) and getattr(ac.academic_year, 'is_archived', False))
                or not is_semester_enabled_by_admin(ac, int(sem_num), role_key='SUBJECT_TEACHER')
            ):
                continue

            enr_ids = list(
                get_assignment_target_students_queryset(assign)
                .values_list('student_id', flat=True)
                .distinct()
            )
            unique_student_ids.update(enr_ids)

            course_code = assign.target_department.code if getattr(assign, 'target_department', None) else (ac.course.code if ac.course else '')
            paper_type = assign.course_basket_item.paper_type if assign.course_basket_item else 'CORE'

            subj_records = AttendanceRecord.objects.filter(session__assignment=assign)
            total_recs = subj_records.count()
            present_recs = subj_records.filter(status__in=['PRESENT', 'LATE']).count()
            subj_pct = round((present_recs / total_recs * 100), 1) if total_recs > 0 else 0.0
            if total_recs > 0:
                pct_values.append(subj_pct)

            siblings = list(
                TeacherAssignment.objects.filter(
                    academic_class=ac,
                    subject=sub,
                    target_department_id=getattr(assign, 'target_department_id', None),
                    is_active=True,
                )
            )
            is_sharing_mode = bool(getattr(assign, 'is_sharing', False))
            effective_primary = bool(getattr(assign, 'is_primary', True)) or is_sharing_mode

            my_subjects_classes.append({
                "assignment_id": assign.id,
                "subject_id": sub.id,
                "subject_code": sub.code,
                "subject_name": sub.name,
                "credits": getattr(sub, 'credits', 4) or 4,
                "paper_type": paper_type,
                "academic_class_id": ac.id,
                "class_label": f"{course_code} S{sem_num}" if course_code else f"S{sem_num}",
                "semester_number": sem_num,
                "year_number": ac.year_number,
                "academic_year": ac.academic_year.name if ac.academic_year else "",
                "enrolled_students": len(enr_ids),
                "attendance_percentage": subj_pct,
                "sessions_conducted": AttendanceSession.objects.filter(assignment=assign).count(),
                "is_primary": effective_primary,
                "is_sharing": is_sharing_mode,
                "is_shared_subject": (not is_sharing_mode) and len(siblings) > 1,
                "can_edit_marks": effective_primary,
            })

            performance_items.append({
                "assignment_id": assign.id,
                "subject_id": sub.id,
                "subject_code": sub.code,
                "subject_name": sub.name,
                "semester_number": sem_num,
                "attendance_percentage": subj_pct,
                "total_records": total_recs,
            })

        avg_attendance = round(sum(pct_values) / len(pct_values), 1) if pct_values else 0.0

        st_base_slots_qs = TimetableSlot.objects.filter(
            is_active=True,
        ).filter(
            (
                Q(teacher_assignment__teacher=profile, teacher_assignment__is_active=True) &
                (
                    Q(teacher_assignment__approval_status__in=['APPROVED', 'ACTIVE'])
                    | Q(teacher_assignment__approval_status__isnull=True)
                    | Q(teacher_assignment__approval_status='')
                )
            ) |
            Q(substitute_teacher=profile)
        ).select_related(
            'period',
            'academic_class__course',
            'academic_class__academic_year',
            'teacher_assignment__subject',
            'teacher_assignment__course_basket_item__course_basket',
            'course_basket_item__course_basket',
            'classroom'
        ).order_by('period__day_of_week', 'period__period_number')

        def _serialize_st_slot(slot):
            p_num = slot.period.period_number if slot.period else 0
            day_code = slot.period.day_of_week if slot.period else 'MON'
            sub = slot.teacher_assignment.subject if (slot.teacher_assignment and slot.teacher_assignment.subject) else None
            ac = slot.academic_class
            sem_num = (
                (slot.course_basket_item.course_basket.semester_number if slot.course_basket_item and slot.course_basket_item.course_basket_id else None)
                or (slot.teacher_assignment.course_basket_item.course_basket.semester_number if slot.teacher_assignment and slot.teacher_assignment.course_basket_item and slot.teacher_assignment.course_basket_item.course_basket_id else None)
                or getattr(sub, 'semester_number', None)
                or (ac.year_number * 2 - 1 if ac and ac.year_number else 1)
            )
            course_code = ac.course.code if (ac and ac.course) else ''
            class_short = f"{course_code} S{sem_num}" if course_code else f"S{sem_num}"

            start_24 = slot.period.start_time.strftime('%H:%M') if (slot.period and slot.period.start_time) else ''
            end_24 = slot.period.end_time.strftime('%H:%M') if (slot.period and slot.period.end_time) else ''
            start_str = slot.period.start_time.strftime('%I:%M %p').lstrip('0') if (slot.period and slot.period.start_time) else ''
            end_str = slot.period.end_time.strftime('%I:%M %p').lstrip('0') if (slot.period and slot.period.end_time) else ''
            time_range = f"{start_24}–{end_24}" if (start_24 and end_24) else f"Period {p_num}"
            room_name = slot.classroom.room_number if slot.classroom else ''

            already_recorded = AttendanceSession.objects.filter(
                timetable_slot=slot,
                session_date=today
            ).exists()

            return {
                "slot_id": slot.id,
                "day_of_week": day_code,
                "period_number": p_num,
                "period_label": f"P{p_num}" if p_num else "Slot",
                "time_range": time_range,
                "start_time": start_str,
                "end_time": end_str,
                "subject_id": sub.id if sub else None,
                "subject_code": sub.code if sub else "",
                "subject_name": sub.name if sub else "Subject",
                "academic_class_id": ac.id if ac else None,
                "academic_class_name": str(ac) if ac else class_short,
                "class_label": class_short,
                "year_number": ac.year_number if ac else None,
                "semester_number": sem_num,
                "room": room_name,
                "already_recorded": already_recorded,
                "is_substitute": slot.substitute_teacher_id == profile.id,
            }

        seen_slot_keys = set()
        today_timetable = []
        weekly_timetable = []
        periods_order = []

        for slot in st_base_slots_qs:
            p_num = slot.period.period_number if slot.period else 0
            day_code = slot.period.day_of_week if slot.period else 'MON'
            sub = slot.teacher_assignment.subject if (slot.teacher_assignment and slot.teacher_assignment.subject) else None
            ac = slot.academic_class
            if not ac or not getattr(ac, 'is_active', True):
                continue
            if getattr(ac, 'academic_year', None) and getattr(ac.academic_year, 'is_archived', False):
                continue
            slot_sem = (
                (slot.course_basket_item.course_basket.semester_number if slot.course_basket_item and slot.course_basket_item.course_basket_id else None)
                or (slot.teacher_assignment.course_basket_item.course_basket.semester_number if slot.teacher_assignment and slot.teacher_assignment.course_basket_item and slot.teacher_assignment.course_basket_item.course_basket_id else None)
                or getattr(sub, 'semester_number', None)
                or (ac.year_number * 2 - 1 if ac.year_number else 1)
            )
            from common.utils import is_semester_enabled_by_admin
            cbi_ref = slot.course_basket_item or (slot.teacher_assignment.course_basket_item if slot.teacher_assignment else None)
            slot_cat_up = str(getattr(slot, 'course_category', '') or getattr(cbi_ref, 'paper_type', '') or '').upper()
            is_year1_lang_slot = (
                getattr(ac, 'year_number', None) == 1
                and int(slot_sem) in (1, 2)
                and any(tok in slot_cat_up for tok in ('LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE'))
            )
            sem_enabled = is_semester_enabled_by_admin(ac, int(slot_sem), role_key='SUBJECT_TEACHER')
            if not sem_enabled and is_year1_lang_slot:
                sem_enabled = (
                    is_semester_enabled_by_admin(ac, 1, role_key='SUBJECT_TEACHER')
                    or is_semester_enabled_by_admin(ac, 2, role_key='SUBJECT_TEACHER')
                )
            if not sem_enabled:
                continue
            dedup_key = (day_code, p_num, sub.id if sub else None, ac.id if ac else None)
            if dedup_key in seen_slot_keys:
                continue
            seen_slot_keys.add(dedup_key)

            item = _serialize_st_slot(slot)
            weekly_timetable.append(item)
            if day_code == current_day_code:
                today_timetable.append(item)
                if p_num and p_num not in periods_order:
                    periods_order.append(p_num)

        periods_order.sort()

        taught_class_ids = list({a.academic_class_id for a in assignments if a.academic_class_id})
        leave_requests_data = []
        pending_leaves_count = 0

        if taught_class_ids:
            try:
                leaves_qs = StudentLeaveRequest.objects.filter(
                    enrollment__academic_class_id__in=taught_class_ids
                ).select_related(
                    'enrollment__student__user',
                    'enrollment__academic_class__course'
                ).order_by('-created_at')

                pending_leaves_count = leaves_qs.filter(status='PENDING').count()

                for lr in leaves_qs[:8]:
                    st_user = lr.enrollment.student.user
                    ac = lr.enrollment.academic_class
                    sem_num = getattr(ac, 'active_semester', None) or (ac.year_number * 2 - 1 if ac and ac.year_number else 1)
                    c_code = ac.course.code if (ac and ac.course) else ''
                    leave_requests_data.append({
                        "id": lr.id,
                        "student_name": st_user.get_full_name() or st_user.username,
                        "class_label": f"{c_code} S{sem_num}" if c_code else f"S{sem_num}",
                        "status": lr.status,
                        "leave_type": getattr(lr, 'leave_type', 'Leave'),
                        "date": lr.created_at.strftime("%d %b") if getattr(lr, 'created_at', None) else "",
                    })
            except Exception:
                leave_requests_data = []
                pending_leaves_count = 0

        faculty_leaves_qs = FacultyLeaveRequest.objects.filter(
            requester=profile
        ).order_by('-created_at')[:5]

        faculty_leave_requests_data = [
            {
                "id": flr.id,
                "from_date": flr.from_date.isoformat(),
                "to_date": flr.to_date.isoformat(),
                "days": flr.days,
                "leave_type": flr.leave_type,
                "leave_type_label": flr.get_leave_type_display(),
                "hod_status": flr.hod_status,
                "principal_status": flr.principal_status,
            }
            for flr in faculty_leaves_qs
        ]

        expire_stale_leave_and_sub_notifications(today=today)
        working_hours = compute_teacher_working_hours(profile)
        leave_summary = compute_teacher_leave_summary(profile)

        # Show substitution alerts only while date is today or upcoming AND attendance is not yet recorded
        approved_sub_duties = FacultyLeaveSubstitution.objects.filter(
            substitute_teacher=profile,
            leave_request__hod_status=ApprovalStatusChoices.APPROVED,
            date__gte=today,
        ).exclude(
            leave_request__principal_status=ApprovalStatusChoices.REJECTED
        ).select_related('leave_request__requester__user').order_by('date', 'period')[:15]

        substitution_alerts = []
        for sd in approved_sub_duties:
            already_handled = AttendanceSession.objects.filter(
                session_date=sd.date,
                period_number=sd.period,
            ).filter(
                Q(leave_substitution=sd) | Q(substitute_teacher=profile)
            ).exists()
            if already_handled:
                continue
            substitution_alerts.append({
                "id": sd.id,
                "leave_request_id": sd.leave_request_id,
                "date": sd.date.isoformat(),
                "period": sd.period,
                "subject_name": sd.subject_name,
                "class_name": sd.class_name,
                "original_teacher_name": (
                    (sd.leave_request.requester.user.get_full_name() or sd.leave_request.requester.user.username)
                    if (sd.leave_request and sd.leave_request.requester and sd.leave_request.requester.user)
                    else ""
                ),
                "notified_at": sd.notified_at.isoformat() if sd.notified_at else None,
            })

        active_leaves_qs = FacultyLeaveRequest.objects.filter(
            requester=profile,
            hod_status=ApprovalStatusChoices.APPROVED,
            from_date__lte=today,
            to_date__gte=today,
        ).exclude(principal_status=ApprovalStatusChoices.REJECTED).order_by('from_date')
        active_leaves_today = [
            {
                "id": lr.id,
                "from_date": lr.from_date.isoformat(),
                "to_date": lr.to_date.isoformat(),
                "leave_type_label": lr.get_leave_type_display(),
            }
            for lr in active_leaves_qs
        ]

        recent_sessions_qs = AttendanceSession.objects.filter(
            assignment__teacher=profile
        ).select_related('assignment__subject', 'assignment__academic_class__course').order_by('-session_date', '-id')[:6]

        recent_activity = []
        for s in recent_sessions_qs:
            ac = s.assignment.academic_class if s.assignment else None
            sub = s.assignment.subject if s.assignment else None
            sem_num = getattr(sub, 'semester_number', None) or (ac.year_number * 2 - 1 if ac and ac.year_number else 1)
            c_code = ac.course.code if (ac and ac.course) else ''
            recent_activity.append({
                "id": s.id,
                "title": f"Attendance Marked for {c_code} S{sem_num}".strip(),
                "subtitle": sub.name if sub else "",
                "date": s.session_date.strftime("%d %b %Y") if s.session_date else "",
            })

        expired_notice_q = Q(
            notification_type=Notification.NotificationType.SYSTEM,
            due_date__lt=today,
        ) & (Q(title__icontains='Leave') | Q(title__icontains='Substitute'))
        notices_qs = (
            Notification.objects.filter(
                status='PUBLISHED'
            )
            .filter(
                Q(recipient=user)
                | Q(sender__role__in=[CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN], target_audience='COLLEGE_ALL')
            )
            .exclude(expired_notice_q)
            .select_related('sender')
            .order_by('-is_pinned', '-created_at')[:8]
        )
        seen_notice_keys = set()
        notices_data = []
        for n in notices_qs:
            dedup_key = (n.title, n.sender_id)
            if dedup_key in seen_notice_keys and n.recipient_id != user.id:
                continue
            seen_notice_keys.add(dedup_key)
            s_name = (
                f"{n.sender.first_name} {n.sender.last_name}".strip() or n.sender.username
                if n.sender
                else "Academic Administration"
            )
            notices_data.append({
                "id": str(n.id),
                "title": getattr(n, 'title', 'Notice'),
                "message": getattr(n, 'message', ''),
                "sender_name": s_name,
                "sender_role": getattr(n.sender, 'role', '') if n.sender else 'SYSTEM',
                "notification_type": getattr(n, 'notification_type', 'ANNOUNCEMENT'),
                "priority": getattr(n, 'priority', 'NORMAL'),
                "due_date": n.due_date.isoformat() if getattr(n, 'due_date', None) else None,
                "target_summary": getattr(n, 'target_summary', ''),
                "date": n.created_at.strftime("%d %b %Y") if getattr(n, 'created_at', None) else "",
                "is_read": getattr(n, 'is_read', False),
            })

        active_academic_year = ""
        for a in assignments:
            if a.academic_class and a.academic_class.academic_year:
                active_academic_year = a.academic_class.academic_year.name
                break

        full_name = user.get_full_name() or user.username
        initials = "".join([w[0] for w in full_name.split() if w])[:2].upper() or "FT"

        return Response({
            "teacher": {
                "id": profile.id,
                "name": full_name,
                "first_name": user.first_name or user.username,
                "initials": initials,
                "employee_id": profile.employee_id,
                "department_name": profile.department.name if profile.department else "",
                "department_code": profile.department.code if profile.department else "",
                "designation": getattr(profile, 'designation', 'Faculty'),
                "is_class_teacher": is_class_teacher,
                "academic_year": active_academic_year,
            },
            "kpis": {
                "total_students": len(unique_student_ids),
                "assigned_subjects_count": len(my_subjects_classes),
                "assigned_subject_names": [item["subject_name"] for item in my_subjects_classes],
                "avg_attendance": avg_attendance,
                "pending_approvals_count": pending_leaves_count,
                "weekly_working_hours": working_hours["total_weekly_hours"],
                "substituted_periods_count": working_hours["substituted_periods"],
            },
            "working_hours": working_hours,
            "leave_summary": leave_summary,
            "active_leaves": active_leaves_today,
            "substitution_alerts": substitution_alerts,
            "my_subjects_classes": my_subjects_classes,
            "upcoming_classes": today_timetable,
            "performance": performance_items,
            "recent_activity": recent_activity,
            "pending_approvals": [lr for lr in leave_requests_data if lr["status"] == "PENDING"],
            "student_leave_requests": leave_requests_data,
            "faculty_leave_requests": faculty_leave_requests_data,
            "today_timetable": {
                "day_code": current_day_code,
                "periods": periods_order,
                "slots": today_timetable,
            },
            "weekly_timetable": weekly_timetable,
            "notices": notices_data,
        }, status=status.HTTP_200_OK)


class TeacherAssignmentViewSet(viewsets.ModelViewSet):
    serializer_class = TeacherAssignmentSerializer
    permission_classes = [IsAuthenticated]
    filter_backends = [SearchFilter]
    search_fields = ['teacher__employee_id', 'subject__code', 'subject__name', 'teacher__user__first_name']

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return TeacherAssignment.objects.none()

        qs = TeacherAssignment.objects.select_related(
            'teacher__user',
            'teacher__department',
            'academic_class__course__department',
            'subject',
            'course_basket_item'
        ).order_by('id')

        if user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            if not dept:
                return TeacherAssignment.objects.none()
            if self.action in ['update', 'partial_update', 'destroy']:
                return qs.filter(academic_class__course__department=dept)
            return qs.filter(
                Q(academic_class__course__department=dept) | Q(teacher__department=dept)
            ).distinct()

        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return qs

        if user.role == CustomUser.Role.TEACHER:
            return qs.filter(
                teacher__user=user,
                is_active=True,
            ).filter(
                Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
            )

        return TeacherAssignment.objects.none()

    def get_permissions(self):
        if self.action in ['create', 'update', 'partial_update', 'destroy', 'bulk_save']:
            return [IsAuthenticated(), IsHODUserRole()]
        return [IsAuthenticated()]

    def perform_create(self, serializer):
        user = self.request.user
        if user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            teacher = serializer.validated_data.get('teacher')
            acad_class = serializer.validated_data.get('academic_class')
            basket_item = serializer.validated_data.get('course_basket_item')

            is_own_class = acad_class and hasattr(acad_class, 'course') and acad_class.course.department_id == dept.id
            is_own_teacher = teacher and teacher.department_id == dept.id

            if not is_own_class:
                raise exceptions.PermissionDenied(
                    "You cannot create assignments for an academic class outside your department."
                )

            if not basket_item and not is_own_teacher:
                raise exceptions.PermissionDenied(
                    "Core subjects must be assigned to teachers belonging to your department."
                )

        assignment = TeacherAssignment.objects.filter(
            teacher=serializer.validated_data['teacher'],
            academic_class=serializer.validated_data['academic_class'],
            subject=serializer.validated_data['subject']
        ).first()

        if assignment:
            requested_item = serializer.validated_data.get('course_basket_item')
            requested_item_id = requested_item.id if requested_item else None
            if assignment.course_basket_item_id and assignment.course_basket_item_id != requested_item_id:
                raise exceptions.ValidationError({
                    'course_basket_item': 'This teacher, class, and subject already have a different basket assignment.'
                })
            serializer.instance = assignment

        teacher = serializer.validated_data.get('teacher')
        acad_class = serializer.validated_data.get('academic_class')
        teacher_dept_id = getattr(teacher, 'department_id', None)
        class_dept_id = getattr(acad_class.course, 'department_id', None) if (acad_class and hasattr(acad_class, 'course')) else None
        is_cross_dept = bool(teacher_dept_id and class_dept_id and teacher_dept_id != class_dept_id)
        assigned_status = 'PENDING' if is_cross_dept else 'APPROVED'
        approved_by_user = None if is_cross_dept else user
        approval_date_val = None if is_cross_dept else timezone.now()
        is_active_val = not is_cross_dept

        saved_instance = serializer.save(
            approval_status=assigned_status,
            approved_by=approved_by_user,
            approval_date=approval_date_val,
            is_active=is_active_val
        )
        if is_cross_dept and assigned_status == 'PENDING' and teacher and teacher.department_id:
            try:
                from academics.models import DepartmentHODAssignment
                from notifications.models import Notification
                hod_ids = list(
                    DepartmentHODAssignment.objects.filter(
                        department_id=teacher.department_id, is_active=True
                    ).values_list('hod_id', flat=True)
                )
                if not hod_ids and getattr(teacher.department, 'hod_id', None):
                    hod_ids = [teacher.department.hod_id]
                t_name = teacher.user.get_full_name() or teacher.user.username
                sub_code = saved_instance.subject.code if saved_instance.subject else "Course"
                for hid in hod_ids:
                    Notification.objects.create(
                        recipient_id=hid,
                        sender=user,
                        title="Cross-Department Faculty Teaching Request",
                        message=f"Cross-department request for {t_name} on {sub_code} ({acad_class}) awaits your approval.",
                        notification_type=Notification.NotificationType.SYSTEM,
                        status='PUBLISHED'
                    )
            except Exception:
                pass

    def perform_update(self, serializer):
        user = self.request.user
        instance = serializer.instance
        if user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            if not dept:
                raise exceptions.PermissionDenied("No authorized department found for this HOD profile.")
            acad_class = serializer.validated_data.get('academic_class') or instance.academic_class
            if acad_class and getattr(acad_class.course, 'department_id', None) != dept.id:
                raise exceptions.PermissionDenied(
                    "Cannot reassign target academic class outside your department."
                )

        teacher = serializer.validated_data.get('teacher') or instance.teacher
        acad_class = serializer.validated_data.get('academic_class') or instance.academic_class
        teacher_dept_id = getattr(teacher, 'department_id', None)
        class_dept_id = getattr(acad_class.course, 'department_id', None) if (acad_class and hasattr(acad_class, 'course')) else None
        is_cross_dept = bool(teacher_dept_id and class_dept_id and teacher_dept_id != class_dept_id)

        if is_cross_dept and (
            teacher.id != instance.teacher_id or instance.approval_status != 'APPROVED'
        ):
            serializer.save(
                approval_status='PENDING',
                approved_by=None,
                approval_date=None,
                is_active=False,
            )
        else:
            serializer.save()

    @action(detail=False, methods=['get'], url_path='check-existing')
    def check_existing(self, request):
        academic_class_id = request.query_params.get('academic_class_id')
        semester_number = request.query_params.get('semester')

        if not academic_class_id:
            return Response(
                {"detail": "academic_class_id parameter is required."},
                status=status.HTTP_400_BAD_REQUEST
            )

        qs = TeacherAssignment.objects.filter(
            academic_class_id=academic_class_id,
            is_active=True
        )
        if semester_number:
            qs = qs.filter(subject__semester_number=semester_number)

        assignments = [
            {
                "assignment_id": a.id,
                "subject_id": a.subject_id,
                "subject_code": a.subject.code,
                "subject_name": a.subject.name,
                "teacher_id": a.teacher_id,
                "teacher_name": a.teacher.user.get_full_name() or a.teacher.user.username,
                "approval_status": a.approval_status
            }
            for a in qs.select_related('teacher__user', 'subject')
        ]

        return Response({
            "has_existing": len(assignments) > 0,
            "count": len(assignments),
            "existing_assignments": assignments
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='bulk-save')
    def bulk_save(self, request):
        user = request.user
        dept = resolve_safe_hod_department(user)
        if not dept:
            return Response({"detail": "HOD Department could not be resolved."}, status=status.HTTP_403_FORBIDDEN)

        academic_class_id = request.data.get('academic_class_id')
        semester_number = request.data.get('semester_number')
        overwrite = bool(request.data.get('overwrite', False))
        allocations_data = request.data.get('allocations', [])

        if not academic_class_id or not allocations_data:
            return Response(
                {"detail": "academic_class_id and allocations list are required."},
                status=status.HTTP_400_BAD_REQUEST
            )

        try:
            academic_class = AcademicClass.objects.select_related('course__department', 'academic_year').get(
                id=academic_class_id,
                is_active=True
            )
        except AcademicClass.DoesNotExist:
            return Response({"detail": "Active academic class not found."}, status=status.HTTP_404_NOT_FOUND)

        if academic_class.course.department_id != dept.id:
            raise exceptions.PermissionDenied(
                "You cannot allocate faculty to an academic class outside your department."
            )

        existing_qs = TeacherAssignment.objects.filter(
            academic_class=academic_class,
        ).filter(
            Q(is_active=True) | Q(approval_status='PENDING')
        )
        if semester_number:
            existing_qs = existing_qs.filter(subject__semester_number=semester_number)

        if existing_qs.exists() and not overwrite:
            existing_info = [
                {
                    "subject": a.subject.name,
                    "code": a.subject.code,
                    "current_teacher": a.teacher.user.get_full_name() or a.teacher.user.username
                }
                for a in existing_qs.select_related('subject', 'teacher__user')
            ]
            return Response({
                "status": "OVERWRITE_REQUIRED",
                "message": "Existing faculty allocations were detected for this cohort.",
                "existing_assignments": existing_info
            }, status=status.HTTP_409_CONFLICT)

        saved_records = []
        today = timezone.now().date()

        with transaction.atomic():
            if overwrite and existing_qs.exists():
                existing_qs.update(is_active=False)

            for alloc in allocations_data:
                sub_id = alloc.get('subject_id')
                teacher_id = alloc.get('teacher_id')
                item_id = alloc.get('course_basket_item_id')

                teacher = TeacherProfile.objects.select_related('user', 'department').filter(
                    id=teacher_id,
                    is_active=True
                ).first()
                if not teacher:
                    raise exceptions.ValidationError(
                        {"teacher_id": f"Teacher ID {teacher_id} is not an active faculty member."}
                    )

                basket_item = CourseBasketItem.objects.select_related('subject').filter(id=item_id).first() if item_id else None

                subject = None
                if sub_id:
                    subject = Subject.objects.filter(id=sub_id).first()
                if not subject and basket_item:
                    subject = basket_item.subject

                if not subject:
                    raise exceptions.ValidationError({"subject": "Valid subject or course_basket_item_id is required."})

                is_cross_dept = (teacher.department_id != dept.id)

                assignment = TeacherAssignment.objects.filter(
                    academic_class=academic_class,
                    subject=subject,
                ).first()

                existing_tuple = None
                if not assignment:
                    existing_tuple = TeacherAssignment.objects.filter(
                        teacher=teacher,
                        academic_class=academic_class,
                        subject=subject
                    ).first()

                prior_assign = assignment or existing_tuple
                is_same_approved_teacher = bool(
                    prior_assign and
                    prior_assign.teacher_id == teacher.id and
                    prior_assign.approval_status == 'APPROVED'
                )

                if is_same_approved_teacher:
                    assigned_status = 'APPROVED'
                    approved_by_user = prior_assign.approved_by or user
                    approval_date_val = prior_assign.approval_date or timezone.now()
                    is_active_val = True
                elif is_cross_dept:
                    assigned_status = 'PENDING'
                    approved_by_user = None
                    approval_date_val = None
                    is_active_val = False
                else:
                    assigned_status = 'APPROVED'
                    approved_by_user = user
                    approval_date_val = timezone.now()
                    is_active_val = True

                if assignment:
                    assignment.teacher = teacher
                    assignment.course_basket_item = basket_item
                    assignment.assigned_date = today
                    assignment.approval_status = assigned_status
                    assignment.approved_by = approved_by_user
                    assignment.approval_date = approval_date_val
                    assignment.is_active = is_active_val
                    assignment.save()
                elif existing_tuple:
                    existing_tuple.course_basket_item = basket_item
                    existing_tuple.assigned_date = today
                    existing_tuple.is_active = is_active_val
                    existing_tuple.approval_status = assigned_status
                    existing_tuple.approved_by = approved_by_user
                    existing_tuple.approval_date = approval_date_val
                    existing_tuple.save()
                    assignment = existing_tuple
                else:
                    assignment = TeacherAssignment.objects.create(
                        teacher=teacher,
                        academic_class=academic_class,
                        subject=subject,
                        course_basket_item=basket_item,
                        assigned_date=today,
                        approval_status=assigned_status,
                        approved_by=approved_by_user,
                        approval_date=approval_date_val,
                        is_active=is_active_val
                    )

                saved_records.append({
                    "assignment_id": assignment.id,
                    "subject_name": subject.name,
                    "subject_code": subject.code,
                    "teacher_name": teacher.user.get_full_name() or teacher.user.username,
                    "teacher_id": teacher.id,
                    "is_cross_department": is_cross_dept,
                    "approval_status": assigned_status
                })

        return Response({
            "message": "Allocations saved successfully.",
            "count": len(saved_records),
            "department": dept.name,
            "department_code": dept.code,
            "academic_year": academic_class.academic_year.name if academic_class.academic_year else "",
            "saved_pairs": saved_records
        }, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['get'], url_path='cross-department')
    def cross_department_list(self, request):
        user = request.user
        qs = TeacherAssignment.objects.filter(
            is_active=True
        ).exclude(
            academic_class__course__department=F('teacher__department')
        ).select_related(
            'academic_class__course__department',
            'teacher__department',
            'teacher__user',
            'subject',
            'course_basket_item'
        )
        if user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            if dept:
                qs = qs.filter(Q(academic_class__course__department=dept) | Q(teacher__department=dept))

        serializer = TeacherAssignmentSerializer(qs, many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='approve')
    def approve_assignment(self, request, pk=None):
        if getattr(request.user, 'role', '') == CustomUser.Role.PRINCIPAL:
            raise exceptions.PermissionDenied("Principals cannot approve or reject HOD-level subject allocations.")
        assignment = self.get_object()
        action_val = str(request.data.get('action', '')).upper()
        if action_val not in ['APPROVE', 'REJECT']:
            return Response({"detail": "action must be APPROVE or REJECT."}, status=status.HTTP_400_BAD_REQUEST)

        if request.user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(request.user)
            if not dept or assignment.teacher.department_id != dept.id:
                raise exceptions.PermissionDenied(
                    "You can only action requests involving faculty from your own department."
                )

        from timetable.models import TimetableSlot
        from timetable.services import TimetableConflictService

        activated_slots = 0
        with transaction.atomic():
            if action_val == 'APPROVE':
                assignment.approval_status = 'APPROVED'
                assignment.is_active = True
                assignment.approved_by = request.user
                assignment.approval_date = timezone.now()
                assignment.save()
                for slot in TimetableSlot.objects.filter(teacher_assignment=assignment, is_active=False):
                    conflicts = TimetableConflictService.check_conflicts(
                        period=slot.period,
                        teacher_assignment=assignment,
                        slot_type=slot.slot_type,
                        academic_class=slot.academic_class,
                        course_basket_item=slot.course_basket_item,
                        classroom=slot.classroom,
                        exclude_slot_id=slot.id,
                    )
                    if not conflicts:
                        slot.is_active = True
                        slot.save(update_fields=['is_active', 'updated_at'])
                        activated_slots += 1
            else:
                assignment.approval_status = 'REJECTED'
                assignment.is_active = False
                assignment.save()
                TimetableSlot.objects.filter(teacher_assignment=assignment, is_active=False).delete()

        return Response({
            "message": f"Assignment {assignment.approval_status.lower()}.",
            "assignment_id": assignment.id,
            "approval_status": assignment.approval_status,
            "activated_slots": activated_slots,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], permission_classes=[IsAuthenticated])
    def my_assignments(self, request):
        from common.utils import is_semester_enabled_by_admin
        raw_assignments = self.get_queryset().filter(
            teacher__user=request.user,
            is_active=True,
        ).filter(
            Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
        ).select_related('academic_class__academic_year', 'subject', 'course_basket_item__course_basket')

        visible_assignments = []
        for assign in raw_assignments:
            ac = assign.academic_class
            if not ac or not getattr(ac, 'is_active', True):
                continue
            if getattr(ac, 'academic_year', None) and getattr(ac.academic_year, 'is_archived', False):
                continue
            sem_num = (
                (assign.course_basket_item.course_basket.semester_number if assign.course_basket_item and assign.course_basket_item.course_basket_id else None)
                or getattr(assign.subject, 'semester_number', None)
                or (ac.year_number * 2 - 1 if ac.year_number else 1)
            )
            if not is_semester_enabled_by_admin(ac, int(sem_num), role_key='SUBJECT_TEACHER'):
                continue
            visible_assignments.append(assign)

        serializer = self.get_serializer(visible_assignments, many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='my-subject-classes', permission_classes=[IsAuthenticated])
    def my_subject_classes(self, request):
        user = request.user
        try:
            profile = TeacherProfile.objects.get(user=user)
        except TeacherProfile.DoesNotExist:
            return Response({"detail": "Teacher profile not found."}, status=status.HTTP_404_NOT_FOUND)

        assignments = TeacherAssignment.objects.filter(
            teacher=profile,
            is_active=True
        ).filter(
            Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
        ).select_related(
            'academic_class__course',
            'academic_class__academic_year',
            'subject',
            'course_basket_item__course_basket'
        ).order_by('academic_class__year_number', 'subject__code')

        cards = []
        from common.utils import get_assignment_target_students_queryset, is_semester_enabled_by_admin
        for assign in assignments:
            ac = assign.academic_class
            if not ac or not getattr(ac, 'is_active', True):
                continue
            if getattr(ac, 'academic_year', None) and getattr(ac.academic_year, 'is_archived', False):
                continue
            sem_num = (
                (assign.course_basket_item.course_basket.semester_number if assign.course_basket_item and assign.course_basket_item.course_basket_id else None)
                or getattr(assign.subject, 'semester_number', None)
                or (ac.year_number * 2 - 1 if ac.year_number else 1)
            )
            if not is_semester_enabled_by_admin(ac, int(sem_num), role_key='SUBJECT_TEACHER'):
                continue
            count = get_assignment_target_students_queryset(assign).count()

            sessions_count = AttendanceSession.objects.filter(assignment=assign).count()

            siblings = list(
                TeacherAssignment.objects.filter(
                    academic_class=assign.academic_class,
                    subject=assign.subject,
                    target_department_id=getattr(assign, 'target_department_id', None),
                    is_active=True,
                ).select_related('teacher__user')
            )
            is_sharing_mode = bool(getattr(assign, 'is_sharing', False))
            is_shared = (not is_sharing_mode) and len(siblings) > 1
            effective_primary = bool(getattr(assign, 'is_primary', True)) or is_sharing_mode
            primary_ta = assign if is_sharing_mode else next((st for st in siblings if getattr(st, 'is_primary', True)), assign)
            primary_name = (
                (primary_ta.teacher.user.get_full_name() or primary_ta.teacher.user.username)
                if (primary_ta and primary_ta.teacher and primary_ta.teacher.user)
                else ""
            )

            target_dept_obj = getattr(assign, 'target_department', None)
            cards.append({
                "id": assign.id,
                "subject_id": assign.subject.id,
                "subject_code": assign.subject.code,
                "subject_name": assign.subject.name,
                "credits": getattr(assign.subject, 'credits', 3),
                "academic_class_id": assign.academic_class.id,
                "academic_class_name": (
                    f"{target_dept_obj.name} ({assign.academic_class.academic_year.name if assign.academic_class.academic_year else ''})"
                    if target_dept_obj
                    else str(assign.academic_class)
                ),
                "target_department_id": assign.target_department_id,
                "target_department_name": target_dept_obj.name if target_dept_obj else None,
                "course_name": assign.academic_class.course.name,
                "year_number": assign.academic_class.year_number,
                "semester_number": getattr(assign.subject, 'semester_number', assign.academic_class.year_number * 2 - 1),
                "enrolled_students": count,
                "total_sessions": sessions_count,
                "is_elective": bool(assign.course_basket_item_id),
                "paper_type": assign.course_basket_item.paper_type if assign.course_basket_item else "CORE",
                "is_primary": effective_primary,
                "is_sharing": is_sharing_mode,
                "is_shared_subject": is_shared,
                "can_edit_marks": effective_primary,
                "primary_teacher_name": primary_name,
            })

        return Response(cards, status=status.HTTP_200_OK)

    @action(detail=True, methods=['get'], url_path='workspace', permission_classes=[IsAuthenticated])
    def workspace(self, request, pk=None):
        assignment = self.get_object()
        user = request.user

        is_assigned_teacher = (assignment.teacher.user_id == user.id)
        is_admin = user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]
        is_dept_hod = False
        if user.role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            dept = resolve_safe_hod_department(user)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or ({dept.id} if dept else set())
            is_dept_hod = bool(
                managed_ids & {
                    assignment.academic_class.course.department_id if assignment.academic_class and assignment.academic_class.course else None,
                    getattr(assignment, 'target_department_id', None),
                }
            )

        if not (is_assigned_teacher or is_admin or is_dept_hod):
            raise exceptions.PermissionDenied("You are not authorized to access this subject workspace.")

        from common.utils import get_assignment_target_students_queryset, get_enrollment_department_meta
        enrollments = get_assignment_target_students_queryset(assignment)

        roster = []
        for e in enrollments:
            total_subj_sessions = AttendanceRecord.objects.filter(
                enrollment=e,
                session__assignment=assignment
            ).count()
            attended_subj = AttendanceRecord.objects.filter(
                enrollment=e,
                session__assignment=assignment,
                status__in=['PRESENT', 'LATE']
            ).count()
            rate = round((attended_subj / total_subj_sessions * 100), 1) if total_subj_sessions > 0 else 100.0

            roster.append({
                "enrollment_id": e.id,
                "student_id": e.student.id,
                "roll_number": e.roll_number,
                "student_name": e.student.user.get_full_name() or e.student.user.username,
                "email": e.student.user.email,
                **get_enrollment_department_meta(e),
                "attendance_rate": rate,
                "sessions_attended": attended_subj,
                "total_sessions": total_subj_sessions
            })

        recent_sessions = AttendanceSession.objects.filter(
            assignment=assignment
        ).order_by('-session_date', '-period_number')[:10]

        sessions_data = []
        for s in recent_sessions:
            rec_qs = s.records.all()
            tot = rec_qs.count()
            pres = rec_qs.filter(status='PRESENT').count()
            sessions_data.append({
                "id": s.id,
                "session_date": s.session_date.isoformat(),
                "period_number": s.period_number,
                "is_locked": s.is_locked,
                "total_roster": tot,
                "present_count": pres,
                "absent_count": tot - pres
            })

        siblings = list(
            TeacherAssignment.objects.filter(
                academic_class=assignment.academic_class,
                subject=assignment.subject,
                target_department_id=getattr(assignment, 'target_department_id', None),
                is_active=True,
            ).select_related('teacher__user')
        )
        is_sharing_mode = bool(getattr(assignment, 'is_sharing', False))
        is_shared = (not is_sharing_mode) and len(siblings) > 1
        effective_primary = bool(getattr(assignment, 'is_primary', True)) or is_sharing_mode
        primary_ta = assignment if is_sharing_mode else next((st for st in siblings if getattr(st, 'is_primary', True)), assignment)
        primary_name = (
            (primary_ta.teacher.user.get_full_name() or primary_ta.teacher.user.username)
            if (primary_ta and primary_ta.teacher and primary_ta.teacher.user)
            else ""
        )
        can_edit_marks = (
            user.role in [CustomUser.Role.HOD, CustomUser.Role.ADMIN]
            or (is_assigned_teacher and effective_primary)
        )

        return Response({
            "assignment": {
                "id": assignment.id,
                "subject_code": assignment.subject.code,
                "subject_name": assignment.subject.name,
                "credits": getattr(assignment.subject, 'credits', 3),
                "academic_class_id": assignment.academic_class.id,
                "academic_class_name": str(assignment.academic_class),
                "is_elective": bool(assignment.course_basket_item_id),
                "paper_type": assignment.course_basket_item.paper_type if assignment.course_basket_item else "CORE",
                "is_primary": effective_primary,
                "is_sharing": is_sharing_mode,
                "is_shared_subject": is_shared,
                "can_edit_marks": can_edit_marks,
                "primary_teacher_name": primary_name,
            },
            "is_primary": effective_primary,
            "is_sharing": is_sharing_mode,
            "is_shared_subject": is_shared,
            "can_edit_marks": can_edit_marks,
            "primary_teacher_name": primary_name,
            "roster": roster,
            "recent_sessions": sessions_data
        }, status=status.HTTP_200_OK)


class TeacherDashboardSummaryView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if user.role not in [CustomUser.Role.TEACHER, CustomUser.Role.HOD] and not user.is_staff:
            return Response(
                {"detail": "Access restricted to teaching faculty."},
                status=status.HTTP_403_FORBIDDEN
            )

        try:
            profile = TeacherProfile.objects.select_related('department').get(user=user)
        except TeacherProfile.DoesNotExist:
            return Response(
                {"detail": "Teacher profile not found for this account."},
                status=status.HTTP_404_NOT_FOUND
            )

        today = timezone.localdate()
        day_map = {0: 'MON', 1: 'TUE', 2: 'WED', 3: 'THU', 4: 'FRI', 5: 'SAT', 6: 'SUN'}
        current_day_code = day_map.get(today.weekday(), 'MON')

        primary_class = resolve_active_class_for_class_teacher(user, profile)

        is_class_teacher = primary_class is not None

        class_summary = None
        class_timetable = []
        pending_approvals = []
        pending_leaves_count = 0
        today_leaves_count = 0

        if is_class_teacher:
            active_enrollments = StudentAcademicEnrollment.objects.filter(
                academic_class=primary_class,
                status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
            )
            total_students = active_enrollments.count()

            daily_session = AttendanceSession.objects.filter(
                academic_class=primary_class,
                session_date=today,
                session_type=AttendanceSession.SessionType.CLASS_DAILY
            ).first()

            if daily_session:
                today_records = AttendanceRecord.objects.filter(session=daily_session)
                attendance_recorded_today = True
                present_today = today_records.filter(status__in=['PRESENT', 'LATE']).count()
                absent_today = today_records.filter(status='ABSENT').count()
                today_marked = today_records.count()
                today_attendance_pct = round((present_today / today_marked * 100), 1) if today_marked > 0 else 0.0
            else:
                class_session_filter = (
                    Q(academic_class=primary_class) |
                    Q(assignment__academic_class=primary_class) |
                    Q(timetable_slot__academic_class=primary_class)
                )
                today_sessions = AttendanceSession.objects.filter(
                    class_session_filter,
                    session_date=today
                )
                attendance_recorded_today = today_sessions.exists()

                class_record_filter = (
                    Q(session__academic_class=primary_class) |
                    Q(session__assignment__academic_class=primary_class) |
                    Q(session__timetable_slot__academic_class=primary_class)
                )
                today_records = AttendanceRecord.objects.filter(
                    class_record_filter,
                    session__session_date=today
                )
                present_today = today_records.filter(status__in=['PRESENT', 'LATE']).values('enrollment_id').distinct().count()
                absent_today = today_records.filter(status='ABSENT').values('enrollment_id').distinct().count()

                today_marked = present_today + absent_today
                today_attendance_pct = round((present_today / today_marked * 100), 1) if today_marked > 0 else 0.0

            late_today = today_records.filter(status='LATE').values('enrollment_id').distinct().count()
            late_comers_today = []
            for lr in today_records.filter(status='LATE').select_related(
                'enrollment__student__user',
                'enrollment__academic_class__course',
                'enrollment__academic_class__academic_year',
                'session__academic_class__course',
                'session__academic_class__academic_year'
            )[:10]:
                u = lr.enrollment.student.user
                arr_t = lr.late_time.strftime("%I:%M %p").lstrip('0') if lr.late_time else (lr.created_at.strftime("%I:%M %p").lstrip('0') if lr.created_at else "Late")
                cls_obj = primary_class or (lr.session.academic_class if lr.session else None) or (lr.enrollment.academic_class if lr.enrollment else None)
                course_code = cls_obj.course.code if cls_obj and cls_obj.course else "BCA"
                year_num = cls_obj.year_number if cls_obj and hasattr(cls_obj, 'year_number') else 1
                year_of_study = f"Year {year_num}"
                admission_batch = cls_obj.academic_year.name if cls_obj and cls_obj.academic_year else ""
                sem_num = (
                    (cls_obj.active_semester if cls_obj and getattr(cls_obj, 'active_semester', None) else None)
                    or (getattr(cls_obj, 'current_semester', None) if cls_obj else None)
                    or (year_num * 2 - 1)
                )
                semester = f"Sem {sem_num}"
                cohort_display = f"{course_code} · {year_of_study} · {semester}"
                late_comers_today.append({
                    "id": str(lr.id),
                    "student_name": u.get_full_name() or u.username,
                    "roll_number": lr.enrollment.roll_number,
                    "arrival_time": arr_t,
                    "course_code": course_code,
                    "year_of_study": year_of_study,
                    "admission_batch": admission_batch,
                    "semester_number": sem_num,
                    "semester": semester,
                    "cohort_display": cohort_display
                })

            class_record_filter = (
                Q(session__academic_class=primary_class) |
                Q(session__assignment__academic_class=primary_class) |
                Q(session__timetable_slot__academic_class=primary_class)
            )

            first_of_month = today.replace(day=1)
            month_records = AttendanceRecord.objects.filter(
                class_record_filter,
                session__session_date__gte=first_of_month,
                session__session_date__lte=today
            )
            total_month_recs = month_records.count()
            present_month_recs = month_records.filter(status__in=['PRESENT', 'LATE']).count()
            monthly_pct = round((present_month_recs / total_month_recs * 100), 1) if total_month_recs > 0 else 0.0

            all_records = AttendanceRecord.objects.filter(class_record_filter)
            total_all_recs = all_records.count()
            present_all_recs = all_records.filter(status__in=['PRESENT', 'LATE']).count()
            overall_pct = round((present_all_recs / total_all_recs * 100), 1) if total_all_recs > 0 else 0.0

            att_agg = AttendanceRecord.objects.filter(class_record_filter).values('enrollment_id').annotate(
                total=Count('id'),
                present=Count('id', filter=Q(status__in=['PRESENT', 'LATE']))
            )
            shortage_count = sum(
                1 for row in att_agg
                if row['total'] >= 3 and (row['present'] / row['total']) < 0.75
            )

            try:
                pending_leaves_qs = StudentLeaveRequest.objects.filter(
                    enrollment__academic_class=primary_class,
                    status='PENDING'
                ).select_related('enrollment__student__user').order_by('-created_at')

                pending_leaves_count = pending_leaves_qs.count()
                today_leaves_count = pending_leaves_qs.filter(created_at__date=today).count()

                for lr in pending_leaves_qs[:4]:
                    st_user = lr.enrollment.student.user
                    pending_approvals.append({
                        "id": str(lr.id),
                        "applicant_name": st_user.get_full_name() or st_user.username,
                        "type": getattr(lr, 'leave_type', 'Student Leave'),
                        "date": lr.created_at.strftime("%d %b") if hasattr(lr, 'created_at') and lr.created_at else "Recent",
                        "status": lr.status,
                        "action_url": f"/teacher/approvals?id={lr.id}"
                    })
            except Exception:
                pass

            from common.utils import get_admin_enabled_semesters_for_class
            from students.views.class_teacher_views import get_batch_enabled_semesters
            primary_enabled = get_admin_enabled_semesters_for_class(primary_class, role_key='CLASS_TEACHER')
            batch_enabled = get_batch_enabled_semesters(primary_class, role_key='CLASS_TEACHER')
            effective_sem = (
                primary_class.active_semester
                if (primary_class.active_semester and primary_class.active_semester in primary_enabled)
                else (primary_enabled[-1] if primary_enabled else (batch_enabled[-1] if batch_enabled else primary_class.current_semester))
            )

            class_dept_id = primary_class.course.department_id if primary_class.course else None
            class_course_id = primary_class.course_id
            slot_scope_q = Q(academic_class=primary_class) | Q(teacher_assignment__academic_class=primary_class)
            if class_dept_id and primary_class.academic_year_id:
                tgt_q = Q(teacher_assignment__target_department_id=class_dept_id)
                if class_course_id:
                    tgt_q &= (
                        Q(teacher_assignment__target_course_id=class_course_id)
                        | Q(teacher_assignment__target_course__isnull=True)
                    )
                slot_scope_q |= Q(
                    teacher_assignment__is_active=True,
                    teacher_assignment__academic_class__academic_year_id=primary_class.academic_year_id,
                    teacher_assignment__academic_class__year_number=primary_class.year_number,
                ) & tgt_q
                slot_scope_q |= Q(
                    teacher_assignment__is_active=True,
                    teacher_assignment__target_department__isnull=True,
                    teacher_assignment__academic_class__academic_year_id=primary_class.academic_year_id,
                    teacher_assignment__academic_class__year_number=primary_class.year_number,
                ) & (
                    Q(teacher_assignment__is_sharing=True, teacher_assignment__course_basket_item__is_common_subject=True)
                    | Q(
                        teacher_assignment__teacher__department__is_language_department=True,
                        teacher_assignment__course_basket_item__paper_type__in=['LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE', 'AEC', 'MDC'],
                    )
                    | Q(
                        teacher_assignment__academic_class__course__department__is_language_department=True,
                        teacher_assignment__course_basket_item__paper_type__in=['LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE', 'AEC', 'MDC'],
                    )
                )

            class_slots_qs = TimetableSlot.objects.filter(
                slot_scope_q,
                period__day_of_week=current_day_code,
                is_active=True,
            ).filter(
                Q(teacher_assignment__is_active=True) & (
                    Q(teacher_assignment__approval_status__in=['APPROVED', 'ACTIVE'])
                    | Q(teacher_assignment__approval_status__isnull=True)
                    | Q(teacher_assignment__approval_status='')
                )
            )
            if effective_sem:
                sem_q = (
                    Q(course_basket_item__course_basket__semester_number=effective_sem)
                    | Q(teacher_assignment__course_basket_item__course_basket__semester_number=effective_sem)
                    | Q(teacher_assignment__subject__semester_number=effective_sem)
                    | Q(
                        course_basket_item__isnull=True,
                        teacher_assignment__course_basket_item__isnull=True,
                        teacher_assignment__subject__semester_number__isnull=True,
                    )
                )
                if int(effective_sem) in (1, 2) and getattr(primary_class, 'year_number', None) == 1:
                    sem_q |= (
                        Q(academic_class__year_number=1)
                        & (
                            Q(course_category__in=['LANGUAGE', 'SECOND LANGUAGE', 'SECOND_LANG'])
                            | Q(course_basket_item__paper_type__in=['LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE'])
                            | Q(teacher_assignment__course_basket_item__paper_type__in=['LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE'])
                        )
                    )
                class_slots_qs = class_slots_qs.filter(sem_q)

            class_slots = class_slots_qs.select_related(
                'period',
                'teacher_assignment__subject',
                'teacher_assignment__teacher__user',
                'substitute_teacher__user',
                'classroom'
            ).distinct().order_by('period__period_number', 'id')

            seen_ct_slot_keys = set()
            for slot in class_slots:
                dedup_key = (slot.period.period_number if slot.period else 0, slot.teacher_assignment.subject_id if slot.teacher_assignment else None)
                if dedup_key in seen_ct_slot_keys:
                    continue
                seen_ct_slot_keys.add(dedup_key)
                assigned_faculty = slot.substitute_teacher or (
                    slot.teacher_assignment.teacher if slot.teacher_assignment else None
                )
                faculty_name = (
                    assigned_faculty.user.get_full_name() or assigned_faculty.user.username
                    if assigned_faculty and assigned_faculty.user else "Faculty TBD"
                )

                time_str = (
                    f"{slot.period.start_time.strftime('%H:%M')}–{slot.period.end_time.strftime('%H:%M')}"
                    if slot.period.start_time and slot.period.end_time
                    else f"Period {slot.period.period_number}"
                )

                class_timetable.append({
                    "slot_id": slot.id,
                    "day_of_week": slot.period.day_of_week,
                    "period_number": slot.period.period_number,
                    "time": time_str,
                    "subject": slot.teacher_assignment.subject.name if slot.teacher_assignment and slot.teacher_assignment.subject else "Scheduled Period",
                    "subject_code": slot.teacher_assignment.subject.code if slot.teacher_assignment and slot.teacher_assignment.subject else "",
                    "faculty": faculty_name,
                    "room": slot.classroom.room_number if slot.classroom else "",
                    "slot_type": slot.slot_type
                })

            class_summary = {
                "class_id": primary_class.id,
                "class_name": str(primary_class),
                "year_number": primary_class.year_number,
                "course_code": primary_class.course.code,
                "academic_year": primary_class.academic_year.name if primary_class.academic_year else "",
                "admission_batch": primary_class.academic_year.name if primary_class.academic_year else "",
                "active_semester": effective_sem,
                "active_semesters": list(primary_class.active_semesters or []),
                "enabled_semesters": batch_enabled,
                "semester_number": effective_sem,
                "total_students": total_students,
                "present_today": present_today,
                "absent_today": absent_today,
                "late_today": late_today,
                "late_comers_today": late_comers_today,
                "today_attendance_percentage": today_attendance_pct,
                "monthly_attendance_percentage": monthly_pct,
                "attendance_percentage": overall_pct,
                "attendance_recorded_today": attendance_recorded_today,
                "attendance_shortage_count": shortage_count,
                "pending_leave_requests": pending_leaves_count,
                "leave_requests_today": today_leaves_count
            }

        faculty_leaves_qs = FacultyLeaveRequest.objects.filter(
            requester=profile
        ).order_by('-created_at')[:5]

        faculty_leave_requests_data = [
            {
                "id": flr.id,
                "from_date": flr.from_date.isoformat(),
                "to_date": flr.to_date.isoformat(),
                "days": flr.days,
                "leave_type": flr.leave_type,
                "leave_type_label": flr.get_leave_type_display(),
                "hod_status": flr.hod_status,
                "principal_status": flr.principal_status,
            }
            for flr in faculty_leaves_qs
        ]

        expire_stale_leave_and_sub_notifications(today=today)
        working_hours = compute_teacher_working_hours(profile)
        leave_summary = compute_teacher_leave_summary(profile)

        # Show substitution alerts only while date is today or upcoming AND attendance is not yet recorded
        approved_sub_duties = FacultyLeaveSubstitution.objects.filter(
            substitute_teacher=profile,
            leave_request__hod_status=ApprovalStatusChoices.APPROVED,
            date__gte=today,
        ).exclude(
            leave_request__principal_status=ApprovalStatusChoices.REJECTED
        ).select_related('leave_request__requester__user').order_by('date', 'period')[:15]

        substitution_alerts = []
        for sd in approved_sub_duties:
            already_handled = AttendanceSession.objects.filter(
                session_date=sd.date,
                period_number=sd.period,
            ).filter(
                Q(leave_substitution=sd) | Q(substitute_teacher=profile)
            ).exists()
            if already_handled:
                continue
            substitution_alerts.append({
                "id": sd.id,
                "leave_request_id": sd.leave_request_id,
                "date": sd.date.isoformat(),
                "period": sd.period,
                "subject_name": sd.subject_name,
                "class_name": sd.class_name,
                "original_teacher_name": (
                    (sd.leave_request.requester.user.get_full_name() or sd.leave_request.requester.user.username)
                    if (sd.leave_request and sd.leave_request.requester and sd.leave_request.requester.user)
                    else ""
                ),
                "notified_at": sd.notified_at.isoformat() if sd.notified_at else None,
            })

        active_leaves_qs = FacultyLeaveRequest.objects.filter(
            requester=profile,
            hod_status=ApprovalStatusChoices.APPROVED,
            from_date__lte=today,
            to_date__gte=today,
        ).exclude(principal_status=ApprovalStatusChoices.REJECTED).order_by('from_date')
        active_leaves_today = [
            {
                "id": lr.id,
                "from_date": lr.from_date.isoformat(),
                "to_date": lr.to_date.isoformat(),
                "leave_type_label": lr.get_leave_type_display(),
            }
            for lr in active_leaves_qs
        ]

        personal_slots = TimetableSlot.objects.filter(
            is_active=True,
            period__day_of_week=current_day_code,
        ).filter(
            Q(
                teacher_assignment__teacher=profile,
                teacher_assignment__is_active=True,
            ) & (
                Q(teacher_assignment__approval_status__in=['APPROVED', 'ACTIVE'])
                | Q(teacher_assignment__approval_status__isnull=True)
                | Q(teacher_assignment__approval_status='')
            ) |
            Q(substitute_teacher=profile)
        ).select_related(
            'period',
            'academic_class',
            'teacher_assignment__subject',
            'teacher_assignment__teacher__user',
            'substitute_teacher__user',
            'classroom'
        ).order_by('period__period_number')

        personal_timetable = []
        for slot in personal_slots:
            already_recorded = AttendanceSession.objects.filter(
                timetable_slot=slot,
                session_date=today
            ).exists()
            is_sub = (slot.substitute_teacher_id == profile.id)

            personal_timetable.append({
                "slot_id": slot.id,
                "period_number": slot.period.period_number,
                "time": (
                    f"{slot.period.start_time.strftime('%I:%M %p')} - {slot.period.end_time.strftime('%I:%M %p')}"
                    if slot.period.start_time and slot.period.end_time
                    else f"Period {slot.period.period_number}"
                ),
                "subject_code": slot.teacher_assignment.subject.code if slot.teacher_assignment and slot.teacher_assignment.subject else "",
                "subject_name": slot.teacher_assignment.subject.name if slot.teacher_assignment and slot.teacher_assignment.subject else "Subject",
                "academic_class_id": slot.academic_class.id,
                "academic_class_name": str(slot.academic_class),
                "classroom": slot.classroom.room_number if slot.classroom else "Standard Room",
                "is_substitute": is_sub,
                "already_recorded": already_recorded,
                "slot_type": slot.slot_type
            })

        assignments = TeacherAssignment.objects.filter(
            teacher=profile,
            is_active=True
        ).filter(
            Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
        ).select_related('academic_class__course', 'subject', 'course_basket_item')

        from common.utils import get_assignment_target_students_queryset
        subject_classes = []
        for assign in assignments:
            enrolled_count = get_assignment_target_students_queryset(assign).count()

            sessions_count = AttendanceSession.objects.filter(assignment=assign).count()

            subject_classes.append({
                "assignment_id": assign.id,
                "subject_id": assign.subject.id,
                "subject_code": assign.subject.code,
                "subject_name": assign.subject.name,
                "academic_class_id": assign.academic_class.id,
                "academic_class_name": str(assign.academic_class),
                "semester_number": getattr(assign.subject, 'semester_number', assign.academic_class.year_number * 2 - 1),
                "enrolled_count": enrolled_count,
                "sessions_conducted": sessions_count,
                "is_elective": bool(assign.course_basket_item_id),
                "paper_type": assign.course_basket_item.paper_type if assign.course_basket_item else "CORE"
            })

        expired_notice_q = Q(
            notification_type=Notification.NotificationType.SYSTEM,
            due_date__lt=today,
        ) & (Q(title__icontains='Leave') | Q(title__icontains='Substitute'))
        notices_qs = (
            Notification.objects.filter(
                status='PUBLISHED'
            )
            .filter(
                Q(recipient=user)
                | Q(sender__role__in=[CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN], target_audience='COLLEGE_ALL')
            )
            .exclude(expired_notice_q)
            .select_related('sender')
            .order_by('-is_pinned', '-created_at')[:8]
        )

        recent_notices = []
        pinned_notice = None
        seen_ct_notices = set()

        for n in notices_qs:
            dedup_key = (n.title, n.sender_id)
            if dedup_key in seen_ct_notices and n.recipient_id != user.id:
                continue
            seen_ct_notices.add(dedup_key)
            s_name = (
                f"{n.sender.first_name} {n.sender.last_name}".strip() or n.sender.username
                if n.sender
                else "Academic Administration"
            )
            item = {
                "id": str(n.id),
                "title": getattr(n, 'title', 'Academic Announcement'),
                "message": getattr(n, 'message', ''),
                "sender_name": s_name,
                "due_date": n.due_date.isoformat() if getattr(n, 'due_date', None) else None,
                "priority": getattr(n, 'priority', 'NORMAL'),
                "target_summary": getattr(n, 'target_summary', ''),
                "date": n.created_at.strftime("%d %b %Y") if hasattr(n, 'created_at') and n.created_at else "Recent",
                "category": getattr(n, 'notification_type', 'Academic'),
                "is_read": getattr(n, 'is_read', False)
            }
            if not pinned_notice:
                pinned_notice = item
            else:
                recent_notices.append(item)

        return Response({
            "teacher_profile": {
                "id": profile.id,
                "name": user.get_full_name() or user.username,
                "first_name": user.first_name or user.username,
                "employee_id": profile.employee_id,
                "department": profile.department.name,
                "department_code": profile.department.code,
                "designation": getattr(profile, 'designation', 'Assistant Professor')
            },
            "is_class_teacher": is_class_teacher,
            "class_summary": class_summary,
            "class_timetable": class_timetable,
            "timetable_today": personal_timetable,
            "personal_timetable": personal_timetable,
            "pending_approvals": pending_approvals,
            "faculty_leave_requests": faculty_leave_requests_data,
            "pinned_notice": pinned_notice,
            "recent_notices": recent_notices[:4],
            "notices": [pinned_notice] + recent_notices[:4] if pinned_notice else recent_notices[:5],
            "subject_classes": subject_classes,
            "current_date_formatted": today.strftime("%a, %d %b %Y"),
            "current_day_name": today.strftime("%A")
        }, status=status.HTTP_200_OK)