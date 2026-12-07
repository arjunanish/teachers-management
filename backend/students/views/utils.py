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
    (MAL_MDC, HIN_MDC, ARB_MDC, COMM_ENG, LIT_ENG, or <LANG_CODE>_MDC) or None.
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

    if offering_dept:
        from common.utils import classify_language_department
        dept_meta = classify_language_department(offering_dept)
        if dept_meta.get('is_second_language_department'):
            lang_tok = (dept_meta.get('language_code') or dept_code or f"D{offering_dept.id}").upper().strip()
            return f"{lang_tok}_MDC"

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


def is_generic_second_language_placeholder(item, off_dept=None):
    """
    Detects placeholder subjects placed inside non-language department baskets
    (e.g., generic 'Second Language' slots in BCA/BBA) so real language offerings take precedence.
    """
    from common.utils import classify_language_department

    sub = getattr(item, 'subject', None)
    if not sub:
        return False
    if off_dept is None:
        off_dept = getattr(getattr(sub, 'course', None), 'department', None)
    if off_dept and classify_language_department(off_dept).get('is_second_language_department'):
        return False

    name_up = str(getattr(sub, 'name', '') or '').upper().strip()
    code_up = str(getattr(sub, 'code', '') or '').upper().strip()
    generic_names = {
        'SECOND LANGUAGE',
        'SECOND LANG',
        '2ND LANGUAGE',
        'LANGUAGE',
        'ADDITIONAL LANGUAGE',
        'SECOND LANGUAGE PAPER',
    }
    if name_up in generic_names or 'SECOND LANGUAGE' in name_up:
        return not any(tok in f"{code_up} {name_up}" for tok in ('MAL', 'HIN', 'ARB', 'SAN', 'TAM', 'FRE', 'GER', 'MALAYALAM', 'HINDI', 'ARABIC', 'SANSKRIT'))
    return False


def build_second_language_groups(second_language_papers):
    """
    Builds ordered Sem 1-2 Second Language selector groups dynamically from active
    Second Language departments in PostgreSQL plus any papers matched by language code/name.
    """
    from academics.models import Department
    from common.utils import classify_language_department

    groups_by_key = {}
    ordered_keys = []

    dept_id_to_key = {}
    for dept in Department.objects.filter(is_active=True, is_language_department=True).order_by('name', 'id'):
        meta = classify_language_department(dept)
        if not meta.get('is_second_language_department'):
            continue
        lang_key = (meta.get('language_code') or dept.code or f"LANG_{dept.id}").upper().strip()
        clean_label = str(dept.name or '').replace('Department of ', '').replace('Dept. of ', '').strip() or lang_key
        if lang_key not in groups_by_key:
            groups_by_key[lang_key] = {
                "id": lang_key,
                "label": clean_label,
                "department_id": dept.id,
                "papers": [],
            }
            ordered_keys.append(lang_key)
        else:
            groups_by_key[lang_key]["department_id"] = dept.id
        dept_id_to_key[dept.id] = lang_key

    for p in (second_language_papers or []):
        p_dept_id = p.get("department_id")
        p_lang = str(p.get("language_code") or "").upper().strip()
        code_up = str(p.get("code") or p.get("course_code") or "").upper()
        name_up = str(p.get("name") or p.get("course_name") or "").upper()
        dept_name_up = str(p.get("department_name") or p.get("department") or "").upper()

        target_key = None
        if p_dept_id and p_dept_id in dept_id_to_key:
            target_key = dept_id_to_key[p_dept_id]
        elif p_lang and p_lang in groups_by_key:
            target_key = p_lang
        else:
            for k, grp in groups_by_key.items():
                if grp["label"].upper() in f"{name_up} {dept_name_up}":
                    target_key = k
                    break
            if not target_key:
                for tok, fallback_label in (
                    ('MAL', 'Malayalam'),
                    ('HIN', 'Hindi'),
                    ('ARB', 'Arabic'),
                    ('SAN', 'Sanskrit'),
                ):
                    if tok in code_up or fallback_label.upper() in f"{name_up} {dept_name_up}":
                        target_key = tok
                        if target_key not in groups_by_key:
                            groups_by_key[target_key] = {
                                "id": target_key,
                                "label": fallback_label,
                                "department_id": p_dept_id,
                                "papers": [],
                            }
                            ordered_keys.append(target_key)
                        break
            if not target_key:
                target_key = p_lang or f"LANG_{p_dept_id or 'OTHER'}"
                clean_lbl = (
                    str(p.get("department_name") or p.get("department") or "")
                    .replace('Department of ', '')
                    .replace('Dept. of ', '')
                    .strip()
                    or "Language Offering"
                )
                if target_key not in groups_by_key:
                    groups_by_key[target_key] = {
                        "id": target_key,
                        "label": clean_lbl,
                        "department_id": p_dept_id,
                        "papers": [],
                    }
                    ordered_keys.append(target_key)

        groups_by_key[target_key]["papers"].append(p)

    return [groups_by_key[k] for k in ordered_keys]


