"""
Extended Parent Portal & Live Parent-Faculty Communication APIs.

Backed strictly by PostgreSQL records with RBAC, role verification, input
sanitization, authenticated attachment serving, and object-level IDOR checks.
"""
import io
import os
import re
from datetime import timedelta

from django.core.exceptions import ValidationError as DjangoValidationError
from django.contrib.auth.password_validation import validate_password
from django.db.models import Q
from django.http import FileResponse, HttpResponse
from django.utils import timezone
from django.utils.html import strip_tags

from rest_framework import status
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from accounts.models import CustomUser
from academics.models import AcademicYear, DepartmentHODAssignment
from attendance.models import AttendanceRecord, AttendanceSession, DigitalLogBookEntry
from common.utils import ensure_hod_teacher_profile
from faculty.models import (
    ApprovalStatusChoices,
    ClassTeacherAssignment,
    FacultyLeaveSubstitution,
    SubjectNote,
    TeacherAssignment,
    TeacherProfile,
)
from grading.fyugp import compute_semester_summary, compute_subject_result_row
from grading.internals import compute_subject_internal_breakdown
from grading.models import Assessment, FYUGPMarkRecord, StudentMark
from timetable.models import PeriodDefinition, TimetableSlot

from ..models import (
    HistoricalSemesterMark,
    ParentFacultyConversation,
    ParentFacultyMessage,
    ParentProfile,
    ParentReportDownloadLog,
    ParentStudentLink,
    StudentAcademicEnrollment,
    StudentFine,
    StudentLeaveRequest,
    StudentSubjectEnrollment,
)
from .parent_portal import (
    _get_enrolled_subjects_for_semester,
    _get_student_scoped_notifications,
    _resolve_class_teacher_details,
    _resolve_parent_links_and_target,
    _resolve_student_year_context,
)
from .utils import get_grading_mark_model


ALLOWED_ATTACHMENT_EXTS = {'.pdf', '.png', '.jpg', '.jpeg', '.doc', '.docx', '.txt'}
MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024  # 5 MB
WEEKDAY_COLUMNS = [
    ('MON', 'Monday'),
    ('TUE', 'Tuesday'),
    ('WED', 'Wednesday'),
    ('THU', 'Thursday'),
    ('FRI', 'Friday'),
]


def _sanitize_text(value, max_len=2000):
    """Strips HTML tags and trims control characters cleanly."""
    cleaned = strip_tags(str(value or '')).strip()
    cleaned = re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f]', '', cleaned)
    return cleaned[:max_len]


def _validate_attachment(file_obj):
    """Validates uploaded attachment extension and file size."""
    if not file_obj:
        return None
    name = os.path.basename(getattr(file_obj, 'name', '') or 'attachment')
    _, ext = os.path.splitext(name.lower())
    if ext not in ALLOWED_ATTACHMENT_EXTS:
        raise ValidationError({
            'attachment': [f"Unsupported file format '{ext}'. Allowed: {', '.join(sorted(ALLOWED_ATTACHMENT_EXTS))}."]
        })
    if getattr(file_obj, 'size', 0) > MAX_ATTACHMENT_BYTES:
        raise ValidationError({
            'attachment': ['Attachment exceeds the 5 MB size limit.']
        })
    return name


def _reached_semesters_for_student(student, enrollment, academic_class, current_sem, enabled_sems):
    """Returns sorted list of semesters reached/enrolled/recorded by the student."""
    hist_sems = set(
        HistoricalSemesterMark.objects.filter(student=student).values_list('semester_number', flat=True)
    )
    enr_ids = list(StudentAcademicEnrollment.objects.filter(student=student).values_list('id', flat=True))
    reg_sems = set(
        StudentSubjectEnrollment.objects.filter(
            student_academic_enrollment_id__in=enr_ids,
            status__in=['REGISTERED', 'ENROLLED', 'APPROVED'],
            course_basket_item__course_basket__semester_number__isnull=False,
        ).values_list('course_basket_item__course_basket__semester_number', flat=True)
    )
    max_sem = max(
        [int(current_sem or 1)]
        + [int(s) for s in (enabled_sems or [])]
        + [int(s) for s in hist_sems]
        + [int(s) for s in reg_sems]
    )
    reached = {int(current_sem)} | {int(s) for s in (enabled_sems or []) if int(s) <= max_sem} | hist_sems | reg_sems
    return sorted(reached)


def _resolve_parent_semester_scope(student, req_ay=None, req_sem=None):
    """
    Computes the full list of available semesters before applying req_sem, then resolves
    the exact target AcademicClass and context for the chosen semester (e.g. Sem 6 -> Year 3).
    """
    base_ctx = _resolve_student_year_context(student, requested_ay=req_ay)
    base_enr = base_ctx.get('enrollment')
    base_ac = base_ctx.get('target_ac') or base_ctx.get('academic_class')
    base_sem = base_ctx.get('current_sem') or 1
    enabled_sems = base_ctx.get('student_enabled_sems') or []

    available_semesters = _reached_semesters_for_student(
        student, base_enr, base_ac, base_sem, enabled_sems
    )
    selected_sem = (
        int(req_sem)
        if (req_sem and str(req_sem).isdigit() and int(req_sem) in available_semesters)
        else int(base_sem)
    )
    sem_ctx = _resolve_student_year_context(student, requested_ay=req_ay, requested_sem=selected_sem)
    return sem_ctx, available_semesters, selected_sem, int(base_sem)


def _resolve_faculty_assignment_map(student, academic_class, sem_num, enrolled_items):
    """Resolves primary approved TeacherAssignment + faculty per subject ID."""
    sub_ids = [item['subject'].id for item in enrolled_items if item.get('subject')]
    if not sub_ids:
        return {}

    ta_qs = (
        TeacherAssignment.objects.filter(
            subject_id__in=sub_ids,
            is_active=True,
            approval_status=ApprovalStatusChoices.APPROVED,
        )
        .select_related('teacher__user', 'teacher__department', 'academic_class')
        .order_by('-created_at')
    )
    if academic_class:
        ta_qs = ta_qs.filter(
            Q(academic_class=academic_class)
            | Q(academic_class__academic_year=academic_class.academic_year)
        )

    result = {}
    for ta in ta_qs:
        sid = ta.subject_id
        # Prefer assignment matching the student's own AcademicClass first
        if sid not in result or (academic_class and ta.academic_class_id == academic_class.id):
            result[sid] = ta
    return result


