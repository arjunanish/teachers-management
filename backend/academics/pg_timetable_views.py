"""
Isolated PG Timetable APIs (/api/pg/mba/timetable/ & /api/pg/mca/timetable/).
Single source of truth for PG MBA and PG MCA timetables across HOD (editable),
Principal, Class Teacher, Subject Teacher (including Mix/shared classes),
Student, and Parent portals.
Strictly isolated from UG, legacy MCA, MSW, and MCom timetables.
"""
from collections import defaultdict
import datetime as dt_mod

from django.db import transaction
from django.db.models import Q
from rest_framework import status
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import CustomUser
from common.utils import get_admin_enabled_semesters_for_class, resolve_principal_scoped_department
from faculty.models import ClassTeacherAssignment, TeacherAssignment, TeacherProfile
from students.models import ParentStudentLink, StudentAcademicEnrollment, StudentMaster
from timetable.models import PeriodDefinition

from .models import (
    AcademicClass,
    AcademicLevel,
    AcademicYear,
    CourseBasketItem,
    Department,
    MbaSchemeConfig,
    MbaStudentEnrollment,
    McaSchemeConfig,
    PgTimetableSlot,
    Subject,
    is_mba_pg_department,
    is_mca_pg_department,
)
from .pg_mba_views import _parse_pg_semester, _resolve_batch_pg, _resolve_hod_mba_dept
from .pg_mca_views import _resolve_hod_mca_dept
from .views.utils import ensure_default_periods_for_academic_year


DAYS_ORDER = ["MON", "TUE", "WED", "THU", "FRI"]
DAY_META = [
    {"code": "MON", "label": "Monday", "short": "Mon"},
    {"code": "TUE", "label": "Tuesday", "short": "Tue"},
    {"code": "WED", "label": "Wednesday", "short": "Wed"},
    {"code": "THU", "label": "Thursday", "short": "Thu"},
    {"code": "FRI", "label": "Friday", "short": "Fri"},
]
PG_DEFAULT_PERIODS = [
    {"period_number": 1, "name": "Period 1", "start_time": dt_mod.time(9, 30), "end_time": dt_mod.time(10, 25)},
    {"period_number": 2, "name": "Period 2", "start_time": dt_mod.time(10, 25), "end_time": dt_mod.time(11, 20)},
    {"period_number": 3, "name": "Period 3", "start_time": dt_mod.time(11, 35), "end_time": dt_mod.time(12, 30)},
    {"period_number": 4, "name": "Period 4", "start_time": dt_mod.time(13, 30), "end_time": dt_mod.time(14, 25)},
    {"period_number": 5, "name": "Period 5", "start_time": dt_mod.time(14, 25), "end_time": dt_mod.time(15, 20)},
    {"period_number": 6, "name": "Period 6", "start_time": dt_mod.time(15, 20), "end_time": dt_mod.time(16, 15)},
]
PG_DEFAULT_PERIOD_MAP = {p["period_number"]: p for p in PG_DEFAULT_PERIODS}


def _dept_matches_programme(dept, programme):
    if not dept:
        return False
    if programme == PgTimetableSlot.Programme.MBA:
        return is_mba_pg_department(dept)
    return is_mca_pg_department(dept)


def _resolve_programme_department(programme):
    qs = Department.objects.filter(is_active=True, academic_level=AcademicLevel.PG).order_by("id")
    for d in qs:
        if _dept_matches_programme(d, programme):
            return d
    return None


def _resolve_hod_for_programme(user, programme, request=None):
    if programme == PgTimetableSlot.Programme.MBA:
        return _resolve_hod_mba_dept(user, request=request)
    return _resolve_hod_mca_dept(user, request=request)


def _find_student_for_user(user):
    stu = getattr(user, "student_profile", None)
    if stu:
        return stu
    return StudentMaster.objects.filter(user=user).select_related("department", "course").first()


def _find_student_for_parent(user, req_student_id=None):
    links = list(
        ParentStudentLink.objects.filter(parent__user=user)
        .select_related("student__department", "student__course", "student__user")
        .order_by("-is_primary_contact", "id")
    )
    if not links:
        raise PermissionDenied("No linked student records found for this parent account.")
    by_id = {str(lnk.student_id): lnk.student for lnk in links}
    if req_student_id:
        target = by_id.get(str(req_student_id).strip())
        if not target:
            raise PermissionDenied("Parents can only view timetables for their linked students.")
        return target
    return links[0].student


def _teacher_has_programme_access(user, tp, dept, programme):
    """Returns (is_class_teacher, ct_class_ids, has_subject_teacher_access)."""
    ct_class_ids = set(
        ClassTeacherAssignment.objects.filter(
            faculty=user,
            academic_class__course__department=dept,
            academic_class__is_active=True,
        ).values_list("academic_class_id", flat=True)
    )
    if tp:
        ct_class_ids |= set(
            AcademicClass.objects.filter(
                class_teacher=tp,
                course__department=dept,
                is_active=True,
            ).values_list("id", flat=True)
        )

    has_subject = False
    if tp:
        has_subject = (
            TeacherAssignment.objects.filter(
                teacher=tp,
                is_active=True,
                approval_status="APPROVED",
                academic_class__course__department=dept,
            ).exists()
            or PgTimetableSlot.objects.filter(
                programme=programme,
                department=dept,
                is_active=True,
            )
            .filter(Q(teachers=tp) | Q(primary_teacher=tp))
            .exists()
            or (tp.department_id == dept.id)
        )
    return bool(ct_class_ids), ct_class_ids, has_subject


