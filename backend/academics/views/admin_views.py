from datetime import date, timedelta
from django.db import transaction
from django.utils import timezone
from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated

from common.permissions import IsAdminUserRole
from accounts.models import CustomUser
from notifications.models import Notification
from ..models import (
    AcademicLevel,
    Course,
    Department,
    AcademicYear,
    AcademicClass,
    Semester,
    CourseBasket,
    CourseBasketItem,
)

ALL_PORTAL_ROLES = [
    'HOD',
    'CLASS_TEACHER',
    'SUBJECT_TEACHER',
    'PRINCIPAL',
    'STUDENT',
    'PARENT',
]


def _parse_batch_level(raw_val, default='UG'):
    if raw_val is None or str(raw_val).strip() == '':
        return default, None
    norm = str(raw_val).strip().upper()
    if norm in ('UG', 'UNDERGRADUATE', 'FYUGP'):
        return AcademicLevel.UG, None
    if norm in ('PG', 'POSTGRADUATE', 'MASTER'):
        return AcademicLevel.PG, None
    return None, "level must be 'UG' or 'PG'."


def _resolve_semester_count(batch_level, raw_count=None):
    max_allowed = 4 if batch_level == AcademicLevel.PG else 8
    if raw_count is None or str(raw_count).strip() == '':
        return max_allowed, None
    try:
        cnt = int(raw_count)
    except (TypeError, ValueError):
        return None, "semester_count must be an integer."
    if cnt < 1 or cnt > max_allowed:
        return None, f"semester_count for {batch_level} batches must be between 1 and {max_allowed}."
    return cnt, None


