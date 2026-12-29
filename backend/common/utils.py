"""
backend/common/utils.py

Single source of truth for HOD Department Resolution and Object-Level Scoping.
"""
from rest_framework.exceptions import PermissionDenied
from academics.models import Department, DepartmentHODAssignment
from .middleware import get_current_request


def resolve_principal_scoped_department(user, request=None):
    """
    When an active PRINCIPAL or ADMIN drills into a specific department on the portal,
    resolves that active Department strictly from X-Department-Id header or department_id param.
    Never applies to HOD, TEACHER, STUDENT, or PARENT users.
    """
    if not user or not getattr(user, 'is_authenticated', False):
        return None
    role = str(getattr(user, 'role', '') or '').upper()
    if role not in ('PRINCIPAL', 'ADMIN') and not getattr(user, 'is_superuser', False):
        return None
    if getattr(user, 'account_status', 'ACTIVE') != 'ACTIVE':
        return None

    req = request or get_current_request()
    if not req:
        return None

    raw_id = None
    if hasattr(req, 'headers'):
        raw_id = req.headers.get('X-Department-Id') or req.headers.get('x-department-id')
    if not raw_id and hasattr(req, 'META'):
        raw_id = req.META.get('HTTP_X_DEPARTMENT_ID')
    if not raw_id and hasattr(req, 'query_params'):
        raw_id = req.query_params.get('department_id') or req.query_params.get('dept_id')
    if not raw_id and hasattr(req, 'GET'):
        raw_id = req.GET.get('department_id') or req.GET.get('dept_id')
    if not raw_id and hasattr(req, 'data') and isinstance(req.data, dict):
        raw_id = req.data.get('department_id')

    if raw_id and str(raw_id).strip().isdigit():
        return Department.objects.filter(id=int(str(raw_id).strip()), is_active=True).first()
    return None


def _extract_hod_scoped_department_id(request=None):
    """Reads explicit workspace X-Department-Id header for multi-department HOD switching."""
    req = request or get_current_request()
    if not req:
        return None
    raw_id = None
    if hasattr(req, 'headers'):
        raw_id = req.headers.get('X-Department-Id') or req.headers.get('x-department-id')
    if not raw_id and hasattr(req, 'META'):
        raw_id = req.META.get('HTTP_X_DEPARTMENT_ID')
    if raw_id and str(raw_id).strip().isdigit():
        return int(str(raw_id).strip())
    return None


def get_active_hod_department(user, raise_exception=True, request=None):
    """
    Returns the active Department instance for the given HOD user (or Principal scoped via X-Department-Id).
    For an HOD managing multiple PG programmes (e.g., MBA + MCA), honors valid X-Department-Id
    strictly within that HOD's own active managed departments.
    """
    depts = get_hod_managed_departments(
        user,
        raise_exception=raise_exception,
        request=request,
        ignore_scoped_header=False,
    )
    if not depts:
        return None
    return depts[0]


def get_hod_managed_departments(user, raise_exception=False, request=None, ignore_scoped_header=False):
    """
    Returns active Department instances managed by an HOD user (narrowed to X-Department-Id
    when a multi-department HOD switches active programme/workspace), or the clicked
    Department when a Principal/Admin is scoped via X-Department-Id.
    """
    if not user or not getattr(user, 'is_authenticated', False):
        if raise_exception:
            raise PermissionDenied("Authentication credentials were not provided.")
        return []

    role = getattr(user, 'role', None)
    if role in ('PRINCIPAL', 'ADMIN') or getattr(user, 'is_superuser', False):
        scoped = resolve_principal_scoped_department(user, request=request)
        if scoped:
            return [scoped]
        if raise_exception:
            raise PermissionDenied("Target department could not be resolved for Principal oversight.")
        return []

    if role != 'HOD' or getattr(user, 'account_status', None) != 'ACTIVE':
        if raise_exception:
            raise PermissionDenied("Active HOD privileges required.")
        return []

    from django.db.models import Q
    depts = list(
        Department.objects.filter(
            Q(hod=user) | Q(hod_assignments__hod=user, hod_assignments__is_active=True),
            is_active=True,
        )
        .distinct()
        .order_by('id')
    )
    if not depts:
        if raise_exception:
            raise PermissionDenied("No active department assignment found for this HOD. Contact the Principal.")
        return []

    if not ignore_scoped_header:
        requested_dept_id = _extract_hod_scoped_department_id(request=request)
        if requested_dept_id is not None:
            matched = next((d for d in depts if d.id == requested_dept_id), None)
            if not matched:
                if raise_exception:
                    raise PermissionDenied("You are not authorized to access the requested department.")
                return []
            return [matched]

    return depts


