"""
Parent Portal APIs backed strictly by PostgreSQL records.

Enforces strict role (PARENT) and object-level ownership via ParentStudentLink
on every endpoint so a parent can never access records of unlinked students.
"""
import calendar
import math
from datetime import date as dt_date, timedelta

from django.db.models import Q
from django.utils import timezone

from rest_framework import status
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied, ValidationError, NotFound

from accounts.models import CustomUser
from academics.models import AcademicClass, AcademicYear, Course, CourseBasketItem
from attendance.models import AttendanceRecord, AttendanceSession
from common.utils import get_admin_enabled_semesters_for_class
from faculty.models import (
    ApprovalStatusChoices,
    ClassTeacherAssignment,
    FacultyLeaveRequest,
    TeacherAssignment,
)
from grading.fyugp import compute_semester_summary, compute_subject_result_row
from grading.internals import compute_subject_internal_breakdown
from grading.models import Assessment, FYUGPMarkRecord
from notifications.models import Notification
from timetable.models import PeriodDefinition, TimetableSlot

from ..models import (
    HistoricalSemesterMark,
    ParentProfile,
    ParentStudentLink,
    StudentAcademicEnrollment,
    StudentLeaveRequest,
    StudentMaster,
    StudentSubjectEnrollment,
)
from .student_portal import _resolve_student_batch_context
from .utils import get_grading_mark_model


DAY_CODES = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']


def _resolve_parent_links_and_target(request):
    """
    Strictly verifies request.user has role PARENT and resolves all linked students.
    If student_id is supplied (query or body) and does not belong to this parent,
    always raises 403 PermissionDenied (IDOR protection).
    """
    user = request.user
    if not user or not user.is_authenticated or getattr(user, 'role', None) != CustomUser.Role.PARENT:
        raise PermissionDenied("Access restricted to authenticated Parent accounts.")

    links = list(
        ParentStudentLink.objects.filter(parent__user=user)
        .select_related(
            'parent__user',
            'student__user',
            'student__department',
            'student__course',
        )
        .order_by('-is_primary_contact', 'id')
    )
    if not links:
        raise PermissionDenied("No linked student records found for this parent account.")

    req_student_id = str(
        request.query_params.get('student_id')
        or (request.data.get('student_id') if isinstance(getattr(request, 'data', None), dict) else '')
        or ''
    ).strip()

    if req_student_id:
        matched_link = next((lk for lk in links if str(lk.student_id) == req_student_id), None)
        if not matched_link:
            raise PermissionDenied("You are not authorized to access records for this student.")
        return links, matched_link

    return links, links[0]


def _resolve_student_year_context(student, requested_ay=None, requested_sem=None):
    """
    Resolves student batch context, honoring an optional academic_year name filter
    while preserving the target AcademicClass mapped to requested_sem (e.g. Sem 6 -> Year 3).
    """
    ctx = _resolve_student_batch_context(student, requested_sem=requested_sem, role_key='PARENT')
    if requested_ay:
        matching_enrs = list(
            StudentAcademicEnrollment.objects.filter(
                student=student,
                academic_class__academic_year__name=str(requested_ay).strip(),
            )
            .select_related(
                'academic_class__academic_year',
                'academic_class__course__department',
                'academic_class__class_teacher__user',
            )
            .order_by('-academic_class__year_number', '-created_at')
        )
        if matching_enrs:
            ctx = dict(ctx)
            matching_enr = matching_enrs[0]
            base_ac = matching_enr.academic_class
            sem_class_map = dict(ctx.get('sem_class_map') or {})
            if base_ac and base_ac.course_id and base_ac.academic_year_id:
                batch_classes = list(
                    AcademicClass.objects.filter(
                        course_id=base_ac.course_id,
                        academic_year_id=base_ac.academic_year_id,
                        is_active=True,
                        academic_year__is_archived=False,
                    )
                    .select_related('academic_year', 'course__department', 'class_teacher__user')
                    .order_by('year_number', 'id')
                )
                sems_set = set()
                sem_class_map = {}
                for cls in batch_classes:
                    for s in get_admin_enabled_semesters_for_class(cls, role_key='PARENT'):
                        s_int = int(s)
                        sems_set.add(s_int)
                        sem_class_map[s_int] = cls
                enabled = sorted(sems_set)
                ctx['student_enabled_sems'] = enabled
                ctx['sem_class_map'] = sem_class_map
                if not requested_sem and enabled:
                    ctx['current_sem'] = (
                        int(base_ac.active_semester)
                        if (base_ac.active_semester in enabled)
                        else max(enabled)
                    )
            if requested_sem and str(requested_sem).isdigit() and 1 <= int(requested_sem) <= 8:
                ctx['current_sem'] = int(requested_sem)

            cur_sem_val = int(ctx.get('current_sem') or 1)
            target_yr = (cur_sem_val - 1) // 2 + 1
            yr_enr = next(
                (e for e in matching_enrs if e.academic_class and e.academic_class.year_number == target_yr),
                matching_enr,
            )
            ctx['enrollment'] = yr_enr
            ctx['academic_class'] = yr_enr.academic_class
            ctx['target_ac'] = sem_class_map.get(cur_sem_val) or yr_enr.academic_class
    return ctx


def _resolve_class_teacher_details(academic_class):
    if not academic_class:
        return {"name": "", "email": "", "phone": "", "department_name": ""}

    ct_user = None
    ct_dept_name = ""
    if academic_class.class_teacher and academic_class.class_teacher.user:
        ct_user = academic_class.class_teacher.user
        if academic_class.class_teacher.department:
            ct_dept_name = academic_class.class_teacher.department.name
    else:
        cta = (
            ClassTeacherAssignment.objects.filter(academic_class=academic_class)
            .select_related('faculty__teacher_profile__department')
            .first()
        )
        if cta and cta.faculty:
            ct_user = cta.faculty
            tp = getattr(ct_user, 'teacher_profile', None)
            if tp and tp.department:
                ct_dept_name = tp.department.name

    if not ct_dept_name and getattr(academic_class, 'course', None) and academic_class.course.department:
        ct_dept_name = academic_class.course.department.name

    if not ct_user:
        return {"name": "", "email": "", "phone": "", "department_name": ct_dept_name}

    return {
        "name": ct_user.get_full_name() or ct_user.username,
        "email": ct_user.email or "",
        "phone": getattr(ct_user, 'phone_number', '') or getattr(ct_user, 'phone', '') or "",
        "department_name": ct_dept_name,
    }


def _get_student_scoped_notifications(parent_user, student, academic_class, limit=10):
    """Returns published notifications targeted to this parent/student/class/department/college."""
    s_user = getattr(student, 'user', None)
    dept_id = (
        student.department_id
        or (academic_class.course.department_id if academic_class and academic_class.course else None)
    )
    ac_id = academic_class.id if academic_class else None

    audience_q = Q(recipient=parent_user)
    if s_user:
        audience_q |= Q(recipient=s_user)
    audience_q |= Q(target_audience__in=['COLLEGE_ALL', 'PARENTS_ALL', 'STUDENTS_ALL'])
    if dept_id:
        audience_q |= Q(target_audience__in=['DEPARTMENT_ALL', 'DEPT_STUDENTS', 'FACULTY_AND_STUDENTS'], department_id=dept_id)
    if ac_id:
        audience_q |= Q(target_audience='ENTIRE_CLASS', academic_class_id=ac_id)

    qs = (
        Notification.objects.filter(status='PUBLISHED')
        .filter(audience_q)
        .select_related('sender')
        .order_by('-is_pinned', '-created_at')
    )
    return list(qs[:limit])


