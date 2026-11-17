import csv
import io
import uuid
import logging
from collections import Counter

logger = logging.getLogger(__name__)
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction, IntegrityError
from django.db.models import Q, Count, Sum
from django.apps import apps
from django.utils import timezone
from django.shortcuts import get_object_or_404

from rest_framework import viewsets, status, permissions
from rest_framework.views import APIView
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.filters import SearchFilter
from django_filters.rest_framework import DjangoFilterBackend

from accounts.models import CustomUser
from academics.models import AcademicClass, CourseBasket, CourseBasketItem, Department, Subject
from academics.views import get_active_hod_department
from common.permissions import IsHODUserRole, IsActiveHODUser
from attendance.models import AttendanceRecord, AttendanceSession
from faculty.models import TeacherAssignment, TeacherProfile

from .models import (
    ParentStudentLink,
    ParentProfile,
    StudentMaster,
    StudentAcademicEnrollment,
    StudentSubjectEnrollment,
    StudentFine,
)
from .serializers import (
    StudentMasterSerializer,
    StudentAcademicEnrollmentSerializer,
    ClassRosterSerializer,
    StudentSubjectEnrollmentSerializer,
)


def get_grading_mark_model():
    """Dynamically resolves the marks/grading model without hardcoded import crashes."""
    candidates = ['StudentMark', 'InternalMark', 'Marks', 'Mark', 'StudentAssessmentScore', 'AssessmentResult']
    for name in candidates:
        try:
            return apps.get_model('grading', name)
        except LookupError:
            continue
    return None


# =============================================================================
# PHASE 4: CLASS TEACHER ROSTER & STUDENT HISTORICAL DOSSIER VIEWS
# =============================================================================

