from collections import defaultdict
from django.db import transaction
from django.db.models import Count, Q
from django.utils import timezone
from django.utils.timesince import timesince

from academics.models import (
    AcademicClass,
    AcademicYear,
    Course,
    CourseBasketItem,
    Department,
    DepartmentHODAssignment,
    Subject,
)
from attendance.models import AttendanceRecord, AttendanceSession, DigitalLogBookEntry, LateRecord
from attendance.services import sync_digital_logbook_entry
from common.models import AuditLog
from common.utils import classify_language_department, get_admin_enabled_semesters_for_class
from faculty.models import (
    ApprovalStatusChoices,
    ClassTeacherAssignment,
    FacultyLeaveRequest,
    FacultyLeaveSubstitution,
    SubjectNote,
    TeacherAssignment,
    TeacherProfile,
)
from grading.models import FYUGPMarkRecord
from notifications.models import Notification
from students.models import (
    HistoricalSemesterMark,
    StudentAcademicEnrollment,
    StudentFine,
    StudentLeaveRequest,
    StudentMaster,
    StudentSubjectEnrollment,
)
from timetable.models import PeriodDefinition, TimetableSlot

from .models import CustomUser


DAY_TO_CODE = {0: "MON", 1: "TUE", 2: "WED", 3: "THU", 4: "FRI", 5: "SAT", 6: "SUN"}
DAY_ORDER = {"MON": 1, "TUE": 2, "WED": 3, "THU": 4, "FRI": 5, "SAT": 6, "SUN": 7}
ATTENDED_STATUSES = {"PRESENT", "LATE", "EXCUSED"}

EXCLUDED_UG_HINDI_CODES = {"HINDI", "HIN", "LANG_HINDI"}
EXCLUDED_UG_HINDI_NAMES = {"HINDI", "HINDI DEPARTMENT", "DEPARTMENT OF HINDI"}
PG_PROGRAMME_PREFIXES = ("MCA", "MBA", "MSW", "MCOM")


def normalize_academic_level_param(raw_val, allow_all=True):
    s = str(raw_val or "").strip().upper()
    if not s:
        return "ALL" if allow_all else None
    if allow_all and s == "ALL":
        return "ALL"
    if s in ("PG", "POSTGRADUATE", "MASTER"):
        return "PG"
    if s in ("UG", "UNDERGRADUATE", "FYUGP"):
        return "UG"
    return "__INVALID__"


def resolve_department_academic_level(dept):
    if not dept:
        return "UG"
    explicit = str(getattr(dept, "academic_level", "") or "").strip().upper()
    if explicit == "PG":
        return "PG"
    code = str(getattr(dept, "code", "") or "").strip().upper()
    if any(code == p or code.startswith(p) for p in PG_PROGRAMME_PREFIXES):
        return "PG"
    return "UG"


def is_excluded_ug_hindi_department(dept):
    if not dept or resolve_department_academic_level(dept) != "UG":
        return False
    code = str(getattr(dept, "code", "") or "").strip().upper()
    name = str(getattr(dept, "name", "") or "").strip().upper()
    return code in EXCLUDED_UG_HINDI_CODES or name in EXCLUDED_UG_HINDI_NAMES


def _resolve_user_academic_level(user, fallback_dept=None):
    if fallback_dept:
        return resolve_department_academic_level(fallback_dept)
    tp = getattr(user, "teacher_profile", None) if user else None
    if tp and getattr(tp, "department", None):
        return resolve_department_academic_level(tp.department)
    if tp and getattr(tp, "academic_level", None) in ("UG", "PG"):
        return tp.academic_level
    req_dept = getattr(user, "requested_department", None) if user else None
    if req_dept:
        return resolve_department_academic_level(req_dept)
    raw = str(getattr(user, "academic_level", "") or "").strip().upper()
    return "PG" if raw == "PG" else "UG"


def _compute_att_status_label(pct):
    if pct is None:
        return "No Data"
    if pct >= 75:
        return "Healthy"
    if pct >= 65:
        return "Watch"
    return "Alert"


def _format_time_disp(t_obj):
    if not t_obj:
        return ""
    return t_obj.strftime("%I:%M %p").lstrip("0")


def _compute_semester_attendance_rate(sem_num, today):
    """Computes institution-wide cumulative attendance percentage for a given semester up to today."""
    daily_qs = AttendanceSession.objects.filter(
        session_type=AttendanceSession.SessionType.CLASS_DAILY,
        session_date__lte=today,
        remarks__contains=f"[SEM:{sem_num}]",
    )
    if sem_num in (1, 3, 5, 7):
        yr_num = (sem_num - 1) // 2 + 1
        daily_qs = AttendanceSession.objects.filter(
            session_type=AttendanceSession.SessionType.CLASS_DAILY,
            session_date__lte=today,
        ).filter(
            Q(remarks__contains=f"[SEM:{sem_num}]")
            | (Q(academic_class__year_number=yr_num) & ~Q(remarks__contains="[SEM:"))
        )

    recs = AttendanceRecord.objects.filter(session__in=daily_qs)
    total = recs.count()
    if total == 0:
        lect_qs = AttendanceSession.objects.filter(
            session_type=AttendanceSession.SessionType.SUBJECT_LECTURE,
            session_date__lte=today,
        ).filter(
            Q(assignment__subject__semester_number=sem_num)
            | Q(assignment__course_basket_item__course_basket__semester_number=sem_num)
        )
        recs = AttendanceRecord.objects.filter(session__in=lect_qs)
        total = recs.count()

    if total == 0:
        return None
    present = recs.filter(status__in=ATTENDED_STATUSES).count()
    return round((present / total) * 100, 1)


