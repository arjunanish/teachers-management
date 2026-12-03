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

    if kwargs:
        Notification.objects.create(**kwargs)


def _get_free_teachers_for_slot(requester_profile, target_date, period_num):
    day_code = DAY_TO_CODE.get(target_date.weekday())
    if not day_code:
        return []

    candidates = TeacherProfile.objects.filter(is_active=True).exclude(pk=requester_profile.pk)
    if requester_profile.department_id:
        candidates = candidates.filter(department_id=requester_profile.department_id)

    on_leave_ids = (
        FacultyLeaveRequest.objects.filter(from_date__lte=target_date, to_date__gte=target_date)
        .exclude(hod_status=ApprovalStatusChoices.REJECTED)
        .exclude(principal_status=ApprovalStatusChoices.REJECTED)
        .values_list("requester_id", flat=True)
    )

    busy_sub_ids = (
        FacultyLeaveSubstitution.objects.filter(date=target_date, period=period_num)
        .exclude(substitute_teacher_id__isnull=True)
        .exclude(leave_request__hod_status=ApprovalStatusChoices.REJECTED)
        .exclude(leave_request__principal_status=ApprovalStatusChoices.REJECTED)
        .values_list("substitute_teacher_id", flat=True)
    )

    busy_timetable_ids = (
        TimetableSlot.objects.filter(
            is_active=True,
            period__day_of_week=day_code,
            period__period_number=period_num,
        )
        .filter(Q(teacher_assignment__teacher__isnull=False) | Q(substitute_teacher__isnull=False))
        .values_list("teacher_assignment__teacher_id", "substitute_teacher_id")
    )

    busy_ids = set(on_leave_ids) | set(busy_sub_ids)
    for t_id, s_id in busy_timetable_ids:
        if t_id:
            busy_ids.add(t_id)
        if s_id:
            busy_ids.add(s_id)

    free_qs = candidates.exclude(pk__in=busy_ids).select_related("user")
    return [
        {
            "id": tp.id,
            "full_name": (tp.user.get_full_name() or tp.user.username)
            if tp.user
            else f"Faculty #{tp.id}",
        }
        for tp in free_qs
    ]