def _get_authorized_faculty_for_student(student, academic_class, sem_num=None, academic_year=None):
    """
    Returns an ordered list of faculty entries authorized to communicate about `student`
    strictly scoped to `sem_num` (e.g., Semester 6) plus their Class Teacher and Department HOD.
    """
    by_user_id = {}

    def _add_entry(user_obj, role_code, role_label, subject_obj=None):
        if not user_obj or not user_obj.is_active:
            return
        uid = str(user_obj.id)
        full_name = user_obj.get_full_name() or user_obj.username
        if uid not in by_user_id:
            by_user_id[uid] = {
                'user': user_obj,
                'id': uid,
                'name': full_name,
                'email': user_obj.email or '',
                'role_code': role_code,
                'role_label': role_label,
                'subject': subject_obj,
                'subject_names': [subject_obj.name] if subject_obj else [],
            }
        else:
            existing = by_user_id[uid]
            if subject_obj and subject_obj.name not in existing['subject_names']:
                existing['subject_names'].append(subject_obj.name)
            if role_code == 'CLASS_TEACHER' and existing['role_code'] != 'CLASS_TEACHER':
                existing['role_code'] = 'CLASS_TEACHER'
                existing['role_label'] = 'Class Teacher'

    ctx = _resolve_student_year_context(student, requested_ay=academic_year, requested_sem=sem_num)
    enrollment = ctx.get('enrollment')
    current_sem = int(sem_num or ctx.get('current_sem') or 1)
    sem_class_map = ctx.get('sem_class_map') or {}
    target_ac = sem_class_map.get(current_sem) or academic_class or ctx.get('target_ac') or ctx.get('academic_class')

    # 1. Class Teacher strictly for target_ac (the year/class corresponding to current_sem)
    if target_ac:
        if target_ac.class_teacher and target_ac.class_teacher.user:
            _add_entry(target_ac.class_teacher.user, 'CLASS_TEACHER', 'Class Teacher')
        cta_qs = ClassTeacherAssignment.objects.filter(academic_class=target_ac).select_related('faculty')
        for cta in cta_qs:
            _add_entry(cta.faculty, 'CLASS_TEACHER', 'Class Teacher')

    # 2. Subject Teachers strictly for the requested semester (`current_sem`)
    enrolled_items = _get_enrolled_subjects_for_semester(student, enrollment, target_ac, current_sem)
    enrolled_sub_ids = {item['subject'].id for item in enrolled_items if item.get('subject')}
    ta_map = _resolve_faculty_assignment_map(student, target_ac, current_sem, enrolled_items)

    for item in enrolled_items:
        sub = item.get('subject')
        if not sub:
            continue
        ta = ta_map.get(sub.id)
        if ta and ta.teacher and ta.teacher.user:
            _add_entry(ta.teacher.user, 'SUBJECT_TEACHER', 'Subject Teacher', subject_obj=sub)

    # Also include TeacherAssignments linked to this student's registered basket items for `current_sem`
    all_enr_ids = list(StudentAcademicEnrollment.objects.filter(student=student).values_list('id', flat=True))
    if all_enr_ids:
        cbi_ids = list(
            StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment_id__in=all_enr_ids,
                status__in=['REGISTERED', 'ENROLLED', 'APPROVED'],
            )
            .filter(
                Q(course_basket_item__course_basket__semester_number=current_sem)
                | Q(course_basket_item__subject__semester_number=current_sem)
            )
            .values_list('course_basket_item_id', flat=True)
        )
        if cbi_ids:
            extra_tas = (
                TeacherAssignment.objects.filter(
                    course_basket_item_id__in=cbi_ids,
                    is_active=True,
                    approval_status=ApprovalStatusChoices.APPROVED,
                )
                .select_related('teacher__user', 'subject')
            )
            for eta in extra_tas:
                if eta.teacher and eta.teacher.user:
                    _add_entry(eta.teacher.user, 'SUBJECT_TEACHER', 'Subject Teacher', subject_obj=eta.subject)

    # Also include direct class TeacherAssignments for `target_ac` in `current_sem` (when not filtered out by elective choice)
    if target_ac:
        class_tas = (
            TeacherAssignment.objects.filter(
                academic_class=target_ac,
                is_active=True,
                approval_status=ApprovalStatusChoices.APPROVED,
            )
            .filter(
                Q(subject__semester_number=current_sem)
                | Q(course_basket_item__course_basket__semester_number=current_sem)
            )
            .select_related('teacher__user', 'subject', 'course_basket_item')
        )
        for cta_sub in class_tas:
            if not cta_sub.teacher or not cta_sub.teacher.user:
                continue
            # If the student already registered electives/subjects for this semester, skip unregistered basket offerings
            if (
                cta_sub.course_basket_item_id
                and enrolled_sub_ids
                and cta_sub.subject_id not in enrolled_sub_ids
            ):
                continue
            _add_entry(cta_sub.teacher.user, 'SUBJECT_TEACHER', 'Subject Teacher', subject_obj=cta_sub.subject)

    # 3. Department HOD
    dept_id = (
        student.department_id
        or (target_ac.course.department_id if target_ac and target_ac.course else None)
    )
    if dept_id:
        hod_assigns = (
            DepartmentHODAssignment.objects.filter(department_id=dept_id, is_active=True)
            .select_related('hod', 'department')
        )
        for ha in hod_assigns:
            _add_entry(ha.hod, 'HOD', f"HOD · {ha.department.code or ha.department.name}")

    entries = []
    for entry in by_user_id.values():
        entry['subject_name'] = ', '.join(entry['subject_names']) if entry['subject_names'] else ''
        entries.append(entry)

    role_order = {'CLASS_TEACHER': 0, 'HOD': 1, 'SUBJECT_TEACHER': 2}
    entries.sort(key=lambda x: (role_order.get(x['role_code'], 9), x['name'].lower()))
    return entries


def _serialize_message(msg, for_portal='PARENT'):
    local_ts = timezone.localtime(msg.created_at)
    if for_portal == 'PARENT':
        read_flag = msg.is_read_by_faculty if msg.sender_type == ParentFacultyMessage.SenderType.PARENT else True
        status_label = 'Seen' if (msg.sender_type == ParentFacultyMessage.SenderType.PARENT and msg.is_read_by_faculty) else (
            'Sent' if msg.sender_type == ParentFacultyMessage.SenderType.PARENT else ''
        )
    else:
        read_flag = msg.is_read_by_parent if msg.sender_type == ParentFacultyMessage.SenderType.FACULTY else True
        status_label = 'Seen by parent' if (msg.sender_type == ParentFacultyMessage.SenderType.FACULTY and msg.is_read_by_parent) else (
            'Sent' if msg.sender_type == ParentFacultyMessage.SenderType.FACULTY else ''
        )

    return {
        'id': str(msg.id),
        'sender_type': msg.sender_type,
        'sender_name': msg.sender_user.get_full_name() or msg.sender_user.username,
        'body': msg.body,
        'text': msg.body,
        'attachment_name': msg.attachment_name or '',
        'attachment_url': f"/api/v1/parent/communication/attachment/{msg.id}/" if msg.attachment else '',
        'timestamp_label': local_ts.strftime('%d %b · %I:%M %p'),
        'created_at': local_ts.isoformat(),
        'status_label': status_label,
        'is_read': bool(read_flag),
    }


# ==============================================================================
# 1. COURSE & SUBJECTS VIEW
# ==============================================================================