def get_hod_managed_department_ids(user, raise_exception=False):
    """Returns a set of primary keys for all active departments managed by the HOD."""
    return {d.id for d in get_hod_managed_departments(user, raise_exception=raise_exception)}


def classify_language_department(dept, courses=None):
    """
    Classifies whether a department represents the Department of English
    (supporting BA Communicative English and BA Literature streams plus Sem 1-2 common English)
    or a Second Language department (Malayalam, Hindi, Arabic, etc.).
    """
    if not dept:
        return {
            "is_language_department": False,
            "is_english_department": False,
            "is_second_language_department": False,
            "class_teacher_disabled": False,
            "language_code": None,
        }

    from academics.models import Course
    code_up = str(getattr(dept, 'code', '') or '').upper().strip()
    name_up = str(getattr(dept, 'name', '') or '').upper().strip()
    is_lang_flag = bool(getattr(dept, 'is_language_department', False))

    if courses is None:
        courses = list(Course.objects.filter(department=dept, is_active=True))

    course_codes = {str(getattr(c, 'code', '') or '').upper().strip() for c in courses}
    course_names = " ".join(str(getattr(c, 'name', '') or '').upper() for c in courses)

    has_eng_stream_courses = bool(
        {'BA_CE', 'BA_LIT'} & course_codes
        or 'COMMUNICATIVE ENGLISH' in course_names
        or 'ENGLISH LITERATURE' in course_names
    )
    is_english_dept = (
        has_eng_stream_courses
        or code_up in {'ENG', 'ENG1122', 'BA_ENG', 'BA_CE', 'BA_LIT'}
        or 'ENGLISH' in name_up
        or 'COMMUNICATIVE' in name_up
        or 'LITERATURE' in name_up
    )

    second_lang_tokens = [
        ('MAL', ('MAL', 'MALAYALAM')),
        ('HIN', ('HIN', 'HINDI')),
        ('ARB', ('ARB', 'ARABIC')),
        ('SKT', ('SKT', 'SAN', 'SANSKRIT')),
        ('TAM', ('TAM', 'TAMIL')),
        ('FRE', ('FRE', 'FRENCH')),
        ('GER', ('GER', 'GERMAN')),
        ('URD', ('URD', 'URDU')),
        ('KAN', ('KAN', 'KANNADA')),
        ('TEL', ('TEL', 'TELUGU')),
        ('BEN', ('BEN', 'BENGALI')),
        ('SPA', ('SPA', 'SPANISH')),
        ('KOR', ('KOR', 'KOREAN')),
        ('JPN', ('JPN', 'JAPANESE')),
    ]
    matched_lang_code = None
    for lang_key, hints in second_lang_tokens:
        if any(h == code_up or h in name_up for h in hints):
            matched_lang_code = lang_key
            break

    # Any non-English department flagged with is_language_department=True (including newly added languages)
    # is treated as an Other/Second Language department.
    is_second_language = bool(
        not is_english_dept
        and (matched_lang_code is not None or is_lang_flag)
    )
    resolved_lang_code = (
        'ENG'
        if is_english_dept
        else (matched_lang_code or (code_up[:10] if (is_second_language and code_up) else None))
    )

    is_any_language = bool(is_lang_flag or is_english_dept or is_second_language)
    return {
        "is_language_department": is_any_language,
        "is_english_department": is_english_dept,
        "is_second_language_department": is_second_language,
        "class_teacher_disabled": is_second_language,
        "language_code": resolved_lang_code,
    }


