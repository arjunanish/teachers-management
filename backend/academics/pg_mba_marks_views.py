"""
PG MBA 4-Semester Mark Scheme, MOOC Dependency Lock, and Role-Scoped Marks Sheet APIs (/api/pg/mba/*).
Strictly isolated to active PG MBA departments; does not alter UG, MCA, MSW, MCom, or legacy endpoints.
"""
from decimal import Decimal, InvalidOperation
import uuid

from django.db import transaction
from django.db.models import Count, Q
from rest_framework import status
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import CustomUser
from attendance.models import AttendanceRecord
from common.utils import get_active_hod_department, resolve_principal_scoped_department
from faculty.models import ClassTeacherAssignment, TeacherAssignment, TeacherProfile
from faculty.views.utils import resolve_safe_hod_department
from students.models import ParentStudentLink, StudentAcademicEnrollment, StudentMaster

from .models import (
    AcademicClass,
    AcademicLevel,
    AcademicYear,
    CourseBasketItem,
    Department,
    MbaSchemeConfig,
    MbaStudentEnrollment,
    MbaStudentMarkRecord,
    Subject,
    is_mba_pg_department,
)
from .pg_mba_views import (
    _parse_pg_semester,
    _resolve_batch_pg,
    _resolve_hod_mba_dept,
    _resolve_mba_dept_for_management,
)


SCHEME_SEMESTER_META = {
    1: {
        "title": "Semester 1 — Common Papers",
        "subtitle": "7 Core Papers × 100 (CA 25 + ESE 75)",
        "expected_numeric_max": 700,
        "expected_paper_summary": "700 Marks",
    },
    2: {
        "title": "Semester 2 — Common Papers + MOOC 1",
        "subtitle": "8 Common Papers × 100 (CA 25 + ESE 75) + MOOC 1 (Pass Only)",
        "expected_numeric_max": 800,
        "expected_paper_summary": "800 Marks + MOOC 1",
    },
    3: {
        "title": "Semester 3 — Core + Electives + Internship + MOOC 2",
        "subtitle": "3 Core + 5 Electives (Major/Minor) + Internship (100) + MOOC 2 (Pass Only)",
        "expected_numeric_max": 900,
        "expected_paper_summary": "3 Core + 5 Electives + Internship + MOOC 2",
    },
    4: {
        "title": "Semester 4 — Electives + Project & Viva",
        "subtitle": "3 Electives + Project & Viva (MOOC 1 & 2 Clearance Required)",
        "expected_numeric_max": 400,
        "expected_paper_summary": "3 Electives + Project/Viva (MOOC Lock)",
    },
}


def _to_decimal_or_none(value, field_label="value"):
    if value is None or value == "" or isinstance(value, bool):
        return None
    try:
        dec = Decimal(str(value).strip())
    except (InvalidOperation, ValueError, TypeError):
        raise ValidationError({field_label: f"{field_label} must be a valid decimal number."})
    return dec


def _format_num(val):
    if val is None:
        return None
    d = Decimal(val)
    return int(d) if d == d.to_integral_value() else float(d)


def _find_mba_student_by_identifier(identifier):
    """Resolves a StudentMaster strictly by UUID, user_id, admission_number, or roll/register number."""
    if not identifier:
        return None
    ident = str(identifier).strip()
    is_uuid = False
    try:
        uuid.UUID(ident)
        is_uuid = True
    except ValueError:
        is_uuid = False

    if is_uuid:
        st = (
            StudentMaster.objects.select_related("user", "department", "course")
            .filter(Q(id=ident) | Q(user_id=ident))
            .first()
        )
        if st:
            return st

    lookup = Q(admission_number__iexact=ident) | Q(register_number__iexact=ident)
    if ident.isdigit():
        lookup |= Q(enrollments__id=int(ident))
    st = (
        StudentMaster.objects.select_related("user", "department", "course")
        .filter(lookup)
        .distinct()
        .first()
    )
    if st:
        return st

    enr = (
        StudentAcademicEnrollment.objects.select_related(
            "student__user", "student__department", "student__course"
        )
        .filter(roll_number__iexact=ident)
        .first()
    )
    return enr.student if enr else None


def _get_student_latest_batch_and_class(student):
    enr = (
        StudentAcademicEnrollment.objects.filter(
            student=student,
            status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
        )
        .select_related("academic_class__academic_year", "academic_class__course__department")
        .order_by("-academic_class__year_number", "-created_at", "-id")
        .first()
    )
    if not enr:
        enr = (
            StudentAcademicEnrollment.objects.filter(student=student)
            .select_related("academic_class__academic_year", "academic_class__course__department")
            .order_by("-academic_class__year_number", "-created_at", "-id")
            .first()
        )
    ac = enr.academic_class if enr else None
    ay = ac.academic_year if ac else None
    return enr, ac, ay


def _resolve_mba_scheme_subjects_for_semester(dept, batch_ay, sem_num, student=None, mba_enrollment=None):
    """
    Collects real PostgreSQL subjects configured for an MBA semester.
    Returns ordered list of (Subject, paper_category) tuples with zero synthetic data.
    """
    ordered = {}

    def _add(sub, category):
        if not sub or not sub.is_active:
            return
        if sub.id not in ordered:
            ordered[sub.id] = (sub, category)

    scheme = None
    if dept and batch_ay:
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
                else "PROJECT_VIVA"
                if ev == Subject.EvaluationType.PROJECT_VIVA
                else ("CORE" if sem_num >= 3 else "COMMON")
            )
            _add(s, cat)

        if not scheme.is_common_flow:
            active_tracks = [t for t in scheme.tracks.all() if t.is_active]
            if mba_enrollment and mba_enrollment.major_track_id:
                maj_t = next((t for t in active_tracks if t.id == mba_enrollment.major_track_id), None)
                if maj_t:
                    for s in maj_t.major_pool_subjects.all().order_by("code"):
                        _add(s, "MAJOR")
                    for s in mba_enrollment.selected_minor_subjects.all().order_by("code"):
                        _add(s, "MINOR")
                    for s in maj_t.internship_pool_subjects.all().order_by("code"):
                        _add(s, "INTERNSHIP")
            elif student is None:
                for t in active_tracks:
                    for s in t.major_pool_subjects.all().order_by("code"):
                        _add(s, "MAJOR")
                    for s in t.minor_pool_subjects.all().order_by("code"):
                        _add(s, "MINOR")
                    for s in t.internship_pool_subjects.all().order_by("code"):
                        _add(s, "INTERNSHIP")

    # Supplement from CourseBasketItem & TeacherAssignments for the same MBA dept + batch + semester
    if dept:
        cbi_qs = CourseBasketItem.objects.filter(
            course_basket__academic_class__course__department=dept,
            course_basket__semester_number=sem_num,
            course_basket__is_active=True,
            is_active=True,
            subject__is_active=True,
        ).select_related("subject")
        if batch_ay:
            cbi_qs = cbi_qs.filter(course_basket__academic_class__academic_year=batch_ay)

        # Avoid leaking non-selected track electives into student's sheet when an MBA scheme exists for Sem >= 3
        has_track_scheme = bool(scheme and not scheme.is_common_flow and mba_enrollment and mba_enrollment.major_track_id)
        if not has_track_scheme:
            for cbi in cbi_qs.order_by("subject__code"):
                s = cbi.subject
                ev = getattr(s, "evaluation_type", Subject.EvaluationType.STANDARD_100)
                cat = (
                    "MOOC"
                    if ev == Subject.EvaluationType.MOOC_PASS_ONLY
                    else "INTERNSHIP"
                    if ev == Subject.EvaluationType.INTERNSHIP_100
                    else "PROJECT_VIVA"
                    if ev == Subject.EvaluationType.PROJECT_VIVA
                    else (cbi.paper_type or "CORE")
                )
                _add(s, cat)
        else:
            # Always include MOOC / Internship / Project & Viva papers from CourseBasket if present
            for cbi in cbi_qs.filter(
                subject__evaluation_type__in=[
                    Subject.EvaluationType.MOOC_PASS_ONLY,
                    Subject.EvaluationType.INTERNSHIP_100,
                    Subject.EvaluationType.PROJECT_VIVA,
                ]
            ).order_by("subject__code"):
                ev = cbi.subject.evaluation_type
                cat = (
                    "MOOC"
                    if ev == Subject.EvaluationType.MOOC_PASS_ONLY
                    else "INTERNSHIP"
                    if ev == Subject.EvaluationType.INTERNSHIP_100
                    else "PROJECT_VIVA"
                )
                _add(cbi.subject, cat)

    # Also ensure any existing mark records for this student & semester appear
    if student is not None:
        mark_subs = (
            MbaStudentMarkRecord.objects.filter(student=student, semester=sem_num)
            .select_related("subject")
            .order_by("subject__code")
        )
        for mr in mark_subs:
            ev = mr.evaluation_type or getattr(mr.subject, "evaluation_type", Subject.EvaluationType.STANDARD_100)
            cat = (
                "MOOC"
                if ev == Subject.EvaluationType.MOOC_PASS_ONLY
                else "INTERNSHIP"
                if ev == Subject.EvaluationType.INTERNSHIP_100
                else "PROJECT_VIVA"
                if ev == Subject.EvaluationType.PROJECT_VIVA
                else "CORE"
            )
            _add(mr.subject, cat)

    return list(ordered.values())