def build_principal_dashboard_summary(dept_count_fn, academic_year_param=None, academic_level_param=None):
    """Aggregates live PostgreSQL KPIs for PrincipalDashboard.jsx scoped by academic_level ('UG' | 'PG' | 'ALL')."""
    today = timezone.localdate()
    now_time = timezone.localtime().time()
    level_filter = normalize_academic_level_param(academic_level_param, allow_all=True)
    if level_filter == "__INVALID__":
        level_filter = "ALL"

    active_depts = list(Department.objects.filter(is_active=True).order_by("name"))
    dept_by_id = {d.id: d for d in active_depts}
    courses_by_dept = defaultdict(list)
    for crs in Course.objects.filter(is_active=True):
        courses_by_dept[crs.department_id].append(crs)

    # Pre-aggregate active classes per department for UG and PG batches
    active_classes_qs = AcademicClass.objects.filter(
        is_active=True,
        academic_year__is_archived=False,
    ).select_related("course__department", "academic_year")
    if academic_year_param and AcademicYear.objects.filter(name__iexact=academic_year_param).exists():
        active_classes_qs = active_classes_qs.filter(academic_year__name__iexact=academic_year_param)

    active_classes = list(active_classes_qs)
    enabled_batches_by_dept = defaultdict(int)
    ug_active_batches_total = 0
    pg_active_batches_total = 0
    for ac in active_classes:
        dept = ac.course.department if (ac.course and ac.course.department) else None
        if not dept or is_excluded_ug_hindi_department(dept):
            continue
        enabled_sems = get_admin_enabled_semesters_for_class(ac, role_key="PRINCIPAL")
        if enabled_sems:
            enabled_batches_by_dept[dept.id] += 1
            if resolve_department_academic_level(dept) == "PG":
                pg_active_batches_total += 1
            else:
                ug_active_batches_total += 1

    # Single-query attendance aggregates by department for today and cumulative
    today_att_by_dept = {
        row["session__academic_class__course__department_id"]: row
        for row in (
            AttendanceRecord.objects.filter(session__session_date=today)
            .values("session__academic_class__course__department_id")
            .annotate(
                total_cnt=Count("id"),
                present_cnt=Count("id", filter=Q(status__in=list(ATTENDED_STATUSES))),
                absent_cnt=Count("id", filter=Q(status="ABSENT")),
                late_cnt=Count("id", filter=Q(status="LATE")),
            )
        )
    }
    cum_att_by_dept = {
        row["session__academic_class__course__department_id"]: row
        for row in (
            AttendanceRecord.objects.filter(session__session_date__lte=today)
            .values("session__academic_class__course__department_id")
            .annotate(
                total_cnt=Count("id"),
                present_cnt=Count("id", filter=Q(status__in=list(ATTENDED_STATUSES))),
            )
        )
    }

    # Late arrival counts from LateRecord for today split by track
    today_late_records = list(
        LateRecord.objects.filter(late_date=today).select_related(
            "department",
            "academic_class__course__department",
            "student__department",
        )
    )
    late_by_dept = defaultdict(int)
    late_ug = 0
    late_pg = 0
    for lr_rec in today_late_records:
        st_dept = (
            getattr(lr_rec, "department", None)
            or (
                lr_rec.academic_class.course.department
                if (getattr(lr_rec, "academic_class", None) and lr_rec.academic_class.course)
                else None
            )
            or (lr_rec.student.department if getattr(lr_rec, "student", None) else None)
        )
        if st_dept and is_excluded_ug_hindi_department(st_dept):
            continue
        lvl = (
            resolve_department_academic_level(st_dept)
            if st_dept
            else (getattr(lr_rec, "academic_level", "UG") or "UG")
        )
        if lvl == "PG":
            late_pg += 1
        else:
            late_ug += 1
        if st_dept:
            late_by_dept[st_dept.id] += 1

    ug_departments = []
    pg_programmes = []
    dept_strength = []
    ug_std_count = 0
    ug_lang_count = 0
    pg_dept_count = 0
    ug_total_enrolled = 0
    pg_total_enrolled = 0
    ug_att_present_sum = 0
    ug_att_total_sum = 0
    pg_att_present_sum = 0
    pg_att_total_sum = 0
    absent_ug = 0
    absent_pg = 0
    att_late_ug = 0
    att_late_pg = 0

    for d in active_depts:
        if is_excluded_ug_hindi_department(d):
            continue
        dept_level = resolve_department_academic_level(d)
        meta = classify_language_department(d, courses=courses_by_dept.get(d.id, []))
        s_count = dept_count_fn(d)

        t_stat = today_att_by_dept.get(d.id, {})
        c_stat = cum_att_by_dept.get(d.id, {})
        t_tot = int(t_stat.get("total_cnt") or 0)
        t_pres = int(t_stat.get("present_cnt") or 0)
        t_abs = int(t_stat.get("absent_cnt") or 0)
        t_late = max(late_by_dept.get(d.id, 0), int(t_stat.get("late_cnt") or 0))
        c_tot = int(c_stat.get("total_cnt") or 0)
        c_pres = int(c_stat.get("present_cnt") or 0)

        dept_att_pct = (
            round((t_pres / t_tot) * 100, 1)
            if t_tot > 0
            else (round((c_pres / c_tot) * 100, 1) if c_tot > 0 else None)
        )
        batches_cnt = enabled_batches_by_dept.get(d.id, 0)
        row_payload = {
            "id": d.id,
            "code": d.code,
            "name": d.name,
            "academic_level": dept_level,
            "batches_count": batches_cnt,
            "batches_label": f"{batches_cnt} Batch{'es' if batches_cnt != 1 else ''}",
            "student_count": s_count,
            "present": t_pres,
            "absent": t_abs,
            "late": t_late,
            "attendance_percentage": dept_att_pct,
            "status": _compute_att_status_label(dept_att_pct),
        }

        if dept_level == "PG":
            pg_dept_count += 1
            pg_total_enrolled += s_count
            absent_pg += t_abs
            att_late_pg += int(t_stat.get("late_cnt") or 0)
            pg_att_present_sum += t_pres if t_tot > 0 else c_pres
            pg_att_total_sum += t_tot if t_tot > 0 else c_tot
            if level_filter != "UG":
                pg_programmes.append(row_payload)
        else:
            if meta.get("is_second_language_department") or meta.get("is_language_department"):
                ug_lang_count += 1
            else:
                ug_std_count += 1
            if not meta.get("is_second_language_department"):
                ug_total_enrolled += s_count
            absent_ug += t_abs
            att_late_ug += int(t_stat.get("late_cnt") or 0)
            ug_att_present_sum += t_pres if t_tot > 0 else c_pres
            ug_att_total_sum += t_tot if t_tot > 0 else c_tot
            if (s_count > 0 or not meta.get("is_second_language_department")) and level_filter != "PG":
                ug_departments.append(row_payload)

        if (level_filter == "ALL" or level_filter == dept_level) and (
            s_count > 0 or dept_level == "PG" or not meta.get("is_second_language_department")
        ):
            dept_strength.append(row_payload)

    # Supplement UG/PG direct StudentMaster counts when students are active but not yet linked to class enrollment
    direct_ug_students = (
        StudentMaster.objects.exclude(
            academic_status__in=[StudentMaster.AcademicStatus.DISCONTINUED, StudentMaster.AcademicStatus.ALUMNI]
        )
        .filter(Q(department__isnull=True) | Q(department__academic_level="UG"))
        .exclude(
            Q(department__code__in=list(EXCLUDED_UG_HINDI_CODES))
            | Q(department__name__iexact="Hindi")
            | Q(department__name__iexact="Hindi Department")
        )
        .exclude(department__code__regex=r"^(MCA|MBA|MSW|MCOM)")
        .count()
    )
    direct_pg_students = (
        StudentMaster.objects.exclude(
            academic_status__in=[StudentMaster.AcademicStatus.DISCONTINUED, StudentMaster.AcademicStatus.ALUMNI]
        )
        .filter(
            Q(department__academic_level="PG")
            | Q(department__code__regex=r"^(MCA|MBA|MSW|MCOM)")
        )
        .count()
    )
    ug_total_enrolled = max(ug_total_enrolled, direct_ug_students)
    pg_total_enrolled = max(pg_total_enrolled, direct_pg_students)
    dept_strength.sort(key=lambda x: (-x["student_count"], x["name"]))

    # Faculty & HOD counts scoped by level
    active_tp_qs = TeacherProfile.objects.filter(is_active=True).select_related("department")
    tp_ug = 0
    tp_pg = 0
    for tp in active_tp_qs:
        d = tp.department
        if d and is_excluded_ug_hindi_department(d):
            continue
        lvl = resolve_department_academic_level(d) if d else (getattr(tp, "academic_level", "UG") or "UG")
        if lvl == "PG":
            tp_pg += 1
        else:
            tp_ug += 1

    active_hod_assigns = list(
        DepartmentHODAssignment.objects.filter(is_active=True, department__is_active=True).select_related("department")
    )
    hods_ug = sum(
        1
        for ha in active_hod_assigns
        if not is_excluded_ug_hindi_department(ha.department) and resolve_department_academic_level(ha.department) == "UG"
    )
    hods_pg = sum(1 for ha in active_hod_assigns if resolve_department_academic_level(ha.department) == "PG")

    # Pending approvals split UG vs PG
    all_pending = build_principal_pending_approvals(academic_level_param="ALL")
    approvals_ug = sum(1 for p in all_pending if p.get("academic_level") == "UG")
    approvals_pg = sum(1 for p in all_pending if p.get("academic_level") == "PG")

    # Faculty on leave today split UG vs PG
    leave_today_qs = (
        FacultyLeaveRequest.objects.filter(
            from_date__lte=today,
            to_date__gte=today,
            hod_status=ApprovalStatusChoices.APPROVED,
        )
        .exclude(principal_status=ApprovalStatusChoices.REJECTED)
        .select_related("requester__user", "requester__department")
        .prefetch_related("substitutions__substitute_teacher__user")
        .order_by("requester__user__first_name", "id")
    )
    faculty_leave_ug = 0
    faculty_leave_pg = 0
    faculty_on_leave_today = []
    for lr in leave_today_qs:
        ru = lr.requester.user if lr.requester else None
        dept = lr.requester.department if lr.requester else None
        if dept and is_excluded_ug_hindi_department(dept):
            continue
        lr_lvl = (
            resolve_department_academic_level(dept)
            if dept
            else (getattr(lr, "academic_level", "UG") or "UG")
        )
        if lr_lvl == "PG":
            faculty_leave_pg += 1
        else:
            faculty_leave_ug += 1
        if level_filter != "ALL" and lr_lvl != level_filter:
            continue
        first_sub = next(iter(lr.substitutions.all()), None)
        sub_user = first_sub.substitute_teacher.user if (first_sub and first_sub.substitute_teacher) else None
        faculty_on_leave_today.append({
            "id": lr.id,
            "teacher_name": (ru.get_full_name() or ru.username) if ru else "Faculty",
            "department": dept.code if dept else "",
            "dept_track": f"{dept.code if dept else 'Dept'} · {lr_lvl}",
            "academic_level": lr_lvl,
            "leave_type": lr.get_leave_type_display(),
            "substitute_name": (sub_user.get_full_name() or sub_user.username) if sub_user else "Pending",
        })

    # Period schedule from PeriodDefinition (zero fake fallback entries if unconfigured)
    day_code = DAY_TO_CODE.get(today.weekday(), "MON")
    day_periods = list(
        PeriodDefinition.objects.filter(day_of_week=day_code, is_break=False).order_by("period_number")
    )
    periods_by_num = {}
    for pd in day_periods:
        periods_by_num.setdefault(pd.period_number, pd)

    def _build_period_pills(max_periods):
        pills = []
        live_labels = []
        for p_num in sorted(periods_by_num.keys()):
            if p_num > max_periods:
                continue
            pd = periods_by_num[p_num]
            if pd.start_time and pd.end_time:
                if pd.start_time <= now_time <= pd.end_time:
                    st = "LIVE"
                    live_labels.append(f"P{p_num} Live")
                elif now_time > pd.end_time:
                    st = "DONE"
                else:
                    st = "NEXT"
            else:
                st = "NEXT"
            pills.append({"label": f"P{p_num}", "status": st})
        return pills, (", ".join(live_labels) if live_labels else f"{len(pills)} Scheduled Periods") if pills else ""

    ug_periods, ug_live_summary = _build_period_pills(5)
    pg_periods, pg_live_summary = _build_period_pills(6)

    today_subs_count = FacultyLeaveSubstitution.objects.filter(date=today).count()
    today_sub_assigned = FacultyLeaveSubstitution.objects.filter(date=today, substitute_teacher__isnull=False).count()
    substitutions_summary = (
        f"{today_sub_assigned}/{today_subs_count} Substitutions Assigned Today"
        if today_subs_count > 0
        else "No active substitutions scheduled today"
    )

    sem1_att = _compute_semester_attendance_rate(1, today)
    sem3_att = _compute_semester_attendance_rate(3, today)

    today_recs = AttendanceRecord.objects.filter(session__session_date=today)
    if level_filter in ("UG", "PG"):
        level_dept_ids = [
            d.id for d in active_depts
            if not is_excluded_ug_hindi_department(d) and resolve_department_academic_level(d) == level_filter
        ]
        today_recs = today_recs.filter(session__academic_class__course__department_id__in=level_dept_ids)

    today_total = today_recs.count()
    today_pct = (
        round((today_recs.filter(status__in=ATTENDED_STATUSES).count() / today_total) * 100, 1)
        if today_total > 0
        else None
    )
    if today_pct is None:
        all_recs = AttendanceRecord.objects.filter(session__session_date__lte=today)
        if level_filter in ("UG", "PG"):
            all_recs = all_recs.filter(session__academic_class__course__department_id__in=level_dept_ids)
        all_total = all_recs.count()
        overall_pct = (
            round((all_recs.filter(status__in=ATTENDED_STATUSES).count() / all_total) * 100, 1)
            if all_total > 0
            else None
        )
        comparison_text = (
            f"Cumulative Attendance: {overall_pct}% across {all_total} records"
            if overall_pct is not None
            else "No attendance sessions recorded yet"
        )
    else:
        overall_pct = today_pct
        comparison_text = f"Today's Attendance: {today_pct}% across {today_total} records"

    ug_att_pct = round((ug_att_present_sum / ug_att_total_sum) * 100, 1) if ug_att_total_sum > 0 else None
    pg_att_pct = round((pg_att_present_sum / pg_att_total_sum) * 100, 1) if pg_att_total_sum > 0 else None

    late_ug_effective = max(late_ug, att_late_ug)
    late_pg_effective = max(late_pg, att_late_pg)

    if level_filter == "PG":
        total_depts_out = pg_dept_count
        dept_meta = f"{pg_dept_count} PG Programmes"
        total_faculty_out = tp_pg
        faculty_meta = f"{hods_pg} PG HODs assigned"
        total_students_out = pg_total_enrolled
        active_batches_out = pg_active_batches_total
        pending_out = approvals_pg
        absent_out = absent_pg
        late_out = late_pg_effective
        leave_out = faculty_leave_pg
    elif level_filter == "UG":
        total_depts_out = ug_std_count + ug_lang_count
        dept_meta = f"{ug_std_count} Academic · {ug_lang_count} Language (excl. UG Hindi pool)"
        total_faculty_out = tp_ug
        faculty_meta = f"{hods_ug} UG HODs assigned"
        total_students_out = ug_total_enrolled
        active_batches_out = ug_active_batches_total
        pending_out = approvals_ug
        absent_out = absent_ug
        late_out = late_ug_effective
        leave_out = faculty_leave_ug
    else:
        total_depts_out = ug_std_count + ug_lang_count + pg_dept_count
        dept_meta = f"{ug_std_count} UG Academic · {ug_lang_count} Language · {pg_dept_count} PG"
        total_faculty_out = tp_ug + tp_pg
        faculty_meta = f"{hods_ug + hods_pg} HODs assigned"
        total_students_out = ug_total_enrolled + pg_total_enrolled
        active_batches_out = ug_active_batches_total + pg_active_batches_total
        pending_out = approvals_ug + approvals_pg
        absent_out = absent_ug + absent_pg
        late_out = late_ug_effective + late_pg_effective
        leave_out = faculty_leave_ug + faculty_leave_pg

    tt_qs = TimetableSlot.objects.filter(
        is_active=True,
        period__day_of_week=day_code,
        academic_class__academic_year__is_archived=False,
    )
    if level_filter in ("UG", "PG"):
        tt_qs = tt_qs.filter(
            Q(academic_class__academic_level=level_filter)
            | Q(academic_class__course__department_id__in=level_dept_ids)
        )
    today_timetable_count = tt_qs.count()

    notices_qs = Notification.objects.filter(status="PUBLISHED")
    if level_filter in ("UG", "PG"):
        notices_qs = notices_qs.filter(Q(academic_level=level_filter) | Q(academic_level__isnull=True, target_audience="COLLEGE_ALL"))
    notices_count = notices_qs.count()

    return {
        "academic_level": level_filter,
        "total_departments": total_depts_out,
        "department_meta": dept_meta,
        "total_faculty": total_faculty_out,
        "total_teachers": total_faculty_out,
        "faculty_meta": faculty_meta,
        "total_students": total_students_out,
        "students_meta": f"Across {active_batches_out} active batches",
        "absent_students_today": absent_out,
        "absent_ug": absent_ug,
        "absent_pg": absent_pg,
        "late_comers_today": late_out,
        "late_ug": late_ug_effective,
        "late_pg": late_pg_effective,
        "late_meta": f"{late_out} recorded today" if late_out else "No late arrivals today",
        "faculty_on_leave_count": leave_out,
        "faculty_leave_ug": faculty_leave_ug,
        "faculty_leave_pg": faculty_leave_pg,
        "faculty_leave_meta": f"{today_sub_assigned} substitute(s) assigned" if today_sub_assigned else "On approved leave today",
        "faculty_on_leave_today": faculty_on_leave_today,
        "pending_approvals_count": pending_out,
        "pending_approvals": pending_out,
        "approvals_ug": approvals_ug,
        "approvals_pg": approvals_pg,
        "approvals_meta": f"{pending_out} awaiting review" if pending_out else "All caught up",
        "department_strength": dept_strength,
        "ug_total_enrolled": ug_total_enrolled,
        "ug_active_batches": ug_active_batches_total,
        "ug_attendance_percentage": ug_att_pct,
        "ug_departments": ug_departments,
        "pg_total_enrolled": pg_total_enrolled,
        "pg_active_batches": pg_active_batches_total,
        "pg_attendance_percentage": pg_att_pct,
        "pg_programmes": pg_programmes,
        "ug_periods": ug_periods,
        "ug_live_summary": ug_live_summary,
        "pg_periods": pg_periods,
        "pg_live_summary": pg_live_summary,
        "substitutions_summary": substitutions_summary,
        "semester_1_attendance": sem1_att,
        "semester_3_attendance": sem3_att,
        "today_attendance_percentage": today_pct,
        "overall_attendance_percentage": overall_pct,
        "attendance_comparison_text": comparison_text,
        "today_timetable_count": today_timetable_count,
        "notices_count": notices_count,
    }


