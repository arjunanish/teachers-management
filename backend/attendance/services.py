from datetime import datetime, timedelta
from django.db.models import Q
from django.utils import timezone

from faculty.models import (
    ApprovalStatusChoices,
    FacultyLeaveRequest,
    FacultyLeaveSubstitution,
    TeacherAssignment,
    TeacherProfile,
)
from timetable.models import PeriodDefinition, TimetableSlot
from .models import AttendanceRecord, AttendanceSession, DigitalLogBookEntry, LateRecord

DAY_TO_CODE = {
    0: "MON",
    1: "TUE",
    2: "WED",
    3: "THU",
    4: "FRI",
    5: "SAT",
    6: "SUN",
}


def resolve_assignment_semester_and_year(assignment):
    """
    Resolve (semester_number, year_number) for a TeacherAssignment using real
    course basket, subject, and academic class metadata.
    """
    if not assignment:
        return None, None
    sub = getattr(assignment, "subject", None)
    ac = getattr(assignment, "academic_class", None)
    basket_item = getattr(assignment, "course_basket_item", None)
    basket = getattr(basket_item, "course_basket", None) if basket_item else None
    sem = (
        getattr(basket, "semester_number", None)
        or getattr(basket_item, "semester_number", None)
        or getattr(sub, "semester_number", None)
        or (getattr(ac, "active_semester", None) if ac else None)
        or ((ac.year_number * 2 - 1) if (ac and ac.year_number) else 1)
    )
    sem_num = int(sem or 1)
    if ac and getattr(ac, "year_number", None):
        yr_num = int(ac.year_number)
    else:
        yr_num = (sem_num - 1) // 2 + 1
    return sem_num, yr_num


def format_period_range(period_obj):
    if not period_obj or not getattr(period_obj, "start_time", None) or not getattr(period_obj, "end_time", None):
        return ""
    start_str = period_obj.start_time.strftime("%I:%M %p").lstrip("0")
    end_str = period_obj.end_time.strftime("%I:%M %p").lstrip("0")
    return f"{start_str} - {end_str}"


def resolve_period_timing(period_number, slot=None, academic_class=None, target_date=None):
    """
    Resolve human-readable period timing string from slot or PeriodDefinition.
    """
    if slot and getattr(slot, "period", None):
        formatted = format_period_range(slot.period)
        if formatted:
            return formatted

    if not period_number:
        return ""

    qs = PeriodDefinition.objects.filter(period_number=period_number)
    if academic_class and getattr(academic_class, "academic_year_id", None):
        ay_qs = qs.filter(academic_year_id=academic_class.academic_year_id)
        if ay_qs.exists():
            qs = ay_qs

    if target_date:
        day_code = DAY_TO_CODE.get(target_date.weekday())
        if day_code:
            day_period = qs.filter(day_of_week=day_code).first()
            if day_period:
                formatted = format_period_range(day_period)
                if formatted:
                    return formatted

    fallback_period = qs.first()
    if fallback_period:
        formatted = format_period_range(fallback_period)
        if formatted:
            return formatted

    return f"Period {period_number}"


