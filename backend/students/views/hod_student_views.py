import uuid
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db.models import Q, Count, Sum

from rest_framework import status
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied

from accounts.models import CustomUser
from academics.models import CourseBasket, CourseBasketItem, Department
from  common.utils import get_active_hod_department
from common.permissions import IsActiveHODUser
from attendance.models import AttendanceRecord
from faculty.models import TeacherAssignment, SubjectNote

from ..models import (
    StudentMaster,
    StudentSubjectEnrollment,
    StudentFine,
)
from .utils import get_grading_mark_model, format_batch_sem


class HODStudentDetailModularView(APIView):
    """
    GET /api/v1/students/hod/<uuid:student_id>/modules/
    Provides modular breakdown for student detail drawers strictly isolated to HOD's department.
    """
    permission_classes = [IsActiveHODUser]

    def get(self, request, student_id=None, student_uuid=None):
        target_id = student_id or student_uuid
        dept = get_active_hod_department(request.user, raise_exception=True, request=request)

        dept_filter = Q(department=dept) | Q(enrollments__academic_class__course__department=dept)

        is_uuid = False
        try:
            uuid.UUID(str(target_id))
            is_uuid = True
        except (ValueError, TypeError):
            is_uuid = False

        student = None
        if is_uuid:
            # Prefer exact StudentMaster PK match inside HOD scope before user_id lookup
            try:
                student = StudentMaster.objects.select_related('user', 'department').filter(
                    dept_filter, pk=target_id
                ).distinct().first() or StudentMaster.objects.select_related('user', 'department').filter(
                    dept_filter, user__id=target_id
                ).distinct().first()
            except (DjangoValidationError, ValueError):
                student = None

        if not student:
            target_str = str(target_id).strip()
            try:
                if target_str.isdigit():
                    from students.models import StudentAcademicEnrollment
                    enr_match = StudentAcademicEnrollment.objects.select_related(
                        'student__user', 'student__department'
                    ).filter(pk=int(target_str)).filter(
                        Q(student__department=dept) | Q(academic_class__course__department=dept)
                    ).first()
                    if enr_match:
                        student = enr_match.student
                if not student:
                    student = StudentMaster.objects.select_related('user', 'department').filter(
                        dept_filter, admission_number__iexact=target_str
                    ).distinct().first() or StudentMaster.objects.select_related('user', 'department').filter(
                        dept_filter, register_number__iexact=target_str
                    ).distinct().first()
            except (ValueError, TypeError, DjangoValidationError):
                student = None

        if not student:
            return Response(
                {"detail": f"Student not found within {dept.name}."},
                status=status.HTTP_404_NOT_FOUND
            )

        enrollment = student.enrollments.filter(status='ENROLLED').select_related(
            'academic_class', 'academic_class__course'
        ).first()
        academic_class = enrollment.academic_class if enrollment else None

        g_name = getattr(student, 'father_name', '') or getattr(student, 'mother_name', '') or 'Guardian'
        g_phone = getattr(student, 'guardian_phone', '') or getattr(student.user, 'phone_number', '') or getattr(student, 'emergency_contact', '') or ''
        g_email = getattr(student, 'guardian_email', '') or student.user.email
        g_rel = 'Father' if getattr(student, 'father_name', '') else ('Mother' if getattr(student, 'mother_name', '') else 'Guardian')

        profile_data = {
            "id": str(student.id),
            "student_id": str(student.id),
            "full_name": student.user.get_full_name() or student.user.username,
            "username": student.user.username,
            "email": student.user.email,
            "phone": getattr(student.user, 'phone_number', '') or student.emergency_contact or '',
            "admission_number": getattr(student, 'admission_number', ''),
            "register_number": getattr(student, 'register_number', ''),
            "roll_number": enrollment.roll_number if enrollment else '',
            "government_id": getattr(student, 'government_id', '') or '',
            "father_name": getattr(student, 'father_name', '') or '',
            "mother_name": getattr(student, 'mother_name', '') or '',
            "guardian_name": g_name,
            "guardian_mobile": g_phone,
            "guardian_phone": g_phone,
            "guardian_email": g_email,
            "guardian_relationship": g_rel,
            "guardian": {
                "name": g_name,
                "phone": g_phone,
                "email": g_email,
                "relationship": g_rel,
            },
            "address": getattr(student, 'address', '') or '',
            "home_city": getattr(student, 'address', '') or '',
            "emergency_contact": getattr(student, 'emergency_contact', '') or '',
            "apaar_id": getattr(student, 'apaar_id', None),
            "gender": getattr(student, 'gender', None) or 'Male',
            "date_of_birth": str(student.date_of_birth) if student.date_of_birth else None,
            "age": student.age,
            "department": dept.name,
            "department_code": dept.code,
            "course": academic_class.course.name if academic_class and hasattr(academic_class, 'course') else '',
            "semester": getattr(academic_class, 'semester', 1) if academic_class else 1,
            "academic_status": student.academic_status or 'Active',
        }

        att_metrics = None
        if enrollment:
            try:
                from analytics.services import calculate_student_attendance
                att_metrics = calculate_student_attendance(enrollment.id)
            except Exception:
                pass

        if att_metrics:
            overall_pct = att_metrics.get("overall_percentage") or att_metrics.get("percentage", 100.0)
            lec_att = att_metrics.get("lecture_attendance", {})
            daily_att = att_metrics.get("daily_attendance", {})
            attendance_data = {
                "total_sessions": lec_att.get("total_lectures", 0) or daily_att.get("total_days", 0),
                "attended_sessions": lec_att.get("attended_lectures", 0) or daily_att.get("attended_days", 0),
                "percentage": overall_pct,
                "status_flag": "NORMAL" if overall_pct >= 75.0 else "SHORTAGE",
                "daily_attendance": daily_att,
                "lecture_attendance": lec_att,
                "subject_breakdown": att_metrics.get("subject_breakdown", []),
                "overall_percentage": overall_pct,
            }
        else:
            if enrollment:
                att_qs = AttendanceRecord.objects.filter(enrollment=enrollment)
            else:
                att_qs = AttendanceRecord.objects.filter(enrollment__student=student)

            total_records = att_qs.count()
            present_records = att_qs.filter(status='PRESENT').count()
            late_records = att_qs.filter(status='LATE').count()
            pct = round(((present_records + late_records) / total_records * 100), 1) if total_records > 0 else 100.0

            attendance_data = {
                "total_sessions": total_records,
                "attended_sessions": present_records + late_records,
                "percentage": pct,
                "status_flag": "NORMAL" if pct >= 75.0 else "SHORTAGE",
                "daily_attendance": {"total_days": 0, "attended_days": 0, "absent_days": 0, "percentage": 100.0, "is_shortage": False},
                "lecture_attendance": {"total_lectures": total_records, "attended_lectures": present_records + late_records, "absent_lectures": total_records - (present_records + late_records), "percentage": pct, "is_shortage": pct < 75.0},
                "subject_breakdown": [],
                "overall_percentage": pct
            }

        internals_data = []
        MarkModel = get_grading_mark_model()
        if MarkModel and enrollment:
            try:
                marks_records = MarkModel.objects.filter(
                    enrollment=enrollment
                ).select_related('assessment__assignment__subject')

                for m in marks_records:
                    subject_name = "Subject"
                    sub_code = "—"
                    if hasattr(m, 'assessment') and getattr(m.assessment, 'assignment', None) and getattr(m.assessment.assignment, 'subject', None):
                        subject_name = m.assessment.assignment.subject.name
                        sub_code = getattr(m.assessment.assignment.subject, 'code', '—')
                    elif hasattr(m, 'subject'):
                        subject_name = m.subject.name
                        sub_code = getattr(m.subject, 'code', '—')

                    assessment_name = getattr(m, 'assessment_name', None) or (
                        m.assessment.title if hasattr(m, 'assessment') and hasattr(m.assessment, 'title') else (
                            m.assessment.name if hasattr(m, 'assessment') and hasattr(m.assessment, 'name') else 'Internal'
                        )
                    )
                    obtained = getattr(m, 'marks_obtained', getattr(m, 'obtained_marks', getattr(m, 'marks', 0)))
                    max_marks = 50.0
                    if hasattr(m, 'assessment') and hasattr(m.assessment, 'max_marks'):
                        max_marks = float(m.assessment.max_marks)

                    pct = round((float(obtained) / float(max_marks) * 100), 1) if (obtained is not None and max_marks > 0) else 0.0
                    grade_val = "A+" if pct >= 90 else ("A" if pct >= 80 else ("B+" if pct >= 70 else ("B" if pct >= 60 else ("C" if pct >= 50 else "F"))))

                    internals_data.append({
                        "id": getattr(m, 'id', None),
                        "subject": subject_name,
                        "subject_code": sub_code,
                        "assessment_name": assessment_name,
                        "assessment_type": getattr(m.assessment, 'assessment_type', 'INTERNAL') if hasattr(m, 'assessment') else 'INTERNAL',
                        "obtained": float(obtained) if obtained is not None else 0.0,
                        "maximum": float(max_marks) if max_marks is not None else 50.0,
                        "percentage": pct,
                        "grade": grade_val,
                        "remarks": getattr(m, 'remarks', '') or ("Cleared" if pct >= 50 else "Failed")
                    })
            except Exception:
                internals_data = []

        enrolled_subjects = []
        if enrollment:
            enrolled_subjects = [
                {
                    "name": registration.course_basket_item.subject.name,
                    "code": registration.course_basket_item.subject.code,
                    "credits": getattr(registration.course_basket_item.subject, 'credits', 4),
                    "paper_type": registration.course_basket_item.paper_type,
                    "status": registration.status,
                }
                for registration in StudentSubjectEnrollment.objects.filter(
                    student_academic_enrollment=enrollment,
                    status='REGISTERED'
                ).select_related('course_basket_item__subject')
            ]

        disciplinary_records = []
        if enrollment:
            for f in StudentFine.objects.filter(enrollment=enrollment).order_by('-date')[:10]:
                disciplinary_records.append({
                    "id": f.id,
                    "type": f.fine_type,
                    "reason": f.reason,
                    "amount": float(f.amount),
                    "date": str(f.date),
                    "status": f.status,
                })

        notes_data = []
        if academic_class:
            for n in SubjectNote.objects.filter(academic_class=academic_class).select_related('uploaded_by')[:5]:
                notes_data.append({
                    "id": n.id,
                    "title": n.title,
                    "module": n.module,
                    "description": n.description,
                    "author": (n.uploaded_by.get_full_name() or n.uploaded_by.username) if n.uploaded_by else 'Faculty Member',
                    "date": n.created_at.strftime("%b %d, %Y") if n.created_at else ''
                })

        return Response({
            "profile": profile_data,
            "attendance": attendance_data,
            "daily_attendance": attendance_data.get("daily_attendance"),
            "lecture_attendance": attendance_data.get("lecture_attendance"),
            "subject_attendance": attendance_data.get("subject_breakdown", []),
            "internals": internals_data,
            "results": {"gpa": getattr(student, 'current_gpa', 'N/A'), "status": "In Progress"},
            "course_registration": enrolled_subjects,
            "notes": notes_data,
            "disciplinary": disciplinary_records
        }, status=status.HTTP_200_OK)


