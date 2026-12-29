"""
PG MCA Marks Calculation Service, Subject Teacher CA/ESA Entry, and Semester Grade Memorandum APIs (/api/pg/mca/*).
Strictly isolated to active PG MCA departments; does not alter UG, MBA, MSW, MCom, or legacy endpoints.
"""
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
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
    CourseBasketItem,
    Department,
    McaAssessmentRecord,
    McaSchemeConfig,
    McaStudentEnrollment,
    McaStudentMarkRecord,
    Subject,
    is_mca_pg_department,
)
from .pg_mca_views import (
    _parse_pg_semester,
    _resolve_batch_pg,
    _resolve_hod_mca_dept,
)


def _to_decimal_or_none(value, field_label="value"):
    if value is None or value == "" or isinstance(value, bool):
        return None
    try:
        return Decimal(str(value).strip())
    except (InvalidOperation, ValueError, TypeError):
        raise ValidationError({field_label: f"{field_label} must be a valid decimal number."})


def _format_num(val):
    if val is None:
        return None
    d = Decimal(val)
    return int(d) if d == d.to_integral_value() else float(round(d, 2))


def map_mca_percentage_to_grade(percentage):
    """
    Exact PG MCA grade and grade-point mapping:
      >= 90 and <= 100 : O   (10.00)
      >= 85 and < 90   : A+  (9.00)
      >= 80 and < 85   : A   (8.50)
      >= 70 and < 80   : B+  (8.00)
      >= 60 and < 70   : B   (7.00)
      >= 55 and < 60   : C   (6.00)
      >= 50 and < 55   : D   (5.00)
      < 50             : F   (0.00)
    """
    pct = Decimal(str(percentage))
    if pct >= Decimal("90") and pct <= Decimal("100"):
        return "O", Decimal("10.00")
    if pct >= Decimal("85"):
        return "A+", Decimal("9.00")
    if pct >= Decimal("80"):
        return "A", Decimal("8.50")
    if pct >= Decimal("70"):
        return "B+", Decimal("8.00")
    if pct >= Decimal("60"):
        return "B", Decimal("7.00")
    if pct >= Decimal("55"):
        return "C", Decimal("6.00")
    if pct >= Decimal("50"):
        return "D", Decimal("5.00")
    return "F", Decimal("0.00")


def compute_mca_course_result(
    *,
    paper_mode="STANDARD",
    ca_marks=None,
    ese_marks=None,
    ca_max=Decimal("50"),
    ese_max=Decimal("100"),
    ca_min_pct=None,
    ese_min_pct=None,
    is_absent=False,
    is_incomplete=False,
    skill_result="PENDING",
):
    """
    Pure PG MCA per-course marks, percentage, grade, grade-point, and pass/fail calculation.
    """
    ca_max_dec = Decimal(str(ca_max if ca_max is not None else 0))
    ese_max_dec = Decimal(str(ese_max if ese_max is not None else 0))
    max_marks = ca_max_dec + ese_max_dec

    if paper_mode == McaStudentMarkRecord.PaperMode.SKILL_ENHANCEMENT:
        if is_absent:
            return {
                "total_marks": None,
                "max_marks": Decimal("0.00"),
                "percentage": None,
                "grade": "Ab",
                "grade_point": None,
                "result": "Ab",
                "is_passed": False,
            }
        if is_incomplete:
            return {
                "total_marks": None,
                "max_marks": Decimal("0.00"),
                "percentage": None,
                "grade": "CI",
                "grade_point": None,
                "result": "CI",
                "is_passed": False,
            }
        sr = str(skill_result or "PENDING").strip().upper()
        if sr in ("P", "PASS", "PASSED"):
            return {
                "total_marks": None,
                "max_marks": Decimal("0.00"),
                "percentage": None,
                "grade": "P",
                "grade_point": None,
                "result": "P",
                "is_passed": True,
            }
        if sr in ("F", "FAIL", "FAILED"):
            return {
                "total_marks": None,
                "max_marks": Decimal("0.00"),
                "percentage": None,
                "grade": "F",
                "grade_point": None,
                "result": "F",
                "is_passed": False,
            }
        return {
            "total_marks": None,
            "max_marks": Decimal("0.00"),
            "percentage": None,
            "grade": "",
            "grade_point": None,
            "result": "PENDING",
            "is_passed": False,
        }

    ca_dec = Decimal(str(ca_marks)) if ca_marks is not None else None
    ese_dec = Decimal(str(ese_marks)) if ese_marks is not None else None

    if is_absent:
        return {
            "total_marks": ca_dec if ca_dec is not None else Decimal("0.00"),
            "max_marks": max_marks,
            "percentage": Decimal("0.00"),
            "grade": "Ab",
            "grade_point": Decimal("0.00"),
            "result": "Ab",
            "is_passed": False,
        }

    if is_incomplete:
        return {
            "total_marks": ((ca_dec or Decimal("0")) + (ese_dec or Decimal("0")))
            if (ca_dec is not None or ese_dec is not None)
            else None,
            "max_marks": max_marks,
            "percentage": None,
            "grade": "CI",
            "grade_point": Decimal("0.00"),
            "result": "CI",
            "is_passed": False,
        }

    if ca_dec is None and ese_dec is None:
        return {
            "total_marks": None,
            "max_marks": max_marks,
            "percentage": None,
            "grade": "",
            "grade_point": None,
            "result": "PENDING",
            "is_passed": False,
        }

    # If ESA is required (ese_max > 0) and not yet entered, keep result pending while preserving entered CA total
    if ese_max_dec > 0 and ese_dec is None:
        partial_total = ca_dec or Decimal("0")
        return {
            "total_marks": partial_total,
            "max_marks": max_marks,
            "percentage": None,
            "grade": "",
            "grade_point": None,
            "result": "PENDING",
            "is_passed": False,
        }

    total_marks = (ca_dec or Decimal("0")) + (ese_dec or Decimal("0"))
    if max_marks <= 0:
        return {
            "total_marks": total_marks,
            "max_marks": max_marks,
            "percentage": None,
            "grade": "F",
            "grade_point": Decimal("0.00"),
            "result": "F",
            "is_passed": False,
        }

    pct = ((total_marks / max_marks) * Decimal("100")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    if pct > Decimal("100.00"):
        pct = Decimal("100.00")

    passed = pct >= Decimal("50.00")

    if paper_mode == McaStudentMarkRecord.PaperMode.DISSERTATION:
        # Semester 4 Dissertation Work requires >= 50% separately in BOTH CA and ESA
        eff_ca_min = Decimal(str(ca_min_pct if ca_min_pct is not None else 50))
        eff_ese_min = Decimal(str(ese_min_pct if ese_min_pct is not None else 50))
        ca_pct = (
            ((ca_dec or Decimal("0")) / ca_max_dec) * Decimal("100")
            if ca_max_dec > 0
            else Decimal("100")
        )
        ese_pct = (
            ((ese_dec or Decimal("0")) / ese_max_dec) * Decimal("100")
            if ese_max_dec > 0
            else Decimal("100")
        )
        passed = bool(passed and ca_pct >= eff_ca_min and ese_pct >= eff_ese_min)
    elif paper_mode == McaStudentMarkRecord.PaperMode.STANDARD:
        if ca_min_pct is not None and ca_max_dec > 0:
            ca_pct = ((ca_dec or Decimal("0")) / ca_max_dec) * Decimal("100")
            if ca_pct < Decimal(str(ca_min_pct)):
                passed = False
        if ese_min_pct is not None and ese_max_dec > 0:
            ese_pct = ((ese_dec or Decimal("0")) / ese_max_dec) * Decimal("100")
            if ese_pct < Decimal(str(ese_min_pct)):
                passed = False

    if not passed:
        return {
            "total_marks": total_marks,
            "max_marks": max_marks,
            "percentage": pct,
            "grade": "F",
            "grade_point": Decimal("0.00"),
            "result": "F",
            "is_passed": False,
        }

    grade, gp = map_mca_percentage_to_grade(pct)
    return {
        "total_marks": total_marks,
        "max_marks": max_marks,
        "percentage": pct,
        "grade": grade,
        "grade_point": gp,
        "result": "P",
        "is_passed": True,
    }


def compute_mca_semester_summary(graded_courses, skill_enhancement_courses):
    """
    Computes SGPA and semester status from calculated graded and MCA-SE-* courses.
    Skill enhancement courses (MCA-SE-*) are excluded from SGPA credits/points,
    but ALL graded AND MCA-SE-* courses must have result == 'P' for 'Semester PASSED'.
    """
    total_credits = sum(int(c.get("credits") or 0) for c in graded_courses)
    all_graded_evaluated = bool(graded_courses) and all(
        c.get("grade_point") is not None and c.get("result") in ("P", "F", "Ab", "CI")
        for c in graded_courses
    )

    sgpa = None
    if all_graded_evaluated and total_credits > 0:
        weighted_sum = sum(
            Decimal(str(c.get("credits") or 0)) * Decimal(str(c.get("grade_point") or 0))
            for c in graded_courses
        )
        sgpa = float((weighted_sum / Decimal(str(total_credits))).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))

    has_any_course = bool(graded_courses or skill_enhancement_courses)
    all_graded_passed = all(c.get("result") == "P" for c in graded_courses)
    all_skill_passed = all(c.get("result") == "P" for c in skill_enhancement_courses)

    semester_status = (
        "Semester PASSED"
        if (has_any_course and all_graded_passed and all_skill_passed)
        else "Semester FAILED"
    )

    return {
        "total_credits": total_credits,
        "sgpa": sgpa,
        "semester_status": semester_status,
    }