class ParentCourseSubjectsView(APIView):
    """
    GET /api/v1/parent/course-subjects/?student_id=&academic_year=&semester=
    Returns real PostgreSQL enrolled courses/subjects, faculty, credits, and syllabus details.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        _, link = _resolve_parent_links_and_target(request)
        student = link.student
        s_user = getattr(student, 'user', None)

        req_ay = request.query_params.get('academic_year')
        req_sem = request.query_params.get('semester')
        ctx, available_semesters, selected_sem, current_sem = _resolve_parent_semester_scope(
            student, req_ay=req_ay, req_sem=req_sem
        )
        enrollment = ctx.get('enrollment')
        academic_class = ctx.get('target_ac') or ctx.get('academic_class')

        enrolled_items = _get_enrolled_subjects_for_semester(student, enrollment, academic_class, selected_sem)
        ta_map = _resolve_faculty_assignment_map(student, academic_class, selected_sem, enrolled_items)

        sub_ids = [item['subject'].id for item in enrolled_items if item.get('subject')]

        # Weekly timetable hours per subject
        slot_counts = {}
        if sub_ids and academic_class:
            for sl in TimetableSlot.objects.filter(
                teacher_assignment__subject_id__in=sub_ids,
                period__academic_year=academic_class.academic_year,
            ).select_related('teacher_assignment'):
                sid = sl.teacher_assignment.subject_id
                slot_counts[sid] = slot_counts.get(sid, 0) + 1

        # Uploaded curriculum notes + logbook covered topics as syllabus modules
        notes_by_sub = {}
        for sn in SubjectNote.objects.filter(subject_id__in=sub_ids).filter(
            Q(semester_number=selected_sem) | Q(semester_number__isnull=True)
        ).order_by('created_at'):
            notes_by_sub.setdefault(sn.subject_id, []).append(sn)

        logs_by_sub = {}
        ta_ids = [ta.id for ta in ta_map.values()]
        if ta_ids or sub_ids:
            for lb in (
                DigitalLogBookEntry.objects.filter(
                    Q(assignment_id__in=ta_ids) | Q(subject_id__in=sub_ids)
                )
                .exclude(topics_taught='')
                .select_related('assignment')
                .order_by('-log_date')
            ):
                sid = lb.subject_id or (lb.assignment.subject_id if lb.assignment else None)
                if sid:
                    logs_by_sub.setdefault(sid, []).append(lb)

        subjects_out = []
        total_credits = 0
        for item in enrolled_items:
            sub = item['subject']
            cbi = item.get('basket_item')
            ta = ta_map.get(sub.id)
            t_user = ta.teacher.user if (ta and ta.teacher and ta.teacher.user) else None
            faculty_name = (t_user.get_full_name() or t_user.username) if t_user else 'Faculty Assignment Pending'
            faculty_email = t_user.email if t_user else ''

            credits_val = int(sub.credits or 0)
            total_credits += credits_val

            paper_lbl = ''
            if cbi and hasattr(cbi, 'get_paper_type_display'):
                paper_lbl = cbi.get_paper_type_display()
            elif hasattr(sub, 'get_subject_type_display'):
                paper_lbl = sub.get_subject_type_display()
            else:
                paper_lbl = str(item.get('paper_type') or 'CORE')

            hours_wk = slot_counts.get(sub.id) or credits_val or 4

            syllabus_units = []
            for sn in notes_by_sub.get(sub.id, [])[:8]:
                syllabus_units.append({
                    'id': f"note-{sn.id}",
                    'title': f"{sn.module}: {sn.title}".strip(': '),
                    'topics': sn.description or sn.category or 'Curriculum study module',
                })
            for lb in logs_by_sub.get(sub.id, [])[:6]:
                dt_str = lb.log_date.strftime('%d %b %Y') if lb.log_date else ''
                syllabus_units.append({
                    'id': f"log-{lb.id}",
                    'title': f"Covered Session ({dt_str})" if dt_str else 'Covered Topics',
                    'topics': lb.topics_taught,
                })

            dept_label = sub.course.department.name if (sub.course and sub.course.department) else ''
            summary_txt = (
                f"{sub.get_subject_type_display()} course under {sub.course.name} ({dept_label})."
                if sub.course else f"{sub.name} ({sub.code})."
            )

            subjects_out.append({
                'id': sub.id,
                'subject_id': sub.id,
                'code': sub.code,
                'subject_code': sub.code,
                'name': sub.name,
                'subject_name': sub.name,
                'course_type': paper_lbl,
                'type': paper_lbl,
                'category': str(item.get('paper_type') or sub.subject_type or 'CORE'),
                'credits': credits_val,
                'hours_per_week': hours_wk,
                'faculty_name': faculty_name,
                'faculty': faculty_name,
                'faculty_email': faculty_email,
                'description': summary_txt,
                'syllabus_summary': summary_txt,
                'syllabus_units': syllabus_units,
            })

        stu_full = (s_user.get_full_name() or s_user.username) if s_user else student.admission_number
        stu_first = (s_user.first_name if s_user and s_user.first_name else stu_full.split(' ')[0])
        course_code = (
            academic_class.course.code
            if (academic_class and academic_class.course)
            else (student.course.code if student.course else '')
        )
        ay_name = academic_class.academic_year.name if (academic_class and academic_class.academic_year) else ''
        ay_obj = academic_class.academic_year if academic_class else None
        teaching_period = (
            f"{ay_obj.start_date.strftime('%b %Y')} – {ay_obj.end_date.strftime('%b %Y')}"
            if (ay_obj and ay_obj.start_date and ay_obj.end_date)
            else ay_name
        )
        ct_details = _resolve_class_teacher_details(academic_class)

        return Response({
            'student_id': str(student.id),
            'student_name': stu_full,
            'student_first_name': stu_first,
            'subtitle': f"Explore {stu_first}'s Semester {selected_sem} curriculum, faculty, credits, and syllabus.",
            'batch_label': f"{course_code} · Semester {selected_sem}".strip(' ·'),
            'available_semesters': available_semesters,
            'selected_semester': selected_sem,
            'current_semester': current_sem,
            'total_credits': total_credits,
            'teaching_period': teaching_period,
            'class_teacher_name': ct_details.get('name', ''),
            'summary_banner': {
                'title': f"Semester {selected_sem} Academic Structure",
                'description': f"Enrolled in {len(subjects_out)} subjects totaling {total_credits} FYUGP credits for {ay_name or 'current academic year'}.",
            },
            'subjects': subjects_out,
        }, status=status.HTTP_200_OK)


# ==============================================================================
# 2. WEEKLY TIMETABLE, PENDING ASSIGNMENTS & EXAM DATES
# ==============================================================================

class ParentTimetableView(APIView):
    """
    GET /api/v1/parent/timetable/?student_id=&academic_year=&semester=&week_offset=0
    Returns weekly TimetableSlot grid, pending Assessment tasks, and scheduled exam dates.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        _, link = _resolve_parent_links_and_target(request)
        student = link.student
        s_user = getattr(student, 'user', None)

        req_ay = request.query_params.get('academic_year')
        req_sem = request.query_params.get('semester')
        try:
            week_offset = int(request.query_params.get('week_offset') or 0)
        except ValueError:
            week_offset = 0
        week_offset = max(-12, min(12, week_offset))

        ctx, available_semesters, selected_sem, current_sem = _resolve_parent_semester_scope(
            student, req_ay=req_ay, req_sem=req_sem
        )
        enrollment = ctx.get('enrollment')
        academic_class = ctx.get('target_ac') or ctx.get('academic_class')

        today = timezone.localdate()
        base_monday = today - timedelta(days=today.weekday()) + timedelta(weeks=week_offset)
        week_friday = base_monday + timedelta(days=4)
        week_range_label = f"{base_monday.strftime('%d %b')} – {week_friday.strftime('%d %b %Y')}"
        today_day_code = WEEKDAY_COLUMNS[today.weekday()][0] if today.weekday() < 5 else 'MON'

        day_columns = []
        day_dates = {}
        for idx, (code, label) in enumerate(WEEKDAY_COLUMNS):
            d_obj = base_monday + timedelta(days=idx)
            day_dates[code] = d_obj
            date_lbl = d_obj.strftime('%d %b')
            day_columns.append({
                'code': code,
                'label': label,
                'date_label': date_lbl,
                'header_label': f"{code} · {date_lbl}",
                'is_today': d_obj == today,
            })

        enrolled_items = _get_enrolled_subjects_for_semester(student, enrollment, academic_class, selected_sem)
        enrolled_sub_ids = {item['subject'].id for item in enrolled_items if item.get('subject')}
        enrolled_cbi_ids = {
            item['basket_item'].id for item in enrolled_items if item.get('basket_item')
        }

        periods_out = []
        if academic_class and academic_class.academic_year_id:
            ay = academic_class.academic_year
            period_defs = list(
                PeriodDefinition.objects.filter(
                    academic_year=ay,
                    day_of_week__in=[c for c, _ in WEEKDAY_COLUMNS],
                    is_break=False,
                ).order_by('period_number', 'day_of_week')
            )

            slot_filter = Q(academic_class=academic_class)
            if enrolled_cbi_ids:
                slot_filter |= Q(course_basket_item_id__in=enrolled_cbi_ids)

            slots_qs = (
                TimetableSlot.objects.filter(
                    slot_filter,
                    period__academic_year=ay,
                    is_active=True,
                )
                .filter(
                    Q(teacher_assignment__subject__semester_number=selected_sem)
                    | Q(course_basket_item__course_basket__semester_number=selected_sem)
                    | Q(teacher_assignment__subject_id__in=enrolled_sub_ids)
                )
                .select_related(
                    'period',
                    'classroom',
                    'teacher_assignment__subject',
                    'teacher_assignment__teacher__user',
                    'course_basket_item',
                )
            )

            # Active leave substitutions during this week
            subs_map = {}
            t_user_ids = [
                sl.teacher_assignment.teacher.user_id
                for sl in slots_qs
                if sl.teacher_assignment and sl.teacher_assignment.teacher
            ]
            if t_user_ids:
                for sub_rec in FacultyLeaveSubstitution.objects.filter(
                    leave_request__requester_id__in=t_user_ids,
                    date__gte=base_monday,
                    date__lte=week_friday,
                    substitution_status=FacultyLeaveSubstitution.SubstitutionStatusChoices.ACTIVE,
                ).select_related('substitute_teacher__user', 'leave_request'):
                    subs_map[(sub_rec.leave_request.requester_id, sub_rec.date, sub_rec.period)] = sub_rec

            # Group periods by period_number across MON-FRI
            period_meta_by_num = {}
            for pd in period_defs:
                period_meta_by_num.setdefault(pd.period_number, pd)

            slots_by_num_day = {}
            for sl in slots_qs:
                if not sl.period_id:
                    continue
                sub_obj = sl.teacher_assignment.subject if sl.teacher_assignment else None
                # For basket slots, honor student's registered elective subjects when registrations exist
                if (
                    sl.slot_type == TimetableSlot.SlotType.BASKET_ELECTIVE
                    and enrolled_sub_ids
                    and sub_obj
                    and sub_obj.id not in enrolled_sub_ids
                ):
                    continue
                p_num = sl.period.period_number
                d_code = sl.period.day_of_week
                t_date = day_dates.get(d_code)
                orig_t_uid = (
                    sl.teacher_assignment.teacher.user_id
                    if (sl.teacher_assignment and sl.teacher_assignment.teacher)
                    else None
                )
                sub_rec = subs_map.get((orig_t_uid, t_date, p_num)) if (orig_t_uid and t_date) else None
                t_user = (
                    sub_rec.substitute_teacher.user
                    if (sub_rec and sub_rec.substitute_teacher and sub_rec.substitute_teacher.user)
                    else (sl.teacher_assignment.teacher.user if (sl.teacher_assignment and sl.teacher_assignment.teacher) else None)
                )
                faculty_lbl = (t_user.get_full_name() or t_user.username) if t_user else 'Faculty'
                if sub_rec:
                    faculty_lbl = f"{faculty_lbl} (Sub)"

                slots_by_num_day[(p_num, d_code)] = {
                    'slot_id': sl.id,
                    'subject_code': sub_obj.code if sub_obj else '',
                    'subject_name': sub_obj.name if sub_obj else 'Subject',
                    'faculty_name': faculty_lbl,
                    'room_name': sl.classroom.room_number if sl.classroom else '',
                }

            for p_num in sorted(period_meta_by_num.keys()):
                pd = period_meta_by_num[p_num]
                st_str = pd.start_time.strftime('%H:%M') if pd.start_time else ''
                en_str = pd.end_time.strftime('%H:%M') if pd.end_time else ''
                time_lbl = f"{st_str} – {en_str}" if (st_str and en_str) else f"Period {p_num}"
                day_slots = {
                    code: slots_by_num_day.get((p_num, code))
                    for code, _ in WEEKDAY_COLUMNS
                    if slots_by_num_day.get((p_num, code))
                }
                periods_out.append({
                    'id': p_num,
                    'period_number': p_num,
                    'time_label': time_lbl,
                    'slots': day_slots,
                })

        # Pending assignments and upcoming exam/test dates from Assessment
        pending_assignments = []
        exam_dates = []
        if enrolled_sub_ids and academic_class:
            assessments = list(
                Assessment.objects.filter(
                    assignment__subject_id__in=enrolled_sub_ids,
                    assignment__academic_class__academic_year=academic_class.academic_year,
                )
                .select_related('assignment__subject')
                .order_by('assessment_date', 'title')
            )
            marked_ass_ids = set()
            if enrollment:
                marked_ass_ids = set(
                    StudentMark.objects.filter(
                        enrollment=enrollment,
                        assessment_id__in=[a.id for a in assessments],
                    ).values_list('assessment_id', flat=True)
                )

            for ass in assessments:
                sub_name = ass.assignment.subject.name if ass.assignment and ass.assignment.subject else 'Subject'
                due_lbl = ass.assessment_date.strftime('%d %b %Y') if ass.assessment_date else ''
                if ass.id not in marked_ass_ids and (ass.assessment_date is None or ass.assessment_date >= today - timedelta(days=14)):
                    pending_assignments.append({
                        'id': ass.id,
                        'subject_name': sub_name,
                        'title': f"{ass.title} (Max {ass.max_marks:g})",
                        'due_label': f"Due {due_lbl}" if due_lbl else '',
                        'status_label': ass.get_status_display(),
                    })
                if ass.assessment_type in (
                    Assessment.AssessmentType.MIDTERM,
                    Assessment.AssessmentType.INTERNAL,
                    Assessment.AssessmentType.CLASS_TEST,
                ) and (ass.assessment_date is None or ass.assessment_date >= today - timedelta(days=7)):
                    exam_dates.append({
                        'id': f"ass-{ass.id}",
                        'badge': ass.get_assessment_type_display(),
                        'date_label': f"{ass.title} · {due_lbl}" if due_lbl else ass.title,
                        'timing_venue': sub_name,
                        'instructions': f"Max marks: {ass.max_marks:g} · Pass marks: {ass.pass_marks:g}",
                    })

        # Also include upcoming published notices with due_date (exam / event schedules)
        scoped_notices = _get_student_scoped_notifications(request.user, student, academic_class, limit=25)
        for nt in scoped_notices:
            if nt.due_date and nt.due_date >= today - timedelta(days=3):
                exam_dates.append({
                    'id': f"notice-{nt.id}",
                    'badge': nt.priority or 'SCHEDULE',
                    'date_label': nt.due_date.strftime('%d %b %Y'),
                    'timing_venue': nt.title,
                    'instructions': nt.message[:140],
                })

        stu_full = (s_user.get_full_name() or s_user.username) if s_user else student.admission_number
        stu_first = (s_user.first_name if s_user and s_user.first_name else stu_full.split(' ')[0])

        return Response({
            'student_id': str(student.id),
            'student_name': stu_full,
            'student_first_name': stu_first,
            'subtitle': f"See {stu_first}'s Semester {selected_sem} weekly schedule, assessments, and exam dates.",
            'available_semesters': available_semesters,
            'selected_semester': selected_sem,
            'current_semester': current_sem,
            'week_offset': week_offset,
            'week_range_label': week_range_label,
            'timezone_label': 'All timings in IST',
            'today_day_code': today_day_code,
            'days': day_columns,
            'periods': periods_out,
            'pending_assignments': pending_assignments[:15],
            'exam_dates': exam_dates[:10],
        }, status=status.HTTP_200_OK)


