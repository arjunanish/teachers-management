import calendar
from datetime import date as dt_date, time as dt_time, timedelta
from decimal import Decimal, InvalidOperation
from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import CustomUser
from academics.models import AcademicClass, Department, DepartmentHODAssignment, Subject
from common.utils import ensure_hod_teacher_profile, get_admin_enabled_semesters_for_class
from notifications.models import Notification
from timetable.models import TimetableSlot, PeriodDefinition

from ..models import (
    ApprovalStatusChoices,
    ClassTeacherAssignment,
    FacultyLeaveRequest,
    FacultyLeaveSubstitution,
    HalfDaySessionChoices,
    LeaveDurationChoices,
    LeaveQuotaPolicy,
    LeaveTypeChoices,
    TeacherAssignment,
    TeacherProfile,
)
from .utils import resolve_safe_hod_department


DAY_TO_CODE = {0: "MON", 1: "TUE", 2: "WED", 3: "THU", 4: "FRI", 5: "SAT", 6: "SUN"}
CODE_TO_DAY_NAME = {
    "MON": "Monday",
    "TUE": "Tuesday",
    "WED": "Wednesday",
    "THU": "Thursday",
    "FRI": "Friday",
    "SAT": "Saturday",
    "SUN": "Sunday",
}


def _get_teacher_profile(user):
    if not user or not user.is_authenticated:
        return None
    profile = (
        TeacherProfile.objects.select_related("user", "department")
        .filter(user=user, is_active=True)
        .first()
    )
    if profile:
        return profile

    role = str(getattr(user, "role", "") or "").upper()
    if role == "HOD":
        dept = resolve_safe_hod_department(user)
        if dept:
            return ensure_hod_teacher_profile(user, dept)
    return None


def _resolve_department_hod_users(department_id):
    if not department_id:
        return []

    hod_user_ids = set()

    dept = Department.objects.filter(pk=department_id, is_active=True).first()
    if dept and getattr(dept, "hod_id", None):
        hod_user_ids.add(dept.hod_id)

    try:
        assign_ids = DepartmentHODAssignment.objects.filter(
            department_id=department_id,
            is_active=True,
        ).values_list("hod_id", flat=True)
        hod_user_ids.update(aid for aid in assign_ids if aid)
    except Exception:
        pass

    profile_hod_ids = TeacherProfile.objects.filter(
        department_id=department_id,
        is_active=True,
        user__role=CustomUser.Role.HOD,
        user__is_active=True,
    ).values_list("user_id", flat=True)
    hod_user_ids.update(pid for pid in profile_hod_ids if pid)

    if not hod_user_ids:
        return []

    return list(CustomUser.objects.filter(id__in=hod_user_ids, is_active=True))


def _resolve_user_hod_department_ids(user):
    if not user or not user.is_authenticated:
        return set()

    dept_ids = set()

    safe_dept = resolve_safe_hod_department(user)
    if safe_dept and getattr(safe_dept, "id", None):
        dept_ids.add(safe_dept.id)

    dept_ids.update(
        Department.objects.filter(hod=user, is_active=True).values_list("id", flat=True)
    )

    try:
        dept_ids.update(
            DepartmentHODAssignment.objects.filter(
                hod=user, is_active=True
            ).values_list("department_id", flat=True)
        )
    except Exception:
        pass

    profile = _get_teacher_profile(user)
    if profile and profile.department_id:
        dept_ids.add(profile.department_id)

    return {did for did in dept_ids if did}


def _iter_dates(start_date, end_date):
    cur = start_date
    while cur <= end_date:
        yield cur
        cur += timedelta(days=1)


def _parse_month_bounds(month_param=None, year_param=None):
    today = timezone.localdate()
    year_val = today.year
    month_val = today.month

    if month_param:
        raw = str(month_param).strip()
        if "-" in raw:
            parts = raw.split("-")
            if len(parts) >= 2 and parts[0].isdigit() and parts[1].isdigit():
                year_val = int(parts[0])
                month_val = int(parts[1])
        elif raw.isdigit():
            month_val = int(raw)
            if year_param and str(year_param).isdigit():
                year_val = int(year_param)
    elif year_param and str(year_param).isdigit():
        year_val = int(year_param)

    if month_val < 1 or month_val > 12:
        month_val = today.month

    last_day = calendar.monthrange(year_val, month_val)[1]
    return dt_date(year_val, month_val, 1), dt_date(year_val, month_val, last_day), f"{year_val:04d}-{month_val:02d}"


def _send_notification(recipient, sender, title, message, due_date=None):
    if not recipient:
        return
    field_names = {f.name for f in Notification._meta.get_fields()}
    kwargs = {}
    if "recipient" in field_names:
        kwargs["recipient"] = recipient
    elif "user" in field_names:
        kwargs["user"] = recipient

    if sender:
        if "sender" in field_names:
            kwargs["sender"] = sender
        elif "created_by" in field_names:
            kwargs["created_by"] = sender

    if "title" in field_names:
        kwargs["title"] = title
    elif "subject" in field_names:
        kwargs["subject"] = title

    if "message" in field_names:
        kwargs["message"] = message
    elif "body" in field_names:
        kwargs["body"] = message
    elif "content" in field_names:
        kwargs["content"] = message

    if "notification_type" in field_names:
        kwargs["notification_type"] = Notification.NotificationType.SYSTEM

    if due_date and "due_date" in field_names:
        kwargs["due_date"] = due_date

    if kwargs:
        Notification.objects.create(**kwargs)


def expire_stale_leave_and_sub_notifications(today=None):
    """
    Mark stale leave and substitution alert notifications as read once their
    active leave/substitution date has passed so old alerts do not accumulate.
    """
    ref_today = today or timezone.localdate()
    Notification.objects.filter(
        notification_type=Notification.NotificationType.SYSTEM,
        is_read=False,
        due_date__lt=ref_today,
    ).filter(
        Q(title__icontains="Leave") | Q(title__icontains="Substitute")
    ).update(is_read=True)


def _compute_period_duration_hours(period_obj):
    if not period_obj or not getattr(period_obj, "start_time", None) or not getattr(period_obj, "end_time", None):
        return 1.0
    start_mins = period_obj.start_time.hour * 60 + period_obj.start_time.minute
    end_mins = period_obj.end_time.hour * 60 + period_obj.end_time.minute
    diff = end_mins - start_mins
    return round(diff / 60.0, 2) if diff > 0 else 1.0


def _parse_hhmm_time(raw_val):
    if raw_val in (None, "", "null"):
        return None
    clean = str(raw_val).strip()
    if len(clean) >= 5 and clean[2] == ":":
        try:
            parts = clean.split(":")
            return dt_time(int(parts[0]), int(parts[1]))
        except (TypeError, ValueError):
            return None
    return None


def _resolve_leave_time_window(duration_type_raw, half_day_session_raw="", start_time_raw=None, end_time_raw=None):
    dur = str(duration_type_raw or LeaveDurationChoices.FULL_DAY).strip().upper()
    if dur not in LeaveDurationChoices.values:
        return None, None, None, None, "Invalid duration_type. Expected FULL_DAY or HALF_DAY."

    if dur == LeaveDurationChoices.FULL_DAY:
        return LeaveDurationChoices.FULL_DAY, "", None, None, None

    sess = str(half_day_session_raw or "").strip().upper()
    if sess not in ("", HalfDaySessionChoices.MORNING, HalfDaySessionChoices.AFTERNOON, HalfDaySessionChoices.CUSTOM):
        return None, None, None, None, "Invalid half_day_session. Expected MORNING, AFTERNOON, or CUSTOM."

    parsed_start = _parse_hhmm_time(start_time_raw)
    parsed_end = _parse_hhmm_time(end_time_raw)
    if (start_time_raw not in (None, "", "null") and not parsed_start) or (
        end_time_raw not in (None, "", "null") and not parsed_end
    ):
        return None, None, None, None, "Invalid start_time or end_time format. Use HH:MM."

    if parsed_start and parsed_end:
        if parsed_end <= parsed_start:
            return None, None, None, None, "Half-day end time must be after start time."
        return LeaveDurationChoices.HALF_DAY, sess or HalfDaySessionChoices.CUSTOM, parsed_start, parsed_end, None

    if sess == HalfDaySessionChoices.AFTERNOON:
        return LeaveDurationChoices.HALF_DAY, HalfDaySessionChoices.AFTERNOON, dt_time(13, 0), dt_time(15, 30), None

    return LeaveDurationChoices.HALF_DAY, sess or HalfDaySessionChoices.MORNING, dt_time(9, 0), dt_time(12, 45), None


def _period_overlaps_window(period_obj, window_start, window_end):
    if window_start is None or window_end is None:
        return True
    if not period_obj:
        return True
    p_start = getattr(period_obj, "start_time", None)
    p_end = getattr(period_obj, "end_time", None)
    if p_start and p_end:
        return p_start < window_end and p_end > window_start
    p_num = getattr(period_obj, "period_number", None)
    if p_num is not None:
        mid_hour = (window_start.hour + window_end.hour) / 2.0
        return int(p_num) <= 3 if mid_hour < 12.5 else int(p_num) >= 4
    return True


def _extract_academic_context_params(request):
    if not request or not hasattr(request, "query_params"):
        return None, None, None
    ay_raw = str(request.query_params.get("academic_year_id") or "").strip()
    yr_raw = str(request.query_params.get("year_number") or "").strip()
    sem_raw = str(request.query_params.get("semester") or request.query_params.get("semester_number") or "").strip()
    ay_id = int(ay_raw) if ay_raw.isdigit() else None
    yr_num = int(yr_raw) if yr_raw.isdigit() else None
    sem_num = int(sem_raw) if sem_raw.isdigit() else None
    return ay_id, yr_num, sem_num


def assignment_matches_academic_context(assignment, academic_year_id=None, year_number=None, semester=None):
    if not any([academic_year_id, year_number, semester]):
        return True
    ac = getattr(assignment, "academic_class", None)
    if academic_year_id and (not ac or ac.academic_year_id != int(academic_year_id)):
        return False
    if year_number and (not ac or ac.year_number != int(year_number)):
        return False
    if semester:
        cbi = getattr(assignment, "course_basket_item", None)
        sub = getattr(assignment, "subject", None)
        sem_val = (
            (cbi.course_basket.semester_number if cbi and getattr(cbi, "course_basket", None) else None)
            or (getattr(sub, "semester_number", None) if sub else None)
            or (ac.active_semester if ac else None)
        )
        if not sem_val or int(sem_val) != int(semester):
            return False
    return True


def slot_matches_academic_context(slot, academic_year_id=None, year_number=None, semester=None):
    if not any([academic_year_id, year_number, semester]):
        return True
    ta = getattr(slot, "teacher_assignment", None)
    ac = getattr(slot, "academic_class", None) or (getattr(ta, "academic_class", None) if ta else None)
    if academic_year_id and (not ac or ac.academic_year_id != int(academic_year_id)):
        return False
    if year_number and (not ac or ac.year_number != int(year_number)):
        return False
    if semester:
        cbi = getattr(slot, "course_basket_item", None) or (getattr(ta, "course_basket_item", None) if ta else None)
        sub = getattr(ta, "subject", None) if ta else None
        sem_val = (
            (cbi.course_basket.semester_number if cbi and getattr(cbi, "course_basket", None) else None)
            or (getattr(sub, "semester_number", None) if sub else None)
            or (ac.active_semester if ac else None)
        )
        if not sem_val or int(sem_val) != int(semester):
            return False
    return True


def compute_teacher_working_hours(
    teacher_profile,
    target_date=None,
    academic_year_id=None,
    year_number=None,
    semester=None,
):
    """
    Computes base weekly scheduled hours/periods from active TimetableSlots
    (excluding substitutions) plus current-week (Mon-Sun) dynamic substitution
    periods/hours from approved leave substitutions, manual slot substitutions,
    and recorded substitute AttendanceSessions.
    """
    ref_date = target_date or timezone.localdate()
    week_start = ref_date - timedelta(days=ref_date.weekday())
    week_end = week_start + timedelta(days=6)

    if not teacher_profile:
        return {
            "base_weekly_periods": 0,
            "base_weekly_hours": 0.0,
            "weekly_substituted_periods": 0,
            "weekly_substituted_hours": 0.0,
            "substituted_periods": 0,
            "substituted_hours": 0.0,
            "total_weekly_periods": 0,
            "total_weekly_hours": 0.0,
            "week_start": week_start.isoformat(),
            "week_end": week_end.isoformat(),
        }

    regular_slots = [
        sl
        for sl in TimetableSlot.objects.filter(
            is_active=True,
            teacher_assignment__teacher=teacher_profile,
            teacher_assignment__is_active=True,
        ).select_related(
            "period",
            "academic_class",
            "teacher_assignment__academic_class",
            "teacher_assignment__subject",
            "teacher_assignment__course_basket_item__course_basket",
            "course_basket_item__course_basket",
        )
        if slot_matches_academic_context(
            sl, academic_year_id=academic_year_id, year_number=year_number, semester=semester
        )
    ]

    seen_regular = set()
    base_periods = 0
    base_hours = 0.0
    for slot in regular_slots:
        key = (slot.period_id, slot.academic_class_id)
        if key in seen_regular:
            continue
        seen_regular.add(key)
        base_periods += 1
        base_hours += _compute_period_duration_hours(slot.period)

    approved_week_subs = list(
        FacultyLeaveSubstitution.objects.filter(
            substitute_teacher=teacher_profile,
            leave_request__hod_status=ApprovalStatusChoices.APPROVED,
            date__gte=week_start,
            date__lte=week_end,
        )
        .exclude(leave_request__principal_status=ApprovalStatusChoices.REJECTED)
        .select_related("leave_request__requester")
    )

    substituted_periods = 0
    substituted_hours = 0.0
    covered_slot_keys = set()
    covered_date_periods = set()

    has_ctx = any([academic_year_id, year_number, semester])
    for sub in approved_week_subs:
        day_code = DAY_TO_CODE.get(sub.date.weekday())
        matched_slot = None
        if day_code:
            matched_slot = (
                TimetableSlot.objects.filter(
                    is_active=True,
                    period__day_of_week=day_code,
                    period__period_number=sub.period,
                    teacher_assignment__teacher=sub.leave_request.requester,
                )
                .select_related(
                    "period",
                    "academic_class",
                    "teacher_assignment__academic_class",
                    "teacher_assignment__subject",
                    "teacher_assignment__course_basket_item__course_basket",
                    "course_basket_item__course_basket",
                )
                .first()
            )
            if not matched_slot:
                matched_slot = (
                    TimetableSlot.objects.filter(
                        is_active=True,
                        period__day_of_week=day_code,
                        period__period_number=sub.period,
                        substitute_teacher=teacher_profile,
                    )
                    .select_related(
                        "period",
                        "academic_class",
                        "teacher_assignment__academic_class",
                        "teacher_assignment__subject",
                        "teacher_assignment__course_basket_item__course_basket",
                        "course_basket_item__course_basket",
                    )
                    .first()
                )
        if has_ctx and matched_slot and not slot_matches_academic_context(
            matched_slot, academic_year_id=academic_year_id, year_number=year_number, semester=semester
        ):
            continue
        if has_ctx and not matched_slot:
            continue
        substituted_periods += 1
        covered_date_periods.add((sub.date, sub.period))
        if matched_slot:
            covered_slot_keys.add(matched_slot.id)
            substituted_hours += _compute_period_duration_hours(matched_slot.period)
        else:
            substituted_hours += 1.0

    # Include any recorded substitute AttendanceSessions in the current week not already counted above
    from attendance.models import AttendanceSession
    recorded_week_sub_sessions = list(
        AttendanceSession.objects.filter(
            session_type=AttendanceSession.SessionType.SUBJECT_LECTURE,
            session_date__gte=week_start,
            session_date__lte=week_end,
        )
        .filter(
            Q(substitute_teacher=teacher_profile)
            | Q(leave_substitution__substitute_teacher=teacher_profile)
        )
        .select_related(
            "timetable_slot__period",
            "timetable_slot__academic_class",
            "assignment__academic_class",
            "assignment__subject",
            "assignment__course_basket_item__course_basket",
        )
    )
    for sess in recorded_week_sub_sessions:
        if sess.assignment_id and sess.assignment.teacher_id == teacher_profile.id and not sess.leave_substitution_id:
            continue
        if has_ctx and sess.assignment and not assignment_matches_academic_context(
            sess.assignment, academic_year_id=academic_year_id, year_number=year_number, semester=semester
        ):
            continue
        dp_key = (sess.session_date, sess.period_number)
        if dp_key in covered_date_periods:
            continue
        covered_date_periods.add(dp_key)
        substituted_periods += 1
        if sess.timetable_slot_id:
            covered_slot_keys.add(sess.timetable_slot_id)
            substituted_hours += _compute_period_duration_hours(sess.timetable_slot.period)
        else:
            substituted_hours += 1.0

    # Include any manual TimetableSlot.substitute_teacher assignments not already covered in this week
    extra_sub_slots = [
        sl
        for sl in TimetableSlot.objects.filter(
            is_active=True,
            substitute_teacher=teacher_profile,
        )
        .exclude(id__in=covered_slot_keys)
        .exclude(teacher_assignment__teacher=teacher_profile)
        .select_related(
            "period",
            "academic_class",
            "teacher_assignment__academic_class",
            "teacher_assignment__subject",
            "teacher_assignment__course_basket_item__course_basket",
            "course_basket_item__course_basket",
        )
        if slot_matches_academic_context(
            sl, academic_year_id=academic_year_id, year_number=year_number, semester=semester
        )
    ]
    for slot in extra_sub_slots:
        substituted_periods += 1
        substituted_hours += _compute_period_duration_hours(slot.period)

    return {
        "base_weekly_periods": base_periods,
        "base_weekly_hours": round(base_hours, 2),
        "weekly_substituted_periods": substituted_periods,
        "weekly_substituted_hours": round(substituted_hours, 2),
        "substituted_periods": substituted_periods,
        "substituted_hours": round(substituted_hours, 2),
        "total_weekly_periods": base_periods + substituted_periods,
        "total_weekly_hours": round(base_hours + substituted_hours, 2),
        "week_start": week_start.isoformat(),
        "week_end": week_end.isoformat(),
    }


