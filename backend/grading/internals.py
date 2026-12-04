"""
Assignment + Model Exam Internal Marks Aggregation Utilities.

Computes per-subject and semester-level internal mark totals strictly from
real persisted database records (Assignment + Model Exam / Term Exam),
exposing both individual components and the combined Internal Total.
"""
from decimal import Decimal, ROUND_HALF_UP

ASSIGNMENT_ASSESSMENT_TYPES = ("ASSIGNMENT", "SEMINAR")
MODEL_EXAM_ASSESSMENT_TYPES = ("MIDTERM", "CLASS_TEST", "INTERNAL")


def _round2(val):
    if val is None:
        return None
    return float(Decimal(str(val)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def _grade_from_percentage(pct):
    if pct is None:
        return "Pending"
    if pct >= 90:
        return "A+"
    if pct >= 80:
        return "A"
    if pct >= 70:
        return "B+"
    if pct >= 60:
        return "B"
    if pct >= 50:
        return "C"
    if pct >= 40:
        return "P"
    return "F"


def compute_subject_internal_breakdown(
    subject,
    student_marks=None,
    subject_assessments=None,
    semester_number=None,
    year_number=None,
):
    """
    Aggregates Assignment Marks + Model Exam Marks for a single subject & student.

    Returns a dictionary with separate Assignment, Model Exam, and combined
    Internal Total fields alongside their real max marks.
    """
    student_marks = list(student_marks or [])
    subject_assessments = list(subject_assessments or [])

    assign_marks = [
        m for m in student_marks
        if getattr(getattr(m, "assessment", None), "assessment_type", "") in ASSIGNMENT_ASSESSMENT_TYPES
    ]
    model_marks = [
        m for m in student_marks
        if getattr(getattr(m, "assessment", None), "assessment_type", "") in MODEL_EXAM_ASSESSMENT_TYPES
    ]

    assign_entered = [m for m in assign_marks if m.marks_obtained is not None]
    model_entered = [m for m in model_marks if m.marks_obtained is not None or getattr(m, "is_absent", False)]

    assignment_obtained = (
        _round2(sum(float(m.marks_obtained) for m in assign_entered))
        if assign_entered
        else None
    )
    model_exam_obtained = (
        _round2(sum(float(m.marks_obtained or 0) for m in model_entered))
        if model_entered
        else None
    )
    model_exam_absent = any(getattr(m, "is_absent", False) for m in model_entered)

    # Determine real max marks from entered assessments or configured class/subject assessments
    if assign_entered:
        assignment_max = _round2(sum(float(m.assessment.max_marks or 0) for m in assign_entered))
    else:
        cfg_assign = [
            a for a in subject_assessments
            if getattr(a, "assessment_type", "") in ASSIGNMENT_ASSESSMENT_TYPES
        ]
        assignment_max = _round2(sum(float(a.max_marks or 0) for a in cfg_assign)) if cfg_assign else 0.0

    if model_entered:
        model_exam_max = _round2(sum(float(m.assessment.max_marks or 0) for m in model_entered))
    else:
        cfg_model = [
            a for a in subject_assessments
            if getattr(a, "assessment_type", "") in MODEL_EXAM_ASSESSMENT_TYPES
        ]
        model_exam_max = _round2(sum(float(a.max_marks or 0) for a in cfg_model)) if cfg_model else 0.0

    has_any_mark = assignment_obtained is not None or model_exam_obtained is not None
    if has_any_mark:
        internal_total = _round2((assignment_obtained or 0.0) + (model_exam_obtained or 0.0))
    else:
        internal_total = None

    internal_max = _round2((assignment_max or 0.0) + (model_exam_max or 0.0))
    percentage = (
        round((internal_total / internal_max) * 100.0, 1)
        if internal_total is not None and internal_max > 0
        else None
    )
    grade = _grade_from_percentage(percentage)

    sem_num = semester_number or getattr(subject, "semester_number", None)
    yr_num = year_number or (((int(sem_num) - 1) // 2 + 1) if sem_num else None)

    return {
        "subject_id": str(subject.id),
        "code": subject.code,
        "name": subject.name,
        "subject_name": subject.name,
        "credits": int(getattr(subject, "credits", 4) or 4),
        "semester": sem_num,
        "year_number": yr_num,
        "assignment_obtained": assignment_obtained,
        "assignment_max": assignment_max,
        "model_exam_obtained": model_exam_obtained,
        "model_exam_max": model_exam_max,
        "model_exam_absent": model_exam_absent,
        "internal_total": internal_total,
        "internal_max": internal_max,
        "percentage": percentage,
        "grade": grade,
        "status": "Evaluated" if has_any_mark else "Pending",
    }


def compute_semester_internal_summary(rows):
    """Computes aggregated Assignment, Model Exam, and Internal totals across rows."""
    assign_vals = [r["assignment_obtained"] for r in rows if r.get("assignment_obtained") is not None]
    assign_max_vals = [r["assignment_max"] for r in rows if r.get("assignment_max")]

    model_vals = [r["model_exam_obtained"] for r in rows if r.get("model_exam_obtained") is not None]
    model_max_vals = [r["model_exam_max"] for r in rows if r.get("model_exam_max")]

    tot_vals = [r["internal_total"] for r in rows if r.get("internal_total") is not None]
    tot_max_vals = [
        r["internal_max"]
        for r in rows
        if r.get("internal_total") is not None and r.get("internal_max")
    ]
    all_cfg_max = [r["internal_max"] for r in rows if r.get("internal_max")]

    assign_total = _round2(sum(assign_vals)) if assign_vals else 0.0
    assign_max_total = _round2(sum(assign_max_vals)) if assign_max_vals else 0.0

    model_total = _round2(sum(model_vals)) if model_vals else 0.0
    model_max_total = _round2(sum(model_max_vals)) if model_max_vals else 0.0

    internal_total = _round2(sum(tot_vals)) if tot_vals else 0.0
    internal_max_total = (
        _round2(sum(tot_max_vals))
        if tot_max_vals
        else (_round2(sum(all_cfg_max)) if all_cfg_max else 0.0)
    )
    pct = (
        round((internal_total / internal_max_total) * 100.0, 1)
        if tot_vals and internal_max_total > 0
        else None
    )

    return {
        "assignment_total": assign_total,
        "assignment_max_total": assign_max_total,
        "model_exam_total": model_total,
        "model_exam_max_total": model_max_total,
        "internal_total": internal_total,
        "internal_max_total": internal_max_total,
        "percentage": pct,
        "evaluated_subjects": len(tot_vals),
        "total_subjects": len(rows),
    }