def ensure_english_department_streams(department, hod_user=None, actor_user=None):
    """
    Ensures the English Department exposes both BA Communicative English (BA_CE)
    and BA Literature (BA_LIT) streams cleanly under one HOD account.
    """
    if not department:
        return []

    from academics.models import Course
    info = classify_language_department(department)
    if not info['is_english_department']:
        return []

    if not department.is_language_department:
        department.is_language_department = True
        department.save(update_fields=['is_language_department', 'updated_at'])

    created_courses = []
    stream_specs = [
        ('BA_CE', 'BA Communicative English', 6),
        ('BA_LIT', 'BA Literature', 6),
    ]
    for c_code, c_name, total_sems in stream_specs:
        existing_course = Course.objects.filter(code__iexact=c_code).first()
        if not existing_course:
            existing_course = Course.objects.create(
                department=department,
                code=c_code,
                name=c_name,
                total_semesters=total_sems,
                is_active=True,
            )
            created_courses.append(existing_course)
        else:
            if not existing_course.is_active:
                existing_course.is_active = True
                existing_course.save(update_fields=['is_active', 'updated_at'])
            created_courses.append(existing_course)

    return created_courses


def resolve_hod_stream_context(user, request=None):
    """
    Resolves optional HOD English stream filter ('COMM_ENGLISH' or 'LITERATURE' or course_id)
    from query parameters or X-HOD-Stream request header, strictly scoped to departments
    managed by this HOD account.
    Returns (target_depts, stream_key, scoped_course).
    """
    from academics.models import Course

    managed_depts = get_hod_managed_departments(user, raise_exception=False)
    if not managed_depts:
        fallback = get_active_hod_department(user, raise_exception=False)
        managed_depts = [fallback] if fallback else []

    if not request or not managed_depts:
        return managed_depts, '', None

    raw_course_id = (
        request.query_params.get('course_id')
        if hasattr(request, 'query_params')
        else request.GET.get('course_id')
    )
    if not raw_course_id and hasattr(request, 'data') and isinstance(request.data, dict):
        raw_course_id = request.data.get('course_id')

    raw_stream = ''
    if hasattr(request, 'query_params'):
        raw_stream = request.query_params.get('stream') or ''
    if not raw_stream and hasattr(request, 'data') and isinstance(request.data, dict):
        raw_stream = request.data.get('stream') or ''
    if not raw_stream and hasattr(request, 'headers'):
        raw_stream = request.headers.get('X-HOD-Stream', '') or ''
    if not raw_stream and hasattr(request, 'META'):
        raw_stream = request.META.get('HTTP_X_HOD_STREAM', '') or ''

    stream_upper = str(raw_stream).strip().upper()
    courses_qs = Course.objects.filter(department__in=managed_depts, is_active=True).order_by('id')

    if raw_course_id and str(raw_course_id).isdigit():
        scoped_course = courses_qs.filter(id=int(raw_course_id)).first()
        if scoped_course:
            c_blob = f"{scoped_course.code} {scoped_course.name}".upper()
            inferred_stream = 'LITERATURE' if 'LIT' in c_blob else ('COMM_ENGLISH' if ('CE' in c_blob or 'COMM' in c_blob) else stream_upper)
            return managed_depts, inferred_stream, scoped_course

    if stream_upper in ('LITERATURE', 'BA_LIT', 'LIT'):
        scoped_course = courses_qs.filter(code__iexact='BA_LIT').first() or courses_qs.filter(name__icontains='Literature').first()
        return managed_depts, 'LITERATURE', scoped_course

    if stream_upper in ('COMM_ENGLISH', 'BA_CE', 'COMM'):
        scoped_course = courses_qs.filter(code__iexact='BA_CE').first() or courses_qs.filter(name__icontains='Communicative').first()
        return managed_depts, 'COMM_ENGLISH', scoped_course

    if any(classify_language_department(d, courses=list(courses_qs)).get('is_english_department') for d in managed_depts):
        default_ce = courses_qs.filter(code__iexact='BA_CE').first() or courses_qs.filter(name__icontains='Communicative').first()
        if default_ce:
            return managed_depts, 'COMM_ENGLISH', default_ce

    return managed_depts, '', None


