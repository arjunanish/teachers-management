from datetime import date as dt_date
from django.db.models import Q
from django.utils import timezone

from rest_framework import status
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied

from accounts.models import CustomUser
from academics.models import AcademicClass, CourseBasketItem, Department
from common.utils import (
    get_active_hod_department,
    get_hod_managed_department_ids,
    get_hod_managed_departments,
    get_admin_enabled_semesters_for_class,
    resolve_hod_stream_context,
)
from attendance.models import AttendanceRecord, AttendanceSession
from attendance.services import is_session_editable_by_teacher, resolve_period_timing
from faculty.models import TeacherAssignment, ClassTeacherAssignment
from faculty.views.utils import resolve_active_class_for_class_teacher
from grading.models import CourseCreditConfig, FYUGPMarkRecord, StudentMark
from grading.fyugp import compute_subject_result_row

from ..models import StudentAcademicEnrollment, StudentSubjectEnrollment
from .utils import format_batch_sem


EXCLUDED_EXTERNAL_PAPER_TYPES = {
    'ELECTIVE',
    'CORE',
    'DSE',
    'SEC',
    'VAC',
    'PRACTICAL',
    'FOUNDATION',
}

EXTERNAL_CATEGORY_LABELS = {
    'LANGUAGE': 'Language',
    'MDC': 'MDC',
    'MINOR_1': 'Minor 1',
    'MINOR_2': 'Minor 2',
}

EXTERNAL_CATEGORY_ORDER = ['LANGUAGE', 'MDC', 'MINOR_1', 'MINOR_2']


def _classify_external_category(paper_type, is_language_dept=False):
    """
    Maps a CourseBasketItem paper_type to one of the four allowed external categories:
    LANGUAGE, MDC, MINOR_1, MINOR_2. Returns None for excluded types (including ELECTIVE).
    """
    raw = str(paper_type or '').upper().strip()
    norm = raw.replace('-', '_').replace(' ', '_')
    if raw in EXCLUDED_EXTERNAL_PAPER_TYPES or norm in EXCLUDED_EXTERNAL_PAPER_TYPES:
        return None
    if 'ELECTIVE' in norm:
        return None
    if 'MDC' in norm:
        return 'MDC'
    if 'LANG' in norm or norm in {'AEC', 'ENGLISH', 'SECOND_LANG', 'SECOND_LANGUAGE'}:
        return 'LANGUAGE'
    if '2' in norm and 'MINOR' in norm:
        return 'MINOR_2'
    if 'MINOR' in norm:
        return 'MINOR_1'
    if is_language_dept:
        return 'LANGUAGE'
    return None


