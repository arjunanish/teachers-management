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
from academics.views import get_active_hod_department
from attendance.models import AttendanceRecord
from faculty.models import TeacherAssignment, TeacherProfile, ClassTeacherAssignment

from ..models import (
    ParentStudentLink,
    ParentProfile,
    StudentMaster,
    StudentAcademicEnrollment,
    StudentSubjectEnrollment,
)
from .utils import get_grading_mark_model


class ClassTeacherRosterView(APIView):
    """
    GET /api/v1/students/class-roster/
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
        active_class = None

        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=False)
            if not dept and profile:
                dept = getattr(profile, 'department', None)

            if not dept:
                return Response(
                    {"detail": "HOD Department not assigned."},
                    status=status.HTTP_403_FORBIDDEN
                )

            if requested_class_id:
                active_class = AcademicClass.objects.filter(
                    id=requested_class_id,
                    course__department=dept,
                    is_active=True
                ).select_related('course', 'academic_year').first()
            else:
                active_class = (
                    AcademicClass.objects.filter(course__department=dept, year_number=3, is_active=True).first() or
                    AcademicClass.objects.filter(course__department=dept, is_active=True).first()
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
                ct_assign = ClassTeacherAssignment.objects.filter(faculty=user, academic_class__is_active=True).first()
                if ct_assign:
                    active_class = ct_assign.academic_class
                else:
                    active_class = AcademicClass.objects.filter(
                        class_teacher=profile,
                        is_active=True
                    ).select_related('course', 'academic_year').first()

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
                "students": [],
                "results": []
            }, status=status.HTTP_200_OK)

        enrollments = StudentAcademicEnrollment.objects.filter(
            academic_class=active_class,
            status__in=['ENROLLED', 'ACTIVE']
        ).select_related('student__user', 'student__department').order_by('roll_number', 'student__admission_number')

        enrollment_ids = [e.id for e in enrollments]

        attendance_stats = (
            AttendanceRecord.objects.filter(
                enrollment_id__in=enrollment_ids
            ).filter(
                Q(session__academic_class=active_class) |
                Q(session__assignment__academic_class=active_class)
            )
            .values('enrollment_id')
            .annotate(
                total=Count('id'),
                attended=Count('id', filter=Q(status__in=['PRESENT', 'LATE']))
            )
        )
        stats_map = {item['enrollment_id']: item for item in attendance_stats}

        today = timezone.localdate()
        today_records = {
            r.enrollment_id: r
            for r in AttendanceRecord.objects.filter(
                enrollment_id__in=enrollment_ids,
                session__session_date=today
            ).filter(
                Q(session__academic_class=active_class) |
                Q(session__assignment__academic_class=active_class)
            ).select_related('session')
        }

        basket = CourseBasket.objects.filter(academic_class=active_class, is_active=True).first()
        total_basket_papers = (
            CourseBasketItem.objects.filter(course_basket=basket, is_active=True).count()
            if basket else 6
        )

        reg_stats = (
            StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment_id__in=enrollment_ids,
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
        for e in enrollments:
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
                "className": str(active_class),
                "course_code": active_class.course.code if active_class and active_class.course else "BCA",
                "course_name": active_class.course.name if active_class and active_class.course else "",
                "year_of_study": f"Year {active_class.year_number}" if active_class and hasattr(active_class, 'year_number') else "Year 1",
                "admission_batch": active_class.academic_year.name if active_class and active_class.academic_year else "",
                "semester_number": getattr(active_class, 'current_semester', None) or (active_class.year_number * 2 - 1 if hasattr(active_class, 'year_number') else 1),
                "semester": f"Sem {getattr(active_class, 'current_semester', None) or (active_class.year_number * 2 - 1 if hasattr(active_class, 'year_number') else 1)}",
                "cohort_display": f"{active_class.course.code if active_class and active_class.course else 'BCA'} · Year {active_class.year_number if hasattr(active_class, 'year_number') else 1} · Sem {getattr(active_class, 'current_semester', None) or (active_class.year_number * 2 - 1 if hasattr(active_class, 'year_number') else 1)}",
                "academic_class_id": active_class.id if active_class else None,
                "status": today_status,
                "today_status": today_status,
                "time": time_str,
                "late_time": rec.late_time.strftime("%H:%M") if (rec and rec.late_time) else None,
                "total_sessions": total_sessions,
                "attended_sessions": attended_sessions,
                "attendance_percentage": att_percentage,
                "has_shortage": total_sessions >= 5 and att_percentage < 75.0,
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

        is_current_class_teacher = bool(profile and active_class.class_teacher == profile)

        return Response({
            "is_class_teacher": is_current_class_teacher,
            "class_id": active_class.id,
            "class_name": str(active_class),
            "course_name": active_class.course.name if active_class.course else "Bachelor of Computer Applications",
            "year_number": active_class.year_number,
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
                is_ct = (
                    (candidate.class_teacher and candidate.class_teacher.user == user) or
                    ClassTeacherAssignment.objects.filter(academic_class=candidate, faculty=user).exists()
                )
                if not is_ct:
                    raise PermissionDenied("You can only register students for your assigned class cohort.")
                active_class = candidate
            else:
                ct_assign = ClassTeacherAssignment.objects.filter(faculty=user, academic_class__is_active=True).first()
                if ct_assign:
                    active_class = ct_assign.academic_class
                else:
                    active_class = AcademicClass.objects.filter(class_teacher=profile, is_active=True).first()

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
                apaar_id=apaar_id or None, government_id=government_id or None, address=address or '',
                father_name=father_name or '', mother_name=mother_name or '',
                guardian_phone=guardian_phone or '', guardian_email=guardian_email or '',
                guardian_relationship=guardian_relationship or 'Guardian',
                department=active_class.course.department, course=active_class.course,
                date_of_birth=date_of_birth, gender=gender, emergency_contact=emergency_contact or phone,
                is_approved=True, academic_status=StudentMaster.AcademicStatus.ACTIVE
            )

            enrollment = StudentAcademicEnrollment.objects.create(
                student=student_master,
                academic_class=active_class,
                roll_number=roll_number,
                status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
            )

            if guardian_name:
                g_parts = guardian_name.split(' ', 1)
                g_first = g_parts[0]
                g_last = g_parts[1] if len(g_parts) > 1 else ''
                g_email = guardian_email or f"parent_{admission_number.lower()}@chmm.edu"

                parent_user, _ = CustomUser.objects.get_or_create(
                    email=g_email,
                    defaults={
                        'username': f"parent_{admission_number.lower()}",
                        'first_name': g_first,
                        'last_name': g_last,
                        'role': CustomUser.Role.PARENT,
                        'account_status': CustomUser.AccountStatus.ACTIVE,
                        'phone_number': guardian_phone or None
                    }
                )
                parent_profile, _ = ParentProfile.objects.get_or_create(
                    user=parent_user,
                    defaults={'alternate_phone': guardian_phone or ''}
                )
                rel_val = guardian_relationship.upper()
                if rel_val not in ['FATHER', 'MOTHER', 'GUARDIAN']:
                    rel_val = 'GUARDIAN'
                ParentStudentLink.objects.update_or_create(
                    parent=parent_profile,
                    student=student_master,
                    defaults={
                        'relationship_type': rel_val,
                        'is_primary_contact': True
                    }
                )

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
            try:
                student = StudentMaster.objects.select_related('department', 'user').filter(
                    Q(id=student_id) | Q(user__id=student_id)
                ).distinct().first()
            except (StudentMaster.DoesNotExist, DjangoValidationError, ValueError):
                student = None

        if not student:
            target_str = str(student_id).strip()
            lookup = Q(admission_number__iexact=target_str) | Q(register_number__iexact=target_str)
            if target_str.isdigit():
                lookup |= Q(enrollments__id=int(target_str))
            try:
                student = StudentMaster.objects.select_related('department', 'user').filter(lookup).distinct().first()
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
                "relationship": guardian_link.relationship_type or "Guardian",
                "phone": getattr(p_user, 'phone_number', '') or guardian_link.parent.alternate_phone or student.emergency_contact or '',
                "email": p_user.email,
                "occupation": getattr(guardian_link.parent, 'occupation', 'Guardian') or "Guardian"
            }
        else:
            g_name = getattr(student, 'father_name', '') or getattr(student, 'mother_name', '') or ''
            g_phone = getattr(student, 'guardian_phone', '') or getattr(student.user, 'phone_number', '') or student.emergency_contact or ''
            g_email = getattr(student, 'guardian_email', '') or student.user.email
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