HODStudentModulesView = HODStudentDetailModularView


class HODInterDepartmentalStudentsView(APIView):
    """
    GET /api/v1/students/inter-departmental/
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        allowed_roles = [CustomUser.Role.HOD, CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]
        if user.role not in allowed_roles and not user.is_staff:
            raise PermissionDenied("Access restricted to Head of Department (HOD) and Academic Administrators.")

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

        from common.utils import get_hod_managed_departments, resolve_hod_stream_context
        dept = None
        managed_depts = []
        if user.role == CustomUser.Role.HOD:
            managed_depts = get_hod_managed_departments(request.user, raise_exception=False)
            dept = managed_depts[0] if managed_depts else get_active_hod_department(user, raise_exception=False)
            if not dept:
                profile = getattr(user, 'teacher_profile', None)
                if profile:
                    dept = getattr(profile, 'department', None)
                    if dept:
                        managed_depts = [dept]
            if not dept:
                return Response(
                    {"detail": "No active department assigned to this HOD account."},
                    status=status.HTTP_403_FORBIDDEN
                )
            req_dept_id = request.query_params.get('department_id') or request.query_params.get('dept_id')
            allowed_ids = {d.id for d in (managed_depts or [dept])}
            if req_dept_id and str(req_dept_id).isdigit() and int(req_dept_id) not in allowed_ids:
                raise PermissionDenied("You are not authorized to access another department's inter-departmental students.")
        else:
            from common.utils import resolve_principal_scoped_department
            scoped_p = resolve_principal_scoped_department(user, request=request)
            req_dept_id = request.query_params.get('department_id') or request.query_params.get('dept_id') or (str(scoped_p.id) if scoped_p else None)
            if req_dept_id and str(req_dept_id).isdigit():
                dept = Department.objects.filter(id=int(req_dept_id), is_active=True).first()
                if not dept:
                    return Response(
                        {"detail": "Requested department not found."},
                        status=status.HTTP_404_NOT_FOUND
                    )
            if not dept:
                dept = Department.objects.filter(is_active=True).order_by('id').first()

        if not dept:
            return Response(
                {"detail": "Department could not be resolved."},
                status=status.HTTP_404_NOT_FOUND
            )

        target_depts = managed_depts if managed_depts else [dept]
        if level_param == 'PG' or all(resolve_department_academic_level(d) == 'PG' for d in target_depts):
            return Response({
                "department": {
                    "id": dept.id,
                    "code": dept.code,
                    "name": dept.name,
                },
                "academic_level": "PG",
                "ug_only": True,
                "detail": "External / Inter-Department Minor & MDC tracking applies only to UG programmes.",
                "selected_batch": "ALL",
                "selected_semester": "ALL",
                "filter_options": {
                    "batches": [],
                    "semesters": [],
                    "course_types": [{"id": "ALL", "label": "All"}],
                    "home_departments": [],
                },
                "course_summaries": [],
                "metrics": {
                    "total_outside_students": 0,
                    "total_enrollments": 0,
                    "total_courses_offered": 0,
                },
                "students": [],
            }, status=status.HTTP_200_OK)

        _, _, scoped_course = resolve_hod_stream_context(request.user, request=request) if getattr(request.user, 'role', '') == 'HOD' else (target_depts, '', None)

        from common.utils import get_admin_enabled_semesters_for_class
        role_scope_key = (
            'HOD'
            if user.role == CustomUser.Role.HOD
            else ('PRINCIPAL' if user.role == CustomUser.Role.PRINCIPAL else None)
        )
        raw_dept_baskets = list(
            CourseBasket.objects.filter(
                Q(academic_class__course__department__in=target_depts)
                | Q(items__subject__course__department__in=target_depts, items__is_active=True)
                | Q(items__teacher_assignments__teacher__department__in=target_depts, items__teacher_assignments__is_active=True),
                is_active=True,
                academic_class__is_active=True,
                academic_class__academic_year__is_archived=False,
            )
            .exclude(academic_class__academic_level='PG')
            .exclude(academic_class__course__department__academic_level='PG')
            .filter(
                Q(academic_class__course=scoped_course) | Q(items__subject__course=scoped_course)
                if scoped_course
                else Q()
            )
            .select_related('academic_class__academic_year')
            .distinct()
        )

        # Keep only baskets belonging to Admin-enabled semesters for their cohort
        enabled_baskets = [
            b
            for b in raw_dept_baskets
            if b.academic_class
            and int(b.semester_number) in get_admin_enabled_semesters_for_class(b.academic_class, role_key=role_scope_key)
        ]
        if enabled_baskets:
            raw_dept_baskets = enabled_baskets

        enabled_basket_ids = [b.id for b in raw_dept_baskets]
        all_dept_baskets = CourseBasket.objects.filter(id__in=enabled_basket_ids).select_related(
            'academic_class__academic_year'
        )

        raw_batches = [
            b.academic_class.academic_year.name
            for b in raw_dept_baskets
            if b.academic_class and b.academic_class.academic_year and b.academic_class.academic_year.name
        ]
        available_batches = sorted(list(set(raw_batches)), reverse=True)
        raw_semesters = [int(b.semester_number) for b in raw_dept_baskets if b.semester_number]
        available_semesters = sorted(list(set(raw_semesters)))

        batch_param = request.query_params.get('batch')
        sem_param = request.query_params.get('semester')

        if batch_param and batch_param.upper() != 'ALL':
            selected_batch = batch_param
        elif available_batches:
            selected_batch = available_batches[0]
        else:
            selected_batch = 'ALL'

        if selected_batch != 'ALL':
            batch_baskets = [
                b for b in raw_dept_baskets
                if b.academic_class and b.academic_class.academic_year and b.academic_class.academic_year.name == selected_batch
            ]
            b_sems = sorted(list(set(int(b.semester_number) for b in batch_baskets if b.semester_number)))
            if b_sems:
                available_semesters = b_sems

        if sem_param and str(sem_param).isdigit():
            selected_semester = int(sem_param)
        elif sem_param and str(sem_param).upper() == 'ALL':
            selected_semester = 'ALL'
        elif available_semesters:
            selected_semester = available_semesters[0]
        else:
            selected_semester = 'ALL'

        target_baskets = all_dept_baskets
        if selected_batch and selected_batch.upper() != 'ALL':
            target_baskets = target_baskets.filter(academic_class__academic_year__name=selected_batch)
        if selected_semester and str(selected_semester).upper() != 'ALL' and str(selected_semester).isdigit():
            target_baskets = target_baskets.filter(semester_number=int(selected_semester))

        offered_items_qs = CourseBasketItem.objects.filter(
            course_basket__in=target_baskets,
            is_active=True
        ).filter(
            Q(course_basket__academic_class__course__department__in=target_depts)
            | Q(subject__course__department__in=target_depts)
            | Q(teacher_assignments__teacher__department__in=target_depts, teacher_assignments__is_active=True)
        ).select_related('subject', 'course_basket__academic_class__academic_year').distinct().order_by('paper_type', 'subject__code')

        allowed_junior_types = [
            'MINOR 1', 'MINOR_1', 'MINOR 2', 'MINOR_2', 'MDC', 'MULTI', 'MULTIDISCIPLINARY', 'Multi-Disciplinary',
            'MINOR', 'AEC', 'LANGUAGE', 'SECOND_LANG'
        ]
        allowed_senior_types = [
            'MINOR 1', 'MINOR_1', 'MINOR 2', 'MINOR_2', 'MDC', 'MULTI', 'MULTIDISCIPLINARY', 'Multi-Disciplinary',
            'MINOR', 'LANGUAGE', 'SECOND_LANG', 'AEC', 'SEC', 'VAC', 'ELECTIVE'
        ]
        if str(selected_semester).isdigit() and int(selected_semester) in [1, 2, 3]:
            offered_items_qs = offered_items_qs.filter(paper_type__in=allowed_junior_types)
        elif str(selected_semester).isdigit() and int(selected_semester) >= 4:
            offered_items_qs = offered_items_qs.filter(
                Q(paper_type__in=allowed_senior_types)
                | Q(
                    student_enrollments__status=StudentSubjectEnrollment.Status.REGISTERED,
                )
            ).distinct()
        else:
            offered_items_qs = offered_items_qs.filter(
                Q(course_basket__semester_number__in=[1, 2, 3], paper_type__in=allowed_junior_types)
                | Q(course_basket__semester_number__gte=4, paper_type__in=allowed_senior_types)
                | Q(course_basket__semester_number__gte=4, student_enrollments__status=StudentSubjectEnrollment.Status.REGISTERED)
            ).distinct()

        offered_items = list(offered_items_qs)
        offered_subject_ids = [it.subject_id for it in offered_items if it.subject_id]
        offered_item_ids = [it.id for it in offered_items]

        cbi_ta_map = {}
        subj_ay_ta_map = {}
        ta_map = {}
        if offered_subject_ids:
            tas = TeacherAssignment.objects.filter(
                Q(course_basket_item_id__in=offered_item_ids) | Q(subject_id__in=offered_subject_ids),
                is_active=True
            ).filter(
                Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
            ).select_related('teacher__user', 'academic_class')
            for ta in tas:
                t_user = getattr(getattr(ta, 'teacher', None), 'user', None)
                if not t_user:
                    continue
                t_name = t_user.get_full_name() or t_user.username
                if ta.course_basket_item_id and ta.course_basket_item_id not in cbi_ta_map:
                    cbi_ta_map[ta.course_basket_item_id] = t_name
                ta_ay_id = getattr(getattr(ta, 'academic_class', None), 'academic_year_id', None)
                if ta.subject_id and ta_ay_id and (ta.subject_id, ta_ay_id) not in subj_ay_ta_map:
                    subj_ay_ta_map[(ta.subject_id, ta_ay_id)] = t_name
                if ta.subject_id and ta.subject_id not in ta_map:
                    ta_map[ta.subject_id] = t_name

        base_regs_qs = StudentSubjectEnrollment.objects.filter(
            status__in=[StudentSubjectEnrollment.Status.REGISTERED, 'ENROLLED', 'APPROVED'],
            course_basket_item_id__in=offered_item_ids
        ).exclude(
            student_academic_enrollment__student__department__in=target_depts
        ).exclude(
            student_academic_enrollment__academic_class__course__department__in=target_depts
        ).exclude(
            student_academic_enrollment__academic_class__academic_level='PG'
        ).exclude(
            student_academic_enrollment__student__department__academic_level='PG'
        ).exclude(
            student_academic_enrollment__academic_class__course__department__academic_level='PG'
        ).select_related(
            'student_academic_enrollment__student__user',
            'student_academic_enrollment__student__department',
            'student_academic_enrollment__academic_class__academic_year',
            'student_academic_enrollment__academic_class__course',
            'course_basket_item__subject__course__department',
            'course_basket_item__course_basket'
        )

        course_cards = []
        offered_streams_map = {}

        for it in offered_items:
            sub = it.subject
            p_type = it.paper_type
            p_type_upper = str(p_type).upper()

            if 'MDC' in p_type_upper or 'MULTI' in p_type_upper:
                stream_label = 'MDC'
                stream_id = 'MDC'
            elif 'LANG' in p_type_upper:
                stream_label = 'Second Language'
                stream_id = 'SECOND_LANG'
            elif p_type_upper == 'AEC':
                stream_label = 'AEC / English'
                stream_id = 'AEC'
            elif '2' in p_type_upper:
                stream_label = 'Minor 2'
                stream_id = 'MINOR_2'
            else:
                stream_label = 'Minor 1'
                stream_id = 'MINOR_1'

            offered_streams_map[stream_id] = stream_label

            card_regs = base_regs_qs.filter(course_basket_item=it)
            outside_count = card_regs.count()

            home_depts_list = sorted(list(set(
                r.student_academic_enrollment.student.department.name
                for r in card_regs
                if r.student_academic_enrollment.student.department
            )))
            home_depts_display = (
                f"{', '.join(home_depts_list)} students"
                if home_depts_list
                else "No outside students enrolled yet"
            )

            b_name = (
                it.course_basket.academic_class.academic_year.name
                if it.course_basket.academic_class and it.course_basket.academic_class.academic_year
                else ''
            )
            it_ay_id = (
                it.course_basket.academic_class.academic_year_id
                if it.course_basket and it.course_basket.academic_class
                else None
            )
            faculty_name = (
                cbi_ta_map.get(it.id)
                or (subj_ay_ta_map.get((sub.id, it_ay_id)) if it_ay_id else None)
                or ta_map.get(sub.id, "Faculty Assigned")
            )

            course_cards.append({
                "basket_item_id": it.id,
                "subject_id": sub.id,
                "course_code": sub.code,
                "course_name": sub.name,
                "paper_type": p_type,
                "stream": stream_label,
                "course_type": stream_id,
                "credits": getattr(sub, 'credits', 3) or 3,
                "semester_number": it.course_basket.semester_number,
                "batch": b_name,
                "faculty_name": faculty_name,
                "enrolled_outside_students_count": outside_count,
                "home_departments": home_depts_list,
                "home_departments_display": home_depts_display,
            })

        course_types_options = [{"id": "ALL", "label": "All"}]
        preferred_streams = [
            ('MINOR_1', 'Minor 1'),
            ('MINOR_2', 'Minor 2'),
            ('MDC', 'MDC'),
            ('SECOND_LANG', 'Second Language'),
            ('AEC', 'Common English / AEC'),
        ]
        for s_id, s_lbl in preferred_streams:
            if s_id in offered_streams_map:
                course_types_options.append({"id": s_id, "label": s_lbl})

        feeder_depts_map = {}
        for r in base_regs_qs:
            st = getattr(r.student_academic_enrollment, 'student', None)
            s_dept = getattr(st, 'department', None)
            if not s_dept and r.student_academic_enrollment.academic_class and r.student_academic_enrollment.academic_class.course:
                s_dept = r.student_academic_enrollment.academic_class.course.department
            if s_dept and s_dept.id != dept.id and s_dept.id not in feeder_depts_map:
                feeder_depts_map[s_dept.id] = {
                    "id": s_dept.id,
                    "code": s_dept.code,
                    "name": s_dept.name
                }
        registered_home_depts = sorted(list(feeder_depts_map.values()), key=lambda x: x['name'])

        filtered_regs = base_regs_qs

        card_sub_id = request.query_params.get('subject_id') or request.query_params.get('course_id')
        card_item_id = request.query_params.get('basket_item_id')
        if card_item_id and str(card_item_id).isdigit():
            filtered_regs = filtered_regs.filter(course_basket_item_id=int(card_item_id))
        elif card_sub_id and str(card_sub_id).isdigit():
            filtered_regs = filtered_regs.filter(course_basket_item__subject_id=int(card_sub_id))

        req_type = request.query_params.get('course_type')
        if req_type and req_type.upper() != 'ALL':
            norm_type = req_type.upper().replace(' ', '_')
            if norm_type in ['MINOR_1', 'MINOR1']:
                filtered_regs = filtered_regs.filter(course_basket_item__paper_type__in=['MINOR 1', 'MINOR_1', 'MINOR'])
            elif norm_type in ['MINOR_2', 'MINOR2']:
                filtered_regs = filtered_regs.filter(course_basket_item__paper_type__in=['MINOR 2', 'MINOR_2'])
            elif norm_type == 'MDC':
                filtered_regs = filtered_regs.filter(
                    course_basket_item__paper_type__in=['MDC', 'MULTI', 'MULTIDISCIPLINARY', 'Multi-Disciplinary']
                )
            elif norm_type in ['SECOND_LANG', 'LANGUAGE']:
                filtered_regs = filtered_regs.filter(course_basket_item__paper_type__in=['SECOND_LANG', 'LANGUAGE'])
            elif norm_type == 'AEC':
                filtered_regs = filtered_regs.filter(course_basket_item__paper_type='AEC')

        req_home_dept = request.query_params.get('home_dept')
        if req_home_dept and req_home_dept.upper() != 'ALL':
            if str(req_home_dept).isdigit():
                filtered_regs = filtered_regs.filter(
                    Q(student_academic_enrollment__student__department_id=int(req_home_dept)) |
                    Q(student_academic_enrollment__academic_class__course__department_id=int(req_home_dept))
                )
            else:
                filtered_regs = filtered_regs.filter(
                    Q(student_academic_enrollment__student__department__code__iexact=req_home_dept) |
                    Q(student_academic_enrollment__academic_class__course__department__code__iexact=req_home_dept)
                )

        search_query = request.query_params.get('search')
        if search_query and search_query.strip():
            sq = search_query.strip()
            filtered_regs = filtered_regs.filter(
                Q(student_academic_enrollment__student__user__first_name__icontains=sq) |
                Q(student_academic_enrollment__student__user__last_name__icontains=sq) |
                Q(student_academic_enrollment__student__user__username__icontains=sq) |
                Q(student_academic_enrollment__student__admission_number__icontains=sq) |
                Q(student_academic_enrollment__student__register_number__icontains=sq) |
                Q(student_academic_enrollment__roll_number__icontains=sq) |
                Q(course_basket_item__subject__name__icontains=sq) |
                Q(course_basket_item__subject__code__icontains=sq)
            )

        ordered_regs = list(filtered_regs.order_by(
            'course_basket_item__paper_type',
            'course_basket_item__subject__code',
            'student_academic_enrollment__student__admission_number'
        ))

        enr_ids = [r.student_academic_enrollment_id for r in ordered_regs]
        sub_ids = [r.course_basket_item.subject_id for r in ordered_regs if r.course_basket_item.subject_id]

        att_map = {}
        if enr_ids and sub_ids:
            att_qs = AttendanceRecord.objects.filter(
                enrollment_id__in=enr_ids,
                session__assignment__subject_id__in=sub_ids
            ).values('enrollment_id', 'session__assignment__subject_id').annotate(
                total=Count('id'),
                attended=Count('id', filter=Q(status__in=['PRESENT', 'LATE']))
            )
            for row in att_qs:
                att_map[(row['enrollment_id'], row['session__assignment__subject_id'])] = row

        marks_map = {}
        detailed_marks_map = {}
        MarkModel = get_grading_mark_model()
        if MarkModel and enr_ids and sub_ids:
            try:
                m_qs = MarkModel.objects.filter(
                    enrollment_id__in=enr_ids,
                    assessment__assignment__subject_id__in=sub_ids,
                    marks_obtained__isnull=False
                ).values('enrollment_id', 'assessment__assignment__subject_id').annotate(
                    tot_obtained=Sum('marks_obtained'),
                    tot_max=Sum('assessment__max_marks')
                )
                for row in m_qs:
                    marks_map[(row['enrollment_id'], row['assessment__assignment__subject_id'])] = row

                all_marks = MarkModel.objects.filter(
                    enrollment_id__in=enr_ids,
                    assessment__assignment__subject_id__in=sub_ids
                ).select_related('assessment')
                for sm in all_marks:
                    a = sm.assessment
                    sub_id_val = a.assignment.subject_id if (a and a.assignment) else None
                    if not sub_id_val:
                        continue
                    key = (sm.enrollment_id, sub_id_val)
                    if key not in detailed_marks_map:
                        detailed_marks_map[key] = []
                    detailed_marks_map[key].append({
                        "assessment_id": a.id,
                        "title": a.title,
                        "assessment_type": a.assessment_type,
                        "marks_obtained": float(sm.marks_obtained) if sm.marks_obtained is not None else None,
                        "max_marks": float(a.max_marks) if a.max_marks else None,
                        "pass_marks": float(a.pass_marks) if a.pass_marks else None,
                        "is_absent": getattr(sm, 'is_absent', False),
                        "remarks": getattr(sm, 'remarks', '') or ''
                    })
            except Exception:
                marks_map = {}
                detailed_marks_map = {}

        if enr_ids and sub_ids:
            try:
                from grading.models import CourseCreditConfig, FYUGPMarkRecord
                from grading.fyugp import compute_subject_result_row
                fyugp_recs = list(
                    FYUGPMarkRecord.objects.filter(
                        enrollment_id__in=enr_ids,
                        assignment__subject_id__in=sub_ids,
                    ).select_related('assignment__subject')
                )
                assign_ids = [r.assignment_id for r in fyugp_recs if r.assignment_id]
                cfg_map = {
                    cfg.assignment_id: cfg
                    for cfg in CourseCreditConfig.objects.filter(assignment_id__in=assign_ids)
                } if assign_ids else {}
                for rec in fyugp_recs:
                    subj_obj = rec.assignment.subject if rec.assignment else None
                    if not subj_obj:
                        continue
                    key = (rec.enrollment_id, subj_obj.id)
                    if key in marks_map and (marks_map[key].get('tot_max') or 0) > 0:
                        continue
                    cfg = cfg_map.get(rec.assignment_id)
                    row_res = compute_subject_result_row(subj_obj, config=cfg, record=rec)
                    if row_res.get('cca_total') is not None and (row_res.get('cca_max') or 0) > 0:
                        marks_map[key] = {
                            'tot_obtained': row_res['cca_total'],
                            'tot_max': row_res['cca_max'],
                        }
                        if key not in detailed_marks_map:
                            detailed_marks_map[key] = [
                                {
                                    "assessment_id": f"fyugp-cca-{rec.id}",
                                    "title": "Internal Assessment (CCA)",
                                    "assessment_type": "CCA",
                                    "marks_obtained": float(row_res['cca_total']),
                                    "max_marks": float(row_res['cca_max']),
                                    "pass_marks": None,
                                    "is_absent": False,
                                    "remarks": rec.cca_status or ""
                                }
                            ]
            except Exception:
                pass

        student_records = []
        for reg in ordered_regs:
            enr = reg.student_academic_enrollment
            st = enr.student
            user_obj = st.user if st else None
            sub = reg.course_basket_item.subject
            item = reg.course_basket_item
            basket = item.course_basket

            att_info = att_map.get((enr.id, sub.id)) if sub else None
            att_pct = None
            att_display = "Not recorded yet"
            total_sessions = 0
            attended_sessions = 0
            if att_info and att_info['total'] > 0:
                total_sessions = att_info['total']
                attended_sessions = att_info['attended']
                att_pct = round((attended_sessions / total_sessions) * 100, 1)
                att_display = f"{att_pct}% ({attended_sessions}/{total_sessions} sessions)"

            mark_info = marks_map.get((enr.id, sub.id)) if sub else None
            student_breakdown = detailed_marks_map.get((enr.id, sub.id), []) if sub else []
            internal_marks = None
            marks_display = "Not entered yet"
            if mark_info and mark_info.get('tot_max') and float(mark_info['tot_max']) > 0 and mark_info.get('tot_obtained') is not None:
                tot_obt = float(mark_info['tot_obtained'] or 0)
                tot_mx = float(mark_info['tot_max'] or 0)
                m_pct = round((tot_obt / tot_mx) * 100, 1)
                internal_marks = {
                    "obtained": tot_obt,
                    "max": tot_mx,
                    "percentage": m_pct,
                    "breakdown": student_breakdown
                }
                marks_display = f"{tot_obt:g}/{tot_mx:g} ({m_pct}%)"
            elif student_breakdown:
                internal_marks = {
                    "obtained": None,
                    "max": None,
                    "percentage": None,
                    "breakdown": student_breakdown
                }
                marks_display = "Not entered yet"

            full_name = user_obj.get_full_name() or user_obj.username if user_obj else 'Student'
            p_type = item.paper_type
            p_type_upper = str(p_type).upper()
            if 'MDC' in p_type_upper or 'MULTI' in p_type_upper:
                stream_label = 'MDC'
                stream_id = 'MDC'
            elif 'LANG' in p_type_upper:
                stream_label = 'Second Language'
                stream_id = 'SECOND_LANG'
            elif p_type_upper == 'AEC':
                stream_label = 'AEC / English'
                stream_id = 'AEC'
            elif '2' in p_type_upper:
                stream_label = 'Minor 2'
                stream_id = 'MINOR_2'
            else:
                stream_label = 'Minor 1'
                stream_id = 'MINOR_1'

            home_dept_obj = (
                st.department if st else (
                    enr.academic_class.course.department if enr.academic_class and enr.academic_class.course else None
                )
            )
            batch_name = enr.academic_class.academic_year.name if enr.academic_class and enr.academic_class.academic_year else ''
            sem_num = basket.semester_number if basket else (getattr(enr.academic_class, 'current_semester', None) or 1)

            home_dept_code = home_dept_obj.code if home_dept_obj else ''
            home_dept_name = home_dept_obj.name if home_dept_obj else ''
            batch_sem_disp = format_batch_sem(batch_name, sem_num)
            stream_course_disp = f"{stream_label}: {sub.name if sub else 'Course'}"

            att_status = 'none'
            if att_pct is not None:
                if att_pct >= 75.0:
                    att_status = 'good'
                elif att_pct >= 65.0:
                    att_status = 'warning'
                else:
                    att_status = 'critical'

            reg_ay_id = (
                getattr(getattr(basket, 'academic_class', None), 'academic_year_id', None)
                or getattr(getattr(enr, 'academic_class', None), 'academic_year_id', None)
            )
            row_faculty_name = (
                cbi_ta_map.get(item.id)
                or (subj_ay_ta_map.get((sub.id, reg_ay_id)) if (sub and reg_ay_id) else None)
                or (ta_map.get(sub.id) if sub else None)
                or "Faculty Assigned"
            )
            student_records.append({
                "registration_id": reg.id,
                "student_id": str(st.id) if st else None,
                "enrollment_id": enr.id,
                "student_name": full_name,
                "admission_number": st.admission_number if st else '',
                "register_number": st.register_number if st else (st.admission_number if st else ''),
                "roll_number": enr.roll_number or '',
                "apaar_id": getattr(st, 'apaar_id', None),
                "gender": getattr(st, 'gender', 'Male'),
                "email": user_obj.email if user_obj else '',
                "phone": getattr(user_obj, 'phone_number', '') or getattr(st, 'emergency_contact', '') or '',
                "home_department": {
                    "id": home_dept_obj.id if home_dept_obj else None,
                    "code": home_dept_code,
                    "name": home_dept_name
                },
                "home_dept_code": home_dept_code,
                "home_dept_name": home_dept_name,
                "admission_batch": batch_name,
                "class_name": str(enr.academic_class) if enr.academic_class else '',
                "semester": sem_num,
                "batch_sem_display": batch_sem_disp,
                "basket_item_id": item.id,
                "subject_id": sub.id if sub else None,
                "course_code": sub.code if sub else '',
                "course_name": sub.name if sub else '',
                "paper_type": p_type,
                "stream": stream_label,
                "course_type": stream_id,
                "stream_course_display": stream_course_disp,
                "credits": getattr(sub, 'credits', 3) or 3,
                "faculty_name": row_faculty_name,
                "attendance_percentage": att_pct,
                "attendance_display": att_display,
                "attendance_status": att_status,
                "total_sessions": total_sessions,
                "attended_sessions": attended_sessions,
                "internal_marks": internal_marks,
                "marks_display": marks_display,
                "registered_at": reg.registered_at,
                "status": reg.status
            })

        unique_outside_students_count = len(set(s['student_id'] for s in student_records if s['student_id']))

        return Response({
            "department": {
                "id": dept.id,
                "code": dept.code,
                "name": dept.name
            },
            "selected_batch": selected_batch,
            "selected_semester": selected_semester,
            "filter_options": {
                "batches": available_batches,
                "semesters": available_semesters,
                "course_types": course_types_options,
                "home_departments": registered_home_depts
            },
            "course_summaries": course_cards,
            "metrics": {
                "total_outside_students": unique_outside_students_count,
                "total_enrollments": len(student_records),
                "total_courses_offered": len(course_cards)
            },
            "students": student_records
        }, status=status.HTTP_200_OK)