"""
Progress Report APIs across Principal, HOD, Class Teacher, and Student portals.

Computes real internal marks, FYUGP CCA/ESE components, attendance, and summary
metrics strictly from persisted PostgreSQL records, displaying ONLY semesters that
have actually occurred or been reached for the student and batch.
"""
from decimal import Decimal
from django.db.models import Count, Q
from django.utils import timezone

from rest_framework import status
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied, ValidationError, NotFound

from accounts.models import CustomUser
from accounts.principal_portal_helpers import (
    is_excluded_ug_hindi_department,
    normalize_academic_level_param,
    resolve_department_academic_level,
)
from academics.models import AcademicClass, CourseBasket, Department
from attendance.models import AttendanceRecord
from common.utils import (
    classify_language_department,
    get_active_hod_department,
    get_admin_enabled_semesters_for_class,
    get_hod_managed_department_ids,
)
from faculty.models import ClassTeacherAssignment, TeacherAssignment, TeacherProfile
from faculty.views.utils import resolve_active_class_for_class_teacher, resolve_safe_hod_department
from grading.fyugp import compute_semester_summary, compute_subject_result_row
from grading.internals import compute_subject_internal_breakdown
from grading.models import Assessment, FYUGPMarkRecord, StudentMark

from .marks_result_sheet import _find_student_by_identifier, _resolve_assignment_semester
from ..models import (
    HistoricalSemesterMark,
    ParentStudentLink,
    StudentAcademicEnrollment,
    StudentFine,
    StudentMaster,
    StudentSubjectEnrollment,
)


def _resolve_student_academic_level(student, primary_ac=None):
    """Resolves authoritative 'UG' or 'PG' track for a student."""
    dept = (
        getattr(student, "department", None)
        or (getattr(student.course, "department", None) if getattr(student, "course", None) else None)
        or (
            getattr(primary_ac.course, "department", None)
            if (primary_ac and getattr(primary_ac, "course", None))
            else None
        )
    )
    if dept:
        return resolve_department_academic_level(dept)
    if primary_ac and getattr(primary_ac, "academic_level", None) in ("UG", "PG"):
        return primary_ac.academic_level
    if getattr(student, "course", None) and getattr(student.course, "academic_level", None) in ("UG", "PG"):
        return student.course.academic_level
    return "UG"


def _to_float_or_none(val):
    if val is None or val == "":
        return None
    try:
        return round(float(val), 2)
    except (TypeError, ValueError):
        return None


def _get_student_enrollments(student):
    return list(
        StudentAcademicEnrollment.objects.filter(student=student)
        .select_related(
            "academic_class__course__department",
            "academic_class__academic_year",
            "academic_class__class_teacher__user",
        )
        .order_by("academic_class__year_number", "created_at", "id")
    )


def _resolve_reached_semesters_and_context(student, enrollments):
    """
    Determines ONLY semesters that have actually occurred or been reached for
    this student and batch from PostgreSQL evidence (no future unreached semesters).
    """
    active_enrs = [e for e in enrollments if e.status in ("ENROLLED", "ACTIVE")]
    ordered_enrs = sorted(
        active_enrs or enrollments,
        key=lambda e: (
            getattr(getattr(e, "academic_class", None), "year_number", 0) or 0,
            e.id,
        ),
        reverse=True,
    )
    primary_enr = ordered_enrs[0] if ordered_enrs else None
    primary_ac = primary_enr.academic_class if primary_enr else None

    reached_set = set()
    enrolled_sem_candidates = set()
    sem_to_enr = {}

    for enr in enrollments:
        ac = enr.academic_class
        if not ac:
            continue
        yr = ac.year_number or 1
        admin_sems = get_admin_enabled_semesters_for_class(ac)
        if admin_sems:
            for s in admin_sems:
                reached_set.add(int(s))
                enrolled_sem_candidates.add(int(s))
                sem_to_enr[int(s)] = enr
        elif ac.active_semester:
            sem_val = int(ac.active_semester)
            reached_set.add(sem_val)
            enrolled_sem_candidates.add(sem_val)
            sem_to_enr[sem_val] = enr
        else:
            default_sem = yr * 2 - 1
            reached_set.add(default_sem)
            enrolled_sem_candidates.add(default_sem)
            sem_to_enr[default_sem] = enr

        # If Admin enabled the even semester of an enrolled year alongside odd, or Student
        # is already in Year Y > 1, earlier semesters within that cohort's batch below
        # active_semester that have DB evidence also count as reached.
        sem_to_enr.setdefault(yr * 2 - 1, enr)
        sem_to_enr.setdefault(yr * 2, enr)

    max_enrolled_year = max(
        (getattr(e.academic_class, "year_number", 1) or 1 for e in enrollments if e.academic_class),
        default=1,
    )

    # Check batch AcademicClass rows only up to the student's enrolled study year
    course_id = primary_ac.course_id if primary_ac else getattr(student, "course_id", None)
    ay_id = primary_ac.academic_year_id if primary_ac else None
    batch_classes = []
    if course_id and ay_id:
        batch_classes = list(
            AcademicClass.objects.filter(
                course_id=course_id,
                academic_year_id=ay_id,
                academic_year__is_archived=False,
                year_number__lte=max_enrolled_year,
            )
            .select_related("academic_year", "course__department", "class_teacher__user")
            .order_by("year_number", "id")
        )
        for cls in batch_classes:
            if not getattr(cls, "is_active", True):
                continue
            for s in get_admin_enabled_semesters_for_class(cls):
                reached_set.add(int(s))
                enrolled_sem_candidates.add(int(s))

    # Include any semester with real persisted marks, subject registrations, history, or attendance
    hist_marks = list(HistoricalSemesterMark.objects.filter(student=student).order_by("semester_number"))
    for hm in hist_marks:
        if hm.semester_number:
            reached_set.add(int(hm.semester_number))

    reg_qs = list(
        StudentSubjectEnrollment.objects.filter(
            student_academic_enrollment__in=enrollments,
            status__in=["REGISTERED", "ENROLLED", "APPROVED"],
        ).select_related(
            "student_academic_enrollment__academic_class",
            "course_basket_item__subject",
            "course_basket_item__course_basket",
        )
    )
    for reg in reg_qs:
        cbi = reg.course_basket_item
        sub = cbi.subject if cbi else None
        sem_num = (
            cbi.course_basket.semester_number
            if (cbi and cbi.course_basket and cbi.course_basket.semester_number)
            else (getattr(sub, "semester_number", None) if sub else None)
        )
        if sem_num:
            reached_set.add(int(sem_num))

    fyugp_qs = list(
        FYUGPMarkRecord.objects.filter(enrollment__in=enrollments).select_related(
            "assignment__subject",
            "assignment__academic_class",
            "assignment__course_basket_item__course_basket",
            "assignment__fyugp_mark_config",
            "enrollment__academic_class",
        )
    )
    for fr in fyugp_qs:
        if fr.assignment:
            s_num = _resolve_assignment_semester(fr.assignment)
            if s_num:
                reached_set.add(int(s_num))

    student_marks_qs = list(
        StudentMark.objects.filter(enrollment__in=enrollments).select_related(
            "assessment__assignment__subject",
            "assessment__assignment__academic_class",
            "assessment__assignment__course_basket_item__course_basket",
            "enrollment__academic_class",
        )
    )
    for sm in student_marks_qs:
        ta = getattr(getattr(sm, "assessment", None), "assignment", None)
        if ta:
            s_num = _resolve_assignment_semester(ta)
            if s_num:
                reached_set.add(int(s_num))

    att_records = list(
        AttendanceRecord.objects.filter(enrollment__student=student).select_related(
            "session__assignment__subject",
            "session__assignment__course_basket_item__course_basket",
            "enrollment__academic_class",
        )
    )

    if not reached_set and primary_ac:
        reached_set.add(primary_ac.current_semester or 1)

    student_level = _resolve_student_academic_level(student, primary_ac)
    max_cap = 4 if student_level == "PG" else 8
    bounded_reached = {int(s) for s in reached_set if 1 <= int(s) <= max_cap}
    max_reached_sem = max(bounded_reached) if bounded_reached else 1
    # Cap semesters strictly to programme ceiling and reached history (never show future unreached semesters)
    reached_semesters = sorted(s for s in bounded_reached if 1 <= s <= max_reached_sem)

    if primary_ac and primary_ac.active_semester and int(primary_ac.active_semester) in reached_semesters:
        current_sem = int(primary_ac.active_semester)
    else:
        current_sem = max_reached_sem

    return {
        "primary_enr": primary_enr,
        "primary_ac": primary_ac,
        "batch_classes": batch_classes,
        "reached_semesters": reached_semesters,
        "current_sem": current_sem,
        "hist_marks": hist_marks,
        "reg_qs": reg_qs,
        "fyugp_qs": fyugp_qs,
        "student_marks_qs": student_marks_qs,
        "att_records": att_records,
        "sem_to_enr": sem_to_enr,
    }