def _serialize_slot(slot, period_time_map=None):
    teachers_list = [t for t in slot.teachers.all() if getattr(t, "is_active", True)]
    if slot.primary_teacher_id and not any(t.id == slot.primary_teacher_id for t in teachers_list):
        teachers_list.insert(0, slot.primary_teacher)

    teacher_rows = []
    for t in teachers_list:
        u = getattr(t, "user", None)
        t_name = (u.get_full_name() or u.username) if u else f"Faculty #{t.id}"
        teacher_rows.append({
            "id": t.id,
            "name": t_name,
            "is_primary": bool(slot.primary_teacher_id == t.id),
        })
    teacher_rows.sort(key=lambda row: (0 if row["is_primary"] else 1, row["name"]))

    start_val = slot.start_time
    end_val = slot.end_time
    if (not start_val or not end_val) and period_time_map:
        pd_info = period_time_map.get((slot.day_of_week, slot.period_number)) or period_time_map.get(
            slot.period_number
        )
        if pd_info:
            start_val = start_val or pd_info[0]
            end_val = end_val or pd_info[1]

    start_str = start_val.strftime("%H:%M") if start_val else ""
    end_str = end_val.strftime("%H:%M") if end_val else ""

    return {
        "id": slot.id,
        "programme": slot.programme,
        "department_id": slot.department_id,
        "academic_year_id": slot.academic_year_id,
        "batch_name": slot.academic_year.name if slot.academic_year else "",
        "academic_class_id": slot.academic_class_id,
        "class_name": str(slot.academic_class) if slot.academic_class else "",
        "semester": slot.semester,
        "day_of_week": slot.day_of_week,
        "period_number": slot.period_number,
        "start_time": start_str,
        "end_time": end_str,
        "time_range": f"{start_str} - {end_str}" if (start_str and end_str) else f"P{slot.period_number}",
        "subject_id": slot.subject_id,
        "subject_code": slot.subject.code if slot.subject else "",
        "subject_name": slot.subject.name if slot.subject else "",
        "paper_category": slot.paper_category or "CORE",
        "is_shared": len(teacher_rows) > 1,
        "primary_teacher_id": slot.primary_teacher_id,
        "teacher_ids": [tr["id"] for tr in teacher_rows],
        "teachers": teacher_rows,
        "teacher_name": " / ".join(tr["name"] for tr in teacher_rows) if teacher_rows else "",
        "room": slot.room or "",
        "notes": slot.notes or "",
    }


def _collect_configured_subjects_and_allocations(dept, batch_ay, ac, sem_num, programme):
    """
    Collects all configured subjects for (dept, batch_ay, sem_num) and attaches live
    TeacherAssignment faculty (including Mix & Primary faculty).
    """
    subjects_map = {}

    def _upsert(sub, category):
        if not sub or not sub.is_active:
            return
        if sub.id not in subjects_map:
            subjects_map[sub.id] = {
                "subject_id": sub.id,
                "code": sub.code,
                "name": sub.name,
                "credits": sub.credits,
                "paper_category": category,
                "evaluation_type": getattr(sub, "evaluation_type", "STANDARD_100") or "STANDARD_100",
                "teacher_ids": [],
                "primary_teacher_id": None,
                "is_shared": False,
                "teacher_names": [],
            }

    if programme == PgTimetableSlot.Programme.MBA:
        scheme = (
            MbaSchemeConfig.objects.filter(
                department=dept,
                academic_year=batch_ay,
                semester=sem_num,
                is_active=True,
            )
            .prefetch_related(
                "core_subjects",
                "tracks__major_pool_subjects",
                "tracks__minor_pool_subjects",
                "tracks__internship_pool_subjects",
            )
            .first()
        )
        if scheme:
            for s in scheme.core_subjects.all().order_by("code"):
                ev = getattr(s, "evaluation_type", Subject.EvaluationType.STANDARD_100)
                cat = (
                    "MOOC"
                    if ev == Subject.EvaluationType.MOOC_PASS_ONLY
                    else "INTERNSHIP"
                    if ev == Subject.EvaluationType.INTERNSHIP_100
                    else "PROJECT"
                    if ev == Subject.EvaluationType.PROJECT_VIVA
                    else ("CORE" if sem_num >= 3 else "COMMON")
                )
                _upsert(s, cat)
            if not scheme.is_common_flow:
                for t in scheme.tracks.all():
                    if not t.is_active:
                        continue
                    for s in t.major_pool_subjects.all().order_by("code"):
                        _upsert(s, "MAJOR")
                    for s in t.minor_pool_subjects.all().order_by("code"):
                        _upsert(s, "MINOR")
                    for s in t.internship_pool_subjects.all().order_by("code"):
                        _upsert(s, "INTERNSHIP")
    else:
        scheme = (
            McaSchemeConfig.objects.filter(
                department=dept,
                academic_year=batch_ay,
                semester=sem_num,
                is_active=True,
            )
            .prefetch_related("subjects")
            .first()
        )
        if scheme:
            pt_map = scheme.paper_types or {}
            for s in scheme.subjects.all().order_by("code"):
                raw_cat = pt_map.get(str(s.id)) or s.subject_type or "CORE"
                _upsert(s, str(raw_cat).upper())

    # Supplement from active CourseBasketItem rows in (dept, batch_ay, sem_num)
    cbi_qs = CourseBasketItem.objects.filter(
        course_basket__academic_class__course__department=dept,
        course_basket__academic_class__academic_year=batch_ay,
        course_basket__semester_number=sem_num,
        course_basket__is_active=True,
        is_active=True,
        subject__is_active=True,
    ).select_related("subject")
    for item in cbi_qs:
        _upsert(item.subject, str(item.paper_type or item.subject.subject_type or "CORE").upper())

    # Attach live approved TeacherAssignments for this batch/semester
    if subjects_map:
        ta_qs = (
            TeacherAssignment.objects.filter(
                academic_class__course__department=dept,
                academic_class__academic_year=batch_ay,
                subject_id__in=list(subjects_map.keys()),
                is_active=True,
                approval_status="APPROVED",
            )
            .select_related("teacher__user", "course_basket_item__course_basket", "academic_class")
            .order_by("-is_primary", "id")
        )
        by_sub = defaultdict(list)
        for ta in ta_qs:
            ta_sem = (
                ta.course_basket_item.course_basket.semester_number
                if (ta.course_basket_item and ta.course_basket_item.course_basket)
                else (ta.subject.semester_number if ta.subject else None)
            )
            if ta_sem is not None and int(ta_sem) != int(sem_num):
                continue
            by_sub[ta.subject_id].append(ta)

        for sid, sub_row in subjects_map.items():
            tas = by_sub.get(sid, [])
            seen_t = []
            primary_id = None
            names = []
            for ta in tas:
                if not ta.teacher_id or ta.teacher_id in seen_t:
                    continue
                seen_t.append(ta.teacher_id)
                u = getattr(ta.teacher, "user", None)
                t_name = (u.get_full_name() or u.username) if u else f"Faculty #{ta.teacher_id}"
                names.append(t_name)
                if ta.is_primary and primary_id is None:
                    primary_id = ta.teacher_id
            if seen_t and primary_id is None:
                primary_id = seen_t[0]
            sub_row["teacher_ids"] = seen_t
            sub_row["primary_teacher_id"] = primary_id
            sub_row["is_shared"] = len(seen_t) > 1
            sub_row["teacher_names"] = names

    return sorted(subjects_map.values(), key=lambda x: (x["paper_category"], x["code"]))