def get_enrollment_department_meta(enrollment):
    """
    Extracts normalized home department metadata from a StudentAcademicEnrollment record.
    """
    acad_class = getattr(enrollment, 'academic_class', None)
    course = getattr(acad_class, 'course', None) if acad_class else None
    dept = getattr(course, 'department', None) if course else None
    raw_name = str(getattr(dept, 'name', '') or '').strip()
    clean_name = raw_name.replace('Department of ', '').replace('Dept. of ', '').strip() or raw_name
    return {
        'department_id': getattr(dept, 'id', None),
        'department_code': str(getattr(dept, 'code', '') or '').strip(),
        'department_name': clean_name or str(getattr(course, 'code', '') or acad_class or 'General'),
        'academic_class_name': str(acad_class) if acad_class else '',
    }


def get_assignment_target_students_queryset(assignment):
    """
    Single source of truth for resolving eligible StudentAcademicEnrollment records
    for any TeacherAssignment, handling standard classes, multi-stream/common subjects,
    Sem 3 Second Language MDC, and per-department Sharing assignments.
    """
    from django.db.models import Q
    from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment

    if not assignment or not assignment.academic_class_id:
        return StudentAcademicEnrollment.objects.none()

    base_enr = StudentAcademicEnrollment.objects.filter(
        status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, 'ACTIVE']
    ).select_related('student__user', 'academic_class__course__department', 'academic_class__academic_year')

    valid_statuses = [
        StudentSubjectEnrollment.Status.REGISTERED,
        'ENROLLED',
        'APPROVED',
    ]

    target_dept_id = getattr(assignment, 'target_department_id', None)
    target_course_id = getattr(assignment, 'target_course_id', None)
    ay_id = getattr(assignment.academic_class, 'academic_year_id', None)
    yr_num = getattr(assignment.academic_class, 'year_number', None)
    item = getattr(assignment, 'course_basket_item', None)
    sem_num = (
        getattr(item.course_basket, 'semester_number', None)
        if (item and getattr(item, 'course_basket', None))
        else getattr(assignment.subject, 'semester_number', None)
    )

    if target_dept_id:
        cohort_qs = base_enr.filter(academic_class__course__department_id=target_dept_id)
        if target_course_id:
            cohort_qs = cohort_qs.filter(academic_class__course_id=target_course_id)
        if ay_id:
            cohort_qs = cohort_qs.filter(academic_class__academic_year_id=ay_id)
        if yr_num:
            cohort_qs = cohort_qs.filter(academic_class__year_number=yr_num)

        if assignment.subject_id or assignment.course_basket_item_id:
            reg_q = Q()
            if assignment.course_basket_item_id:
                reg_q |= Q(subject_registrations__course_basket_item_id=assignment.course_basket_item_id)
            if assignment.subject_id:
                subj_q = Q(subject_registrations__course_basket_item__subject_id=assignment.subject_id)
                if sem_num:
                    subj_q &= Q(subject_registrations__course_basket_item__course_basket__semester_number=sem_num)
                reg_q |= subj_q
            return cohort_qs.filter(
                reg_q,
                subject_registrations__status__in=valid_statuses,
            ).distinct().order_by('roll_number')
        return cohort_qs.distinct().order_by('roll_number')
    cross_cohort_keywords = ('MINOR', 'MDC', 'MULTI', 'SECOND_LANG', 'LANGUAGE', 'AEC')

    if assignment.course_basket_item_id:
        reg_q = Q(subject_registrations__course_basket_item_id=assignment.course_basket_item_id)
        if assignment.subject_id:
            subj_q = Q(subject_registrations__course_basket_item__subject_id=assignment.subject_id)
            if ay_id:
                subj_q &= Q(academic_class__academic_year_id=ay_id)
            if sem_num:
                subj_q &= Q(subject_registrations__course_basket_item__course_basket__semester_number=sem_num)
            reg_q |= subj_q

        qs = base_enr.filter(
            reg_q,
            subject_registrations__status__in=valid_statuses,
        )
        # Keep non-outward home CORE/PRACTICAL/ELECTIVE/FOUNDATION items scoped to offering class unless common/shared
        paper_type = str(getattr(item, 'paper_type', '') or '').upper().strip()
        is_cross_cohort = (
            bool(getattr(item, 'is_common_subject', False))
            or bool(getattr(assignment, 'is_sharing', False))
            or any(k in paper_type for k in cross_cohort_keywords)
        )
        if not is_cross_cohort:
            qs = qs.filter(academic_class_id=assignment.academic_class_id)
        return qs.distinct().order_by('roll_number')

    if assignment.subject_id:
        from academics.models import CourseBasketItem
        item_qs = CourseBasketItem.objects.filter(
            subject_id=assignment.subject_id,
            is_active=True,
        )
        if ay_id:
            item_qs = item_qs.filter(course_basket__academic_class__academic_year_id=ay_id)
        if sem_num:
            item_qs = item_qs.filter(course_basket__semester_number=sem_num)

        matching_items = list(item_qs.values('paper_type', 'is_common_subject'))
        if not matching_items:
            matching_items = list(
                CourseBasketItem.objects.filter(
                    subject_id=assignment.subject_id,
                    is_active=True,
                ).values('paper_type', 'is_common_subject')
            )

        is_cross_cohort = bool(getattr(assignment, 'is_sharing', False)) or any(
            bool(mi.get('is_common_subject'))
            or any(k in str(mi.get('paper_type') or '').upper().strip() for k in cross_cohort_keywords)
            for mi in matching_items
        )
        if is_cross_cohort:
            subj_q = Q(subject_registrations__course_basket_item__subject_id=assignment.subject_id)
            if ay_id:
                subj_q &= Q(academic_class__academic_year_id=ay_id)
            if sem_num:
                subj_q &= Q(subject_registrations__course_basket_item__course_basket__semester_number=sem_num)
            return base_enr.filter(
                subj_q,
                subject_registrations__status__in=valid_statuses,
            ).distinct().order_by('roll_number')

    return base_enr.filter(academic_class_id=assignment.academic_class_id).order_by('roll_number')