def resolve_mca_paper_meta(subject, semester_num, scheme=None):
    """
    Determines paper_mode, category label, max marks, and optional separate minimum % rules
    from Subject attributes and optional McaSchemeConfig.paper_types overrides.
    """
    code_up = str(getattr(subject, "code", "") or "").strip().upper()
    name_up = str(getattr(subject, "name", "") or "").strip().upper()
    stype_up = str(getattr(subject, "subject_type", "") or "").strip().upper()
    ev_up = str(getattr(subject, "evaluation_type", "") or "").strip().upper()

    raw_cfg = None
    if scheme and isinstance(getattr(scheme, "paper_types", None), dict):
        raw_cfg = scheme.paper_types.get(str(subject.id))

    if isinstance(raw_cfg, dict):
        category = str(raw_cfg.get("category") or stype_up or "CORE").strip().upper()
        cfg_mode = str(raw_cfg.get("paper_mode") or "").strip().upper()
        cfg_ca_max = raw_cfg.get("ca_max")
        cfg_ese_max = raw_cfg.get("ese_max")
        cfg_ca_min = raw_cfg.get("ca_min_pct")
        cfg_ese_min = raw_cfg.get("ese_min_pct")
    else:
        category = str(raw_cfg or stype_up or "CORE").strip().upper()
        cfg_mode = ""
        cfg_ca_max = None
        cfg_ese_max = None
        cfg_ca_min = None
        cfg_ese_min = None

    if cfg_mode in McaStudentMarkRecord.PaperMode.values:
        paper_mode = cfg_mode
    elif (
        code_up.startswith("MCA-SE")
        or code_up.startswith("MCASE")
        or ev_up == Subject.EvaluationType.MOOC_PASS_ONLY
        or category in ("SKILL_ENHANCEMENT", "SKILL", "AUDIT", "MOOC", "MCA-SE")
        or "SKILL ENHANCEMENT" in name_up
        or "MOOC" in name_up
        or "AUDIT" in name_up
    ):
        paper_mode = McaStudentMarkRecord.PaperMode.SKILL_ENHANCEMENT
    elif semester_num == 4 and (
        category in ("DISSERTATION", "PROJECT")
        or "DISSERTATION" in name_up
        or "PROJECT" in name_up
        or stype_up == "PROJECT"
    ):
        paper_mode = McaStudentMarkRecord.PaperMode.DISSERTATION
    elif semester_num == 4 and (
        category == "VIVA"
        or "COMPREHENSIVE" in name_up
        or "VIVA" in name_up
    ):
        paper_mode = McaStudentMarkRecord.PaperMode.VIVA
    else:
        paper_mode = McaStudentMarkRecord.PaperMode.STANDARD

    if paper_mode == McaStudentMarkRecord.PaperMode.SKILL_ENHANCEMENT:
        ca_max = Decimal("0")
        ese_max = Decimal("0")
        ca_min_pct = None
        ese_min_pct = None
    elif paper_mode == McaStudentMarkRecord.PaperMode.DISSERTATION:
        ca_max = Decimal(str(cfg_ca_max if cfg_ca_max is not None else 50))
        ese_max = Decimal(str(cfg_ese_max if cfg_ese_max is not None else 150))
        ca_min_pct = Decimal(str(cfg_ca_min if cfg_ca_min is not None else 50))
        ese_min_pct = Decimal(str(cfg_ese_min if cfg_ese_min is not None else 50))
    elif paper_mode == McaStudentMarkRecord.PaperMode.VIVA:
        ca_max = Decimal(str(cfg_ca_max if cfg_ca_max is not None else 0))
        ese_max = Decimal(str(cfg_ese_max if cfg_ese_max is not None else 50))
        ca_min_pct = Decimal(str(cfg_ca_min)) if cfg_ca_min is not None else None
        ese_min_pct = Decimal(str(cfg_ese_min)) if cfg_ese_min is not None else None
    else:
        ca_max = Decimal(str(cfg_ca_max if cfg_ca_max is not None else 50))
        ese_max = Decimal(str(cfg_ese_max if cfg_ese_max is not None else 100))
        ca_min_pct = Decimal(str(cfg_ca_min)) if cfg_ca_min is not None else None
        ese_min_pct = Decimal(str(cfg_ese_min)) if cfg_ese_min is not None else None

    return {
        "paper_mode": paper_mode,
        "category": category,
        "ca_max": ca_max,
        "ese_max": ese_max,
        "ca_min_pct": ca_min_pct,
        "ese_min_pct": ese_min_pct,
    }


def _find_mca_student_by_identifier(identifier):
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


def _get_mca_student_latest_batch_and_class(student):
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