def build_student_square_progress_report(student):
    """
    Builds unified timetable-style square-box Progress Report payload strictly
    from persisted PostgreSQL data for semesters reached by the student/batch.
    """
    user = student.user
    enrollments = _get_student_enrollments(student)
    ctx = _resolve_reached_semesters_and_context(student, enrollments)

    primary_enr = ctx["primary_enr"]
    primary_ac = ctx["primary_ac"]
    current_sem = ctx["current_sem"]
    reached_semesters = ctx["reached_semesters"]
    hist_by_sem = {int(hm.semester_number): hm for hm in ctx["hist_marks"] if hm.semester_number}

    class_teacher_name = ""
    if primary_ac:
        ct_assign = (
            ClassTeacherAssignment.objects.filter(academic_class=primary_ac)
            .select_related("faculty")
            .first()
        )
        if ct_assign and ct_assign.faculty:
            class_teacher_name = ct_assign.faculty.get_full_name() or ct_assign.faculty.username
        elif primary_ac.class_teacher and primary_ac.class_teacher.user:
            class_teacher_name = (
                primary_ac.class_teacher.user.get_full_name()
                or primary_ac.class_teacher.user.username
            )

    dept_obj = (
        primary_ac.course.department
        if (primary_ac and primary_ac.course and primary_ac.course.department)
        else (
            student.course.department
            if (student.course and student.course.department)
            else student.department
        )
    )
    student_level = _resolve_student_academic_level(student, primary_ac)

    class_ids = [e.academic_class_id for e in enrollments if e.academic_class_id]
    reg_item_ids = [r.course_basket_item_id for r in ctx["reg_qs"] if r.course_basket_item_id]

    assessments_qs = list(
        Assessment.objects.filter(
            Q(assignment__academic_class_id__in=class_ids)
            | Q(assignment__course_basket_item_id__in=reg_item_ids)
        ).select_related(
            "assignment__subject",
            "assignment__course_basket_item__course_basket",
            "assignment__academic_class",
        )
    )

    assessments_by_subj_sem = {}
    for ass in assessments_qs:
        ta = getattr(ass, "assignment", None)
        if ta and ta.subject_id:
            s_num = int(_resolve_assignment_semester(ta))
            assessments_by_subj_sem.setdefault((s_num, ta.subject_id), []).append(ass)

    marks_by_sem_subj = {}
    for sm in ctx["student_marks_qs"]:
        ta = getattr(getattr(sm, "assessment", None), "assignment", None)
        if ta and ta.subject_id:
            s_num = int(_resolve_assignment_semester(ta))
            marks_by_sem_subj.setdefault((s_num, ta.subject_id), []).append(sm)

    fyugp_by_sem_subj = {}
    for fr in ctx["fyugp_qs"]:
        ta = getattr(fr, "assignment", None)
        if ta and ta.subject_id:
            s_num = int(_resolve_assignment_semester(ta))
            fyugp_by_sem_subj[(s_num, ta.subject_id)] = fr

    # Map registered subjects by (semester, subject_id)
    reg_by_sem_subj = {}
    for r in ctx["reg_qs"]:
        cbi = r.course_basket_item
        sub = cbi.subject if cbi else None
        if not sub:
            continue
        sem_num = int(
            cbi.course_basket.semester_number
            if (cbi and cbi.course_basket and cbi.course_basket.semester_number)
            else (getattr(sub, "semester_number", None) or current_sem or 1)
        )
        reg_by_sem_subj.setdefault((sem_num, sub.id), []).append(r)

    semesters_boxes = []
    total_subjects_all = 0
    total_marked_all = 0
    grand_internal_obt = 0.0
    grand_internal_max = 0.0

    for sem_num in reached_semesters:
        hm = hist_by_sem.get(sem_num)
        is_current = (sem_num == current_sem)

        # Gather attendance strictly for this semester where identifiable
        sem_att_recs = []
        for rec in ctx["att_records"]:
            sess = rec.session
            ta = getattr(sess, "assignment", None) if sess else None
            rec_sem = None
            if ta:
                rec_sem = int(_resolve_assignment_semester(ta))
            elif sess and sess.remarks and "[SEM:" in sess.remarks:
                for cand in reached_semesters:
                    if f"[SEM:{cand}]" in sess.remarks:
                        rec_sem = cand
                        break
            if rec_sem is None and rec.enrollment and rec.enrollment.academic_class:
                rec_sem = int(
                    rec.enrollment.academic_class.active_semester
                    or ((rec.enrollment.academic_class.year_number or 1) * 2 - 1)
                )
            if rec_sem == sem_num:
                sem_att_recs.append(rec)

        att_total = len(sem_att_recs)
        att_present = sum(1 for r in sem_att_recs if str(r.status).upper() in ("PRESENT", "LATE", "EXCUSED"))
        att_pct = round((att_present / att_total) * 100, 1) if att_total > 0 else None

        # Gather all real subjects for this semester
        subj_map = {}  # key -> metadata dict
        for (s_n, sub_id), reg_list in reg_by_sem_subj.items():
            if s_n != sem_num:
                continue
            r0 = reg_list[0]
            cbi = r0.course_basket_item
            sub = cbi.subject
            subj_map[str(sub.id)] = {
                "subject": sub,
                "paper_type": getattr(cbi, "paper_type", None) or getattr(sub, "subject_type", "CORE") or "CORE",
                "reg": r0,
                "hist": None,
            }

        for (s_n, sub_id), fr in fyugp_by_sem_subj.items():
            if s_n != sem_num:
                continue
            sub = fr.assignment.subject
            if str(sub.id) not in subj_map:
                cbi = getattr(fr.assignment, "course_basket_item", None)
                subj_map[str(sub.id)] = {
                    "subject": sub,
                    "paper_type": (getattr(cbi, "paper_type", None) if cbi else None) or "CORE",
                    "reg": None,
                    "hist": None,
                }

        for (s_n, sub_id), m_list in marks_by_sem_subj.items():
            if s_n != sem_num:
                continue
            ta = m_list[0].assessment.assignment
            sub = ta.subject
            if str(sub.id) not in subj_map:
                cbi = getattr(ta, "course_basket_item", None)
                subj_map[str(sub.id)] = {
                    "subject": sub,
                    "paper_type": (getattr(cbi, "paper_type", None) if cbi else None) or "CORE",
                    "reg": None,
                    "hist": None,
                }

        # Historical semester subject_marks entries
        if hm and isinstance(hm.subject_marks, list):
            for h_item in hm.subject_marks:
                code_str = str(h_item.get("code") or h_item.get("subject_code") or "").strip().upper()
                name_str = str(h_item.get("name") or h_item.get("subject_name") or code_str or "Subject").strip()
                matched_key = next(
                    (k for k, v in subj_map.items() if str(v["subject"].code or "").upper() == code_str),
                    None,
                )
                if matched_key:
                    subj_map[matched_key]["hist"] = h_item
                else:
                    subj_map[f"HIST_{code_str or len(subj_map)}"] = {
                        "subject": None,
                        "code": code_str,
                        "name": name_str,
                        "credits": h_item.get("credits", 4),
                        "paper_type": h_item.get("paper_type") or "CORE",
                        "reg": None,
                        "hist": h_item,
                    }

        subject_boxes = []
        sem_int_obt = 0.0
        sem_int_max = 0.0
        sem_marked = 0

        def _sort_key(item):
            s_obj = item[1].get("subject")
            return str(s_obj.code if s_obj else item[1].get("code") or "")

        for _, entry in sorted(subj_map.items(), key=_sort_key):
            sub = entry.get("subject")
            sub_code = sub.code if sub else (entry.get("code") or "")
            sub_name = sub.name if sub else (entry.get("name") or "Subject")
            credits = int((getattr(sub, "credits", None) if sub else entry.get("credits")) or 4)
            paper_type = str(entry.get("paper_type") or "CORE").replace("_", " ")

            fr = fyugp_by_sem_subj.get((sem_num, sub.id)) if sub else None
            ass_marks = marks_by_sem_subj.get((sem_num, sub.id), []) if sub else []
            ass_list = assessments_by_subj_sem.get((sem_num, sub.id), []) if sub else []
            reg = entry.get("reg")
            hist_item = entry.get("hist")

            components = []
            fa_obt = None
            fa_max = None
            sa_obt = None
            sa_max = None
            internal_obt = None
            internal_max = None
            ese_obt = None
            ese_max = None
            course_total = None
            grand_max = None
            grade_lbl = "Pending"
            status_badge = "Pending"

            if fr:
                cfg = getattr(fr.assignment, "fyugp_mark_config", None)
                f_row = compute_subject_result_row(sub, cfg, fr, semester_number=sem_num)
                cca_t = _to_float_or_none(f_row.get("cca_total"))
                cca_m = _to_float_or_none(f_row.get("cca_max"))
                t_fa = _to_float_or_none(f_row.get("cca_theory_fa"))
                p_fa = _to_float_or_none(f_row.get("cca_practical_fa"))
                t_fa_m = _to_float_or_none(f_row.get("cca_theory_fa_max")) or 0.0
                p_fa_m = _to_float_or_none(f_row.get("cca_practical_fa_max")) or 0.0
                if t_fa is not None or p_fa is not None:
                    fa_obt = round((t_fa or 0.0) + (p_fa or 0.0), 2)
                if (t_fa_m + p_fa_m) > 0:
                    fa_max = round(t_fa_m + p_fa_m, 2)

                t_sa = _to_float_or_none(f_row.get("cca_theory_sa"))
                p_sa = _to_float_or_none(f_row.get("cca_practical_sa"))
                t_sa_m = _to_float_or_none(f_row.get("cca_theory_sa_max")) or 0.0
                p_sa_m = _to_float_or_none(f_row.get("cca_practical_sa_max")) or 0.0
                if t_sa is not None or p_sa is not None:
                    sa_obt = round((t_sa or 0.0) + (p_sa or 0.0), 2)
                if (t_sa_m + p_sa_m) > 0:
                    sa_max = round(t_sa_m + p_sa_m, 2)

                if f_row.get("cca_theory_fa") is not None or (f_row.get("cca_theory_fa_max") or 0) > 0:
                    components.append({
                        "label": "Theory FA",
                        "obtained": _to_float_or_none(f_row.get("cca_theory_fa")),
                        "max": _to_float_or_none(f_row.get("cca_theory_fa_max")) or 0,
                    })
                if f_row.get("cca_theory_sa") is not None or (f_row.get("cca_theory_sa_max") or 0) > 0:
                    components.append({
                        "label": "Theory SA",
                        "obtained": _to_float_or_none(f_row.get("cca_theory_sa")),
                        "max": _to_float_or_none(f_row.get("cca_theory_sa_max")) or 0,
                    })
                if f_row.get("cca_practical_fa") is not None or (f_row.get("cca_practical_fa_max") or 0) > 0:
                    components.append({
                        "label": "Practical FA",
                        "obtained": _to_float_or_none(f_row.get("cca_practical_fa")),
                        "max": _to_float_or_none(f_row.get("cca_practical_fa_max")) or 0,
                    })
                if f_row.get("cca_practical_sa") is not None or (f_row.get("cca_practical_sa_max") or 0) > 0:
                    components.append({
                        "label": "Practical SA",
                        "obtained": _to_float_or_none(f_row.get("cca_practical_sa")),
                        "max": _to_float_or_none(f_row.get("cca_practical_sa_max")) or 0,
                    })
                if cca_t is not None:
                    internal_obt = cca_t
                    internal_max = cca_m
                elif cca_m:
                    internal_max = cca_m
                ese_obt = _to_float_or_none(f_row.get("ese_total"))
                ese_max = _to_float_or_none(f_row.get("ese_max"))
                course_total = _to_float_or_none(f_row.get("course_total"))
                grand_max = _to_float_or_none(f_row.get("grand_max"))
                grade_lbl = f_row.get("grade") or "Pending"
                cca_st = getattr(fr, "cca_status", "DRAFT") or "DRAFT"
                if internal_obt is not None:
                    status_badge = (
                        "Finalized" if cca_st == "LOCKED"
                        else ("Submitted" if cca_st == "SUBMITTED" else "Recorded")
                    )

            if sub and (ass_marks or ass_list):
                bd = compute_subject_internal_breakdown(
                    subject=sub,
                    student_marks=ass_marks,
                    subject_assessments=ass_list,
                    semester_number=sem_num,
                )
                if bd.get("assignment_obtained") is not None or (bd.get("assignment_max") or 0) > 0:
                    components.append({
                        "label": "Assignment",
                        "obtained": bd.get("assignment_obtained"),
                        "max": bd.get("assignment_max") or 0,
                    })
                    if fa_obt is None and bd.get("assignment_obtained") is not None:
                        fa_obt = _to_float_or_none(bd.get("assignment_obtained"))
                        fa_max = _to_float_or_none(bd.get("assignment_max"))
                if bd.get("model_exam_obtained") is not None or (bd.get("model_exam_max") or 0) > 0:
                    components.append({
                        "label": "Model Exam",
                        "obtained": bd.get("model_exam_obtained"),
                        "max": bd.get("model_exam_max") or 0,
                    })
                    if sa_obt is None and bd.get("model_exam_obtained") is not None:
                        sa_obt = _to_float_or_none(bd.get("model_exam_obtained"))
                        sa_max = _to_float_or_none(bd.get("model_exam_max"))
                if internal_obt is None and bd.get("internal_total") is not None:
                    internal_obt = _to_float_or_none(bd.get("internal_total"))
                    internal_max = _to_float_or_none(bd.get("internal_max")) or internal_max
                    status_badge = "Entered"
                    if grade_lbl == "Pending" and bd.get("grade"):
                        grade_lbl = bd.get("grade")

            if internal_obt is None and reg and getattr(reg, "internal_marks", None) is not None:
                internal_obt = _to_float_or_none(reg.internal_marks)
                internal_max = internal_max or float(credits * 6 if credits in (3, 4) else 25)
                status_badge = "Recorded"

            if hist_item:
                if fa_obt is None and hist_item.get("fa_marks") is not None:
                    fa_obt = _to_float_or_none(hist_item.get("fa_marks"))
                    fa_max = _to_float_or_none(hist_item.get("fa_max"))
                if sa_obt is None and hist_item.get("sa_marks") is not None:
                    sa_obt = _to_float_or_none(hist_item.get("sa_marks"))
                    sa_max = _to_float_or_none(hist_item.get("sa_max"))
                if internal_obt is None and hist_item.get("internal_marks") is not None:
                    internal_obt = _to_float_or_none(hist_item.get("internal_marks"))
                    internal_max = _to_float_or_none(hist_item.get("internal_max")) or 25.0
                if ese_obt is None and hist_item.get("ese_marks") is not None:
                    ese_obt = _to_float_or_none(hist_item.get("ese_marks"))
                    ese_max = _to_float_or_none(hist_item.get("ese_max")) or 75.0
                if course_total is None and hist_item.get("total") is not None:
                    course_total = _to_float_or_none(hist_item.get("total"))
                    grand_max = _to_float_or_none(hist_item.get("max_total")) or 100.0
                if hist_item.get("grade"):
                    grade_lbl = hist_item.get("grade")
                if internal_obt is not None and status_badge == "Pending":
                    status_badge = "Published"

            if course_total is None and internal_obt is not None and ese_obt is not None:
                course_total = round(internal_obt + ese_obt, 2)
                if internal_max and ese_max:
                    grand_max = round(internal_max + ese_max, 2)

            if course_total is not None and grand_max and grand_max > 0:
                res_pct = (course_total / grand_max) * 100.0
                result_status = "FAIL" if (str(grade_lbl).upper() in ("F", "AB", "FAIL") or res_pct < 40.0) else "PASS"
            elif hist_item and hist_item.get("result"):
                result_status = str(hist_item.get("result")).upper()
            elif hm and hm.result_status and status_badge == "Published":
                result_status = str(hm.result_status).upper()
            elif internal_obt is not None:
                result_status = "Ongoing"
            else:
                result_status = "Pending"

            int_pct = (
                round((internal_obt / internal_max) * 100, 1)
                if (internal_obt is not None and internal_max and internal_max > 0)
                else None
            )

            if internal_obt is not None:
                sem_marked += 1
                sem_int_obt += internal_obt
                if internal_max:
                    sem_int_max += internal_max

            subject_boxes.append({
                "subject_id": sub.id if sub else None,
                "subject_code": sub_code,
                "subject_name": sub_name,
                "paper_type": paper_type,
                "credits": credits,
                "fa_obtained": fa_obt,
                "fa_max": fa_max,
                "sa_obtained": sa_obt,
                "sa_max": sa_max,
                "internal_obtained": internal_obt,
                "internal_max": internal_max,
                "internal_pct": int_pct,
                "ese_obtained": ese_obt,
                "ese_max": ese_max,
                "course_total": course_total,
                "grand_max": grand_max,
                "grade": grade_lbl,
                "result_status": result_status,
                "status_badge": status_badge,
                "components": components,
            })

        total_subjects_all += len(subject_boxes)
        total_marked_all += sem_marked
        grand_internal_obt += sem_int_obt
        grand_internal_max += sem_int_max

        sem_internal_pct = (
            round((sem_int_obt / sem_int_max) * 100, 1)
            if (sem_marked > 0 and sem_int_max > 0)
            else None
        )

        yr_num = (sem_num - 1) // 2 + 1
        semesters_boxes.append({
            "semester": sem_num,
            "year_number": yr_num,
            "label": f"Semester {sem_num}",
            "year_label": f"Year {yr_num}",
            "is_current": is_current,
            "status": "Ongoing" if is_current else ("Completed" if hm else "Reached"),
            "subject_count": len(subject_boxes),
            "marked_count": sem_marked,
            "internal_obtained_total": round(sem_int_obt, 2) if sem_marked > 0 else None,
            "internal_max_total": round(sem_int_max, 2) if sem_int_max > 0 else None,
            "internal_pct": sem_internal_pct,
            "attendance_pct": att_pct,
            "attendance_present": att_present,
            "attendance_total": att_total,
            "sgpa": float(hm.sgpa) if (hm and hm.sgpa is not None) else None,
            "result_status": hm.result_status if hm else ("ONGOING" if is_current else "RECORDED"),
            "subjects": subject_boxes,
        })

    fines = StudentFine.objects.filter(enrollment__student=student)
    open_fines = fines.filter(status=StudentFine.PaymentStatus.UNPAID)
    outstanding_fine = sum(float(f.amount) for f in open_fines)

    valid_sgpas = [float(hm.sgpa) for hm in ctx["hist_marks"] if hm.sgpa is not None]
    if not valid_sgpas and ctx["fyugp_qs"]:
        for s_n in reached_semesters:
            s_rows = [
                compute_subject_result_row(
                    fr.assignment.subject,
                    getattr(fr.assignment, "fyugp_mark_config", None),
                    fr,
                    semester_number=s_n,
                )
                for (_, sem_k), fr in [(k, v) for k, v in fyugp_by_sem_subj.items() if k[0] == s_n]
            ]
            if s_rows:
                sm_calc = compute_semester_summary(s_rows)
                if sm_calc.get("sgpa_value") is not None:
                    valid_sgpas.append(float(sm_calc["sgpa_value"]))
    cumulative_cgpa = round(sum(valid_sgpas) / len(valid_sgpas), 2) if valid_sgpas else None

    overall_internal_pct = (
        round((grand_internal_obt / grand_internal_max) * 100, 1)
        if (total_marked_all > 0 and grand_internal_max > 0)
        else None
    )

    primary_link = (
        ParentStudentLink.objects.filter(student=student)
        .select_related("parent__user")
        .order_by("-is_primary_contact", "id")
        .first()
    )
    p_user = primary_link.parent.user if (primary_link and primary_link.parent and primary_link.parent.user) else None
    guardian_name = (
        (p_user.get_full_name() or p_user.username)
        if p_user
        else (student.father_name or student.mother_name or "")
    )
    guardian_rel = (
        primary_link.get_relationship_type_display()
        if primary_link
        else (student.guardian_relationship or "")
    )
    guardian_phone = (
        (getattr(p_user, "phone_number", "") if p_user else "")
        or student.guardian_phone
        or student.emergency_contact
        or ""
    )
    guardian_email = (p_user.email if p_user else "") or student.guardian_email or ""

    return {
        "student": {
            "id": str(student.id),
            "full_name": (user.get_full_name() or user.username) if user else student.admission_number,
            "admission_number": student.admission_number or "",
            "register_number": student.register_number or "",
            "university_reg_no": student.register_number or "",
            "roll_number": primary_enr.roll_number if primary_enr else "",
            "photo_url": student.photo or None,
            "department_id": dept_obj.id if dept_obj else None,
            "department_name": dept_obj.name if dept_obj else "",
            "department_code": dept_obj.code if dept_obj else "",
            "academic_level": student_level,
            "course_name": primary_ac.course.name if (primary_ac and primary_ac.course) else (student.course.name if student.course else ""),
            "course_code": primary_ac.course.code if (primary_ac and primary_ac.course) else (student.course.code if student.course else ""),
            "batch_name": primary_ac.academic_year.name if (primary_ac and primary_ac.academic_year) else "",
            "current_semester": current_sem,
            "class_teacher_name": class_teacher_name,
            "email": user.email if user else "",
            "phone": getattr(user, "phone_number", "") or "",
            "date_of_birth": student.date_of_birth.strftime("%d %b %Y") if student.date_of_birth else "",
            "gender": student.gender or "",
            "blood_group": student.blood_group or "",
            "address": student.address or "",
            "emergency_contact": student.emergency_contact or "",
            "father_name": student.father_name or "",
            "mother_name": student.mother_name or "",
            "guardian_name": guardian_name,
            "guardian_relationship": guardian_rel,
            "guardian_phone": guardian_phone,
            "guardian_email": guardian_email,
            "overall_cgpa": cumulative_cgpa,
        },
        "academic_level": student_level,
        "generated_date": timezone.now().strftime("%d %B %Y"),
        "reached_semesters": reached_semesters,
        "semesters_boxes": semesters_boxes,
        "summary": {
            "reached_semesters_count": len(reached_semesters),
            "total_subjects": total_subjects_all,
            "marked_subjects": total_marked_all,
            "internal_obtained_total": round(grand_internal_obt, 2) if total_marked_all > 0 else None,
            "internal_max_total": round(grand_internal_max, 2) if grand_internal_max > 0 else None,
            "overall_internal_pct": overall_internal_pct,
            "cumulative_cgpa": cumulative_cgpa,
            "open_fines_count": open_fines.count(),
            "outstanding_fine": outstanding_fine,
        },
        "read_only": True,
    }