def resolve_hod_subject_teacher_status(user, dept=None):
    """
    Determines whether an HOD account has Subject Teacher / Faculty mode enabled
    based on active TeacherAssignment records (in active/non-archived cohorts) or
    Second Language department status.
    """
    if not user or not getattr(user, 'is_authenticated', False):
        return False, 0

    from django.db.models import Q
    from faculty.models import TeacherAssignment

    assignments = TeacherAssignment.objects.filter(
        teacher__user=user,
        is_active=True,
    ).filter(
        Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
    ).exclude(
        academic_class__academic_year__is_archived=True
    ).exclude(
        academic_class__is_active=False
    ).select_related('academic_class__academic_year', 'course_basket_item__course_basket', 'subject')

    valid_ids = set()
    for a in assignments:
        ac = a.academic_class
        if ac and isinstance(getattr(ac, 'active_semesters', None), list) and ac.active_semesters:
            sem_num = (
                getattr(a.course_basket_item.course_basket, 'semester_number', None)
                if (a.course_basket_item and getattr(a.course_basket_item, 'course_basket', None))
                else getattr(a.subject, 'semester_number', None)
            )
            enabled_sems = get_admin_enabled_semesters_for_class(ac, role_key='SUBJECT_TEACHER')
            if sem_num and enabled_sems and sem_num not in enabled_sems:
                continue
            if not enabled_sems:
                continue
        valid_ids.add(a.id)

    assigned_count = len(valid_ids)

    managed_depts = []
    if dept is not None:
        managed_depts = [dept]
    elif getattr(user, 'role', None) == 'HOD':
        managed_depts = get_hod_managed_departments(user, raise_exception=False)
        if not managed_depts:
            single = get_active_hod_department(user, raise_exception=False)
            managed_depts = [single] if single else []

    is_second_lang = any(
        bool(classify_language_department(d).get('is_second_language_department'))
        for d in managed_depts
    )
    has_access = assigned_count > 0 or is_second_lang
    return has_access, assigned_count