def _resolve_teacher_assignment_for_mca_marks(user, assignment_id=None, subject_id=None, sem_num=None, batch_param=None):
    """
    Resolves (department, TeacherAssignment_or_None, AcademicClass, Subject, semester, can_edit_marks, is_primary).
    Strictly rejects non-MCA or unauthorized callers with HTTP 403.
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
        if not is_mca_pg_department(dept):
            raise PermissionDenied("MCA marks endpoint is strictly restricted to PG MCA subjects.")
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
        if not is_mca_pg_department(dept):
            raise PermissionDenied("MCA marks endpoint is strictly restricted to PG MCA subjects.")
        resolved_sem = sem_num or sub.semester_number or 1
        ac_qs = AcademicClass.objects.filter(course__department=dept, is_active=True).select_related("academic_year")
        if batch_param:
            ay = _resolve_batch_pg(batch_param)
            ac_qs = ac_qs.filter(academic_year=ay)
        yr_num = 1 if resolved_sem <= 2 else 2
        ac = ac_qs.filter(year_number=yr_num).order_by("-academic_year__start_date", "id").first() or ac_qs.first()
        if not ac:
            raise NotFound("No active PG MCA class cohort found for this subject/batch.")

    if role == CustomUser.Role.TEACHER:
        tp = TeacherProfile.objects.filter(user=user, is_active=True).first()
        if not tp:
            raise PermissionDenied("Active teacher profile required.")
        if ta and ta.teacher_id != tp.id:
            alt_ta = TeacherAssignment.objects.filter(
                teacher=tp,
                academic_class=ac,
                subject=sub,
                is_active=True,
                approval_status="APPROVED",
            ).first()
            if not alt_ta:
                raise PermissionDenied("You are not assigned to this PG MCA subject.")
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
                raise PermissionDenied("You are not assigned to this PG MCA subject.")

        if ta.approval_status and ta.approval_status != "APPROVED":
            raise PermissionDenied("This subject assignment is not yet approved.")

        sibling_count = TeacherAssignment.objects.filter(
            academic_class=ac,
            subject=sub,
            is_active=True,
            approval_status="APPROVED",
        ).count()
        is_primary = bool(ta.is_primary or sibling_count <= 1)
        can_edit_marks = is_primary
    elif role == CustomUser.Role.HOD:
        hod_dept = _resolve_hod_mca_dept(user)
        if not hod_dept or hod_dept.id != dept.id:
            raise PermissionDenied("Cross-department MCA access denied.")
        is_primary = True
        can_edit_marks = True
    elif role == CustomUser.Role.PRINCIPAL and not getattr(user, "is_superuser", False):
        is_primary = False
        can_edit_marks = False
    elif role == CustomUser.Role.ADMIN or getattr(user, "is_superuser", False) or getattr(user, "is_staff", False):
        is_primary = True
        can_edit_marks = True
    else:
        raise PermissionDenied("Unauthorized role for MCA marks.")

    if not ta:
        ta = (
            TeacherAssignment.objects.filter(
                academic_class=ac,
                subject=sub,
                is_active=True,
                approval_status="APPROVED",
            )
            .order_by("-is_primary", "id")
            .first()
        )

    return dept, ta, ac, sub, int(resolved_sem), can_edit_marks, is_primary


def _resolve_mca_marks_sheet_access(request, url_student_id=None):
    """
    Resolves (target_student, allowed_subject_ids_or_None, is_read_only, viewer_scope).
    Enforces strict IDOR & RBAC across Principal, HOD, Class Teacher, Subject Teacher, Student, and Parent.
    Returns 403 for unlinked parents, other students, unassigned teachers, or non-MCA records.
    """
    user = request.user
    if not user or not user.is_authenticated:
        raise PermissionDenied("Authentication required.")

    role = str(getattr(user, "role", "") or "").upper()
    req_student_id = (
        url_student_id
        or request.query_params.get("student_id")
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
        if not own or not is_mca_pg_department(own.department):
            raise PermissionDenied("MCA marks sheet is restricted strictly to PG MCA students.")
        if req_student_id:
            queried = _find_mca_student_by_identifier(req_student_id)
            if not queried or queried.id != own.id:
                raise PermissionDenied("Students are only permitted to view their own MCA results.")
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
            queried = _find_mca_student_by_identifier(req_student_id)
            if not queried or queried.id not in linked_by_id:
                raise PermissionDenied("Parents can only view results for their linked student(s).")
            target = queried
        else:
            primary = next((lnk for lnk in links if lnk.is_primary_contact), links[0])
            target = primary.student
        if not is_mca_pg_department(target.department):
            raise PermissionDenied("MCA marks sheet is restricted strictly to PG MCA students.")
        return target, None, True, "PARENT"

    if role == CustomUser.Role.TEACHER:
        if not req_student_id:
            raise ValidationError({"student_id": "student_id is required."})
        target = _find_mca_student_by_identifier(req_student_id)
        if not target:
            raise NotFound("Student not found.")
        if not is_mca_pg_department(target.department):
            raise PermissionDenied("Student does not belong to the PG MCA department.")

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
            raise PermissionDenied("You are not authorized to view MCA marks for this student.")
        return target, assigned_subj_ids, True, "SUBJECT_TEACHER"

    if role == CustomUser.Role.HOD:
        dept = _resolve_hod_mca_dept(user, request=request)
        if not dept or not is_mca_pg_department(dept):
            raise PermissionDenied("Access restricted strictly to PG MCA HOD.")
        if not req_student_id:
            raise ValidationError({"student_id": "student_id is required."})
        target = _find_mca_student_by_identifier(req_student_id)
        if not target:
            raise NotFound("Student not found.")
        if target.department_id != dept.id:
            raise PermissionDenied("This student does not belong to your PG MCA department.")
        return target, None, True, "HOD"

    if role == CustomUser.Role.PRINCIPAL and not getattr(user, "is_superuser", False):
        if not req_student_id:
            raise ValidationError({"student_id": "student_id is required."})
        target = _find_mca_student_by_identifier(req_student_id)
        if not target:
            raise NotFound("Student not found.")
        if not is_mca_pg_department(target.department):
            raise PermissionDenied("Student does not belong to the PG MCA department.")
        scoped = resolve_principal_scoped_department(user, request=request)
        if scoped and scoped.id != target.department_id:
            raise PermissionDenied("Student does not belong to the scoped PG MCA department.")
        return target, None, True, "PRINCIPAL"

    if role == CustomUser.Role.ADMIN or getattr(user, "is_superuser", False) or getattr(user, "is_staff", False):
        if not req_student_id:
            raise ValidationError({"student_id": "student_id is required."})
        target = _find_mca_student_by_identifier(req_student_id)
        if not target:
            raise NotFound("Student not found.")
        if not is_mca_pg_department(target.department):
            raise PermissionDenied("Student does not belong to the PG MCA department.")
        return target, None, False, "ADMIN"

    raise PermissionDenied("Unauthorized role.")


def _resolve_mca_cohort_roster_for_subject(dept, ac, sem_num, sub=None):
    """
    Returns (scheme_or_none, list_of_enrollments) for a PG MCA cohort.
    Combines cohort StudentAcademicEnrollments on `ac` and sibling batch classes in `(dept, ay)`
    so enrolled students are never truncated or missing between Year 1/Year 2 transitions,
    while honoring per-student selected_subjects when an active McaStudentEnrollment exists.
    """
    ay = ac.academic_year if ac else None
    scheme = None
    if ay:
        scheme = (
            McaSchemeConfig.objects.filter(
                department=dept,
                academic_year=ay,
                semester=sem_num,
                is_active=True,
            )
            .prefetch_related("subjects")
            .first()
        )

    batch_enr_qs = StudentAcademicEnrollment.objects.filter(
        status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
    ).select_related("student__user", "student__department", "academic_class__course__department")

    ac_enrs = list(
        batch_enr_qs.filter(academic_class=ac).order_by("roll_number", "student__admission_number", "id")
    )
    by_stu = {e.student_id: e for e in ac_enrs if e.student_id}

    if ay and dept:
        dept_batch_enrs = list(
            batch_enr_qs.filter(
                academic_class__course__department=dept,
                academic_class__academic_year=ay,
            ).order_by("-academic_class__year_number", "roll_number", "student__admission_number", "id")
        )
        for fe in dept_batch_enrs:
            if fe.student_id and fe.student_id not in by_stu:
                by_stu[fe.student_id] = fe

    mca_enr_by_stu = {}
    if scheme:
        for me in (
            McaStudentEnrollment.objects.filter(scheme=scheme)
            .exclude(status=McaStudentEnrollment.Status.WITHDRAWN)
            .prefetch_related("selected_subjects")
        ):
            mca_enr_by_stu[me.student_id] = me
            if me.student_id not in by_stu:
                fb = (
                    batch_enr_qs.filter(
                        student_id=me.student_id,
                        academic_class__course__department=dept,
                    )
                    .order_by("-academic_class__year_number", "roll_number", "id")
                    .first()
                )
                if fb:
                    by_stu[me.student_id] = fb

    enrs = sorted(
        by_stu.values(),
        key=lambda e: (str(e.roll_number or ""), str(getattr(e.student, "admission_number", "") or ""), e.id),
    )

    filtered = []
    seen = set()
    for e in enrs:
        if not e.student_id or e.student_id in seen:
            continue
        if sub is not None and e.student_id in mca_enr_by_stu:
            me = mca_enr_by_stu[e.student_id]
            selected_sub_ids = {s.id for s in me.selected_subjects.all()}
            if selected_sub_ids and sub.id not in selected_sub_ids:
                continue
        seen.add(e.student_id)
        filtered.append(e)
    return scheme, filtered


class McaSubjectMarksView(APIView):
    """
    GET  /api/pg/mca/marks/?assignment_id=... (or subject_id + semester + batch)
    POST /api/pg/mca/marks/
    Separated PG MCA CA & ESA marks entry for Subject Teachers:
      - Standard (S1-S3): CA (Max 50) + ESA (Max 100) -> Combined >= 50%
      - S4 Dissertation: CA (Max 50, >= 50%) + ESA (Max 150, >= 50%)
      - S4 Viva: Max 50 -> >= 50%
      - MCA-SE-* Skill Enhancement / Audit / MOOC: Pass/Fail ("P" / "F") excluded from SGPA
      - Shared Mix assignments enforce Primary-only marks editing
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        assignment_id = request.query_params.get("assignment_id")
        subject_id = request.query_params.get("subject_id")
        sem_param = _parse_pg_semester(request.query_params.get("semester"), required=False)
        batch_param = request.query_params.get("batch") or request.query_params.get("academic_year")

        dept, ta, ac, sub, sem_num, can_edit_marks, is_primary = _resolve_teacher_assignment_for_mca_marks(
            request.user,
            assignment_id=assignment_id,
            subject_id=subject_id,
            sem_num=sem_param,
            batch_param=batch_param,
        )

        scheme, enrs = _resolve_mca_cohort_roster_for_subject(dept, ac, sem_num, sub=sub)
        meta = resolve_mca_paper_meta(sub, sem_num, scheme=scheme)

        stu_ids = [e.student_id for e in enrs]
        marks_map = {
            mr.student_id: mr
            for mr in McaStudentMarkRecord.objects.filter(
                student_id__in=stu_ids,
                subject=sub,
                semester=sem_num,
            )
        }

        paper_mode = meta["paper_mode"]
        is_skill = paper_mode == McaStudentMarkRecord.PaperMode.SKILL_ENHANCEMENT
        ca_max = meta["ca_max"]
        ese_max = meta["ese_max"]

        roster_rows = []
        passed_count = 0
        failed_count = 0
        pending_count = 0

        for e in enrs:
            st = e.student
            u = getattr(st, "user", None)
            full_name = (u.get_full_name() or u.username) if u else (st.admission_number or str(st.id))
            rec = marks_map.get(st.id)

            eff_ca_max = rec.ca_max if rec else ca_max
            eff_ese_max = rec.ese_max if rec else ese_max
            eff_max = eff_ca_max + eff_ese_max

            if is_skill:
                sr = rec.skill_result if rec else "PENDING"
                res_code = rec.result_status if rec else "PENDING"
                passed = bool(rec and rec.is_passed)
                if res_code == "P":
                    passed_count += 1
                elif res_code in ("F", "Ab", "CI"):
                    failed_count += 1
                else:
                    pending_count += 1

                roster_rows.append({
                    "student_id": str(st.id),
                    "enrollment_id": e.id,
                    "roll_number": e.roll_number or "",
                    "admission_number": st.admission_number or "",
                    "register_number": st.register_number or "",
                    "student_name": full_name,
                    "paper_mode": paper_mode,
                    "ca_marks": None,
                    "ese_marks": None,
                    "ca_max": 0,
                    "ese_max": 0,
                    "total_marks": None,
                    "max_marks": 0,
                    "percentage": None,
                    "grade": rec.grade if rec else "",
                    "grade_point": None,
                    "skill_result": sr,
                    "result": res_code,
                    "is_passed": passed,
                    "is_absent": bool(rec.is_absent) if rec else False,
                    "is_incomplete": bool(rec.is_incomplete) if rec else False,
                    "status": rec.status if rec else "DRAFT",
                    "exam_type": rec.exam_type if rec else "R",
                    "exam_month_year": rec.exam_month_year if rec else "",
                    "reason": "Passed" if res_code == "P" else ("Failed" if res_code == "F" else res_code),
                })
            else:
                ca_val = _format_num(rec.ca_marks) if rec else None
                ese_val = _format_num(rec.ese_marks) if rec else None
                tot_val = _format_num(rec.total_marks) if rec else None
                pct_val = _format_num(rec.percentage) if rec else None
                gp_val = float(rec.grade_point) if (rec and rec.grade_point is not None) else None
                res_code = rec.result_status if rec else "PENDING"
                passed = bool(rec.is_passed) if rec else False

                if res_code == "P":
                    passed_count += 1
                    reason = "Passed"
                elif res_code in ("F", "Ab", "CI"):
                    failed_count += 1
                    if res_code == "Ab":
                        reason = "Absent"
                    elif res_code == "CI":
                        reason = "Incomplete (CI)"
                    elif paper_mode == McaStudentMarkRecord.PaperMode.DISSERTATION:
                        ca_ok = rec.ca_marks is not None and eff_ca_max > 0 and (rec.ca_marks / eff_ca_max * 100) >= 50
                        ese_ok = rec.ese_marks is not None and eff_ese_max > 0 and (rec.ese_marks / eff_ese_max * 100) >= 50
                        if not ca_ok:
                            reason = "< 50% CA"
                        elif not ese_ok:
                            reason = "< 50% ESA"
                        else:
                            reason = "< 50% Total"
                    else:
                        reason = "< 50% Total"
                else:
                    pending_count += 1
                    reason = "Awaiting ESA" if (rec and rec.ca_marks is not None and rec.ese_marks is None and eff_ese_max > 0) else "Pending"

                roster_rows.append({
                    "student_id": str(st.id),
                    "enrollment_id": e.id,
                    "roll_number": e.roll_number or "",
                    "admission_number": st.admission_number or "",
                    "register_number": st.register_number or "",
                    "student_name": full_name,
                    "paper_mode": paper_mode,
                    "ca_marks": ca_val,
                    "ese_marks": ese_val,
                    "ca_max": _format_num(eff_ca_max),
                    "ese_max": _format_num(eff_ese_max),
                    "total_marks": tot_val,
                    "max_marks": _format_num(eff_max),
                    "percentage": pct_val,
                    "grade": rec.grade if rec else "",
                    "grade_point": gp_val,
                    "skill_result": "PENDING",
                    "result": res_code,
                    "is_passed": passed,
                    "is_absent": bool(rec.is_absent) if rec else False,
                    "is_incomplete": bool(rec.is_incomplete) if rec else False,
                    "status": rec.status if rec else "DRAFT",
                    "exam_type": rec.exam_type if rec else "R",
                    "exam_month_year": rec.exam_month_year if rec else "",
                    "reason": reason,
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
                "category": meta["category"],
                "paper_mode": paper_mode,
            },
            "paper_mode": paper_mode,
            "rules": {
                "ca_max": _format_num(ca_max),
                "ese_max": _format_num(ese_max),
                "total_max": _format_num(ca_max + ese_max),
                "ca_min_pct": _format_num(meta["ca_min_pct"]),
                "ese_min_pct": _format_num(meta["ese_min_pct"]),
                "pass_total_pct": 50 if not is_skill else None,
                "is_skill_enhancement": is_skill,
                "is_dissertation": paper_mode == McaStudentMarkRecord.PaperMode.DISSERTATION,
                "is_viva": paper_mode == McaStudentMarkRecord.PaperMode.VIVA,
                "separate_ca_ese_min": paper_mode == McaStudentMarkRecord.PaperMode.DISSERTATION,
            },
            "permissions": {
                "can_edit_marks": can_edit_marks,
                "is_primary": is_primary,
                "read_only_reason": "" if can_edit_marks else (
                    "Only the Primary assigned faculty can enter marks for this shared Mix subject."
                    if not is_primary
                    else "View-only access."
                ),
            },
            "summary": {
                "total_students": len(roster_rows),
                "passed_count": passed_count,
                "failed_count": failed_count,
                "pending_count": pending_count,
            },
            "students": roster_rows,
        }, status=status.HTTP_200_OK)

    def post(self, request):
        data = request.data or {}
        assignment_id = data.get("assignment_id")
        subject_id = data.get("subject_id")
        sem_param = _parse_pg_semester(data.get("semester"), required=False)
        batch_param = data.get("batch") or data.get("academic_year")
        entry_mode = str(data.get("entry_mode") or "ALL").strip().upper()
        if entry_mode not in ("CA", "ESA", "ALL"):
            raise ValidationError({"entry_mode": "entry_mode must be CA, ESA, or ALL."})

        req_status = str(data.get("status") or "DRAFT").strip().upper()
        if req_status not in (
            McaStudentMarkRecord.RecordStatus.DRAFT,
            McaStudentMarkRecord.RecordStatus.SUBMITTED,
        ):
            raise ValidationError({"status": "status must be DRAFT or SUBMITTED."})

        dept, ta, ac, sub, sem_num, can_edit_marks, is_primary = _resolve_teacher_assignment_for_mca_marks(
            request.user,
            assignment_id=assignment_id,
            subject_id=subject_id,
            sem_num=sem_param,
            batch_param=batch_param,
        )
        if not can_edit_marks:
            raise PermissionDenied(
                "Only the Primary assigned faculty can save marks for this PG MCA subject."
            )

        entries = data.get("entries")
        if not isinstance(entries, list) or not entries:
            raise ValidationError({"entries": "A non-empty list of student mark entries is required."})

        scheme, enrs = _resolve_mca_cohort_roster_for_subject(dept, ac, sem_num, sub=sub)
        meta = resolve_mca_paper_meta(sub, sem_num, scheme=scheme)
        paper_mode = meta["paper_mode"]
        is_skill = paper_mode == McaStudentMarkRecord.PaperMode.SKILL_ENHANCEMENT

        # Optional per-subject max overrides supplied explicitly if allowed
        ca_max = _to_decimal_or_none(data.get("ca_max"), "ca_max")
        ese_max = _to_decimal_or_none(data.get("ese_max"), "ese_max")
        eff_ca_max = ca_max if (ca_max is not None and not is_skill) else meta["ca_max"]
        eff_ese_max = ese_max if (ese_max is not None and not is_skill) else meta["ese_max"]

        roster_by_id = {str(e.student_id): e.student for e in enrs}
        existing_map = {
            str(mr.student_id): mr
            for mr in McaStudentMarkRecord.objects.filter(
                student_id__in=list(roster_by_id.keys()),
                subject=sub,
                semester=sem_num,
            )
        }

        saved_count = 0
        with transaction.atomic():
            for idx, item in enumerate(entries):
                if not isinstance(item, dict):
                    raise ValidationError({"entries": f"Entry at index {idx} must be an object."})
                sid = str(item.get("student_id") or "").strip()
                student = roster_by_id.get(sid)
                if not student:
                    raise ValidationError({
                        "entries": f"Student '{sid}' is not enrolled in this PG MCA class cohort."
                    })

                rec = existing_map.get(sid) or McaStudentMarkRecord(
                    student=student,
                    subject=sub,
                    semester=sem_num,
                )
                rec.academic_class = ac
                rec.scheme = scheme
                rec.teacher_assignment = ta
                rec.paper_mode = paper_mode
                rec.ca_max = eff_ca_max
                rec.ese_max = eff_ese_max
                rec.ca_min_pct = meta["ca_min_pct"]
                rec.ese_min_pct = meta["ese_min_pct"]
                rec.entered_by = request.user
                rec.status = req_status
                if "exam_type" in item and str(item.get("exam_type") or "").strip().upper() in ("R", "S"):
                    rec.exam_type = str(item.get("exam_type")).strip().upper()
                if "exam_month_year" in item:
                    rec.exam_month_year = str(item.get("exam_month_year") or "").strip()[:40]

                if is_skill:
                    sr = str(item.get("skill_result") or item.get("result") or "PENDING").strip().upper()
                    if sr not in ("PENDING", "P", "F", "PASS", "PASSED", "FAIL", "FAILED"):
                        raise ValidationError({
                            "entries": f"Invalid skill_result '{sr}' for MCA-SE course."
                        })
                    if sr in ("P", "PASS", "PASSED"):
                        rec.skill_result = McaStudentMarkRecord.SkillResult.PASSED
                    elif sr in ("F", "FAIL", "FAILED"):
                        rec.skill_result = McaStudentMarkRecord.SkillResult.FAILED
                    else:
                        rec.skill_result = McaStudentMarkRecord.SkillResult.PENDING
                    rec.is_absent = bool(item.get("is_absent", False))
                    rec.is_incomplete = bool(item.get("is_incomplete", False))
                else:
                    if "is_absent" in item:
                        rec.is_absent = bool(item.get("is_absent"))
                    if "is_incomplete" in item:
                        rec.is_incomplete = bool(item.get("is_incomplete"))

                    if entry_mode in ("CA", "ALL") and "ca_marks" in item:
                        ca_val = _to_decimal_or_none(item.get("ca_marks"), "ca_marks")
                        if ca_val is not None and (ca_val < Decimal("0") or ca_val > eff_ca_max):
                            raise ValidationError({
                                "entries": f"CA marks ({ca_val}) for {student.admission_number or sid} must be between 0 and {eff_ca_max}."
                            })
                        # Preserve existing CA value if absent toggle was checked without passing a replacement score
                        if not (rec.is_absent and ca_val is None and item.get("preserve_when_absent")):
                            rec.ca_marks = ca_val

                    if entry_mode in ("ESA", "ALL") and "ese_marks" in item:
                        ese_val = _to_decimal_or_none(item.get("ese_marks"), "ese_marks")
                        if ese_val is not None and (ese_val < Decimal("0") or ese_val > eff_ese_max):
                            raise ValidationError({
                                "entries": f"ESA marks ({ese_val}) for {student.admission_number or sid} must be between 0 and {eff_ese_max}."
                            })
                        if not (rec.is_absent and ese_val is None and item.get("preserve_when_absent")):
                            rec.ese_marks = ese_val

                rec.save()
                saved_count += 1

        return Response({
            "saved_count": saved_count,
            "status": req_status,
            "entry_mode": entry_mode,
            "detail": (
                f"Submitted {saved_count} MCA {entry_mode if entry_mode != 'ALL' else ''} mark(s)."
                if req_status == McaStudentMarkRecord.RecordStatus.SUBMITTED
                else f"Saved {saved_count} MCA {entry_mode if entry_mode != 'ALL' else ''} draft mark(s)."
            ),
        }, status=status.HTTP_200_OK)


