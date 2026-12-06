from django.apps import apps
from django.db.models import Q


def get_grading_mark_model():
    """Dynamically resolves the marks/grading model without hardcoded import crashes."""
    candidates = ['StudentMark', 'InternalMark', 'Marks', 'Mark', 'StudentAssessmentScore', 'AssessmentResult']
    for name in candidates:
        try:
            return apps.get_model('grading', name)
        except LookupError:
            continue
    return None


def format_batch_sem(batch_name, sem_num):
    """
    Format batch and semester for display, e.g. "2025-2028", 3 -> "2025-28 S3".
    """
    if not batch_name:
        return f"S{sem_num}" if sem_num else "—"
    parts = str(batch_name).strip().split('-')
    if len(parts) == 2 and len(parts[0]) == 4 and len(parts[1]) == 4:
        short_batch = f"{parts[0]}-{parts[1][2:]}"
    else:
        short_batch = batch_name
    return f"{short_batch} S{sem_num}" if sem_num else short_batch


def classify_sem3_mdc_stream(subject, offering_dept=None):
    """
    Classifies a Semester 3 MDC subject into its canonical language/English stream
    (MAL_MDC, HIN_MDC, ARB_MDC, COMM_ENG, LIT_ENG) or department stream.
    """
    sub_code = str(getattr(subject, 'code', '') or '').upper().strip()
    sub_name = str(getattr(subject, 'name', '') or '').upper().strip()
    course_code = str(getattr(getattr(subject, 'course', None), 'code', '') or '').upper().strip()
    course_name = str(getattr(getattr(subject, 'course', None), 'name', '') or '').upper().strip()
    dept_code = str(getattr(offering_dept, 'code', '') or '').upper().strip()
    dept_name = str(getattr(offering_dept, 'name', '') or '').upper().strip()
    blob = f"{sub_code} {sub_name} {course_code} {course_name} {dept_code} {dept_name}"

    if 'MALAYALAM' in blob or sub_code.startswith(('MAL', 'ML')) or dept_code.startswith('MAL'):
        return 'MAL_MDC'
    if 'HINDI' in blob or sub_code.startswith(('HIN', 'HN')) or dept_code.startswith('HIN'):
        return 'HIN_MDC'
    if 'ARABIC' in blob or sub_code.startswith(('ARB', 'AR')) or dept_code.startswith('ARB'):
        return 'ARB_MDC'
    if (
        'LITERATURE' in blob
        or course_code == 'BA_LIT'
        or dept_code == 'BA_LIT'
        or sub_code.startswith(('LIT', 'ENL'))
    ):
        return 'LIT_ENG'
    if (
        'COMMUNICATIVE' in blob
        or course_code == 'BA_CE'
        or dept_code == 'BA_CE'
        or sub_code.startswith(('CE', 'BCE', 'ENG'))
        or dept_code == 'ENG'
    ):
        return 'COMM_ENG'
    return None