def _authorize_progress_report_access(user, target_student):
    """Enforces strict RBAC for viewing a student's square-box Progress Report."""
    role = getattr(user, "role", "")

    if role == CustomUser.Role.STUDENT:
        own = getattr(user, "student_profile", None)
        if not own or own.id != target_student.id:
            raise PermissionDenied("Students are only permitted to view their own progress report.")
        return

    if role == CustomUser.Role.PARENT:
        linked = ParentStudentLink.objects.filter(parent__user=user, student=target_student).exists()
        if not linked:
            raise PermissionDenied("Parents can only view progress reports for linked students.")
        return

    if role in (CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN) or user.is_staff or user.is_superuser:
        return

    if role == CustomUser.Role.HOD:
        dept = resolve_safe_hod_department(user) or get_active_hod_department(user, raise_exception=False)
        managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or ({dept.id} if dept else set())
        belongs = (
            (target_student.department_id in managed_ids)
            or target_student.enrollments.filter(academic_class__course__department_id__in=managed_ids).exists()
        )
        if not belongs:
            raise PermissionDenied("This student does not belong to your department.")
        return

    if role == CustomUser.Role.TEACHER:
        profile = getattr(user, "teacher_profile", None)
        ct_class_ids = set(
            ClassTeacherAssignment.objects.filter(faculty=user).values_list("academic_class_id", flat=True)
        )
        if profile:
            ct_class_ids |= set(
                AcademicClass.objects.filter(class_teacher=profile).values_list("id", flat=True)
            )
        # Allow any batch-level AcademicClass in the same (course, academic_year)
        if ct_class_ids:
            ct_pairs = set(
                AcademicClass.objects.filter(id__in=ct_class_ids).values_list("course_id", "academic_year_id")
            )
            batch_q = Q()
            for cid, ay_id in ct_pairs:
                batch_q |= Q(academic_class__course_id=cid, academic_class__academic_year_id=ay_id)
            if batch_q and StudentAcademicEnrollment.objects.filter(student=target_student).filter(batch_q).exists():
                return
        raise PermissionDenied("Only the assigned Class Teacher can view full progress reports for this class.")

    raise PermissionDenied("Unauthorized role.")