class AdminBatchSemesterControlViewSet(viewsets.ViewSet):
    """
    Master Admin Portal API for Batch & Semester Lifecycle Management.
    Enforces strict UG (8-semester) and PG (4-semester) pool separation.
    """
    permission_classes = [IsAuthenticated, IsAdminUserRole]

    def _serialize_batch(self, ay):
        batch_level = getattr(ay, 'academic_level', AcademicLevel.UG) or AcademicLevel.UG
        max_cap = 4 if batch_level == AcademicLevel.PG else 8
        sem_count = min(int(getattr(ay, 'semester_count', None) or max_cap), max_cap)

        classes = AcademicClass.objects.filter(
            academic_year=ay,
            course__academic_level=batch_level,
        ).select_related('course__department')

        active_sems = set()
        start_dates_map = {}
        sem_roles_map = {}

        for cls in classes:
            if isinstance(cls.active_semesters, list):
                for s in cls.active_semesters:
                    if str(s).isdigit() and 1 <= int(s) <= sem_count:
                        active_sems.add(int(s))

            if cls.university_start_date and cls.active_semester and 1 <= int(cls.active_semester) <= sem_count:
                start_dates_map[str(cls.active_semester)] = cls.university_start_date.isoformat()

            if cls.portal_sync_config:
                saved_sem_roles = cls.portal_sync_config.get('semester_roles', {})
                if isinstance(saved_sem_roles, dict):
                    for k, v in saved_sem_roles.items():
                        if str(k).isdigit() and 1 <= int(k) <= sem_count:
                            sem_roles_map[str(k)] = v

        active_basket_sems = set(
            CourseBasket.objects.filter(
                academic_class__academic_year=ay,
                academic_class__course__academic_level=batch_level,
                semester_number__lte=sem_count,
                is_active=True,
            ).values_list('semester_number', flat=True)
        )
        for s in active_basket_sems:
            if s and 1 <= int(s) <= sem_count:
                active_sems.add(int(s))

        active_sems_sorted = sorted(list(active_sems))
        semesters_list = []
        for s in range(1, sem_count + 1):
            is_enabled = s in active_sems
            roles_for_sem = sem_roles_map.get(str(s), ALL_PORTAL_ROLES if is_enabled else [])
            semesters_list.append({
                "semester_number": s,
                "enabled": is_enabled,
                "roles": roles_for_sem if is_enabled else [],
                "start_date": start_dates_map.get(str(s), ""),
            })

        return {
            "id": ay.id,
            "name": ay.name,
            "label": f"{ay.name} Batch",
            "level": batch_level,
            "academic_level": batch_level,
            "semester_count": sem_count,
            "start_date": ay.start_date.isoformat() if ay.start_date else "",
            "end_date": ay.end_date.isoformat() if ay.end_date else "",
            "is_current": ay.is_current,
            "is_archived": ay.is_archived,
            "active_semesters": active_sems_sorted,
            "semesters": semesters_list,
            "departments_count": classes.values('course__department_id').distinct().count(),
        }

    def list(self, request):
        years_qs = AcademicYear.objects.all().order_by('-start_date', '-id')
        raw_level = request.query_params.get('level') or request.query_params.get('academic_level')
        if raw_level not in (None, '', 'ALL', 'all'):
            parsed_level, lvl_err = _parse_batch_level(raw_level)
            if lvl_err:
                return Response({"detail": lvl_err}, status=status.HTTP_400_BAD_REQUEST)
            years_qs = years_qs.filter(academic_level=parsed_level)

        batches_data = [self._serialize_batch(ay) for ay in years_qs]

        return Response({
            "batches": batches_data,
            "available_roles": ALL_PORTAL_ROLES,
        }, status=status.HTTP_200_OK)

    def retrieve(self, request, pk=None):
        if pk is None or not str(pk).strip().isdigit():
            return Response({"detail": "Batch not found."}, status=status.HTTP_404_NOT_FOUND)
        ay = AcademicYear.objects.filter(pk=int(pk)).first()
        if not ay:
            return Response({"detail": "Batch not found."}, status=status.HTTP_404_NOT_FOUND)

        raw_level = request.query_params.get('level') or request.query_params.get('academic_level')
        if raw_level not in (None, '', 'ALL', 'all'):
            parsed_level, lvl_err = _parse_batch_level(raw_level)
            if lvl_err:
                return Response({"detail": lvl_err}, status=status.HTTP_400_BAD_REQUEST)
            if getattr(ay, 'academic_level', AcademicLevel.UG) != parsed_level:
                return Response({"detail": f"Batch does not belong to {parsed_level} track."}, status=status.HTTP_404_NOT_FOUND)

        return Response(self._serialize_batch(ay), status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='create-batch')
    def create_batch(self, request):
        batch_name = str(request.data.get('name') or '').strip().replace('–', '-')
        raw_level = request.data.get('level') or request.data.get('academic_level') or 'UG'
        batch_level, lvl_err = _parse_batch_level(raw_level)
        if lvl_err:
            return Response({"detail": lvl_err}, status=status.HTTP_400_BAD_REQUEST)

        sem_count, cnt_err = _resolve_semester_count(batch_level, request.data.get('semester_count'))
        if cnt_err:
            return Response({"detail": cnt_err}, status=status.HTTP_400_BAD_REQUEST)

        start_date_str = request.data.get('start_date')
        end_date_str = request.data.get('end_date')
        try:
            initial_sem = int(request.data.get('initial_semester') or 1)
        except (TypeError, ValueError):
            return Response({"detail": "initial_semester must be an integer."}, status=status.HTTP_400_BAD_REQUEST)

        if not (1 <= initial_sem <= sem_count):
            return Response(
                {"detail": f"Initial semester for {batch_level} batches must be between 1 and {sem_count}."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        roles = request.data.get('roles')
        if not isinstance(roles, list) or not roles:
            roles = list(ALL_PORTAL_ROLES)

        if not batch_name:
            return Response({"detail": "Batch name (e.g., 2024-2027) is required."}, status=status.HTTP_400_BAD_REQUEST)

        if AcademicYear.objects.filter(name__iexact=batch_name, academic_level=batch_level).exists():
            return Response(
                {"detail": f"{batch_level} batch '{batch_name}' already exists."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        default_span = 2 if batch_level == AcademicLevel.PG else 4
        try:
            s_date = date.fromisoformat(start_date_str) if start_date_str else timezone.localdate()
            e_date = date.fromisoformat(end_date_str) if end_date_str else date(s_date.year + default_span, 5, 31)
        except ValueError:
            return Response({"detail": "Invalid date format. Use YYYY-MM-DD."}, status=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            ay = AcademicYear.objects.create(
                name=batch_name,
                academic_level=batch_level,
                semester_count=sem_count,
                start_date=s_date,
                end_date=e_date,
                is_current=bool(request.data.get('is_current', True)),
                is_archived=False
            )

            max_year_num = 2 if batch_level == AcademicLevel.PG else 4
            year_num = max(1, min(max_year_num, (initial_sem - 1) // 2 + 1))
            now = timezone.now()
            created_classes = 0

            sync_cfg = {
                'hod': 'HOD' in roles,
                'principal': 'PRINCIPAL' in roles,
                'faculty': ('CLASS_TEACHER' in roles or 'SUBJECT_TEACHER' in roles),
                'student': 'STUDENT' in roles,
                'parent': 'PARENT' in roles,
                'semester_roles': {str(initial_sem): roles},
            }

            from .utils import ensure_department_courses, ensure_default_periods_for_academic_year
            ensure_department_courses(
                departments=Department.objects.filter(is_active=True, academic_level=batch_level),
                min_semesters=sem_count,
                academic_level=batch_level,
            )
            ensure_default_periods_for_academic_year(ay)

            for course in Course.objects.filter(is_active=True, academic_level=batch_level):
                ac, created = AcademicClass.objects.get_or_create(
                    academic_year=ay,
                    course=course,
                    year_number=year_num,
                    defaults={
                        'academic_level': batch_level,
                        'active_semester': initial_sem,
                        'active_semesters': [initial_sem],
                        'university_start_date': s_date,
                        'portal_sync_config': sync_cfg,
                        'is_active': True,
                    }
                )
                if created:
                    created_classes += 1

                Semester.objects.update_or_create(
                    course=course,
                    semester_number=initial_sem,
                    defaults={'is_active': True, 'academic_level': batch_level},
                )

                CourseBasket.objects.get_or_create(
                    academic_class=ac,
                    semester_number=initial_sem,
                    name=f"{course.code} Semester {initial_sem} Basket",
                    defaults={
                        'registration_start': now,
                        'registration_end': now + timedelta(days=45),
                        'required_courses_count': 4 if (batch_level == AcademicLevel.PG or initial_sem <= 3) else 6,
                        'is_active': True,
                    }
                )

            self._notify_targeted_roles(
                sender=request.user,
                roles=roles,
                title=f"New {batch_level} Academic Batch Activated: {batch_name}",
                message=f"System Admin initialized {batch_level} batch {batch_name} (Semester {initial_sem}). Portal access is now open.",
                semester_number=initial_sem,
                academic_level=batch_level,
            )

        return Response({
            "status": "success",
            "message": f"{batch_level} batch '{batch_name}' created with Semester {initial_sem} enabled across {created_classes} cohorts.",
            "batch_id": ay.id,
            "level": batch_level,
            "academic_level": batch_level,
            "semester_count": sem_count,
        }, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post', 'patch'], url_path='edit-batch')
    def edit_batch(self, request, pk=None):
        if pk is None or not str(pk).strip().isdigit():
            return Response({"detail": "Batch not found."}, status=status.HTTP_404_NOT_FOUND)
        ay = AcademicYear.objects.filter(pk=int(pk)).first()
        if not ay:
            return Response({"detail": "Batch not found."}, status=status.HTTP_404_NOT_FOUND)

        name = str(request.data.get('name') or '').strip().replace('–', '-')
        start_date_str = request.data.get('start_date')
        end_date_str = request.data.get('end_date')

        if not name:
            return Response({"detail": "Batch name is required."}, status=status.HTTP_400_BAD_REQUEST)

        current_level = getattr(ay, 'academic_level', AcademicLevel.UG) or AcademicLevel.UG
        req_level_raw = request.data.get('level') or request.data.get('academic_level')
        target_level = current_level
        if req_level_raw not in (None, ''):
            parsed_level, lvl_err = _parse_batch_level(req_level_raw)
            if lvl_err:
                return Response({"detail": lvl_err}, status=status.HTTP_400_BAD_REQUEST)
            if parsed_level != current_level:
                has_linked = AcademicClass.objects.filter(academic_year=ay).exclude(course__academic_level=parsed_level).exists()
                if has_linked:
                    return Response(
                        {"detail": f"Cannot switch batch '{ay.name}' from {current_level} to {parsed_level} while {current_level} classes exist."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
            target_level = parsed_level

        sem_count_raw = request.data.get('semester_count')
        if sem_count_raw not in (None, ''):
            sem_count, cnt_err = _resolve_semester_count(target_level, sem_count_raw)
            if cnt_err:
                return Response({"detail": cnt_err}, status=status.HTTP_400_BAD_REQUEST)
        elif target_level != current_level:
            sem_count = 4 if target_level == AcademicLevel.PG else 8
        else:
            sem_count = min(
                int(getattr(ay, 'semester_count', None) or (4 if target_level == AcademicLevel.PG else 8)),
                4 if target_level == AcademicLevel.PG else 8,
            )

        if AcademicYear.objects.filter(name__iexact=name, academic_level=target_level).exclude(pk=ay.pk).exists():
            return Response({"detail": f"Another {target_level} batch named '{name}' already exists."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            if start_date_str:
                ay.start_date = date.fromisoformat(str(start_date_str))
            if end_date_str:
                ay.end_date = date.fromisoformat(str(end_date_str))
        except ValueError:
            return Response({"detail": "Invalid date format. Use YYYY-MM-DD."}, status=status.HTTP_400_BAD_REQUEST)

        ay.name = name
        ay.academic_level = target_level
        ay.semester_count = sem_count
        ay.save()

        return Response({
            "status": "success",
            "message": f"{target_level} batch '{ay.name}' updated successfully.",
            "level": target_level,
            "academic_level": target_level,
            "semester_count": sem_count,
        }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='toggle-semester')
    def toggle_semester(self, request, pk=None):
        if pk is None or not str(pk).strip().isdigit():
            return Response({"detail": "Batch not found."}, status=status.HTTP_404_NOT_FOUND)
        ay = AcademicYear.objects.filter(pk=int(pk)).first()
        if not ay:
            return Response({"detail": "Batch not found."}, status=status.HTTP_404_NOT_FOUND)

        batch_level = getattr(ay, 'academic_level', AcademicLevel.UG) or AcademicLevel.UG
        req_level_raw = request.data.get('level') or request.data.get('academic_level')
        if req_level_raw not in (None, ''):
            parsed_level, lvl_err = _parse_batch_level(req_level_raw)
            if lvl_err:
                return Response({"detail": lvl_err}, status=status.HTTP_400_BAD_REQUEST)
            if parsed_level != batch_level:
                return Response(
                    {"detail": f"Batch '{ay.name}' belongs to {batch_level} track and cannot be modified as {parsed_level}."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        max_sem = min(int(getattr(ay, 'semester_count', None) or (4 if batch_level == AcademicLevel.PG else 8)), 4 if batch_level == AcademicLevel.PG else 8)
        try:
            sem_num = int(request.data.get('semester_number') or 0)
        except (TypeError, ValueError):
            sem_num = 0
        if not (1 <= sem_num <= max_sem):
            return Response(
                {"detail": f"Semester number for {batch_level} batches must be between 1 and {max_sem}."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        enabled = bool(request.data.get('enabled'))
        roles = request.data.get('roles')
        if not isinstance(roles, list) or (enabled and len(roles) == 0):
            roles = list(ALL_PORTAL_ROLES) if enabled else []

        start_date_str = request.data.get('start_date')
        try:
            u_start_date = date.fromisoformat(start_date_str) if start_date_str else timezone.localdate()
        except ValueError:
            u_start_date = timezone.localdate()

        max_year_num = 2 if batch_level == AcademicLevel.PG else 4
        target_year_num = max(1, min(max_year_num, (sem_num - 1) // 2 + 1))
        now = timezone.now()

        basket_field_names = {f.name for f in CourseBasket._meta.get_fields()}
        class_field_names = {f.name for f in AcademicClass._meta.get_fields()}

        try:
            with transaction.atomic():
                if enabled:
                    if getattr(ay, 'is_archived', False):
                        ay.is_archived = False
                        ay.save(update_fields=['is_archived', 'updated_at'])

                    was_already_active = CourseBasket.objects.filter(
                        academic_class__academic_year=ay,
                        academic_class__course__academic_level=batch_level,
                        semester_number=sem_num,
                        is_active=True
                    ).exists()

                    from .utils import ensure_department_courses, ensure_default_periods_for_academic_year
                    ensure_department_courses(
                        departments=Department.objects.filter(is_active=True, academic_level=batch_level),
                        min_semesters=max(max_sem, int(sem_num)),
                        academic_level=batch_level,
                    )
                    ensure_default_periods_for_academic_year(ay)

                    for course in Course.objects.filter(is_active=True, academic_level=batch_level):
                        if hasattr(course, 'total_semesters'):
                            target_total = min(max(sem_num, max_sem), 4) if batch_level == AcademicLevel.PG else max(sem_num, max_sem)
                            if (course.total_semesters or 0) < sem_num or (batch_level == AcademicLevel.PG and (course.total_semesters or 0) > 4):
                                course.total_semesters = target_total
                                course.save(update_fields=['total_semesters'])

                        Semester.objects.update_or_create(
                            course=course,
                            semester_number=sem_num,
                            defaults={'is_active': True, 'academic_level': batch_level},
                        )

                        # Match exact study year so CourseBasket.clean() passes
                        ac = AcademicClass.objects.filter(
                            academic_year=ay,
                            course=course,
                            year_number=target_year_num,
                        ).first()
                        if not ac:
                            ac_kwargs = {
                                'academic_year': ay,
                                'course': course,
                                'year_number': target_year_num,
                                'is_active': True,
                            }
                            if 'academic_level' in class_field_names:
                                ac_kwargs['academic_level'] = batch_level
                            if 'active_semester' in class_field_names:
                                ac_kwargs['active_semester'] = sem_num
                            if 'active_semesters' in class_field_names:
                                ac_kwargs['active_semesters'] = [sem_num]
                            if 'university_start_date' in class_field_names:
                                ac_kwargs['university_start_date'] = u_start_date
                            ac = AcademicClass.objects.create(**ac_kwargs)

                        existing_baskets = CourseBasket.objects.filter(
                            academic_class=ac,
                            semester_number=sem_num,
                        )
                        if existing_baskets.exists():
                            existing_baskets.update(is_active=True)
                        else:
                            cb_kwargs = {
                                'academic_class': ac,
                                'semester_number': sem_num,
                                'name': f"{course.code} Semester {sem_num} Basket",
                                'is_active': True,
                            }
                            if 'registration_start' in basket_field_names:
                                cb_kwargs['registration_start'] = now
                            if 'registration_end' in basket_field_names:
                                cb_kwargs['registration_end'] = now + timedelta(days=45)
                            if 'required_courses_count' in basket_field_names:
                                cb_kwargs['required_courses_count'] = 4 if (batch_level == AcademicLevel.PG or sem_num <= 3) else 6
                            CourseBasket.objects.create(**cb_kwargs)

                    prev_roles_for_sem = set()
                    for ac in AcademicClass.objects.filter(
                        academic_year=ay, year_number=target_year_num, course__academic_level=batch_level
                    ):
                        sem_r = ((ac.portal_sync_config or {}).get('semester_roles') or {}).get(str(sem_num))
                        if isinstance(sem_r, list):
                            prev_roles_for_sem.update(sem_r)

                    # Update only cohorts matching the semester's study year (e.g., Sem 6 -> Year 3)
                    target_batch_classes = AcademicClass.objects.filter(
                        academic_year=ay,
                        year_number=target_year_num,
                        course__academic_level=batch_level,
                    )
                    for ac in target_batch_classes:
                        valid_sems = {
                            int(s) for s in (ac.active_semesters or [])
                            if str(s).isdigit() and 1 <= int(s) <= max_sem and ((int(s) - 1) // 2 + 1) == ac.year_number
                        }
                        valid_sems.add(sem_num)
                        sorted_sems = sorted(list(valid_sems))

                        cfg = dict(ac.portal_sync_config or {'hod': True, 'principal': True, 'faculty': True, 'student': True, 'parent': True})
                        raw_sem_roles = dict(cfg.get('semester_roles', {}))
                        sem_roles = {
                            k: v for k, v in raw_sem_roles.items()
                            if str(k).isdigit() and 1 <= int(k) <= max_sem and ((int(k) - 1) // 2 + 1) == ac.year_number
                        }
                        sem_roles[str(sem_num)] = roles
                        cfg['semester_roles'] = sem_roles
                        cfg['hod'] = 'HOD' in roles
                        cfg['principal'] = 'PRINCIPAL' in roles
                        cfg['faculty'] = ('CLASS_TEACHER' in roles or 'SUBJECT_TEACHER' in roles)
                        cfg['student'] = 'STUDENT' in roles
                        cfg['parent'] = 'PARENT' in roles

                        update_fields = {'is_active': True}
                        if 'academic_level' in class_field_names:
                            update_fields['academic_level'] = batch_level
                        if 'active_semester' in class_field_names:
                            update_fields['active_semester'] = sem_num
                        if 'active_semesters' in class_field_names:
                            update_fields['active_semesters'] = sorted_sems
                        if 'university_start_date' in class_field_names:
                            update_fields['university_start_date'] = u_start_date
                        if 'portal_sync_config' in class_field_names:
                            update_fields['portal_sync_config'] = cfg

                        AcademicClass.objects.filter(pk=ac.pk).update(**update_fields)

                    # Scrub any stale cross-year semesters from sibling cohorts in the same batch
                    sibling_classes = AcademicClass.objects.filter(
                        academic_year=ay, course__academic_level=batch_level
                    ).exclude(year_number=target_year_num)
                    for ac in sibling_classes:
                        valid_sems = sorted({
                            int(s) for s in (ac.active_semesters or [])
                            if str(s).isdigit() and 1 <= int(s) <= max_sem and ((int(s) - 1) // 2 + 1) == ac.year_number
                        })
                        if valid_sems != sorted([int(s) for s in (ac.active_semesters or []) if str(s).isdigit()]):
                            cfg = dict(ac.portal_sync_config or {})
                            raw_sem_roles = dict(cfg.get('semester_roles', {}))
                            cfg['semester_roles'] = {
                                k: v for k, v in raw_sem_roles.items()
                                if str(k).isdigit() and int(k) in valid_sems
                            }
                            sib_updates = {}
                            if 'active_semesters' in class_field_names:
                                sib_updates['active_semesters'] = valid_sems
                            if 'portal_sync_config' in class_field_names:
                                sib_updates['portal_sync_config'] = cfg
                            if valid_sems and 'active_semester' in class_field_names:
                                sib_updates['active_semester'] = max(valid_sems)
                            elif not valid_sems:
                                sib_updates['is_active'] = False
                                if 'active_semester' in class_field_names:
                                    sib_updates['active_semester'] = None
                            if sib_updates:
                                AcademicClass.objects.filter(pk=ac.pk).update(**sib_updates)

                    # Propagate any batch Class Teacher onto newly created or activated semester classes
                    from faculty.views.utils import sync_batch_class_teachers
                    sync_batch_class_teachers(academic_year_id=ay.id)

                    roles_to_notify = roles if not was_already_active else [r for r in roles if r not in prev_roles_for_sem]
                    if roles_to_notify:
                        role_names = ', '.join(r.replace('_', ' ').title() for r in roles_to_notify)
                        self._notify_targeted_roles(
                            sender=request.user,
                            roles=roles_to_notify,
                            title=f"{batch_level} Semester {sem_num} Enabled ({ay.name})",
                            message=f"Admin enabled Semester {sem_num} for {batch_level} {ay.name} Batch (Open for: {role_names}).",
                            semester_number=sem_num,
                            academic_level=batch_level,
                        )
                else:
                    CourseBasket.objects.filter(
                        academic_class__academic_year=ay,
                        academic_class__course__academic_level=batch_level,
                        semester_number=sem_num,
                    ).update(is_active=False)

                    all_batch_classes = AcademicClass.objects.filter(academic_year=ay, course__academic_level=batch_level)
                    for ac in all_batch_classes:
                        sems = {
                            int(s) for s in (ac.active_semesters or [])
                            if str(s).isdigit() and 1 <= int(s) <= max_sem and ((int(s) - 1) // 2 + 1) == ac.year_number
                        }
                        sems.discard(sem_num)
                        sorted_sems = sorted(list(sems))

                        cfg = dict(ac.portal_sync_config or {})
                        raw_sem_roles = dict(cfg.get('semester_roles', {}))
                        sem_roles = {
                            k: v for k, v in raw_sem_roles.items()
                            if str(k).isdigit() and int(k) in sems
                        }
                        cfg['semester_roles'] = sem_roles

                        update_kwargs = {}
                        if 'active_semesters' in class_field_names:
                            update_kwargs['active_semesters'] = sorted_sems
                        if 'portal_sync_config' in class_field_names:
                            update_kwargs['portal_sync_config'] = cfg
                        if sorted_sems and 'active_semester' in class_field_names:
                            update_kwargs['active_semester'] = max(sorted_sems)
                        elif not sorted_sems:
                            update_kwargs['is_active'] = False
                            if 'active_semester' in class_field_names:
                                update_kwargs['active_semester'] = None

                        if update_kwargs:
                            AcademicClass.objects.filter(pk=ac.pk).update(**update_kwargs)

                    # Deactivate Semester rows only if no other active batch enables sem_num for that course
                    for sem_row in Semester.objects.filter(
                        semester_number=sem_num,
                        academic_level=batch_level,
                        is_active=True,
                    ):
                        still_enabled = any(
                            sem_num in (getattr(c, 'active_semesters', None) or [])
                            for c in AcademicClass.objects.filter(
                                course_id=sem_row.course_id,
                                is_active=True,
                                academic_year__is_archived=False,
                            )
                        )
                        if not still_enabled:
                            sem_row.is_active = False
                            sem_row.save(update_fields=['is_active', 'updated_at'])

                if batch_level == AcademicLevel.UG:
                    from .utils import sync_language_departments_with_admin_semesters
                    sync_language_departments_with_admin_semesters(academic_year=ay)

            state_text = "ON (Active)" if enabled else "OFF (Disabled)"
            return Response({
                "status": "success",
                "level": batch_level,
                "academic_level": batch_level,
                "message": f"{batch_level} Semester {sem_num} for {ay.name} is now {state_text}."
            }, status=status.HTTP_200_OK)

        except Exception as exc:
            import traceback
            traceback.print_exc()
            return Response(
                {"detail": f"Toggle semester failed: {str(exc)}"},
                status=status.HTTP_400_BAD_REQUEST
            )

    @action(detail=True, methods=['get'], url_path='delete-impact')
    def delete_impact(self, request, pk=None):
        if pk is None or not str(pk).strip().isdigit():
            return Response({"detail": "Batch not found."}, status=status.HTTP_404_NOT_FOUND)
        ay = AcademicYear.objects.filter(pk=int(pk)).first()
        if not ay:
            return Response({"detail": "Batch not found."}, status=status.HTTP_404_NOT_FOUND)

        batch_level = getattr(ay, 'academic_level', AcademicLevel.UG) or AcademicLevel.UG
        sem_count = min(int(getattr(ay, 'semester_count', None) or (4 if batch_level == AcademicLevel.PG else 8)), 4 if batch_level == AcademicLevel.PG else 8)

        from students.models import StudentAcademicEnrollment
        classes_count = AcademicClass.objects.filter(academic_year=ay).count()
        baskets_count = CourseBasket.objects.filter(academic_class__academic_year=ay).count()
        students_count = (
            StudentAcademicEnrollment.objects.filter(academic_class__academic_year=ay)
            .values('student_id')
            .distinct()
            .count()
        )

        return Response({
            "batch_id": ay.id,
            "batch_name": ay.name,
            "level": batch_level,
            "academic_level": batch_level,
            "semester_count": sem_count,
            "classes_count": classes_count,
            "baskets_count": baskets_count,
            "students_count": students_count,
        }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post', 'delete'], url_path='delete-batch')
    def delete_batch(self, request, pk=None):
        if pk is None or not str(pk).strip().isdigit():
            return Response({"detail": "Batch not found."}, status=status.HTTP_404_NOT_FOUND)
        ay = AcademicYear.objects.filter(pk=int(pk)).first()
        if not ay:
            return Response({"detail": "Batch not found."}, status=status.HTTP_404_NOT_FOUND)

        batch_name = ay.name
        batch_level = getattr(ay, 'academic_level', AcademicLevel.UG) or AcademicLevel.UG
        from django.apps import apps
        from students.models import (
            StudentAcademicEnrollment,
            StudentSubjectEnrollment,
            StudentFine,
        )
        from attendance.models import AttendanceRecord, AttendanceSession
        from faculty.models import TeacherAssignment, ClassTeacherAssignment

        def purge_reverse_relations(qs_or_ids, target_model):
            for model in apps.get_models():
                for field in model._meta.get_fields():
                    if getattr(field, 'is_relation', False) and not field.auto_created:
                        if getattr(field, 'related_model', None) == target_model:
                            sub_qs = model.objects.filter(**{f"{field.name}__in": qs_or_ids})
                            if sub_qs.exists():
                                purge_reverse_relations(sub_qs, model)
                                sub_qs.delete()

        try:
            with transaction.atomic():
                classes = AcademicClass.objects.filter(academic_year=ay)
                enrollments = StudentAcademicEnrollment.objects.filter(academic_class__in=classes)

                purge_reverse_relations(enrollments, StudentAcademicEnrollment)
                StudentSubjectEnrollment.objects.filter(student_academic_enrollment__in=enrollments).delete()
                StudentFine.objects.filter(enrollment__in=enrollments).delete()
                AttendanceRecord.objects.filter(enrollment__in=enrollments).delete()
                enrollments.delete()

                sessions = AttendanceSession.objects.filter(academic_class__in=classes)
                purge_reverse_relations(sessions, AttendanceSession)
                sessions.delete()

                assignments = TeacherAssignment.objects.filter(academic_class__in=classes)
                purge_reverse_relations(assignments, TeacherAssignment)
                assignments.delete()

                ClassTeacherAssignment.objects.filter(academic_class__in=classes).delete()

                baskets = CourseBasket.objects.filter(academic_class__in=classes)
                basket_items = CourseBasketItem.objects.filter(course_basket__in=baskets)
                purge_reverse_relations(basket_items, CourseBasketItem)
                basket_items.delete()
                purge_reverse_relations(baskets, CourseBasket)
                baskets.delete()

                purge_reverse_relations(classes, AcademicClass)
                classes.delete()

                ay_qs = AcademicYear.objects.filter(pk=ay.pk)
                purge_reverse_relations(ay_qs, AcademicYear)
                ay.delete()

            return Response({
                "status": "success",
                "level": batch_level,
                "academic_level": batch_level,
                "message": f"{batch_level} batch '{batch_name}' and all its linked records were permanently deleted."
            }, status=status.HTTP_200_OK)

        except Exception as exc:
            return Response(
                {"detail": f"Delete failed: {str(exc)}"},
                status=status.HTTP_400_BAD_REQUEST
            )

    @action(detail=True, methods=['post', 'delete'], url_path='delete-semester-pool')
    def delete_semester_pool(self, request, pk=None):
        """
        POST/DELETE /api/v1/academics/admin-batches/<id>/delete-semester-pool/
        Allows System Admin to permanently delete an enabled semester's CourseBasket pool
        and deactivate that semester on the batch when no confirmed student registrations exist.
        """
        if pk is None or not str(pk).strip().isdigit():
            return Response({"detail": "Batch not found."}, status=status.HTTP_404_NOT_FOUND)
        ay = AcademicYear.objects.filter(pk=int(pk)).first()
        if not ay:
            return Response({"detail": "Batch not found."}, status=status.HTTP_404_NOT_FOUND)

        batch_level = getattr(ay, 'academic_level', AcademicLevel.UG) or AcademicLevel.UG
        req_level_raw = request.data.get('level') or request.data.get('academic_level') or request.query_params.get('level')
        if req_level_raw not in (None, ''):
            parsed_level, lvl_err = _parse_batch_level(req_level_raw)
            if lvl_err:
                return Response({"detail": lvl_err}, status=status.HTTP_400_BAD_REQUEST)
            if parsed_level != batch_level:
                return Response(
                    {"detail": f"Batch '{ay.name}' belongs to {batch_level} track and cannot delete a {parsed_level} semester pool."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        max_sem = min(int(getattr(ay, 'semester_count', None) or (4 if batch_level == AcademicLevel.PG else 8)), 4 if batch_level == AcademicLevel.PG else 8)
        try:
            sem_num = int(request.data.get('semester_number') or request.query_params.get('semester_number') or 0)
        except (TypeError, ValueError):
            sem_num = 0
        if not (1 <= sem_num <= max_sem):
            return Response(
                {"detail": f"Valid semester_number (1-{max_sem}) is required for {batch_level} batches."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        from django.apps import apps
        baskets_qs = CourseBasket.objects.filter(
            academic_class__academic_year=ay,
            academic_class__course__academic_level=batch_level,
            semester_number=sem_num,
        )
        items_qs = CourseBasketItem.objects.filter(course_basket__in=baskets_qs)
        item_ids = list(items_qs.values_list('id', flat=True))
        subject_ids = list(items_qs.values_list('subject_id', flat=True).distinct())

        try:
            StudentSubjectEnrollment = apps.get_model('students', 'StudentSubjectEnrollment')
            if StudentSubjectEnrollment and item_ids:
                reg_count = StudentSubjectEnrollment.objects.filter(
                    course_basket_item_id__in=item_ids,
                    status='REGISTERED'
                ).count()
                if reg_count > 0:
                    return Response(
                        {
                            "detail": (
                                f"Cannot delete {batch_level} Semester {sem_num} pool for {ay.name} because "
                                f"{reg_count} student(s) have confirmed registrations."
                            )
                        },
                        status=status.HTTP_400_BAD_REQUEST
                    )
        except LookupError:
            pass

        class_field_names = {f.name for f in AcademicClass._meta.get_fields()}
        with transaction.atomic():
            if item_ids:
                try:
                    StudentSubjectEnrollment = apps.get_model('students', 'StudentSubjectEnrollment')
                    StudentSubjectEnrollment.objects.filter(course_basket_item_id__in=item_ids).delete()
                except LookupError:
                    pass
                try:
                    TimetableSlot = apps.get_model('timetable', 'TimetableSlot')
                    TimetableSlot.objects.filter(course_basket_item_id__in=item_ids).delete()
                except LookupError:
                    pass
                try:
                    TA = apps.get_model('faculty', 'TeacherAssignment')
                    ta_ids = list(TA.objects.filter(course_basket_item_id__in=item_ids).values_list('id', flat=True))
                    if ta_ids:
                        try:
                            AttendanceSession = apps.get_model('attendance', 'AttendanceSession')
                            AttendanceSession.objects.filter(assignment_id__in=ta_ids).delete()
                        except LookupError:
                            pass
                    TA.objects.filter(course_basket_item_id__in=item_ids).delete()
                except LookupError:
                    pass

            items_qs.delete()
            deleted_baskets, _ = baskets_qs.delete()

            # Clean orphaned subjects with no remaining references
            for sub_id in subject_ids:
                if not CourseBasketItem.objects.filter(subject_id=sub_id).exists():
                    try:
                        Subject = apps.get_model('academics', 'Subject')
                        Subject.objects.filter(id=sub_id).delete()
                    except Exception:
                        pass

            # Remove semester from all AcademicClass records in this batch
            for ac in AcademicClass.objects.filter(academic_year=ay, course__academic_level=batch_level):
                sems = {
                    int(s) for s in (ac.active_semesters or [])
                    if str(s).isdigit() and 1 <= int(s) <= max_sem and ((int(s) - 1) // 2 + 1) == ac.year_number
                }
                sems.discard(sem_num)
                sorted_sems = sorted(list(sems))

                cfg = dict(ac.portal_sync_config or {})
                raw_sem_roles = dict(cfg.get('semester_roles', {}))
                cfg['semester_roles'] = {
                    k: v for k, v in raw_sem_roles.items()
                    if str(k).isdigit() and int(k) in sems
                }

                update_kwargs = {}
                if 'active_semesters' in class_field_names:
                    update_kwargs['active_semesters'] = sorted_sems
                if 'portal_sync_config' in class_field_names:
                    update_kwargs['portal_sync_config'] = cfg
                if sorted_sems and 'active_semester' in class_field_names:
                    update_kwargs['active_semester'] = max(sorted_sems)
                elif not sorted_sems:
                    update_kwargs['is_active'] = False
                    if 'active_semester' in class_field_names:
                        update_kwargs['active_semester'] = None
                if update_kwargs:
                    AcademicClass.objects.filter(pk=ac.pk).update(**update_kwargs)

            if batch_level == AcademicLevel.UG:
                from .utils import sync_language_departments_with_admin_semesters
                sync_language_departments_with_admin_semesters(academic_year=ay)

        return Response({
            "status": "success",
            "level": batch_level,
            "academic_level": batch_level,
            "deleted_baskets": deleted_baskets,
            "message": f"{batch_level} Semester {sem_num} pool for {ay.name} deleted and deactivated."
        }, status=status.HTTP_200_OK)

    def _notify_targeted_roles(self, sender, roles, title, message, semester_number=None, academic_level=None):
        target_user_roles = set()
        if 'HOD' in roles:
            target_user_roles.add(CustomUser.Role.HOD)
        if 'PRINCIPAL' in roles:
            target_user_roles.add(CustomUser.Role.PRINCIPAL)
        if 'CLASS_TEACHER' in roles or 'SUBJECT_TEACHER' in roles:
            target_user_roles.add(CustomUser.Role.TEACHER)
        if 'STUDENT' in roles:
            target_user_roles.add(CustomUser.Role.STUDENT)
        if 'PARENT' in roles and hasattr(CustomUser.Role, 'PARENT'):
            target_user_roles.add(CustomUser.Role.PARENT)

        if not target_user_roles:
            return

        recipients = CustomUser.objects.filter(
            role__in=list(target_user_roles),
            is_active=True
        ).exclude(id=sender.id)

        already_unread_ids = set(
            Notification.objects.filter(
                recipient__in=recipients,
                title=title,
                is_read=False,
                notification_type=Notification.NotificationType.SYSTEM,
            ).values_list('recipient_id', flat=True)
        )

        to_create = [
            Notification(
                recipient=u,
                sender=sender,
                title=title,
                message=message,
                notification_type=Notification.NotificationType.SYSTEM,
                target_audience='ADMIN_SEMESTER_ENABLE',
                semester_number=semester_number,
                academic_level=academic_level,
                status='PUBLISHED',
            )
            for u in recipients
            if u.id not in already_unread_ids
        ]
        if to_create:
            Notification.objects.bulk_create(to_create)