def _get_mba_allowed_subject_ids_for_student(dept, batch_ay, sem_num, student):
    """
    For MBA Sem 3-4 Student & Parent views, resolves allowed subjects for this student:
      - Common / Core / MOOC / Internship / Project papers
      - Selected Major track Major & Internship papers
      - Registered Minor subjects
    Returns (allowed_ids_set_or_None, registration_status, track_name).
    """
    if sem_num in (1, 2):
        return None, "COMMON_FLOW", None

    scheme = (
        MbaSchemeConfig.objects.filter(
            department=dept,
            academic_year=batch_ay,
            semester=sem_num,
            is_active=True,
        )
        .prefetch_related(
            "core_subjects",
            "tracks__major_pool_subjects",
            "tracks__minor_pool_subjects",
            "tracks__internship_pool_subjects",
        )
        .first()
    )
    if not scheme:
        return None, "NO_SCHEME", None

    allowed = {s.id for s in scheme.core_subjects.all() if s.is_active}
    if scheme.is_common_flow:
        return allowed, "COMMON_FLOW", None

    mba_enr = (
        MbaStudentEnrollment.objects.filter(student=student, scheme=scheme)
        .select_related("major_track")
        .prefetch_related(
            "selected_minor_subjects",
            "major_track__major_pool_subjects",
            "major_track__internship_pool_subjects",
        )
        .first()
    )
    if not mba_enr:
        return allowed, "PENDING", None

    track_name = mba_enr.major_track.name if mba_enr.major_track else None
    if mba_enr.major_track:
        allowed |= {s.id for s in mba_enr.major_track.major_pool_subjects.all() if s.is_active}
        allowed |= {s.id for s in mba_enr.major_track.internship_pool_subjects.all() if s.is_active}
    allowed |= {s.id for s in mba_enr.selected_minor_subjects.all() if s.is_active}
    return allowed, mba_enr.status, track_name