# ==============================================================================
# 3. ANNOUNCEMENTS VIEW & READ RECEIPTS
# ==============================================================================

class ParentAnnouncementsView(APIView):
    """
    GET /api/v1/parent/announcements/?student_id=&academic_year=
    Returns announcements strictly scoped to this parent and linked student.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        _, link = _resolve_parent_links_and_target(request)
        student = link.student
        req_ay = request.query_params.get('academic_year')
        ctx = _resolve_student_year_context(student, requested_ay=req_ay)
        academic_class = ctx.get('target_ac') or ctx.get('academic_class')

        notices = _get_student_scoped_notifications(request.user, student, academic_class, limit=60)
        out = []
        unread_count = 0
        for nt in notices:
            aud = str(nt.target_audience or '').upper()
            if 'COLLEGE' in aud or 'PARENTS_ALL' in aud or 'STUDENTS_ALL' in aud:
                scope_cat = 'COLLEGE'
            elif 'DEPARTMENT' in aud or 'DEPT' in aud:
                scope_cat = 'DEPARTMENT'
            elif 'CLASS' in aud:
                scope_cat = 'CLASS'
            else:
                scope_cat = 'DIRECT'

            is_direct = nt.recipient_id == request.user.id
            is_unread = bool(not nt.is_read) if is_direct else False
            if is_unread:
                unread_count += 1

            sender_name = (
                (nt.sender.get_full_name() or nt.sender.username)
                if nt.sender
                else 'College Administration'
            )
            local_dt = timezone.localtime(nt.created_at)
            date_lbl = local_dt.strftime('%d %b %Y')
            body_txt = nt.message or ''
            summary_txt = (body_txt[:150] + '...') if len(body_txt) > 150 else body_txt

            out.append({
                'id': nt.id,
                'title': nt.title,
                'summary': summary_txt,
                'excerpt': summary_txt,
                'body': body_txt,
                'content': body_txt,
                'category': scope_cat,
                'scope': scope_cat,
                'badge_label': 'PINNED' if nt.is_pinned else (nt.priority if nt.priority != 'NORMAL' else scope_cat),
                'is_pinned': bool(nt.is_pinned),
                'is_read': not is_unread,
                'unread': is_unread,
                'posted_by': sender_name,
                'author_name': sender_name,
                'date_label': date_lbl,
                'published_at_label': local_dt.strftime('%d %b %Y · %I:%M %p'),
                'note_box': f"Due Date: {nt.due_date.strftime('%d %b %Y')}" if nt.due_date else '',
                'audience_label': nt.target_summary or nt.target_audience or scope_cat,
            })

        return Response({
            'announcements': out,
            'results': out,
            'unread_count': unread_count,
        }, status=status.HTTP_200_OK)


class ParentAnnouncementMarkReadView(APIView):
    """POST /api/v1/parent/announcements/<int:pk>/mark-read/"""
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        _, link = _resolve_parent_links_and_target(request)
        student = link.student
        ctx = _resolve_student_year_context(student)
        academic_class = ctx.get('target_ac') or ctx.get('academic_class')
        scoped = _get_student_scoped_notifications(request.user, student, academic_class, limit=100)
        target = next((nt for nt in scoped if nt.id == pk), None)
        if not target:
            raise PermissionDenied("You are not authorized to access this announcement.")
        if target.recipient_id == request.user.id and not target.is_read:
            target.is_read = True
            target.save(update_fields=['is_read'])
        return Response({'id': pk, 'is_read': True}, status=status.HTTP_200_OK)


class ParentAnnouncementMarkAllReadView(APIView):
    """POST /api/v1/parent/announcements/mark-all-read/"""
    permission_classes = [IsAuthenticated]

    def post(self, request):
        _, link = _resolve_parent_links_and_target(request)
        student = link.student
        ctx = _resolve_student_year_context(student)
        academic_class = ctx.get('target_ac') or ctx.get('academic_class')
        scoped = _get_student_scoped_notifications(request.user, student, academic_class, limit=100)
        direct_ids = [nt.id for nt in scoped if nt.recipient_id == request.user.id and not nt.is_read]
        if direct_ids:
            from notifications.models import Notification
            Notification.objects.filter(id__in=direct_ids).update(is_read=True)
        return Response({'marked_count': len(direct_ids)}, status=status.HTTP_200_OK)


# ==============================================================================
# 4. REPORTS & REAL PDF DOWNLOADS
# ==============================================================================

def _build_pdf_bytes(title, subtitle, headers, rows, footer_note=''):
    """Generates a styled A4 PDF document from structured PostgreSQL table rows."""
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=16 * mm,
        rightMargin=16 * mm,
        topMargin=16 * mm,
        bottomMargin=16 * mm,
    )
    styles = getSampleStyleSheet()
    elements = [
        Paragraph(f"<b>CHMM College · Parent Academic Portal</b>", styles['Normal']),
        Spacer(1, 3 * mm),
        Paragraph(f"<b>{title}</b>", styles['Title']),
        Paragraph(subtitle, styles['Normal']),
        Spacer(1, 6 * mm),
    ]

    table_data = [headers] + (rows if rows else [['No records available for the selected filters.'] + [''] * (len(headers) - 1)])
    tbl = Table(table_data, repeatRows=1)
    tbl.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#085447')),
        ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
        ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
        ('FONTSIZE', (0, 0), (-1, -1), 8.5),
        ('GRID', (0, 0), (-1, -1), 0.4, colors.HexColor('#CBD5E1')),
        ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#F8FAF9')]),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('PADDING', (0, 0), (-1, -1), 5),
    ]))
    elements.append(tbl)

    if footer_note:
        elements.append(Spacer(1, 6 * mm))
        elements.append(Paragraph(footer_note, styles['Italic']))

    doc.build(elements)
    return buf.getvalue()


class ParentReportsMetaView(APIView):
    """GET /api/v1/parent/reports/meta/?student_id=&academic_year=&semester="""
    permission_classes = [IsAuthenticated]

    def get(self, request):
        links, link = _resolve_parent_links_and_target(request)
        student = link.student
        parent_profile = link.parent

        req_ay = request.query_params.get('academic_year')
        req_sem = request.query_params.get('semester')
        ctx, available_semesters, selected_sem, current_sem = _resolve_parent_semester_scope(
            student, req_ay=req_ay, req_sem=req_sem
        )
        enrollment = ctx.get('enrollment')
        academic_class = ctx.get('target_ac') or ctx.get('academic_class')

        students_list = []
        for lk in links:
            st = lk.student
            su = getattr(st, 'user', None)
            students_list.append({
                'id': str(st.id),
                'name': (su.get_full_name() or su.username) if su else st.admission_number,
            })

        years = list(
            AcademicYear.objects.filter(is_archived=False)
            .order_by('-is_current', '-start_date')
            .values_list('name', flat=True)
        )

        att_count = AttendanceRecord.objects.filter(enrollment__student=student).count()
        fines_count = StudentFine.objects.filter(enrollment__student=student).count()
        unpaid_total = sum(
            float(f.amount or 0)
            for f in StudentFine.objects.filter(enrollment__student=student, status=StudentFine.PaymentStatus.UNPAID)
        )

        logs_out = []
        for lg in ParentReportDownloadLog.objects.filter(parent=parent_profile, student=student)[:12]:
            sz_kb = round(lg.file_size_bytes / 1024, 1) if lg.file_size_bytes else 0
            logs_out.append({
                'id': str(lg.id),
                'document_name': lg.document_name,
                'downloaded_on_label': timezone.localtime(lg.created_at).strftime('%d %b %Y · %I:%M %p'),
                'size_label': f"{sz_kb} KB" if sz_kb else '—',
                'status': lg.status,
            })

        return Response({
            'students': students_list,
            'available_years': years,
            'available_semesters': available_semesters,
            'selected_semester': selected_sem,
            'current_semester': current_sem,
            'card_meta': {
                'attendance': {'subtitle': f"{att_count} recorded sessions"},
                'internal_marks': {'subtitle': f"Semester {selected_sem} assessments"},
                'semester_results': {'subtitle': f"{len(available_semesters)} reached semesters"},
                'progress_report': {'subtitle': f"Comprehensive Sem 1–{max(available_semesters)}"},
                'timetable': {'subtitle': f"Semester {selected_sem} weekly grid"},
                'fee_statement': {'subtitle': f"{fines_count} fine items · Pending ₹{unpaid_total:,.2f}"},
            },
            'recent_downloads': logs_out,
        }, status=status.HTTP_200_OK)


class ParentReportDownloadView(APIView):
    """GET /api/v1/parent/reports/download/?report_type=&student_id=&academic_year=&semester="""
    permission_classes = [IsAuthenticated]

    def get(self, request):
        _, link = _resolve_parent_links_and_target(request)
        student = link.student
        s_user = getattr(student, 'user', None)
        stu_name = (s_user.get_full_name() or s_user.username) if s_user else student.admission_number

        report_type = str(
            request.query_params.get('report_type')
            or request.query_params.get('type')
            or 'attendance'
        ).strip().lower()
        req_ay = request.query_params.get('academic_year')
        req_sem = request.query_params.get('semester')

        ctx = _resolve_student_year_context(student, requested_ay=req_ay, requested_sem=req_sem)
        enrollment = ctx.get('enrollment')
        academic_class = ctx.get('target_ac') or ctx.get('academic_class')
        current_sem = ctx.get('current_sem') or 1
        selected_sem = int(req_sem) if (req_sem and str(req_sem).isdigit()) else int(current_sem)
        ay_label = (
            academic_class.academic_year.name
            if (academic_class and academic_class.academic_year)
            else (req_ay or 'Current')
        )

        subtitle = f"Student: {stu_name} ({student.admission_number}) | Academic Year: {ay_label} | Semester: {selected_sem}"

        if report_type == 'attendance':
            title = "Attendance Report"
            headers = ['Date', 'Type', 'Subject', 'Status']
            rows = []
            recs = (
                AttendanceRecord.objects.filter(enrollment__student=student)
                .select_related('session__assignment__subject')
                .order_by('-session__session_date')[:60]
            )
            for r in recs:
                dt_s = r.session.session_date.strftime('%d %b %Y') if r.session else '—'
                typ = r.session.get_session_type_display() if r.session else '—'
                subj = (
                    r.session.assignment.subject.name
                    if (r.session and r.session.assignment and r.session.assignment.subject)
                    else 'Class Homeroom'
                )
                rows.append([dt_s, typ, subj, r.status])

        elif report_type == 'internal_marks':
            title = f"Internal Marks Report — Semester {selected_sem}"
            headers = ['Code', 'Subject', 'CCA / Internal', 'Max Marks', 'Status']
            rows = []
            items = _get_enrolled_subjects_for_semester(student, enrollment, academic_class, selected_sem)
            sub_ids = [i['subject'].id for i in items]
            fy_map = {
                fr.assignment.subject_id: fr
                for fr in FYUGPMarkRecord.objects.filter(
                    enrollment=enrollment, assignment__subject_id__in=sub_ids
                ).select_related('assignment__fyugp_mark_config')
            } if enrollment else {}
            MarkModel = get_grading_mark_model()
            for item in items:
                sub = item['subject']
                fr = fy_map.get(sub.id)
                if fr:
                    rr = compute_subject_result_row(sub, getattr(fr.assignment, 'fyugp_mark_config', None), fr, semester_number=selected_sem)
                    rows.append([sub.code, sub.name, str(rr.get('cca_total') or '—'), str(rr.get('cca_max') or '—'), rr.get('grade') or 'Ongoing'])
                else:
                    sm_list = list(MarkModel.objects.filter(enrollment=enrollment, assessment__assignment__subject=sub)) if (MarkModel and enrollment) else []
                    bd = compute_subject_internal_breakdown(subject=sub, student_marks=sm_list, subject_assessments=[], semester_number=selected_sem)
                    rows.append([sub.code, sub.name, str(bd.get('internal_total') or '—'), str(bd.get('internal_max') or '—'), bd.get('grade') or 'Ongoing'])

        elif report_type == 'semester_results':
            title = "Semester Results Summary"
            headers = ['Semester', 'SGPA', 'Total Marks', 'Max Marks', 'Result']
            rows = []
            for hm in HistoricalSemesterMark.objects.filter(student=student).order_by('semester_number'):
                rows.append([
                    f"Semester {hm.semester_number}",
                    f"{hm.sgpa:.2f}" if hm.sgpa is not None else '—',
                    f"{hm.total_marks:g}" if hm.total_marks is not None else '—',
                    f"{hm.max_marks:g}" if hm.max_marks is not None else '—',
                    hm.result_status or 'PUBLISHED',
                ])
            if not rows and enrollment:
                items = _get_enrolled_subjects_for_semester(student, enrollment, academic_class, selected_sem)
                fy_map = {
                    fr.assignment.subject_id: fr
                    for fr in FYUGPMarkRecord.objects.filter(enrollment=enrollment).select_related('assignment__fyugp_mark_config')
                }
                fy_rows = [
                    compute_subject_result_row(i['subject'], getattr(fy_map[i['subject'].id].assignment, 'fyugp_mark_config', None), fy_map[i['subject'].id], semester_number=selected_sem)
                    for i in items if i['subject'].id in fy_map
                ]
                if fy_rows:
                    sm = compute_semester_summary(fy_rows)
                    rows.append([f"Semester {selected_sem}", sm.get('sgpa') or '—', str(sm.get('total_marks') or '—'), str(sm.get('max_marks') or '—'), sm.get('grade') or 'Ongoing'])

        elif report_type == 'timetable':
            title = f"Weekly Timetable — Semester {selected_sem}"
            headers = ['Day', 'Period', 'Time', 'Subject', 'Room']
            rows = []
            if academic_class and academic_class.academic_year_id:
                slots = (
                    TimetableSlot.objects.filter(
                        academic_class=academic_class,
                        period__academic_year=academic_class.academic_year,
                        is_active=True,
                    )
                    .select_related('period', 'teacher_assignment__subject', 'classroom')
                    .order_by('period__day_of_week', 'period__period_number')
                )
                for sl in slots:
                    p = sl.period
                    rows.append([
                        p.day_of_week,
                        f"P{p.period_number}",
                        f"{p.start_time.strftime('%H:%M')}–{p.end_time.strftime('%H:%M')}",
                        sl.teacher_assignment.subject.name if (sl.teacher_assignment and sl.teacher_assignment.subject) else '—',
                        sl.classroom.room_number if sl.classroom else '—',
                    ])

        elif report_type == 'fee_statement':
            title = "Fee & Fine Statement"
            headers = ['Date', 'Category', 'Description', 'Amount (INR)', 'Status']
            rows = []
            for fn in StudentFine.objects.filter(enrollment__student=student).order_by('-date'):
                rows.append([
                    fn.date.strftime('%d %b %Y') if fn.date else '—',
                    fn.fine_type,
                    fn.reason or '—',
                    f"{float(fn.amount or 0):.2f}",
                    fn.status,
                ])

        else:
            report_type = 'progress_report'
            title = "Academic Progress Report"
            headers = ['Semester', 'Status', 'SGPA / Avg', 'Notes']
            rows = []
            for hm in HistoricalSemesterMark.objects.filter(student=student).order_by('semester_number'):
                rows.append([
                    f"Semester {hm.semester_number}",
                    hm.result_status or 'PUBLISHED',
                    f"SGPA {hm.sgpa:.2f}" if hm.sgpa is not None else '—',
                    hm.remarks or '—',
                ])
            att_total = AttendanceRecord.objects.filter(enrollment__student=student).count()
            att_pres = AttendanceRecord.objects.filter(
                enrollment__student=student,
                status__in=[AttendanceRecord.Status.PRESENT, AttendanceRecord.Status.LATE, AttendanceRecord.Status.EXCUSED],
            ).count()
            att_pct = round((att_pres / att_total) * 100, 1) if att_total > 0 else 0.0
            rows.append([f"Semester {selected_sem} Live", 'Active', f"Attendance {att_pct}%", f"{att_pres}/{att_total} sessions"])

        pdf_bytes = _build_pdf_bytes(
            title=title,
            subtitle=subtitle,
            headers=headers,
            rows=rows,
            footer_note=f"Generated on {timezone.localtime(timezone.now()).strftime('%d %b %Y %I:%M %p')} strictly from PostgreSQL records.",
        )

        ParentReportDownloadLog.objects.create(
            parent=link.parent,
            student=student,
            report_type=report_type,
            document_name=title,
            academic_year=ay_label,
            semester_number=selected_sem,
            file_size_bytes=len(pdf_bytes),
            status='Completed',
        )

        safe_fn = f"{report_type}-sem-{selected_sem}.pdf"
        resp = HttpResponse(pdf_bytes, content_type='application/pdf')
        resp['Content-Disposition'] = f'attachment; filename="{safe_fn}"'
        return resp


# ==============================================================================
# 5. PARENT OWN PROFILE & PASSWORD CHANGE
# ==============================================================================

class ParentOwnProfileView(APIView):
    """GET & PATCH /api/v1/parent/profile/ for the logged-in Parent account."""
    permission_classes = [IsAuthenticated]

    def _serialize(self, user, parent_profile, links):
        primary = links[0] if links else None
        children_out = []
        for lk in links:
            st = lk.student
            su = getattr(st, 'user', None)
            ctx = _resolve_student_year_context(st)
            ac = ctx.get('academic_class')
            c_code = ac.course.code if (ac and ac.course) else (st.course.code if st.course else '')
            sem = ctx.get('current_sem') or 1
            children_out.append({
                'id': str(st.id),
                'name': (su.get_full_name() or su.username) if su else st.admission_number,
                'class_label': f"{c_code} · Sem {sem}".strip(' ·'),
                'register_number': st.register_number or st.admission_number or '',
            })

        return {
            'full_name': user.get_full_name() or user.username,
            'username': user.username,
            'relationship': primary.get_relationship_type_display() if primary else 'Guardian',
            'email': user.email or '',
            'phone': getattr(user, 'phone_number', '') or '',
            'address': parent_profile.address if parent_profile else '',
            'member_since_label': f"Joined {timezone.localtime(user.date_joined).strftime('%b %Y')}" if user.date_joined else '',
            'last_sign_in_label': (
                f"Last sign-in: {timezone.localtime(user.last_login).strftime('%d %b %Y · %I:%M %p')}"
                if user.last_login
                else 'Active session'
            ),
            'password_updated_label': (
                f"Last updated {timezone.localtime(parent_profile.password_updated_at).strftime('%d %b %Y')}"
                if (parent_profile and parent_profile.password_updated_at)
                else ''
            ),
            'email_notifications': bool(parent_profile.email_notifications) if parent_profile else True,
            'attendance_alerts': bool(parent_profile.attendance_alerts) if parent_profile else True,
            'event_reminders': bool(parent_profile.event_reminders) if parent_profile else True,
            'linked_children': children_out,
        }

    def get(self, request):
        links, link = _resolve_parent_links_and_target(request)
        return Response(self._serialize(request.user, link.parent, links), status=status.HTTP_200_OK)

    def patch(self, request):
        links, link = _resolve_parent_links_and_target(request)
        user = request.user
        parent_profile = link.parent
        data = request.data if isinstance(request.data, dict) else {}

        full_name = _sanitize_text(data.get('full_name', ''), max_len=150)
        email = _sanitize_text(data.get('email', ''), max_len=150).lower()
        phone = _sanitize_text(data.get('phone', ''), max_len=15)
        address = _sanitize_text(data.get('address', ''), max_len=500)
        relationship = _sanitize_text(data.get('relationship', ''), max_len=30).upper()

        if email and email != user.email:
            if CustomUser.objects.filter(email__iexact=email).exclude(id=user.id).exists():
                return Response({'detail': 'This email address is already linked to another account.'}, status=status.HTTP_400_BAD_REQUEST)
            user.email = email

        if full_name:
            parts = full_name.split()
            user.first_name = parts[0][:150]
            user.last_name = ' '.join(parts[1:])[:150] if len(parts) > 1 else ''

        if 'phone' in data:
            user.phone_number = phone
        user.save()

        if 'address' in data:
            parent_profile.address = address
        if 'email_notifications' in data:
            parent_profile.email_notifications = bool(data.get('email_notifications'))
        if 'attendance_alerts' in data:
            parent_profile.attendance_alerts = bool(data.get('attendance_alerts'))
        if 'event_reminders' in data:
            parent_profile.event_reminders = bool(data.get('event_reminders'))
        parent_profile.save()

        if relationship in ('FATHER', 'MOTHER', 'GUARDIAN'):
            ParentStudentLink.objects.filter(parent=parent_profile).update(relationship_type=relationship)

        return Response(self._serialize(user, parent_profile, links), status=status.HTTP_200_OK)


class ParentChangePasswordView(APIView):
    """POST /api/v1/parent/change-password/ strictly for authenticated Parent accounts."""
    permission_classes = [IsAuthenticated]

    def post(self, request):
        _, link = _resolve_parent_links_and_target(request)
        user = request.user
        current_pw = str(request.data.get('current_password') or request.data.get('old_password') or '')
        new_pw = str(request.data.get('new_password') or '')
        confirm_pw = request.data.get('confirm_password')

        if not current_pw or not new_pw:
            return Response({'detail': 'Current password and new password are required.'}, status=status.HTTP_400_BAD_REQUEST)
        if confirm_pw is not None and new_pw != str(confirm_pw):
            return Response({'detail': 'New password and confirm password do not match.'}, status=status.HTTP_400_BAD_REQUEST)
        if not user.check_password(current_pw):
            return Response({'detail': 'Current password is incorrect.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            validate_password(new_pw, user=user)
        except DjangoValidationError as exc:
            msg = exc.messages[0] if exc.messages else 'Password does not meet security requirements.'
            return Response({'detail': msg}, status=status.HTTP_400_BAD_REQUEST)

        user.set_password(new_pw)
        user.save()
        link.parent.password_updated_at = timezone.now()
        link.parent.save(update_fields=['password_updated_at'])
        return Response({'detail': 'Password updated successfully.'}, status=status.HTTP_200_OK)


# ==============================================================================
# 6. LIVE PARENT <-> FACULTY / HOD MESSAGING & ATTACHMENT ACCESS
# ==============================================================================

class ParentCommTeachersView(APIView):
    """
    GET /api/v1/parent/communication/teachers/?student_id=&academic_year=&semester=
    Lists Class Teacher, Subject Teachers, and HOD assigned to the linked child,
    paired with PostgreSQL conversation previews and unread counts.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        _, link = _resolve_parent_links_and_target(request)
        student = link.student
        parent_profile = link.parent

        req_ay = request.query_params.get('academic_year')
        req_sem = request.query_params.get('semester')
        ctx, available_semesters, selected_sem, current_sem = _resolve_parent_semester_scope(
            student, req_ay=req_ay, req_sem=req_sem
        )
        academic_class = ctx.get('target_ac') or ctx.get('academic_class')

        faculty_entries = _get_authorized_faculty_for_student(
            student, academic_class, sem_num=selected_sem, academic_year=req_ay
        )
        conv_by_fid = {
            str(c.faculty_user_id): c
            for c in ParentFacultyConversation.objects.filter(
                parent=parent_profile,
                student=student,
            ).prefetch_related('messages')
        }

        teachers_out = []
        for f in faculty_entries:
            conv = conv_by_fid.get(f['id'])
            msgs = list(conv.messages.all()) if conv else []
            last_msg = msgs[-1] if msgs else None
            unread_cnt = sum(
                1 for m in msgs
                if m.sender_type == ParentFacultyMessage.SenderType.FACULTY and not m.is_read_by_parent
            )
            teachers_out.append({
                'id': f['id'],
                'name': f['name'],
                'role_label': f['role_label'],
                'faculty_role': f['role_code'],
                'subject_name': f['subject_name'],
                'email': f['email'],
                'office_hours': 'Mon–Fri · Academic Working Hours',
                'response_sla': 'Replies during college hours',
                'has_conversation': bool(conv and msgs),
                'conversation_id': str(conv.id) if conv else None,
                'last_message_preview': (last_msg.body or last_msg.attachment_name) if last_msg else '',
                'last_message_time': (
                    timezone.localtime(last_msg.created_at).strftime('%d %b %I:%M %p')
                    if last_msg else ''
                ),
                'unread_count': unread_cnt,
            })

        return Response({
            'teachers': teachers_out,
            'available_semesters': available_semesters,
            'selected_semester': selected_sem,
            'current_semester': current_sem,
        }, status=status.HTTP_200_OK)