def build_principal_today_timetable():
    today = timezone.localdate()
    day_code = DAY_TO_CODE.get(today.weekday(), "MON")
    slots = (
        TimetableSlot.objects.filter(
            is_active=True,
            period__day_of_week=day_code,
            academic_class__academic_year__is_archived=False,
            academic_class__is_active=True,
        )
        .select_related(
            "period",
            "academic_class__course__department",
            "academic_class__academic_year",
            "teacher_assignment__subject",
            "teacher_assignment__teacher__user",
            "course_basket_item__subject",
        )
        .order_by("period__period_number", "academic_class__course__code")[:40]
    )
    items = []
    for s in slots:
        sub = (
            s.teacher_assignment.subject
            if (s.teacher_assignment and s.teacher_assignment.subject)
            else (s.course_basket_item.subject if s.course_basket_item else None)
        )
        t_user = s.teacher_assignment.teacher.user if (s.teacher_assignment and s.teacher_assignment.teacher) else None
        dept = s.academic_class.course.department if (s.academic_class and s.academic_class.course) else None
        p_num = s.period.period_number if s.period else ""
        t_lbl = (
            f"P{p_num} · {_format_time_disp(s.period.start_time)}"
            if (s.period and s.period.start_time)
            else f"Period {p_num}"
        )
        items.append({
            "id": s.id,
            "period_number": p_num,
            "time_label": t_lbl,
            "start_time": _format_time_disp(s.period.start_time) if s.period else "",
            "title": f"{sub.code} — {sub.name}" if sub else s.get_slot_type_display(),
            "subject_name": sub.name if sub else s.get_slot_type_display(),
            "subtitle": " · ".join(
                part for part in [
                    dept.code if dept else "",
                    str(s.academic_class) if s.academic_class else "",
                    (t_user.get_full_name() or t_user.username) if t_user else "",
                ] if part
            ),
            "department_name": dept.name if dept else "",
        })
    return items


def build_principal_notices(limit=10, academic_level_param=None):
    level_filter = normalize_academic_level_param(academic_level_param, allow_all=True)
    qs = Notification.objects.filter(status="PUBLISHED").select_related("sender", "department")
    if level_filter in ("UG", "PG"):
        qs = qs.filter(Q(academic_level=level_filter) | Q(academic_level__isnull=True, target_audience="COLLEGE_ALL"))
    raw = qs.order_by("-is_pinned", "-created_at")[: max(1, min(int(limit or 10), 50)) * 3]
    seen = set()
    results = []
    for n in raw:
        dedupe_key = (n.title.strip().lower(), n.created_at.date().isoformat() if n.created_at else "")
        if dedupe_key in seen:
            continue
        seen.add(dedupe_key)
        sender_name = (n.sender.get_full_name() or n.sender.username) if n.sender else "Administration"
        dept_tag = f" · {n.department.code}" if n.department else ""
        results.append({
            "id": n.id,
            "title": n.title,
            "message": n.message,
            "notification_type": n.notification_type,
            "priority": n.priority,
            "academic_level": getattr(n, "academic_level", None),
            "posted_by": f"{sender_name}{dept_tag}",
            "created_at": n.created_at.isoformat() if n.created_at else None,
            "time_ago": f"{timesince(n.created_at).split(',')[0]} ago" if n.created_at else "",
        })
        if len(results) >= int(limit or 10):
            break
    return results