class _PgTimetableBaseView(APIView):
    permission_classes = [IsAuthenticated]
    PROGRAMME = PgTimetableSlot.Programme.MBA

    def _resolve_context(self, request, write=False):
        programme = self.PROGRAMME
        user = request.user
        role = str(getattr(user, "role", "") or "").upper()
        req_scope = str(
            request.query_params.get("scope")
            or request.data.get("scope")
            or ""
        ).strip().lower()

        dept = _resolve_programme_department(programme)
        if not dept:
            raise PermissionDenied(f"No active PG {programme} department is configured.")

        if role == CustomUser.Role.ADMIN or getattr(user, "is_superuser", False) or getattr(user, "is_staff", False):
            return {
                "dept": dept,
                "viewer_role": "ADMIN",
                "can_edit": True,
                "read_only_reason": None,
                "student": None,
                "ct_classes": None,
                "teacher_profile": None,
            }

        if role == CustomUser.Role.PRINCIPAL:
            if write:
                raise PermissionDenied(f"Principals have read-only oversight for PG {programme} timetables.")
            scoped = resolve_principal_scoped_department(user, request=request)
            if scoped and not _dept_matches_programme(scoped, programme):
                raise PermissionDenied(f"Scoped department does not belong to PG {programme}.")
            return {
                "dept": scoped or dept,
                "viewer_role": "PRINCIPAL",
                "can_edit": False,
                "read_only_reason": f"Principal oversight mode: PG {programme} timetable is managed by the PG HOD.",
                "student": None,
                "ct_classes": None,
                "teacher_profile": None,
            }

        if role == CustomUser.Role.HOD:
            if getattr(user, "account_status", None) != CustomUser.AccountStatus.ACTIVE:
                raise PermissionDenied("Your HOD account is not active.")
            hod_dept = _resolve_hod_for_programme(user, programme, request=request)
            if not hod_dept or not _dept_matches_programme(hod_dept, programme):
                raise PermissionDenied(f"Access restricted strictly to PG {programme} HOD.")
            return {
                "dept": hod_dept,
                "viewer_role": "HOD",
                "can_edit": True,
                "read_only_reason": None,
                "student": None,
                "ct_classes": None,
                "teacher_profile": None,
            }

        if write:
            raise PermissionDenied(f"Only PG {programme} HOD or Admin can modify this timetable.")

        if role == CustomUser.Role.TEACHER:
            tp = TeacherProfile.objects.filter(user=user, is_active=True).first()
            is_ct, ct_class_ids, has_sub = _teacher_has_programme_access(user, tp, dept, programme)
            if req_scope == "class_teacher":
                if not is_ct:
                    raise PermissionDenied(f"You do not hold a Class Teacher assignment in PG {programme}.")
                ct_classes = list(
                    AcademicClass.objects.filter(id__in=ct_class_ids, is_active=True)
                    .select_related("academic_year", "course")
                    .order_by("year_number", "id")
                )
                return {
                    "dept": dept,
                    "viewer_role": "CLASS_TEACHER",
                    "can_edit": False,
                    "read_only_reason": f"Class Teacher view: PG {programme} timetable is read-only.",
                    "student": None,
                    "ct_classes": ct_classes,
                    "teacher_profile": tp,
                }

            if req_scope != "subject_teacher" and is_ct:
                ct_classes = list(
                    AcademicClass.objects.filter(id__in=ct_class_ids, is_active=True)
                    .select_related("academic_year", "course")
                    .order_by("year_number", "id")
                )
                return {
                    "dept": dept,
                    "viewer_role": "CLASS_TEACHER",
                    "can_edit": False,
                    "read_only_reason": f"Class Teacher view: PG {programme} timetable is read-only.",
                    "student": None,
                    "ct_classes": ct_classes,
                    "teacher_profile": tp,
                }

            if not has_sub:
                raise PermissionDenied(f"You have no active PG {programme} subject assignments or periods.")
            return {
                "dept": dept,
                "viewer_role": "SUBJECT_TEACHER",
                "can_edit": False,
                "read_only_reason": "Subject Teacher personal schedule (read-only, includes Mix/shared periods).",
                "student": None,
                "ct_classes": None,
                "teacher_profile": tp,
            }

        if role == CustomUser.Role.STUDENT:
            stu = _find_student_for_user(user)
            if not stu or not _dept_matches_programme(stu.department, programme):
                raise PermissionDenied(f"PG {programme} timetable is restricted to {programme} students.")
            return {
                "dept": stu.department,
                "viewer_role": "STUDENT",
                "can_edit": False,
                "read_only_reason": None,
                "student": stu,
                "ct_classes": None,
                "teacher_profile": None,
            }

        if role == CustomUser.Role.PARENT:
            req_stu_id = request.query_params.get("student_id")
            stu = _find_student_for_parent(user, req_student_id=req_stu_id)
            if not stu or not _dept_matches_programme(stu.department, programme):
                raise PermissionDenied(f"Linked student does not belong to PG {programme}.")
            return {
                "dept": stu.department,
                "viewer_role": "PARENT",
                "can_edit": False,
                "read_only_reason": None,
                "student": stu,
                "ct_classes": None,
                "teacher_profile": None,
            }

        raise PermissionDenied("Unauthorized role for PG timetable.")

    def _resolve_batch_and_class(self, ctx, batch_param, sem_param):
        dept = ctx["dept"]
        viewer_role = ctx["viewer_role"]
        student = ctx["student"]
        ct_classes = ctx["ct_classes"]

        all_pg_batches = list(
            AcademicYear.objects.filter(
                academic_level=AcademicLevel.PG,
                is_archived=False,
            ).order_by("-is_current", "-start_date", "-id")
        )

        locked_batch_ids = None
        default_sem = None
        if viewer_role == "CLASS_TEACHER" and ct_classes:
            locked_batch_ids = {c.academic_year_id for c in ct_classes if c.academic_year_id}
            default_sem = getattr(ct_classes[0], "active_semester", None)
        elif viewer_role in ("STUDENT", "PARENT") and student:
            stu_enrs = list(
                StudentAcademicEnrollment.objects.filter(
                    student=student,
                    academic_class__course__department=dept,
                    academic_class__is_active=True,
                )
                .select_related("academic_class__academic_year")
                .order_by("-academic_class__year_number", "-id")
            )
            if stu_enrs:
                locked_batch_ids = {e.academic_class.academic_year_id for e in stu_enrs if e.academic_class}
                default_sem = getattr(stu_enrs[0].academic_class, "active_semester", None)

        if locked_batch_ids is not None:
            available_batches = [b for b in all_pg_batches if b.id in locked_batch_ids]
        else:
            available_batches = all_pg_batches

        if batch_param:
            batch_ay = _resolve_batch_pg(batch_param)
            if locked_batch_ids is not None and batch_ay.id not in locked_batch_ids:
                raise PermissionDenied("You cannot view timetables for an unassigned PG batch.")
        else:
            batch_ay = available_batches[0] if available_batches else None

        ac = None
        enabled_semesters = [1, 2, 3, 4]
        if batch_ay:
            dept_classes = list(
                AcademicClass.objects.filter(
                    course__department=dept,
                    academic_year=batch_ay,
                    is_active=True,
                ).order_by("year_number", "id")
            )
            if dept_classes:
                sem_set = set()
                for cls_obj in dept_classes:
                    for s in get_admin_enabled_semesters_for_class(cls_obj, role_key=viewer_role):
                        if 1 <= int(s) <= 4:
                            sem_set.add(int(s))
                    if getattr(cls_obj, "active_semester", None):
                        s_act = int(cls_obj.active_semester)
                        if 1 <= s_act <= 4:
                            sem_set.add(s_act)
                if sem_set:
                    enabled_semesters = sorted(sem_set)

            sem_num = _parse_pg_semester(sem_param, required=False)
            if sem_num is None:
                sem_num = default_sem if (default_sem in enabled_semesters) else enabled_semesters[0]

            target_yr = 1 if sem_num <= 2 else 2
            ac = next((c for c in dept_classes if c.year_number == target_yr), None) or (
                dept_classes[0] if dept_classes else None
            )
        else:
            sem_num = _parse_pg_semester(sem_param, required=False) or 1

        return available_batches, batch_ay, ac, sem_num, enabled_semesters

    def get(self, request):
        ctx = self._resolve_context(request, write=False)
        dept = ctx["dept"]
        viewer_role = ctx["viewer_role"]
        programme = self.PROGRAMME

        batch_param = request.query_params.get("batch") or request.query_params.get("academic_year")
        sem_param = request.query_params.get("semester")

        available_batches, batch_ay, ac, sem_num, enabled_semesters = self._resolve_batch_and_class(
            ctx, batch_param, sem_param
        )

        periods_by_num = {}
        period_time_map = {}
        if batch_ay:
            ensure_default_periods_for_academic_year(batch_ay)
            p_rows = list(
                PeriodDefinition.objects.filter(academic_year=batch_ay).order_by("period_number", "day_of_week")
            )
            for p in p_rows:
                period_time_map[(p.day_of_week, p.period_number)] = (p.start_time, p.end_time)
                period_time_map.setdefault(p.period_number, (p.start_time, p.end_time))
                if p.period_number not in periods_by_num:
                    periods_by_num[p.period_number] = {
                        "period_number": p.period_number,
                        "name": p.name or ("Break" if p.is_break else f"Period {p.period_number}"),
                        "start_time": p.start_time.strftime("%H:%M") if p.start_time else "",
                        "end_time": p.end_time.strftime("%H:%M") if p.end_time else "",
                        "is_break": bool(p.is_break),
                        "is_extra": bool(p.period_number > 6),
                    }

        # Always guarantee 6 default periods for PG MBA/MCA (Periods 1..6) without altering UG PeriodDefinition
        for def_p in PG_DEFAULT_PERIODS:
            p_num = def_p["period_number"]
            period_time_map.setdefault(p_num, (def_p["start_time"], def_p["end_time"]))
            if p_num not in periods_by_num:
                periods_by_num[p_num] = {
                    "period_number": p_num,
                    "name": def_p["name"],
                    "start_time": def_p["start_time"].strftime("%H:%M"),
                    "end_time": def_p["end_time"].strftime("%H:%M"),
                    "is_break": False,
                    "is_extra": False,
                }

        slots_list = []
        student_filter_applied = False
        registration_status = None
        selected_track_name = None

        if batch_ay:
            slot_qs = (
                PgTimetableSlot.objects.filter(
                    programme=programme,
                    department=dept,
                    academic_year=batch_ay,
                    semester=sem_num,
                    is_active=True,
                )
                .select_related("academic_year", "academic_class", "subject", "primary_teacher__user")
                .prefetch_related("teachers__user")
                .order_by("day_of_week", "period_number", "subject__code", "id")
            )

            if viewer_role == "SUBJECT_TEACHER" and ctx["teacher_profile"]:
                tp = ctx["teacher_profile"]
                slot_qs = slot_qs.filter(Q(teachers=tp) | Q(primary_teacher=tp)).distinct()

            raw_slots = list(slot_qs)

            if viewer_role in ("STUDENT", "PARENT") and ctx["student"] and programme == PgTimetableSlot.Programme.MBA:
                allowed_ids, reg_status, trk_name = _get_mba_allowed_subject_ids_for_student(
                    dept, batch_ay, sem_num, ctx["student"]
                )
                registration_status = reg_status
                selected_track_name = trk_name
                if allowed_ids is not None:
                    student_filter_applied = True
                    filtered = []
                    for sl in raw_slots:
                        cat = str(sl.paper_category or "").upper()
                        is_elective = cat in ("MAJOR", "MINOR", "ELECTIVE")
                        if not is_elective or sl.subject_id in allowed_ids:
                            filtered.append(sl)
                    raw_slots = filtered

            for sl in raw_slots:
                existing_p = periods_by_num.get(sl.period_number)
                if not existing_p:
                    periods_by_num[sl.period_number] = {
                        "period_number": sl.period_number,
                        "name": f"Period {sl.period_number}",
                        "start_time": sl.start_time.strftime("%H:%M") if sl.start_time else "",
                        "end_time": sl.end_time.strftime("%H:%M") if sl.end_time else "",
                        "is_break": False,
                        "is_extra": bool(sl.period_number > 6),
                    }
                elif sl.period_number > 6:
                    if not existing_p.get("start_time") and sl.start_time:
                        existing_p["start_time"] = sl.start_time.strftime("%H:%M")
                    if not existing_p.get("end_time") and sl.end_time:
                        existing_p["end_time"] = sl.end_time.strftime("%H:%M")
                    existing_p["is_extra"] = True
                slots_list.append(_serialize_slot(sl, period_time_map=period_time_map))

        periods_list = sorted(periods_by_num.values(), key=lambda x: x["period_number"])

        available_subjects = []
        teachers_list = []
        if ctx["can_edit"] and batch_ay:
            available_subjects = _collect_configured_subjects_and_allocations(
                dept, batch_ay, ac, sem_num, programme
            )
            extra_t_ids = {
                tid
                for sub_row in available_subjects
                for tid in sub_row.get("teacher_ids", [])
            }
            for sl in slots_list:
                extra_t_ids.update(sl.get("teacher_ids", []))
            t_qs = (
                TeacherProfile.objects.filter(is_active=True)
                .filter(Q(department=dept) | Q(id__in=list(extra_t_ids)))
                .select_related("user", "department")
                .distinct()
                .order_by("user__first_name", "user__last_name", "id")
            )
            for t in t_qs:
                u = getattr(t, "user", None)
                t_name = (u.get_full_name() or u.username) if u else f"Faculty #{t.id}"
                teachers_list.append({
                    "id": t.id,
                    "name": t_name,
                    "department_id": t.department_id,
                    "department_code": t.department.code if t.department else "",
                    "is_cross_dept": bool(t.department_id != dept.id),
                })

        return Response(
            {
                "programme": programme,
                "department": {
                    "id": dept.id,
                    "name": dept.name,
                    "code": dept.code,
                    "academic_level": dept.academic_level,
                },
                "available_batches": [
                    {
                        "id": b.id,
                        "name": b.name,
                        "is_current": bool(b.is_current),
                    }
                    for b in available_batches
                ],
                "enabled_semesters": enabled_semesters,
                "selected_batch": batch_ay.name if batch_ay else "",
                "selected_batch_id": batch_ay.id if batch_ay else None,
                "selected_semester": sem_num,
                "academic_class_id": ac.id if ac else None,
                "class_name": str(ac) if ac else f"{dept.code} Semester {sem_num}",
                "days": DAY_META,
                "periods": periods_list,
                "slots": slots_list,
                "available_subjects": available_subjects,
                "teachers": teachers_list,
                "permissions": {
                    "can_edit": ctx["can_edit"],
                    "viewer_role": viewer_role,
                    "read_only_reason": ctx["read_only_reason"],
                },
                "student_filter_applied": student_filter_applied,
                "registration_status": registration_status,
                "selected_track_name": selected_track_name,
            },
            status=status.HTTP_200_OK,
        )

    def post(self, request):
        ctx = self._resolve_context(request, write=True)
        dept = ctx["dept"]
        programme = self.PROGRAMME

        batch_param = request.data.get("batch") or request.data.get("academic_year") or request.data.get("academic_year_id")
        if not batch_param:
            raise ValidationError({"batch": "PG batch is required."})
        batch_ay = _resolve_batch_pg(batch_param)
        sem_num = _parse_pg_semester(request.data.get("semester"), required=True)

        day_code = str(request.data.get("day_of_week") or "").strip().upper()[:3]
        if day_code not in {"MON", "TUE", "WED", "THU", "FRI", "SAT"}:
            raise ValidationError({"day_of_week": "day_of_week must be MON..SAT."})

        raw_period = request.data.get("period_number")
        if raw_period is None or not str(raw_period).strip().isdigit():
            raise ValidationError({"period_number": "period_number must be a positive integer."})
        period_num = int(str(raw_period).strip())
        if period_num < 1 or period_num > 12:
            raise ValidationError({"period_number": "period_number must be between 1 and 12."})

        raw_sub_id = request.data.get("subject_id")
        if raw_sub_id is None or not str(raw_sub_id).strip().isdigit():
            raise ValidationError({"subject_id": "Valid subject_id is required."})
        subject = Subject.objects.filter(id=int(str(raw_sub_id).strip()), is_active=True).first()
        if not subject:
            raise NotFound({"subject_id": "Selected subject not found."})

        raw_teacher_ids = request.data.get("teacher_ids")
        if raw_teacher_ids is None:
            raw_teacher_ids = []
        if not isinstance(raw_teacher_ids, list):
            raise ValidationError({"teacher_ids": "teacher_ids must be a list of faculty IDs."})

        teacher_ids = []
        for raw_tid in raw_teacher_ids:
            if raw_tid is None or isinstance(raw_tid, bool) or not str(raw_tid).strip().isdigit():
                raise ValidationError({"teacher_ids": "teacher_ids must contain integer TeacherProfile IDs."})
            tid_int = int(str(raw_tid).strip())
            if tid_int not in teacher_ids:
                teacher_ids.append(tid_int)

        raw_primary = request.data.get("primary_teacher_id")
        primary_teacher_id = None
        if raw_primary not in (None, "", False):
            if not str(raw_primary).strip().isdigit():
                raise ValidationError({"primary_teacher_id": "primary_teacher_id must be a valid integer."})
            primary_teacher_id = int(str(raw_primary).strip())

        if primary_teacher_id and primary_teacher_id not in teacher_ids:
            teacher_ids.insert(0, primary_teacher_id)
        if teacher_ids and not primary_teacher_id:
            primary_teacher_id = teacher_ids[0]

        teacher_objs = []
        if teacher_ids:
            found_map = {
                t.id: t
                for t in TeacherProfile.objects.filter(id__in=teacher_ids, is_active=True).select_related("user")
            }
            missing = [tid for tid in teacher_ids if tid not in found_map]
            if missing:
                raise ValidationError({"teacher_ids": f"Active faculty profile not found for ID(s): {missing}."})
            teacher_objs = [found_map[tid] for tid in teacher_ids]

        target_yr = 1 if sem_num <= 2 else 2
        ac = (
            AcademicClass.objects.filter(
                course__department=dept,
                academic_year=batch_ay,
                year_number=target_yr,
                is_active=True,
            ).first()
            or AcademicClass.objects.filter(
                course__department=dept,
                academic_year=batch_ay,
                is_active=True,
            ).first()
        )

        # Fallback: if no teacher_ids provided on POST, inherit active TeacherAssignment faculty for subject
        if not teacher_objs:
            configured = _collect_configured_subjects_and_allocations(dept, batch_ay, ac, sem_num, programme)
            matched_cfg = next((c for c in configured if c["subject_id"] == subject.id), None)
            if matched_cfg and matched_cfg.get("teacher_ids"):
                teacher_ids = list(matched_cfg["teacher_ids"])
                primary_teacher_id = matched_cfg.get("primary_teacher_id") or teacher_ids[0]
                teacher_objs = list(
                    TeacherProfile.objects.filter(id__in=teacher_ids, is_active=True).select_related("user")
                )

        slot_id = request.data.get("slot_id")
        replace_period = bool(request.data.get("replace_period", True))
        paper_category = str(request.data.get("paper_category") or subject.subject_type or "CORE").strip().upper()[:30]
        room = str(request.data.get("room") or "").strip()[:60]
        notes = str(request.data.get("notes") or "").strip()[:255]

        def _parse_time(val):
            if not val:
                return None
            parts = str(val).strip().split(":")
            try:
                return dt_mod.time(int(parts[0]), int(parts[1]))
            except (ValueError, IndexError):
                raise ValidationError({"detail": f"Invalid time format '{val}'. Expected HH:MM."})

        start_time = _parse_time(request.data.get("start_time"))
        end_time = _parse_time(request.data.get("end_time"))
        if start_time and end_time and start_time >= end_time:
            raise ValidationError({"end_time": "End time must be strictly after start time."})
        if not start_time or not end_time:
            pd = PeriodDefinition.objects.filter(
                academic_year=batch_ay,
                day_of_week=day_code,
                period_number=period_num,
            ).first() or PeriodDefinition.objects.filter(
                academic_year=batch_ay,
                period_number=period_num,
            ).first()
            if pd:
                start_time = start_time or pd.start_time
                end_time = end_time or pd.end_time
            elif period_num in PG_DEFAULT_PERIOD_MAP:
                def_p = PG_DEFAULT_PERIOD_MAP[period_num]
                start_time = start_time or def_p["start_time"]
                end_time = end_time or def_p["end_time"]

        # Teacher double-booking guard across same PG batch, semester, day, period
        excluded_slot_ids = set()
        if slot_id and str(slot_id).isdigit():
            excluded_slot_ids.add(int(slot_id))
        if replace_period:
            replaced_ids = list(
                PgTimetableSlot.objects.filter(
                    programme=programme,
                    department=dept,
                    academic_year=batch_ay,
                    semester=sem_num,
                    day_of_week=day_code,
                    period_number=period_num,
                    is_active=True,
                ).values_list("id", flat=True)
            )
            excluded_slot_ids.update(replaced_ids)

        if teacher_ids:
            clash_qs = (
                PgTimetableSlot.objects.filter(
                    academic_year=batch_ay,
                    semester=sem_num,
                    day_of_week=day_code,
                    period_number=period_num,
                    is_active=True,
                )
                .exclude(id__in=list(excluded_slot_ids))
                .filter(Q(teachers__id__in=teacher_ids) | Q(primary_teacher_id__in=teacher_ids))
                .select_related("subject")
                .prefetch_related("teachers__user")
                .distinct()
            )
            clashes = list(clash_qs)
            if clashes:
                c = clashes[0]
                t_name = ""
                for t in teacher_objs:
                    if t.id in {x.id for x in c.teachers.all()} or t.id == c.primary_teacher_id:
                        u = getattr(t, "user", None)
                        t_name = (u.get_full_name() or u.username) if u else f"Faculty #{t.id}"
                        break
                raise ValidationError({
                    "detail": (
                        f"Teacher conflict: {t_name or 'Selected faculty'} is already scheduled "
                        f"for {c.programme} {c.subject.code} ({c.subject.name}) on {day_code} P{period_num}."
                    )
                })

        with transaction.atomic():
            if replace_period:
                qs_replace = PgTimetableSlot.objects.filter(
                    programme=programme,
                    department=dept,
                    academic_year=batch_ay,
                    semester=sem_num,
                    day_of_week=day_code,
                    period_number=period_num,
                    is_active=True,
                )
                if slot_id and str(slot_id).isdigit():
                    qs_replace = qs_replace.exclude(id=int(slot_id))
                qs_replace.update(is_active=False)

            slot_obj = None
            if slot_id and str(slot_id).isdigit():
                slot_obj = PgTimetableSlot.objects.filter(
                    id=int(slot_id),
                    programme=programme,
                    department=dept,
                    is_active=True,
                ).first()

            if not slot_obj:
                slot_obj = PgTimetableSlot.objects.filter(
                    programme=programme,
                    department=dept,
                    academic_year=batch_ay,
                    semester=sem_num,
                    day_of_week=day_code,
                    period_number=period_num,
                    subject=subject,
                    is_active=True,
                ).first()

            if not slot_obj:
                slot_obj = PgTimetableSlot(
                    programme=programme,
                    department=dept,
                    academic_year=batch_ay,
                    semester=sem_num,
                    day_of_week=day_code,
                    period_number=period_num,
                    subject=subject,
                )

            slot_obj.academic_class = ac
            slot_obj.subject = subject
            slot_obj.day_of_week = day_code
            slot_obj.period_number = period_num
            slot_obj.paper_category = paper_category
            slot_obj.start_time = start_time
            slot_obj.end_time = end_time
            slot_obj.primary_teacher_id = primary_teacher_id
            slot_obj.room = room
            slot_obj.notes = notes
            slot_obj.updated_by = request.user
            slot_obj.is_active = True
            slot_obj.save()

            slot_obj.teachers.set(teacher_objs)

        slot_obj = (
            PgTimetableSlot.objects.filter(id=slot_obj.id)
            .select_related("academic_year", "academic_class", "subject", "primary_teacher__user")
            .prefetch_related("teachers__user")
            .first()
        )
        return Response(
            {
                "detail": f"PG {programme} Semester {sem_num} slot saved for {day_code} P{period_num}.",
                "slot": _serialize_slot(slot_obj),
            },
            status=status.HTTP_200_OK,
        )

    def delete(self, request):
        ctx = self._resolve_context(request, write=True)
        dept = ctx["dept"]
        programme = self.PROGRAMME

        raw_id = request.query_params.get("slot_id") or request.data.get("slot_id")
        raw_period = request.query_params.get("period_number") or request.data.get("period_number")

        if raw_period and not raw_id:
            if not str(raw_period).strip().isdigit():
                raise ValidationError({"period_number": "period_number must be a positive integer."})
            period_num = int(str(raw_period).strip())
            if period_num <= 6:
                raise ValidationError({
                    "period_number": "Default Periods 1-6 cannot be removed as a column; delete individual slots instead."
                })
            batch_param = request.query_params.get("batch") or request.data.get("batch")
            if not batch_param:
                raise ValidationError({"batch": "PG batch is required when removing an extra period."})
            batch_ay = _resolve_batch_pg(batch_param)
            sem_num = _parse_pg_semester(
                request.query_params.get("semester") or request.data.get("semester"),
                required=True,
            )
            deactivated = PgTimetableSlot.objects.filter(
                programme=programme,
                department=dept,
                academic_year=batch_ay,
                semester=sem_num,
                period_number=period_num,
                is_active=True,
            ).update(is_active=False, updated_by=request.user)
            return Response(
                {
                    "detail": f"Extra Period {period_num} removed ({deactivated} slot(s) cleared).",
                    "removed_period_number": period_num,
                    "deactivated_count": deactivated,
                },
                status=status.HTTP_200_OK,
            )

        if not raw_id or not str(raw_id).strip().isdigit():
            raise ValidationError({"slot_id": "Valid slot_id is required."})

        slot_obj = PgTimetableSlot.objects.filter(
            id=int(str(raw_id).strip()),
            programme=programme,
            department=dept,
            is_active=True,
        ).first()
        if not slot_obj:
            raise NotFound("PG timetable slot not found.")

        slot_obj.is_active = False
        slot_obj.updated_by = request.user
        slot_obj.save(update_fields=["is_active", "updated_by", "updated_at"])
        return Response(
            {"detail": f"PG {programme} timetable slot removed.", "deleted_slot_id": slot_obj.id},
            status=status.HTTP_200_OK,
        )


class PgMbaTimetableView(_PgTimetableBaseView):
    """Isolated PG MBA Timetable endpoint (/api/pg/mba/timetable/)."""
    PROGRAMME = PgTimetableSlot.Programme.MBA


class PgMcaTimetableView(_PgTimetableBaseView):
    """Isolated PG MCA Timetable endpoint (/api/pg/mca/timetable/)."""
    PROGRAMME = PgTimetableSlot.Programme.MCA