class ParentCommMessagesView(APIView):
    """
    GET  /api/v1/parent/communication/messages/<uuid:teacher_id>/?student_id=&semester=
    POST /api/v1/parent/communication/messages/
    Strictly verifies both parent->student link and faculty->student assignment before
    exposing or persisting messages.
    """
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get(self, request, teacher_id=None):
        _, link = _resolve_parent_links_and_target(request)
        student = link.student
        parent_profile = link.parent

        fid = str(teacher_id or request.query_params.get('teacher_id') or '').strip()
        if not fid:
            raise ValidationError({'teacher_id': ['Teacher identifier is required.']})

        req_ay = request.query_params.get('academic_year')
        req_sem = request.query_params.get('semester')
        ctx, _, selected_sem, _ = _resolve_parent_semester_scope(
            student, req_ay=req_ay, req_sem=req_sem
        )
        academic_class = ctx.get('target_ac') or ctx.get('academic_class')
        auth_faculty = _get_authorized_faculty_for_student(
            student, academic_class, sem_num=selected_sem, academic_year=req_ay
        )
        matched_faculty = next((f for f in auth_faculty if f['id'] == fid), None)

        conv = ParentFacultyConversation.objects.filter(
            parent=parent_profile,
            student=student,
            faculty_user_id=fid,
        ).first()

        if not matched_faculty and not conv:
            raise PermissionDenied("You are not authorized to view conversations with this faculty member.")

        if not conv:
            return Response({'messages': [], 'conversation_id': None}, status=status.HTTP_200_OK)

        # Mark incoming faculty replies as read by parent
        conv.messages.filter(
            sender_type=ParentFacultyMessage.SenderType.FACULTY,
            is_read_by_parent=False,
        ).update(is_read_by_parent=True)

        msgs = [
            _serialize_message(m, for_portal='PARENT')
            for m in conv.messages.select_related('sender_user').order_by('created_at', 'id')
        ]
        return Response({
            'conversation_id': str(conv.id),
            'messages': msgs,
        }, status=status.HTTP_200_OK)

    def post(self, request):
        _, link = _resolve_parent_links_and_target(request)
        student = link.student
        parent_profile = link.parent

        fid = str(request.data.get('teacher_id') or '').strip()
        if not fid:
            raise ValidationError({'teacher_id': ['Recipient faculty is required.']})

        raw_msg = request.data.get('message') or request.data.get('body') or ''
        body_text = _sanitize_text(raw_msg, max_len=2000)
        file_obj = request.FILES.get('attachment')
        att_name = _validate_attachment(file_obj)

        if not body_text and not file_obj:
            raise ValidationError({'message': ['Please enter a message or attach a file.']})

        req_ay = request.data.get('academic_year') or request.query_params.get('academic_year')
        req_sem = request.data.get('semester')
        ctx, _, sem_val, _ = _resolve_parent_semester_scope(
            student, req_ay=req_ay, req_sem=req_sem
        )
        academic_class = ctx.get('target_ac') or ctx.get('academic_class')
        auth_faculty = _get_authorized_faculty_for_student(
            student, academic_class, sem_num=sem_val, academic_year=req_ay
        )
        matched_faculty = next((f for f in auth_faculty if f['id'] == fid), None)
        if not matched_faculty:
            raise PermissionDenied("Selected faculty member is not assigned to this student.")

        conv, created = ParentFacultyConversation.objects.get_or_create(
            parent=parent_profile,
            student=student,
            faculty_user=matched_faculty['user'],
            defaults={
                'faculty_role': matched_faculty['role_code'],
                'subject': matched_faculty.get('subject'),
                'semester_number': sem_val or ctx.get('current_sem') or 1,
                'last_message_at': timezone.now(),
            },
        )
        msg = ParentFacultyMessage.objects.create(
            conversation=conv,
            sender_user=request.user,
            sender_type=ParentFacultyMessage.SenderType.PARENT,
            body=body_text,
            attachment=file_obj if file_obj else None,
            attachment_name=att_name or '',
            is_read_by_parent=True,
            is_read_by_faculty=False,
        )
        conv.last_message_at = msg.created_at
        conv.save(update_fields=['last_message_at', 'updated_at'])

        return Response({
            'conversation_id': str(conv.id),
            'message_item': _serialize_message(msg, for_portal='PARENT'),
        }, status=status.HTTP_201_CREATED)


