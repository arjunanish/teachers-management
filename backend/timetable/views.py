from django.db import transaction
from django.db.models import Q
from django.utils.dateparse import parse_time
from rest_framework import viewsets, permissions, status
from rest_framework.decorators import action
from rest_framework.response import Response

from accounts.models import CustomUser
from common.utils import (
    get_active_hod_department,
    get_hod_managed_departments,
    get_hod_managed_department_ids,
    resolve_hod_stream_context,
)
from academics.models import AcademicClass, AcademicYear, Course, CourseBasket, CourseBasketItem, Department

from faculty.models import TeacherProfile, TeacherAssignment
from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment
from timetable.models import Classroom, PeriodDefinition, TimetableSlot
from timetable.serializers import (
    ClassroomSerializer,
    PeriodDefinitionSerializer,
    TimetableSlotReadSerializer,
    TimetableSlotWriteSerializer,
    resolve_subject_category_display,
)
from timetable.services import TimetableConflictService


def resolve_assignment_paper_type(assignment, selected_class, selected_sem):
    """Resolve the active paper_type for a TeacherAssignment from its basket item or matching cohort basket."""
    if getattr(assignment, 'course_basket_item', None) and getattr(assignment.course_basket_item, 'paper_type', None):
        return assignment.course_basket_item.paper_type
    if selected_class and assignment.subject_id:
        basket_qs = CourseBasketItem.objects.filter(
            course_basket__academic_class__course_id=selected_class.course_id,
            course_basket__academic_class__academic_year_id=selected_class.academic_year_id,
            subject_id=assignment.subject_id,
            is_active=True,
        )
        if selected_sem is not None:
            sem_match = basket_qs.filter(course_basket__semester_number=selected_sem).values_list('paper_type', flat=True).first()
            if sem_match:
                return sem_match
        any_match = basket_qs.values_list('paper_type', flat=True).first()
        if any_match:
            return any_match
    return "CORE"


def resolve_safe_hod_department(user):
    """
    Safely resolves active HOD department strictly for an authenticated HOD user.
    """
    if not user or not user.is_authenticated:
        return None
    if getattr(user, 'role', None) != CustomUser.Role.HOD:
        return None
    try:
        dept = get_active_hod_department(user, raise_exception=False)
        if dept:
            return dept
    except Exception:
        pass

    if hasattr(user, 'headed_departments') and user.headed_departments.exists():
        return user.headed_departments.first()

    profile = getattr(user, 'teacher_profile', None)
    if profile and getattr(profile, 'department', None):
        return profile.department

    return None


def format_year_display(year_number):
    if year_number == 1:
        return "1st Year"
    elif year_number == 2:
        return "2nd Year"
    elif year_number == 3:
        return "3rd Year"
    elif year_number == 4:
        return "4th Year"
    return f"{year_number} Year"


class IsHODOrAdminOrReadOnly(permissions.BasePermission):
    def has_permission(self, request, view):
        if request.method in permissions.SAFE_METHODS:
            return bool(request.user and request.user.is_authenticated)
        return bool(
            request.user and request.user.is_authenticated and
            request.user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL, CustomUser.Role.HOD]
        )


class ClassroomViewSet(viewsets.ModelViewSet):
    serializer_class = ClassroomSerializer
    permission_classes = [IsHODOrAdminOrReadOnly]
    pagination_class = None

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return Classroom.objects.none()

        qs = Classroom.objects.select_related('department').filter(is_active=True)

        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return qs

        if user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            if dept:
                return qs.filter(Q(department=dept) | Q(department__isnull=True))
            return Classroom.objects.none()

        return qs


