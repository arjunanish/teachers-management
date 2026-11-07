# academics/validators.py
from django.core.exceptions import ValidationError

# Allied / Integrated Clusters that cannot take Minors from each other
ALLIED_DISCIPLINE_CLUSTERS = [
    {'BCA', 'BSC_CS'},                  # Computing Cluster
    {'BA_CE', 'BA_LIT'},                # English Language Cluster
    {'BBA', 'BBA1122', 'BCOM'},         # Management & Commerce
]

def validate_minor_selection(student_course_code, minor_subject_course_code, paper_type):
    """
    FYUGP Cross-Disciplinary Minor Eligibility Rules:
    1. A student CANNOT select a minor from their own discipline.
    2. A student CANNOT select a minor from an allied/integrated discipline (e.g., BCA <-> BSC_CS).
    """
    clean_paper_type = (paper_type or '').upper().strip()

    # Rule applies strictly to Minor 1, Minor 2, and MDC selections
    if not any(tag in clean_paper_type for tag in ['MINOR', 'MDC']):
        return

    student_code = (student_course_code or '').strip()
    target_code = (minor_subject_course_code or '').strip()

    # Rule 1: No self-discipline minor
    if student_code == target_code:
        raise ValidationError(
            f"FYUGP Policy Violation: Students enrolled in {student_code} cannot select minors from their own discipline."
        )

    # Rule 2: No allied discipline minor
    for cluster in ALLIED_DISCIPLINE_CLUSTERS:
        if student_code in cluster and target_code in cluster:
            raise ValidationError(
                f"FYUGP Policy Violation: {student_code} and {target_code} are allied disciplines. Cross-selection of minors between them is prohibited."
            )