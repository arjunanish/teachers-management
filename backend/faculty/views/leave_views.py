import calendar
from datetime import date as dt_date, timedelta
from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import CustomUser
from academics.models import Department, DepartmentHODAssignment
from common.utils import ensure_hod_teacher_profile
from notifications.models import Notification
from timetable.models import TimetableSlot

from ..models import (
    ApprovalStatusChoices,
    FacultyLeaveRequest,
    FacultyLeaveSubstitution,
    LeaveQuotaPolicy,
    LeaveTypeChoices,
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


def _send_notification(recipient, sender, title, message):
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

    if kwargs:
        Notification.objects.create(**kwargs)


def _compute_period_duration_hours(period_obj):
    if not period_obj or not getattr(period_obj, "start_time", None) or not getattr(period_obj, "end_time", None):
        return 1.0
    start_mins = period_obj.start_time.hour * 60 + period_obj.start_time.minute
    end_mins = period_obj.end_time.hour * 60 + period_obj.end_time.minute
    diff = end_mins - start_mins
    return round(diff / 60.0, 2) if diff > 0 else 1.0


def compute_teacher_working_hours(teacher_profile):
    """
    Computes regular weekly scheduled hours/periods from active TimetableSlots plus
    approved non-rejected leave substitution duties assigned to this teacher.
    """
    if not teacher_profile:
        return {
            "base_weekly_periods": 0,
            "base_weekly_hours": 0.0,
            "substituted_periods": 0,
            "substituted_hours": 0.0,
            "total_weekly_periods": 0,
            "total_weekly_hours": 0.0,
        }

    regular_slots = list(
        TimetableSlot.objects.filter(
            is_active=True,
            teacher_assignment__teacher=teacher_profile,
            teacher_assignment__is_active=True,
        ).select_related("period", "academic_class")
    )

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

    approved_subs = list(
        FacultyLeaveSubstitution.objects.filter(
            substitute_teacher=teacher_profile,
            leave_request__hod_status=ApprovalStatusChoices.APPROVED,
        )
        .exclude(leave_request__principal_status=ApprovalStatusChoices.REJECTED)
        .select_related("leave_request__requester")
    )

    substituted_periods = 0
    substituted_hours = 0.0
    covered_slot_keys = set()

    for sub in approved_subs:
        substituted_periods += 1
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
                .select_related("period")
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
                    .select_related("period")
                    .first()
                )
        if matched_slot:
            covered_slot_keys.add(matched_slot.id)
            substituted_hours += _compute_period_duration_hours(matched_slot.period)
        else:
            substituted_hours += 1.0

    # Include any manual TimetableSlot.substitute_teacher assignments not already covered above
    extra_sub_slots = (
        TimetableSlot.objects.filter(
            is_active=True,
            substitute_teacher=teacher_profile,
        )
        .exclude(id__in=covered_slot_keys)
        .exclude(teacher_assignment__teacher=teacher_profile)
        .select_related("period")
    )
    for slot in extra_sub_slots:
        substituted_periods += 1
        substituted_hours += _compute_period_duration_hours(slot.period)

    return {
        "base_weekly_periods": base_periods,
        "base_weekly_hours": round(base_hours, 2),
        "substituted_periods": substituted_periods,
        "substituted_hours": round(substituted_hours, 2),
        "total_weekly_periods": base_periods + substituted_periods,
        "total_weekly_hours": round(base_hours + substituted_hours, 2),
    }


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
        ov_start = max(leave_obj.from_date, month_start)
        ov_end = min(leave_obj.to_date, month_end)
        return (ov_end - ov_start).days + 1 if ov_end >= ov_start else 0

    by_type = {}
    annual_quotas = []
    for code, label in LeaveTypeChoices.choices:
        key = code.lower()
        pol = policy_map.get(code)
        type_non_rejected = [r for r in non_rejected if r.leave_type == code]
        type_monthly = [r for r in monthly_leaves if r.leave_type == code]

        used = sum(r.days for r in type_non_rejected)
        monthly_used = sum(_overlap_days(r) for r in type_monthly)
        m_quota = pol.monthly_quota if pol else None
        a_quota = pol.annual_quota if pol else None
        if a_quota is not None:
            annual_quotas.append(a_quota)

        by_type[key] = {
            "label": label,
            "monthly_quota": m_quota,
            "monthly_used": monthly_used,
            "monthly_remaining": max(0, m_quota - monthly_used) if m_quota is not None else None,
            "total_quota": a_quota,
            "used": used,
            "remaining": max(0, a_quota - used) if a_quota is not None else None,
        }

    total_taken = sum(r.days for r in non_rejected)
    approved_days = sum(r.days for r in approved_leaves)
    pending_days = sum(r.days for r in pending_leaves)
    monthly_leave_days = sum(_overlap_days(r) for r in monthly_leaves)
    total_quota = sum(annual_quotas) if annual_quotas else None
    remaining_leave = max(0, total_quota - total_taken) if total_quota is not None else None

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


