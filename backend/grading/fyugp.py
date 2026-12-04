"""
FYUGP Credit & Marks Distribution Calculator and Grading Utilities.

All credit-based mark distributions follow 20 marks per credit:
- Lecture (Theory) Credits: 20 marks/credit -> CCA 30% (50% FA, 50% SA), ESE 70%.
- Practical Credits: 20 marks/credit -> CCA 40% (50% FA, 50% SA), ESE 60%.
"""
from decimal import Decimal, ROUND_HALF_UP


def _to_float(val):
    if val is None or val == "":
        return None
    try:
        return float(val)
    except (TypeError, ValueError):
        return None


def _round2(val):
    if val is None:
        return None
    return float(Decimal(str(val)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def default_credit_split(total_credits=4, subject_type="THEORY"):
    """Returns default (theory_credits, practical_credits) for a subject."""
    total = max(1, int(total_credits or 4))
    stype = str(subject_type or "THEORY").upper().strip()
    if stype == "PRACTICAL":
        return 0, total
    return total, 0


def compute_fyugp_scheme(theory_credits, practical_credits):
    """
    Computes exact FYUGP maximum marks breakdown for given theory and practical credits.

    Supported exact splits include:
    4-Credit (80 Marks): 4+0, 3+1, 2+2, 1+3, 0+4
    3-Credit (60 Marks): 3+0, 2+1, 1+2, 0+3
    """
    t = max(0, int(theory_credits or 0))
    p = max(0, int(practical_credits or 0))
    total_credits = t + p

    theory_total_max = 20 * t
    practical_total_max = 20 * p

    cca_theory_fa_max = 3 * t
    cca_theory_sa_max = 3 * t
    cca_theory_max = cca_theory_fa_max + cca_theory_sa_max  # 6 * T (30% of 20*T)

    cca_practical_fa_max = 4 * p
    cca_practical_sa_max = 4 * p
    cca_practical_max = cca_practical_fa_max + cca_practical_sa_max  # 8 * P (40% of 20*P)

    cca_max = cca_theory_max + cca_practical_max

    ese_theory_max = 14 * t  # 70% of 20*T
    ese_practical_max = 12 * p  # 60% of 20*P
    ese_max = ese_theory_max + ese_practical_max

    # Practical ESE default component split summing to 12 * P
    ese_practical_program_max = 4 * p
    ese_practical_output_max = 3 * p
    ese_practical_viva_max = 3 * p
    ese_practical_record_max = 2 * p

    grand_max = theory_total_max + practical_total_max

    return {
        "total_credits": total_credits,
        "theory_credits": t,
        "practical_credits": p,
        "theory_total_max": float(theory_total_max),
        "practical_total_max": float(practical_total_max),
        "cca_theory_fa_max": float(cca_theory_fa_max),
        "cca_theory_sa_max": float(cca_theory_sa_max),
        "cca_theory_max": float(cca_theory_max),
        "cca_practical_fa_max": float(cca_practical_fa_max),
        "cca_practical_sa_max": float(cca_practical_sa_max),
        "cca_practical_max": float(cca_practical_max),
        "cca_max": float(cca_max),
        "ese_theory_max": float(ese_theory_max),
        "ese_practical_max": float(ese_practical_max),
        "ese_practical_program_max": float(ese_practical_program_max),
        "ese_practical_output_max": float(ese_practical_output_max),
        "ese_practical_viva_max": float(ese_practical_viva_max),
        "ese_practical_record_max": float(ese_practical_record_max),
        "ese_max": float(ese_max),
        "grand_max": float(grand_max),
    }


def scale_component(obtained, configured_max, target_max):
    """
    Scales a raw entered mark into the official FYUGP component maximum.
    When configured_max == target_max (the standard auto-filled case), returns obtained unchanged.
    """
    if target_max <= 0:
        return 0.0
    obt = _to_float(obtained)
    if obt is None:
        return None
    cfg_max = _to_float(configured_max)
    if cfg_max is None or cfg_max <= 0:
        return _round2(min(obt, target_max))
    if abs(cfg_max - target_max) < 1e-6:
        return _round2(obt)
    return _round2((obt / cfg_max) * target_max)


def calculate_grade_and_gp(course_total, grand_max):
    """
    Calculates FYUGP 10-point Grade Point (GP) and Letter Grade from course_total / grand_max.
    """
    if course_total is None or not grand_max or grand_max <= 0:
        return None, "Ongoing"

    pct = (float(course_total) / float(grand_max)) * 100.0
    if pct >= 90.0:
        return 10.0, "O"
    if pct >= 80.0:
        return 9.0, "A+"
    if pct >= 70.0:
        return 8.0, "A"
    if pct >= 60.0:
        return 7.0, "B+"
    if pct >= 50.0:
        return 6.0, "B"
    if pct >= 40.0:
        return 5.0, "C"
    if pct >= 35.0:
        return 4.0, "P"
    return 0.0, "F"


def grade_from_sgpa(sgpa):
    """Maps an SGPA (0-10 scale) to an overall letter grade."""
    if sgpa is None:
        return ""
    val = float(sgpa)
    if val >= 9.0:
        return "O"
    if val >= 8.0:
        return "A+"
    if val >= 7.0:
        return "A"
    if val >= 6.0:
        return "B+"
    if val >= 5.0:
        return "B"
    if val >= 4.0:
        return "C"
    if val >= 3.5:
        return "P"
    return "F"


def compute_subject_result_row(subject, config=None, record=None, semester_number=None):
    """
    Builds a complete FYUGP subject row dictionary for MarksResultSheet.
    """
    sub_credits = int(getattr(subject, "credits", 4) or 4)
    sub_type = getattr(subject, "subject_type", "THEORY")

    if config is not None:
        t_cred = config.theory_credits
        p_cred = config.practical_credits
    else:
        t_cred, p_cred = default_credit_split(sub_credits, sub_type)

    scheme = compute_fyugp_scheme(t_cred, p_cred)
    credits = scheme["total_credits"] or sub_credits

    cfg_t_fa_max = float(config.cca_theory_fa_max) if config else scheme["cca_theory_fa_max"]
    cfg_t_sa_max = float(config.cca_theory_sa_max) if config else scheme["cca_theory_sa_max"]
    cfg_p_fa_max = float(config.cca_practical_fa_max) if config else scheme["cca_practical_fa_max"]
    cfg_p_sa_max = float(config.cca_practical_sa_max) if config else scheme["cca_practical_sa_max"]
    cfg_ese_t_max = float(config.ese_theory_max) if config else scheme["ese_theory_max"]
    cfg_ese_p_max = float(config.ese_practical_max) if config else scheme["ese_practical_max"]

    raw_prac = None
    if record is not None:
        raw_prac = _to_float(record.ese_practical_total)
        if raw_prac is None:
            comp_vals = [
                _to_float(record.ese_practical_program),
                _to_float(record.ese_practical_output),
                _to_float(record.ese_practical_viva),
                _to_float(record.ese_practical_record),
            ]
            non_null = [v for v in comp_vals if v is not None]
            raw_prac = sum(non_null) if non_null else None

    include_cca_t_fa = (
        scheme["cca_theory_fa_max"] > 0
        or (config is not None and cfg_t_fa_max > 0)
        or (record is not None and record.cca_theory_fa is not None)
    )
    include_cca_t_sa = (
        scheme["cca_theory_sa_max"] > 0
        or (config is not None and cfg_t_sa_max > 0)
        or (record is not None and record.cca_theory_sa is not None)
    )
    include_cca_p_fa = (
        scheme["cca_practical_fa_max"] > 0
        or (config is not None and cfg_p_fa_max > 0)
        or (record is not None and record.cca_practical_fa is not None)
    )
    include_cca_p_sa = (
        scheme["cca_practical_sa_max"] > 0
        or (config is not None and cfg_p_sa_max > 0)
        or (record is not None and record.cca_practical_sa is not None)
    )
    include_ese_t = (
        scheme["ese_theory_max"] > 0
        or (config is not None and cfg_ese_t_max > 0)
        or (record is not None and (record.ese_theory is not None or record.ese_theory_absent))
    )
    include_ese_p = (
        scheme["ese_practical_max"] > 0
        or (config is not None and cfg_ese_p_max > 0)
        or (record is not None and (record.ese_practical_absent or raw_prac is not None))
    )

    def _effective_target_max(scheme_max, cfg_max, raw_val, is_included):
        if not is_included:
            return 0.0
        if scheme_max > 0:
            return float(scheme_max)
        if cfg_max > 0:
            return float(cfg_max)
        if raw_val is not None and raw_val > 0:
            return float(raw_val)
        return 0.0

    target_t_fa_max = _effective_target_max(
        scheme["cca_theory_fa_max"],
        cfg_t_fa_max,
        _to_float(record.cca_theory_fa) if record else None,
        include_cca_t_fa,
    )
    target_t_sa_max = _effective_target_max(
        scheme["cca_theory_sa_max"],
        cfg_t_sa_max,
        _to_float(record.cca_theory_sa) if record else None,
        include_cca_t_sa,
    )
    target_p_fa_max = _effective_target_max(
        scheme["cca_practical_fa_max"],
        cfg_p_fa_max,
        _to_float(record.cca_practical_fa) if record else None,
        include_cca_p_fa,
    )
    target_p_sa_max = _effective_target_max(
        scheme["cca_practical_sa_max"],
        cfg_p_sa_max,
        _to_float(record.cca_practical_sa) if record else None,
        include_cca_p_sa,
    )
    target_ese_t_max = _effective_target_max(
        scheme["ese_theory_max"],
        cfg_ese_t_max,
        _to_float(record.ese_theory) if record else None,
        include_ese_t,
    )
    target_ese_p_max = _effective_target_max(
        scheme["ese_practical_max"],
        cfg_ese_p_max,
        raw_prac,
        include_ese_p,
    )

    eff_cca_max = _round2(target_t_fa_max + target_t_sa_max + target_p_fa_max + target_p_sa_max)
    eff_ese_max = _round2(target_ese_t_max + target_ese_p_max)
    eff_grand_max = _round2(eff_cca_max + eff_ese_max)

    if record is None:
        return {
            "subject_id": str(subject.id),
            "code": subject.code,
            "name": subject.name,
            "subject_name": subject.name,
            "semester": semester_number or getattr(subject, "semester_number", None),
            "credits": credits,
            "theory_credits": scheme["theory_credits"],
            "practical_credits": scheme["practical_credits"],
            "cca_theory_fa": None,
            "cca_theory_sa": None,
            "cca_practical_fa": None,
            "cca_practical_sa": None,
            "cca_total": None,
            "cca_max": eff_cca_max,
            "ese_theory": None,
            "ese_practical": None,
            "ese_total": None,
            "ese_max": eff_ese_max,
            "course_total": None,
            "grand_max": eff_grand_max,
            "gp": None,
            "cp": None,
            "grade": "Pending",
        }

    cca_t_fa = (
        scale_component(record.cca_theory_fa, cfg_t_fa_max, target_t_fa_max)
        if include_cca_t_fa
        else 0.0
    )
    cca_t_sa = (
        scale_component(record.cca_theory_sa, cfg_t_sa_max, target_t_sa_max)
        if include_cca_t_sa
        else 0.0
    )
    cca_p_fa = (
        scale_component(record.cca_practical_fa, cfg_p_fa_max, target_p_fa_max)
        if include_cca_p_fa
        else 0.0
    )
    cca_p_sa = (
        scale_component(record.cca_practical_sa, cfg_p_sa_max, target_p_sa_max)
        if include_cca_p_sa
        else 0.0
    )

    cca_parts = []
    if include_cca_t_fa and cca_t_fa is not None:
        cca_parts.append(cca_t_fa)
    if include_cca_t_sa and cca_t_sa is not None:
        cca_parts.append(cca_t_sa)
    if include_cca_p_fa and cca_p_fa is not None:
        cca_parts.append(cca_p_fa)
    if include_cca_p_sa and cca_p_sa is not None:
        cca_parts.append(cca_p_sa)

    has_any_cca = bool(cca_parts)
    cca_total = _round2(sum(cca_parts)) if has_any_cca else None

    if include_ese_t:
        ese_t = 0.0 if record.ese_theory_absent else scale_component(
            record.ese_theory, cfg_ese_t_max, target_ese_t_max
        )
    else:
        ese_t = 0.0

    if include_ese_p:
        if record.ese_practical_absent:
            ese_p = 0.0
        elif target_ese_p_max > 0:
            ese_p = scale_component(raw_prac, cfg_ese_p_max, target_ese_p_max)
        elif raw_prac is not None:
            ese_p = _round2(raw_prac)
        else:
            ese_p = None
    else:
        ese_p = 0.0

    ese_parts = []
    if include_ese_t and ese_t is not None:
        ese_parts.append(ese_t)
    if include_ese_p and ese_p is not None:
        ese_parts.append(ese_p)
    has_any_ese = bool(ese_parts)
    ese_total = _round2(sum(ese_parts)) if has_any_ese else None

    cca_complete = (
        (not include_cca_t_fa or cca_t_fa is not None)
        and (not include_cca_t_sa or cca_t_sa is not None)
        and (not include_cca_p_fa or cca_p_fa is not None)
        and (not include_cca_p_sa or cca_p_sa is not None)
    )
    ese_complete = (
        (not include_ese_t or ese_t is not None)
        and (not include_ese_p or ese_p is not None)
    )

    if cca_complete and ese_complete and cca_total is not None and ese_total is not None:
        course_total = _round2(cca_total + ese_total)
        gp, grade = calculate_grade_and_gp(course_total, eff_grand_max)
        cp = _round2(credits * gp) if gp is not None else None
    else:
        course_total = None
        gp = None
        cp = None
        grade = "Ongoing" if (has_any_cca or has_any_ese) else "Pending"

    return {
        "subject_id": str(subject.id),
        "code": subject.code,
        "name": subject.name,
        "subject_name": subject.name,
        "semester": semester_number or getattr(subject, "semester_number", None),
        "credits": credits,
        "theory_credits": scheme["theory_credits"],
        "practical_credits": scheme["practical_credits"],
        "cca_theory_fa": cca_t_fa if include_cca_t_fa else 0.0,
        "cca_theory_sa": cca_t_sa if include_cca_t_sa else 0.0,
        "cca_practical_fa": cca_p_fa if include_cca_p_fa else 0.0,
        "cca_practical_sa": cca_p_sa if include_cca_p_sa else 0.0,
        "cca_total": cca_total,
        "cca_max": eff_cca_max,
        "ese_theory": ese_t if include_ese_t else 0.0,
        "ese_practical": ese_p if include_ese_p else 0.0,
        "ese_total": ese_total,
        "ese_max": eff_ese_max,
        "course_total": course_total,
        "grand_max": eff_grand_max,
        "gp": gp,
        "cp": cp,
        "grade": grade,
    }


def compute_semester_summary(subject_rows):
    """Computes semester total marks, max marks, SGPA, total CP, and overall grade."""
    completed_rows = [r for r in subject_rows if r.get("course_total") is not None]
    total_marks = _round2(sum(float(r["course_total"]) for r in completed_rows)) if completed_rows else 0.0
    max_marks = _round2(sum(float(r.get("grand_max") or 0) for r in subject_rows))

    graded_rows = [r for r in completed_rows if r.get("cp") is not None and r.get("credits")]
    total_cp = _round2(sum(float(r["cp"]) for r in graded_rows)) if graded_rows else 0.0
    total_credits = sum(int(r["credits"]) for r in graded_rows)
    sgpa = _round2(total_cp / total_credits) if total_credits > 0 else None
    overall_grade = grade_from_sgpa(sgpa) if sgpa is not None else ""

    return {
        "total_marks": total_marks,
        "max_marks": max_marks,
        "sgpa": f"{sgpa:.2f}" if sgpa is not None else "—",
        "sgpa_value": sgpa,
        "total_cp": total_cp,
        "total_credits": total_credits,
        "grade": overall_grade,
    }
