from datetime import timedelta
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
from .models import AttendanceSession, DigitalLogBookEntry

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
