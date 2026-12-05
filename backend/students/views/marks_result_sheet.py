"""
Unified FYUGP Result Sheet Endpoint (/api/v1/students/marks/result-sheet/).
Strictly role-scoped across Student, Parent, Subject Teacher, Class Teacher, HOD, Principal, and Admin.
"""
import uuid
from django.db.models import Q
from rest_framework import status
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied, ValidationError, NotFound

from accounts.models import CustomUser
from academics.models import AcademicClass, CourseBasket, CourseBasketItem, Subject
from common.utils import get_active_hod_department
from faculty.models import TeacherAssignment, ClassTeacherAssignment
from faculty.views.utils import resolve_safe_hod_department
from grading.models import CourseCreditConfig, FYUGPMarkRecord
from grading.fyugp import (
    compute_fyugp_scheme,
    compute_subject_result_row,
    compute_semester_summary,
    calculate_grade_and_gp,
    grade_from_sgpa,
    default_credit_split,
)

from ..models import (
    StudentMaster,
    StudentAcademicEnrollment,
    StudentSubjectEnrollment,
    ParentStudentLink,
    HistoricalSemesterMark,
)


def _find_student_by_identifier(identifier):
    """Resolves a StudentMaster by UUID, user UUID, admission number, register number, or enrollment ID."""
    if not identifier:
        return None
    ident = str(identifier).strip()

    is_uuid = False
    try:
        uuid.UUID(ident)
        is_uuid = True
    except (ValueError, TypeError):
        is_uuid = False

    if is_uuid:
        st = StudentMaster.objects.select_related('user', 'department', 'course').filter(
            Q(id=ident) | Q(user_id=ident)
        ).first()
        if st:
            return st

    lookup = Q(admission_number__iexact=ident) | Q(register_number__iexact=ident)
    if ident.isdigit():
        lookup |= Q(enrollments__id=int(ident))
    st = StudentMaster.objects.select_related('user', 'department', 'course').filter(lookup).distinct().first()
    if st:
        return st

    enr = StudentAcademicEnrollment.objects.select_related(
        'student__user', 'student__department', 'student__course'
    ).filter(roll_number__iexact=ident).first()
    return enr.student if enr else None


def _resolve_assignment_semester(assignment):
    if assignment.course_basket_item and assignment.course_basket_item.course_basket:
        return assignment.course_basket_item.course_basket.semester_number
    if assignment.subject and assignment.subject.semester_number:
        return assignment.subject.semester_number
    if assignment.academic_class:
        return assignment.academic_class.current_semester
    return 1