def build_principal_pending_approvals(academic_level_param=None):
    level_filter = normalize_academic_level_param(academic_level_param, allow_all=True)
    items = []

    for u in CustomUser.objects.filter(
        role=CustomUser.Role.HOD, account_status=CustomUser.AccountStatus.PENDING
    ).select_related("requested_department").order_by("-created_at"):
        dept_name = u.requested_department.name if u.requested_department else "Unassigned"
        hod_level = (
            resolve_department_academic_level(u.requested_department)
            if u.requested_department
            else _resolve_user_academic_level(u)
        )
        if level_filter in ("UG", "PG") and hod_level != level_filter:
            continue
        subtitle = (
            f"Requested Dept: {dept_name} ({hod_level})"
            if u.requested_department
            else f"{u.email} · Track: {hod_level} · Approve account first, then assign {hod_level} department"
        )
        items.append({
            "id": f"hod_{u.id}",
            "item_type": "HOD_APPLICATION",
            "principal_actionable": True,
            "academic_level": hod_level,
            "requester_name": u.get_full_name() or u.username,
            "title": f"HOD Application ({hod_level}) · {u.get_full_name() or u.username}",
            "subtitle": subtitle,
            "category": "HOD Registration",
            "department_id": u.requested_department_id,
            "department_code": u.requested_department.code if u.requested_department else "",
            "department_name": dept_name,
            "created_at": u.created_at.isoformat() if u.created_at else None,
        })

    for lr in FacultyLeaveRequest.objects.filter(
        hod_status=ApprovalStatusChoices.APPROVED,
        principal_status=ApprovalStatusChoices.PENDING,
    ).select_related("requester__user", "requester__department").prefetch_related(
        "substitutions__substitute_teacher__user"
    ).order_by("-created_at"):
        ru = lr.requester.user if lr.requester else None
        dept = lr.requester.department if lr.requester else None
        lr_level = (
            resolve_department_academic_level(dept)
            if dept
            else (getattr(lr, "academic_level", None) or _resolve_user_academic_level(ru))
        )
        if level_filter in ("UG", "PG") and lr_level != level_filter:
            continue
        subs_list = []
        for s in lr.substitutions.all():
            sub_u = s.substitute_teacher.user if s.substitute_teacher else None
            subs_list.append({
                "id": s.id,
                "date": s.date.isoformat() if s.date else None,
                "period": s.period,
                "subject_name": s.subject_name,
                "class_name": s.class_name,
                "substitute_teacher_name": (sub_u.get_full_name() or sub_u.username) if sub_u else "Unassigned",
                "substitution_status": s.substitution_status,
            })
        items.append({
            "id": f"leave_{lr.id}",
            "leave_id": lr.id,
            "item_type": "FACULTY_LEAVE",
            "principal_actionable": True,
            "academic_level": lr_level,
            "requester_name": (ru.get_full_name() or ru.username) if ru else "Faculty",
            "title": f"{(ru.get_full_name() or ru.username) if ru else 'Faculty'} — {lr.get_leave_type_display()}",
            "subtitle": f"{lr.from_date} to {lr.to_date} ({lr.days}d) · HOD Approved",
            "category": "Faculty Leave",
            "department_id": dept.id if dept else None,
            "department_code": dept.code if dept else "",
            "department_name": dept.name if dept else "",
            "from_date": lr.from_date.isoformat() if lr.from_date else None,
            "to_date": lr.to_date.isoformat() if lr.to_date else None,
            "days": lr.days,
            "leave_type": lr.leave_type,
            "leave_type_label": lr.get_leave_type_display(),
            "reason": lr.reason,
            "hod_status": lr.hod_status,
            "principal_status": lr.principal_status,
            "substitutions": subs_list,
            "created_at": lr.created_at.isoformat() if lr.created_at else None,
        })

    for ta in TeacherAssignment.objects.filter(
        approval_status="PENDING", is_active=True
    ).select_related("teacher__user", "teacher__department", "subject", "academic_class__course__department").order_by("-created_at"):
        tu = ta.teacher.user if ta.teacher else None
        t_dept = ta.academic_class.course.department if (ta.academic_class and ta.academic_class.course) else None
        ta_level = (
            getattr(ta.academic_class, "academic_level", None)
            or (resolve_department_academic_level(t_dept) if t_dept else "UG")
        )
        if level_filter in ("UG", "PG") and ta_level != level_filter:
            continue
        items.append({
            "id": f"ta_{ta.id}",
            "item_type": "TEACHER_ASSIGNMENT",
            "principal_actionable": False,
            "academic_level": ta_level,
            "requester_name": (tu.get_full_name() or tu.username) if tu else "Faculty",
            "title": f"Allocation: {ta.subject.code} ({ta.subject.name})",
            "subtitle": f"{(tu.get_full_name() or tu.username) if tu else 'Faculty'} -> {ta.academic_class}",
            "category": "Cross-Dept Subject Allocation",
            "department_id": t_dept.id if t_dept else None,
            "department_code": t_dept.code if t_dept else "",
            "department_name": t_dept.name if t_dept else "",
            "created_at": ta.created_at.isoformat() if ta.created_at else None,
        })

    for u in CustomUser.objects.filter(
        role=CustomUser.Role.TEACHER, account_status=CustomUser.AccountStatus.PENDING
    ).select_related("requested_department", "teacher_profile__department").order_by("-created_at"):
        tp = getattr(u, "teacher_profile", None)
        dept = (tp.department if tp else None) or u.requested_department
        fac_level = _resolve_user_academic_level(u, fallback_dept=dept)
        if level_filter in ("UG", "PG") and fac_level != level_filter:
            continue
        items.append({
            "id": f"teacher_{u.id}",
            "item_type": "FACULTY_REGISTRATION",
            "principal_actionable": False,
            "academic_level": fac_level,
            "requester_name": u.get_full_name() or u.username,
            "title": f"Faculty Registration · {u.get_full_name() or u.username}",
            "subtitle": f"Department: {dept.name if dept else 'Unassigned'} ({fac_level})",
            "category": "Faculty Registration",
            "department_id": dept.id if dept else None,
            "department_code": dept.code if dept else "",
            "department_name": dept.name if dept else "",
            "created_at": u.created_at.isoformat() if u.created_at else None,
        })

    return items


def execute_principal_approval_decision(item_id, decision, actor_user, reason="", assign_fn=None):
    raw_id = str(item_id or "").strip()
    is_approve = str(decision or "").strip().lower() in ("approve", "approved")
    is_principal = getattr(actor_user, "role", "") == CustomUser.Role.PRINCIPAL
    now = timezone.now()

    if raw_id.startswith("hod_"):
        uid = raw_id[4:]
        candidate = CustomUser.objects.filter(id=uid, role=CustomUser.Role.HOD).first()
        if not candidate:
            return None, "HOD applicant not found."
        if is_approve:
            dept = candidate.requested_department
            if dept:
                if assign_fn:
                    assign_fn(dept, candidate, actor_user)
                return True, f"HOD '{candidate.username}' approved for {dept.name}."

            with transaction.atomic():
                candidate.account_status = CustomUser.AccountStatus.ACTIVE
                candidate.is_active = True
                candidate.approved_by = actor_user
                candidate.approval_date = now
                candidate.save(
                    update_fields=["account_status", "is_active", "approved_by", "approval_date", "updated_at"]
                )
                AuditLog.objects.create(
                    user=actor_user,
                    action="HOD_ACCOUNT_APPROVED",
                    module="ACADEMICS",
                    object_type="CustomUser",
                    object_id=str(candidate.id),
                    metadata={
                        "hod_username": candidate.username,
                        "hod_email": candidate.email,
                        "approved_by": getattr(actor_user, "username", ""),
                    },
                )
                Notification.objects.create(
                    recipient=candidate,
                    sender=actor_user,
                    title="HOD Account Approved",
                    message=(
                        "Your HOD registration has been approved by the Principal. "
                        "Your department will be assigned shortly from Principal Departments."
                    ),
                    notification_type=Notification.NotificationType.SYSTEM,
                    status="PUBLISHED",
                )
            display_name = candidate.get_full_name() or candidate.username
            return True, f"HOD '{display_name}' approved. Assign their department inside Principal Departments."

        candidate.account_status = CustomUser.AccountStatus.REJECTED
        candidate.is_active = False
        candidate.rejection_reason = reason or "Rejected by Principal."
        candidate.save(update_fields=["account_status", "is_active", "rejection_reason", "updated_at"])
        return True, f"HOD '{candidate.username}' rejected."

    if raw_id.startswith("leave_"):
        lid = int(raw_id[6:])
        lr = FacultyLeaveRequest.objects.select_related("requester__user").filter(id=lid).first()
        if not lr:
            return None, "Leave request not found."
        if lr.hod_status != ApprovalStatusChoices.APPROVED:
            return False, "HOD approval is required before Principal approval."
        lr.principal_status = ApprovalStatusChoices.APPROVED if is_approve else ApprovalStatusChoices.REJECTED
        lr.principal_reviewed_by = actor_user
        lr.principal_reviewed_at = now
        lr.save(update_fields=["principal_status", "principal_reviewed_by", "principal_reviewed_at", "updated_at"])
        if not is_approve:
            from faculty.views.leave_views import _clear_leave_substitutions_from_timetable
            _clear_leave_substitutions_from_timetable(lr)
        if lr.requester and lr.requester.user:
            Notification.objects.create(
                recipient=lr.requester.user,
                sender=actor_user,
                title=f"Leave Request {lr.principal_status.title()} by Principal",
                message=f"Your {lr.get_leave_type_display()} ({lr.from_date} to {lr.to_date}) has been {lr.principal_status.lower()} by the Principal.",
                notification_type=Notification.NotificationType.SYSTEM,
                status="PUBLISHED",
            )
        return True, f"Leave request {lr.principal_status.lower()}."

    if is_principal and (raw_id.startswith("ta_") or raw_id.startswith("teacher_") or raw_id.startswith("sub_")):
        return "FORBIDDEN", "This item requires HOD approval; Principals have view-only access."

    if raw_id.startswith("ta_"):
        tid = int(raw_id[3:])
        ta = TeacherAssignment.objects.filter(id=tid).first()
        if not ta:
            return None, "Teacher assignment not found."
        ta.approval_status = "APPROVED" if is_approve else "REJECTED"
        ta.approved_by = actor_user
        ta.approval_date = now
        ta.save(update_fields=["approval_status", "approved_by", "approval_date", "updated_at"])
        return True, f"Assignment {ta.approval_status.lower()}."

    if raw_id.startswith("teacher_"):
        uid = raw_id[8:]
        u = CustomUser.objects.filter(id=uid, role=CustomUser.Role.TEACHER).first()
        if not u:
            return None, "Faculty registration not found."
        with transaction.atomic():
            u.account_status = CustomUser.AccountStatus.ACTIVE if is_approve else CustomUser.AccountStatus.REJECTED
            u.is_active = is_approve
            u.approved_by = actor_user if is_approve else None
            u.approval_date = now if is_approve else None
            if not is_approve:
                u.rejection_reason = reason or "Rejected by Principal."
            u.save()
            TeacherProfile.objects.filter(user=u).update(is_active=is_approve)
        return True, f"Faculty registration {'approved' if is_approve else 'rejected'}."

    if raw_id.startswith("sub_"):
        sid = int(raw_id[4:])
        sub = FacultyLeaveSubstitution.objects.filter(id=sid).first()
        if not sub:
            return None, "Substitution request not found."
        sub.substitution_status = (
            FacultyLeaveSubstitution.SubstitutionStatusChoices.ACTIVE
            if is_approve
            else FacultyLeaveSubstitution.SubstitutionStatusChoices.REJECTED
        )
        sub.target_hod_status = ApprovalStatusChoices.APPROVED if is_approve else ApprovalStatusChoices.REJECTED
        sub.target_hod_reviewed_by = actor_user
        sub.target_hod_reviewed_at = now
        sub.save()
        return True, f"Substitution {sub.substitution_status.lower()}."

    return None, "Invalid approval identifier."


