import uuid
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Q, Count, Sum
from django.utils import timezone

from rest_framework import status
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied

from accounts.models import CustomUser
from academics.models import AcademicClass, CourseBasket, CourseBasketItem
from common.utils import get_active_hod_department
from attendance.models import AttendanceRecord
from faculty.models import TeacherAssignment, TeacherProfile, ClassTeacherAssignment
from faculty.views.utils import resolve_active_class_for_class_teacher

from ..models import (
    ParentStudentLink,
    ParentProfile,
    StudentMaster,
    StudentAcademicEnrollment,
    StudentSubjectEnrollment,
)
from .utils import get_grading_mark_model


def get_batch_enabled_semesters(academic_class, role_key='CLASS_TEACHER'):
    """
    Returns sorted list of Admin-enabled semester numbers for the entire batch
    (across all non-archived year_number AcademicClass records of the same course & academic_year).
    """
    if not academic_class:
        return []
    from common.utils import get_admin_enabled_semesters_for_class
    batch_classes = list(
        AcademicClass.objects.filter(
            course_id=academic_class.course_id,
            academic_year_id=academic_class.academic_year_id,
            is_active=True,
            academic_year__is_archived=False,
        )
    )
    sems = set()
    has_explicit_governance = False
    for cls in batch_classes:
        if (
            isinstance(getattr(cls, 'active_semesters', None), list)
            or cls.active_semester is not None
            or isinstance((getattr(cls, 'portal_sync_config', None) or {}).get('semester_roles'), dict)
        ):
            has_explicit_governance = True
        for sem in get_admin_enabled_semesters_for_class(cls, role_key=role_key):
            sems.add(int(sem))

    if not sems and not has_explicit_governance:
        if academic_class.active_semester:
            sems.add(int(academic_class.active_semester))
        elif academic_class.year_number:
            sems.add(academic_class.year_number * 2 - 1)
    return sorted(sems)


def get_populated_semesters_for_batch(academic_class):
    """
    Checks real DB evidence (enrollments, course baskets/registrations, or portal_sync_config)
    to identify which semesters already have students imported/populated.
    """
    if not academic_class:
        return set()
    batch_classes = AcademicClass.objects.filter(
        course_id=academic_class.course_id,
        academic_year_id=academic_class.academic_year_id,
        is_active=True
    )
    populated = set()
    for cls in batch_classes:
        cfg = cls.portal_sync_config if isinstance(cls.portal_sync_config, dict) else {}
        for s in cfg.get('imported_semesters', []):
            if str(s).isdigit():
                populated.add(int(s))

        has_students = StudentAcademicEnrollment.objects.filter(
            academic_class=cls,
            status__in=['ENROLLED', 'ACTIVE']
        ).exists()
        if has_students:
            odd_sem = (cls.year_number * 2) - 1 if cls.year_number else 1
            populated.add(odd_sem)
            if cls.active_semester and not cfg.get('imported_semesters'):
                if cls.active_semester == odd_sem:
                    populated.add(int(cls.active_semester))

    reg_sems = StudentSubjectEnrollment.objects.filter(
        student_academic_enrollment__academic_class__in=batch_classes,
        status='REGISTERED'
    ).values_list('course_basket_item__course_basket__semester_number', flat=True).distinct()
    for s in reg_sems:
        if s:
            populated.add(int(s))

    return populated