def get_active_hod_department_id(user, raise_exception=True):
    """Returns the primary key (id) of the active assigned department."""
    dept = get_active_hod_department(user, raise_exception=raise_exception)
    return dept.id if dept else None


def is_hod_of_department(user, department):
    """Verifies whether the given user is the currently active HOD of the specified department."""
    if not user or not department:
        return False
    active_dept = get_active_hod_department(user, raise_exception=False)
    if not active_dept:
        return False
    return active_dept.id == department.id


def ensure_hod_teacher_profile(user, department):
    """
    Ensures that an active HOD has an active TeacherProfile linked to their department.
    Guarantees HODs are eligible for subject allocations, class assignments, and workload views.
    """
    if not user or not department:
        return None
    from faculty.models import TeacherProfile
    dept_level = getattr(department, 'academic_level', None) or 'UG'
    profile = TeacherProfile.objects.filter(user=user).first()
    if not profile:
        try:
            profile = TeacherProfile.objects.create(
                user=user,
                department=department,
                academic_level=dept_level,
                employee_id=getattr(user, 'username', f"HOD_{user.id}"),
                is_active=True
            )
        except Exception:
            profile = TeacherProfile.objects.filter(user=user).first()
    else:
        changed = False
        if not profile.is_active:
            profile.is_active = True
            changed = True
        if profile.department_id != department.id:
            profile.department = department
            changed = True
        if getattr(profile, 'academic_level', None) != dept_level:
            profile.academic_level = dept_level
            changed = True
        if changed:
            try:
                profile.save(update_fields=['is_active', 'department', 'academic_level', 'updated_at'])
            except Exception:
                pass
    return profile


def get_admin_enabled_semesters_for_class(academic_class, role_key=None):
    """
    Returns sorted list of semester numbers explicitly enabled by System Admin
    for the given AcademicClass (and optional portal role key such as
    'HOD', 'CLASS_TEACHER', 'SUBJECT_TEACHER', 'STUDENT', 'PARENT', 'PRINCIPAL').
    Returns an empty list when Admin has not enabled any semesters or the
    cohort/year is inactive/archived.
    """
    if not academic_class or not getattr(academic_class, 'is_active', True):
        return []

    ay = getattr(academic_class, 'academic_year', None)
    if ay and getattr(ay, 'is_archived', False):
        return []

    raw_active = getattr(academic_class, 'active_semesters', None)
    if not isinstance(raw_active, list) or not raw_active:
        return []

    year_num = getattr(academic_class, 'year_number', None)
    sem_nums = sorted({
        int(s) for s in raw_active
        if str(s).isdigit() and (not year_num or ((int(s) - 1) // 2 + 1) == int(year_num))
    })
    if not sem_nums:
        return []

    if not role_key:
        return sem_nums

    cfg = getattr(academic_class, 'portal_sync_config', None) or {}
    sem_roles = cfg.get('semester_roles') if isinstance(cfg, dict) else None
    if not isinstance(sem_roles, dict):
        return sem_nums

    norm_role = str(role_key).upper().strip()
    allowed = []
    for s in sem_nums:
        roles_for_sem = sem_roles.get(str(s))
        if roles_for_sem is None or norm_role in roles_for_sem:
            allowed.append(s)
    return allowed


def is_semester_enabled_by_admin(academic_class, semester_number, role_key=None):
    """Checks whether a specific semester_number is enabled by Admin for the class/role."""
    if semester_number is None or not str(semester_number).isdigit():
        return False
    return int(semester_number) in get_admin_enabled_semesters_for_class(
        academic_class, role_key=role_key
    )