def compute_teacher_monthly_workload_and_leave(teacher_profile, month_param=None, year_param=None):
    """
    Compute real PostgreSQL monthly teaching workload & leave coverage metrics:
    - regular_periods_taught: SUBJECT_LECTURE AttendanceSessions taught directly
    - substitution_periods_taught: SUBJECT_LECTURE AttendanceSessions taken as substitute
    - periods_taught: total periods taught in the selected month
    - substitution_periods_assigned: approved leave substitutions assigned this month
    - leave_days_taken: approved leave days overlapping the selected month
    - substituted_by: who covered this faculty member's periods during leave
    """
    month_start, month_end, month_key = _parse_month_bounds(month_param, year_param)
    if not teacher_profile:
        return {
            "month": month_key,
            "month_start": month_start.isoformat(),
            "month_end": month_end.isoformat(),
            "periods_taught": 0,
            "regular_periods_taught": 0,
            "substitution_periods_taught": 0,
            "substitution_periods_assigned": 0,
            "leave_days_taken": 0,
            "leave_periods_covered": 0,
            "substituted_by": "",
            "substituted_by_summary": [],
        }

    from attendance.models import AttendanceSession

    sub_sessions = list(
        AttendanceSession.objects.filter(
            session_type=AttendanceSession.SessionType.SUBJECT_LECTURE,
            session_date__gte=month_start,
            session_date__lte=month_end,
        )
        .filter(
            Q(substitute_teacher=teacher_profile)
            | Q(leave_substitution__substitute_teacher=teacher_profile)
        )
        .exclude(assignment__teacher=teacher_profile, leave_substitution__isnull=True, substitute_teacher__isnull=True)
        .select_related("assignment__subject", "assignment__teacher__user", "academic_class")
    )
    sub_session_ids = {s.id for s in sub_sessions}

    reg_sessions_qs = (
        AttendanceSession.objects.filter(
            session_type=AttendanceSession.SessionType.SUBJECT_LECTURE,
            session_date__gte=month_start,
            session_date__lte=month_end,
            assignment__teacher=teacher_profile,
        )
        .filter(Q(substitute_teacher__isnull=True) | Q(substitute_teacher=teacher_profile))
        .filter(leave_substitution__isnull=True)
        .exclude(id__in=sub_session_ids)
    )
    regular_periods_taught = reg_sessions_qs.count()
    substitution_periods_taught = len(sub_sessions)
    periods_taught = regular_periods_taught + substitution_periods_taught

    assigned_subs_count = (
        FacultyLeaveSubstitution.objects.filter(
            substitute_teacher=teacher_profile,
            leave_request__hod_status=ApprovalStatusChoices.APPROVED,
            date__gte=month_start,
            date__lte=month_end,
        )
        .exclude(leave_request__principal_status=ApprovalStatusChoices.REJECTED)
        .count()
    )

    leave_summary = compute_teacher_leave_summary(
        teacher_profile, month_start=month_start, month_end=month_end
    )
    leave_days_taken = leave_summary.get("monthly_leave_days", 0)

    # Track who covered this teacher's periods during leave in this month
    covered_subs = list(
        FacultyLeaveSubstitution.objects.filter(
            leave_request__requester=teacher_profile,
            leave_request__hod_status=ApprovalStatusChoices.APPROVED,
            date__gte=month_start,
            date__lte=month_end,
        )
        .exclude(leave_request__principal_status=ApprovalStatusChoices.REJECTED)
        .select_related("substitute_teacher__user")
        .order_by("date", "period")
    )

    by_sub_teacher = {}
    for sub in covered_subs:
        st = sub.substitute_teacher
        if not st or not st.user:
            continue
        st_name = st.user.get_full_name() or st.user.username
        entry = by_sub_teacher.setdefault(
            st.id,
            {
                "teacher_id": st.id,
                "teacher_name": st_name,
                "periods_count": 0,
                "dates": [],
                "subjects": [],
            },
        )
        entry["periods_count"] += 1
        d_iso = sub.date.isoformat()
        if d_iso not in entry["dates"]:
            entry["dates"].append(d_iso)
        s_lbl = (sub.subject_name or "").strip()
        if s_lbl and s_lbl not in entry["subjects"]:
            entry["subjects"].append(s_lbl)

    substituted_by_summary = sorted(
        by_sub_teacher.values(),
        key=lambda x: (-x["periods_count"], x["teacher_name"]),
    )
    substituted_by_text = ", ".join(
        f"{item['teacher_name']} ({item['periods_count']}p)"
        for item in substituted_by_summary
    )

    return {
        "month": month_key,
        "month_start": month_start.isoformat(),
        "month_end": month_end.isoformat(),
        "periods_taught": periods_taught,
        "regular_periods_taught": regular_periods_taught,
        "substitution_periods_taught": substitution_periods_taught,
        "substitution_periods_assigned": assigned_subs_count,
        "leave_days_taken": leave_days_taken,
        "leave_periods_covered": len(covered_subs),
        "substituted_by": substituted_by_text,
        "substituted_by_summary": substituted_by_summary,
    }


def build_teacher_timetable_schedule(
    teacher_profile,
    academic_year_id=None,
    year_number=None,
    semester=None,
):
    """
    Returns deduplicated serialized TimetableSlots for an individual faculty member,
    combining regular teaching slots, manual slot substitutions, and approved leave substitutions.
    """
    if not teacher_profile:
        return []

    from timetable.serializers import TimetableSlotReadSerializer, PeriodDefinitionSerializer

    day_order = {"MON": 1, "TUE": 2, "WED": 3, "THU": 4, "FRI": 5, "SAT": 6, "SUN": 7}
    slots_qs = (
        TimetableSlot.objects.filter(is_active=True)
        .filter(
            Q(teacher_assignment__teacher=teacher_profile, teacher_assignment__is_active=True)
            | Q(substitute_teacher=teacher_profile)
        )
        .exclude(teacher_assignment__approval_status="REJECTED")
        .select_related(
            "period",
            "period__academic_year",
            "classroom",
            "academic_class__course",
            "academic_class__academic_year",
            "teacher_assignment__teacher__user",
            "teacher_assignment__teacher__department",
            "teacher_assignment__subject",
            "teacher_assignment__course_basket_item__course_basket",
            "course_basket_item__course_basket",
            "substitute_teacher__user",
        )
        .distinct()
        .order_by("period__day_of_week", "period__period_number", "id")
    )

    seen_slot_ids = set()
    seen_cell_keys = set()
    schedule_items = []

    for slot in slots_qs:
        if not slot_matches_academic_context(
            slot, academic_year_id=academic_year_id, year_number=year_number, semester=semester
        ):
            continue
        if slot.id in seen_slot_ids:
            continue
        cell_key = (slot.period_id, slot.academic_class_id)
        if cell_key in seen_cell_keys:
            continue
        seen_slot_ids.add(slot.id)
        seen_cell_keys.add(cell_key)

        item = TimetableSlotReadSerializer(slot).data
        is_sub_for_teacher = (slot.substitute_teacher_id == teacher_profile.id) and (
            not slot.teacher_assignment or slot.teacher_assignment.teacher_id != teacher_profile.id
        )
        item["is_substitute"] = is_sub_for_teacher
        if not is_sub_for_teacher:
            # Show the teacher's own name rather than masking their slot with someone else's substitute flag
            item["substitute_teacher"] = None
        schedule_items.append(item)

    sub_teacher_name = (
        (teacher_profile.user.get_full_name() or teacher_profile.user.username)
        if teacher_profile.user
        else f"Faculty #{teacher_profile.id}"
    )

    approved_subs = list(
        FacultyLeaveSubstitution.objects.filter(
            substitute_teacher=teacher_profile,
            leave_request__hod_status=ApprovalStatusChoices.APPROVED,
        )
        .exclude(leave_request__principal_status=ApprovalStatusChoices.REJECTED)
        .select_related("leave_request__requester__user")
        .order_by("date", "period", "id")
    )

    covered_day_period = set()
    for it in schedule_items:
        pd = it.get("period_detail") or {}
        d_code = str(pd.get("day_of_week") or "").upper()
        p_num = pd.get("period_number")
        if it.get("is_substitute") and d_code and p_num:
            covered_day_period.add((d_code, int(p_num), str(it.get("academic_class_name") or "")))

    for sub in approved_subs:
        day_code = DAY_TO_CODE.get(sub.date.weekday()) if sub.date else None
        if not day_code:
            continue
        dp_key = (day_code, int(sub.period), str(sub.class_name or ""))
        if dp_key in covered_day_period:
            continue

        matched_slot = (
            TimetableSlot.objects.filter(
                is_active=True,
                period__day_of_week=day_code,
                period__period_number=sub.period,
                teacher_assignment__teacher=sub.leave_request.requester,
            )
            .select_related(
                "period",
                "period__academic_year",
                "classroom",
                "academic_class__course",
                "academic_class__academic_year",
                "teacher_assignment__teacher__user",
                "teacher_assignment__teacher__department",
                "teacher_assignment__subject",
                "teacher_assignment__course_basket_item__course_basket",
                "course_basket_item__course_basket",
                "substitute_teacher__user",
            )
            .first()
        )

        if (
            matched_slot
            and matched_slot.id not in seen_slot_ids
            and slot_matches_academic_context(
                matched_slot, academic_year_id=academic_year_id, year_number=year_number, semester=semester
            )
        ):
            seen_slot_ids.add(matched_slot.id)
            covered_day_period.add(dp_key)
            item = TimetableSlotReadSerializer(matched_slot).data
            item["is_substitute"] = True
            item["substitute_teacher"] = teacher_profile.id
            item["substitute_teacher_name"] = sub_teacher_name
            item["teacher_name"] = sub_teacher_name
            schedule_items.append(item)
            continue

        covered_day_period.add(dp_key)
        pd_obj = (
            PeriodDefinition.objects.filter(
                day_of_week=day_code,
                period_number=sub.period,
                is_break=False,
            )
            .select_related("academic_year")
            .order_by("-academic_year__is_current", "id")
            .first()
        )
        pd_data = PeriodDefinitionSerializer(pd_obj).data if pd_obj else {
            "id": None,
            "day_of_week": day_code,
            "day_name": CODE_TO_DAY_NAME.get(day_code, day_code),
            "period_number": sub.period,
            "start_time": "",
            "end_time": "",
            "is_break": False,
            "name": f"P{sub.period}",
        }

        subj_name = (sub.subject_name or "").strip()
        subj_code = ""
        if subj_name:
            subj_qs = Subject.objects.filter(name__iexact=subj_name)
            if teacher_profile.department_id:
                dept_subj = subj_qs.filter(course__department_id=teacher_profile.department_id).first()
                subj_obj = dept_subj or subj_qs.first()
            else:
                subj_obj = subj_qs.first()
            if subj_obj:
                subj_code = subj_obj.code or ""

        schedule_items.append({
            "id": f"leave-sub-{sub.id}",
            "period": pd_obj.id if pd_obj else None,
            "period_detail": pd_data,
            "slot_type": "CORE",
            "academic_class_name": sub.class_name or "",
            "subject_code": subj_code,
            "subject_name": subj_name or "Substituted Period",
            "teacher_id": teacher_profile.id,
            "teacher_name": sub_teacher_name,
            "is_substitute": True,
            "substitute_teacher": teacher_profile.id,
            "substitute_teacher_name": sub_teacher_name,
            "classroom_number": None,
            "is_active": True,
            "substitution_date": sub.date.isoformat() if sub.date else None,
        })

    schedule_items.sort(
        key=lambda x: (
            day_order.get(str((x.get("period_detail") or {}).get("day_of_week") or "").upper(), 99),
            int((x.get("period_detail") or {}).get("period_number") or 0),
            str(x.get("academic_class_name") or ""),
        )
    )
    return schedule_items


def _resolve_department_policy_map(department_id):
    policies = LeaveQuotaPolicy.objects.filter(is_active=True)
    if department_id:
        dept_pol = policies.filter(department_id=department_id)
        policies = dept_pol if dept_pol.exists() else policies.filter(department__isnull=True)
    else:
        policies = policies.filter(department__isnull=True)
    return {p.leave_type: p for p in policies}