class PeriodDefinitionViewSet(viewsets.ModelViewSet):
    serializer_class = PeriodDefinitionSerializer
    permission_classes = [IsHODOrAdminOrReadOnly]
    pagination_class = None
    filterset_fields = ['academic_year', 'day_of_week', 'is_break']

    def get_queryset(self):
        qs = PeriodDefinition.objects.select_related('academic_year').order_by('academic_year_id', 'day_of_week', 'period_number')
        raw_ay = self.request.query_params.get('academic_year') or self.request.query_params.get('academic_year_id')
        if raw_ay and str(raw_ay).isdigit():
            return qs.filter(academic_year_id=int(raw_ay))
        return qs.filter(academic_year__is_archived=False)

    @action(detail=False, methods=['post'], url_path='bulk-update-timings')
    def bulk_update_timings(self, request):
        """
        Update existing daily periods and/or add new period definitions across active schedules
        (HOD/Admin/Principal only). Persists MON-FRI (plus SAT if already present) in PostgreSQL.
        """
        if request.user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL, CustomUser.Role.HOD]:
            return Response(
                {"detail": "Only HOD, Principal, or Admin can modify period timings."},
                status=status.HTTP_403_FORBIDDEN
            )

        timings_data = request.data.get('timings', [])
        if not isinstance(timings_data, list) or not timings_data:
            return Response({"detail": "A non-empty timings list is required."}, status=status.HTTP_400_BAD_REQUEST)

        normalized_items = []
        seen_period_nums = set()
        for idx, item in enumerate(timings_data):
            if not isinstance(item, dict):
                return Response({"detail": f"Invalid timing entry at index {idx}."}, status=status.HTTP_400_BAD_REQUEST)
            try:
                p_num = int(item.get('period_number'))
            except (TypeError, ValueError):
                return Response({"detail": f"Invalid period_number at row {idx + 1}."}, status=status.HTTP_400_BAD_REQUEST)
            if p_num < 1 or p_num > 20:
                return Response({"detail": f"Period number must be between 1 and 20 (got {p_num})."}, status=status.HTTP_400_BAD_REQUEST)
            if p_num in seen_period_nums:
                return Response({"detail": f"Duplicate period number {p_num} in payload."}, status=status.HTTP_400_BAD_REQUEST)
            seen_period_nums.add(p_num)

            raw_start = str(item.get('start_time') or '').strip()
            raw_end = str(item.get('end_time') or '').strip()
            s_time = parse_time(raw_start)
            e_time = parse_time(raw_end)
            if not s_time or not e_time:
                return Response(
                    {"detail": f"Valid start_time and end_time (HH:MM) are required for Period {p_num}."},
                    status=status.HTTP_400_BAD_REQUEST
                )
            if s_time >= e_time:
                return Response(
                    {"detail": f"End time must be strictly after start time for Period {p_num}."},
                    status=status.HTTP_400_BAD_REQUEST
                )

            is_break = bool(item.get('is_break', False))
            p_name = str(item.get('name') or '').strip() or ('Break' if is_break else f'Period {p_num}')
            normalized_items.append({
                'period_number': p_num,
                'start_time': s_time,
                'end_time': e_time,
                'is_break': is_break,
                'name': p_name,
            })

        raw_ay_id = request.data.get('academic_year_id') or request.data.get('academic_year')
        if raw_ay_id:
            target_years = list(AcademicYear.objects.filter(id=raw_ay_id))
            if not target_years:
                return Response({"detail": "Selected academic year not found."}, status=status.HTTP_404_NOT_FOUND)
        else:
            existing_ay_ids = set(PeriodDefinition.objects.values_list('academic_year_id', flat=True).distinct())
            active_ay_ids = set(AcademicYear.objects.filter(is_archived=False).values_list('id', flat=True))
            target_years = list(AcademicYear.objects.filter(id__in=(existing_ay_ids | active_ay_ids)).order_by('-start_date'))
            if not target_years:
                return Response(
                    {"detail": "No active academic year found to store period timings."},
                    status=status.HTTP_400_BAD_REQUEST
                )

        default_days = ['MON', 'TUE', 'WED', 'THU', 'FRI']
        if PeriodDefinition.objects.filter(day_of_week='SAT').exists():
            default_days.append('SAT')

        with transaction.atomic():
            for item in normalized_items:
                for ay in target_years:
                    ay_days = list(
                        PeriodDefinition.objects.filter(academic_year=ay).values_list('day_of_week', flat=True).distinct()
                    )
                    target_days = sorted(set(default_days) | set(ay_days), key=lambda d: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'].index(d) if d in ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] else 99)
                    for day_code in target_days:
                        PeriodDefinition.objects.update_or_create(
                            academic_year=ay,
                            day_of_week=day_code,
                            period_number=item['period_number'],
                            defaults={
                                'start_time': item['start_time'],
                                'end_time': item['end_time'],
                                'is_break': item['is_break'],
                                'name': item['name'],
                            }
                        )

        all_periods = (
            PeriodDefinition.objects.filter(academic_year__in=target_years)
            .select_related('academic_year')
            .order_by('day_of_week', 'period_number')
        )
        serializer = self.get_serializer(all_periods, many=True)
        return Response({
            "detail": "Period timings saved across all college schedules.",
            "periods": serializer.data
        }, status=status.HTTP_200_OK)


class TimetableSlotViewSet(viewsets.ModelViewSet):
    permission_classes = [IsHODOrAdminOrReadOnly]
    pagination_class = None
    filterset_fields = ['period', 'slot_type', 'academic_class', 'course_category', 'classroom']

    def get_serializer_class(self):
        if self.action in ['create', 'update', 'partial_update']:
            return TimetableSlotWriteSerializer
        return TimetableSlotReadSerializer

    def _get_teacher_ct_class_ids(self, user, teacher_profile):
        if not user or not user.is_authenticated:
            return set()
        q_filter = Q(class_teacher_mapping__faculty=user)
        if teacher_profile:
            q_filter = q_filter | Q(class_teacher=teacher_profile)
        return set(
            AcademicClass.objects.filter(q_filter, is_active=True).values_list('id', flat=True)
        )

    def _parse_optional_int_param(self, raw_val, field_name='id'):
        if raw_val is None:
            return None
        cleaned = str(raw_val).strip()
        if cleaned.upper() in {'', 'ALL', 'NULL', 'UNDEFINED', 'NONE'}:
            return None
        try:
            return int(cleaned)
        except (ValueError, TypeError):
            raise permissions.exceptions.ValidationError({
                field_name: f"Invalid {field_name} filter value '{cleaned}'."
            })

    def _apply_common_filters(self, qs):
        sem_param = self.request.query_params.get('semester') or self.request.query_params.get('semester_number')
        if sem_param is not None and str(sem_param).strip().upper() not in {'', 'ALL', 'NULL', 'UNDEFINED', 'NONE'}:
            try:
                sem_num = int(sem_param)
                sem_q = (
                    Q(course_basket_item__course_basket__semester_number=sem_num) |
                    Q(teacher_assignment__course_basket_item__course_basket__semester_number=sem_num) |
                    Q(teacher_assignment__subject__semester_number=sem_num) |
                    Q(
                        course_basket_item__isnull=True,
                        teacher_assignment__course_basket_item__isnull=True,
                        teacher_assignment__subject__semester_number__isnull=True,
                    )
                )
                # Second Language offerings configured for Semester 1/2 apply across both Year 1 semesters
                if sem_num in (1, 2):
                    sem_q |= (
                        Q(academic_class__year_number=1)
                        & (
                            Q(course_category__in=['LANGUAGE', 'SECOND LANGUAGE', 'SECOND_LANG'])
                            | Q(course_basket_item__paper_type__in=['LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE'])
                            | Q(teacher_assignment__course_basket_item__paper_type__in=['LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE'])
                        )
                    )
                qs = qs.filter(sem_q)
            except (ValueError, TypeError):
                pass

        year_param = self.request.query_params.get('year') or self.request.query_params.get('year_number')
        if year_param is not None and str(year_param).strip().upper() not in {'', 'ALL', 'NULL', 'UNDEFINED', 'NONE'}:
            try:
                qs = qs.filter(academic_class__year_number=int(year_param))
            except (ValueError, TypeError):
                pass

        ay_param = self.request.query_params.get('academic_year') or self.request.query_params.get('academic_year_id')
        if ay_param is not None and str(ay_param).strip().upper() not in {'', 'ALL', 'NULL', 'UNDEFINED', 'NONE'}:
            try:
                qs = qs.filter(academic_class__academic_year_id=int(ay_param))
            except (ValueError, TypeError):
                pass

        period_id = self._parse_optional_int_param(self.request.query_params.get('period'), 'period')
        if period_id is not None:
            qs = qs.filter(period_id=period_id)

        classroom_id = self._parse_optional_int_param(self.request.query_params.get('classroom'), 'classroom')
        if classroom_id is not None:
            qs = qs.filter(classroom_id=classroom_id)

        slot_type_param = self.request.query_params.get('slot_type')
        if slot_type_param and str(slot_type_param).strip().upper() not in {'', 'ALL', 'NULL', 'UNDEFINED', 'NONE'}:
            qs = qs.filter(slot_type=str(slot_type_param).strip().upper())

        cat_param = self.request.query_params.get('course_category')
        if cat_param and str(cat_param).strip().upper() not in {'', 'ALL', 'NULL', 'UNDEFINED', 'NONE'}:
            qs = qs.filter(course_category__iexact=str(cat_param).strip())

        day_param = self.request.query_params.get('day') or self.request.query_params.get('day_of_week')
        if day_param and str(day_param).strip().upper() not in {'', 'ALL', 'NULL', 'UNDEFINED', 'NONE'}:
            qs = qs.filter(period__day_of_week=str(day_param).strip().upper()[:3])

        return qs

    def _class_slot_scope_q(self, class_id):
        """
        Builds a Q filter matching slots directly owned by class_id as well as
        approved cross-department, English AEC, Second Language, and MDC shared slots
        linked to class_id, its department, or its registered students in the same batch/year.
        """
        target_cls = AcademicClass.objects.select_related('course').filter(id=class_id).first()
        scope_q = Q(academic_class_id=class_id)
        if target_cls:
            class_dept_id = target_cls.course.department_id if target_cls.course else None
            class_course_id = target_cls.course_id
            scope_q |= Q(teacher_assignment__academic_class_id=class_id, is_active=True)
            if class_dept_id and target_cls.academic_year_id:
                target_dept_q = Q(teacher_assignment__target_department_id=class_dept_id)
                if class_course_id:
                    target_dept_q &= (
                        Q(teacher_assignment__target_course_id=class_course_id)
                        | Q(teacher_assignment__target_course__isnull=True)
                    )
                scope_q |= Q(
                    is_active=True,
                    teacher_assignment__is_active=True,
                    teacher_assignment__academic_class__academic_year_id=target_cls.academic_year_id,
                    teacher_assignment__academic_class__year_number=target_cls.year_number,
                ) & target_dept_q
                scope_q |= Q(
                    is_active=True,
                    teacher_assignment__is_active=True,
                    teacher_assignment__academic_class__academic_year_id=target_cls.academic_year_id,
                    teacher_assignment__academic_class__year_number=target_cls.year_number,
                ) & (
                    (
                        Q(teacher_assignment__target_department__isnull=True) & (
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
                    )
                    | Q(
                        academic_class_id=class_id,
                        course_category__in=['LANGUAGE', 'SECOND LANGUAGE', 'SECOND_LANG'],
                    )
                    | Q(
                        academic_class_id=class_id,
                        course_basket_item__paper_type__in=['LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE'],
                    )
                )
            enrolled_cbi_ids = list(
                StudentSubjectEnrollment.objects.filter(
                    student_academic_enrollment__academic_class_id=class_id,
                    status__in=['REGISTERED', 'ENROLLED', 'APPROVED'],
                    course_basket_item__isnull=False,
                ).values_list('course_basket_item_id', flat=True).distinct()
            )
            if enrolled_cbi_ids:
                enrolled_target_q = Q(teacher_assignment__target_department__isnull=True)
                if class_dept_id:
                    dept_match_q = Q(teacher_assignment__target_department_id=class_dept_id)
                    if class_course_id:
                        dept_match_q &= (
                            Q(teacher_assignment__target_course_id=class_course_id)
                            | Q(teacher_assignment__target_course__isnull=True)
                        )
                    enrolled_target_q |= dept_match_q
                scope_q |= Q(
                    is_active=True,
                    teacher_assignment__is_active=True,
                    teacher_assignment__course_basket_item_id__in=enrolled_cbi_ids,
                ) & enrolled_target_q
        return scope_q

    def _deduplicate_slot_list(self, slot_rows, requested_class_id=None):
        """
        Ensures each (day, period, class) cell appears at most once, prioritizing
        direct home-class slots and Master-locked slots over stale/cross-class entries
        and consolidating multi-option Language/MDC slots cleanly.
        """
        if not slot_rows:
            return []

        deduped = {}
        for s in slot_rows:
            day_code = s.period.day_of_week if s.period else ''
            p_num = s.period.period_number if s.period else None
            key = (day_code, p_num) if requested_class_id is not None else (s.academic_class_id, day_code, p_num)

            is_direct = 1 if (requested_class_id is not None and s.academic_class_id == requested_class_id) else 0
            new_rank = (
                is_direct,
                1 if getattr(s, 'is_locked', False) else 0,
                1 if s.is_active else 0,
                s.id,
            )
            existing = deduped.get(key)
            if existing is None:
                deduped[key] = s
            else:
                old_direct = 1 if (requested_class_id is not None and existing.academic_class_id == requested_class_id) else 0
                old_rank = (
                    old_direct,
                    1 if getattr(existing, 'is_locked', False) else 0,
                    1 if existing.is_active else 0,
                    existing.id,
                )
                if new_rank > old_rank:
                    deduped[key] = s

        result = list(deduped.values())
        day_order = {'MON': 1, 'TUE': 2, 'WED': 3, 'THU': 4, 'FRI': 5, 'SAT': 6, 'SUN': 7}
        result.sort(
            key=lambda s: (
                day_order.get(str(getattr(s.period, 'day_of_week', '') or '').upper(), 9),
                getattr(s.period, 'period_number', 99) or 99,
                s.id,
            )
        )
        return result

    def _build_paper_type_map(self, slots):
        """
        Preload CourseBasketItem.paper_type lookups in a single batch query so
        TimetableSlotReadSerializer.get_paper_type triggers zero N+1 DB hits.
        """
        class_ids = set()
        course_ids = set()
        ay_ids = set()
        subject_ids = set()

        for obj in slots:
            if getattr(obj, 'course_basket_item', None) and getattr(obj.course_basket_item, 'paper_type', None):
                continue
            ta = getattr(obj, 'teacher_assignment', None)
            if not ta or not getattr(ta, 'subject_id', None):
                continue
            if getattr(ta, 'course_basket_item', None):
                continue
            subject_ids.add(ta.subject_id)
            if obj.academic_class_id:
                class_ids.add(obj.academic_class_id)
            ac = getattr(obj, 'academic_class', None)
            if ac and getattr(ac, 'course_id', None) and getattr(ac, 'academic_year_id', None):
                course_ids.add(ac.course_id)
                ay_ids.add(ac.academic_year_id)

        by_class = {}
        by_course_year = {}
        if subject_ids and (class_ids or (course_ids and ay_ids)):
            scope_q = Q()
            if class_ids:
                scope_q |= Q(course_basket__academic_class_id__in=class_ids)
            if course_ids and ay_ids:
                scope_q |= Q(
                    course_basket__academic_class__course_id__in=course_ids,
                    course_basket__academic_class__academic_year_id__in=ay_ids,
                )
            rows = (
                CourseBasketItem.objects.filter(
                    is_active=True,
                    subject_id__in=subject_ids,
                )
                .filter(scope_q)
                .values_list(
                    'course_basket__academic_class_id',
                    'course_basket__academic_class__course_id',
                    'course_basket__academic_class__academic_year_id',
                    'subject_id',
                    'paper_type',
                )
                .order_by('id')
            )
            for ac_id, cid, ay_id, sid, p_type in rows:
                if ac_id:
                    by_class.setdefault((ac_id, sid), p_type)
                if cid and ay_id:
                    by_course_year.setdefault((cid, ay_id, sid), p_type)

        return {'by_class': by_class, 'by_course_year': by_course_year}

    def list(self, request, *args, **kwargs):
        queryset = self.filter_queryset(self.get_queryset())
        raw_class_id = request.query_params.get('academic_class') or request.query_params.get('class_id')
        req_class_id = self._parse_optional_int_param(raw_class_id, 'academic_class')
        slots = self._deduplicate_slot_list(list(queryset), requested_class_id=req_class_id)

        page = self.paginate_queryset(slots)
        if page is not None:
            ctx = {**self.get_serializer_context(), 'paper_type_map': self._build_paper_type_map(page)}
            serializer = self.get_serializer(page, many=True, context=ctx)
            return self.get_paginated_response(serializer.data)

        ctx = {**self.get_serializer_context(), 'paper_type_map': self._build_paper_type_map(slots)}
        serializer = self.get_serializer(slots, many=True, context=ctx)
        return Response(serializer.data)

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return TimetableSlot.objects.none()

        qs = TimetableSlot.objects.select_related(
            'period',
            'period__academic_year',
            'classroom',
            'academic_class',
            'academic_class__academic_year',
            'academic_class__course__department',
            'teacher_assignment__teacher__user',
            'teacher_assignment__teacher__department',
            'teacher_assignment__target_department',
            'teacher_assignment__academic_class__course__department',
            'teacher_assignment__subject__course__department',
            'teacher_assignment__course_basket_item__course_basket',
            'course_basket_item__course_basket',
            'substitute_teacher__user'
        )

        raw_class_id = self.request.query_params.get('academic_class') or self.request.query_params.get('class_id')
        raw_teacher_param = self.request.query_params.get('teacher_id') or self.request.query_params.get('teacher')
        class_id = self._parse_optional_int_param(raw_class_id, 'academic_class')
        teacher_param = self._parse_optional_int_param(raw_teacher_param, 'teacher_id')
        scope_param = str(self.request.query_params.get('scope') or '').lower()
        mine = str(self.request.query_params.get('mine') or '').lower()

        qs = self._apply_common_filters(qs)

        approved_ta_q = (
            Q(teacher_assignment__is_active=True)
            & (
                Q(teacher_assignment__approval_status__in=['APPROVED', 'ACTIVE'])
                | Q(teacher_assignment__approval_status__isnull=True)
                | Q(teacher_assignment__approval_status='')
            )
        )
        active_approved_q = Q(is_active=True) & (approved_ta_q | Q(substitute_teacher__isnull=False))

        # Reject non-HOD/Admin users attempting to query HOD scope
        if scope_param == 'hod' and user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL, CustomUser.Role.HOD]:
            raise permissions.exceptions.PermissionDenied("Only HOD or Admin can access department-wide timetable view.")

        # 1. Admin & Principal
        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            qs = qs.filter(active_approved_q).filter(
                academic_class__is_active=True,
                academic_class__academic_year__is_archived=False,
            )
            if teacher_param is not None:
                qs = qs.filter(Q(teacher_assignment__teacher_id=teacher_param) | Q(substitute_teacher_id=teacher_param))
            if class_id is not None:
                qs = qs.filter(self._class_slot_scope_q(class_id))
            return qs.order_by('period__day_of_week', 'period__period_number')

        # 2. HOD & Teaching Faculty (Strict Portal-Role Isolation: subject_teacher vs class_teacher vs hod)
        if user.role in [CustomUser.Role.HOD, CustomUser.Role.TEACHER]:
            teacher_profile = getattr(user, 'teacher_profile', None)
            own_slots_filter = (
                (Q(teacher_assignment__teacher=teacher_profile, teacher_assignment__is_active=True) & approved_ta_q)
                | Q(substitute_teacher=teacher_profile)
            ) if teacher_profile else None

            # Subject Teacher Scope (Strict own active & approved assignments/substitutions only, even for HOD or CT)
            if mine == 'true' or scope_param == 'subject_teacher' or self.action == 'my_schedule':
                if not own_slots_filter:
                    return TimetableSlot.objects.none()
                qs = qs.filter(is_active=True).filter(own_slots_filter)
                if class_id is not None:
                    qs = qs.filter(academic_class_id=class_id)
                return qs.order_by('period__day_of_week', 'period__period_number')

            # Class Teacher Scope (Strict assigned CT class(es) only, including shared English/Language/elective slots)
            if scope_param == 'class_teacher':
                qs = qs.filter(active_approved_q)
                ct_class_ids = self._get_teacher_ct_class_ids(user, teacher_profile)
                if class_id is not None:
                    if class_id not in ct_class_ids:
                        raise permissions.exceptions.PermissionDenied(
                            "You do not have Class Teacher access to the requested academic class."
                        )
                    return qs.filter(self._class_slot_scope_q(class_id)).order_by(
                        'period__day_of_week', 'period__period_number'
                    )
                if not ct_class_ids:
                    return TimetableSlot.objects.none()
                combined_ct_q = Q(pk__in=[])
                for cid in ct_class_ids:
                    combined_ct_q |= self._class_slot_scope_q(cid)
                return qs.filter(combined_ct_q).order_by(
                    'period__day_of_week', 'period__period_number'
                )

            # HOD Scope (Full department timetable including pending cross-dept drafts; rejects out-of-department class queries with 403)
            if user.role == CustomUser.Role.HOD:
                managed_ids = get_hod_managed_department_ids(user, raise_exception=False)
                dept = resolve_safe_hod_department(user)
                if not managed_ids and dept:
                    managed_ids = {dept.id}
                if not managed_ids:
                    return TimetableSlot.objects.none()

                if class_id is not None:
                    target_cls = AcademicClass.objects.select_related('course').filter(id=class_id).first()
                    if target_cls and (not target_cls.course or target_cls.course.department_id not in managed_ids):
                        raise permissions.exceptions.PermissionDenied(
                            "Cannot view timetable slots for classes outside your department."
                        )
                    qs = qs.filter(self._class_slot_scope_q(class_id))
                else:
                    qs = qs.filter(academic_class__course__department_id__in=managed_ids)
                    _, _, scoped_course = resolve_hod_stream_context(user, request=self.request)
                    if scoped_course:
                        qs = qs.filter(academic_class__course=scoped_course)

                if teacher_param is not None:
                    qs = qs.filter(active_approved_q).filter(
                        Q(teacher_assignment__teacher_id=teacher_param) | Q(substitute_teacher_id=teacher_param)
                    )
                else:
                    qs = qs.filter(
                        active_approved_q | Q(is_active=False, teacher_assignment__approval_status='PENDING')
                    )
                return qs.order_by('period__day_of_week', 'period__period_number')

            # Default TEACHER fallback: strictly return only this faculty member's assigned/substitute slots.
            # Class-wide timetables require explicit scope=class_teacher (validated against CT ownership above).
            qs = qs.filter(active_approved_q)
            if not own_slots_filter:
                return TimetableSlot.objects.none()
            qs = qs.filter(own_slots_filter)
            if class_id is not None:
                qs = qs.filter(academic_class_id=class_id)
            return qs.order_by('period__day_of_week', 'period__period_number')

        # 4. Student (Strictly own enrolled class & registered electives; active & approved slots only)
        if user.role == CustomUser.Role.STUDENT:
            qs = qs.filter(active_approved_q)
            return self._get_student_schedule_queryset(user, qs).order_by('period__day_of_week', 'period__period_number')

        return TimetableSlot.objects.none()

    def _get_student_schedule_queryset(self, user, base_qs):
        active_enrs = list(
            StudentAcademicEnrollment.objects.filter(
                student__user=user,
                status__in=['ENROLLED', 'ACTIVE']
            ).select_related('academic_class__course')
        )
        enrolled_class_ids = [e.academic_class_id for e in active_enrs if e.academic_class_id]
        student_dept_ids = {
            e.academic_class.course.department_id
            for e in active_enrs
            if e.academic_class and e.academic_class.course and e.academic_class.course.department_id
        }
        student_course_ids = {
            e.academic_class.course_id
            for e in active_enrs
            if e.academic_class and e.academic_class.course_id
        }

        enrolled_regs = StudentSubjectEnrollment.objects.filter(
            student_academic_enrollment__student__user=user,
            status__in=['REGISTERED', 'ENROLLED', 'APPROVED'],
            course_basket_item__isnull=False
        ).select_related('course_basket_item__subject')
        enrolled_basket_item_ids = []
        enrolled_subject_ids = []
        for reg in enrolled_regs:
            enrolled_basket_item_ids.append(reg.course_basket_item_id)
            if reg.course_basket_item and reg.course_basket_item.subject_id:
                enrolled_subject_ids.append(reg.course_basket_item.subject_id)

        target_match_q = (
            Q(teacher_assignment__target_department__isnull=True)
            | Q(teacher_assignment__isnull=True)
            | Q(
                academic_class_id__in=enrolled_class_ids,
                course_category__in=['LANGUAGE', 'SECOND LANGUAGE', 'SECOND_LANG'],
            )
            | Q(
                academic_class_id__in=enrolled_class_ids,
                course_basket_item__paper_type__in=['LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE'],
            )
        )
        if student_dept_ids:
            dept_q = Q(teacher_assignment__target_department_id__in=student_dept_ids)
            if student_course_ids:
                dept_q &= (
                    Q(teacher_assignment__target_course_id__in=student_course_ids)
                    | Q(teacher_assignment__target_course__isnull=True)
                )
            target_match_q |= dept_q

        has_registered_second_lang = any(
            str(getattr(reg.course_basket_item, 'paper_type', '') or '').upper() in ('LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE')
            for reg in enrolled_regs
        )
        slot_selection_q = (
            Q(slot_type=TimetableSlot.SlotType.CORE, academic_class_id__in=enrolled_class_ids)
            | Q(slot_type=TimetableSlot.SlotType.BASKET_ELECTIVE, course_basket_item_id__in=enrolled_basket_item_ids)
            | Q(
                slot_type=TimetableSlot.SlotType.BASKET_ELECTIVE,
                academic_class_id__in=enrolled_class_ids,
                course_basket_item__subject_id__in=enrolled_subject_ids,
            )
        )
        if not has_registered_second_lang and enrolled_class_ids:
            slot_selection_q |= Q(
                academic_class_id__in=enrolled_class_ids,
                course_category__in=['LANGUAGE', 'SECOND LANGUAGE', 'SECOND_LANG'],
            ) | Q(
                academic_class_id__in=enrolled_class_ids,
                course_basket_item__paper_type__in=['LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE'],
            )

        return base_qs.filter(target_match_q).filter(slot_selection_q)

    def _enforce_hod_slot_department(self, user, academic_class):
        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return
        if user.role != CustomUser.Role.HOD:
            raise permissions.exceptions.PermissionDenied("Only HOD or Admin can modify timetable slots.")
        managed_ids = get_hod_managed_department_ids(user, raise_exception=False)
        dept = resolve_safe_hod_department(user)
        if not managed_ids and dept:
            managed_ids = {dept.id}
        class_dept_id = academic_class.course.department_id if (academic_class and academic_class.course) else None
        if not managed_ids or class_dept_id not in managed_ids:
            raise permissions.exceptions.PermissionDenied("Cannot modify timetable slots outside your department.")

    def _enforce_semester_ownership(self, user, semester_num, slot=None):
        """
        Semesters 1-3 are governed by the Principal Master Timetable (read-only for HODs).
        Semesters 4+ are governed by Department HODs.
        """
        if user.role == CustomUser.Role.ADMIN or user.is_superuser:
            return
        if slot and getattr(slot, 'is_locked', False) and user.role == CustomUser.Role.HOD:
            raise permissions.exceptions.PermissionDenied(
                "This slot is locked by the Principal Master Timetable."
            )
        if semester_num is not None:
            sem_int = int(semester_num)
            if user.role == CustomUser.Role.HOD and sem_int <= 3:
                raise permissions.exceptions.PermissionDenied(
                    "Semesters 1 to 3 are governed by the Principal Master Timetable and are read-only for HODs."
                )
            if user.role == CustomUser.Role.PRINCIPAL and sem_int > 3:
                raise permissions.exceptions.PermissionDenied(
                    "Principal Master Timetable covers Semesters 1 to 3. Semester 4+ timetables are managed by the Department HOD."
                )

    def _resolve_slot_semester(self, academic_class, assignment=None, course_basket_item=None, explicit_sem=None):
        if explicit_sem is not None:
            try:
                return int(explicit_sem)
            except (ValueError, TypeError):
                pass
        if course_basket_item and getattr(course_basket_item, 'course_basket_id', None):
            return getattr(course_basket_item.course_basket, 'semester_number', None)
        if assignment:
            if getattr(assignment, 'course_basket_item', None) and getattr(assignment.course_basket_item, 'course_basket_id', None):
                return getattr(assignment.course_basket_item.course_basket, 'semester_number', None)
            if getattr(assignment, 'subject', None) and getattr(assignment.subject, 'semester_number', None):
                return assignment.subject.semester_number
        return getattr(academic_class, 'active_semester', None) if academic_class else None

    def _enforce_admin_semester_enabled(self, user, academic_class, semester_num):
        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return
        from common.utils import get_admin_enabled_semesters_for_class, is_semester_enabled_by_admin
        enabled_sems = get_admin_enabled_semesters_for_class(academic_class, role_key='HOD')
        if not enabled_sems:
            raise permissions.exceptions.PermissionDenied(
                "No active semester is currently enabled by System Admin for this cohort. Timetable editing is closed."
            )
        if semester_num is not None and not is_semester_enabled_by_admin(academic_class, semester_num, role_key='HOD'):
            raise permissions.exceptions.PermissionDenied(
                f"Semester {semester_num} is currently disabled by System Admin. Timetable editing is closed."
            )

    def _archive_conflicting_slots_before_save(
        self, period, academic_class, classroom=None, exclude_slot_id=None, replace_existing=False
    ):
        """
        Archives stale disabled-semester slots occupying (period, academic_class) or (period, classroom)
        and, when replace_existing=True, archives the active slot on (period, academic_class).
        Preserves historical AttendanceSession FK links cleanly while satisfying DB UniqueConstraints.
        """
        if not period:
            return
        if getattr(period, 'day_of_week', None) and getattr(period, 'period_number', None):
            qs = TimetableSlot.objects.filter(
                period__day_of_week=period.day_of_week,
                period__period_number=period.period_number,
                is_active=True,
            )
        else:
            qs = TimetableSlot.objects.filter(period=period, is_active=True)
        qs = qs.select_related(
            'academic_class__academic_year',
            'teacher_assignment__subject',
            'teacher_assignment__course_basket_item__course_basket',
            'course_basket_item__course_basket',
        )
        if exclude_slot_id:
            qs = qs.exclude(id=exclude_slot_id)

        to_archive_ids = []
        if academic_class:
            # Also archive any stale active slots on this class whose TeacherAssignment was replaced/deactivated
            stale_ta_slot_ids = list(
                TimetableSlot.objects.filter(
                    academic_class=academic_class,
                    is_active=True,
                ).filter(
                    Q(teacher_assignment__is_active=False) | Q(teacher_assignment__approval_status='REJECTED')
                ).values_list('id', flat=True)
            )
            to_archive_ids.extend(stale_ta_slot_ids)
            for s in qs.filter(academic_class=academic_class):
                if replace_existing or TimetableConflictService.is_stale_disabled_semester_slot(s):
                    to_archive_ids.append(s.id)
        if classroom:
            for s in qs.filter(classroom=classroom):
                if TimetableConflictService.is_stale_disabled_semester_slot(s):
                    to_archive_ids.append(s.id)
        if to_archive_ids:
            TimetableSlot.objects.filter(id__in=list(set(to_archive_ids))).update(is_active=False)

    def perform_create(self, serializer):
        academic_class = serializer.validated_data.get('academic_class')
        self._enforce_hod_slot_department(self.request.user, academic_class)
        assignment = serializer.validated_data.get('teacher_assignment')
        basket_item = serializer.validated_data.get('course_basket_item')
        period = serializer.validated_data.get('period')
        classroom = serializer.validated_data.get('classroom')
        replace_existing = bool(getattr(serializer, '_replace_existing', False))

        sem_num = self._resolve_slot_semester(academic_class, assignment=assignment, course_basket_item=basket_item)
        self._enforce_semester_ownership(self.request.user, sem_num)
        self._enforce_admin_semester_enabled(self.request.user, academic_class, sem_num)
        is_pending_cross = self._validate_assignment_approval(assignment)

        extra_kwargs = {}
        if self.request.user.role == CustomUser.Role.PRINCIPAL:
            extra_kwargs['is_locked'] = True
            extra_kwargs['scheduled_by_role'] = 'PRINCIPAL'
        elif self.request.user.role == CustomUser.Role.HOD:
            extra_kwargs['is_locked'] = False
            extra_kwargs['scheduled_by_role'] = 'HOD'

        with transaction.atomic():
            if not is_pending_cross:
                self._archive_conflicting_slots_before_save(
                    period=period,
                    academic_class=academic_class,
                    classroom=classroom,
                    replace_existing=replace_existing,
                )
            if is_pending_cross:
                serializer.save(is_active=False, **extra_kwargs)
            else:
                serializer.save(**extra_kwargs)

        if is_pending_cross:
            self._notify_target_hod_for_pending_assignment(assignment, self.request.user)

    def perform_update(self, serializer):
        academic_class = serializer.validated_data.get('academic_class') or serializer.instance.academic_class
        self._enforce_hod_slot_department(self.request.user, serializer.instance.academic_class)
        self._enforce_hod_slot_department(self.request.user, academic_class)
        assignment = serializer.validated_data.get('teacher_assignment') or serializer.instance.teacher_assignment
        basket_item = serializer.validated_data.get('course_basket_item') or serializer.instance.course_basket_item
        period = serializer.validated_data.get('period') or serializer.instance.period
        classroom = serializer.validated_data.get('classroom') if 'classroom' in serializer.validated_data else serializer.instance.classroom
        replace_existing = bool(getattr(serializer, '_replace_existing', False))

        sem_num = self._resolve_slot_semester(academic_class, assignment=assignment, course_basket_item=basket_item)
        self._enforce_semester_ownership(self.request.user, sem_num, slot=serializer.instance)
        self._enforce_admin_semester_enabled(self.request.user, academic_class, sem_num)
        is_pending_cross = self._validate_assignment_approval(assignment)

        extra_kwargs = {}
        if self.request.user.role == CustomUser.Role.PRINCIPAL:
            extra_kwargs['is_locked'] = True
            extra_kwargs['scheduled_by_role'] = 'PRINCIPAL'
        elif self.request.user.role == CustomUser.Role.HOD:
            extra_kwargs['is_locked'] = False
            extra_kwargs['scheduled_by_role'] = 'HOD'

        with transaction.atomic():
            if not is_pending_cross:
                self._archive_conflicting_slots_before_save(
                    period=period,
                    academic_class=academic_class,
                    classroom=classroom,
                    exclude_slot_id=serializer.instance.pk,
                    replace_existing=replace_existing,
                )
            if is_pending_cross:
                serializer.save(is_active=False, **extra_kwargs)
            else:
                serializer.save(**extra_kwargs)

        if is_pending_cross:
            self._notify_target_hod_for_pending_assignment(assignment, self.request.user)

    def perform_destroy(self, instance):
        self._enforce_hod_slot_department(self.request.user, instance.academic_class)
        sem_num = self._resolve_slot_semester(
            instance.academic_class,
            assignment=instance.teacher_assignment,
            course_basket_item=instance.course_basket_item,
        )
        self._enforce_semester_ownership(self.request.user, sem_num, slot=instance)
        self._enforce_admin_semester_enabled(self.request.user, instance.academic_class, sem_num)
        instance.delete()

    def _is_cross_dept_assignment(self, assignment):
        if not assignment:
            return False
        class_dept_id = (
            assignment.academic_class.course.department_id
            if (assignment.academic_class and hasattr(assignment.academic_class, 'course') and assignment.academic_class.course)
            else None
        )
        teacher_dept_id = getattr(assignment.teacher, 'department_id', None) if assignment.teacher else None
        return bool(class_dept_id and teacher_dept_id and class_dept_id != teacher_dept_id)

    def _validate_assignment_approval(self, assignment):
        """
        Cross-Department Faculty Guard:
        - Returns True if cross-department assignment is still PENDING (caller saves slot as is_active=False).
        - Raises ValidationError if cross-department assignment was REJECTED.
        - Returns False for own-department or already-APPROVED assignments.
        """
        if not assignment or not self._is_cross_dept_assignment(assignment):
            return False

        if assignment.approval_status == 'REJECTED':
            teacher_name = assignment.teacher.user.get_full_name() or assignment.teacher.user.username
            home_dept = assignment.teacher.department.name if assignment.teacher.department else "Home Department"
            raise permissions.exceptions.ValidationError({
                "teacher_assignment": (
                    f"Cannot schedule {teacher_name}. This cross-department allocation was rejected by {home_dept}."
                )
            })

        return assignment.approval_status != 'APPROVED'

    def _notify_target_hod_for_pending_assignment(self, assignment, sender_user):
        try:
            from academics.models import DepartmentHODAssignment
            from notifications.models import Notification
            target_dept = assignment.teacher.department if assignment and assignment.teacher else None
            if not target_dept:
                return
            hod_ids = list(
                DepartmentHODAssignment.objects.filter(
                    department=target_dept, is_active=True
                ).values_list('hod_id', flat=True)
            )
            if not hod_ids and getattr(target_dept, 'hod_id', None):
                hod_ids = [target_dept.hod_id]
            t_name = assignment.teacher.user.get_full_name() or assignment.teacher.user.username
            sub_code = assignment.subject.code if assignment.subject else "Course"
            for hid in hod_ids:
                already = Notification.objects.filter(
                    recipient_id=hid,
                    notification_type=Notification.NotificationType.SYSTEM,
                    is_read=False,
                    title="Cross-Department Faculty Teaching Request",
                    message__icontains=str(sub_code),
                ).exists()
                if not already:
                    Notification.objects.create(
                        recipient_id=hid,
                        sender=sender_user,
                        title="Cross-Department Faculty Teaching Request",
                        message=(
                            f"Cross-department timetable/teaching request for {t_name} ({target_dept.code}) "
                            f"on {sub_code} ({assignment.academic_class}) is pending your approval."
                        ),
                        notification_type=Notification.NotificationType.SYSTEM,
                        status='PUBLISHED',
                    )
        except Exception:
            pass

    @action(detail=False, methods=['get'], url_path='class-details')
    def class_details(self, request):
        user = request.user
        teacher_profile = getattr(user, 'teacher_profile', None)
        scope_param = str(request.query_params.get('scope') or '').lower()
        raw_class_id = request.query_params.get('class_id') or request.query_params.get('academic_class')
        requested_class_id = self._parse_optional_int_param(raw_class_id, 'class_id')
        target_dept = None

        if scope_param == 'hod' and user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL, CustomUser.Role.HOD]:
            return Response(
                {"detail": "Only HOD or Admin can access department-wide class details."},
                status=status.HTTP_403_FORBIDDEN
            )

        classes_qs = AcademicClass.objects.filter(is_active=True).select_related('course__department', 'academic_year')

        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL] and scope_param not in ['subject_teacher', 'class_teacher']:
            dept_id = request.query_params.get('department')
            if dept_id:
                target_dept = Department.objects.filter(id=dept_id).first()
                classes_qs = classes_qs.filter(course__department=target_dept)
        elif user.role in [CustomUser.Role.HOD, CustomUser.Role.TEACHER]:
            target_dept = getattr(teacher_profile, 'department', None) if teacher_profile else None

            if scope_param == 'subject_teacher':
                if not teacher_profile:
                    classes_qs = AcademicClass.objects.none()
                else:
                    assigned_class_ids = set(
                        TeacherAssignment.objects.filter(
                            teacher=teacher_profile, is_active=True
                        ).filter(
                            Q(approval_status__in=['APPROVED', 'ACTIVE'])
                            | Q(approval_status__isnull=True)
                            | Q(approval_status='')
                        ).values_list('academic_class_id', flat=True)
                    ) | set(
                        TimetableSlot.objects.filter(
                            substitute_teacher=teacher_profile, is_active=True
                        ).values_list('academic_class_id', flat=True)
                    )
                    if requested_class_id:
                        try:
                            if int(requested_class_id) not in assigned_class_ids:
                                return Response(
                                    {"detail": "You are not assigned to the requested class."},
                                    status=status.HTTP_403_FORBIDDEN
                                )
                        except (ValueError, TypeError):
                            return Response({"detail": "Invalid class_id."}, status=status.HTTP_400_BAD_REQUEST)
                    classes_qs = classes_qs.filter(id__in=assigned_class_ids)
            elif scope_param == 'class_teacher':
                ct_class_ids = self._get_teacher_ct_class_ids(user, teacher_profile)
                if requested_class_id:
                    try:
                        if int(requested_class_id) not in ct_class_ids:
                            return Response(
                                {"detail": "You do not have Class Teacher access to the requested academic class."},
                                status=status.HTTP_403_FORBIDDEN
                            )
                    except (ValueError, TypeError):
                        return Response({"detail": "Invalid class_id."}, status=status.HTTP_400_BAD_REQUEST)
                classes_qs = classes_qs.filter(id__in=ct_class_ids)
            elif user.role == CustomUser.Role.HOD:
                target_dept = resolve_safe_hod_department(user)
                if not target_dept:
                    classes_qs = AcademicClass.objects.none()
                else:
                    if requested_class_id:
                        req_cls = AcademicClass.objects.select_related('course').filter(id=requested_class_id).first()
                        if req_cls and (not req_cls.course or req_cls.course.department_id != target_dept.id):
                            return Response(
                                {"detail": "Cannot inspect classes outside your department."},
                                status=status.HTTP_403_FORBIDDEN
                            )
                    classes_qs = classes_qs.filter(course__department=target_dept)
            else:
                if not teacher_profile:
                    classes_qs = AcademicClass.objects.none()
                else:
                    assigned_class_ids = set(
                        TeacherAssignment.objects.filter(
                            teacher=teacher_profile, is_active=True
                        ).filter(
                            Q(approval_status__in=['APPROVED', 'ACTIVE'])
                            | Q(approval_status__isnull=True)
                            | Q(approval_status='')
                        ).values_list('academic_class_id', flat=True)
                    ) | set(
                        TimetableSlot.objects.filter(
                            substitute_teacher=teacher_profile, is_active=True
                        ).values_list('academic_class_id', flat=True)
                    )
                    classes_qs = classes_qs.filter(id__in=assigned_class_ids)
        elif user.role == CustomUser.Role.STUDENT:
            enrolled_class_ids = StudentAcademicEnrollment.objects.filter(
                student__user=user,
                status__in=['ENROLLED', 'ACTIVE']
            ).values_list('academic_class_id', flat=True)
            classes_qs = classes_qs.filter(id__in=enrolled_class_ids)
        else:
            classes_qs = AcademicClass.objects.none()

        year_param = request.query_params.get('year') or request.query_params.get('year_number')
        if year_param and str(year_param).upper() != 'ALL':
            try:
                classes_qs = classes_qs.filter(year_number=int(year_param))
            except (ValueError, TypeError):
                pass

        classes_list_objs = list(classes_qs.order_by('year_number', 'id'))
        class_ids = [c.id for c in classes_list_objs]
        baskets = CourseBasket.objects.filter(
            academic_class_id__in=class_ids,
            is_active=True
        ).values('academic_class_id', 'semester_number')
        sem_map = {}
        for b in baskets:
            sem_map.setdefault(b['academic_class_id'], set()).add(b['semester_number'])

        requested_class_id = request.query_params.get('class_id') or request.query_params.get('academic_class')
        req_sem = request.query_params.get('semester')
        ct_class = None

        if requested_class_id:
            ct_class = next((c for c in classes_list_objs if str(c.id) == str(requested_class_id)), None)

        if not ct_class and teacher_profile and user.role in [CustomUser.Role.TEACHER, CustomUser.Role.HOD] and scope_param != 'subject_teacher':
            ct_ids = self._get_teacher_ct_class_ids(user, teacher_profile)
            ct_class = next((c for c in classes_list_objs if c.id in ct_ids), None)

        if not ct_class and classes_list_objs:
            ct_class = classes_list_objs[0]

        programmes = []
        if target_dept:
            programmes = list(Course.objects.filter(department=target_dept, is_active=True).values('id', 'name', 'code'))
        elif ct_class and ct_class.course:
            programmes = [{"id": str(ct_class.course.id), "name": ct_class.course.name, "code": ct_class.course.code}]

        all_classes = []
        years_set = set()
        for c in classes_list_objs:
            from common.utils import get_admin_enabled_semesters_for_class
            t_role = None
            if user.role == CustomUser.Role.STUDENT:
                t_role = 'STUDENT'
            elif user.role == CustomUser.Role.PARENT:
                t_role = 'PARENT'
            elif user.role == CustomUser.Role.HOD and scope_param not in ('subject_teacher',):
                t_role = 'HOD'
            elif user.role in [CustomUser.Role.TEACHER, CustomUser.Role.HOD]:
                t_role = 'SUBJECT_TEACHER' if scope_param == 'subject_teacher' else 'CLASS_TEACHER'
            sems = get_admin_enabled_semesters_for_class(c, role_key=t_role)
            if not sems:
                continue
            if sem_map.get(c.id):
                basket_sems = sem_map.get(c.id, set())
                intersected = sorted([s for s in sems if s in basket_sems])
                if intersected:
                    sems = intersected
            if c.year_number:
                years_set.add(c.year_number)
            all_classes.append({
                "id": str(c.id),
                "name": str(c),
                "course_code": c.course.code if c.course else "",
                "course_name": c.course.name if c.course else "",
                "year_number": c.year_number,
                "year_display": format_year_display(c.year_number),
                "academic_year": c.academic_year.name if c.academic_year else "",
                "active_semester": sems[0] if sems else None,
                "semesters": sems,
            })

        year_num = getattr(ct_class, 'year_number', 1) if ct_class else 1
        ct_sems = []
        if ct_class:
            from common.utils import get_admin_enabled_semesters_for_class
            ct_sems = get_admin_enabled_semesters_for_class(ct_class)
        default_sem = ct_sems[0] if ct_sems else None
        try:
            semester_val = int(req_sem) if req_sem else default_sem
        except (ValueError, TypeError):
            semester_val = default_sem
        acad_year = str(ct_class.academic_year) if (ct_class and getattr(ct_class, 'academic_year', None)) else ""

        allocated_subjects = []
        if ct_class and user.role != CustomUser.Role.STUDENT:
            class_dept_id = ct_class.course.department_id if ct_class.course else None
            ct_ids_for_user = (
                self._get_teacher_ct_class_ids(user, teacher_profile)
                if user.role in [CustomUser.Role.TEACHER, CustomUser.Role.HOD]
                else set()
            )
            restrict_to_own_teacher = (
                (scope_param == 'subject_teacher') or
                (user.role == CustomUser.Role.TEACHER and ct_class.id not in ct_ids_for_user)
            )

            assignments = TeacherAssignment.objects.filter(
                academic_class=ct_class,
                is_active=True
            ).select_related(
                'subject',
                'teacher__user',
                'teacher__department',
                'course_basket_item__course_basket'
            )

            if restrict_to_own_teacher and teacher_profile:
                assignments = assignments.filter(teacher=teacher_profile)

            if semester_val:
                assignments = assignments.filter(
                    Q(course_basket_item__course_basket__semester_number=semester_val) |
                    Q(course_basket_item__isnull=True, subject__semester_number=semester_val)
                )

            seen_subjects = set()
            for a in assignments:
                sub = a.subject
                if not sub or (sub.id, a.teacher_id) in seen_subjects:
                    continue
                seen_subjects.add((sub.id, a.teacher_id))

                t_user = a.teacher.user if (a.teacher and a.teacher.user) else None
                t_name = f"{t_user.first_name} {t_user.last_name}".strip() or t_user.username if t_user else "Faculty"
                t_dept = a.teacher.department if (a.teacher and a.teacher.department) else None
                is_cross = bool(class_dept_id and t_dept and t_dept.id != class_dept_id)

                allocated_subjects.append({
                    "assignment_id": str(a.id),
                    "subject_id": str(sub.id),
                    "subject_code": sub.code,
                    "subject_name": sub.name,
                    "teacher_id": str(a.teacher.id) if a.teacher else None,
                    "teacher_name": t_name,
                    "teacher_department": t_dept.name if t_dept else "",
                    "teacher_department_code": t_dept.code if t_dept else "",
                    "course_basket_item_id": str(a.course_basket_item_id) if a.course_basket_item_id else None,
                    "is_primary": bool(getattr(a, 'is_primary', True)),
                    "is_cross_department": is_cross,
                    "approval_status": a.approval_status or ('APPROVED' if not is_cross else 'PENDING'),
                    "is_schedulable": (not is_cross) or (a.approval_status == 'APPROVED'),
                    "credits": getattr(sub, 'credits', 4),
                    "paper_type": getattr(a.course_basket_item, 'paper_type', 'CORE') if a.course_basket_item else 'CORE'
                })

        return Response({
            "current_class": {
                "id": str(ct_class.id) if ct_class else "",
                "name": str(ct_class) if ct_class else "",
                "short_name": f"{ct_class.course.code if ct_class and ct_class.course else ''} S{semester_val}".strip(),
                "course_code": ct_class.course.code if ct_class and ct_class.course else "",
                "course_name": ct_class.course.name if ct_class and ct_class.course else "",
                "academic_year": acad_year,
                "year_number": year_num,
                "year_display": format_year_display(year_num),
                "semester": semester_val,
                "semesters": ct_sems or ([semester_val] if semester_val else [1]),
            } if ct_class else None,
            "department": {
                "id": str(target_dept.id) if target_dept else None,
                "name": target_dept.name if target_dept else "",
                "code": target_dept.code if target_dept else ""
            } if target_dept else None,
            "programmes": programmes,
            "available_years": sorted(list(years_set)),
            "available_classes": all_classes,
            "allocated_subjects": allocated_subjects
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='bulk-save')
    def bulk_save(self, request):
        user = request.user
        if user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL, CustomUser.Role.HOD]:
            return Response({"detail": "Only HOD or Admin can configure timetables."}, status=status.HTTP_403_FORBIDDEN)

        class_id = request.data.get('class_id') or request.data.get('academic_class_id')
        semester = request.data.get('semester')
        slots_data = request.data.get('slots', [])

        target_class = AcademicClass.objects.select_related('course__department').filter(id=class_id).first()
        if not target_class:
            return Response({"detail": "Target AcademicClass not found."}, status=status.HTTP_404_NOT_FOUND)

        sem_num = self._resolve_slot_semester(target_class, explicit_sem=semester)
        self._enforce_semester_ownership(user, sem_num)
        if user.role == CustomUser.Role.HOD:
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False)
            dept = resolve_safe_hod_department(user)
            if not managed_ids and dept:
                managed_ids = {dept.id}
            if not managed_ids or target_class.course.department_id not in managed_ids:
                return Response(
                    {"detail": "Cannot configure timetable for classes outside your department."},
                    status=status.HTTP_403_FORBIDDEN
                )
            self._enforce_admin_semester_enabled(user, target_class, sem_num)

        class_dept_id = target_class.course.department_id

        # Reject slots referencing rejected cross-department allocations; keep pending cross-dept slots inactive
        assignment_ids = [
            s.get('teacher_assignment') or s.get('teacher_assignment_id')
            for s in slots_data
            if s.get('teacher_assignment') or s.get('teacher_assignment_id')
        ]

        assignments_by_id = {}
        if assignment_ids:
            for ta in TeacherAssignment.objects.filter(id__in=assignment_ids).select_related(
                'teacher__user', 'teacher__department', 'subject', 'academic_class__course'
            ):
                assignments_by_id[ta.id] = ta
                is_cross = bool(ta.teacher and ta.teacher.department_id and ta.teacher.department_id != class_dept_id)
                if is_cross and ta.approval_status == 'REJECTED':
                    t_name = ta.teacher.user.get_full_name() or ta.teacher.user.username
                    t_dept = ta.teacher.department.name if ta.teacher.department else "Home Department"
                    sub_name = ta.subject.name if ta.subject else "Course"
                    return Response({
                        "detail": (
                            f"Cannot schedule slot for {t_name} on {sub_name}. "
                            f"This cross-department allocation was rejected by {t_dept}."
                        )
                    }, status=status.HTTP_400_BAD_REQUEST)

        pending_notifications = []
        with transaction.atomic():
            del_qs = TimetableSlot.objects.filter(academic_class=target_class)
            if semester:
                try:
                    sem_num = int(semester)
                    del_qs = del_qs.filter(
                        Q(course_basket_item__course_basket__semester_number=sem_num) |
                        Q(teacher_assignment__course_basket_item__course_basket__semester_number=sem_num) |
                        Q(teacher_assignment__subject__semester_number=sem_num)
                    )
                except ValueError:
                    pass
            del_qs.delete()

            new_slots = []
            seen_period_keys = set()
            for slot_item in slots_data:
                period_id = slot_item.get('period') or slot_item.get('period_id')
                assignment_id = slot_item.get('teacher_assignment') or slot_item.get('teacher_assignment_id')
                basket_item_id = slot_item.get('course_basket_item') or slot_item.get('course_basket_item_id')
                classroom_id = slot_item.get('classroom') or slot_item.get('classroom_id') or None
                course_category = slot_item.get('course_category') or 'CORE'

                if period_id and assignment_id:
                    p_obj = PeriodDefinition.objects.filter(id=period_id).first()
                    p_dedup_key = (
                        (p_obj.day_of_week, p_obj.period_number)
                        if p_obj
                        else ('ID', int(period_id))
                    )
                    if p_dedup_key in seen_period_keys:
                        continue
                    seen_period_keys.add(p_dedup_key)

                    ta_obj = assignments_by_id.get(int(assignment_id))
                    is_pending_cross = self._validate_assignment_approval(ta_obj) if ta_obj else False
                    if not is_pending_cross:
                        if p_obj:
                            TimetableSlot.objects.filter(
                                period__day_of_week=p_obj.day_of_week,
                                period__period_number=p_obj.period_number,
                                academic_class=target_class,
                                is_active=True,
                            ).update(is_active=False)
                        else:
                            TimetableSlot.objects.filter(
                                period_id=period_id,
                                academic_class=target_class,
                                is_active=True,
                            ).update(is_active=False)
                    if is_pending_cross and ta_obj:
                        pending_notifications.append(ta_obj)
                    new_slots.append(TimetableSlot(
                        academic_class=target_class,
                        period_id=period_id,
                        teacher_assignment_id=assignment_id,
                        course_basket_item_id=basket_item_id,
                        classroom_id=classroom_id,
                        course_category=course_category,
                        slot_type=slot_item.get('slot_type', TimetableSlot.SlotType.CORE),
                        is_locked=(user.role == CustomUser.Role.PRINCIPAL),
                        scheduled_by_role=('PRINCIPAL' if user.role == CustomUser.Role.PRINCIPAL else 'HOD'),
                        is_active=not is_pending_cross
                    ))

            if new_slots:
                TimetableSlot.objects.bulk_create(new_slots)

        for ta_obj in pending_notifications:
            self._notify_target_hod_for_pending_assignment(ta_obj, user)

        return Response({
            "status": "success",
            "message": f"Successfully updated {len(new_slots)} timetable slots for {str(target_class)}."
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='check-conflict')
    def check_conflict(self, request):
        if request.user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL, CustomUser.Role.HOD]:
            return Response({"detail": "Only HOD or Admin can validate scheduling conflicts."}, status=status.HTTP_403_FORBIDDEN)

        slot_id = request.data.get('id')
        instance = TimetableSlot.objects.filter(id=slot_id).first() if slot_id else None
        serializer = TimetableSlotWriteSerializer(instance=instance, data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        assignment = data.get('teacher_assignment')
        if assignment:
            try:
                self._validate_assignment_approval(assignment)
            except permissions.exceptions.ValidationError as e:
                return Response({
                    'has_conflicts': True,
                    'conflict_count': 1,
                    'conflicts': [str(e.detail.get('teacher_assignment', ['Faculty not approved'])[0])]
                }, status=status.HTTP_200_OK)

        conflicts = TimetableConflictService.check_conflicts(
            period=data.get('period'),
            teacher_assignment=assignment,
            slot_type=data.get('slot_type'),
            academic_class=data.get('academic_class'),
            course_basket_item=data.get('course_basket_item'),
            classroom=data.get('classroom'),
            exclude_slot_id=slot_id
        )

        return Response({
            'has_conflicts': len(conflicts) > 0,
            'conflict_count': len(conflicts),
            'conflicts': conflicts
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='my-schedule')
    def my_schedule(self, request):
        user = request.user
        qs = TimetableSlot.objects.select_related(
            'period',
            'period__academic_year',
            'classroom',
            'academic_class',
            'academic_class__academic_year',
            'academic_class__course__department',
            'teacher_assignment__teacher__user',
            'teacher_assignment__teacher__department',
            'teacher_assignment__target_department',
            'teacher_assignment__academic_class__course__department',
            'teacher_assignment__subject__course__department',
            'teacher_assignment__course_basket_item__course_basket',
            'course_basket_item__course_basket',
            'substitute_teacher__user'
        ).filter(is_active=True)

        qs = self._apply_common_filters(qs)

        if user.role == CustomUser.Role.TEACHER:
            teacher_profile = getattr(user, 'teacher_profile', None)
            if teacher_profile:
                qs = qs.filter(
                    (
                        Q(teacher_assignment__teacher=teacher_profile, teacher_assignment__is_active=True) &
                        (
                            Q(teacher_assignment__approval_status__in=['APPROVED', 'ACTIVE'])
                            | Q(teacher_assignment__approval_status__isnull=True)
                            | Q(teacher_assignment__approval_status='')
                        )
                    ) |
                    Q(substitute_teacher=teacher_profile)
                )
            else:
                qs = qs.none()
        elif user.role == CustomUser.Role.HOD:
            teacher_profile = getattr(user, 'teacher_profile', None)
            if teacher_profile:
                qs = qs.filter(
                    (
                        Q(teacher_assignment__teacher=teacher_profile, teacher_assignment__is_active=True) &
                        (
                            Q(teacher_assignment__approval_status__in=['APPROVED', 'ACTIVE'])
                            | Q(teacher_assignment__approval_status__isnull=True)
                            | Q(teacher_assignment__approval_status='')
                        )
                    ) |
                    Q(substitute_teacher=teacher_profile)
                )
            else:
                qs = self.get_queryset()
        elif user.role == CustomUser.Role.STUDENT:
            qs = self._get_student_schedule_queryset(user, qs)
        else:
            qs = self.get_queryset()

        slots = list(qs.order_by('period__day_of_week', 'period__period_number'))
        ctx = {**self.get_serializer_context(), 'paper_type_map': self._build_paper_type_map(slots)}
        serializer = TimetableSlotReadSerializer(slots, many=True, context=ctx)
        ay_ids = {s.period.academic_year_id for s in slots if s.period_id and getattr(s.period, 'academic_year_id', None)}
        raw_ay = request.query_params.get('academic_year') or request.query_params.get('academic_year_id')
        pd_qs = PeriodDefinition.objects.select_related('academic_year').order_by('day_of_week', 'period_number')
        if raw_ay and str(raw_ay).isdigit():
            pd_qs = pd_qs.filter(academic_year_id=int(raw_ay))
        elif ay_ids:
            pd_qs = pd_qs.filter(academic_year_id__in=ay_ids)
        else:
            pd_qs = pd_qs.filter(academic_year__is_archived=False)
        periods = PeriodDefinitionSerializer(pd_qs, many=True).data
        return Response({
            'count': len(slots),
            'schedule': serializer.data,
            'periods': periods
        }, status=status.HTTP_200_OK)

    def _get_master_category_map(self, target_class, target_sem):
        """
        Resolve deduplicated Subject Type -> TeacherAssignment options and weekly locks
        for an AcademicClass and semester under Principal Master Timetable rules.
        """
        if not target_class or target_sem is None:
            return [], {}

        class_dept_id = target_class.course.department_id if target_class.course else None
        class_course_id = target_class.course_id
        SECOND_LANG_TYPES = ['LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE']
        sem_filter_q = (
            Q(course_basket_item__course_basket__semester_number=target_sem) |
            Q(subject__semester_number=target_sem)
        )
        # Second Language courses configured for Semester 1 or Semester 2 apply across both Year 1 semesters
        shared_sem_filter_q = sem_filter_q
        if int(target_sem) in (1, 2):
            shared_sem_filter_q = sem_filter_q | (
                Q(course_basket_item__paper_type__in=SECOND_LANG_TYPES)
                & (
                    Q(course_basket_item__course_basket__semester_number__in=[1, 2])
                    | Q(subject__semester_number__in=[1, 2])
                )
            )
        approved_status_q = (
            Q(approval_status__in=['APPROVED', 'ACTIVE'])
            | Q(approval_status__isnull=True)
            | Q(approval_status='')
        )

        basket_items_qs = CourseBasketItem.objects.filter(
            course_basket__academic_class=target_class,
            course_basket__semester_number=target_sem,
            course_basket__is_active=True,
        )
        active_basket_subject_ids = set(
            basket_items_qs.filter(is_active=True).values_list('subject_id', flat=True)
        )
        inactive_basket_subject_ids = (
            set(basket_items_qs.filter(is_active=False).values_list('subject_id', flat=True))
            - active_basket_subject_ids
        )

        direct_tas = TeacherAssignment.objects.filter(
            academic_class=target_class,
            is_active=True,
        ).filter(approved_status_q).filter(sem_filter_q).exclude(
            course_basket_item__is_active=False
        ).select_related(
            'subject', 'teacher__user', 'teacher__department', 'course_basket_item__course_basket', 'target_department'
        )

        if active_basket_subject_ids:
            direct_tas = direct_tas.exclude(
                Q(course_basket_item__isnull=True) & ~Q(subject_id__in=active_basket_subject_ids)
            )
        elif inactive_basket_subject_ids:
            direct_tas = direct_tas.exclude(
                Q(course_basket_item__isnull=True) & Q(subject_id__in=inactive_basket_subject_ids)
            )

        shared_tas = TeacherAssignment.objects.none()
        if class_dept_id and target_class.academic_year_id:
            enrolled_cbi_ids = list(
                StudentSubjectEnrollment.objects.filter(
                    student_academic_enrollment__academic_class=target_class,
                    status__in=['REGISTERED', 'ENROLLED', 'APPROVED'],
                    course_basket_item__isnull=False,
                ).values_list('course_basket_item_id', flat=True).distinct()
            )
            target_dept_q = Q(target_department_id=class_dept_id)
            if class_course_id:
                target_dept_q &= (Q(target_course_id=class_course_id) | Q(target_course__isnull=True))
            enrolled_scope_q = Q(pk__in=[])
            if enrolled_cbi_ids:
                enrolled_scope_q = Q(course_basket_item_id__in=enrolled_cbi_ids) & (
                    target_dept_q | Q(target_department__isnull=True)
                )
            second_lang_q = Q(pk__in=[])
            if int(target_sem) in (1, 2):
                second_lang_q = Q(course_basket_item__paper_type__in=SECOND_LANG_TYPES)
            shared_tas = TeacherAssignment.objects.filter(
                academic_class__academic_year_id=target_class.academic_year_id,
                academic_class__year_number=target_class.year_number,
                is_active=True,
            ).filter(approved_status_q).filter(shared_sem_filter_q).filter(
                target_dept_q
                | Q(
                    target_department__isnull=True,
                    is_sharing=True,
                    course_basket_item__is_common_subject=True,
                )
                | Q(
                    target_department__isnull=True,
                    teacher__department__is_language_department=True,
                    course_basket_item__paper_type__in=['LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE', 'AEC', 'MDC'],
                )
                | Q(
                    target_department__isnull=True,
                    academic_class__course__department__is_language_department=True,
                    course_basket_item__paper_type__in=['LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE', 'AEC', 'MDC'],
                )
                | second_lang_q
                | enrolled_scope_q
            ).exclude(
                course_basket_item__is_active=False
            ).select_related(
                'subject',
                'teacher__user',
                'teacher__department',
                'academic_class__course__department',
                'course_basket_item__course_basket',
                'target_department',
                'target_course',
            )

        # Reconcile stale/replaced slots or slots bound to another cohort's target_department
        mismatched_target_q = Q(pk__in=[])
        if class_dept_id:
            mismatched_target_q = (
                Q(academic_class=target_class, teacher_assignment__target_department__isnull=False)
                & ~Q(teacher_assignment__target_department_id=class_dept_id)
                & ~Q(course_category__in=['LANGUAGE', 'SECOND LANGUAGE', 'SECOND_LANG'])
                & ~Q(teacher_assignment__course_basket_item__paper_type__in=SECOND_LANG_TYPES)
            )
            if class_course_id:
                mismatched_target_q |= (
                    Q(academic_class=target_class, teacher_assignment__target_course__isnull=False)
                    & ~Q(teacher_assignment__target_course_id=class_course_id)
                    & ~Q(course_category__in=['LANGUAGE', 'SECOND LANGUAGE', 'SECOND_LANG'])
                    & ~Q(teacher_assignment__course_basket_item__paper_type__in=SECOND_LANG_TYPES)
                )

        stale_slots = list(
            TimetableSlot.objects.filter(
                self._class_slot_scope_q(target_class.id),
                is_active=True,
            )
            .filter(
                Q(teacher_assignment__is_active=False)
                | Q(teacher_assignment__approval_status='REJECTED')
                | mismatched_target_q
            )
            .select_related('period', 'teacher_assignment')
        )
        if stale_slots:
            active_by_subject = {}
            for cand_ta in list(direct_tas) + list(shared_tas):
                if cand_ta.subject_id:
                    active_by_subject.setdefault(
                        (cand_ta.subject_id, getattr(cand_ta, 'target_department_id', None), getattr(cand_ta, 'target_course_id', None)), []
                    ).append(cand_ta)
                    active_by_subject.setdefault(
                        (cand_ta.subject_id, getattr(cand_ta, 'target_department_id', None)), []
                    ).append(cand_ta)
            for stale_sl in stale_slots:
                old_ta = stale_sl.teacher_assignment
                repl_list = (
                    active_by_subject.get((old_ta.subject_id, class_dept_id, class_course_id))
                    or active_by_subject.get((old_ta.subject_id, class_dept_id))
                    or active_by_subject.get((old_ta.subject_id, None))
                    or []
                ) if old_ta else []
                repl_ta = repl_list[0] if len(repl_list) == 1 else None
                reassigned = False
                if repl_ta and stale_sl.period_id:
                    has_clash = TimetableSlot.objects.filter(
                        period__day_of_week=stale_sl.period.day_of_week,
                        period__period_number=stale_sl.period.period_number,
                        teacher_assignment__teacher_id=repl_ta.teacher_id,
                        teacher_assignment__is_active=True,
                        is_active=True,
                    ).exclude(pk=stale_sl.pk).exists()
                    if not has_clash:
                        stale_sl.teacher_assignment = repl_ta
                        stale_sl.save(update_fields=['teacher_assignment', 'updated_at'])
                        reassigned = True
                if not reassigned:
                    stale_sl.is_active = False
                    stale_sl.save(update_fields=['is_active', 'updated_at'])

        locked_sem_q = (
            Q(course_basket_item__course_basket__semester_number=target_sem) |
            Q(teacher_assignment__course_basket_item__course_basket__semester_number=target_sem) |
            Q(teacher_assignment__subject__semester_number=target_sem)
        )
        if int(target_sem) in (1, 2):
            locked_sem_q |= (
                Q(course_category__in=['LANGUAGE', 'SECOND LANGUAGE', 'SECOND_LANG'])
                | Q(course_basket_item__paper_type__in=SECOND_LANG_TYPES)
                | Q(teacher_assignment__course_basket_item__paper_type__in=SECOND_LANG_TYPES)
            )
        existing_locked = list(
            TimetableSlot.objects.filter(
                self._class_slot_scope_q(target_class.id),
                is_active=True,
                is_locked=True,
                teacher_assignment__is_active=True,
            ).filter(
                Q(teacher_assignment__approval_status__in=['APPROVED', 'ACTIVE'])
                | Q(teacher_assignment__approval_status__isnull=True)
                | Q(teacher_assignment__approval_status='')
            ).filter(locked_sem_q).select_related('teacher_assignment__teacher__user', 'teacher_assignment__subject')
        )
        scheduled_ta_ids = {ls.teacher_assignment_id for ls in existing_locked if ls.teacher_assignment_id}

        def _ta_sem_num(ta):
            if getattr(ta, 'course_basket_item', None) and getattr(ta.course_basket_item, 'course_basket_id', None):
                return getattr(ta.course_basket_item.course_basket, 'semester_number', None)
            return getattr(getattr(ta, 'subject', None), 'semester_number', None)

        ordered_tas = sorted(
            list(direct_tas) + list(shared_tas),
            key=lambda ta: (
                0 if ta.id in scheduled_ta_ids else 1,
                0 if _ta_sem_num(ta) == int(target_sem) else 1,
                0 if (class_course_id and getattr(ta, 'target_course_id', None) == class_course_id) else 1,
                0 if (class_dept_id and getattr(ta, 'target_department_id', None) == class_dept_id) else 1,
                0 if getattr(ta, 'target_department_id', None) is None else 1,
                0 if ta.academic_class_id == target_class.id else 1,
                0 if ta.course_basket_item_id else 1,
                ta.id,
            ),
        )

        category_entries = []
        seen_categories = set()
        for a in ordered_tas:
            if not a.subject:
                continue
            t_dept = a.teacher.department if (a.teacher and a.teacher.department) else None
            cls_dept = a.academic_class.course.department if (a.academic_class and a.academic_class.course) else None
            is_language_shared = bool(
                (t_dept and getattr(t_dept, 'is_language_department', False))
                or (cls_dept and getattr(cls_dept, 'is_language_department', False))
            ) and a.academic_class_id != target_class.id
            is_shared_mapped = bool(getattr(a, 'target_department_id', None) or getattr(a, 'is_sharing', False) or is_language_shared)
            resolved_paper_type = resolve_assignment_paper_type(a, target_class, target_sem)
            category_display = resolve_subject_category_display(
                resolved_paper_type,
                teacher_dept=t_dept or cls_dept,
                class_dept=cls_dept,
                subject_code=a.subject.code,
            )
            if category_display in seen_categories:
                continue
            seen_categories.add(category_display)
            category_entries.append({
                "assignment": a,
                "id": str(a.id),
                "assignment_id": str(a.id),
                "assignment_class_id": str(target_class.id),
                "subject_id": str(a.subject_id),
                "course_basket_item_id": str(a.course_basket_item_id) if a.course_basket_item_id else None,
                "paper_type": resolved_paper_type,
                "subject_category_display": category_display,
                "is_sharing": is_shared_mapped,
                "is_schedulable": True,
            })

        locked_subject_teachers = {}
        for ls in existing_locked:
            ta = ls.teacher_assignment
            if not ta or not ta.subject_id:
                continue
            lock_key = (
                f"{ta.subject_id}__{ta.target_department_id}"
                if getattr(ta, 'target_department_id', None)
                else str(ta.subject_id)
            )
            if lock_key not in locked_subject_teachers:
                locked_subject_teachers[lock_key] = {
                    "assignment_id": str(ta.id),
                }

        return category_entries, locked_subject_teachers

    @action(detail=False, methods=['post'], url_path='master-bulk-assign')
    def master_bulk_assign(self, request):
        """
        POST /api/v1/timetable/slots/master-bulk-assign/
        Allows Principal or System Admin to assign a Subject Type across multiple classes/departments
        for a given day, period number, and Semester (1-3) in PostgreSQL.
        """
        user = request.user
        if user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return Response(
                {"detail": "Only Principal or System Admin can perform bulk Master Timetable assignment."},
                status=status.HTTP_403_FORBIDDEN
            )

        raw_class_ids = request.data.get('academic_class_ids') or []
        raw_dept_ids = request.data.get('department_ids') or []
        raw_sem = request.data.get('semester')
        day_of_week = str(request.data.get('day_of_week') or '').strip().upper()
        raw_period_num = request.data.get('period_number')
        raw_category = str(request.data.get('subject_category') or '').strip()
        replace_existing = bool(request.data.get('replace_existing', False))
        raw_classroom_id = request.data.get('classroom')

        try:
            sem_int = int(raw_sem)
        except (TypeError, ValueError):
            return Response({"detail": "Valid semester number is required."}, status=status.HTTP_400_BAD_REQUEST)

        if sem_int < 1 or sem_int > 3:
            return Response(
                {"detail": "Principal Master Timetable bulk assignment is scoped to Semesters 1 to 3."},
                status=status.HTTP_400_BAD_REQUEST
            )

        if day_of_week not in ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']:
            return Response({"detail": "Valid day_of_week (MON-SAT) is required."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            period_num = int(raw_period_num)
        except (TypeError, ValueError):
            return Response({"detail": "Valid period_number is required."}, status=status.HTTP_400_BAD_REQUEST)

        if not raw_category:
            return Response({"detail": "subject_category is required."}, status=status.HTTP_400_BAD_REQUEST)

        canonical_category = resolve_subject_category_display(raw_category)

        classroom = None
        if raw_classroom_id:
            classroom = Classroom.objects.filter(id=raw_classroom_id, is_active=True).first()
            if not classroom:
                return Response({"detail": "Selected classroom not found."}, status=status.HTTP_404_NOT_FOUND)

        target_classes_qs = AcademicClass.objects.filter(
            is_active=True,
            academic_year__is_archived=False,
        ).select_related('course__department', 'academic_year').order_by(
            'course__department__name', 'year_number', 'id'
        )
        if raw_class_ids:
            try:
                parsed_class_ids = [int(cid) for cid in raw_class_ids]
            except (TypeError, ValueError):
                return Response({"detail": "academic_class_ids must be valid numeric IDs."}, status=status.HTTP_400_BAD_REQUEST)
            target_classes_qs = target_classes_qs.filter(id__in=parsed_class_ids)
        elif raw_dept_ids:
            try:
                parsed_dept_ids = [int(did) for did in raw_dept_ids]
            except (TypeError, ValueError):
                return Response({"detail": "department_ids must be valid numeric IDs."}, status=status.HTTP_400_BAD_REQUEST)
            target_classes_qs = target_classes_qs.filter(course__department_id__in=parsed_dept_ids)
        else:
            return Response(
                {"detail": "Select at least one department or class to assign."},
                status=status.HTTP_400_BAD_REQUEST
            )

        target_classes = list(target_classes_qs)
        if not target_classes:
            return Response({"detail": "No active classes matched the selection."}, status=status.HTTP_400_BAD_REQUEST)

        reference_period = PeriodDefinition.objects.filter(
            day_of_week=day_of_week,
            period_number=period_num,
        ).order_by('-academic_year__is_current', 'id').first()
        if not reference_period:
            return Response(
                {"detail": f"Period {period_num} on {day_of_week} is not configured in Period Timings."},
                status=status.HTTP_400_BAD_REQUEST
            )
        if reference_period.is_break:
            return Response(
                {"detail": f"Period {period_num} ({reference_period.name or 'Break'}) is marked as a break and cannot host classes."},
                status=status.HTTP_400_BAD_REQUEST
            )

        from common.utils import get_admin_enabled_semesters_for_class

        scheduled = []
        skipped = []

        role_scope = 'PRINCIPAL' if user.role == CustomUser.Role.PRINCIPAL else None

        with transaction.atomic():
            for cls in target_classes:
                enabled_sems = [int(s) for s in get_admin_enabled_semesters_for_class(cls, role_key=role_scope)]
                if sem_int not in enabled_sems:
                    skipped.append({
                        "academic_class_id": str(cls.id),
                        "academic_class_name": str(cls),
                        "reason": f"Semester {sem_int} is not currently enabled for this batch."
                    })
                    continue

                category_entries, _ = self._get_master_category_map(cls, sem_int)
                matched_entry = next(
                    (
                        item for item in category_entries
                        if item['subject_category_display'].upper() == canonical_category.upper()
                        or item['paper_type'].upper() == raw_category.upper()
                    ),
                    None
                )
                if not matched_entry:
                    skipped.append({
                        "academic_class_id": str(cls.id),
                        "academic_class_name": str(cls),
                        "reason": f"No approved assignment found for {canonical_category} in Semester {sem_int}."
                    })
                    continue

                assignment = matched_entry['assignment']
                cbi = assignment.course_basket_item
                slot_type = (
                    TimetableSlot.SlotType.BASKET_ELECTIVE
                    if cbi is not None
                    else TimetableSlot.SlotType.CORE
                )

                period_obj = PeriodDefinition.objects.filter(
                    academic_year=cls.academic_year,
                    day_of_week=day_of_week,
                    period_number=period_num,
                ).first()
                if not period_obj and cls.academic_year:
                    period_obj = PeriodDefinition.objects.create(
                        academic_year=cls.academic_year,
                        day_of_week=day_of_week,
                        period_number=period_num,
                        start_time=reference_period.start_time,
                        end_time=reference_period.end_time,
                        is_break=reference_period.is_break,
                        name=reference_period.name,
                    )
                if not period_obj:
                    skipped.append({
                        "academic_class_id": str(cls.id),
                        "academic_class_name": str(cls),
                        "reason": f"No Period {period_num} definition available for batch academic year."
                    })
                    continue

                with transaction.atomic():
                    conflicts = TimetableConflictService.check_conflicts(
                        period=period_obj,
                        teacher_assignment=assignment,
                        slot_type=slot_type,
                        academic_class=cls,
                        course_basket_item=cbi,
                        classroom=classroom,
                        replace_existing=replace_existing,
                    )
                    if conflicts:
                        skipped.append({
                            "academic_class_id": str(cls.id),
                            "academic_class_name": str(cls),
                            "reason": conflicts[0].get('message') or 'Schedule conflict detected.'
                        })
                        continue

                    self._archive_conflicting_slots_before_save(
                        period=period_obj,
                        academic_class=cls,
                        classroom=classroom,
                        replace_existing=replace_existing,
                    )
                    slot = TimetableSlot.objects.create(
                        period=period_obj,
                        slot_type=slot_type,
                        academic_class=cls,
                        teacher_assignment=assignment,
                        course_basket_item=cbi,
                        course_category=matched_entry['subject_category_display'],
                        classroom=classroom,
                        is_locked=True,
                        scheduled_by_role='PRINCIPAL',
                        is_active=True,
                    )
                    scheduled.append({
                        "slot_id": str(slot.id),
                        "academic_class_id": str(cls.id),
                        "academic_class_name": str(cls),
                        "subject_category": matched_entry['subject_category_display'],
                    })

        status_code = status.HTTP_200_OK if scheduled else status.HTTP_400_BAD_REQUEST
        return Response({
            "detail": (
                f"Assigned {canonical_category} across {len(scheduled)} class(es)."
                + (f" Skipped {len(skipped)} class(es)." if skipped else "")
            ),
            "scheduled_count": len(scheduled),
            "skipped_count": len(skipped),
            "scheduled": scheduled,
            "skipped": skipped,
        }, status=status_code)

    @action(detail=False, methods=['get'], url_path='master-config')
    def master_config(self, request):
        """
        GET /api/v1/timetable/slots/master-config/
        Principal / Admin Master Timetable configuration for Semesters 1-3 across
        all college departments, surfacing approved shared English & Language faculty
        and existing weekly faculty locks.
        """
        user = request.user
        if user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return Response(
                {"detail": "Only Principal or System Admin can access Master Timetable configuration."},
                status=status.HTTP_403_FORBIDDEN
            )

        from academics.views.utils import sync_language_departments_with_admin_semesters
        from common.utils import get_admin_enabled_semesters_for_class, is_semester_enabled_by_admin

        sync_language_departments_with_admin_semesters()

        basket_classes = AcademicClass.objects.filter(
            is_active=True,
            academic_year__is_archived=False,
        ).select_related('course__department', 'academic_year', 'class_teacher__user').order_by(
            'course__department__name', 'course__code', 'year_number', '-academic_year__start_date'
        )

        classes_list = []
        departments_map = {}
        years_map = {}

        role_scope = 'PRINCIPAL' if user.role == CustomUser.Role.PRINCIPAL else None

        for c in basket_classes:
            sems_all = sorted([int(s) for s in get_admin_enabled_semesters_for_class(c, role_key=role_scope)])
            if not sems_all:
                continue

            dept_obj = c.course.department if c.course else None
            if dept_obj and dept_obj.id not in departments_map:
                departments_map[dept_obj.id] = {
                    "id": str(dept_obj.id),
                    "name": dept_obj.name,
                    "code": dept_obj.code,
                    "is_language_department": bool(dept_obj.is_language_department),
                }

            ay = c.academic_year
            if ay and str(ay.id) not in years_map:
                years_map[str(ay.id)] = {
                    "id": str(ay.id),
                    "name": ay.name,
                    "is_current": getattr(ay, 'is_current', False),
                }

            classes_list.append({
                "id": str(c.id),
                "name": str(c),
                "department_id": str(dept_obj.id) if dept_obj else None,
                "department_name": dept_obj.name if dept_obj else "",
                "department_code": dept_obj.code if dept_obj else "",
                "course_id": str(c.course_id) if c.course_id else None,
                "course_code": c.course.code if c.course else "",
                "course_name": c.course.name if c.course else "",
                "year_number": c.year_number,
                "year_display": format_year_display(c.year_number),
                "academic_year_id": str(c.academic_year_id) if c.academic_year_id else None,
                "academic_year_name": str(c.academic_year.name) if c.academic_year else "",
                "semesters": sems_all,
                "editable_semesters": [s for s in sems_all if s <= 3],
                "active_semester": sems_all[0],
                "is_semester_enabled": True,
            })

        raw_class_id = request.query_params.get('class_id') or request.query_params.get('academic_class')
        req_class_id = self._parse_optional_int_param(raw_class_id, 'academic_class')
        req_sem = request.query_params.get('semester')

        selected_class = basket_classes.filter(id=req_class_id).first() if req_class_id else None
        if not selected_class and classes_list:
            selected_class = basket_classes.filter(id=int(classes_list[0]['id'])).first()

        selected_class_sems = (
            sorted([int(s) for s in get_admin_enabled_semesters_for_class(selected_class, role_key=role_scope)])
            if selected_class else []
        )

        selected_sem = None
        if selected_class_sems:
            if req_sem and str(req_sem).isdigit() and int(req_sem) in selected_class_sems:
                selected_sem = int(req_sem)
            else:
                selected_sem = selected_class_sems[0]

        allocated_subjects = []
        locked_subject_teachers = {}
        if selected_class and selected_sem:
            raw_entries, locked_subject_teachers = self._get_master_category_map(selected_class, selected_sem)
            allocated_subjects = [
                {k: v for k, v in entry.items() if k != 'assignment'}
                for entry in raw_entries
            ]

        classrooms = ClassroomSerializer(
            Classroom.objects.filter(is_active=True).order_by('room_number'),
            many=True
        ).data

        return Response({
            "departments": sorted(departments_map.values(), key=lambda d: d['name']),
            "academic_years": list(years_map.values()),
            "cohorts": classes_list,
            "classrooms": classrooms,
            "semesters": selected_class_sems,
            "selected_semester": selected_sem,
            "selected_class": {
                "id": str(selected_class.id) if selected_class else "",
                "name": str(selected_class) if selected_class else "",
                "year_number": selected_class.year_number if selected_class else 1,
                "semester": selected_sem,
                "semesters": selected_class_sems,
            },
            "allocated_subjects": allocated_subjects,
            "locked_subject_teachers": locked_subject_teachers,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='hod-config')
    def hod_config(self, request):
        user = request.user
        if user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL, CustomUser.Role.HOD]:
            return Response({"detail": "Only HOD or Admin can access timetable configuration."}, status=status.HTTP_403_FORBIDDEN)

        managed_depts, _, scoped_course = resolve_hod_stream_context(user, request=request)
        dept = managed_depts[0] if managed_depts else resolve_safe_hod_department(user)
        target_depts = managed_depts if managed_depts else ([dept] if dept else [])
        if not dept:
            return Response({"detail": "HOD Department not assigned."}, status=status.HTTP_403_FORBIDDEN)

        # Programmes in this department scope
        programmes_qs = Course.objects.filter(department__in=target_depts, is_active=True).order_by('id')
        programmes = [
            {"id": str(c.id), "name": c.name, "code": c.code}
            for c in programmes_qs
        ]

        # Cohorts (Only Active Academic Classes in non-archived AcademicYears with Admin-enabled semesters for HOD)
        basket_classes = AcademicClass.objects.filter(
            course__department__in=target_depts,
            is_active=True,
            academic_year__is_archived=False,
        )
        if scoped_course:
            basket_classes = basket_classes.filter(course=scoped_course)
        basket_classes = basket_classes.select_related('course', 'academic_year', 'class_teacher__user').order_by('-year_number', 'id')

        from common.utils import (
            classify_language_department,
            get_admin_enabled_semesters_for_class,
            is_semester_enabled_by_admin,
        )
        is_second_lang_hod = bool(
            target_depts and all(classify_language_department(d).get('is_second_language_department') for d in target_depts)
        )

        classes_list = []
        years_map = {}
        available_years_set = set()
        preferred_default_class = None
        for c in basket_classes:
            sems = get_admin_enabled_semesters_for_class(c, role_key='HOD')
            if is_second_lang_hod:
                # Other Language HODs teach Semesters 1-3 (Second Language & Sem 3 MDC) only.
                sems = [s for s in sems if int(s) <= 3]
            if not sems:
                continue

            ct_name = ""
            if c.class_teacher and c.class_teacher.user:
                ct_name = c.class_teacher.user.get_full_name() or c.class_teacher.user.username

            if c.year_number:
                available_years_set.add(c.year_number)

            ay = c.academic_year
            if ay and str(ay.id) not in years_map:
                years_map[str(ay.id)] = {
                    "id": str(ay.id),
                    "name": ay.name,
                    "is_current": getattr(ay, 'is_current', False),
                }

            if preferred_default_class is None:
                preferred_default_class = c

            classes_list.append({
                "id": str(c.id),
                "name": str(c),
                "course_id": str(c.course_id) if c.course_id else None,
                "course_code": c.course.code if c.course else "",
                "course_name": c.course.name if c.course else "",
                "year_number": c.year_number,
                "year_display": format_year_display(c.year_number),
                "academic_year_id": str(c.academic_year_id) if c.academic_year_id else None,
                "academic_year_name": str(c.academic_year.name) if c.academic_year else "",
                "class_teacher_name": ct_name,
                "active_semester": sems[0],
                "semesters": sems,
                "is_semester_enabled": True,
            })

        academic_years = list(years_map.values())

        raw_class_id = request.query_params.get('class_id') or request.query_params.get('academic_class')
        req_class_id = self._parse_optional_int_param(raw_class_id, 'academic_class')
        req_sem = request.query_params.get('semester')

        selected_class = None
        if req_class_id is not None:
            selected_class = basket_classes.filter(id=req_class_id).first()
            if not selected_class:
                other_cls = AcademicClass.objects.filter(id=req_class_id).first()
                if other_cls and other_cls.course and other_cls.course.department_id != dept.id:
                    return Response(
                        {"detail": "Cannot inspect timetable configuration for classes outside your department."},
                        status=status.HTTP_403_FORBIDDEN
                    )
        if not selected_class:
            selected_class = preferred_default_class

        selected_class_sems = (
            get_admin_enabled_semesters_for_class(selected_class, role_key='HOD')
            if selected_class else []
        )
        if is_second_lang_hod:
            selected_class_sems = [s for s in selected_class_sems if int(s) <= 3]

        selected_sem = None
        if selected_class:
            if req_sem is not None and str(req_sem).strip().upper() not in {'', 'ALL', 'NULL', 'UNDEFINED', 'NONE'}:
                try:
                    selected_sem = int(req_sem)
                except ValueError:
                    selected_sem = selected_class_sems[0] if selected_class_sems else None
            elif selected_class_sems:
                selected_sem = selected_class_sems[0]

        is_sem_enabled = bool(
            selected_class
            and selected_sem is not None
            and is_semester_enabled_by_admin(selected_class, selected_sem, role_key='HOD')
            and (not is_second_lang_hod or int(selected_sem) <= 3)
        )
        if selected_class and getattr(selected_class, 'academic_year', None):
            from academics.views.utils import ensure_default_periods_for_academic_year
            ensure_default_periods_for_academic_year(selected_class.academic_year)

        disabled_reason = ""
        if not is_sem_enabled:
            if selected_class and selected_sem:
                disabled_reason = f"Semester {selected_sem} is currently disabled by System Admin."
            elif selected_class:
                disabled_reason = "No semester is currently enabled by System Admin for this cohort."
            else:
                disabled_reason = "No active year or semester is currently enabled by System Admin for your department. Ask Admin to enable Semester 4+ under Semester & Batch Management."

        # Allocated faculty-subject mappings for selected batch and semester (only when enabled by Admin)
        allocated_subjects = []
        if selected_class and selected_sem and is_sem_enabled:
            class_dept_id = selected_class.course.department_id if selected_class.course else None

            basket_items_qs = CourseBasketItem.objects.filter(
                course_basket__academic_class=selected_class,
                course_basket__semester_number=selected_sem,
                course_basket__is_active=True,
            )
            active_basket_subject_ids = set(
                basket_items_qs.filter(is_active=True).values_list('subject_id', flat=True)
            )
            inactive_basket_subject_ids = (
                set(basket_items_qs.filter(is_active=False).values_list('subject_id', flat=True))
                - active_basket_subject_ids
            )

            base_ta_qs = TeacherAssignment.objects.filter(
                Q(is_active=True) | Q(approval_status='PENDING')
            ).exclude(
                approval_status='REJECTED'
            ).filter(
                Q(course_basket_item__course_basket__semester_number=selected_sem) |
                Q(subject__semester_number=selected_sem)
            ).exclude(
                course_basket_item__is_active=False
            ).select_related(
                'subject',
                'teacher__user',
                'teacher__department',
                'course_basket_item__course_basket',
                'academic_class',
                'target_department',
            )

            assignments = list(base_ta_qs.filter(academic_class=selected_class))
            if active_basket_subject_ids:
                assignments = [
                    a for a in assignments
                    if a.course_basket_item_id or a.subject_id in active_basket_subject_ids
                ]
            elif inactive_basket_subject_ids:
                assignments = [
                    a for a in assignments
                    if a.course_basket_item_id or a.subject_id not in inactive_basket_subject_ids
                ]

            if not assignments and selected_class.course_id and selected_class.academic_year_id:
                # Fallback to sibling cohort class in the same programme & admission batch when Admin enabled the semester across batch years
                assignments = list(
                    base_ta_qs.filter(
                        academic_class__course_id=selected_class.course_id,
                        academic_class__academic_year_id=selected_class.academic_year_id,
                    ).order_by('-academic_class__year_number', 'id')
                )
            if class_dept_id and selected_class.academic_year_id:
                shared_incoming_qs = base_ta_qs.filter(
                    target_department_id=class_dept_id,
                    academic_class__academic_year_id=selected_class.academic_year_id,
                    is_active=True,
                    approval_status__in=['APPROVED', 'ACTIVE'],
                )
                if selected_class.course_id:
                    shared_incoming_qs = shared_incoming_qs.filter(
                        Q(target_course_id=selected_class.course_id) | Q(target_course__isnull=True)
                    )
                shared_incoming = list(shared_incoming_qs)
                assignments.extend(shared_incoming)

            seen = set()
            for a in sorted(assignments, key=lambda x: (0 if x.course_basket_item_id else 1, x.id)):
                sub = a.subject
                if not sub or (sub.id, a.teacher_id, a.target_department_id) in seen:
                    continue
                seen.add((sub.id, a.teacher_id, a.target_department_id))
                tu = a.teacher.user if (a.teacher and a.teacher.user) else None
                t_name = f"{tu.first_name} {tu.last_name}".strip() or tu.username if tu else "Faculty Assigned"
                t_dept = a.teacher.department if (a.teacher and a.teacher.department) else None

                is_cross = bool(class_dept_id and t_dept and t_dept.id != class_dept_id)
                is_approved = (not is_cross) or (a.approval_status == 'APPROVED')
                resolved_paper_type = resolve_assignment_paper_type(a, selected_class, selected_sem)

                allocated_subjects.append({
                    "id": str(a.id),
                    "assignment_id": str(a.id),
                    "assignment_class_id": str(selected_class.id),
                    "subject_id": str(sub.id),
                    "subject_code": sub.code,
                    "subject_name": sub.name,
                    "teacher_name": t_name,
                    "teacher_id": str(a.teacher.id) if a.teacher else None,
                    "teacher_department": t_dept.name if t_dept else "",
                    "teacher_department_code": t_dept.code if t_dept else "",
                    "course_basket_item_id": str(a.course_basket_item_id) if a.course_basket_item_id else None,
                    "paper_type": resolved_paper_type,
                    "is_primary": bool(getattr(a, 'is_primary', True)),
                    "is_cross_department": is_cross,
                    "approval_status": a.approval_status or ('APPROVED' if not is_cross else 'PENDING'),
                    "is_schedulable": is_approved,
                    "credits": getattr(sub, 'credits', 4)
                })

        classrooms = ClassroomSerializer(
            Classroom.objects.filter(is_active=True).filter(
                Q(department=dept) | Q(department__isnull=True)
            ).order_by('room_number'),
            many=True
        ).data

        return Response({
            "department": {"id": str(dept.id), "name": dept.name, "code": dept.code},
            "academic_years": academic_years,
            "available_years": sorted(list(available_years_set)),
            "programmes": programmes,
            "cohorts": classes_list,
            "classrooms": classrooms,
            "semesters": selected_class_sems,
            "is_semester_enabled": is_sem_enabled,
            "disabled_reason": disabled_reason,
            "selected_class": {
                "id": str(selected_class.id) if selected_class else "",
                "name": str(selected_class) if selected_class else "",
                "year_number": selected_class.year_number if selected_class else 1,
                "semester": selected_sem,
                "semesters": selected_class_sems,
                "is_semester_enabled": is_sem_enabled,
                "is_master_governed": bool(selected_sem is not None and int(selected_sem) <= 3),
            },
            "is_master_governed": bool(selected_sem is not None and int(selected_sem) <= 3),
            "allocated_subjects": allocated_subjects
        }, status=status.HTTP_200_OK)