import os
import logging
from django.db import IntegrityError, models, transaction
from django.db.models import Count, ProtectedError, Q
from django.utils import timezone
from rest_framework import generics, status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework_simplejwt.views import TokenObtainPairView

from common.permissions import IsPrincipalUserRole, IsPrincipalOrAdmin, IsActiveHODUser
from common.models import AuditLog
from faculty.models import TeacherProfile
from students.models import StudentMaster
from academics.models import Department, DepartmentHODAssignment, Course, AcademicClass, Subject
from notifications.models import Notification
from common.utils import get_active_hod_department

from .models import CustomUser, PrincipalProfile
from .permissions import IsInstitutionalAdmin, IsCollegePrincipal, IsActiveHOD, IsActiveTeacher
from .serializers import (
    CustomTokenObtainPairSerializer,
    PrincipalRegistrationSerializer,
    PendingPrincipalApprovalSerializer,
    AdminCreatePrincipalSerializer,
    HODRegistrationSerializer,
    PendingHODApprovalSerializer,
    HODAssignAndApproveSerializer,
    RejectionPayloadSerializer,
    TeacherRegistrationSerializer,
    PendingTeacherApprovalSerializer,
    StudentRegistrationSerializer,
    PendingStudentApprovalSerializer,
)

logger = logging.getLogger(__name__)


class CustomTokenObtainPairView(TokenObtainPairView):
    """
    POST /api/v1/auth/login/
    Enforces account_status == 'ACTIVE'.
    """
    serializer_class = CustomTokenObtainPairSerializer
    throttle_scope = 'login'


class LogoutView(generics.GenericAPIView):
    """
    POST /api/v1/auth/logout/
    Blacklists the submitted refresh token so it can no longer be used.
    """
    permission_classes = [AllowAny]
    throttle_scope = 'login'

    def post(self, request):
        refresh_token = request.data.get('refresh') or request.data.get('refresh_token')
        if not refresh_token:
            return Response({"detail": "Refresh token is required."}, status=status.HTTP_400_BAD_REQUEST)
        try:
            from rest_framework_simplejwt.tokens import RefreshToken
            token = RefreshToken(refresh_token)
            token.blacklist()
            return Response({"message": "Successfully logged out."}, status=status.HTTP_200_OK)
        except Exception as e:
            logger.info(f"Logout token notice: {e}")
            return Response({"message": "Token was already invalid or expired."}, status=status.HTTP_200_OK)


def _validate_hod_department_level_match(department, candidate_user):
    """
    Ensures an HOD/faculty candidate cannot be assigned across UG and PG department tracks.
    Raises DRF ValidationError (HTTP 400) on cross-level mismatch.
    """
    from rest_framework.exceptions import ValidationError as DRFValidationError
    from .principal_portal_helpers import (
        resolve_department_academic_level,
        _resolve_user_academic_level,
    )

    dept_level = resolve_department_academic_level(department)
    tp = TeacherProfile.objects.filter(user=candidate_user).select_related('department').first()
    if tp and getattr(tp, 'department', None):
        cand_level = resolve_department_academic_level(tp.department)
    elif tp and getattr(tp, 'academic_level', None) in ('UG', 'PG'):
        cand_level = tp.academic_level
    elif getattr(candidate_user, 'requested_department', None):
        cand_level = resolve_department_academic_level(candidate_user.requested_department)
    else:
        cand_level = _resolve_user_academic_level(candidate_user)

    if cand_level in ('UG', 'PG') and cand_level != dept_level:
        raise DRFValidationError({
            "detail": (
                f"Cross-level assignment blocked: {cand_level} HOD/faculty cannot be assigned "
                f"to {dept_level} department '{department.name}' ({department.code})."
            )
        })
    return dept_level


def _execute_hod_assignment_atomic(department, candidate_user, actor_user):
    """
    Single source of truth utility for atomic HOD appointment and reassignment.
    Safely retires any existing active HOD for the department, links English streams
    (BA Communicative English & BA Literature) under one HOD account when applicable,
    and provisions the TeacherProfile so HOD/Subject Teacher access works seamlessly.
    """
    from common.utils import (
        classify_language_department,
        ensure_english_department_streams,
        ensure_hod_teacher_profile,
    )
    from academics.models import AcademicLevel, is_mba_pg_department, is_mca_pg_department

    dept_level = _validate_hod_department_level_match(department, candidate_user)

    today = timezone.now().date()
    dept_info = classify_language_department(department)
    is_mba_or_mca_pg = is_mba_pg_department(department) or is_mca_pg_department(department)

    # Collect primary department plus any counterpart English stream departments if modeled separately
    target_departments = [department]
    if dept_info['is_english_department']:
        counterpart_depts = Department.objects.filter(
            is_active=True
        ).filter(
            Q(code__iexact='BA_CE')
            | Q(code__iexact='BA_LIT')
            | Q(code__iexact='ENG')
            | Q(name__icontains='Communicative English')
            | Q(name__icontains='English Literature')
        ).exclude(pk=department.pk)
        for extra_d in counterpart_depts:
            target_departments.append(extra_d)

    with transaction.atomic():
        # Activate candidate user account and promote Teacher -> HOD if appointed directly
        if candidate_user.role == CustomUser.Role.TEACHER:
            candidate_user.role = CustomUser.Role.HOD
        candidate_user.account_status = CustomUser.AccountStatus.ACTIVE
        candidate_user.is_active = True
        candidate_user.academic_level = dept_level
        candidate_user.approved_by = actor_user
        candidate_user.approval_date = timezone.now()
        if not dept_info['is_english_department'] or not candidate_user.requested_department_id:
            candidate_user.requested_department = department
        candidate_user.save(
            update_fields=[
                'role', 'account_status', 'is_active', 'academic_level',
                'approved_by', 'approval_date', 'requested_department', 'updated_at'
            ]
        )

        # Keep non-English UG / MSW / MCom HOD accounts 1-to-1; allow PG HOD to hold MBA + MCA together
        target_dept_ids = [d.id for d in target_departments]
        if not dept_info['is_english_department']:
            prior_other_tenures = DepartmentHODAssignment.objects.select_for_update().filter(
                hod=candidate_user,
                is_active=True,
            ).select_related('department').exclude(department_id__in=target_dept_ids)
            for prev_tenure in prior_other_tenures:
                if is_mba_or_mca_pg and prev_tenure.department and (
                    is_mba_pg_department(prev_tenure.department)
                    or is_mca_pg_department(prev_tenure.department)
                ):
                    continue
                prev_tenure.is_active = False
                prev_tenure.end_date = today
                prev_tenure.save(update_fields=['is_active', 'end_date', 'updated_at'])
                if prev_tenure.department and getattr(prev_tenure.department, 'hod_id', None) == candidate_user.id:
                    prev_tenure.department.hod = None
                    prev_tenure.department.save(update_fields=['hod', 'updated_at'])

        primary_assignment = None
        for idx, target_dept in enumerate(target_departments):
            active_tenures = DepartmentHODAssignment.objects.select_for_update().filter(
                department=target_dept,
                is_active=True
            )
            for tenure in active_tenures:
                tenure.is_active = False
                tenure.end_date = today
                tenure.save(update_fields=['is_active', 'end_date', 'updated_at'])

            assignment, _ = DepartmentHODAssignment.objects.update_or_create(
                department=target_dept,
                hod=candidate_user,
                defaults={
                    'is_active': True,
                    'start_date': today,
                    'end_date': None,
                    'academic_level': dept_level if dept_level in ('UG', 'PG') else AcademicLevel.UG,
                    'assigned_by': actor_user
                }
            )
            if idx == 0:
                primary_assignment = assignment

            if hasattr(target_dept, 'hod'):
                target_dept.hod = candidate_user
                update_dept_fields = ['hod', 'updated_at']
                if dept_info['is_language_department'] and not target_dept.is_language_department:
                    target_dept.is_language_department = True
                    update_dept_fields.append('is_language_department')
                target_dept.save(update_fields=update_dept_fields)

        if dept_info['is_english_department']:
            ensure_english_department_streams(department, hod_user=candidate_user, actor_user=actor_user)
        elif dept_info['is_second_language_department'] and not department.is_language_department:
            department.is_language_department = True
            department.save(update_fields=['is_language_department', 'updated_at'])

        from academics.views.utils import ensure_language_department_courses, sync_departments_with_admin_semesters
        if dept_info['is_language_department'] or any(getattr(d, 'is_language_department', False) for d in target_departments):
            ensure_language_department_courses(departments=target_departments)
        sync_departments_with_admin_semesters(departments=target_departments, ensure_baskets=True)

        # Ensure candidate HOD has an active TeacherProfile (direct HOD + Subject Teacher link)
        ensure_hod_teacher_profile(candidate_user, department)

        AuditLog.objects.create(
            user=actor_user,
            action="HOD_ASSIGNED_AND_APPROVED",
            module="ACADEMICS",
            object_type="DepartmentHODAssignment",
            object_id=str(primary_assignment.id),
            metadata={
                "department_code": department.code,
                "department_id": department.id,
                "linked_department_ids": [d.id for d in target_departments],
                "is_english_department": dept_info['is_english_department'],
                "is_second_language_department": dept_info['is_second_language_department'],
                "hod_id": str(candidate_user.id),
                "hod_username": candidate_user.username,
                "approved_by": actor_user.username
            }
        )

        if dept_info['is_english_department']:
            notif_msg = (
                f"You have been appointed as HOD of {department.name} ({department.code}) "
                f"with unified access across BA Communicative English and BA Literature."
            )
        elif dept_info['is_second_language_department']:
            notif_msg = (
                f"You have been appointed as HOD & Subject Teacher for {department.name} ({department.code})."
            )
        else:
            notif_msg = (
                f"You have been officially appointed as Head of Department for {department.name} ({department.code})."
            )

        Notification.objects.create(
            recipient=candidate_user,
            title="HOD Appointment Approved",
            message=notif_msg,
            notification_type=Notification.NotificationType.SYSTEM
        )

    return primary_assignment


def _roll_sort_key(roll_val, adm_val, name_val):
    raw = str(roll_val or adm_val or "").strip()
    import re
    parts = [int(tok) if tok.isdigit() else tok.lower() for tok in re.split(r'(\d+)', raw) if tok]
    return (0 if parts else 1, [(0, p) if isinstance(p, int) else (1, p) for p in parts], (name_val or "").lower())


def _get_department_student_counts_map(depts):
    """Compute active/enrolled student counts per department using bulk queries."""
    from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment
    from common.utils import classify_language_department

    depts = list(depts or [])
    if not depts:
        return {}
    dept_ids = {d.id for d in depts}
    stu_sets = {did: set() for did in dept_ids}

    for sid, d_id, c_dept_id in (
        StudentMaster.objects.exclude(
            academic_status__in=[StudentMaster.AcademicStatus.DISCONTINUED, StudentMaster.AcademicStatus.ALUMNI]
        )
        .filter(Q(department_id__in=dept_ids) | Q(course__department_id__in=dept_ids))
        .values_list('id', 'department_id', 'course__department_id')
    ):
        if d_id in stu_sets:
            stu_sets[d_id].add(sid)
        if c_dept_id in stu_sets:
            stu_sets[c_dept_id].add(sid)

    for sid, ac_dept_id in (
        StudentAcademicEnrollment.objects.filter(
            academic_class__course__department_id__in=dept_ids,
            status__in=['ENROLLED', 'ACTIVE'],
        )
        .exclude(
            student__academic_status__in=[
                StudentMaster.AcademicStatus.DISCONTINUED,
                StudentMaster.AcademicStatus.ALUMNI,
            ]
        )
        .values_list('student_id', 'academic_class__course__department_id')
    ):
        if ac_dept_id in stu_sets:
            stu_sets[ac_dept_id].add(sid)

    zero_lang_dept_ids = {
        d.id
        for d in depts
        if not stu_sets.get(d.id)
        and (
            classify_language_department(d).get('is_second_language_department')
            or classify_language_department(d).get('is_language_department')
        )
    }
    if zero_lang_dept_ids:
        for s_dept_id, sid in (
            StudentSubjectEnrollment.objects.filter(
                course_basket_item__subject__course__department_id__in=zero_lang_dept_ids,
                status__in=['REGISTERED', 'ENROLLED', 'ACTIVE'],
            ).values_list('course_basket_item__subject__course__department_id', 'student_academic_enrollment__student_id')
        ):
            if s_dept_id in stu_sets and sid:
                stu_sets[s_dept_id].add(sid)

    return {did: len(sids) for did, sids in stu_sets.items()}


def _get_department_student_count(dept):
    return _get_department_student_counts_map([dept]).get(dept.id, 0)


