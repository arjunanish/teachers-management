import logging
import uuid
from django.db import transaction
from django.db.models import Q, Max
from django.utils import timezone
from django.shortcuts import get_object_or_404

from rest_framework import viewsets, status, generics
from rest_framework.views import APIView, PermissionDenied
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated

from faculty.views.utils import resolve_safe_hod_department, sync_batch_class_teachers
from common.permissions import IsHODUserRole, IsHODOrPrincipalReadOnly
from common.utils import (
    ensure_hod_teacher_profile,
    get_admin_enabled_semesters_for_class,
    get_hod_managed_departments,
    classify_language_department,
    resolve_hod_stream_context,
)
from common.models import AuditLog

from accounts.models import CustomUser
from academics.models import (
    Subject,
    AcademicClass,
    Department,
    DepartmentHODAssignment,
    CourseBasket,
    CourseBasketItem,
)
from students.models import (
    StudentMaster,
    StudentAcademicEnrollment,
    StudentSubjectEnrollment,
)
from notifications.models import Notification
from attendance.models import AttendanceSession, AttendanceRecord

from ..models import (
    TeacherProfile,
    TeacherAssignment,
    ClassTeacherAssignment,
    FacultyLeaveRequest,
    FacultyLeaveSubstitution,
    ApprovalStatusChoices,
)
from timetable.models import TimetableSlot
from ..serializers import (
    FacultyMemberSerializer,
    ClassTeacherAssignmentSerializer,
    TeacherProfileSerializer,
    HodDirectAddFacultySerializer,
)
from .leave_views import (
    _resolve_sub_record_context,
    expire_stale_leave_and_sub_notifications,
    _find_matching_base_slot,
    _send_notification,
)

logger = logging.getLogger(__name__)


class FacultyProfileListView(generics.ListAPIView):
    """
    GET /api/v1/faculty/profiles/
    Returns active faculty members scoped to the HOD's department.
    """
    permission_classes = [IsAuthenticated]
    serializer_class = FacultyMemberSerializer

    def get_queryset(self):
        user = self.request.user
        qs = (
            CustomUser.objects.filter(role=CustomUser.Role.TEACHER, is_active=True)
            .select_related('teacher_profile__department')
            .order_by('first_name', 'last_name')
        )

        if user.role in [CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN] or user.is_superuser:
            managed_depts = get_hod_managed_departments(user, raise_exception=False)
            if managed_depts:
                qs = qs.filter(Q(teacher_profile__department__in=managed_depts) | Q(headed_departments__in=managed_depts)).distinct()
            return qs

        if user.role == CustomUser.Role.HOD:
            managed_depts = get_hod_managed_departments(user, raise_exception=False)
            if not managed_depts:
                return CustomUser.objects.none()
            qs = qs.filter(Q(teacher_profile__department__in=managed_depts) | Q(headed_departments__in=managed_depts)).distinct()
            return qs

        return qs.filter(id=user.id)