def build_dept_faculty_payload(dept):
    profiles = list(
        TeacherProfile.objects.filter(department=dept, is_active=True)
        .select_related("user", "department")
        .order_by("user__first_name", "user__last_name", "user__username")
    )
    active_hod_assign = DepartmentHODAssignment.objects.filter(
        department=dept, is_active=True
    ).select_related("hod").first()
    hod_user_id = active_hod_assign.hod_id if active_hod_assign else None

    if hod_user_id and not any(p.user_id == hod_user_id for p in profiles):
        hod_tp = TeacherProfile.objects.filter(user_id=hod_user_id, is_active=True).select_related("user", "department").first()
        if hod_tp:
            profiles.insert(0, hod_tp)

    profile_ids = [p.id for p in profiles]
    user_ids = [p.user_id for p in profiles]

    assignments = list(
        TeacherAssignment.objects.filter(
            teacher_id__in=profile_ids,
            is_active=True,
            approval_status="APPROVED",
        )
        .select_related("subject", "academic_class__course")
        .order_by("subject__code")
    )
    subjects_by_tp = defaultdict(list)
    seen_sub = set()
    for ta in assignments:
        key = (ta.teacher_id, ta.subject_id)
        if ta.subject and key not in seen_sub:
            seen_sub.add(key)
            subjects_by_tp[ta.teacher_id].append(f"{ta.subject.code} - {ta.subject.name}")

    slots_counts = dict(
        TimetableSlot.objects.filter(
            teacher_assignment__teacher_id__in=profile_ids,
            is_active=True,
            academic_class__academic_year__is_archived=False,
        )
        .values("teacher_assignment__teacher_id")
        .annotate(cnt=Count("id"))
        .values_list("teacher_assignment__teacher_id", "cnt")
    )

    ct_classes_by_user = defaultdict(list)
    for cta in ClassTeacherAssignment.objects.filter(
        faculty_id__in=user_ids, academic_class__is_active=True
    ).select_related("academic_class__course", "academic_class__academic_year"):
        if cta.academic_class:
            ct_classes_by_user[cta.faculty_id].append(str(cta.academic_class))
    for ac in AcademicClass.objects.filter(
        class_teacher_id__in=profile_ids, is_active=True
    ).select_related("course", "academic_year"):
        if ac.class_teacher and ac.class_teacher.user_id:
            label = str(ac)
            if label not in ct_classes_by_user[ac.class_teacher.user_id]:
                ct_classes_by_user[ac.class_teacher.user_id].append(label)

    faculty_rows = []
    for tp in profiles:
        u = tp.user
        full_name = u.get_full_name() or u.username
        ct_list = ct_classes_by_user.get(u.id, [])
        sub_list = subjects_by_tp.get(tp.id, [])
        is_hod = bool(hod_user_id and u.id == hod_user_id)
        desig = tp.designation or ("Head of Department" if is_hod else "Assistant Professor")
        faculty_rows.append({
            "id": tp.id,
            "user_id": str(u.id),
            "employee_id": tp.employee_id or "",
            "full_name": full_name,
            "name": full_name,
            "username": u.username,
            "email": u.email,
            "phone": getattr(u, "phone_number", "") or "",
            "mobile": getattr(u, "phone_number", "") or "",
            "designation": desig,
            "qualification": tp.qualification or "",
            "specialization": tp.specialization or "",
            "office_location": tp.office_location or "",
            "joining_date": tp.joining_date.isoformat() if tp.joining_date else None,
            "is_hod": is_hod,
            "subjects": sub_list,
            "subjects_summary": ", ".join(sub_list) if sub_list else "No assigned subjects",
            "assigned_subjects_count": len(sub_list),
            "weekly_hours": int(slots_counts.get(tp.id, 0)),
            "workload_hours": int(slots_counts.get(tp.id, 0)),
            "is_class_teacher": len(ct_list) > 0,
            "assigned_class": ", ".join(ct_list),
            "class_teacher_of": ", ".join(ct_list),
        })

    return {
        "department": {"id": dept.id, "name": dept.name, "code": dept.code},
        "faculty": faculty_rows,
    }


def build_dept_logbook_payload(dept):
    missing = (
        AttendanceSession.objects.filter(
            session_type=AttendanceSession.SessionType.SUBJECT_LECTURE,
            log_entry__isnull=True,
            assignment__subject__isnull=False,
        )
        .filter(
            Q(academic_class__course__department=dept)
            | Q(assignment__subject__course__department=dept)
            | Q(assignment__teacher__department=dept)
        )
        .select_related(
            "assignment__subject",
            "assignment__teacher",
            "assignment__academic_class",
            "assignment__course_basket_item__course_basket",
            "timetable_slot__period",
            "academic_class",
            "substitute_teacher",
        )[:50]
    )
    for sess in missing:
        sync_digital_logbook_entry(sess)

    entries = (
        DigitalLogBookEntry.objects.filter(
            Q(academic_class__course__department=dept)
            | Q(subject__course__department=dept)
            | Q(faculty__department=dept)
        )
        .select_related("subject", "faculty__user", "academic_class__course", "academic_class__academic_year")
        .order_by("-log_date", "-period_number", "-id")[:200]
    )

    logs = []
    for e in entries:
        fu = e.faculty.user if e.faculty else None
        f_name = (fu.get_full_name() or fu.username) if fu else "Assigned Faculty"
        sub_name = f"{e.subject.code} — {e.subject.name}" if e.subject else "Subject"
        logs.append({
            "id": e.id,
            "subject_id": e.subject_id,
            "subject_code": e.subject.code if e.subject else "",
            "subject_name": sub_name,
            "faculty_id": e.faculty_id,
            "faculty_name": f_name,
            "teacher_name": f_name,
            "class_name": str(e.academic_class) if e.academic_class else "",
            "semester_number": e.semester_number,
            "period_number": e.period_number,
            "period_timing": e.period_timing or f"Period {e.period_number}",
            "topic": e.topics_taught or "Lecture session recorded",
            "topic_covered": e.topics_taught or "Lecture session recorded",
            "remarks": e.remarks or "",
            "date": e.log_date.isoformat() if e.log_date else "",
            "log_date": e.log_date.isoformat() if e.log_date else "",
            "is_substitution": bool(e.is_substitution),
        })

    return {
        "department": {"id": dept.id, "name": dept.name, "code": dept.code},
        "logs": logs,
    }