def _is_faculty_authorized_for_student(user, student, semester_number=None):
    """Checks whether an authenticated TEACHER / HOD / ADMIN / PRINCIPAL is assigned to `student`."""
    role = getattr(user, 'role', '')
    if role == CustomUser.Role.ADMIN or user.is_superuser:
        return True
    if role not in (CustomUser.Role.TEACHER, CustomUser.Role.HOD):
        return False

    ctx = _resolve_student_year_context(student, requested_sem=semester_number)
    ac = ctx.get('target_ac') or ctx.get('academic_class')
    auth_faculty = _get_authorized_faculty_for_student(student, ac, sem_num=semester_number or ctx.get('current_sem'))
    return any(f['id'] == str(user.id) for f in auth_faculty)


class FacultyParentConversationsView(APIView):
    """
    GET /api/v1/parent/faculty/conversations/
    Lists real parent-faculty conversations strictly for the authenticated Class Teacher,
    Subject Teacher, or HOD (plus authorized parent contacts they teach/advise).
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        role = getattr(user, 'role', '')
        if role not in (CustomUser.Role.TEACHER, CustomUser.Role.HOD, CustomUser.Role.ADMIN) and not user.is_superuser:
            raise PermissionDenied("Access restricted to authorized Faculty, HOD, and Admin accounts.")

        convs_qs = (
            ParentFacultyConversation.objects.filter(faculty_user=user)
            .select_related('parent__user', 'student__user', 'student__department', 'subject')
            .prefetch_related('messages')
            .order_by('-last_message_at', '-updated_at')
        )

        items = []
        unread_total = 0
        for conv in convs_qs:
            msgs = list(conv.messages.all())
            last_m = msgs[-1] if msgs else None
            unread_cnt = sum(
                1 for m in msgs
                if m.sender_type == ParentFacultyMessage.SenderType.PARENT and not m.is_read_by_faculty
            )
            unread_total += unread_cnt
            p_user = conv.parent.user
            s_user = getattr(conv.student, 'user', None)
            items.append({
                'id': str(conv.id),
                'student_id': str(conv.student_id),
                'student_name': (s_user.get_full_name() or s_user.username) if s_user else conv.student.admission_number,
                'admission_number': conv.student.admission_number,
                'department_name': conv.student.department.name if conv.student.department else '',
                'parent_name': p_user.get_full_name() or p_user.username,
                'parent_email': p_user.email or '',
                'parent_phone': getattr(p_user, 'phone_number', '') or '',
                'faculty_role': conv.faculty_role,
                'subject_name': conv.subject.name if conv.subject else '',
                'semester_number': conv.semester_number,
                'last_message_preview': (last_m.body or last_m.attachment_name) if last_m else '',
                'last_message_time': timezone.localtime(last_m.created_at).strftime('%d %b %I:%M %p') if last_m else '',
                'unread_count': unread_cnt,
            })

        return Response({
            'conversations': items,
            'unread_total': unread_total,
        }, status=status.HTTP_200_OK)


class FacultyParentMessagesView(APIView):
    """
    GET  /api/v1/parent/faculty/conversations/<uuid:conversation_id>/messages/
    POST /api/v1/parent/faculty/conversations/<uuid:conversation_id>/messages/
    Allows the target Class Teacher, Subject Teacher, or HOD to view and reply in thread.
    """
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def _get_authorized_conv(self, request, conversation_id):
        user = request.user
        role = getattr(user, 'role', '')
        if role not in (CustomUser.Role.TEACHER, CustomUser.Role.HOD, CustomUser.Role.ADMIN) and not user.is_superuser:
            raise PermissionDenied("Access restricted to authorized Faculty, HOD, and Admin accounts.")

        conv = ParentFacultyConversation.objects.select_related('parent__user', 'student__user').filter(id=conversation_id).first()
        if not conv:
            raise PermissionDenied("You are not authorized to access this conversation.")

        if role != CustomUser.Role.ADMIN and not user.is_superuser:
            if conv.faculty_user_id != user.id or not _is_faculty_authorized_for_student(
                user, conv.student, semester_number=conv.semester_number
            ):
                raise PermissionDenied("You are not authorized to access or reply to this student conversation.")
        return conv

    def get(self, request, conversation_id):
        conv = self._get_authorized_conv(request, conversation_id)
        if conv.faculty_user_id == request.user.id:
            conv.messages.filter(
                sender_type=ParentFacultyMessage.SenderType.PARENT,
                is_read_by_faculty=False,
            ).update(is_read_by_faculty=True)

        msgs = [
            _serialize_message(m, for_portal='FACULTY')
            for m in conv.messages.select_related('sender_user').order_by('created_at', 'id')
        ]
        return Response({
            'conversation_id': str(conv.id),
            'messages': msgs,
        }, status=status.HTTP_200_OK)

    def post(self, request, conversation_id):
        conv = self._get_authorized_conv(request, conversation_id)
        body_text = _sanitize_text(request.data.get('message') or request.data.get('body') or '', max_len=2000)
        file_obj = request.FILES.get('attachment')
        att_name = _validate_attachment(file_obj)

        if not body_text and not file_obj:
            raise ValidationError({'message': ['Reply text or attachment is required.']})

        msg = ParentFacultyMessage.objects.create(
            conversation=conv,
            sender_user=request.user,
            sender_type=ParentFacultyMessage.SenderType.FACULTY,
            body=body_text,
            attachment=file_obj if file_obj else None,
            attachment_name=att_name or '',
            is_read_by_parent=False,
            is_read_by_faculty=True,
        )
        conv.last_message_at = msg.created_at
        conv.save(update_fields=['last_message_at', 'updated_at'])

        return Response({
            'conversation_id': str(conv.id),
            'message_item': _serialize_message(msg, for_portal='FACULTY'),
        }, status=status.HTTP_201_CREATED)


class ParentMessageAttachmentView(APIView):
    """
    GET /api/v1/parent/communication/attachment/<uuid:message_id>/
    Enforces strict conversation ownership before serving any uploaded attachment.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, message_id):
        msg = (
            ParentFacultyMessage.objects.select_related('conversation__parent__user', 'conversation__student')
            .filter(id=message_id)
            .first()
        )
        if not msg or not msg.attachment:
            raise NotFound("Attachment not found.")

        conv = msg.conversation
        user = request.user
        is_owner_parent = (
            getattr(user, 'role', '') == CustomUser.Role.PARENT
            and conv.parent.user_id == user.id
            and ParentStudentLink.objects.filter(parent=conv.parent, student=conv.student).exists()
        )
        is_owner_faculty = (
            conv.faculty_user_id == user.id
            and _is_faculty_authorized_for_student(user, conv.student, semester_number=conv.semester_number)
        )
        is_admin = getattr(user, 'role', '') == CustomUser.Role.ADMIN or user.is_superuser

        if not (is_owner_parent or is_owner_faculty or is_admin):
            raise PermissionDenied("You are not authorized to access this attachment.")

        return FileResponse(msg.attachment.open('rb'), as_attachment=True, filename=msg.attachment_name or 'attachment')