def resolve_substitution_context(sub):
    """
    Resolve (assignment, matched_slot, academic_class, subject_obj, sem_num, yr_num)
    for a FacultyLeaveSubstitution record using live TimetableSlots and TeacherAssignments.
    """
    if not sub:
        return None, None, None, None, None, None

    leave_req = getattr(sub, "leave_request", None)
    requester = getattr(leave_req, "requester", None) if leave_req else None
    day_code = DAY_TO_CODE.get(sub.date.weekday(), "") if sub.date else ""
    cls_name = (sub.class_name or "").strip()
    sub_name = (sub.subject_name or "").strip().lower()

    matched_slot = None
    matched_ta = None

    if requester and day_code:
        for is_active_flag in (True, False):
            slot_qs = (
                TimetableSlot.objects.filter(
                    is_active=is_active_flag,
                    period__day_of_week=day_code,
                    period__period_number=sub.period,
                    teacher_assignment__teacher=requester,
                )
                .select_related(
                    "period",
                    "academic_class__course__department",
                    "academic_class__academic_year",
                    "teacher_assignment__teacher__user",
                    "teacher_assignment__subject",
                    "teacher_assignment__academic_class__academic_year",
                    "teacher_assignment__course_basket_item__course_basket",
                    "substitute_teacher__user",
                )
            )
            cands = list(slot_qs)
            if cands:
                matched_slot = next(
                    (c for c in cands if cls_name and str(c.academic_class) == cls_name),
                    cands[0],
                )
                matched_ta = matched_slot.teacher_assignment
                break

    if not matched_slot and sub.substitute_teacher_id and day_code:
        sub_slot_qs = (
            TimetableSlot.objects.filter(
                is_active=True,
                period__day_of_week=day_code,
                period__period_number=sub.period,
                substitute_teacher_id=sub.substitute_teacher_id,
            )
            .select_related(
                "period",
                "academic_class__course__department",
                "academic_class__academic_year",
                "teacher_assignment__teacher__user",
                "teacher_assignment__subject",
                "teacher_assignment__academic_class__academic_year",
                "teacher_assignment__course_basket_item__course_basket",
                "substitute_teacher__user",
            )
        )
        scands = list(sub_slot_qs)
        if scands:
            matched_slot = next(
                (c for c in scands if cls_name and str(c.academic_class) == cls_name),
                scands[0],
            )
            if not matched_ta:
                matched_ta = matched_slot.teacher_assignment

    if not matched_ta and requester:
        ta_qs = TeacherAssignment.objects.filter(
            teacher=requester,
            is_active=True,
        ).select_related(
            "teacher__user",
            "subject",
            "academic_class__course__department",
            "academic_class__academic_year",
            "course_basket_item__course_basket",
        )
        ta_list = list(ta_qs)
        if sub_name:
            by_sub = [
                t for t in ta_list
                if t.subject and (t.subject.name or "").strip().lower() == sub_name
            ]
            if by_sub:
                matched_ta = next(
                    (t for t in by_sub if cls_name and str(t.academic_class) == cls_name),
                    by_sub[0],
                )
        if not matched_ta and cls_name:
            matched_ta = next((t for t in ta_list if str(t.academic_class) == cls_name), None)

    ac = (
        (matched_slot.academic_class if matched_slot and matched_slot.academic_class else None)
        or (matched_ta.academic_class if matched_ta and matched_ta.academic_class else None)
    )
    subject_obj = (
        (matched_ta.subject if matched_ta and matched_ta.subject else None)
        or (
            matched_slot.course_basket_item.subject
            if matched_slot and matched_slot.course_basket_item and getattr(matched_slot.course_basket_item, "subject", None)
            else None
        )
    )

    if matched_ta:
        sem_num, yr_num = resolve_assignment_semester_and_year(matched_ta)
    else:
        sem_num = getattr(subject_obj, "semester_number", None) or (getattr(ac, "active_semester", None) if ac else None)
        sem_num = int(sem_num) if sem_num else None
        yr_num = ((sem_num - 1) // 2 + 1) if sem_num else (ac.year_number if ac else None)

    return matched_ta, matched_slot, ac, subject_obj, sem_num, yr_num


def resolve_period_leave_authority(assignment, target_date, period_number=None, slot=None):
    """
    Determine substitution & leave authority for a given (assignment, date, period_number).
    Once HOD approves a substitution or sets a slot substitute teacher, the substitute
    teacher receives attendance authority while the absent teacher is blocked.
    """
    if not assignment or not target_date:
        return {
            "leave_request": None,
            "leave_substitution": None,
            "substitute_teacher": None,
            "absent_teacher": getattr(assignment, "teacher", None),
            "absent_on_leave": False,
            "is_substituted": False,
            "resolved_slot": slot,
        }

    requester = assignment.teacher
    leave_req = (
        FacultyLeaveRequest.objects.filter(
            requester=requester,
            hod_status=ApprovalStatusChoices.APPROVED,
            from_date__lte=target_date,
            to_date__gte=target_date,
        )
        .exclude(principal_status=ApprovalStatusChoices.REJECTED)
        .order_by("-id")
        .first()
    )

    day_code = DAY_TO_CODE.get(target_date.weekday())
    resolved_slot = slot
    if not resolved_slot and day_code and period_number:
        resolved_slot = (
            TimetableSlot.objects.filter(
                is_active=True,
                teacher_assignment=assignment,
                period__day_of_week=day_code,
                period__period_number=period_number,
            )
            .select_related("period", "substitute_teacher__user", "teacher_assignment__teacher__user")
            .first()
        )

    sub_qs = (
        FacultyLeaveSubstitution.objects.filter(
            date=target_date,
            leave_request__requester=requester,
            leave_request__hod_status=ApprovalStatusChoices.APPROVED,
        )
        .exclude(leave_request__principal_status=ApprovalStatusChoices.REJECTED)
        .exclude(
            substitution_status__in=[
                FacultyLeaveSubstitution.SubstitutionStatusChoices.DRAFT,
                FacultyLeaveSubstitution.SubstitutionStatusChoices.REJECTED,
            ]
        )
        .select_related("leave_request__requester__user", "substitute_teacher__user")
    )

    if period_number is not None:
        sub_qs = sub_qs.filter(period=period_number)

    matched_sub = None
    cls_str = str(assignment.academic_class) if assignment.academic_class else ""
    sub_name_low = (assignment.subject.name or "").strip().lower() if assignment.subject else ""

    candidates = list(sub_qs.order_by("-id"))
    for cand in candidates:
        cand_cls = (cand.class_name or "").strip()
        cand_sub = (cand.subject_name or "").strip().lower()
        cls_ok = (not cand_cls) or (not cls_str) or (cand_cls == cls_str)
        sub_ok = (not cand_sub) or (not sub_name_low) or (cand_sub == sub_name_low)
        if cls_ok and sub_ok:
            matched_sub = cand
            break
    if not matched_sub and period_number is not None and candidates:
        # Period uniquely belongs to one slot on that date for this teacher
        matched_sub = candidates[0]

    sub_profile = None
    if matched_sub and matched_sub.substitute_teacher_id:
        sub_profile = matched_sub.substitute_teacher
    elif resolved_slot and resolved_slot.substitute_teacher_id and resolved_slot.substitute_teacher_id != requester.id:
        sub_profile = resolved_slot.substitute_teacher

    is_substituted = bool(sub_profile and requester and sub_profile.id != requester.id)

    return {
        "leave_request": leave_req,
        "leave_substitution": matched_sub,
        "substitute_teacher": sub_profile if is_substituted else None,
        "absent_teacher": requester,
        "absent_on_leave": bool(leave_req or matched_sub),
        "is_substituted": is_substituted,
        "resolved_slot": resolved_slot,
    }


def is_session_editable_by_teacher(session, now=None):
    """
    Evaluate 24-hour teacher editing eligibility using unlocked_at (if HOD unlocked)
    or initial created_at submission timestamp.
    Returns (can_edit, is_locked_effective, expired_24h, lock_deadline).
    """
    if not session:
        return True, False, False, None

    if session.is_locked:
        return False, True, False, None

    current_time = now or timezone.now()
    ref_time = session.unlocked_at or session.created_at
    if not ref_time:
        return True, False, False, None

    lock_deadline = ref_time + timedelta(hours=24)
    expired_24h = current_time > lock_deadline
    return (not expired_24h), expired_24h, expired_24h, lock_deadline


def sync_digital_logbook_entry(session, topics_taught=None):
    """
    Ensure a corresponding DigitalLogBookEntry exists and matches the live
    AttendanceSession metadata (faculty, substitute status, timing, year/semester).
    """
    if not session or session.session_type != AttendanceSession.SessionType.SUBJECT_LECTURE:
        return None
    if not session.assignment_id or not getattr(session.assignment, "subject_id", None):
        return None

    assignment = session.assignment
    academic_class = session.academic_class or assignment.academic_class
    if not academic_class:
        return None

    sem_num, yr_num = resolve_assignment_semester_and_year(assignment)
    period_num = session.period_number or 1
    timing = resolve_period_timing(
        period_num,
        slot=session.timetable_slot,
        academic_class=academic_class,
        target_date=session.session_date,
    )

    is_sub = bool(
        (session.substitute_teacher_id and session.substitute_teacher_id != assignment.teacher_id)
        or session.leave_substitution_id
    )
    teaching_faculty = session.substitute_teacher or assignment.teacher
    absent_faculty = assignment.teacher if is_sub else None

    defaults = {
        "academic_class": academic_class,
        "subject": assignment.subject,
        "assignment": assignment,
        "timetable_slot": session.timetable_slot,
        "faculty": teaching_faculty,
        "absent_faculty": absent_faculty,
        "is_substitution": is_sub,
        "log_date": session.session_date,
        "period_number": period_num,
        "period_timing": timing,
        "semester_number": sem_num,
        "year_number": yr_num,
        "logged_at": session.created_at or timezone.now(),
    }

    existing = DigitalLogBookEntry.objects.filter(attendance_session=session).first()
    if existing:
        for field, val in defaults.items():
            # Preserve logged_at once initially set
            if field == "logged_at" and existing.logged_at:
                continue
            setattr(existing, field, val)
        if topics_taught is not None:
            existing.topics_taught = topics_taught
        existing.save()
        return existing

    if topics_taught is not None:
        defaults["topics_taught"] = topics_taught
    return DigitalLogBookEntry.objects.create(
        attendance_session=session,
        **defaults,
    )


def get_configured_periods_for_date(academic_class=None, target_date=None):
    """
    Return configured non-break periods from PostgreSQL PeriodDefinition for the
    given academic_class/academic_year and weekday, falling back to distinct configured
    periods in the year or standard 1..8 slots when no PeriodDefinitions exist yet.
    """
    day_code = DAY_TO_CODE.get(target_date.weekday()) if target_date else None
    ay_id = getattr(academic_class, "academic_year_id", None) if academic_class else None

    qs = PeriodDefinition.objects.filter(is_break=False)
    selected_defs = []
    if ay_id and day_code:
        selected_defs = list(qs.filter(academic_year_id=ay_id, day_of_week=day_code).order_by("period_number"))
    if not selected_defs and ay_id:
        selected_defs = list(qs.filter(academic_year_id=ay_id).order_by("period_number", "day_of_week"))
    if not selected_defs and day_code:
        selected_defs = list(qs.filter(day_of_week=day_code).order_by("period_number"))
    if not selected_defs:
        selected_defs = list(qs.order_by("period_number"))

    periods_map = {}
    for pd_obj in selected_defs:
        p_num = int(pd_obj.period_number)
        if p_num not in periods_map:
            periods_map[p_num] = {
                "period_number": p_num,
                "name": pd_obj.name or f"Period {p_num}",
                "start_time": pd_obj.start_time.strftime("%H:%M") if pd_obj.start_time else None,
                "end_time": pd_obj.end_time.strftime("%H:%M") if pd_obj.end_time else None,
                "timing": format_period_range(pd_obj),
            }

    max_p = max(periods_map.keys()) if periods_map else 0
    if not periods_map:
        for p_num in range(1, 9):
            periods_map[p_num] = {
                "period_number": p_num,
                "name": f"Period {p_num}",
                "start_time": None,
                "end_time": None,
                "timing": "",
            }
    elif max_p < 8:
        # Keep configured timings while still allowing manual override up to Period 8
        for p_num in range(1, 9):
            if p_num not in periods_map:
                periods_map[p_num] = {
                    "period_number": p_num,
                    "name": f"Period {p_num}",
                    "start_time": None,
                    "end_time": None,
                    "timing": "",
                }

    return [periods_map[k] for k in sorted(periods_map.keys())]


def resolve_timetable_periods_for_assignment(assignment, target_date, requesting_user=None, now_time=None):
    """
    Inspect TimetableSlot and active approved FacultyLeaveSubstitution records for
    (assignment, target_date) to auto-detect the matching period_number and return
    scheduled + configured period metadata for UI auto-selection and manual overrides.
    """
    if not assignment or not target_date:
        return {
            "auto_detected_period": None,
            "period_source": None,
            "auto_detected_reason": "",
            "scheduled_periods": [],
            "configured_periods": get_configured_periods_for_date(None, target_date),
        }

    ac = getattr(assignment, "academic_class", None)
    configured_periods = get_configured_periods_for_date(ac, target_date)
    day_code = DAY_TO_CODE.get(target_date.weekday())
    day_label = target_date.strftime("%A")
    effective_now_time = now_time or timezone.localtime().time()
    is_today = target_date == timezone.localdate()

    slot_filter = Q(teacher_assignment=assignment)
    if getattr(assignment, "course_basket_item_id", None) and getattr(assignment, "teacher_id", None):
        slot_filter |= Q(
            course_basket_item_id=assignment.course_basket_item_id,
            teacher_assignment__teacher_id=assignment.teacher_id,
        )

    matched_slots = []
    if day_code:
        matched_slots = list(
            TimetableSlot.objects.filter(
                is_active=True,
                period__day_of_week=day_code,
                period__is_break=False,
            )
            .filter(slot_filter)
            .select_related("period", "classroom", "substitute_teacher__user", "teacher_assignment__teacher__user")
            .order_by("period__period_number", "id")
        )

    scheduled_map = {}
    for slot in matched_slots:
        pd_obj = slot.period
        p_num = int(pd_obj.period_number)
        in_window = bool(
            is_today
            and pd_obj.start_time
            and pd_obj.end_time
            and pd_obj.start_time <= effective_now_time <= pd_obj.end_time
        )
        is_user_sub_slot = bool(
            requesting_user
            and slot.substitute_teacher_id
            and getattr(slot.substitute_teacher, "user_id", None) == requesting_user.id
        )
        entry = {
            "period_number": p_num,
            "slot_id": slot.id,
            "substitution_id": None,
            "source": "substitution" if is_user_sub_slot else "timetable",
            "is_substitution": is_user_sub_slot,
            "start_time": pd_obj.start_time.strftime("%H:%M") if pd_obj.start_time else None,
            "end_time": pd_obj.end_time.strftime("%H:%M") if pd_obj.end_time else None,
            "timing": format_period_range(pd_obj),
            "classroom": slot.classroom.room_number if slot.classroom else "",
            "is_current_window": in_window,
            "_start_obj": pd_obj.start_time,
            "_end_obj": pd_obj.end_time,
        }
        if p_num not in scheduled_map or is_user_sub_slot:
            scheduled_map[p_num] = entry

    # Also match active approved FacultyLeaveSubstitution records for target_date
    sub_qs = (
        FacultyLeaveSubstitution.objects.filter(
            date=target_date,
            leave_request__hod_status=ApprovalStatusChoices.APPROVED,
        )
        .exclude(leave_request__principal_status=ApprovalStatusChoices.REJECTED)
        .exclude(
            substitution_status__in=[
                FacultyLeaveSubstitution.SubstitutionStatusChoices.DRAFT,
                FacultyLeaveSubstitution.SubstitutionStatusChoices.REJECTED,
            ]
        )
        .select_related("leave_request__requester__user", "substitute_teacher__user")
        .order_by("period", "id")
    )

    if requesting_user and getattr(assignment, "teacher_id", None) and assignment.teacher.user_id != requesting_user.id:
        sub_qs = sub_qs.filter(substitute_teacher__user=requesting_user)
    elif getattr(assignment, "teacher_id", None):
        sub_qs = sub_qs.filter(leave_request__requester_id=assignment.teacher_id)

    for sub in sub_qs:
        sub_ta, sub_slot, _sub_ac, _sub_subj, _s_num, _y_num = resolve_substitution_context(sub)
        ta_matches = bool(
            (sub_ta and sub_ta.id == assignment.id)
            or (
                sub_ta
                and sub_ta.subject_id == assignment.subject_id
                and sub_ta.academic_class_id == assignment.academic_class_id
            )
        )
        if not ta_matches:
            continue

        p_num = int(sub.period)
        pd_obj = sub_slot.period if (sub_slot and getattr(sub_slot, "period", None)) else None
        if not pd_obj and day_code:
            pd_qs = PeriodDefinition.objects.filter(day_of_week=day_code, period_number=p_num, is_break=False)
            if ac and ac.academic_year_id:
                pd_obj = pd_qs.filter(academic_year_id=ac.academic_year_id).first() or pd_qs.first()
            else:
                pd_obj = pd_qs.first()

        in_window = bool(
            is_today
            and pd_obj
            and pd_obj.start_time
            and pd_obj.end_time
            and pd_obj.start_time <= effective_now_time <= pd_obj.end_time
        )
        scheduled_map[p_num] = {
            "period_number": p_num,
            "slot_id": sub_slot.id if sub_slot else None,
            "substitution_id": sub.id,
            "source": "substitution",
            "is_substitution": True,
            "start_time": pd_obj.start_time.strftime("%H:%M") if (pd_obj and pd_obj.start_time) else None,
            "end_time": pd_obj.end_time.strftime("%H:%M") if (pd_obj and pd_obj.end_time) else None,
            "timing": format_period_range(pd_obj) if pd_obj else resolve_period_timing(p_num, academic_class=ac, target_date=target_date),
            "classroom": sub_slot.classroom.room_number if (sub_slot and sub_slot.classroom) else "",
            "is_current_window": in_window,
            "_start_obj": pd_obj.start_time if pd_obj else None,
            "_end_obj": pd_obj.end_time if pd_obj else None,
        }

    scheduled_list = [scheduled_map[k] for k in sorted(scheduled_map.keys())]
    auto_detected_period = None
    period_source = None
    auto_detected_reason = ""

    if scheduled_list:
        window_sub_match = next(
            (item for item in scheduled_list if item["is_current_window"] and item["is_substitution"]),
            None,
        )
        window_match = window_sub_match or next(
            (item for item in scheduled_list if item["is_current_window"]),
            None,
        )
        user_sub_match = next(
            (item for item in scheduled_list if item["is_substitution"]),
            None,
        )
        is_non_owner_requester = bool(
            requesting_user
            and getattr(assignment, "teacher_id", None)
            and assignment.teacher.user_id != requesting_user.id
        )
        if is_non_owner_requester and user_sub_match:
            chosen = window_sub_match or user_sub_match
        else:
            chosen = window_match or user_sub_match or scheduled_list[0]
        auto_detected_period = chosen["period_number"]
        period_source = chosen["source"]
        timing_txt = f" ({chosen['timing']})" if chosen.get("timing") else ""
        if period_source == "substitution":
            auto_detected_reason = f"Matched {day_label} Period {auto_detected_period}{timing_txt} via Approved Substitution"
        else:
            auto_detected_reason = f"Matched {day_label} Period {auto_detected_period}{timing_txt} from Timetable"

    # Strip internal time objects before returning JSON-safe dicts
    clean_scheduled = []
    sched_by_num = {}
    for item in scheduled_list:
        cleaned = {k: v for k, v in item.items() if not k.startswith("_")}
        clean_scheduled.append(cleaned)
        sched_by_num[cleaned["period_number"]] = cleaned

    for cfg in configured_periods:
        sc = sched_by_num.get(cfg["period_number"])
        cfg["is_scheduled"] = bool(sc)
        cfg["is_substitution"] = bool(sc and sc["is_substitution"])
        if sc and sc.get("timing") and not cfg.get("timing"):
            cfg["timing"] = sc["timing"]

    return {
        "auto_detected_period": auto_detected_period,
        "period_source": period_source,
        "auto_detected_reason": auto_detected_reason,
        "scheduled_periods": clean_scheduled,
        "configured_periods": configured_periods,
    }


def compute_late_duration_minutes(arrival_time, session):
    """
    Computes how many minutes late a student arrived relative to the scheduled
    PeriodDefinition start_time (or college morning start period for daily sessions).
    Returns None if no baseline schedule time exists or arrival_time is before start_time.
    """
    if not arrival_time or not session:
        return None

    ref_start = None
    slot = getattr(session, "timetable_slot", None)
    if slot and getattr(slot, "period", None) and slot.period.start_time:
        ref_start = slot.period.start_time

    if ref_start is None:
        ac = session.academic_class or (session.assignment.academic_class if session.assignment else None)
        ay_id = ac.academic_year_id if ac else None
        day_code = DAY_TO_CODE.get(session.session_date.weekday()) if session.session_date else None
        qs = PeriodDefinition.objects.filter(is_break=False)
        if ay_id:
            ay_qs = qs.filter(academic_year_id=ay_id)
            if ay_qs.exists():
                qs = ay_qs
        if day_code:
            day_qs = qs.filter(day_of_week=day_code)
            if day_qs.exists():
                qs = day_qs
        target_period = session.period_number or 1
        pd_obj = qs.filter(period_number=target_period).first() or qs.order_by("period_number").first()
        if pd_obj and pd_obj.start_time:
            ref_start = pd_obj.start_time

    if not ref_start:
        return None

    base_date = session.session_date or timezone.localdate()
    dt_arr = datetime.combine(base_date, arrival_time)
    dt_start = datetime.combine(base_date, ref_start)
    if dt_arr <= dt_start:
        return 0
    return int((dt_arr - dt_start).total_seconds() // 60)


def sync_late_records_for_session(session, duration_overrides=None):
    """
    Synchronizes LateRecord entries in PostgreSQL whenever attendance records
    are saved or updated for a session. Removes LateRecords for students no longer
    marked LATE and upserts LateRecords for all LATE records.
    """
    if not session or not session.pk:
        return 0

    records = list(
        AttendanceRecord.objects.filter(session=session).select_related(
            "enrollment__student__department",
            "enrollment__academic_class__course__department",
            "session__academic_class__course__department",
            "session__assignment__subject",
            "session__assignment__academic_class__course__department",
            "session__assignment__course_basket_item__course_basket",
            "session__timetable_slot__period",
        )
    )
    late_records = [r for r in records if r.status == AttendanceRecord.Status.LATE]
    late_rec_ids = [r.id for r in late_records]

    # Remove stale LateRecords if attendance status changed away from LATE
    stale_qs = LateRecord.objects.filter(attendance_session=session)
    if late_rec_ids:
        stale_qs = stale_qs.exclude(attendance_record_id__in=late_rec_ids)
    stale_qs.delete()

    if not late_records:
        return 0

    assign = getattr(session, "assignment", None)
    sem_from_assign = resolve_assignment_semester_and_year(assign)[0] if assign else None
    sub_obj = (
        assign.subject
        if (assign and session.session_type == AttendanceSession.SessionType.SUBJECT_LECTURE)
        else None
    )

    synced = 0
    for rec in late_records:
        enr = rec.enrollment
        st = enr.student if enr else None
        if not st:
            continue
        cls_obj = (
            enr.academic_class
            or session.academic_class
            or (assign.academic_class if assign else None)
        )
        dept = st.department or (cls_obj.course.department if cls_obj and cls_obj.course else None)
        if not dept:
            continue
        sem_num = (
            sem_from_assign
            or (getattr(cls_obj, "active_semester", None) if cls_obj else None)
            or (getattr(cls_obj, "current_semester", None) if cls_obj else None)
            or 1
        )
        dur_val = (duration_overrides or {}).get(enr.id)
        if dur_val is None:
            dur_val = compute_late_duration_minutes(rec.late_time, session)

        LateRecord.objects.update_or_create(
            attendance_record=rec,
            defaults={
                "attendance_session": session,
                "student": st,
                "enrollment": enr,
                "department": dept,
                "academic_class": cls_obj,
                "semester_number": int(sem_num),
                "late_date": session.session_date,
                "arrival_time": rec.late_time,
                "late_duration_minutes": dur_val,
                "period_number": session.period_number,
                "subject": sub_obj,
                "source_type": session.session_type,
                "logged_by": session.marked_by,
                "remarks": rec.remarks or "",
            },
        )
        synced += 1
    return synced


def ensure_late_records_backfilled():
    """
    Creates any missing LateRecord entries for historical AttendanceRecords marked LATE
    prior to adding the LateRecord model.
    """
    missing_session_ids = list(
        AttendanceRecord.objects.filter(
            status=AttendanceRecord.Status.LATE,
            late_log__isnull=True,
        )
        .values_list("session_id", flat=True)
        .distinct()[:200]
    )
    if not missing_session_ids:
        return
    for sess in AttendanceSession.objects.filter(id__in=missing_session_ids):
        sync_late_records_for_session(sess)