class ClassTeacherAssignmentView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        role = getattr(user, 'role', '')
        if role not in [
            CustomUser.Role.ADMIN,
            CustomUser.Role.PRINCIPAL,
            CustomUser.Role.HOD,
            CustomUser.Role.TEACHER,
        ]:
            raise PermissionDenied("You are not authorized to view class teacher assignments.")

        dept = None
        managed_depts = []
        managed_dept_ids = set()
        if role == CustomUser.Role.HOD:
            managed_depts = get_hod_managed_departments(user, raise_exception=False)
            dept = managed_depts[0] if managed_depts else resolve_safe_hod_department(user)
            if not dept:
                return Response([], status=status.HTTP_200_OK)
            if not managed_depts:
                managed_depts = [dept]
            managed_dept_ids = {d.id for d in managed_depts}

            if all(classify_language_department(d).get('class_teacher_disabled') for d in managed_depts):
                return Response([], status=status.HTTP_200_OK)

        if managed_depts:
            for d_item in managed_depts:
                sync_batch_class_teachers(dept=d_item)
        else:
            sync_batch_class_teachers(dept=dept)

        from accounts.principal_portal_helpers import (
            normalize_academic_level_param,
            resolve_department_academic_level,
        )
        raw_lvl = request.query_params.get('academic_level') or request.query_params.get('level')
        level_filter = normalize_academic_level_param(raw_lvl, allow_all=True) if raw_lvl not in (None, '') else 'ALL'
        if level_filter == '__INVALID__':
            return Response(
                {"detail": "academic_level must be 'UG', 'PG', or 'ALL'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        def _class_level(ac_obj):
            if not ac_obj:
                return 'UG'
            if getattr(ac_obj, 'academic_level', None) == 'PG':
                return 'PG'
            c_dept = ac_obj.course.department if getattr(ac_obj, 'course', None) else None
            return resolve_department_academic_level(c_dept) if c_dept else (getattr(ac_obj, 'academic_level', 'UG') or 'UG')

        view_mode = str(request.query_params.get('view') or '').strip().lower()
        archived_param = str(
            request.query_params.get('archived')
            or request.query_params.get('include_archived')
            or 'false'
        ).strip().lower()
        today = timezone.localdate()

        if view_mode == 'batches':
            class_qs = AcademicClass.objects.select_related(
                'course__department',
                'academic_year',
                'class_teacher__user',
            ).order_by('-academic_year__start_date', 'course__code', '-year_number', '-id')

            if role == CustomUser.Role.HOD:
                class_qs = class_qs.filter(course__department_id__in=managed_dept_ids)
                _, _, scoped_course = resolve_hod_stream_context(user, request=request)
                if scoped_course:
                    class_qs = class_qs.filter(course=scoped_course)
            elif role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
                from common.utils import resolve_principal_scoped_department
                scoped_d = resolve_principal_scoped_department(user, request=request)
                dept_id = (
                    request.query_params.get('department')
                    or request.query_params.get('department_id')
                    or (scoped_d.id if scoped_d else None)
                )
                if dept_id and str(dept_id).isdigit():
                    class_qs = class_qs.filter(course__department_id=int(dept_id))

            ay_id_param = str(request.query_params.get('academic_year_id') or '').strip()
            yr_num_param = str(request.query_params.get('year_number') or '').strip()
            sem_param = str(request.query_params.get('semester') or request.query_params.get('semester_number') or '').strip()
            if ay_id_param.isdigit():
                class_qs = class_qs.filter(academic_year_id=int(ay_id_param))
            if yr_num_param.isdigit():
                class_qs = class_qs.filter(year_number=int(yr_num_param))
            elif role == CustomUser.Role.TEACHER:
                class_qs = class_qs.filter(
                    Q(class_teacher__user=user) | Q(class_teacher_mapping__faculty=user)
                ).distinct()

            # Group classes strictly by (course_id, academic_year_id) batch cohort
            batch_groups = {}
            all_class_ids = []
            for ac in class_qs:
                if not ac.course_id or not ac.academic_year_id:
                    continue
                if level_filter in ('UG', 'PG') and _class_level(ac) != level_filter:
                    continue
                key = (ac.course_id, ac.academic_year_id)
                batch_groups.setdefault(key, []).append(ac)
                all_class_ids.append(ac.id)

            assign_by_class = {}
            if all_class_ids:
                for assign in ClassTeacherAssignment.objects.filter(
                    academic_class_id__in=all_class_ids
                ).select_related('faculty', 'faculty__teacher_profile'):
                    assign_by_class[assign.academic_class_id] = assign

            enroll_counts_by_batch = {}
            if all_class_ids:
                enrolled_rows = StudentAcademicEnrollment.objects.filter(
                    academic_class_id__in=all_class_ids,
                    status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
                ).values('academic_class__course_id', 'academic_class__academic_year_id', 'student_id').distinct()
                for row in enrolled_rows:
                    b_key = (row['academic_class__course_id'], row['academic_class__academic_year_id'])
                    enroll_counts_by_batch[b_key] = enroll_counts_by_batch.get(b_key, 0) + 1

            batch_rows = []
            for key, ac_list in batch_groups.items():
                course = ac_list[0].course
                ay = ac_list[0].academic_year
                is_past_batch = bool(
                    getattr(ay, 'is_archived', False)
                    or (ay.end_date is not None and ay.end_date < today)
                )

                if archived_param in ('true', 'only', '1') and not is_past_batch:
                    continue
                if archived_param in ('false', '0', '') and is_past_batch:
                    continue

                enabled_sems = set()
                enabled_years = set()
                for ac in ac_list:
                    if not ac.is_active:
                        continue
                    valid_sems = [
                        int(s)
                        for s in (getattr(ac, 'active_semesters', None) or [])
                        if str(s).isdigit() and ((int(s) - 1) // 2 + 1) == (ac.year_number or 1)
                    ]
                    if valid_sems:
                        enabled_sems.update(valid_sems)
                        enabled_years.add(ac.year_number or 1)

                sorted_sems = sorted(enabled_sems)
                if sem_param.isdigit() and int(sem_param) not in sorted_sems:
                    continue
                rep_cls = sorted(
                    ac_list,
                    key=lambda c: (
                        1 if c.is_active else 0,
                        1 if [
                            s for s in (getattr(c, 'active_semesters', None) or [])
                            if str(s).isdigit() and ((int(s) - 1) // 2 + 1) == (c.year_number or 1)
                        ] else 0,
                        c.active_semester or 0,
                        c.year_number or 0,
                        c.id,
                    ),
                    reverse=True,
                )[0]

                # Resolve active Class Teacher (and any pending cross-stream approval request)
                assign = None
                for ac in ac_list:
                    if ac.id in assign_by_class:
                        assign = assign_by_class[ac.id]
                        break

                is_pending_ct = bool(assign and getattr(assign, 'approval_status', 'APPROVED') == 'PENDING')
                pending_fac_user = assign.faculty if (assign and is_pending_ct) else None
                pending_fac_name = (
                    (pending_fac_user.get_full_name() or pending_fac_user.username)
                    if pending_fac_user
                    else None
                )

                fac_user = (assign.faculty if (assign and not is_pending_ct and getattr(assign, 'approval_status', 'APPROVED') == 'APPROVED') else None) or (
                    rep_cls.class_teacher.user if getattr(rep_cls, 'class_teacher', None) else None
                )
                fac_profile = None
                if fac_user:
                    fac_profile = (
                        getattr(fac_user, 'teacher_profile', None)
                        or TeacherProfile.objects.filter(user=fac_user).first()
                    )
                elif getattr(rep_cls, 'class_teacher', None):
                    fac_profile = rep_cls.class_teacher
                    fac_user = getattr(fac_profile, 'user', None)

                fac_name = None
                if fac_user:
                    fac_name = (
                        f"{getattr(fac_user, 'first_name', '')} {getattr(fac_user, 'last_name', '')}".strip()
                        or fac_user.username
                    )

                assigned_dt = None
                if assign:
                    dt_val = getattr(assign, 'updated_at', None) or getattr(assign, 'created_at', None)
                    if dt_val:
                        assigned_dt = dt_val.strftime('%d %b %Y')

                batch_rows.append({
                    "batch_key": f"{course.id}-{ay.id}",
                    "course_id": course.id,
                    "course_name": course.name,
                    "course_code": course.code,
                    "department_id": course.department_id,
                    "department_name": course.department.name if getattr(course, 'department', None) else '',
                    "department_code": course.department.code if getattr(course, 'department', None) else '',
                    "academic_level": _class_level(rep_cls),
                    "academic_year_id": ay.id,
                    "academic_year_name": ay.name,
                    "start_date": ay.start_date.isoformat() if ay.start_date else None,
                    "end_date": ay.end_date.isoformat() if ay.end_date else None,
                    "is_archived": is_past_batch,
                    "is_current": bool(getattr(ay, 'is_current', False)),
                    "academic_class_id": rep_cls.id,
                    "class_name": str(rep_cls),
                    "year_number": max(enabled_years) if enabled_years else rep_cls.year_number,
                    "active_semester": max(sorted_sems) if sorted_sems else rep_cls.active_semester,
                    "enabled_semesters": sorted_sems,
                    "students_count": enroll_counts_by_batch.get(key, 0),
                    "assignment_id": assign.id if assign else None,
                    "faculty_id": str(fac_user.id) if fac_user else None,
                    "faculty_profile_id": fac_profile.id if fac_profile else None,
                    "faculty_name": fac_name,
                    "designation": getattr(fac_profile, 'designation', 'Assistant Professor') if fac_profile else None,
                    "employee_id": getattr(fac_profile, 'employee_id', '') if fac_profile else '',
                    "assigned_date": assigned_dt,
                    "approval_status": getattr(assign, 'approval_status', 'APPROVED') if assign else 'APPROVED',
                    "source_stream": getattr(assign, 'source_stream', '') if assign else '',
                    "pending_faculty_name": pending_fac_name,
                })

            batch_rows.sort(
                key=lambda r: (
                    1 if r["is_current"] else 0,
                    r["start_date"] or "",
                    r["academic_year_id"],
                ),
                reverse=True,
            )
            return Response(batch_rows, status=status.HTTP_200_OK)

        qs = ClassTeacherAssignment.objects.select_related(
            'academic_class__course__department',
            'academic_class__academic_year',
            'faculty',
        )
        if archived_param in ('true', 'only', '1'):
            qs = qs.filter(
                Q(academic_class__academic_year__is_archived=True)
                | Q(academic_class__academic_year__end_date__lt=today)
            )
        elif archived_param in ('false', '0', ''):
            qs = qs.filter(academic_class__academic_year__is_archived=False).filter(
                Q(academic_class__academic_year__end_date__isnull=True)
                | Q(academic_class__academic_year__end_date__gte=today)
            )

        if role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            from common.utils import resolve_principal_scoped_department
            scoped_d = resolve_principal_scoped_department(user, request=request)
            dept_id = (
                request.query_params.get('department')
                or request.query_params.get('department_id')
                or (scoped_d.id if scoped_d else None)
            )
            if dept_id and str(dept_id).isdigit():
                qs = qs.filter(academic_class__course__department_id=int(dept_id))
            assignments = list(qs.all())
        elif role == CustomUser.Role.HOD:
            assignments = list(qs.filter(academic_class__course__department_id__in=managed_dept_ids))
        else:
            from common.utils import get_admin_enabled_semesters_for_class
            raw_assignments = list(qs.filter(faculty=user))
            if archived_param in ('true', 'only', '1'):
                assignments = raw_assignments
            else:
                enabled_by_batch = {}
                for row in raw_assignments:
                    ac = row.academic_class
                    if not ac:
                        continue
                    b_key = (ac.course_id, ac.academic_year_id)
                    if ac.is_active and get_admin_enabled_semesters_for_class(ac, role_key='CLASS_TEACHER'):
                        enabled_by_batch.setdefault(b_key, []).append(row)

                filtered = []
                seen_unconfigured_batches = set()
                for row in raw_assignments:
                    ac = row.academic_class
                    if not ac:
                        continue
                    b_key = (ac.course_id, ac.academic_year_id)
                    if enabled_by_batch.get(b_key):
                        if row in enabled_by_batch[b_key]:
                            filtered.append(row)
                    elif b_key not in seen_unconfigured_batches:
                        seen_unconfigured_batches.add(b_key)
                        filtered.append(row)
                filtered.sort(
                    key=lambda r: (
                        1 if get_admin_enabled_semesters_for_class(r.academic_class, role_key='CLASS_TEACHER') else 0,
                        max(get_admin_enabled_semesters_for_class(r.academic_class, role_key='CLASS_TEACHER') or [0]),
                        getattr(r.academic_class, 'year_number', 0) or 0,
                    ),
                    reverse=True,
                )
                assignments = filtered

        if level_filter in ('UG', 'PG'):
            assignments = [
                a for a in assignments
                if _class_level(getattr(a, 'academic_class', None)) == level_filter
            ]

        serializer = ClassTeacherAssignmentSerializer(assignments, many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)

    def post(self, request):
        user = request.user
        if user.role not in [CustomUser.Role.HOD, CustomUser.Role.ADMIN]:
            raise PermissionDenied("Only HODs and Institutional Admins can assign class teachers.")

        academic_class_id = request.data.get('academic_class_id')
        faculty_id = str(request.data.get('faculty_id', '')).strip()

        if not academic_class_id or not faculty_id:
            return Response(
                {"detail": "Both academic_class_id and faculty_id are required."},
                status=status.HTTP_400_BAD_REQUEST
            )

        academic_class = None
        if str(academic_class_id).isdigit():
            academic_class = AcademicClass.objects.filter(id=int(academic_class_id)).select_related(
                'course__department', 'academic_year'
            ).first()
        if not academic_class:
            return Response({"detail": "Academic Class not found."}, status=status.HTTP_404_NOT_FOUND)

        dept = None
        managed_dept_ids = set()
        if user.role == CustomUser.Role.HOD:
            managed_depts = get_hod_managed_departments(user, raise_exception=False)
            dept = managed_depts[0] if managed_depts else resolve_safe_hod_department(user)
            if not dept:
                raise PermissionDenied("Active HOD department could not be resolved.")
            if classify_language_department(dept).get('class_teacher_disabled'):
                raise PermissionDenied("Class Teacher assignment is disabled for Second Language departments.")
            managed_dept_ids = {d.id for d in managed_depts} if managed_depts else {dept.id}
            if academic_class.course.department_id not in managed_dept_ids:
                raise PermissionDenied("You cannot assign class teachers for cohorts outside your department.")

        today = timezone.localdate()
        ay = academic_class.academic_year
        if ay and (getattr(ay, 'is_archived', False) or (ay.end_date is not None and ay.end_date < today)):
            return Response(
                {"detail": "Historical/archived batches are locked and cannot be reassigned."},
                status=status.HTTP_400_BAD_REQUEST
            )

        faculty_user = None
        teacher_profile = None

        if faculty_id.isdigit():
            teacher_profile = TeacherProfile.objects.filter(id=int(faculty_id)).select_related('user', 'department').first()
            if teacher_profile:
                faculty_user = teacher_profile.user

        if not faculty_user:
            try:
                uuid_obj = uuid.UUID(faculty_id)
                faculty_user = CustomUser.objects.filter(id=uuid_obj).first()
                if faculty_user:
                    teacher_profile = TeacherProfile.objects.filter(user=faculty_user).select_related('department').first()
            except ValueError:
                pass

        if not faculty_user or faculty_user.role not in [CustomUser.Role.TEACHER, CustomUser.Role.HOD]:
            return Response(
                {"detail": f"Faculty record #{faculty_id} could not be resolved to an active teacher."},
                status=status.HTTP_400_BAD_REQUEST
            )

        if user.role == CustomUser.Role.HOD and managed_dept_ids:
            fac_dept_id = teacher_profile.department_id if teacher_profile else getattr(faculty_user, 'department_id', None)
            if fac_dept_id and fac_dept_id not in managed_dept_ids:
                raise PermissionDenied("Selected faculty member belongs to a different department.")

        source_stream = str(request.data.get('source_stream') or '').strip().upper()
        route_for_approval = bool(request.data.get('route_for_approval', False))
        class_course_blob = (
            f"{getattr(academic_class.course, 'code', '')} {getattr(academic_class.course, 'name', '')}"
            if academic_class and academic_class.course
            else ""
        ).upper()
        is_lit_cohort = 'LIT' in class_course_blob
        requires_cross_stream_approval = route_for_approval or (
            is_lit_cohort and source_stream in ('COMM_ENGLISH', 'BA_CE', 'COUNTERPART_ENGLISH')
        )

        try:
            with transaction.atomic():
                if requires_cross_stream_approval:
                    assignment, created = ClassTeacherAssignment.objects.update_or_create(
                        academic_class=academic_class,
                        defaults={
                            'faculty': faculty_user,
                            'approval_status': 'PENDING',
                            'source_department': teacher_profile.department if teacher_profile else getattr(academic_class.course, 'department', None),
                            'source_stream': source_stream or 'COMM_ENGLISH',
                            'approved_by': None,
                            'approval_date': None,
                        }
                    )
                else:
                    assignment, created = ClassTeacherAssignment.objects.update_or_create(
                        academic_class=academic_class,
                        defaults={
                            'faculty': faculty_user,
                            'approval_status': 'APPROVED',
                            'source_department': teacher_profile.department if teacher_profile else None,
                            'source_stream': source_stream,
                            'approved_by': user,
                            'approval_date': timezone.now(),
                        }
                    )

                    if teacher_profile and hasattr(academic_class, 'class_teacher'):
                        academic_class.class_teacher = teacher_profile
                        academic_class.save(update_fields=['class_teacher'])

                    sibling_classes = AcademicClass.objects.filter(
                        course_id=academic_class.course_id,
                        academic_year_id=academic_class.academic_year_id
                    ).exclude(pk=academic_class.pk)

                    for sib in sibling_classes:
                        ClassTeacherAssignment.objects.update_or_create(
                            academic_class=sib,
                            defaults={
                                'faculty': faculty_user,
                                'approval_status': 'APPROVED',
                                'source_department': teacher_profile.department if teacher_profile else None,
                                'source_stream': source_stream,
                                'approved_by': user,
                                'approval_date': timezone.now(),
                            }
                        )
                        if teacher_profile and hasattr(sib, 'class_teacher'):
                            sib.class_teacher = teacher_profile
                            sib.save(update_fields=['class_teacher'])

            faculty_name = faculty_user.get_full_name() or faculty_user.username
            desig = getattr(teacher_profile, 'designation', 'Assistant Professor') if teacher_profile else 'Assistant Professor'

            return Response({
                "id": assignment.id,
                "academic_class": academic_class.id,
                "academic_year_id": academic_class.academic_year_id,
                "academic_year_name": academic_class.academic_year.name if academic_class.academic_year else "",
                "class_name": str(academic_class),
                "faculty_id": str(faculty_user.id),
                "faculty_profile_id": teacher_profile.id if teacher_profile else None,
                "faculty_name": faculty_name,
                "designation": desig,
                "approval_status": assignment.approval_status,
                "source_stream": assignment.source_stream,
                "status": "Pending Approval" if requires_cross_stream_approval else "Assigned",
                "message": (
                    f"Class teacher request for {faculty_name} routed for approval on {academic_class.course.name}."
                    if requires_cross_stream_approval
                    else f"Successfully assigned {faculty_name} as Class Teacher for {academic_class.academic_year.name if academic_class.academic_year else 'this'} batch."
                )
            }, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)

        except Exception as err:
            logger.error("Class teacher assignment database error: %s", err, exc_info=True)
            return Response(
                {"detail": "A database error occurred while processing the assignment."},
                status=status.HTTP_400_BAD_REQUEST
            )


class HODDepartmentCodeUpdateView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        if getattr(request.user, 'role', None) != CustomUser.Role.HOD:
            raise PermissionDenied("Only active Heads of Department can access department verification codes.")
        dept = resolve_safe_hod_department(request.user)
        if not dept:
            return Response(
                {"detail": "You are not an active HOD for any department."},
                status=status.HTTP_403_FORBIDDEN
            )
        return Response({
            "department_id": dept.id,
            "department_name": dept.name,
            "code": dept.code
        }, status=status.HTTP_200_OK)

    def post(self, request):
        if getattr(request.user, 'role', None) == CustomUser.Role.PRINCIPAL:
            return Response(
                {"detail": "Principals have view-only access and cannot update department verification codes."},
                status=status.HTTP_403_FORBIDDEN
            )
        if getattr(request.user, 'role', None) != CustomUser.Role.HOD:
            raise PermissionDenied("Only active Heads of Department can update department verification codes.")
        dept = resolve_safe_hod_department(request.user)
        if not dept:
            return Response(
                {"detail": "You are not authorized to update department codes."},
                status=status.HTTP_403_FORBIDDEN
            )

        new_code = request.data.get('code', '').strip().upper()
        if not new_code:
            return Response(
                {"code": "Verification code cannot be empty."},
                status=status.HTTP_400_BAD_REQUEST
            )

        collision = Department.objects.filter(code__iexact=new_code, is_active=True).exclude(id=dept.id).first()
        if collision:
            return Response(
                {"code": f"The code '{new_code}' is already used by '{collision.name}'."},
                status=status.HTTP_400_BAD_REQUEST
            )

        dept.code = new_code
        dept.save(update_fields=['code', 'updated_at'] if hasattr(Department, 'updated_at') else ['code'])

        return Response({
            "message": f"Department verification code updated to '{dept.code}'.",
            "department_id": dept.id,
            "department_name": dept.name,
            "code": dept.code
        }, status=status.HTTP_200_OK)


class HODDashboardSummaryView(APIView):
    permission_classes = [IsAuthenticated, IsHODOrPrincipalReadOnly]

    def get(self, request):
        user = request.user
        today = timezone.localdate()

        all_managed_depts = get_hod_managed_departments(
            user,
            raise_exception=False,
            ignore_scoped_header=True,
        )
        scoped_depts = get_hod_managed_departments(
            user,
            raise_exception=True,
            request=request,
        )
        dept = scoped_depts[0] if scoped_depts else resolve_safe_hod_department(user, request=request)
        if not dept:
            return Response({"detail": "Active HOD department could not be resolved."}, status=status.HTTP_403_FORBIDDEN)
        target_depts = scoped_depts if scoped_depts else [dept]

        from academics.models import Course
        dept_courses_qs = Course.objects.filter(department__in=target_depts, is_active=True).order_by('code')
        dept_courses = [
            {
                "id": c.id,
                "code": c.code,
                "name": c.name,
                "department_id": c.department_id,
                "stream_key": "LITERATURE" if "LIT" in f"{c.code} {c.name}".upper() else "COMM_ENGLISH",
            }
            for c in dept_courses_qs
        ]
        lang_meta = classify_language_department(dept, courses=list(dept_courses_qs))

        teachers_qs = TeacherProfile.objects.filter(department__in=target_depts).select_related('user').distinct()
        total_teachers = teachers_qs.count()
        if hasattr(TeacherProfile, 'is_active'):
            active_teachers = teachers_qs.filter(is_active=True).count()
        else:
            active_teachers = teachers_qs.filter(user__account_status='ACTIVE').count()

        students_qs = StudentMaster.objects.filter(department__in=target_depts).distinct()
        if hasattr(StudentMaster, 'academic_status'):
            total_students = students_qs.filter(academic_status='ACTIVE').count()
        elif hasattr(StudentMaster, 'is_active'):
            total_students = students_qs.filter(is_active=True).count()
        else:
            total_students = students_qs.count()

        subjects_qs = (
            Subject.objects.filter(course__department__in=target_depts)
            if hasattr(Subject, 'course')
            else Subject.objects.filter(department__in=target_depts)
        ).distinct()
        total_subjects = subjects_qs.count()

        pending_teachers_qs = (
            TeacherProfile.objects.filter(
                department__in=target_depts,
                user__account_status='PENDING'
            ).select_related('user').distinct().order_by('-created_at')
            if hasattr(TeacherProfile, 'created_at')
            else TeacherProfile.objects.filter(
                department__in=target_depts,
                user__account_status='PENDING'
            ).select_related('user').distinct()
        )

        cross_dept_pending_qs = TeacherAssignment.objects.filter(
            approval_status='PENDING'
        ).filter(
            Q(target_department__in=target_depts) |
            Q(target_department__isnull=True, teacher__department__in=target_depts)
        ).select_related(
            'teacher__user',
            'academic_class__course__department',
            'target_department',
            'target_course',
            'subject',
            'course_basket_item'
        ).distinct().order_by('-created_at', '-id')
        ct_pending_count = ClassTeacherAssignment.objects.filter(
            approval_status='PENDING'
        ).filter(
            Q(academic_class__course__department__in=target_depts) |
            Q(source_department__in=target_depts)
        ).distinct().count()
        cross_sub_pending_qs = FacultyLeaveSubstitution.objects.filter(
            is_cross_department=True,
            target_hod_status='PENDING',
            target_department__in=target_depts,
        ).exclude(
            leave_request__hod_status=ApprovalStatusChoices.REJECTED
        ).exclude(
            leave_request__principal_status=ApprovalStatusChoices.REJECTED
        ).select_related(
            'leave_request__requester__user',
            'leave_request__requester__department',
            'substitute_teacher__user',
        ).distinct().order_by('-id')
        cross_dept_pending_count = cross_dept_pending_qs.count() + ct_pending_count + cross_sub_pending_qs.count()

        pending_leaves_qs = FacultyLeaveRequest.objects.filter(
            requester__department__in=target_depts,
            hod_status=ApprovalStatusChoices.PENDING,
        ).select_related('requester__user').distinct().order_by('-created_at', '-id')
        pending_leaves_count = pending_leaves_qs.count()

        pending_count = pending_teachers_qs.count() + cross_dept_pending_count + pending_leaves_count

        pending_items = []
        for p in pending_teachers_qs[:5]:
            pending_items.append({
                "id": str(p.id),
                "user_id": str(p.user.id),
                "item_type": "TEACHER",
                "is_cross_dept": False,
                "request_type": "Teacher registration",
                "submitted_by": p.user.get_full_name() or p.user.username,
                "meta": f"Application · {p.created_at.strftime('%b %d') if hasattr(p, 'created_at') and p.created_at else 'Recent'}",
                "status": "New"
            })

        for ta in cross_dept_pending_qs[:5]:
            req_dept = (
                ta.academic_class.course.department.name
                if (ta.academic_class and ta.academic_class.course and ta.academic_class.course.department)
                else "External Department"
            )
            sub_code = ta.subject.code if ta.subject else (ta.course_basket_item.code if ta.course_basket_item else "Paper")
            t_name = ta.teacher.user.get_full_name() or ta.teacher.user.username
            pending_items.append({
                "id": str(ta.id),
                "item_type": "CROSS_DEPT",
                "request_type": f"Cross-Dept Teaching ({sub_code})",
                "submitted_by": f"{t_name} (Requested by {req_dept})",
                "meta": f"Teaching Request · {ta.created_at.strftime('%b %d') if hasattr(ta, 'created_at') and ta.created_at else 'Recent'}",
                "status": "Pending",
                "is_cross_dept": True
            })

        for csub in cross_sub_pending_qs[:5]:
            sub_t = csub.substitute_teacher
            sub_t_name = (sub_t.user.get_full_name() or sub_t.user.username) if (sub_t and sub_t.user) else "Faculty"
            req_dept_obj = getattr(getattr(csub.leave_request, 'requester', None), 'department', None)
            req_dept = req_dept_obj.name if req_dept_obj else "External Department"
            pending_items.append({
                "id": f"sub-{csub.id}",
                "item_type": "CROSS_DEPT",
                "type_key": "CROSS_DEPT_SUBSTITUTION",
                "request_type": f"Cross-Dept Substitution (P{csub.period})",
                "submitted_by": f"{sub_t_name} (Requested by {req_dept})",
                "meta": f"{csub.date.isoformat() if csub.date else ''} · {csub.subject_name or 'Class'}",
                "status": "Draft",
                "is_cross_dept": True
            })

        for lr in pending_leaves_qs[:5]:
            req_name = (
                (lr.requester.user.get_full_name() or lr.requester.user.username)
                if (lr.requester and lr.requester.user)
                else "Faculty"
            )
            pending_items.append({
                "id": str(lr.id),
                "item_type": "LEAVE",
                "is_cross_dept": False,
                "request_type": f"Leave Request ({lr.get_leave_type_display()})",
                "submitted_by": req_name,
                "meta": f"{lr.from_date.strftime('%b %d')} - {lr.to_date.strftime('%b %d')} · {lr.days}d",
                "status": "Pending",
            })

        late_comers = []
        try:
            late_filter = (
                Q(session__assignment__academic_class__course__department=dept) |
                Q(session__academic_class__course__department=dept) |
                Q(enrollment__student__department=dept)
            )

            late_records = AttendanceRecord.objects.filter(
                late_filter,
                session__session_date=today,
                status='LATE'
            ).select_related(
                'enrollment__student__user',
                'enrollment__academic_class__course',
                'enrollment__academic_class__academic_year',
                'session__assignment__academic_class__course',
                'session__assignment__academic_class__academic_year',
                'session__academic_class__course',
                'session__academic_class__academic_year'
            ).order_by('-id')[:5]

            for r in late_records:
                cls_obj = r.session.academic_class or (r.session.assignment.academic_class if r.session and r.session.assignment else None) or (r.enrollment.academic_class if r.enrollment else None)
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

                arr_time = r.late_time.strftime("%I:%M %p").lstrip('0') if r.late_time else (r.created_at.strftime("%I:%M %p").lstrip('0') if hasattr(r, 'created_at') and r.created_at else "Late")
                student_user = r.enrollment.student.user if hasattr(r, 'enrollment') and r.enrollment else None
                student_name = (student_user.get_full_name() or student_user.username) if student_user else "Student"
                display = f"{student_name} — {cohort_display} · Late at {arr_time}"

                late_comers.append({
                    "id": str(r.enrollment.student.id) if r.enrollment else str(r.id),
                    "name": student_name,
                    "course_code": course_code,
                    "course_name": course_name,
                    "class_name": class_name,
                    "year_of_study": year_of_study,
                    "admission_batch": admission_batch,
                    "semester_number": sem_num,
                    "semester": semester,
                    "cohort_display": cohort_display,
                    "academic_class_id": academic_class_id,
                    "time": arr_time,
                    "arrival_time": arr_time,
                    "late_time": r.late_time.strftime("%H:%M") if r.late_time else None,
                    "display": display
                })
        except Exception:
            pass

        semester_attendance = []
        total_records_all = 0
        present_records_all = 0
        batch_cohorts = []
        try:
            batches = (
                AcademicClass.objects.filter(course__department=dept, is_active=True)
                .order_by()
                .values('course_id', 'academic_year_id')
                .distinct()
            )

            for b in batches:
                c_id, ay_id = b['course_id'], b['academic_year_id']
                b_classes = AcademicClass.objects.filter(
                    course_id=c_id,
                    academic_year_id=ay_id,
                    is_active=True
                ).select_related('course', 'academic_year')

                max_b_sem = (
                    CourseBasket.objects.filter(
                        academic_class__in=b_classes,
                        is_active=True
                    ).aggregate(max_sem=Max('semester_number'))['max_sem']
                )

                latest_cls = None
                if max_b_sem:
                    latest_basket = CourseBasket.objects.filter(
                        academic_class__in=b_classes,
                        semester_number=max_b_sem,
                        is_active=True
                    ).select_related('academic_class').first()
                    if latest_basket:
                        latest_cls = latest_basket.academic_class

                if not latest_cls:
                    latest_cls = b_classes.order_by('-year_number').first()

                if not latest_cls:
                    continue

                latest_sem = (
                    max_b_sem or
                    getattr(latest_cls, 'current_semester', None) or
                    (latest_cls.year_number * 2 - 1 if hasattr(latest_cls, 'year_number') else 1)
                )

                batch_cohorts.append({
                    'class': latest_cls,
                    'batch_classes': b_classes,
                    'course': latest_cls.course,
                    'academic_year': latest_cls.academic_year,
                    'semester_number': latest_sem,
                    'year_number': latest_cls.year_number,
                })

            batch_cohorts.sort(key=lambda x: x['semester_number'])

            seen_labels = set()
            multiple_courses = len({c['course'].id for c in batch_cohorts}) > 1

            for cohort in batch_cohorts:
                ac = cohort['class']
                sem_num = cohort['semester_number']
                sem_label = f"Semester {sem_num}"
                if multiple_courses or sem_label in seen_labels:
                    sem_label = f"Semester {sem_num} ({ac.course.code})"
                seen_labels.add(sem_label)

                records = AttendanceRecord.objects.filter(
                    Q(session__assignment__academic_class=ac) |
                    Q(session__academic_class=ac)
                )
                tot = records.count()
                pres = records.filter(status__in=['PRESENT', 'LATE']).count()
                rate = round((pres / tot * 100), 1) if tot > 0 else 0.0

                semester_attendance.append({
                    "id": ac.id,
                    "label": sem_label,
                    "semester_number": sem_num,
                    "batch": ac.academic_year.name if ac.academic_year else "",
                    "course_code": ac.course.code if ac.course else "",
                    "percentage": rate
                })
                total_records_all += tot
                present_records_all += pres
        except Exception:
            pass

        avg_attendance = round((present_records_all / total_records_all * 100), 1) if total_records_all > 0 else 0.0

        notices = []
        try:
            expire_stale_leave_and_sub_notifications(today=today)
            expired_leave_q = Q(
                notification_type=Notification.NotificationType.SYSTEM,
                due_date__lt=today,
            ) & (Q(title__icontains='Leave') | Q(title__icontains='Substitute'))
            notices_qs = (
                Notification.objects.filter(status='PUBLISHED')
                .filter(
                    Q(recipient=user)
                    | Q(sender=user)
                    | Q(department=dept)
                    | Q(academic_class__course__department=dept)
                    | Q(
                        sender__role__in=[CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN],
                        target_audience__in=['COLLEGE_ALL', 'ALL_HODS', 'ALL_FACULTY'],
                    )
                )
                .exclude(
                    notification_type__in=[
                        Notification.NotificationType.MARKS_PUBLISHED,
                        Notification.NotificationType.ATTENDANCE_SHORTAGE,
                    ]
                )
                .exclude(expired_leave_q)
                .select_related('sender')
                .order_by('-is_pinned', '-created_at', '-id')[:60]
            )
            seen_hod_notices = set()
            for n in notices_qs:
                dedup_key = (
                    (n.title or '').strip(),
                    n.sender_id,
                    (n.message or '').strip()[:120],
                )
                if dedup_key in seen_hod_notices:
                    continue
                seen_hod_notices.add(dedup_key)
                s_name = (
                    f"{n.sender.first_name} {n.sender.last_name}".strip() or n.sender.username
                    if n.sender
                    else "Academic Administration"
                )
                notices.append({
                    "id": str(n.id),
                    "title": getattr(n, 'title', 'Department Notice'),
                    "message": getattr(n, 'message', ''),
                    "sender_name": s_name,
                    "priority": getattr(n, 'priority', 'NORMAL'),
                    "is_pinned": bool(getattr(n, 'is_pinned', False)),
                    "notification_type": getattr(n, 'notification_type', 'ANNOUNCEMENT'),
                    "target_summary": getattr(n, 'target_summary', ''),
                    "due_date": n.due_date.isoformat() if getattr(n, 'due_date', None) else None,
                    "date": n.created_at.strftime("%d-%m-%Y") if hasattr(n, 'created_at') and n.created_at else "Active",
                })
                if len(notices) >= 6:
                    break
        except Exception as err:
            logger.warning("HOD dashboard notices query error: %s", err)

        activity_events = []
        try:
            sessions = AttendanceSession.objects.filter(
                assignment__academic_class__course__department=dept
            ).select_related(
                'assignment__academic_class',
                'assignment__subject',
                'assignment__teacher__user'
            ).order_by('-created_at', '-id')[:4]

            for s in sessions:
                cls_name = str(s.assignment.academic_class) if s.assignment and s.assignment.academic_class else "Class"
                sub_name = s.assignment.subject.name if s.assignment and s.assignment.subject else ""
                teacher_name = (
                    (s.assignment.teacher.user.get_full_name() or s.assignment.teacher.user.username)
                    if s.assignment and s.assignment.teacher and s.assignment.teacher.user
                    else "Faculty"
                )
                ts = s.created_at or timezone.now()
                activity_events.append((ts, {
                    "id": f"att-{s.id}",
                    "type": "attendance",
                    "title": f"{cls_name} attendance submitted",
                    "subtitle": f"{teacher_name}" + (f" · {sub_name}" if sub_name else "") + f" · {s.session_date}",
                    "timestamp": ts.isoformat(),
                }))
        except Exception as err:
            logger.warning("HOD dashboard attendance activity error: %s", err)

        try:
            dept_leaves_act = FacultyLeaveRequest.objects.filter(
                requester__department=dept
            ).select_related('requester__user').order_by('-updated_at', '-id')[:4]
            for lv in dept_leaves_act:
                req_name = (
                    (lv.requester.user.get_full_name() or lv.requester.user.username)
                    if (lv.requester and lv.requester.user)
                    else "Faculty"
                )
                if lv.hod_status == ApprovalStatusChoices.APPROVED:
                    act_title = f"Leave approved for {req_name}"
                elif lv.hod_status == ApprovalStatusChoices.REJECTED:
                    act_title = f"Leave declined for {req_name}"
                else:
                    act_title = f"Leave requested by {req_name}"
                ts = lv.hod_reviewed_at or lv.updated_at or lv.created_at or timezone.now()
                activity_events.append((ts, {
                    "id": f"leave-{lv.id}",
                    "type": "leave",
                    "title": act_title,
                    "subtitle": f"{lv.get_leave_type_display()} · {lv.from_date} to {lv.to_date} ({lv.days}d)",
                    "timestamp": ts.isoformat(),
                }))
        except Exception as err:
            logger.warning("HOD dashboard leave activity error: %s", err)

        for p in pending_teachers_qs[:3]:
            ts = getattr(p, 'created_at', None) or timezone.now()
            activity_events.append((ts, {
                "id": f"reg-{p.id}",
                "type": "registration",
                "title": "Teacher registration received",
                "subtitle": f"{p.user.get_full_name() or p.user.username} · Awaiting review",
                "timestamp": ts.isoformat(),
            }))

        try:
            recent_regs = StudentSubjectEnrollment.objects.filter(
                course_basket_item__course_basket__academic_class__course__department=dept,
                status=StudentSubjectEnrollment.Status.REGISTERED,
            ).select_related(
                'student_academic_enrollment__student__user',
                'course_basket_item__subject',
            ).order_by('-updated_at', '-id')[:3]
            for reg in recent_regs:
                stu = getattr(getattr(reg, 'student_academic_enrollment', None), 'student', None)
                stu_user = stu.user if stu and stu.user else None
                stu_name = (stu_user.get_full_name() or stu_user.username) if stu_user else "Student"
                subj = getattr(reg.course_basket_item, 'subject', None) if reg.course_basket_item else None
                subj_label = subj.name if subj else "Course"
                ts = getattr(reg, 'updated_at', None) or getattr(reg, 'created_at', None) or timezone.now()
                activity_events.append((ts, {
                    "id": f"enroll-{reg.id}",
                    "type": "registration",
                    "title": f"Course registration: {subj_label}",
                    "subtitle": f"{stu_name} · Registered",
                    "timestamp": ts.isoformat(),
                }))
        except Exception as err:
            logger.warning("HOD dashboard enrollment activity error: %s", err)

        activity_events.sort(key=lambda pair: pair[0], reverse=True)
        recent_activity = [evt for _, evt in activity_events[:6]]

        # Build Today's Timetable strictly from active TimetableSlots and Admin-enabled classes/semesters
        timetable_data = {}
        try:
            weekday_map = {0: 'MON', 1: 'TUE', 2: 'WED', 3: 'THU', 4: 'FRI', 5: 'SAT', 6: 'SUN'}
            today_code = weekday_map.get(today.weekday(), 'MON')

            dept_classes = (
                AcademicClass.objects.filter(course__department=dept, is_active=True)
                .select_related('academic_year', 'course')
                .order_by('year_number', 'academic_year__start_date', 'id')
            )
            enabled_class_ids = []
            for ac in dept_classes:
                if get_admin_enabled_semesters_for_class(ac, role_key='HOD'):
                    enabled_class_ids.append(ac.id)

            if enabled_class_ids:
                slots_qs = (
                    TimetableSlot.objects.filter(
                        is_active=True,
                        period__day_of_week=today_code,
                        period__is_break=False,
                        academic_class_id__in=enabled_class_ids,
                    )
                    .select_related(
                        'period',
                        'academic_class__academic_year',
                        'teacher_assignment__subject',
                        'teacher_assignment__course_basket_item__course_basket',
                        'course_basket_item__subject',
                        'course_basket_item__course_basket',
                    )
                    .order_by('academic_class__year_number', 'period__period_number', 'id')
                )
            else:
                slots_qs = TimetableSlot.objects.none()

            enabled_sems_cache = {}
            rows_by_key = {}

            for slot in slots_qs:
                ac_obj = slot.academic_class
                if not ac_obj:
                    continue
                if ac_obj.id not in enabled_sems_cache:
                    enabled_sems_cache[ac_obj.id] = get_admin_enabled_semesters_for_class(ac_obj, role_key='HOD')
                enabled_sems = enabled_sems_cache[ac_obj.id]
                if not enabled_sems:
                    continue

                ta = slot.teacher_assignment
                cbi = (ta.course_basket_item if ta and ta.course_basket_item else None) or slot.course_basket_item
                if cbi and getattr(cbi, 'course_basket', None):
                    slot_sem = cbi.course_basket.semester_number
                elif ac_obj.active_semester and ac_obj.active_semester in enabled_sems:
                    slot_sem = ac_obj.active_semester
                else:
                    slot_sem = enabled_sems[-1]

                if slot_sem not in enabled_sems:
                    continue

                p_num = slot.period.period_number if slot.period else None
                if not p_num or not (1 <= p_num <= 5):
                    continue

                subj_name = ""
                if ta and ta.subject:
                    subj_name = ta.subject.name
                elif cbi and getattr(cbi, 'subject', None):
                    subj_name = cbi.subject.name
                elif cbi:
                    subj_name = getattr(cbi, 'name', '') or getattr(cbi, 'code', '')
                if not subj_name:
                    continue

                batch_name = ac_obj.academic_year.name if ac_obj.academic_year else ""
                row_key = f"Semester {slot_sem} ({batch_name})" if batch_name else f"Semester {slot_sem}"
                if row_key not in rows_by_key:
                    rows_by_key[row_key] = {
                        "sort_key": (int(slot_sem), batch_name),
                        "slots": [None, None, None, None, None],
                    }

                existing = rows_by_key[row_key]["slots"][p_num - 1]
                if not existing:
                    rows_by_key[row_key]["slots"][p_num - 1] = subj_name
                elif subj_name not in existing:
                    rows_by_key[row_key]["slots"][p_num - 1] = f"{existing} / {subj_name}"

            for row_key, row_meta in sorted(rows_by_key.items(), key=lambda kv: kv[1]["sort_key"]):
                timetable_data[row_key] = row_meta["slots"]
        except Exception as err:
            logger.warning("HOD dashboard timetable query error: %s", err)

        # Build active/upcoming Faculty Leave Management list (past completed leaves auto-clear once today > to_date)
        leave_requests_data = []
        try:
            leaves_qs = list(
                FacultyLeaveRequest.objects.filter(
                    requester__department=dept,
                    to_date__gte=today,
                )
                .exclude(hod_status=ApprovalStatusChoices.REJECTED)
                .select_related('requester__user', 'requester__department')
                .prefetch_related('substitutions__substitute_teacher__user')
                .order_by('from_date', '-created_at', '-id')[:12]
            )

            requester_ids = {lr.requester_id for lr in leaves_qs if lr.requester_id}
            day_map = {0: 'MON', 1: 'TUE', 2: 'WED', 3: 'THU', 4: 'FRI', 5: 'SAT', 6: 'SUN'}
            slot_lookup_by_teacher = {}
            if requester_ids:
                rel_slots = (
                    TimetableSlot.objects.filter(
                        Q(teacher_assignment__teacher_id__in=requester_ids, teacher_assignment__is_active=True)
                        | Q(substitute_teacher_id__in=requester_ids)
                    )
                    .select_related(
                        'period',
                        'academic_class',
                        'teacher_assignment__subject',
                        'teacher_assignment__course_basket_item__course_basket',
                        'course_basket_item__subject',
                    )
                )
                hist_slot_lookup = {}
                for ts in rel_slots:
                    if not ts.period:
                        continue
                    target_map = slot_lookup_by_teacher if ts.is_active else hist_slot_lookup
                    t_ids = set()
                    if ts.teacher_assignment and ts.teacher_assignment.teacher_id in requester_ids:
                        t_ids.add(ts.teacher_assignment.teacher_id)
                    if ts.substitute_teacher_id in requester_ids:
                        t_ids.add(ts.substitute_teacher_id)
                    for tid in t_ids:
                        target_map.setdefault(
                            (tid, ts.period.day_of_week, ts.period.period_number), []
                        ).append(ts)
            else:
                hist_slot_lookup = {}

            requester_tas_map = {}
            if requester_ids:
                for ta in TeacherAssignment.objects.filter(
                    teacher_id__in=requester_ids, is_active=True
                ).select_related('subject', 'academic_class', 'course_basket_item__course_basket'):
                    requester_tas_map.setdefault(ta.teacher_id, []).append(ta)

            dept_subjects_by_key = {}
            for s in subjects_qs:
                if getattr(s, 'name', None):
                    dept_subjects_by_key.setdefault((s.name.strip().lower(), getattr(s, 'semester_number', None)), s)
                    dept_subjects_by_key.setdefault((s.name.strip().lower(), None), s)

            for lr in leaves_qs:
                req_user = lr.requester.user if lr.requester else None
                faculty_name = (req_user.get_full_name() or req_user.username) if req_user else "Faculty"

                serialized_subs = []
                summary_labels = []
                raw_subs = sorted(lr.substitutions.all(), key=lambda s: (s.date, s.period))

                for sub in raw_subs:
                    matched_slot, ac_res, subj_obj, sub_sem, _ = _resolve_sub_record_context(
                        lr.requester,
                        sub,
                        active_slots_by_key=slot_lookup_by_teacher,
                        hist_slots_by_key=hist_slot_lookup,
                        requester_tas=requester_tas_map.get(lr.requester_id, []),
                    )

                    raw_sub_name = (sub.subject_name or '').strip()
                    if not subj_obj and raw_sub_name:
                        subj_obj = (
                            dept_subjects_by_key.get((raw_sub_name.lower(), sub_sem))
                            or dept_subjects_by_key.get((raw_sub_name.lower(), None))
                        )

                    resolved_sub_name = raw_sub_name or (subj_obj.name.strip() if subj_obj and subj_obj.name else '')
                    resolved_sub_code = (subj_obj.code.strip() if subj_obj and getattr(subj_obj, 'code', None) else '')
                    resolved_cls_name = (sub.class_name or '').strip() or (
                        str(ac_res) if ac_res else ''
                    )
                    sub_teacher_name = (
                        (sub.substitute_teacher.user.get_full_name() or sub.substitute_teacher.user.username)
                        if (sub.substitute_teacher and sub.substitute_teacher.user)
                        else None
                    )

                    serialized_subs.append({
                        "id": sub.id,
                        "date": sub.date.isoformat() if sub.date else None,
                        "period": sub.period,
                        "slot_key": sub.slot_key,
                        "subject_name": resolved_sub_name,
                        "subject_code": resolved_sub_code,
                        "class_name": resolved_cls_name,
                        "substitute_teacher_id": sub.substitute_teacher_id,
                        "substitute_teacher": sub_teacher_name,
                        "teacher_name": sub_teacher_name,
                        "timetable_synced": sub.timetable_synced,
                    })

                    if resolved_sub_name and resolved_sub_code:
                        lbl = f"{resolved_sub_name} ({resolved_sub_code})"
                    elif resolved_sub_name:
                        lbl = resolved_sub_name
                    elif resolved_sub_code:
                        lbl = resolved_sub_code
                    elif sub_teacher_name:
                        lbl = f"Period {sub.period} ({sub_teacher_name})"
                    else:
                        lbl = ""
                    if lbl and lbl not in summary_labels:
                        summary_labels.append(lbl)

                if lr.hod_status == ApprovalStatusChoices.APPROVED:
                    status_label = "On Leave" if (lr.from_date <= today <= lr.to_date) else "Approved"
                else:
                    status_label = "Pending"

                leave_requests_data.append({
                    "id": lr.id,
                    "requester_id": lr.requester_id,
                    "faculty_name": faculty_name,
                    "name": faculty_name,
                    "leave_type": lr.leave_type,
                    "leave_type_label": lr.get_leave_type_display(),
                    "from_date": lr.from_date.isoformat(),
                    "to_date": lr.to_date.isoformat(),
                    "days": lr.days,
                    "status": status_label,
                    "hod_status": lr.hod_status,
                    "principal_status": lr.principal_status,
                    "substitution_subject": ", ".join(summary_labels),
                    "substitutions": serialized_subs,
                    "substitutes": serialized_subs,
                })
        except Exception as err:
            logger.warning("HOD dashboard leave_requests query error: %s", err)

        today_attendance = {
            "total_students": 0,
            "present_today": 0,
            "absent_today": 0,
            "attendance_rate_percentage": 0.0,
            "classes": []
        }
        try:
            if not batch_cohorts:
                dept_active_classes = AcademicClass.objects.filter(
                    course__department=dept,
                    is_active=True
                ).order_by('year_number')
            else:
                dept_active_classes = [c['class'] for c in batch_cohorts]

            total_dept_students = 0
            total_dept_present = 0
            total_dept_absent = 0

            for ac in dept_active_classes:
                enrolled_count = StudentAcademicEnrollment.objects.filter(
                    academic_class=ac,
                    status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
                ).count()
                total_dept_students += enrolled_count

                daily_session = AttendanceSession.objects.filter(
                    academic_class=ac,
                    session_date=today,
                    session_type=AttendanceSession.SessionType.CLASS_DAILY
                ).first()

                cls_present = 0
                cls_absent = 0
                cls_recorded = False

                if daily_session:
                    cls_recorded = True
                    records = AttendanceRecord.objects.filter(session=daily_session)
                    cls_present = records.filter(status__in=['PRESENT', 'LATE']).count()
                    cls_absent = records.filter(status='ABSENT').count()
                else:
                    lecture_records = AttendanceRecord.objects.filter(
                        session__assignment__academic_class=ac,
                        session__session_date=today
                    )
                    if lecture_records.exists():
                        cls_recorded = True
                        cls_present = lecture_records.filter(status__in=['PRESENT', 'LATE']).values('enrollment_id').distinct().count()
                        cls_absent = lecture_records.filter(status='ABSENT').values('enrollment_id').distinct().count()

                total_dept_present += cls_present
                total_dept_absent += cls_absent
                cls_marked = cls_present + cls_absent
                cls_rate = round((cls_present / cls_marked * 100), 1) if cls_marked > 0 else 0.0

                today_attendance["classes"].append({
                    "class_id": ac.id,
                    "class_name": str(ac),
                    "total_students": enrolled_count,
                    "present_today": cls_present,
                    "absent_today": cls_absent,
                    "is_recorded": cls_recorded,
                    "attendance_rate_percentage": cls_rate
                })

            today_attendance["total_students"] = total_dept_students
            today_attendance["present_today"] = total_dept_present
            today_attendance["absent_today"] = total_dept_absent
            tot_dept_marked = total_dept_present + total_dept_absent
            today_attendance["attendance_rate_percentage"] = (
                round((total_dept_present / tot_dept_marked * 100), 1)
                if tot_dept_marked > 0 else 0.0
            )
        except Exception:
            pass

        stream_students = []
        if lang_meta['is_language_department']:
            try:
                from django.db.models import Count as DjCount
                seen_stream_rows = set()
                if not lang_meta['is_second_language_department']:
                    home_enrs = list(
                        StudentAcademicEnrollment.objects.filter(
                            academic_class__course__department__in=target_depts,
                            status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
                        )
                        .select_related('student__user', 'academic_class__course', 'academic_class__academic_year')
                        .order_by('academic_class__course__code', 'roll_number', 'id')
                    )
                else:
                    home_enrs = []
                home_att_map = {}
                if home_enrs:
                    home_ids = [e.id for e in home_enrs]
                    for row in AttendanceRecord.objects.filter(enrollment_id__in=home_ids).values('enrollment_id').annotate(
                        tot=DjCount('id'),
                        pres=DjCount('id', filter=Q(status__in=['PRESENT', 'LATE'])),
                    ):
                        tot_cnt = row['tot'] or 0
                        home_att_map[row['enrollment_id']] = round((row['pres'] / tot_cnt * 100), 1) if tot_cnt > 0 else None

                for enr in home_enrs:
                    c_code = getattr(getattr(enr.academic_class, 'course', None), 'code', '') or ''
                    c_name = getattr(getattr(enr.academic_class, 'course', None), 'name', '') or ''
                    s_key = 'LITERATURE' if 'LIT' in f"{c_code} {c_name}".upper() else (
                        'SECOND_LANGUAGE' if lang_meta['is_second_language_department'] else 'COMM_ENGLISH'
                    )
                    row_k = ('HOME', enr.id, s_key)
                    if row_k in seen_stream_rows:
                        continue
                    seen_stream_rows.add(row_k)
                    stu_u = enr.student.user
                    stream_students.append({
                        "id": str(enr.student_id),
                        "enrollment_id": enr.id,
                        "full_name": stu_u.get_full_name() or stu_u.username,
                        "roll_number": enr.roll_number or "",
                        "course_code": c_code,
                        "course_name": c_name,
                        "class_name": str(enr.academic_class),
                        "stream_key": s_key,
                        "paper_type": "CORE",
                        "subject_name": c_name or c_code,
                        "is_minor_or_elective": False,
                        "attendance_percentage": home_att_map.get(enr.id),
                    })

                offered_sub_q = (
                    Q(course_basket_item__subject__course__department__in=target_depts)
                    | Q(course_basket_item__course_basket__academic_class__course__department__in=target_depts)
                )
                if not lang_meta['is_second_language_department']:
                    offered_sub_q |= Q(
                        course_basket_item__teacher_assignments__teacher__department__in=target_depts,
                        course_basket_item__teacher_assignments__is_active=True,
                    )
                offered_sub_regs = list(
                    StudentSubjectEnrollment.objects.filter(
                        status=StudentSubjectEnrollment.Status.REGISTERED,
                        student_academic_enrollment__status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
                    )
                    .filter(offered_sub_q)
                    .select_related(
                        'student_academic_enrollment__student__user',
                        'student_academic_enrollment__academic_class__course',
                        'course_basket_item__subject__course',
                    )
                    .distinct()
                )
                if offered_sub_regs:
                    ext_enr_ids = list({r.student_academic_enrollment_id for r in offered_sub_regs})
                    ext_sub_ids = list({r.course_basket_item.subject_id for r in offered_sub_regs if r.course_basket_item and r.course_basket_item.subject_id})
                    sub_att_map = {}
                    for row in AttendanceRecord.objects.filter(
                        enrollment_id__in=ext_enr_ids,
                        session__assignment__subject_id__in=ext_sub_ids,
                    ).values('enrollment_id', 'session__assignment__subject_id').annotate(
                        tot=DjCount('id'),
                        pres=DjCount('id', filter=Q(status__in=['PRESENT', 'LATE'])),
                    ):
                        tot_cnt = row['tot'] or 0
                        sub_att_map[(row['enrollment_id'], row['session__assignment__subject_id'])] = (
                            round((row['pres'] / tot_cnt * 100), 1) if tot_cnt > 0 else None
                        )

                    for reg in offered_sub_regs:
                        cbi = reg.course_basket_item
                        sub = getattr(cbi, 'subject', None)
                        enr = reg.student_academic_enrollment
                        if not sub or not enr:
                            continue
                        sub_blob = f"{sub.code} {sub.name} {getattr(getattr(sub, 'course', None), 'code', '')}".upper()
                        s_key = 'LITERATURE' if 'LIT' in sub_blob else (
                            'SECOND_LANGUAGE' if lang_meta['is_second_language_department'] else 'COMM_ENGLISH'
                        )
                        row_k = ('EXT', enr.id, sub.id)
                        if row_k in seen_stream_rows:
                            continue
                        seen_stream_rows.add(row_k)
                        stu_u = enr.student.user
                        stream_students.append({
                            "id": str(enr.student_id),
                            "enrollment_id": enr.id,
                            "full_name": stu_u.get_full_name() or stu_u.username,
                            "roll_number": enr.roll_number or "",
                            "course_code": getattr(getattr(enr.academic_class, 'course', None), 'code', ''),
                            "course_name": getattr(getattr(enr.academic_class, 'course', None), 'name', ''),
                            "class_name": str(enr.academic_class),
                            "stream_key": s_key,
                            "paper_type": cbi.paper_type,
                            "subject_code": sub.code,
                            "subject_name": sub.name,
                            "is_minor_or_elective": True,
                            "attendance_percentage": sub_att_map.get((enr.id, sub.id)),
                        })

                if lang_meta['is_second_language_department']:
                    # For Other Language HODs, Total Students must strictly reflect distinct students
                    # registered into the language offerings (Sem 1-2 Second Language, Sem 3 MDC) they actually teach.
                    from common.utils import get_assignment_target_students_queryset
                    active_lang_tas = list(
                        TeacherAssignment.objects.filter(is_active=True)
                        .filter(
                            Q(approval_status__in=['APPROVED', 'ACTIVE'])
                            | Q(approval_status__isnull=True)
                            | Q(approval_status='')
                        )
                        .filter(
                            Q(academic_class__course__department__in=target_depts)
                            | Q(subject__course__department__in=target_depts)
                        )
                        .select_related(
                            'subject__course',
                            'course_basket_item__course_basket',
                            'academic_class__course',
                            'academic_class__academic_year',
                            'target_department',
                        )
                    )
                    if active_lang_tas:
                        stream_students = [
                            row for row in stream_students if not row.get('is_minor_or_elective')
                        ]
                        seen_taught_pairs = set()
                        taught_enr_ids = set()
                        taught_sub_ids = set()
                        taught_rows_raw = []
                        for lta in active_lang_tas:
                            lsub = getattr(lta, 'subject', None) or (
                                getattr(lta.course_basket_item, 'subject', None)
                                if getattr(lta, 'course_basket_item', None)
                                else None
                            )
                            if not lsub:
                                continue
                            target_qs = get_assignment_target_students_queryset(lta)
                            for enr in target_qs:
                                pair_k = (enr.id, lsub.id)
                                if pair_k in seen_taught_pairs:
                                    continue
                                seen_taught_pairs.add(pair_k)
                                taught_enr_ids.add(enr.id)
                                taught_sub_ids.add(lsub.id)
                                taught_rows_raw.append((lta, lsub, enr))

                        sub_att_map = {}
                        if taught_enr_ids and taught_sub_ids:
                            for row in AttendanceRecord.objects.filter(
                                enrollment_id__in=list(taught_enr_ids),
                                session__assignment__subject_id__in=list(taught_sub_ids),
                            ).values('enrollment_id', 'session__assignment__subject_id').annotate(
                                tot=DjCount('id'),
                                pres=DjCount('id', filter=Q(status__in=['PRESENT', 'LATE'])),
                            ):
                                tot_cnt = row['tot'] or 0
                                sub_att_map[(row['enrollment_id'], row['session__assignment__subject_id'])] = (
                                    round((row['pres'] / tot_cnt * 100), 1) if tot_cnt > 0 else None
                                )

                        for lta, lsub, enr in taught_rows_raw:
                            cbi = getattr(lta, 'course_basket_item', None)
                            stu_u = enr.student.user
                            stream_students.append({
                                "id": str(enr.student_id),
                                "enrollment_id": enr.id,
                                "full_name": stu_u.get_full_name() or stu_u.username,
                                "roll_number": enr.roll_number or "",
                                "course_code": getattr(getattr(enr.academic_class, 'course', None), 'code', ''),
                                "course_name": getattr(getattr(enr.academic_class, 'course', None), 'name', ''),
                                "class_name": str(enr.academic_class),
                                "stream_key": 'SECOND_LANGUAGE',
                                "paper_type": cbi.paper_type if cbi else "LANGUAGE",
                                "subject_code": lsub.code,
                                "subject_name": lsub.name,
                                "is_minor_or_elective": True,
                                "attendance_percentage": sub_att_map.get((enr.id, lsub.id)),
                            })

                    total_students = len({r['id'] for r in stream_students})
                elif total_students == 0 and stream_students:
                    total_students = len({r['id'] for r in stream_students})
            except Exception:
                pass

        return Response({
            "counts": {
                "teachers": total_teachers,
                "active_teachers": active_teachers,
                "students": total_students,
                "subjects": total_subjects,
                "pending_approvals": pending_count,
            },
            "today_attendance": today_attendance,
            "late_comers": late_comers,
            "semester_attendance": semester_attendance,
            "avg_attendance": avg_attendance,
            "pending_approvals_list": pending_items,
            "notices": notices,
            "recent_activity": recent_activity,
            "timetable": timetable_data,
            "leave_requests": leave_requests_data,
            "faculty_leaves": leave_requests_data,
            "stream_students": stream_students,
            "courses": dept_courses,
            "department": {
                "id": dept.id,
                "name": dept.name,
                "code": dept.code,
                "academic_level": getattr(dept, 'academic_level', 'UG') or 'UG',
                **lang_meta,
                "courses": dept_courses,
            },
            "managed_departments": [
                {
                    "id": d.id,
                    "name": d.name,
                    "code": d.code,
                    "academic_level": getattr(d, 'academic_level', 'UG') or 'UG',
                    "is_language_department": bool(getattr(d, 'is_language_department', False)),
                }
                for d in (all_managed_depts if all_managed_depts else [dept])
            ],
            "department_code": dept.code
        }, status=status.HTTP_200_OK)


class PendingTeacherApprovalViewSet(viewsets.ViewSet):
    permission_classes = [IsAuthenticated, IsHODOrPrincipalReadOnly]

    def list(self, request):
        managed_depts = get_hod_managed_departments(request.user, raise_exception=False)
        dept = managed_depts[0] if managed_depts else resolve_safe_hod_department(request.user)
        user_role = getattr(request.user, 'role', '')
        unscoped_admin_or_principal = (user_role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL] or request.user.is_superuser) and not dept
        if not dept and not unscoped_admin_or_principal:
            return Response([], status=status.HTTP_200_OK)
        target_depts = managed_depts if managed_depts else ([dept] if dept else [])

        pending_teachers = TeacherProfile.objects.filter(
            department__in=target_depts,
            user__account_status='PENDING'
        ).select_related('user', 'department').distinct().order_by(
            '-created_at' if hasattr(TeacherProfile, 'created_at') else '-id'
        )

        data = []
        for p in pending_teachers:
            data.append({
                "id": str(p.id),
                "user_id": str(p.user.id),
                "name": p.user.get_full_name() or p.user.username,
                "email": p.user.email,
                "phone": getattr(p.user, 'phone_number', '') or '',
                "employee_id": p.employee_id,
                "qualification": getattr(p, 'qualification', '') or 'Not Provided',
                "specialization": getattr(p, 'specialization', '') or 'General',
                "applied_date": p.created_at.strftime("%d %b %Y") if hasattr(p, 'created_at') and p.created_at else "Recent",
                "status": "PENDING"
            })

        pending_sub_qs = FacultyLeaveSubstitution.objects.filter(
            is_cross_department=True,
            target_hod_status='PENDING',
        ).exclude(
            leave_request__hod_status=ApprovalStatusChoices.REJECTED
        ).exclude(
            leave_request__principal_status=ApprovalStatusChoices.REJECTED
        )
        if not unscoped_admin_or_principal:
            pending_sub_qs = pending_sub_qs.filter(target_department__in=target_depts)
        pending_sub_qs = pending_sub_qs.select_related(
            'leave_request__requester__user',
            'leave_request__requester__department',
            'substitute_teacher__user',
            'substitute_teacher__department',
            'target_department',
        ).distinct().order_by('-id')

        for psub in pending_sub_qs:
            lr_obj = psub.leave_request
            req_prof = getattr(lr_obj, 'requester', None)
            req_dept_obj = getattr(req_prof, 'department', None) if req_prof else None
            req_u = getattr(req_prof, 'user', None) if req_prof else None
            absent_name = (req_u.get_full_name() or req_u.username) if req_u else "Faculty"
            sub_t = psub.substitute_teacher
            sub_u = getattr(sub_t, 'user', None) if sub_t else None
            sub_name = (sub_u.get_full_name() or sub_u.username) if sub_u else "Substitute Faculty"
            data.append({
                "id": f"sub-{psub.id}",
                "assignment_id": psub.id,
                "type_key": "CROSS_DEPT_SUBSTITUTION",
                "request_kind": "CROSS_DEPT_SUBSTITUTION",
                "is_sharing": False,
                "target_department_id": psub.target_department_id,
                "target_department_name": psub.target_department.name if psub.target_department else None,
                "teacher_id": psub.substitute_teacher_id,
                "teacher_name": sub_name,
                "teacher_email": getattr(sub_u, 'email', ''),
                "employee_id": getattr(sub_t, 'employee_id', '') if sub_t else '',
                "requesting_department": req_dept_obj.name if req_dept_obj else "External Department",
                "class_name": psub.class_name or "Class Cohort",
                "academic_batch": f"{psub.date.isoformat() if psub.date else ''} · Period {psub.period}",
                "subject_code": f"SUB P{psub.period}",
                "subject_name": f"{psub.subject_name or 'Class'} (Covering for {absent_name})",
                "paper_type": "SUBSTITUTION",
                "credits": 0,
                "submitted_on": psub.date.strftime("%d %b %Y") if psub.date else "Recent",
                "approval_status": "PENDING",
                "pending_slots_count": 1,
                "pending_slots": [
                    {
                        "slot_id": psub.id,
                        "day_of_week": psub.date.strftime("%a").upper() if psub.date else "",
                        "period_number": psub.period,
                        "classroom": "",
                    }
                ],
            })

        return Response(data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='add-faculty')
    def add_faculty(self, request):
        """
        POST /api/v1/faculty/hod/teachers/add-faculty/
        Allows an active HOD to directly create an ACTIVE department faculty account
        without an external verification code.
        """
        if getattr(request.user, 'role', '') == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot add faculty directly.")
        dept = resolve_safe_hod_department(request.user)
        if not dept:
            return Response({"detail": "HOD Department not resolved."}, status=status.HTTP_403_FORBIDDEN)

        serializer = HodDirectAddFacultySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        vd = serializer.validated_data

        with transaction.atomic():
            new_user = CustomUser.objects.create_user(
                username=vd['resolved_email'],
                email=vd['resolved_email'],
                password=vd['password'],
                first_name=vd['resolved_first_name'],
                last_name=vd['resolved_last_name'],
                phone_number=vd['resolved_phone'],
                role=CustomUser.Role.TEACHER,
                account_status=CustomUser.AccountStatus.ACTIVE,
                is_active=True,
                approved_by=request.user,
                approval_date=timezone.now(),
            )
            profile = TeacherProfile.objects.create(
                user=new_user,
                department=dept,
                employee_id=vd['resolved_employee_id'],
                designation=(vd.get('designation') or '').strip(),
                qualification=(vd.get('qualification') or '').strip(),
                specialization=(vd.get('specialization') or '').strip(),
                joining_date=timezone.localdate(),
                is_active=True,
            )
            AuditLog.objects.create(
                user=request.user,
                action="FACULTY_CREATED_BY_HOD",
                module="FACULTY",
                object_type="TeacherProfile",
                object_id=str(profile.id),
                metadata={
                    "faculty_username": new_user.username,
                    "faculty_email": new_user.email,
                    "department_id": dept.id,
                    "department_code": dept.code,
                },
            )

        out = TeacherProfileSerializer(profile, context={'request': request}).data
        return Response(
            {
                "message": f"Faculty member '{new_user.get_full_name()}' added to {dept.name}.",
                "faculty": out,
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=True, methods=['post'])
    def approve(self, request, pk=None):
        if getattr(request.user, 'role', '') == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals cannot approve pending faculty registrations.")
        dept = resolve_safe_hod_department(request.user)
        try:
            teacher = TeacherProfile.objects.select_related('user').get(id=pk, department=dept)
        except TeacherProfile.DoesNotExist:
            return Response({"detail": "Pending teacher record not found in your department."}, status=status.HTTP_404_NOT_FOUND)

        with transaction.atomic():
            teacher.user.account_status = CustomUser.AccountStatus.ACTIVE
            teacher.user.is_active = True
            teacher.user.save(
                update_fields=['account_status', 'is_active', 'updated_at']
                if hasattr(CustomUser, 'updated_at')
                else ['account_status', 'is_active']
            )

            teacher.is_active = True
            teacher.save(
                update_fields=['is_active', 'updated_at']
                if hasattr(TeacherProfile, 'updated_at')
                else ['is_active']
            )

        return Response(
            {"message": f"{teacher.user.get_full_name() or teacher.user.username} approved successfully."},
            status=status.HTTP_200_OK
        )

    @action(detail=False, methods=['get'], url_path='cross-department')
    def list_cross_department_requests(self, request):
        managed_depts = get_hod_managed_departments(request.user, raise_exception=False)
        dept = managed_depts[0] if managed_depts else resolve_safe_hod_department(request.user)
        user_role = getattr(request.user, 'role', '')
        unscoped_admin_or_principal = (user_role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL] or request.user.is_superuser) and not dept
        if not dept and not unscoped_admin_or_principal:
            return Response([], status=status.HTTP_200_OK)
        target_depts = managed_depts if managed_depts else ([dept] if dept else [])

        pending_assignments = TeacherAssignment.objects.filter(
            approval_status='PENDING'
        )
        if not unscoped_admin_or_principal:
            pending_assignments = pending_assignments.filter(
                Q(target_department__in=target_depts) |
                Q(target_department__isnull=True, teacher__department__in=target_depts)
            )
        pending_assignments = pending_assignments.select_related(
            'teacher__user',
            'teacher__department',
            'academic_class__course__department',
            'academic_class__academic_year',
            'target_department',
            'target_course',
            'subject',
            'course_basket_item'
        ).distinct().order_by('-id')

        from timetable.models import TimetableSlot

        data = []
        pending_list = list(pending_assignments)
        pending_ids = [ta.id for ta in pending_list]
        slots_by_ta = {}
        if pending_ids:
            for s in TimetableSlot.objects.filter(
                teacher_assignment_id__in=pending_ids,
                is_active=False,
            ).select_related('period', 'classroom').order_by('period__day_of_week', 'period__period_number'):
                slots_by_ta.setdefault(s.teacher_assignment_id, []).append({
                    "slot_id": s.id,
                    "day_of_week": s.period.day_of_week if s.period else "",
                    "period_number": s.period.period_number if s.period else None,
                    "classroom": s.classroom.room_number if s.classroom else "",
                })

        for ta in pending_list:
            req_dept = (
                ta.academic_class.course.department.name
                if (ta.academic_class and ta.academic_class.course and ta.academic_class.course.department)
                else "External Department"
            )
            course_blob = (
                f"{getattr(ta.academic_class.course, 'code', '')} {getattr(ta.academic_class.course, 'name', '')}"
                if (ta.academic_class and ta.academic_class.course)
                else ""
            ).upper()
            tgt_dept_obj = getattr(ta, 'target_department', None)
            tgt_course_obj = getattr(ta, 'target_course', None)
            tgt_label = tgt_course_obj.name if tgt_course_obj else (tgt_dept_obj.name if tgt_dept_obj else None)
            if (
                not tgt_dept_obj
                and 'LIT' in course_blob
                and ta.teacher
                and ta.academic_class
                and ta.academic_class.course
                and ta.teacher.department_id == ta.academic_class.course.department_id
            ):
                req_dept = "BA Literature (Shared from BA Communicative English)"
            acad_batch = (
                ta.academic_class.academic_year.name
                if (ta.academic_class and ta.academic_class.academic_year)
                else "All Batches"
            )
            class_title = (
                f"{ta.academic_class.course.name} (Year {ta.academic_class.year_number})"
                if (ta.academic_class and ta.academic_class.course)
                else "Academic Class"
            )
            pending_slots = slots_by_ta.get(ta.id, [])

            data.append({
                "id": str(ta.id),
                "assignment_id": ta.id,
                "type_key": "CROSS_DEPT_FACULTY",
                "request_kind": "SHARED_TARGET_DEPT" if tgt_dept_obj else "CROSS_DEPT_FACULTY",
                "is_sharing": bool(getattr(ta, 'is_sharing', False)),
                "target_department_id": tgt_dept_obj.id if tgt_dept_obj else None,
                "target_department_name": tgt_label,
                "target_course_id": tgt_course_obj.id if tgt_course_obj else None,
                "target_course_name": tgt_course_obj.name if tgt_course_obj else None,
                "teacher_id": ta.teacher_id,
                "teacher_name": ta.teacher.user.get_full_name() or ta.teacher.user.username,
                "teacher_email": ta.teacher.user.email,
                "employee_id": ta.teacher.employee_id,
                "requesting_department": req_dept,
                "class_name": class_title,
                "academic_batch": acad_batch,
                "subject_code": ta.subject.code if ta.subject else (ta.course_basket_item.code if ta.course_basket_item else "—"),
                "subject_name": ta.subject.name if ta.subject else (ta.course_basket_item.name if ta.course_basket_item else "—"),
                "paper_type": getattr(ta.course_basket_item, 'paper_type', 'CORE') if ta.course_basket_item else 'CORE',
                "credits": getattr(ta.subject, 'credits', 4) if ta.subject else 4,
                "submitted_on": ta.created_at.strftime("%d %b %Y") if hasattr(ta, 'created_at') and ta.created_at else "Recent",
                "approval_status": "PENDING",
                "pending_slots_count": len(pending_slots),
                "pending_slots": pending_slots,
            })

        pending_ct_qs = ClassTeacherAssignment.objects.filter(approval_status='PENDING')
        if not unscoped_admin_or_principal:
            pending_ct_qs = pending_ct_qs.filter(
                Q(academic_class__course__department__in=target_depts) |
                Q(source_department__in=target_depts)
            )
        pending_ct_qs = pending_ct_qs.select_related(
            'faculty', 'faculty__teacher_profile', 'academic_class__course__department',
            'academic_class__academic_year', 'source_department'
        ).distinct().order_by('-id')

        for ct in pending_ct_qs:
            fac_u = ct.faculty
            fac_prof = getattr(fac_u, 'teacher_profile', None)
            src_label = (
                "BA Communicative English"
                if ct.source_stream == 'COMM_ENGLISH'
                else (ct.source_department.name if ct.source_department else "Counterpart Stream")
            )
            data.append({
                "id": f"ct-{ct.id}",
                "assignment_id": ct.id,
                "type_key": "CROSS_STREAM_CLASS_TEACHER",
                "request_kind": "CROSS_STREAM_CLASS_TEACHER",
                "teacher_id": fac_prof.id if fac_prof else None,
                "teacher_name": (fac_u.get_full_name() or fac_u.username) if fac_u else "Faculty",
                "teacher_email": getattr(fac_u, 'email', ''),
                "employee_id": getattr(fac_prof, 'employee_id', '') if fac_prof else '',
                "requesting_department": src_label,
                "class_name": f"{ct.academic_class.course.name} (Batch {ct.academic_class.academic_year.name})" if ct.academic_class else "Class Cohort",
                "academic_batch": ct.academic_class.academic_year.name if (ct.academic_class and ct.academic_class.academic_year) else "All Batches",
                "subject_code": ct.academic_class.course.code if (ct.academic_class and ct.academic_class.course) else "CLASS",
                "subject_name": f"Class Teacher Assignment ({ct.academic_class.course.name if (ct.academic_class and ct.academic_class.course) else ''})",
                "paper_type": "CLASS_TEACHER",
                "credits": 0,
                "submitted_on": ct.updated_at.strftime("%d %b %Y") if hasattr(ct, 'updated_at') and ct.updated_at else "Recent",
                "approval_status": "PENDING",
                "pending_slots_count": 0,
                "pending_slots": [],
            })

        pending_sub_qs = FacultyLeaveSubstitution.objects.filter(
            is_cross_department=True,
            target_hod_status='PENDING',
        ).exclude(
            leave_request__hod_status=ApprovalStatusChoices.REJECTED
        ).exclude(
            leave_request__principal_status=ApprovalStatusChoices.REJECTED
        )
        if not unscoped_admin_or_principal:
            pending_sub_qs = pending_sub_qs.filter(target_department__in=target_depts)
        pending_sub_qs = pending_sub_qs.select_related(
            'leave_request__requester__user',
            'leave_request__requester__department',
            'substitute_teacher__user',
            'substitute_teacher__department',
            'target_department',
        ).distinct().order_by('-id')

        for psub in pending_sub_qs:
            lr_obj = psub.leave_request
            req_prof = getattr(lr_obj, 'requester', None)
            req_dept_obj = getattr(req_prof, 'department', None) if req_prof else None
            req_u = getattr(req_prof, 'user', None) if req_prof else None
            absent_name = (req_u.get_full_name() or req_u.username) if req_u else "Faculty"
            sub_t = psub.substitute_teacher
            sub_u = getattr(sub_t, 'user', None) if sub_t else None
            sub_name = (sub_u.get_full_name() or sub_u.username) if sub_u else "Substitute Faculty"
            data.append({
                "id": f"sub-{psub.id}",
                "assignment_id": psub.id,
                "type_key": "CROSS_DEPT_SUBSTITUTION",
                "request_kind": "CROSS_DEPT_SUBSTITUTION",
                "is_sharing": False,
                "target_department_id": psub.target_department_id,
                "target_department_name": psub.target_department.name if psub.target_department else None,
                "teacher_id": psub.substitute_teacher_id,
                "teacher_name": sub_name,
                "teacher_email": getattr(sub_u, 'email', ''),
                "employee_id": getattr(sub_t, 'employee_id', '') if sub_t else '',
                "requesting_department": req_dept_obj.name if req_dept_obj else "External Department",
                "class_name": psub.class_name or "Class Cohort",
                "academic_batch": f"{psub.date.isoformat() if psub.date else ''} · Period {psub.period}",
                "subject_code": f"SUB P{psub.period}",
                "subject_name": f"{psub.subject_name or 'Class'} (Covering for {absent_name})",
                "paper_type": "SUBSTITUTION",
                "credits": 0,
                "submitted_on": psub.date.strftime("%d %b %Y") if psub.date else "Recent",
                "approval_status": "PENDING",
                "pending_slots_count": 1,
                "pending_slots": [
                    {
                        "slot_id": psub.id,
                        "day_of_week": psub.date.strftime("%a").upper() if psub.date else "",
                        "period_number": psub.period,
                        "classroom": "",
                    }
                ],
            })

        return Response(data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='add-faculty')
    def add_faculty(self, request):
        """
        POST /api/v1/faculty/hod/teachers/add-faculty/
        Allows an active HOD to directly create an ACTIVE department faculty account
        without an external verification code.
        """
        if getattr(request.user, 'role', '') == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot add faculty directly.")
        dept = resolve_safe_hod_department(request.user)
        if not dept:
            return Response({"detail": "HOD Department not resolved."}, status=status.HTTP_403_FORBIDDEN)

        serializer = HodDirectAddFacultySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        vd = serializer.validated_data

        with transaction.atomic():
            new_user = CustomUser.objects.create_user(
                username=vd['resolved_email'],
                email=vd['resolved_email'],
                password=vd['password'],
                first_name=vd['resolved_first_name'],
                last_name=vd['resolved_last_name'],
                phone_number=vd['resolved_phone'],
                role=CustomUser.Role.TEACHER,
                account_status=CustomUser.AccountStatus.ACTIVE,
                is_active=True,
                approved_by=request.user,
                approval_date=timezone.now(),
            )
            profile = TeacherProfile.objects.create(
                user=new_user,
                department=dept,
                employee_id=vd['resolved_employee_id'],
                designation=(vd.get('designation') or '').strip(),
                qualification=(vd.get('qualification') or '').strip(),
                specialization=(vd.get('specialization') or '').strip(),
                joining_date=timezone.localdate(),
                is_active=True,
            )
            AuditLog.objects.create(
                user=request.user,
                action="FACULTY_CREATED_BY_HOD",
                module="FACULTY",
                object_type="TeacherProfile",
                object_id=str(profile.id),
                metadata={
                    "faculty_username": new_user.username,
                    "faculty_email": new_user.email,
                    "department_id": dept.id,
                    "department_code": dept.code,
                },
            )

        out = TeacherProfileSerializer(profile, context={'request': request}).data
        return Response(
            {
                "message": f"Faculty member '{new_user.get_full_name()}' added to {dept.name}.",
                "faculty": out,
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=True, methods=['post'], url_path='action-cross-department')
    def action_cross_department(self, request, pk=None):
        if getattr(request.user, 'role', '') == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals cannot approve or reject HOD-level cross-department requests.")
        managed_depts = get_hod_managed_departments(request.user, raise_exception=False)
        dept = managed_depts[0] if managed_depts else resolve_safe_hod_department(request.user)
        managed_ids = {d.id for d in managed_depts} if managed_depts else ({dept.id} if dept else set())
        action_choice = str(request.data.get('action', 'APPROVE')).upper()
        type_key = str(request.data.get('type_key') or '').upper().strip()
        if action_choice not in ['APPROVE', 'REJECT']:
            return Response({"detail": "action must be APPROVE or REJECT."}, status=status.HTTP_400_BAD_REQUEST)

        # Support cross-department substitution approval routing cleanly
        raw_pk = str(pk)
        if type_key == 'CROSS_DEPT_SUBSTITUTION' or raw_pk.startswith('sub-'):
            sub_pk = int(raw_pk.replace('sub-', ''))
            sub_obj = get_object_or_404(
                FacultyLeaveSubstitution.objects.select_related(
                    'leave_request__requester__user',
                    'leave_request__requester__department',
                    'substitute_teacher__user',
                    'target_department',
                ),
                pk=sub_pk,
            )
            if getattr(request.user, 'role', '') == CustomUser.Role.HOD:
                if not managed_ids or sub_obj.target_department_id not in managed_ids:
                    raise PermissionDenied("You can only action cross-department substitutions targeting your own department.")
            lr_obj = sub_obj.leave_request
            req_dept = getattr(getattr(lr_obj, 'requester', None), 'department', None)
            sub_t = sub_obj.substitute_teacher
            sub_t_name = (
                (sub_t.user.get_full_name() or sub_t.user.username)
                if (sub_t and sub_t.user)
                else "Substitute Faculty"
            )
            now_dt = timezone.now()

            if action_choice == 'APPROVE':
                with transaction.atomic():
                    sub_obj.substitution_status = FacultyLeaveSubstitution.SubstitutionStatusChoices.ACTIVE
                    sub_obj.target_hod_status = ApprovalStatusChoices.APPROVED
                    sub_obj.target_hod_reviewed_by = request.user
                    sub_obj.target_hod_reviewed_at = now_dt

                    base_slot = _find_matching_base_slot(
                        lr_obj.requester, sub_obj.date, sub_obj.period, sub_obj.class_name
                    )
                    leave_is_active = (
                        lr_obj.hod_status == ApprovalStatusChoices.APPROVED
                        and lr_obj.principal_status != ApprovalStatusChoices.REJECTED
                    )
                    if leave_is_active and base_slot and sub_t:
                        base_slot.substitute_teacher = sub_t
                        base_slot.save(update_fields=['substitute_teacher'])
                        sub_obj.timetable_synced = True
                        sub_obj.notified_at = now_dt

                    sub_obj.save()

                    if leave_is_active and sub_t and sub_t.user:
                        _send_notification(
                            recipient=sub_t.user,
                            sender=request.user,
                            title="Substitute Class Assigned",
                            message=(
                                f"You have been approved and assigned substitute duty on "
                                f"{sub_obj.date.isoformat()} (Period {sub_obj.period}) for "
                                f"{sub_obj.class_name} {sub_obj.subject_name}."
                            ).strip(),
                            due_date=sub_obj.date,
                        )
                    if req_dept:
                        for hid in DepartmentHODAssignment.objects.filter(
                            department=req_dept, is_active=True
                        ).values_list('hod_id', flat=True):
                            _send_notification(
                                recipient_id=hid,
                                sender=request.user,
                                title="Cross-Department Substitution Approved",
                                message=(
                                    f"{sub_obj.target_department.name if sub_obj.target_department else 'Target Department'} "
                                    f"approved {sub_t_name} for Period {sub_obj.period} on {sub_obj.date.isoformat()}."
                                ),
                                due_date=sub_obj.date,
                            )
                return Response({
                    "message": f"Cross-department substitution for {sub_t_name} approved.",
                    "approval_status": "APPROVED",
                    "substitution_status": sub_obj.substitution_status,
                }, status=status.HTTP_200_OK)
            else:
                with transaction.atomic():
                    sub_obj.substitution_status = FacultyLeaveSubstitution.SubstitutionStatusChoices.REJECTED
                    sub_obj.target_hod_status = ApprovalStatusChoices.REJECTED
                    sub_obj.target_hod_reviewed_by = request.user
                    sub_obj.target_hod_reviewed_at = now_dt
                    sub_obj.timetable_synced = False
                    base_slot = _find_matching_base_slot(
                        lr_obj.requester, sub_obj.date, sub_obj.period, sub_obj.class_name
                    )
                    if base_slot and sub_obj.substitute_teacher_id and base_slot.substitute_teacher_id == sub_obj.substitute_teacher_id:
                        base_slot.substitute_teacher = None
                        base_slot.save(update_fields=['substitute_teacher'])
                    sub_obj.save()

                    if lr_obj.requester and lr_obj.requester.user:
                        _send_notification(
                            recipient=lr_obj.requester.user,
                            sender=request.user,
                            title="Cross-Department Substitution Declined",
                            message=(
                                f"Your cross-department substitute request for {sub_t_name} on "
                                f"{sub_obj.date.isoformat()} (Period {sub_obj.period}) was declined."
                            ),
                            due_date=sub_obj.date,
                        )
                    if req_dept:
                        for hid in DepartmentHODAssignment.objects.filter(
                            department=req_dept, is_active=True
                        ).values_list('hod_id', flat=True):
                            _send_notification(
                                recipient_id=hid,
                                sender=request.user,
                                title="Cross-Department Substitution Declined",
                                message=(
                                    f"{sub_obj.target_department.name if sub_obj.target_department else 'Target Department'} "
                                    f"declined {sub_t_name} for Period {sub_obj.period} on {sub_obj.date.isoformat()}."
                                ),
                                due_date=sub_obj.date,
                            )
                return Response({
                    "message": f"Cross-department substitution for {sub_t_name} declined.",
                    "approval_status": "REJECTED",
                    "substitution_status": sub_obj.substitution_status,
                }, status=status.HTTP_200_OK)

        # Support counterpart-stream Class Teacher approval routing cleanly
        if type_key == 'CROSS_STREAM_CLASS_TEACHER' or raw_pk.startswith('ct-'):
            ct_pk = int(raw_pk.replace('ct-', ''))
            ct_assign = get_object_or_404(
                ClassTeacherAssignment.objects.select_related('faculty__teacher_profile', 'academic_class__course__department'),
                pk=ct_pk
            )
            if getattr(request.user, 'role', '') == CustomUser.Role.HOD:
                ct_dept_id = ct_assign.academic_class.course.department_id if ct_assign.academic_class and ct_assign.academic_class.course else None
                if not managed_ids or (ct_dept_id not in managed_ids and ct_assign.source_department_id not in managed_ids):
                    raise PermissionDenied("You cannot action class teacher requests outside your managed streams.")
            if action_choice == 'APPROVE':
                with transaction.atomic():
                    ct_assign.approval_status = 'APPROVED'
                    ct_assign.approved_by = request.user
                    ct_assign.approval_date = timezone.now()
                    ct_assign.save(update_fields=['approval_status', 'approved_by', 'approval_date', 'updated_at'])
                    tp = getattr(ct_assign.faculty, 'teacher_profile', None)
                    ac = ct_assign.academic_class
                    if tp and ac:
                        ac.class_teacher = tp
                        ac.save(update_fields=['class_teacher'])
                        for sib in AcademicClass.objects.filter(course_id=ac.course_id, academic_year_id=ac.academic_year_id).exclude(pk=ac.pk):
                            ClassTeacherAssignment.objects.update_or_create(
                                academic_class=sib,
                                defaults={
                                    'faculty': ct_assign.faculty,
                                    'approval_status': 'APPROVED',
                                    'source_department': ct_assign.source_department,
                                    'source_stream': ct_assign.source_stream,
                                    'approved_by': request.user,
                                    'approval_date': timezone.now(),
                                }
                            )
                            sib.class_teacher = tp
                            sib.save(update_fields=['class_teacher'])
                return Response({"message": "Class teacher request approved.", "approval_status": "APPROVED"}, status=status.HTTP_200_OK)
            else:
                ct_assign.approval_status = 'REJECTED'
                ct_assign.approved_by = request.user
                ct_assign.approval_date = timezone.now()
                ct_assign.save(update_fields=['approval_status', 'approved_by', 'approval_date', 'updated_at'])
                return Response({"message": "Class teacher request rejected.", "approval_status": "REJECTED"}, status=status.HTTP_200_OK)

        assignment = get_object_or_404(
            TeacherAssignment.objects.select_related(
                'teacher__user',
                'teacher__department',
                'subject',
                'academic_class__course__department',
                'target_department',
            ),
            pk=pk
        )

        if getattr(request.user, 'role', '') == CustomUser.Role.HOD:
            if getattr(assignment, 'target_department_id', None):
                if not managed_ids or (
                    assignment.target_department_id not in managed_ids
                    and assignment.teacher.department_id not in managed_ids
                ):
                    raise PermissionDenied("You can only action shared teaching requests targeting or involving your department.")
            else:
                if not managed_ids or assignment.teacher.department_id not in managed_ids:
                    raise PermissionDenied("You can only action requests involving faculty from your own department.")

        requesting_dept = assignment.academic_class.course.department if (assignment.academic_class and assignment.academic_class.course) else None
        teacher_full_name = assignment.teacher.user.get_full_name() or assignment.teacher.user.username
        sub_display = f"{assignment.subject.code} - {assignment.subject.name}" if assignment.subject else "assigned course"

        from timetable.models import TimetableSlot
        from timetable.services import TimetableConflictService

        if action_choice == 'APPROVE':
            activated_slots = 0
            slot_conflicts = []
            with transaction.atomic():
                assignment.approval_status = 'APPROVED'
                assignment.is_active = True
                assignment.approved_by = request.user
                assignment.approval_date = timezone.now()
                assignment.save(update_fields=['approval_status', 'is_active', 'approved_by', 'approval_date', 'updated_at'])

                pending_slots = TimetableSlot.objects.filter(
                    teacher_assignment=assignment,
                    is_active=False,
                ).select_related('period', 'academic_class', 'course_basket_item', 'classroom')
                for slot in pending_slots:
                    conflicts = TimetableConflictService.check_conflicts(
                        period=slot.period,
                        teacher_assignment=assignment,
                        slot_type=slot.slot_type,
                        academic_class=slot.academic_class,
                        course_basket_item=slot.course_basket_item,
                        classroom=slot.classroom,
                        exclude_slot_id=slot.id,
                    )
                    if conflicts:
                        slot_conflicts.extend([c['message'] for c in conflicts])
                    else:
                        # Archive any stale disabled-semester slot on the same day/period before activating
                        if slot.period and slot.academic_class_id:
                            stale_qs = TimetableSlot.objects.filter(
                                period__day_of_week=slot.period.day_of_week,
                                period__period_number=slot.period.period_number,
                                academic_class_id=slot.academic_class_id,
                                is_active=True,
                            ).exclude(pk=slot.id)
                            stale_ids = [
                                st.id for st in stale_qs
                                if TimetableConflictService.is_stale_disabled_semester_slot(st)
                            ]
                            if stale_ids:
                                TimetableSlot.objects.filter(id__in=stale_ids).update(is_active=False)
                        slot.is_active = True
                        slot.save(update_fields=['is_active', 'updated_at'])
                        activated_slots += 1

            if requesting_dept:
                try:
                    hod_assignments = DepartmentHODAssignment.objects.filter(
                        department=requesting_dept, is_active=True
                    ).values_list('hod_id', flat=True)
                    for hid in hod_assignments:
                        Notification.objects.create(
                            recipient_id=hid,
                            sender=request.user,
                            title="Cross-Department Faculty Approved",
                            message=f"{dept.name if dept else 'Home department'} approved {teacher_full_name} for {sub_display}.",
                            notification_type=Notification.NotificationType.SYSTEM,
                            status='PUBLISHED'
                        )
                except Exception as notify_err:
                    logger.error("Cross-dept notification error: %s", notify_err)

            return Response({
                "message": f"Cross-department assignment for {teacher_full_name} approved successfully.",
                "approval_status": "APPROVED",
                "activated_slots": activated_slots,
                "slot_conflicts": slot_conflicts,
            }, status=status.HTTP_200_OK)
        else:
            with transaction.atomic():
                assignment.approval_status = 'REJECTED'
                assignment.is_active = False
                assignment.save(update_fields=['approval_status', 'is_active', 'updated_at'])
                TimetableSlot.objects.filter(teacher_assignment=assignment, is_active=False).delete()

            if requesting_dept:
                try:
                    hod_assignments = DepartmentHODAssignment.objects.filter(
                        department=requesting_dept, is_active=True
                    ).values_list('hod_id', flat=True)
                    for hid in hod_assignments:
                        Notification.objects.create(
                            recipient_id=hid,
                            sender=request.user,
                            title="Cross-Department Faculty Allocation Declined",
                            message=f"{dept.name if dept else 'Department'} declined the allocation request for {teacher_full_name} on {sub_display}.",
                            notification_type=Notification.NotificationType.SYSTEM,
                            status='PUBLISHED'
                        )
                except Exception as notify_err:
                    logger.error("Cross-dept notification error: %s", notify_err)

            return Response({
                "message": f"Cross-department assignment for {teacher_full_name} rejected.",
                "approval_status": "REJECTED"
            }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'])
    def reject(self, request, pk=None):
        if getattr(request.user, 'role', '') == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals cannot reject pending faculty registrations.")
        dept = resolve_safe_hod_department(request.user)
        try:
            teacher = TeacherProfile.objects.select_related('user').get(id=pk, department=dept)
        except TeacherProfile.DoesNotExist:
            return Response({"detail": "Pending teacher record not found in your department."}, status=status.HTTP_404_NOT_FOUND)

        with transaction.atomic():
            teacher.user.account_status = 'REJECTED'
            teacher.user.is_active = False
            teacher.user.save(
                update_fields=['account_status', 'is_active', 'updated_at']
                if hasattr(CustomUser, 'updated_at')
                else ['account_status', 'is_active']
            )

            teacher.is_active = False
            teacher.save(
                update_fields=['is_active', 'updated_at']
                if hasattr(TeacherProfile, 'updated_at')
                else ['is_active']
            )

        return Response(
            {"message": f"{teacher.user.get_full_name() or teacher.user.username} registration rejected."},
            status=status.HTTP_200_OK
        )


class HODFacultyManagementViewSet(viewsets.ViewSet):
    permission_classes = [IsAuthenticated, IsHODOrPrincipalReadOnly]

    def retrieve(self, request, pk=None):
        """
        GET /api/v1/faculty/hod/teachers/<pk>/
        Strictly resolves a single TeacherProfile by database PK within the caller's authorized scope.
        """
        if pk is None or not str(pk).strip().isdigit():
            return Response({"detail": "Faculty profile not found."}, status=status.HTTP_404_NOT_FOUND)

        teacher = TeacherProfile.objects.select_related('user', 'department').filter(pk=int(pk), is_active=True).first()
        if not teacher:
            return Response({"detail": "Faculty profile not found."}, status=status.HTTP_404_NOT_FOUND)

        user_role = str(getattr(request.user, 'role', '') or '').upper()
        is_privileged = user_role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL] or request.user.is_superuser
        if not is_privileged:
            managed_depts = get_hod_managed_departments(request.user, raise_exception=False)
            dept = managed_depts[0] if managed_depts else resolve_safe_hod_department(request.user)
            allowed_dept_ids = {d.id for d in managed_depts if d} if managed_depts else ({dept.id} if dept else set())
            if teacher.user_id != request.user.id and teacher.department_id not in allowed_dept_ids:
                raise PermissionDenied("You are not authorized to view faculty profiles outside your department.")

        from faculty.serializers import TeacherProfileSerializer
        return Response(TeacherProfileSerializer(teacher, context={'request': request}).data, status=status.HTTP_200_OK)

    def list(self, request):
        user_role = getattr(request.user, 'role', '')
        managed_depts = get_hod_managed_departments(request.user, raise_exception=False)
        dept = managed_depts[0] if managed_depts else resolve_safe_hod_department(request.user)
        unscoped_admin_or_principal = (
            user_role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL] or request.user.is_superuser
        ) and not dept
        if not dept and not unscoped_admin_or_principal:
            return Response([], status=status.HTTP_200_OK)

        target_depts = managed_depts if managed_depts else ([dept] if dept else [])
        if user_role == CustomUser.Role.HOD and dept:
            ensure_hod_teacher_profile(request.user, dept)

        if unscoped_admin_or_principal:
            teachers = TeacherProfile.objects.filter(
                is_active=True,
            ).select_related('user', 'department').distinct().order_by('id')
        elif user_role == CustomUser.Role.HOD:
            teachers = TeacherProfile.objects.filter(
                Q(department__in=target_depts) | Q(user=request.user),
                is_active=True,
            ).select_related('user', 'department').distinct().order_by('id')
        else:
            teachers = TeacherProfile.objects.filter(
                department__in=target_depts,
                is_active=True,
            ).select_related('user', 'department').distinct().order_by('id')

        teacher_list = list(teachers)
        teacher_ids = [t.id for t in teacher_list]
        assignments_by_tid = {tid: [] for tid in teacher_ids}
        ct_classes_by_tid = {tid: [] for tid in teacher_ids}
        if teacher_ids:
            for a in (
                TeacherAssignment.objects.filter(teacher_id__in=teacher_ids, is_active=True)
                .select_related('subject', 'academic_class__course', 'academic_class__academic_year')
            ):
                assignments_by_tid[a.teacher_id].append(a)
            for ac in (
                AcademicClass.objects.filter(class_teacher_id__in=teacher_ids)
                .select_related('course', 'academic_year')
            ):
                ct_classes_by_tid[ac.class_teacher_id].append(ac)

        data = []
        for t in teacher_list:
            active_assignments = assignments_by_tid.get(t.id, [])

            class_teacher_classes = ct_classes_by_tid.get(t.id, [])
            class_teacher_of = [str(c) for c in class_teacher_classes]

            total_credits = sum(getattr(a.subject, 'credits', 3) for a in active_assignments if a.subject)

            full_name = t.user.get_full_name() or t.user.username
            role_val = getattr(t.user, 'role', 'TEACHER')
            is_hod_user = 'HOD' in str(role_val).upper()

            data.append({
                "id": str(t.id),
                "user_id": str(t.user.id),
                "full_name": full_name,
                "name": full_name,
                "username": t.user.username,
                "email": t.user.email,
                "phone": getattr(t.user, 'phone_number', '') or '',
                "role": role_val,
                "user": {
                    "id": str(t.user.id),
                    "username": t.user.username,
                    "first_name": t.user.first_name,
                    "last_name": t.user.last_name,
                    "email": t.user.email,
                    "role": role_val
                },
                "department": {
                    "id": t.department.id,
                    "name": t.department.name,
                    "code": getattr(t.department, 'code', '') or ''
                } if t.department else None,
                "department_id": t.department.id if t.department else None,
                "department_name": t.department.name if t.department else "",
                "employee_id": t.employee_id,
                "designation": "HOD" if is_hod_user else (getattr(t, 'designation', None) or 'Assistant Professor'),
                "qualification": getattr(t, 'qualification', '') or '',
                "specialization": getattr(t, 'specialization', '') or '',
                "date_of_birth": t.date_of_birth.isoformat() if getattr(t, 'date_of_birth', None) else None,
                "blood_group": getattr(t, 'blood_group', '') or '',
                "office_location": getattr(t, 'office_location', '') or '',
                "certificates": getattr(t, 'certificates', '') or '',
                "bio": getattr(t, 'bio', '') or '',
                "joining_date": t.joining_date.isoformat() if getattr(t, 'joining_date', None) else None,
                "is_active": t.is_active and (t.user.account_status == CustomUser.AccountStatus.ACTIVE),
                "is_class_teacher": len(class_teacher_of) > 0,
                "class_teacher_classes": class_teacher_of,
                "total_workload_hours": total_credits,
                "assignments": [
                    {
                        "id": a.id,
                        "class_name": str(a.academic_class) if a.academic_class else "—",
                        "subject_name": a.subject.name if a.subject else "—",
                        "subject_code": a.subject.code if a.subject else "—",
                        "credits": getattr(a.subject, 'credits', 3) if a.subject else 0
                    }
                    for a in active_assignments
                ]
            })
        pending_sub_qs = FacultyLeaveSubstitution.objects.filter(
            is_cross_department=True,
            target_hod_status='PENDING',
        ).exclude(
            leave_request__hod_status=ApprovalStatusChoices.REJECTED
        ).exclude(
            leave_request__principal_status=ApprovalStatusChoices.REJECTED
        )
        if not unscoped_admin_or_principal:
            pending_sub_qs = pending_sub_qs.filter(target_department__in=target_depts)
        pending_sub_qs = pending_sub_qs.select_related(
            'leave_request__requester__user',
            'leave_request__requester__department',
            'substitute_teacher__user',
            'substitute_teacher__department',
            'target_department',
        ).distinct().order_by('-id')

        for psub in pending_sub_qs:
            lr_obj = psub.leave_request
            req_prof = getattr(lr_obj, 'requester', None)
            req_dept_obj = getattr(req_prof, 'department', None) if req_prof else None
            req_u = getattr(req_prof, 'user', None) if req_prof else None
            absent_name = (req_u.get_full_name() or req_u.username) if req_u else "Faculty"
            sub_t = psub.substitute_teacher
            sub_u = getattr(sub_t, 'user', None) if sub_t else None
            sub_name = (sub_u.get_full_name() or sub_u.username) if sub_u else "Substitute Faculty"
            data.append({
                "id": f"sub-{psub.id}",
                "assignment_id": psub.id,
                "type_key": "CROSS_DEPT_SUBSTITUTION",
                "request_kind": "CROSS_DEPT_SUBSTITUTION",
                "is_sharing": False,
                "target_department_id": psub.target_department_id,
                "target_department_name": psub.target_department.name if psub.target_department else None,
                "teacher_id": psub.substitute_teacher_id,
                "teacher_name": sub_name,
                "teacher_email": getattr(sub_u, 'email', ''),
                "employee_id": getattr(sub_t, 'employee_id', '') if sub_t else '',
                "requesting_department": req_dept_obj.name if req_dept_obj else "External Department",
                "class_name": psub.class_name or "Class Cohort",
                "academic_batch": f"{psub.date.isoformat() if psub.date else ''} · Period {psub.period}",
                "subject_code": f"SUB P{psub.period}",
                "subject_name": f"{psub.subject_name or 'Class'} (Covering for {absent_name})",
                "paper_type": "SUBSTITUTION",
                "credits": 0,
                "submitted_on": psub.date.strftime("%d %b %Y") if psub.date else "Recent",
                "approval_status": "PENDING",
                "pending_slots_count": 1,
                "pending_slots": [
                    {
                        "slot_id": psub.id,
                        "day_of_week": psub.date.strftime("%a").upper() if psub.date else "",
                        "period_number": psub.period,
                        "classroom": "",
                    }
                ],
            })

        return Response(data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='add-faculty')
    def add_faculty(self, request):
        """
        POST /api/v1/faculty/hod/teachers/add-faculty/
        Allows an active HOD to directly create an ACTIVE department faculty account
        without an external verification code.
        """
        if getattr(request.user, 'role', '') == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot add faculty directly.")
        dept = resolve_safe_hod_department(request.user)
        if not dept:
            return Response({"detail": "HOD Department not resolved."}, status=status.HTTP_403_FORBIDDEN)

        serializer = HodDirectAddFacultySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        vd = serializer.validated_data

        with transaction.atomic():
            new_user = CustomUser.objects.create_user(
                username=vd['resolved_email'],
                email=vd['resolved_email'],
                password=vd['password'],
                first_name=vd['resolved_first_name'],
                last_name=vd['resolved_last_name'],
                phone_number=vd['resolved_phone'],
                role=CustomUser.Role.TEACHER,
                account_status=CustomUser.AccountStatus.ACTIVE,
                is_active=True,
                approved_by=request.user,
                approval_date=timezone.now(),
            )
            profile = TeacherProfile.objects.create(
                user=new_user,
                department=dept,
                employee_id=vd['resolved_employee_id'],
                designation=(vd.get('designation') or '').strip(),
                qualification=(vd.get('qualification') or '').strip(),
                specialization=(vd.get('specialization') or '').strip(),
                joining_date=timezone.localdate(),
                is_active=True,
            )
            AuditLog.objects.create(
                user=request.user,
                action="FACULTY_CREATED_BY_HOD",
                module="FACULTY",
                object_type="TeacherProfile",
                object_id=str(profile.id),
                metadata={
                    "faculty_username": new_user.username,
                    "faculty_email": new_user.email,
                    "department_id": dept.id,
                    "department_code": dept.code,
                },
            )

        out = TeacherProfileSerializer(profile, context={'request': request}).data
        return Response(
            {
                "message": f"Faculty member '{new_user.get_full_name()}' added to {dept.name}.",
                "faculty": out,
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=False, methods=['post'], url_path='assign')
    def assign_subject_class(self, request):
        dept = resolve_safe_hod_department(request.user)
        if not dept:
            return Response({"detail": "HOD Department not resolved."}, status=status.HTTP_403_FORBIDDEN)

        teacher_id = request.data.get('teacher_id')
        class_id = request.data.get('academic_class_id')
        subject_id = request.data.get('subject_id')
        basket_item_id = request.data.get('course_basket_item_id')

        try:
            teacher_queryset = TeacherProfile.objects.select_related('user', 'department')
            if basket_item_id:
                teacher = teacher_queryset.get(
                    id=teacher_id,
                    is_active=True,
                    user__account_status=CustomUser.AccountStatus.ACTIVE
                )
            else:
                teacher = teacher_queryset.get(id=teacher_id, department=dept)
        except TeacherProfile.DoesNotExist:
            return Response({"detail": "Teacher not found in your department."}, status=status.HTTP_404_NOT_FOUND)

        try:
            academic_class = AcademicClass.objects.get(id=class_id, course__department=dept)
        except AcademicClass.DoesNotExist:
            return Response({"detail": "Academic Class not found in your department."}, status=status.HTTP_404_NOT_FOUND)

        try:
            subject = Subject.objects.get(id=subject_id)
        except Subject.DoesNotExist:
            return Response({"detail": "Subject does not exist."}, status=status.HTTP_404_NOT_FOUND)

        basket_item = None
        if basket_item_id:
            try:
                basket_item = CourseBasketItem.objects.select_related(
                    'course_basket__academic_class__course__department'
                ).get(
                    id=basket_item_id,
                    is_active=True,
                    course_basket__is_active=True
                )
            except CourseBasketItem.DoesNotExist:
                return Response({"detail": "Active basket paper not found."}, status=status.HTTP_404_NOT_FOUND)

            if (
                basket_item.course_basket.academic_class_id != academic_class.id
                or basket_item.subject_id != subject.id
            ):
                return Response(
                    {"detail": "Basket paper must match the selected subject and academic class."},
                    status=status.HTTP_400_BAD_REQUEST
                )

        is_cross_dept = (teacher.department_id != dept.id)
        assigned_status = 'PENDING' if is_cross_dept else 'APPROVED'
        approved_by_user = None if is_cross_dept else request.user
        approval_date_val = None if is_cross_dept else timezone.now()
        is_active_val = not is_cross_dept

        with transaction.atomic():
            assignment = TeacherAssignment.objects.select_for_update().filter(
                teacher=teacher,
                academic_class=academic_class,
                subject=subject
            ).first()

            if assignment is None:
                assignment = TeacherAssignment.objects.create(
                    teacher=teacher,
                    academic_class=academic_class,
                    subject=subject,
                    course_basket_item=basket_item,
                    is_active=is_active_val,
                    approval_status=assigned_status,
                    approved_by=approved_by_user,
                    approval_date=approval_date_val
                )
            elif basket_item and assignment.course_basket_item_id not in (None, basket_item.id):
                return Response(
                    {"detail": "This teacher, class, and subject already have a different basket assignment."},
                    status=status.HTTP_400_BAD_REQUEST
                )
            else:
                assignment.course_basket_item = basket_item
                assignment.is_active = is_active_val
                assignment.approval_status = assigned_status
                assignment.approved_by = approved_by_user
                assignment.approval_date = approval_date_val
                assignment.save()

            AuditLog.objects.create(
                user=request.user,
                action="WORKLOAD_ASSIGNED",
                module="FACULTY",
                object_type="TeacherAssignment",
                object_id=str(assignment.id),
                metadata={
                    "teacher": teacher.user.username,
                    "class": str(academic_class),
                    "subject": subject.code,
                    "course_basket_item_id": basket_item.id if basket_item else None,
                    "department_id": dept.id,
                    "is_cross_dept": is_cross_dept
                }
            )

        return Response({
            "message": f"Successfully assigned {subject.name} to {teacher.user.username} for {academic_class}." +
                       (" (Pending external department HOD approval)" if is_cross_dept else ""),
            "approval_status": assigned_status
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='assign-class-teacher')
    def assign_class_teacher(self, request):
        managed_depts = get_hod_managed_departments(request.user, raise_exception=False)
        dept = managed_depts[0] if managed_depts else resolve_safe_hod_department(request.user)
        if not dept:
            return Response({"detail": "HOD Department not resolved."}, status=status.HTTP_403_FORBIDDEN)
        if classify_language_department(dept).get('class_teacher_disabled'):
            raise PermissionDenied("Class Teacher assignment is disabled for Second Language departments.")
        target_depts = managed_depts if managed_depts else [dept]

        teacher_id = request.data.get('teacher_id')
        class_id = request.data.get('academic_class_id')

        try:
            teacher = TeacherProfile.objects.get(id=teacher_id, department__in=target_depts)
            academic_class = AcademicClass.objects.get(id=class_id, course__department__in=target_depts)
        except (TeacherProfile.DoesNotExist, AcademicClass.DoesNotExist):
            return Response(
                {"detail": "Teacher or Academic Class not found within your department."},
                status=status.HTTP_404_NOT_FOUND
            )

        with transaction.atomic():
            previous_teacher = getattr(academic_class, 'class_teacher', None)
            academic_class.class_teacher = teacher
            academic_class.save(update_fields=['class_teacher'])
            ClassTeacherAssignment.objects.update_or_create(
                academic_class=academic_class,
                defaults={'faculty': teacher.user},
            )
            sync_batch_class_teachers(
                course_id=academic_class.course_id,
                academic_year_id=academic_class.academic_year_id,
            )

            AuditLog.objects.create(
                user=request.user,
                action="CLASS_TEACHER_ASSIGNED",
                module="ACADEMICS",
                object_type="AcademicClass",
                object_id=str(academic_class.id),
                metadata={
                    "class_name": str(academic_class),
                    "new_teacher": teacher.user.username,
                    "previous_teacher": previous_teacher.user.username if previous_teacher else None,
                    "department_id": dept.id
                }
            )

        return Response({
            "message": f"{teacher.user.get_full_name() or teacher.user.username} successfully assigned as Class Teacher for {academic_class}."
        }, status=status.HTTP_200_OK)