class StudentProgressReportView(APIView):
    """
    GET /api/v1/students/progress-report/?student_id=...
    Unified role-scoped Progress Report endpoint returning timetable-style square boxes
    for reached semesters only.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        req_student_id = request.query_params.get("student_id") or request.query_params.get("enrollment_id")
        raw_lvl = request.query_params.get("academic_level") or request.query_params.get("level")
        level_param = normalize_academic_level_param(raw_lvl, allow_all=True) if raw_lvl else "ALL"
        if level_param == "__INVALID__":
            return Response(
                {"detail": "academic_level must be 'UG', 'PG', or 'ALL'."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        req_class_id = request.query_params.get("academic_class_id") or request.query_params.get("class_id")
        if req_class_id and not str(req_class_id).isdigit():
            return Response(
                {"detail": "academic_class_id must be a valid integer ID."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if user.role == CustomUser.Role.STUDENT:
            own_student = getattr(user, "student_profile", None)
            if not own_student:
                own_student = StudentMaster.objects.filter(user=user).select_related("department", "course").first()
            if not own_student:
                raise NotFound("Student profile not found.")
            if req_student_id:
                queried = _find_student_by_identifier(req_student_id)
                if not queried or queried.id != own_student.id:
                    raise PermissionDenied("Students are only permitted to view their own progress report.")
            target_student = own_student
        elif user.role == CustomUser.Role.PARENT:
            links_qs = ParentStudentLink.objects.filter(parent__user=user).select_related("student").order_by("-is_primary_contact", "id")
            if req_student_id:
                queried = _find_student_by_identifier(req_student_id)
                if not queried or not links_qs.filter(student=queried).exists():
                    raise PermissionDenied("Parents can only view progress reports for linked students.")
                target_student = queried
            else:
                first_link = links_qs.first()
                if not first_link:
                    raise PermissionDenied("No linked student found for this parent account.")
                target_student = first_link.student
        else:
            if not req_student_id:
                raise ValidationError({"detail": "student_id query parameter is required."})
            target_student = _find_student_by_identifier(req_student_id)
            if not target_student:
                raise NotFound("Student record not found.")

        _authorize_progress_report_access(user, target_student)

        student_level = _resolve_student_academic_level(target_student)
        if level_param in ("UG", "PG") and student_level != level_param:
            raise ValidationError({
                "detail": f"Selected student belongs to {student_level}, not {level_param}."
            })

        if req_class_id:
            req_ac = AcademicClass.objects.select_related("course__department").filter(id=int(req_class_id)).first()
            if not req_ac:
                raise NotFound("Requested academic class not found.")
            req_ac_dept = req_ac.course.department if req_ac.course else None
            req_ac_lvl = (
                "PG"
                if (
                    getattr(req_ac, "academic_level", None) == "PG"
                    or (req_ac_dept and resolve_department_academic_level(req_ac_dept) == "PG")
                )
                else "UG"
            )
            if level_param in ("UG", "PG") and req_ac_lvl != level_param:
                raise ValidationError({
                    "detail": f"Academic class {req_class_id} belongs to {req_ac_lvl}, not {level_param}."
                })
            if not StudentAcademicEnrollment.objects.filter(
                student=target_student,
                academic_class_id=req_ac.id,
            ).exists():
                raise PermissionDenied("Selected student does not belong to the specified academic class.")

        payload = build_student_square_progress_report(target_student)
        return Response(payload, status=status.HTTP_200_OK)


class StudentProgressReportCohortsView(APIView):
    """
    GET /api/v1/students/progress-report/cohorts/
    Optional query params: department_id, academic_class_id
    Returns strict RBAC-scoped departments (Principal), batches, and students list
    for the Progress Report drilldown across Principal, HOD, and Class Teacher portals.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        role = getattr(user, "role", "")

        if role not in (CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN, CustomUser.Role.HOD, CustomUser.Role.TEACHER) and not user.is_staff:
            raise PermissionDenied("Only authorized academic staff can inspect student cohorts.")

        req_dept_id = (
            request.query_params.get("department_id")
            or request.headers.get("X-Department-Id")
        )
        raw_lvl = request.query_params.get("academic_level") or request.query_params.get("level")
        level_param = normalize_academic_level_param(raw_lvl, allow_all=True) if raw_lvl else "ALL"
        if level_param == "__INVALID__":
            return Response(
                {"detail": "academic_level must be 'UG', 'PG', or 'ALL'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        req_class_id = request.query_params.get("academic_class_id") or request.query_params.get("class_id")
        if req_class_id and not str(req_class_id).isdigit():
            return Response(
                {"detail": "academic_class_id must be a valid integer ID."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        req_ay = str(request.query_params.get("academic_year") or "").strip()
        req_sem = str(request.query_params.get("semester") or "").strip()
        sort_by = str(request.query_params.get("sort_by") or "roll").strip().lower()

        departments_out = []
        classes_qs = AcademicClass.objects.none()
        selected_dept_id = None

        if role in (CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN) or user.is_staff:
            depts = []
            for d in Department.objects.filter(is_active=True).order_by("name"):
                if is_excluded_ug_hindi_department(d):
                    continue
                d_lvl = resolve_department_academic_level(d)
                if level_param in ("UG", "PG") and d_lvl != level_param:
                    continue
                depts.append((d, d_lvl))

            departments_out = [
                {
                    "id": d.id,
                    "name": d.name,
                    "code": d.code,
                    "academic_level": d_lvl,
                    "is_language_department": bool(classify_language_department(d).get("is_language_department")),
                }
                for d, d_lvl in depts
            ]
            if req_dept_id:
                if not str(req_dept_id).isdigit():
                    return Response(
                        {"detail": "department_id must be a valid integer ID."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                req_dept_obj = Department.objects.filter(id=int(req_dept_id), is_active=True).first()
                if not req_dept_obj:
                    return Response(
                        {"detail": "Requested department not found."},
                        status=status.HTTP_404_NOT_FOUND,
                    )
                req_dept_lvl = resolve_department_academic_level(req_dept_obj)
                if level_param in ("UG", "PG") and req_dept_lvl != level_param:
                    return Response(
                        {
                            "detail": (
                                f"Department '{req_dept_obj.name}' belongs to {req_dept_lvl}, "
                                f"not {level_param}."
                            )
                        },
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                selected_dept_id = req_dept_obj.id
            elif departments_out:
                selected_dept_id = departments_out[0]["id"]

            if selected_dept_id:
                classes_qs = AcademicClass.objects.filter(
                    course__department_id=selected_dept_id,
                    is_active=True,
                    academic_year__is_archived=False,
                )

        elif role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user) or get_active_hod_department(user, raise_exception=False)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or ({dept.id} if dept else set())
            if not managed_ids:
                raise PermissionDenied("HOD department could not be resolved.")
            selected_dept_id = dept.id if dept else next(iter(managed_ids))
            classes_qs = AcademicClass.objects.filter(
                course__department_id__in=managed_ids,
                is_active=True,
                academic_year__is_archived=False,
            )

        elif role == CustomUser.Role.TEACHER:
            profile = getattr(user, "teacher_profile", None)
            primary_ct = resolve_active_class_for_class_teacher(user, profile)
            ct_ids = set(
                ClassTeacherAssignment.objects.filter(faculty=user).values_list("academic_class_id", flat=True)
            )
            if profile:
                ct_ids |= set(AcademicClass.objects.filter(class_teacher=profile).values_list("id", flat=True))
            if primary_ct:
                ct_ids.add(primary_ct.id)

            ct_pairs = set(
                AcademicClass.objects.filter(id__in=ct_ids).values_list("course_id", "academic_year_id")
            )
            if not ct_pairs:
                return Response({
                    "departments": [],
                    "selected_department_id": None,
                    "batches": [],
                    "selected_class_id": None,
                    "students": [],
                    "read_only": True,
                }, status=status.HTTP_200_OK)

            pair_q = Q()
            for cid, ay_id in ct_pairs:
                pair_q |= Q(course_id=cid, academic_year_id=ay_id)
            classes_qs = AcademicClass.objects.filter(
                pair_q,
                is_active=True,
                academic_year__is_archived=False,
            )

        classes = list(
            classes_qs.select_related("course__department", "academic_year", "class_teacher__user").order_by(
                "course__code", "-academic_year__start_date", "-year_number"
            )
        )

        role_filter = (
            "CLASS_TEACHER"
            if role == CustomUser.Role.TEACHER
            else ("HOD" if role == CustomUser.Role.HOD else ("PRINCIPAL" if role == CustomUser.Role.PRINCIPAL else None))
        )
        batches_out = []
        valid_class_ids = set()
        ay_options_set = set()
        sem_options_set = set()

        class_ids = [ac.id for ac in classes]
        enr_counts_map = (
            dict(
                StudentAcademicEnrollment.objects.filter(
                    academic_class_id__in=class_ids,
                    status__in=["ENROLLED", "ACTIVE"],
                )
                .values("academic_class_id")
                .annotate(cnt=Count("id"))
                .values_list("academic_class_id", "cnt")
            )
            if class_ids
            else {}
        )
        ct_assign_map = {}
        if class_ids:
            for cta in ClassTeacherAssignment.objects.filter(academic_class_id__in=class_ids).select_related("faculty"):
                ct_assign_map.setdefault(cta.academic_class_id, cta.faculty)

        role_allowed_class_ids = {ac.id for ac in classes}
        if req_class_id:
            explicit_ac = (
                AcademicClass.objects.select_related("course__department")
                .filter(id=int(req_class_id), is_active=True)
                .first()
            )
            if not explicit_ac:
                return Response(
                    {"detail": "Requested academic class not found."},
                    status=status.HTTP_404_NOT_FOUND,
                )
            exp_dept = explicit_ac.course.department if explicit_ac.course else None
            exp_lvl = (
                "PG"
                if (
                    getattr(explicit_ac, "academic_level", None) == "PG"
                    or (exp_dept and resolve_department_academic_level(exp_dept) == "PG")
                )
                else "UG"
            )
            if level_param in ("UG", "PG") and exp_lvl != level_param:
                return Response(
                    {
                        "detail": (
                            f"Requested academic class belongs to {exp_lvl}, "
                            f"not {level_param}."
                        )
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if explicit_ac.id not in role_allowed_class_ids:
                return Response(
                    {"detail": "Requested academic class does not belong to the selected scope."},
                    status=status.HTTP_403_FORBIDDEN if role in (CustomUser.Role.HOD, CustomUser.Role.TEACHER) else status.HTTP_400_BAD_REQUEST,
                )

        class_level_map = {}
        for ac in classes:
            ac_dept = ac.course.department if ac.course else None
            ac_lvl = (
                "PG"
                if (
                    getattr(ac, "academic_level", None) == "PG"
                    or (ac_dept and resolve_department_academic_level(ac_dept) == "PG")
                )
                else "UG"
            )
            if level_param in ("UG", "PG") and ac_lvl != level_param:
                continue
            if ac_lvl == "PG" and ac.year_number and int(ac.year_number) > 2:
                continue

            enabled_sems = get_admin_enabled_semesters_for_class(ac, role_key=role_filter)
            if not enabled_sems and role_filter:
                enabled_sems = get_admin_enabled_semesters_for_class(ac)
            if ac_lvl == "PG":
                enabled_sems = [int(s) for s in (enabled_sems or []) if 1 <= int(s) <= 4]
            if not enabled_sems:
                continue

            class_level_map[ac.id] = ac_lvl
            ay_name = ac.academic_year.name if ac.academic_year else ""
            if ay_name:
                ay_options_set.add(ay_name)
            for s in enabled_sems:
                sem_options_set.add(int(s))

            if req_ay and ay_name != req_ay:
                continue
            if req_sem and req_sem.isdigit() and int(req_sem) not in [int(s) for s in enabled_sems]:
                continue

            enr_count = enr_counts_map.get(ac.id, 0)

            ct_user = ac.class_teacher.user if (ac.class_teacher and ac.class_teacher.user) else None
            if not ct_user:
                ct_user = ct_assign_map.get(ac.id)

            active_sem = (
                int(ac.active_semester)
                if (ac.active_semester and int(ac.active_semester) in enabled_sems)
                else max(enabled_sems)
            )
            valid_class_ids.add(ac.id)
            batches_out.append({
                "academic_class_id": ac.id,
                "class_id": ac.id,
                "batch_label": f"{ac.course.code} · {ay_name} · Year {ac.year_number}",
                "course_code": ac.course.code,
                "course_name": ac.course.name,
                "academic_year": ay_name,
                "academic_level": ac_lvl,
                "year_number": ac.year_number,
                "year_label": f"Year {ac.year_number}",
                "active_semester": active_sem,
                "enabled_semesters": enabled_sems,
                "class_teacher_name": (ct_user.get_full_name() or ct_user.username) if ct_user else "Not Assigned",
                "students_count": enr_count,
            })

        selected_class_id = None
        if req_class_id:
            selected_class_id = int(req_class_id) if int(req_class_id) in valid_class_ids else None
        elif batches_out:
            # Prefer a populated batch by default when no explicit academic_class_id was requested
            populated_batch = next((b for b in batches_out if b["students_count"] > 0), batches_out[0])
            selected_class_id = populated_batch["academic_class_id"]

        students_out = []
        if selected_class_id:
            enrs = list(
                StudentAcademicEnrollment.objects.filter(
                    academic_class_id=selected_class_id,
                    status__in=["ENROLLED", "ACTIVE"],
                )
                .select_related("student__user", "student__department", "academic_class__course")
                .order_by("roll_number", "student__admission_number")
            )
            enr_ids = [e.id for e in enrs]
            att_stats_map = {}
            if enr_ids:
                for row in (
                    AttendanceRecord.objects.filter(enrollment_id__in=enr_ids)
                    .values("enrollment_id")
                    .annotate(
                        att_tot=Count("id"),
                        att_pres=Count("id", filter=Q(status__in=["PRESENT", "LATE", "EXCUSED"])),
                    )
                ):
                    att_stats_map[row["enrollment_id"]] = (row["att_tot"], row["att_pres"])

            seen_stu = set()
            for enr in enrs:
                st = enr.student
                if not st or st.id in seen_stu:
                    continue
                seen_stu.add(st.id)
                s_user = st.user
                att_tot, att_pres = att_stats_map.get(enr.id, (0, 0))
                att_pct = round((att_pres / att_tot) * 100, 1) if att_tot > 0 else None

                students_out.append({
                    "student_id": str(st.id),
                    "enrollment_id": enr.id,
                    "full_name": (s_user.get_full_name() or s_user.username) if s_user else st.admission_number,
                    "roll_number": enr.roll_number or "",
                    "admission_number": st.admission_number or "",
                    "register_number": st.register_number or "",
                    "email": s_user.email if s_user else "",
                    "department_name": st.department.name if st.department else "",
                    "academic_level": class_level_map.get(selected_class_id, "UG"),
                    "attendance_percentage": att_pct,
                })

            if sort_by == "name":
                students_out.sort(key=lambda s: s["full_name"].lower())
            elif sort_by == "admission":
                students_out.sort(key=lambda s: s["admission_number"].lower())
            elif sort_by == "attendance_desc":
                students_out.sort(key=lambda s: (s["attendance_percentage"] is None, -(s["attendance_percentage"] or 0)))
            elif sort_by == "attendance_asc":
                students_out.sort(key=lambda s: (s["attendance_percentage"] is None, s["attendance_percentage"] or 0))
            else:
                students_out.sort(key=lambda s: (str(s["roll_number"]).zfill(8), s["full_name"].lower()))

        return Response({
            "academic_level": level_param,
            "departments": departments_out,
            "selected_department_id": selected_dept_id,
            "available_academic_years": sorted(ay_options_set, reverse=True),
            "available_semesters": sorted(sem_options_set),
            "batches": batches_out,
            "selected_class_id": selected_class_id,
            "students": students_out,
            "read_only": True,
        }, status=status.HTTP_200_OK)