def _resolve_mca_subjects_for_semester(dept, batch_ay, sem_num, ac, existing_records):
    """
    Collects ordered (Subject, category, scheme_or_None) for a PG MCA student's semester:
      1. Active McaSchemeConfig subjects (with paper_types order/metadata)
      2. Active CourseBasketItem fallback if no McaSchemeConfig exists
      3. Any subject present in existing McaStudentMarkRecord rows
    """
    scheme = None
    ordered = {}

    if batch_ay:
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
            pt = scheme.paper_types if isinstance(scheme.paper_types, dict) else {}
            for sub in sorted(scheme.subjects.all(), key=lambda s: (s.code or "", s.id)):
                if not sub.is_active:
                    continue
                raw_cat = pt.get(str(sub.id))
                cat = raw_cat.get("category") if isinstance(raw_cat, dict) else (raw_cat or sub.subject_type or "CORE")
                ordered[sub.id] = (sub, str(cat).upper())

    if not ordered and ac:
        basket_items = (
            CourseBasketItem.objects.filter(
                course_basket__academic_class=ac,
                course_basket__semester_number=sem_num,
                course_basket__is_active=True,
                is_active=True,
            )
            .select_related("subject")
            .order_by("subject__code", "id")
        )
        for bi in basket_items:
            if bi.subject and bi.subject.is_active and bi.subject_id not in ordered:
                ordered[bi.subject_id] = (bi.subject, bi.paper_type or bi.subject.subject_type or "CORE")

    for rec in existing_records:
        if rec.subject_id not in ordered:
            ordered[rec.subject_id] = (rec.subject, rec.subject.subject_type or "CORE")

    return scheme, list(ordered.values())