def evaluate_mba_mooc_clearance(student, batch_ay=None):
    """
    Evaluates Kerala PG MBA MOOC prerequisite clearance for a student:
      - MOOC 1 (Semester 2) and MOOC 2 (Semester 3) must both be PASSED.
      - Checks configured MOOC_PASS_ONLY subjects in the student's batch schemes/baskets
        as well as saved MbaStudentMarkRecord rows.
      - Returns mooc1_status, mooc2_status, mooc_cleared, mooc_locked, project_passed, can_clear, warning.
    """
    dept = getattr(student, "department", None)
    if batch_ay is None:
        _, _, batch_ay = _get_student_latest_batch_and_class(student)

    mooc_records = list(
        MbaStudentMarkRecord.objects.filter(
            student=student,
            evaluation_type=Subject.EvaluationType.MOOC_PASS_ONLY,
        ).select_related("subject")
    )
    record_by_sem_subj = {(mr.semester, mr.subject_id): mr for mr in mooc_records}

    # Discover configured MOOC subjects across Sem 1..4 for this student's department + batch
    sem_mooc_subjects = {1: {}, 2: {}, 3: {}, 4: {}}
    if dept:
        schemes_qs = MbaSchemeConfig.objects.filter(department=dept, is_active=True)
        if batch_ay:
            schemes_qs = schemes_qs.filter(academic_year=batch_ay)
        for sch in schemes_qs.prefetch_related(
            "core_subjects",
            "tracks__major_pool_subjects",
            "tracks__minor_pool_subjects",
            "tracks__internship_pool_subjects",
        ):
            target_bucket = sem_mooc_subjects.setdefault(sch.semester, {})
            for s in sch.core_subjects.all():
                if s.is_active and s.evaluation_type == Subject.EvaluationType.MOOC_PASS_ONLY:
                    target_bucket[s.id] = s
            for t in sch.tracks.all():
                if not t.is_active:
                    continue
                for pool in (t.major_pool_subjects.all(), t.minor_pool_subjects.all(), t.internship_pool_subjects.all()):
                    for s in pool:
                        if s.is_active and s.evaluation_type == Subject.EvaluationType.MOOC_PASS_ONLY:
                            target_bucket[s.id] = s

        cbi_qs = CourseBasketItem.objects.filter(
            course_basket__academic_class__course__department=dept,
            course_basket__is_active=True,
            is_active=True,
            subject__is_active=True,
            subject__evaluation_type=Subject.EvaluationType.MOOC_PASS_ONLY,
        ).select_related("subject", "course_basket")
        if batch_ay:
            cbi_qs = cbi_qs.filter(course_basket__academic_class__academic_year=batch_ay)
        for cbi in cbi_qs:
            s_num = int(cbi.course_basket.semester_number)
            if 1 <= s_num <= 4:
                sem_mooc_subjects[s_num][cbi.subject_id] = cbi.subject

    # Also include any MOOC mark records saved directly
    for mr in mooc_records:
        if 1 <= mr.semester <= 4 and mr.subject:
            sem_mooc_subjects[mr.semester][mr.subject_id] = mr.subject

    def _compute_sem_mooc_state(sem_num):
        sub_map = sem_mooc_subjects.get(sem_num, {})
        if not sub_map:
            return "PENDING", []
        statuses = []
        papers = []
        for sid, sub in sorted(sub_map.items(), key=lambda x: x[1].code):
            rec = record_by_sem_subj.get((sem_num, sid))
            st_val = rec.mooc_status if rec else MbaStudentMarkRecord.MoocStatus.PENDING
            statuses.append(st_val)
            papers.append({
                "subject_id": sid,
                "code": sub.code,
                "name": sub.name,
                "semester": sem_num,
                "mooc_status": st_val,
                "passed": st_val == MbaStudentMarkRecord.MoocStatus.PASSED,
            })
        if any(s == MbaStudentMarkRecord.MoocStatus.FAILED for s in statuses):
            return "FAILED", papers
        if all(s == MbaStudentMarkRecord.MoocStatus.PASSED for s in statuses):
            return "PASSED", papers
        return "PENDING", papers

    mooc1_status, mooc1_papers = _compute_sem_mooc_state(2)
    mooc2_status, mooc2_papers = _compute_sem_mooc_state(3)
    mooc_s1_status, mooc1_extra = _compute_sem_mooc_state(1)
    mooc_s4_status, mooc4_extra = _compute_sem_mooc_state(4)

    extra_ok = (
        (not sem_mooc_subjects[1] or mooc_s1_status == "PASSED")
        and (not sem_mooc_subjects[4] or mooc_s4_status == "PASSED")
    )
    mooc_cleared = bool(mooc1_status == "PASSED" and mooc2_status == "PASSED" and extra_ok)
    mooc_locked = not mooc_cleared

    project_records = list(
        MbaStudentMarkRecord.objects.filter(
            student=student,
            semester=4,
            evaluation_type=Subject.EvaluationType.PROJECT_VIVA,
        ).select_related("subject")
    )
    project_passed = bool(project_records) and all(pr.is_passed for pr in project_records)
    s4_project_cleared = bool(project_records) and all(pr.s4_project_cleared for pr in project_records) and mooc_cleared

    if mooc_locked:
        pending_parts = []
        if mooc1_status != "PASSED":
            pending_parts.append(f"MOOC 1 (Sem 2): {mooc1_status}")
        if mooc2_status != "PASSED":
            pending_parts.append(f"MOOC 2 (Sem 3): {mooc2_status}")
        if sem_mooc_subjects[1] and mooc_s1_status != "PASSED":
            pending_parts.append(f"Sem 1 MOOC: {mooc_s1_status}")
        if sem_mooc_subjects[4] and mooc_s4_status != "PASSED":
            pending_parts.append(f"Sem 4 MOOC: {mooc_s4_status}")
        lock_reason = "MOOC prerequisite pending/failed — Project & Viva clearance locked."
        warning = (
            f"MOOC clearance required ({'; '.join(pending_parts)}). "
            "Semester 4 Project & Viva clearance remains locked until MOOC prerequisites are PASSED."
        )
    else:
        lock_reason = ""
        warning = ""

    return {
        "mooc1_status": mooc1_status,
        "mooc2_status": mooc2_status,
        "mooc_cleared": mooc_cleared,
        "mooc_locked": mooc_locked,
        "project_passed": project_passed,
        "can_clear": bool(project_passed and mooc_cleared),
        "s4_project_cleared": s4_project_cleared,
        "lock_reason": lock_reason,
        "warning": warning,
        "mooc_papers": [*mooc1_extra, *mooc1_papers, *mooc2_papers, *mooc4_extra],
    }


def _resolve_teacher_assignment_for_mba_marks(user, assignment_id=None, subject_id=None, sem_num=None, batch_param=None):
    """
    Resolves (department, TeacherAssignment_or_None, AcademicClass, Subject, semester, can_edit_marks, is_primary).
    Strictly rejects non-MBA or unauthorized callers with HTTP 403.
    """
    role = str(getattr(user, "role", "") or "").upper()
    if role in (CustomUser.Role.STUDENT, CustomUser.Role.PARENT):
        raise PermissionDenied("Students and parents cannot access teacher marks entry.")

    ta = None
    if assignment_id:
        if not str(assignment_id).strip().isdigit():
            raise ValidationError({"assignment_id": "Valid integer assignment_id is required."})
        ta = (
            TeacherAssignment.objects.select_related(
                "teacher__user",
                "academic_class__course__department",
                "academic_class__academic_year",
                "subject",
                "course_basket_item__course_basket",
            )
            .filter(id=int(str(assignment_id).strip()), is_active=True)
            .first()
        )
        if not ta:
            raise NotFound("Subject teacher assignment not found.")
        dept = ta.academic_class.course.department if (ta.academic_class and ta.academic_class.course) else None
        if not is_mba_pg_department(dept):
            raise PermissionDenied("MBA marks endpoint is strictly restricted to PG MBA subjects.")
        sub = ta.subject
        ac = ta.academic_class
        resolved_sem = sem_num or (
            ta.course_basket_item.course_basket.semester_number
            if (ta.course_basket_item and ta.course_basket_item.course_basket)
            else (sub.semester_number or ac.current_semester or 1)
        )
    else:
        if not subject_id or not str(subject_id).strip().isdigit():
            raise ValidationError({"subject_id": "assignment_id or valid subject_id is required."})
        sub = (
            Subject.objects.select_related("course__department")
            .filter(id=int(str(subject_id).strip()), is_active=True)
            .first()
        )
        if not sub:
            raise NotFound("Subject not found.")
        dept = sub.course.department if sub.course else None
        if not is_mba_pg_department(dept):
            raise PermissionDenied("MBA marks endpoint is strictly restricted to PG MBA subjects.")
        resolved_sem = sem_num or sub.semester_number or 1
        ac_qs = AcademicClass.objects.filter(course__department=dept, is_active=True).select_related("academic_year")
        if batch_param:
            ay = _resolve_batch_pg(batch_param)
            ac_qs = ac_qs.filter(academic_year=ay)
        yr_num = 1 if resolved_sem <= 2 else 2
        ac = ac_qs.filter(year_number=yr_num).order_by("-academic_year__start_date", "id").first() or ac_qs.first()
        if not ac:
            raise NotFound("No active PG MBA class cohort found for this subject/batch.")

    if role == CustomUser.Role.TEACHER:
        tp = TeacherProfile.objects.filter(user=user, is_active=True).first()
        if not tp:
            raise PermissionDenied("Active teacher profile required.")
        if ta and ta.teacher_id != tp.id:
            # Verify whether user holds another active assignment for the same class + subject
            alt_ta = TeacherAssignment.objects.filter(
                teacher=tp,
                academic_class=ac,
                subject=sub,
                is_active=True,
                approval_status="APPROVED",
            ).first()
            if not alt_ta:
                raise PermissionDenied("You are not assigned to this PG MBA subject.")
            ta = alt_ta
        if not ta:
            ta = TeacherAssignment.objects.filter(
                teacher=tp,
                academic_class=ac,
                subject=sub,
                is_active=True,
                approval_status="APPROVED",
            ).first()
            if not ta:
                raise PermissionDenied("You are not assigned to this PG MBA subject.")

        if ta.approval_status and ta.approval_status != "APPROVED":
            raise PermissionDenied("This subject assignment is not yet approved.")

        sibling_count = TeacherAssignment.objects.filter(
            academic_class=ac,
            subject=sub,
            target_department_id=ta.target_department_id,
            is_active=True,
            approval_status="APPROVED",
        ).count()
        is_primary = bool(ta.is_primary) or bool(ta.is_sharing) or sibling_count <= 1
        return dept, ta, ac, sub, int(resolved_sem), is_primary, is_primary

    if role == CustomUser.Role.HOD:
        hod_dept = _resolve_hod_mba_dept(user)
        if not hod_dept or hod_dept.id != dept.id:
            raise PermissionDenied("You cannot access MBA marks outside your assigned department.")
        return dept, ta, ac, sub, int(resolved_sem), True, True

    if role == CustomUser.Role.PRINCIPAL and not getattr(user, "is_superuser", False):
        return dept, ta, ac, sub, int(resolved_sem), False, False

    if role == CustomUser.Role.ADMIN or getattr(user, "is_superuser", False) or getattr(user, "is_staff", False):
        return dept, ta, ac, sub, int(resolved_sem), True, True

    raise PermissionDenied("Unauthorized role.")