def build_dept_students_overview_payload(dept, year_param=None, sem_param=None):
    today = timezone.localdate()
    lang_meta = classify_language_department(dept)

    dept_classes = list(
        AcademicClass.objects.filter(
            course__department=dept,
            is_active=True,
            academic_year__is_archived=False,
        )
        .select_related("course", "academic_year")
        .order_by("year_number", "course__code", "-academic_year__start_date")
    )

    enabled_years_set = set()
    enabled_sems_by_year = defaultdict(set)
    running_classes = []

    for ac in dept_classes:
        sems = get_admin_enabled_semesters_for_class(ac, role_key="PRINCIPAL")
        if not sems:
            continue
        running_classes.append((ac, sems))
        if ac.year_number:
            enabled_years_set.add(int(ac.year_number))
            enabled_sems_by_year[int(ac.year_number)].update(sems)

    sel_year = int(year_param) if (year_param and str(year_param).isdigit()) else None
    sel_sem = int(sem_param) if (sem_param and str(sem_param).isdigit()) else None

    if sel_year and sel_year in enabled_sems_by_year:
        avail_sems = sorted(enabled_sems_by_year[sel_year])
    else:
        avail_sems = sorted({s for sset in enabled_sems_by_year.values() for s in sset})

    available_years = [{"value": y, "label": f"Year {y}"} for y in sorted(enabled_years_set)]
    available_semesters = [{"value": s, "label": f"Semester {s}"} for s in avail_sems]

    filtered_classes = []
    for ac, sems in running_classes:
        if sel_year and ac.year_number != sel_year:
            continue
        if sel_sem and sel_sem not in sems:
            continue
        filtered_classes.append((ac, sems))

    enr_records = []
    seen_students = set()
    class_sem_map = {}

    for ac, sems in filtered_classes:
        target_sem = sel_sem if (sel_sem and sel_sem in sems) else (ac.active_semester or max(sems))
        class_sem_map[ac.id] = target_sem
        direct = list(
            StudentAcademicEnrollment.objects.filter(
                academic_class=ac,
                status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
            ).select_related("student__user", "academic_class__course", "academic_class__academic_year")
        )
        if not direct and (lang_meta.get("is_second_language_department") or lang_meta.get("is_language_department")):
            subj_enrs = list(
                StudentSubjectEnrollment.objects.filter(
                    course_basket_item__subject__course__department=dept,
                    course_basket_item__course_basket__semester_number__in=sems,
                    student_academic_enrollment__academic_class__academic_year_id=ac.academic_year_id,
                    status__in=["REGISTERED", "ENROLLED", "ACTIVE"],
                ).select_related(
                    "student_academic_enrollment__student__user",
                    "student_academic_enrollment__academic_class__course",
                    "student_academic_enrollment__academic_class__academic_year",
                )
            )
            for se in subj_enrs:
                sae = se.student_academic_enrollment
                if sae and sae.student_id not in seen_students:
                    seen_students.add(sae.student_id)
                    enr_records.append((sae, target_sem))
        else:
            for e in direct:
                if e.student_id not in seen_students:
                    seen_students.add(e.student_id)
                    enr_records.append((e, target_sem))

    enr_ids = [e.id for e, _ in enr_records]
    student_ids = [e.student_id for e, _ in enr_records]
    class_ids = list({e.academic_class_id for e, _ in enr_records if e.academic_class_id})

    # Batch attendance stats per enrollment
    att_stats = defaultdict(lambda: {"present": 0, "total": 0})
    if enr_ids:
        daily_recs = list(
            AttendanceRecord.objects.filter(
                enrollment_id__in=enr_ids,
                session__session_date__lte=today,
                session__session_type=AttendanceSession.SessionType.CLASS_DAILY,
            ).values("enrollment_id", "status")
        )
        for r in daily_recs:
            att_stats[r["enrollment_id"]]["total"] += 1
            if str(r["status"]).upper() in ATTENDED_STATUSES:
                att_stats[r["enrollment_id"]]["present"] += 1

        missing_enrs = [eid for eid in enr_ids if att_stats[eid]["total"] == 0]
        if missing_enrs:
            lect_recs = list(
                AttendanceRecord.objects.filter(
                    enrollment_id__in=missing_enrs,
                    session__session_date__lte=today,
                ).values("enrollment_id", "status")
            )
            for r in lect_recs:
                att_stats[r["enrollment_id"]]["total"] += 1
                if str(r["status"]).upper() in ATTENDED_STATUSES:
                    att_stats[r["enrollment_id"]]["present"] += 1

    # Registered courses per enrollment
    courses_by_enr = defaultdict(list)
    if enr_ids:
        for sse in StudentSubjectEnrollment.objects.filter(
            student_academic_enrollment_id__in=enr_ids,
            status__in=["REGISTERED", "ENROLLED", "ACTIVE"],
        ).select_related("course_basket_item__subject"):
            sub = sse.course_basket_item.subject if sse.course_basket_item else None
            if sub:
                courses_by_enr[sse.student_academic_enrollment_id].append(f"{sub.code} - {sub.name}")

    notes_by_class = dict(
        SubjectNote.objects.filter(academic_class_id__in=class_ids)
        .values("academic_class_id")
        .annotate(cnt=Count("id"))
        .values_list("academic_class_id", "cnt")
    ) if class_ids else {}

    # Marks & results from FYUGPMarkRecord and HistoricalSemesterMark
    marks_by_enr = defaultdict(list)
    if enr_ids:
        for mr in FYUGPMarkRecord.objects.filter(enrollment_id__in=enr_ids).select_related("assignment__subject"):
            cca = sum(
                float(x) for x in (mr.cca_theory_fa, mr.cca_theory_sa, mr.cca_practical_fa, mr.cca_practical_sa)
                if x is not None
            )
            ese = float(mr.ese_theory or 0) + float(mr.ese_practical_total or 0)
            marks_by_enr[mr.enrollment_id].append((cca, ese, mr.cca_status, mr.ese_theory_status))

    hist_by_student_sem = {}
    if student_ids:
        for hm in HistoricalSemesterMark.objects.filter(student_id__in=student_ids):
            hist_by_student_sem[(hm.student_id, hm.semester_number)] = hm

    fines_by_enr = defaultdict(list)
    if enr_ids:
        for fn in StudentFine.objects.filter(enrollment_id__in=enr_ids):
            fines_by_enr[fn.enrollment_id].append(f"{fn.fine_type} ({fn.status})")

    students_out = []
    for e, sem_num in enr_records:
        st = e.student
        su = st.user
        full_name = su.get_full_name() or su.username
        st_stat = att_stats.get(e.id, {"present": 0, "total": 0})
        p_days, t_days = st_stat["present"], st_stat["total"]
        att_pct = round((p_days / t_days) * 100, 1) if t_days > 0 else 0.0

        mr_list = marks_by_enr.get(e.id, [])
        hm = hist_by_student_sem.get((st.id, sem_num))
        if mr_list:
            cca_avg = round(sum(m[0] for m in mr_list) / len(mr_list), 1)
            internal_disp = f"{cca_avg} avg ({len(mr_list)} subjects)"
            ese_sum = round(sum(m[0] + m[1] for m in mr_list), 1)
            result_disp = f"{ese_sum} total ({len(mr_list)} papers)"
        elif hm:
            internal_disp = f"{hm.total_marks} / {hm.max_marks}" if hm.total_marks is not None else "Historical"
            result_disp = f"{hm.get_result_status_display()} · SGPA {hm.sgpa}" if hm.sgpa else hm.get_result_status_display()
        else:
            internal_disp = "No marks recorded"
            result_disp = "Pending"

        fine_list = fines_by_enr.get(e.id, [])
        students_out.append({
            "id": str(st.id),
            "enrollment_id": e.id,
            "full_name": full_name,
            "name": full_name,
            "roll_number": e.roll_number or st.register_number or st.admission_number or "",
            "register_number": st.register_number or "",
            "admission_number": st.admission_number or "",
            "year_number": e.academic_class.year_number if e.academic_class else None,
            "semester_number": sem_num,
            "class_name": str(e.academic_class) if e.academic_class else "",
            "present_days": p_days,
            "total_days": t_days,
            "attendance_percentage": att_pct,
            "email": su.email or "",
            "phone": getattr(su, "phone_number", "") or st.emergency_contact or "",
            "registered_courses": courses_by_enr.get(e.id, []),
            "courses_summary": ", ".join(courses_by_enr.get(e.id, [])) or "No courses registered",
            "materials_count": int(notes_by_class.get(e.academic_class_id, 0)),
            "internal_marks": internal_disp,
            "marks_summary": internal_disp,
            "result_status": result_disp,
            "gpa": str(hm.sgpa) if (hm and hm.sgpa) else "",
            "disciplinary_count": len(fine_list),
            "disciplinary_summary": ", ".join(fine_list) if fine_list else "Clean Record",
        })

    return {
        "department": {"id": dept.id, "name": dept.name, "code": dept.code},
        "available_years": available_years,
        "available_semesters": available_semesters,
        "students": students_out,
    }


def build_dept_timetable_payload(dept, year_param=None, sem_param=None):
    qs = TimetableSlot.objects.filter(
        Q(academic_class__course__department=dept)
        | Q(teacher_assignment__subject__course__department=dept)
        | Q(teacher_assignment__target_department=dept),
        is_active=True,
        academic_class__is_active=True,
        academic_class__academic_year__is_archived=False,
    ).filter(
        Q(teacher_assignment__approval_status__in=["APPROVED", "ACTIVE"])
        | Q(teacher_assignment__approval_status__isnull=True)
        | Q(teacher_assignment__approval_status="")
        | Q(substitute_teacher__isnull=False)
    ).select_related(
        "period",
        "academic_class__course",
        "academic_class__academic_year",
        "teacher_assignment__subject",
        "teacher_assignment__teacher__user",
        "teacher_assignment__target_department",
        "course_basket_item__subject",
        "course_basket_item__course_basket",
    ).distinct()

    if year_param and str(year_param).isdigit():
        qs = qs.filter(academic_class__year_number=int(year_param))

    slots = list(qs)
    if sem_param and str(sem_param).isdigit():
        s_target = int(sem_param)
        filtered = []
        for s in slots:
            sub = (
                s.teacher_assignment.subject
                if (s.teacher_assignment and s.teacher_assignment.subject)
                else (s.course_basket_item.subject if s.course_basket_item else None)
            )
            slot_sem = (
                s.course_basket_item.course_basket.semester_number
                if (s.course_basket_item and s.course_basket_item.course_basket_id)
                else getattr(sub, "semester_number", None)
                or (s.academic_class.active_semester if s.academic_class else None)
            )
            if slot_sem == s_target:
                filtered.append(s)
        slots = filtered

    # Deduplicate by (academic_class_id, day_of_week, period_number) preferring Master-locked and latest slot
    deduped = {}
    for s in slots:
        day_code = s.period.day_of_week if s.period else ""
        p_num = s.period.period_number if s.period else None
        key = (s.academic_class_id, day_code, p_num)
        prev = deduped.get(key)
        if prev is None or (1 if getattr(s, "is_locked", False) else 0, s.id) > (
            1 if getattr(prev, "is_locked", False) else 0,
            prev.id,
        ):
            deduped[key] = s
    slots = list(deduped.values())

    slots.sort(
        key=lambda s: (
            DAY_ORDER.get(s.period.day_of_week if s.period else "", 9),
            s.period.period_number if s.period else 99,
            str(s.academic_class or ""),
        )
    )

    items = []
    for s in slots:
        sub = (
            s.teacher_assignment.subject
            if (s.teacher_assignment and s.teacher_assignment.subject)
            else (s.course_basket_item.subject if s.course_basket_item else None)
        )
        tu = s.teacher_assignment.teacher.user if (s.teacher_assignment and s.teacher_assignment.teacher) else None
        day_lbl = s.period.get_day_of_week_display() if s.period else ""
        p_num = s.period.period_number if s.period else ""
        t_lbl = (
            f"{_format_time_disp(s.period.start_time)} - {_format_time_disp(s.period.end_time)}"
            if (s.period and s.period.start_time and s.period.end_time)
            else ""
        )
        items.append({
            "id": s.id,
            "title": f"{sub.code} — {sub.name}" if sub else s.get_slot_type_display(),
            "subject_name": sub.name if sub else s.get_slot_type_display(),
            "subtitle": f"{day_lbl} · Period {p_num} ({t_lbl}) · {s.academic_class} · {(tu.get_full_name() or tu.username) if tu else 'Unassigned'}",
            "day_of_week": day_lbl,
            "period_number": p_num,
            "time_label": t_lbl,
            "class_name": str(s.academic_class) if s.academic_class else "",
            "faculty_name": (tu.get_full_name() or tu.username) if tu else "Unassigned",
            "slot_type": s.get_slot_type_display(),
            "status": "ACTIVE",
        })

    return {"department": {"id": dept.id, "name": dept.name, "code": dept.code}, "items": items}