class ClassTeacherRosterView(APIView):
    """
    GET /api/v1/students/class-roster/?semester=4
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        allowed_roles = [
            CustomUser.Role.TEACHER,
            CustomUser.Role.HOD,
            CustomUser.Role.ADMIN,
            CustomUser.Role.PRINCIPAL
        ]
        if user.role not in allowed_roles and not user.is_staff:
            raise PermissionDenied("Access restricted to authorized faculty and academic administrators.")

        profile = getattr(user, 'teacher_profile', None)
        requested_class_id = request.query_params.get('class_id') or request.query_params.get('academic_class_id')
        requested_sem_raw = request.query_params.get('semester') or request.query_params.get('semester_number')
        requested_sem = int(requested_sem_raw) if (requested_sem_raw and str(requested_sem_raw).isdigit()) else None

        active_class = None

        if user.role == CustomUser.Role.HOD:
            from common.utils import resolve_hod_stream_context
            target_depts, _, scoped_course = resolve_hod_stream_context(user, request=request)
            if not target_depts and profile and getattr(profile, 'department', None):
                target_depts = [profile.department]

            if not target_depts:
                return Response(
                    {"detail": "HOD Department not assigned."},
                    status=status.HTTP_403_FORBIDDEN
                )

            base_cls_qs = AcademicClass.objects.filter(course__department__in=target_depts, is_active=True)
            if scoped_course:
                base_cls_qs = base_cls_qs.filter(course=scoped_course)

            if requested_class_id:
                active_class = AcademicClass.objects.filter(
                    id=requested_class_id,
                    course__department__in=target_depts,
                    is_active=True
                ).select_related('course', 'academic_year').first()
            else:
                active_class = (
                    base_cls_qs.filter(year_number=3).first() or
                    base_cls_qs.first()
                )

        elif user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            if requested_class_id:
                active_class = AcademicClass.objects.filter(
                    id=requested_class_id, is_active=True
                ).select_related('course', 'academic_year').first()
            else:
                active_class = AcademicClass.objects.filter(is_active=True).first()

        elif user.role == CustomUser.Role.TEACHER:
            if not profile:
                return Response({"detail": "Teacher profile not found."}, status=status.HTTP_404_NOT_FOUND)

            if requested_class_id:
                candidate_class = AcademicClass.objects.filter(
                    id=requested_class_id, is_active=True
                ).select_related('course', 'academic_year').first()
                if not candidate_class:
                    return Response({"detail": "Requested class not found."}, status=status.HTTP_404_NOT_FOUND)

                is_ct = (
                    (candidate_class.class_teacher and candidate_class.class_teacher.user == user) or
                    ClassTeacherAssignment.objects.filter(academic_class=candidate_class, faculty=user).exists()
                )
                is_st = TeacherAssignment.objects.filter(
                    academic_class=candidate_class, teacher__user=user, is_active=True
                ).exists()

                if not is_ct and not is_st:
                    raise PermissionDenied("You are not authorized to view the roster for this class.")

                active_class = candidate_class
            else:
                active_class = resolve_active_class_for_class_teacher(user, profile)

                if not active_class:
                    ta = TeacherAssignment.objects.filter(
                        teacher__user=user, is_active=True, academic_class__is_active=True
                    ).select_related('academic_class__course', 'academic_class__academic_year').first()
                    if ta:
                        active_class = ta.academic_class

        if not active_class:
            return Response({
                "is_class_teacher": False,
                "message": "No active class cohort found for this query.",
                "total_students": 0,
                "count": 0,
                "enabled_semesters": [],
                "pending_import_semesters": [],
                "has_pending_imports": False,
                "students": [],
                "results": []
            }, status=status.HTTP_200_OK)

        enabled_sems = get_batch_enabled_semesters(active_class, role_key='CLASS_TEACHER')
        populated_sems = get_populated_semesters_for_batch(active_class)

        if requested_sem and (not enabled_sems or int(requested_sem) in enabled_sems):
            effective_sem = int(requested_sem)
        elif requested_sem:
            effective_sem = int(requested_sem)
        elif enabled_sems:
            if active_class.active_semester and int(active_class.active_semester) in enabled_sems:
                effective_sem = int(active_class.active_semester)
            else:
                effective_sem = enabled_sems[-1]
        elif active_class.active_semester:
            effective_sem = int(active_class.active_semester)
        else:
            effective_sem = (active_class.year_number * 2 - 1) if active_class.year_number else 1

        target_year_for_sem = (effective_sem - 1) // 2 + 1
        sem_academic_class = (
            AcademicClass.objects.filter(
                course_id=active_class.course_id,
                academic_year_id=active_class.academic_year_id,
                year_number=target_year_for_sem,
                is_active=True
            ).select_related('course', 'academic_year').first()
            or active_class
        )

        enrollments = StudentAcademicEnrollment.objects.filter(
            academic_class=sem_academic_class,
            status__in=['ENROLLED', 'ACTIVE']
        ).select_related('student__user', 'student__department').order_by('roll_number', 'student__admission_number')

        is_sem_populated = effective_sem in populated_sems
        if not enrollments.exists():
            enrollments = StudentAcademicEnrollment.objects.filter(
                academic_class__course_id=active_class.course_id,
                academic_class__academic_year_id=active_class.academic_year_id,
                status__in=['ENROLLED', 'ACTIVE']
            ).select_related('student__user', 'student__department').order_by('roll_number', 'student__admission_number')

        unique_enrollments = []
        seen_student_ids = set()
        for enr in enrollments:
            if enr.student_id not in seen_student_ids:
                seen_student_ids.add(enr.student_id)
                unique_enrollments.append(enr)

        enrollment_ids = [e.id for e in unique_enrollments]

        att_qs = AttendanceRecord.objects.filter(
            enrollment_id__in=enrollment_ids
        ).filter(
            Q(session__academic_class=sem_academic_class) |
            Q(session__assignment__academic_class=sem_academic_class)
        )

        sem_filter = (
            Q(session__assignment__subject__semester_number=effective_sem) |
            Q(session__assignment__course_basket_item__course_basket__semester_number=effective_sem)
        )
        sem_basket = CourseBasket.objects.filter(
            academic_class=sem_academic_class,
            semester_number=effective_sem
        ).first()
        if sem_basket and sem_basket.registration_start:
            sem_filter |= Q(
                session__assignment__isnull=True,
                session__session_date__gte=sem_basket.registration_start.date()
            )
        elif effective_sem % 2 == 0:
            has_even_sessions = att_qs.filter(
                Q(session__assignment__subject__semester_number=effective_sem) |
                Q(session__assignment__course_basket_item__course_basket__semester_number=effective_sem)
            ).exists()
            if not has_even_sessions:
                att_qs = att_qs.none()

        if att_qs.exists():
            filtered_att = att_qs.filter(sem_filter)
            if filtered_att.exists() or effective_sem % 2 == 0:
                att_qs = filtered_att

        attendance_stats = (
            att_qs.values('enrollment_id')
            .annotate(
                total=Count('id'),
                attended=Count('id', filter=Q(status__in=['PRESENT', 'LATE']))
            )
        )
        stats_map = {item['enrollment_id']: item for item in attendance_stats}

        today = timezone.localdate()
        today_records = {
            r.enrollment_id: r
            for r in att_qs.filter(session__session_date=today).select_related('session')
        }

        basket = CourseBasket.objects.filter(
            academic_class=sem_academic_class,
            semester_number=effective_sem,
            is_active=True
        ).first()
        total_basket_papers = (
            CourseBasketItem.objects.filter(course_basket=basket, is_active=True).count()
            if basket else 0
        )

        reg_stats = (
            StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment_id__in=enrollment_ids,
                course_basket_item__course_basket__semester_number=effective_sem,
                status='REGISTERED'
            )
            .values('student_academic_enrollment_id')
            .annotate(count=Count('id'))
        )
        reg_map = {item['student_academic_enrollment_id']: item['count'] for item in reg_stats}

        MarkModel = get_grading_mark_model()
        marks_map = {}
        if MarkModel:
            try:
                marks_stats = (
                    MarkModel.objects.filter(
                        enrollment_id__in=enrollment_ids,
                        assessment__assignment__subject__semester_number=effective_sem,
                        marks_obtained__isnull=False
                    )
                    .values('enrollment_id')
                    .annotate(
                        tot_obtained=Sum('marks_obtained'),
                        tot_max=Sum('assessment__max_marks')
                    )
                )
                marks_map = {item['enrollment_id']: item for item in marks_stats}
            except Exception:
                marks_map = {}

        roster = []
        for e in unique_enrollments:
            student = e.student
            student_user = student.user if student else None
            full_name = student_user.get_full_name() or getattr(student_user, 'username', 'Student') if student_user else 'Student'

            admission_num = getattr(student, 'admission_number', '') or getattr(e, 'roll_number', '') or f"BCA{e.id}"
            roll_num = getattr(e, 'roll_number', '') or admission_num
            phone_num = getattr(student, 'phone_number', '') or getattr(student_user, 'phone_number', '') or ''

            att = stats_map.get(e.id, {'total': 0, 'attended': 0})
            total_sessions = att['total']
            attended_sessions = att['attended']
            att_percentage = round((attended_sessions / total_sessions * 100), 1) if total_sessions > 0 else 0.0

            m_stat = marks_map.get(e.id)
            cgpa_val = None
            if m_stat and m_stat.get('tot_max') and float(m_stat['tot_max']) > 0:
                cgpa_val = round((float(m_stat['tot_obtained']) / float(m_stat['tot_max'])) * 10, 2)

            has_academic_activity = (total_sessions > 0) or (cgpa_val is not None)
            has_shortage = total_sessions >= 5 and att_percentage < 75.0
            if not has_academic_activity:
                standing_code = "PENDING"
                standing_label = "No records yet"
            elif has_shortage:
                standing_code = "AT_RISK"
                standing_label = "At risk"
            else:
                standing_code = "GOOD"
                standing_label = "Good standing"

            paper_count = reg_map.get(e.id, 0)
            is_registered = paper_count > 0

            rec = today_records.get(e.id)
            today_status = rec.status if rec else "NOT_MARKED"
            time_str = "—"
            if rec:
                if rec.late_time:
                    time_str = rec.late_time.strftime("%I:%M %p").lstrip('0')
                elif rec.created_at:
                    time_str = rec.created_at.strftime("%I:%M %p").lstrip('0')
                elif rec.status == 'LATE':
                    time_str = "Late"
                elif rec.status == 'PRESENT':
                    time_str = "Present"
                elif rec.status == 'ABSENT':
                    time_str = "—"

            g_name = getattr(student, 'father_name', '') or getattr(student, 'mother_name', '') or 'Guardian'
            g_phone = getattr(student, 'guardian_phone', '') or phone_num
            g_email = getattr(student, 'guardian_email', '') or (student_user.email if student_user else '')
            g_rel = 'Father' if getattr(student, 'father_name', '') else ('Mother' if getattr(student, 'mother_name', '') else 'Guardian')

            roster.append({
                "enrollment_id": e.id,
                "id": str(e.id),
                "student_id": str(student.id) if student else None,
                "admission_number": admission_num,
                "register_number": getattr(student, 'register_number', '') or admission_num,
                "roll_number": roll_num,
                "apaar_id": getattr(student, 'apaar_id', None),
                "studentId": admission_num,
                "full_name": full_name,
                "name": full_name,
                "student_name": full_name,
                "username": student_user.username if student_user else '',
                "email": student_user.email if student_user else '',
                "phone": phone_num,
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
                "government_id": getattr(student, 'government_id', '') or '',
                "address": getattr(student, 'address', '') or '',
                "home_city": getattr(student, 'address', '') or '',
                "academic_status": getattr(student, 'academic_status', 'Active') or 'Active',
                "date_of_birth": str(student.date_of_birth) if (student and student.date_of_birth) else None,
                "gender": getattr(student, 'gender', None) or 'Male',
                "className": str(sem_academic_class),
                "course_code": sem_academic_class.course.code if sem_academic_class.course else "BCA",
                "course_name": sem_academic_class.course.name if sem_academic_class.course else "",
                "year_of_study": f"Year {sem_academic_class.year_number}",
                "admission_batch": sem_academic_class.academic_year.name if sem_academic_class.academic_year else "",
                "semester_number": effective_sem,
                "semester": f"Sem {effective_sem}",
                "cohort_display": f"{sem_academic_class.course.code} · Year {sem_academic_class.year_number} · Sem {effective_sem}",
                "academic_class_id": sem_academic_class.id,
                "status": today_status,
                "today_status": today_status,
                "time": time_str,
                "late_time": rec.late_time.strftime("%H:%M") if (rec and rec.late_time) else None,
                "total_sessions": total_sessions,
                "attended_sessions": attended_sessions,
                "attendance_percentage": att_percentage,
                "has_shortage": has_shortage,
                "has_academic_activity": has_academic_activity,
                "standing_code": standing_code,
                "standing_label": standing_label,
                "cgpa": cgpa_val,
                "course_registration_status": "REGISTERED" if is_registered else "PENDING",
                "registered_papers_count": paper_count,
                "total_basket_papers": total_basket_papers,
                "raw": {
                    "student": {
                        "date_of_birth": str(student.date_of_birth) if (student and student.date_of_birth) else None,
                        "gender": getattr(student, 'gender', None) or 'Male',
                        "apaar_id": getattr(student, 'apaar_id', None),
                        "phone_number": phone_num,
                        "admission_number": admission_num,
                        "father_name": getattr(student, 'father_name', '') or '',
                        "mother_name": getattr(student, 'mother_name', '') or '',
                        "guardian_name": g_name,
                        "guardian_phone": g_phone,
                        "guardian_email": g_email,
                        "address": getattr(student, 'address', '') or '',
                        "government_id": getattr(student, 'government_id', '') or '',
                    }
                }
            })

        pending_import_sems = [
            s for s in enabled_sems
            if s not in populated_sems and len(populated_sems) > 0
        ]

        is_current_class_teacher = bool(
            (profile and sem_academic_class.class_teacher == profile) or
            ClassTeacherAssignment.objects.filter(academic_class=sem_academic_class, faculty=user).exists()
        )

        return Response({
            "is_class_teacher": is_current_class_teacher,
            "class_id": sem_academic_class.id,
            "class_name": str(sem_academic_class),
            "course_name": sem_academic_class.course.name if sem_academic_class.course else "",
            "academic_year": sem_academic_class.academic_year.name if sem_academic_class.academic_year else "",
            "year_number": sem_academic_class.year_number,
            "active_semester": effective_sem,
            "enabled_semesters": enabled_sems,
            "semesters_available": enabled_sems,
            "populated_semesters": sorted(list(populated_sems)),
            "pending_import_semesters": pending_import_sems,
            "has_pending_imports": len(pending_import_sems) > 0,
            "is_semester_populated": is_sem_populated,
            "total_students": len(roster),
            "count": len(roster),
            "total_basket_papers": total_basket_papers,
            "students": roster,
            "results": roster,
        }, status=status.HTTP_200_OK)


class ClassTeacherAddStudentView(APIView):
    """
    POST /api/v1/students/class-teacher/add-student/
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        user = request.user
        profile = getattr(user, 'teacher_profile', None)
        active_class = None

        if user.role == CustomUser.Role.TEACHER:
            if not profile:
                return Response({"detail": "Teacher profile not found."}, status=status.HTTP_404_NOT_FOUND)

            req_class_id = request.data.get('academic_class_id') or request.data.get('class_id')
            if req_class_id:
                candidate = AcademicClass.objects.filter(id=req_class_id, is_active=True).first()
                if not candidate:
                    return Response({"detail": "Requested academic class not found."}, status=status.HTTP_404_NOT_FOUND)
                batch_ids = set(
                    AcademicClass.objects.filter(
                        course_id=candidate.course_id,
                        academic_year_id=candidate.academic_year_id,
                    ).values_list('id', flat=True)
                )
                is_ct = (
                    AcademicClass.objects.filter(id__in=batch_ids, class_teacher=profile).exists() or
                    ClassTeacherAssignment.objects.filter(academic_class_id__in=batch_ids, faculty=user).exists()
                )
                if not is_ct:
                    raise PermissionDenied("You can only register students for your assigned class cohort.")
                active_class = candidate
            else:
                active_class = resolve_active_class_for_class_teacher(user, profile)

            if not active_class:
                raise PermissionDenied("You are not currently assigned as a Class Teacher to any active cohort.")

        elif user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            req_class_id = request.data.get('academic_class_id') or request.data.get('class_id')
            if req_class_id:
                active_class = AcademicClass.objects.filter(id=req_class_id, course__department=dept, is_active=True).first()
            if not active_class:
                active_class = AcademicClass.objects.filter(course__department=dept, is_active=True).first()
            if not active_class:
                return Response({"detail": "No active academic class found in your department."}, status=status.HTTP_400_BAD_REQUEST)

        elif user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            req_class_id = request.data.get('academic_class_id') or request.data.get('class_id')
            if req_class_id:
                active_class = AcademicClass.objects.filter(id=req_class_id, is_active=True).first()
            else:
                active_class = AcademicClass.objects.filter(is_active=True).first()
            if not active_class:
                return Response({"detail": "No active academic class found."}, status=status.HTTP_400_BAD_REQUEST)
        else:
            raise PermissionDenied("Only Class Teachers, HODs, and Administrators can register students.")

        data = request.data
        full_name = str(data.get('full_name') or '').strip()
        admission_number = str(data.get('admission_number') or '').strip().upper()
        register_number = str(data.get('register_number') or '').strip().upper()
        roll_number = str(data.get('roll_number') or '').strip().upper()
        password = str(data.get('password') or '').strip()
        confirm_password = str(data.get('confirm_password') or '').strip()
        government_id = str(data.get('government_id') or '').strip()
        address = str(data.get('address') or '').strip()
        father_name = str(data.get('father_name') or '').strip()
        mother_name = str(data.get('mother_name') or '').strip()
        email = str(data.get('email') or '').strip().lower()
        apaar_id = str(data.get('apaar_id') or '').strip().replace(' ', '').replace('-', '')
        phone = str(data.get('phone') or data.get('phone_number') or '').strip()
        date_of_birth = data.get('date_of_birth') or None
        gender = str(data.get('gender') or 'Male').strip()
        if gender not in ['Male', 'Female', 'Other']:
            gender = 'Male'
        emergency_contact = str(data.get('emergency_contact') or '').strip()
        guardian_name = str(data.get('guardian_name') or '').strip()
        guardian_relationship = str(data.get('guardian_relationship') or 'Guardian').strip()
        guardian_phone = str(data.get('guardian_phone') or '').strip()
        guardian_email = str(data.get('guardian_email') or '').strip().lower()

        errors = {}
        if not full_name:
            errors['full_name'] = ["Full Name is required."]
        if not admission_number:
            errors['admission_number'] = ["Admission Number is required."]
        elif StudentMaster.objects.filter(admission_number=admission_number).exists():
            errors['admission_number'] = [f"Student with Admission Number '{admission_number}' already exists."]

        if not roll_number:
            errors['roll_number'] = ["Roll Number is required."]
        elif StudentAcademicEnrollment.objects.filter(academic_class=active_class, roll_number=roll_number).exists():
            errors['roll_number'] = [f"Roll Number '{roll_number}' is already assigned in class {active_class}."]

        if not email:
            errors['email'] = ["Student Email is required."]
        elif CustomUser.objects.filter(Q(email=email) | Q(username=email)).exists():
            errors['email'] = [f"Account with email / username '{email}' already exists."]
        if register_number and StudentMaster.objects.filter(register_number=register_number).exists():
            errors['register_number'] = [f"Student with Register Number '{register_number}' already exists."]
        if not password:
            errors['password'] = ['Password is required so the student can log in.']
        elif len(password) < 6:
            errors['password'] = ['Password must be at least 6 characters long.']
        if password and password != confirm_password:
            errors['confirm_password'] = ['Password and Confirm Password do not match.']

        if apaar_id:
            if StudentMaster.objects.filter(apaar_id=apaar_id).exists():
                errors['apaar_id'] = [f"Student with APAAR ID / ABC ID '{apaar_id}' already exists."]

        from .utils import validate_parent_password_fields, sync_student_parent_account
        pw_errors = validate_parent_password_fields(data)
        errors.update(pw_errors)

        parent_username = str(data.get('parent_username') or '').strip()
        if parent_username and CustomUser.objects.filter(username__iexact=parent_username).exclude(role=CustomUser.Role.PARENT).exists():
            errors['parent_username'] = [f"Username '{parent_username}' belongs to a non-parent account."]

        if errors:
            return Response({"errors": errors, "detail": "Validation error."}, status=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            name_parts = full_name.split(' ', 1)
            first_name = name_parts[0]
            last_name = name_parts[1] if len(name_parts) > 1 else ''

            username = email
            student_user = CustomUser.objects.create_user(
                username=username, email=email, first_name=first_name, last_name=last_name,
                role=CustomUser.Role.STUDENT, account_status=CustomUser.AccountStatus.ACTIVE,
                is_active=True, phone_number=phone or None, requested_department=active_class.course.department
            )
            student_user.set_password(password)
            student_user.save()
            reg_num = register_number if register_number else f"REG{admission_number}"
            if StudentMaster.objects.filter(register_number=reg_num).exists():
                reg_num = f"{reg_num}_{uuid.uuid4().hex[:4].upper()}"
            student_master = StudentMaster.objects.create(
                user=student_user, admission_number=admission_number, register_number=reg_num,
                apaar_id=apaar_id or None, government_id=government_id or '', address=address or '',
                father_name=father_name or '', mother_name=mother_name or '',
                guardian_phone=guardian_phone or '', guardian_email=guardian_email or '',
                guardian_relationship=guardian_relationship or 'Guardian',
                department=active_class.course.department, course=active_class.course,
                date_of_birth=date_of_birth, gender=gender, emergency_contact=emergency_contact or phone or '',
                is_approved=True, academic_status=StudentMaster.AcademicStatus.ACTIVE
            )

            enrollment = StudentAcademicEnrollment.objects.create(
                student=student_master,
                academic_class=active_class,
                roll_number=roll_number,
                status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
            )

            req_sem = request.data.get('semester')
            mark_sem = (
                int(req_sem)
                if (req_sem and str(req_sem).isdigit())
                else (active_class.active_semester or ((active_class.year_number or 1) * 2 - 1))
            )
            cfg = dict(active_class.portal_sync_config) if isinstance(active_class.portal_sync_config, dict) else {}
            imp_sems = set(int(x) for x in cfg.get('imported_semesters', []) if str(x).isdigit())
            imp_sems.add(mark_sem)
            cfg['imported_semesters'] = sorted(list(imp_sems))
            AcademicClass.objects.filter(pk=active_class.pk).update(portal_sync_config=cfg)

            sync_student_parent_account(student_master, data)

        return Response({
            "message": f"Student '{full_name}' successfully registered and enrolled in {active_class}.",
            "student_id": str(student_master.id),
            "enrollment_id": enrollment.id,
            "admission_number": student_master.admission_number,
            "roll_number": enrollment.roll_number,
            "apaar_id": student_master.apaar_id,
            "full_name": student_user.get_full_name(),
            "class_name": str(active_class),
            "course": active_class.course.name,
            "department": active_class.course.department.name
        }, status=status.HTTP_201_CREATED)


class StudentHistoricalDossierView(APIView):
    """
    GET /api/v1/students/<str:student_id>/dossier/
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, student_id):
        user = request.user
        is_uuid = False
        try:
            uuid.UUID(str(student_id))
            is_uuid = True
        except (ValueError, TypeError):
            is_uuid = False

        student = None
        if is_uuid:
            # Resolve exact StudentMaster PK before falling back to CustomUser UUID
            try:
                student = StudentMaster.objects.select_related('department', 'user').filter(pk=student_id).first()
                if not student:
                    student = StudentMaster.objects.select_related('department', 'user').filter(user__id=student_id).first()
            except (StudentMaster.DoesNotExist, DjangoValidationError, ValueError):
                student = None

        if not student:
            target_str = str(student_id).strip()
            try:
                if target_str.isdigit():
                    enr = StudentAcademicEnrollment.objects.select_related(
                        'student__department', 'student__user'
                    ).filter(pk=int(target_str)).first()
                    if enr:
                        student = enr.student
                if not student:
                    student = StudentMaster.objects.select_related('department', 'user').filter(
                        admission_number__iexact=target_str
                    ).first() or StudentMaster.objects.select_related('department', 'user').filter(
                        register_number__iexact=target_str
                    ).first()
            except (ValueError, TypeError, DjangoValidationError):
                student = None

        if not student:
            return Response({"detail": "Student record not found."}, status=status.HTTP_404_NOT_FOUND)

        is_admin = user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL] or user.is_staff or user.is_superuser
        is_dept_hod = False
        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=False)
            is_dept_hod = dept and (student.department_id == dept.id or student.enrollments.filter(academic_class__course__department=dept).exists())

        is_authorized_class_teacher = False
        if user.role == CustomUser.Role.TEACHER:
            profile = TeacherProfile.objects.filter(user=user).first()
            if profile:
                is_authorized_class_teacher = StudentAcademicEnrollment.objects.filter(
                    academic_class__class_teacher=profile,
                    student=student,
                    status='ENROLLED'
                ).exists()

        if not (is_admin or is_dept_hod or is_authorized_class_teacher):
            raise PermissionDenied("You can only inspect historical dossiers for students in your assigned class.")

        MarkModel = get_grading_mark_model()

        enrollment_history = StudentAcademicEnrollment.objects.filter(
            student=student
        ).select_related(
            'academic_class__academic_year',
            'academic_class__course'
        ).order_by('academic_class__year_number', 'id')

        progression = []
        for enr in enrollment_history:
            cls = enr.academic_class
            sem_records = AttendanceRecord.objects.filter(enrollment=enr)
            tot_sessions = sem_records.count()
            pres_sessions = sem_records.filter(status__in=['PRESENT', 'LATE']).count()
            sem_att_pct = round((pres_sessions / tot_sessions * 100), 1) if tot_sessions > 0 else 100.0

            marks_data = []
            if MarkModel:
                try:
                    marks_qs = MarkModel.objects.filter(
                        enrollment=enr
                    ).select_related('assessment__assignment__subject')

                    for m in marks_qs:
                        sub_name = "Subject"
                        sub_code = "—"
                        if hasattr(m, 'assessment') and getattr(m.assessment, 'assignment', None) and getattr(m.assessment.assignment, 'subject', None):
                            sub_name = m.assessment.assignment.subject.name
                            sub_code = getattr(m.assessment.assignment.subject, 'code', '—')
                        elif hasattr(m, 'subject'):
                            sub_name = m.subject.name
                            sub_code = getattr(m.subject, 'code', '—')

                        title_val = getattr(m, 'assessment_name', None) or (
                            m.assessment.title if hasattr(m, 'assessment') and hasattr(m.assessment, 'title') else "Internal"
                        )
                        obtained_val = getattr(m, 'marks_obtained', getattr(m, 'obtained_marks', getattr(m, 'marks', 0)))
                        max_val = 50.0
                        if hasattr(m, 'assessment') and hasattr(m.assessment, 'max_marks'):
                            max_val = float(m.assessment.max_marks)

                        pct = round((float(obtained_val) / max_val * 100), 1) if (obtained_val is not None and max_val > 0) else 0.0
                        if pct >= 90:
                            grade_val = "A+"
                        elif pct >= 80:
                            grade_val = "A"
                        elif pct >= 70:
                            grade_val = "B+"
                        elif pct >= 60:
                            grade_val = "B"
                        elif pct >= 50:
                            grade_val = "C"
                        else:
                            grade_val = "F"

                        a_type = m.assessment.assessment_type if hasattr(m, 'assessment') else 'INTERNAL'
                        a_type_label = m.assessment.get_assessment_type_display() if hasattr(m, 'assessment') and hasattr(m.assessment, 'get_assessment_type_display') else a_type

                        marks_data.append({
                            "subject": sub_name,
                            "subject_code": sub_code,
                            "title": title_val,
                            "assessment_type": a_type,
                            "assessment_type_display": a_type_label,
                            "marks_obtained": float(obtained_val) if obtained_val is not None else 0.0,
                            "max_marks": max_val,
                            "percentage": pct,
                            "grade": grade_val,
                            "is_absent": getattr(m, 'is_absent', False),
                            "remarks": getattr(m, 'remarks', '') or ("Passed" if pct >= 50 else "Needs Improvement")
                        })
                except Exception:
                    marks_data = []

            try:
                from grading.models import FYUGPMarkRecord
                from grading.fyugp import compute_subject_result_row

                fyugp_records = FYUGPMarkRecord.objects.filter(enrollment=enr).select_related(
                    'assignment__subject', 'assignment__fyugp_mark_config'
                )
                for fr in fyugp_records:
                    ta = fr.assignment
                    sub = getattr(ta, 'subject', None)
                    if not sub:
                        continue
                    cfg = getattr(ta, 'fyugp_mark_config', None)
                    row = compute_subject_result_row(sub, cfg, fr)
                    if row.get('cca_total') is not None:
                        cca_max = float(row.get('cca_max') or 0)
                        cca_val = float(row['cca_total'])
                        pct = round((cca_val / cca_max * 100), 1) if cca_max > 0 else 0.0
                        marks_data.append({
                            "subject": sub.name,
                            "subject_code": sub.code,
                            "title": "FYUGP CCA (Internal)",
                            "assessment_type": "INTERNAL",
                            "assessment_type_display": "FYUGP CCA",
                            "marks_obtained": cca_val,
                            "max_marks": cca_max,
                            "percentage": pct,
                            "grade": row.get('grade') or 'Ongoing',
                            "is_absent": False,
                            "remarks": "Continuous Assessment (CCA)"
                        })
                    if row.get('ese_total') is not None:
                        ese_max = float(row.get('ese_max') or 0)
                        ese_val = float(row['ese_total'])
                        pct = round((ese_val / ese_max * 100), 1) if ese_max > 0 else 0.0
                        marks_data.append({
                            "subject": sub.name,
                            "subject_code": sub.code,
                            "title": "FYUGP ESE (End Semester)",
                            "assessment_type": "END_SEMESTER",
                            "assessment_type_display": "FYUGP ESE",
                            "marks_obtained": ese_val,
                            "max_marks": ese_max,
                            "percentage": pct,
                            "grade": row.get('grade') or 'Ongoing',
                            "is_absent": False,
                            "remarks": "End Semester Examination (ESE)"
                        })
            except Exception:
                pass

            subj_enrollments = StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment=enr,
                status__in=['REGISTERED', 'ENROLLED']
            ).select_related('course_basket_item__subject', 'course_basket_item__course_basket')

            courses_data = []
            for se in subj_enrollments:
                basket_item = se.course_basket_item
                subject_obj = getattr(basket_item, 'subject', None)
                ptype = getattr(basket_item, 'paper_type', 'Core')

                assign = TeacherAssignment.objects.filter(
                    academic_class=cls,
                    subject=subject_obj,
                    is_active=True
                ).select_related('teacher__user').first()

                if not assign and basket_item:
                    assign = TeacherAssignment.objects.filter(
                        course_basket_item=basket_item,
                        is_active=True
                    ).select_related('teacher__user').first()

                faculty_name = "Department Faculty"
                if assign and assign.teacher and assign.teacher.user:
                    tu = assign.teacher.user
                    faculty_name = f"{tu.first_name} {tu.last_name}".strip() or tu.username

                courses_data.append({
                    "id": str(se.id),
                    "name": subject_obj.name if subject_obj else "Subject",
                    "subject_name": subject_obj.name if subject_obj else "Subject",
                    "code": getattr(subject_obj, 'code', 'N/A'),
                    "subject_code": getattr(subject_obj, 'code', 'N/A'),
                    "paper_type": ptype,
                    "category": ptype,
                    "credits": getattr(subject_obj, 'credits', 4) if subject_obj else 4,
                    "faculty_name": faculty_name,
                    "status": se.status,
                    "registered_at": str(se.registered_at.date()) if getattr(se, 'registered_at', None) else None,
                })

            subject_attendance_map = {}
            for rec in sem_records.select_related('session__assignment__subject'):
                sess = rec.session
                subj_name = sess.assignment.subject.name if sess and sess.assignment and sess.assignment.subject else 'General'
                subj_code = getattr(sess.assignment.subject, 'code', '') if sess and sess.assignment and sess.assignment.subject else ''
                if subj_name not in subject_attendance_map:
                    subject_attendance_map[subj_name] = {'subject': subj_name, 'code': subj_code, 'total': 0, 'attended': 0, 'late': 0}
                subject_attendance_map[subj_name]['total'] += 1
                if rec.status in ['PRESENT', 'LATE']:
                    subject_attendance_map[subj_name]['attended'] += 1
                if rec.status == 'LATE':
                    subject_attendance_map[subj_name]['late'] += 1

            subject_attendance_list = []
            for s_name, sdata in subject_attendance_map.items():
                pct = round((sdata['attended'] / sdata['total'] * 100), 1) if sdata['total'] > 0 else 100.0
                subject_attendance_list.append({
                    "subject": s_name,
                    "code": sdata['code'],
                    "total_sessions": sdata['total'],
                    "attended_sessions": sdata['attended'],
                    "late_sessions": sdata['late'],
                    "percentage": pct,
                    "shortage": pct < 75.0
                })

            sem_late_count = sem_records.filter(status='LATE').count()
            recent_logs = []
            for r in sem_records.select_related('session', 'session__assignment__subject').order_by('-session__session_date')[:20]:
                sub_label = r.session.assignment.subject.name if r.session and r.session.assignment and r.session.assignment.subject else ('Daily Roll-call' if r.session.session_type == 'CLASS_DAILY' else 'General')
                arrival_str = r.late_time.strftime("%I:%M %p").lstrip('0') if r.late_time else (r.created_at.strftime("%I:%M %p").lstrip('0') if hasattr(r, 'created_at') and r.created_at else None)
                recent_logs.append({
                    "date": r.session.session_date.isoformat(),
                    "subject": sub_label,
                    "status": r.status,
                    "late_time": arrival_str if r.status == 'LATE' else None,
                    "display_status": f"Present (Late at {arrival_str})" if (r.status == 'LATE' and arrival_str) else (r.get_status_display() if hasattr(r, 'get_status_display') else r.status)
                })

            year_val = str(getattr(cls.academic_year, 'name', cls.academic_year))
            sem_val = getattr(cls, 'current_semester', None) or (cls.year_number * 2 - 1)
            progression.append({
                "enrollment_id": str(enr.id),
                "academic_year": year_val,
                "year_number": cls.year_number,
                "sem_number": sem_val,
                "semester": sem_val,
                "class_name": str(cls),
                "roll_number": enr.roll_number,
                "status": enr.status,
                "total_sessions": tot_sessions,
                "attendance_percentage": sem_att_pct,
                "late_sessions": sem_late_count,
                "marks": marks_data,
                "courses": courses_data,
                "subject_attendance": subject_attendance_list,
                "recent_logs": recent_logs
            })

        guardian_link = ParentStudentLink.objects.filter(
            student=student
        ).select_related('parent__user').first()

        guardian_info = None
        if guardian_link and guardian_link.parent and guardian_link.parent.user:
            p_user = guardian_link.parent.user
            guardian_info = {
                "name": p_user.get_full_name() or p_user.username,
                "username": p_user.username,
                "relationship": guardian_link.relationship_type or "Guardian",
                "phone": getattr(p_user, 'phone_number', '') or guardian_link.parent.alternate_phone or student.emergency_contact or '',
                "email": p_user.email,
                "occupation": getattr(guardian_link.parent, 'occupation', 'Guardian') or "Guardian"
            }
        else:
            g_name = getattr(student, 'father_name', '') or getattr(student, 'mother_name', '') or ''
            g_phone = getattr(student, 'guardian_phone', '') or getattr(student.user, 'phone_number', '') or student.emergency_contact or ''
            g_email = getattr(student, 'guardian_email', '') or ''
            g_rel = 'Father' if getattr(student, 'father_name', '') else ('Mother' if getattr(student, 'mother_name', '') else 'Guardian')
            if g_name or g_phone:
                guardian_info = {
                    "name": g_name or "Guardian",
                    "relationship": g_rel,
                    "phone": g_phone,
                    "email": g_email,
                    "occupation": "Guardian"
                }

        latest_progression = progression[-1] if progression else {}
        current_courses = latest_progression.get("courses", [])
        current_marks = latest_progression.get("marks", [])
        total_credits = sum(c.get("credits", 4) for c in current_courses)

        latest_enr = enrollment_history.last() if enrollment_history.exists() else None
        latest_att_metrics = None
        if latest_enr:
            try:
                from analytics.services import calculate_student_attendance
                latest_att_metrics = calculate_student_attendance(latest_enr.id)
            except Exception:
                pass

        active_cls = latest_enr.academic_class if latest_enr else None
        course_name = student.course.name if getattr(student, 'course', None) else (active_cls.course.name if active_cls and hasattr(active_cls, 'course') else '')
        batch_name = active_cls.academic_year.name if active_cls and active_cls.academic_year else ''

        return Response({
            "student_id": str(student.id),
            "admission_number": student.admission_number,
            "register_number": student.register_number,
            "apaar_id": getattr(student, 'apaar_id', None),
            "full_name": student.user.get_full_name() or student.user.username,
            "email": student.user.email,
            "phone": getattr(student.user, 'phone_number', '') or student.emergency_contact or '',
            "date_of_birth": str(student.date_of_birth) if student.date_of_birth else None,
            "age": student.age,
            "gender": getattr(student, 'gender', None) or getattr(student.user, 'gender', 'Male'),
            "department": student.department.name if hasattr(student.department, 'name') else str(student.department),
            "course": course_name,
            "programme": course_name,
            "admission_batch": batch_name,
            "emergency_contact": student.emergency_contact or '',
            "academic_status": student.academic_status or 'Active',
            "father_name": getattr(student, 'father_name', '') or '',
            "mother_name": getattr(student, 'mother_name', '') or '',
            "guardian_name": guardian_info.get('name') if guardian_info else (getattr(student, 'father_name', '') or ''),
            "guardian_phone": guardian_info.get('phone') if guardian_info else (getattr(student, 'guardian_phone', '') or ''),
            "guardian_mobile": guardian_info.get('phone') if guardian_info else (getattr(student, 'guardian_phone', '') or ''),
            "guardian_email": guardian_info.get('email') if guardian_info else (getattr(student, 'guardian_email', '') or ''),
            "guardian_relationship": guardian_info.get('relationship') if guardian_info else 'Guardian',
            "parent_username": guardian_info.get('username', '') if guardian_info else '',
            "guardian": guardian_info,
            "government_id": getattr(student, 'government_id', '') or '',
            "address": getattr(student, 'address', '') or '',
            "home_city": getattr(student, 'address', '') or '',
            "current_class": latest_progression.get("class_name"),
            "current_courses": current_courses,
            "courses": current_courses,
            "course_registration": current_courses,
            "enrolled_subjects": current_courses,
            "total_credits": total_credits,
            "internals": current_marks,
            "attendance": latest_att_metrics or {
                "overall_percentage": latest_progression.get("attendance_percentage", 100.0),
                "total_sessions": latest_progression.get("total_sessions", 0),
                "subject_breakdown": latest_progression.get("subject_attendance", [])
            },
            "daily_attendance": latest_att_metrics.get("daily_attendance") if latest_att_metrics else None,
            "lecture_attendance": latest_att_metrics.get("lecture_attendance") if latest_att_metrics else None,
            "subject_attendance": (latest_att_metrics.get("subject_breakdown") if latest_att_metrics else latest_progression.get("subject_attendance", [])),
            "progression_history": progression,
        }, status=status.HTTP_200_OK)