class ExternalOutgoingStudentsView(APIView):
    """
    GET /api/v1/students/external-outgoing/
    Read-only endpoint returning a department's or class's outgoing students enrolled
    in external Language, MDC, Minor 1, or Minor 2 offerings (explicitly excluding Elective),
    along with attendance history, lock/unlock status, and CCA/ESE/internal marks summary.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        role = getattr(user, 'role', '')

        if role not in [
            CustomUser.Role.HOD,
            CustomUser.Role.TEACHER,
            CustomUser.Role.PRINCIPAL,
            CustomUser.Role.ADMIN,
        ]:
            raise PermissionDenied("You are not authorized to view External outgoing student records.")

        from accounts.principal_portal_helpers import (
            normalize_academic_level_param,
            resolve_department_academic_level,
        )
        raw_lvl = request.query_params.get('academic_level') or request.query_params.get('level')
        level_param = normalize_academic_level_param(raw_lvl, allow_all=True) if raw_lvl else 'ALL'
        if level_param == '__INVALID__':
            return Response(
                {"detail": "academic_level must be 'UG', 'PG', or 'ALL'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        managed_dept_ids = set()
        scoped_course = None
        ct_class = None
        dept_meta = None
        role_key = 'PRINCIPAL'

        if role == CustomUser.Role.HOD:
            role_key = 'HOD'
            dept = get_active_hod_department(user, raise_exception=True)
            managed_depts = get_hod_managed_departments(user, raise_exception=False) or [dept]
            managed_dept_ids = {d.id for d in managed_depts}
            req_dept_id = request.query_params.get('department_id') or request.query_params.get('dept_id')
            if req_dept_id and str(req_dept_id).isdigit() and int(req_dept_id) not in managed_dept_ids:
                raise PermissionDenied("You are not authorized to access another department's outgoing students.")
            _, _, scoped_course = resolve_hod_stream_context(user, request=request)
            dept_meta = {"id": dept.id, "code": dept.code, "name": dept.name}
        elif role == CustomUser.Role.TEACHER:
            role_key = 'CLASS_TEACHER'
            ct_class = resolve_active_class_for_class_teacher(user)
            if not ct_class:
                has_any_ct = (
                    ClassTeacherAssignment.objects.filter(
                        faculty=user,
                        academic_class__is_active=True,
                        academic_year__is_archived=False,
                    ).exists()
                    if hasattr(ClassTeacherAssignment, 'academic_year')
                    else ClassTeacherAssignment.objects.filter(
                        faculty=user,
                        academic_class__is_active=True,
                        academic_class__academic_year__is_archived=False,
                    ).exists()
                )
                if not has_any_ct:
                    raise PermissionDenied("External outgoing view for teachers is restricted to assigned Class Teachers.")
        elif role == CustomUser.Role.PRINCIPAL:
            role_key = 'PRINCIPAL'
            req_dept_id = request.query_params.get('department_id') or request.query_params.get('dept_id')
            if req_dept_id and str(req_dept_id).isdigit():
                scoped_dept = Department.objects.filter(id=int(req_dept_id), is_active=True).first()
                if scoped_dept:
                    managed_dept_ids = {scoped_dept.id}
                    dept_meta = {"id": scoped_dept.id, "code": scoped_dept.code, "name": scoped_dept.name}
        else:
            role_key = 'ADMIN'
            req_dept_id = request.query_params.get('department_id') or request.query_params.get('dept_id')
            if req_dept_id and str(req_dept_id).isdigit():
                scoped_dept = Department.objects.filter(id=int(req_dept_id), is_active=True).first()
                if scoped_dept:
                    managed_dept_ids = {scoped_dept.id}
                    dept_meta = {"id": scoped_dept.id, "code": scoped_dept.code, "name": scoped_dept.name}

        # Minor/MDC External Inter-Department tracking is strictly UG-only.
        is_pg_dept = False
        if managed_dept_ids:
            scoped_depts = list(Department.objects.filter(id__in=managed_dept_ids))
            if scoped_depts and all(resolve_department_academic_level(d) == 'PG' for d in scoped_depts):
                is_pg_dept = True
        elif ct_class and (
            getattr(ct_class, 'academic_level', None) == 'PG'
            or (ct_class.course and ct_class.course.department and resolve_department_academic_level(ct_class.course.department) == 'PG')
        ):
            is_pg_dept = True

        if level_param == 'PG' or is_pg_dept:
            empty = self._empty_payload(dept_meta, role)
            empty["academic_level"] = "PG"
            empty["ug_only"] = True
            empty["detail"] = "External / Inter-Department Minor & MDC tracking applies only to UG programmes."
            return Response(empty, status=status.HTTP_200_OK)

        # Base queryset of active registered subject enrollments in non-archived UG cohorts only
        base_qs = (
            StudentSubjectEnrollment.objects.filter(
                status__in=[StudentSubjectEnrollment.Status.REGISTERED, 'ENROLLED', 'APPROVED'],
                course_basket_item__is_active=True,
                course_basket_item__course_basket__is_active=True,
                student_academic_enrollment__status__in=[
                    StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
                    'ACTIVE',
                ],
                student_academic_enrollment__academic_class__is_active=True,
                student_academic_enrollment__academic_class__academic_year__is_archived=False,
            )
            .exclude(student_academic_enrollment__academic_class__academic_level='PG')
            .exclude(student_academic_enrollment__student__department__academic_level='PG')
            .exclude(student_academic_enrollment__academic_class__course__department__academic_level='PG')
            .exclude(course_basket_item__course_basket__academic_class__academic_level='PG')
            .exclude(course_basket_item__subject__course__department__academic_level='PG')
            .exclude(course_basket_item__paper_type__in=list(EXCLUDED_EXTERNAL_PAPER_TYPES))
            .select_related(
                'student_academic_enrollment__student__user',
                'student_academic_enrollment__student__department',
                'student_academic_enrollment__academic_class__course__department',
                'student_academic_enrollment__academic_class__academic_year',
                'course_basket_item__subject__course__department',
                'course_basket_item__course_basket__academic_class__course__department',
                'course_basket_item__course_basket__academic_class__academic_year',
            )
        )

        # Apply strict role & selected department scope
        if role == CustomUser.Role.HOD or (role in [CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN] and managed_dept_ids):
            base_qs = base_qs.filter(
                Q(student_academic_enrollment__student__department_id__in=managed_dept_ids)
                | Q(student_academic_enrollment__academic_class__course__department_id__in=managed_dept_ids)
            )
            if scoped_course:
                base_qs = base_qs.filter(student_academic_enrollment__academic_class__course=scoped_course)
        elif role == CustomUser.Role.TEACHER:
            if not ct_class:
                return Response(self._empty_payload(dept_meta, role), status=status.HTTP_200_OK)
            batch_student_ids = list(
                StudentAcademicEnrollment.objects.filter(
                    academic_class__course_id=ct_class.course_id,
                    academic_class__academic_year_id=ct_class.academic_year_id,
                    status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, 'ACTIVE'],
                )
                .values_list('student_id', flat=True)
                .distinct()
            )
            base_qs = base_qs.filter(
                Q(
                    student_academic_enrollment__academic_class__course_id=ct_class.course_id,
                    student_academic_enrollment__academic_class__academic_year_id=ct_class.academic_year_id,
                )
                | Q(student_academic_enrollment__student_id__in=batch_student_ids)
            )
            if ct_class.course and ct_class.course.department:
                d = ct_class.course.department
                dept_meta = {"id": d.id, "code": d.code, "name": d.name}

        raw_regs = list(base_qs)
        if not raw_regs:
            return Response(self._empty_payload(dept_meta, role), status=status.HTTP_200_OK)

        # Preload active TeacherAssignments mapped by basket item ID and subject ID
        all_item_ids = {r.course_basket_item_id for r in raw_regs if r.course_basket_item_id}
        all_sub_ids = {
            r.course_basket_item.subject_id
            for r in raw_regs
            if r.course_basket_item and r.course_basket_item.subject_id
        }

        ta_by_item = {}
        ta_by_sub_ay = {}
        ta_by_sub = {}
        if all_item_ids or all_sub_ids:
            tas = (
                TeacherAssignment.objects.filter(
                    Q(course_basket_item_id__in=all_item_ids) | Q(subject_id__in=all_sub_ids),
                    is_active=True,
                )
                .select_related(
                    'teacher__user',
                    'teacher__department',
                    'academic_class__course__department',
                    'academic_class__academic_year',
                    'subject__course__department',
                    'target_department',
                )
                .order_by('-is_primary', 'id')
            )
            for ta in tas:
                if ta.course_basket_item_id:
                    ta_by_item.setdefault(ta.course_basket_item_id, []).append(ta)
                if ta.subject_id:
                    ay_id = ta.academic_class.academic_year_id if ta.academic_class else None
                    ta_by_sub_ay.setdefault((ta.subject_id, ay_id), []).append(ta)
                    ta_by_sub.setdefault(ta.subject_id, []).append(ta)

        # Filter to true External outgoing offerings in the 4 allowed categories & Admin-enabled semesters
        class_enabled_cache = {}
        outgoing_entries = []

        for reg in raw_regs:
            enr = reg.student_academic_enrollment
            st = enr.student
            stu_ac = enr.academic_class
            item = reg.course_basket_item
            basket = item.course_basket if item else None
            sub = item.subject if item else None
            if not st or not stu_ac or not item or not sub:
                continue

            sem_num = (
                basket.semester_number
                if (basket and basket.semester_number)
                else (getattr(sub, 'semester_number', None) or getattr(stu_ac, 'current_semester', 1))
            )

            # Enforce Admin-enabled semester governance on the student's batch
            batch_key = (stu_ac.course_id, stu_ac.academic_year_id, int(sem_num))
            if batch_key not in class_enabled_cache:
                target_yr = (int(sem_num) - 1) // 2 + 1
                sem_ac = (
                    AcademicClass.objects.filter(
                        course_id=stu_ac.course_id,
                        academic_year_id=stu_ac.academic_year_id,
                        year_number=target_yr,
                        is_active=True,
                        academic_year__is_archived=False,
                    )
                    .select_related('academic_year')
                    .first()
                    or stu_ac
                )
                eff_role = None if role_key == 'ADMIN' else role_key
                enabled_sems = get_admin_enabled_semesters_for_class(sem_ac, role_key=eff_role)
                # Also allow if any active class in the batch enabled this semester for the role
                if int(sem_num) not in enabled_sems:
                    batch_classes = AcademicClass.objects.filter(
                        course_id=stu_ac.course_id,
                        academic_year_id=stu_ac.academic_year_id,
                        is_active=True,
                        academic_year__is_archived=False,
                    )
                    batch_ok = any(
                        int(sem_num) in get_admin_enabled_semesters_for_class(bc, role_key=eff_role)
                        for bc in batch_classes
                    )
                    class_enabled_cache[batch_key] = batch_ok
                else:
                    class_enabled_cache[batch_key] = True

            if not class_enabled_cache[batch_key]:
                continue

            home_dept = st.department or (stu_ac.course.department if stu_ac.course else None)
            home_dept_id = home_dept.id if home_dept else None

            # Pick the matching TeacherAssignment for this student's department/batch
            ay_id = (
                basket.academic_class.academic_year_id
                if (basket and basket.academic_class)
                else stu_ac.academic_year_id
            )
            candidates = (
                ta_by_item.get(item.id)
                or ta_by_sub_ay.get((sub.id, ay_id))
                or ta_by_sub.get(sub.id)
                or []
            )
            matched_ta = None
            if candidates:
                matched_ta = next(
                    (c for c in candidates if home_dept_id and c.target_department_id == home_dept_id),
                    None,
                ) or candidates[0]

            sub_dept = sub.course.department if (sub.course and sub.course.department) else None
            cb_dept = (
                basket.academic_class.course.department
                if (basket and basket.academic_class and basket.academic_class.course)
                else None
            )
            ta_dept = (
                matched_ta.teacher.department
                if (matched_ta and matched_ta.teacher and matched_ta.teacher.department)
                else (
                    matched_ta.academic_class.course.department
                    if (matched_ta and matched_ta.academic_class and matched_ta.academic_class.course)
                    else None
                )
            )
            teaching_dept = sub_dept or ta_dept or cb_dept
            teaching_dept_id = teaching_dept.id if teaching_dept else None
            is_lang_dept = bool(teaching_dept and getattr(teaching_dept, 'is_language_department', False))

            cat_key = _classify_external_category(item.paper_type, is_language_dept=is_lang_dept)
            if not cat_key:
                continue

            # Keep only external/other-department or language offerings (never own-department internal Minor/MDC)
            is_external_dept = bool(
                teaching_dept_id and home_dept_id and teaching_dept_id != home_dept_id
            )
            if not is_external_dept and not is_lang_dept:
                continue

            batch_name = (
                stu_ac.academic_year.name
                if stu_ac.academic_year
                else (
                    basket.academic_class.academic_year.name
                    if (basket and basket.academic_class and basket.academic_class.academic_year)
                    else ''
                )
            )

            outgoing_entries.append({
                "reg": reg,
                "enr": enr,
                "st": st,
                "stu_ac": stu_ac,
                "item": item,
                "basket": basket,
                "sub": sub,
                "sem_num": int(sem_num),
                "batch_name": batch_name,
                "home_dept": home_dept,
                "teaching_dept": teaching_dept,
                "matched_ta": matched_ta,
                "candidate_tas": candidates,
                "category": cat_key,
            })

        if not outgoing_entries:
            return Response(self._empty_payload(dept_meta, role), status=status.HTTP_200_OK)

        # Build global filter metadata BEFORE narrowing by optional query params
        all_batches = sorted(list({e['batch_name'] for e in outgoing_entries if e['batch_name']}), reverse=True)
        home_depts_map = {}
        teaching_depts_map = {}
        for e in outgoing_entries:
            hd = e['home_dept']
            if hd and hd.id not in home_depts_map:
                home_depts_map[hd.id] = {"id": hd.id, "code": hd.code, "name": hd.name}
            td = e['teaching_dept']
            if td and td.id not in teaching_depts_map:
                teaching_depts_map[td.id] = {"id": td.id, "code": td.code, "name": td.name}

        req_batch = (request.query_params.get('batch') or '').strip()
        req_sem = (request.query_params.get('semester') or '').strip()
        req_cat = (request.query_params.get('category') or request.query_params.get('course_type') or 'ALL').upper().strip().replace(' ', '_')
        if req_cat in {'SECOND_LANG', 'SECOND_LANGUAGE', 'AEC'}:
            req_cat = 'LANGUAGE'
        req_home_dept = (request.query_params.get('home_dept') or '').strip()
        req_dest_dept = (
            request.query_params.get('destination_dept')
            or request.query_params.get('dest_dept')
            or request.query_params.get('teaching_dept')
            or ''
        ).strip()
        req_sub_id = (request.query_params.get('subject_id') or '').strip()
        req_item_id = (request.query_params.get('basket_item_id') or '').strip()
        req_date_str = (request.query_params.get('date') or '').strip()
        req_search = (request.query_params.get('search') or '').strip()

        target_date_obj = None
        if req_date_str:
            try:
                target_date_obj = dt_date.fromisoformat(req_date_str)
            except ValueError:
                target_date_obj = None

        # Filter by home_dept and batch first so semesters + category counts stay accurate
        scoped_entries = outgoing_entries
        if req_home_dept and req_home_dept.upper() != 'ALL':
            if req_home_dept.isdigit():
                scoped_entries = [e for e in scoped_entries if e['home_dept'] and e['home_dept'].id == int(req_home_dept)]
            else:
                scoped_entries = [e for e in scoped_entries if e['home_dept'] and e['home_dept'].code.upper() == req_home_dept.upper()]

        if req_batch and req_batch.upper() != 'ALL':
            scoped_entries = [e for e in scoped_entries if e['batch_name'] == req_batch]

        available_semesters = sorted(list({e['sem_num'] for e in scoped_entries}))
        if req_sem and req_sem.upper() != 'ALL' and req_sem.isdigit():
            scoped_entries = [e for e in scoped_entries if e['sem_num'] == int(req_sem)]

        # Filter by destination (teaching) department if requested
        if req_dest_dept and req_dest_dept.upper() != 'ALL':
            if req_dest_dept.isdigit():
                scoped_entries = [
                    e for e in scoped_entries
                    if e['teaching_dept'] and e['teaching_dept'].id == int(req_dest_dept)
                ]
            else:
                scoped_entries = [
                    e for e in scoped_entries
                    if e['teaching_dept'] and e['teaching_dept'].code.upper() == req_dest_dept.upper()
                ]

        # Compute dynamic category counts prior to applying category filter
        cat_counts = {c: 0 for c in EXTERNAL_CATEGORY_ORDER}
        for e in scoped_entries:
            cat_counts[e['category']] = cat_counts.get(e['category'], 0) + 1

        category_options = [{"id": "ALL", "label": "All Categories", "count": len(scoped_entries)}]
        for ck in EXTERNAL_CATEGORY_ORDER:
            category_options.append({
                "id": ck,
                "label": EXTERNAL_CATEGORY_LABELS[ck],
                "count": cat_counts.get(ck, 0),
            })

        # Apply category filter to drive dynamic Subject dropdown
        cat_entries = scoped_entries
        if req_cat and req_cat != 'ALL' and req_cat in EXTERNAL_CATEGORY_ORDER:
            cat_entries = [e for e in cat_entries if e['category'] == req_cat]

        subjects_map = {}
        for e in cat_entries:
            sub = e['sub']
            item = e['item']
            ta = e['matched_ta']
            td = e['teaching_dept']
            fac_name = "Faculty Pending"
            if ta and ta.teacher and ta.teacher.user:
                fac_name = ta.teacher.user.get_full_name() or ta.teacher.user.username
            key = (sub.id, e['category'])
            if key not in subjects_map:
                subjects_map[key] = {
                    "subject_id": sub.id,
                    "subject_code": sub.code,
                    "subject_name": sub.name,
                    "basket_item_ids": [item.id],
                    "basket_item_id": item.id,
                    "category": e['category'],
                    "category_label": EXTERNAL_CATEGORY_LABELS[e['category']],
                    "paper_type": item.paper_type,
                    "credits": getattr(sub, 'credits', 3) or 3,
                    "semester_numbers": {e['sem_num']},
                    "teaching_department_id": td.id if td else None,
                    "teaching_department_code": td.code if td else "",
                    "teaching_department_name": td.name if td else "",
                    "faculty_name": fac_name,
                    "student_count": 0,
                }
            else:
                if item.id not in subjects_map[key]["basket_item_ids"]:
                    subjects_map[key]["basket_item_ids"].append(item.id)
                subjects_map[key]["semester_numbers"].add(e['sem_num'])
            subjects_map[key]["student_count"] += 1

        subject_options = []
        for val in subjects_map.values():
            val["semester_numbers"] = sorted(list(val["semester_numbers"]))
            subject_options.append(val)
        subject_options.sort(key=lambda x: (x["category"], x["subject_code"], x["subject_name"]))

        # Narrow final student rows by selected subject/basket_item + search query
        final_entries = cat_entries
        if req_item_id and req_item_id.isdigit():
            final_entries = [e for e in final_entries if e['item'].id == int(req_item_id)]
        elif req_sub_id and req_sub_id.upper() != 'ALL' and req_sub_id.isdigit():
            final_entries = [e for e in final_entries if e['sub'].id == int(req_sub_id)]

        if req_search:
            sq = req_search.lower()
            def _matches_search(e):
                u = e['st'].user if e['st'] else None
                full_name = (u.get_full_name() or u.username if u else '').lower()
                return (
                    sq in full_name
                    or sq in (e['st'].admission_number or '').lower()
                    or sq in (e['st'].register_number or '').lower()
                    or sq in (e['enr'].roll_number or '').lower()
                    or sq in (e['sub'].code or '').lower()
                    or sq in (e['sub'].name or '').lower()
                    or sq in ((e['teaching_dept'].name if e['teaching_dept'] else '')).lower()
                )
            final_entries = [e for e in final_entries if _matches_search(e)]

        final_entries.sort(key=lambda e: (
            e['category'],
            e['sub'].code or '',
            e['enr'].roll_number or '',
            e['st'].admission_number or '',
        ))

        enr_ids = list({e['enr'].id for e in final_entries})
        student_ids = list({e['st'].id for e in final_entries})
        batch_enr_ids_by_student = {}
        if student_ids:
            for e_row in StudentAcademicEnrollment.objects.filter(
                student_id__in=student_ids,
                status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, 'ACTIVE'],
            ).values('id', 'student_id'):
                batch_enr_ids_by_student.setdefault(e_row['student_id'], []).append(e_row['id'])

        all_student_enr_ids = list({eid for eids in batch_enr_ids_by_student.values() for eid in eids} | set(enr_ids))
        sel_item_ids = list({e['item'].id for e in final_entries})
        sel_sub_ids = list({e['sub'].id for e in final_entries})
        sel_ta_ids = list({ta.id for e in final_entries for ta in e['candidate_tas']})

        # Query AttendanceRecords for selected students across matched external items/subjects
        att_records_by_student_sub = {}
        if all_student_enr_ids and (sel_item_ids or sel_sub_ids):
            rec_qs = (
                AttendanceRecord.objects.filter(
                    enrollment_id__in=all_student_enr_ids,
                    session__session_type=AttendanceSession.SessionType.SUBJECT_LECTURE,
                )
                .filter(
                    Q(session__assignment__course_basket_item_id__in=sel_item_ids)
                    | Q(session__assignment__subject_id__in=sel_sub_ids)
                )
                .select_related(
                    'enrollment',
                    'session__assignment__subject',
                    'session__assignment__course_basket_item',
                    'session__assignment__teacher__user',
                    'session__substitute_teacher__user',
                )
                .order_by('-session__session_date', '-session__period_number', '-session_id')
            )
            for rec in rec_qs:
                sess = rec.session
                ta = sess.assignment if sess else None
                if not sess or not ta or not ta.subject_id:
                    continue
                key = (rec.enrollment.student_id, ta.subject_id)
                att_records_by_student_sub.setdefault(key, []).append(rec)

        # Build date-sorted session history (and unlock controls) for the selected offerings
        now = timezone.now()
        user_managed_dept_ids = (
            get_hod_managed_department_ids(user, raise_exception=False)
            if role == CustomUser.Role.HOD
            else set()
        )
        sessions_list = []
        if sel_ta_ids or sel_item_ids or sel_sub_ids:
            sess_qs = (
                AttendanceSession.objects.filter(session_type=AttendanceSession.SessionType.SUBJECT_LECTURE)
                .filter(
                    Q(assignment_id__in=sel_ta_ids)
                    | Q(assignment__course_basket_item_id__in=sel_item_ids)
                )
                .select_related(
                    'assignment__subject__course__department',
                    'assignment__course_basket_item',
                    'assignment__academic_class__course__department',
                    'assignment__teacher__user',
                    'assignment__teacher__department',
                    'substitute_teacher__user',
                    'unlocked_by',
                )
                .prefetch_related('records')
                .distinct()
                .order_by('-session_date', '-period_number', '-id')
            )
            if target_date_obj:
                sess_qs = sess_qs.filter(session_date=target_date_obj)

            allowed_ta_sub_pairs = {(e['sub'].id) for e in final_entries}
            for s in sess_qs[:100]:
                ta = s.assignment
                if not ta or ta.subject_id not in allowed_ta_sub_pairs:
                    continue
                can_edit, is_locked_eff, expired_24h, _deadline = is_session_editable_by_teacher(s, now=now)
                teach_cls = s.academic_class or ta.academic_class
                teach_cls_dept_id = teach_cls.course.department_id if (teach_cls and teach_cls.course) else None
                teach_dept = (
                    (ta.subject.course.department if (ta.subject and ta.subject.course) else None)
                    or (ta.teacher.department if ta.teacher else None)
                    or (teach_cls.course.department if (teach_cls and teach_cls.course) else None)
                )
                can_unlock = bool(
                    role in (CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL)
                    or (
                        role == CustomUser.Role.HOD
                        and teach_cls_dept_id
                        and teach_cls_dept_id in user_managed_dept_ids
                    )
                )
                # Count attendance strictly among our outgoing students when present
                recs = list(s.records.all())
                scoped_recs = [r for r in recs if r.enrollment_id in set(all_student_enr_ids)]
                disp_recs = scoped_recs if scoped_recs else recs

                teacher_obj = s.substitute_teacher or ta.teacher
                fac_name = (
                    teacher_obj.user.get_full_name() or teacher_obj.user.username
                    if (teacher_obj and teacher_obj.user)
                    else "—"
                )
                unlocked_by_name = (
                    s.unlocked_by.get_full_name() or s.unlocked_by.username
                    if s.unlocked_by
                    else None
                )
                sessions_list.append({
                    "id": s.id,
                    "session_date": s.session_date.isoformat(),
                    "period_number": s.period_number,
                    "period_timing": resolve_period_timing(s.period_number, slot=s.timetable_slot, academic_class=teach_cls, target_date=s.session_date),
                    "subject_id": ta.subject_id,
                    "subject_code": ta.subject.code if ta.subject else "",
                    "subject_name": ta.subject.name if ta.subject else "",
                    "teaching_department_id": teach_dept.id if teach_dept else None,
                    "teaching_department_code": teach_dept.code if teach_dept else "",
                    "teaching_department_name": teach_dept.name if teach_dept else "",
                    "faculty_name": fac_name,
                    "is_locked": is_locked_eff,
                    "expired_24h": expired_24h,
                    "unlocked_at": s.unlocked_at.isoformat() if s.unlocked_at else None,
                    "unlocked_by_name": unlocked_by_name,
                    "can_unlock": can_unlock,
                    "total_marked": len(disp_recs),
                    "present_count": sum(1 for r in disp_recs if r.status == 'PRESENT'),
                    "late_count": sum(1 for r in disp_recs if r.status == 'LATE'),
                    "absent_count": sum(1 for r in disp_recs if r.status == 'ABSENT'),
                    "excused_count": sum(1 for r in disp_recs if r.status == 'EXCUSED'),
                })

        # Query FYUGP CCA/ESE and legacy StudentMark records for read-only marks summary
        fyugp_by_student_sub = {}
        if all_student_enr_ids and (sel_item_ids or sel_sub_ids):
            fy_qs = (
                FYUGPMarkRecord.objects.filter(enrollment_id__in=all_student_enr_ids)
                .filter(
                    Q(assignment__course_basket_item_id__in=sel_item_ids)
                    | Q(assignment__subject_id__in=sel_sub_ids)
                )
                .select_related(
                    'enrollment',
                    'assignment__subject',
                    'assignment__fyugp_mark_config',
                )
            )
            for fr in fy_qs:
                ta = fr.assignment
                if not ta or not ta.subject_id:
                    continue
                fyugp_by_student_sub.setdefault((fr.enrollment.student_id, ta.subject_id), []).append(fr)

        sm_by_student_sub = {}
        if all_student_enr_ids and (sel_item_ids or sel_sub_ids):
            sm_qs = (
                StudentMark.objects.filter(enrollment_id__in=all_student_enr_ids)
                .filter(
                    Q(assessment__assignment__course_basket_item_id__in=sel_item_ids)
                    | Q(assessment__assignment__subject_id__in=sel_sub_ids)
                )
                .select_related('enrollment', 'assessment__assignment__subject')
            )
            for sm in sm_qs:
                ta = sm.assessment.assignment if sm.assessment else None
                if not ta or not ta.subject_id:
                    continue
                sm_by_student_sub.setdefault((sm.enrollment.student_id, ta.subject_id), []).append(sm)

        student_rows = []
        for e in final_entries:
            reg = e['reg']
            enr = e['enr']
            st = e['st']
            stu_ac = e['stu_ac']
            sub = e['sub']
            item = e['item']
            hd = e['home_dept']
            td = e['teaching_dept']
            ta = e['matched_ta']
            user_obj = st.user if st else None
            full_name = (user_obj.get_full_name() or user_obj.username) if user_obj else "Student"
            fac_name = (
                ta.teacher.user.get_full_name() or ta.teacher.user.username
                if (ta and ta.teacher and ta.teacher.user)
                else "Faculty Pending"
            )

            # Build Attendance Stats & Date-Sorted History for this Student+Subject
            raw_att_recs = att_records_by_student_sub.get((st.id, sub.id), [])
            seen_session_ids = set()
            unique_recs = []
            for rec in raw_att_recs:
                if rec.session_id in seen_session_ids:
                    continue
                seen_session_ids.add(rec.session_id)
                unique_recs.append(rec)

            date_filtered_recs = (
                [r for r in unique_recs if r.session.session_date == target_date_obj]
                if target_date_obj
                else unique_recs
            )
            total_sessions = len(unique_recs)
            attended_sessions = sum(1 for r in unique_recs if r.status in ('PRESENT', 'LATE'))
            att_pct = round((attended_sessions / total_sessions) * 100, 1) if total_sessions > 0 else None
            att_status = 'none'
            if att_pct is not None:
                att_status = 'good' if att_pct >= 75.0 else ('warning' if att_pct >= 65.0 else 'critical')

            att_display = (
                f"{att_pct}% ({attended_sessions}/{total_sessions})"
                if total_sessions > 0
                else "Not recorded yet"
            )

            selected_date_status = None
            if target_date_obj:
                selected_date_status = date_filtered_recs[0].status if date_filtered_recs else 'NOT_MARKED'

            session_history = [
                {
                    "session_id": r.session_id,
                    "date": r.session.session_date.isoformat(),
                    "period_number": r.session.period_number,
                    "status": r.status,
                    "late_time": r.late_time.strftime("%H:%M") if r.late_time else None,
                    "remarks": r.remarks or "",
                }
                for r in date_filtered_recs
            ]

            # Build Read-Only Internal / CCA / ESE Marks Summary
            fy_list = fyugp_by_student_sub.get((st.id, sub.id), [])
            sm_list = sm_by_student_sub.get((st.id, sub.id), [])

            marks_summary = {
                "cca_obtained": None,
                "cca_max": None,
                "ese_obtained": None,
                "ese_max": None,
                "internal_obtained": None,
                "internal_max": None,
                "total_obtained": None,
                "total_max": None,
                "percentage": None,
                "grade": None,
                "assessments": [],
                "display": "Not entered yet",
            }

            if fy_list:
                fr = fy_list[0]
                cfg = getattr(fr.assignment, 'fyugp_mark_config', None) if fr.assignment else None
                row = compute_subject_result_row(sub, cfg, fr)
                cca_obt = row.get('cca_total')
                cca_mx = row.get('cca_max')
                ese_obt = row.get('ese_total')
                ese_mx = row.get('ese_max')
                tot_obt = row.get('course_total')
                tot_mx = row.get('grand_max')
                if tot_obt is None and cca_obt is not None:
                    tot_obt = cca_obt
                    tot_mx = cca_mx
                pct_val = round((float(tot_obt) / float(tot_mx)) * 100, 1) if (tot_obt is not None and tot_mx) else None

                parts_disp = []
                if cca_obt is not None:
                    parts_disp.append(f"CCA {cca_obt:g}/{cca_mx:g}")
                if ese_obt is not None:
                    parts_disp.append(f"ESE {ese_obt:g}/{ese_mx:g}")

                marks_summary.update({
                    "cca_obtained": cca_obt,
                    "cca_max": cca_mx,
                    "ese_obtained": ese_obt,
                    "ese_max": ese_mx,
                    "internal_obtained": cca_obt,
                    "internal_max": cca_mx,
                    "total_obtained": tot_obt,
                    "total_max": tot_mx,
                    "percentage": pct_val,
                    "grade": row.get('grade'),
                    "display": " · ".join(parts_disp) if parts_disp else "Not entered yet",
                })

            if sm_list:
                assessments_data = []
                sm_obt_sum = 0.0
                sm_max_sum = 0.0
                has_sm_val = False
                for sm in sm_list:
                    a = sm.assessment
                    obt = float(sm.marks_obtained) if sm.marks_obtained is not None else None
                    mx = float(a.max_marks) if (a and a.max_marks) else 0.0
                    if obt is not None:
                        sm_obt_sum += obt
                        sm_max_sum += mx
                        has_sm_val = True
                    assessments_data.append({
                        "assessment_id": a.id if a else None,
                        "title": a.title if a else "Assessment",
                        "assessment_type": a.assessment_type if a else "INTERNAL",
                        "marks_obtained": obt,
                        "max_marks": mx,
                        "is_absent": getattr(sm, 'is_absent', False),
                    })
                marks_summary["assessments"] = assessments_data
                if marks_summary["internal_obtained"] is None and has_sm_val:
                    sm_pct = round((sm_obt_sum / sm_max_sum) * 100, 1) if sm_max_sum > 0 else None
                    marks_summary.update({
                        "internal_obtained": round(sm_obt_sum, 2),
                        "internal_max": round(sm_max_sum, 2),
                        "total_obtained": round(sm_obt_sum, 2),
                        "total_max": round(sm_max_sum, 2),
                        "percentage": sm_pct,
                        "display": f"{sm_obt_sum:g}/{sm_max_sum:g} ({sm_pct}%)" if sm_pct is not None else f"{sm_obt_sum:g}/{sm_max_sum:g}",
                    })

            student_rows.append({
                "registration_id": reg.id,
                "student_id": str(st.id),
                "enrollment_id": enr.id,
                "student_name": full_name,
                "roll_number": enr.roll_number or st.admission_number or "",
                "admission_number": st.admission_number or "",
                "register_number": st.register_number or st.admission_number or "",
                "email": user_obj.email if user_obj else "",
                "phone": getattr(user_obj, 'phone_number', '') or getattr(st, 'emergency_contact', '') or "",
                "home_department_id": hd.id if hd else None,
                "home_dept_code": hd.code if hd else "",
                "home_dept_name": hd.name if hd else "",
                "admission_batch": e['batch_name'],
                "class_name": str(stu_ac),
                "semester": e['sem_num'],
                "batch_sem_display": format_batch_sem(e['batch_name'], e['sem_num']),
                "category": e['category'],
                "category_label": EXTERNAL_CATEGORY_LABELS[e['category']],
                "paper_type": item.paper_type,
                "basket_item_id": item.id,
                "subject_id": sub.id,
                "subject_code": sub.code,
                "subject_name": sub.name,
                "credits": getattr(sub, 'credits', 3) or 3,
                "teaching_department_id": td.id if td else None,
                "teaching_dept_code": td.code if td else "",
                "teaching_dept_name": td.name if td else "",
                "destination_department_id": td.id if td else None,
                "destination_dept_code": td.code if td else "",
                "destination_dept_name": td.name if td else "",
                "faculty_name": fac_name,
                "assignment_id": ta.id if ta else None,
                "attendance_percentage": att_pct,
                "attendance_display": att_display,
                "attendance_status": att_status,
                "total_sessions": total_sessions,
                "attended_sessions": attended_sessions,
                "selected_date_status": selected_date_status,
                "session_history": session_history,
                "marks": marks_summary,
                "marks_display": marks_summary["display"],
                "registered_at": reg.registered_at,
            })

        return Response({
            "role": role,
            "department": dept_meta,
            "class_name": str(ct_class) if ct_class else None,
            "selected_filters": {
                "batch": req_batch or "ALL",
                "semester": int(req_sem) if (req_sem and req_sem.isdigit()) else "ALL",
                "category": req_cat or "ALL",
                "subject_id": int(req_sub_id) if req_sub_id.isdigit() else "ALL",
                "home_dept": req_home_dept or "ALL",
                "destination_dept": req_dest_dept or "ALL",
                "date": target_date_obj.isoformat() if target_date_obj else "",
            },
            "filter_options": {
                "batches": all_batches,
                "semesters": available_semesters,
                "categories": category_options,
                "subjects": subject_options,
                "home_departments": sorted(list(home_depts_map.values()), key=lambda x: x['name']),
                "teaching_departments": sorted(list(teaching_depts_map.values()), key=lambda x: x['name']),
            },
            "metrics": {
                "total_outgoing_students": len({r["student_id"] for r in student_rows}),
                "total_enrollments": len(student_rows),
                "total_subjects": len(subject_options),
                "total_sessions": len(sessions_list),
            },
            "sessions": sessions_list,
            "students": student_rows,
        }, status=status.HTTP_200_OK)

    def _empty_payload(self, dept_meta, role):
        return {
            "role": role,
            "department": dept_meta,
            "class_name": None,
            "selected_filters": {
                "batch": "ALL",
                "semester": "ALL",
                "category": "ALL",
                "subject_id": "ALL",
                "home_dept": "ALL",
                "date": "",
            },
            "filter_options": {
                "batches": [],
                "semesters": [],
                "categories": [
                    {"id": "ALL", "label": "All Categories", "count": 0},
                    *[{"id": k, "label": EXTERNAL_CATEGORY_LABELS[k], "count": 0} for k in EXTERNAL_CATEGORY_ORDER],
                ],
                "subjects": [],
                "home_departments": [],
                "teaching_departments": [],
            },
            "metrics": {
                "total_outgoing_students": 0,
                "total_enrollments": 0,
                "total_subjects": 0,
                "total_sessions": 0,
            },
            "sessions": [],
            "students": [],
        }