def _get_mba_cohort_roster_for_subject(dept, ac, sub, sem_num):
    """Returns enrolled students in the PG MBA class, scoped cleanly to track choices when Sem >= 3 electives apply."""
    ay = ac.academic_year if ac else None
    scheme = (
        MbaSchemeConfig.objects.filter(
            department=dept,
            academic_year=ay,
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
        if ay
        else None
    )

    # Collect active cohort students across ac and any registered MbaStudentEnrollment in the same batch/dept
    batch_enr_qs = StudentAcademicEnrollment.objects.filter(
        status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
    ).select_related("student__user", "student__department")

    ac_enrs = list(batch_enr_qs.filter(academic_class=ac).order_by("roll_number", "student__admission_number", "id"))
    by_stu = {e.student_id: e for e in ac_enrs if e.student_id}

    scheme_enr_stu_ids = []
    mba_enr_by_stu = {}
    if scheme:
        for me in (
            MbaStudentEnrollment.objects.filter(scheme=scheme)
            .exclude(status=MbaStudentEnrollment.Status.WITHDRAWN)
            .prefetch_related("selected_minor_subjects")
        ):
            mba_enr_by_stu[me.student_id] = me
            if me.student_id not in by_stu:
                scheme_enr_stu_ids.append(me.student_id)

    if scheme_enr_stu_ids and ay:
        fallback_enrs = (
            batch_enr_qs.filter(
                student_id__in=scheme_enr_stu_ids,
                academic_class__course__department=dept,
                academic_class__academic_year=ay,
            )
            .order_by("-academic_class__year_number", "roll_number", "id")
        )
        for fe in fallback_enrs:
            if fe.student_id and fe.student_id not in by_stu:
                by_stu[fe.student_id] = fe

    enrs = sorted(
        by_stu.values(),
        key=lambda e: (str(e.roll_number or ""), str(getattr(e.student, "admission_number", "") or ""), e.id),
    )

    # Check if this subject is track-exclusive in Sem 3/4
    is_core_paper = bool(scheme and scheme.core_subjects.filter(id=sub.id).exists())
    ev = getattr(sub, "evaluation_type", Subject.EvaluationType.STANDARD_100)
    is_special_common = ev in (
        Subject.EvaluationType.MOOC_PASS_ONLY,
        Subject.EvaluationType.INTERNSHIP_100,
        Subject.EvaluationType.PROJECT_VIVA,
    )

    eligible_track_ids = set()
    is_track_paper = False
    if scheme and not scheme.is_common_flow and not is_core_paper and not is_special_common:
        for t in scheme.tracks.all():
            if not t.is_active:
                continue
            maj_ids = {s.id for s in t.major_pool_subjects.all()}
            int_ids = {s.id for s in t.internship_pool_subjects.all()}
            min_ids = {s.id for s in t.minor_pool_subjects.all()}
            if sub.id in maj_ids or sub.id in int_ids:
                is_track_paper = True
                eligible_track_ids.add(t.id)
            if sub.id in min_ids:
                is_track_paper = True

    filtered = []
    seen_stu = set()
    for e in enrs:
        if not e.student_id or e.student_id in seen_stu:
            continue
        if is_track_paper:
            me = mba_enr_by_stu.get(e.student_id)
            if not me:
                # Track/Minor subject: only registered students who selected this track/minor appear
                continue
            picked_minor = any(ms.id == sub.id for ms in me.selected_minor_subjects.all())
            picked_major = me.major_track_id in eligible_track_ids
            if not (picked_minor or picked_major):
                continue
        seen_stu.add(e.student_id)
        filtered.append(e)

    return scheme, filtered


class MbaSubjectMarksView(APIView):
    """
    GET  /api/pg/mba/marks/?assignment_id=... (or subject_id + semester + batch)
    POST /api/pg/mba/marks/
    PG MBA Subject Teacher marks entry supporting:
      - CA (max 25) + ESE (max 75) -> Total (100), Pass (>= 50 & ESE >= 38; or >= 50 total for PROJECT_VIVA)
      - MOOC_PASS_ONLY -> PENDING / PASSED / FAILED status without numeric marks
      - Primary-only enforcement on shared MBA subjects
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        assignment_id = request.query_params.get("assignment_id")
        subject_id = request.query_params.get("subject_id")
        sem_param = _parse_pg_semester(request.query_params.get("semester"), required=False)
        batch_param = request.query_params.get("batch") or request.query_params.get("academic_year")

        dept, ta, ac, sub, sem_num, can_edit_marks, is_primary = _resolve_teacher_assignment_for_mba_marks(
            request.user,
            assignment_id=assignment_id,
            subject_id=subject_id,
            sem_num=sem_param,
            batch_param=batch_param,
        )

        scheme, enrs = _get_mba_cohort_roster_for_subject(dept, ac, sub, sem_num)
        stu_ids = [e.student_id for e in enrs]
        marks_map = {
            mr.student_id: mr
            for mr in MbaStudentMarkRecord.objects.filter(
                student_id__in=stu_ids,
                subject=sub,
                semester=sem_num,
            )
        }

        ev = getattr(sub, "evaluation_type", Subject.EvaluationType.STANDARD_100)
        is_mooc = ev == Subject.EvaluationType.MOOC_PASS_ONLY
        is_project = ev == Subject.EvaluationType.PROJECT_VIVA

        roster_rows = []
        passed_count = 0
        failed_count = 0
        pending_count = 0

        for e in enrs:
            st = e.student
            u = getattr(st, "user", None)
            full_name = (u.get_full_name() or u.username) if u else (st.admission_number or str(st.id))
            rec = marks_map.get(st.id)

            mooc_info = evaluate_mba_mooc_clearance(st, batch_ay=ac.academic_year) if is_project else None

            if is_mooc:
                m_status = rec.mooc_status if rec else MbaStudentMarkRecord.MoocStatus.PENDING
                passed = (m_status == MbaStudentMarkRecord.MoocStatus.PASSED)
                if m_status == MbaStudentMarkRecord.MoocStatus.PASSED:
                    passed_count += 1
                elif m_status == MbaStudentMarkRecord.MoocStatus.FAILED:
                    failed_count += 1
                else:
                    pending_count += 1
                roster_rows.append({
                    "student_id": str(st.id),
                    "enrollment_id": e.id,
                    "roll_number": e.roll_number or "",
                    "admission_number": st.admission_number or "",
                    "student_name": full_name,
                    "evaluation_type": ev,
                    "ca_marks": None,
                    "ese_marks": None,
                    "total_marks": None,
                    "mooc_status": m_status,
                    "is_passed": passed,
                    "is_absent": False,
                    "status": rec.status if rec else "DRAFT",
                    "result_label": "PASSED" if passed else ("NOT PASSED" if m_status == "FAILED" else "PENDING"),
                    "mooc_clearance": mooc_info,
                })
            else:
                ca_val = _format_num(rec.ca_marks) if rec else None
                ese_val = _format_num(rec.ese_marks) if rec else None
                tot_val = _format_num(rec.total_marks) if rec else None
                has_scores = rec is not None and (rec.ca_marks is not None or rec.ese_marks is not None or rec.is_absent)
                passed = bool(rec.is_passed) if rec else False

                if has_scores:
                    if passed:
                        passed_count += 1
                    else:
                        failed_count += 1
                else:
                    pending_count += 1

                if not has_scores:
                    reason = "Pending"
                    res_label = "PENDING"
                elif rec.is_absent:
                    reason = "Absent"
                    res_label = "FAILED"
                elif is_project:
                    reason = "OK" if passed else "< 50 Total"
                    res_label = "PASSED" if passed else "FAILED"
                else:
                    ese_ok = rec.ese_marks is not None and rec.ese_marks >= Decimal("38")
                    tot_ok = rec.total_marks is not None and rec.total_marks >= Decimal("50")
                    reason = "OK" if passed else ("< 38 ESE" if not ese_ok else "< 50 Total")
                    res_label = "PASSED" if passed else "FAILED"

                roster_rows.append({
                    "student_id": str(st.id),
                    "enrollment_id": e.id,
                    "roll_number": e.roll_number or "",
                    "admission_number": st.admission_number or "",
                    "student_name": full_name,
                    "evaluation_type": ev,
                    "ca_marks": ca_val,
                    "ese_marks": ese_val,
                    "total_marks": tot_val,
                    "mooc_status": rec.mooc_status if rec else "PENDING",
                    "is_passed": passed,
                    "is_absent": bool(rec.is_absent) if rec else False,
                    "s4_project_cleared": bool(rec.s4_project_cleared) if rec else False,
                    "status": rec.status if rec else "DRAFT",
                    "result_label": res_label,
                    "reason": reason,
                    "mooc_clearance": mooc_info,
                })

        return Response({
            "department": {
                "id": dept.id,
                "code": dept.code,
                "name": dept.name,
                "academic_level": AcademicLevel.PG,
            },
            "assignment_id": ta.id if ta else None,
            "academic_class_id": ac.id if ac else None,
            "class_name": str(ac) if ac else "",
            "batch_name": ac.academic_year.name if (ac and ac.academic_year) else "",
            "semester": sem_num,
            "scheme_id": scheme.id if scheme else None,
            "subject": {
                "id": sub.id,
                "code": sub.code,
                "name": sub.name,
                "credits": sub.credits,
                "evaluation_type": ev,
            },
            "evaluation_type": ev,
            "rules": {
                "ca_max": 0 if is_mooc else 25,
                "ese_max": 0 if is_mooc else 75,
                "total_max": 0 if is_mooc else 100,
                "pass_total_min": None if is_mooc else 50,
                "pass_ese_min": None if (is_mooc or is_project) else 38,
                "is_mooc": is_mooc,
                "is_project_viva": is_project,
            },
            "can_edit_marks": can_edit_marks,
            "is_primary": is_primary,
            "read_only": not can_edit_marks,
            "roster": roster_rows,
            "summary": {
                "total_students": len(roster_rows),
                "passed_count": passed_count,
                "failed_count": failed_count,
                "pending_count": pending_count,
            },
        }, status=status.HTTP_200_OK)

    def post(self, request):
        assignment_id = request.data.get("assignment_id")
        subject_id = request.data.get("subject_id")
        sem_param = _parse_pg_semester(request.data.get("semester"), required=False)
        batch_param = request.data.get("batch") or request.data.get("academic_year")

        dept, ta, ac, sub, sem_num, can_edit_marks, is_primary = _resolve_teacher_assignment_for_mba_marks(
            request.user,
            assignment_id=assignment_id,
            subject_id=subject_id,
            sem_num=sem_param,
            batch_param=batch_param,
        )

        role = str(getattr(request.user, "role", "") or "").upper()
        if not can_edit_marks:
            if role == CustomUser.Role.TEACHER and not is_primary:
                raise PermissionDenied({
                    "code": "PRIMARY_TEACHER_REQUIRED",
                    "detail": "Marks entry is restricted to the designated Primary teacher for this shared MBA subject.",
                })
            raise PermissionDenied("Read-only access: you are not permitted to modify PG MBA marks.")

        rows = request.data.get("marks")
        if not isinstance(rows, list) or not rows:
            raise ValidationError({"marks": "A non-empty marks array is required."})

        action_mode = str(request.data.get("action") or request.data.get("status") or "SUBMIT").strip().upper()
        record_status = (
            MbaStudentMarkRecord.RecordStatus.DRAFT
            if action_mode == "DRAFT"
            else MbaStudentMarkRecord.RecordStatus.SUBMITTED
        )

        scheme, enrs = _get_mba_cohort_roster_for_subject(dept, ac, sub, sem_num)
        enr_by_stu_id = {str(e.student_id): e for e in enrs}
        existing_by_stu_id = {
            mr.student_id: mr
            for mr in MbaStudentMarkRecord.objects.filter(
                student_id__in=[e.student_id for e in enrs],
                subject=sub,
                semester=sem_num,
            )
        }
        entry_mode = str(request.data.get("entry_mode") or "ALL").strip().upper()
        ev = getattr(sub, "evaluation_type", Subject.EvaluationType.STANDARD_100)
        is_mooc = ev == Subject.EvaluationType.MOOC_PASS_ONLY
        is_project = ev == Subject.EvaluationType.PROJECT_VIVA

        validated_payloads = []
        valid_mooc_choices = set(MbaStudentMarkRecord.MoocStatus.values)

        for idx, item in enumerate(rows):
            if not isinstance(item, dict):
                raise ValidationError({"marks": f"Row {idx} must be an object."})
            sid = str(item.get("student_id") or "").strip()
            if not sid or sid not in enr_by_stu_id:
                raise ValidationError({
                    "student_id": f"Student '{sid}' does not belong to this PG MBA cohort/subject."
                })
            stu_obj = enr_by_stu_id[sid].student
            existing_rec = existing_by_stu_id.get(stu_obj.id)

            if is_mooc:
                m_status = str(item.get("mooc_status") or MbaStudentMarkRecord.MoocStatus.PENDING).strip().upper()
                if m_status not in valid_mooc_choices:
                    raise ValidationError({
                        "mooc_status": f"Invalid MOOC status '{m_status}'. Allowed: {sorted(valid_mooc_choices)}."
                    })
                validated_payloads.append({
                    "student": stu_obj,
                    "ca_marks": None,
                    "ese_marks": None,
                    "mooc_status": m_status,
                    "is_absent": False,
                    "s4_project_cleared": False,
                })
            else:
                if entry_mode == "CA":
                    ca_val = _to_decimal_or_none(item.get("ca_marks"), field_label="ca_marks")
                    ese_val = existing_rec.ese_marks if existing_rec else None
                    is_abs = existing_rec.is_absent if existing_rec else False
                    req_clear = existing_rec.s4_project_cleared if existing_rec else False
                elif entry_mode == "ESA":
                    ca_val = (
                        _to_decimal_or_none(item.get("ca_marks"), field_label="ca_marks")
                        if "ca_marks" in item
                        else (existing_rec.ca_marks if existing_rec else None)
                    )
                    ese_val = _to_decimal_or_none(item.get("ese_marks"), field_label="ese_marks")
                    is_abs = bool(item.get("is_absent", False))
                    req_clear = bool(
                        item.get("s4_project_cleared", existing_rec.s4_project_cleared if existing_rec else False)
                    )
                else:
                    is_abs = bool(item.get("is_absent", False))
                    ca_val = (
                        _to_decimal_or_none(item.get("ca_marks"), field_label="ca_marks")
                        if "ca_marks" in item
                        else (existing_rec.ca_marks if existing_rec else None)
                    )
                    ese_val = (
                        _to_decimal_or_none(item.get("ese_marks"), field_label="ese_marks")
                        if "ese_marks" in item
                        else (existing_rec.ese_marks if existing_rec else None)
                    )
                    req_clear = bool(
                        item.get("s4_project_cleared", existing_rec.s4_project_cleared if existing_rec else False)
                    )

                if ca_val is not None and (ca_val < Decimal("0") or ca_val > Decimal("25")):
                    raise ValidationError({"ca_marks": f"Row {idx + 1}: CA marks must be between 0 and 25."})
                if ese_val is not None and (ese_val < Decimal("0") or ese_val > Decimal("75")):
                    raise ValidationError({"ese_marks": f"Row {idx + 1}: ESA marks must be between 0 and 75."})

                if req_clear and is_project:
                    mooc_chk = evaluate_mba_mooc_clearance(stu_obj, batch_ay=ac.academic_year)
                    if not mooc_chk["mooc_cleared"]:
                        return Response({
                            "code": "MOOC_CLEARANCE_REQUIRED",
                            "detail": mooc_chk["warning"],
                            "warning": mooc_chk["warning"],
                            "mooc_locked": True,
                            "mooc_cleared": False,
                            "student_id": sid,
                            **mooc_chk,
                        }, status=status.HTTP_400_BAD_REQUEST)

                validated_payloads.append({
                    "student": stu_obj,
                    "ca_marks": ca_val,
                    "ese_marks": ese_val,
                    "mooc_status": MbaStudentMarkRecord.MoocStatus.PENDING,
                    "is_absent": is_abs,
                    "s4_project_cleared": req_clear if is_project else False,
                })

        saved_records = []
        with transaction.atomic():
            for payload in validated_payloads:
                rec, _ = MbaStudentMarkRecord.objects.update_or_create(
                    student=payload["student"],
                    subject=sub,
                    semester=sem_num,
                    defaults={
                        "academic_class": ac,
                        "scheme": scheme,
                        "teacher_assignment": ta,
                        "evaluation_type": ev,
                        "ca_marks": payload["ca_marks"],
                        "ese_marks": payload["ese_marks"],
                        "mooc_status": payload["mooc_status"],
                        "is_absent": payload["is_absent"],
                        "s4_project_cleared": payload["s4_project_cleared"],
                        "status": record_status,
                        "entered_by": request.user,
                    },
                )
                saved_records.append(rec)

        return Response({
            "saved_count": len(saved_records),
            "status": record_status,
            "evaluation_type": ev,
            "semester": sem_num,
            "subject_id": sub.id,
            "results": [
                {
                    "student_id": str(r.student_id),
                    "evaluation_type": r.evaluation_type,
                    "ca_marks": _format_num(r.ca_marks),
                    "ese_marks": _format_num(r.ese_marks),
                    "total_marks": _format_num(r.total_marks),
                    "mooc_status": r.mooc_status,
                    "is_passed": r.is_passed,
                    "is_absent": r.is_absent,
                    "s4_project_cleared": r.s4_project_cleared,
                    "status": r.status,
                }
                for r in saved_records
            ],
        }, status=status.HTTP_200_OK)


def _resolve_mba_marks_sheet_access(request):
    """
    Resolves (target_student, allowed_subject_ids_or_None, is_read_only, viewer_scope).
    Enforces strict IDOR & RBAC across Principal, HOD, Class Teacher, Subject Teacher, Student, and Parent.
    Returns 403 for unlinked parents, other students, unassigned teachers, or non-MBA records.
    """
    user = request.user
    if not user or not user.is_authenticated:
        raise PermissionDenied("Authentication required.")

    role = str(getattr(user, "role", "") or "").upper()
    req_student_id = (
        request.query_params.get("student_id")
        or request.data.get("student_id")
        or request.query_params.get("enrollment_id")
    )
    req_scope = str(request.query_params.get("scope") or "").strip().lower()

    if role == CustomUser.Role.STUDENT:
        own = (
            StudentMaster.objects.select_related("user", "department", "course")
            .filter(user=user)
            .first()
        )
        if not own or not is_mba_pg_department(own.department):
            raise PermissionDenied("MBA marks sheet is restricted to PG MBA students.")
        if req_student_id:
            queried = _find_mba_student_by_identifier(req_student_id)
            if not queried or queried.id != own.id:
                raise PermissionDenied("Students are only permitted to view their own marks sheet.")
        return own, None, True, "STUDENT"

    if role == CustomUser.Role.PARENT:
        links = list(
            ParentStudentLink.objects.filter(parent__user=user).select_related(
                "student__user", "student__department", "student__course"
            )
        )
        if not links:
            raise PermissionDenied("No linked student records found for this parent account.")
        linked_by_id = {lnk.student_id: lnk.student for lnk in links}
        if req_student_id:
            queried = _find_mba_student_by_identifier(req_student_id)
            if not queried or queried.id not in linked_by_id:
                raise PermissionDenied("Parents can only view marks for their linked student(s).")
            target = queried
        else:
            primary = next((lnk for lnk in links if lnk.is_primary_contact), links[0])
            target = primary.student
        if not is_mba_pg_department(target.department):
            raise PermissionDenied("MBA marks sheet is restricted to PG MBA students.")
        return target, None, True, "PARENT"

    if role == CustomUser.Role.TEACHER:
        if not req_student_id:
            raise ValidationError({"student_id": "student_id is required."})
        target = _find_mba_student_by_identifier(req_student_id)
        if not target:
            raise NotFound("Student not found.")
        if not is_mba_pg_department(target.department):
            raise PermissionDenied("Student does not belong to the PG MBA department.")

        stu_class_ids = set(
            StudentAcademicEnrollment.objects.filter(student=target).values_list("academic_class_id", flat=True)
        )
        ct_class_ids = set(
            ClassTeacherAssignment.objects.filter(faculty=user).values_list("academic_class_id", flat=True)
        )
        tp = getattr(user, "teacher_profile", None)
        if tp:
            ct_class_ids |= set(
                AcademicClass.objects.filter(class_teacher=tp).values_list("id", flat=True)
            )

        is_ct = bool(stu_class_ids & ct_class_ids) and req_scope != "subject_teacher"
        if is_ct:
            return target, None, True, "CLASS_TEACHER"

        # Subject Teacher strictly scoped to their assigned active subjects for this student's class/department
        tas = list(
            TeacherAssignment.objects.filter(
                teacher__user=user,
                is_active=True,
                approval_status="APPROVED",
            ).select_related("subject", "academic_class")
        )
        assigned_subj_ids = {
            ta.subject_id
            for ta in tas
            if ta.subject_id
            and (ta.academic_class_id in stu_class_ids or (ta.academic_class and ta.academic_class.course_id == target.course_id))
        }
        if not assigned_subj_ids:
            raise PermissionDenied("You are not authorized to view MBA marks for this student.")
        return target, assigned_subj_ids, True, "SUBJECT_TEACHER"

    if role == CustomUser.Role.HOD:
        dept = _resolve_hod_mba_dept(user, request=request)
        if not dept or not is_mba_pg_department(dept):
            raise PermissionDenied("Access restricted strictly to PG MBA HOD.")
        if not req_student_id:
            raise ValidationError({"student_id": "student_id is required."})
        target = _find_mba_student_by_identifier(req_student_id)
        if not target:
            raise NotFound("Student not found.")
        if target.department_id != dept.id:
            raise PermissionDenied("This student does not belong to your PG MBA department.")
        return target, None, True, "HOD"

    if role == CustomUser.Role.PRINCIPAL and not getattr(user, "is_superuser", False):
        if not req_student_id:
            raise ValidationError({"student_id": "student_id is required."})
        target = _find_mba_student_by_identifier(req_student_id)
        if not target:
            raise NotFound("Student not found.")
        if not is_mba_pg_department(target.department):
            raise PermissionDenied("Student does not belong to the PG MBA department.")
        scoped = resolve_principal_scoped_department(user, request=request)
        if scoped and scoped.id != target.department_id:
            raise PermissionDenied("Student does not belong to the scoped PG MBA department.")
        return target, None, True, "PRINCIPAL"

    if role == CustomUser.Role.ADMIN or getattr(user, "is_superuser", False) or getattr(user, "is_staff", False):
        if not req_student_id:
            raise ValidationError({"student_id": "student_id is required."})
        target = _find_mba_student_by_identifier(req_student_id)
        if not target:
            raise NotFound("Student not found.")
        if not is_mba_pg_department(target.department):
            raise PermissionDenied("Student does not belong to the PG MBA department.")
        return target, None, False, "ADMIN"

    raise PermissionDenied("Unauthorized role.")


class MbaS4ProjectClearanceView(APIView):
    """
    GET  /api/pg/mba/s4-project-clearance/?student_id=...
    POST /api/pg/mba/s4-project-clearance/
    Enforces MOOC 1 & MOOC 2 clearance dependency before unlocking/clearing Semester 4 Project & Viva.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        target, _, _, viewer_scope = _resolve_mba_marks_sheet_access(request)
        _, _, batch_ay = _get_student_latest_batch_and_class(target)
        clearance = evaluate_mba_mooc_clearance(target, batch_ay=batch_ay)
        return Response({
            "student_id": str(target.id),
            "semester": 4,
            "viewer_scope": viewer_scope,
            **clearance,
        }, status=status.HTTP_200_OK)

    def post(self, request):
        user = request.user
        role = str(getattr(user, "role", "") or "").upper()
        if role in (CustomUser.Role.STUDENT, CustomUser.Role.PARENT):
            raise PermissionDenied("Students and parents cannot clear Semester 4 Project & Viva.")
        if role == CustomUser.Role.PRINCIPAL and not getattr(user, "is_superuser", False):
            raise PermissionDenied("Principals have view-only oversight and cannot clear Semester 4 Project & Viva.")

        req_student_id = request.data.get("student_id")
        if not req_student_id:
            raise ValidationError({"student_id": "student_id is required."})
        target = _find_mba_student_by_identifier(req_student_id)
        if not target:
            raise NotFound("Student not found.")
        if not is_mba_pg_department(target.department):
            raise PermissionDenied("S4 Project & Viva clearance is restricted strictly to PG MBA students.")

        _, ac, batch_ay = _get_student_latest_batch_and_class(target)

        if role == CustomUser.Role.HOD:
            dept = _resolve_hod_mba_dept(user, request=request)
            if not dept or dept.id != target.department_id:
                raise PermissionDenied("You cannot clear students outside your PG MBA department.")
        elif role == CustomUser.Role.TEACHER:
            tp = TeacherProfile.objects.filter(user=user, is_active=True).first()
            if not tp:
                raise PermissionDenied("Active teacher profile required.")
            stu_class_ids = set(
                StudentAcademicEnrollment.objects.filter(student=target).values_list("academic_class_id", flat=True)
            )
            proj_tas = list(
                TeacherAssignment.objects.filter(
                    teacher=tp,
                    is_active=True,
                    approval_status="APPROVED",
                    subject__evaluation_type=Subject.EvaluationType.PROJECT_VIVA,
                    academic_class_id__in=stu_class_ids,
                )
            )
            if not proj_tas:
                raise PermissionDenied("Only the assigned Semester 4 Project & Viva teacher or HOD can grant clearance.")
            primary_ok = any(
                ta.is_primary or ta.is_sharing or TeacherAssignment.objects.filter(
                    academic_class_id=ta.academic_class_id,
                    subject_id=ta.subject_id,
                    is_active=True,
                    approval_status="APPROVED",
                ).count() <= 1
                for ta in proj_tas
            )
            if not primary_ok:
                raise PermissionDenied("Clearance is restricted to the Primary teacher for shared Project & Viva.")
        elif not (role == CustomUser.Role.ADMIN or getattr(user, "is_superuser", False) or getattr(user, "is_staff", False)):
            raise PermissionDenied("Unauthorized role.")

        clearance = evaluate_mba_mooc_clearance(target, batch_ay=batch_ay)
        if not clearance["mooc_cleared"]:
            return Response({
                "code": "MOOC_CLEARANCE_REQUIRED",
                "student_id": str(target.id),
                "semester": 4,
                "cleared": False,
                "mooc_cleared": False,
                "mooc_locked": True,
                "mooc1_status": clearance["mooc1_status"],
                "mooc2_status": clearance["mooc2_status"],
                "project_passed": clearance["project_passed"],
                "can_clear": False,
                "warning": clearance["warning"],
                "lock_reason": clearance["lock_reason"],
                "detail": clearance["warning"],
            }, status=status.HTTP_400_BAD_REQUEST)

        project_recs = list(
            MbaStudentMarkRecord.objects.filter(
                student=target,
                semester=4,
                evaluation_type=Subject.EvaluationType.PROJECT_VIVA,
            )
        )
        req_subject_id = request.data.get("subject_id")
        if req_subject_id and str(req_subject_id).isdigit():
            project_recs = [r for r in project_recs if r.subject_id == int(req_subject_id)]

        if not project_recs or not all(r.is_passed for r in project_recs):
            return Response({
                "code": "PROJECT_MARKS_REQUIRED",
                "student_id": str(target.id),
                "semester": 4,
                "cleared": False,
                "mooc_cleared": True,
                "mooc_locked": False,
                "mooc1_status": clearance["mooc1_status"],
                "mooc2_status": clearance["mooc2_status"],
                "project_passed": False,
                "can_clear": False,
                "warning": "Semester 4 Project & Viva requires total >= 50 marks before final clearance.",
                "detail": "Semester 4 Project & Viva requires total >= 50 marks before final clearance.",
            }, status=status.HTTP_400_BAD_REQUEST)

        clear_flag = bool(request.data.get("clear", True))
        with transaction.atomic():
            for rec in project_recs:
                rec.s4_project_cleared = clear_flag
                if clear_flag:
                    rec.status = MbaStudentMarkRecord.RecordStatus.SUBMITTED
                rec.entered_by = request.user
                rec.save()

        return Response({
            "student_id": str(target.id),
            "semester": 4,
            "cleared": clear_flag,
            "mooc_cleared": True,
            "mooc_locked": False,
            "mooc1_status": clearance["mooc1_status"],
            "mooc2_status": clearance["mooc2_status"],
            "project_passed": True,
            "can_clear": True,
            "s4_project_cleared": clear_flag,
            "warning": "",
            "lock_reason": "",
        }, status=status.HTTP_200_OK)


class MbaMarksSheetView(APIView):
    """
    GET /api/pg/mba/marks-sheet/?student_id=...&semester=...
    Role-scoped 4-semester Kerala MBA scheme marksheet:
      - Principal / HOD / Class Teacher: class / PG MBA department scope
      - Subject Teacher: strictly assigned subjects only
      - Student: own marks only
      - Parent: linked child only (via ParentStudentLink)
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        target, allowed_subject_ids, is_read_only, viewer_scope = _resolve_mba_marks_sheet_access(request)

        req_sem_raw = str(request.query_params.get("semester") or "").strip().upper()
        if req_sem_raw in ("", "ALL"):
            semesters_to_build = [1, 2, 3, 4]
            selected_sem = "ALL"
        else:
            sem_int = _parse_pg_semester(req_sem_raw, required=True)
            semesters_to_build = [sem_int]
            selected_sem = sem_int

        enr, ac, batch_ay = _get_student_latest_batch_and_class(target)
        dept = target.department
        u = getattr(target, "user", None)
        student_name = (u.get_full_name() or u.username) if u else (target.admission_number or str(target.id))

        mba_enrollments_by_sem = {}
        for me in (
            MbaStudentEnrollment.objects.filter(student=target, scheme__is_active=True)
            .exclude(status=MbaStudentEnrollment.Status.WITHDRAWN)
            .select_related("scheme", "major_track")
            .prefetch_related("selected_minor_subjects")
        ):
            mba_enrollments_by_sem[me.scheme.semester] = me

        all_marks = list(
            MbaStudentMarkRecord.objects.filter(student=target)
            .select_related("subject")
            .order_by("semester", "subject__code")
        )
        marks_by_sem_subj = {(mr.semester, mr.subject_id): mr for mr in all_marks}

        clearance = evaluate_mba_mooc_clearance(target, batch_ay=batch_ay)

        semester_blocks = []
        grand_obtained = Decimal("0")
        grand_max = 0
        grand_entered_max = 0
        has_any_numeric_marks = False
        completed_semesters_count = 0
        reached_semesters_count = 0

        for sem_num in semesters_to_build:
            mba_enr = mba_enrollments_by_sem.get(sem_num)
            sub_entries = _resolve_mba_scheme_subjects_for_semester(
                dept,
                batch_ay,
                sem_num,
                student=target,
                mba_enrollment=mba_enr,
            )

            if allowed_subject_ids is not None:
                sub_entries = [(s, cat) for (s, cat) in sub_entries if s.id in allowed_subject_ids]

            numeric_papers = []
            mooc_papers = []
            sem_obtained = Decimal("0")
            sem_max = 0
            sem_entered_max = 0
            sem_has_entered_marks = False
            any_failed_in_sem = False
            all_entered_in_sem = True if sub_entries else False

            for sub, category in sub_entries:
                rec = marks_by_sem_subj.get((sem_num, sub.id))
                ev = (
                    rec.evaluation_type
                    if (rec and rec.evaluation_type)
                    else getattr(sub, "evaluation_type", Subject.EvaluationType.STANDARD_100)
                )

                if ev == Subject.EvaluationType.MOOC_PASS_ONLY:
                    m_status = rec.mooc_status if rec else MbaStudentMarkRecord.MoocStatus.PENDING
                    m_passed = m_status == MbaStudentMarkRecord.MoocStatus.PASSED
                    if m_status == MbaStudentMarkRecord.MoocStatus.FAILED:
                        any_failed_in_sem = True
                    elif m_status != MbaStudentMarkRecord.MoocStatus.PASSED:
                        all_entered_in_sem = False
                    mooc_papers.append({
                        "subject_id": sub.id,
                        "code": sub.code,
                        "name": sub.name,
                        "credits": sub.credits,
                        "paper_category": "MOOC",
                        "evaluation_type": ev,
                        "mooc_status": m_status,
                        "passed": m_passed,
                        "counts_in_total": False,
                        "status": rec.status if rec else "PENDING",
                    })
                    continue

                # Numeric papers: STANDARD_100, INTERNSHIP_100, PROJECT_VIVA (all CA 25 + ESE 75 = 100)
                sem_max += 100
                has_score = rec is not None and (rec.ca_marks is not None or rec.ese_marks is not None or rec.is_absent)
                if has_score:
                    sem_has_entered_marks = True
                    sem_entered_max += 100
                    if rec.total_marks is not None:
                        sem_obtained += Decimal(rec.total_marks)
                    if not rec.is_passed:
                        any_failed_in_sem = True
                else:
                    all_entered_in_sem = False

                is_project = ev == Subject.EvaluationType.PROJECT_VIVA
                if not has_score:
                    reason = "Pending"
                    res_label = "PENDING"
                elif rec.is_absent:
                    reason = "Absent"
                    res_label = "FAILED"
                elif is_project:
                    reason = "OK" if rec.is_passed else "< 50 Total"
                    res_label = "PASSED" if rec.is_passed else "FAILED"
                else:
                    ese_ok = rec.ese_marks is not None and rec.ese_marks >= Decimal("38")
                    reason = "OK" if rec.is_passed else ("< 38 ESE" if not ese_ok else "< 50 Total")
                    res_label = "PASSED" if rec.is_passed else "FAILED"

                paper_row = {
                    "subject_id": sub.id,
                    "code": sub.code,
                    "name": sub.name,
                    "credits": sub.credits,
                    "paper_category": category,
                    "evaluation_type": ev,
                    "ca_marks": _format_num(rec.ca_marks) if rec else None,
                    "ca_max": 25,
                    "ese_marks": _format_num(rec.ese_marks) if rec else None,
                    "ese_max": 75,
                    "total_marks": _format_num(rec.total_marks) if rec else None,
                    "max_marks": 100,
                    "passed": bool(rec.is_passed) if rec else False,
                    "is_absent": bool(rec.is_absent) if rec else False,
                    "status": rec.status if rec else "PENDING",
                    "result_label": res_label,
                    "reason": reason,
                    "pass_rule": ">= 50 Total" if is_project else ">= 50 Total & ESE >= 38",
                }
                if is_project:
                    paper_row["mooc_locked"] = clearance["mooc_locked"]
                    paper_row["mooc_cleared"] = clearance["mooc_cleared"]
                    paper_row["s4_project_cleared"] = clearance["s4_project_cleared"]
                    paper_row["lock_reason"] = clearance["lock_reason"]
                numeric_papers.append(paper_row)

            grand_max += sem_max
            grand_entered_max += sem_entered_max
            if sem_has_entered_marks:
                has_any_numeric_marks = True
                grand_obtained += sem_obtained

            if any_failed_in_sem:
                sem_status = "FAILED"
            elif sem_num == 4 and clearance["mooc_locked"] and numeric_papers:
                sem_status = "MOOC_LOCKED"
            elif all_entered_in_sem and (numeric_papers or mooc_papers):
                sem_status = "PASSED"
            else:
                sem_status = "PENDING"

            is_sem_completed = bool(all_entered_in_sem and (numeric_papers or mooc_papers))
            if is_sem_completed:
                completed_semesters_count += 1
            if sub_entries or sem_num <= (ac.current_semester if ac else 1):
                reached_semesters_count += 1

            sem_pct = (
                round(float(sem_obtained) / float(sem_max) * 100, 2)
                if sem_max > 0 and sem_has_entered_marks
                else None
            )

            meta = SCHEME_SEMESTER_META[sem_num]
            block = {
                "semester": sem_num,
                "title": meta["title"],
                "subtitle": meta["subtitle"],
                "expected_numeric_max": meta["expected_numeric_max"],
                "expected_paper_summary": meta["expected_paper_summary"],
                "major_track": (
                    {
                        "id": mba_enr.major_track.id,
                        "code": mba_enr.major_track.code,
                        "name": mba_enr.major_track.name,
                    }
                    if (mba_enr and mba_enr.major_track)
                    else None
                ),
                "numeric_papers": numeric_papers,
                "mooc_papers": mooc_papers,
                "numeric_paper_count": len(numeric_papers),
                "mooc_paper_count": len(mooc_papers),
                "obtained_total": _format_num(sem_obtained) if sem_has_entered_marks else None,
                "max_total": sem_max,
                "entered_max_total": sem_entered_max,
                "percentage": sem_pct,
                "completed": is_sem_completed,
                "status": sem_status,
            }
            if sem_num == 4:
                block["mooc_clearance"] = clearance
            semester_blocks.append(block)

        overall_pct = (
            round(float(grand_obtained) / float(grand_max) * 100, 2)
            if grand_max > 0 and has_any_numeric_marks
            else None
        )
        graded_pct = (
            round(float(grand_obtained) / float(grand_entered_max) * 100, 2)
            if grand_entered_max > 0 and has_any_numeric_marks
            else None
        )
        cgpa_val = (
            round(float(grand_obtained) / float(grand_entered_max) * 10.0, 2)
            if grand_entered_max > 0 and has_any_numeric_marks
            else None
        )

        att_agg = AttendanceRecord.objects.filter(enrollment__student=target).aggregate(
            total_sessions=Count("id"),
            attended_sessions=Count(
                "id",
                filter=Q(
                    status__in=[
                        AttendanceRecord.Status.PRESENT,
                        AttendanceRecord.Status.LATE,
                        AttendanceRecord.Status.EXCUSED,
                    ]
                ),
            ),
        )
        total_sessions = int(att_agg.get("total_sessions") or 0)
        attended_sessions = int(att_agg.get("attended_sessions") or 0)
        avg_attendance_pct = (
            round((attended_sessions / total_sessions) * 100, 1)
            if total_sessions > 0
            else None
        )

        ct_name = ""
        if ac and ac.class_teacher and getattr(ac.class_teacher, "user", None):
            ct_u = ac.class_teacher.user
            ct_name = (ct_u.get_full_name() or ct_u.username or "").strip()

        guardian_link = (
            ParentStudentLink.objects.filter(student=target)
            .select_related("parent__user")
            .order_by("-is_primary_contact", "id")
            .first()
        )
        linked_parent = guardian_link.parent if guardian_link else None
        linked_parent_user = linked_parent.user if linked_parent else None
        guardian_name = (
            (linked_parent_user.get_full_name() or linked_parent_user.username)
            if linked_parent_user
            else (target.father_name or target.mother_name or "")
        )
        guardian_phone = (
            target.guardian_phone
            or (getattr(linked_parent_user, "phone_number", None) if linked_parent_user else None)
            or (getattr(linked_parent, "alternate_phone", None) if linked_parent else None)
            or ""
        )
        guardian_email = (
            target.guardian_email
            or (getattr(linked_parent_user, "email", None) if linked_parent_user else None)
            or ""
        )

        return Response({
            "student": {
                "id": str(target.id),
                "full_name": student_name,
                "admission_number": target.admission_number or "",
                "roll_number": enr.roll_number if enr else "",
                "register_number": target.register_number or "",
                "university_reg_no": target.register_number or "",
                "department_id": dept.id if dept else None,
                "department_code": dept.code if dept else "MBA",
                "department_name": dept.name if dept else "MBA",
                "course_name": target.course.name if target.course else "Master of Business Administration",
                "academic_level": AcademicLevel.PG,
                "batch_name": batch_ay.name if batch_ay else "",
                "current_semester": ac.current_semester if ac else 1,
                "class_teacher_name": ct_name,
                "photo": getattr(target, "photo", "") or "",
                "email": getattr(u, "email", "") if u else "",
                "phone": getattr(u, "phone_number", "") if u else "",
                "date_of_birth": target.date_of_birth.isoformat() if target.date_of_birth else "",
                "gender": target.gender or "",
                "blood_group": target.blood_group or "",
                "address": target.address or "",
                "father_name": target.father_name or "",
                "mother_name": target.mother_name or "",
                "guardian_name": guardian_name,
                "guardian_relationship": (
                    (guardian_link.relationship_type if guardian_link else None)
                    or target.guardian_relationship
                    or "Parent / Guardian"
                ),
                "guardian_phone": guardian_phone,
                "guardian_email": guardian_email,
            },
            "viewer_scope": viewer_scope,
            "is_subject_teacher_scoped": allowed_subject_ids is not None,
            "read_only": is_read_only,
            "selected_semester": selected_sem,
            "semesters": semester_blocks,
            "mooc_clearance": clearance,
            "consolidated": {
                "obtained_total": _format_num(grand_obtained) if has_any_numeric_marks else None,
                "max_total": grand_max,
                "entered_max_total": grand_entered_max,
                "percentage": overall_pct,
                "graded_percentage": graded_pct,
                "cgpa": cgpa_val,
                "completed_semesters_count": completed_semesters_count,
                "reached_semesters_count": reached_semesters_count,
                "avg_attendance_pct": avg_attendance_pct,
                "attended_sessions": attended_sessions,
                "total_sessions": total_sessions,
                "mooc_excluded_from_totals": True,
                "mooc1_status": clearance["mooc1_status"],
                "mooc2_status": clearance["mooc2_status"],
                "mooc_cleared": clearance["mooc_cleared"],
                "mooc_locked": clearance["mooc_locked"],
            },
        }, status=status.HTTP_200_OK)


class MbaProgressStudentsView(APIView):
    """
    GET /api/pg/mba/progress-students/?batch=...&semester=...&scope=...
    Isolated PG MBA cohort & student roster for Progress Report explorer across:
      - Principal (view-only PG MBA department scope)
      - HOD (PG MBA department scope)
      - Class Teacher (assigned MBA class scope)
      - Subject Teacher (MBA classes with approved active TeacherAssignment)
    Strictly rejects Students, Parents, and non-MBA roles with HTTP 403.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if not user or not user.is_authenticated:
            raise PermissionDenied("Authentication required.")

        role = str(getattr(user, "role", "") or "").upper()
        req_scope = str(request.query_params.get("scope") or "").strip().lower()
        batch_param = request.query_params.get("batch") or request.query_params.get("academic_year")

        mba_depts = [
            d for d in Department.objects.filter(is_active=True, academic_level=AcademicLevel.PG)
            if is_mba_pg_department(d)
        ]
        if not mba_depts:
            raise NotFound("No active PG MBA department is configured.")

        dept = None
        viewer_role = role
        allowed_class_ids = None

        if role == CustomUser.Role.PRINCIPAL and not getattr(user, "is_superuser", False):
            scoped = resolve_principal_scoped_department(user, request=request)
            if scoped:
                if not is_mba_pg_department(scoped):
                    raise PermissionDenied("PG MBA Progress Report is restricted to the MBA department.")
                dept = scoped
            else:
                dept = mba_depts[0]
        elif role == CustomUser.Role.ADMIN or getattr(user, "is_superuser", False) or getattr(user, "is_staff", False):
            dept = mba_depts[0]
        elif role == CustomUser.Role.HOD:
            dept = _resolve_hod_mba_dept(user, request=request)
            if not dept or not is_mba_pg_department(dept):
                raise PermissionDenied("Access restricted strictly to PG MBA HOD.")
        elif role == CustomUser.Role.TEACHER:
            tp = TeacherProfile.objects.filter(user=user, is_active=True).first()
            if not tp:
                raise PermissionDenied("Active teacher profile required.")
            ct_ids = set(
                ClassTeacherAssignment.objects.filter(
                    faculty=user,
                    academic_class__course__department__in=mba_depts,
                    academic_class__is_active=True,
                ).values_list("academic_class_id", flat=True)
            ) | set(
                AcademicClass.objects.filter(
                    class_teacher=tp,
                    course__department__in=mba_depts,
                    is_active=True,
                ).values_list("id", flat=True)
            )
            if ct_ids and req_scope != "subject_teacher":
                viewer_role = "CLASS_TEACHER"
                allowed_class_ids = ct_ids
                first_ac = AcademicClass.objects.select_related("course__department").filter(id__in=ct_ids).first()
                dept = first_ac.course.department if first_ac else mba_depts[0]
            else:
                ta_class_ids = set(
                    TeacherAssignment.objects.filter(
                        teacher=tp,
                        is_active=True,
                        approval_status="APPROVED",
                        academic_class__course__department__in=mba_depts,
                        academic_class__is_active=True,
                    ).values_list("academic_class_id", flat=True)
                )
                if not ta_class_ids:
                    raise PermissionDenied("You have no active PG MBA class or subject assignments.")
                viewer_role = "SUBJECT_TEACHER"
                allowed_class_ids = ta_class_ids
                first_ac = AcademicClass.objects.select_related("course__department").filter(id__in=ta_class_ids).first()
                dept = first_ac.course.department if first_ac else mba_depts[0]
        else:
            raise PermissionDenied("Students and parents should open their own PG MBA marks sheet directly.")

        classes_qs = AcademicClass.objects.filter(
            course__department=dept,
            is_active=True,
            academic_year__is_archived=False,
        ).select_related("academic_year", "course").order_by("-academic_year__start_date", "year_number", "id")

        if allowed_class_ids is not None:
            classes_qs = classes_qs.filter(id__in=allowed_class_ids)

        classes = list(classes_qs)
        batches_seen = {}
        cohorts = []
        for ac in classes:
            ay = ac.academic_year
            if ay and ay.id not in batches_seen:
                batches_seen[ay.id] = {
                    "id": ay.id,
                    "name": ay.name,
                    "is_current": ay.is_current,
                }
            cohorts.append({
                "class_id": ac.id,
                "label": str(ac),
                "batch_id": ay.id if ay else None,
                "batch_name": ay.name if ay else "",
                "year_number": ac.year_number,
                "current_semester": ac.current_semester,
            })

        enr_qs = StudentAcademicEnrollment.objects.filter(
            academic_class__in=classes,
            status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
        ).select_related("student__user", "academic_class__academic_year", "academic_class")

        if batch_param:
            ay = _resolve_batch_pg(batch_param)
            enr_qs = enr_qs.filter(academic_class__academic_year=ay)

        enr_qs = enr_qs.order_by("-academic_class__year_number", "roll_number", "student__admission_number")

        students_out = []
        seen_stu = set()
        for e in enr_qs:
            if not e.student_id or e.student_id in seen_stu:
                continue
            seen_stu.add(e.student_id)
            st = e.student
            u = getattr(st, "user", None)
            ac = e.academic_class
            ay = ac.academic_year if ac else None
            students_out.append({
                "student_id": str(st.id),
                "full_name": (u.get_full_name() or u.username) if u else (st.admission_number or str(st.id)),
                "admission_number": st.admission_number or "",
                "register_number": st.register_number or "",
                "roll_number": e.roll_number or "",
                "class_id": ac.id if ac else None,
                "class_name": str(ac) if ac else "",
                "batch_id": ay.id if ay else None,
                "batch_name": ay.name if ay else "",
                "year_number": ac.year_number if ac else 1,
                "current_semester": ac.current_semester if ac else 1,
            })

        return Response({
            "department": {
                "id": dept.id,
                "code": dept.code,
                "name": dept.name,
                "academic_level": AcademicLevel.PG,
            },
            "viewer_role": viewer_role,
            "batches": list(batches_seen.values()),
            "cohorts": cohorts,
            "students": students_out,
        }, status=status.HTTP_200_OK)


class MbaTeacherClassesView(APIView):
    """
    GET /api/pg/mba/teacher-classes/
    Isolated PG MBA Subject Teacher "My Classes" summary & card metrics.
    Returns strictly the authenticated faculty member's approved PG MBA classes,
    live PostgreSQL enrolled student counts, CA/ESA draft/submitted status pills,
    and Primary / Mix shared counts.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        role = str(getattr(user, "role", "") or "").upper()
        if role in (CustomUser.Role.STUDENT, CustomUser.Role.PARENT):
            raise PermissionDenied("Students and parents cannot access Subject Teacher classes.")
        if role not in (CustomUser.Role.TEACHER, CustomUser.Role.HOD, CustomUser.Role.ADMIN) and not (
            getattr(user, "is_superuser", False) or getattr(user, "is_staff", False)
        ):
            raise PermissionDenied("Unauthorized role for PG MBA classes.")

        tp = TeacherProfile.objects.filter(user=user, is_active=True).select_related("department").first()
        if not tp:
            return Response({
                "summary": {
                    "total_classes": 0,
                    "total_enrolled_students": 0,
                    "unique_enrolled_students": 0,
                    "pending_ca_esa_drafts": 0,
                    "mix_shared_count": 0,
                },
                "years": [],
                "semesters": [],
                "classes": [],
            }, status=status.HTTP_200_OK)

        tas = list(
            TeacherAssignment.objects.filter(
                teacher=tp,
                is_active=True,
                approval_status="APPROVED",
                academic_class__is_active=True,
                subject__is_active=True,
            )
            .select_related(
                "academic_class__course__department",
                "academic_class__academic_year",
                "subject",
                "course_basket_item__course_basket",
            )
            .order_by("academic_class__year_number", "subject__code", "id")
        )
        mba_tas = [
            ta for ta in tas
            if ta.academic_class and ta.academic_class.course and is_mba_pg_department(ta.academic_class.course.department)
        ]

        if not mba_tas:
            return Response({
                "summary": {
                    "total_classes": 0,
                    "total_enrolled_students": 0,
                    "unique_enrolled_students": 0,
                    "pending_ca_esa_drafts": 0,
                    "mix_shared_count": 0,
                },
                "years": [],
                "semesters": [],
                "classes": [],
            }, status=status.HTTP_200_OK)

        # Preload sibling teacher assignment counts for Mix/shared detection
        ac_ids = {ta.academic_class_id for ta in mba_tas if ta.academic_class_id}
        sub_ids = {ta.subject_id for ta in mba_tas if ta.subject_id}
        sibling_counts = {}
        for row in (
            TeacherAssignment.objects.filter(
                academic_class_id__in=list(ac_ids),
                subject_id__in=list(sub_ids),
                is_active=True,
                approval_status="APPROVED",
            )
            .values("academic_class_id", "subject_id", "target_department_id")
            .annotate(cnt=Count("id"))
        ):
            sibling_counts[
                (row["academic_class_id"], row["subject_id"], row["target_department_id"])
            ] = row["cnt"]

        classes_out = []
        unique_stu_ids = set()
        total_enrolled_sum = 0
        pending_ca_esa_drafts = 0
        mix_shared_count = 0
        years_map = {}
        sem_set = {}

        for ta in mba_tas:
            ac = ta.academic_class
            dept = ac.course.department
            ay = ac.academic_year
            sub = ta.subject
            sem_num = (
                ta.course_basket_item.course_basket.semester_number
                if (ta.course_basket_item and ta.course_basket_item.course_basket)
                else (sub.semester_number or ac.current_semester or 1)
            )
            sem_num = int(sem_num)

            sib_cnt = sibling_counts.get((ac.id, sub.id, ta.target_department_id), 1)
            is_shared = bool(ta.is_sharing) or sib_cnt > 1
            is_primary = True if not is_shared else bool(ta.is_primary or ta.is_sharing)
            if is_shared:
                mix_shared_count += 1

            _, enrs = _get_mba_cohort_roster_for_subject(dept, ac, sub, sem_num)
            stu_ids = [e.student_id for e in enrs if e.student_id]
            enrolled_count = len(stu_ids)
            total_enrolled_sum += enrolled_count
            unique_stu_ids.update(stu_ids)

            ev = getattr(sub, "evaluation_type", Subject.EvaluationType.STANDARD_100) or Subject.EvaluationType.STANDARD_100
            is_mooc = ev == Subject.EvaluationType.MOOC_PASS_ONLY

            marks_qs = list(
                MbaStudentMarkRecord.objects.filter(
                    student_id__in=stu_ids,
                    subject=sub,
                    semester=sem_num,
                )
            ) if stu_ids else []

            if is_mooc:
                mooc_done = [m for m in marks_qs if m.mooc_status in (
                    MbaStudentMarkRecord.MoocStatus.PASSED,
                    MbaStudentMarkRecord.MoocStatus.FAILED,
                )]
                ca_entered = len(mooc_done)
                all_sub = bool(mooc_done) and all(m.status == MbaStudentMarkRecord.RecordStatus.SUBMITTED for m in mooc_done)
                if enrolled_count > 0 and ca_entered >= enrolled_count and all_sub:
                    ca_status = "SUBMITTED"
                elif ca_entered > 0:
                    ca_status = "DRAFT"
                else:
                    ca_status = "PENDING"
                esa_entered = ca_entered
                esa_status = ca_status
                if ca_status != "SUBMITTED":
                    pending_ca_esa_drafts += 1
            else:
                ca_recs = [m for m in marks_qs if m.ca_marks is not None or m.is_absent]
                esa_recs = [m for m in marks_qs if m.ese_marks is not None or m.is_absent]
                ca_entered = len(ca_recs)
                esa_entered = len(esa_recs)

                ca_all_sub = bool(ca_recs) and all(m.status == MbaStudentMarkRecord.RecordStatus.SUBMITTED for m in ca_recs)
                esa_all_sub = bool(esa_recs) and all(m.status == MbaStudentMarkRecord.RecordStatus.SUBMITTED for m in esa_recs)

                if enrolled_count > 0 and ca_entered >= enrolled_count and ca_all_sub:
                    ca_status = "SUBMITTED"
                elif ca_entered > 0:
                    ca_status = "DRAFT"
                else:
                    ca_status = "PENDING"

                if enrolled_count > 0 and esa_entered >= enrolled_count and esa_all_sub:
                    esa_status = "SUBMITTED"
                elif esa_entered > 0:
                    esa_status = "DRAFT"
                else:
                    esa_status = "PENDING"

                if ca_status != "SUBMITTED" or esa_status != "SUBMITTED":
                    pending_ca_esa_drafts += 1

            yr_num = int(ac.year_number or 1)
            years_map.setdefault(yr_num, {
                "year_number": yr_num,
                "label": f"Year {yr_num}",
            })
            sem_set[(yr_num, sem_num)] = {
                "year_number": yr_num,
                "semester_number": sem_num,
                "label": f"Semester {sem_num}",
            }

            classes_out.append({
                "assignment_id": ta.id,
                "subject_id": sub.id,
                "subject_code": sub.code,
                "subject_name": sub.name,
                "credits": sub.credits,
                "evaluation_type": ev,
                "academic_class_id": ac.id,
                "class_name": str(ac),
                "batch_id": ay.id if ay else None,
                "batch_name": ay.name if ay else "",
                "year_number": yr_num,
                "semester_number": sem_num,
                "department_id": dept.id,
                "department_code": dept.code,
                "department_name": dept.name,
                "academic_level": AcademicLevel.PG,
                "is_mba_pg": True,
                "is_primary": is_primary,
                "is_shared": is_shared,
                "is_shared_subject": is_shared,
                "enrolled_count": enrolled_count,
                "ca_status": ca_status,
                "ca_entered_count": ca_entered,
                "esa_status": esa_status,
                "esa_entered_count": esa_entered,
            })

        return Response({
            "summary": {
                "total_classes": len(classes_out),
                "total_enrolled_students": total_enrolled_sum,
                "unique_enrolled_students": len(unique_stu_ids),
                "pending_ca_esa_drafts": pending_ca_esa_drafts,
                "mix_shared_count": mix_shared_count,
            },
            "years": sorted(years_map.values(), key=lambda x: x["year_number"]),
            "semesters": sorted(sem_set.values(), key=lambda x: (x["year_number"], x["semester_number"])),
            "classes": classes_out,
        }, status=status.HTTP_200_OK)