def build_sem3_mdc_data(acad_class, student_dept, excluded_dept_terms, get_teacher_name_for_item):
    """
    Builds Semester 3 MDC language stream buckets and department groupings from
    live active CourseBasketItem records while prioritizing the student's cohort.
    """
    from academics.models import CourseBasketItem

    student_ay_id = getattr(acad_class, 'academic_year_id', None) if acad_class else None
    all_sem_mdc_items = list(
        CourseBasketItem.objects.filter(
            course_basket__semester_number=3,
            course_basket__is_active=True,
            subject__is_active=True,
            paper_type__in=[CourseBasketItem.PaperType.MDC, 'MDC', 'MULTIDISCIPLINARY'],
            is_active=True,
        )
        .exclude(course_basket__academic_class__academic_year__is_archived=True)
        .select_related(
            'subject__course__department',
            'course_basket__academic_class__course__department',
            'course_basket__academic_class__academic_year',
        )
        .order_by('-id')
    )

    # Prioritize items matching the student's exact admission cohort first
    all_sem_mdc_items.sort(
        key=lambda mit: (
            1
            if (student_ay_id and getattr(getattr(mit.course_basket, 'academic_class', None), 'academic_year_id', None) == student_ay_id)
            else 0,
            mit.id,
        ),
        reverse=True,
    )

    stream_buckets = {
        'COMM_ENG': {
            "id": "COMM_ENG",
            "name": "Communicative English MDC",
            "department_code": "BA_CE",
            "papers": [],
        },
        'LIT_ENG': {
            "id": "LIT_ENG",
            "name": "English Literature MDC",
            "department_code": "BA_LIT",
            "papers": [],
        },
        'MAL_MDC': {
            "id": "MAL_MDC",
            "name": "Malayalam MDC",
            "department_code": "MAL",
            "papers": [],
        },
        'HIN_MDC': {
            "id": "HIN_MDC",
            "name": "Hindi MDC",
            "department_code": "HIN",
            "papers": [],
        },
        'ARB_MDC': {
            "id": "ARB_MDC",
            "name": "Arabic MDC",
            "department_code": "ARB",
            "papers": [],
        },
    }
    extra_streams = {}
    mdc_language_pool = []
    mdc_departments_map = {}
    seen_subject_ids = set()

    for mit in all_sem_mdc_items:
        sub = mit.subject
        if not sub or sub.id in seen_subject_ids:
            continue

        off_dept = (
            getattr(getattr(sub, 'course', None), 'department', None)
            or getattr(getattr(getattr(mit.course_basket, 'academic_class', None), 'course', None), 'department', None)
        )
        stream_key = classify_sem3_mdc_stream(sub, off_dept)
        is_second_lang_mdc = stream_key in ('MAL_MDC', 'HIN_MDC', 'ARB_MDC')

        # Exclude own/cognate department papers unless it is an inter-department Second Language MDC
        if off_dept and not is_second_lang_mdc:
            off_code = str(getattr(off_dept, 'code', '') or '').upper().strip()
            off_name = str(getattr(off_dept, 'name', '') or '').upper().strip()
            if (student_dept and off_dept.id == student_dept.id) or (
                off_code in excluded_dept_terms or off_name in excluded_dept_terms
            ):
                continue

        seen_subject_ids.add(sub.id)
        dept_label = off_dept.name if off_dept else "Languages"
        p_dict = {
            "id": mit.id,
            "item_id": str(mit.id),
            "basket_item_id": str(mit.id),
            "subject_id": str(sub.id),
            "code": sub.code,
            "name": sub.name,
            "course_code": sub.code,
            "course_name": sub.name,
            "paper_type": "MDC",
            "stream_id": stream_key or (f"DEPT_{off_dept.id}" if off_dept else "OTHER_MDC"),
            "credits": sub.credits or 3,
            "faculty_name": get_teacher_name_for_item(mit),
            "department": dept_label,
            "department_id": off_dept.id if off_dept else None,
            "department_name": dept_label,
            "offering_department_id": off_dept.id if off_dept else None,
            "offering_department_name": dept_label,
        }
        mdc_language_pool.append(p_dict)

        if stream_key and stream_key in stream_buckets:
            stream_buckets[stream_key]["papers"].append(p_dict)
        elif off_dept:
            extra_key = f"DEPT_{off_dept.id}"
            if extra_key not in extra_streams:
                extra_streams[extra_key] = {
                    "id": extra_key,
                    "name": f"{off_dept.name} MDC",
                    "department_code": off_dept.code,
                    "papers": [],
                }
            extra_streams[extra_key]["papers"].append(p_dict)

        if off_dept:
            if off_dept.id not in mdc_departments_map:
                mdc_departments_map[off_dept.id] = {
                    "department_id": off_dept.id,
                    "department_code": off_dept.code,
                    "department_name": off_dept.name,
                    "papers": [],
                }
            mdc_departments_map[off_dept.id]["papers"].append(p_dict)

    ordered_streams = [
        stream_buckets['COMM_ENG'],
        stream_buckets['LIT_ENG'],
        stream_buckets['MAL_MDC'],
        stream_buckets['HIN_MDC'],
        stream_buckets['ARB_MDC'],
    ] + list(extra_streams.values())

    return mdc_language_pool, ordered_streams, list(mdc_departments_map.values())