def _get_enrolled_subjects_for_semester(student, enrollment, academic_class, semester_num):
    """Returns distinct registered subjects for the student and semester (with PG MBA Core/Major/Minor support)."""
    enr_ids = list(
        StudentAcademicEnrollment.objects.filter(student=student).values_list('id', flat=True)
    )

    from academics.models import MbaSchemeConfig, MbaStudentEnrollment, is_mba_pg_department

    stu_dept = getattr(student, 'department', None)
    if stu_dept and is_mba_pg_department(stu_dept) and semester_num is not None:
        ay_id = academic_class.academic_year_id if academic_class else None
        scheme_qs = (
            MbaSchemeConfig.objects.filter(
                department=stu_dept,
                semester=int(semester_num),
                is_active=True,
            )
            .prefetch_related(
                'core_subjects',
                'tracks__major_pool_subjects',
                'tracks__minor_pool_subjects',
            )
            .order_by('-id')
        )
        if ay_id:
            scheme_qs = scheme_qs.filter(academic_year_id=ay_id)
        scheme = scheme_qs.first()
        if scheme:
            cbi_by_sub_id = {}
            if academic_class:
                for cbi in CourseBasketItem.objects.filter(
                    course_basket__academic_class=academic_class,
                    course_basket__semester_number=int(semester_num),
                ).select_related('subject', 'course_basket'):
                    cbi_by_sub_id[cbi.subject_id] = cbi

            seen_sub_ids = set()
            mba_items = []

            def _append_mba(sub, paper_type, label):
                if not sub or not getattr(sub, 'is_active', True) or sub.id in seen_sub_ids:
                    return
                seen_sub_ids.add(sub.id)
                mba_items.append({
                    "subject": sub,
                    "basket_item": cbi_by_sub_id.get(sub.id),
                    "paper_type": paper_type,
                    "mba_label": label,
                })

            for sub in scheme.core_subjects.all():
                _append_mba(sub, "CORE", "Common Core")

            if not scheme.is_common_flow:
                mba_enr = (
                    MbaStudentEnrollment.objects.filter(student=student, scheme=scheme)
                    .exclude(status=MbaStudentEnrollment.Status.WITHDRAWN)
                    .select_related('major_track')
                    .prefetch_related('major_track__major_pool_subjects', 'selected_minor_subjects')
                    .first()
                )
                if mba_enr and mba_enr.major_track:
                    maj_track = mba_enr.major_track
                    for sub in maj_track.major_pool_subjects.all():
                        _append_mba(sub, "MAJOR", f"{maj_track.name} Major")

                    tracks_by_minor = {}
                    for tr in scheme.tracks.all():
                        if tr.is_active:
                            for m_sub in tr.minor_pool_subjects.all():
                                tracks_by_minor.setdefault(m_sub.id, []).append(tr)

                    for sub in mba_enr.selected_minor_subjects.all():
                        cand_tracks = tracks_by_minor.get(sub.id, [])
                        src_tr = next(
                            (t for t in cand_tracks if t.id != maj_track.id),
                            cand_tracks[0] if cand_tracks else None,
                        )
                        min_lbl = f"{src_tr.name} Minor" if src_tr else "Minor Elective"
                        _append_mba(sub, "MINOR", min_lbl)

            if mba_items:
                return mba_items

    if not enr_ids:
        return []

    regs = (
        StudentSubjectEnrollment.objects.filter(
            student_academic_enrollment_id__in=enr_ids,
            status__in=['REGISTERED', 'ENROLLED', 'APPROVED'],
        )
        .select_related('course_basket_item__subject', 'course_basket_item__course_basket')
        .order_by('id')
    )

    seen_sub_ids = set()
    items = []
    for r in regs:
        cbi = r.course_basket_item
        sub = cbi.subject if cbi else getattr(r, 'subject', None)
        if not sub:
            continue
        reg_sem = (
            cbi.course_basket.semester_number
            if (cbi and cbi.course_basket_id)
            else getattr(sub, 'semester_number', None)
        )
        if semester_num is not None and reg_sem is not None and int(reg_sem) != int(semester_num):
            continue
        if sub.id in seen_sub_ids:
            continue
        seen_sub_ids.add(sub.id)
        items.append({
            "subject": sub,
            "basket_item": cbi,
            "paper_type": cbi.paper_type if cbi else "CORE",
        })
    return items