def build_dept_reports_payload(dept, dept_count_fn, year_param=None, sem_param=None):
    today = timezone.localdate()
    classes = list(
        AcademicClass.objects.filter(
            course__department=dept,
            is_active=True,
            academic_year__is_archived=False,
        ).select_related("course", "academic_year").order_by("year_number", "course__code")
    )

    items = []
    for ac in classes:
        sems = get_admin_enabled_semesters_for_class(ac, role_key="PRINCIPAL")
        if not sems:
            continue
        if year_param and str(year_param).isdigit() and ac.year_number != int(year_param):
            continue
        if sem_param and str(sem_param).isdigit() and int(sem_param) not in sems:
            continue

        enr_ids = list(
            StudentAcademicEnrollment.objects.filter(
                academic_class=ac,
                status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
            ).values_list("id", flat=True)
        )
        sessions_cnt = AttendanceSession.objects.filter(
            Q(academic_class=ac) | Q(assignment__academic_class=ac),
            session_date__lte=today,
        ).distinct().count()

        recs = AttendanceRecord.objects.filter(
            enrollment_id__in=enr_ids,
            session__session_date__lte=today,
        ) if enr_ids else AttendanceRecord.objects.none()
        rec_total = recs.count()
        rec_pres = recs.filter(status__in=ATTENDED_STATUSES).count()
        avg_att = round((rec_pres / rec_total) * 100, 1) if rec_total > 0 else 0.0

        marks_cnt = FYUGPMarkRecord.objects.filter(enrollment_id__in=enr_ids).count() if enr_ids else 0
        items.append({
            "id": ac.id,
            "title": f"{ac.course.code} · {ac.academic_year.name} ({ac.get_year_number_display()})",
            "subtitle": f"Active Sem {ac.active_semester or max(sems)} · {len(enr_ids)} Students · {sessions_cnt} Sessions · {avg_att}% Avg Attendance · {marks_cnt} Marks Records",
            "attendance_percentage": avg_att,
            "students_count": len(enr_ids),
            "sessions_count": sessions_cnt,
            "marks_records": marks_cnt,
            "status": f"{avg_att}% Attendance",
        })

    return {
        "department": {
            "id": dept.id,
            "name": dept.name,
            "code": dept.code,
            "total_students": dept_count_fn(dept),
        },
        "items": items,
    }


def build_dept_pending_approvals_payload(dept):
    items = []

    for u in CustomUser.objects.filter(
        role=CustomUser.Role.TEACHER, account_status=CustomUser.AccountStatus.PENDING
    ).filter(Q(requested_department=dept) | Q(teacher_profile__department=dept)).distinct().order_by("-created_at"):
        items.append({
            "id": f"teacher_{u.id}",
            "title": f"Faculty Registration · {u.get_full_name() or u.username}",
            "subtitle": f"Email: {u.email}",
            "status": "PENDING_HOD_REVIEW",
            "can_decide": False,
        })

    for ta in TeacherAssignment.objects.filter(
        approval_status="PENDING", is_active=True
    ).filter(
        Q(academic_class__course__department=dept)
        | Q(subject__course__department=dept)
        | Q(teacher__department=dept)
        | Q(target_department=dept)
    ).select_related("teacher__user", "subject", "academic_class").distinct():
        tu = ta.teacher.user if ta.teacher else None
        items.append({
            "id": f"ta_{ta.id}",
            "title": f"Allocation · {ta.subject.code} ({ta.subject.name})",
            "subtitle": f"Faculty: {(tu.get_full_name() or tu.username) if tu else 'Teacher'} -> {ta.academic_class}",
            "status": "PENDING_HOD_REVIEW",
            "can_decide": False,
        })

    for lr in FacultyLeaveRequest.objects.filter(
        requester__department=dept
    ).filter(
        Q(hod_status=ApprovalStatusChoices.PENDING) | Q(principal_status=ApprovalStatusChoices.PENDING)
    ).select_related("requester__user").order_by("-created_at"):
        ru = lr.requester.user if lr.requester else None
        items.append({
            "id": f"leave_{lr.id}",
            "title": f"Faculty Leave · {(ru.get_full_name() or ru.username) if ru else 'Faculty'}",
            "subtitle": f"{lr.get_leave_type_display()} · {lr.from_date} to {lr.to_date} · HOD: {lr.hod_status} / Principal: {lr.principal_status}",
            "status": f"HOD: {lr.hod_status}",
            "can_decide": (
                lr.hod_status == ApprovalStatusChoices.APPROVED
                and lr.principal_status == ApprovalStatusChoices.PENDING
            ),
        })

    for sub in FacultyLeaveSubstitution.objects.filter(
        substitution_status=FacultyLeaveSubstitution.SubstitutionStatusChoices.DRAFT
    ).filter(
        Q(leave_request__requester__department=dept) | Q(target_department=dept)
    ).select_related("leave_request__requester__user", "substitute_teacher__user").distinct():
        au = sub.leave_request.requester.user if (sub.leave_request and sub.leave_request.requester) else None
        su = sub.substitute_teacher.user if sub.substitute_teacher else None
        items.append({
            "id": f"sub_{sub.id}",
            "title": f"Cross-Dept Substitution · {sub.subject_name or 'Class'} ({sub.date} P{sub.period})",
            "subtitle": f"Absent: {(au.get_full_name() or au.username) if au else '—'} -> Substitute: {(su.get_full_name() or su.username) if su else '—'}",
            "status": "DRAFT",
            "can_decide": False,
        })

    return {"department": {"id": dept.id, "name": dept.name, "code": dept.code}, "items": items}


def build_dept_subjects_payload(dept, year_param=None, sem_param=None):
    qs = Subject.objects.filter(course__department=dept, is_active=True).select_related("course").order_by("semester_number", "code")
    if sem_param and str(sem_param).isdigit():
        qs = qs.filter(semester_number=int(sem_param))
    elif year_param and str(year_param).isdigit():
        yr = int(year_param)
        qs = qs.filter(semester_number__in=[(yr * 2) - 1, yr * 2])

    subjects = list(qs)
    sub_ids = [s.id for s in subjects]

    ta_by_sub = defaultdict(list)
    for ta in TeacherAssignment.objects.filter(
        subject_id__in=sub_ids, is_active=True, approval_status="APPROVED"
    ).select_related("teacher__user"):
        if ta.teacher and ta.teacher.user:
            name = ta.teacher.user.get_full_name() or ta.teacher.user.username
            if name not in ta_by_sub[ta.subject_id]:
                ta_by_sub[ta.subject_id].append(name)

    enr_counts = dict(
        StudentSubjectEnrollment.objects.filter(
            course_basket_item__subject_id__in=sub_ids,
            status__in=["REGISTERED", "ENROLLED", "ACTIVE"],
        )
        .values("course_basket_item__subject_id")
        .annotate(cnt=Count("id"))
        .values_list("course_basket_item__subject_id", "cnt")
    )

    items = []
    for s in subjects:
        faculty_names = ", ".join(ta_by_sub.get(s.id, [])) or "Not Assigned"
        items.append({
            "id": s.id,
            "code": s.code,
            "subject_name": f"{s.code} — {s.name}",
            "title": f"{s.code} — {s.name}",
            "subtitle": f"Sem {s.semester_number} · {s.credits} Credits · {s.get_subject_type_display()} · Faculty: {faculty_names} · Enrolled: {enr_counts.get(s.id, 0)}",
            "semester_number": s.semester_number,
            "credits": s.credits,
            "faculty_name": faculty_names,
            "enrolled_count": int(enr_counts.get(s.id, 0)),
            "status": f"Sem {s.semester_number}",
        })

    return {"department": {"id": dept.id, "name": dept.name, "code": dept.code}, "items": items}


def build_dept_substitutions_payload(dept):
    subs = (
        FacultyLeaveSubstitution.objects.filter(
            Q(leave_request__requester__department=dept)
            | Q(target_department=dept)
            | Q(substitute_teacher__department=dept)
        )
        .select_related(
            "leave_request__requester__user",
            "substitute_teacher__user",
            "target_department",
        )
        .distinct()
        .order_by("-date", "period", "-id")[:150]
    )

    items = []
    for sub in subs:
        au = sub.leave_request.requester.user if (sub.leave_request and sub.leave_request.requester) else None
        su = sub.substitute_teacher.user if sub.substitute_teacher else None
        a_name = (au.get_full_name() or au.username) if au else "Faculty"
        s_name = (su.get_full_name() or su.username) if su else "Unassigned"
        scope_tag = "Cross-Dept" if sub.is_cross_department else "Department"
        items.append({
            "id": sub.id,
            "date": sub.date.isoformat() if sub.date else "",
            "period": sub.period,
            "subject_name": sub.subject_name or "Class Period",
            "class_name": sub.class_name or "",
            "absent_faculty_name": a_name,
            "substitute_faculty_name": s_name,
            "is_cross_department": bool(sub.is_cross_department),
            "substitution_status": sub.substitution_status,
            "can_decide": False,
            "title": f"{sub.subject_name or 'Class'} ({sub.class_name or 'Cohort'}) · {sub.date} Period {sub.period}",
            "subtitle": f"Absent: {a_name} -> Substitute: {s_name} · {scope_tag}",
            "status": sub.substitution_status,
        })

    return {"department": {"id": dept.id, "name": dept.name, "code": dept.code}, "items": items}


def build_dept_leave_requests_payload(dept):
    fac_leaves = (
        FacultyLeaveRequest.objects.filter(requester__department=dept)
        .select_related("requester__user")
        .order_by("-created_at")[:100]
    )
    stu_leaves = (
        StudentLeaveRequest.objects.filter(enrollment__academic_class__course__department=dept)
        .select_related("enrollment__student__user", "enrollment__academic_class")
        .order_by("-created_at")[:100]
    )

    items = []
    for lr in fac_leaves:
        ru = lr.requester.user if lr.requester else None
        r_name = (ru.get_full_name() or ru.username) if ru else "Faculty"
        items.append({
            "id": f"faculty_{lr.id}",
            "request_kind": "FACULTY",
            "requester_name": r_name,
            "leave_type": lr.get_leave_type_display(),
            "from_date": lr.from_date.isoformat(),
            "to_date": lr.to_date.isoformat(),
            "days": lr.days,
            "reason": lr.reason,
            "hod_status": lr.hod_status,
            "principal_status": lr.principal_status,
            "can_decide": (
                lr.hod_status == ApprovalStatusChoices.APPROVED
                and lr.principal_status == ApprovalStatusChoices.PENDING
            ),
            "title": f"[Faculty] {r_name} — {lr.get_leave_type_display()} ({lr.days}d)",
            "subtitle": f"{lr.from_date} to {lr.to_date} · {lr.reason} (HOD: {lr.hod_status} · Principal: {lr.principal_status})",
            "status": lr.principal_status,
            "created_at": lr.created_at.isoformat() if lr.created_at else "",
        })

    for sr in stu_leaves:
        su = sr.enrollment.student.user if (sr.enrollment and sr.enrollment.student) else None
        s_name = (su.get_full_name() or su.username) if su else "Student"
        items.append({
            "id": f"student_{sr.id}",
            "request_kind": "STUDENT",
            "requester_name": s_name,
            "leave_type": sr.leave_type,
            "from_date": sr.start_date.isoformat(),
            "to_date": sr.end_date.isoformat(),
            "reason": sr.reason,
            "can_decide": False,
            "title": f"[Student] {s_name} ({sr.enrollment.academic_class}) — {sr.leave_type}",
            "subtitle": f"{sr.start_date} to {sr.end_date} · {sr.reason}",
            "status": sr.status,
            "created_at": sr.created_at.isoformat() if sr.created_at else "",
        })

    items.sort(key=lambda x: x.get("created_at") or "", reverse=True)
    return {"department": {"id": dept.id, "name": dept.name, "code": dept.code}, "items": items}