def _resolve_batch_class_teacher(ac):
    from faculty.models import ClassTeacherAssignment

    cta = (
        ClassTeacherAssignment.objects.filter(academic_class=ac)
        .select_related('faculty__teacher_profile')
        .first()
    )
    if not cta:
        cta = (
            ClassTeacherAssignment.objects.filter(
                academic_class__course_id=ac.course_id,
                academic_class__academic_year_id=ac.academic_year_id,
                academic_class__is_active=True,
            )
            .select_related('faculty__teacher_profile')
            .first()
        )
    if cta and cta.faculty:
        tp = getattr(cta.faculty, 'teacher_profile', None)
        return cta.faculty, tp

    if ac.class_teacher and ac.class_teacher.user:
        return ac.class_teacher.user, ac.class_teacher
    return None, None


class PrincipalPortalViewSet(viewsets.ViewSet):
    """
    College Principal Operational Portal ViewSet:
    GET  /api/v1/principal/dashboard/
    GET  /api/v1/principal/departments/
    GET  /api/v1/principal/departments/<id>/batches-overview/
    GET  /api/v1/principal/hods/
    GET  /api/v1/principal/pending-hods/
    POST /api/v1/principal/<id>/approve-hod/
    POST /api/v1/principal/<id>/reject-hod/
    POST /api/v1/principal/hods/remove/
    POST /api/v1/principal/hods/approve-and-assign/
    """
    permission_classes = [IsAuthenticated, IsPrincipalOrAdmin]

    @action(detail=False, methods=['get'], url_path='departments')
    def list_departments(self, request):
        """
        GET /api/v1/principal/departments/?academic_level=UG|PG|ALL
        Returns active departments scoped by academic_level (excluding UG Hindi pool as configured).
        """
        from common.utils import classify_language_department
        from .principal_portal_helpers import (
            is_excluded_ug_hindi_department,
            normalize_academic_level_param,
            resolve_department_academic_level,
        )

        level_filter = normalize_academic_level_param(
            request.query_params.get('academic_level') or request.query_params.get('level'),
            allow_all=True,
        )
        if level_filter == '__INVALID__':
            return Response(
                {"detail": "academic_level must be 'UG', 'PG', or 'ALL'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        all_active = list(Department.objects.filter(is_active=True).select_related('hod').order_by('name'))
        departments = []
        for d in all_active:
            if is_excluded_ug_hindi_department(d):
                continue
            d_lvl = resolve_department_academic_level(d)
            if level_filter in ('UG', 'PG') and d_lvl != level_filter:
                continue
            departments.append(d)

        dept_ids = [d.id for d in departments]

        hod_assign_by_dept = {}
        for ha in (
            DepartmentHODAssignment.objects.filter(department_id__in=dept_ids, is_active=True)
            .select_related('hod')
            .order_by('-start_date', '-id')
        ):
            hod_assign_by_dept.setdefault(ha.department_id, ha)

        teacher_counts = dict(
            TeacherProfile.objects.filter(department_id__in=dept_ids, is_active=True)
            .values('department_id')
            .annotate(cnt=Count('id'))
            .values_list('department_id', 'cnt')
        )
        student_counts = _get_department_student_counts_map(departments)

        results = []
        for d in departments:
            assignment = hod_assign_by_dept.get(d.id)
            hod_user = assignment.hod if assignment else getattr(d, 'hod', None)
            lang_meta = classify_language_department(d)
            results.append({
                "id": d.id,
                "department_id": d.id,
                "name": d.name,
                "department_name": d.name,
                "code": d.code,
                "department_code": d.code,
                "academic_level": resolve_department_academic_level(d),
                "is_language_department": lang_meta['is_language_department'],
                "is_english_department": lang_meta['is_english_department'],
                "is_second_language_department": lang_meta['is_second_language_department'],
                "total_teachers": teacher_counts.get(d.id, 0),
                "total_students": student_counts.get(d.id, 0),
                "hod": {
                    "id": str(hod_user.id),
                    "full_name": hod_user.get_full_name() or hod_user.username,
                    "email": hod_user.email,
                } if hod_user else None,
            })
        return Response(results, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path=r'departments/(?P<department_id>\d+)/batches-overview')
    def department_batches_overview(self, request, department_id=None):
        """
        GET /api/v1/principal/departments/<department_id>/batches-overview/
        Returns currently active/running batches (respecting Admin enabled semesters),
        each batch's assigned Class Teacher, and all enrolled students with cumulative
        attendance percentage calculated up to today / latest attendance session.
        """
        from attendance.models import AttendanceSession, AttendanceRecord
        from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment
        from common.utils import classify_language_department, get_admin_enabled_semesters_for_class

        dept = Department.objects.filter(id=department_id, is_active=True).first()
        if not dept:
            return Response({"detail": "Active department not found."}, status=status.HTTP_404_NOT_FOUND)

        today = timezone.localdate()
        attended_statuses = {'PRESENT', 'LATE', 'EXCUSED'}
        lang_meta = classify_language_department(dept)

        from faculty.models import ClassTeacherAssignment

        dept_classes = list(
            AcademicClass.objects.filter(
                course__department=dept,
                is_active=True,
                academic_year__is_archived=False,
            )
            .select_related('course', 'academic_year', 'class_teacher__user')
            .order_by('course__name', 'year_number', '-academic_year__start_date')
        )

        # Preload class teacher assignments and cohort enrollments for all batches in this department
        class_ids = [c.id for c in dept_classes]
        cta_by_class = {}
        cta_by_course_ay = {}
        if dept_classes:
            course_ay_pairs = {(c.course_id, c.academic_year_id) for c in dept_classes if c.course_id and c.academic_year_id}
            cta_q = Q(academic_class_id__in=class_ids)
            for cid, ay_id in course_ay_pairs:
                cta_q |= Q(
                    academic_class__course_id=cid,
                    academic_class__academic_year_id=ay_id,
                    academic_class__is_active=True,
                )
            for cta in ClassTeacherAssignment.objects.filter(cta_q).select_related('faculty__teacher_profile', 'academic_class'):
                cta_by_class.setdefault(cta.academic_class_id, cta)
                if cta.academic_class:
                    cta_by_course_ay.setdefault(
                        (cta.academic_class.course_id, cta.academic_class.academic_year_id), cta
                    )

        raw_enrs_by_class = {cid: [] for cid in class_ids}
        if class_ids:
            for enr in (
                StudentAcademicEnrollment.objects.filter(
                    academic_class_id__in=class_ids,
                    status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, 'ACTIVE'],
                )
                .select_related('student__user')
            ):
                raw_enrs_by_class.setdefault(enr.academic_class_id, []).append(enr)

        batches = []
        for ac in dept_classes:
            enabled_sems = get_admin_enabled_semesters_for_class(ac)
            if not enabled_sems:
                continue

            active_sem = (
                int(ac.active_semester)
                if (ac.active_semester and int(ac.active_semester) in enabled_sems)
                else max(enabled_sems)
            )
            year_label = ac.get_year_number_display()
            semester_label = (
                f"Sem {active_sem}"
                if len(enabled_sems) == 1
                else f"Sem {active_sem} (Active: S{', S'.join(str(s) for s in enabled_sems)})"
            )
            batch_label = f"{ac.course.code} · {ac.academic_year.name} · {year_label}"

            cta = cta_by_class.get(ac.id) or cta_by_course_ay.get((ac.course_id, ac.academic_year_id))
            if cta and cta.faculty:
                ct_user = cta.faculty
                ct_profile = getattr(cta.faculty, 'teacher_profile', None)
            elif ac.class_teacher and ac.class_teacher.user:
                ct_user, ct_profile = ac.class_teacher.user, ac.class_teacher
            else:
                ct_user, ct_profile = None, None
            ct_name = (ct_user.get_full_name() or ct_user.username) if ct_user else "Not Assigned"
            ct_email = (ct_user.email or "") if ct_user else ""
            ct_payload = {
                "id": str(ct_user.id),
                "teacher_profile_id": ct_profile.id if ct_profile else None,
                "full_name": ct_name,
                "name": ct_name,
                "username": ct_user.username,
                "email": ct_email,
            } if ct_user else None

            raw_enrs = raw_enrs_by_class.get(ac.id, [])
            # Deduplicate by student_id cleanly
            enrs_by_student = {}
            for enr in raw_enrs:
                if enr.student_id and enr.student_id not in enrs_by_student:
                    enrs_by_student[enr.student_id] = enr
            enrs = list(enrs_by_student.values())

            is_taught_lang_mode = False
            if not enrs and (lang_meta.get('is_second_language_department') or lang_meta.get('is_language_department')):
                # For Second Language / shared Language departments without direct cohort students,
                # gather distinct enrolled students taking this department's subjects in enabled semesters.
                subj_enrs = list(
                    StudentSubjectEnrollment.objects.filter(
                        course_basket_item__subject__course__department=dept,
                        course_basket_item__course_basket__semester_number__in=enabled_sems,
                        student_academic_enrollment__academic_class__academic_year_id=ac.academic_year_id,
                        status__in=['REGISTERED', 'ENROLLED', 'ACTIVE'],
                    )
                    .select_related('student_academic_enrollment__student__user')
                )
                for se in subj_enrs:
                    sae = se.student_academic_enrollment
                    if sae and sae.student_id and sae.student_id not in enrs_by_student:
                        enrs_by_student[sae.student_id] = sae
                enrs = list(enrs_by_student.values())
                is_taught_lang_mode = bool(enrs)

            enr_ids = [e.id for e in enrs]
            base_sessions_q = (
                Q(academic_class=ac)
                | Q(assignment__academic_class=ac)
                | Q(timetable_slot__academic_class=ac)
            )
            if is_taught_lang_mode:
                base_sessions_q |= (
                    Q(assignment__subject__course__department=dept, assignment__academic_class__academic_year_id=ac.academic_year_id)
                )

            all_past_sessions = AttendanceSession.objects.filter(
                base_sessions_q,
                session_date__lte=today,
            ).distinct()

            # Prefer daily sessions scoped to active/enabled semesters, then all daily sessions, then subject lectures.
            sem_tag_q = Q()
            for s in enabled_sems:
                sem_tag_q |= Q(remarks__contains=f"[SEM:{s}]")
            odd_sem_for_year = (ac.year_number * 2 - 1) if ac.year_number else 1

            daily_qs = all_past_sessions.filter(session_type=AttendanceSession.SessionType.CLASS_DAILY)
            if not is_taught_lang_mode and daily_qs.exists():
                sem_daily_q = Q(remarks__contains=f"[SEM:{active_sem}]") | sem_tag_q
                if active_sem == odd_sem_for_year:
                    sem_daily_q |= ~Q(remarks__contains="[SEM:")
                filtered_daily = daily_qs.filter(sem_daily_q)
                chosen_sessions = filtered_daily if filtered_daily.exists() else daily_qs
            else:
                lect_qs = all_past_sessions.filter(session_type=AttendanceSession.SessionType.SUBJECT_LECTURE)
                sem_lect_qs = lect_qs.filter(
                    Q(assignment__subject__semester_number__in=enabled_sems)
                    | Q(assignment__course_basket_item__course_basket__semester_number__in=enabled_sems)
                )
                chosen_sessions = sem_lect_qs if sem_lect_qs.exists() else lect_qs

            latest_dt = chosen_sessions.order_by('-session_date').values_list('session_date', flat=True).first()
            as_on_date = (latest_dt or today).isoformat()

            stats_map = {}
            if enr_ids and chosen_sessions.exists():
                for row in (
                    AttendanceRecord.objects.filter(
                        session__in=chosen_sessions,
                        enrollment_id__in=enr_ids,
                    )
                    .values('enrollment_id')
                    .annotate(
                        total=Count('id'),
                        present=Count(
                            'id',
                            filter=Q(status__iexact='PRESENT') | Q(status__iexact='LATE') | Q(status__iexact='EXCUSED'),
                        ),
                    )
                ):
                    stats_map[row['enrollment_id']] = {'present': row['present'], 'total': row['total']}

            enrs.sort(
                key=lambda e: _roll_sort_key(
                    e.roll_number,
                    e.student.register_number or e.student.admission_number,
                    (e.student.user.get_full_name() or e.student.user.username) if e.student and e.student.user else "",
                )
            )

            student_rows = []
            pct_sum = 0.0
            pct_count = 0
            for e in enrs:
                st = e.student
                su = st.user if st else None
                full_name = (su.get_full_name() or su.username) if su else "Student"
                st_stat = stats_map.get(e.id, {'present': 0, 'total': 0})
                p_days = st_stat['present']
                t_days = st_stat['total']
                pct = round((p_days / t_days) * 100, 1) if t_days > 0 else 0.0
                if t_days > 0:
                    pct_sum += pct
                    pct_count += 1
                student_rows.append({
                    "id": str(st.id),
                    "enrollment_id": e.id,
                    "full_name": full_name,
                    "name": full_name,
                    "roll_number": e.roll_number or st.register_number or st.admission_number or "",
                    "register_number": st.register_number or "",
                    "admission_number": st.admission_number or "",
                    "present_days": p_days,
                    "total_days": t_days,
                    "attendance_percentage": pct,
                })

            avg_pct = round(pct_sum / pct_count, 1) if pct_count > 0 else 0.0
            batches.append({
                "id": ac.id,
                "batch_id": ac.id,
                "batch_label": batch_label,
                "name": batch_label,
                "course_id": ac.course_id,
                "course_code": ac.course.code,
                "course_name": ac.course.name,
                "academic_year": ac.academic_year.name if ac.academic_year else "",
                "year_number": ac.year_number,
                "year_label": year_label,
                "semester_number": active_sem,
                "enabled_semesters": enabled_sems,
                "semester_label": semester_label,
                "total_students": len(student_rows),
                "class_teacher_id": str(ct_user.id) if ct_user else None,
                "class_teacher_name": ct_name,
                "class_teacher_email": ct_email,
                "class_teacher": ct_payload,
                "as_on_date": as_on_date,
                "average_attendance_percentage": avg_pct,
                "students": student_rows,
            })

        return Response({
            "department": {
                "id": dept.id,
                "name": dept.name,
                "code": dept.code,
                "total_students": _get_department_student_count(dept),
            },
            "batches": batches,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='dashboard-summary')
    def dashboard_summary(self, request):
        from .principal_portal_helpers import (
            build_principal_dashboard_summary,
            normalize_academic_level_param,
        )
        level_param = normalize_academic_level_param(
            request.query_params.get('academic_level') or request.query_params.get('level'),
            allow_all=True,
        )
        if level_param == '__INVALID__':
            return Response(
                {"detail": "academic_level must be 'UG', 'PG', or 'ALL'."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        academic_year_param = request.query_params.get('academic_year')
        return Response(
            build_principal_dashboard_summary(
                _get_department_student_count,
                academic_year_param=academic_year_param,
                academic_level_param=level_param,
            ),
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=['get'], url_path='today-timetable')
    def today_timetable(self, request):
        from .principal_portal_helpers import build_principal_today_timetable
        return Response(build_principal_today_timetable(), status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='notices')
    def notices(self, request):
        from .principal_portal_helpers import build_principal_notices, normalize_academic_level_param
        level_param = normalize_academic_level_param(
            request.query_params.get('academic_level') or request.query_params.get('level'),
            allow_all=True,
        )
        if level_param == '__INVALID__':
            return Response(
                {"detail": "academic_level must be 'UG', 'PG', or 'ALL'."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        limit = request.query_params.get('limit', 10)
        return Response(build_principal_notices(limit=limit, academic_level_param=level_param), status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='pending-approvals')
    def pending_approvals(self, request):
        from .principal_portal_helpers import (
            build_principal_pending_approvals,
            normalize_academic_level_param,
        )
        level_param = normalize_academic_level_param(
            request.query_params.get('academic_level') or request.query_params.get('level'),
            allow_all=True,
        )
        if level_param == '__INVALID__':
            return Response(
                {"detail": "academic_level must be 'UG', 'PG', or 'ALL'."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response(
            build_principal_pending_approvals(academic_level_param=level_param),
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=['post'], url_path=r'pending-approvals/(?P<item_id>[^/.]+)/(?P<decision_action>approve|reject)')
    def review_pending_approval(self, request, item_id=None, decision_action=None):
        from .principal_portal_helpers import execute_principal_approval_decision
        reason = request.data.get('rejection_reason') or request.data.get('remarks') or ''
        ok, msg = execute_principal_approval_decision(
            item_id,
            decision_action,
            request.user,
            reason=reason,
            assign_fn=_execute_hod_assignment_atomic,
        )
        if ok == "FORBIDDEN":
            return Response({"detail": msg}, status=status.HTTP_403_FORBIDDEN)
        if ok is None:
            return Response({"detail": msg}, status=status.HTTP_404_NOT_FOUND)
        if not ok:
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"message": msg}, status=status.HTTP_200_OK)

    def _get_active_dept_or_404(self, department_id):
        return Department.objects.filter(id=department_id, is_active=True).first()

    @action(detail=False, methods=['get'], url_path=r'departments/(?P<department_id>\d+)/faculty')
    def department_faculty(self, request, department_id=None):
        from .principal_portal_helpers import build_dept_faculty_payload
        dept = self._get_active_dept_or_404(department_id)
        if not dept:
            return Response({"detail": "Active department not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response(build_dept_faculty_payload(dept), status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path=r'departments/(?P<department_id>\d+)/log-book')
    def department_logbook(self, request, department_id=None):
        from .principal_portal_helpers import build_dept_logbook_payload
        dept = self._get_active_dept_or_404(department_id)
        if not dept:
            return Response({"detail": "Active department not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response(build_dept_logbook_payload(dept), status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path=r'departments/(?P<department_id>\d+)/students-overview')
    def department_students_overview(self, request, department_id=None):
        from .principal_portal_helpers import build_dept_students_overview_payload
        dept = self._get_active_dept_or_404(department_id)
        if not dept:
            return Response({"detail": "Active department not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response(
            build_dept_students_overview_payload(
                dept,
                year_param=request.query_params.get('year'),
                sem_param=request.query_params.get('semester'),
            ),
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=['get'], url_path=r'departments/(?P<department_id>\d+)/timetable')
    def department_timetable(self, request, department_id=None):
        from .principal_portal_helpers import build_dept_timetable_payload
        dept = self._get_active_dept_or_404(department_id)
        if not dept:
            return Response({"detail": "Active department not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response(
            build_dept_timetable_payload(
                dept,
                year_param=request.query_params.get('year'),
                sem_param=request.query_params.get('semester'),
            ),
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=['get'], url_path=r'departments/(?P<department_id>\d+)/reports')
    def department_reports(self, request, department_id=None):
        from .principal_portal_helpers import build_dept_reports_payload
        dept = self._get_active_dept_or_404(department_id)
        if not dept:
            return Response({"detail": "Active department not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response(
            build_dept_reports_payload(
                dept,
                _get_department_student_count,
                year_param=request.query_params.get('year'),
                sem_param=request.query_params.get('semester'),
            ),
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=['get'], url_path=r'departments/(?P<department_id>\d+)/pending-approvals')
    def department_pending_approvals(self, request, department_id=None):
        from .principal_portal_helpers import build_dept_pending_approvals_payload
        dept = self._get_active_dept_or_404(department_id)
        if not dept:
            return Response({"detail": "Active department not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response(build_dept_pending_approvals_payload(dept), status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path=r'departments/(?P<department_id>\d+)/pending-approvals/(?P<item_id>[^/.]+)/decision')
    def department_pending_approval_decision(self, request, department_id=None, item_id=None):
        from .principal_portal_helpers import execute_principal_approval_decision
        dept = self._get_active_dept_or_404(department_id)
        if not dept:
            return Response({"detail": "Active department not found."}, status=status.HTTP_404_NOT_FOUND)
        decision = request.data.get('decision')
        reason = request.data.get('remarks') or request.data.get('rejection_reason') or ''
        ok, msg = execute_principal_approval_decision(
            item_id, decision, request.user, reason=reason, assign_fn=_execute_hod_assignment_atomic
        )
        if ok == "FORBIDDEN":
            return Response({"detail": msg}, status=status.HTTP_403_FORBIDDEN)
        if ok is None:
            return Response({"detail": msg}, status=status.HTTP_404_NOT_FOUND)
        if not ok:
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"message": msg}, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path=r'departments/(?P<department_id>\d+)/subjects')
    def department_subjects(self, request, department_id=None):
        from .principal_portal_helpers import build_dept_subjects_payload
        dept = self._get_active_dept_or_404(department_id)
        if not dept:
            return Response({"detail": "Active department not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response(
            build_dept_subjects_payload(
                dept,
                year_param=request.query_params.get('year'),
                sem_param=request.query_params.get('semester'),
            ),
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=['get'], url_path=r'departments/(?P<department_id>\d+)/substitutions')
    def department_substitutions(self, request, department_id=None):
        from .principal_portal_helpers import build_dept_substitutions_payload
        dept = self._get_active_dept_or_404(department_id)
        if not dept:
            return Response({"detail": "Active department not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response(build_dept_substitutions_payload(dept), status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path=r'departments/(?P<department_id>\d+)/substitutions/(?P<sub_id>\d+)/decision')
    def department_substitution_decision(self, request, department_id=None, sub_id=None):
        from .principal_portal_helpers import execute_principal_approval_decision
        dept = self._get_active_dept_or_404(department_id)
        if not dept:
            return Response({"detail": "Active department not found."}, status=status.HTTP_404_NOT_FOUND)
        ok, msg = execute_principal_approval_decision(
            f"sub_{sub_id}",
            request.data.get('decision'),
            request.user,
        )
        if ok == "FORBIDDEN":
            return Response({"detail": msg}, status=status.HTTP_403_FORBIDDEN)
        if ok is None:
            return Response({"detail": msg}, status=status.HTTP_404_NOT_FOUND)
        if not ok:
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"message": msg}, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path=r'departments/(?P<department_id>\d+)/leave-requests')
    def department_leave_requests(self, request, department_id=None):
        from .principal_portal_helpers import build_dept_leave_requests_payload
        dept = self._get_active_dept_or_404(department_id)
        if not dept:
            return Response({"detail": "Active department not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response(build_dept_leave_requests_payload(dept), status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path=r'departments/(?P<department_id>\d+)/leave-requests/(?P<leave_id>[^/.]+)/decision')
    def department_leave_decision(self, request, department_id=None, leave_id=None):
        from .principal_portal_helpers import execute_dept_leave_decision
        dept = self._get_active_dept_or_404(department_id)
        if not dept:
            return Response({"detail": "Active department not found."}, status=status.HTTP_404_NOT_FOUND)
        ok, msg = execute_dept_leave_decision(
            dept,
            leave_id,
            request.data.get('decision'),
            request.user,
            remarks=request.data.get('remarks') or '',
        )
        if ok == "FORBIDDEN":
            return Response({"detail": msg}, status=status.HTTP_403_FORBIDDEN)
        if ok is None:
            return Response({"detail": msg}, status=status.HTTP_404_NOT_FOUND)
        if not ok:
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"message": msg}, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='faculty-filter-options')
    def faculty_filter_options(self, request):
        from .principal_portal_helpers import (
            build_principal_faculty_filter_options,
            normalize_academic_level_param,
        )
        level_param = normalize_academic_level_param(
            request.query_params.get('academic_level') or request.query_params.get('level'),
            allow_all=True,
        )
        if level_param == '__INVALID__':
            return Response(
                {"detail": "academic_level must be 'UG', 'PG', or 'ALL'."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        dept_id = request.query_params.get('department_id')
        return Response(
            build_principal_faculty_filter_options(
                department_id=dept_id,
                academic_level_param=level_param,
            ),
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=['get'], url_path='dashboard')
    def dashboard(self, request):
        try:
            from .principal_portal_helpers import (
                EXCLUDED_UG_HINDI_CODES,
                is_excluded_ug_hindi_department,
                normalize_academic_level_param,
                resolve_department_academic_level,
            )

            level_param = normalize_academic_level_param(
                request.query_params.get('academic_level') or request.query_params.get('level'),
                allow_all=True,
            )
            if level_param == '__INVALID__':
                return Response(
                    {"detail": "academic_level must be 'UG', 'PG', or 'ALL'."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            depts_qs = Department.objects.all()
            if hasattr(Department, 'is_active'):
                depts_qs = depts_qs.filter(is_active=True)
            all_depts = [
                d for d in depts_qs
                if not is_excluded_ug_hindi_department(d)
                and (level_param == 'ALL' or resolve_department_academic_level(d) == level_param)
            ]
            scoped_dept_ids = [d.id for d in all_depts]
            total_depts = len(all_depts)

            hods_qs = DepartmentHODAssignment.objects.filter(department_id__in=scoped_dept_ids)
            if hasattr(DepartmentHODAssignment, 'is_active'):
                hods_qs = hods_qs.filter(is_active=True)
            total_hods = hods_qs.count()

            teacher_qs = TeacherProfile.objects.all()
            if hasattr(TeacherProfile, 'is_active'):
                teacher_qs = teacher_qs.filter(is_active=True)
            if level_param in ('UG', 'PG'):
                teacher_qs = teacher_qs.filter(
                    Q(department_id__in=scoped_dept_ids) | Q(department__isnull=True, academic_level=level_param)
                )
            else:
                teacher_qs = teacher_qs.exclude(department__code__in=list(EXCLUDED_UG_HINDI_CODES))
            total_teachers = teacher_qs.count()

            students_qs = StudentMaster.objects.all()
            if hasattr(StudentMaster, 'academic_status'):
                students_qs = students_qs.filter(academic_status=StudentMaster.AcademicStatus.ACTIVE)
            elif hasattr(StudentMaster, 'is_active'):
                students_qs = students_qs.filter(is_active=True)
            if level_param in ('UG', 'PG'):
                students_qs = students_qs.filter(
                    Q(department_id__in=scoped_dept_ids)
                    | (Q(department__isnull=True) if level_param == 'UG' else Q(pk__isnull=True))
                )
            else:
                students_qs = students_qs.exclude(department__code__in=list(EXCLUDED_UG_HINDI_CODES))
            total_students = students_qs.count()

            courses_qs = Course.objects.filter(department_id__in=scoped_dept_ids)
            if hasattr(Course, 'is_active'):
                courses_qs = courses_qs.filter(is_active=True)
            total_courses = courses_qs.count()

            classes_qs = AcademicClass.objects.filter(course__department_id__in=scoped_dept_ids)
            if hasattr(AcademicClass, 'is_active'):
                classes_qs = classes_qs.filter(is_active=True)
            total_classes = classes_qs.count()

            pending_hods_qs = CustomUser.objects.filter(
                role=CustomUser.Role.HOD,
                account_status=CustomUser.AccountStatus.PENDING,
            )
            if level_param in ('UG', 'PG'):
                pending_hods_qs = pending_hods_qs.filter(
                    Q(requested_department_id__in=scoped_dept_ids)
                    | Q(requested_department__isnull=True, academic_level=level_param)
                )
            pending_hods = pending_hods_qs.count()

            pending_teachers_qs = CustomUser.objects.filter(
                role=CustomUser.Role.TEACHER,
                account_status=CustomUser.AccountStatus.PENDING,
            )
            if level_param in ('UG', 'PG'):
                pending_teachers_qs = pending_teachers_qs.filter(
                    Q(teacher_profile__department_id__in=scoped_dept_ids)
                    | Q(teacher_profile__department__isnull=True, teacher_profile__academic_level=level_param)
                    | Q(requested_department_id__in=scoped_dept_ids)
                )
            pending_teachers = pending_teachers_qs.count()

            return Response({
                "academic_level": level_param,
                "counts": {
                    "departments": total_depts,
                    "hods": total_hods,
                    "faculty": total_teachers,
                    "students": total_students,
                    "courses": total_courses,
                    "classes": total_classes,
                    "pending_hods": pending_hods,
                    "pending_teachers": pending_teachers,
                }
            }, status=status.HTTP_200_OK)

        except Exception as e:
            logger.error(f"Principal dashboard aggregation error: {e}", exc_info=True)
            return Response(
                {"detail": "Unable to aggregate dashboard metrics."},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )
    @action(detail=False, methods=['get'], url_path='departments/languages')
    def language_departments(self, request):
        """
        GET /api/v1/principal/departments/languages/
        Returns all active Other/Second Language departments in PostgreSQL plus
        standard language presets showing which are already provisioned.
        """
        from common.utils import classify_language_department
        from .principal_portal_helpers import normalize_academic_level_param

        level_param = normalize_academic_level_param(
            request.query_params.get('academic_level') or request.query_params.get('level'),
            allow_all=True,
        )
        if level_param == 'PG':
            return Response({"language_departments": [], "presets": []}, status=status.HTTP_200_OK)

        active_lang_depts = []
        by_lang_code = {}
        for d in Department.objects.filter(is_active=True).order_by('name'):
            meta = classify_language_department(d)
            if not meta.get('is_second_language_department'):
                continue
            item = {
                "id": d.id,
                "name": d.name,
                "code": d.code,
                "language_code": meta.get('language_code'),
                "has_hod": bool(getattr(d, 'hod_id', None) or DepartmentHODAssignment.objects.filter(department=d, is_active=True).exists()),
            }
            active_lang_depts.append(item)
            if meta.get('language_code'):
                by_lang_code[meta['language_code'].upper()] = item

        preset_specs = [
            ("Hindi", "HIN"),
            ("Malayalam", "MAL"),
            ("Arabic", "ARB"),
            ("Sanskrit", "SKT"),
            ("Tamil", "TAM"),
            ("French", "FRE"),
            ("German", "GER"),
            ("Urdu", "URD"),
        ]
        presets = []
        for lang_name, lang_code in preset_specs:
            matched = by_lang_code.get(lang_code)
            presets.append({
                "language": lang_name,
                "default_name": f"Department of {lang_name}",
                "default_code": lang_code,
                "exists": bool(matched),
                "department_id": matched["id"] if matched else None,
            })

        return Response({
            "language_departments": active_lang_depts,
            "presets": presets,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='departments/add')
    def add_department(self, request):
        """
        POST /api/v1/principal/departments/add/
        Payload: { "name": "...", "code": "...", "is_language_department": bool, "department_type": "...", "language_name": "..." }
        """
        from common.utils import classify_language_department, ensure_english_department_streams

        language_name = str(request.data.get('language_name') or '').strip()
        name = str(request.data.get('name') or '').strip()
        if not name and language_name:
            name = language_name if 'department' in language_name.lower() else f"Department of {language_name}"
        code = str(request.data.get('code') or '').strip().upper()
        if not code and language_name:
            clean_alpha = ''.join(ch for ch in language_name.upper() if ch.isalpha())
            code = clean_alpha[:3] if clean_alpha else ''
        dept_type = str(request.data.get('department_type') or '').strip().upper()
        is_lang_req = bool(request.data.get('is_language_department', False))

        if not name or not code:
            return Response(
                {"detail": "Department Name and Code are required."},
                status=status.HTTP_400_BAD_REQUEST
            )

        if Department.objects.filter(Q(code__iexact=code) | Q(name__iexact=name)).exists():
            return Response(
                {"detail": f"Department with code '{code}' or name '{name}' already exists."},
                status=status.HTTP_400_BAD_REQUEST
            )

        is_lang = is_lang_req or dept_type in ('ENGLISH', 'SECOND_LANGUAGE', 'OTHER_LANGUAGE', 'LANGUAGE')
        raw_dept_lvl = str(request.data.get('academic_level') or request.data.get('level') or 'UG').strip().upper()
        dept_level = 'PG' if raw_dept_lvl in ('PG', 'POSTGRADUATE', 'MASTER') else 'UG'
        if is_lang:
            dept_level = 'UG'
        dept = Department.objects.create(
            name=name,
            code=code,
            academic_level=dept_level,
            is_language_department=is_lang,
            is_active=True
        )

        cls_info = classify_language_department(dept)
        if cls_info['is_language_department'] and not dept.is_language_department:
            dept.is_language_department = True
            dept.save(update_fields=['is_language_department', 'updated_at'])

        if cls_info['is_english_department'] or dept_type == 'ENGLISH':
            ensure_english_department_streams(dept)

        from academics.views.utils import ensure_language_department_courses, sync_departments_with_admin_semesters
        if dept.is_language_department or cls_info['is_language_department']:
            ensure_language_department_courses(departments=[dept])
        sync_departments_with_admin_semesters(departments=[dept], ensure_baskets=True)

        AuditLog.objects.create(
            user=request.user,
            action="DEPARTMENT_CREATED",
            module="ACADEMICS",
            object_type="Department",
            object_id=str(dept.id),
            metadata={"code": dept.code, "name": dept.name, "is_language_department": dept.is_language_department}
        )

        return Response({
            "message": f"Department '{dept.name}' ({dept.code}) created successfully.",
            "department": {
                "id": dept.id,
                "name": dept.name,
                "code": dept.code,
                "academic_level": dept.academic_level,
                "is_language_department": dept.is_language_department,
                **classify_language_department(dept),
            }
        }, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['get'], url_path='hods')
    def list_hods(self, request):
        """
        GET /api/v1/principal/hods/?academic_level=UG|PG|ALL
        Returns active departments, current active HOD details, assignable candidates,
        and pending HOD applicants scoped cleanly by academic_level when provided.
        """
        try:
            from .principal_portal_helpers import (
                normalize_academic_level_param,
                resolve_department_academic_level,
                _resolve_user_academic_level,
            )

            level_filter = normalize_academic_level_param(
                request.query_params.get('academic_level') or request.query_params.get('level'),
                allow_all=True,
            )
            if level_filter == '__INVALID__':
                return Response(
                    {"detail": "academic_level must be 'UG', 'PG', or 'ALL'."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            departments_qs = Department.objects.select_related('hod').all()
            if hasattr(Department, 'is_active'):
                departments_qs = departments_qs.filter(is_active=True)
            all_departments = list(departments_qs)
            departments = (
                [d for d in all_departments if resolve_department_academic_level(d) == level_filter]
                if level_filter in ('UG', 'PG')
                else all_departments
            )
            dept_ids = [d.id for d in departments]

            active_assigns_list = list(
                DepartmentHODAssignment.objects.filter(
                    is_active=True,
                    department__is_active=True,
                ).select_related('hod', 'department').order_by('-start_date', '-id')
            )
            hod_assign_by_dept = {}
            active_hod_dept_by_uid = {}
            active_assignments_by_uid = {}
            for ha in active_assigns_list:
                hod_assign_by_dept.setdefault(ha.department_id, ha)
                active_hod_dept_by_uid.setdefault(ha.hod_id, ha.department)
                active_assignments_by_uid.setdefault(ha.hod_id, []).append(ha)

            teacher_counts = dict(
                TeacherProfile.objects.filter(department_id__in=dept_ids, is_active=True)
                .values('department_id')
                .annotate(cnt=Count('id'))
                .values_list('department_id', 'cnt')
            )
            student_counts = _get_department_student_counts_map(departments)
            courses_by_dept = {did: [] for did in dept_ids}
            for c in Course.objects.filter(department_id__in=dept_ids, is_active=True).values('id', 'department_id', 'code', 'name'):
                courses_by_dept[c['department_id']].append({'id': c['id'], 'code': c['code'], 'name': c['name']})
            dept_by_hod_uid = {d.hod_id: d for d in departments if d.hod_id}

            from common.utils import classify_language_department
            data = []
            for d in departments:
                assignment = hod_assign_by_dept.get(d.id)

                hod_user = assignment.hod if assignment else getattr(d, 'hod', None)
                if hod_user and (not getattr(hod_user, 'is_active', True) or getattr(hod_user, 'account_status', '') in ('SUSPENDED', 'REJECTED')):
                    hod_user = None
                assigned_date = str(assignment.start_date) if (assignment and assignment.start_date) else None

                dept_lvl = resolve_department_academic_level(d)
                hod_data = None
                if hod_user:
                    hod_data = {
                        "assignment_id": assignment.id if assignment else None,
                        "id": str(hod_user.id),
                        "username": hod_user.username,
                        "full_name": hod_user.get_full_name() or hod_user.username,
                        "email": hod_user.email,
                        "phone_number": getattr(hod_user, 'phone_number', '') or '',
                        "academic_level": dept_lvl,
                        "assigned_date": assigned_date,
                        "account_status": getattr(hod_user, 'account_status', 'ACTIVE'),
                    }

                faculty_count = teacher_counts.get(d.id, 0)
                student_count = student_counts.get(d.id, 0)
                dept_courses = courses_by_dept.get(d.id, [])
                lang_meta = classify_language_department(d)

                data.append({
                    "department_id": d.id,
                    "department_name": d.name,
                    "department_code": d.code,
                    "academic_level": resolve_department_academic_level(d),
                    "is_language_department": lang_meta['is_language_department'],
                    "is_english_department": lang_meta['is_english_department'],
                    "is_second_language_department": lang_meta['is_second_language_department'],
                    "class_teacher_disabled": lang_meta['class_teacher_disabled'],
                    "courses": dept_courses,
                    "hod": hod_data,
                    "current_hod": hod_data,
                    "total_teachers": faculty_count,
                    "total_students": student_count,
                })

            # Pending HOD candidates with requested department and track metadata
            pending_hods_qs = CustomUser.objects.filter(
                role=CustomUser.Role.HOD,
                account_status=CustomUser.AccountStatus.PENDING
            ).select_related('requested_department').order_by('-created_at')
            pending_hods = [
                pu for pu in pending_hods_qs
                if level_filter not in ('UG', 'PG')
                or (
                    resolve_department_academic_level(pu.requested_department)
                    if pu.requested_department
                    else _resolve_user_academic_level(pu)
                ) == level_filter
            ]
            pending_serializer = PendingHODApprovalSerializer(pending_hods, many=True)

            # Approved HOD and active Faculty candidates available for Principal department assignment
            candidates_qs = CustomUser.objects.filter(
                role__in=[CustomUser.Role.HOD, CustomUser.Role.TEACHER],
                account_status=CustomUser.AccountStatus.ACTIVE,
            ).select_related('requested_department', 'teacher_profile__department').order_by('first_name', 'last_name', 'username')
            assignable_candidates = []
            for cu in candidates_qs:
                tp = getattr(cu, 'teacher_profile', None)
                active_hod_dept = active_hod_dept_by_uid.get(cu.id)
                curr_dept = active_hod_dept or (tp.department if tp else None)
                cand_level = (
                    resolve_department_academic_level(curr_dept)
                    if curr_dept
                    else _resolve_user_academic_level(cu)
                )
                if level_filter in ('UG', 'PG') and cand_level != level_filter:
                    continue
                assignable_candidates.append({
                    "id": str(cu.id),
                    "username": cu.username,
                    "full_name": cu.get_full_name() or cu.username,
                    "email": cu.email,
                    "role": cu.role,
                    "account_status": cu.account_status,
                    "academic_level": cand_level,
                    "is_approved_hod": cu.role == CustomUser.Role.HOD,
                    "is_assigned_hod": active_hod_dept is not None,
                    "department_id": curr_dept.id if curr_dept else None,
                    "department_name": curr_dept.name if curr_dept else "",
                    "department_code": curr_dept.code if curr_dept else "",
                })
            # Prioritize unassigned approved HODs first, then assigned approved HODs, then active faculty
            assignable_candidates.sort(
                key=lambda item: (
                    0 if (item["is_approved_hod"] and not item["is_assigned_hod"]) else (1 if item["is_approved_hod"] else 2),
                    (item["full_name"] or item["username"]).lower(),
                )
            )

            # Complete directory of active approved HODs for Principal Faculty Management -> HODs Management
            hod_users_qs = (
                CustomUser.objects.filter(
                    role=CustomUser.Role.HOD,
                    account_status=CustomUser.AccountStatus.ACTIVE,
                    is_active=True,
                )
                .select_related('requested_department', 'teacher_profile__department')
                .order_by('first_name', 'last_name', 'username')
            )

            hod_directory = []
            for hu in hod_users_qs:
                hu_assigns = active_assignments_by_uid.get(hu.id, [])
                primary_ha = hu_assigns[0] if hu_assigns else None
                primary_dept = primary_ha.department if primary_ha else dept_by_hod_uid.get(hu.id)
                hu_level = (
                    resolve_department_academic_level(primary_dept)
                    if primary_dept
                    else _resolve_user_academic_level(hu)
                )
                if level_filter in ('UG', 'PG') and hu_level != level_filter:
                    continue
                tp = getattr(hu, 'teacher_profile', None)
                hod_directory.append({
                    "id": str(hu.id),
                    "username": hu.username,
                    "full_name": (hu.get_full_name() or "").strip() or hu.username,
                    "email": hu.email,
                    "phone_number": getattr(hu, 'phone_number', '') or '',
                    "account_status": hu.account_status,
                    "academic_level": hu_level,
                    "is_active": bool(hu.is_active),
                    "designation": (getattr(tp, 'designation', '') if tp else '') or 'Head of Department',
                    "qualification": (getattr(tp, 'qualification', '') if tp else '') or '',
                    "department_id": primary_dept.id if primary_dept else None,
                    "department_name": primary_dept.name if primary_dept else '',
                    "department_code": primary_dept.code if primary_dept else '',
                    "assigned_departments": [
                        {
                            "department_id": ha.department.id,
                            "department_name": ha.department.name,
                            "department_code": ha.department.code,
                            "academic_level": resolve_department_academic_level(ha.department),
                            "assigned_date": str(ha.start_date) if ha.start_date else None,
                        }
                        for ha in hu_assigns
                    ],
                    "assigned_date": str(primary_ha.start_date) if (primary_ha and primary_ha.start_date) else None,
                    "assignment_id": primary_ha.id if primary_ha else None,
                })

            return Response({
                "academic_level": level_filter,
                "departments": data,
                "hod_directory": hod_directory,
                "pending_hod_applications": pending_serializer.data,
                "assignable_candidates": assignable_candidates,
            }, status=status.HTTP_200_OK)

        except Exception as e:
            logger.error(f"Failed to list HODs: {e}", exc_info=True)
            return Response(
                {"detail": "Unable to retrieve department HOD listings."},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

    @action(detail=False, methods=['get'], url_path='pending-hods')
    def pending_hods(self, request):
        from .principal_portal_helpers import (
            normalize_academic_level_param,
            resolve_department_academic_level,
            _resolve_user_academic_level,
        )

        level_filter = normalize_academic_level_param(
            request.query_params.get('academic_level') or request.query_params.get('level'),
            allow_all=True,
        )
        if level_filter == '__INVALID__':
            return Response(
                {"detail": "academic_level must be 'UG', 'PG', or 'ALL'."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        pending_users = CustomUser.objects.filter(
            role=CustomUser.Role.HOD,
            account_status=CustomUser.AccountStatus.PENDING
        ).select_related('requested_department').order_by('-created_at')
        if level_filter in ('UG', 'PG'):
            pending_users = [
                pu for pu in pending_users
                if (
                    resolve_department_academic_level(pu.requested_department)
                    if pu.requested_department
                    else _resolve_user_academic_level(pu)
                ) == level_filter
            ]
        serializer = PendingHODApprovalSerializer(pending_users, many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='approve-hod')
    def approve_hod(self, request, pk=None):
        serializer = HODAssignAndApproveSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        department_id = serializer.validated_data['department_id']

        try:
            candidate = CustomUser.objects.get(
                id=pk,
                role=CustomUser.Role.HOD,
                account_status=CustomUser.AccountStatus.PENDING
            )
        except CustomUser.DoesNotExist:
            return Response({"detail": "Pending HOD candidate not found."}, status=status.HTTP_404_NOT_FOUND)

        try:
            department = Department.objects.get(id=department_id, is_active=True)
        except Department.DoesNotExist:
            return Response({"detail": "Active department does not exist."}, status=status.HTTP_404_NOT_FOUND)

        _validate_hod_department_level_match(department, candidate)
        _execute_hod_assignment_atomic(department, candidate, request.user)
        from common.utils import classify_language_department
        lang_meta = classify_language_department(department)
        streams = list(Course.objects.filter(department=department, is_active=True).values('id', 'code', 'name'))

        return Response({
            "message": f"HOD '{candidate.username}' successfully assigned and approved for {department.name}.",
            "department": department.name,
            "department_code": department.code,
            "streams": streams,
            **lang_meta,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='hods/approve-and-assign')
    def approve_and_assign_hod(self, request):
        """Assigns an approved HOD or active Faculty member to a department."""
        user_id = request.data.get('user_id')
        dept_id = request.data.get('department_id')

        if not user_id or not dept_id:
            return Response({"detail": "user_id and department_id are required."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            candidate = CustomUser.objects.get(
                id=user_id,
                role__in=[CustomUser.Role.HOD, CustomUser.Role.TEACHER],
            )
            department = Department.objects.get(id=dept_id, is_active=True)
        except (CustomUser.DoesNotExist, Department.DoesNotExist):
            return Response({"detail": "HOD/Faculty candidate or active Department not found."}, status=status.HTTP_404_NOT_FOUND)

        if candidate.account_status != CustomUser.AccountStatus.ACTIVE:
            return Response(
                {"detail": "Candidate must be approved in Pending Approvals before department assignment."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        _validate_hod_department_level_match(department, candidate)
        _execute_hod_assignment_atomic(department, candidate, request.user)
        from common.utils import classify_language_department
        lang_meta = classify_language_department(department)
        streams = list(Course.objects.filter(department=department, is_active=True).values('id', 'code', 'name'))

        return Response({
            "message": f"Successfully appointed {candidate.get_full_name() or candidate.username} as HOD of {department.name}.",
            "department": {
                "id": department.id,
                "name": department.name,
                "code": department.code,
            },
            "streams": streams,
            **lang_meta,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='hods/remove')
    def remove_hod(self, request):
        dept_id = request.data.get('department_id')
        try:
            department = Department.objects.get(id=dept_id)
        except Department.DoesNotExist:
            return Response({"detail": "Department not found."}, status=status.HTTP_404_NOT_FOUND)

        today = timezone.now().date()
        with transaction.atomic():
            active_assign = DepartmentHODAssignment.objects.select_for_update().filter(
                department=department,
                is_active=True
            ).first()

            if active_assign:
                active_assign.is_active = False
                active_assign.end_date = today
                active_assign.save(update_fields=['is_active', 'end_date', 'updated_at'])

                hod_user = active_assign.hod
                has_other_tenures = DepartmentHODAssignment.objects.filter(
                    hod=hod_user, is_active=True
                ).exists()
                if not has_other_tenures and hod_user.requested_department_id == department.id:
                    hod_user.requested_department = None
                    hod_user.save(update_fields=['requested_department', 'updated_at'])

            if hasattr(department, 'hod'):
                department.hod = None
                department.save(update_fields=['hod'])

            AuditLog.objects.create(
                user=request.user,
                action="HOD_REVOKED",
                module="ACADEMICS",
                object_type="Department",
                object_id=str(department.id),
                metadata={"department_code": department.code}
            )

        return Response({"message": f"HOD appointment for {department.name} has been removed."}, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post', 'delete'], url_path=r'hods/delete(?:/(?P<hod_id>[^/.]+))?')
    def delete_hod(self, request, hod_id=None):
        """
        POST /api/v1/principal/hods/delete/ or DELETE /api/v1/principal/hods/delete/<user_id>/
        Unassigns and deletes (or safely archives when protected historical academic records exist)
        an HOD user account in PostgreSQL without breaking department integrity.
        """
        from django.db import IntegrityError
        from django.db.models.deletion import ProtectedError
        from attendance.models import AttendanceSession
        from faculty.models import ClassTeacherAssignment, FacultyLeaveRequest, TeacherAssignment
        from grading.models import FYUGPMarkRecord
        from students.models import HistoricalSemesterMark

        target_id = hod_id or request.data.get('user_id') or request.data.get('hod_id') or request.query_params.get('user_id')
        dept_id = request.data.get('department_id')
        if not target_id and dept_id:
            dept_obj = Department.objects.filter(id=dept_id).first()
            if dept_obj:
                active_a = DepartmentHODAssignment.objects.filter(department=dept_obj, is_active=True).first()
                target_id = str(active_a.hod_id) if active_a else (str(dept_obj.hod_id) if dept_obj.hod_id else None)

        if not target_id:
            return Response({"detail": "HOD user_id is required."}, status=status.HTTP_400_BAD_REQUEST)

        hod_user = CustomUser.objects.filter(id=target_id, role=CustomUser.Role.HOD).first()
        if not hod_user:
            return Response({"detail": "HOD account not found."}, status=status.HTTP_404_NOT_FOUND)

        today = timezone.now().date()
        hod_name = (hod_user.get_full_name() or "").strip() or hod_user.username
        hod_username = hod_user.username
        hod_uid_str = str(hod_user.id)

        with transaction.atomic():
            cleared_dept_ids = list(
                Department.objects.filter(
                    Q(hod=hod_user) | Q(hod_assignments__hod=hod_user, hod_assignments__is_active=True)
                ).values_list('id', flat=True).distinct()
            )
            DepartmentHODAssignment.objects.filter(hod=hod_user, is_active=True).update(
                is_active=False,
                end_date=today,
            )
            Department.objects.filter(hod=hod_user).update(hod=None)

            tp = TeacherProfile.objects.filter(user=hod_user).first()
            has_protected_history = False
            if tp:
                if (
                    TeacherAssignment.objects.filter(teacher=tp).exists()
                    or AttendanceSession.objects.filter(marked_by=hod_user).exists()
                    or ClassTeacherAssignment.objects.filter(faculty=hod_user).exists()
                    or FacultyLeaveRequest.objects.filter(requester=tp).exists()
                    or AcademicClass.objects.filter(class_teacher=tp).exists()
                ):
                    has_protected_history = True
            if (
                FYUGPMarkRecord.objects.filter(Q(entered_by=hod_user) | Q(verified_by=hod_user)).exists()
                if hasattr(FYUGPMarkRecord, 'entered_by')
                else False
            ) or HistoricalSemesterMark.objects.filter(entered_by=hod_user).exists():
                has_protected_history = True

            deletion_mode = "archived"
            if not has_protected_history:
                try:
                    with transaction.atomic():
                        DepartmentHODAssignment.objects.filter(hod=hod_user).delete()
                        if tp:
                            tp.delete()
                        hod_user.delete()
                        deletion_mode = "deleted"
                except (ProtectedError, IntegrityError):
                    deletion_mode = "archived"

            if deletion_mode == "archived":
                if tp and tp.is_active:
                    tp.is_active = False
                    tp.save(update_fields=['is_active', 'updated_at'])
                hod_user.account_status = CustomUser.AccountStatus.SUSPENDED
                hod_user.is_active = False
                hod_user.requested_department = None
                hod_user.save(update_fields=['account_status', 'is_active', 'requested_department', 'updated_at'])

            AuditLog.objects.create(
                user=request.user,
                action="HOD_DELETED",
                module="ACADEMICS",
                object_type="CustomUser",
                object_id=hod_uid_str,
                metadata={
                    "hod_username": hod_username,
                    "deletion_mode": deletion_mode,
                    "cleared_department_ids": cleared_dept_ids,
                },
            )

        msg = (
            f"HOD '{hod_name}' was deleted and unassigned from department records."
            if deletion_mode == "deleted"
            else f"HOD '{hod_name}' was unassigned and deactivated cleanly while preserving historical academic records."
        )
        return Response(
            {
                "message": msg,
                "deletion_mode": deletion_mode,
                "cleared_department_ids": cleared_dept_ids,
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=['post'], url_path='reject-hod')
    def reject_hod(self, request, pk=None):
        serializer = RejectionPayloadSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        reason = serializer.validated_data['rejection_reason']

        try:
            candidate = CustomUser.objects.get(
                id=pk,
                role=CustomUser.Role.HOD,
                account_status=CustomUser.AccountStatus.PENDING
            )
        except CustomUser.DoesNotExist:
            return Response({"detail": "Pending HOD candidate not found."}, status=status.HTTP_404_NOT_FOUND)

        with transaction.atomic():
            candidate.account_status = CustomUser.AccountStatus.REJECTED
            candidate.is_active = False
            candidate.rejection_reason = reason
            candidate.save(update_fields=['account_status', 'is_active', 'rejection_reason', 'updated_at'])

            AuditLog.objects.create(
                user=request.user,
                action="HOD_REJECTED",
                module="ACADEMICS",
                object_type="CustomUser",
                object_id=str(candidate.id),
                metadata={"reason": reason}
            )

            Notification.objects.create(
                recipient=candidate,
                title="Registration Rejected",
                message=f"Your HOD registration was rejected: {reason}",
                notification_type=Notification.NotificationType.SYSTEM
            )

        return Response({"message": f"HOD candidate '{candidate.username}' was rejected."}, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get', 'patch', 'put'], url_path='profile')
    def principal_profile(self, request):
        """
        GET/PATCH/PUT /api/v1/principal/profile/
        Returns and updates the logged-in Principal's profile details in PostgreSQL.
        """
        from datetime import date as dt_date

        user = request.user
        profile, _ = PrincipalProfile.objects.get_or_create(user=user)

        def _serialize_profile():
            return {
                "id": str(user.id),
                "username": user.username,
                "email": user.email,
                "first_name": user.first_name or "",
                "last_name": user.last_name or "",
                "full_name": user.get_full_name().strip() or user.username,
                "phone_number": user.phone_number or "",
                "role": user.role,
                "account_status": user.account_status,
                "employee_id": profile.employee_id or "",
                "designation": profile.designation or "",
                "qualification": profile.qualification or "",
                "qualifications": profile.qualification or "",
                "specialization": profile.specialization or "",
                "experience_years": profile.experience_years,
                "date_of_birth": profile.date_of_birth.isoformat() if profile.date_of_birth else None,
                "blood_group": profile.blood_group or "",
                "office_location": profile.office_location or "",
                "joining_date": profile.joining_date.isoformat() if profile.joining_date else None,
                "bio": profile.bio or "",
            }

        if request.method == 'GET':
            return Response(_serialize_profile(), status=status.HTTP_200_OK)

        data = request.data
        with transaction.atomic():
            if 'first_name' in data:
                user.first_name = str(data.get('first_name') or '').strip()
            if 'last_name' in data:
                user.last_name = str(data.get('last_name') or '').strip()
            if 'phone_number' in data:
                user.phone_number = str(data.get('phone_number') or '').strip() or None
            user.save(update_fields=['first_name', 'last_name', 'phone_number', 'updated_at'])

            for fld in ['employee_id', 'designation', 'specialization', 'blood_group', 'office_location', 'bio']:
                if fld in data:
                    setattr(profile, fld, str(data.get(fld) or '').strip())

            if 'qualification' in data or 'qualifications' in data:
                qual_val = data.get('qualification') if 'qualification' in data else data.get('qualifications')
                profile.qualification = str(qual_val or '').strip()

            if 'experience_years' in data:
                raw_exp = data.get('experience_years')
                if raw_exp in (None, ''):
                    profile.experience_years = None
                else:
                    try:
                        parsed_exp = int(raw_exp)
                        if parsed_exp < 0 or parsed_exp > 80:
                            return Response(
                                {"detail": "Experience years must be between 0 and 80."},
                                status=status.HTTP_400_BAD_REQUEST,
                            )
                        profile.experience_years = parsed_exp
                    except (ValueError, TypeError):
                        return Response(
                            {"detail": "Experience years must be a valid integer."},
                            status=status.HTTP_400_BAD_REQUEST,
                        )

            for date_fld in ['date_of_birth', 'joining_date']:
                if date_fld in data:
                    raw_d = data.get(date_fld)
                    if not raw_d:
                        setattr(profile, date_fld, None)
                    else:
                        try:
                            setattr(profile, date_fld, dt_date.fromisoformat(str(raw_d)[:10]))
                        except ValueError:
                            return Response(
                                {"detail": f"Invalid format for {date_fld}. Expected YYYY-MM-DD."},
                                status=status.HTTP_400_BAD_REQUEST,
                            )

            profile.save()

        return Response(_serialize_profile(), status=status.HTTP_200_OK)

    @action(detail=False, methods=['get', 'patch', 'put', 'delete'], url_path=r'departments/(?P<department_id>\d+)')
    def manage_department(self, request, department_id=None):
        """
        GET/PATCH/PUT/DELETE /api/v1/principal/departments/<department_id>/
        Allows Principal/Admin to inspect, edit, or delete departments cleanly with
        protected/linked-record error handling.
        """
        from common.utils import classify_language_department, ensure_english_department_streams

        dept = Department.objects.filter(id=department_id, is_active=True).first()
        if not dept:
            return Response({"detail": "Active department not found."}, status=status.HTTP_404_NOT_FOUND)

        if request.method == 'GET':
            return Response({
                "id": dept.id,
                "name": dept.name,
                "code": dept.code,
                "academic_level": getattr(dept, 'academic_level', 'UG'),
                "is_language_department": dept.is_language_department,
                "hod_id": str(dept.hod_id) if dept.hod_id else None,
                **classify_language_department(dept),
            }, status=status.HTTP_200_OK)

        if request.method in ('PATCH', 'PUT'):
            name = str(request.data.get('name') if 'name' in request.data else dept.name).strip()
            code = str(request.data.get('code') if 'code' in request.data else dept.code).strip().upper()
            if not name or not code:
                return Response(
                    {"detail": "Department Name and Code are required."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            dup = Department.objects.filter(Q(code__iexact=code) | Q(name__iexact=name)).exclude(id=dept.id).first()
            if dup:
                return Response(
                    {"detail": f"Another department with code '{code}' or name '{name}' already exists."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            dept_type = str(request.data.get('department_type') or '').strip().upper()
            if 'is_language_department' in request.data:
                is_lang = bool(request.data.get('is_language_department'))
            elif dept_type:
                is_lang = dept_type in ('ENGLISH', 'SECOND_LANGUAGE', 'OTHER_LANGUAGE', 'LANGUAGE')
            else:
                is_lang = dept.is_language_department

            raw_dept_lvl = request.data.get('academic_level') or request.data.get('level')
            if raw_dept_lvl not in (None, ''):
                dept_level = 'PG' if str(raw_dept_lvl).strip().upper() in ('PG', 'POSTGRADUATE', 'MASTER') else 'UG'
            else:
                dept_level = getattr(dept, 'academic_level', 'UG')
            if is_lang:
                dept_level = 'UG'

            with transaction.atomic():
                dept.name = name
                dept.code = code
                dept.academic_level = dept_level
                dept.is_language_department = is_lang
                dept.save(update_fields=['name', 'code', 'academic_level', 'is_language_department', 'updated_at'])

                cls_info = classify_language_department(dept)
                if cls_info['is_language_department'] and not dept.is_language_department:
                    dept.is_language_department = True
                    dept.save(update_fields=['is_language_department', 'updated_at'])

                if cls_info['is_english_department'] or dept_type == 'ENGLISH':
                    ensure_english_department_streams(dept)

                from academics.views.utils import ensure_language_department_courses, sync_departments_with_admin_semesters
                if dept.is_language_department or cls_info['is_language_department']:
                    ensure_language_department_courses(departments=[dept])
                sync_departments_with_admin_semesters(departments=[dept], ensure_baskets=True)

                # Optional HOD assignment / revocation from the Edit Department modal
                if 'hod_user_id' in request.data:
                    raw_hod_id = request.data.get('hod_user_id')
                    if raw_hod_id in (None, '', 'NONE'):
                        DepartmentHODAssignment.objects.filter(department=dept, is_active=True).update(
                            is_active=False,
                            end_date=timezone.now().date(),
                        )
                        if dept.hod_id is not None:
                            dept.hod = None
                            dept.save(update_fields=['hod', 'updated_at'])
                    else:
                        candidate = CustomUser.objects.filter(
                            id=raw_hod_id,
                            role__in=[CustomUser.Role.HOD, CustomUser.Role.TEACHER],
                            account_status=CustomUser.AccountStatus.ACTIVE,
                        ).first()
                        if not candidate:
                            return Response(
                                {"detail": "Selected HOD candidate was not found or is ineligible."},
                                status=status.HTTP_400_BAD_REQUEST,
                            )
                        _execute_hod_assignment_atomic(dept, candidate, request.user)

                AuditLog.objects.create(
                    user=request.user,
                    action="DEPARTMENT_UPDATED",
                    module="ACADEMICS",
                    object_type="Department",
                    object_id=str(dept.id),
                    metadata={"code": dept.code, "name": dept.name, "is_language_department": dept.is_language_department},
                )

            return Response({
                "message": f"Department '{dept.name}' ({dept.code}) updated successfully.",
                "department": {
                    "id": dept.id,
                    "name": dept.name,
                    "code": dept.code,
                    "academic_level": dept.academic_level,
                    "is_language_department": dept.is_language_department,
                    "hod_id": str(dept.hod_id) if dept.hod_id else None,
                    **classify_language_department(dept),
                },
            }, status=status.HTTP_200_OK)

        # DELETE handling with explicit linked-record protection while allowing removal of empty auto-initialized shells
        from academics.models import CourseBasket, CourseBasketItem
        from attendance.models import AttendanceSession
        from faculty.models import ClassTeacherAssignment, TeacherAssignment
        from students.models import StudentAcademicEnrollment
        from timetable.models import TimetableSlot

        dept_courses = Course.objects.filter(department=dept)
        dept_classes = AcademicClass.objects.filter(course__department=dept)
        dept_baskets = CourseBasket.objects.filter(academic_class__in=dept_classes)

        subjects_cnt = Subject.objects.filter(course__department=dept).count()
        basket_items_cnt = CourseBasketItem.objects.filter(course_basket__in=dept_baskets).count()
        faculty_cnt = TeacherProfile.objects.filter(department=dept).count()
        students_cnt = StudentMaster.objects.filter(department=dept).count()
        enrollments_cnt = StudentAcademicEnrollment.objects.filter(academic_class__in=dept_classes).count()
        assignments_cnt = TeacherAssignment.objects.filter(academic_class__in=dept_classes).count()
        sessions_cnt = AttendanceSession.objects.filter(academic_class__in=dept_classes).count()
        slots_cnt = TimetableSlot.objects.filter(academic_class__in=dept_classes).count()

        linked_parts = []
        if subjects_cnt:
            linked_parts.append(f"{subjects_cnt} subject(s)")
        if basket_items_cnt:
            linked_parts.append(f"{basket_items_cnt} basket subject(s)")
        if faculty_cnt:
            linked_parts.append(f"{faculty_cnt} faculty profile(s)")
        if students_cnt or enrollments_cnt:
            linked_parts.append(f"{max(students_cnt, enrollments_cnt)} student record(s)")
        if assignments_cnt:
            linked_parts.append(f"{assignments_cnt} teacher assignment(s)")
        if sessions_cnt:
            linked_parts.append(f"{sessions_cnt} attendance session(s)")
        if slots_cnt:
            linked_parts.append(f"{slots_cnt} timetable slot(s)")

        if linked_parts:
            return Response(
                {
                    "detail": f"Cannot delete '{dept.name}': linked {', '.join(linked_parts)} still belong to this department.",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        dept_name_snapshot = dept.name
        dept_code_snapshot = dept.code
        dept_id_snapshot = dept.id
        try:
            with transaction.atomic():
                ClassTeacherAssignment.objects.filter(academic_class__in=dept_classes).delete()
                dept_baskets.delete()
                dept_classes.delete()
                dept_courses.delete()
                DepartmentHODAssignment.objects.filter(department=dept).delete()
                dept.delete()
                AuditLog.objects.create(
                    user=request.user,
                    action="DEPARTMENT_DELETED",
                    module="ACADEMICS",
                    object_type="Department",
                    object_id=str(dept_id_snapshot),
                    metadata={"code": dept_code_snapshot, "name": dept_name_snapshot},
                )
        except (ProtectedError, IntegrityError):
            return Response(
                {
                    "detail": f"Cannot delete '{dept_name_snapshot}': other academic, attendance, or notice records reference this department.",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        return Response(
            {"message": f"Department '{dept_name_snapshot}' ({dept_code_snapshot}) deleted successfully."},
            status=status.HTTP_200_OK,
        )


class PrincipalRegistrationView(generics.CreateAPIView):
    """
    POST /api/v1/auth/register/principal/
    Registers candidate Principal with account_status='PENDING'.
    Requires PRINCIPAL_REGISTRATION_SECRET when DEBUG=False (or whenever configured).
    """
    serializer_class = PrincipalRegistrationSerializer
    permission_classes = [AllowAny]
    throttle_scope = 'registration'

    def create(self, request, *args, **kwargs):
        import hmac
        from django.conf import settings
        required_secret = os.getenv('PRINCIPAL_REGISTRATION_SECRET', '').strip()
        if not required_secret:
            if not getattr(settings, 'DEBUG', False):
                raise PermissionDenied(
                    "Principal self-registration is disabled because PRINCIPAL_REGISTRATION_SECRET is not configured."
                )
        else:
            secret = (
                request.data.get('invite_code')
                or request.data.get('secret_code')
                or request.data.get('registration_secret')
                or ''
            )
            if not hmac.compare_digest(str(secret).strip(), required_secret):
                raise PermissionDenied("A valid Principal registration secret code is required.")
        return super().create(request, *args, **kwargs)

    def perform_create(self, serializer):
        user = serializer.save()
        admin_users = CustomUser.objects.filter(
            role=CustomUser.Role.ADMIN,
            account_status=CustomUser.AccountStatus.ACTIVE
        )
        for admin in admin_users:
            Notification.objects.create(
                recipient=admin,
                title="New Principal Registration Pending",
                message=f"Candidate {user.get_full_name() or user.username} ({user.email}) registered as Principal. Action required.",
                notification_type=Notification.NotificationType.SYSTEM
            )


class PrincipalApprovalViewSet(viewsets.ReadOnlyModelViewSet):
    """
    Admin-only viewset:
    GET   /api/v1/auth/admin/approvals/principals/
    POST  /api/v1/auth/admin/approvals/principals/<pk>/approve/
    POST  /api/v1/auth/admin/approvals/principals/<pk>/reject/
    """
    serializer_class = PendingPrincipalApprovalSerializer
    permission_classes = [IsInstitutionalAdmin]

    def get_queryset(self):
        return CustomUser.objects.filter(
            role=CustomUser.Role.PRINCIPAL,
            account_status=CustomUser.AccountStatus.PENDING
        ).order_by('-created_at')

    @action(detail=True, methods=['post'], url_path='approve')
    def approve(self, request, pk=None):
        candidate = self.get_object()
        candidate.account_status = CustomUser.AccountStatus.ACTIVE
        candidate.approved_by = request.user
        candidate.approval_date = timezone.now()
        candidate.save(update_fields=['account_status', 'approved_by', 'approval_date', 'updated_at'])

        Notification.objects.create(
            recipient=candidate,
            title="Principal Account Approved",
            message="Your registration as Principal has been approved by the Administrator.",
            notification_type=Notification.NotificationType.SYSTEM
        )
        return Response({"message": f"Principal account '{candidate.username}' approved."}, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='reject')
    def reject(self, request, pk=None):
        candidate = self.get_object()
        serializer = RejectionPayloadSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        candidate.account_status = CustomUser.AccountStatus.REJECTED
        candidate.approved_by = request.user
        candidate.approval_date = timezone.now()
        candidate.rejection_reason = serializer.validated_data['rejection_reason']
        candidate.save(update_fields=['account_status', 'approved_by', 'approval_date', 'rejection_reason', 'updated_at'])
        return Response({"message": f"Principal account '{candidate.username}' rejected."}, status=status.HTTP_200_OK)


class AdminPrincipalManagementViewSet(viewsets.ViewSet):
    """
    Admin-only viewset:
    GET  /api/v1/auth/admin/principals/ -> list registered Principal accounts
    POST /api/v1/auth/admin/principals/ -> register/create an active Principal account
    """
    permission_classes = [IsAuthenticated, IsInstitutionalAdmin]

    def _serialize_principal(self, user):
        profile = getattr(user, 'principal_profile', None)
        return {
            "id": str(user.id),
            "username": user.username,
            "email": user.email,
            "first_name": user.first_name or "",
            "last_name": user.last_name or "",
            "full_name": (user.get_full_name() or "").strip() or user.username,
            "phone_number": user.phone_number or "",
            "role": user.role,
            "account_status": user.account_status,
            "is_active": bool(user.is_active),
            "employee_id": (profile.employee_id if profile else "") or "",
            "designation": (profile.designation if profile else "Principal") or "Principal",
            "qualification": (profile.qualification if profile else "") or "",
            "office_location": (profile.office_location if profile else "") or "",
            "created_at": user.created_at.isoformat() if user.created_at else None,
        }

    def list(self, request):
        principals = (
            CustomUser.objects.filter(role=CustomUser.Role.PRINCIPAL)
            .select_related('principal_profile')
            .order_by('-created_at')
        )
        return Response([self._serialize_principal(p) for p in principals], status=status.HTTP_200_OK)

    def create(self, request):
        serializer = AdminCreatePrincipalSerializer(data=request.data, context={'actor': request.user})
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            principal_user = serializer.save()
            AuditLog.objects.create(
                user=request.user,
                action="ADMIN_CREATED_PRINCIPAL",
                module="ACCOUNTS",
                object_type="CustomUser",
                object_id=str(principal_user.id),
                metadata={
                    "principal_username": principal_user.username,
                    "principal_email": principal_user.email,
                    "created_by": request.user.username,
                },
            )
            Notification.objects.create(
                recipient=principal_user,
                sender=request.user,
                title="Principal Account Provisioned",
                message=(
                    "Your Principal account has been created by the System Administrator. "
                    "You can sign in immediately and change your password from My Profile."
                ),
                notification_type=Notification.NotificationType.SYSTEM,
                status="PUBLISHED",
            )
        return Response(
            {
                "message": f"Principal account '{principal_user.get_full_name() or principal_user.username}' registered and activated.",
                "principal": self._serialize_principal(principal_user),
            },
            status=status.HTTP_201_CREATED,
        )


class HODRegistrationView(generics.CreateAPIView):
    """
    POST /api/v1/auth/register/hod/
    Registers candidate HOD with account_status='PENDING'.
    """
    serializer_class = HODRegistrationSerializer
    permission_classes = [AllowAny]
    throttle_scope = 'registration'

    def perform_create(self, serializer):
        user = serializer.save()
        level_tag = getattr(user, 'academic_level', 'UG') or 'UG'
        principals = CustomUser.objects.filter(
            role=CustomUser.Role.PRINCIPAL,
            account_status=CustomUser.AccountStatus.ACTIVE
        )
        for principal in principals:
            Notification.objects.create(
                recipient=principal,
                title=f"New {level_tag} HOD Registration Pending",
                message=f"HOD Candidate {user.get_full_name() or user.username} ({user.email}, Track: {level_tag}) registered. Action required.",
                academic_level=level_tag,
                notification_type=Notification.NotificationType.SYSTEM
            )


class TeacherRegistrationView(generics.CreateAPIView):
    """
    POST /api/v1/auth/register/teacher/
    Public endpoint. Registers Teacher with account_status='PENDING'.
    """
    serializer_class = TeacherRegistrationSerializer
    permission_classes = [AllowAny]
    throttle_scope = 'registration'

    def perform_create(self, serializer):
        user = serializer.save()
        department = getattr(user.teacher_profile, 'department', None)

        if department:
            active_assignment = getattr(department, 'current_hod_assignment', None) or \
                DepartmentHODAssignment.objects.filter(department=department, is_active=True).first()
            if active_assignment and active_assignment.hod:
                Notification.objects.create(
                    recipient=active_assignment.hod,
                    title="New Teacher Registration Pending",
                    message=f"Candidate {user.get_full_name() or user.username} registered for department {department.code}. Review required.",
                    notification_type=Notification.NotificationType.SYSTEM
                )


class HODTeacherApprovalViewSet(viewsets.ReadOnlyModelViewSet):
    """
    HOD-only viewset strictly scoped to the calling HOD's active department assignment:
    GET   /api/v1/hod-portal/approvals/teachers/
    POST  /api/v1/hod-portal/approvals/teachers/<uuid:pk>/approve/
    POST  /api/v1/hod-portal/approvals/teachers/<uuid:pk>/reject/
    """
    serializer_class = PendingTeacherApprovalSerializer
    permission_classes = [IsActiveHODUser]

    def get_queryset(self):
        dept = get_active_hod_department(self.request.user)
        if not dept:
            return CustomUser.objects.none()

        return CustomUser.objects.filter(
            role=CustomUser.Role.TEACHER,
            account_status=CustomUser.AccountStatus.PENDING,
            teacher_profile__department=dept
        ).select_related('teacher_profile__department').order_by('-created_at')

    @action(detail=True, methods=['post'], url_path='approve')
    def approve(self, request, pk=None):
        dept = get_active_hod_department(request.user)

        with transaction.atomic():
            try:
                candidate = CustomUser.objects.select_for_update().get(
                    id=pk,
                    role=CustomUser.Role.TEACHER,
                    account_status=CustomUser.AccountStatus.PENDING,
                    teacher_profile__department=dept
                )
            except CustomUser.DoesNotExist:
                return Response(
                    {"detail": f"Pending teacher candidate not found in {dept.name}."},
                    status=status.HTTP_404_NOT_FOUND
                )

            candidate.account_status = CustomUser.AccountStatus.ACTIVE
            candidate.is_active = True
            candidate.approved_by = request.user
            candidate.approval_date = timezone.now()
            candidate.save(update_fields=['account_status', 'is_active', 'approved_by', 'approval_date', 'updated_at'])

            profile = candidate.teacher_profile
            profile.is_active = True
            profile.save(update_fields=['is_active', 'updated_at'])

            AuditLog.objects.create(
                user=request.user,
                action="TEACHER_APPROVED",
                module="FACULTY",
                object_type="TeacherProfile",
                object_id=str(profile.id),
                metadata={
                    "teacher_username": candidate.username,
                    "teacher_email": candidate.email,
                    "department_id": dept.id,
                    "department_code": dept.code
                }
            )

            Notification.objects.create(
                recipient=candidate,
                title="Teacher Registration Approved",
                message=f"Your appointment in {dept.name} ({dept.code}) has been approved by the Head of Department.",
                notification_type=Notification.NotificationType.SYSTEM
            )

        return Response(
            {"message": f"Teacher '{candidate.username}' approved successfully for {dept.name}."},
            status=status.HTTP_200_OK
        )

    @action(detail=True, methods=['post'], url_path='reject')
    def reject(self, request, pk=None):
        dept = get_active_hod_department(request.user)
        serializer = RejectionPayloadSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        reason = serializer.validated_data['rejection_reason']

        with transaction.atomic():
            try:
                candidate = CustomUser.objects.select_for_update().get(
                    id=pk,
                    role=CustomUser.Role.TEACHER,
                    account_status=CustomUser.AccountStatus.PENDING,
                    teacher_profile__department=dept
                )
            except CustomUser.DoesNotExist:
                return Response(
                    {"detail": f"Pending teacher candidate not found in {dept.name}."},
                    status=status.HTTP_404_NOT_FOUND
                )

            candidate.account_status = CustomUser.AccountStatus.REJECTED
            candidate.is_active = False
            candidate.rejection_reason = reason
            candidate.approved_by = request.user
            candidate.approval_date = timezone.now()
            candidate.save(update_fields=['account_status', 'is_active', 'rejection_reason', 'approved_by', 'approval_date', 'updated_at'])

            AuditLog.objects.create(
                user=request.user,
                action="TEACHER_REJECTED",
                module="FACULTY",
                object_type="CustomUser",
                object_id=str(candidate.id),
                metadata={
                    "teacher_username": candidate.username,
                    "rejection_reason": reason,
                    "department_id": dept.id,
                    "department_code": dept.code
                }
            )

            Notification.objects.create(
                recipient=candidate,
                title="Teacher Registration Application Rejected",
                message=f"Your registration in {dept.name} was rejected: {reason}",
                notification_type=Notification.NotificationType.SYSTEM
            )

        return Response({"message": f"Teacher registration for '{candidate.username}' rejected."}, status=status.HTTP_200_OK)


class PrincipalHODApprovalViewSet(viewsets.ReadOnlyModelViewSet):
    """
    Principal-only viewset:
    GET   /api/v1/principal-portal/approvals/hods/
    POST  /api/v1/principal-portal/approvals/hods/<pk>/assign-and-approve/
    POST  /api/v1/principal-portal/approvals/hods/<pk>/reject/
    """
    serializer_class = PendingHODApprovalSerializer
    permission_classes = [IsCollegePrincipal]

    def get_queryset(self):
        return CustomUser.objects.filter(
            role=CustomUser.Role.HOD,
            account_status=CustomUser.AccountStatus.PENDING
        ).order_by('-created_at')

    @action(detail=True, methods=['post'], url_path='assign-and-approve')
    def assign_and_approve(self, request, pk=None):
        candidate = self.get_object()
        serializer = HODAssignAndApproveSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        department_id = serializer.validated_data['department_id']
        try:
            department = Department.objects.get(id=department_id, is_active=True)
        except Department.DoesNotExist:
            return Response(
                {"detail": "Specified active department does not exist."},
                status=status.HTTP_404_NOT_FOUND
            )

        _validate_hod_department_level_match(department, candidate)
        _execute_hod_assignment_atomic(department, candidate, request.user)

        return Response(
            {
                "message": f"HOD '{candidate.username}' assigned to '{department.name}' and approved.",
                "department": {
                    "id": department.id,
                    "name": department.name,
                    "code": department.code,
                    "academic_level": getattr(department, 'academic_level', 'UG'),
                }
            },
            status=status.HTTP_200_OK
        )

    @action(detail=True, methods=['post'], url_path='reject')
    def reject(self, request, pk=None):
        candidate = self.get_object()
        serializer = RejectionPayloadSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        candidate.account_status = CustomUser.AccountStatus.REJECTED
        candidate.approved_by = request.user
        candidate.approval_date = timezone.now()
        candidate.rejection_reason = serializer.validated_data['rejection_reason']
        candidate.save(update_fields=['account_status', 'approved_by', 'approval_date', 'rejection_reason', 'updated_at'])
        return Response({"message": f"HOD registration for '{candidate.username}' rejected."}, status=status.HTTP_200_OK)


class StudentRegistrationView(generics.CreateAPIView):
    """
    POST /api/v1/auth/register/student/
    Public endpoint. Registers Student with account_status='PENDING'.
    """
    serializer_class = StudentRegistrationSerializer
    permission_classes = [AllowAny]
    throttle_scope = 'registration'

    def perform_create(self, serializer):
        user = serializer.save()
        student_master = getattr(user, 'student_profile', None)
        if not student_master:
            return

        enrollment = student_master.enrollments.first()
        academic_class = enrollment.academic_class if enrollment else None

        teachers = CustomUser.objects.filter(
            teacher_profile__subject_assignments__academic_class=academic_class,
            teacher_profile__is_active=True,
            account_status=CustomUser.AccountStatus.ACTIVE
        ).distinct()

        for teacher in teachers:
            Notification.objects.create(
                recipient=teacher,
                title="New Student Registration Pending",
                message=f"Student {user.get_full_name() or user.username} ({enrollment.roll_number if enrollment else 'N/A'}) registered for {academic_class}. Review required.",
                notification_type=Notification.NotificationType.SYSTEM
            )


class TeacherStudentApprovalViewSet(viewsets.ReadOnlyModelViewSet):
    """
    Teacher portal viewset scoped to department / classes taught by the active teacher:
    GET   /api/v1/teacher-portal/approvals/students/
    POST  /api/v1/teacher-portal/approvals/students/<uuid:pk>/approve/
    POST  /api/v1/teacher-portal/approvals/students/<uuid:pk>/reject/
    """
    serializer_class = PendingStudentApprovalSerializer
    permission_classes = [IsActiveTeacher]

    def get_queryset(self):
        teacher = getattr(self.request.user, 'teacher_profile', None)
        if not teacher:
            return CustomUser.objects.none()

        ct_classes = AcademicClass.objects.filter(
            models.Q(class_teacher=teacher)
            | models.Q(class_teacher_mapping__faculty=self.request.user)
        ).values_list('id', flat=True)

        return CustomUser.objects.filter(
            role=CustomUser.Role.STUDENT,
            account_status=CustomUser.AccountStatus.PENDING,
            student_profile__enrollments__academic_class_id__in=ct_classes,
        ).select_related('student_profile__department').prefetch_related('student_profile__enrollments__academic_class').distinct().order_by('-created_at')

    @action(detail=True, methods=['post'], url_path='approve')
    def approve(self, request, pk=None):
        candidate = self.get_object()

        with transaction.atomic():
            candidate.account_status = CustomUser.AccountStatus.ACTIVE
            candidate.approved_by = request.user
            candidate.approval_date = timezone.now()
            candidate.save(update_fields=['account_status', 'approved_by', 'approval_date', 'updated_at'])

            student_master = candidate.student_profile
            student_master.academic_status = student_master.AcademicStatus.ACTIVE
            student_master.save(update_fields=['academic_status', 'updated_at'])

            for enrollment in student_master.enrollments.filter(status='PENDING'):
                enrollment.status = enrollment.EnrollmentStatus.ENROLLED
                enrollment.save(update_fields=['status', 'updated_at'])

            Notification.objects.create(
                recipient=candidate,
                title="Student Registration Approved",
                message="Your admission and enrollment have been approved.",
                notification_type=Notification.NotificationType.SYSTEM
            )

        return Response(
            {"message": f"Student '{candidate.username}' approved and enrolled successfully."},
            status=status.HTTP_200_OK
        )

    @action(detail=True, methods=['post'], url_path='reject')
    def reject(self, request, pk=None):
        candidate = self.get_object()
        serializer = RejectionPayloadSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        candidate.account_status = CustomUser.AccountStatus.REJECTED
        candidate.approved_by = request.user
        candidate.approval_date = timezone.now()
        candidate.rejection_reason = serializer.validated_data['rejection_reason']
        candidate.save(update_fields=['account_status', 'approved_by', 'approval_date', 'rejection_reason', 'updated_at'])

        return Response(
            {"message": f"Student registration for '{candidate.username}' rejected."},
            status=status.HTTP_200_OK
        )

from rest_framework.views import APIView
from rest_framework.permissions import IsAuthenticated

def _blacklist_user_refresh_tokens(user):
    """Revokes all outstanding refresh tokens for the user after password change or reset."""
    try:
        from rest_framework_simplejwt.token_blacklist.models import OutstandingToken, BlacklistedToken
        outstanding_ids = list(
            OutstandingToken.objects.filter(user=user).values_list('id', flat=True)
        )
        if not outstanding_ids:
            return
        already_blacklisted = set(
            BlacklistedToken.objects.filter(token_id__in=outstanding_ids).values_list('token_id', flat=True)
        )
        to_create = [
            BlacklistedToken(token_id=tid)
            for tid in outstanding_ids
            if tid not in already_blacklisted
        ]
        if to_create:
            BlacklistedToken.objects.bulk_create(to_create, ignore_conflicts=True)
    except Exception:
        logger.warning("Failed to blacklist outstanding refresh tokens for user %s", getattr(user, 'id', None))


class ChangePasswordView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_scope = 'login'

    def post(self, request):
        user = request.user
        old_pwd = request.data.get("old_password") or request.data.get("current_password") or ""
        new_pwd = request.data.get("new_password", "")
        confirm_pwd = request.data.get("confirm_password")

        if not old_pwd or not new_pwd:
            msg = "Current password and new password are required."
            return Response({"detail": msg, "error": msg}, status=status.HTTP_400_BAD_REQUEST)

        if confirm_pwd is not None and new_pwd != confirm_pwd:
            msg = "New passwords do not match."
            return Response({"detail": msg, "error": msg}, status=status.HTTP_400_BAD_REQUEST)

        if not user.check_password(old_pwd):
            msg = "Current password is incorrect."
            return Response({"detail": msg, "error": msg}, status=status.HTTP_400_BAD_REQUEST)

        from django.contrib.auth.password_validation import validate_password
        from django.core.exceptions import ValidationError as DjangoValidationError
        try:
            validate_password(new_pwd, user=user)
        except DjangoValidationError as e:
            msg = e.messages[0] if e.messages else "Password does not meet security requirements."
            return Response({"detail": msg, "error": e.messages}, status=status.HTTP_400_BAD_REQUEST)

        user.set_password(new_pwd)
        user.save()
        _blacklist_user_refresh_tokens(user)
        return Response({"message": "Password updated successfully."}, status=status.HTTP_200_OK)


class PasswordResetRequestOTPView(APIView):
    permission_classes = [AllowAny]
    throttle_scope = 'login'

    def post(self, request):
        import secrets
        from datetime import timedelta
        from django.utils import timezone
        from django.conf import settings
        from accounts.models import PasswordResetOTP

        identifier = (request.data.get('email') or request.data.get('username') or request.data.get('identifier') or '').strip()
        if not identifier:
            return Response({"error": "Please provide your registered institutional email or username."}, status=status.HTTP_400_BAD_REQUEST)

        generic_response = {
            "status": "success",
            "message": "If an account exists for that identifier, a 6-digit verification code has been dispatched."
        }

        user = CustomUser.objects.filter(
            models.Q(email__iexact=identifier) | models.Q(username__iexact=identifier)
        ).first()

        if not user:
            return Response(generic_response, status=status.HTTP_200_OK)

        PasswordResetOTP.objects.filter(user=user, is_used=False).update(is_used=True)

        otp_code = ''.join([str(secrets.randbelow(10)) for _ in range(6)])
        expires_at = timezone.now() + timedelta(minutes=15)

        otp_record = PasswordResetOTP(
            user=user,
            expires_at=expires_at
        )
        otp_record.set_otp(otp_code)
        otp_record.save()

        try:
            from django.core.mail import send_mail
            send_mail(
                subject="CHMM Portal - Password Reset Verification Code",
                message=f"Hello {user.get_full_name() or user.username},\n\nYour 6-digit password reset verification code is: {otp_code}\n\nThis code will expire in 15 minutes. If you did not request this reset, please contact your Class Teacher or Administrator immediately.",
                from_email=getattr(settings, 'DEFAULT_FROM_EMAIL', 'noreply@chmm.edu'),
                recipient_list=[user.email],
                fail_silently=True
            )
        except Exception:
            pass

        return Response(generic_response, status=status.HTTP_200_OK)


class PasswordResetVerifyOTPView(APIView):
    permission_classes = [AllowAny]
    throttle_scope = 'login'

    def post(self, request):
        from django.utils import timezone
        from accounts.models import PasswordResetOTP
        from django.contrib.auth.password_validation import validate_password
        from django.core.exceptions import ValidationError as DjangoValidationError

        identifier = (request.data.get('email') or request.data.get('username') or request.data.get('identifier') or '').strip()
        otp = (request.data.get('otp') or request.data.get('code') or '').strip()
        new_pwd = request.data.get('new_password', '')
        confirm_pwd = request.data.get('confirm_password', '')

        if not identifier or not otp or not new_pwd:
            return Response({"error": "Email/username, OTP code, and new password are required."}, status=status.HTTP_400_BAD_REQUEST)

        if new_pwd != confirm_pwd:
            return Response({"error": "Passwords do not match."}, status=status.HTTP_400_BAD_REQUEST)

        generic_invalid_error = {"error": "Invalid or expired verification code. Please request a new code."}

        user = CustomUser.objects.filter(
            models.Q(email__iexact=identifier) | models.Q(username__iexact=identifier)
        ).first()

        if not user:
            return Response(generic_invalid_error, status=status.HTTP_400_BAD_REQUEST)

        otp_record = PasswordResetOTP.objects.filter(
            user=user,
            is_used=False,
            expires_at__gte=timezone.now()
        ).order_by('-created_at').first()

        if not otp_record:
            return Response(generic_invalid_error, status=status.HTTP_400_BAD_REQUEST)

        if otp_record.failed_attempts >= PasswordResetOTP.MAX_FAILED_ATTEMPTS:
            otp_record.is_used = True
            otp_record.save(update_fields=['is_used'])
            return Response(generic_invalid_error, status=status.HTTP_400_BAD_REQUEST)

        if not otp_record.verify_otp(otp):
            otp_record.failed_attempts += 1
            update_fields = ['failed_attempts']
            if otp_record.failed_attempts >= PasswordResetOTP.MAX_FAILED_ATTEMPTS:
                otp_record.is_used = True
                update_fields.append('is_used')
            otp_record.save(update_fields=update_fields)
            return Response(generic_invalid_error, status=status.HTTP_400_BAD_REQUEST)

        try:
            validate_password(new_pwd, user=user)
        except DjangoValidationError as e:
            return Response({"error": e.messages}, status=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            user.set_password(new_pwd)
            user.save()
            otp_record.is_used = True
            otp_record.save(update_fields=['is_used'])
            _blacklist_user_refresh_tokens(user)

        return Response({
            "status": "success",
            "message": "Password reset successfully. You can now log in with your new password."
        }, status=status.HTTP_200_OK)