def _get_free_teachers_for_slot(requester_profile, target_date, period_num, exclude_leave_id=None):
    day_code = DAY_TO_CODE.get(target_date.weekday())
    if not day_code:
        return []

    # Ensure active department HODs have TeacherProfile rows so eligible free HODs appear
    if requester_profile.department_id:
        dept = requester_profile.department
        for hu in _resolve_department_hod_users(requester_profile.department_id):
            ensure_hod_teacher_profile(hu, dept)

    candidates = TeacherProfile.objects.filter(is_active=True).exclude(pk=requester_profile.pk)
    if requester_profile.department_id:
        candidates = candidates.filter(department_id=requester_profile.department_id)

    on_leave_ids = (
        FacultyLeaveRequest.objects.filter(from_date__lte=target_date, to_date__gte=target_date)
        .exclude(hod_status=ApprovalStatusChoices.REJECTED)
        .exclude(principal_status=ApprovalStatusChoices.REJECTED)
        .values_list("requester_id", flat=True)
    )

    busy_sub_qs = (
        FacultyLeaveSubstitution.objects.filter(date=target_date, period=period_num)
        .exclude(substitute_teacher_id__isnull=True)
        .exclude(leave_request__hod_status=ApprovalStatusChoices.REJECTED)
        .exclude(leave_request__principal_status=ApprovalStatusChoices.REJECTED)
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

    free_qs = candidates.exclude(pk__in=busy_ids).select_related("user").order_by("user__first_name", "user__last_name")
    results = []
    for tp in free_qs:
        user = tp.user
        full_name = (user.get_full_name() or user.username) if user else f"Faculty #{tp.id}"
        user_role = str(getattr(user, "role", "TEACHER") or "TEACHER").upper() if user else "TEACHER"
        results.append(
            {
                "id": tp.id,
                "full_name": f"{full_name} (HOD)" if user_role == "HOD" else full_name,
                "name": full_name,
                "employee_id": tp.employee_id,
                "role": user_role,
            }
        )
    return results


def _serialize_leave_request(lr, include_free_teachers=False):
    subs = []
    for sub in lr.substitutions.select_related("substitute_teacher__user").order_by("date", "period"):
        day_code = DAY_TO_CODE.get(sub.date.weekday(), "")
        sub_item = {
            "id": sub.id,
            "date": sub.date.isoformat(),
            "day_code": day_code,
            "day_name": CODE_TO_DAY_NAME.get(day_code, day_code),
            "period": sub.period,
            "slot_key": sub.slot_key,
            "subject_name": sub.subject_name,
            "class_name": sub.class_name,
            "substitute_teacher_id": sub.substitute_teacher_id,
            "teacher_name": (
                (sub.substitute_teacher.user.get_full_name() or sub.substitute_teacher.user.username)
                if (sub.substitute_teacher and sub.substitute_teacher.user)
                else None
            ),
            "timetable_synced": sub.timetable_synced,
            "notified_at": sub.notified_at.isoformat() if sub.notified_at else None,
        }
        if include_free_teachers and lr.requester:
            sub_item["free_teachers"] = _get_free_teachers_for_slot(
                lr.requester, sub.date, sub.period, exclude_leave_id=lr.id
            )
        subs.append(sub_item)

    req_user = lr.requester.user if lr.requester else None
    dept = lr.requester.department if (lr.requester and lr.requester.department) else None
    return {
        "id": lr.id,
        "requester_id": lr.requester_id,
        "requester_name": (req_user.get_full_name() or req_user.username) if req_user else "",
        "requester_employee_id": lr.requester.employee_id if lr.requester else "",
        "department_id": dept.id if dept else None,
        "department_name": dept.name if dept else "",
        "from_date": lr.from_date.isoformat(),
        "to_date": lr.to_date.isoformat(),
        "days": lr.days,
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
        base_slot = _find_matching_base_slot(
            leave_request.requester, sub.date, sub.period, sub.class_name
        )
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
        _send_notification(
            recipient=sub.substitute_teacher.user,
            sender=hod_user,
            title="Substitute Class Assigned",
            message=msg,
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

    # Notify requesting teacher of HOD approval and confirmed substitutes
    if leave_request.requester and leave_request.requester.user:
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
        return Response(summary["by_type"], status=status.HTTP_200_OK)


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

        slots_by_day = {}
        user_slots = (
            TimetableSlot.objects.filter(is_active=True)
            .filter(
                Q(teacher_assignment__teacher=profile, teacher_assignment__is_active=True) |
                Q(substitute_teacher=profile)
            )
            .select_related("period", "academic_class", "teacher_assignment__subject", "classroom")
            .order_by("period__period_number")
        )
        for slot in user_slots:
            if slot.period:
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
                        "classroom": slot.classroom.room_number if slot.classroom else "",
                        "free_teachers": _get_free_teachers_for_slot(profile, day, p_num),
                    }
                )

        return Response({"periods": periods}, status=status.HTTP_200_OK)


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

        computed_days = (end_d - start_d).days + 1
        if "days" in request.data and request.data["days"] is not None:
            try:
                if int(request.data["days"]) != computed_days:
                    return Response(
                        {"detail": f"Days mismatch: expected {computed_days}."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
            except (TypeError, ValueError):
                return Response({"detail": "Invalid days value."}, status=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            lr = FacultyLeaveRequest.objects.create(
                requester=profile,
                from_date=start_d,
                to_date=end_d,
                days=computed_days,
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

                sub_teacher = None
                sub_teacher_id = item.get("substitute_teacher_id")
                if sub_teacher_id:
                    free_ids = {
                        t["id"] for t in _get_free_teachers_for_slot(profile, sub_date, period_num, exclude_leave_id=lr.id)
                    }
                    if int(sub_teacher_id) not in free_ids:
                        transaction.set_rollback(True)
                        return Response(
                            {
                                "detail": (
                                    f"Selected substitute is not free on {sub_date.isoformat()} "
                                    f"Period {period_num}."
                                )
                            },
                            status=status.HTTP_400_BAD_REQUEST,
                        )
                    sub_teacher = get_object_or_404(
                        TeacherProfile, pk=int(sub_teacher_id), is_active=True
                    )

                base_slot = _find_matching_base_slot(profile, sub_date, period_num, item.get("class_name") or "")
                resolved_sub_name = item.get("subject_name") or (
                    base_slot.teacher_assignment.subject.name
                    if base_slot and base_slot.teacher_assignment and base_slot.teacher_assignment.subject
                    else ""
                )
                resolved_cls_name = item.get("class_name") or (
                    str(base_slot.academic_class) if base_slot and base_slot.academic_class else ""
                )

                FacultyLeaveSubstitution.objects.update_or_create(
                    leave_request=lr,
                    date=sub_date,
                    period=period_num,
                    defaults={
                        "slot_key": item.get("slot_key") or f"{sub_date.isoformat()}-P{period_num}",
                        "subject_name": resolved_sub_name,
                        "class_name": resolved_cls_name,
                        "substitute_teacher": sub_teacher,
                    },
                )

            if profile.department_id:
                requester_name = request.user.get_full_name() or request.user.username
                for hu in _resolve_department_hod_users(profile.department_id):
                    _send_notification(
                        recipient=hu,
                        sender=request.user,
                        title="New Faculty Leave Request",
                        message=(
                            f"{requester_name} requested {lr.get_leave_type_display()} "
                            f"({lr.days} day(s), {lr.from_date} to {lr.to_date})."
                        ),
                    )

        return Response(_serialize_leave_request(lr, include_free_teachers=True), status=status.HTTP_201_CREATED)


class FacultyLeaveHodActionView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        role = str(getattr(request.user, "role", "") or "").upper()
        is_admin = role == "ADMIN" or request.user.is_superuser
        if role != "HOD" and not is_admin:
            return Response({"detail": "Only HOD can perform this action."}, status=status.HTTP_403_FORBIDDEN)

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
                    _send_notification(
                        recipient=lr.requester.user,
                        sender=request.user,
                        title="Leave Request Rejected",
                        message=(
                            f"Your {lr.get_leave_type_display()} ({lr.from_date} to {lr.to_date}) "
                            f"was rejected by HOD."
                        ),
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

                    new_teacher_id = item.get("substitute_teacher_id")
                    if new_teacher_id in [None, "", "none"]:
                        sub.substitute_teacher = None
                    else:
                        free_ids = {
                            t["id"]
                            for t in _get_free_teachers_for_slot(
                                lr.requester, sub.date, sub.period, exclude_leave_id=lr.id
                            )
                        }
                        if int(new_teacher_id) != sub.substitute_teacher_id and int(new_teacher_id) not in free_ids:
                            transaction.set_rollback(True)
                            return Response(
                                {
                                    "detail": (
                                        f"Selected substitute is not free on {sub.date.isoformat()} "
                                        f"Period {sub.period}."
                                    )
                                },
                                status=status.HTTP_400_BAD_REQUEST,
                            )
                        sub.substitute_teacher = get_object_or_404(
                            TeacherProfile, pk=int(new_teacher_id), is_active=True
                        )
                    sub.save()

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
                )

        return Response(_serialize_leave_request(lr, include_free_teachers=True), status=status.HTTP_200_OK)


class FacultyLeaveHodListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        role = str(getattr(request.user, "role", "") or "").upper()
        is_admin = role == "ADMIN" or request.user.is_superuser
        if role != "HOD" and not is_admin:
            return Response({"detail": "Only HOD can access department leave requests."}, status=status.HTTP_403_FORBIDDEN)

        qs = FacultyLeaveRequest.objects.select_related(
            "requester__user", "requester__department"
        ).prefetch_related("substitutions__substitute_teacher__user").order_by("-created_at", "-id")

        if not is_admin:
            dept_ids = _resolve_user_hod_department_ids(request.user)
            if not dept_ids:
                return Response([], status=status.HTTP_200_OK)
            qs = qs.filter(requester__department_id__in=dept_ids)

        status_filter = request.query_params.get("status")
        if status_filter and status_filter.upper() != "ALL":
            qs = qs.filter(hod_status=status_filter.upper())

        faculty_id = request.query_params.get("faculty_id") or request.query_params.get("requester_id")
        if faculty_id and str(faculty_id).isdigit():
            qs = qs.filter(requester_id=int(faculty_id))

        month_param = request.query_params.get("month")
        year_param = request.query_params.get("year")
        if month_param and str(month_param).upper() != "ALL":
            month_start, month_end, _ = _parse_month_bounds(month_param, year_param)
            qs = qs.filter(from_date__lte=month_end, to_date__gte=month_start)

        return Response(
            [_serialize_leave_request(lr, include_free_teachers=True) for lr in qs],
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
        if role != "HOD" and not is_admin:
            return Response({"detail": "Only HOD can access department leave analytics."}, status=status.HTTP_403_FORBIDDEN)

        month_param = request.query_params.get("month")
        year_param = request.query_params.get("year")
        month_start, month_end, month_key = _parse_month_bounds(month_param, year_param)

        dept_ids = set()
        if not is_admin:
            dept_ids = _resolve_user_hod_department_ids(request.user)
            if not dept_ids:
                return Response({"detail": "HOD Department not assigned."}, status=status.HTTP_403_FORBIDDEN)
            teachers_qs = TeacherProfile.objects.filter(
                department_id__in=dept_ids, is_active=True
            ).select_related("user", "department")
        else:
            dept_filter = request.query_params.get("department_id")
            teachers_qs = TeacherProfile.objects.filter(is_active=True).select_related("user", "department")
            if dept_filter and str(dept_filter).isdigit():
                teachers_qs = teachers_qs.filter(department_id=int(dept_filter))
                dept_ids = {int(dept_filter)}

        teachers_qs = teachers_qs.order_by("user__first_name", "user__last_name", "id")

        faculty_summaries = []
        dept_total_requests = 0
        dept_pending = 0
        dept_approved = 0
        dept_rejected = 0
        dept_total_days = 0
        dept_monthly_days = 0
        dept_quota_sum = 0
        has_any_quota = False

        for tp in teachers_qs:
            lsum = compute_teacher_leave_summary(tp, month_start=month_start, month_end=month_end)
            wh = compute_teacher_working_hours(tp)
            user = tp.user
            full_name = (user.get_full_name() or user.username) if user else f"Faculty #{tp.id}"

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
                    "designation": getattr(tp, "designation", "") or ("HOD" if user and user.role == "HOD" else "Faculty"),
                    **lsum,
                    "working_hours": wh,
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

        if request.query_params.get("all") != "true":
            qs = qs.filter(hod_status=ApprovalStatusChoices.APPROVED)

        status_filter = request.query_params.get("status")
        if status_filter and status_filter.upper() != "ALL":
            qs = qs.filter(principal_status=status_filter.upper())

        return Response([_serialize_leave_request(lr) for lr in qs], status=status.HTTP_200_OK)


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
            return Response({"detail": "Only HOD can update substitutions."}, status=status.HTTP_403_FORBIDDEN)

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

                new_teacher_id = item.get("substitute_teacher_id")
                if new_teacher_id in [None, "", "none"]:
                    sub.substitute_teacher = None
                else:
                    free_ids = {
                        t["id"]
                        for t in _get_free_teachers_for_slot(
                            lr.requester, sub.date, sub.period, exclude_leave_id=lr.id
                        )
                    }
                    if int(new_teacher_id) != sub.substitute_teacher_id and int(new_teacher_id) not in free_ids:
                        transaction.set_rollback(True)
                        return Response(
                            {
                                "detail": (
                                    f"Selected substitute is not available on {sub.date.isoformat()} "
                                    f"Period {sub.period}."
                                )
                            },
                            status=status.HTTP_400_BAD_REQUEST,
                        )
                    sub.substitute_teacher = get_object_or_404(
                        TeacherProfile, pk=int(new_teacher_id), is_active=True
                    )
                sub.save()

            # If leave was already approved by HOD, re-sync timetable slots & notify substitutes immediately
            if lr.hod_status == ApprovalStatusChoices.APPROVED:
                _apply_hod_approval_effects(lr, request.user)

            serialized = _serialize_leave_request(lr, include_free_teachers=True)

        return Response(serialized, status=status.HTTP_200_OK)