def _serialize_leave_request(lr, include_free_teachers=False):
    subs = []
    for sub in lr.substitutions.select_related("substitute_teacher__user").order_by("date", "period"):
        sub_item = {
            "id": sub.id,
            "date": sub.date.isoformat(),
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
            sub_item["free_teachers"] = _get_free_teachers_for_slot(lr.requester, sub.date, sub.period)
        subs.append(sub_item)

    req_user = lr.requester.user if lr.requester else None
    dept = lr.requester.department if (lr.requester and lr.requester.department) else None
    return {
        "id": lr.id,
        "requester_id": lr.requester_id,
        "requester_name": (req_user.get_full_name() or req_user.username) if req_user else "",
        "department_id": dept.id if dept else None,
        "department_name": dept.name if dept else "",
        "from_date": lr.from_date.isoformat(),
        "to_date": lr.to_date.isoformat(),
        "days": lr.days,
        "leave_type": lr.leave_type,
        "leave_type_label": lr.get_leave_type_display(),
        "reason": lr.reason,
        "hod_status": lr.hod_status,
        "principal_status": lr.principal_status,
        "substitutes": subs,
        "created_at": lr.created_at.isoformat() if lr.created_at else None,
    }


def _apply_hod_approval_effects(leave_request, hod_user):
    now = timezone.now()
    for sub in leave_request.substitutions.select_related("substitute_teacher__user"):
        if not sub.substitute_teacher:
            continue

        day_code = DAY_TO_CODE.get(sub.date.weekday())
        if day_code:
            base_slot = (
                TimetableSlot.objects.filter(
                    is_active=True,
                    period__day_of_week=day_code,
                    period__period_number=sub.period,
                    teacher_assignment__teacher=leave_request.requester,
                )
                .select_related("period", "academic_class", "teacher_assignment", "classroom")
                .first()
            )
            if base_slot:
                base_slot.substitute_teacher = sub.substitute_teacher
                base_slot.save(update_fields=["substitute_teacher"])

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

        sub.timetable_synced = True
        sub.notified_at = now
        sub.save(update_fields=["timetable_synced", "notified_at"])


class FacultyLeaveBalanceView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        profile = _get_teacher_profile(request.user)
        if not profile:
            return Response({"detail": "Active faculty profile not found."}, status=status.HTTP_404_NOT_FOUND)

        month_start = timezone.localdate().replace(day=1)

        policies = LeaveQuotaPolicy.objects.filter(is_active=True)
        if profile.department_id:
            dept_pol = policies.filter(department_id=profile.department_id)
            policies = dept_pol if dept_pol.exists() else policies.filter(department__isnull=True)
        else:
            policies = policies.filter(department__isnull=True)

        policy_map = {p.leave_type: p for p in policies}

        user_leaves = FacultyLeaveRequest.objects.filter(requester=profile).exclude(
            hod_status=ApprovalStatusChoices.REJECTED,
            principal_status=ApprovalStatusChoices.REJECTED,
        )

        data = {}
        for code, _label in LeaveTypeChoices.choices:
            key = code.lower()
            pol = policy_map.get(code)
            type_qs = user_leaves.filter(leave_type=code)

            total_used = sum(r.days for r in type_qs)
            monthly_used = sum(r.days for r in type_qs.filter(from_date__gte=month_start))

            m_quota = pol.monthly_quota if pol else None
            a_quota = pol.annual_quota if pol else None

            data[key] = {
                "monthly_quota": m_quota,
                "monthly_used": monthly_used,
                "monthly_remaining": max(0, m_quota - monthly_used) if m_quota is not None else None,
                "total_quota": a_quota,
                "used": total_used,
                "remaining": max(0, a_quota - total_used) if a_quota is not None else None,
            }

        return Response(data, status=status.HTTP_200_OK)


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
            .filter(Q(teacher_assignment__teacher=profile) | Q(substitute_teacher=profile))
            .select_related("period", "academic_class", "teacher_assignment__subject")
            .order_by("period__period_number")
        )
        for slot in user_slots:
            if slot.period:
                slots_by_day.setdefault(slot.period.day_of_week, []).append(slot)

        periods = []
        for day in _iter_dates(start_d, end_d):
            day_code = DAY_TO_CODE.get(day.weekday())
            for slot in slots_by_day.get(day_code, []):
                p_num = slot.period.period_number
                sub = (
                    slot.teacher_assignment.subject
                    if (slot.teacher_assignment and slot.teacher_assignment.subject)
                    else None
                )
                ac = slot.academic_class
                periods.append(
                    {
                        "slot_key": f"{day.isoformat()}-P{p_num}",
                        "date": day.isoformat(),
                        "period": p_num,
                        "subject_id": sub.id if sub else None,
                        "subject_name": sub.name if sub else "",
                        "class_id": ac.id if ac else None,
                        "class_name": str(ac) if ac else "",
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

                sub_teacher = None
                sub_teacher_id = item.get("substitute_teacher_id")
                if sub_teacher_id:
                    free_ids = {
                        t["id"] for t in _get_free_teachers_for_slot(profile, sub_date, period_num)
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

                FacultyLeaveSubstitution.objects.update_or_create(
                    leave_request=lr,
                    date=sub_date,
                    period=period_num,
                    defaults={
                        "slot_key": item.get("slot_key") or f"{sub_date.isoformat()}-P{period_num}",
                        "subject_name": item.get("subject_name") or "",
                        "class_name": item.get("class_name") or "",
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

        return Response(_serialize_leave_request(lr), status=status.HTTP_201_CREATED)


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
        if status_filter:
            qs = qs.filter(hod_status=status_filter.upper())

        return Response(
            [_serialize_leave_request(lr, include_free_teachers=True) for lr in qs],
            status=status.HTTP_200_OK,
        )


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
        if status_filter:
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
                        t["id"] for t in _get_free_teachers_for_slot(lr.requester, sub.date, sub.period)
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

            serialized = _serialize_leave_request(lr, include_free_teachers=True)

        return Response(serialized, status=status.HTTP_200_OK)