def _resolve_student_timetable_slots(student, enrollment, academic_class, semester_num, enrolled_items=None):
    """
    Resolves active approved TimetableSlot records and PeriodDefinition metadata for a
    student and semester, supporting direct class slots, cross-AY period definitions,
    shared/language slots, and student-registered electives without omitting HOD slots.
    """
    if enrolled_items is None:
        enrolled_items = _get_enrolled_subjects_for_semester(student, enrollment, academic_class, semester_num)

    enrolled_sub_ids = {item['subject'].id for item in enrolled_items if item.get('subject')}
    enrolled_cbi_ids = {item['basket_item'].id for item in enrolled_items if item.get('basket_item')}

    target_ac = academic_class
    target_yr = (
        max(1, min(4, (int(semester_num) - 1) // 2 + 1))
        if (semester_num and str(semester_num).isdigit())
        else None
    )

    if not target_ac:
        course_obj = getattr(student, 'course', None)
        if not course_obj and getattr(student, 'department_id', None):
            course_obj = Course.objects.filter(department_id=student.department_id, is_active=True).order_by('id').first()
        if course_obj:
            cls_qs = AcademicClass.objects.filter(
                course=course_obj,
                is_active=True,
                academic_year__is_archived=False,
            ).select_related('academic_year', 'course__department')
            if target_yr:
                target_ac = cls_qs.filter(year_number=target_yr).order_by('-academic_year__is_current', '-academic_year__start_date', 'id').first()
            if not target_ac:
                target_ac = cls_qs.order_by('-academic_year__is_current', '-academic_year__start_date', 'id').first()
    elif target_yr and target_ac.year_number != target_yr and target_ac.course_id and target_ac.academic_year_id:
        sem_ac = (
            AcademicClass.objects.filter(
                course_id=target_ac.course_id,
                academic_year_id=target_ac.academic_year_id,
                year_number=target_yr,
                is_active=True,
            )
            .select_related('academic_year', 'course__department')
            .first()
        )
        if sem_ac:
            target_ac = sem_ac

    if not target_ac:
        return None, [], {}

    slot_filter = Q(academic_class=target_ac) | Q(teacher_assignment__academic_class=target_ac)
    if enrolled_cbi_ids:
        slot_filter |= Q(course_basket_item_id__in=enrolled_cbi_ids) | Q(
            teacher_assignment__course_basket_item_id__in=enrolled_cbi_ids
        )
    if enrolled_sub_ids and target_ac.academic_year_id:
        slot_filter |= Q(
            teacher_assignment__subject_id__in=enrolled_sub_ids,
            academic_class__academic_year_id=target_ac.academic_year_id,
        )

    class_dept_id = getattr(target_ac.course, 'department_id', None) if getattr(target_ac, 'course', None) else None
    if class_dept_id and target_ac.academic_year_id:
        slot_filter |= Q(
            teacher_assignment__is_active=True,
            teacher_assignment__target_department_id=class_dept_id,
            teacher_assignment__academic_class__academic_year_id=target_ac.academic_year_id,
            teacher_assignment__academic_class__year_number=target_ac.year_number,
        )
        slot_filter |= Q(
            teacher_assignment__is_active=True,
            teacher_assignment__target_department__isnull=True,
            teacher_assignment__is_sharing=True,
            teacher_assignment__course_basket_item__is_common_subject=True,
            teacher_assignment__academic_class__academic_year_id=target_ac.academic_year_id,
            teacher_assignment__academic_class__year_number=target_ac.year_number,
        )

    slots_qs = (
        TimetableSlot.objects.filter(
            slot_filter,
            is_active=True,
            period__isnull=False,
            period__is_break=False,
        )
        .filter(
            Q(teacher_assignment__approval_status__in=['APPROVED', 'ACTIVE'])
            | Q(teacher_assignment__approval_status__isnull=True)
            | Q(teacher_assignment__approval_status='')
            | Q(teacher_assignment__isnull=True)
        )
    )

    if semester_num is not None and str(semester_num).isdigit():
        sem_int = int(semester_num)
        sem_filter = (
            Q(course_basket_item__course_basket__semester_number=sem_int)
            | Q(teacher_assignment__course_basket_item__course_basket__semester_number=sem_int)
            | Q(teacher_assignment__subject__semester_number=sem_int)
            | Q(
                course_basket_item__isnull=True,
                teacher_assignment__course_basket_item__isnull=True,
                teacher_assignment__subject__semester_number__isnull=True,
            )
        )
        if sem_int in (1, 2) and getattr(target_ac, 'year_number', None) == 1:
            sem_filter |= (
                Q(academic_class__year_number=1)
                & (
                    Q(course_category__in=['LANGUAGE', 'SECOND LANGUAGE', 'SECOND_LANG'])
                    | Q(course_basket_item__paper_type__in=['LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE'])
                    | Q(teacher_assignment__course_basket_item__paper_type__in=['LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE'])
                )
            )
        if enrolled_sub_ids:
            sem_filter |= Q(teacher_assignment__subject_id__in=enrolled_sub_ids)
        slots_qs = slots_qs.filter(sem_filter)

    slots_qs = slots_qs.select_related(
        'period',
        'classroom',
        'teacher_assignment__subject',
        'teacher_assignment__teacher__user',
        'teacher_assignment__course_basket_item__course_basket',
        'substitute_teacher__user',
        'course_basket_item__course_basket',
    ).distinct()

    # Keep highest-priority slot per (period_number, day_of_week)
    best_by_key = {}
    target_course_id = getattr(target_ac, 'course_id', None)
    sem_int_cmp = int(semester_num) if (semester_num is not None and str(semester_num).isdigit()) else None
    for sl in slots_qs:
        ta = sl.teacher_assignment
        sub_obj = ta.subject if ta else None
        sl_cbi = sl.course_basket_item or (ta.course_basket_item if ta else None)
        sl_pt_up = str(getattr(sl, 'course_category', '') or getattr(sl_cbi, 'paper_type', '') or '').upper()
        is_second_lang_slot = sl_pt_up in ('LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE')
        ta_tgt_dept_id = getattr(ta, 'target_department_id', None) if ta else None
        ta_tgt_course_id = getattr(ta, 'target_course_id', None) if ta else None
        if sl.academic_class_id != target_ac.id or not is_second_lang_slot:
            if ta_tgt_dept_id and class_dept_id and ta_tgt_dept_id != class_dept_id:
                continue
            if ta_tgt_course_id and target_course_id and ta_tgt_course_id != target_course_id:
                continue
        if (
            sl.slot_type == TimetableSlot.SlotType.BASKET_ELECTIVE
            and enrolled_sub_ids
            and sub_obj
            and sub_obj.id not in enrolled_sub_ids
        ):
            continue

        d_code = str(sl.period.day_of_week or '').strip().upper()[:3]
        p_num = sl.period.period_number
        sl_sem = (
            (sl.course_basket_item.course_basket.semester_number if sl.course_basket_item and sl.course_basket_item.course_basket_id else None)
            or (ta.course_basket_item.course_basket.semester_number if ta and ta.course_basket_item and ta.course_basket_item.course_basket_id else None)
            or (getattr(sub_obj, 'semester_number', None) if sub_obj else None)
        )
        is_registered = bool(
            (sub_obj and sub_obj.id in enrolled_sub_ids)
            or (sl.course_basket_item_id and sl.course_basket_item_id in enrolled_cbi_ids)
        )
        rank = (
            1 if (sem_int_cmp is not None and sl_sem == sem_int_cmp) else 0,
            1 if is_registered else 0,
            1 if sl.academic_class_id == target_ac.id else 0,
            1 if sl.period.academic_year_id == target_ac.academic_year_id else 0,
            sl.id,
        )
        key = (p_num, d_code)
        prev = best_by_key.get(key)
        if prev is None or rank > prev[0]:
            best_by_key[key] = (rank, sl)

    selected_slots = [pair[1] for pair in best_by_key.values()]

    period_defs = []
    if target_ac.academic_year_id:
        period_defs = list(
            PeriodDefinition.objects.filter(
                academic_year_id=target_ac.academic_year_id,
                day_of_week__in=['MON', 'TUE', 'WED', 'THU', 'FRI'],
                is_break=False,
            ).order_by('period_number', 'day_of_week')
        )

    period_meta_by_num = {}
    for pd in period_defs:
        period_meta_by_num.setdefault(pd.period_number, pd)
    for sl in selected_slots:
        if sl.period and sl.period.period_number not in period_meta_by_num:
            period_meta_by_num[sl.period.period_number] = sl.period

    return target_ac, selected_slots, period_meta_by_num


class ParentLinkedChildrenView(APIView):
    """
    GET /api/v1/parent/linked-children/
    Returns parent metadata, linked children, active academic years, and unread alert count.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        links, _ = _resolve_parent_links_and_target(request)
        parent_user = request.user
        parent_profile = ParentProfile.objects.filter(user=parent_user).first()

        children_out = []
        total_links = len(links)
        linked_label = f"{total_links} {'child' if total_links == 1 else 'children'} linked"

        unread_count = Notification.objects.filter(
            recipient=parent_user, status='PUBLISHED', is_read=False
        ).count()

        for lk in links:
            st = lk.student
            su = getattr(st, 'user', None)
            ctx = _resolve_student_batch_context(st, role_key='PARENT')
            ac = ctx.get('academic_class')
            sem = ctx.get('current_sem') or 1
            course_code = (
                ac.course.code
                if (ac and ac.course)
                else (st.course.code if st.course else (st.department.code if st.department else ''))
            )
            full_name = (su.get_full_name() or su.username) if su else st.admission_number
            class_label = f"{course_code} · Sem {sem}".strip(' ·') if course_code else f"Semester {sem}"

            children_out.append({
                "id": str(st.id),
                "admission_number": st.admission_number or "",
                "register_number": st.register_number or "",
                "name": full_name,
                "full_name": full_name,
                "department_name": st.department.name if st.department else "",
                "department_code": st.department.code if st.department else "",
                "course_name": ac.course.name if (ac and ac.course) else (st.course.name if st.course else ""),
                "current_semester": sem,
                "class_label": class_label,
                "linked_text": linked_label,
                "relationship": lk.get_relationship_type_display(),
                "academic_year": ac.academic_year.name if (ac and ac.academic_year) else "",
            })

        years = list(
            AcademicYear.objects.filter(is_archived=False)
            .order_by('-is_current', '-start_date')
            .values('id', 'name', 'is_current')
        )
        current_ay = next((y['name'] for y in years if y['is_current']), years[0]['name'] if years else '')

        return Response({
            "parent": {
                "id": str(parent_user.id),
                "username": parent_user.username,
                "full_name": parent_user.get_full_name() or parent_user.username,
                "first_name": parent_user.first_name or "",
                "last_name": parent_user.last_name or "",
                "email": parent_user.email or "",
                "phone_number": getattr(parent_user, 'phone_number', '') or "",
                "alternate_phone": parent_profile.alternate_phone if parent_profile else "",
                "occupation": parent_profile.occupation if parent_profile else "",
            },
            "children": children_out,
            "academic_years": years,
            "current_academic_year": current_ay,
            "unread_alerts_count": unread_count,
        }, status=status.HTTP_200_OK)


class ParentDashboardView(APIView):
    """
    GET /api/v1/parent/dashboard/?student_id=...&academic_year=...
    Live PostgreSQL Parent Dashboard scoped strictly to a linked student.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        _, link = _resolve_parent_links_and_target(request)
        student = link.student
        s_user = getattr(student, 'user', None)

        req_ay = request.query_params.get('academic_year')
        ctx = _resolve_student_year_context(student, requested_ay=req_ay)
        enrollment = ctx.get('enrollment')
        academic_class = ctx.get('target_ac') or ctx.get('academic_class')
        current_sem = ctx.get('current_sem') or 1

        today = timezone.localdate()

        # Attendance summary across student's enrollment(s)
        att_qs = AttendanceRecord.objects.filter(enrollment__student=student).select_related('session')
        if enrollment:
            att_qs = att_qs.filter(enrollment=enrollment)
        att_records = list(att_qs.order_by('session__session_date', 'id'))

        present_days = sum(1 for r in att_records if r.status in ['PRESENT', 'LATE', 'EXCUSED'])
        absent_days = sum(1 for r in att_records if r.status == 'ABSENT')
        working_days = present_days + absent_days
        overall_pct = round((present_days / working_days) * 100, 1) if working_days > 0 else 0.0

        today_records = [
            r for r in att_records
            if r.session and r.session.session_date == today
        ]
        if not today_records:
            today_status = "Not marked"
        elif any(r.status == 'PRESENT' for r in today_records):
            today_status = "Present"
        elif any(r.status == 'LATE' for r in today_records):
            today_status = "Late"
        elif any(r.status == 'EXCUSED' for r in today_records):
            today_status = "Excused"
        else:
            today_status = "Absent"

        # Enrolled subjects & internal average for active semester
        enrolled_items = _get_enrolled_subjects_for_semester(student, enrollment, academic_class, current_sem)
        enrolled_sub_ids = [item['subject'].id for item in enrolled_items]

        academic_avg = None
        MarkModel = get_grading_mark_model()
        pct_samples = []
        if enrollment and enrolled_sub_ids:
            fyugp_recs = {
                fr.assignment.subject_id: fr
                for fr in FYUGPMarkRecord.objects.filter(
                    enrollment=enrollment,
                    assignment__subject_id__in=enrolled_sub_ids,
                ).select_related('assignment__subject', 'assignment__fyugp_mark_config')
                if fr.assignment and fr.assignment.subject_id
            }
            marks_by_sub = {}
            if MarkModel:
                for mr in MarkModel.objects.filter(
                    enrollment=enrollment,
                    assessment__assignment__subject_id__in=enrolled_sub_ids,
                ).select_related('assessment__assignment'):
                    sid = mr.assessment.assignment.subject_id if (mr.assessment and mr.assessment.assignment) else None
                    if sid:
                        marks_by_sub.setdefault(sid, []).append(mr)

            for item in enrolled_items:
                sub = item['subject']
                fr = fyugp_recs.get(sub.id)
                if fr:
                    cfg = getattr(fr.assignment, 'fyugp_mark_config', None)
                    row = compute_subject_result_row(sub, cfg, fr)
                    if row.get('cca_total') is not None and (row.get('cca_max') or 0) > 0:
                        pct_samples.append(round((float(row['cca_total']) / float(row['cca_max'])) * 100, 1))
                        continue
                if sub.id in marks_by_sub:
                    bd = compute_subject_internal_breakdown(
                        subject=sub,
                        student_marks=marks_by_sub[sub.id],
                        subject_assessments=[],
                        semester_number=current_sem,
                    )
                    if bd.get('internal_total') is not None and (bd.get('internal_max') or 0) > 0:
                        pct_samples.append(round((float(bd['internal_total']) / float(bd['internal_max'])) * 100, 1))

        if pct_samples:
            academic_avg = round(sum(pct_samples) / len(pct_samples), 1)
        else:
            latest_hist = (
                HistoricalSemesterMark.objects.filter(student=student, percentage__isnull=False)
                .order_by('-semester_number')
                .first()
            )
            if latest_hist and latest_hist.percentage is not None:
                academic_avg = round(float(latest_hist.percentage), 1)

        # Notices & unread count
        notices = _get_student_scoped_notifications(request.user, student, academic_class, limit=8)
        unread_alerts = sum(1 for n in notices if not n.is_read)

        pinned_obj = next((n for n in notices if n.is_pinned), notices[0] if notices else None)
        pinned_notice = None
        if pinned_obj:
            sender_name = (
                (pinned_obj.sender.get_full_name() or pinned_obj.sender.username)
                if pinned_obj.sender else "Academic Office"
            )
            pinned_notice = {
                "id": pinned_obj.id,
                "tag": "PINNED · ACADEMIC" if pinned_obj.is_pinned else pinned_obj.get_notification_type_display().upper(),
                "title": pinned_obj.title,
                "message": pinned_obj.message,
                "meta": f"{sender_name} · {timezone.localtime(pinned_obj.created_at).strftime('%d %b %Y')}",
            }

        recent_notices = []
        for n in notices[:5]:
            recent_notices.append({
                "id": n.id,
                "title": n.title,
                "notification_type": n.notification_type,
                "meta": f"{timezone.localtime(n.created_at).strftime('%d %b · %H:%M')} · {n.target_summary or 'Published'}",
            })

        # Upcoming events from scheduled Assessments + dated notices
        upcoming_events = []
        if enrolled_sub_ids and academic_class:
            upcoming_ass = (
                Assessment.objects.filter(
                    assignment__academic_class=academic_class,
                    assignment__subject_id__in=enrolled_sub_ids,
                    assessment_date__gte=today,
                )
                .select_related('assignment__subject')
                .order_by('assessment_date')[:4]
            )
            for ass in upcoming_ass:
                d_val = ass.assessment_date
                sub_name = ass.assignment.subject.name if (ass.assignment and ass.assignment.subject) else ""
                upcoming_events.append({
                    "id": f"ass-{ass.id}",
                    "day": d_val.strftime('%d'),
                    "month": d_val.strftime('%b').upper(),
                    "title": ass.title,
                    "meta": f"{d_val.strftime('%d %b %Y')} · {sub_name}".strip(' ·'),
                })

        for n in notices:
            if n.due_date and n.due_date >= today and len(upcoming_events) < 5:
                upcoming_events.append({
                    "id": f"not-{n.id}",
                    "day": n.due_date.strftime('%d'),
                    "month": n.due_date.strftime('%b').upper(),
                    "title": n.title,
                    "meta": f"{n.due_date.strftime('%d %b %Y')} · {n.target_summary or 'Academic notice'}",
                })

        # Today's timetable slots for student's class & semester
        today_day_code = DAY_CODES[today.weekday()]
        today_timetable = []
        _, resolved_slots, _ = _resolve_student_timetable_slots(
            student, enrollment, academic_class, current_sem, enrolled_items=enrolled_items
        )
        today_slots = [
            sl for sl in resolved_slots
            if sl.period and str(sl.period.day_of_week or '').strip().upper()[:3] == today_day_code
        ]
        today_slots.sort(key=lambda s: s.period.period_number)
        for sl in today_slots:
            ta = sl.teacher_assignment
            sub = ta.subject if ta else None
            t_user = (
                sl.substitute_teacher.user
                if (sl.substitute_teacher and sl.substitute_teacher.user)
                else (ta.teacher.user if (ta and ta.teacher and ta.teacher.user) else None)
            )
            faculty_name = (t_user.get_full_name() or t_user.username) if t_user else "Faculty Assigned"
            st_str = sl.period.start_time.strftime('%H:%M') if sl.period.start_time else ''
            en_str = sl.period.end_time.strftime('%H:%M') if sl.period.end_time else ''
            time_range = f"{st_str}–{en_str}" if (st_str and en_str) else f"Period {sl.period.period_number}"
            today_timetable.append({
                "slot_id": sl.id,
                "time": time_range,
                "subject": sub.name if sub else "Subject",
                "subject_code": sub.code if sub else "",
                "faculty": faculty_name,
                "room": sl.classroom.room_number if sl.classroom else "—",
            })

        full_name = (s_user.get_full_name() or s_user.username) if s_user else student.admission_number
        first_name = (s_user.first_name if s_user and s_user.first_name else full_name.split(' ')[0])
        course_code = (
            academic_class.course.code
            if (academic_class and academic_class.course)
            else (student.course.code if student.course else '')
        )
        dept_name = (
            student.department.name
            if student.department
            else (academic_class.course.department.name if academic_class and academic_class.course and academic_class.course.department else '')
        )

        return Response({
            "student": {
                "id": str(student.id),
                "name": full_name,
                "first_name": first_name,
                "class_label": f"{course_code} · Semester {current_sem}".strip(' ·'),
                "department_name": dept_name,
                "current_semester": current_sem,
                "academic_year": academic_class.academic_year.name if (academic_class and academic_class.academic_year) else "",
            },
            "kpis": {
                "overall_attendance_pct": overall_pct,
                "present_days": present_days,
                "absent_days": absent_days,
                "total_working_days": working_days,
                "today_attendance_status": today_status,
                "academic_average": academic_avg,
                "enrolled_subjects_count": len(enrolled_items),
                "unread_alerts_count": unread_alerts,
            },
            "pinned_notice": pinned_notice,
            "upcoming_events": upcoming_events,
            "today_label": today.strftime('%A, %d %B %Y'),
            "today_timetable": today_timetable,
            "recent_notices": recent_notices,
        }, status=status.HTTP_200_OK)


class ParentStudentProfileView(APIView):
    """
    GET /api/v1/parent/student-profile/?student_id=...&academic_year=...
    Returns identity, academic enrollment, reached semesters + subjects, class teacher,
    and parent/emergency contacts strictly for a linked child.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        links, link = _resolve_parent_links_and_target(request)
        student = link.student
        s_user = getattr(student, 'user', None)

        req_ay = request.query_params.get('academic_year')
        ctx = _resolve_student_year_context(student, requested_ay=req_ay)
        enrollment = ctx.get('enrollment')
        academic_class = ctx.get('target_ac') or ctx.get('academic_class')
        current_sem = ctx.get('current_sem') or 1
        enabled_sems = ctx.get('student_enabled_sems') or []

        dept_name = (
            student.department.name
            if student.department
            else (academic_class.course.department.name if academic_class and academic_class.course and academic_class.course.department else '')
        )
        programme_name = (
            academic_class.course.name
            if (academic_class and academic_class.course)
            else (student.course.name if student.course else '')
        )
        duration_years = getattr(
            academic_class.course if (academic_class and academic_class.course) else student.course,
            'duration_years',
            None,
        )
        batch_name = academic_class.academic_year.name if (academic_class and academic_class.academic_year) else ''
        year_label = f"Year {academic_class.year_number}" if (academic_class and academic_class.year_number) else ''

        # Build reached semesters history (strictly only semesters reached/recorded)
        hist_map = {
            h.semester_number: h
            for h in HistoricalSemesterMark.objects.filter(student=student).order_by('semester_number')
        }
        enr_ids = list(StudentAcademicEnrollment.objects.filter(student=student).values_list('id', flat=True))
        all_regs = list(
            StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment_id__in=enr_ids,
                status__in=['REGISTERED', 'ENROLLED', 'APPROVED'],
            )
            .select_related('course_basket_item__subject', 'course_basket_item__course_basket')
            .order_by('id')
        )

        reached_sems = set(range(1, int(current_sem) + 1))
        for s_num in enabled_sems:
            if int(s_num) <= int(current_sem):
                reached_sems.add(int(s_num))
        for h_sem in hist_map.keys():
            reached_sems.add(int(h_sem))
        for r in all_regs:
            cbi = r.course_basket_item
            if cbi and cbi.course_basket_id:
                reached_sems.add(int(cbi.course_basket.semester_number))

        semesters_history = []
        for sem_num in sorted(reached_sems):
            is_ongoing = (sem_num == int(current_sem))
            hist_row = hist_map.get(sem_num)

            subj_list = []
            seen_codes = set()
            for r in all_regs:
                cbi = r.course_basket_item
                sub = cbi.subject if cbi else None
                if not sub:
                    continue
                r_sem = cbi.course_basket.semester_number if (cbi and cbi.course_basket_id) else getattr(sub, 'semester_number', None)
                if r_sem == sem_num and sub.code not in seen_codes:
                    seen_codes.add(sub.code)
                    subj_list.append({
                        "id": sub.id,
                        "code": sub.code,
                        "name": sub.name,
                        "type": cbi.get_paper_type_display() if hasattr(cbi, 'get_paper_type_display') else (cbi.paper_type or 'Core'),
                    })

            if not subj_list and hist_row and isinstance(hist_row.subject_marks, list):
                for idx, sm in enumerate(hist_row.subject_marks):
                    code = sm.get('code') or sm.get('subject_code') or f"SUB{idx + 1}"
                    title = sm.get('title') or sm.get('name') or sm.get('subject_name') or code
                    if code not in seen_codes:
                        seen_codes.add(code)
                        subj_list.append({
                            "id": f"hist-{sem_num}-{idx}",
                            "code": code,
                            "name": title,
                            "type": sm.get('type') or sm.get('paper_type') or 'Core',
                        })

            semesters_history.append({
                "sem": sem_num,
                "semester_number": sem_num,
                "status": "ONGOING" if is_ongoing else "COMPLETED",
                "is_current": is_ongoing,
                "sgpa": float(hist_row.sgpa) if (hist_row and hist_row.sgpa is not None) else None,
                "subjects": subj_list,
            })

        # Resolve primary, secondary, and emergency contacts from PostgreSQL
        student_links = list(
            ParentStudentLink.objects.filter(student=student)
            .select_related('parent__user')
            .order_by('-is_primary_contact', 'id')
        )
        primary_link = next((lk for lk in student_links if lk.id == link.id), student_links[0])
        p_user = primary_link.parent.user if (primary_link and primary_link.parent) else None

        primary_contact = {
            "name": (
                (p_user.get_full_name() or p_user.username)
                if p_user
                else (student.father_name or student.mother_name or '')
            ),
            "relation": (
                primary_link.get_relationship_type_display()
                if primary_link
                else (student.guardian_relationship or 'Guardian')
            ),
            "phone": (
                (getattr(p_user, 'phone_number', '') if p_user else '')
                or (primary_link.parent.alternate_phone if (primary_link and primary_link.parent) else '')
                or student.guardian_phone
                or ''
            ),
            "email": (p_user.email if p_user else '') or student.guardian_email or '',
        }

        secondary_link = next((lk for lk in student_links if lk.id != primary_link.id), None)
        if secondary_link and secondary_link.parent and secondary_link.parent.user:
            su2 = secondary_link.parent.user
            secondary_contact = {
                "name": su2.get_full_name() or su2.username,
                "relation": secondary_link.get_relationship_type_display(),
                "phone": getattr(su2, 'phone_number', '') or secondary_link.parent.alternate_phone or '',
                "email": su2.email or '',
            }
        else:
            sec_name = ""
            sec_rel = ""
            if student.mother_name and student.mother_name != primary_contact["name"]:
                sec_name = student.mother_name
                sec_rel = "Mother"
            elif student.father_name and student.father_name != primary_contact["name"]:
                sec_name = student.father_name
                sec_rel = "Father"
            secondary_contact = {
                "name": sec_name,
                "relation": sec_rel,
                "phone": "",
                "email": "",
            }

        emergency_contact = {
            "name": student.father_name or student.mother_name or primary_contact["name"],
            "phone": student.emergency_contact or student.guardian_phone or primary_contact["phone"],
            "location": student.address or '',
        }

        adm_date = (
            enrollment.enrolled_at.strftime('%d %b %Y')
            if (enrollment and getattr(enrollment, 'enrolled_at', None))
            else (
                student.created_at.strftime('%d %b %Y')
                if getattr(student, 'created_at', None)
                else ''
            )
        )

        return Response({
            "student_id": str(student.id),
            "full_name": (s_user.get_full_name() or s_user.username) if s_user else student.admission_number,
            "programme_name": programme_name,
            "programme_duration": f"{programme_name} ({duration_years} Years)" if (programme_name and duration_years) else programme_name,
            "batch_label": f"{batch_name} Batch" if batch_name else year_label,
            "status": student.get_academic_status_display() if hasattr(student, 'get_academic_status_display') else (student.academic_status or 'Active'),
            "roll_number": enrollment.roll_number if enrollment else '',
            "email": s_user.email if s_user else '',
            "phone": (getattr(s_user, 'phone_number', '') if s_user else '') or student.emergency_contact or '',
            "register_number": student.register_number or '',
            "admission_number": student.admission_number or '',
            "department_name": dept_name,
            "current_semester_number": current_sem,
            "current_semester_label": f"Semester {current_sem}",
            "class_section": str(academic_class) if academic_class else '',
            "academic_year": batch_name,
            "date_of_admission": adm_date,
            "class_teacher": _resolve_class_teacher_details(academic_class),
            "semesters_history": semesters_history,
            "contacts": {
                "primary": primary_contact,
                "secondary": secondary_contact,
                "emergency": emergency_contact,
            },
        }, status=status.HTTP_200_OK)


class ParentAttendanceView(APIView):
    """
    GET /api/v1/parent/attendance/?student_id=...&month=YYYY-MM&academic_year=...
    Returns live daily calendar attendance (including HOD leave-coverage detection),
    subject-wise percentages, today/selected-day status boxes, and student leave requests.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        _, link = _resolve_parent_links_and_target(request)
        student = link.student
        s_user = getattr(student, 'user', None)

        req_ay = request.query_params.get('academic_year')
        req_month = (request.query_params.get('month') or '').strip()
        req_day = (request.query_params.get('day') or '').strip()

        ctx = _resolve_student_year_context(student, requested_ay=req_ay)
        enrollment = ctx.get('enrollment')
        academic_class = ctx.get('target_ac') or ctx.get('academic_class')
        current_sem = ctx.get('current_sem') or 1

        today = timezone.localdate()
        sel_year, sel_month = today.year, today.month
        if req_month and '-' in req_month:
            try:
                y_str, m_str = req_month.split('-', 1)
                y_i, m_i = int(y_str), int(m_str)
                if 2000 <= y_i <= 2100 and 1 <= m_i <= 12:
                    sel_year, sel_month = y_i, m_i
            except (ValueError, TypeError):
                pass

        _, days_in_month = calendar.monthrange(sel_year, sel_month)
        month_start = dt_date(sel_year, sel_month, 1)
        month_end = dt_date(sel_year, sel_month, days_in_month)

        selected_date = today if (sel_year == today.year and sel_month == today.month) else month_start
        if req_day and req_day.isdigit():
            d_i = int(req_day)
            if 1 <= d_i <= days_in_month:
                selected_date = dt_date(sel_year, sel_month, d_i)

        # All attendance records for this enrollment
        rec_qs = AttendanceRecord.objects.filter(enrollment__student=student).select_related(
            'session__marked_by',
            'session__assignment__subject',
            'session__academic_class__class_teacher',
        )
        if enrollment:
            rec_qs = rec_qs.filter(enrollment=enrollment)
        all_records = list(rec_qs.order_by('session__session_date', 'id'))

        # Identify overall term working/present days cleanly (preferring daily session summary if present, else per-session)
        date_records = {}
        for r in all_records:
            if not r.session or not r.session.session_date:
                continue
            date_records.setdefault(r.session.session_date, []).append(r)

        def _day_aggregate_status(recs):
            daily = [x for x in recs if x.session.session_type == AttendanceSession.SessionType.CLASS_DAILY]
            target_set = daily or recs
            if any(x.status == 'PRESENT' for x in target_set):
                return 'PRESENT'
            if any(x.status == 'LATE' for x in target_set):
                return 'LATE'
            if any(x.status == 'EXCUSED' for x in target_set):
                return 'EXCUSED'
            if any(x.status == 'ABSENT' for x in target_set):
                return 'ABSENT'
            return 'NOT_MARKED'

        attended_days = 0
        total_working_days = 0
        for d_key, recs in date_records.items():
            st = _day_aggregate_status(recs)
            if st in ('PRESENT', 'LATE', 'EXCUSED'):
                attended_days += 1
                total_working_days += 1
            elif st == 'ABSENT':
                total_working_days += 1

        overall_pct = round((attended_days / total_working_days) * 100, 1) if total_working_days > 0 else 0.0

        # Resolve Class Teacher approved leave dates for HOD-coverage indicator
        ct_leave_dates = set()
        if academic_class and academic_class.class_teacher_id:
            ct_leaves = FacultyLeaveRequest.objects.filter(
                requester_id=academic_class.class_teacher_id,
                hod_status=ApprovalStatusChoices.APPROVED,
                from_date__lte=month_end,
                to_date__gte=month_start,
            ).exclude(principal_status=ApprovalStatusChoices.REJECTED)
            for lv in ct_leaves:
                cur = max(lv.from_date, month_start)
                end = min(lv.to_date, month_end)
                while cur <= end:
                    ct_leave_dates.add(cur)
                    cur += timedelta(days=1)

        # Monthly calendar daily status map
        daily_status_map = {}
        present_this_month = 0
        present_dates_list = []

        for day_num in range(1, days_in_month + 1):
            cur_d = dt_date(sel_year, sel_month, day_num)
            recs = date_records.get(cur_d, [])
            if not recs:
                continue
            st = _day_aggregate_status(recs)
            if st in ('PRESENT', 'LATE', 'EXCUSED'):
                present_this_month += 1
                present_dates_list.append(cur_d.strftime('%d %b %Y'))

            daily_recs = [x for x in recs if x.session.session_type == AttendanceSession.SessionType.CLASS_DAILY]
            rep_sess = (daily_recs[-1] if daily_recs else recs[-1]).session
            marker = getattr(rep_sess, 'marked_by', None)
            marker_role = getattr(marker, 'role', '') if marker else ''
            if marker_role == CustomUser.Role.HOD:
                marked_by = (
                    "HOD (Class Teacher on Leave)"
                    if cur_d in ct_leave_dates
                    else "HOD"
                )
            elif marker_role == CustomUser.Role.TEACHER:
                marked_by = (
                    "HOD (Class Teacher on Leave)"
                    if cur_d in ct_leave_dates
                    else "Class Teacher"
                )
            else:
                marked_by = marker.get_full_name() or marker.username if marker else "Academic Staff"

            daily_status_map[str(day_num)] = {
                "status": "PRESENT" if st in ('PRESENT', 'LATE', 'EXCUSED') else st,
                "raw_status": st,
                "markedBy": marked_by,
            }

        today_recs = date_records.get(today, [])
        today_agg = _day_aggregate_status(today_recs) if today_recs else 'NOT_MARKED'
        today_status_label = {
            'PRESENT': 'Present',
            'LATE': 'Late',
            'EXCUSED': 'Excused',
            'ABSENT': 'Absent',
            'NOT_MARKED': 'Not marked',
        }.get(today_agg, 'Not marked')

        # Subject-wise attendance + selected date status boxes
        enrolled_items = _get_enrolled_subjects_for_semester(student, enrollment, academic_class, current_sem)
        subj_totals = {}
        subj_selected_day = {}

        for r in all_records:
            sess = r.session
            if not sess or sess.session_type != AttendanceSession.SessionType.SUBJECT_LECTURE or not sess.assignment_id:
                continue
            sid = getattr(sess.assignment, 'subject_id', None)
            if not sid:
                continue
            bucket = subj_totals.setdefault(sid, {"attended": 0, "total": 0})
            if r.status in ('PRESENT', 'LATE', 'EXCUSED'):
                bucket["attended"] += 1
                bucket["total"] += 1
            elif r.status == 'ABSENT':
                bucket["total"] += 1

            if sess.session_date == selected_date:
                subj_selected_day[sid] = (
                    'PRESENT' if r.status in ('PRESENT', 'LATE', 'EXCUSED')
                    else ('ABSENT' if r.status == 'ABSENT' else 'NOT_MARKED')
                )

        subjects_out = []
        below75_list = []
        attention_subject = None

        for item in enrolled_items:
            sub = item['subject']
            counts = subj_totals.get(sub.id, {"attended": 0, "total": 0})
            att = counts["attended"]
            tot = counts["total"]
            pct = round((att / tot) * 100, 1) if tot > 0 else 0.0
            day_state = subj_selected_day.get(sub.id, 'NOT_MARKED')

            subjects_out.append({
                "id": sub.id,
                "name": sub.name,
                "code": sub.code,
                "pct": pct,
                "attended": att,
                "total": tot,
                "todayState": day_state,
            })

            if tot > 0 and pct < 75.0:
                below75_list.append(sub.name)
                needed = max(1, math.ceil((0.75 * tot - att) / 0.25))
                if attention_subject is None or pct < attention_subject["pct"]:
                    attention_subject = {
                        "name": sub.name,
                        "pct": pct,
                        "classesNeeded": needed,
                    }

        # Student leave requests persisted in PostgreSQL
        leaves_qs = StudentLeaveRequest.objects.filter(enrollment__student=student).order_by('-created_at')
        leave_requests_out = []
        for lv in leaves_qs[:15]:
            day_span = max(1, (lv.end_date - lv.start_date).days + 1)
            leave_requests_out.append({
                "id": lv.id,
                "dateLabel": (
                    lv.start_date.strftime('%d %b %Y')
                    if lv.start_date == lv.end_date
                    else f"{lv.start_date.strftime('%d %b')} – {lv.end_date.strftime('%d %b %Y')}"
                ),
                "leave_type": lv.leave_type,
                "reason": f"{lv.reason} · {day_span} {'day' if day_span == 1 else 'days'}",
                "submittedLabel": f"Submitted {timezone.localtime(lv.created_at).strftime('%d %b %Y')}",
                "status": lv.get_status_display() if hasattr(lv, 'get_status_display') else lv.status,
                "review_remarks": lv.review_remarks or "",
            })

        first_name = (
            s_user.first_name
            if (s_user and s_user.first_name)
            else ((s_user.get_full_name() or s_user.username) if s_user else student.admission_number).split(' ')[0]
        )

        if present_dates_list:
            month_range_lbl = (
                present_dates_list[0]
                if len(present_dates_list) == 1
                else f"{present_dates_list[0]} – {present_dates_list[-1]}"
            )
        else:
            month_range_lbl = f"No marked days in {month_start.strftime('%B %Y')}"

        return Response({
            "firstName": first_name,
            "monthKey": f"{sel_year:04d}-{sel_month:02d}",
            "year": sel_year,
            "month": sel_month,
            "monthLabel": month_start.strftime('%B %Y'),
            "daysInMonth": days_in_month,
            "startWeekdayOffset": month_start.weekday(),  # Monday=0 .. Sunday=6
            "todayIso": today.isoformat(),
            "todayDay": today.day if (sel_year == today.year and sel_month == today.month) else None,
            "selectedDay": selected_date.day,
            "selectedDateIso": selected_date.isoformat(),
            "overallPct": overall_pct,
            "attendedDays": attended_days,
            "totalWorkingDays": total_working_days,
            "presentThisMonthDays": present_this_month,
            "monthDateRangeLabel": month_range_lbl,
            "todayStatus": today_status_label,
            "todayLabel": today.strftime('%A, %d %B'),
            "below75Count": len(below75_list),
            "below75Names": ', '.join(below75_list) if below75_list else 'All subjects above 75%',
            "dailyStatusMap": daily_status_map,
            "subjects": subjects_out,
            "attentionSubject": attention_subject,
            "leaveRequests": leave_requests_out,
        }, status=status.HTTP_200_OK)


class ParentLeaveRequestView(APIView):
    """
    GET & POST /api/v1/parent/leave-requests/
    Allows parents to view and submit StudentLeaveRequest records strictly for linked children.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        _, link = _resolve_parent_links_and_target(request)
        student = link.student
        leaves_qs = StudentLeaveRequest.objects.filter(enrollment__student=student).order_by('-created_at')
        results = []
        for lv in leaves_qs:
            day_span = max(1, (lv.end_date - lv.start_date).days + 1)
            results.append({
                "id": lv.id,
                "dateLabel": (
                    lv.start_date.strftime('%d %b %Y')
                    if lv.start_date == lv.end_date
                    else f"{lv.start_date.strftime('%d %b')} – {lv.end_date.strftime('%d %b %Y')}"
                ),
                "leave_type": lv.leave_type,
                "reason": f"{lv.reason} · {day_span} {'day' if day_span == 1 else 'days'}",
                "submittedLabel": f"Submitted {timezone.localtime(lv.created_at).strftime('%d %b %Y')}",
                "status": lv.get_status_display() if hasattr(lv, 'get_status_display') else lv.status,
                "review_remarks": lv.review_remarks or "",
            })
        return Response({"results": results}, status=status.HTTP_200_OK)

    def post(self, request):
        _, link = _resolve_parent_links_and_target(request)
        student = link.student
        ctx = _resolve_student_year_context(student, requested_ay=request.data.get('academic_year'))
        enrollment = ctx.get('enrollment')
        if not enrollment:
            return Response({"detail": "Active enrollment not found for this student."}, status=status.HTTP_400_BAD_REQUEST)

        reason = str(request.data.get('reason') or '').strip()
        if not reason:
            raise ValidationError({"reason": ["Leave reason is required."]})

        leave_type = str(request.data.get('leave_type') or 'Medical / Guardian Request').strip()[:50]
        raw_start = str(request.data.get('start_date') or '').strip()
        try:
            start_date = dt_date.fromisoformat(raw_start) if raw_start else timezone.localdate()
        except ValueError:
            raise ValidationError({"start_date": ["Invalid start_date format. Use YYYY-MM-DD."]})

        try:
            days = int(request.data.get('days') or 1)
        except (ValueError, TypeError):
            days = 1
        days = max(1, min(days, 30))

        raw_end = str(request.data.get('end_date') or '').strip()
        if raw_end:
            try:
                end_date = dt_date.fromisoformat(raw_end)
            except ValueError:
                raise ValidationError({"end_date": ["Invalid end_date format. Use YYYY-MM-DD."]})
            if end_date < start_date:
                raise ValidationError({"end_date": ["End date cannot be earlier than start date."]})
        else:
            end_date = start_date + timedelta(days=days - 1)

        lv = StudentLeaveRequest.objects.create(
            enrollment=enrollment,
            leave_type=leave_type,
            start_date=start_date,
            end_date=end_date,
            reason=reason,
            status=StudentLeaveRequest.LeaveStatus.PENDING,
        )
        day_span = max(1, (lv.end_date - lv.start_date).days + 1)

        return Response({
            "id": lv.id,
            "dateLabel": (
                lv.start_date.strftime('%d %b %Y')
                if lv.start_date == lv.end_date
                else f"{lv.start_date.strftime('%d %b')} – {lv.end_date.strftime('%d %b %Y')}"
            ),
            "leave_type": lv.leave_type,
            "reason": f"{lv.reason} · {day_span} {'day' if day_span == 1 else 'days'}",
            "submittedLabel": f"Submitted {timezone.localtime(lv.created_at).strftime('%d %b %Y')}",
            "status": lv.get_status_display(),
            "review_remarks": "",
        }, status=status.HTTP_201_CREATED)


class ParentMarksResultsView(APIView):
    """
    GET /api/v1/parent/marks-results/?student_id=...&semester=...&academic_year=...
    Returns semester-scoped internal marks breakdown, reached-semester progress graph,
    and published semester results strictly from PostgreSQL for a linked student.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        _, link = _resolve_parent_links_and_target(request)
        student = link.student
        s_user = getattr(student, 'user', None)

        req_sem = request.query_params.get('semester')
        req_ay = request.query_params.get('academic_year')
        ctx = _resolve_student_year_context(student, requested_ay=req_ay, requested_sem=req_sem)
        enrollment = ctx.get('enrollment')
        academic_class = ctx.get('target_ac') or ctx.get('academic_class')
        current_sem = ctx.get('current_sem') or 1
        enabled_sems = ctx.get('student_enabled_sems') or []

        hist_marks = list(HistoricalSemesterMark.objects.filter(student=student).order_by('semester_number'))
        hist_by_sem = {h.semester_number: h for h in hist_marks}

        enr_ids = list(StudentAcademicEnrollment.objects.filter(student=student).values_list('id', flat=True))
        all_regs = list(
            StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment_id__in=enr_ids,
                status__in=['REGISTERED', 'ENROLLED', 'APPROVED'],
            )
            .select_related('course_basket_item__subject', 'course_basket_item__course_basket', 'student_academic_enrollment__academic_class')
        )

        reached_sems = {int(current_sem)} | {int(s) for s in enabled_sems if int(s) <= int(current_sem)} | set(hist_by_sem.keys())
        for r in all_regs:
            cbi = r.course_basket_item
            if cbi and cbi.course_basket_id:
                reached_sems.add(int(cbi.course_basket.semester_number))
        available_semesters = sorted(reached_sems)

        selected_sem = (
            int(req_sem)
            if (req_sem and str(req_sem).isdigit() and int(req_sem) in available_semesters)
            else int(current_sem)
        )

        # Fetch all assessments and marks for this student across enrollments
        MarkModel = get_grading_mark_model()
        fyugp_recs = list(
            FYUGPMarkRecord.objects.filter(enrollment_id__in=enr_ids).select_related(
                'assignment__subject', 'assignment__fyugp_mark_config'
            )
        ) if enr_ids else []
        fyugp_by_sub = {
            fr.assignment.subject_id: fr
            for fr in fyugp_recs
            if fr.assignment and fr.assignment.subject_id
        }

        marks_by_sub = {}
        if MarkModel and enr_ids:
            for mr in MarkModel.objects.filter(enrollment_id__in=enr_ids).select_related('assessment__assignment'):
                sid = mr.assessment.assignment.subject_id if (mr.assessment and mr.assessment.assignment) else None
                if sid:
                    marks_by_sub.setdefault(sid, []).append(mr)

        ass_by_sub = {}
        if academic_class:
            for ass in Assessment.objects.filter(assignment__academic_class=academic_class).select_related('assignment'):
                if ass.assignment and ass.assignment.subject_id:
                    ass_by_sub.setdefault(ass.assignment.subject_id, []).append(ass)

        def _compute_sem_rows(target_sem):
            rows = []
            pcts = []
            sem_items = _get_enrolled_subjects_for_semester(student, enrollment, academic_class, target_sem)
            for item in sem_items:
                sub = item['subject']
                fr = fyugp_by_sub.get(sub.id)
                sub_marks = marks_by_sub.get(sub.id, [])
                sub_ass = ass_by_sub.get(sub.id, [])

                theory_val = None
                practical_val = None
                assign_val = None
                test_val = None
                seminar_val = None
                tot_obt = None
                tot_max = None
                grade_lbl = 'Ongoing'
                passed = None

                if fr:
                    cfg = getattr(fr.assignment, 'fyugp_mark_config', None)
                    res_row = compute_subject_result_row(sub, cfg, fr)
                    t_vals = [v for v in (res_row.get('cca_theory_fa'), res_row.get('cca_theory_sa')) if v is not None]
                    p_vals = [v for v in (res_row.get('cca_practical_fa'), res_row.get('cca_practical_sa')) if v is not None]
                    theory_val = round(sum(t_vals), 2) if t_vals else None
                    practical_val = round(sum(p_vals), 2) if p_vals else None
                    tot_obt = res_row.get('cca_total')
                    tot_max = res_row.get('cca_max')
                    if res_row.get('grade') and res_row['grade'] != 'Pending':
                        grade_lbl = res_row['grade']

                bd = compute_subject_internal_breakdown(
                    subject=sub,
                    student_marks=sub_marks,
                    subject_assessments=sub_ass,
                    semester_number=target_sem,
                )
                if bd.get('assignment_obtained') is not None:
                    assign_val = bd['assignment_obtained']
                if bd.get('model_exam_obtained') is not None:
                    test_val = bd['model_exam_obtained']
                if tot_obt is None and bd.get('internal_total') is not None:
                    tot_obt = bd['internal_total']
                    tot_max = bd.get('internal_max')
                if grade_lbl == 'Ongoing' and bd.get('grade') and bd['grade'] != 'Pending':
                    grade_lbl = bd['grade']

                pct_val = None
                if tot_obt is not None and tot_max and float(tot_max) > 0:
                    pct_val = round((float(tot_obt) / float(tot_max)) * 100, 1)
                    pcts.append(pct_val)
                    passed = pct_val >= 40.0

                rows.append({
                    "id": sub.id,
                    "subject_id": sub.id,
                    "code": sub.code,
                    "subject_name": sub.name,
                    "theory": theory_val,
                    "practical": practical_val,
                    "assignment": assign_val,
                    "test": test_val,
                    "seminar": seminar_val,
                    "total": tot_obt,
                    "total_display": f"{tot_obt:g} / {tot_max:g}" if (tot_obt is not None and tot_max) else "—",
                    "grade": grade_lbl if tot_obt is not None else "—",
                    "passed": passed,
                    "status": ("Passed" if passed else "Needs Review") if passed is not None else "Ongoing",
                })

            if not rows and target_sem in hist_by_sem and isinstance(hist_by_sem[target_sem].subject_marks, list):
                hm = hist_by_sem[target_sem]
                for idx, sm in enumerate(hm.subject_marks):
                    obt = sm.get('internal_marks') if sm.get('internal_marks') is not None else sm.get('marks')
                    mx = sm.get('internal_max') or sm.get('max_marks') or 100
                    if obt is not None and float(mx) > 0:
                        pcts.append(round((float(obt) / float(mx)) * 100, 1))
                    st_txt = str(hm.result_status or 'PASSED')
                    is_p = st_txt.upper() in ('PASSED', 'PASS')
                    rows.append({
                        "id": f"hist-{target_sem}-{idx}",
                        "code": sm.get('code') or sm.get('subject_code') or '',
                        "subject_name": sm.get('title') or sm.get('name') or sm.get('subject_name') or 'Subject',
                        "theory": sm.get('internal_marks'),
                        "practical": None,
                        "assignment": None,
                        "test": None,
                        "seminar": None,
                        "total": obt,
                        "total_display": f"{obt} / {mx}" if obt is not None else "—",
                        "grade": sm.get('grade', '—'),
                        "passed": is_p,
                        "status": "Passed" if is_p else st_txt,
                    })

            avg = round(sum(pcts) / len(pcts), 1) if pcts else None
            return rows, avg

        subject_rows, selected_avg = _compute_sem_rows(selected_sem)

        # Build reached-semesters trend graph strictly from real data
        semester_trend = []
        for s_num in available_semesters:
            if s_num in hist_by_sem and hist_by_sem[s_num].percentage is not None:
                sem_pct = round(float(hist_by_sem[s_num].percentage), 1)
            else:
                _, sem_pct = _compute_sem_rows(s_num)
            if sem_pct is not None:
                semester_trend.append({
                    "semester_number": s_num,
                    "percentage": sem_pct,
                })

        # Semester results list (HistoricalSemesterMark + published TermResult rows)
        semester_results = []
        for hm in hist_marks:
            is_passed = str(hm.result_status or '').upper() in ('PASSED', 'PASS')
            semester_results.append({
                "id": str(hm.id),
                "semester_number": hm.semester_number,
                "sgpa": float(hm.sgpa) if hm.sgpa is not None else None,
                "total_marks": float(hm.total_marks) if hm.total_marks is not None else None,
                "max_marks": float(hm.max_marks) if hm.max_marks is not None else None,
                "result_status": hm.get_result_status_display() if hasattr(hm, 'get_result_status_display') else hm.result_status,
                "status": "Passed" if is_passed else hm.result_status,
                "passed": is_passed,
            })

        for sem_num in available_semesters:
            if any(sr['semester_number'] == sem_num for sr in semester_results):
                continue
            sem_items = _get_enrolled_subjects_for_semester(student, enrollment, academic_class, sem_num)
            fyugp_rows = []
            for item in sem_items:
                sub = item['subject']
                fr = fyugp_by_sub.get(sub.id)
                if fr:
                    cfg = getattr(fr.assignment, 'fyugp_mark_config', None)
                    fyugp_rows.append(compute_subject_result_row(sub, cfg, fr, semester_number=sem_num))
            if fyugp_rows:
                summary = compute_semester_summary(fyugp_rows)
                sgpa_val = summary.get('sgpa_value')
                tot_m = summary.get('total_marks')
                max_m = summary.get('max_marks')
                has_completed = any(r.get('course_total') is not None for r in fyugp_rows)
                if has_completed or sgpa_val is not None:
                    is_passed = bool(sgpa_val is not None and float(sgpa_val) >= 4.0)
                    semester_results.append({
                        "id": f"fyugp-{sem_num}",
                        "semester_number": sem_num,
                        "sgpa": float(sgpa_val) if sgpa_val is not None else None,
                        "total_marks": float(tot_m) if tot_m is not None else None,
                        "max_marks": float(max_m) if max_m is not None else None,
                        "result_status": summary.get('grade') or ("PASSED" if is_passed else "PENDING"),
                        "status": "Passed" if is_passed else "Ongoing",
                        "passed": is_passed,
                    })

        semester_results.sort(key=lambda x: x['semester_number'])
        latest_hist = next((h for h in reversed(hist_marks) if h.sgpa is not None), None)
        latest_sgpa = float(latest_hist.sgpa) if latest_hist else None
        if latest_sgpa is None:
            latest_sr = next((sr for sr in reversed(semester_results) if sr.get('sgpa') is not None), None)
            if latest_sr:
                latest_sgpa = latest_sr['sgpa']

        any_fail = any(r.get('passed') is False for r in subject_rows)
        any_graded = any(r.get('passed') is not None for r in subject_rows)
        if any_fail:
            standing = "Attention"
            pass_status = "Review Needed"
        elif any_graded:
            standing = "Good Standing"
            pass_status = "On Track"
        else:
            standing = "Ongoing"
            pass_status = "In Progress"

        stu_name = (s_user.get_full_name() or s_user.username) if s_user else student.admission_number
        stu_dept = getattr(student, 'department', None)
        from academics.models import is_mba_pg_department, is_mca_pg_department

        return Response({
            "student_id": str(student.id),
            "student_name": stu_name,
            "department_code": getattr(stu_dept, 'code', None) or '',
            "department_name": getattr(stu_dept, 'name', None) or '',
            "academic_level": getattr(stu_dept, 'academic_level', None) or 'UG',
            "is_mba_pg": bool(stu_dept and is_mba_pg_department(stu_dept)),
            "is_mca_pg": bool(stu_dept and is_mca_pg_department(stu_dept)),
            "subtitle": f"Semester-wise continuous internal assessments and official results for {stu_name}.",
            "available_semesters": available_semesters,
            "selected_semester": selected_sem,
            "current_semester": current_sem,
            "internal_average": selected_avg,
            "enrolled_subjects_label": f"Across {len(subject_rows)} enrolled subjects" if subject_rows else "No subjects enrolled",
            "current_standing": standing,
            "pass_status": pass_status,
            "standing_note": f"Semester {selected_sem} assessment overview",
            "latest_sgpa": latest_sgpa,
            "sgpa_published_label": (
                f"Semester {latest_hist.semester_number} result published"
                if latest_hist
                else "Awaiting published result"
            ),
            "breakdown_note": f"Continuous internal marks for Semester {selected_sem}",
            "subjects": subject_rows,
            "semester_trend": semester_trend,
            "result_headline": f"Semester {selected_sem} Overview",
            "result_remarks": (
                f"Showing recorded continuous internal assessment marks for {len(subject_rows)} subjects in Semester {selected_sem}."
                if subject_rows
                else f"No internal marks recorded for Semester {selected_sem} yet."
            ),
            "semester_results": semester_results,
        }, status=status.HTTP_200_OK)