def execute_dept_leave_decision(dept, leave_id, decision, actor_user, remarks=""):
    raw_id = str(leave_id or "").strip()
    is_approve = str(decision or "").upper() in ("APPROVE", "APPROVED")
    is_principal = getattr(actor_user, "role", "") == CustomUser.Role.PRINCIPAL
    now = timezone.now()

    if raw_id.startswith("faculty_") or raw_id.isdigit():
        lid = int(raw_id.split("_", 1)[1]) if raw_id.startswith("faculty_") else int(raw_id)
        lr = FacultyLeaveRequest.objects.filter(id=lid, requester__department=dept).first()
        if not lr:
            return None, "Faculty leave request not found in this department."
        if lr.hod_status != ApprovalStatusChoices.APPROVED:
            return False, "HOD approval is required before Principal approval."
        lr.principal_status = ApprovalStatusChoices.APPROVED if is_approve else ApprovalStatusChoices.REJECTED
        lr.principal_reviewed_by = actor_user
        lr.principal_reviewed_at = now
        lr.save(update_fields=["principal_status", "principal_reviewed_by", "principal_reviewed_at", "updated_at"])
        return True, f"Faculty leave {lr.principal_status.lower()}."

    if raw_id.startswith("student_"):
        if is_principal:
            return "FORBIDDEN", "Student leave requests are handled by the Class Teacher or HOD."
        sid = int(raw_id.split("_", 1)[1])
        sr = StudentLeaveRequest.objects.filter(
            id=sid, enrollment__academic_class__course__department=dept
        ).first()
        if not sr:
            return None, "Student leave request not found in this department."
        sr.status = StudentLeaveRequest.LeaveStatus.APPROVED if is_approve else StudentLeaveRequest.LeaveStatus.REJECTED
        sr.reviewed_by = actor_user
        sr.reviewed_at = now
        sr.review_remarks = remarks or ""
        sr.save(update_fields=["status", "reviewed_by", "reviewed_at", "review_remarks", "updated_at"])
        return True, f"Student leave {sr.status.lower()}."

    return None, "Invalid leave request identifier."


def build_principal_faculty_filter_options(department_id=None, academic_level_param=None):
    """
    Returns Admin-enabled Department, Year, and Semester filter options for Principal Faculty Management
    from live PostgreSQL tables, tagging the currently active AcademicYear and active Semester with is_current.
    Optionally scopes returned departments and batches by academic_level ('UG' | 'PG' | 'ALL').
    """
    today = timezone.localdate()
    level_filter = normalize_academic_level_param(academic_level_param, allow_all=True)
    if level_filter == "__INVALID__":
        level_filter = "ALL"

    active_depts = list(Department.objects.filter(is_active=True).order_by("name"))
    courses_by_dept = defaultdict(list)
    for c in Course.objects.filter(is_active=True).order_by("code"):
        courses_by_dept[c.department_id].append({
            "id": c.id,
            "code": c.code,
            "name": c.name,
            "total_semesters": c.total_semesters,
            "academic_level": getattr(c, "academic_level", "UG") or "UG",
        })

    departments_out = []
    scoped_dept_ids = set()
    for d in active_depts:
        d_lvl = resolve_department_academic_level(d)
        if level_filter in ("UG", "PG") and d_lvl != level_filter:
            continue
        scoped_dept_ids.add(d.id)
        lmeta = classify_language_department(d)
        departments_out.append({
            "id": d.id,
            "department_id": d.id,
            "name": d.name,
            "department_name": d.name,
            "code": d.code,
            "department_code": d.code,
            "academic_level": d_lvl,
            "is_language_department": lmeta["is_language_department"],
            "is_english_department": lmeta["is_english_department"],
            "is_second_language_department": lmeta["is_second_language_department"],
            "class_teacher_disabled": lmeta["class_teacher_disabled"],
            "courses": courses_by_dept.get(d.id, []),
        })

    selected_dept_obj = None
    selected_dept_level = None
    if department_id and str(department_id).isdigit():
        selected_dept_obj = Department.objects.filter(id=int(department_id), is_active=True).first()
        if selected_dept_obj:
            selected_dept_level = resolve_department_academic_level(selected_dept_obj)

    base_classes = AcademicClass.objects.filter(
        is_active=True,
        academic_year__is_archived=False,
    ).select_related("academic_year", "course__department").order_by("year_number", "-academic_year__start_date")

    if level_filter in ("UG", "PG"):
        base_classes = base_classes.filter(
            Q(academic_level=level_filter) | Q(course__department_id__in=scoped_dept_ids)
        )

    if department_id and str(department_id).isdigit():
        if level_filter in ("UG", "PG") and selected_dept_obj and selected_dept_level != level_filter:
            dept_classes = []
        else:
            dept_classes = list(base_classes.filter(course__department_id=int(department_id)))
    else:
        dept_classes = list(base_classes)

    def _add_class_to_grouped(ac_obj, target_dict, expected_level=None):
        sems = get_admin_enabled_semesters_for_class(ac_obj, role_key="PRINCIPAL")
        if not sems or not ac_obj.academic_year:
            return
        ac_dept = getattr(getattr(ac_obj, "course", None), "department", None)
        ac_lvl = (
            "PG"
            if (
                getattr(ac_obj, "academic_level", None) == "PG"
                or (ac_dept and resolve_department_academic_level(ac_dept) == "PG")
            )
            else "UG"
        )
        eff_lvl = expected_level or (level_filter if level_filter in ("UG", "PG") else ac_lvl)
        if eff_lvl == "PG":
            sems = [int(s) for s in sems if 1 <= int(s) <= 4]
            if not sems:
                return
        else:
            sems = [int(s) for s in sems if 1 <= int(s) <= 8]
            if not sems:
                return

        yr_num = int(ac_obj.year_number or ((min(sems) - 1) // 2 + 1))
        if eff_lvl == "PG" and yr_num > 2:
            return
        key = (ac_obj.academic_year_id, yr_num)
        entry = target_dict.setdefault(key, {
            "academic_year": ac_obj.academic_year,
            "year_number": yr_num,
            "academic_level": eff_lvl,
            "semesters": set(),
            "current_semesters": set(),
        })
        entry["semesters"].update(int(s) for s in sems)
        if ac_obj.active_semester and int(ac_obj.active_semester) in sems:
            entry["current_semesters"].add(int(ac_obj.active_semester))

    grouped = {}
    for ac in dept_classes:
        _add_class_to_grouped(ac, grouped, expected_level=selected_dept_level)

    # Fallback for departments (such as Second Language) with no direct AcademicClass rows,
    # strictly bounded to matching academic_level so PG never falls back into UG semesters.
    fallback_allowed = bool(selected_dept_obj) and (
        level_filter == "ALL" or selected_dept_level == level_filter
    )
    if not grouped and department_id and fallback_allowed:
        for ac in base_classes:
            ac_dept = getattr(getattr(ac, "course", None), "department", None)
            ac_lvl = (
                "PG"
                if (
                    getattr(ac, "academic_level", None) == "PG"
                    or (ac_dept and resolve_department_academic_level(ac_dept) == "PG")
                )
                else "UG"
            )
            if selected_dept_level and ac_lvl != selected_dept_level:
                continue
            _add_class_to_grouped(ac, grouped, expected_level=selected_dept_level)

    any_explicit_current_ay = any(bool(v["academic_year"].is_current) for v in grouped.values())
    current_ay_id = None
    if any_explicit_current_ay:
        for v in grouped.values():
            if v["academic_year"].is_current:
                current_ay_id = v["academic_year"].id
                break
    elif grouped:
        running_candidates = [
            v["academic_year"]
            for v in grouped.values()
            if (v["academic_year"].start_date is None or v["academic_year"].start_date <= today)
            and (v["academic_year"].end_date is None or v["academic_year"].end_date >= today)
        ] or [v["academic_year"] for v in grouped.values()]
        running_candidates.sort(
            key=lambda ay: (ay.start_date.isoformat() if ay.start_date else "", ay.id),
            reverse=True,
        )
        current_ay_id = running_candidates[0].id

    years_out = []
    for (ay_id, yr_num), info in grouped.items():
        ay = info["academic_year"]
        is_cur_year = bool(ay.is_current) if any_explicit_current_ay else (ay.id == current_ay_id)
        sorted_sems = sorted(info["semesters"])
        cur_sem_set = info["current_semesters"] or ({sorted_sems[-1]} if sorted_sems else set())
        semesters_list = []
        for s in sorted_sems:
            is_cur_sem = s in cur_sem_set
            semesters_list.append({
                "semester_number": s,
                "value": s,
                "label": f"Semester {s} (Current)" if is_cur_sem else f"Semester {s}",
                "is_current": is_cur_sem,
            })

        base_year_label = f"Year {yr_num} ({ay.name})"
        years_out.append({
            "key": f"{ay.id}:{yr_num}",
            "academic_year_id": ay.id,
            "academic_year_name": ay.name,
            "year_number": yr_num,
            "academic_level": info.get("academic_level", "UG"),
            "is_current": is_cur_year,
            "label": f"{base_year_label} (Current)" if is_cur_year else base_year_label,
            "short_label": base_year_label,
            "semesters": semesters_list,
        })

    years_out.sort(key=lambda y: (0 if y["is_current"] else 1, y["year_number"], -y["academic_year_id"]))
    return {
        "academic_level": level_filter,
        "departments": departments_out,
        "years": years_out,
        "current_year_key": next((y["key"] for y in years_out if y["is_current"]), years_out[0]["key"] if years_out else ""),
    }