def compute_teacher_leave_summary(teacher_profile, month_start=None, month_end=None):
    if not teacher_profile:
        return {}

    if not month_start or not month_end:
        month_start, month_end, _ = _parse_month_bounds()

    policy_map = _resolve_department_policy_map(teacher_profile.department_id)
    all_leaves = list(FacultyLeaveRequest.objects.filter(requester=teacher_profile))

    non_rejected = [
        r for r in all_leaves
        if r.hod_status != ApprovalStatusChoices.REJECTED and r.principal_status != ApprovalStatusChoices.REJECTED
    ]
    approved_leaves = [
        r for r in all_leaves
        if r.hod_status == ApprovalStatusChoices.APPROVED and r.principal_status != ApprovalStatusChoices.REJECTED
    ]
    pending_leaves = [
        r for r in all_leaves
        if r.hod_status == ApprovalStatusChoices.PENDING and r.principal_status != ApprovalStatusChoices.REJECTED
    ]
    rejected_leaves = [
        r for r in all_leaves
        if r.hod_status == ApprovalStatusChoices.REJECTED or r.principal_status == ApprovalStatusChoices.REJECTED
    ]

    monthly_leaves = [
        r for r in non_rejected
        if r.from_date <= month_end and r.to_date >= month_start
    ]

    def _overlap_days(leave_obj):
        if (
            getattr(leave_obj, "duration_type", LeaveDurationChoices.FULL_DAY) == LeaveDurationChoices.HALF_DAY
            and leave_obj.from_date == leave_obj.to_date
            and month_start <= leave_obj.from_date <= month_end
        ):
            return float(leave_obj.days or Decimal("0.5"))
        ov_start = max(leave_obj.from_date, month_start)
        ov_end = min(leave_obj.to_date, month_end)
        return float((ov_end - ov_start).days + 1) if ov_end >= ov_start else 0.0

    by_type = {}
    annual_quotas = []
    for code, label in LeaveTypeChoices.choices:
        key = code.lower()
        pol = policy_map.get(code)
        type_non_rejected = [r for r in non_rejected if r.leave_type == code]
        type_monthly = [r for r in monthly_leaves if r.leave_type == code]

        used = round(sum(float(r.days or 0) for r in type_non_rejected), 1)
        monthly_used = round(sum(_overlap_days(r) for r in type_monthly), 1)
        m_quota = pol.monthly_quota if pol else None
        a_quota = pol.annual_quota if pol else None
        if a_quota is not None:
            annual_quotas.append(a_quota)

        by_type[key] = {
            "label": label,
            "monthly_quota": m_quota,
            "monthly_used": monthly_used,
            "monthly_remaining": round(max(0.0, float(m_quota) - monthly_used), 1) if m_quota is not None else None,
            "total_quota": a_quota,
            "used": used,
            "remaining": round(max(0.0, float(a_quota) - used), 1) if a_quota is not None else None,
        }

    total_taken = round(sum(float(r.days or 0) for r in non_rejected), 1)
    approved_days = round(sum(float(r.days or 0) for r in approved_leaves), 1)
    pending_days = round(sum(float(r.days or 0) for r in pending_leaves), 1)
    monthly_leave_days = round(sum(_overlap_days(r) for r in monthly_leaves), 1)
    total_quota = sum(annual_quotas) if annual_quotas else None
    remaining_leave = round(max(0.0, float(total_quota) - total_taken), 1) if total_quota is not None else None

    return {
        "total_requests": len(all_leaves),
        "approved_count": len(approved_leaves),
        "pending_count": len(pending_leaves),
        "rejected_count": len(rejected_leaves),
        "leave_taken": total_taken,
        "approved_days": approved_days,
        "pending_days": pending_days,
        "monthly_leave_count": len(monthly_leaves),
        "monthly_leave_days": monthly_leave_days,
        "total_quota": total_quota,
        "remaining_leave": remaining_leave,
        "quota_configured": total_quota is not None,
        "by_type": by_type,
    }


def _format_year_display(year_num):
    if year_num == 1:
        return "1st Year"
    if year_num == 2:
        return "2nd Year"
    if year_num == 3:
        return "3rd Year"
    if year_num == 4:
        return "4th Year"
    return f"Year {year_num}" if year_num else ""


def _resolve_assignment_semester_number(ta):
    if not ta:
        return None
    cbi = getattr(ta, "course_basket_item", None)
    if cbi and getattr(cbi, "course_basket", None) and cbi.course_basket.semester_number:
        return int(cbi.course_basket.semester_number)
    sub = getattr(ta, "subject", None)
    if sub and getattr(sub, "semester_number", None):
        return int(sub.semester_number)
    ac = getattr(ta, "academic_class", None)
    if ac and getattr(ac, "active_semester", None):
        return int(ac.active_semester)
    return None


