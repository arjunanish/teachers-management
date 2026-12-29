from datetime import date as dt_date
from django.contrib.auth import get_user_model
from django.db.models import Exists, OuterRef, Q
from django.utils import timezone
from rest_framework import exceptions, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from accounts.models import CustomUser
from academics.models import AcademicClass, Department, DepartmentHODAssignment
from common.utils import ensure_hod_teacher_profile
from faculty.models import ClassTeacherAssignment, TeacherAssignment, TeacherProfile
from faculty.views.utils import resolve_safe_hod_department
from students.models import StudentAcademicEnrollment
from timetable.models import TimetableSlot

from .models import Notification
from .serializers import NotificationSerializer

User = get_user_model()


def _format_year_label(year_num):
    if year_num == 1:
        return "1st Year"
    if year_num == 2:
        return "2nd Year"
    if year_num == 3:
        return "3rd Year"
    if year_num == 4:
        return "4th Year"
    return f"Year {year_num}" if year_num else ""


class NotificationViewSet(viewsets.ModelViewSet):
    serializer_class = NotificationSerializer
    permission_classes = [IsAuthenticated]

    def _get_teacher_profile(self, user):
        tp = TeacherProfile.objects.select_related('department').filter(user=user, is_active=True).first()
        if not tp and getattr(user, 'role', '') == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            if dept:
                tp = ensure_hod_teacher_profile(user, dept)
        return tp

    def _get_teacher_assigned_class(self, user):
        ct_map = ClassTeacherAssignment.objects.filter(faculty=user).select_related('academic_class').first()
        if ct_map and ct_map.academic_class:
            return ct_map.academic_class
        tp = TeacherProfile.objects.filter(user=user).first()
        if tp:
            ac = AcademicClass.objects.filter(class_teacher=tp, is_active=True).first()
            if ac:
                return ac
        return None

    def _get_authorized_classes_for_user(self, user):
        """
        Returns (classes_queryset, ct_class_ids_set, department_obj) strictly scoped to the user's role.
        """
        role = str(getattr(user, 'role', '') or '').upper()
        base_qs = AcademicClass.objects.filter(is_active=True).select_related(
            'course__department', 'academic_year', 'class_teacher__user'
        )

        if role in ['ADMIN', 'PRINCIPAL'] or user.is_superuser:
            return base_qs.order_by('course__code', 'year_number', 'id'), set(), None

        if role == 'HOD':
            dept = resolve_safe_hod_department(user)
            if not dept:
                return AcademicClass.objects.none(), set(), None
            tp = self._get_teacher_profile(user)
            ct_ids = set(
                ClassTeacherAssignment.objects.filter(faculty=user).values_list('academic_class_id', flat=True)
            )
            if tp:
                ct_ids |= set(
                    AcademicClass.objects.filter(class_teacher=tp, is_active=True).values_list('id', flat=True)
                )
            return base_qs.filter(course__department=dept).order_by('year_number', 'id'), ct_ids, dept

        if role == 'TEACHER':
            tp = self._get_teacher_profile(user)
            if not tp:
                return AcademicClass.objects.none(), set(), None
            ct_ids = set(
                ClassTeacherAssignment.objects.filter(faculty=user).values_list('academic_class_id', flat=True)
            ) | set(
                AcademicClass.objects.filter(class_teacher=tp, is_active=True).values_list('id', flat=True)
            )
            taught_ids = set(
                TeacherAssignment.objects.filter(teacher=tp, is_active=True).values_list('academic_class_id', flat=True)
            ) | set(
                TimetableSlot.objects.filter(substitute_teacher=tp, is_active=True).values_list('academic_class_id', flat=True)
            )
            allowed_ids = ct_ids | taught_ids
            return base_qs.filter(id__in=allowed_ids).order_by('year_number', 'id'), ct_ids, tp.department

        return AcademicClass.objects.none(), set(), None

    def get_queryset(self):
        u = self.request.user
        scope = str(self.request.query_params.get('scope') or '').lower()

        if scope in ['manage', 'my_notices']:
            qs = Notification.objects.filter(sender=u, recipient=u).select_related(
                'sender', 'academic_class__course', 'department'
            )
        elif scope == 'inbox':
            # Inbox shows published notices received by user plus college-wide official broadcasts not already copied
            direct_copy = Notification.objects.filter(
                recipient=u,
                sender_id=OuterRef('sender_id'),
                title=OuterRef('title'),
            )
            qs = (
                Notification.objects.filter(
                    Q(recipient=u, status='PUBLISHED') & ~Q(sender=u)
                    | (
                        Q(
                            sender__role__in=[CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN],
                            target_audience='COLLEGE_ALL',
                            academic_level__isnull=True,
                            status='PUBLISHED',
                        )
                        & ~Exists(direct_copy)
                    )
                )
                .select_related('sender', 'academic_class__course', 'department')
                .distinct()
            )
        else:
            direct_copy = Notification.objects.filter(
                recipient=u,
                sender_id=OuterRef('sender_id'),
                title=OuterRef('title'),
            )
            qs = (
                Notification.objects.filter(
                    Q(recipient=u, status='PUBLISHED')
                    | Q(sender=u, recipient=u)
                    | (
                        Q(
                            sender__role__in=[CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN],
                            target_audience='COLLEGE_ALL',
                            academic_level__isnull=True,
                            status='PUBLISHED',
                        )
                        & ~Exists(direct_copy)
                    )
                )
                .select_related('sender', 'academic_class__course', 'department')
                .distinct()
            )

        ntype = self.request.query_params.get('type')
        if ntype:
            qs = qs.filter(notification_type=ntype.upper())

        if str(self.request.query_params.get('unread_only') or '').lower() == 'true':
            qs = qs.filter(is_read=False)

        search = (self.request.query_params.get('search') or '').strip()
        if search:
            qs = qs.filter(
                Q(title__icontains=search) | Q(message__icontains=search) | Q(target_summary__icontains=search)
            )

        # Scope list view by academic_level ('UG' | 'PG') when requested without breaking PK retrieve
        if self.action == 'list':
            from accounts.principal_portal_helpers import normalize_academic_level_param
            req_lvl = normalize_academic_level_param(
                self.request.query_params.get('academic_level') or self.request.query_params.get('level'),
                allow_all=True,
            )
            if req_lvl == '__INVALID__':
                raise exceptions.ValidationError({'academic_level': ["academic_level must be 'UG', 'PG', or 'ALL'."]})
            if req_lvl in ('UG', 'PG'):
                qs = qs.filter(Q(academic_level=req_lvl) | Q(academic_level__isnull=True, target_audience='COLLEGE_ALL'))

        # Exclude expired system alerts on read (without mutating DB state globally inside get_queryset)
        today = timezone.localdate()
        expired_q = Q(
            notification_type=Notification.NotificationType.SYSTEM,
            due_date__lt=today,
        ) & (Q(title__icontains='Leave') | Q(title__icontains='Substitute'))
        qs = qs.exclude(expired_q)

        return qs.order_by('-is_pinned', '-created_at')

    @action(detail=False, methods=['get'], url_path='targeting-options')
    def targeting_options(self, request):
        """
        Returns authorized Years, Semesters, Classes, and Students for Announcement creation.
        Students and Parents receive 403 Forbidden.
        """
        u = request.user
        role = str(getattr(u, 'role', '') or '').upper()
        if role in ('STUDENT', 'PARENT') or (role not in ('ADMIN', 'PRINCIPAL', 'HOD', 'TEACHER') and not u.is_superuser):
            raise PermissionDenied("You do not have permission to create announcements.")

        from accounts.principal_portal_helpers import (
            normalize_academic_level_param,
            resolve_department_academic_level,
        )

        classes_qs, ct_ids, dept = self._get_authorized_classes_for_user(u)
        req_dept_id = request.query_params.get('department_id')
        req_lvl = normalize_academic_level_param(
            request.query_params.get('academic_level') or request.query_params.get('level'),
            allow_all=True,
        )
        if req_lvl == '__INVALID__':
            raise exceptions.ValidationError({'academic_level': ["academic_level must be 'UG', 'PG', or 'ALL'."]})

        departments_list = []
        if role in ['ADMIN', 'PRINCIPAL'] or u.is_superuser:
            all_active_depts = list(Department.objects.filter(is_active=True).order_by('name'))
            for d in all_active_depts:
                d_lvl = resolve_department_academic_level(d)
                if req_lvl in ('UG', 'PG') and d_lvl != req_lvl:
                    continue
                departments_list.append({
                    'id': d.id,
                    'code': d.code,
                    'name': d.name,
                    'academic_level': d_lvl,
                    'is_language_department': d.is_language_department,
                })
            if req_dept_id not in [None, '', 'ALL'] and str(req_dept_id).isdigit():
                dept = Department.objects.filter(id=int(req_dept_id), is_active=True).first()
                if not dept:
                    return Response({'detail': 'Selected department not found.'}, status=status.HTTP_404_NOT_FOUND)
                if req_lvl in ('UG', 'PG') and resolve_department_academic_level(dept) != req_lvl:
                    raise exceptions.ValidationError({
                        'department_id': [f"Selected department '{dept.code}' does not belong to the {req_lvl} track."]
                    })
                classes_qs = classes_qs.filter(course__department=dept)
            elif req_lvl in ('UG', 'PG'):
                lvl_dept_ids = [d['id'] for d in departments_list]
                classes_qs = classes_qs.filter(
                    Q(academic_level=req_lvl) | Q(course__department_id__in=lvl_dept_ids)
                )
        classes_list = list(classes_qs)

        class_options = []
        years_map = {}
        semesters_set = set()
        class_ids = [c.id for c in classes_list]

        from common.utils import get_admin_enabled_semesters_for_class
        nt_role = None
        if u.role == CustomUser.Role.HOD:
            nt_role = 'HOD'
        elif u.role == CustomUser.Role.TEACHER:
            nt_role = 'SUBJECT_TEACHER'
        elif u.role == CustomUser.Role.PRINCIPAL:
            nt_role = 'PRINCIPAL'

        for c in classes_list:
            yr = c.year_number
            sems_for_cls = get_admin_enabled_semesters_for_class(
                c, role_key='CLASS_TEACHER' if c.id in ct_ids else nt_role
            )
            sem = sems_for_cls[0] if sems_for_cls else getattr(c, 'active_semester', None)
            for s in sems_for_cls:
                semesters_set.add(s)

            if yr:
                years_map[yr] = _format_year_label(yr)

            ct_name = ""
            if c.class_teacher and c.class_teacher.user:
                ct_name = c.class_teacher.user.get_full_name() or c.class_teacher.user.username

            class_options.append({
                "id": c.id,
                "name": str(c),
                "course_code": c.course.code if c.course else "",
                "course_name": c.course.name if c.course else "",
                "year_number": yr,
                "year_display": _format_year_label(yr),
                "semester_number": sem,
                "semesters": sorted({int(s) for s in sems_for_cls if str(s).isdigit()}),
                "academic_year": c.academic_year.name if c.academic_year else "",
                "class_teacher_name": ct_name,
                "is_class_teacher": c.id in ct_ids,
            })

        students_data = []
        if class_ids:
            enrolls = (
                StudentAcademicEnrollment.objects.filter(
                    academic_class_id__in=class_ids,
                    status__in=['ENROLLED', 'ACTIVE'],
                )
                .select_related('student__user', 'academic_class__course')
                .order_by('academic_class_id', 'roll_number', 'student__user__first_name')
            )
            seen_uids = set()
            for e in enrolls:
                if not e.student or not e.student.user:
                    continue
                su = e.student.user
                key = (su.id, e.academic_class_id)
                if key in seen_uids:
                    continue
                seen_uids.add(key)
                ac = e.academic_class
                sem = getattr(ac, 'active_semester', None) or (ac.year_number * 2 - 1 if ac and ac.year_number else 1)
                students_data.append({
                    "id": str(su.id),
                    "student_id": str(e.student.id),
                    "name": su.get_full_name() or su.username,
                    "admission_number": getattr(e.student, 'admission_number', '') or getattr(e, 'roll_number', '') or '',
                    "roll_number": getattr(e, 'roll_number', '') or '',
                    "academic_class_id": e.academic_class_id,
                    "class_name": str(ac),
                    "year_number": ac.year_number if ac else None,
                    "semester_number": sem,
                })

        if role in ['ADMIN', 'PRINCIPAL']:
            target_options = [
                'COLLEGE_ALL',
                'FULL_DEPARTMENT',
                'ALL_FACULTY',
                'DEPT_FACULTY',
                'ALL_HODS',
                'HOD_ONLY',
                'CLASS_TEACHER',
                'DEPT_STUDENTS',
                'SPECIFIC_CLASS',
                'SELECTED_STUDENTS',
            ]
        elif role == 'HOD':
            target_options = [
                'DEPT_FACULTY', 'SPECIFIC_CLASS', 'DEPT_STUDENTS',
                'CLASS_TEACHER', 'SELECTED_STUDENTS', 'PRINCIPAL',
            ]
        else:
            target_options = [
                'CLASS_STUDENTS', 'SELECTED_STUDENTS', 'CLASS_TEACHER',
                'HOD_ONLY', 'DEPT_FACULTY',
            ]

        return Response({
            "department": {
                "id": dept.id,
                "name": dept.name,
                "code": dept.code,
            } if dept else None,
            "departments": departments_list,
            "years": [{"year_number": k, "label": v} for k, v in sorted(years_map.items())],
            "semesters": sorted(list(semesters_set)),
            "classes": class_options,
            "students": students_data,
            "target_options": target_options,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='class-students')
    def class_students(self, request):
        u = request.user
        if getattr(u, 'role', '') == CustomUser.Role.STUDENT:
            raise PermissionDenied("Students cannot list class student directories.")

        classes_qs, ct_ids, _ = self._get_authorized_classes_for_user(u)
        req_class_id = request.query_params.get('academic_class_id') or request.query_params.get('class_id')

        if req_class_id:
            target_ac = classes_qs.filter(id=req_class_id).first()
            if not target_ac:
                raise PermissionDenied("You are not authorized to access students in this class.")
            target_class_ids = [target_ac.id]
        else:
            ac = self._get_teacher_assigned_class(u)
            if ac:
                target_class_ids = [ac.id]
            else:
                target_class_ids = list(classes_qs.values_list('id', flat=True))

        if not target_class_ids:
            return Response([], status=status.HTTP_200_OK)

        enrolls = StudentAcademicEnrollment.objects.filter(
            academic_class_id__in=target_class_ids,
            status__in=['ENROLLED', 'ACTIVE']
        ).select_related('student__user', 'academic_class')

        data = []
        seen = set()
        for e in enrolls:
            if e.student and e.student.user and e.student.user.id not in seen:
                seen.add(e.student.user.id)
                su = e.student.user
                data.append({
                    'id': str(su.id),
                    'student_id': str(e.student.id),
                    'name': f"{su.first_name} {su.last_name}".strip() or su.username,
                    'admission_number': getattr(e.student, 'admission_number', '') or getattr(e, 'roll_number', '') or '',
                    'academic_class_id': e.academic_class_id,
                    'class_name': str(e.academic_class) if e.academic_class else '',
                })
        return Response(data, status=status.HTTP_200_OK)

    def _resolve_hod_users_for_department(self, dept):
        if not dept:
            return []
        hod_ids = set()
        if getattr(dept, 'hod_id', None):
            hod_ids.add(dept.hod_id)
        hod_ids.update(
            DepartmentHODAssignment.objects.filter(department=dept, is_active=True).values_list('hod_id', flat=True)
        )
        hod_ids.update(
            TeacherProfile.objects.filter(
                department=dept, is_active=True, user__role=CustomUser.Role.HOD
            ).values_list('user_id', flat=True)
        )
        if not hod_ids:
            return []
        return list(User.objects.filter(id__in=hod_ids, is_active=True))

    @action(detail=False, methods=['post'], url_path='create-notice')
    def create_notice(self, request):
        u = request.user
        user_role = str(getattr(u, 'role', '') or '').upper()
        if user_role in ['STUDENT', 'PARENT']:
            raise PermissionDenied("Students and parents are not permitted to publish notices.")

        title = str(request.data.get('title') or '').strip()
        message = str(request.data.get('message') or '').strip()
        if not title or not message:
            return Response({'detail': 'Title and message are required.'}, status=status.HTTP_400_BAD_REQUEST)

        status_val = str(request.data.get('status') or 'PUBLISHED').upper()
        if status_val not in ['PUBLISHED', 'DRAFT']:
            status_val = 'PUBLISHED'

        priority_val = str(request.data.get('priority') or 'NORMAL').upper()
        if priority_val not in ['NORMAL', 'URGENT', 'EVENT']:
            priority_val = 'NORMAL'

        notif_type = str(request.data.get('notification_type') or Notification.NotificationType.ANNOUNCEMENT).upper()
        is_pinned = bool(request.data.get('is_pinned', False))
        scheduled_at = request.data.get('scheduled_at') or None
        raw_due_date = request.data.get('due_date') or None
        due_date_val = None
        if raw_due_date:
            try:
                due_date_val = dt_date.fromisoformat(str(raw_due_date)[:10])
            except ValueError:
                return Response({'detail': 'due_date must be YYYY-MM-DD format.'}, status=status.HTTP_400_BAD_REQUEST)

        # Normalize single target_audience and multi-select recipient_groups
        target_audience = str(request.data.get('target_audience') or '').upper()
        recipient_groups = request.data.get('recipient_groups') or []
        if isinstance(recipient_groups, str):
            recipient_groups = [recipient_groups]
        recipient_groups = [str(g).upper().strip() for g in recipient_groups if str(g).strip()]
        if not recipient_groups:
            recipient_groups = [target_audience or 'ENTIRE_CLASS']
        if not target_audience:
            target_audience = recipient_groups[0]

        # Institutional broadcast restricted to Principal / Admin
        if any(g in ['COLLEGE_ALL', 'ALL_FACULTY', 'ALL_HODS'] for g in recipient_groups):
            if user_role not in ['ADMIN', 'PRINCIPAL'] and not u.is_superuser:
                raise PermissionDenied("Only Principal or Admin can send college-wide announcements.")

        from accounts.principal_portal_helpers import (
            normalize_academic_level_param,
            resolve_department_academic_level,
        )

        req_lvl_norm = normalize_academic_level_param(
            request.data.get('academic_level') or request.data.get('level'),
            allow_all=True,
        )
        if req_lvl_norm == '__INVALID__':
            return Response({'detail': "academic_level must be 'UG', 'PG', or 'ALL'."}, status=status.HTTP_400_BAD_REQUEST)
        explicit_lvl = req_lvl_norm if req_lvl_norm in ('UG', 'PG') else None

        classes_qs, _, user_dept = self._get_authorized_classes_for_user(u)
        req_dept_id = request.data.get('department_id')
        if (user_role in ['ADMIN', 'PRINCIPAL'] or u.is_superuser) and req_dept_id not in [None, '', 'ALL'] and str(req_dept_id).isdigit():
            picked_dept = Department.objects.filter(id=int(req_dept_id), is_active=True).first()
            if not picked_dept:
                return Response({'detail': 'Selected department not found.'}, status=status.HTTP_404_NOT_FOUND)
            if explicit_lvl and resolve_department_academic_level(picked_dept) != explicit_lvl:
                return Response(
                    {'detail': f"Selected department '{picked_dept.code}' does not belong to {explicit_lvl}."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            user_dept = picked_dept
            classes_qs = classes_qs.filter(course__department=picked_dept)
        elif explicit_lvl:
            lvl_dept_ids_pre = [
                d.id for d in Department.objects.filter(is_active=True)
                if resolve_department_academic_level(d) == explicit_lvl
            ]
            classes_qs = classes_qs.filter(
                Q(academic_level=explicit_lvl) | Q(course__department_id__in=lvl_dept_ids_pre)
            )

        req_class_id = request.data.get('academic_class_id') or request.data.get('academic_class')
        req_year = request.data.get('year_number')
        req_sem = request.data.get('semester_number')

        year_val = int(req_year) if req_year not in [None, '', 'ALL'] and str(req_year).isdigit() else None
        sem_val = int(req_sem) if req_sem not in [None, '', 'ALL'] and str(req_sem).isdigit() else None

        target_class = None
        if req_class_id not in [None, '', 'ALL']:
            target_class = classes_qs.filter(id=req_class_id).first()
            if not target_class:
                raise PermissionDenied("You do not have permission to target the selected academic class.")
            if explicit_lvl:
                cls_lvl = (
                    getattr(target_class, 'academic_level', None)
                    or (resolve_department_academic_level(target_class.course.department) if (target_class.course and target_class.course.department) else None)
                )
                if cls_lvl and cls_lvl != explicit_lvl:
                    return Response(
                        {'detail': f"Selected class does not belong to {explicit_lvl}."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
            user_dept = target_class.course.department if target_class.course else user_dept
            if year_val is None:
                year_val = target_class.year_number
            if sem_val is None:
                sem_val = getattr(target_class, 'active_semester', None) or (
                    target_class.year_number * 2 - 1 if target_class.year_number else None
                )

        # Scoped classes when filtering by Year/Semester without an explicit class_id
        from common.utils import get_admin_enabled_semesters_for_class
        matching_classes_qs = classes_qs
        if target_class:
            matching_classes_qs = classes_qs.filter(id=target_class.id)
        elif year_val:
            matching_classes_qs = matching_classes_qs.filter(year_number=year_val)

        matching_classes = list(matching_classes_qs)
        if not target_class and sem_val:
            matching_classes = [
                c for c in matching_classes
                if sem_val in (get_admin_enabled_semesters_for_class(c) or [])
                or getattr(c, 'active_semester', None) == sem_val
                or (c.year_number and c.year_number == (sem_val + 1) // 2)
            ]
        matching_class_ids = [c.id for c in matching_classes]

        selected_student_ids = request.data.get('selected_student_ids') or []
        if not isinstance(selected_student_ids, list):
            selected_student_ids = []

        # Validate selected_student_ids belong to authorized classes for TEACHER/HOD
        verified_student_users = []
        if 'SELECTED_STUDENTS' in recipient_groups and selected_student_ids:
            import uuid as _uuid
            clean_uuids = []
            for raw_id in selected_student_ids:
                raw_str = str(raw_id).strip()
                if not raw_str:
                    continue
                try:
                    clean_uuids.append(_uuid.UUID(raw_str))
                except (ValueError, TypeError):
                    raise PermissionDenied("Invalid student identifier provided.")

            if clean_uuids:
                allowed_class_ids = matching_class_ids if matching_class_ids else list(classes_qs.values_list('id', flat=True))
                allowed_enrolls = StudentAcademicEnrollment.objects.filter(
                    academic_class_id__in=allowed_class_ids,
                    status__in=['ENROLLED', 'ACTIVE'],
                ).filter(
                    Q(student__user_id__in=clean_uuids) | Q(student_id__in=clean_uuids)
                ).select_related('student__user')

                allowed_by_uid = {}
                allowed_by_sid = {}
                for e in allowed_enrolls:
                    if e.student and e.student.user:
                        allowed_by_uid[e.student.user_id] = e.student.user
                        allowed_by_sid[e.student_id] = e.student.user

                seen_v_uids = set()
                for parsed_id in clean_uuids:
                    stu_user = allowed_by_uid.get(parsed_id) or allowed_by_sid.get(parsed_id)
                    if not stu_user:
                        raise PermissionDenied("Selected student does not belong to your authorized class(es).")
                    if stu_user.id not in seen_v_uids:
                        seen_v_uids.add(stu_user.id)
                        verified_student_users.append(stu_user)

        if explicit_lvl in ('UG', 'PG'):
            notice_level = explicit_lvl
        elif target_class is not None:
            notice_level = getattr(target_class, 'academic_level', None) or getattr(
                getattr(target_class, 'course', None), 'academic_level', None
            )
        elif user_dept is not None:
            notice_level = resolve_department_academic_level(user_dept)
        elif any(g in ['COLLEGE_ALL', 'ALL_FACULTY', 'ALL_HODS'] for g in recipient_groups):
            notice_level = None
        else:
            notice_level = None

        scoped_lvl_dept_ids = None
        if notice_level in ('UG', 'PG'):
            scoped_lvl_dept_ids = [
                d.id for d in Department.objects.filter(is_active=True)
                if resolve_department_academic_level(d) == notice_level
            ]

        recipients = set()
        summary_parts = []

        for grp in recipient_groups:
            if grp in ['ENTIRE_CLASS', 'CLASS_STUDENTS', 'SPECIFIC_CLASS']:
                # Default to CT class when no explicit class/year selected
                cls_ids_to_notify = matching_class_ids
                if not target_class and not year_val and user_role == 'TEACHER':
                    ct_cls = self._get_teacher_assigned_class(u)
                    if ct_cls:
                        cls_ids_to_notify = [ct_cls.id]
                        target_class = ct_cls
                if cls_ids_to_notify:
                    enrolls = StudentAcademicEnrollment.objects.filter(
                        academic_class_id__in=cls_ids_to_notify,
                        status__in=['ENROLLED', 'ACTIVE'],
                    ).select_related('student__user')
                    for e in enrolls:
                        if e.student and e.student.user and e.student.user != u:
                            recipients.add(e.student.user)
                    summary_parts.append(str(target_class) if target_class else "Class Students")

            elif grp == 'SELECTED_STUDENTS':
                for stu_user in verified_student_users:
                    if stu_user != u:
                        recipients.add(stu_user)
                summary_parts.append(f"{len(verified_student_users)} Student(s)")

            elif grp in ['CLASS_TEACHER', 'CLASS_TEACHERS']:
                for c in matching_classes:
                    if c.class_teacher and c.class_teacher.user and c.class_teacher.user != u:
                        recipients.add(c.class_teacher.user)
                ct_assigns = ClassTeacherAssignment.objects.filter(
                    academic_class_id__in=matching_class_ids
                ).select_related('faculty')
                for ca in ct_assigns:
                    if ca.faculty and ca.faculty != u:
                        recipients.add(ca.faculty)
                summary_parts.append("Class Teacher")

            elif grp in ['HOD_ONLY', 'HOD']:
                dept_to_notify = user_dept
                if not dept_to_notify and user_role not in ['ADMIN', 'PRINCIPAL']:
                    tp = self._get_teacher_profile(u)
                    dept_to_notify = tp.department if tp else None
                if dept_to_notify:
                    for hu in self._resolve_hod_users_for_department(dept_to_notify):
                        if hu != u:
                            recipients.add(hu)
                    summary_parts.append(f"{dept_to_notify.code} HOD")
                else:
                    hod_qs = User.objects.filter(role='HOD', is_active=True)
                    if scoped_lvl_dept_ids is not None:
                        hod_qs = hod_qs.filter(
                            Q(hod_department_assignments__department_id__in=scoped_lvl_dept_ids, hod_department_assignments__is_active=True)
                            | Q(requested_department_id__in=scoped_lvl_dept_ids)
                            | Q(teacher_profile__department_id__in=scoped_lvl_dept_ids)
                            | Q(requested_department__isnull=True, academic_level=notice_level)
                        ).distinct()
                    for hu in hod_qs:
                        if hu != u:
                            recipients.add(hu)
                    summary_parts.append(f"{notice_level} HODs" if notice_level else "HODs")

            elif grp in ['DEPT_FACULTY', 'FACULTY']:
                dept_to_notify = user_dept
                if not dept_to_notify:
                    tp = self._get_teacher_profile(u)
                    dept_to_notify = tp.department if tp else None
                if target_class and user_role == 'TEACHER':
                    # Teachers teaching this class + department faculty
                    ta_teachers = TeacherAssignment.objects.filter(
                        academic_class=target_class, is_active=True
                    ).select_related('teacher__user')
                    for ta in ta_teachers:
                        if ta.teacher and ta.teacher.user and ta.teacher.user != u:
                            recipients.add(ta.teacher.user)
                if dept_to_notify:
                    dept_fac = TeacherProfile.objects.filter(
                        department=dept_to_notify, is_active=True
                    ).select_related('user')
                    for df in dept_fac:
                        if df.user and df.user != u:
                            recipients.add(df.user)
                    for hu in self._resolve_hod_users_for_department(dept_to_notify):
                        if hu != u:
                            recipients.add(hu)
                summary_parts.append("Department Faculty")

            elif grp == 'FULL_DEPARTMENT':
                if not user_dept:
                    return Response({'detail': 'Please select a department for Full Department announcements.'}, status=status.HTTP_400_BAD_REQUEST)
                dept_class_ids = matching_class_ids if (target_class or year_val or sem_val) else list(classes_qs.values_list('id', flat=True))
                if dept_class_ids:
                    enrolls = StudentAcademicEnrollment.objects.filter(
                        academic_class_id__in=dept_class_ids,
                        status__in=['ENROLLED', 'ACTIVE'],
                    ).select_related('student__user')
                    for e in enrolls:
                        if e.student and e.student.user and e.student.user != u:
                            recipients.add(e.student.user)
                for df in TeacherProfile.objects.filter(department=user_dept, is_active=True).select_related('user'):
                    if df.user and df.user != u:
                        recipients.add(df.user)
                for hu in self._resolve_hod_users_for_department(user_dept):
                    if hu != u:
                        recipients.add(hu)
                summary_parts.append(f"{user_dept.name} (Full Dept)")

            elif grp == 'DEPT_STUDENTS':
                if user_role not in ['HOD', 'ADMIN', 'PRINCIPAL'] and not u.is_superuser:
                    raise PermissionDenied("Only HOD or Admin can message all department students.")
                from common.utils import resolve_principal_scoped_department
                dept_to_notify = user_dept or (
                    resolve_principal_scoped_department(u, request=request)
                    if user_role in ['PRINCIPAL', 'ADMIN']
                    else resolve_safe_hod_department(u)
                )
                enr_qs = StudentAcademicEnrollment.objects.filter(
                    academic_class__is_active=True,
                    status__in=['ENROLLED', 'ACTIVE'],
                ).select_related('student__user')
                if target_class or year_val or sem_val:
                    enr_qs = enr_qs.filter(academic_class_id__in=matching_class_ids)
                elif dept_to_notify:
                    enr_qs = enr_qs.filter(academic_class__course__department=dept_to_notify)
                for e in enr_qs:
                    if e.student and e.student.user and e.student.user != u:
                        recipients.add(e.student.user)
                summary_parts.append(
                    f"{dept_to_notify.code} Students" if dept_to_notify else "Department Students"
                )

            elif grp == 'PRINCIPAL':
                for pu in User.objects.filter(role__in=['PRINCIPAL', 'ADMIN'], is_active=True):
                    if pu != u:
                        recipients.add(pu)
                summary_parts.append("Principal")

            elif grp == 'ALL_HODS':
                hod_qs = User.objects.filter(role='HOD', is_active=True)
                if scoped_lvl_dept_ids is not None:
                    hod_qs = hod_qs.filter(
                        Q(hod_department_assignments__department_id__in=scoped_lvl_dept_ids, hod_department_assignments__is_active=True)
                        | Q(requested_department_id__in=scoped_lvl_dept_ids)
                        | Q(teacher_profile__department_id__in=scoped_lvl_dept_ids)
                        | Q(requested_department__isnull=True, academic_level=notice_level)
                    ).distinct()
                for hu in hod_qs:
                    if hu != u:
                        recipients.add(hu)
                summary_parts.append(f"All {notice_level} HODs" if notice_level else "All HODs")

            elif grp == 'ALL_FACULTY':
                fac_qs = User.objects.filter(role__in=['TEACHER', 'HOD'], is_active=True)
                if scoped_lvl_dept_ids is not None:
                    fac_qs = fac_qs.filter(
                        Q(teacher_profile__department_id__in=scoped_lvl_dept_ids)
                        | Q(teacher_profile__department__isnull=True, teacher_profile__academic_level=notice_level)
                        | Q(hod_department_assignments__department_id__in=scoped_lvl_dept_ids, hod_department_assignments__is_active=True)
                        | Q(requested_department_id__in=scoped_lvl_dept_ids)
                        | Q(requested_department__isnull=True, teacher_profile__isnull=True, academic_level=notice_level)
                    ).distinct()
                for fu in fac_qs:
                    if fu != u:
                        recipients.add(fu)
                summary_parts.append(f"All {notice_level} Faculty" if notice_level else "All Faculty")

            elif grp == 'COLLEGE_ALL':
                if scoped_lvl_dept_ids is not None:
                    lvl_users = User.objects.filter(is_active=True).filter(
                        Q(role__in=['PRINCIPAL', 'ADMIN'])
                        | Q(student_profile__department_id__in=scoped_lvl_dept_ids)
                        | Q(student_profile__enrollments__academic_class__course__department_id__in=scoped_lvl_dept_ids, student_profile__enrollments__status__in=['ENROLLED', 'ACTIVE'])
                        | Q(teacher_profile__department_id__in=scoped_lvl_dept_ids)
                        | Q(teacher_profile__department__isnull=True, teacher_profile__academic_level=notice_level)
                        | Q(hod_department_assignments__department_id__in=scoped_lvl_dept_ids, hod_department_assignments__is_active=True)
                        | Q(requested_department_id__in=scoped_lvl_dept_ids)
                        | Q(requested_department__isnull=True, student_profile__isnull=True, teacher_profile__isnull=True, academic_level=notice_level)
                    ).distinct()
                else:
                    lvl_users = User.objects.filter(is_active=True)
                for au in lvl_users:
                    if au != u:
                        recipients.add(au)
                summary_parts.append(f"Entire {notice_level} Wing" if notice_level else "Entire Institution")

        target_summary = str(request.data.get('target_summary') or '').strip()
        if not target_summary:
            context_bits = []
            if user_dept:
                context_bits.append(user_dept.code or user_dept.name)
            if target_class:
                context_bits.append(str(target_class))
            elif year_val:
                context_bits.append(_format_year_label(year_val))
            if sem_val:
                context_bits.append(f"Sem {sem_val}")
            if summary_parts:
                context_bits.append(", ".join(dict.fromkeys(summary_parts)))
            target_summary = " · ".join(context_bits)[:200] or target_audience

        master_notice = Notification.objects.create(
            recipient=u,
            sender=u,
            title=title,
            message=message,
            notification_type=notif_type,
            is_read=True,
            status=status_val,
            priority=priority_val,
            is_pinned=is_pinned,
            target_audience=target_audience,
            target_summary=target_summary,
            due_date=due_date_val,
            year_number=year_val,
            semester_number=sem_val,
            academic_class=target_class,
            department=user_dept,
            academic_level=notice_level,
            scheduled_at=scheduled_at,
        )

        if status_val == 'DRAFT':
            return Response(self.get_serializer(master_notice).data, status=status.HTTP_201_CREATED)

        notifications_batch = [
            Notification(
                recipient=target_user,
                sender=u,
                title=title,
                message=message,
                notification_type=notif_type,
                is_read=False,
                status='PUBLISHED',
                priority=priority_val,
                is_pinned=is_pinned,
                target_audience=target_audience,
                target_summary=target_summary,
                due_date=due_date_val,
                year_number=year_val,
                semester_number=sem_val,
                academic_class=target_class,
                department=user_dept,
                academic_level=notice_level,
                scheduled_at=scheduled_at,
            )
            for target_user in recipients
        ]
        if notifications_batch:
            Notification.objects.bulk_create(notifications_batch)

        data = dict(self.get_serializer(master_notice).data)
        data['recipients_count'] = len(notifications_batch)
        return Response(data, status=status.HTTP_201_CREATED)

    def _enforce_notice_mutation_scope(self, user, notice, action_label="modify"):
        role = str(getattr(user, 'role', '') or '').upper()
        is_owner = bool(notice.sender_id and str(notice.sender_id) == str(user.id))
        if role == 'ADMIN' or getattr(user, 'is_superuser', False) or is_owner:
            return True
        if role == 'PRINCIPAL':
            raise exceptions.PermissionDenied(f"Principals have view-only oversight and cannot {action_label} notices created by other users.")
        if role == 'HOD':
            from common.utils import get_hod_managed_department_ids
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False)
            if not managed_ids:
                dept = resolve_safe_hod_department(user)
                managed_ids = {dept.id} if dept else set()
            notice_dept_id = notice.department_id or (
                notice.academic_class.course.department_id
                if (notice.academic_class and notice.academic_class.course)
                else None
            )
            if managed_ids and notice_dept_id in managed_ids:
                return True
            raise exceptions.PermissionDenied(f"You can only {action_label} notices belonging to your department.")
        raise exceptions.PermissionDenied(f"You can only {action_label} notices created by your account.")

    @action(detail=True, methods=['patch', 'post'], url_path='toggle-pin')
    def toggle_pin(self, request, pk=None):
        n = self.get_object()
        self._enforce_notice_mutation_scope(request.user, n, action_label="pin")
        n.is_pinned = not n.is_pinned
        n.save(update_fields=['is_pinned'])
        return Response({'is_pinned': n.is_pinned}, status=status.HTTP_200_OK)

    @action(detail=True, methods=['patch', 'post'], url_path='mark-read')
    def mark_read(self, request, pk=None):
        n = self.get_object()
        if n.recipient_id == request.user.id:
            n.is_read = True
            n.save(update_fields=['is_read'])
        return Response({'message': 'Marked as read', 'is_read': True}, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='mark-all-read')
    def mark_all_read(self, request):
        Notification.objects.filter(recipient=request.user, is_read=False).update(is_read=True)
        return Response({'message': 'All marked as read'}, status=status.HTTP_200_OK)

    def update(self, request, *args, **kwargs):
        notice = self.get_object()
        self._enforce_notice_mutation_scope(request.user, notice, action_label="edit")
        return super().update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        notice = self.get_object()
        user = request.user
        self._enforce_notice_mutation_scope(user, notice, action_label="delete")
        is_owner = str(notice.sender_id or '') == str(user.id)

        if is_owner:
            Notification.objects.filter(
                sender=user,
                title=notice.title,
                target_audience=notice.target_audience,
                department_id=notice.department_id,
                academic_level=notice.academic_level,
                created_at__date=notice.created_at.date(),
            ).delete()
        else:
            notice.delete()

        return Response(status=status.HTTP_204_NO_CONTENT)