class McaSemesterResultView(APIView):
    """
    GET /api/pg/mca/results/<str:student_id>/<int:semester>/
    GET /api/pg/mca/results/?student_id=...&semester=...
    Returns isolated PG MCA Semester Grade Memorandum:
      - student_info
      - graded_courses
      - skill_enhancement_courses (MCA-SE-* excluded from SGPA/credits)
      - total_credits
      - sgpa
      - semester_status ('Semester PASSED' | 'Semester FAILED')
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, student_id=None, semester=None):
        target, allowed_subject_ids, is_read_only, viewer_scope = _resolve_mca_marks_sheet_access(
            request,
            url_student_id=student_id,
        )

        raw_sem = semester if semester is not None else request.query_params.get("semester")
        enr, ac, batch_ay = _get_mca_student_latest_batch_and_class(target)

        if raw_sem is not None and str(raw_sem).strip() != "":
            sem_num = _parse_pg_semester(raw_sem, required=True)
        else:
            sem_num = int(getattr(ac, "current_semester", None) or 1)
            sem_num = min(max(sem_num, 1), 4)

        dept = target.department
        u = getattr(target, "user", None)
        student_name = (u.get_full_name() or u.username) if u else (target.admission_number or str(target.id))

        sem_records = list(
            McaStudentMarkRecord.objects.filter(student=target, semester=sem_num)
            .select_related("subject")
            .order_by("subject__code", "id")
        )
        marks_by_subj = {rec.subject_id: rec for rec in sem_records}

        scheme, subj_pairs = _resolve_mca_subjects_for_semester(dept, batch_ay, sem_num, ac, sem_records)

        graded_courses = []
        skill_enhancement_courses = []

        for sub, _cat in subj_pairs:
            if allowed_subject_ids is not None and sub.id not in allowed_subject_ids:
                continue

            rec = marks_by_subj.get(sub.id)
            meta = resolve_mca_paper_meta(sub, sem_num, scheme=scheme)
            paper_mode = rec.paper_mode if rec else meta["paper_mode"]
            ca_max = rec.ca_max if rec else meta["ca_max"]
            ese_max = rec.ese_max if rec else meta["ese_max"]

            if rec:
                calc = compute_mca_course_result(
                    paper_mode=paper_mode,
                    ca_marks=rec.ca_marks,
                    ese_marks=rec.ese_marks,
                    ca_max=ca_max,
                    ese_max=ese_max,
                    ca_min_pct=rec.ca_min_pct if rec.ca_min_pct is not None else meta["ca_min_pct"],
                    ese_min_pct=rec.ese_min_pct if rec.ese_min_pct is not None else meta["ese_min_pct"],
                    is_absent=rec.is_absent,
                    is_incomplete=rec.is_incomplete,
                    skill_result=rec.skill_result,
                )
            else:
                calc = compute_mca_course_result(
                    paper_mode=paper_mode,
                    ca_max=ca_max,
                    ese_max=ese_max,
                    ca_min_pct=meta["ca_min_pct"],
                    ese_min_pct=meta["ese_min_pct"],
                )

            course_row = {
                "subject_id": sub.id,
                "course_code": sub.code,
                "course_name": sub.name,
                "category": meta["category"],
                "paper_mode": paper_mode,
                "credits": int(sub.credits or 0),
                "ca_marks": _format_num(rec.ca_marks) if rec else None,
                "ca_max": _format_num(ca_max),
                "ese_marks": _format_num(rec.ese_marks) if rec else None,
                "ese_max": _format_num(ese_max),
                "marks_awarded": _format_num(calc["total_marks"]),
                "max_marks": _format_num(calc["max_marks"]),
                "percentage": float(calc["percentage"]) if calc["percentage"] is not None else None,
                "grade": calc["grade"] or (calc["result"] if calc["result"] in ("Ab", "CI") else ""),
                "grade_point": float(calc["grade_point"]) if calc["grade_point"] is not None else None,
                "result": calc["result"],
                "is_passed": calc["is_passed"],
                "is_absent": bool(rec.is_absent) if rec else False,
                "is_incomplete": bool(rec.is_incomplete) if rec else False,
                "exam_type": rec.exam_type if rec else "R",
                "exam_month_year": rec.exam_month_year if rec else "",
                "status": rec.status if rec else "PENDING",
            }

            if paper_mode == McaStudentMarkRecord.PaperMode.SKILL_ENHANCEMENT:
                skill_enhancement_courses.append(course_row)
            else:
                graded_courses.append(course_row)

        summary = compute_mca_semester_summary(graded_courses, skill_enhancement_courses)

        # Available semesters up to current cohort semester (minimum 1, max 4)
        curr_sem = int(getattr(ac, "current_semester", None) or sem_num or 1)
        curr_sem = min(max(curr_sem, 1), 4)
        recorded_sems = set(
            McaStudentMarkRecord.objects.filter(student=target).values_list("semester", flat=True)
        )
        max_avail = max([curr_sem, sem_num, *(list(recorded_sems) or [1])])
        max_avail = min(max_avail, 4)

        student_info = {
            "student_id": str(target.id),
            "name": student_name,
            "full_name": student_name,
            "admission_number": target.admission_number or "",
            "register_number": target.register_number or "",
            "roll_number": (enr.roll_number if enr else "") or "",
            "department_id": dept.id if dept else None,
            "department_code": dept.code if dept else "MCA",
            "department_name": dept.name if dept else "MCA",
            "programme": (target.course.name if target.course else None) or (dept.name if dept else "Master of Computer Applications"),
            "batch": ac.academic_year.name if (ac and ac.academic_year) else "",
            "class_name": str(ac) if ac else "",
            "semester": sem_num,
            "current_semester": curr_sem,
            "academic_level": AcademicLevel.PG,
            "email": getattr(target, "email", None) or (u.email if u else "") or "",
            "phone": getattr(target, "phone_number", None) or getattr(target, "phone", None) or (u.phone_number if u else "") or "",
        }

        return Response({
            "viewer_scope": viewer_scope,
            "is_read_only": is_read_only,
            "is_partial_subject_teacher_view": allowed_subject_ids is not None,
            "semester": sem_num,
            "available_semesters": list(range(1, max_avail + 1)),
            "student_info": student_info,
            "graded_courses": graded_courses,
            "skill_enhancement_courses": skill_enhancement_courses,
            "total_credits": summary["total_credits"],
            "sgpa": summary["sgpa"],
            "semester_status": summary["semester_status"],
        }, status=status.HTTP_200_OK)


MCA_SEMESTER_META = {
    1: {
        "title": "Semester 1",
        "subtitle": "Core, Practical & Skill Enhancement Courses (MCA-SE Excluded from SGPA)",
    },
    2: {
        "title": "Semester 2",
        "subtitle": "Core, Practical, Elective & Skill Enhancement Courses (MCA-SE Excluded from SGPA)",
    },
    3: {
        "title": "Semester 3",
        "subtitle": "Core, Electives, Mini Project & Skill Enhancement Courses (MCA-SE Excluded from SGPA)",
    },
    4: {
        "title": "Semester 4",
        "subtitle": "Dissertation Work (CA 50 + ESA 150 = 200 · Dual >= 50%) & Comprehensive Course Viva (50)",
    },
}


class McaProgressReportView(APIView):
    """
    GET /api/pg/mca/progress-report/?student_id=...
    GET /api/pg/mca/progress-report/<str:student_id>/
    Single-source-of-truth PG MCA Consolidated S1-S4 Academic Progress Report:
      - Student identity, enrollment, personal/contact & guardian metadata
      - S1-S4 semester breakdowns using the exact same compute_mca_course_result & compute_mca_semester_summary logic
      - Consistent consolidated Overall CGPA, Completed Sems, Avg Attendance, and Total Marks
      - Strict RBAC & IDOR protection for Principal, HOD, Class Teacher, Subject Teacher, Student, and Parent
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, student_id=None):
        target, allowed_subject_ids, is_read_only, viewer_scope = _resolve_mca_marks_sheet_access(
            request,
            url_student_id=student_id,
        )

        enr, ac, batch_ay = _get_mca_student_latest_batch_and_class(target)
        dept = target.department
        u = getattr(target, "user", None)
        student_name = (u.get_full_name() or u.username) if u else (target.admission_number or str(target.id))

        all_records = list(
            McaStudentMarkRecord.objects.filter(student=target)
            .select_related("subject")
            .order_by("semester", "subject__code", "id")
        )
        recs_by_sem = {1: [], 2: [], 3: [], 4: []}
        marks_by_sem_subj = {}
        for mr in all_records:
            if mr.semester in recs_by_sem:
                recs_by_sem[mr.semester].append(mr)
            marks_by_sem_subj[(mr.semester, mr.subject_id)] = mr

        semester_blocks = []
        grand_obtained = Decimal("0")
        grand_max = Decimal("0")
        grand_weighted_gp = Decimal("0")
        grand_evaluated_credits = 0
        grand_all_credits = 0
        completed_semesters_count = 0
        has_any_numeric_marks = False

        for sem_num in (1, 2, 3, 4):
            sem_recs = recs_by_sem[sem_num]
            scheme, subj_pairs = _resolve_mca_subjects_for_semester(dept, batch_ay, sem_num, ac, sem_recs)

            graded_courses = []
            skill_enhancement_courses = []
            sem_obtained = Decimal("0")
            sem_max = Decimal("0")
            sem_has_marks = False

            for sub, _cat in subj_pairs:
                if allowed_subject_ids is not None and sub.id not in allowed_subject_ids:
                    continue

                rec = marks_by_sem_subj.get((sem_num, sub.id))
                meta = resolve_mca_paper_meta(sub, sem_num, scheme=scheme)
                paper_mode = rec.paper_mode if rec else meta["paper_mode"]
                ca_max = rec.ca_max if rec else meta["ca_max"]
                ese_max = rec.ese_max if rec else meta["ese_max"]

                if rec:
                    calc = compute_mca_course_result(
                        paper_mode=paper_mode,
                        ca_marks=rec.ca_marks,
                        ese_marks=rec.ese_marks,
                        ca_max=ca_max,
                        ese_max=ese_max,
                        ca_min_pct=rec.ca_min_pct if rec.ca_min_pct is not None else meta["ca_min_pct"],
                        ese_min_pct=rec.ese_min_pct if rec.ese_min_pct is not None else meta["ese_min_pct"],
                        is_absent=rec.is_absent,
                        is_incomplete=rec.is_incomplete,
                        skill_result=rec.skill_result,
                    )
                else:
                    calc = compute_mca_course_result(
                        paper_mode=paper_mode,
                        ca_max=ca_max,
                        ese_max=ese_max,
                        ca_min_pct=meta["ca_min_pct"],
                        ese_min_pct=meta["ese_min_pct"],
                    )

                course_row = {
                    "subject_id": sub.id,
                    "course_code": sub.code,
                    "course_name": sub.name,
                    "category": meta["category"],
                    "paper_mode": paper_mode,
                    "credits": int(sub.credits or 0),
                    "ca_marks": _format_num(rec.ca_marks) if rec else None,
                    "ca_max": _format_num(ca_max),
                    "ese_marks": _format_num(rec.ese_marks) if rec else None,
                    "ese_max": _format_num(ese_max),
                    "marks_awarded": _format_num(calc["total_marks"]),
                    "max_marks": _format_num(calc["max_marks"]),
                    "percentage": float(calc["percentage"]) if calc["percentage"] is not None else None,
                    "grade": calc["grade"] or (calc["result"] if calc["result"] in ("Ab", "CI") else ""),
                    "grade_point": float(calc["grade_point"]) if calc["grade_point"] is not None else None,
                    "exam_type": rec.exam_type if rec else "R",
                    "exam_month_year": rec.exam_month_year if rec else "",
                    "result": calc["result"],
                    "is_passed": calc["is_passed"],
                    "is_absent": bool(rec.is_absent) if rec else False,
                    "is_incomplete": bool(rec.is_incomplete) if rec else False,
                    "status": rec.status if rec else "PENDING",
                }

                if paper_mode == McaStudentMarkRecord.PaperMode.SKILL_ENHANCEMENT:
                    skill_enhancement_courses.append(course_row)
                else:
                    graded_courses.append(course_row)
                    course_max_dec = Decimal(str(calc["max_marks"] or 0))
                    sem_max += course_max_dec
                    if calc["total_marks"] is not None:
                        sem_has_marks = True
                        sem_obtained += Decimal(str(calc["total_marks"]))

            summary = compute_mca_semester_summary(graded_courses, skill_enhancement_courses)
            has_courses = bool(graded_courses or skill_enhancement_courses)
            all_evaluated = has_courses and all(
                c["result"] in ("P", "F", "Ab", "CI")
                for c in [*graded_courses, *skill_enhancement_courses]
            )
            if all_evaluated:
                completed_semesters_count += 1

            grand_max += sem_max
            if sem_has_marks:
                has_any_numeric_marks = True
                grand_obtained += sem_obtained

            grand_all_credits += summary["total_credits"]
            for gc in graded_courses:
                if gc["grade_point"] is not None and gc["credits"] > 0:
                    grand_evaluated_credits += gc["credits"]
                    grand_weighted_gp += Decimal(str(gc["credits"])) * Decimal(str(gc["grade_point"]))

            sem_meta = MCA_SEMESTER_META[sem_num]
            sem_pct = (
                round(float(sem_obtained) / float(sem_max) * 100, 2)
                if sem_max > 0 and sem_has_marks
                else None
            )

            semester_blocks.append({
                "semester": sem_num,
                "title": sem_meta["title"],
                "subtitle": sem_meta["subtitle"],
                "graded_courses": graded_courses,
                "skill_enhancement_courses": skill_enhancement_courses,
                "total_credits": summary["total_credits"],
                "sgpa": summary["sgpa"],
                "semester_status": summary["semester_status"] if all_evaluated else "Pending",
                "is_completed": all_evaluated,
                "obtained_total": _format_num(sem_obtained) if sem_has_marks else None,
                "max_total": _format_num(sem_max) or 0,
                "percentage": sem_pct,
            })

        cgpa_val = (
            float((grand_weighted_gp / Decimal(str(grand_evaluated_credits))).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
            if grand_evaluated_credits > 0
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

        curr_sem = min(max(int(getattr(ac, "current_semester", None) or 1), 1), 4)
        all_sem_evaluated = all(b["is_completed"] or (not b["graded_courses"] and not b["skill_enhancement_courses"]) for b in semester_blocks)
        any_backlog = any(
            c["result"] in ("F", "Ab", "CI")
            for b in semester_blocks
            for c in [*b["graded_courses"], *b["skill_enhancement_courses"]]
        )
        if any_backlog:
            overall_status = "FAILED"
        elif completed_semesters_count > 0 and all_sem_evaluated:
            overall_status = "PASSED"
        else:
            overall_status = "IN PROGRESS"

        return Response({
            "viewer_scope": viewer_scope,
            "is_read_only": is_read_only,
            "is_subject_teacher_scoped": allowed_subject_ids is not None,
            "student": {
                "id": str(target.id),
                "full_name": student_name,
                "admission_number": target.admission_number or "",
                "roll_number": (enr.roll_number if enr else "") or "",
                "register_number": target.register_number or "",
                "university_reg_no": target.register_number or "",
                "department_id": dept.id if dept else None,
                "department_code": dept.code if dept else "MCA",
                "department_name": dept.name if dept else "Master of Computer Applications",
                "course_name": (target.course.name if target.course else None) or "Master of Computer Applications",
                "academic_level": AcademicLevel.PG,
                "batch_name": batch_ay.name if batch_ay else "",
                "current_semester": curr_sem,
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
                "guardian_relationship": guardian_link.relationship_type if guardian_link else "",
                "guardian_phone": guardian_phone,
                "guardian_email": guardian_email,
            },
            "semesters": semester_blocks,
            "consolidated": {
                "cgpa": cgpa_val,
                "completed_semesters_count": completed_semesters_count,
                "avg_attendance_pct": avg_attendance_pct,
                "obtained_total": _format_num(grand_obtained) if has_any_numeric_marks else None,
                "max_total": _format_num(grand_max) or 0,
                "total_credits": grand_all_credits,
                "evaluated_credits": grand_evaluated_credits,
                "overall_status": overall_status,
            },
        }, status=status.HTTP_200_OK)


class McaProgressStudentsView(APIView):
    """
    GET /api/pg/mca/progress-students/
    Role-scoped student & batch list for PG MCA Progress Report / Result Sheet explorers
    (Principal, HOD, Class Teacher, and Subject Teacher). Rejects Student/Parent/non-MCA roles.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        role = str(getattr(user, "role", "") or "").upper()
        req_scope = str(request.query_params.get("scope") or "").strip().lower()
        batch_param = request.query_params.get("batch") or request.query_params.get("academic_year")

        mca_depts = [
            d for d in Department.objects.filter(is_active=True, academic_level=AcademicLevel.PG)
            if is_mca_pg_department(d)
        ]
        if not mca_depts:
            raise NotFound("No active PG MCA department is configured.")

        dept = None
        viewer_role = role
        allowed_class_ids = None

        if role == CustomUser.Role.PRINCIPAL and not getattr(user, "is_superuser", False):
            scoped = resolve_principal_scoped_department(user, request=request)
            if scoped:
                if not is_mca_pg_department(scoped):
                    raise PermissionDenied("PG MCA Progress Report is restricted to the MCA department.")
                dept = scoped
            else:
                dept = mca_depts[0]
        elif role == CustomUser.Role.ADMIN or getattr(user, "is_superuser", False) or getattr(user, "is_staff", False):
            dept = mca_depts[0]
        elif role == CustomUser.Role.HOD:
            dept = _resolve_hod_mca_dept(user, request=request)
            if not dept or not is_mca_pg_department(dept):
                raise PermissionDenied("Access restricted strictly to PG MCA HOD.")
        elif role == CustomUser.Role.TEACHER:
            tp = TeacherProfile.objects.filter(user=user, is_active=True).first()
            if not tp:
                raise PermissionDenied("Active teacher profile required.")
            ct_ids = set(
                ClassTeacherAssignment.objects.filter(
                    faculty=user,
                    academic_class__course__department__in=mca_depts,
                    academic_class__is_active=True,
                ).values_list("academic_class_id", flat=True)
            ) | set(
                AcademicClass.objects.filter(
                    class_teacher=tp,
                    course__department__in=mca_depts,
                    is_active=True,
                ).values_list("id", flat=True)
            )
            if ct_ids and req_scope != "subject_teacher":
                viewer_role = "CLASS_TEACHER"
                allowed_class_ids = ct_ids
                first_ac = AcademicClass.objects.select_related("course__department").filter(id__in=ct_ids).first()
                dept = first_ac.course.department if first_ac else mca_depts[0]
            else:
                ta_class_ids = set(
                    TeacherAssignment.objects.filter(
                        teacher=tp,
                        is_active=True,
                        approval_status="APPROVED",
                        academic_class__course__department__in=mca_depts,
                        academic_class__is_active=True,
                    ).values_list("academic_class_id", flat=True)
                )
                if not ta_class_ids:
                    raise PermissionDenied("You have no active PG MCA class or subject assignments.")
                viewer_role = "SUBJECT_TEACHER"
                allowed_class_ids = ta_class_ids
                first_ac = AcademicClass.objects.select_related("course__department").filter(id__in=ta_class_ids).first()
                dept = first_ac.course.department if first_ac else mca_depts[0]
        else:
            raise PermissionDenied("Students and parents should open their own PG MCA result sheet directly.")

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


class McaSubjectRosterView(APIView):
    """
    GET /api/pg/mca/roster/?assignment_id=...
    Isolated PG MCA Subject Teacher Students Tab roster:
      - Resolves all enrolled PG MCA students for the assigned subject, academic_batch, and semester
      - Supports Primary and Mix Co-Teacher allocations
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        assignment_id = request.query_params.get("assignment_id")
        subject_id = request.query_params.get("subject_id")
        sem_param = _parse_pg_semester(request.query_params.get("semester"), required=False)
        batch_param = request.query_params.get("batch") or request.query_params.get("academic_year")

        dept, ta, ac, sub, sem_num, can_edit_marks, is_primary = _resolve_teacher_assignment_for_mca_marks(
            request.user,
            assignment_id=assignment_id,
            subject_id=subject_id,
            sem_num=sem_param,
            batch_param=batch_param,
        )

        scheme, enrs = _resolve_mca_cohort_roster_for_subject(dept, ac, sem_num, sub=sub)
        stu_ids = [e.student_id for e in enrs if e.student_id]

        # Attendance counts per student across active sessions for this subject/class
        att_rows = AttendanceRecord.objects.filter(
            enrollment__student_id__in=stu_ids,
            session__assignment__subject=sub,
            session__assignment__academic_class=ac,
        ).values("enrollment__student_id").annotate(
            total=Count("id"),
            attended=Count(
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
        att_by_stu = {str(r["enrollment__student_id"]): r for r in att_rows}

        roster_out = []
        pcts = []
        for e in enrs:
            st = e.student
            u = getattr(st, "user", None)
            full_name = (u.get_full_name() or u.username) if u else (st.admission_number or str(st.id))
            sid_str = str(st.id)
            att = att_by_stu.get(sid_str)
            tot_sess = int(att["total"]) if att else 0
            att_sess = int(att["attended"]) if att else 0
            att_pct = round((att_sess / tot_sess) * 100, 1) if tot_sess > 0 else None
            if att_pct is not None:
                pcts.append(att_pct)

            stu_dept = getattr(st, "department", None) or dept
            roster_out.append({
                "enrollment_id": e.id,
                "student_uuid": sid_str,
                "student_id": sid_str,
                "admission_number": st.admission_number or "",
                "register_number": st.register_number or "",
                "roll_number": e.roll_number or st.admission_number or "",
                "name": full_name,
                "email": getattr(u, "email", "") if u else "",
                "department_code": getattr(stu_dept, "code", "MCA") or "MCA",
                "department_name": getattr(stu_dept, "name", "MCA") or "MCA",
                "academic_level": AcademicLevel.PG,
                "attendance_percentage": att_pct,
                "sessions_attended": att_sess,
                "total_sessions": tot_sess,
            })

        avg_att = round(sum(pcts) / len(pcts), 1) if pcts else None
        sibling_count = TeacherAssignment.objects.filter(
            academic_class=ac,
            subject=sub,
            is_active=True,
            approval_status="APPROVED",
        ).count()

        return Response({
            "assignment_id": ta.id if ta else None,
            "academic_class_id": ac.id if ac else None,
            "academic_class_name": str(ac) if ac else "",
            "batch_name": ac.academic_year.name if (ac and ac.academic_year) else "",
            "semester": sem_num,
            "subject": {
                "id": sub.id,
                "code": sub.code,
                "name": sub.name,
                "credits": sub.credits,
            },
            "is_primary": is_primary,
            "is_shared_subject": sibling_count > 1,
            "can_edit_marks": can_edit_marks,
            "average_attendance": avg_att,
            "roster": roster_out,
        }, status=status.HTTP_200_OK)


class McaAssessmentView(APIView):
    """
    GET    /api/pg/mca/assessments/?assignment_id=...&kind=ASSIGNMENT|MODEL_EXAM
    POST   /api/pg/mca/assessments/
    DELETE /api/pg/mca/assessments/?assignment_id=...&kind=ASSIGNMENT|MODEL_EXAM
    Isolated PG MCA Assignments & Model Exam marks entry endpoint.
    """
    permission_classes = [IsAuthenticated]

    def _parse_kind(self, raw):
        k = str(raw or McaAssessmentRecord.Kind.ASSIGNMENT).strip().upper()
        if k not in (McaAssessmentRecord.Kind.ASSIGNMENT, McaAssessmentRecord.Kind.MODEL_EXAM):
            raise ValidationError({"kind": "kind must be ASSIGNMENT or MODEL_EXAM."})
        return k

    def get(self, request):
        assignment_id = request.query_params.get("assignment_id")
        subject_id = request.query_params.get("subject_id")
        sem_param = _parse_pg_semester(request.query_params.get("semester"), required=False)
        batch_param = request.query_params.get("batch") or request.query_params.get("academic_year")
        kind = self._parse_kind(request.query_params.get("kind"))

        dept, ta, ac, sub, sem_num, can_edit_marks, is_primary = _resolve_teacher_assignment_for_mca_marks(
            request.user,
            assignment_id=assignment_id,
            subject_id=subject_id,
            sem_num=sem_param,
            batch_param=batch_param,
        )

        scheme, enrs = _resolve_mca_cohort_roster_for_subject(dept, ac, sem_num, sub=sub)
        stu_ids = [e.student_id for e in enrs if e.student_id]
        recs = list(
            McaAssessmentRecord.objects.filter(
                student_id__in=stu_ids,
                subject=sub,
                semester=sem_num,
                kind=kind,
            )
        )
        rec_by_stu = {str(r.student_id): r for r in recs}

        default_max = 20 if kind == McaAssessmentRecord.Kind.ASSIGNMENT else 50
        sample = recs[0] if recs else None
        meta_max = _format_num(sample.max_marks) if sample else default_max

        students_out = []
        for e in enrs:
            st = e.student
            u = getattr(st, "user", None)
            full_name = (u.get_full_name() or u.username) if u else (st.admission_number or str(st.id))
            sid_str = str(st.id)
            rec = rec_by_stu.get(sid_str)
            m_obt = _format_num(rec.marks_obtained) if (rec and rec.marks_obtained is not None) else None
            max_m = _format_num(rec.max_marks) if rec else meta_max
            pct = (
                round((float(rec.marks_obtained) / float(rec.max_marks)) * 100, 1)
                if (rec and rec.marks_obtained is not None and rec.max_marks and not rec.is_absent)
                else None
            )
            students_out.append({
                "student_id": sid_str,
                "student_uuid": sid_str,
                "enrollment_id": e.id,
                "roll_number": e.roll_number or st.admission_number or "",
                "admission_number": st.admission_number or "",
                "register_number": st.register_number or "",
                "student_name": full_name,
                "marks_obtained": m_obt,
                "max_marks": max_m,
                "percentage": pct,
                "submission_status": rec.submission_status if rec else ("Present" if kind == McaAssessmentRecord.Kind.MODEL_EXAM else "Pending"),
                "is_absent": bool(rec.is_absent) if rec else False,
                "remarks": rec.remarks if rec else "",
                "status": rec.status if rec else "DRAFT",
            })

        return Response({
            "kind": kind,
            "assignment_id": ta.id if ta else None,
            "academic_class_id": ac.id if ac else None,
            "class_name": str(ac) if ac else "",
            "batch_name": ac.academic_year.name if (ac and ac.academic_year) else "",
            "semester": sem_num,
            "subject": {
                "id": sub.id,
                "code": sub.code,
                "name": sub.name,
                "credits": sub.credits,
            },
            "meta": {
                "title": sample.title if sample else "",
                "criteria": sample.criteria if sample else (
                    "Continuous Assignment" if kind == McaAssessmentRecord.Kind.ASSIGNMENT else "Model Examination"
                ),
                "assessment_date": sample.assessment_date.isoformat() if (sample and sample.assessment_date) else "",
                "max_marks": meta_max,
            },
            "permissions": {
                "can_edit_marks": can_edit_marks,
                "is_primary": is_primary,
                "read_only_reason": "" if can_edit_marks else (
                    "Only the Primary assigned faculty can save marks for this shared Mix subject."
                    if not is_primary
                    else "View-only access."
                ),
            },
            "students": students_out,
        }, status=status.HTTP_200_OK)

    def post(self, request):
        data = request.data or {}
        assignment_id = data.get("assignment_id")
        subject_id = data.get("subject_id")
        sem_param = _parse_pg_semester(data.get("semester"), required=False)
        batch_param = data.get("batch") or data.get("academic_year")
        kind = self._parse_kind(data.get("kind"))

        req_status = str(data.get("status") or "DRAFT").strip().upper()
        if req_status not in (
            McaAssessmentRecord.RecordStatus.DRAFT,
            McaAssessmentRecord.RecordStatus.SUBMITTED,
        ):
            raise ValidationError({"status": "status must be DRAFT or SUBMITTED."})

        dept, ta, ac, sub, sem_num, can_edit_marks, is_primary = _resolve_teacher_assignment_for_mca_marks(
            request.user,
            assignment_id=assignment_id,
            subject_id=subject_id,
            sem_num=sem_param,
            batch_param=batch_param,
        )
        if not can_edit_marks:
            raise PermissionDenied(
                "Only the Primary assigned faculty can save scores for this PG MCA subject."
            )

        max_marks = _to_decimal_or_none(data.get("max_marks"), "max_marks")
        if max_marks is None or max_marks <= 0:
            max_marks = Decimal("20.00") if kind == McaAssessmentRecord.Kind.ASSIGNMENT else Decimal("50.00")

        title = str(data.get("title") or "").strip()[:150]
        criteria = str(data.get("criteria") or "").strip()[:150]
        raw_date = str(data.get("assessment_date") or "").strip() or None
        if raw_date:
            from datetime import date as dt_date
            try:
                raw_date = dt_date.fromisoformat(raw_date)
            except ValueError:
                raise ValidationError({"assessment_date": "assessment_date must be YYYY-MM-DD."})

        entries = data.get("entries")
        if not isinstance(entries, list) or not entries:
            raise ValidationError({"entries": "A non-empty list of student entries is required."})

        scheme, enrs = _resolve_mca_cohort_roster_for_subject(dept, ac, sem_num, sub=sub)
        roster_by_id = {str(e.student_id): e.student for e in enrs if e.student_id}
        existing_map = {
            str(r.student_id): r
            for r in McaAssessmentRecord.objects.filter(
                student_id__in=list(roster_by_id.keys()),
                subject=sub,
                semester=sem_num,
                kind=kind,
            )
        }

        saved_count = 0
        with transaction.atomic():
            for idx, item in enumerate(entries):
                if not isinstance(item, dict):
                    raise ValidationError({"entries": f"Entry at index {idx} must be an object."})
                sid = str(item.get("student_id") or "").strip()
                student = roster_by_id.get(sid)
                if not student:
                    raise ValidationError({
                        "entries": f"Student '{sid}' is not enrolled in this PG MCA cohort."
                    })

                rec = existing_map.get(sid) or McaAssessmentRecord(
                    student=student,
                    subject=sub,
                    semester=sem_num,
                    kind=kind,
                )
                rec.academic_class = ac
                rec.teacher_assignment = ta
                rec.title = title
                rec.criteria = criteria
                rec.assessment_date = raw_date
                rec.max_marks = max_marks
                rec.status = req_status
                rec.entered_by = request.user
                rec.is_absent = bool(item.get("is_absent", False))
                rec.remarks = str(item.get("remarks") or "").strip()[:255]

                if "marks_obtained" in item:
                    val = _to_decimal_or_none(item.get("marks_obtained"), "marks_obtained")
                    if val is not None and (val < Decimal("0") or val > max_marks):
                        raise ValidationError({
                            "entries": f"Marks ({val}) for {student.admission_number or sid} must be between 0 and {max_marks}."
                        })
                    if not (rec.is_absent and val is None and item.get("preserve_when_absent")):
                        rec.marks_obtained = val

                sub_st = str(item.get("submission_status") or "").strip()
                if rec.is_absent:
                    rec.submission_status = "Absent"
                elif sub_st:
                    rec.submission_status = sub_st[:20]
                elif rec.marks_obtained is not None:
                    rec.submission_status = "Present" if kind == McaAssessmentRecord.Kind.MODEL_EXAM else "Submitted"
                else:
                    rec.submission_status = "Present" if kind == McaAssessmentRecord.Kind.MODEL_EXAM else "Pending"

                rec.save()
                saved_count += 1

        label = "Assignment" if kind == McaAssessmentRecord.Kind.ASSIGNMENT else "Model Exam"
        return Response({
            "saved_count": saved_count,
            "kind": kind,
            "status": req_status,
            "detail": (
                f"Submitted PG MCA {label} scores for {saved_count} student(s)."
                if req_status == McaAssessmentRecord.RecordStatus.SUBMITTED
                else f"Saved PG MCA {label} draft for {saved_count} student(s)."
            ),
        }, status=status.HTTP_200_OK)

    def delete(self, request):
        assignment_id = request.query_params.get("assignment_id")
        subject_id = request.query_params.get("subject_id")
        sem_param = _parse_pg_semester(request.query_params.get("semester"), required=False)
        batch_param = request.query_params.get("batch") or request.query_params.get("academic_year")
        kind = self._parse_kind(request.query_params.get("kind"))

        dept, ta, ac, sub, sem_num, can_edit_marks, _is_primary = _resolve_teacher_assignment_for_mca_marks(
            request.user,
            assignment_id=assignment_id,
            subject_id=subject_id,
            sem_num=sem_param,
            batch_param=batch_param,
        )
        if not can_edit_marks:
            raise PermissionDenied("Only the Primary assigned faculty can clear PG MCA assessment scores.")

        deleted, _ = McaAssessmentRecord.objects.filter(
            subject=sub,
            semester=sem_num,
            kind=kind,
        ).delete()
        return Response({"deleted_count": deleted, "kind": kind}, status=status.HTTP_200_OK)
