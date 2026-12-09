"""
Unified Assignment + Model Exam Internal Marks Detail Endpoint.

GET /api/v1/students/marks/internal-details/
Strictly role-scoped across Student, Parent, Subject Teacher, Class Teacher, HOD, Principal, and Admin.
"""
from django.db.models import Q
from rest_framework import status
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied, ValidationError, NotFound

from accounts.models import CustomUser
from academics.models import AcademicClass
from common.utils import get_active_hod_department
from faculty.models import TeacherAssignment, ClassTeacherAssignment
from faculty.views.utils import resolve_safe_hod_department
from grading.models import Assessment, StudentMark
from grading.internals import (
    compute_subject_internal_breakdown,
    compute_semester_internal_summary,
)

from .marks_result_sheet import _find_student_by_identifier, _resolve_assignment_semester
from ..models import (
    StudentAcademicEnrollment,
    StudentSubjectEnrollment,
    ParentStudentLink,
)


class StudentInternalDetailsView(APIView):
    """
    GET /api/v1/students/marks/internal-details/
    Returns semester-wise and subject-wise Assignment, Model Exam, and Total Internal marks.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        req_student_id = request.query_params.get('student_id') or request.query_params.get('enrollment_id')
        req_year = str(request.query_params.get('year') or '').strip()
        req_semester = str(request.query_params.get('semester') or '').strip()
        req_subject_id = str(request.query_params.get('subject_id') or 'ALL').strip()
        req_scope = str(request.query_params.get('scope') or '').strip().lower()

        allowed_subject_ids = None  # None means all subjects visible

        if user.role == CustomUser.Role.STUDENT:
            own_student = getattr(user, 'student_profile', None)
            if not own_student:
                raise NotFound("Student profile not found.")
            if req_student_id:
                queried = _find_student_by_identifier(req_student_id)
                if not queried or queried.id != own_student.id:
                    raise PermissionDenied("Students are only permitted to view their own internal marks.")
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
                    raise PermissionDenied("Parents can only view internal marks for their linked student(s).")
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
            student_regs = list(
                StudentSubjectEnrollment.objects.filter(
                    student_academic_enrollment__in=student_enrollments,
                    status__in=[StudentSubjectEnrollment.Status.REGISTERED, 'ENROLLED', 'APPROVED'],
                ).select_related(
                    'course_basket_item',
                    'student_academic_enrollment__academic_class',
                )
            )
            student_reg_item_ids = {
                reg.course_basket_item_id
                for reg in student_regs
                if reg.course_basket_item_id
            }
            student_reg_subj_ay_pairs = {
                (
                    reg.course_basket_item.subject_id,
                    getattr(getattr(reg.student_academic_enrollment, 'academic_class', None), 'academic_year_id', None),
                )
                for reg in student_regs
                if getattr(reg, 'course_basket_item', None) and reg.course_basket_item.subject_id
            }
            student_reg_subj_ids = {pair[0] for pair in student_reg_subj_ay_pairs}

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
                    ta_ay_id = getattr(getattr(ta, 'academic_class', None), 'academic_year_id', None)
                    if ta.course_basket_item_id:
                        matched = (
                            ta.course_basket_item_id in student_reg_item_ids
                            or (ta.subject_id and (ta.subject_id, ta_ay_id) in student_reg_subj_ay_pairs)
                        )
                    elif ta.academic_class_id in student_class_ids:
                        matched = True
                    elif ta.subject_id:
                        matched = (
                            (ta.subject_id, ta_ay_id) in student_reg_subj_ay_pairs
                            if ta_ay_id is not None
                            else ta.subject_id in student_reg_subj_ids
                        )
                    if matched and ta.subject_id:
                        matching_subject_ids.add(ta.subject_id)
                        if getattr(ta.subject, 'code', None):
                            matching_subject_codes.add(str(ta.subject.code).upper())

                if not matching_subject_ids:
                    raise PermissionDenied("You are not authorized to view internal marks for this student.")

                allowed_subject_ids = matching_subject_ids
                if req_subject_id and req_subject_id.upper() != 'ALL':
                    allowed_keys = {str(sid) for sid in allowed_subject_ids} | matching_subject_codes
                    if req_subject_id.upper() not in {k.upper() for k in allowed_keys}:
                        raise PermissionDenied("You can only view internal marks for subjects assigned to you.")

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
            'student_academic_enrollment__academic_class',
            'course_basket_item__subject',
            'course_basket_item__course_basket',
        )

        class_ids = [e.academic_class_id for e in enrollments if e.academic_class_id]
        reg_item_ids = [r.course_basket_item_id for r in reg_qs if r.course_basket_item_id]

        # Fetch StudentMark records for this student across enrollments
        student_marks = list(
            StudentMark.objects.filter(enrollment__in=enrollments).select_related(
                'assessment__assignment__subject',
                'assessment__assignment__course_basket_item__course_basket',
                'assessment__assignment__academic_class',
            )
        )

        # Fetch all configured assessments for student's classes / registered items to know real max marks
        assessments_qs = list(
            Assessment.objects.filter(
                Q(assignment__academic_class_id__in=class_ids)
                | Q(assignment__course_basket_item_id__in=reg_item_ids)
            ).select_related('assignment__subject', 'assignment__course_basket_item__course_basket')
        )

        marks_by_enr_subject = {}
        for m in student_marks:
            ta = getattr(getattr(m, 'assessment', None), 'assignment', None)
            if ta and ta.subject_id:
                marks_by_enr_subject.setdefault((m.enrollment_id, ta.subject_id), []).append(m)

        assessments_by_subj_sem = {}
        for a in assessments_qs:
            ta = getattr(a, 'assignment', None)
            if ta and ta.subject_id:
                s_num = _resolve_assignment_semester(ta)
                assessments_by_subj_sem.setdefault((ta.subject_id, s_num), []).append(a)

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
            yr_num = (
                enr_obj.academic_class.year_number
                if (enr_obj and enr_obj.academic_class and enr_obj.academic_class.year_number)
                else ((int(sem_num) - 1) // 2 + 1)
            )
            sem_entries_map.setdefault(sem_num, {})[sub.id] = {
                "subject": sub,
                "marks": marks_by_enr_subject.get((enr_obj.id, sub.id), []),
                "assessments": assessments_by_subj_sem.get((sub.id, sem_num), []),
                "year_number": yr_num,
            }

        # Include any Assessment/StudentMark whose subject was saved even without CourseBasketItem registration
        for m in student_marks:
            ta = getattr(getattr(m, 'assessment', None), 'assignment', None)
            sub = getattr(ta, 'subject', None) if ta else None
            if not sub:
                continue
            if allowed_subject_ids is not None and sub.id not in allowed_subject_ids:
                continue
            sem_num = _resolve_assignment_semester(ta)
            yr_num = (int(sem_num) - 1) // 2 + 1
            sem_entries_map.setdefault(sem_num, {})
            if sub.id not in sem_entries_map[sem_num]:
                sem_entries_map[sem_num][sub.id] = {
                    "subject": sub,
                    "marks": marks_by_enr_subject.get((m.enrollment_id, sub.id), []),
                    "assessments": assessments_by_subj_sem.get((sub.id, sem_num), []),
                    "year_number": yr_num,
                }

        all_semesters_set = set(sem_entries_map.keys())
        if current_sem and allowed_subject_ids is None:
            all_semesters_set.add(int(current_sem))
        sorted_sems = sorted(all_semesters_set)

        if req_year and req_year.isdigit():
            yr_int = int(req_year)
            year_filtered_sems = [s for s in sorted_sems if ((s - 1) // 2 + 1) == yr_int]
            if year_filtered_sems:
                sorted_sems = year_filtered_sems

        available_years = sorted({(s - 1) // 2 + 1 for s in all_semesters_set})
        year_options = [{"value": "ALL", "label": "All Years"}] + [
            {"value": str(y), "label": f"Year {y}"}
            for y in available_years
        ]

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

        semester_groups = []
        all_subject_options_map = {}
        all_rows = []

        for sem_num in target_semesters:
            entries = sem_entries_map.get(sem_num, {})
            sem_rows = []
            for _, entry in sorted(entries.items(), key=lambda kv: kv[1]["subject"].code):
                row = compute_subject_internal_breakdown(
                    subject=entry["subject"],
                    student_marks=entry["marks"],
                    subject_assessments=entry["assessments"],
                    semester_number=sem_num,
                    year_number=entry["year_number"],
                )
                all_subject_options_map[row["subject_id"]] = {
                    "subject_id": row["subject_id"],
                    "id": row["subject_id"],
                    "code": row["code"],
                    "name": row["name"],
                    "label": f"{row['code']} · {row['name']}",
                }
                sem_rows.append(row)

            if req_subject_id and req_subject_id.upper() != 'ALL':
                filtered_sem_rows = [
                    r for r in sem_rows
                    if str(r.get("subject_id")) == req_subject_id or str(r.get("code")).upper() == req_subject_id.upper()
                ]
            else:
                filtered_sem_rows = sem_rows

            if filtered_sem_rows or selected_semester != "ALL":
                sem_summary = compute_semester_internal_summary(filtered_sem_rows)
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

        overall_summary = compute_semester_internal_summary(all_rows)
        student_name = target_student.user.get_full_name() or target_student.user.username

        return Response({
            "student_id": str(target_student.id),
            "admission_number": target_student.admission_number or "",
            "student_name": student_name,
            "roll_number": primary_enr.roll_number if primary_enr else (target_student.admission_number or ""),
            "class_label": str(primary_class) if primary_class else "",
            "selected_semester": selected_semester,
            "years": year_options,
            "semesters": semester_options,
            "subject_options": list(all_subject_options_map.values()),
            "subjects": all_rows,
            "semester_groups": semester_groups,
            "summary": overall_summary,
        }, status=status.HTTP_200_OK)