class StudentMarksResultSheetView(APIView):
    """
    GET /api/v1/students/marks/result-sheet/
    Query params:
      - student_id (required for HOD/Teacher/Admin/Principal; forbidden for other students)
      - semester (integer semester number OR 'ALL')
      - subject_id ('ALL' or Subject ID)
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        req_student_id = request.query_params.get('student_id') or request.query_params.get('enrollment_id')
        req_semester = str(request.query_params.get('semester') or '').strip()
        req_subject_id = str(request.query_params.get('subject_id') or 'ALL').strip()
        req_scope = str(request.query_params.get('scope') or '').strip().lower()

        allowed_subject_ids = None  # None means all subjects visible

        # 1. Strict Role-Based Access Control
        if user.role == CustomUser.Role.STUDENT:
            own_student = StudentMaster.objects.select_related('user', 'department', 'course').filter(user=user).first()
            if not own_student:
                raise NotFound("Student profile not found.")
            if req_student_id:
                queried = _find_student_by_identifier(req_student_id)
                if not queried or queried.id != own_student.id:
                    raise PermissionDenied("Students are only permitted to view their own marks and results.")
            target_student = own_student

        elif user.role == CustomUser.Role.PARENT:
            links = list(
                ParentStudentLink.objects.filter(parent__user=user).select_related(
                    'student__user', 'student__department', 'student__course'
                )
            )
            if not links:
                raise PermissionDenied("No linked student records found for this parent account.")
            linked_ids = {lnk.student_id for lnk in links}
            if req_student_id:
                queried = _find_student_by_identifier(req_student_id)
                if not queried or queried.id not in linked_ids:
                    raise PermissionDenied("Parents can only view results for their linked student(s).")
                target_student = queried
            else:
                primary = next((lnk for lnk in links if lnk.is_primary_contact), links[0])
                target_student = primary.student

        elif user.role == CustomUser.Role.TEACHER:
            if not req_student_id:
                raise ValidationError({"detail": "student_id is required."})
            target_student = _find_student_by_identifier(req_student_id)
            if not target_student:
                raise NotFound("Student not found.")

            student_enrollments = list(
                StudentAcademicEnrollment.objects.filter(student=target_student).select_related('academic_class')
            )
            student_class_ids = {e.academic_class_id for e in student_enrollments}
            student_reg_item_ids = set(
                StudentSubjectEnrollment.objects.filter(
                    student_academic_enrollment__in=student_enrollments,
                    status=StudentSubjectEnrollment.Status.REGISTERED
                ).values_list('course_basket_item_id', flat=True)
            )

            ct_class_ids = set(
                ClassTeacherAssignment.objects.filter(faculty=user).values_list('academic_class_id', flat=True)
            )
            if getattr(user, 'teacher_profile', None):
                ct_class_ids |= set(
                    AcademicClass.objects.filter(class_teacher=user.teacher_profile).values_list('id', flat=True)
                )

            is_class_teacher = bool(student_class_ids & ct_class_ids) and req_scope != 'subject_teacher'

            if not is_class_teacher:
                teacher_assignments = list(
                    TeacherAssignment.objects.filter(teacher__user=user, is_active=True).select_related('subject')
                )
                matching_subject_ids = set()
                matching_subject_codes = set()
                for ta in teacher_assignments:
                    matched = False
                    if ta.course_basket_item_id:
                        matched = ta.course_basket_item_id in student_reg_item_ids
                    elif ta.academic_class_id in student_class_ids:
                        matched = True
                    if matched and ta.subject_id:
                        matching_subject_ids.add(ta.subject_id)
                        if getattr(ta.subject, 'code', None):
                            matching_subject_codes.add(str(ta.subject.code).upper())

                if not matching_subject_ids:
                    raise PermissionDenied("You are not authorized to view results for this student.")

                allowed_subject_ids = matching_subject_ids
                if req_subject_id and req_subject_id.upper() != 'ALL':
                    allowed_keys = {str(sid) for sid in allowed_subject_ids} | matching_subject_codes
                    if req_subject_id.upper() not in {k.upper() for k in allowed_keys}:
                        raise PermissionDenied("You can only view marks for subjects assigned to you.")

        elif user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user) or get_active_hod_department(user, raise_exception=False)
            if not dept:
                raise PermissionDenied("Active HOD department could not be resolved.")
            if not req_student_id:
                raise ValidationError({"detail": "student_id is required."})
            target_student = _find_student_by_identifier(req_student_id)
            if not target_student:
                raise NotFound("Student not found.")

            belongs_to_dept = (
                target_student.department_id == dept.id
                or target_student.enrollments.filter(academic_class__course__department=dept).exists()
            )
            if not belongs_to_dept:
                raise PermissionDenied("This student does not belong to your department.")

        elif user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            if not req_student_id:
                raise ValidationError({"detail": "student_id is required."})
            target_student = _find_student_by_identifier(req_student_id)
            if not target_student:
                raise NotFound("Student not found.")
        else:
            raise PermissionDenied("Unauthorized role.")

        # 2. Gather Student Enrollments, Active Semesters, Registrations & Saved FYUGP Marks
        enrollments = list(
            StudentAcademicEnrollment.objects.filter(student=target_student)
            .select_related('academic_class__course__department', 'academic_class__academic_year')
            .order_by('academic_class__year_number', 'id')
        )
        primary_enr = next((e for e in enrollments if e.status in ['ENROLLED', 'ACTIVE']), None) or (
            enrollments[-1] if enrollments else None
        )
        primary_class = primary_enr.academic_class if primary_enr else None
        current_sem = primary_class.current_semester if primary_class else 1

        reg_qs = StudentSubjectEnrollment.objects.filter(
            student_academic_enrollment__in=enrollments,
            status=StudentSubjectEnrollment.Status.REGISTERED,
        ).select_related(
            'student_academic_enrollment',
            'course_basket_item__subject',
            'course_basket_item__course_basket',
        )

        fyugp_records = list(
            FYUGPMarkRecord.objects.filter(enrollment__in=enrollments)
            .select_related(
                'assignment__subject',
                'assignment__course_basket_item__course_basket',
                'assignment__fyugp_mark_config',
                'enrollment',
            )
            .order_by('updated_at', 'id')
        )

        hist_marks = {
            hm.semester_number: hm
            for hm in HistoricalSemesterMark.objects.filter(student=target_student).order_by('semester_number')
        }

        # Map all active TeacherAssignments by (academic_class_id, subject_id) and course_basket_item_id
        class_ids = [e.academic_class_id for e in enrollments if e.academic_class_id]
        reg_item_ids = [r.course_basket_item_id for r in reg_qs if r.course_basket_item_id]
        assignments_qs = TeacherAssignment.objects.filter(
            is_active=True
        ).filter(
            Q(academic_class_id__in=class_ids) | Q(course_basket_item_id__in=reg_item_ids)
        ).select_related('subject', 'fyugp_mark_config', 'course_basket_item__course_basket').order_by('-is_primary', 'id')

        ta_by_basket_item = {}
        ta_by_class_subject = {}
        for ta in assignments_qs:
            if ta.course_basket_item_id:
                ta_by_basket_item[ta.course_basket_item_id] = ta
            ta_by_class_subject[(ta.academic_class_id, ta.subject_id)] = ta

        # Map saved FYUGPMarkRecords by (enrollment_id, subject_id) and (enrollment_id, course_basket_item_id)
        rec_by_enr_item = {}
        rec_by_enr_subject = {}
        for rec in fyugp_records:
            ta = rec.assignment
            if ta.course_basket_item_id:
                rec_by_enr_item[(rec.enrollment_id, ta.course_basket_item_id)] = rec
            if ta.subject_id:
                rec_by_enr_subject[(rec.enrollment_id, ta.subject_id)] = rec

        # Organize subjects per semester
        sem_entries_map = {}  # sem_num -> dict[subject_id] = dict(...)

        for r in reg_qs:
            cbi = r.course_basket_item
            sub = cbi.subject if cbi else None
            if not sub:
                continue
            if allowed_subject_ids is not None and sub.id not in allowed_subject_ids:
                continue
            sem_num = (
                cbi.course_basket.semester_number
                if (cbi and cbi.course_basket and cbi.course_basket.semester_number)
                else (sub.semester_number or current_sem)
            )
            enr_obj = r.student_academic_enrollment
            rec = rec_by_enr_item.get((enr_obj.id, cbi.id)) or rec_by_enr_subject.get((enr_obj.id, sub.id))
            ta = (
                rec.assignment
                if rec
                else (ta_by_basket_item.get(cbi.id) or ta_by_class_subject.get((enr_obj.academic_class_id, sub.id)))
            )
            cfg = getattr(ta, 'fyugp_mark_config', None) if ta else None
            sem_entries_map.setdefault(sem_num, {})[sub.id] = {
                "subject": sub,
                "config": cfg,
                "record": rec,
            }

        # Include any FYUGPMarkRecord whose subject wasn't registered via CourseBasketItem (e.g. core class assignment)
        for rec in fyugp_records:
            ta = rec.assignment
            sub = ta.subject
            if not sub:
                continue
            if allowed_subject_ids is not None and sub.id not in allowed_subject_ids:
                continue
            sem_num = _resolve_assignment_semester(ta)
            sem_entries_map.setdefault(sem_num, {})
            if sub.id not in sem_entries_map[sem_num]:
                cfg = getattr(ta, 'fyugp_mark_config', None)
                sem_entries_map[sem_num][sub.id] = {
                    "subject": sub,
                    "config": cfg,
                    "record": rec,
                }

        # Restrict semesters for Subject Teachers strictly to semesters where they teach an assigned subject
        if allowed_subject_ids is not None:
            all_semesters_set = set(sem_entries_map.keys())
        else:
            all_semesters_set = set(sem_entries_map.keys()) | set(hist_marks.keys())
            if current_sem:
                all_semesters_set.add(int(current_sem))
        sorted_sems = sorted(all_semesters_set)

        # Build Semester Dropdown options
        semester_options = (
            [{"value": "ALL", "label": "All Semesters"}] if allowed_subject_ids is None else []
        ) + [
            {"value": str(s), "label": f"Semester {s} (Year {(s - 1) // 2 + 1})"}
            for s in sorted_sems
        ]

        if req_semester:
            selected_semester = req_semester.upper() if req_semester.upper() == 'ALL' else req_semester
        else:
            selected_semester = str(current_sem) if current_sem else "ALL"

        if selected_semester != "ALL":
            try:
                sem_int = int(selected_semester)
                if sem_int not in sorted_sems and sorted_sems:
                    sem_int = sorted_sems[-1]
                    selected_semester = str(sem_int)
                target_semesters = [sem_int]
            except ValueError:
                selected_semester = "ALL"
                target_semesters = sorted_sems
        else:
            target_semesters = sorted_sems

        # Build rows per semester (including HistoricalSemesterMark fallback if no FYUGP rows exist for a completed past sem)
        semester_groups = []
        all_subject_options_map = {}
        all_rows = []

        for sem_num in target_semesters:
            entries = sem_entries_map.get(sem_num, {})
            sem_rows = []

            if entries:
                for sub_id, entry in sorted(entries.items(), key=lambda kv: kv[1]["subject"].code):
                    row = compute_subject_result_row(
                        subject=entry["subject"],
                        config=entry["config"],
                        record=entry["record"],
                        semester_number=sem_num,
                    )
                    all_subject_options_map[row["subject_id"]] = {
                        "subject_id": row["subject_id"],
                        "id": row["subject_id"],
                        "code": row["code"],
                        "name": row["name"],
                        "label": f"{row['code']} · {row['name']}",
                    }
                    sem_rows.append(row)
            elif sem_num in hist_marks and allowed_subject_ids is None:
                hm = hist_marks[sem_num]
                for idx, sc in enumerate(hm.subject_marks or []):
                    code = sc.get('code') or sc.get('subject_code') or f"S{sem_num}-{idx + 1}"
                    name = sc.get('name') or sc.get('subject_name') or sc.get('title') or "Course"
                    credits = int(sc.get('credits') or 4)
                    t_c, p_c = default_credit_split(credits, 'THEORY')
                    scheme = compute_fyugp_scheme(t_c, p_c)
                    cca_val = sc.get('internal_marks')
                    ese_val = sc.get('ese_marks')
                    tot_val = sc.get('total') if sc.get('total') is not None else sc.get('marks')
                    if tot_val is not None:
                        gp, gr = calculate_grade_and_gp(tot_val, sc.get('max_total') or sc.get('max_marks') or scheme['grand_max'])
                        cp = round(credits * gp, 2) if gp is not None else None
                    else:
                        gp, cp, gr = None, None, sc.get('grade') or 'Passed'
                    sub_key = str(sc.get('subject_id') or code)
                    row = {
                        "subject_id": sub_key,
                        "code": code,
                        "name": name,
                        "subject_name": name,
                        "semester": sem_num,
                        "credits": credits,
                        "cca_theory_fa": None,
                        "cca_theory_sa": None,
                        "cca_practical_fa": None,
                        "cca_practical_sa": None,
                        "cca_total": float(cca_val) if cca_val is not None else None,
                        "cca_max": sc.get('internal_max') or scheme['cca_max'],
                        "ese_theory": float(ese_val) if ese_val is not None else None,
                        "ese_practical": None,
                        "ese_total": float(ese_val) if ese_val is not None else None,
                        "ese_max": sc.get('ese_max') or scheme['ese_max'],
                        "course_total": float(tot_val) if tot_val is not None else None,
                        "grand_max": float(sc.get('max_total') or sc.get('max_marks') or scheme['grand_max']),
                        "gp": gp,
                        "cp": cp,
                        "grade": sc.get('grade') or gr,
                    }
                    all_subject_options_map[sub_key] = {
                        "subject_id": sub_key,
                        "id": sub_key,
                        "code": code,
                        "name": name,
                        "label": f"{code} · {name}",
                    }
                    sem_rows.append(row)

            # Filter by subject_id if specified
            if req_subject_id and req_subject_id.upper() != 'ALL':
                filtered_sem_rows = [
                    r for r in sem_rows
                    if str(r.get("subject_id")) == req_subject_id or str(r.get("code")).upper() == req_subject_id.upper()
                ]
            else:
                filtered_sem_rows = sem_rows

            if filtered_sem_rows or selected_semester != "ALL":
                sem_summary = compute_semester_summary(filtered_sem_rows)
                yr_num = (sem_num - 1) // 2 + 1
                semester_groups.append({
                    "semester": sem_num,
                    "year_number": yr_num,
                    "year_label": f"Year {yr_num}",
                    "label": f"Semester {sem_num}",
                    "subjects": filtered_sem_rows,
                    "summary": sem_summary,
                })
                all_rows.extend(filtered_sem_rows)

        overall_summary = compute_semester_summary(all_rows)
        student_name = target_student.user.get_full_name() or target_student.user.username

        return Response({
            "student_id": str(target_student.id),
            "admission_number": target_student.admission_number or "",
            "student_name": student_name,
            "roll_number": primary_enr.roll_number if primary_enr else (target_student.admission_number or ""),
            "class_label": str(primary_class) if primary_class else "",
            "selected_semester": selected_semester,
            "semesters": semester_options,
            "subject_options": list(all_subject_options_map.values()),
            "subjects": all_rows,
            "semester_groups": semester_groups,
            "summary": overall_summary,
        }, status=status.HTTP_200_OK)