def _get_teacher_assigned_subjects_map(teacher_ids):
    """
    Batch-loads deduplicated active approved subjects for a collection of TeacherProfile IDs,
    including accurate semester_number and year_number for each assignment.
    """
    clean_ids = {int(tid) for tid in teacher_ids if tid}
    if not clean_ids:
        return {}

    tas = (
        TeacherAssignment.objects.filter(teacher_id__in=clean_ids, is_active=True)
        .exclude(approval_status="REJECTED")
        .select_related(
            "subject",
            "academic_class__academic_year",
            "course_basket_item__course_basket",
        )
        .order_by("id")
    )

    by_teacher = {}
    seen_keys = set()
    for ta in tas:
        if not ta.subject:
            continue
        dedup_key = (ta.teacher_id, ta.subject_id, ta.academic_class_id)
        if dedup_key in seen_keys:
            continue
        seen_keys.add(dedup_key)

        sem_num = _resolve_assignment_semester_number(ta)
        ac = ta.academic_class
        yr_num = ((sem_num - 1) // 2 + 1) if sem_num else (ac.year_number if ac else None)
        yr_display = _format_year_display(yr_num) if yr_num else ""
        ys_label = (
            f"{yr_display} · Sem {sem_num}"
            if (yr_display and sem_num)
            else (f"Sem {sem_num}" if sem_num else yr_display)
        )
        by_teacher.setdefault(ta.teacher_id, []).append(
            {
                "subject_id": ta.subject_id,
                "subject_code": ta.subject.code or "",
                "subject_name": ta.subject.name or "",
                "semester_number": sem_num,
                "year_number": yr_num,
                "year_display": yr_display,
                "year_semester_label": ys_label,
                "academic_class_id": ac.id if ac else None,
                "class_name": str(ac) if ac else "",
            }
        )
    return by_teacher


def _filter_context_subjects(assigned_list, target_semester=None, target_class_id=None):
    if not assigned_list:
        return []
    if target_semester is not None:
        return [s for s in assigned_list if s.get("semester_number") == int(target_semester)]
    if target_class_id is not None:
        return [s for s in assigned_list if s.get("academic_class_id") == int(target_class_id)]
    return list(assigned_list)


def _format_subjects_label(subj_list):
    seen = set()
    parts = []
    for s in subj_list:
        name = (s.get("subject_name") or "").strip()
        code = (s.get("subject_code") or "").strip()
        lbl = f"{name} ({code})" if (name and code) else (name or code)
        if lbl and lbl not in seen:
            seen.add(lbl)
            parts.append(lbl)
    return ", ".join(parts)


def _get_free_teachers_for_slot(
    requester_profile,
    target_date,
    period_num,
    exclude_leave_id=None,
    academic_class=None,
    semester_number=None,
    department_id=None,
    include_all_departments=False,
):
    day_code = DAY_TO_CODE.get(target_date.weekday())
    if not day_code:
        return []

    req_dept_id = getattr(requester_profile, "department_id", None)
    scoped_dept_id = None
    if department_id is not None and str(department_id).strip().upper() not in ("", "ALL", "OTHER"):
        try:
            scoped_dept_id = int(department_id)
        except (TypeError, ValueError):
            scoped_dept_id = None

    # Ensure active department HODs have TeacherProfile rows so eligible free HODs appear
    dept_ids_to_ensure = set()
    if scoped_dept_id:
        dept_ids_to_ensure.add(scoped_dept_id)
    elif req_dept_id:
        dept_ids_to_ensure.add(req_dept_id)
    for d_id in dept_ids_to_ensure:
        d_obj = Department.objects.filter(pk=d_id, is_active=True).first()
        if d_obj:
            for hu in _resolve_department_hod_users(d_id):
                ensure_hod_teacher_profile(hu, d_obj)

    candidates = TeacherProfile.objects.filter(is_active=True)
    if requester_profile and getattr(requester_profile, "pk", None):
        candidates = candidates.exclude(pk=requester_profile.pk)

    if scoped_dept_id:
        candidates = candidates.filter(department_id=scoped_dept_id)
    elif str(department_id or "").strip().upper() == "OTHER":
        if req_dept_id:
            candidates = candidates.exclude(department_id=req_dept_id)
    elif not include_all_departments and req_dept_id:
        candidates = candidates.filter(department_id=req_dept_id)

    # Prevent cross-level substitute leakage across UG and PG tracks
    from accounts.principal_portal_helpers import resolve_department_academic_level
    req_dept_obj = getattr(requester_profile, "department", None) if requester_profile else None
    cls_dept_obj = academic_class.course.department if (academic_class and getattr(academic_class, "course", None)) else None
    target_track = (
        getattr(academic_class, "academic_level", None)
        if (academic_class and getattr(academic_class, "academic_level", None) == "PG")
        else (
            resolve_department_academic_level(cls_dept_obj or req_dept_obj)
            if (cls_dept_obj or req_dept_obj)
            else (getattr(requester_profile, "academic_level", None) if requester_profile else None)
        )
    )
    if target_track in ("UG", "PG"):
        matching_dept_ids = [
            d.id for d in Department.objects.filter(is_active=True)
            if resolve_department_academic_level(d) == target_track
        ]
        candidates = candidates.filter(
            Q(department_id__in=matching_dept_ids)
            | Q(department__isnull=True, academic_level=target_track)
        )

    slot_period = PeriodDefinition.objects.filter(day_of_week=day_code, period_number=period_num).first()
    active_leaves_on_date = (
        FacultyLeaveRequest.objects.filter(from_date__lte=target_date, to_date__gte=target_date)
        .exclude(hod_status=ApprovalStatusChoices.REJECTED)
        .exclude(principal_status=ApprovalStatusChoices.REJECTED)
        .only("requester_id", "duration_type", "start_time", "end_time")
    )
    on_leave_ids = set()
    for lr_row in active_leaves_on_date:
        if getattr(lr_row, "duration_type", LeaveDurationChoices.FULL_DAY) == LeaveDurationChoices.HALF_DAY:
            if _period_overlaps_window(slot_period, lr_row.start_time, lr_row.end_time):
                on_leave_ids.add(lr_row.requester_id)
        else:
            on_leave_ids.add(lr_row.requester_id)

    busy_sub_qs = (
        FacultyLeaveSubstitution.objects.filter(date=target_date, period=period_num)
        .exclude(substitute_teacher_id__isnull=True)
        .exclude(leave_request__hod_status=ApprovalStatusChoices.REJECTED)
        .exclude(leave_request__principal_status=ApprovalStatusChoices.REJECTED)
        .exclude(substitution_status=FacultyLeaveSubstitution.SubstitutionStatusChoices.REJECTED)
        .exclude(target_hod_status=ApprovalStatusChoices.REJECTED)
    )
    if exclude_leave_id:
        busy_sub_qs = busy_sub_qs.exclude(leave_request_id=exclude_leave_id)
    busy_sub_ids = busy_sub_qs.values_list("substitute_teacher_id", flat=True)

    busy_timetable_ids = (
        TimetableSlot.objects.filter(
            is_active=True,
            period__day_of_week=day_code,
            period__period_number=period_num,
        )
        .filter(
            Q(teacher_assignment__teacher__isnull=False, teacher_assignment__is_active=True) |
            Q(substitute_teacher__isnull=False)
        )
        .values_list("teacher_assignment__teacher_id", "substitute_teacher_id")
    )

    busy_ids = set(on_leave_ids) | set(busy_sub_ids)
    for t_id, s_id in busy_timetable_ids:
        if t_id:
            busy_ids.add(t_id)
        if s_id:
            busy_ids.add(s_id)

    free_list = list(
        candidates.exclude(pk__in=busy_ids)
        .select_related("user", "department")
        .order_by("department__name", "user__first_name", "user__last_name")
    )
    subj_map = _get_teacher_assigned_subjects_map([tp.id for tp in free_list])
    target_ac_id = getattr(academic_class, "id", None) if academic_class else None

    results = []
    for tp in free_list:
        user = tp.user
        full_name = (user.get_full_name() or user.username) if user else f"Faculty #{tp.id}"
        user_role = str(getattr(user, "role", "TEACHER") or "TEACHER").upper() if user else "TEACHER"
        all_subjs = subj_map.get(tp.id, [])
        ctx_subjs = _filter_context_subjects(
            all_subjs,
            target_semester=semester_number,
            target_class_id=target_ac_id,
        )
        tp_dept = getattr(tp, "department", None)
        is_cross_dept = bool(req_dept_id and tp.department_id and tp.department_id != req_dept_id)
        results.append(
            {
                "id": tp.id,
                "full_name": f"{full_name} (HOD)" if user_role == "HOD" else full_name,
                "name": full_name,
                "employee_id": tp.employee_id,
                "role": user_role,
                "department_id": tp.department_id,
                "department_name": tp_dept.name if tp_dept else "",
                "department_code": tp_dept.code if tp_dept else "",
                "is_cross_department": is_cross_dept,
                "assigned_subjects": all_subjs,
                "context_subjects": ctx_subjs,
                "context_subjects_label": _format_subjects_label(ctx_subjs),
            }
        )
    return results


def _notify_target_hod_for_cross_dept_sub(sub_obj, actor_user):
    """Routes a Draft cross-department substitution notification to the chosen substitute's HOD."""
    if not sub_obj or not sub_obj.is_cross_department or not sub_obj.target_department_id:
        return
    sub_t = sub_obj.substitute_teacher
    sub_name = (
        (sub_t.user.get_full_name() or sub_t.user.username)
        if (sub_t and sub_t.user)
        else "Faculty"
    )
    req_dept = getattr(getattr(sub_obj.leave_request, "requester", None), "department", None)
    req_dept_name = req_dept.name if req_dept else "Another Department"
    req_user = getattr(getattr(sub_obj.leave_request, "requester", None), "user", None)
    absent_name = (req_user.get_full_name() or req_user.username) if req_user else "Faculty"
    title = "Cross-Department Substitution Request (Draft)"
    msg = (
        f"{req_dept_name} requested {sub_name} as substitute for {absent_name} on "
        f"{sub_obj.date.isoformat()} (Period {sub_obj.period}, {sub_obj.subject_name or 'Class'}). "
        f"Review in Pending Approvals -> Cross-Department Approvals to activate."
    )
    for hu in _resolve_department_hod_users(sub_obj.target_department_id):
        _send_notification(
            recipient=hu,
            sender=actor_user,
            title=title,
            message=msg,
            due_date=sub_obj.date,
        )


def _assign_substitute_on_row(lr, sub_obj, new_teacher_id, actor_user):
    """
    Validates availability and updates a FacultyLeaveSubstitution row.
    Same-department selections activate immediately (ACTIVE); cross-department selections
    persist as DRAFT and route to the chosen faculty's HOD for approval.
    """
    requester_profile = lr.requester
    if new_teacher_id in [None, "", "none"]:
        base_slot = _find_matching_base_slot(requester_profile, sub_obj.date, sub_obj.period, sub_obj.class_name)
        if base_slot and sub_obj.substitute_teacher_id and base_slot.substitute_teacher_id == sub_obj.substitute_teacher_id:
            base_slot.substitute_teacher = None
            base_slot.save(update_fields=["substitute_teacher"])
        sub_obj.substitute_teacher = None
        sub_obj.is_cross_department = False
        sub_obj.target_department = None
        sub_obj.substitution_status = FacultyLeaveSubstitution.SubstitutionStatusChoices.ACTIVE
        sub_obj.target_hod_status = ""
        sub_obj.target_hod_reviewed_by = None
        sub_obj.target_hod_reviewed_at = None
        sub_obj.timetable_synced = False
        sub_obj.notified_at = None
        sub_obj.save()
        return None

    try:
        tid_int = int(new_teacher_id)
    except (TypeError, ValueError):
        return Response({"detail": "Invalid substitute_teacher_id."}, status=status.HTTP_400_BAD_REQUEST)

    free_all = _get_free_teachers_for_slot(
        requester_profile,
        sub_obj.date,
        sub_obj.period,
        exclude_leave_id=lr.id,
        include_all_departments=True,
    )
    free_ids = {t["id"] for t in free_all}
    if tid_int != sub_obj.substitute_teacher_id and tid_int not in free_ids:
        return Response(
            {
                "detail": (
                    f"Selected substitute is not free on {sub_obj.date.isoformat()} "
                    f"Period {sub_obj.period}."
                )
            },
            status=status.HTTP_400_BAD_REQUEST,
        )

    sub_teacher = get_object_or_404(TeacherProfile.objects.select_related("user", "department"), pk=tid_int, is_active=True)
    req_dept_id = getattr(requester_profile, "department_id", None)
    is_cross = bool(req_dept_id and sub_teacher.department_id and sub_teacher.department_id != req_dept_id)

    teacher_changed = (sub_obj.substitute_teacher_id != sub_teacher.id)
    if teacher_changed and sub_obj.substitute_teacher_id:
        base_slot = _find_matching_base_slot(requester_profile, sub_obj.date, sub_obj.period, sub_obj.class_name)
        if base_slot and base_slot.substitute_teacher_id == sub_obj.substitute_teacher_id:
            base_slot.substitute_teacher = None
            base_slot.save(update_fields=["substitute_teacher"])

    sub_obj.substitute_teacher = sub_teacher
    if is_cross:
        sub_obj.is_cross_department = True
        sub_obj.target_department = sub_teacher.department
        if teacher_changed or sub_obj.target_hod_status == ApprovalStatusChoices.REJECTED:
            sub_obj.substitution_status = FacultyLeaveSubstitution.SubstitutionStatusChoices.DRAFT
            sub_obj.target_hod_status = ApprovalStatusChoices.PENDING
            sub_obj.target_hod_reviewed_by = None
            sub_obj.target_hod_reviewed_at = None
            sub_obj.timetable_synced = False
            sub_obj.notified_at = None
    else:
        sub_obj.is_cross_department = False
        sub_obj.target_department = None
        sub_obj.substitution_status = FacultyLeaveSubstitution.SubstitutionStatusChoices.ACTIVE
        sub_obj.target_hod_status = ""
        sub_obj.target_hod_reviewed_by = None
        sub_obj.target_hod_reviewed_at = None

    sub_obj.save()
    if is_cross and (teacher_changed or sub_obj.target_hod_status == ApprovalStatusChoices.PENDING):
        _notify_target_hod_for_cross_dept_sub(sub_obj, actor_user)
    return None


def _resolve_sub_record_context(requester_profile, sub, active_slots_by_key=None, hist_slots_by_key=None, requester_tas=None):
    """
    Resolves (matched_slot, ac, subject_obj, sem_num, yr_num) accurately from active TimetableSlots,
    requester's TeacherAssignments, and historical TimetableSlots without mismatched subject/semester fallback.
    """
    day_code = DAY_TO_CODE.get(sub.date.weekday(), "") if sub.date else ""
    req_id = getattr(requester_profile, "id", None)

    matched_slot = None
    if active_slots_by_key is not None and req_id and day_code:
        cands = active_slots_by_key.get((req_id, day_code, sub.period), [])
        if cands:
            matched_slot = next((c for c in cands if sub.class_name and str(c.academic_class) == sub.class_name), None) or cands[0]
    elif requester_profile:
        matched_slot = _find_matching_base_slot(requester_profile, sub.date, sub.period, sub.class_name)

    matched_ta = matched_slot.teacher_assignment if (matched_slot and matched_slot.teacher_assignment) else None
    raw_name = (sub.subject_name or "").strip().lower()

    if not matched_ta and requester_tas and raw_name:
        ta_cands = [t for t in requester_tas if t.subject and (t.subject.name or "").strip().lower() == raw_name]
        if ta_cands:
            matched_ta = next((t for t in ta_cands if sub.class_name and str(t.academic_class) == sub.class_name), None) or ta_cands[0]

    if not matched_slot and hist_slots_by_key is not None and req_id and day_code:
        hcands = hist_slots_by_key.get((req_id, day_code, sub.period), [])
        if hcands:
            matched_slot = next((c for c in hcands if sub.class_name and str(c.academic_class) == sub.class_name), None) or hcands[0]
            if not matched_ta and matched_slot.teacher_assignment:
                matched_ta = matched_slot.teacher_assignment

    ac = None
    if matched_slot and matched_slot.academic_class:
        ac = matched_slot.academic_class
    elif matched_ta and matched_ta.academic_class:
        ac = matched_ta.academic_class

    subject_obj = None
    if matched_ta and matched_ta.subject:
        subject_obj = matched_ta.subject
    elif matched_slot and matched_slot.course_basket_item and getattr(matched_slot.course_basket_item, "subject", None):
        subject_obj = matched_slot.course_basket_item.subject

    sem_num = None
    cbi = None
    if matched_ta and matched_ta.course_basket_item:
        cbi = matched_ta.course_basket_item
    elif matched_slot and matched_slot.course_basket_item:
        cbi = matched_slot.course_basket_item

    if cbi and getattr(cbi, "course_basket", None) and cbi.course_basket.semester_number:
        sem_num = int(cbi.course_basket.semester_number)
    elif subject_obj and getattr(subject_obj, "semester_number", None):
        sem_num = int(subject_obj.semester_number)
    elif ac and getattr(ac, "active_semester", None):
        sem_num = int(ac.active_semester)

    yr_num = ((sem_num - 1) // 2 + 1) if sem_num else (ac.year_number if ac else None)
    return matched_slot, ac, subject_obj, sem_num, yr_num


def _serialize_leave_request(lr, include_free_teachers=False):
    subs = []
    requester_tas = []
    hist_slots_by_key = {}
    if lr.requester_id:
        requester_tas = list(
            TeacherAssignment.objects.filter(teacher_id=lr.requester_id, is_active=True)
            .select_related("subject", "academic_class__academic_year", "course_basket_item__course_basket")
        )
        for hs in TimetableSlot.objects.filter(
            is_active=False,
            teacher_assignment__teacher_id=lr.requester_id,
        ).select_related(
            "period", "academic_class__academic_year", "teacher_assignment__subject", "teacher_assignment__course_basket_item__course_basket"
        ):
            if hs.period:
                hist_slots_by_key.setdefault((lr.requester_id, hs.period.day_of_week, hs.period.period_number), []).append(hs)

    for sub in lr.substitutions.select_related("substitute_teacher__user", "substitute_teacher__department", "target_department").order_by("date", "period"):
        day_code = DAY_TO_CODE.get(sub.date.weekday(), "")
        matched_slot, ac, subject_obj, sem_num, yr_num = _resolve_sub_record_context(
            lr.requester, sub, hist_slots_by_key=hist_slots_by_key, requester_tas=requester_tas
        )
        yr_display = _format_year_display(yr_num) if yr_num else ""
        ys_label = (
            f"{yr_display} · Sem {sem_num}"
            if (yr_display and sem_num)
            else (f"Sem {sem_num}" if sem_num else yr_display)
        )
        resolved_sub_name = (sub.subject_name or "").strip() or (subject_obj.name.strip() if subject_obj and subject_obj.name else "")
        resolved_sub_code = (subject_obj.code.strip() if subject_obj and getattr(subject_obj, "code", None) else "")
        resolved_cls_name = (sub.class_name or "").strip() or (str(ac) if ac else "")

        sub_dept = getattr(sub.substitute_teacher, "department", None) if sub.substitute_teacher else None
        sub_item = {
            "id": sub.id,
            "date": sub.date.isoformat(),
            "day_code": day_code,
            "day_name": CODE_TO_DAY_NAME.get(day_code, day_code),
            "period": sub.period,
            "slot_key": sub.slot_key,
            "subject_name": resolved_sub_name,
            "subject_code": resolved_sub_code,
            "class_name": resolved_cls_name,
            "year_number": yr_num,
            "year_display": yr_display,
            "semester_number": sem_num,
            "year_semester_label": ys_label,
            "substitute_teacher_id": sub.substitute_teacher_id,
            "teacher_name": (
                (sub.substitute_teacher.user.get_full_name() or sub.substitute_teacher.user.username)
                if (sub.substitute_teacher and sub.substitute_teacher.user)
                else None
            ),
            "substitute_department_id": sub.substitute_teacher.department_id if sub.substitute_teacher else None,
            "substitute_department_name": sub_dept.name if sub_dept else "",
            "is_cross_department": bool(sub.is_cross_department),
            "target_department_id": sub.target_department_id,
            "target_department_name": sub.target_department.name if sub.target_department else "",
            "substitution_status": sub.substitution_status,
            "target_hod_status": sub.target_hod_status,
            "timetable_synced": sub.timetable_synced,
            "notified_at": sub.notified_at.isoformat() if sub.notified_at else None,
        }
        if include_free_teachers and lr.requester:
            sub_item["free_teachers"] = _get_free_teachers_for_slot(
                lr.requester,
                sub.date,
                sub.period,
                exclude_leave_id=lr.id,
                academic_class=ac,
                semester_number=sem_num,
            )
        subs.append(sub_item)

    from accounts.principal_portal_helpers import resolve_department_academic_level

    req_user = lr.requester.user if lr.requester else None
    dept = lr.requester.department if (lr.requester and lr.requester.department) else None
    resolved_lvl = (
        resolve_department_academic_level(dept)
        if dept
        else (getattr(lr, "academic_level", None) or getattr(lr.requester, "academic_level", None) or "UG")
    )
    return {
        "id": lr.id,
        "requester_id": lr.requester_id,
        "requester_name": (req_user.get_full_name() or req_user.username) if req_user else "",
        "requester_employee_id": lr.requester.employee_id if lr.requester else "",
        "department_id": dept.id if dept else None,
        "department_code": dept.code if dept else "",
        "department_name": dept.name if dept else "",
        "academic_level": resolved_lvl,
        "from_date": lr.from_date.isoformat(),
        "to_date": lr.to_date.isoformat(),
        "days": float(lr.days),
        "duration_type": getattr(lr, "duration_type", LeaveDurationChoices.FULL_DAY),
        "duration_type_label": lr.get_duration_type_display() if hasattr(lr, "get_duration_type_display") else "Full Day",
        "half_day_session": getattr(lr, "half_day_session", "") or "",
        "half_day_session_label": lr.get_half_day_session_display() if hasattr(lr, "get_half_day_session_display") else "",
        "start_time": lr.start_time.strftime("%H:%M") if getattr(lr, "start_time", None) else None,
        "end_time": lr.end_time.strftime("%H:%M") if getattr(lr, "end_time", None) else None,
        "time_window_label": (
            f"{lr.start_time.strftime('%H:%M')}–{lr.end_time.strftime('%H:%M')}"
            if getattr(lr, "start_time", None) and getattr(lr, "end_time", None)
            else ("Full Day" if getattr(lr, "duration_type", LeaveDurationChoices.FULL_DAY) == LeaveDurationChoices.FULL_DAY else "")
        ),
        "leave_type": lr.leave_type,
        "leave_type_label": lr.get_leave_type_display(),
        "reason": lr.reason,
        "hod_status": lr.hod_status,
        "hod_reviewed_at": lr.hod_reviewed_at.isoformat() if lr.hod_reviewed_at else None,
        "principal_status": lr.principal_status,
        "principal_reviewed_at": lr.principal_reviewed_at.isoformat() if lr.principal_reviewed_at else None,
        "substitutes": subs,
        "created_at": lr.created_at.isoformat() if lr.created_at else None,
    }


def _find_matching_base_slot(requester_profile, sub_date, period_num, class_name=""):
    day_code = DAY_TO_CODE.get(sub_date.weekday())
    if not day_code:
        return None
    qs = TimetableSlot.objects.filter(
        is_active=True,
        period__day_of_week=day_code,
        period__period_number=period_num,
    ).filter(
        Q(teacher_assignment__teacher=requester_profile, teacher_assignment__is_active=True) |
        Q(substitute_teacher=requester_profile)
    ).select_related("period", "academic_class", "teacher_assignment", "classroom")
    if class_name:
        matched = next((s for s in qs if str(s.academic_class) == class_name), None)
        if matched:
            return matched
    return qs.first()


def _apply_hod_approval_effects(leave_request, hod_user):
    now = timezone.now()
    confirmed_summary = []

    for sub in leave_request.substitutions.select_related("substitute_teacher__user"):
        # Cross-department substitutions stay in Draft and must NOT sync/activate until Target HOD approves.
        is_pending_or_rejected_cross = bool(
            sub.is_cross_department
            and (
                sub.substitution_status != FacultyLeaveSubstitution.SubstitutionStatusChoices.ACTIVE
                or sub.target_hod_status != ApprovalStatusChoices.APPROVED
            )
        )
        base_slot = _find_matching_base_slot(
            leave_request.requester, sub.date, sub.period, sub.class_name
        )
        if is_pending_or_rejected_cross:
            if base_slot and sub.substitute_teacher_id and base_slot.substitute_teacher_id == sub.substitute_teacher_id:
                base_slot.substitute_teacher = None
                base_slot.save(update_fields=["substitute_teacher"])
            if sub.timetable_synced:
                sub.timetable_synced = False
                sub.save(update_fields=["timetable_synced"])
            continue

        if base_slot:
            base_slot.substitute_teacher = sub.substitute_teacher
            base_slot.save(update_fields=["substitute_teacher"])

        if not sub.substitute_teacher:
            sub.timetable_synced = bool(base_slot)
            sub.save(update_fields=["timetable_synced"])
            continue

        detail_text = f"{sub.class_name} {sub.subject_name}".strip()
        msg = (
            f"You have been assigned substitute duty on {sub.date.isoformat()} "
            f"(Period {sub.period})"
            + (f" for {detail_text}." if detail_text else ".")
        )
        # Clear any stale unassigned/superseded substitute notification for the same date & period
        Notification.objects.filter(
            notification_type=Notification.NotificationType.SYSTEM,
            title="Substitute Class Assigned",
            is_read=False,
            message__icontains=sub.date.isoformat(),
        ).filter(
            message__icontains=f"(Period {sub.period})"
        ).exclude(
            recipient=sub.substitute_teacher.user
        ).update(is_read=True)

        existing_sub_notif = Notification.objects.filter(
            recipient=sub.substitute_teacher.user,
            notification_type=Notification.NotificationType.SYSTEM,
            title="Substitute Class Assigned",
            is_read=False,
            message__icontains=sub.date.isoformat(),
        ).filter(message__icontains=f"(Period {sub.period})").exists()

        if not existing_sub_notif:
            _send_notification(
                recipient=sub.substitute_teacher.user,
                sender=hod_user,
                title="Substitute Class Assigned",
                message=msg,
                due_date=sub.date,
            )

        sub_name = (
            sub.substitute_teacher.user.get_full_name() or sub.substitute_teacher.user.username
            if sub.substitute_teacher.user
            else f"Faculty #{sub.substitute_teacher_id}"
        )
        confirmed_summary.append(f"{sub.date.isoformat()} P{sub.period}: {sub_name}")

        sub.timetable_synced = True
        sub.notified_at = now
        sub.save(update_fields=["timetable_synced", "notified_at"])

    # Clear pending HOD leave-request alerts for this leave once approved
    if leave_request.requester and leave_request.requester.user:
        req_user = leave_request.requester.user
        Notification.objects.filter(
            sender=req_user,
            notification_type=Notification.NotificationType.SYSTEM,
            title="New Faculty Leave Request",
            is_read=False,
        ).update(is_read=True)

        sub_detail = (
            " Confirmed substitutes: " + "; ".join(confirmed_summary)
            if confirmed_summary
            else ""
        )
        _send_notification(
            recipient=leave_request.requester.user,
            sender=hod_user,
            title="Leave Request Approved",
            message=(
                f"Your {leave_request.get_leave_type_display()} from {leave_request.from_date} "
                f"to {leave_request.to_date} has been approved by HOD.{sub_detail}"
            ),
            due_date=leave_request.to_date,
        )


def _clear_leave_substitutions_from_timetable(leave_request):
    for sub in leave_request.substitutions.all():
        base_slot = _find_matching_base_slot(
            leave_request.requester, sub.date, sub.period, sub.class_name
        )
        if base_slot and sub.substitute_teacher_id and base_slot.substitute_teacher_id == sub.substitute_teacher_id:
            base_slot.substitute_teacher = None
            base_slot.save(update_fields=["substitute_teacher"])
        if sub.timetable_synced:
            sub.timetable_synced = False
            sub.save(update_fields=["timetable_synced"])


class FacultyLeaveBalanceView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        profile = _get_teacher_profile(request.user)
        if not profile:
            return Response({"detail": "Active faculty profile not found."}, status=status.HTTP_404_NOT_FOUND)

        summary = compute_teacher_leave_summary(profile)
        workload = compute_teacher_working_hours(profile)
        payload = dict(summary.get("by_type", {}))
        payload["summary"] = {
            k: v for k, v in summary.items() if k != "by_type"
        }
        payload["workload"] = workload
        return Response(payload, status=status.HTTP_200_OK)


class FacultyLeaveAffectedPeriodsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        profile = _get_teacher_profile(request.user)
        if not profile:
            return Response({"detail": "Active faculty profile not found."}, status=status.HTTP_404_NOT_FOUND)

        from_str = request.query_params.get("from_date")
        to_str = request.query_params.get("to_date")
        if not from_str or not to_str:
            return Response(
                {"detail": "from_date and to_date are required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            start_d = dt_date.fromisoformat(from_str)
            end_d = dt_date.fromisoformat(to_str)
        except ValueError:
            return Response(
                {"detail": "Dates must be in YYYY-MM-DD format."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if end_d < start_d:
            return Response(
                {"detail": "to_date cannot be earlier than from_date."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        duration_type, half_session, w_start, w_end, timing_err = _resolve_leave_time_window(
            request.query_params.get("duration_type"),
            request.query_params.get("half_day_session"),
            request.query_params.get("start_time"),
            request.query_params.get("end_time"),
        )
        if timing_err:
            return Response({"detail": timing_err}, status=status.HTTP_400_BAD_REQUEST)

        if duration_type == LeaveDurationChoices.HALF_DAY:
            end_d = start_d

        slots_by_day = {}
        user_slots = (
            TimetableSlot.objects.filter(is_active=True)
            .filter(
                Q(teacher_assignment__teacher=profile, teacher_assignment__is_active=True) |
                Q(substitute_teacher=profile)
            )
            .select_related(
                "period",
                "academic_class__academic_year",
                "teacher_assignment__subject",
                "teacher_assignment__course_basket_item__course_basket",
                "course_basket_item__course_basket",
                "classroom",
            )
            .order_by("period__period_number")
        )
        for slot in user_slots:
            if slot.period:
                if duration_type == LeaveDurationChoices.HALF_DAY and not _period_overlaps_window(slot.period, w_start, w_end):
                    continue
                slots_by_day.setdefault(slot.period.day_of_week, []).append(slot)

        periods = []
        seen_keys = set()
        for day in _iter_dates(start_d, end_d):
            day_code = DAY_TO_CODE.get(day.weekday())
            for slot in slots_by_day.get(day_code, []):
                p_num = slot.period.period_number
                slot_key = f"{day.isoformat()}-P{p_num}"
                if slot_key in seen_keys:
                    continue
                seen_keys.add(slot_key)

                sub = (
                    slot.teacher_assignment.subject
                    if (slot.teacher_assignment and slot.teacher_assignment.subject)
                    else None
                )
                ac = slot.academic_class
                sem_num = _resolve_assignment_semester_number(slot.teacher_assignment)
                if sem_num is None and slot.course_basket_item and getattr(slot.course_basket_item, "course_basket", None):
                    sem_num = slot.course_basket_item.course_basket.semester_number
                if sem_num is None and ac:
                    sem_num = ac.active_semester
                yr_num = ((int(sem_num) - 1) // 2 + 1) if sem_num else (ac.year_number if ac else None)
                yr_display = _format_year_display(yr_num) if yr_num else ""
                ys_label = (
                    f"{yr_display} · Sem {sem_num}"
                    if (yr_display and sem_num)
                    else (f"Sem {sem_num}" if sem_num else yr_display)
                )

                start_str = slot.period.start_time.strftime("%H:%M") if slot.period.start_time else ""
                end_str = slot.period.end_time.strftime("%H:%M") if slot.period.end_time else ""
                periods.append(
                    {
                        "slot_key": slot_key,
                        "date": day.isoformat(),
                        "day_code": day_code,
                        "day_name": CODE_TO_DAY_NAME.get(day_code, day_code),
                        "period": p_num,
                        "period_label": f"Period {p_num}",
                        "start_time": start_str,
                        "end_time": end_str,
                        "time_label": f"{start_str}–{end_str}" if (start_str and end_str) else f"Period {p_num}",
                        "subject_id": sub.id if sub else None,
                        "subject_code": sub.code if sub else "",
                        "subject_name": sub.name if sub else "",
                        "class_id": ac.id if ac else None,
                        "class_name": str(ac) if ac else "",
                        "year_number": yr_num,
                        "year_display": yr_display,
                        "semester_number": sem_num,
                        "year_semester_label": ys_label,
                        "classroom": slot.classroom.room_number if slot.classroom else "",
                        "free_teachers": _get_free_teachers_for_slot(
                            profile,
                            day,
                            p_num,
                            academic_class=ac,
                            semester_number=sem_num,
                        ),
                    }
                )

        other_depts = [
            {"id": d.id, "name": d.name, "code": d.code}
            for d in Department.objects.filter(is_active=True).exclude(pk=profile.department_id).order_by("name")
        ] if profile.department_id else []
        return Response(
            {
                "periods": periods,
                "other_departments": other_depts,
                "duration_type": duration_type,
                "half_day_session": half_session,
                "start_time": w_start.strftime("%H:%M") if w_start else None,
                "end_time": w_end.strftime("%H:%M") if w_end else None,
            },
            status=status.HTTP_200_OK,
        )


class FacultyLeaveCrossDeptTeachersView(APIView):
    """
    GET /api/v1/faculty/leaves/cross-department-teachers/?date=YYYY-MM-DD&period=1&department_id=...&leave_request_id=...
    Returns active external departments and free faculty members in that department for a given slot.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        date_str = request.query_params.get("date")
        period_raw = request.query_params.get("period")
        dept_id = request.query_params.get("department_id")
        exclude_leave_id = request.query_params.get("leave_request_id") or request.query_params.get("exclude_leave_id")

        requester_profile = None
        if exclude_leave_id and str(exclude_leave_id).isdigit():
            lr = FacultyLeaveRequest.objects.select_related("requester__department").filter(pk=int(exclude_leave_id)).first()
            if lr:
                requester_profile = lr.requester
        if not requester_profile:
            requester_profile = _get_teacher_profile(request.user)
        if not requester_profile:
            return Response({"detail": "Active faculty profile not found."}, status=status.HTTP_404_NOT_FOUND)

        try:
            target_date = dt_date.fromisoformat(str(date_str))
            period_num = int(period_raw)
        except (TypeError, ValueError):
            return Response({"detail": "Valid date (YYYY-MM-DD) and period are required."}, status=status.HTTP_400_BAD_REQUEST)

        other_depts_qs = Department.objects.filter(is_active=True).order_by("name")
        if requester_profile.department_id:
            other_depts_qs = other_depts_qs.exclude(pk=requester_profile.department_id)
        departments = [{"id": d.id, "name": d.name, "code": d.code} for d in other_depts_qs]

        if not dept_id:
            return Response({"departments": departments, "free_teachers": []}, status=status.HTTP_200_OK)

        free_teachers = _get_free_teachers_for_slot(
            requester_profile,
            target_date,
            period_num,
            exclude_leave_id=int(exclude_leave_id) if exclude_leave_id and str(exclude_leave_id).isdigit() else None,
            department_id=dept_id,
            include_all_departments=True,
        )
        return Response({"departments": departments, "free_teachers": free_teachers}, status=status.HTTP_200_OK)


class FacultyLeaveRequestsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        profile = _get_teacher_profile(request.user)
        if not profile:
            return Response({"detail": "Active faculty profile not found."}, status=status.HTTP_404_NOT_FOUND)

        qs = FacultyLeaveRequest.objects.filter(requester=profile).prefetch_related(
            "substitutions__substitute_teacher__user"
        )
        return Response([_serialize_leave_request(lr) for lr in qs], status=status.HTTP_200_OK)

    def post(self, request):
        profile = _get_teacher_profile(request.user)
        if not profile:
            return Response({"detail": "Active faculty profile not found."}, status=status.HTTP_404_NOT_FOUND)

        from_str = request.data.get("from_date")
        to_str = request.data.get("to_date")
        leave_type = str(request.data.get("leave_type") or "").upper()
        reason = str(request.data.get("reason") or "").strip()
        substitutions_in = request.data.get("substitutions") or []

        duration_type, half_session, w_start, w_end, timing_err = _resolve_leave_time_window(
            request.data.get("duration_type"),
            request.data.get("half_day_session"),
            request.data.get("start_time"),
            request.data.get("end_time"),
        )
        if timing_err:
            return Response({"detail": timing_err}, status=status.HTTP_400_BAD_REQUEST)

        try:
            start_d = dt_date.fromisoformat(str(from_str))
            end_d = dt_date.fromisoformat(str(to_str))
        except (TypeError, ValueError):
            return Response(
                {"detail": "Valid from_date and to_date (YYYY-MM-DD) are required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if end_d < start_d:
            return Response(
                {"detail": "to_date cannot be earlier than from_date."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if duration_type == LeaveDurationChoices.HALF_DAY and start_d != end_d:
            return Response(
                {"detail": "Half-day leave must apply to a single date (From Date and To Date must match)."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if leave_type not in LeaveTypeChoices.values:
            return Response(
                {"detail": "Invalid leave_type."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if not reason:
            return Response(
                {"detail": "Reason is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        computed_days = Decimal("0.5") if duration_type == LeaveDurationChoices.HALF_DAY else Decimal(str((end_d - start_d).days + 1))
        if "days" in request.data and request.data["days"] is not None:
            try:
                submitted_days = Decimal(str(request.data["days"]))
                if submitted_days != computed_days:
                    return Response(
                        {"detail": f"Days mismatch: expected {computed_days}."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
            except (InvalidOperation, TypeError, ValueError):
                return Response({"detail": "Invalid days value."}, status=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            lr = FacultyLeaveRequest.objects.create(
                requester=profile,
                from_date=start_d,
                to_date=end_d,
                days=computed_days,
                duration_type=duration_type,
                half_day_session=half_session,
                start_time=w_start,
                end_time=w_end,
                leave_type=leave_type,
                reason=reason,
                hod_status=ApprovalStatusChoices.PENDING,
                principal_status=ApprovalStatusChoices.PENDING,
            )

            for item in substitutions_in:
                try:
                    sub_date = dt_date.fromisoformat(str(item.get("date")))
                    period_num = int(item.get("period"))
                except (TypeError, ValueError):
                    continue

                if sub_date < start_d or sub_date > end_d:
                    transaction.set_rollback(True)
                    return Response(
                        {"detail": f"Substitution date {sub_date.isoformat()} falls outside leave range."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

                base_slot = _find_matching_base_slot(profile, sub_date, period_num, item.get("class_name") or "")
                if duration_type == LeaveDurationChoices.HALF_DAY and base_slot and base_slot.period:
                    if not _period_overlaps_window(base_slot.period, w_start, w_end):
                        continue
                resolved_sub_name = item.get("subject_name") or (
                    base_slot.teacher_assignment.subject.name
                    if base_slot and base_slot.teacher_assignment and base_slot.teacher_assignment.subject
                    else ""
                )
                resolved_cls_name = item.get("class_name") or (
                    str(base_slot.academic_class) if base_slot and base_slot.academic_class else ""
                )

                sub_obj, _ = FacultyLeaveSubstitution.objects.update_or_create(
                    leave_request=lr,
                    date=sub_date,
                    period=period_num,
                    defaults={
                        "slot_key": item.get("slot_key") or f"{sub_date.isoformat()}-P{period_num}",
                        "subject_name": resolved_sub_name,
                        "class_name": resolved_cls_name,
                    },
                )
                err_resp = _assign_substitute_on_row(lr, sub_obj, item.get("substitute_teacher_id"), request.user)
                if err_resp is not None:
                    transaction.set_rollback(True)
                    return err_resp

            if profile.department_id:
                requester_name = request.user.get_full_name() or request.user.username
                window_note = (
                    f", Half Day ({w_start.strftime('%H:%M')}–{w_end.strftime('%H:%M')})"
                    if duration_type == LeaveDurationChoices.HALF_DAY and w_start and w_end
                    else ""
                )
                for hu in _resolve_department_hod_users(profile.department_id):
                    _send_notification(
                        recipient=hu,
                        sender=request.user,
                        title="New Faculty Leave Request",
                        message=(
                            f"{requester_name} requested {lr.get_leave_type_display()} "
                            f"({float(lr.days):g} day(s){window_note}, {lr.from_date} to {lr.to_date})."
                        ),
                        due_date=lr.to_date,
                    )

        return Response(_serialize_leave_request(lr, include_free_teachers=True), status=status.HTTP_201_CREATED)


class FacultyLeaveDetailView(APIView):
    """
    GET /api/v1/faculty/leaves/<int:pk>/
    Strictly resolves a single FacultyLeaveRequest by primary key within authorized scope.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        lr = get_object_or_404(
            FacultyLeaveRequest.objects.select_related(
                "requester__user", "requester__department"
            ).prefetch_related("substitutions__substitute_teacher__user"),
            pk=pk,
        )
        role = str(getattr(request.user, "role", "") or "").upper()
        is_admin = role == "ADMIN" or request.user.is_superuser
        is_requester = bool(lr.requester and lr.requester.user_id == request.user.id)

        if not (is_admin or role == "PRINCIPAL" or is_requester):
            if role == "HOD":
                hod_dept_ids = _resolve_user_hod_department_ids(request.user)
                if not lr.requester.department_id or lr.requester.department_id not in hod_dept_ids:
                    return Response(
                        {"detail": "You can only view leave requests within your department."},
                        status=status.HTTP_403_FORBIDDEN,
                    )
            else:
                return Response(
                    {"detail": "You are not authorized to inspect this leave request."},
                    status=status.HTTP_403_FORBIDDEN,
                )

        return Response(_serialize_leave_request(lr, include_free_teachers=True), status=status.HTTP_200_OK)


class FacultyLeaveHodActionView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        role = str(getattr(request.user, "role", "") or "").upper()
        is_admin = role == "ADMIN" or request.user.is_superuser
        if role != "HOD" and not is_admin:
            return Response({"detail": "Only HOD or Admin can perform HOD-stage leave actions."}, status=status.HTTP_403_FORBIDDEN)

        with transaction.atomic():
            lr = get_object_or_404(
                FacultyLeaveRequest.objects.select_for_update().select_related(
                    "requester__department", "requester__user"
                ),
                pk=pk,
            )

            if not is_admin:
                hod_dept_ids = _resolve_user_hod_department_ids(request.user)
                if not lr.requester.department_id or lr.requester.department_id not in hod_dept_ids:
                    return Response(
                        {"detail": "You can only approve leaves for your own department."},
                        status=status.HTTP_403_FORBIDDEN,
                    )

            decision = str(request.data.get("decision") or "APPROVED").upper()
            now = timezone.now()

            if decision == "REJECTED":
                lr.hod_status = ApprovalStatusChoices.REJECTED
                lr.principal_status = ApprovalStatusChoices.REJECTED
                lr.hod_reviewed_by = request.user
                lr.hod_reviewed_at = now
                lr.save()
                _clear_leave_substitutions_from_timetable(lr)
                if lr.requester and lr.requester.user:
                    Notification.objects.filter(
                        sender=lr.requester.user,
                        notification_type=Notification.NotificationType.SYSTEM,
                        title="New Faculty Leave Request",
                        is_read=False,
                    ).update(is_read=True)
                    _send_notification(
                        recipient=lr.requester.user,
                        sender=request.user,
                        title="Leave Request Rejected",
                        message=(
                            f"Your {lr.get_leave_type_display()} ({lr.from_date} to {lr.to_date}) "
                            f"was rejected by HOD."
                        ),
                        due_date=lr.to_date,
                    )
                return Response(_serialize_leave_request(lr, include_free_teachers=True), status=status.HTTP_200_OK)

            subs_payload = request.data.get("substitutions")
            if isinstance(subs_payload, list):
                for item in subs_payload:
                    sub_id = item.get("id")
                    sub_qs = FacultyLeaveSubstitution.objects.filter(leave_request=lr)
                    sub = (
                        sub_qs.filter(pk=sub_id).first()
                        if sub_id
                        else sub_qs.filter(date=item.get("date"), period=item.get("period")).first()
                    )
                    if not sub:
                        continue

                    err_resp = _assign_substitute_on_row(lr, sub, item.get("substitute_teacher_id"), request.user)
                    if err_resp is not None:
                        transaction.set_rollback(True)
                        return err_resp

            lr.hod_status = ApprovalStatusChoices.APPROVED
            lr.principal_status = ApprovalStatusChoices.PENDING
            lr.hod_reviewed_by = request.user
            lr.hod_reviewed_at = now
            lr.save()

            _apply_hod_approval_effects(lr, request.user)

            principals = CustomUser.objects.filter(role=CustomUser.Role.PRINCIPAL, is_active=True)
            req_name = (
                (lr.requester.user.get_full_name() or lr.requester.user.username)
                if (lr.requester and lr.requester.user)
                else ""
            )
            for p_user in principals:
                _send_notification(
                    recipient=p_user,
                    sender=request.user,
                    title="Leave Approved by HOD — Principal Review",
                    message=(
                        f"Leave request #{lr.id} for {req_name} "
                        f"({lr.from_date} to {lr.to_date}) is approved by HOD and awaiting Principal approval."
                    ),
                    due_date=lr.to_date,
                )

        return Response(_serialize_leave_request(lr, include_free_teachers=True), status=status.HTTP_200_OK)


class FacultyLeaveHodListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        role = str(getattr(request.user, "role", "") or "").upper()
        is_admin = role == "ADMIN" or request.user.is_superuser
        from common.utils import resolve_principal_scoped_department
        from accounts.principal_portal_helpers import (
            normalize_academic_level_param,
            resolve_department_academic_level,
        )

        raw_lvl = request.query_params.get("academic_level") or request.query_params.get("level")
        level_param = normalize_academic_level_param(raw_lvl, allow_all=True) if raw_lvl not in (None, "") else "ALL"
        if level_param == "__INVALID__":
            return Response(
                {"detail": "academic_level must be 'UG', 'PG', or 'ALL'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        scoped_principal_dept = resolve_principal_scoped_department(request.user, request=request) if role == "PRINCIPAL" else None
        if role not in ("HOD", "PRINCIPAL") and not is_admin:
            return Response({"detail": "Only HOD or Principal can access department leave requests."}, status=status.HTTP_403_FORBIDDEN)

        qs = FacultyLeaveRequest.objects.select_related(
            "requester__user", "requester__department"
        ).prefetch_related("substitutions__substitute_teacher__user").order_by("-created_at", "-id")

        dept_filter = request.query_params.get("department_id") or (str(scoped_principal_dept.id) if scoped_principal_dept else None)
        if role == "PRINCIPAL" and dept_filter and str(dept_filter).isdigit():
            qs = qs.filter(requester__department_id=int(dept_filter))
        elif role == "HOD" and not is_admin:
            dept_ids = _resolve_user_hod_department_ids(request.user)
            if not dept_ids:
                return Response([], status=status.HTTP_200_OK)
            qs = qs.filter(requester__department_id__in=dept_ids)

        ay_id_ctx, yr_num_ctx, sem_num_ctx = _extract_academic_context_params(request)
        if any([ay_id_ctx, yr_num_ctx, sem_num_ctx]):
            ctx_tas = [
                ta
                for ta in TeacherAssignment.objects.filter(is_active=True)
                .exclude(approval_status="REJECTED")
                .select_related("academic_class", "subject", "course_basket_item__course_basket")
                if assignment_matches_academic_context(
                    ta, academic_year_id=ay_id_ctx, year_number=yr_num_ctx, semester=sem_num_ctx
                )
            ]
            ctx_teacher_ids = {ta.teacher_id for ta in ctx_tas if ta.teacher_id}
            ct_qs = AcademicClass.objects.filter(is_active=True, academic_year__is_archived=False)
            if ay_id_ctx:
                ct_qs = ct_qs.filter(academic_year_id=ay_id_ctx)
            if yr_num_ctx:
                ct_qs = ct_qs.filter(year_number=yr_num_ctx)
            for ac_row in ct_qs:
                sems_for_ac = get_admin_enabled_semesters_for_class(ac_row)
                if sem_num_ctx and sem_num_ctx not in sems_for_ac and ac_row.active_semester != sem_num_ctx:
                    continue
                if ac_row.class_teacher_id:
                    ctx_teacher_ids.add(ac_row.class_teacher_id)
            qs = qs.filter(requester_id__in=ctx_teacher_ids) if ctx_teacher_ids else qs.none()

        status_filter = request.query_params.get("status")
        if status_filter and status_filter.upper() != "ALL":
            qs = qs.filter(hod_status=status_filter.upper())

        faculty_id = request.query_params.get("faculty_id") or request.query_params.get("requester_id")
        if faculty_id and str(faculty_id).isdigit():
            qs = qs.filter(requester_id=int(faculty_id))

        from accounts.principal_portal_helpers import (
            normalize_academic_level_param,
            resolve_department_academic_level,
        )

        raw_lvl = request.query_params.get("academic_level") or request.query_params.get("level")
        level_param = normalize_academic_level_param(raw_lvl, allow_all=True) if raw_lvl not in (None, "") else "ALL"
        if level_param == "__INVALID__":
            return Response(
                {"detail": "academic_level must be 'UG', 'PG', or 'ALL'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        month_param = request.query_params.get("month")
        year_param = request.query_params.get("year")
        if month_param and str(month_param).upper() != "ALL":
            month_start, month_end, _ = _parse_month_bounds(month_param, year_param)
            qs = qs.filter(from_date__lte=month_end, to_date__gte=month_start)

        rows = list(qs)
        if level_param in ("UG", "PG"):
            rows = [
                lr for lr in rows
                if (
                    resolve_department_academic_level(lr.requester.department)
                    if (lr.requester and lr.requester.department)
                    else (getattr(lr, "academic_level", None) or getattr(lr.requester, "academic_level", None) or "UG")
                ) == level_param
            ]

        return Response(
            [_serialize_leave_request(lr, include_free_teachers=True) for lr in rows],
            status=status.HTTP_200_OK,
        )


class FacultyLeaveHodSummaryView(APIView):
    """
    GET /api/v1/faculty/leaves/hod-summary/?month=YYYY-MM&faculty_id=&status=
    Returns real department leave quotas, monthly/overall stats, and per-faculty leave + working hour metrics.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        role = str(getattr(request.user, "role", "") or "").upper()
        is_admin = role == "ADMIN" or request.user.is_superuser
        if role not in ("HOD", "PRINCIPAL") and not is_admin:
            return Response({"detail": "Only HOD, Principal, or Admin can access department leave analytics."}, status=status.HTTP_403_FORBIDDEN)

        from accounts.principal_portal_helpers import (
            normalize_academic_level_param,
            resolve_department_academic_level,
        )

        raw_lvl = request.query_params.get("academic_level") or request.query_params.get("level")
        level_param = normalize_academic_level_param(raw_lvl, allow_all=True) if raw_lvl not in (None, "") else "ALL"
        if level_param == "__INVALID__":
            return Response(
                {"detail": "academic_level must be 'UG', 'PG', or 'ALL'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        month_param = request.query_params.get("month")
        year_param = request.query_params.get("year")
        month_start, month_end, month_key = _parse_month_bounds(month_param, year_param)

        dept_ids = set()
        if role == "HOD" and not is_admin:
            dept_ids = _resolve_user_hod_department_ids(request.user)
            if not dept_ids:
                return Response({"detail": "HOD Department not assigned."}, status=status.HTTP_403_FORBIDDEN)
            teachers_qs = TeacherProfile.objects.filter(
                department_id__in=dept_ids, is_active=True
            ).select_related("user", "department")
        else:
            from common.utils import resolve_principal_scoped_department
            scoped_p = resolve_principal_scoped_department(request.user, request=request)
            dept_filter = request.query_params.get("department_id") or (str(scoped_p.id) if scoped_p else None)
            teachers_qs = TeacherProfile.objects.filter(is_active=True).select_related("user", "department")
            if dept_filter and str(dept_filter).isdigit():
                teachers_qs = teachers_qs.filter(department_id=int(dept_filter))
                dept_ids = {int(dept_filter)}

        teachers_list = list(teachers_qs.order_by("user__first_name", "user__last_name", "id"))
        if level_param in ("UG", "PG"):
            teachers_list = [
                tp for tp in teachers_list
                if (
                    resolve_department_academic_level(tp.department)
                    if tp.department
                    else (getattr(tp, "academic_level", "UG") or "UG")
                ) == level_param
            ]

        faculty_summaries = []
        dept_total_requests = 0
        dept_pending = 0
        dept_approved = 0
        dept_rejected = 0
        dept_total_days = 0
        dept_monthly_days = 0
        dept_quota_sum = 0
        has_any_quota = False

        ay_id_ctx, yr_num_ctx, sem_num_ctx = _extract_academic_context_params(request)

        for tp in teachers_list:
            lsum = compute_teacher_leave_summary(tp, month_start=month_start, month_end=month_end)
            wh = compute_teacher_working_hours(
                tp,
                academic_year_id=ay_id_ctx,
                year_number=yr_num_ctx,
                semester=sem_num_ctx,
            )
            monthly_wl = compute_teacher_monthly_workload_and_leave(
                tp, month_param=month_param, year_param=year_param
            )
            user = tp.user
            full_name = (user.get_full_name() or user.username) if user else f"Faculty #{tp.id}"
            tp_dept = getattr(tp, "department", None)
            tp_lvl = resolve_department_academic_level(tp_dept) if tp_dept else (getattr(tp, "academic_level", "UG") or "UG")

            dept_total_requests += lsum["total_requests"]
            dept_pending += lsum["pending_count"]
            dept_approved += lsum["approved_count"]
            dept_rejected += lsum["rejected_count"]
            dept_total_days += lsum["leave_taken"]
            dept_monthly_days += lsum["monthly_leave_days"]
            if lsum["total_quota"] is not None:
                has_any_quota = True
                dept_quota_sum += lsum["total_quota"]

            faculty_summaries.append(
                {
                    "requester_id": tp.id,
                    "full_name": full_name,
                    "employee_id": tp.employee_id,
                    "department_id": tp_dept.id if tp_dept else None,
                    "department_name": tp_dept.name if tp_dept else "",
                    "department_code": tp_dept.code if tp_dept else "",
                    "academic_level": tp_lvl,
                    "designation": getattr(tp, "designation", "") or ("HOD" if user and user.role == "HOD" else "Faculty"),
                    **lsum,
                    "working_hours": wh,
                    "monthly_workload": monthly_wl,
                }
            )

        primary_dept_id = next(iter(dept_ids), None)
        policies_map = _resolve_department_policy_map(primary_dept_id)
        quotas = {
            code.lower(): {
                "leave_type": code,
                "label": label,
                "monthly_quota": policies_map[code].monthly_quota if code in policies_map else None,
                "annual_quota": policies_map[code].annual_quota if code in policies_map else None,
            }
            for code, label in LeaveTypeChoices.choices
        }

        return Response(
            {
                "academic_level": level_param,
                "month": month_key,
                "quotas": quotas,
                "department_totals": {
                    "faculty_count": len(faculty_summaries),
                    "total_requests": dept_total_requests,
                    "pending_count": dept_pending,
                    "approved_count": dept_approved,
                    "rejected_count": dept_rejected,
                    "total_leave_taken": dept_total_days,
                    "monthly_leave_days": dept_monthly_days,
                    "total_quota": dept_quota_sum if has_any_quota else None,
                    "remaining_leave": max(0, dept_quota_sum - dept_total_days) if has_any_quota else None,
                },
                "faculty_summaries": faculty_summaries,
            },
            status=status.HTTP_200_OK,
        )


class FacultyLeaveQuotaPolicyView(APIView):
    """
    GET & POST /api/v1/faculty/leaves/quotas/
    Allows HOD/Admin to inspect and update monthly/annual LeaveQuotaPolicy limits in PostgreSQL.
    """
    permission_classes = [IsAuthenticated]

    def _resolve_dept(self, request):
        role = str(getattr(request.user, "role", "") or "").upper()
        is_admin = role == "ADMIN" or request.user.is_superuser
        if role != "HOD" and not is_admin:
            return None, False
        dept = resolve_safe_hod_department(request.user)
        return dept, True

    def get(self, request):
        dept, allowed = self._resolve_dept(request)
        if not allowed:
            return Response({"detail": "Only HOD or Admin can view leave quota policies."}, status=status.HTTP_403_FORBIDDEN)

        policies_map = _resolve_department_policy_map(dept.id if dept else None)
        data = [
            {
                "leave_type": code,
                "label": label,
                "monthly_quota": policies_map[code].monthly_quota if code in policies_map else None,
                "annual_quota": policies_map[code].annual_quota if code in policies_map else None,
                "department_id": dept.id if dept else None,
            }
            for code, label in LeaveTypeChoices.choices
        ]
        return Response(data, status=status.HTTP_200_OK)

    def post(self, request):
        dept, allowed = self._resolve_dept(request)
        if not allowed:
            return Response({"detail": "Only HOD or Admin can configure leave quotas."}, status=status.HTTP_403_FORBIDDEN)

        items = request.data.get("quotas")
        if not isinstance(items, list):
            items = [request.data]

        updated = []
        with transaction.atomic():
            for item in items:
                code = str(item.get("leave_type") or "").upper()
                if code not in LeaveTypeChoices.values:
                    return Response({"detail": f"Invalid leave_type '{code}'."}, status=status.HTTP_400_BAD_REQUEST)

                m_val = item.get("monthly_quota")
                a_val = item.get("annual_quota")
                try:
                    m_int = int(m_val) if m_val not in [None, ""] else None
                    a_int = int(a_val) if a_val not in [None, ""] else None
                except (TypeError, ValueError):
                    return Response({"detail": "Quota values must be non-negative integers."}, status=status.HTTP_400_BAD_REQUEST)

                if (m_int is not None and m_int < 0) or (a_int is not None and a_int < 0):
                    return Response({"detail": "Quota values cannot be negative."}, status=status.HTTP_400_BAD_REQUEST)

                pol, _ = LeaveQuotaPolicy.objects.update_or_create(
                    department=dept,
                    leave_type=code,
                    defaults={
                        "monthly_quota": m_int,
                        "annual_quota": a_int,
                        "is_active": True,
                    },
                )
                updated.append({
                    "leave_type": pol.leave_type,
                    "label": pol.get_leave_type_display(),
                    "monthly_quota": pol.monthly_quota,
                    "annual_quota": pol.annual_quota,
                })

        return Response(updated, status=status.HTTP_200_OK)


class FacultyLeavePrincipalListView(APIView):
    """
    View-only endpoint for Principal to inspect faculty leave letters/details
    (HOD-approved leaves, or all non-rejected leaves if ?all=true is passed).
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        role = str(getattr(request.user, "role", "") or "").upper()
        is_admin = role == "ADMIN" or request.user.is_superuser
        if role != "PRINCIPAL" and not is_admin:
            return Response({"detail": "Only Principal can access leave letters."}, status=status.HTTP_403_FORBIDDEN)

        qs = FacultyLeaveRequest.objects.select_related(
            "requester__user", "requester__department"
        ).prefetch_related("substitutions__substitute_teacher__user").order_by("-created_at", "-id")

        from common.utils import resolve_principal_scoped_department
        from accounts.principal_portal_helpers import (
            normalize_academic_level_param,
            resolve_department_academic_level,
        )

        level_param = normalize_academic_level_param(
            request.query_params.get("academic_level") or request.query_params.get("level"),
            allow_all=True,
        )
        if level_param == "__INVALID__":
            return Response(
                {"detail": "academic_level must be 'UG', 'PG', or 'ALL'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        scoped_dept = resolve_principal_scoped_department(request.user, request=request) if role == "PRINCIPAL" else None
        if scoped_dept:
            qs = qs.filter(requester__department=scoped_dept)

        if request.query_params.get("all") != "true":
            qs = qs.filter(hod_status=ApprovalStatusChoices.APPROVED)

        status_filter = request.query_params.get("status")
        if status_filter and status_filter.upper() != "ALL":
            qs = qs.filter(principal_status=status_filter.upper())

        rows = list(qs)
        if level_param in ("UG", "PG"):
            rows = [
                lr for lr in rows
                if (
                    resolve_department_academic_level(lr.requester.department)
                    if (lr.requester and lr.requester.department)
                    else (getattr(lr, "academic_level", None) or getattr(lr.requester, "academic_level", None) or "UG")
                ) == level_param
            ]

        return Response([_serialize_leave_request(lr) for lr in rows], status=status.HTTP_200_OK)


class FacultyLeavePrincipalActionView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        role = str(getattr(request.user, "role", "") or "").upper()
        is_admin = role == "ADMIN" or request.user.is_superuser
        if role != "PRINCIPAL" and not is_admin:
            return Response(
                {"detail": "Only Principal can perform final leave approval."},
                status=status.HTTP_403_FORBIDDEN,
            )

        with transaction.atomic():
            lr = get_object_or_404(
                FacultyLeaveRequest.objects.select_for_update(),
                pk=pk,
            )
            if lr.hod_status != ApprovalStatusChoices.APPROVED:
                return Response(
                    {"detail": "HOD approval is required before Principal approval."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            decision = str(request.data.get("decision") or "APPROVED").upper()
            lr.principal_status = (
                ApprovalStatusChoices.REJECTED
                if decision == "REJECTED"
                else ApprovalStatusChoices.APPROVED
            )
            lr.principal_reviewed_by = request.user
            lr.principal_reviewed_at = timezone.now()
            lr.save()

            if lr.principal_status == ApprovalStatusChoices.REJECTED:
                _clear_leave_substitutions_from_timetable(lr)

        return Response(_serialize_leave_request(lr), status=status.HTTP_200_OK)


class FacultyLeaveSubstitutionsUpdateView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        role = str(getattr(request.user, "role", "") or "").upper()
        is_admin = role == "ADMIN" or request.user.is_superuser
        if role != "HOD" and not is_admin:
            return Response({"detail": "Only HOD or Admin can update leave substitutions."}, status=status.HTTP_403_FORBIDDEN)

        with transaction.atomic():
            lr = get_object_or_404(
                FacultyLeaveRequest.objects.select_for_update().select_related("requester__department"),
                pk=pk,
            )
            if not is_admin:
                hod_dept_ids = _resolve_user_hod_department_ids(request.user)
                if not lr.requester.department_id or lr.requester.department_id not in hod_dept_ids:
                    return Response(
                        {"detail": "You can only manage substitutions for your own department."},
                        status=status.HTTP_403_FORBIDDEN,
                    )

            subs_payload = request.data.get("substitutions") or []
            for item in subs_payload:
                sub_id = item.get("id")
                sub_qs = FacultyLeaveSubstitution.objects.filter(leave_request=lr)
                sub = sub_qs.filter(pk=sub_id).first() if sub_id else sub_qs.filter(
                    date=item.get("date"), period=item.get("period")
                ).first()
                if not sub:
                    continue

                err_resp = _assign_substitute_on_row(lr, sub, item.get("substitute_teacher_id"), request.user)
                if err_resp is not None:
                    transaction.set_rollback(True)
                    return err_resp

            # If leave was already approved by HOD, re-sync timetable slots & notify substitutes immediately
            if lr.hod_status == ApprovalStatusChoices.APPROVED:
                _apply_hod_approval_effects(lr, request.user)

            serialized = _serialize_leave_request(lr, include_free_teachers=True)

        return Response(serialized, status=status.HTTP_200_OK)


def _format_year_display(year_num):
    if year_num == 1:
        return "1st Year"
    if year_num == 2:
        return "2nd Year"
    if year_num == 3:
        return "3rd Year"
    if year_num == 4:
        return "4th Year"
    return f"Year {year_num}" if year_num else ""


class FacultySubstitutionListView(APIView):
    """
    GET /api/v1/faculty/substitutions/?scope=SUBJECT_TEACHER|CLASS_TEACHER|HOD|PRINCIPAL
    Returns deduplicated substitution records strictly scoped to the caller's authorized role,
    department/class assignment, and Admin-enabled Year & Semester governance.
    """
    permission_classes = [IsAuthenticated]

    def _resolve_class_teacher_classes(self, user, profile=None):
        cls_ids = set(
            ClassTeacherAssignment.objects.filter(faculty=user).values_list("academic_class_id", flat=True)
        )
        if profile:
            cls_ids |= set(
                AcademicClass.objects.filter(class_teacher=profile, is_active=True).values_list("id", flat=True)
            )
        if not cls_ids:
            return []
        return list(
            AcademicClass.objects.filter(id__in=cls_ids, is_active=True)
            .select_related("course__department", "academic_year")
            .order_by("year_number", "id")
        )

    def get(self, request):
        user = request.user
        role = str(getattr(user, "role", "") or "").upper()
        is_admin = role == "ADMIN" or user.is_superuser

        if role in ["STUDENT", "PARENT"] and not is_admin:
            return Response(
                {"detail": "Students and parents cannot access faculty substitution records."},
                status=status.HTTP_403_FORBIDDEN,
            )

        req_scope = str(request.query_params.get("scope") or "").upper().strip()
        if not req_scope:
            if role == "PRINCIPAL":
                req_scope = "PRINCIPAL"
            elif role == "HOD":
                req_scope = "HOD"
            elif role in ["TEACHER", "ADMIN"] or is_admin:
                req_scope = "SUBJECT_TEACHER"
            else:
                return Response({"detail": "Unauthorized role for substitution access."}, status=status.HTTP_403_FORBIDDEN)

        if req_scope not in ["SUBJECT_TEACHER", "CLASS_TEACHER", "HOD", "PRINCIPAL"]:
            return Response({"detail": "Invalid substitution scope."}, status=status.HTTP_400_BAD_REQUEST)

        from common.utils import resolve_principal_scoped_department
        from accounts.principal_portal_helpers import (
            normalize_academic_level_param,
            resolve_department_academic_level,
        )

        raw_lvl = request.query_params.get("academic_level") or request.query_params.get("level")
        level_param = normalize_academic_level_param(raw_lvl, allow_all=True) if raw_lvl not in (None, "") else "ALL"
        if level_param == "__INVALID__":
            return Response(
                {"detail": "academic_level must be 'UG', 'PG', or 'ALL'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        scoped_principal_dept = resolve_principal_scoped_department(user, request=request) if role == "PRINCIPAL" else None

        # Enforce strict RBAC per requested scope
        if req_scope == "PRINCIPAL" and role != "PRINCIPAL" and not is_admin:
            return Response({"detail": "Only Principal can access institutional substitutions."}, status=status.HTTP_403_FORBIDDEN)
        if req_scope == "HOD" and role != "HOD" and not scoped_principal_dept and not is_admin:
            return Response({"detail": "Only HOD can access department substitutions."}, status=status.HTTP_403_FORBIDDEN)
        if req_scope in ["SUBJECT_TEACHER", "CLASS_TEACHER"] and role not in ["TEACHER", "HOD", "ADMIN"] and not is_admin:
            return Response({"detail": "Only faculty can access this substitution view."}, status=status.HTTP_403_FORBIDDEN)

        profile = _get_teacher_profile(user) if req_scope in ["SUBJECT_TEACHER", "CLASS_TEACHER", "HOD"] else None
        if req_scope == "SUBJECT_TEACHER" and not profile and not is_admin:
            return Response({"detail": "Active faculty profile not found."}, status=status.HTTP_403_FORBIDDEN)

        hod_dept_ids = set()
        if req_scope == "HOD" and not is_admin:
            if role == "PRINCIPAL":
                if scoped_principal_dept:
                    hod_dept_ids = {scoped_principal_dept.id}
            else:
                hod_dept_ids = _resolve_user_hod_department_ids(user)
            if not hod_dept_ids:
                return Response({"detail": "HOD Department not assigned."}, status=status.HTTP_403_FORBIDDEN)

        ct_classes = []
        ct_class_ids = set()
        if req_scope == "CLASS_TEACHER":
            ct_classes = self._resolve_class_teacher_classes(user, profile=profile)
            ct_class_ids = {c.id for c in ct_classes}
            if not ct_class_ids and not is_admin:
                return Response(
                    {"detail": "Only assigned Class Teachers can access class substitution records."},
                    status=status.HTTP_403_FORBIDDEN,
                )

        # Preload active classes for name/semester/Admin governance resolution
        all_classes = list(
            AcademicClass.objects.filter(is_active=True)
            .select_related("course__department", "academic_year")
            .order_by("year_number", "academic_year__start_date", "id")
        )
        classes_by_id = {c.id: c for c in all_classes}
        classes_by_str = {str(c): c for c in all_classes}
        enabled_sems_by_class_id = {
            c.id: get_admin_enabled_semesters_for_class(c, role_key=req_scope)
            for c in all_classes
        }

        dept_filter_param = request.query_params.get("department_id")
        selected_dept_id = int(dept_filter_param) if dept_filter_param and str(dept_filter_param).isdigit() else None

        # Determine which classes generate Admin-enabled Year & Semester filter options
        if req_scope == "HOD":
            gov_classes = [c for c in all_classes if is_admin or (c.course and c.course.department_id in hod_dept_ids)]
        elif req_scope == "CLASS_TEACHER":
            gov_classes = ct_classes if ct_classes else all_classes
        elif req_scope == "PRINCIPAL":
            gov_classes = [
                c for c in all_classes
                if not selected_dept_id or (c.course and c.course.department_id == selected_dept_id)
            ]
        else:
            taught_ids = set()
            if profile:
                taught_ids = set(
                    TeacherAssignment.objects.filter(teacher=profile, is_active=True).values_list("academic_class_id", flat=True)
                ) | set(
                    TimetableSlot.objects.filter(
                        is_active=True
                    ).filter(
                        Q(teacher_assignment__teacher=profile) | Q(substitute_teacher=profile)
                    ).values_list("academic_class_id", flat=True)
                )
            if taught_ids:
                gov_classes = [c for c in all_classes if c.id in taught_ids]
            elif profile and profile.department_id:
                gov_classes = [c for c in all_classes if c.course and c.course.department_id == profile.department_id]
            else:
                gov_classes = []

        if level_param in ("UG", "PG"):
            gov_classes = [
                c for c in gov_classes
                if (
                    "PG"
                    if getattr(c, "academic_level", None) == "PG"
                    else (
                        resolve_department_academic_level(c.course.department)
                        if (c.course and c.course.department)
                        else (getattr(c, "academic_level", "UG") or "UG")
                    )
                ) == level_param
            ]

        year_sem_map = {}
        for ac in gov_classes:
            enabled_sems = enabled_sems_by_class_id.get(ac.id, [])
            for sem_num in enabled_sems:
                yr_num = ac.year_number or ((int(sem_num) - 1) // 2 + 1)
                key = f"{yr_num}-{sem_num}"
                if key not in year_sem_map:
                    yr_label = _format_year_display(yr_num)
                    year_sem_map[key] = {
                        "key": key,
                        "year_number": yr_num,
                        "year_display": yr_label,
                        "semester_number": int(sem_num),
                        "label": f"{yr_label} · Sem {sem_num}",
                    }

        enabled_year_semesters = sorted(
            year_sem_map.values(),
            key=lambda x: (x["year_number"], x["semester_number"]),
        )

        # Query substitutions scoped to role
        subs_qs = (
            FacultyLeaveSubstitution.objects.select_related(
                "leave_request__requester__user",
                "leave_request__requester__department",
                "substitute_teacher__user",
                "substitute_teacher__department",
                "target_department",
            )
            .order_by("-date", "period", "-id")
        )

        if req_scope == "SUBJECT_TEACHER":
            if profile:
                # Only surface active/approved received substitutions for the substitute faculty;
                # requester still sees their Draft/Pending cross-dept sent substitutions.
                subs_qs = subs_qs.filter(
                    Q(
                        substitute_teacher=profile,
                        substitution_status=FacultyLeaveSubstitution.SubstitutionStatusChoices.ACTIVE,
                    )
                    | Q(leave_request__requester=profile)
                )
            else:
                subs_qs = subs_qs.none()
        elif req_scope == "HOD" and not is_admin:
            subs_qs = subs_qs.filter(
                Q(leave_request__requester__department_id__in=hod_dept_ids)
                | Q(substitute_teacher__department_id__in=hod_dept_ids)
            )
        elif req_scope == "PRINCIPAL" and selected_dept_id:
            subs_qs = subs_qs.filter(
                Q(leave_request__requester__department_id=selected_dept_id)
                | Q(substitute_teacher__department_id=selected_dept_id)
            )

        sub_rows = list(subs_qs)

        # Preload active & historical TimetableSlots, requester TeacherAssignments, and Subjects in bulk
        requester_ids = {s.leave_request.requester_id for s in sub_rows if s.leave_request and s.leave_request.requester_id}
        slot_lookup = {}
        hist_slot_lookup = {}
        requester_tas_by_tid = {}
        if requester_ids:
            rel_slots = (
                TimetableSlot.objects.filter(
                    Q(teacher_assignment__teacher_id__in=requester_ids, teacher_assignment__is_active=True)
                    | Q(substitute_teacher_id__in=requester_ids)
                )
                .select_related(
                    "period",
                    "academic_class__course__department",
                    "academic_class__academic_year",
                    "teacher_assignment__subject",
                    "teacher_assignment__course_basket_item__course_basket",
                    "course_basket_item__subject",
                    "course_basket_item__course_basket",
                )
            )
            for ts in rel_slots:
                if not ts.period:
                    continue
                target_dict = slot_lookup if ts.is_active else hist_slot_lookup
                t_ids = set()
                if ts.teacher_assignment and ts.teacher_assignment.teacher_id in requester_ids:
                    t_ids.add(ts.teacher_assignment.teacher_id)
                if ts.substitute_teacher_id in requester_ids:
                    t_ids.add(ts.substitute_teacher_id)
                for tid in t_ids:
                    target_dict.setdefault((tid, ts.period.day_of_week, ts.period.period_number), []).append(ts)

            for ta in TeacherAssignment.objects.filter(
                teacher_id__in=requester_ids, is_active=True
            ).select_related("subject", "academic_class__academic_year", "course_basket_item__course_basket"):
                requester_tas_by_tid.setdefault(ta.teacher_id, []).append(ta)

        subjects_by_key = {}
        for subj in Subject.objects.select_related("course__department").all():
            if subj.name:
                dept_id_key = subj.course.department_id if subj.course else None
                subjects_by_key.setdefault((dept_id_key, subj.name.strip().lower(), subj.semester_number), subj)
                subjects_by_key.setdefault((dept_id_key, subj.name.strip().lower(), None), subj)
                subjects_by_key.setdefault((None, subj.name.strip().lower(), None), subj)

        # Filter parameters
        direction_param = str(request.query_params.get("direction") or "ALL").upper().strip()
        faculty_filter = request.query_params.get("faculty_id")
        date_filter = str(request.query_params.get("date") or "").strip()
        status_filter = str(request.query_params.get("status") or "").upper().strip()
        year_param = request.query_params.get("year_number")
        sem_param = request.query_params.get("semester") or request.query_params.get("semester_number")
        ay_id_param = request.query_params.get("academic_year_id")
        ys_param = str(request.query_params.get("year_semester") or "").strip()
        class_filter = request.query_params.get("academic_class_id")
        search_param = str(request.query_params.get("search") or "").strip().lower()

        if ys_param and "-" in ys_param:
            parts = ys_param.split("-", 1)
            if parts[0].isdigit():
                year_param = parts[0]
            if parts[1].isdigit():
                sem_param = parts[1]

        seen_sub_ids = set()
        seen_logical_keys = set()
        base_items = []

        for sub in sub_rows:
            if sub.id in seen_sub_ids:
                continue
            lr = sub.leave_request
            if not lr or not lr.requester:
                continue

            logical_key = (lr.id, sub.date, sub.period)
            if logical_key in seen_logical_keys:
                continue

            day_code = DAY_TO_CODE.get(sub.date.weekday(), "") if sub.date else ""
            matched_slot, ac_resolved, subject_obj, sem_num, yr_num = _resolve_sub_record_context(
                lr.requester,
                sub,
                active_slots_by_key=slot_lookup,
                hist_slots_by_key=hist_slot_lookup,
                requester_tas=requester_tas_by_tid.get(lr.requester_id, []),
            )

            ac = ac_resolved or classes_by_str.get((sub.class_name or "").strip())
            if ac and ac.id in classes_by_id:
                ac = classes_by_id[ac.id]

            # Class Teacher strict class scoping
            if req_scope == "CLASS_TEACHER" and not is_admin:
                if not ac or ac.id not in ct_class_ids:
                    continue

            if sem_num is None and ac:
                enabled_for_ac = enabled_sems_by_class_id.get(ac.id, [])
                if ac.active_semester and ac.active_semester in enabled_for_ac:
                    sem_num = ac.active_semester
                elif enabled_for_ac:
                    sem_num = enabled_for_ac[-1]
                elif ac.active_semester:
                    sem_num = ac.active_semester

            # Enforce Admin governance: hide substitutions tied to a batch/class completely disabled by Admin
            if ac:
                allowed_sems = enabled_sems_by_class_id.get(ac.id, [])
                if not allowed_sems and ac.active_semesters == []:
                    continue

            yr_num = ((int(sem_num) - 1) // 2 + 1) if sem_num else (ac.year_number if ac else None)
            yr_display = _format_year_display(yr_num) if yr_num else ""
            year_sem_label = (
                f"{yr_display} · Sem {sem_num}"
                if (yr_display and sem_num)
                else (f"Sem {sem_num}" if sem_num else (yr_display or ""))
            )

            raw_sub_name = (sub.subject_name or "").strip()
            req_dept = lr.requester.department
            if not subject_obj and raw_sub_name:
                dept_id_lookup = req_dept.id if req_dept else None
                subject_obj = (
                    subjects_by_key.get((dept_id_lookup, raw_sub_name.lower(), sem_num))
                    or subjects_by_key.get((dept_id_lookup, raw_sub_name.lower(), None))
                    or subjects_by_key.get((None, raw_sub_name.lower(), None))
                )

            resolved_sub_name = raw_sub_name or (subject_obj.name.strip() if subject_obj and subject_obj.name else "")
            resolved_sub_code = subject_obj.code.strip() if subject_obj and getattr(subject_obj, "code", None) else ""
            resolved_class_name = (sub.class_name or "").strip() or (str(ac) if ac else "")

            req_user = lr.requester.user
            absent_faculty_name = (req_user.get_full_name() or req_user.username) if req_user else ""
            sub_user = sub.substitute_teacher.user if sub.substitute_teacher else None
            sub_teacher_name = (sub_user.get_full_name() or sub_user.username) if sub_user else None

            # Direction classification for SUBJECT_TEACHER
            is_received = bool(profile and sub.substitute_teacher_id == profile.id)
            is_sent = bool(profile and lr.requester_id == profile.id)

            # Exclude rejected leaves and unapproved DRAFT cross-dept requests from Received duties
            if req_scope == "SUBJECT_TEACHER" and is_received and not is_sent:
                if (
                    lr.hod_status == ApprovalStatusChoices.REJECTED
                    or lr.principal_status == ApprovalStatusChoices.REJECTED
                    or sub.substitution_status != FacultyLeaveSubstitution.SubstitutionStatusChoices.ACTIVE
                ):
                    continue

            seen_sub_ids.add(sub.id)
            seen_logical_keys.add(logical_key)

            # Apply Year & Semester / Date / Class / Faculty / Status / Search filters (before direction split so card counts reflect filters)
            if ay_id_param and str(ay_id_param).isdigit() and (not ac or ac.academic_year_id != int(ay_id_param)):
                continue
            if year_param and str(year_param).isdigit() and yr_num != int(year_param):
                continue
            if sem_param and str(sem_param).isdigit() and sem_num != int(sem_param):
                continue
            if class_filter and str(class_filter).isdigit() and (not ac or ac.id != int(class_filter)):
                continue
            if date_filter and (not sub.date or sub.date.isoformat() != date_filter):
                continue
            if faculty_filter and str(faculty_filter).isdigit():
                fid = int(faculty_filter)
                if lr.requester_id != fid and sub.substitute_teacher_id != fid:
                    continue
            if status_filter and status_filter != "ALL":
                if lr.hod_status != status_filter:
                    continue
            if search_param:
                haystack = " ".join([
                    absent_faculty_name,
                    sub_teacher_name or "",
                    resolved_sub_name,
                    resolved_sub_code,
                    resolved_class_name,
                    year_sem_label,
                    req_dept.name if req_dept else "",
                ]).lower()
                if search_param not in haystack:
                    continue

            if lr.hod_status == ApprovalStatusChoices.REJECTED or lr.principal_status == ApprovalStatusChoices.REJECTED or sub.substitution_status == FacultyLeaveSubstitution.SubstitutionStatusChoices.REJECTED:
                status_label = "Rejected"
            elif sub.is_cross_department and sub.substitution_status == FacultyLeaveSubstitution.SubstitutionStatusChoices.DRAFT:
                status_label = "Draft"
            elif lr.hod_status == ApprovalStatusChoices.APPROVED:
                status_label = "Approved"
            else:
                status_label = "Pending"

            sub_dept = getattr(sub.substitute_teacher, "department", None) if sub.substitute_teacher else None
            ac_dept = ac.course.department if (ac and getattr(ac, "course", None)) else None
            item_level = (
                "PG"
                if (ac and getattr(ac, "academic_level", None) == "PG")
                else (
                    resolve_department_academic_level(ac_dept or req_dept)
                    if (ac_dept or req_dept)
                    else (getattr(lr, "academic_level", None) or getattr(lr.requester, "academic_level", None) or "UG")
                )
            )
            if level_param in ("UG", "PG") and item_level != level_param:
                continue

            can_modify_sub = bool(
                req_scope == "HOD"
                and (is_admin or (req_dept and req_dept.id in hod_dept_ids))
                and lr.hod_status != ApprovalStatusChoices.REJECTED
            )
            item_dict = {
                "id": sub.id,
                "leave_request_id": lr.id,
                "academic_level": item_level,
                "date": sub.date.isoformat() if sub.date else None,
                "from_date": lr.from_date.isoformat() if lr.from_date else None,
                "to_date": lr.to_date.isoformat() if lr.to_date else None,
                "days": lr.days,
                "day_code": day_code,
                "day_name": CODE_TO_DAY_NAME.get(day_code, day_code),
                "period": sub.period,
                "slot_key": sub.slot_key,
                "academic_class_id": ac.id if ac else None,
                "class_name": resolved_class_name,
                "year_number": yr_num,
                "year_display": yr_display,
                "semester_number": sem_num,
                "year_semester_label": year_sem_label,
                "department_id": req_dept.id if req_dept else None,
                "department_name": req_dept.name if req_dept else "",
                "department_code": req_dept.code if req_dept else "",
                "absent_faculty_id": lr.requester_id,
                "absent_faculty_name": absent_faculty_name,
                "substitute_teacher_id": sub.substitute_teacher_id,
                "substitute_teacher_name": sub_teacher_name,
                "substitute_department_id": sub.substitute_teacher.department_id if sub.substitute_teacher else None,
                "substitute_department_name": sub_dept.name if sub_dept else "",
                "is_cross_department": bool(sub.is_cross_department),
                "target_department_id": sub.target_department_id,
                "target_department_name": sub.target_department.name if sub.target_department else "",
                "substitution_status": sub.substitution_status,
                "target_hod_status": sub.target_hod_status,
                "can_modify": can_modify_sub,
                "can_approve_target": bool(
                    req_scope == "HOD"
                    and sub.is_cross_department
                    and sub.target_hod_status == ApprovalStatusChoices.PENDING
                    and (is_admin or (sub.target_department_id in hod_dept_ids))
                ),
                "subject_name": resolved_sub_name,
                "subject_code": resolved_sub_code,
                "hod_status": lr.hod_status,
                "principal_status": lr.principal_status,
                "status_label": status_label,
                "leave_type": lr.leave_type,
                "leave_type_label": lr.get_leave_type_display(),
                "timetable_synced": sub.timetable_synced,
                "is_received": is_received,
                "is_sent": is_sent,
                "direction": "RECEIVED" if (is_received and not is_sent) else ("SENT" if (is_sent and not is_received) else ("BOTH" if (is_received and is_sent) else req_scope)),
            }

            if req_scope == "HOD" and lr.hod_status != ApprovalStatusChoices.REJECTED:
                item_dict["free_teachers"] = _get_free_teachers_for_slot(
                    lr.requester,
                    sub.date,
                    sub.period,
                    exclude_leave_id=lr.id,
                    academic_class=ac,
                    semester_number=sem_num,
                )

            base_items.append(item_dict)

        received_count = sum(1 for it in base_items if it["is_received"])
        sent_count = sum(1 for it in base_items if it["is_sent"])

        if req_scope == "SUBJECT_TEACHER":
            if direction_param == "RECEIVED":
                final_items = [it for it in base_items if it["is_received"]]
            elif direction_param == "SENT":
                final_items = [it for it in base_items if it["is_sent"]]
            else:
                final_items = base_items
        else:
            final_items = base_items

        payload = {
            "scope": req_scope,
            "academic_level": level_param,
            "items": final_items,
            "counts": {
                "total": len(final_items),
                "received": received_count,
                "sent": sent_count,
                "approved": sum(1 for it in final_items if it["hod_status"] == ApprovalStatusChoices.APPROVED),
                "pending": sum(1 for it in final_items if it["hod_status"] == ApprovalStatusChoices.PENDING),
                "unassigned": sum(1 for it in final_items if not it["substitute_teacher_id"]),
            },
            "enabled_year_semesters": enabled_year_semesters,
        }

        if req_scope == "HOD":
            fac_qs = TeacherProfile.objects.filter(is_active=True).select_related("user")
            if not is_admin:
                fac_qs = fac_qs.filter(department_id__in=hod_dept_ids)
            fac_list = list(fac_qs.order_by("user__first_name", "user__last_name", "id"))
            fac_subj_map = _get_teacher_assigned_subjects_map([tp.id for tp in fac_list])
            payload["faculty_options"] = [
                {
                    "id": tp.id,
                    "full_name": (tp.user.get_full_name() or tp.user.username) if tp.user else f"Faculty #{tp.id}",
                    "employee_id": tp.employee_id,
                    "assigned_subjects": fac_subj_map.get(tp.id, []),
                }
                for tp in fac_list
            ]

        if req_scope in ("PRINCIPAL", "HOD"):
            dept_qs = Department.objects.filter(is_active=True).order_by("name")
            if req_scope == "HOD" and not is_admin:
                dept_qs = dept_qs.exclude(id__in=hod_dept_ids)
                # Keep HOD cross-department substitute dropdown scoped to same academic track
                hod_tracks = {
                    resolve_department_academic_level(d)
                    for d in Department.objects.filter(id__in=hod_dept_ids)
                }
            else:
                hod_tracks = set()
            dept_list = []
            for d in dept_qs:
                d_lvl = resolve_department_academic_level(d)
                if level_param in ("UG", "PG") and d_lvl != level_param:
                    continue
                if hod_tracks and d_lvl not in hod_tracks:
                    continue
                dept_list.append({
                    "id": d.id,
                    "name": d.name,
                    "code": d.code,
                    "academic_level": d_lvl,
                })
            payload["departments"] = dept_list

        if req_scope == "CLASS_TEACHER":
            payload["class_teacher_classes"] = [
                {"id": c.id, "name": str(c)}
                for c in ct_classes
            ]

        return Response(payload, status=status.HTTP_200_OK)