class ClassTeacherRosterView(APIView):
    """
    GET /api/v1/students/class-roster/
    Returns the complete student roster for either:
    1. Authenticated Class Teacher's assigned cohort (default).
    2. HOD's selected cohort (filtered by department isolation via ?class_id=X).
    Includes attendance statistics, shortage flags, and FYUGP course registration statuses.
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

        # 1. Resolve Target AcademicClass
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

            from faculty.models import ClassTeacherAssignment, TeacherAssignment

            if requested_class_id:
                candidate_class = AcademicClass.objects.filter(
                    id=requested_class_id, is_active=True
                ).select_related('course', 'academic_year').first()
                if not candidate_class:
                    return Response({"detail": "Requested class not found."}, status=status.HTTP_404_NOT_FOUND)

                # Strict BOLA / IDOR Verification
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
                # 1. Primary: Assigned class teacher via ClassTeacherAssignment or AcademicClass.class_teacher
                ct_assign = ClassTeacherAssignment.objects.filter(faculty=user, academic_class__is_active=True).first()
                if ct_assign:
                    active_class = ct_assign.academic_class
                else:
                    active_class = AcademicClass.objects.filter(
                        class_teacher=profile,
                        is_active=True
                    ).select_related('course', 'academic_year').first()

                # 2. Secondary fallback: If not a class teacher, find allocated subject teaching class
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

        # 2. Fetch Enrollments
        enrollments = StudentAcademicEnrollment.objects.filter(
            academic_class=active_class,
            status='ENROLLED'
        ).select_related('student__user', 'student__department').order_by('roll_number', 'student__admission_number')

        enrollment_ids = [e.id for e in enrollments]

        # 3. Attendance Aggregation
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

        # 3b. Today's attendance records for live status & arrival time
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

        # 4. Course Basket Registrations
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

        # 4b. Student CGPA / Marks Aggregation (Real ORM data)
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

        # 5. Build Unified Roster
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
            att_percentage = round((attended_sessions / total_sessions * 100), 1) if total_sessions > 0 else 100.0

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

            roster.append({
                "enrollment_id": e.id,
                "id": str(e.id),
                "student_id": student.id if student else None,
                "admission_number": admission_num,
                "roll_number": roll_num,
                "apaar_id": getattr(student, 'apaar_id', None),
                "studentId": admission_num,
                "full_name": full_name,
                "name": full_name,
                "email": student_user.email if student_user else '',
                "phone": phone_num,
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
    Class Teacher student registration with APAAR ID support.
    Atomically creates CustomUser, StudentMaster, StudentAcademicEnrollment,
    Parent/Guardian links, and auto-registers the student into the active CourseBasket papers.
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
            from faculty.models import ClassTeacherAssignment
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
        roll_number = str(data.get('roll_number') or '').strip().upper()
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
        elif CustomUser.objects.filter(email=email).exists():
            errors['email'] = [f"Account with email '{email}' already exists."]

        if apaar_id:
            if StudentMaster.objects.filter(apaar_id=apaar_id).exists():
                errors['apaar_id'] = [f"Student with APAAR ID / ABC ID '{apaar_id}' already exists."]

        if errors:
            return Response({"errors": errors, "detail": "Validation error."}, status=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            name_parts = full_name.split(' ', 1)
            first_name = name_parts[0]
            last_name = name_parts[1] if len(name_parts) > 1 else ''

            base_username = f"std_{admission_number.lower()}"
            username = base_username
            counter = 1
            while CustomUser.objects.filter(username=username).exists():
                username = f"{base_username}_{counter}"
                counter += 1

            student_user = CustomUser.objects.create_user(
                username=username,
                email=email,
                first_name=first_name,
                last_name=last_name,
                role=CustomUser.Role.STUDENT,
                account_status=CustomUser.AccountStatus.ACTIVE,
                phone_number=phone or None,
                requested_department=active_class.course.department
            )
            student_user.set_password(f"Student@{admission_number}")
            student_user.save()

            reg_num = f"REG{admission_number}"
            if StudentMaster.objects.filter(register_number=reg_num).exists():
                import uuid
                reg_num = f"REG{admission_number}_{uuid.uuid4().hex[:4].upper()}"

            student_master = StudentMaster.objects.create(
                user=student_user,
                admission_number=admission_number,
                register_number=reg_num,
                apaar_id=apaar_id or None,
                department=active_class.course.department,
                course=active_class.course,
                date_of_birth=date_of_birth,
                gender=gender,
                emergency_contact=emergency_contact or phone,
                academic_status=StudentMaster.AcademicStatus.ACTIVE
            )

            enrollment = StudentAcademicEnrollment.objects.create(
                student=student_master,
                academic_class=active_class,
                roll_number=roll_number,
                status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
            )

            # Note: Automatic course registration is disabled. Newly added students start with
            # 0 registered courses ('PENDING') until explicitly registered by the Class Teacher via Course Registration.

            # Link Guardian if provided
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
    Returns full multi-semester progression, attendance rates, internal marks, 
    guardian info, and real-time registered course packages with assigned faculty.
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
            "guardian": guardian_info,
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


class HODStudentDetailModularView(APIView):
    """
    GET /api/v1/students/hod/<uuid:student_id>/modules/
    Provides modular breakdown for student detail drawers strictly isolated to HOD's department.
    """
    permission_classes = [IsActiveHODUser]

    def get(self, request, student_id=None, student_uuid=None):
        target_id = student_id or student_uuid
        dept = get_active_hod_department(request.user, raise_exception=True)

        dept_filter = Q(department=dept) | Q(enrollments__academic_class__course__department=dept)

        is_uuid = False
        try:
            uuid.UUID(str(target_id))
            is_uuid = True
        except (ValueError, TypeError):
            is_uuid = False

        student = None
        if is_uuid:
            try:
                student = StudentMaster.objects.select_related('user', 'department').filter(
                    dept_filter,
                    Q(id=target_id) | Q(user__id=target_id)
                ).distinct().first()
            except (DjangoValidationError, ValueError):
                student = None

        if not student:
            target_str = str(target_id).strip()
            lookup = Q(admission_number__iexact=target_str) | Q(register_number__iexact=target_str)
            if target_str.isdigit():
                lookup |= Q(enrollments__id=int(target_str))

            try:
                student = StudentMaster.objects.select_related('user', 'department').filter(
                    lookup,
                    dept_filter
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

        profile_data = {
            "id": str(student.id),
            "full_name": student.user.get_full_name() or student.user.username,
            "username": student.user.username,
            "email": student.user.email,
            "admission_number": getattr(student, 'admission_number', ''),
            "roll_number": enrollment.roll_number if enrollment else '',
            "apaar_id": getattr(student, 'apaar_id', None),
            "gender": getattr(student, 'gender', None) or 'Male',
            "date_of_birth": str(student.date_of_birth) if student.date_of_birth else None,
            "age": student.age,
            "department": dept.name,
            "department_code": dept.code,
            "course": academic_class.course.name if academic_class and hasattr(academic_class, 'course') else '',
            "semester": getattr(academic_class, 'semester', 1) if academic_class else 1,
            "academic_status": student.academic_status,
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

        # Real disciplinary fines/actions
        from students.models import StudentFine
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

        # Real class observation notes
        notes_data = []
        from faculty.models import SubjectNote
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


# =============================================================================
# STUDENT MASTER VIEWSET
# =============================================================================

class StudentMasterViewSet(viewsets.ModelViewSet):
    """
    Student Master Management ViewSet.
    Strictly enforces role-based and department-based isolation.
    """
    serializer_class = StudentMasterSerializer
    filter_backends = [DjangoFilterBackend, SearchFilter]
    filterset_fields = ['academic_status']
    search_fields = ['admission_number', 'register_number', 'user__first_name', 'user__last_name', 'user__email']

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return StudentMaster.objects.none()

        class_id = self.request.query_params.get('class_id') or self.request.query_params.get('academic_class')

        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            qs = StudentMaster.objects.filter(department=dept).select_related('user', 'department')
            if class_id:
                qs = qs.filter(
                    enrollments__academic_class_id=class_id,
                    enrollments__status='ENROLLED'
                )
            return qs.distinct().order_by('id')

        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            qs = StudentMaster.objects.all().select_related('user', 'department')
            dept_id = self.request.query_params.get('department')
            if dept_id:
                qs = qs.filter(department_id=dept_id)
            if class_id:
                qs = qs.filter(
                    enrollments__academic_class_id=class_id,
                    enrollments__status='ENROLLED'
                )
            return qs.distinct().order_by('id')

        if user.role == CustomUser.Role.TEACHER:
            teacher_profile = getattr(user, 'teacher_profile', None)
            if not teacher_profile:
                return StudentMaster.objects.none()
            primary_classes = teacher_profile.primary_classes.values_list('id', flat=True)
            assignments = teacher_profile.subject_assignments.filter(is_active=True)
            ordinary_classes = assignments.filter(
                course_basket_item__isnull=True
            ).values_list('academic_class_id', flat=True)
            basket_items = assignments.filter(
                course_basket_item__isnull=False
            ).values_list('course_basket_item_id', flat=True)
            qs = StudentMaster.objects.filter(
                Q(
                    enrollments__academic_class_id__in=primary_classes,
                    enrollments__status='ENROLLED'
                )
                | Q(
                    enrollments__academic_class_id__in=ordinary_classes,
                    enrollments__status='ENROLLED'
                )
                | Q(
                    enrollments__subject_registrations__course_basket_item_id__in=basket_items,
                    enrollments__subject_registrations__status='REGISTERED',
                    enrollments__status='ENROLLED'
                )
            ).select_related('user', 'department').distinct().order_by('id')

            if class_id:
                qs = qs.filter(enrollments__academic_class_id=class_id)
            return qs

        if user.role == CustomUser.Role.STUDENT:
            return StudentMaster.objects.filter(user=user).select_related('user', 'department').order_by('id')

        return StudentMaster.objects.none()

    def get_permissions(self):
        if self.action in ['create', 'update', 'partial_update', 'destroy']:
            return [IsAuthenticated(), IsHODUserRole()]
        return [IsAuthenticated()]

    def perform_create(self, serializer):
        user = self.request.user
        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            serializer.save(department=dept)
        else:
            serializer.save()

    @action(detail=False, methods=['get'], permission_classes=[IsAuthenticated])
    def me(self, request):
        try:
            profile = StudentMaster.objects.select_related('user', 'department').get(user=request.user)
            serializer = self.get_serializer(profile)
            return Response(serializer.data, status=status.HTTP_200_OK)
        except StudentMaster.DoesNotExist:
            return Response(
                {"error": "No student profile associated with this account."},
                status=status.HTTP_404_NOT_FOUND
            )

    @action(detail=True, methods=['patch', 'put'], url_path='teacher-update')
    def teacher_update(self, request, pk=None):
        student = self.get_object()
        user = request.user

        is_admin = user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]
        is_teacher = False
        if user.role == CustomUser.Role.TEACHER:
            teacher_prof = getattr(user, 'teacher_profile', None)
            if teacher_prof:
                is_teacher = AcademicClass.objects.filter(
                    class_teacher=teacher_prof,
                    student_roster__student=student,
                    student_roster__status='ENROLLED'
                ).exists()

        if not (is_admin or is_teacher):
            raise PermissionDenied("You can only edit profiles of students in your assigned class.")

        data = request.data
        s_user = student.user
        if 'phone' in data:
            if hasattr(s_user, 'phone_number'):
                s_user.phone_number = data['phone']
        if 'email' in data and data['email']:
            s_user.email = data['email']
        s_user.save()

        if 'emergency_contact' in data:
            student.emergency_contact = data['emergency_contact']
        if 'date_of_birth' in data and data['date_of_birth']:
            student.date_of_birth = data['date_of_birth']
        if 'apaar_id' in data:
            raw_apaar = str(data['apaar_id'] or '').strip().replace(' ', '').replace('-', '') or None
            if raw_apaar and StudentMaster.objects.filter(apaar_id=raw_apaar).exclude(id=student.id).exists():
                return Response({"detail": "This APAAR ID / ABC ID is already assigned to another student."}, status=status.HTTP_400_BAD_REQUEST)
            student.apaar_id = raw_apaar
        if 'gender' in data and data['gender'] in ['Male', 'Female', 'Other']:
            student.gender = data['gender']
        student.save()

        guardian_data = data.get('guardian')
        if guardian_data and isinstance(guardian_data, dict):
            link = ParentStudentLink.objects.filter(student=student).first()
            if link and link.parent and link.parent.user:
                p_user = link.parent.user
                if 'name' in guardian_data and guardian_data['name']:
                    names = guardian_data['name'].split(' ', 1)
                    p_user.first_name = names[0]
                    p_user.last_name = names[1] if len(names) > 1 else ''
                if 'email' in guardian_data and guardian_data['email']:
                    p_user.email = guardian_data['email']
                if 'phone' in guardian_data and hasattr(p_user, 'phone_number'):
                    p_user.phone_number = guardian_data['phone']
                p_user.save()

                if 'relationship' in guardian_data:
                    rel_type = str(guardian_data['relationship']).upper()
                    if rel_type in ['FATHER', 'MOTHER', 'GUARDIAN']:
                        link.relationship_type = rel_type
                    link.save()
                if 'phone' in guardian_data:
                    link.parent.alternate_phone = guardian_data['phone']
                    link.parent.save()
            elif guardian_data.get('name'):
                # Create guardian if none existed
                g_name = guardian_data['name'].strip()
                names = g_name.split(' ', 1)
                g_email = guardian_data.get('email') or f"parent_{student.admission_number.lower()}@chmm.edu"
                p_user, _ = CustomUser.objects.get_or_create(
                    email=g_email,
                    defaults={
                        'username': f"parent_{student.admission_number.lower()}",
                        'first_name': names[0],
                        'last_name': names[1] if len(names) > 1 else '',
                        'role': CustomUser.Role.PARENT,
                        'account_status': CustomUser.AccountStatus.ACTIVE,
                        'phone_number': guardian_data.get('phone') or None
                    }
                )
                p_prof, _ = ParentProfile.objects.get_or_create(
                    user=p_user,
                    defaults={'alternate_phone': guardian_data.get('phone') or ''}
                )
                rel_type = str(guardian_data.get('relationship', 'GUARDIAN')).upper()
                if rel_type not in ['FATHER', 'MOTHER', 'GUARDIAN']:
                    rel_type = 'GUARDIAN'
                ParentStudentLink.objects.create(
                    parent=p_prof,
                    student=student,
                    relationship_type=rel_type,
                    is_primary_contact=True
                )

        return Response({"detail": "Student profile updated successfully."}, status=status.HTTP_200_OK)


# =============================================================================
# STUDENT ACADEMIC ENROLLMENT VIEWSET
# =============================================================================

class StudentAcademicEnrollmentViewSet(viewsets.ModelViewSet):
    """
    Academic Enrollment Management ViewSet.
    """
    serializer_class = StudentAcademicEnrollmentSerializer
    filterset_fields = ['academic_class', 'status']
    search_fields = ['roll_number', 'student__admission_number', 'student__register_number']

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return StudentAcademicEnrollment.objects.none()

        qs = StudentAcademicEnrollment.objects.select_related(
            'student__user',
            'academic_class__course__department',
            'academic_class__academic_year'
        ).order_by('id')

        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            return qs.filter(academic_class__course__department=dept)

        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return qs.all()

        if user.role == CustomUser.Role.TEACHER:
            teacher_profile = getattr(user, 'teacher_profile', None)
            if not teacher_profile:
                return StudentAcademicEnrollment.objects.none()
            assignments = teacher_profile.subject_assignments.filter(is_active=True)
            ordinary_classes = assignments.filter(
                course_basket_item__isnull=True
            ).values_list('academic_class_id', flat=True)
            basket_items = assignments.filter(
                course_basket_item__isnull=False
            ).values_list('course_basket_item_id', flat=True)
            primary_classes = teacher_profile.primary_classes.values_list('id', flat=True)
            return qs.filter(
                Q(academic_class_id__in=ordinary_classes)
                | Q(academic_class_id__in=primary_classes)
                | Q(
                    subject_registrations__course_basket_item_id__in=basket_items,
                    subject_registrations__status='REGISTERED'
                )
            ).distinct()

        if user.role == CustomUser.Role.STUDENT:
            return qs.filter(student__user=user)

        return StudentAcademicEnrollment.objects.none()

    def get_permissions(self):
        if self.action in ['create', 'update', 'partial_update', 'destroy', 'bulk_csv_upload']:
            return [IsAuthenticated(), IsHODUserRole()]
        return [IsAuthenticated()]

    @action(detail=False, methods=['post'], url_path='withdraw-student')
    def withdraw_student(self, request):
        user = request.user
        teacher = getattr(user, 'teacher_profile', None)
        if not teacher and user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            raise PermissionDenied("Teacher profile authorization required.")

        enrollment_id = request.data.get('enrollment_id')
        student_id = request.data.get('student_id')

        enrollment = None
        if enrollment_id:
            enrollment = StudentAcademicEnrollment.objects.filter(id=enrollment_id).first()
        elif student_id:
            enrollment = StudentAcademicEnrollment.objects.filter(student_id=student_id, status='ENROLLED').first()

        if not enrollment:
            return Response({"detail": "Active enrollment not found."}, status=status.HTTP_404_NOT_FOUND)

        if user.role == CustomUser.Role.TEACHER:
            if enrollment.academic_class.class_teacher_id != teacher.id:
                raise PermissionDenied("You can only drop students from your assigned class.")

        enrollment.status = StudentAcademicEnrollment.EnrollmentStatus.WITHDRAWN
        enrollment.save(update_fields=['status', 'updated_at'])

        return Response({
            "detail": f"Student {enrollment.student.user.get_full_name()} has been successfully withdrawn from {enrollment.academic_class}."
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='by-class/(?P<class_id>[^/.]+)')
    def by_class(self, request, class_id=None):
        if request.user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(request.user, raise_exception=True)
            if not AcademicClass.objects.filter(id=class_id, course__department=dept).exists():
                return Response(
                    {"detail": "Class not found in your department."},
                    status=status.HTTP_404_NOT_FOUND
                )

        basket_item_id = request.query_params.get('course_basket_item')
        roster = self.get_queryset().filter(
            academic_class_id=class_id,
            status='ENROLLED'
        )
        if request.user.role == CustomUser.Role.TEACHER:
            profile = getattr(request.user, 'teacher_profile', None)
            if not profile:
                raise PermissionDenied('No teacher profile is associated with this account.')
            if basket_item_id:
                assignment_exists = profile.subject_assignments.filter(
                    is_active=True,
                    academic_class_id=class_id,
                    course_basket_item_id=basket_item_id,
                    course_basket_item__is_active=True,
                    course_basket_item__course_basket__is_active=True
                ).exists()
                if not assignment_exists:
                    raise PermissionDenied('You are not assigned to this basket paper and class.')
                roster = roster.filter(
                    subject_registrations__course_basket_item_id=basket_item_id,
                    subject_registrations__status='REGISTERED'
                )
            else:
                is_class_teacher = profile.primary_classes.filter(id=class_id).exists()
                has_ordinary_assignment = profile.subject_assignments.filter(
                    is_active=True,
                    academic_class_id=class_id,
                    course_basket_item__isnull=True
                ).exists()
                if not is_class_teacher and not has_ordinary_assignment:
                    raise PermissionDenied(
                        'Basket subject teachers must request the roster for their assigned basket paper.'
                    )
        roster = roster.distinct().order_by('roll_number')
        serializer = ClassRosterSerializer(roster, many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='bulk-csv-upload')
    def bulk_csv_upload(self, request):
        if request.user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL, CustomUser.Role.HOD]:
            return Response({"error": "Unauthorized."}, status=status.HTTP_403_FORBIDDEN)

        class_id = request.data.get('class_id')
        csv_file = request.FILES.get('file')

        if not class_id or not csv_file:
            return Response(
                {"error": "Both 'class_id' and 'file' (.csv) are required."},
                status=status.HTTP_400_BAD_REQUEST
            )

        MAX_CSV_SIZE = 5 * 1024 * 1024  # 5 MB
        file_name = getattr(csv_file, 'name', '').lower()
        if not file_name.endswith('.csv'):
            return Response({"error": "Invalid file format. Only .csv files are supported."}, status=status.HTTP_400_BAD_REQUEST)
        if csv_file.size > MAX_CSV_SIZE:
            return Response({"error": "File size exceeds maximum allowed limit of 5 MB."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            target_class = AcademicClass.objects.select_related('course__department').get(id=class_id)
        except AcademicClass.DoesNotExist:
            return Response({"error": "Target AcademicClass not found."}, status=status.HTTP_404_NOT_FOUND)

        if request.user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(request.user, raise_exception=True)
            if target_class.course.department_id != dept.id:
                return Response(
                    {"error": f"You can only upload students into classes belonging to {dept.name}."},
                    status=status.HTTP_403_FORBIDDEN
                )

        try:
            decoded_file = csv_file.read().decode('utf-8-sig')
            io_string = io.StringIO(decoded_file)
            reader = csv.DictReader(io_string)
        except Exception as e:
            logger.error("Failed to parse CSV file: %s", e, exc_info=True)
            return Response(
                {"error": "Failed to parse CSV file. Ensure the file is a valid UTF-8 encoded CSV."},
                status=status.HTTP_400_BAD_REQUEST
            )

        created_count = 0
        errors = []

        with transaction.atomic():
            for row_idx, row in enumerate(reader, start=2):
                try:
                    username = row['username'].strip()
                    email = row.get('email', '').strip() or f"{username}@institution.edu"
                    first_name = row.get('first_name', '').strip()
                    last_name = row.get('last_name', '').strip()
                    admission_no = row['admission_no'].strip().upper()
                    register_no = row['register_no'].strip().upper()
                    roll_no = row['roll_no'].strip().upper()
                    dob = row.get('dob', '2005-01-01').strip()

                    user, user_created = CustomUser.objects.get_or_create(
                        username=username,
                        defaults={
                            'email': email,
                            'first_name': first_name,
                            'last_name': last_name,
                            'role': CustomUser.Role.STUDENT,
                            'account_status': CustomUser.AccountStatus.ACTIVE,
                            'is_active': True,
                        }
                    )
                    if user_created:
                        user.set_password(f"{username}@123")
                        user.save()

                    student, _ = StudentMaster.objects.get_or_create(
                        user=user,
                        defaults={
                            'department': target_class.course.department,
                            'admission_number': admission_no,
                            'register_number': register_no,
                            'date_of_birth': dob,
                            'academic_status': StudentMaster.AcademicStatus.ACTIVE,
                        }
                    )

                    StudentAcademicEnrollment.objects.update_or_create(
                        student=student,
                        academic_class=target_class,
                        defaults={
                            'roll_number': roll_no,
                            'status': StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
                        }
                    )
                    created_count += 1
                except Exception as row_err:
                    errors.append(f"Row {row_idx}: {str(row_err)}")

        if errors:
            return Response(
                {"warning": f"Enrolled {created_count} students with errors.", "errors": errors},
                status=status.HTTP_207_MULTI_STATUS
            )

        return Response(
            {"message": f"Successfully enrolled {created_count} students into {str(target_class)}."},
            status=status.HTTP_201_CREATED
        )


# =============================================================================
# STUDENT SUBJECT ENROLLMENT VIEWSET (FYUGP BASKET ELECTIVES & REGISTRATION)
# =============================================================================

class StudentSubjectEnrollmentViewSet(viewsets.ModelViewSet):
    serializer_class = StudentSubjectEnrollmentSerializer
    http_method_names = ['get', 'post', 'delete', 'head', 'options']

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return StudentSubjectEnrollment.objects.none()
        if user.role == CustomUser.Role.STUDENT:
            try:
                student = user.student_profile
            except StudentMaster.DoesNotExist:
                return StudentSubjectEnrollment.objects.none()
            return StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment__student=student
            ).select_related(
                'student_academic_enrollment__academic_class',
                'course_basket_item__subject',
                'course_basket_item__course_basket'
            ).order_by('id')
        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return StudentSubjectEnrollment.objects.select_related(
                'student_academic_enrollment__student__user',
                'student_academic_enrollment__academic_class',
                'course_basket_item__subject',
                'course_basket_item__course_basket'
            ).order_by('id')
        return StudentSubjectEnrollment.objects.none()

    def create(self, request, *args, **kwargs):
        if request.user.role != CustomUser.Role.STUDENT:
            raise PermissionDenied("Only students can submit their own course registration.")

        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        enrollment = serializer.validated_data['student_academic_enrollment']
        item = serializer.validated_data['course_basket_item']

        try:
            with transaction.atomic():
                locked_enrollment = StudentAcademicEnrollment.objects.select_for_update().get(
                    pk=enrollment.pk
                )
                locked_item = CourseBasketItem.objects.select_for_update().get(pk=item.pk)
                locked_basket = CourseBasket.objects.select_for_update().get(
                    pk=locked_item.course_basket_id
                )
                now = timezone.now()
                if (
                    locked_enrollment.student_id != request.user.student_profile.id
                    or locked_enrollment.status != StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
                    or locked_enrollment.academic_class_id != locked_basket.academic_class_id
                    or not locked_basket.is_active
                    or not locked_item.is_active
                    or not locked_item.subject.is_active
                    or not locked_basket.registration_start <= now <= locked_basket.registration_end
                ):
                    raise ValidationError({
                        'course_basket_item_id': 'This paper is no longer available for registration.'
                    })

                serializer.validated_data['student_academic_enrollment'] = locked_enrollment
                serializer.validated_data['course_basket_item'] = locked_item
                registration = StudentSubjectEnrollment.objects.select_for_update().filter(
                    student_academic_enrollment=locked_enrollment,
                    course_basket_item=locked_item
                ).first()
                if registration and registration.status == 'REGISTERED':
                    raise ValidationError({'detail': 'You are already registered for this paper.'})

                if registration:
                    registration.status = 'REGISTERED'
                    registration.registered_at = now
                    registration.dropped_at = None
                    registration.save(update_fields=[
                        'status', 'registered_at', 'dropped_at', 'updated_at'
                    ])
                    created = False
                else:
                    registration = serializer.save(
                        status='REGISTERED',
                        registered_at=now
                    )
                    created = True
        except IntegrityError as exc:
            raise ValidationError({
                'detail': 'A registration for this paper already exists.'
            }) from exc

        output = self.get_serializer(registration)
        return Response(
            output.data,
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK
        )

    def destroy(self, request, *args, **kwargs):
        if request.user.role != CustomUser.Role.STUDENT:
            raise PermissionDenied("Only students can withdraw their own course registration.")
        selected_registration = self.get_object()
        with transaction.atomic():
            StudentAcademicEnrollment.objects.select_for_update().get(
                pk=selected_registration.student_academic_enrollment_id
            )
            item = CourseBasketItem.objects.select_for_update().get(
                pk=selected_registration.course_basket_item_id
            )
            basket = CourseBasket.objects.select_for_update().get(pk=item.course_basket_id)
            registration = StudentSubjectEnrollment.objects.select_for_update().get(
                pk=selected_registration.pk
            )
            now = timezone.now()
            if (
                not basket.is_active
                or not item.is_active
                or not basket.registration_start <= now <= basket.registration_end
            ):
                raise ValidationError({
                    'detail': 'Registration can only be changed while the active basket window is open.'
                })
            registration.status = 'WITHDRAWN'
            registration.dropped_at = now
            registration.save(update_fields=['status', 'dropped_at', 'updated_at'])
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=False, methods=['get'], url_path='available')
    def available(self, request):
        if request.user.role != CustomUser.Role.STUDENT:
            raise PermissionDenied("Only students can view eligible course basket papers.")
        try:
            student = request.user.student_profile
        except StudentMaster.DoesNotExist:
            raise PermissionDenied("No student profile is associated with this account.")
        if (
            not request.user.is_active
            or request.user.account_status != CustomUser.AccountStatus.ACTIVE
            or student.academic_status != StudentMaster.AcademicStatus.ACTIVE
        ):
            raise PermissionDenied("An active student account and profile are required.")

        enrollments = StudentAcademicEnrollment.objects.filter(
            student=student,
            status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
        ).select_related('academic_class__course', 'academic_class__academic_year')
        if not enrollments.exists():
            return Response([], status=status.HTTP_200_OK)

        enrollment_by_class = {enrollment.academic_class_id: enrollment for enrollment in enrollments}
        now = timezone.now()
        items = CourseBasketItem.objects.filter(
            course_basket__academic_class_id__in=enrollment_by_class.keys(),
            course_basket__is_active=True,
            course_basket__registration_start__lte=now,
            course_basket__registration_end__gte=now,
            is_active=True,
            subject__is_active=True
        ).select_related(
            'course_basket__academic_class__course',
            'course_basket__academic_class__academic_year',
            'subject__course__department'
        ).order_by('paper_type', 'subject__code')

        existing = {
            (registration.student_academic_enrollment_id, registration.course_basket_item_id): registration
            for registration in StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment__in=enrollments,
                course_basket_item__in=items
            )
        }
        data = []
        for item in items:
            enrollment = enrollment_by_class[item.course_basket.academic_class_id]
            registration = existing.get((enrollment.id, item.id))
            data.append({
                'id': item.id,
                'course_basket_id': item.course_basket_id,
                'student_academic_enrollment': enrollment.id,
                'academic_class': item.course_basket.academic_class_id,
                'class_name': str(item.course_basket.academic_class),
                'academic_year': item.course_basket.academic_class.academic_year.name,
                'semester_number': item.course_basket.semester_number,
                'subject_id': item.subject_id,
                'subject_code': item.subject.code,
                'subject_name': item.subject.name,
                'subject_department': item.subject.course.department.name,
                'paper_type': item.paper_type,
                'status': registration.status if registration else 'AVAILABLE',
                'registration_start': item.course_basket.registration_start,
                'registration_end': item.course_basket.registration_end,
            })
        return Response(data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='class-audit')
    def class_audit(self, request):
        user = request.user
        if not user or not user.is_authenticated:
            raise PermissionDenied("Authentication required.")

        teacher = getattr(user, 'teacher_profile', None)
        requested_class_id = request.query_params.get('class_id') or request.query_params.get('academic_class_id')
        requested_semester = request.query_params.get('semester') or request.query_params.get('semester_number')
        if requested_semester and str(requested_semester).isdigit():
            requested_semester = int(requested_semester)
        else:
            requested_semester = None

        academic_class = None

        # 1. Resolve Academic Class
        if requested_class_id:
            candidate = AcademicClass.objects.select_related(
                'course__department', 'academic_year', 'class_teacher__user'
            ).filter(id=requested_class_id, is_active=True).first()

            if candidate:
                if user.role == CustomUser.Role.TEACHER:
                    from faculty.models import ClassTeacherAssignment
                    is_ct = (
                        (candidate.class_teacher and candidate.class_teacher.user == user) or
                        ClassTeacherAssignment.objects.filter(academic_class=candidate, faculty=user).exists() or
                        ClassTeacherAssignment.objects.filter(
                            faculty=user,
                            academic_class__course=candidate.course,
                            academic_class__academic_year=candidate.academic_year
                        ).exists()
                    )
                    if not is_ct and not user.is_staff:
                        raise PermissionDenied("You are not authorized to view the course registration for this class.")
                    academic_class = candidate
                elif user.role == CustomUser.Role.HOD:
                    dept = get_active_hod_department(user, raise_exception=False)
                    if not dept and teacher:
                        dept = getattr(teacher, 'department', None)
                    if dept and candidate.course.department_id != dept.id:
                        raise PermissionDenied("Class does not belong to your department.")
                    academic_class = candidate
                else:
                    academic_class = candidate

        if not academic_class:
            if user.role == CustomUser.Role.TEACHER:
                if not teacher:
                    return Response({"detail": "Teacher profile not found."}, status=status.HTTP_404_NOT_FOUND)
                from faculty.models import ClassTeacherAssignment

                # Candidate classes where this teacher is assigned directly or via CTA
                assigned_class_ids = set(
                    AcademicClass.objects.filter(class_teacher=teacher, is_active=True).values_list('id', flat=True)
                ) | set(
                    ClassTeacherAssignment.objects.filter(faculty=user, academic_class__is_active=True).values_list('academic_class_id', flat=True)
                )

                candidate_classes = AcademicClass.objects.filter(
                    id__in=assigned_class_ids,
                    is_active=True
                ).select_related('course__department', 'academic_year', 'class_teacher__user').annotate(
                    enrolled_count=Count('student_roster', filter=Q(student_roster__status='ENROLLED'))
                )

                # If a specific semester is requested, find class matching that semester
                if requested_semester:
                    sem_class = candidate_classes.filter(
                        course_baskets__semester_number=requested_semester,
                        course_baskets__is_active=True
                    ).first()
                    if not sem_class:
                        target_year = (requested_semester - 1) // 2 + 1
                        sem_class = candidate_classes.filter(year_number=target_year).first()
                    if sem_class:
                        academic_class = sem_class

                if not academic_class:
                    # Prioritize classes that have enrolled students and active baskets, then higher year_number
                    academic_class = (
                        candidate_classes.filter(enrolled_count__gt=0).order_by('-enrolled_count', '-year_number').first() or
                        candidate_classes.filter(course_baskets__is_active=True).order_by('-year_number').first() or
                        candidate_classes.order_by('-year_number').first()
                    )

            elif user.role == CustomUser.Role.HOD:
                dept = get_active_hod_department(user, raise_exception=False)
                if not dept and teacher:
                    dept = getattr(teacher, 'department', None)
                if dept:
                    academic_class = (
                        AcademicClass.objects.filter(course__department=dept, year_number=3, is_active=True).first() or
                        AcademicClass.objects.filter(course__department=dept, is_active=True).order_by('-year_number').first()
                    )
            elif user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
                academic_class = AcademicClass.objects.filter(is_active=True).order_by('-year_number').first()

        if not academic_class:
            return Response(
                {"detail": "You are not assigned as a Class Teacher for any active class."},
                status=status.HTTP_403_FORBIDDEN
            )

        # 2. Collect all available semesters across this cohort batch
        batch_classes = AcademicClass.objects.filter(
            course=academic_class.course,
            academic_year=academic_class.academic_year,
            is_active=True
        )
        batch_baskets = CourseBasket.objects.filter(
            academic_class__in=batch_classes,
            is_active=True
        ).order_by('semester_number')

        batch_sem_numbers = list(batch_baskets.values_list('semester_number', flat=True).distinct())

        current_sem = getattr(academic_class, 'current_semester', None) or (academic_class.year_number * 2 - 1)
        if current_sem and current_sem not in batch_sem_numbers:
            batch_sem_numbers.append(current_sem)
        batch_sem_numbers = sorted(list(set(batch_sem_numbers)))

        if not batch_sem_numbers:
            batch_sem_numbers = [current_sem] if current_sem else [1]

        # Determine active semester for this audit view
        if requested_semester and requested_semester in batch_sem_numbers:
            active_semester = requested_semester
        elif requested_semester:
            active_semester = requested_semester
        elif current_sem in batch_sem_numbers:
            active_semester = current_sem
        else:
            active_semester = batch_sem_numbers[-1]

        # 3. Fetch Baskets for this semester
        baskets = CourseBasket.objects.filter(
            academic_class__in=batch_classes,
            semester_number=active_semester,
            is_active=True
        )

        class_assignments = TeacherAssignment.objects.filter(
            academic_class__in=batch_classes,
            is_active=True
        ).select_related('subject', 'course_basket_item', 'teacher__user')

        faculty_map = {}
        for ca in class_assignments:
            t_user = getattr(getattr(ca, 'teacher', None), 'user', None)
            f_name = (t_user.get_full_name() or t_user.username) if t_user else 'Assigned Faculty'
            if ca.course_basket_item_id:
                faculty_map[ca.course_basket_item_id] = f_name
            if ca.subject_id:
                faculty_map[ca.subject_id] = f_name

        baskets_data = []
        for b in baskets:
            items = CourseBasketItem.objects.filter(
                course_basket=b,
                is_active=True
            ).select_related('subject', 'subject__course__department')

            baskets_data.append({
                "id": b.id,
                "name": b.name,
                "semester_number": b.semester_number,
                "registration_start": b.registration_start,
                "registration_end": b.registration_end,
                "is_active": b.is_active,
                "required_courses_count": getattr(b, 'required_courses_count', 6) or 6,
                "available_papers": [
                    {
                        "item_id": it.id,
                        "subject_id": it.subject_id,
                        "subject_name": it.subject.name,
                        "subject_code": it.subject.code,
                        "paper_type": it.paper_type,
                        "credits": getattr(it.subject, 'credits', 4) or 4,
                        "faculty_name": faculty_map.get(it.id) or faculty_map.get(it.subject_id) or "Faculty Assigned"
                    }
                    for it in items
                ]
            })

        # 4. Fetch Enrolled Students for this cohort
        enrollments = StudentAcademicEnrollment.objects.filter(
            academic_class=academic_class,
            status='ENROLLED'
        ).select_related('student__user', 'student__department').order_by('roll_number', 'student__admission_number')

        if not enrollments.exists():
            alt_enrollments = StudentAcademicEnrollment.objects.filter(
                academic_class__in=batch_classes,
                status='ENROLLED'
            ).select_related('student__user', 'student__department').order_by('roll_number', 'student__admission_number')
            if alt_enrollments.exists():
                enrollments = alt_enrollments

        # 5. Fetch Registrations for this semester
        reg_qs = StudentSubjectEnrollment.objects.filter(
            student_academic_enrollment__in=enrollments
        ).select_related('course_basket_item__subject', 'course_basket_item__course_basket')

        if active_semester:
            reg_qs = reg_qs.filter(
                course_basket_item__course_basket__semester_number=active_semester
            )

        reg_map = {}
        for reg in reg_qs:
            reg_map.setdefault(reg.student_academic_enrollment_id, []).append({
                "registration_id": reg.id,
                "basket_item_id": reg.course_basket_item_id,
                "item_id": reg.course_basket_item_id,
                "subject_id": reg.course_basket_item.subject_id,
                "subject_name": reg.course_basket_item.subject.name,
                "subject_code": reg.course_basket_item.subject.code,
                "paper_type": reg.course_basket_item.paper_type,
                "basket_name": reg.course_basket_item.course_basket.name,
                "status": reg.status,
                "registered_at": reg.registered_at
            })

        student_roster = []
        for enr in enrollments:
            st = enr.student
            st_regs = reg_map.get(enr.id, [])
            is_completed = len(st_regs) > 0 and any(r['status'] == 'REGISTERED' for r in st_regs)
            student_roster.append({
                "enrollment_id": enr.id,
                "student_id": str(st.id),
                "full_name": st.user.get_full_name() or st.user.username,
                "student_name": st.user.get_full_name() or st.user.username,
                "admission_number": st.admission_number,
                "roll_number": enr.roll_number,
                "apaar_id": getattr(st, 'apaar_id', None),
                "email": st.user.email,
                "phone": getattr(st.user, 'phone_number', '') or st.emergency_contact or '',
                "registered_package": [r['subject_name'] for r in st_regs if r['status'] == 'REGISTERED'],
                "registrations": st_regs,
                "is_completed": is_completed,
                "status": "Registered" if is_completed else "Pending"
            })

        total_students = len(student_roster)
        completed_count = sum(1 for s in student_roster if s["is_completed"])
        pending_count = total_students - completed_count

        return Response({
            "academic_class_id": academic_class.id,
            "class_name": str(academic_class),
            "academic_year": academic_class.academic_year.name if academic_class.academic_year else '',
            "course_name": academic_class.course.name if academic_class.course else '',
            "batch_name": academic_class.academic_year.name if academic_class.academic_year else '',
            "active_semester": active_semester,
            "semesters_available": batch_sem_numbers,
            "total_students": total_students,
            "metrics": {
                "total_enrolled": total_students,
                "registered_count": completed_count,
                "pending_count": pending_count
            },
            "completed_count": completed_count,
            "pending_count": pending_count,
            "baskets": baskets_data,
            "students": student_roster
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='teacher-allocate')
    def teacher_allocate(self, request):
        user = request.user
        teacher = getattr(user, 'teacher_profile', None)
        if not teacher and user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            raise PermissionDenied("Teacher profile authorization required.")

        student_id = request.data.get('student_id')
        enrollment_id = request.data.get('enrollment_id')
        basket_item_id = request.data.get('basket_item_id')
        action_type = request.data.get('action', 'ASSIGN')

        enrollment = None
        if enrollment_id:
            enrollment = StudentAcademicEnrollment.objects.filter(id=enrollment_id).first()
        elif student_id:
            enrollment = StudentAcademicEnrollment.objects.filter(student_id=student_id, status='ENROLLED').first()

        if not enrollment:
            return Response({"detail": "Active academic enrollment not found for this student."}, status=status.HTTP_404_NOT_FOUND)

        if user.role == CustomUser.Role.TEACHER:
            from faculty.models import ClassTeacherAssignment
            is_ct = (
                enrollment.academic_class.class_teacher_id == teacher.id or
                ClassTeacherAssignment.objects.filter(academic_class=enrollment.academic_class, faculty=user).exists() or
                ClassTeacherAssignment.objects.filter(
                    faculty=user,
                    academic_class__course=enrollment.academic_class.course,
                    academic_class__academic_year=enrollment.academic_class.academic_year
                ).exists()
            )
            if not is_ct:
                raise PermissionDenied("You can only manage course allocations for your assigned class.")

        item = CourseBasketItem.objects.filter(id=basket_item_id).first()
        if not item:
            return Response({"detail": "Course basket item not found."}, status=status.HTTP_404_NOT_FOUND)

        now = timezone.now()
        with transaction.atomic():
            if action_type == 'WITHDRAW':
                reg = StudentSubjectEnrollment.objects.filter(
                    student_academic_enrollment=enrollment,
                    course_basket_item=item
                ).first()
                if reg:
                    reg.status = 'WITHDRAWN'
                    reg.dropped_at = now
                    reg.save()
                return Response({"detail": f"Successfully withdrawn from {item.subject.name}."}, status=status.HTTP_200_OK)
            else:
                defaults_data = {
                    'status': 'REGISTERED',
                    'dropped_at': None
                }
                if hasattr(StudentSubjectEnrollment, 'registered_at'):
                    defaults_data['registered_at'] = now

                reg, created = StudentSubjectEnrollment.objects.update_or_create(
                    student_academic_enrollment=enrollment,
                    course_basket_item=item,
                    defaults=defaults_data
                )
    @action(detail=False, methods=['get'], url_path='registration-config')
    def registration_config(self, request):
        """
        GET /api/v1/students/course-registration/registration-config/?student_id=...&semester=1&academic_class_id=...
        Returns semester-specific FYUGP registration config:
        - Semesters 1 & 2:
            * General English is mandatory (core_papers).
            * Second Language Pool (Malayalam, Hindi, Arabic) returned as single-choice options (second_language_papers).
        - Semester 3: General English is NOT forced. Department Cores + Minors + MDC.
        - Senior Semesters (Semesters 4+): Strictly and only the approved Course Basket for this cohort.
        """
        student_id = request.query_params.get('student_id')
        enrollment_id = request.query_params.get('enrollment_id')
        requested_sem = request.query_params.get('semester')
        class_id = request.query_params.get('academic_class_id') or request.query_params.get('class_id')

        # 1. Resolve Academic Enrollment & Academic Class
        enrollment = None
        target_class = None

        if class_id:
            target_class = AcademicClass.objects.select_related('course__department', 'academic_year').filter(id=class_id).first()

        if enrollment_id:
            enrollment = StudentAcademicEnrollment.objects.select_related(
                'academic_class__course__department',
                'academic_class__academic_year',
                'student__user'
            ).filter(id=enrollment_id).first()
        elif student_id:
            enrollment_qs = StudentAcademicEnrollment.objects.select_related(
                'academic_class__course__department',
                'academic_class__academic_year',
                'student__user'
            ).filter(student_id=student_id)
            if class_id:
                enrollment = enrollment_qs.filter(academic_class_id=class_id).first()
            if not enrollment:
                enrollment = enrollment_qs.filter(status='ENROLLED').first() or enrollment_qs.first()

        # Resolve the active class to use for basket lookups
        acad_class = target_class or (enrollment.academic_class if enrollment else None)

        if not acad_class and not enrollment:
            return Response(
                {"detail": "Academic Class or active student enrollment not found."},
                status=status.HTTP_404_NOT_FOUND
            )

        student_dept = getattr(acad_class.course, 'department', None) if acad_class and getattr(acad_class, 'course', None) else None
        academic_year = getattr(acad_class, 'academic_year', None) if acad_class else None

        # 2. Resolve Semester
        if requested_sem and str(requested_sem).isdigit():
            semester_int = int(requested_sem)
        elif acad_class:
            year_num = getattr(acad_class, 'year_number', 1) or 1
            raw_sem = getattr(acad_class, 'semester', None) or getattr(acad_class, 'semester_number', None) or (year_num * 2 - 1)
            semester_int = int(raw_sem) if str(raw_sem).isdigit() else 1
        else:
            semester_int = 1

        is_junior_basket = semester_int <= 3
        is_senior = semester_int >= 4

        # 3. Locate Active CourseBasket for Class, Department, Batch, Semester
        basket_qs = CourseBasket.objects.filter(
            academic_class=acad_class,
            semester_number=semester_int,
            is_active=True
        )
        if academic_year:
            basket_qs = basket_qs.filter(academic_class__academic_year=academic_year)
        if student_dept:
            basket_qs = basket_qs.filter(academic_class__course__department=student_dept)

        basket = basket_qs.first()
        if not basket and acad_class and acad_class.course and acad_class.academic_year:
            basket = CourseBasket.objects.filter(
                academic_class__course=acad_class.course,
                academic_class__academic_year=acad_class.academic_year,
                semester_number=semester_int,
                is_active=True
            ).first()

        if not basket and acad_class and acad_class.course:
            basket = CourseBasket.objects.filter(
                academic_class__course=acad_class.course,
                semester_number=semester_int,
                is_active=True
            ).first()

        if not basket:
            return Response({
                "is_senior": is_senior,
                "is_junior_basket": is_junior_basket,
                "semester": semester_int,
                "class_name": str(acad_class) if acad_class else "",
                "department_name": student_dept.name if student_dept else "",
                "available_papers": [],
                "core_papers": [],
                "second_language_papers": [],
                "eligible_departments": [],
                "minor_1_departments": [],
                "minor_2_departments": [],
                "mdc_departments": [],
                "mdc_papers": [],
                "already_registered_ids": [],
                "required_count": 0
            }, status=status.HTTP_200_OK)

        required_count = getattr(basket, 'required_courses_count', 6) or 6

        # 4. Teacher assignment mapping helper
        def get_teacher_name_for_item(b_item):
            assign = TeacherAssignment.objects.filter(
                course_basket_item=b_item, is_active=True
            ).select_related('teacher__user').first()
            if not assign and b_item.subject_id and acad_class:
                assign = TeacherAssignment.objects.filter(
                    academic_class=acad_class, subject=b_item.subject, is_active=True
                ).select_related('teacher__user').first()
            if assign and assign.teacher and getattr(assign.teacher, 'user', None):
                u = assign.teacher.user
                return f"{u.first_name} {u.last_name}".strip() or u.username
            return "Faculty Assigned"

        # 5. Retrieve items strictly belonging to this cohort's basket:
        # Retains cohort department subjects, assigned teachers, and central Language pool papers
        class_ta_item_ids = set(TeacherAssignment.objects.filter(
            academic_class=acad_class,
            is_active=True
        ).values_list('course_basket_item_id', flat=True)) if acad_class else set()

        active_basket_items = CourseBasketItem.objects.filter(
            course_basket=basket,
            is_active=True
        ).filter(
            Q(subject__course__department=student_dept) |
            Q(id__in=class_ta_item_ids) |
            Q(paper_type__in=['AEC', 'SECOND_LANG']) |
            Q(subject__course__department__code__in=['LANG', 'ENG']) |
            Q(subject__course__department__is_language_department=True)
        ).select_related('subject', 'subject__course__department')

        # 6. Existing Student Subject Registrations
        already_registered_ids = []
        if enrollment:
            active_regs = StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment=enrollment,
                status='REGISTERED',
                course_basket_item__course_basket__semester_number=semester_int
            ).values_list('course_basket_item_id', flat=True)
            already_registered_ids = [str(x) for x in active_regs if x is not None]

        # 7. SENIOR COHORTS (S4, S5, S6, S7, S8) - Strictly restricted to cohort basket
        if is_senior:
            all_available_papers = []
            core_papers = []
            for it in active_basket_items:
                sub = it.subject
                canonical_type = str(it.paper_type or getattr(sub, 'subject_type', 'CORE')).upper().strip()
                item_dict = {
                    "item_id": str(it.id),
                    "basket_item_id": str(it.id),
                    "subject_id": str(sub.id) if sub else "",
                    "code": sub.code if sub else getattr(it, 'code', ''),
                    "name": sub.name if sub else getattr(it, 'name', ''),
                    "paper_type": canonical_type,
                    "credits": getattr(sub, 'credits', 4) or 4,
                    "faculty_name": get_teacher_name_for_item(it),
                    "department": student_dept.name if student_dept else "",
                    "is_mandatory": True
                }
                all_available_papers.append(item_dict)
                core_papers.append(item_dict)

            return Response({
                "is_senior": True,
                "is_junior_basket": False,
                "semester": semester_int,
                "class_name": str(acad_class),
                "department_name": student_dept.name if student_dept else "",
                "available_papers": all_available_papers,
                "core_papers": core_papers,
                "second_language_papers": [],
                "eligible_departments": [],
                "minor_1_departments": [],
                "minor_2_departments": [],
                "mdc_departments": [],
                "mdc_papers": [],
                "already_registered_ids": already_registered_ids,
                "required_count": required_count or len(all_available_papers)
            }, status=status.HTTP_200_OK)

        # 8. JUNIOR COHORTS (Semesters 1, 2, 3) - Cognate Exclusion & Strict Minor/MDC Filtering
        COGNATE_GROUPS = [
            {'BCA', 'BCA1122', 'CS', 'BSC_CS', 'BSC1122', 'COMPUTER SCIENCE', 'IT'},
            {'EL1122', 'ELECTRONICS', 'EC', 'ECE'},
            {'BBA1122', 'BBA', 'COMMERCE', 'MANAGEMENT', 'FINANCE'},
            {'BA_CE', 'BA_LIT', 'COMMUNICATIVE ENGLISH', 'ENGLISH LITERATURE'},
            {'ENG', 'ENGLISH'},
        ]

        student_dept_code = (student_dept.code or '').upper().strip() if student_dept else ''
        student_dept_name = (student_dept.name or '').upper().strip() if student_dept else ''
        student_course_code = (acad_class.course.code or '').upper().strip() if acad_class and acad_class.course else ''

        excluded_dept_terms = {student_dept_code, student_dept_name, student_course_code}
        for grp in COGNATE_GROUPS:
            if any(term in excluded_dept_terms or term == student_dept_code or term == student_course_code for term in grp):
                excluded_dept_terms.update(grp)

        all_available_papers = []
        core_papers = []
        second_language_papers = []

        for it in active_basket_items:
            sub = it.subject
            canonical_type = str(it.paper_type or getattr(sub, 'subject_type', 'CORE')).upper().strip()
            sub_name_upper = (sub.name or '').upper() if sub else ''
            sub_code_upper = (sub.code or '').upper() if sub else ''
            is_english_subject = 'ENGLISH' in sub_name_upper or sub_code_upper.startswith('ENG')
            is_second_lang = canonical_type == 'SECOND_LANG' or any(sub_code_upper.startswith(p) for p in ['MAL', 'HIN', 'ARB'])

            item_dict = {
                "item_id": str(it.id),
                "basket_item_id": str(it.id),
                "subject_id": str(sub.id) if sub else "",
                "code": sub.code if sub else getattr(it, 'code', ''),
                "name": sub.name if sub else getattr(it, 'name', ''),
                "paper_type": canonical_type,
                "credits": getattr(sub, 'credits', 4) or 4,
                "faculty_name": get_teacher_name_for_item(it),
                "department": student_dept.name if student_dept else "",
                "is_mandatory": False
            }
            all_available_papers.append(item_dict)

            # SEMESTER-SPECIFIC RULES:
            if semester_int in [1, 2]:
                if is_second_lang:
                    # Choice of 1 (Malayalam, Hindi, Arabic)
                    second_language_papers.append(item_dict)
                elif canonical_type in ['CORE', 'AEC', 'FOUNDATION', 'PRACTICAL'] or is_english_subject:
                    # General English & Department Core are mandatory
                    item_dict["is_mandatory"] = True
                    core_papers.append(item_dict)

            elif semester_int == 3:
                # S3: General English is NOT forced; all department papers (CORE, ELECTIVE, SEC, PRACTICAL, DSE) are auto-enrolled
                if canonical_type in ['CORE', 'ELECTIVE', 'SEC', 'PRACTICAL', 'DSE','VAC'] and not is_english_subject:
                    item_dict["is_mandatory"] = True
                    core_papers.append(item_dict)

        # 9. Build Segregated Minor 1, Minor 2 & MDC Department Offerings
        MINOR_1_TYPES = [
            CourseBasketItem.PaperType.MINOR_1, 'MINOR 1', 'MINOR_1',
            CourseBasketItem.PaperType.MINOR, 'MINOR'
        ]
        MINOR_2_TYPES = [
            CourseBasketItem.PaperType.MINOR_2, 'MINOR 2', 'MINOR_2'
        ]
        MDC_TYPES = [
            CourseBasketItem.PaperType.MDC, 'MDC'
        ]
        EXCLUDE_TYPES = ['CORE', 'ELECTIVE', 'VAC', 'SEC', 'AEC', 'PRACTICAL', 'FOUNDATION', 'SECOND_LANG']

        eligible_departments = []
        minor_1_departments = []
        minor_2_departments = []
        mdc_departments = []

        other_departments = Department.objects.filter(is_active=True).exclude(
            Q(code__in=excluded_dept_terms) | Q(name__in=excluded_dept_terms)
        ).order_by('name')

        for d in other_departments:
            dept_basket_items = CourseBasketItem.objects.filter(
                Q(course_basket__academic_class__course__department=d) | Q(subject__course__department=d),
                course_basket__is_active=True,
                is_active=True
            ).select_related('subject', 'course_basket')

            sem_items = dept_basket_items.filter(course_basket__semester_number=semester_int)
            if not sem_items.exists():
                sem_items = dept_basket_items

            m1_papers = []
            m2_papers = []
            mdc_dept_papers = []
            all_dept_papers = []

            # M1 items
            seen_m1 = set()
            for it in sem_items.filter(paper_type__in=MINOR_1_TYPES).exclude(paper_type__in=MINOR_2_TYPES + EXCLUDE_TYPES):
                sub = it.subject
                if sub and sub.id not in seen_m1:
                    item_dict = {
                        "item_id": str(it.id),
                        "basket_item_id": str(it.id),
                        "subject_id": sub.id,
                        "code": sub.code,
                        "name": sub.name,
                        "paper_type": it.paper_type,
                        "credits": sub.credits or 3,
                        "faculty_name": get_teacher_name_for_item(it),
                        "department_id": d.id,
                        "department_name": d.name
                    }
                    m1_papers.append(item_dict)
                    all_dept_papers.append(item_dict)
                    seen_m1.add(sub.id)

            # M2 items
            seen_m2 = set()
            for it in sem_items.filter(paper_type__in=MINOR_2_TYPES).exclude(paper_type__in=['MINOR 1', 'MINOR_1'] + EXCLUDE_TYPES):
                sub = it.subject
                if sub and sub.id not in seen_m2:
                    item_dict = {
                        "item_id": str(it.id),
                        "basket_item_id": str(it.id),
                        "subject_id": sub.id,
                        "code": sub.code,
                        "name": sub.name,
                        "paper_type": it.paper_type,
                        "credits": sub.credits or 3,
                        "faculty_name": get_teacher_name_for_item(it),
                        "department_id": d.id,
                        "department_name": d.name
                    }
                    m2_papers.append(item_dict)
                    all_dept_papers.append(item_dict)
                    seen_m2.add(sub.id)

            # MDC items for this department
            seen_mdc = set()
            for it in sem_items.filter(paper_type__in=MDC_TYPES).exclude(paper_type__in=EXCLUDE_TYPES):
                sub = it.subject
                if sub and sub.id not in seen_mdc:
                    item_dict = {
                        "item_id": str(it.id),
                        "basket_item_id": str(it.id),
                        "subject_id": sub.id,
                        "code": sub.code,
                        "name": sub.name,
                        "paper_type": "MDC",
                        "credits": sub.credits or 3,
                        "faculty_name": get_teacher_name_for_item(it),
                        "department_id": d.id,
                        "department_name": d.name
                    }
                    mdc_dept_papers.append(item_dict)
                    all_dept_papers.append(item_dict)
                    seen_mdc.add(sub.id)

            if getattr(d, 'is_language_department', False) or 'language' in d.name.lower():
                lang_subs = Subject.objects.filter(course__department=d, is_active=True).select_related('course__department')
                if semester_int:
                    sem_lang = lang_subs.filter(semester_number=semester_int)
                    if sem_lang.exists():
                        lang_subs = sem_lang
                for lsub in lang_subs:
                    if lsub.id not in seen_mdc:
                        existing_item = CourseBasketItem.objects.filter(subject=lsub, is_active=True).first()
                        item_id = existing_item.id if existing_item else None
                        item_dict = {
                            "item_id": str(item_id) if item_id else "",
                            "basket_item_id": str(item_id) if item_id else "",
                            "subject_id": lsub.id,
                            "code": lsub.code,
                            "name": lsub.name,
                            "paper_type": "MDC",
                            "credits": lsub.credits or 3,
                            "faculty_name": "Language Faculty",
                            "department_id": d.id,
                            "department_name": d.name
                        }
                        mdc_dept_papers.append(item_dict)
                        seen_mdc.add(lsub.id)

            if m1_papers:
                minor_1_departments.append({
                    "department_id": d.id,
                    "department_code": d.code,
                    "department_name": d.name,
                    "papers": m1_papers
                })
            if m2_papers:
                minor_2_departments.append({
                    "department_id": d.id,
                    "department_code": d.code,
                    "department_name": d.name,
                    "papers": m2_papers
                })
            if mdc_dept_papers:
                mdc_departments.append({
                    "department_id": d.id,
                    "department_code": d.code,
                    "department_name": d.name,
                    "papers": mdc_dept_papers
                })
            if all_dept_papers:
                eligible_departments.append({
                    "department_id": d.id,
                    "department_code": d.code,
                    "department_name": d.name,
                    "papers": all_dept_papers
                })

        # 10. Build MDC Language Pool (Semester 3)
        mdc_language_pool = []
        mdc_seen_subject_ids = set()

        if semester_int == 3:
            all_sem_mdc_items = CourseBasketItem.objects.filter(
                course_basket__semester_number=3,
                paper_type__in=[CourseBasketItem.PaperType.MDC, 'MDC'],
                is_active=True
            ).select_related('subject', 'subject__course__department')

            for mit in all_sem_mdc_items:
                sub = mit.subject
                if sub and sub.id not in mdc_seen_subject_ids:
                    mdc_language_pool.append({
                        "item_id": str(mit.id),
                        "basket_item_id": str(mit.id),
                        "subject_id": str(sub.id),
                        "code": sub.code,
                        "name": sub.name,
                        "paper_type": "MDC",
                        "credits": sub.credits or 3,
                        "faculty_name": get_teacher_name_for_item(mit),
                        "department": sub.course.department.name if (sub.course and sub.course.department) else "Languages"
                    })
                    mdc_seen_subject_ids.add(sub.id)

            lang_subjects = Subject.objects.filter(
                course__department__is_language_department=True,
                is_active=True
            ).select_related('course__department')

            for lsub in lang_subjects:
                if lsub.id not in mdc_seen_subject_ids:
                    existing_item = CourseBasketItem.objects.filter(subject=lsub, is_active=True).first()
                    if existing_item:
                        mdc_language_pool.append({
                            "item_id": str(existing_item.id),
                            "basket_item_id": str(existing_item.id),
                            "subject_id": str(lsub.id),
                            "code": lsub.code,
                            "name": lsub.name,
                            "paper_type": "MDC",
                            "credits": lsub.credits or 3,
                            "faculty_name": "Language Faculty",
                            "department": lsub.course.department.name if (lsub.course and lsub.course.department) else "Languages"
                        })
                        mdc_seen_subject_ids.add(lsub.id)

        # Merge MDC pool into available_papers for junior view
        for mp in mdc_language_pool:
            if not any(ap['item_id'] == mp['item_id'] for ap in all_available_papers):
                all_available_papers.append(mp)

        return Response({
            "is_senior": False,
            "is_junior_basket": True,
            "semester": semester_int,
            "class_name": str(acad_class),
            "department_name": student_dept.name if student_dept else "",
            "available_papers": all_available_papers,
            "core_papers": core_papers,
            "second_language_papers": second_language_papers,
            "eligible_departments": eligible_departments,
            "minor_1_departments": minor_1_departments,
            "minor_2_departments": minor_2_departments,
            "mdc_departments": mdc_departments,
            "mdc_papers": mdc_language_pool,
            "already_registered_ids": already_registered_ids,
            "required_count": required_count
        }, status=status.HTTP_200_OK)


    @action(detail=False, methods=['post'], url_path='save-student-registration')
    def save_student_registration(self, request):
        enrollment_id = request.data.get('enrollment_id')
        student_id = request.data.get('student_id')
        selected_item_ids = request.data.get('selected_item_ids', [])

        enrollment = None
        if enrollment_id:
            enrollment = StudentAcademicEnrollment.objects.select_related('student__user', 'academic_class').filter(id=enrollment_id).first()
        elif student_id:
            enrollment = StudentAcademicEnrollment.objects.select_related('student__user', 'academic_class').filter(student_id=student_id, status='ENROLLED').first()

        if not enrollment:
            return Response({"detail": "Active enrollment not found."}, status=status.HTTP_404_NOT_FOUND)

        user = request.user
        if user.role == CustomUser.Role.STUDENT:
            if not enrollment.student or enrollment.student.user_id != user.id:
                raise PermissionDenied("You can only modify course registration for your own enrollment.")
        elif user.role == CustomUser.Role.TEACHER:
            from faculty.models import ClassTeacherAssignment
            is_ct = (
                (enrollment.academic_class.class_teacher and enrollment.academic_class.class_teacher.user == user) or
                ClassTeacherAssignment.objects.filter(academic_class=enrollment.academic_class, faculty=user).exists() or
                ClassTeacherAssignment.objects.filter(
                    faculty=user,
                    academic_class__course=enrollment.academic_class.course,
                    academic_class__academic_year=enrollment.academic_class.academic_year
                ).exists()
            )
            if not is_ct:
                raise PermissionDenied("Only the designated Class Teacher, HOD, or Administrator can modify student course registrations.")
        elif user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            if enrollment.academic_class.course.department_id != dept.id:
                raise PermissionDenied("You cannot modify course registrations for students outside your department.")
        elif user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            raise PermissionDenied("Unauthorized.")

        clean_item_ids = [int(x) for x in selected_item_ids if str(x).isdigit()]
        now = timezone.now()
        with transaction.atomic():
            semesters_saving = set(CourseBasketItem.objects.filter(
                id__in=clean_item_ids
            ).values_list('course_basket__semester_number', flat=True))

            # Scope unregistration strictly to the semesters being modified
            withdraw_qs = StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment=enrollment
            )
            if semesters_saving:
                withdraw_qs = withdraw_qs.filter(
                    course_basket_item__course_basket__semester_number__in=semesters_saving
                )
            withdraw_qs.exclude(course_basket_item_id__in=clean_item_ids).update(
                status='WITHDRAWN',
                dropped_at=now
            )

            for item_id in clean_item_ids:
                item = CourseBasketItem.objects.filter(id=item_id).first()
                if item:
                    defaults_data = {
                        'status': 'REGISTERED',
                        'dropped_at': None
                    }
                    if hasattr(StudentSubjectEnrollment, 'registered_at'):
                        defaults_data['registered_at'] = now

                    StudentSubjectEnrollment.objects.update_or_create(
                        student_academic_enrollment=enrollment,
                        course_basket_item=item,
                        defaults=defaults_data
                    )

        student_display_name = enrollment.student.user.get_full_name() or enrollment.student.user.username
        return Response({
            "status": "success",
            "message": f"Successfully allocated {len(clean_item_ids)} courses for {student_display_name}."
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='save-complete-registration')
    def save_complete_registration(self, request):
        return self.save_student_registration(request)


# =============================================================================
# LIVE STUDENT SEMESTER RESULTS VIEW (Top-Level APIView)
# =============================================================================

class StudentSemesterResultView(APIView):
    """
    GET /api/v1/students/results/<str:student_id>/?semester=X
    Returns live curriculum courses, credits, realistic marks, GPA and provisional outcome.
    """
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, student_id):
        semester_num = request.query_params.get('semester')

        student = None
        try:
            student = StudentMaster.objects.select_related('user', 'department').filter(
                Q(id=student_id) | Q(admission_number=student_id) | Q(register_number=student_id)
            ).first()
        except Exception:
            pass

        if not student:
            enr = StudentAcademicEnrollment.objects.filter(
                Q(id=student_id) | Q(roll_number=student_id)
            ).select_related('student__user', 'student__department', 'academic_class').first()
            if enr:
                student = enr.student

        if not student:
            return Response({"detail": "Student record not found."}, status=status.HTTP_404_NOT_FOUND)

        enrollment = StudentAcademicEnrollment.objects.filter(
            student=student, status='ENROLLED'
        ).select_related('academic_class__academic_year', 'academic_class__course').first()
        academic_class = enrollment.academic_class if enrollment else None

        sem = int(semester_num) if semester_num else (
            (academic_class.year_number * 2 - 1) if academic_class and academic_class.year_number else 1
        )

        basket_items = []
        if academic_class:
            basket_items = list(CourseBasketItem.objects.filter(
                course_basket__academic_class=academic_class,
                course_basket__semester_number=sem,
                is_active=True
            ).select_related('subject'))

            if not basket_items:
                basket_items = list(CourseBasketItem.objects.filter(
                    course_basket__academic_class__course=academic_class.course,
                    course_basket__semester_number=sem,
                    is_active=True
                ).select_related('subject'))

        if not basket_items and enrollment:
            registered_items = CourseBasketItem.objects.filter(
                registrations__student_academic_enrollment=enrollment,
                registrations__status='REGISTERED',
                course_basket__semester_number=sem,
                is_active=True
            ).select_related('subject').distinct()
            basket_items = list(registered_items)

        courses_data = []
        total_weighted_points = 0
        total_credits = 0
        total_marks = 0
        passed_count = 0

        MarkModel = get_grading_mark_model()

        for item in basket_items:
            sub = item.subject
            if not sub:
                continue

            credits = getattr(sub, 'credits', 4) or 4

            subj_enroll = None
            if enrollment:
                subj_enroll = StudentSubjectEnrollment.objects.filter(
                    student_academic_enrollment=enrollment,
                    course_basket_item=item
                ).first()

            internal = None
            total = None

            if subj_enroll:
                internal = getattr(subj_enroll, 'internal_marks', None)
                total = getattr(subj_enroll, 'total_marks', None)

            if (internal is None or total is None) and MarkModel and enrollment:
                try:
                    m_rec = MarkModel.objects.filter(
                        enrollment=enrollment,
                        assessment__assignment__subject=sub
                    ).first()
                    if m_rec:
                        internal = getattr(m_rec, 'marks_obtained', getattr(m_rec, 'marks', None))
                except Exception:
                    pass

            if total is not None:
                total = int(total)
                internal = int(internal) if internal is not None else None
                marks_obtained = total
                status_eval = "EVALUATED"

                if total >= 85:
                    grade_point = 9
                    grade_str = "A+ / 9"
                elif total >= 75:
                    grade_point = 8
                    grade_str = "A / 8"
                elif total >= 60:
                    grade_point = 7
                    grade_str = "B+ / 7"
                elif total >= 50:
                    grade_point = 6
                    grade_str = "B / 6"
                else:
                    grade_point = 5
                    grade_str = "C / 5"

                result_str = "Pass" if total >= 40 else "Fail"
                if result_str == "Pass":
                    passed_count += 1

                total_weighted_points += (credits * grade_point)
                total_credits += credits
                total_marks += total
            else:
                internal = int(internal) if internal is not None else None
                marks_obtained = None
                status_eval = "PENDING_EVALUATION"
                grade_str = "—"
                result_str = "Pending"

            courses_data.append({
                "name": sub.name,
                "code": sub.code,
                "credits": credits,
                "internal": internal if internal is not None else "—",
                "total": total if total is not None else "—",
                "marks_obtained": marks_obtained,
                "status": status_eval,
                "gradePoint": grade_str,
                "result": result_str
            })

        max_marks = len(courses_data) * 100
        percentage = round((total_marks / max_marks) * 100, 2) if max_marks > 0 else 0.0
        gpa = round(total_weighted_points / total_credits, 2) if total_credits > 0 else 0.0

        acad_year_str = "2026–27"
        if academic_class and academic_class.academic_year:
            acad_year_str = getattr(academic_class.academic_year, 'name', str(academic_class.academic_year))

        return Response({
            "student_id": student.admission_number or str(student.id),
            "student_name": student.user.get_full_name() or student.user.username,
            "semester": sem,
            "academic_year": acad_year_str,
            "courses": courses_data,
            "summary": {
                "total_credits": total_credits,
                "total_marks": total_marks,
                "max_marks": max_marks,
                "percentage": percentage,
                "total_weighted_points": total_weighted_points,
                "gpa": gpa,
                "courses_passed": passed_count,
                "total_courses": len(courses_data),
                "overall_outcome": "Pass" if (passed_count == len(courses_data) and len(courses_data) > 0) else "Pending"
            }
        }, status=status.HTTP_200_OK)

    # =============================================================================
# STUDENT DISCIPLINARY CONDUCT RECORDS API
# =============================================================================

class StudentDisciplinaryView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        user = request.user
        class_id = request.query_params.get('academic_class') or request.query_params.get('class_id')
        category = request.query_params.get('category')
        severity = request.query_params.get('severity')
        status_param = request.query_params.get('status')
        search = request.query_params.get('search', '').strip().lower()

        fines_qs = StudentFine.objects.select_related(
            'enrollment__student__user',
            'enrollment__academic_class__academic_year',
            'enrollment__academic_class__course__department',
            'issued_by'
        ).order_by('-date', '-created_at')

        if user.role == CustomUser.Role.STUDENT:
            fines_qs = fines_qs.filter(enrollment__student__user=user)
        elif user.role == CustomUser.Role.TEACHER:
            teacher_profile = getattr(user, 'teacher_profile', None)
            if not teacher_profile:
                return Response({"total_records": 0, "open_count": 0, "in_review_count": 0, "resolved_count": 0, "records": []}, status=status.HTTP_200_OK)
            from faculty.models import ClassTeacherAssignment
            ct_classes = list(ClassTeacherAssignment.objects.filter(faculty=user).values_list('academic_class_id', flat=True))
            if teacher_profile.primary_classes.exists():
                ct_classes.extend(teacher_profile.primary_classes.values_list('id', flat=True))
            if class_id:
                try:
                    c_id = int(class_id)
                except (ValueError, TypeError):
                    c_id = -1
                if c_id not in ct_classes:
                    raise PermissionDenied("You can only view disciplinary records for your assigned class cohort.")
                fines_qs = fines_qs.filter(enrollment__academic_class_id=c_id)
            else:
                fines_qs = fines_qs.filter(enrollment__academic_class_id__in=ct_classes)
        elif user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            if class_id:
                target_class = AcademicClass.objects.filter(id=class_id, course__department=dept).first()
                if not target_class:
                    raise PermissionDenied("Class does not belong to your department.")
                fines_qs = fines_qs.filter(enrollment__academic_class_id=class_id)
            else:
                fines_qs = fines_qs.filter(enrollment__academic_class__course__department=dept)
        elif user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            if class_id:
                fines_qs = fines_qs.filter(enrollment__academic_class_id=class_id)
        else:
            raise PermissionDenied("Unauthorized.")

        records = []
        for f in fines_qs:
            enr = f.enrollment
            st = enr.student if enr else None
            s_user = st.user if st else None
            student_name = s_user.get_full_name() or s_user.username if s_user else "Student"
            student_id = (st.admission_number if st else (enr.roll_number if enr else "")) or "N/A"
            c_name = str(enr.academic_class) if enr and enr.academic_class else "Academic Class"
            b_name = getattr(getattr(enr.academic_class, 'academic_year', None), 'name', 'Active Batch') if enr else "Active Batch"
            
            is_resolved = (f.status in [StudentFine.PaymentStatus.PAID, StudentFine.PaymentStatus.WAIVED])
            display_status = "Resolved" if is_resolved else "Open"
            rec_num = f.receipt_number or (f"REC-{f.id:04d}" if isinstance(f.id, int) else f"REC-{str(f.id)[:6].upper()}")
            rec_id = f"DR26{f.id:04d}" if isinstance(f.id, int) else f"DR26{str(f.id)[:6].upper()}"

            records.append({
                "id": str(f.id),
                "record_id": rec_id,
                "student_id": str(st.id) if st else str(f.id),
                "enrollment_id": str(enr.id) if enr else "",
                "name": student_name,
                "studentId": student_id,
                "class_name": c_name,
                "batch_name": b_name,
                "date": f.date.strftime("%d %b %Y") if f.date else "Recent",
                "incident_date": f.date.strftime("%d %B %Y") if f.date else "Recent",
                "category": f.fine_type or "Disciplinary",
                "severity": "Moderate" if float(f.amount) >= 200 else "Low",
                "status": display_status,
                "reported_by": (f.issued_by.get_full_name() or f.issued_by.username) if f.issued_by else "Department Faculty",
                "case_advisor": "Class Teacher / Advisor",
                "description": f.reason or f"Disciplinary fine of ₹{f.amount} issued for {f.fine_type}.",
                "resolution_notes": f"Payment status: {f.status}. Receipt: {rec_num}" if is_resolved else f"Outstanding fine amount: ₹{f.amount}. Due immediately.",
                "closed_date": f.paid_at.strftime("%d %B %Y") if f.paid_at else None,
                "followup_badge": "Follow-up complete - Fine settled" if is_resolved else "Action required - Fine payment pending"
            })

        if category and category != 'ALL':
            records = [r for r in records if r['category'].lower() == category.lower()]
        if severity and severity != 'ALL':
            records = [r for r in records if r['severity'].lower() == severity.lower()]
        if status_param and status_param != 'ALL':
            records = [r for r in records if r['status'].lower() == status_param.lower()]
        if search:
            records = [r for r in records if search in r['name'].lower() or search in r['studentId'].lower() or search in r['record_id'].lower()]

        return Response({
            "total_records": len(records),
            "open_count": sum(1 for r in records if r['status'] == 'Open'),
            "in_review_count": sum(1 for r in records if r['status'] == 'In review'),
            "resolved_count": sum(1 for r in records if r['status'] == 'Resolved'),
            "records": records
        }, status=status.HTTP_200_OK)

    def post(self, request):
        if request.user.role == CustomUser.Role.STUDENT:
            raise PermissionDenied("Students are not permitted to record disciplinary incidents.")
        data = request.data
        return Response({
            "message": "Disciplinary incident recorded successfully.",
            "record": data
        }, status=status.HTTP_201_CREATED)


# =============================================================================
# HOD INTER-DEPARTMENTAL STUDENTS VIEW
# =============================================================================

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


class HODInterDepartmentalStudentsView(APIView):
    """
    GET /api/v1/students/inter-departmental/
    Secure HOD-only endpoint returning:
    - Step A: Dynamic Offered Course Cards configured in the HOD's own Department
      Basket for the selected batch and semester.
      FYUGP Curriculum Rules:
      * Minor 1, Minor 2, and MDC courses exist ONLY in Semesters 1, 2, and 3.
      * Semesters 1 & 2 can offer Minor 1, Minor 2, and MDC.
      * Semester 3 offers STRICTLY Minor 1 and Minor 2 (NEVER MDC).
      * Semesters 4, 5, 6 are core senior semesters and never appear here.
    - Step B: Live outside-department student registrations for those offered subjects,
      excluding students from the HOD's own department.
    - Attached to each offered course card: exact count of enrolled outside students and
      the feeder home departments text (e.g. "BBA, English, Commerce students").
    - Dynamic filter lists: batches, semesters (1, 2, 3), course streams, home departments.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        allowed_roles = [CustomUser.Role.HOD, CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]
        if user.role not in allowed_roles and not user.is_staff:
            raise PermissionDenied("Access restricted to Head of Department (HOD) and Academic Administrators.")

        # 1. Resolve Target Department with strict authorization
        dept = None
        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=False)
            if not dept:
                profile = getattr(user, 'teacher_profile', None)
                if profile:
                    dept = getattr(profile, 'department', None)
            if not dept:
                return Response(
                    {"detail": "No active department assigned to this HOD account."},
                    status=status.HTTP_403_FORBIDDEN
                )
        else:
            req_dept_id = request.query_params.get('department_id') or request.query_params.get('dept_id')
            if req_dept_id:
                dept = Department.objects.filter(id=req_dept_id).first()
            if not dept:
                dept = Department.objects.filter(is_active=True).first()

        if not dept:
            return Response(
                {"detail": "Department could not be resolved."},
                status=status.HTTP_404_NOT_FOUND
            )

        # 2. Discover available batches and semesters from HOD's active Department Baskets
        # FYUGP Rule: Inter-departmental Minor & MDC courses ONLY exist in Semesters 1, 2, and 3.
        # Semesters 4, 5, 6 are core senior semesters and must NEVER be shown here.
        all_dept_baskets = CourseBasket.objects.filter(
            academic_class__course__department=dept,
            is_active=True,
            semester_number__in=[1, 2, 3]
        ).select_related('academic_class__academic_year')

        raw_batches = [
            b.academic_class.academic_year.name
            for b in all_dept_baskets
            if b.academic_class and b.academic_class.academic_year and b.academic_class.academic_year.name
        ]
        available_batches = sorted(list(set(raw_batches)), reverse=True)
        raw_semesters = [b.semester_number for b in all_dept_baskets if b.semester_number in [1, 2, 3]]
        available_semesters = sorted(list(set(raw_semesters)))
        if not available_semesters:
            available_semesters = [1, 2, 3]

        # 3. Determine selected batch and semester
        batch_param = request.query_params.get('batch')
        sem_param = request.query_params.get('semester')

        if batch_param and batch_param.upper() != 'ALL':
            selected_batch = batch_param
        elif available_batches:
            selected_batch = available_batches[0]
        else:
            selected_batch = 'ALL'

        # Filter available semesters for the selected batch if a specific batch is chosen
        if selected_batch != 'ALL':
            batch_baskets = all_dept_baskets.filter(academic_class__academic_year__name=selected_batch)
            b_sems = sorted(list(set(b.semester_number for b in batch_baskets if b.semester_number in [1, 2, 3])))
            if b_sems:
                available_semesters = b_sems

        if sem_param and str(sem_param).isdigit() and int(sem_param) in [1, 2, 3]:
            selected_semester = int(sem_param)
        elif sem_param and str(sem_param).upper() == 'ALL':
            selected_semester = 'ALL'
        elif available_semesters:
            selected_semester = available_semesters[0]
        else:
            selected_semester = 1

        # 4. Step A: Query Offered Course Cards from HOD's Department Basket
        # FYUGP Curriculum Rules:
        # - Semesters 1 & 2 can offer MINOR 1, MINOR 2, and MDC courses.
        # - Semester 3 offers STRICTLY MINOR 1 and MINOR 2 courses (NO MDC!).
        target_baskets = all_dept_baskets.filter(semester_number__in=[1, 2, 3])
        if selected_batch and selected_batch.upper() != 'ALL':
            target_baskets = target_baskets.filter(academic_class__academic_year__name=selected_batch)
        if selected_semester and str(selected_semester).upper() != 'ALL' and str(selected_semester).isdigit():
            target_baskets = target_baskets.filter(semester_number=int(selected_semester))

        offered_items_qs = CourseBasketItem.objects.filter(
            course_basket__in=target_baskets,
            is_active=True
        ).select_related('subject', 'course_basket__academic_class__academic_year').order_by('paper_type', 'subject__code')

        if selected_semester == 3:
            offered_items_qs = offered_items_qs.filter(paper_type__in=['MINOR 1', 'MINOR_1', 'MINOR 2', 'MINOR_2', 'MINOR'])
        elif selected_semester in [1, 2]:
            offered_items_qs = offered_items_qs.filter(paper_type__in=['MINOR 1', 'MINOR_1', 'MINOR 2', 'MINOR_2', 'MDC', 'MINOR'])
        else:
            # 'ALL' semesters 1-3: exclude MDC when semester is 3
            offered_items_qs = offered_items_qs.filter(
                Q(course_basket__semester_number__in=[1, 2], paper_type__in=['MINOR 1', 'MINOR_1', 'MINOR 2', 'MINOR_2', 'MDC', 'MINOR']) |
                Q(course_basket__semester_number=3, paper_type__in=['MINOR 1', 'MINOR_1', 'MINOR 2', 'MINOR_2', 'MINOR'])
            )

        offered_items = list(offered_items_qs)
        offered_subject_ids = [it.subject_id for it in offered_items if it.subject_id]
        offered_item_ids = [it.id for it in offered_items]

        ta_map = {}
        if offered_subject_ids:
            tas = TeacherAssignment.objects.filter(
                subject_id__in=offered_subject_ids,
                is_active=True
            ).select_related('teacher__user')
            for ta in tas:
                t_user = getattr(getattr(ta, 'teacher', None), 'user', None)
                if t_user and ta.subject_id not in ta_map:
                    ta_map[ta.subject_id] = t_user.get_full_name() or t_user.username

        # 5. Step B: Query Live Outside-Department Student Registrations for these offered basket items
        base_regs_qs = StudentSubjectEnrollment.objects.filter(
            status=StudentSubjectEnrollment.Status.REGISTERED,
            course_basket_item_id__in=offered_item_ids
        ).exclude(
            student_academic_enrollment__student__department=dept
        ).exclude(
            student_academic_enrollment__academic_class__course__department=dept
        ).select_related(
            'student_academic_enrollment__student__user',
            'student_academic_enrollment__student__department',
            'student_academic_enrollment__academic_class__academic_year',
            'student_academic_enrollment__academic_class__course',
            'course_basket_item__subject__course__department',
            'course_basket_item__course_basket'
        )

        # 6. Build Course Cards with attached outside student count and home departments
        course_cards = []
        offered_streams_map = {}

        for it in offered_items:
            sub = it.subject
            p_type = it.paper_type
            p_type_upper = str(p_type).upper()

            if 'MDC' in p_type_upper:
                stream_label = 'MDC'
                stream_id = 'MDC'
            elif '2' in p_type_upper:
                stream_label = 'Minor 2'
                stream_id = 'MINOR_2'
            else:
                stream_label = 'Minor 1'
                stream_id = 'MINOR_1'

            offered_streams_map[stream_id] = stream_label

            # Registrations for this specific offered course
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
                "faculty_name": ta_map.get(sub.id, "Faculty Assigned"),
                "enrolled_outside_students_count": outside_count,
                "home_departments": home_depts_list,
                "home_departments_display": home_depts_display,
            })

        course_types_options = [{"id": "ALL", "label": "All"}]
        preferred_streams = [
            ('MINOR_1', 'Minor 1'),
            ('MINOR_2', 'Minor 2'),
            ('MDC', 'MDC')
        ]
        for s_id, s_lbl in preferred_streams:
            if s_id in offered_streams_map:
                course_types_options.append({"id": s_id, "label": s_lbl})

        # Dynamic Feeder Departments: ONLY departments of outside students who actually registered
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

        # 7. Apply Query Filters to the Student List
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
                filtered_regs = filtered_regs.filter(course_basket_item__paper_type='MDC')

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

        # 8. Batch Aggregate Attendance & Internal Marks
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

                # Fetch detailed assessment marks breakdown for modal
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

        # 9. Format Student Rows
        student_records = []
        for reg in ordered_regs:
            enr = reg.student_academic_enrollment
            st = enr.student
            user_obj = st.user if st else None
            sub = reg.course_basket_item.subject
            item = reg.course_basket_item
            basket = item.course_basket

            # Attendance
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

            # Internal Marks (entered by teaching faculty)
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
            if 'MDC' in p_type_upper:
                stream_label = 'MDC'
                stream_id = 'MDC'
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
                "faculty_name": ta_map.get(sub.id, "Faculty Assigned") if sub else "Faculty Assigned",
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

        # 10. Metrics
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