def collect_sem12_language_papers(
    acad_class,
    student_dept,
    semester_int,
    get_teacher_name_for_item,
    available_papers,
    english_papers,
    second_language_papers,
):
    """
    Collects Sem 1-2 Common English and active Second Language offerings across
    mapped TeacherAssignments and active Language Department CourseBaskets,
    prioritizing the student's cohort and excluding generic home placeholders.
    """
    from academics.models import CourseBasketItem
    from faculty.models import TeacherAssignment
    from common.utils import classify_language_department

    if semester_int not in (1, 2) or not acad_class:
        return build_second_language_groups(second_language_papers)

    batch_year = getattr(acad_class, 'academic_year', None)
    seen_item_ids = {str(x.get('item_id')) for x in available_papers if x.get('item_id')}
    seen_eng_subs = {str(x.get('subject_id')) for x in english_papers if x.get('subject_id')}
    seen_sl_subs = {str(x.get('subject_id')) for x in second_language_papers if x.get('subject_id')}

    def _classify_item(it, off_dept):
        sub = it.subject
        canonical_type = str(it.paper_type or getattr(sub, 'subject_type', 'LANGUAGE')).upper().strip()
        sub_code_upper = (sub.code or '').upper() if sub else ''
        sub_name_upper = (sub.name or '').upper() if sub else ''
        dept_meta = classify_language_department(off_dept) if off_dept else {}
        is_sl = bool(
            dept_meta.get('is_second_language_department')
            or (canonical_type in ('SECOND_LANG', 'LANGUAGE', 'SECOND LANGUAGE') and not dept_meta.get('is_english_department'))
            or any(sub_code_upper.startswith(p) for p in ('MAL', 'HIN', 'ARB', 'SAN'))
        )
        is_eng = bool(
            dept_meta.get('is_english_department')
            or 'ENGLISH' in sub_name_upper
            or sub_code_upper.startswith('ENG')
            or (canonical_type == 'AEC' and not is_sl)
        )
        return canonical_type, dept_meta, is_sl, is_eng

    def _build_dict(it, off_dept, canonical_type, dept_meta, faculty_override=None):
        sub = it.subject
        dept_label = off_dept.name if off_dept else "Language Department"
        return {
            "id": it.id,
            "item_id": str(it.id),
            "basket_item_id": str(it.id),
            "subject_id": str(sub.id),
            "code": sub.code,
            "name": sub.name,
            "course_code": sub.code,
            "course_name": sub.name,
            "paper_type": canonical_type,
            "language_code": dept_meta.get('language_code'),
            "credits": getattr(sub, 'credits', 4) or 4,
            "faculty_name": faculty_override or get_teacher_name_for_item(it),
            "department_id": off_dept.id if off_dept else None,
            "department": dept_label,
            "department_name": dept_label,
            "is_mandatory": False,
        }

    # 1) Shared TeacherAssignments explicitly mapped to this student's department
    if student_dept:
        mapped_tas = TeacherAssignment.objects.filter(
            target_department=student_dept,
            is_active=True,
            approval_status='APPROVED',
            course_basket_item__isnull=False,
            course_basket_item__is_active=True,
            course_basket_item__course_basket__semester_number=semester_int,
        )
        if batch_year:
            mapped_tas = mapped_tas.filter(academic_class__academic_year=batch_year)

        for m_ta in mapped_tas.select_related(
            'course_basket_item__subject__course__department',
            'course_basket_item__course_basket__academic_class__course__department',
            'teacher__user',
        ).order_by('id'):
            mit = m_ta.course_basket_item
            sub = mit.subject if mit else None
            if not mit or not sub or str(mit.id) in seen_item_ids:
                continue
            off_dept = (
                getattr(getattr(sub, 'course', None), 'department', None)
                or getattr(getattr(getattr(mit.course_basket, 'academic_class', None), 'course', None), 'department', None)
            )
            canonical_type, dept_meta, is_sl, _is_eng = _classify_item(mit, off_dept)
            if is_sl and is_generic_second_language_placeholder(mit, off_dept):
                continue
            t_u = m_ta.teacher.user if (m_ta.teacher and getattr(m_ta.teacher, 'user', None)) else None
            t_n = (f"{t_u.first_name} {t_u.last_name}".strip() or t_u.username) if t_u else None
            m_dict = _build_dict(mit, off_dept, canonical_type, dept_meta, faculty_override=t_n)
            if is_sl and str(sub.id) not in seen_sl_subs:
                second_language_papers.append(m_dict)
                available_papers.append(m_dict)
                seen_sl_subs.add(str(sub.id))
                seen_item_ids.add(str(mit.id))
            elif not is_sl and str(sub.id) not in seen_eng_subs:
                english_papers.append(m_dict)
                available_papers.append(m_dict)
                seen_eng_subs.add(str(sub.id))
                seen_item_ids.add(str(mit.id))

    # 2) Active Language Department CourseBasketItems for this semester & cohort
    outward_elective_types = {'MINOR', 'MINOR 1', 'MINOR_1', 'MINOR 2', 'MINOR_2', 'MDC', 'MULTIDISCIPLINARY'}
    lang_items_qs = CourseBasketItem.objects.filter(
        course_basket__semester_number=semester_int,
        course_basket__is_active=True,
        course_basket__academic_class__is_active=True,
        is_active=True,
        subject__is_active=True,
    ).filter(
        Q(subject__course__department__is_language_department=True)
        | Q(course_basket__academic_class__course__department__is_language_department=True)
    ).select_related(
        'subject__course__department',
        'course_basket__academic_class__academic_year',
        'course_basket__academic_class__course__department',
    ).order_by('id')

    if batch_year:
        cohort_qs = lang_items_qs.filter(course_basket__academic_class__academic_year=batch_year)
        if cohort_qs.exists():
            lang_items = list(cohort_qs)
            # Include other active cohorts only for Second Language departments absent in exact cohort
            cohort_dept_ids = {
                (getattr(getattr(x.subject, 'course', None), 'department_id', None)
                 or getattr(getattr(getattr(x.course_basket, 'academic_class', None), 'course', None), 'department_id', None))
                for x in lang_items
            }
            for extra in lang_items_qs:
                extra_dept_id = (
                    getattr(getattr(extra.subject, 'course', None), 'department_id', None)
                    or getattr(getattr(getattr(extra.course_basket, 'academic_class', None), 'course', None), 'department_id', None)
                )
                if extra_dept_id and extra_dept_id not in cohort_dept_ids:
                    lang_items.append(extra)
        else:
            lang_items = list(lang_items_qs)
    else:
        lang_items = list(lang_items_qs)

    for lit in lang_items:
        sub = lit.subject
        if not sub or str(lit.id) in seen_item_ids:
            continue
        off_dept = (
            getattr(getattr(sub, 'course', None), 'department', None)
            or getattr(getattr(getattr(lit.course_basket, 'academic_class', None), 'course', None), 'department', None)
        )
        canonical_type, dept_meta, is_sl, is_eng = _classify_item(lit, off_dept)
        if canonical_type in outward_elective_types or 'MINOR' in canonical_type or 'MDC' in canonical_type:
            continue
        if is_sl and is_generic_second_language_placeholder(lit, off_dept):
            continue
        # Only include English papers that are explicitly common/AEC; include all non-elective Second Language offerings
        if is_eng and not (lit.is_common_subject or canonical_type == 'AEC'):
            continue
        if not is_sl and not (lit.is_common_subject or canonical_type in ('AEC', 'LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE')):
            continue

        l_dict = _build_dict(lit, off_dept, canonical_type, dept_meta)
        if is_eng and not english_papers and str(sub.id) not in seen_eng_subs:
            english_papers.append(l_dict)
            available_papers.append(l_dict)
            seen_eng_subs.add(str(sub.id))
            seen_item_ids.add(str(lit.id))
        elif is_sl and str(sub.id) not in seen_sl_subs:
            second_language_papers.append(l_dict)
            available_papers.append(l_dict)
            seen_sl_subs.add(str(sub.id))
            seen_item_ids.add(str(lit.id))

    # Strip any legacy non-language generic placeholders if real Second Language offerings exist
    has_real_sl = any(
        p.get('language_code') or any(tok in str(p.get('code') or '').upper() for tok in ('MAL', 'HIN', 'ARB', 'SAN'))
        for p in second_language_papers
    )
    if has_real_sl:
        second_language_papers[:] = [
            p for p in second_language_papers
            if not (
                str(p.get('name') or '').strip().upper() in ('SECOND LANGUAGE', 'SECOND LANG', '2ND LANGUAGE', 'LANGUAGE')
                and not p.get('language_code')
            )
        ]

    return build_second_language_groups(second_language_papers)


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
        from common.utils import classify_language_department
        stream_key = classify_sem3_mdc_stream(sub, off_dept)
        is_second_lang_mdc = bool(
            stream_key in ('MAL_MDC', 'HIN_MDC', 'ARB_MDC')
            or (off_dept and classify_language_department(off_dept).get('is_second_language_department'))
        )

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
        elif off_dept or stream_key:
            extra_key = stream_key or f"DEPT_{off_dept.id}"
            extra_label = (
                f"{str(off_dept.name or '').replace('Department of ', '').strip()} MDC"
                if off_dept
                else "Language MDC"
            )
            if extra_key not in extra_streams:
                extra_streams[extra_key] = {
                    "id": extra_key,
                    "name": extra_label,
                    "department_code": off_dept.code if off_dept else extra_key,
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
