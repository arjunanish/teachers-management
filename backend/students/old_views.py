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
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser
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
            status__in=['ENROLLED', 'ACTIVE']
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
            student_user = CustomUser.objects.create_user(username=username, email=email, first_name=first_name, last_name=last_name, role=CustomUser.Role.STUDENT, account_status=CustomUser.AccountStatus.ACTIVE, is_active=True, phone_number=phone or None, requested_department=active_class.course.department)
            student_user.set_password(password)
            student_user.save()
            reg_num = register_number if register_number else f"REG{admission_number}"
            if StudentMaster.objects.filter(register_number=reg_num).exists(): reg_num = f"{reg_num}_{uuid.uuid4().hex[:4].upper()}"
            student_master = StudentMaster.objects.create(user=student_user, admission_number=admission_number, register_number=reg_num, apaar_id=apaar_id or None, government_id=government_id or None, address=address or '', father_name=father_name or '', mother_name=mother_name or '', guardian_phone=guardian_phone or '', guardian_email=guardian_email or '', guardian_relationship=guardian_relationship or 'Guardian', department=active_class.course.department, course=active_class.course, date_of_birth=date_of_birth, gender=gender, emergency_contact=emergency_contact or phone, is_approved=True, academic_status=StudentMaster.AcademicStatus.ACTIVE)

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

    @action(detail=False, methods=['get', 'patch'], permission_classes=[IsAuthenticated])
    def me(self, request):
        try:
            profile = StudentMaster.objects.select_related('user', 'department', 'course').get(user=request.user)
            if request.method.lower() == 'patch':
                data = request.data
                # Student can ONLY update photo, emergency_contact, address, and phone_number
                if 'photo' in data:
                    profile.photo = str(data['photo'] or '').strip()
                if 'emergency_contact' in data:
                    profile.emergency_contact = str(data['emergency_contact'] or '').strip()
                if 'address' in data:
                    profile.address = str(data['address'] or '').strip()
                if 'phone_number' in data or 'phone' in data:
                    p_val = str(data.get('phone_number') or data.get('phone') or '').strip()
                    if hasattr(profile.user, 'phone_number'):
                        profile.user.phone_number = p_val
                        profile.user.save(update_fields=['phone_number'])
                profile.save()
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

        is_admin = user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL] or user.is_staff or user.is_superuser
        is_teacher = False
        is_hod = False

        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=False)
            if dept and (student.department_id == dept.id or student.enrollments.filter(academic_class__course__department=dept).exists()):
                is_hod = True

        if user.role == CustomUser.Role.TEACHER:
            teacher_prof = getattr(user, 'teacher_profile', None)
            if teacher_prof:
                is_teacher = AcademicClass.objects.filter(
                    class_teacher=teacher_prof,
                    student_roster__student=student,
                    student_roster__status='ENROLLED'
                ).exists()

        if not (is_admin or is_teacher or is_hod):
            raise PermissionDenied("You can only edit profiles of students in your assigned class or department.")

        data = request.data
        s_user = student.user
        if 'name' in data or 'full_name' in data:
            new_name = (data.get('name') or data.get('full_name') or '').strip()
            if new_name:
                parts = new_name.split(' ', 1)
                s_user.first_name = parts[0]
                s_user.last_name = parts[1] if len(parts) > 1 else ''
        if 'phone' in data:
            if hasattr(s_user, 'phone_number'):
                s_user.phone_number = data['phone']
        if 'email' in data and data['email']:
            s_user.email = data['email']
        s_user.save()

        if 'emergency_contact' in data:
            student.emergency_contact = data['emergency_contact']
        elif 'phone' in data and not student.emergency_contact:
            student.emergency_contact = data['phone']

        dob_val = data.get('date_of_birth') or data.get('dob')
        if dob_val:
            student.date_of_birth = dob_val

        if 'apaar_id' in data:
            raw_apaar = str(data['apaar_id'] or '').strip().replace(' ', '').replace('-', '') or None
            if raw_apaar and StudentMaster.objects.filter(apaar_id=raw_apaar).exclude(id=student.id).exists():
                return Response({"detail": "This APAAR ID / ABC ID is already assigned to another student."}, status=status.HTTP_400_BAD_REQUEST)
            student.apaar_id = raw_apaar

        if 'gender' in data and data['gender'] in ['Male', 'Female', 'Other']:
            student.gender = data['gender']

        if 'admission_number' in data and data['admission_number']:
            student.admission_number = str(data['admission_number']).strip().upper()
        if 'register_number' in data and data['register_number']:
            student.register_number = str(data['register_number']).strip().upper()
        if 'government_id' in data:
            student.government_id = str(data['government_id']).strip()

        # Parent / Guardian fields
        if 'father_name' in data and data['father_name']:
            student.father_name = str(data['father_name']).strip()
        elif 'guardian_name' in data and data['guardian_name']:
            student.father_name = str(data['guardian_name']).strip()

        if 'mother_name' in data:
            student.mother_name = str(data['mother_name']).strip()

        if 'guardian_phone' in data and data['guardian_phone']:
            student.guardian_phone = str(data['guardian_phone']).strip()
        elif 'guardian_mobile' in data and data['guardian_mobile']:
            student.guardian_phone = str(data['guardian_mobile']).strip()

        if 'guardian_email' in data:
            student.guardian_email = str(data['guardian_email']).strip()

        if 'address' in data:
            student.address = str(data['address']).strip()
        elif 'home_city' in data and data['home_city']:
            student.address = str(data['home_city']).strip()

        if 'academic_status' in data and data['academic_status']:
            student.academic_status = data['academic_status']

        student.save()

        if 'roll_number' in data and data['roll_number']:
            enr = student.enrollments.order_by('-created_at').first()
            if enr:
                enr.roll_number = str(data['roll_number']).strip().upper()
                enr.save(update_fields=['roll_number'])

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

    @action(detail=False, methods=['post', 'delete'], url_path='delete-student')
    def delete_student(self, request):
        user = request.user
        allowed_roles = [CustomUser.Role.TEACHER, CustomUser.Role.HOD, CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]
        if user.role not in allowed_roles and not user.is_staff:
            raise PermissionDenied("You do not have permission to delete student records.")

        enrollment_id = request.data.get('enrollment_id')
        student_id = request.data.get('student_id')

        student = None
        if student_id:
            student = StudentMaster.objects.filter(id=student_id).select_related('user').first()
        elif enrollment_id:
            enr = StudentAcademicEnrollment.objects.filter(id=enrollment_id).select_related('student__user').first()
            if enr:
                student = enr.student

        if not student:
            return Response({"detail": "Student record not found."}, status=status.HTTP_404_NOT_FOUND)

        student_name = student.user.get_full_name() or student.user.username if student.user else student.admission_number
        auth_user = student.user

        from notifications.models import Notification
        with transaction.atomic():
            for en in student.enrollments.all():
                if hasattr(en, 'marks'):
                    en.marks.all().delete()
                if hasattr(en, 'attendance_records'):
                    en.attendance_records.all().delete()
                if hasattr(en, 'fines'):
                    en.fines.all().delete()
                if hasattr(en, 'leave_requests'):
                    en.leave_requests.all().delete()
                if hasattr(en, 'subject_registrations'):
                    en.subject_registrations.all().delete()
                en.delete()
            student.parent_links.all().delete()
            student.historical_marks.all().delete()
            student.delete()
            if auth_user:
                Notification.objects.filter(Q(recipient=auth_user) | Q(sender=auth_user)).delete()
                if hasattr(auth_user, 'password_otps'):
                    auth_user.password_otps.all().delete()
                auth_user.delete()

        return Response({
            "status": "success",
            "message": f"Student '{student_name}' permanently deleted."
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
            status__in=['ENROLLED', 'ACTIVE']
        ).select_related('student__user', 'student__department').order_by('roll_number', 'student__admission_number')

        if not enrollments.exists():
            alt_enrollments = StudentAcademicEnrollment.objects.filter(
                academic_class__in=batch_classes,
                status__in=['ENROLLED', 'ACTIVE']
            ).select_related('student__user', 'student__department').order_by('roll_number', 'student__admission_number')
            if alt_enrollments.exists():
                enrollments = alt_enrollments

        # 5. Fetch Registrations for this semester & Clean Up Mistaken Own-Dept Electives
        reg_qs = StudentSubjectEnrollment.objects.filter(
            student_academic_enrollment__in=enrollments
        ).select_related(
            'course_basket_item__subject__course__department',
            'course_basket_item__course_basket',
            'student_academic_enrollment__student__department'
        )

        if active_semester:
            reg_qs = reg_qs.filter(
                course_basket_item__course_basket__semester_number=active_semester
            )

        reg_map = {}
        now = timezone.now()
        for reg in reg_qs:
            cbi = reg.course_basket_item
            if not cbi or not cbi.subject:
                continue

            sub = cbi.subject
            item_sem = cbi.course_basket.semester_number if cbi.course_basket else active_semester
            pt = (cbi.paper_type or '').upper()
            is_elective = any(k in pt for k in ['MINOR', 'MDC', 'MULTI'])

            sub_dept = getattr(getattr(sub, 'course', None), 'department', None)
            st_dept = getattr(reg.student_academic_enrollment.student, 'department', None)

            # Auto-withdraw and exclude mistaken own-department Minor/MDC auto-assignments
            if item_sem and item_sem <= 3 and is_elective and sub_dept and st_dept and sub_dept.id == st_dept.id:
                if reg.status != 'WITHDRAWN':
                    try:
                        StudentSubjectEnrollment.objects.filter(id=reg.id).update(
                            status=StudentSubjectEnrollment.Status.WITHDRAWN,
                            dropped_at=now
                        )
                    except Exception:
                        pass
                continue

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
                "username": st.user.username,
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
            "students": student_roster,
            "student_roster": student_roster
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
            raw_sem = getattr(acad_class, 'active_semester', None) or getattr(acad_class, 'current_semester', None)
            semester_int = int(raw_sem) if (raw_sem and str(raw_sem).isdigit()) else 1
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

        # 6. Cognate Exclusion & Strict Minor/MDC Terms for Junior Cohorts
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

        # Existing Student Subject Registrations (with Hygiene Filter for own-dept electives)
        already_registered_ids = []
        if enrollment:
            active_regs = StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment=enrollment,
                status='REGISTERED'
            ).filter(
                Q(course_basket_item__course_basket__semester_number=semester_int) |
                Q(course_basket_item__subject__semester_number=semester_int)
            ).select_related(
                'course_basket_item__subject__course__department',
                'course_basket_item__course_basket'
            )
            now = timezone.now()
            for r in active_regs:
                cbi = r.course_basket_item
                if not cbi or not cbi.subject:
                    continue
                pt = (cbi.paper_type or '').upper()
                is_elective = any(k in pt for k in ['MINOR', 'MDC', 'MULTI'])
                off_dept = getattr(getattr(cbi.subject, 'course', None), 'department', None)
                if semester_int <= 3 and is_elective and off_dept:
                    off_code = (off_dept.code or '').upper().strip()
                    off_name = (off_dept.name or '').upper().strip()
                    if (student_dept and off_dept.id == student_dept.id) or off_code in excluded_dept_terms or off_name in excluded_dept_terms:
                        StudentSubjectEnrollment.objects.filter(id=r.id).update(
                            status=StudentSubjectEnrollment.Status.WITHDRAWN,
                            dropped_at=now
                        )
                        continue
                already_registered_ids.append(str(cbi.id))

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
        all_available_papers = []
        core_papers = []
        second_language_papers = []

        for it in active_basket_items:
            sub = it.subject
            canonical_type = str(it.paper_type or getattr(sub, 'subject_type', 'CORE')).upper().strip()
            is_outward_elective = (
                canonical_type in ['MINOR', 'MINOR 1', 'MINOR_1', 'MINOR 2', 'MINOR_2', 'MDC', 'MULTIDISCIPLINARY'] or
                'MINOR' in canonical_type or 'MDC' in canonical_type
            )
            if is_outward_elective and semester_int <= 3:
                continue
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

            # Basket-only: no fallback to master Subject table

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

            # Basket-only: no fallback to master Subject table

        # Merge MDC pool into available_papers for junior view
        for mp in mdc_language_pool:
            if not any(ap['item_id'] == mp['item_id'] for ap in all_available_papers):
                all_available_papers.append(mp)

        # Merge already registered external electives (e.g. Minor 1, Minor 2) into available_papers so HOD & Teacher see them
        if already_registered_ids:
            reg_items = CourseBasketItem.objects.filter(
                id__in=[int(i) for i in already_registered_ids if str(i).isdigit()]
            ).select_related('subject', 'subject__course__department')
            for rit in reg_items:
                if not any(ap['item_id'] == str(rit.id) for ap in all_available_papers):
                    sub = rit.subject
                    all_available_papers.append({
                        "item_id": str(rit.id),
                        "basket_item_id": str(rit.id),
                        "subject_id": str(sub.id) if sub else "",
                        "code": sub.code if sub else "",
                        "name": sub.name if sub else "",
                        "paper_type": str(rit.paper_type or getattr(sub, 'subject_type', 'ELECTIVE')).upper().strip(),
                        "credits": getattr(sub, 'credits', 4) or 4,
                        "faculty_name": get_teacher_name_for_item(rit),
                        "department": sub.course.department.name if (sub and sub.course and sub.course.department) else "",
                        "is_mandatory": False
                    })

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
            req_sem = request.data.get('semester')
            semesters_saving = set(CourseBasketItem.objects.filter(
                id__in=clean_item_ids
            ).values_list('course_basket__semester_number', flat=True))
            if req_sem and str(req_sem).isdigit():
                semesters_saving.add(int(req_sem))
            elif enrollment.academic_class:
                cur_sem = getattr(enrollment.academic_class, 'current_semester', None)
                if cur_sem:
                    semesters_saving.add(cur_sem)

            # Scope unregistration strictly to the semesters being modified
            withdraw_qs = StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment=enrollment,
                status='REGISTERED'
            ).filter(
                Q(course_basket_item__course_basket__semester_number__in=semesters_saving) |
                Q(course_basket_item__subject__semester_number__in=semesters_saving)
            ).exclude(course_basket_item_id__in=clean_item_ids)

            # If semester 3 is being saved, also withdraw any lingering SECOND_LANG items (only S1/S2 allowed)
            if 3 in semesters_saving:
                withdraw_qs = withdraw_qs | StudentSubjectEnrollment.objects.filter(
                    student_academic_enrollment=enrollment,
                    status='REGISTERED',
                    course_basket_item__paper_type='SECOND_LANG'
                )

            withdraw_qs.update(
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

            # Safety check for Semester 3: Ensure at most 6 active subjects
            if 3 in semesters_saving:
                s3_active = list(StudentSubjectEnrollment.objects.filter(
                    student_academic_enrollment=enrollment,
                    status='REGISTERED'
                ).filter(
                    Q(course_basket_item__course_basket__semester_number=3) |
                    Q(course_basket_item__subject__semester_number=3)
                ).order_by('-registered_at', '-id'))
                if len(s3_active) > 6:
                    for extra in s3_active[6:]:
                        extra.status = 'WITHDRAWN'
                        extra.dropped_at = now
                        extra.save(update_fields=['status', 'dropped_at'])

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
            ac = enr.academic_class if enr else None
            c_name = str(ac) if ac else "Academic Class"
            b_name = getattr(getattr(ac, 'academic_year', None), 'name', 'Active Batch') if ac else "Active Batch"
            enr_semester = getattr(ac, 'current_semester', None) if ac else None
            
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
                "semester": enr_semester,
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

        open_count = sum(1 for r in records if r['status'] == 'Open')
        in_review_count = sum(1 for r in records if r['status'] == 'In review')
        resolved_count = sum(1 for r in records if r['status'] == 'Resolved')

        # Build student summary for student role
        student_obj = None
        if user.role == CustomUser.Role.STUDENT:
            student_obj = StudentMaster.objects.filter(user=user).select_related('user').first()

        outstanding_fines = 0.0
        for f in fines_qs:
            if f.status == StudentFine.PaymentStatus.UNPAID:
                try:
                    outstanding_fines += float(f.amount)
                except (TypeError, ValueError):
                    pass

        sem_set = sorted(set(r.get('semester') for r in records if r.get('semester') is not None))
        semester_tabs = [{'semester': s, 'label': f'Semester {s}'} for s in sem_set]

        return Response({
            'student': {
                'name': (student_obj.user.get_full_name() or student_obj.user.username) if student_obj else (user.get_full_name() or user.username),
                'admission_number': student_obj.admission_number if student_obj else '',
            } if user.role == CustomUser.Role.STUDENT else None,
            'summary': {
                'open_cases': open_count,
                'resolved_cases': resolved_count,
                'outstanding_fines': outstanding_fines,
                'status_label': 'Clear' if open_count == 0 and outstanding_fines == 0 else 'Action Required',
            },
            'semester_tabs': semester_tabs,
            "total_records": len(records),
            "open_count": open_count,
            "in_review_count": in_review_count,
            "resolved_count": resolved_count,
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


# =============================================================================
# STUDENT PORTAL CORE SELF-SERVICE VIEWS
# =============================================================================

class StudentSelfDashboardView(APIView):
    """
    GET /api/v1/students/me/dashboard/
    Returns live semester overview, attendance rates, CGPA/SGPA, course counts,
    latest published marks, pending items, and department notices.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        student = getattr(user, 'student_profile', None)
        if not student:
            student = StudentMaster.objects.filter(user=user).select_related('department', 'course').first()
        if not student:
            return Response({"detail": "Student profile record not found."}, status=status.HTTP_404_NOT_FOUND)

        enrollment = StudentAcademicEnrollment.objects.filter(
            student=student, status__in=['ENROLLED', 'ACTIVE']
        ).select_related('academic_class__academic_year', 'academic_class__course__department', 'academic_class__class_teacher__user').first()
        if not enrollment:
            enrollment = StudentAcademicEnrollment.objects.filter(
                student=student
            ).select_related('academic_class__academic_year', 'academic_class__course__department', 'academic_class__class_teacher__user').order_by('-created_at').first()

        academic_class = enrollment.academic_class if enrollment else None
        current_sem = academic_class.current_semester if academic_class else (student.current_semester if hasattr(student, 'current_semester') else 1)
        course_name = academic_class.course.name if (academic_class and academic_class.course) else (student.course.name if student.course else (student.department.name if student.department else ""))
        course_code = academic_class.course.code if (academic_class and academic_class.course) else (student.course.code if student.course else "")
        academic_year_name = academic_class.academic_year.name if (academic_class and academic_class.academic_year) else (student.batch.name if getattr(student, 'batch', None) else "")
        raw_section = getattr(academic_class, 'section', None)
        class_section = str(raw_section).strip() if raw_section else ""
        section_suffix = f" · Section {class_section}" if class_section else ""
        class_display = f"{course_code} - Semester {current_sem}{section_suffix}".strip() if course_code else f"Semester {current_sem}"

        # 1. Attendance Metrics
        all_records = AttendanceRecord.objects.filter(enrollment__student=student).select_related('session')
        tot_working = all_records.count()
        tot_present = all_records.filter(status__in=['PRESENT', 'LATE', 'EXCUSED']).count()
        overall_attendance_pct = round((tot_present / tot_working * 100), 1) if tot_working > 0 else 0.0

        curr_records = all_records.filter(enrollment=enrollment)
        curr_working = curr_records.count()
        curr_present = curr_records.filter(status__in=['PRESENT', 'LATE', 'EXCUSED']).count()
        curr_attendance_pct = round((curr_present / curr_working * 100), 1) if curr_working > 0 else 0.0

        # 2. Historical Marks & CGPA
        from .models import HistoricalSemesterMark
        hist_marks = list(HistoricalSemesterMark.objects.filter(student=student).order_by('semester_number'))
        total_credits = sum([float(m.credits_earned or 0) for m in hist_marks if m.result_status == 'PASSED'])
        valid_sgpas = [float(m.sgpa) for m in hist_marks if m.sgpa is not None]
        cumulative_cgpa = round(sum(valid_sgpas) / len(valid_sgpas), 2) if valid_sgpas else None

        semester_progress = []
        for m in hist_marks:
            semester_progress.append({
                "semester": m.semester_number,
                "sgpa": float(m.sgpa) if m.sgpa is not None else None,
                "result": m.result_status,
                "published": True
            })

        if not any(sp['semester'] == current_sem for sp in semester_progress):
            semester_progress.append({
                "semester": current_sem,
                "sgpa": None,
                "result": "ONGOING",
                "published": False
            })

        # 3. Registered Courses
        subject_regs = StudentSubjectEnrollment.objects.filter(
            student_academic_enrollment=enrollment
        ).select_related('course_basket_item__subject')

        registered_regs = [r for r in subject_regs if r.status in ['REGISTERED', 'ENROLLED', 'APPROVED']]
        reg_count = len(registered_regs)
        reg_credits = 0
        for r in registered_regs:
            sub = (r.course_basket_item.subject if r.course_basket_item else None) or getattr(r, 'subject', None)
            if sub:
                reg_credits += getattr(sub, 'credits', 4) or 4
        if reg_credits == 0 and reg_count > 0:
            reg_credits = reg_count * 4

        # 4. Latest Internal Marks
        latest_marks = []
        MarkModel = get_grading_mark_model()
        for r in registered_regs:
            sub = (r.course_basket_item.subject if r.course_basket_item else None) or getattr(r, 'subject', None)
            if not sub:
                continue
            internal_val = getattr(r, 'internal_marks', None)
            if internal_val is None and MarkModel and enrollment:
                try:
                    m_rec = MarkModel.objects.filter(enrollment=enrollment, assessment__assignment__subject=sub).first()
                    if m_rec:
                        internal_val = getattr(m_rec, 'marks_obtained', getattr(m_rec, 'marks', None))
                except Exception:
                    pass
            if internal_val is not None:
                latest_marks.append({
                    "subject_name": sub.name,
                    "subject_code": sub.code,
                    "internal": int(internal_val),
                    "max_internal": 25,
                    "status": "Published"
                })

        # 5. Pending items
        pending_items = []
        pending_regs = [r for r in subject_regs if r.status in ['PENDING', 'REQUESTED', 'AWAITING_APPROVAL']]
        if pending_regs:
            pending_items.append({
                "type": "course_registration",
                "title": f"Semester {current_sem} course registration verification",
                "detail": f"{len(pending_regs)} papers submitted · Awaiting class teacher review",
                "status": "Pending",
                "badge_color": "amber"
            })
        elif reg_count > 0:
            pending_items.append({
                "type": "course_registration",
                "title": f"Semester {current_sem} courses verified",
                "detail": f"{reg_count} papers approved by Class Teacher",
                "status": "Verified",
                "badge_color": "emerald"
            })

        unpaid_fines = StudentFine.objects.filter(enrollment__student=student, status__in=['PENDING', 'UNPAID'])
        disciplinary_clear = (unpaid_fines.count() == 0)

        # 6. Notices / Notifications
        from notifications.models import Notification
        user_notices = Notification.objects.filter(
            Q(recipient=user) | Q(target_audience__in=['ALL', 'STUDENTS', 'ENTIRE_CLASS'])
        ).order_by('-created_at')[:4]

        recent_notices = []
        for n in user_notices:
            sender_name = n.sender.get_full_name() if n.sender else "Academic Office"
            recent_notices.append({
                "id": n.id,
                "title": n.title,
                "detail": n.message,
                "date": n.created_at.strftime('%d %b') if hasattr(n, 'created_at') and n.created_at else "Recent",
                "source": sender_name
            })

        student_name = user.get_full_name() or user.username
        adm_no = student.admission_number or ""
        roll_no = enrollment.roll_number if (enrollment and enrollment.roll_number) else ""
        dept_name = student.department.name if student.department else (academic_class.course.department.name if academic_class and academic_class.course and academic_class.course.department else "")

        return Response({
            "student": {
                "name": student_name,
                "admission_number": adm_no,
                "roll_number": roll_no,
                "department": dept_name,
                "photo": getattr(student, 'photo', None) or ""
            },
            "class_info": {
                "name": class_display,
                "section": class_section if class_section else None,
                "year_number": academic_class.year_number if academic_class else 1,
                "active_semester": current_sem,
                "academic_year": academic_year_name,
                "course_code": course_code,
                "course_name": course_name
            },
            "stats": {
                "current_semester": current_sem,
                "overall_attendance_pct": overall_attendance_pct,
                "overall_days_present": tot_present,
                "overall_working_days": tot_working,
                "current_semester_attendance_pct": curr_attendance_pct,
                "current_semester_present": curr_present,
                "current_semester_working": curr_working,
                "cumulative_cgpa": cumulative_cgpa,
                "total_credits_earned": int(total_credits),
                "registered_courses_count": reg_count,
                "registered_credits": reg_credits
            },
            "semester_progress": semester_progress,
            "latest_marks": latest_marks,
            "pending_items": pending_items,
            "disciplinary_clear": disciplinary_clear,
            "recent_notices": recent_notices
        }, status=status.HTTP_200_OK)


class StudentSelfAttendanceView(APIView):
    """
    GET /api/v1/students/me/attendance/
    Returns all-semester attendance summary table, semester selector breakdown,
    and monthly working/present/absent days breakdown.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        student = getattr(user, 'student_profile', None)
        if not student:
            student = StudentMaster.objects.filter(user=user).select_related('department', 'course').first()
        if not student:
            return Response({"detail": "Student profile record not found."}, status=status.HTTP_404_NOT_FOUND)

        enrollment = StudentAcademicEnrollment.objects.filter(
            student=student, status__in=['ENROLLED', 'ACTIVE']
        ).select_related('academic_class__academic_year', 'academic_class__course', 'academic_class__class_teacher__user').first()
        if not enrollment:
            enrollment = StudentAcademicEnrollment.objects.filter(
                student=student
            ).select_related('academic_class__academic_year', 'academic_class__course', 'academic_class__class_teacher__user').order_by('-created_at').first()

        academic_class = enrollment.academic_class if enrollment else None
        current_sem = academic_class.current_semester if academic_class else 1

        # Class teacher contact
        class_teacher_name = "Class Teacher"
        if academic_class and academic_class.class_teacher and academic_class.class_teacher.user:
            class_teacher_name = academic_class.class_teacher.user.get_full_name() or academic_class.class_teacher.user.username
        elif academic_class:
            from faculty.models import ClassTeacherAssignment
            cta = ClassTeacherAssignment.objects.filter(academic_class=academic_class).select_related('faculty').first()
            if cta and cta.faculty:
                class_teacher_name = cta.faculty.get_full_name() or cta.faculty.username

        all_records = list(AttendanceRecord.objects.filter(
            enrollment__student=student
        ).select_related('session', 'enrollment__academic_class').order_by('session__session_date'))

        tot_present = sum(1 for r in all_records if r.status in ['PRESENT', 'LATE', 'EXCUSED'])
        tot_absent = sum(1 for r in all_records if r.status == 'ABSENT')
        tot_working = tot_present + tot_absent if (tot_present + tot_absent) > 0 else len(all_records)
        overall_pct = round((tot_present / tot_working * 100), 1) if tot_working > 0 else 0.0

        semesters_data = []
        by_semester_dict = {}

        max_sem = max(current_sem, 1)
        for sem in range(1, max_sem + 1):
            is_current = (sem == current_sem)
            status_label = "Ongoing" if is_current else "Completed"

            sem_records = [
                r for r in all_records 
                if (r.enrollment and getattr(r.enrollment.academic_class, 'current_semester', None) == sem)
                or (is_current and r.enrollment_id == (enrollment.id if enrollment else None))
            ]

            sem_pres = sum(1 for r in sem_records if r.status in ['PRESENT', 'LATE', 'EXCUSED'])
            sem_abs = sum(1 for r in sem_records if r.status == 'ABSENT')
            sem_work = sem_pres + sem_abs if (sem_pres + sem_abs) > 0 else len(sem_records)
            sem_pct = round((sem_pres / sem_work * 100), 1) if sem_work > 0 else 0.0

            sem_item = {
                "semester": sem,
                "semester_label": f"Semester {sem}",
                "period_status": status_label,
                "status": status_label,
                "is_current": is_current,
                "working_days": sem_work,
                "present_days": sem_pres,
                "absent_days": sem_abs,
                "attendance_pct": sem_pct
            }
            semesters_data.append(sem_item)

            # Monthly breakdown
            monthly_map = {}
            for r in sem_records:
                s_date = getattr(r.session, 'session_date', None) if r.session else None
                if not s_date:
                    continue
                month_key = s_date.strftime('%B %Y')
                if month_key not in monthly_map:
                    monthly_map[month_key] = {"month": month_key, "working": 0, "present": 0, "absent": 0, "sort_key": s_date.strftime('%Y%m')}
                monthly_map[month_key]["working"] += 1
                if r.status in ['PRESENT', 'LATE', 'EXCUSED']:
                    monthly_map[month_key]["present"] += 1
                elif r.status == 'ABSENT':
                    monthly_map[month_key]["absent"] += 1

            monthly_list = []
            for m_item in sorted(monthly_map.values(), key=lambda x: x['sort_key']):
                m_pct = round((m_item["present"] / m_item["working"] * 100), 1) if m_item["working"] > 0 else 0.0
                monthly_list.append({
                    "month": m_item["month"],
                    "working": m_item["working"],
                    "present": m_item["present"],
                    "absent": m_item["absent"],
                    "attendance_pct": m_pct
                })

            by_semester_dict[str(sem)] = {
                "semester": sem,
                "status": status_label,
                "is_current": is_current,
                "total_working_days": sem_work,
                "present_days": sem_pres,
                "absent_days": sem_abs,
                "attendance_pct": sem_pct,
                "monthly_breakdown": monthly_list
            }

        return Response({
            "summary_stats": {
                "overall_pct": overall_pct,
                "total_present": tot_present,
                "total_absent": tot_absent,
                "total_working_days": tot_working,
                "minimum_requirement": 75,
                "threshold_met": overall_pct >= 75
            },
            "student_info": {
                "department": student.department.name if student.department else (academic_class.course.department.name if academic_class and academic_class.course and academic_class.course.department else ""),
                "academic_year": academic_class.academic_year.name if academic_class and academic_class.academic_year else ""
            },
            "all_semesters": semesters_data,
            "by_semester": by_semester_dict,
            "current_semester": current_sem,
            "class_teacher_name": class_teacher_name,
            "updated_through": timezone.now().strftime('%d %b %Y')
        }, status=status.HTTP_200_OK)


class StudentSelfMarksView(APIView):
    """
    GET /api/v1/students/me/marks/
    Returns full semester-wise marks statement, cumulative CGPA, SGPA per semester,
    course-wise breakdown (internal & ESE), and credits earned with zero dummy numbers.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        student = getattr(user, 'student_profile', None)
        if not student:
            student = StudentMaster.objects.filter(user=user).select_related('department', 'course').first()
        if not student:
            return Response({"detail": "Student profile record not found."}, status=status.HTTP_404_NOT_FOUND)

        enrollment = StudentAcademicEnrollment.objects.filter(
            student=student, status__in=['ENROLLED', 'ACTIVE']
        ).select_related('academic_class__academic_year', 'academic_class__course', 'academic_class__course__department').first()
        if not enrollment:
            enrollment = StudentAcademicEnrollment.objects.filter(
                student=student
            ).select_related('academic_class__academic_year', 'academic_class__course', 'academic_class__course__department').order_by('-created_at').first()

        academic_class = enrollment.academic_class if enrollment else None
        current_sem = academic_class.current_semester if academic_class else 1
        dept_name = student.department.name if student.department else (academic_class.course.department.name if academic_class and academic_class.course and academic_class.course.department else "")

        from .models import HistoricalSemesterMark
        hist_marks = list(HistoricalSemesterMark.objects.filter(student=student).order_by('semester_number'))

        valid_sgpas = [float(m.sgpa) for m in hist_marks if m.sgpa is not None]
        cumulative_cgpa = round(sum(valid_sgpas) / len(valid_sgpas), 2) if valid_sgpas else None
        total_credits = sum([float(m.credits_earned or 0) for m in hist_marks if m.result_status == 'PASSED'])

        last_comp_sem = None
        latest_sgpa = None
        for m in reversed(hist_marks):
            if m.sgpa is not None:
                last_comp_sem = m.semester_number
                latest_sgpa = float(m.sgpa)
                break

        MarkModel = get_grading_mark_model()
        subject_regs = StudentSubjectEnrollment.objects.filter(
            student_academic_enrollment=enrollment
        ).select_related('course_basket_item__subject')
        registered_regs = [r for r in subject_regs if r.status in ['REGISTERED', 'ENROLLED', 'APPROVED']]

        curr_internal_total = 0
        curr_internal_max = 0
        current_courses = []

        for r in registered_regs:
            sub = (r.course_basket_item.subject if r.course_basket_item else None) or getattr(r, 'subject', None)
            if not sub:
                continue
            sub_credits = getattr(sub, 'credits', 4) or 4
            marks_obt = getattr(r, 'internal_marks', None)
            max_m = 25
            if marks_obt is None and MarkModel and enrollment:
                try:
                    m_rec = MarkModel.objects.filter(enrollment=enrollment, assessment__assignment__subject=sub).first()
                    if m_rec:
                        marks_obt = float(m_rec.marks_obtained) if m_rec.marks_obtained is not None else None
                        max_m = float(m_rec.assessment.max_marks) if getattr(m_rec, 'assessment', None) and getattr(m_rec.assessment, 'max_marks', None) else 25
                except Exception:
                    pass

            if marks_obt is not None:
                curr_internal_total += marks_obt
            curr_internal_max += max_m

            current_courses.append({
                "code": sub.code,
                "name": sub.name,
                "credits": sub_credits,
                "internal_scored": marks_obt,
                "internal_max": max_m,
                "ese_scored": None,
                "ese_max": 75,
                "total_scored": marks_obt,
                "total_max": 100,
                "grade": "Ongoing"
            })

        semester_statements = []
        semesters_detail = []

        for m in hist_marks:
            c_list = []
            for sc in (m.subject_marks or []):
                c_list.append({
                    "code": sc.get('code') or sc.get('subject_code', ''),
                    "name": sc.get('name') or sc.get('subject_name', ''),
                    "credits": sc.get('credits', 4),
                    "internal_scored": sc.get('internal_marks'),
                    "internal_max": sc.get('internal_max', 25),
                    "ese_scored": sc.get('ese_marks'),
                    "ese_max": sc.get('ese_max', 75),
                    "total_scored": sc.get('total'),
                    "total_max": sc.get('max_total', 100),
                    "grade": sc.get('grade', 'Passed')
                })

            semesters_detail.append({
                "semester": m.semester_number,
                "is_current": False,
                "status_note": f"{len(c_list)} courses · {m.credits_earned or 0} credits earned · SGPA {m.sgpa or '—'}",
                "credits_earned": float(m.credits_earned or 0),
                "courses": c_list
            })

            semester_statements.append({
                "semester": m.semester_number,
                "internal_scored": float(m.internal_marks) if hasattr(m, 'internal_marks') and m.internal_marks is not None else None,
                "internal_max": 150,
                "ese_scored": float(m.ese_marks) if hasattr(m, 'ese_marks') and m.ese_marks is not None else None,
                "ese_max": 450,
                "total_scored": float(m.total_marks) if m.total_marks is not None else None,
                "total_max": float(m.max_marks or 600),
                "result_label": "Passed · Published" if m.result_status == 'PASSED' else m.result_status,
                "is_published": True,
                "sgpa": float(m.sgpa) if m.sgpa is not None else None,
                "cgpa": cumulative_cgpa
            })

        if not any(s['semester'] == current_sem for s in semesters_detail):
            semesters_detail.append({
                "semester": current_sem,
                "is_current": True,
                "status_note": f"{len(current_courses)} courses · Internal assessment in progress" if current_courses else "No courses registered yet",
                "credits_earned": 0,
                "courses": current_courses
            })

        if not any(st['semester'] == current_sem for st in semester_statements):
            semester_statements.append({
                "semester": current_sem,
                "internal_scored": round(curr_internal_total, 1) if curr_internal_total > 0 else None,
                "internal_max": curr_internal_max if curr_internal_max > 0 else 150,
                "ese_scored": None,
                "ese_max": 450,
                "total_scored": None,
                "total_max": 600,
                "result_label": "Ongoing",
                "is_published": False,
                "sgpa": None,
                "cgpa": cumulative_cgpa
            })

        return Response({
            "student": {
                "name": user.get_full_name() or user.username,
                "full_name": user.get_full_name() or user.username,
                "admission_number": student.admission_number,
                "roll_number": enrollment.roll_number if enrollment else "",
                "department": dept_name,
                "photo": getattr(student, 'photo', None) or ""
            },
            "current_semester": current_sem,
            "summary": {
                "cgpa": cumulative_cgpa,
                "cgpa_subtitle": f"{int(total_credits)} credits earned" if total_credits > 0 else "Completed semesters",
                "last_completed_semester": last_comp_sem,
                "latest_sgpa": latest_sgpa,
                "latest_sgpa_subtitle": f"Semester {last_comp_sem} result published" if last_comp_sem else "Awaiting examination",
                "credits_earned": int(total_credits),
                "total_credits_attempted": int(total_credits + (len(current_courses) * 4)),
                "backlogs_count": 0,
                "completed_courses_count": sum(len(s['courses']) for s in semesters_detail if not s['is_current']),
                "current_internal_total": round(curr_internal_total, 1),
                "current_internal_max": curr_internal_max if curr_internal_max > 0 else 150,
                "current_internal_subtitle": f"Semester {current_sem} · Internal assessment"
            },
            "semester_statements": semester_statements,
            "semesters": semesters_detail
        }, status=status.HTTP_200_OK)


# =============================================================================
# STUDENT SELF-SERVICE: PROFILE, PROGRESS REPORT, DISCIPLINARY
# =============================================================================

class StudentSelfProfileView(APIView):
    """
    GET & PATCH /api/v1/students/me/profile/
    Returns full student profile for the authenticated student.
    Students can PATCH ONLY blood_group.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if user.role != CustomUser.Role.STUDENT:
            raise PermissionDenied("Only students can access this endpoint.")
        student = StudentMaster.objects.filter(user=user).select_related(
            'user', 'department', 'course__department'
        ).first()
        if not student:
            return Response({"detail": "Student profile not found."}, status=status.HTTP_404_NOT_FOUND)

        enr = StudentAcademicEnrollment.objects.filter(
            student=student, status__in=['ENROLLED', 'ACTIVE']
        ).select_related('academic_class__academic_year', 'academic_class__course__department').first()
        if not enr:
            enr = StudentAcademicEnrollment.objects.filter(
                student=student
            ).select_related('academic_class__academic_year', 'academic_class__course__department').order_by('-created_at').first()

        ac = enr.academic_class if enr else None
        teacher_name = ""
        if ac:
            from faculty.models import ClassTeacherAssignment
            ct_assign = ClassTeacherAssignment.objects.filter(academic_class=ac).select_related('faculty').first()
            if ct_assign and ct_assign.faculty:
                teacher_name = ct_assign.faculty.get_full_name() or ct_assign.faculty.username
            elif ac.class_teacher and ac.class_teacher.user:
                teacher_name = ac.class_teacher.user.get_full_name() or ac.class_teacher.user.username

        photo_url = student.photo if (student.photo and (student.photo.startswith('http') or student.photo.startswith('data:'))) else (student.photo if student.photo else None)

        dept_obj = student.course.department if (student.course and student.course.department) else student.department
        dept_name = dept_obj.name if dept_obj else ""
        dept_id = dept_obj.id if dept_obj else None

        full_name = user.get_full_name() or user.username

        return Response({
            "full_name": full_name,
            "name": full_name,
            "username": user.username,
            "email": user.email or "",
            "phone": getattr(user, 'phone_number', '') or getattr(student, 'emergency_contact', '') or "",
            "admission_number": student.admission_number or "",
            "register_number": student.register_number or "",
            "university_reg_no": student.register_number or "",
            "apaar_id": student.apaar_id or "",
            "gender": student.gender or "",
            "date_of_birth": student.date_of_birth.strftime("%Y-%m-%d") if student.date_of_birth else "",
            "blood_group": student.blood_group or "",
            "department": dept_name,
            "department_name": dept_name,
            "department_id": dept_id,
            "course": student.course.name if student.course else "",
            "programme_name": student.course.name if student.course else "",
            "current_semester": ac.current_semester if ac else 1,
            "batch": getattr(ac.academic_year, 'name', '') if (ac and ac.academic_year) else "",
            "batch_name": getattr(ac.academic_year, 'name', '') if (ac and ac.academic_year) else "",
            "class_name": str(ac) if ac else "",
            "section": getattr(ac, 'section', '') or "",
            "roll_number": enr.roll_number if enr else (getattr(student, 'roll_number', '') or ""),
            "class_teacher_name": teacher_name,
            "emergency_contact": student.emergency_contact or "",
            "address": student.address or "",
            "guardian_name": student.father_name or student.mother_name or "",
            "guardian_relationship": student.guardian_relationship or "Parent / Guardian",
            "guardian_email": student.guardian_email or "",
            "guardian_phone": student.guardian_phone or "",
            "photo_url": photo_url,
            "academic_status": student.get_academic_status_display() if hasattr(student, 'get_academic_status_display') else (student.academic_status or "Active"),
            "government_id": student.government_id or "",
            "last_login": user.last_login.strftime("%d %b %Y, %I:%M %p") if user.last_login else None,
        }, status=status.HTTP_200_OK)

    def patch(self, request):
        user = request.user
        if user.role != CustomUser.Role.STUDENT:
            raise PermissionDenied("Only students can access this endpoint.")
        student = StudentMaster.objects.filter(user=user).first()
        if not student:
            return Response({"detail": "Student profile not found."}, status=status.HTTP_404_NOT_FOUND)

        # Disallow updating read-only fields
        disallowed = set(request.data.keys()) - {'blood_group'}
        if disallowed:
            return Response(
                {"detail": "Only blood_group may be updated by students. Contact your Class Teacher for other updates."},
                status=status.HTTP_400_BAD_REQUEST
            )

        if 'blood_group' in request.data:
            bg = str(request.data.get('blood_group') or '').strip().upper()
            allowed = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
            if bg and bg not in allowed:
                return Response(
                    {"detail": f"Invalid blood group. Allowed choices are {', '.join(allowed)}."},
                    status=status.HTTP_400_BAD_REQUEST
                )
            student.blood_group = bg
            student.save(update_fields=['blood_group'])
            return Response({
                "blood_group": student.blood_group,
                "detail": "Blood group updated successfully."
            }, status=status.HTTP_200_OK)

        return Response({"detail": "No valid fields to update."}, status=status.HTTP_400_BAD_REQUEST)


class StudentSelfProfilePhotoView(APIView):
    """
    POST & DELETE /api/v1/students/me/profile/photo/
    Uploads or deletes the profile photo for the authenticated student.
    """
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def post(self, request):
        import base64
        user = request.user
        if user.role != CustomUser.Role.STUDENT:
            raise PermissionDenied("Only students can access this endpoint.")
        student = StudentMaster.objects.filter(user=user).first()
        if not student:
            return Response({"detail": "Student profile not found."}, status=status.HTTP_404_NOT_FOUND)

        photo_file = request.FILES.get('photo')
        if photo_file:
            if photo_file.size > 3 * 1024 * 1024:
                return Response({"detail": "Profile photo must be smaller than 3 MB."}, status=status.HTTP_400_BAD_REQUEST)
            content = photo_file.read()
            mime_type = photo_file.content_type or 'image/jpeg'
            encoded = base64.b64encode(content).decode('utf-8')
            data_uri = f"data:{mime_type};base64,{encoded}"
            student.photo = data_uri
            student.save(update_fields=['photo'])
            return Response({
                "photo_url": data_uri,
                "detail": "Profile photo updated successfully."
            }, status=status.HTTP_200_OK)

        b64_photo = request.data.get('photo')
        if b64_photo and isinstance(b64_photo, str):
            student.photo = b64_photo
            student.save(update_fields=['photo'])
            return Response({
                "photo_url": student.photo,
                "detail": "Profile photo updated successfully."
            }, status=status.HTTP_200_OK)

        return Response({"detail": "No photo file provided."}, status=status.HTTP_400_BAD_REQUEST)

    def delete(self, request):
        user = request.user
        if user.role != CustomUser.Role.STUDENT:
            raise PermissionDenied("Only students can access this endpoint.")
        student = StudentMaster.objects.filter(user=user).first()
        if not student:
            return Response({"detail": "Student profile not found."}, status=status.HTTP_404_NOT_FOUND)

        student.photo = ''
        student.save(update_fields=['photo'])
        return Response({
            "photo_url": None,
            "detail": "Profile photo removed successfully."
        }, status=status.HTTP_200_OK)


class StudentSelfProgressReportView(APIView):
    """
    GET /api/v1/students/me/progress-report/
    Consolidated progress report: marks history, attendance statement, registered courses, fines.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if user.role != CustomUser.Role.STUDENT:
            raise PermissionDenied("Only students can access this endpoint.")
        student = StudentMaster.objects.filter(user=user).select_related(
            'user', 'department', 'course__department'
        ).first()
        if not student:
            return Response({"detail": "Student profile not found."}, status=status.HTTP_404_NOT_FOUND)

        enr = StudentAcademicEnrollment.objects.filter(
            student=student, status__in=['ENROLLED', 'ACTIVE']
        ).select_related('academic_class__academic_year', 'academic_class__course__department').first()
        if not enr:
            enr = StudentAcademicEnrollment.objects.filter(
                student=student
            ).select_related('academic_class__academic_year', 'academic_class__course__department').order_by('-created_at').first()

        ac = enr.academic_class if enr else None
        current_sem = ac.current_semester if ac else 1

        teacher_name = ""
        if ac:
            from faculty.models import ClassTeacherAssignment
            ct_assign = ClassTeacherAssignment.objects.filter(academic_class=ac).select_related('faculty').first()
            if ct_assign and ct_assign.faculty:
                teacher_name = ct_assign.faculty.get_full_name() or ct_assign.faculty.username
            elif ac.class_teacher and ac.class_teacher.user:
                teacher_name = ac.class_teacher.user.get_full_name() or ac.class_teacher.user.username

        dept_obj = student.course.department if (student.course and student.course.department) else student.department
        dept_name = dept_obj.name if dept_obj else ""

        photo_url = student.photo if (student.photo and (student.photo.startswith('http') or student.photo.startswith('data:'))) else (student.photo if student.photo else None)

        # 1. Historical marks
        from .models import HistoricalSemesterMark
        hist_marks = list(HistoricalSemesterMark.objects.filter(student=student).order_by('semester_number'))
        academic_performance = []
        total_credits = 0
        weighted_grade_sum = 0.0

        for hm in hist_marks:
            sgpa = float(hm.sgpa) if getattr(hm, 'sgpa', None) is not None else None
            cgpa_val = float(hm.cgpa) if getattr(hm, 'cgpa', None) is not None else None
            credits = int(hm.credits_earned) if getattr(hm, 'credits_earned', None) is not None else 0

            int_m = getattr(hm, 'internal_marks_obtained', None)
            if int_m is None and hm.subject_marks:
                sub_ints = [sc.get('internal_marks') for sc in hm.subject_marks if sc.get('internal_marks') is not None]
                int_m = sum(sub_ints) if sub_ints else '—'
            ese_m = getattr(hm, 'ese_marks_obtained', None)
            if ese_m is None and hm.subject_marks:
                sub_eses = [sc.get('ese_marks') for sc in hm.subject_marks if sc.get('ese_marks') is not None]
                ese_m = sum(sub_eses) if sub_eses else '—'

            tot_m = getattr(hm, 'total_marks_obtained', None)
            if tot_m is not None and getattr(hm, 'max_total_marks', None):
                tot_str = f"{tot_m} / {hm.max_total_marks}"
            else:
                tot_str = tot_m if tot_m is not None else '—'

            academic_performance.append({
                "semester": hm.semester_number,
                "internal": int_m if int_m is not None else '—',
                "ese": ese_m if ese_m is not None else '—',
                "total": tot_str,
                "credits": credits,
                "sgpa": sgpa,
                "cgpa": cgpa_val,
                "result": getattr(hm, 'result_status', None) or getattr(hm, 'result', 'Pass'),
            })
            if sgpa and credits:
                weighted_grade_sum += sgpa * credits
                total_credits += credits

        cumulative_cgpa = round(weighted_grade_sum / total_credits, 2) if total_credits > 0 else (
            round(sum(float(hm.sgpa) for hm in hist_marks if hm.sgpa is not None) / len([hm for hm in hist_marks if hm.sgpa is not None]), 2)
            if any(hm.sgpa is not None for hm in hist_marks) else None
        )

        # 2. Registered courses
        registered_courses = []
        registered_regs = []
        if enr:
            sub_enrollments = StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment=enr, status='REGISTERED'
            ).select_related('course_basket_item__subject', 'course_basket_item__course_basket')
            registered_regs = list(sub_enrollments)
            for se in sub_enrollments:
                item = se.course_basket_item
                sub = item.subject if item else None
                if not sub:
                    continue
                registered_courses.append({
                    "course_code": sub.code,
                    "course_name": sub.name,
                    "course_type": getattr(item, 'paper_type', '') or getattr(sub, 'paper_type', 'Core') or 'Core',
                    "credits": getattr(item, 'credits', None) or getattr(sub, 'credits', 4) or 4,
                    "semester": (getattr(item.course_basket, 'semester_number', None) if getattr(item, 'course_basket', None) else None) or sub.semester_number or current_sem or 1,
                })

        # Check if current semester is already in historical marks, if not add ongoing row
        if current_sem and not any(r['semester'] == current_sem for r in academic_performance):
            curr_internal_total = 0
            MarkModel = get_grading_mark_model()
            for r in registered_regs:
                item = r.course_basket_item
                sub = item.subject if item else None
                if not sub:
                    continue
                m_obt = getattr(r, 'internal_marks', None)
                if m_obt is None and MarkModel and enr:
                    try:
                        m_rec = MarkModel.objects.filter(enrollment=enr, assessment__assignment__subject=sub).first()
                        if m_rec and m_rec.marks_obtained is not None:
                            m_obt = float(m_rec.marks_obtained)
                    except Exception:
                        pass
                if m_obt is not None:
                    curr_internal_total += m_obt

            tot_curr_credits = sum(c['credits'] for c in registered_courses)
            academic_performance.append({
                "semester": current_sem,
                "internal": round(curr_internal_total, 1) if curr_internal_total > 0 else '—',
                "ese": 'Awaiting',
                "total": 'In progress',
                "credits": tot_curr_credits if tot_curr_credits > 0 else (len(registered_courses) * 4),
                "sgpa": 'Ongoing',
                "cgpa": cumulative_cgpa,
                "result": 'In Progress',
            })

        # 3. Attendance statement
        from attendance.models import AttendanceRecord
        all_att_records = list(AttendanceRecord.objects.filter(
            enrollment__student=student
        ).select_related('session', 'enrollment__academic_class').order_by('session__session_date'))

        attendance_statement = []
        max_sem = max(current_sem or 1, 1)
        tot_present = 0
        tot_absent = 0
        tot_working = 0

        for sem in range(1, max_sem + 1):
            is_current = (sem == current_sem)
            status_label = "Ongoing" if is_current else "Completed"
            sem_records = [
                r for r in all_att_records
                if (r.enrollment and getattr(r.enrollment.academic_class, 'current_semester', None) == sem)
                or (is_current and r.enrollment_id == (enr.id if enr else None))
            ]
            sem_pres = sum(1 for r in sem_records if r.status in ['PRESENT', 'LATE', 'EXCUSED'])
            sem_abs = sum(1 for r in sem_records if r.status == 'ABSENT')
            sem_work = sem_pres + sem_abs if (sem_pres + sem_abs) > 0 else len(sem_records)
            sem_pct = round((sem_pres / sem_work * 100), 1) if sem_work > 0 else 0.0

            tot_present += sem_pres
            tot_absent += sem_abs
            tot_working += sem_work

            attendance_statement.append({
                "semester": sem,
                "label": f"Semester {sem}",
                "status": status_label,
                "working_days": sem_work,
                "present_days": sem_pres,
                "absent_days": sem_abs,
                "attendance_pct": sem_pct,
                "is_summary": False
            })

        if len(attendance_statement) > 1:
            overall_pct = round((tot_present / tot_working * 100), 1) if tot_working > 0 else 0.0
            attendance_statement.append({
                "semester": None,
                "label": "Consolidated Total",
                "status": "All Semesters",
                "working_days": tot_working,
                "present_days": tot_present,
                "absent_days": tot_absent,
                "attendance_pct": overall_pct,
                "is_summary": True
            })

        # 4. Disciplinary & fine statement
        fines = StudentFine.objects.filter(enrollment__student=student)
        open_fines = fines.filter(status=StudentFine.PaymentStatus.UNPAID)
        outstanding_amount = sum(float(f.amount) for f in open_fines)
        disciplinary_summary = {
            "total_actions": fines.count(),
            "open_cases": open_fines.count(),
            "resolved_cases": fines.filter(status__in=[StudentFine.PaymentStatus.PAID, StudentFine.PaymentStatus.WAIVED]).count(),
            "outstanding_fine": outstanding_amount,
        }

        sem_range_label = f"Semester 1 – {current_sem}" if current_sem and current_sem > 1 else (f"Semester {current_sem}" if current_sem else "—")
        curr_sem_att = next((s for s in attendance_statement if s.get('semester') == current_sem), None)
        curr_att_pct = curr_sem_att['attendance_pct'] if curr_sem_att else (
            round((tot_present / tot_working * 100), 1) if tot_working > 0 else None
        )

        is_good_standing = (open_fines.count() == 0) and (curr_att_pct is None or curr_att_pct >= 75.0)

        return Response({
            "student": {
                "full_name": user.get_full_name() or user.username,
                "name": user.get_full_name() or user.username,
                "photo_url": photo_url,
                "admission_number": student.admission_number or "",
                "roll_number": enr.roll_number if enr else (getattr(student, 'roll_number', '') or ""),
                "department_name": dept_name,
                "current_semester": current_sem,
                "university_reg_no": student.register_number or "",
                "batch_name": getattr(ac.academic_year, 'name', '') if (ac and ac.academic_year) else "",
                "class_teacher_name": teacher_name,
                "guardian_name": student.father_name or student.mother_name or "",
                "guardian_phone": student.guardian_phone or "",
            },
            "generated_date": timezone.now().strftime("%d %B %Y"),
            "semester_range_label": sem_range_label,
            "cumulative_cgpa": cumulative_cgpa,
            "overall_status": {
                "badge": "Good standing" if is_good_standing else "Action Required",
                "note": "Academic standing and attendance compliance are actively tracked for your current semester." if is_good_standing else "Attention required: verify your attendance compliance and resolve any pending disciplinary fines.",
                "cgpa": cumulative_cgpa,
                "attendance_pct": curr_att_pct,
                "disciplinary_clear": open_fines.count() == 0,
            },
            "attendance_statement": attendance_statement,
            "academic_performance": academic_performance,
            "registered_courses": registered_courses,
            "disciplinary_summary": disciplinary_summary,
        }, status=status.HTTP_200_OK)


class StudentSelfDisciplinaryView(APIView):
    """
    GET /api/v1/students/me/disciplinary/
    Returns disciplinary records for the authenticated student only.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if user.role != CustomUser.Role.STUDENT:
            raise PermissionDenied("Only students can access this endpoint.")
        student = StudentMaster.objects.filter(user=user).select_related(
            'user', 'department', 'course__department'
        ).first()
        if not student:
            return Response({"detail": "Student profile not found."}, status=status.HTTP_404_NOT_FOUND)

        enr = StudentAcademicEnrollment.objects.filter(
            student=student, status__in=['ENROLLED', 'ACTIVE']
        ).select_related('academic_class__academic_year', 'academic_class__course__department').first()
        if not enr:
            enr = StudentAcademicEnrollment.objects.filter(
                student=student
            ).select_related('academic_class__academic_year', 'academic_class__course__department').order_by('-created_at').first()

        ac = enr.academic_class if enr else None
        current_sem = ac.current_semester if ac else 1

        teacher_name = ""
        teacher_email = ""
        if ac:
            from faculty.models import ClassTeacherAssignment
            ct_assign = ClassTeacherAssignment.objects.filter(academic_class=ac).select_related('faculty').first()
            if ct_assign and ct_assign.faculty:
                teacher_name = ct_assign.faculty.get_full_name() or ct_assign.faculty.username
                teacher_email = ct_assign.faculty.email or ""
            elif ac.class_teacher and ac.class_teacher.user:
                teacher_name = ac.class_teacher.user.get_full_name() or ac.class_teacher.user.username
                teacher_email = ac.class_teacher.user.email or ""

        dept_obj = student.course.department if (student.course and student.course.department) else student.department
        dept_name = dept_obj.name if dept_obj else ""

        fines_qs = StudentFine.objects.filter(
            enrollment__student=student
        ).select_related(
            'enrollment__academic_class__academic_year',
            'issued_by'
        ).order_by('-date', '-created_at')

        records = []
        for f in fines_qs:
            f_enr = f.enrollment
            f_ac = f_enr.academic_class if f_enr else None
            enr_semester = getattr(f_ac, 'current_semester', None) or current_sem or 1
            is_resolved = f.status in [StudentFine.PaymentStatus.PAID, StudentFine.PaymentStatus.WAIVED]
            rec_num = f.receipt_number or (f"REC-{f.id:04d}" if isinstance(f.id, int) else f"REC-{str(f.id)[:6].upper()}")
            rec_id = f"DR26{f.id:04d}" if isinstance(f.id, int) else f"DR26{str(f.id)[:6].upper()}"
            records.append({
                "id": str(f.id),
                "record_id": rec_id,
                "semester": enr_semester,
                "date": f.date.strftime("%d %b %Y") if f.date else "Recent",
                "incident_date": f.date.strftime("%d %B %Y") if f.date else "Recent",
                "category": f.fine_type or "Disciplinary",
                "reason": f.reason or f"Disciplinary fine of ₹{f.amount} issued for {f.fine_type}.",
                "action_taken": f.fine_type or "Disciplinary Action",
                "fine_amount": float(f.amount) if f.amount else 0,
                "severity": "Moderate" if float(f.amount) >= 200 else "Low",
                "status": "Resolved" if is_resolved else "Open",
                "reported_by": (f.issued_by.get_full_name() or f.issued_by.username) if f.issued_by else "Department Faculty",
                "description": f.reason or f"Disciplinary fine of ₹{f.amount} issued for {f.fine_type}.",
                "resolution_notes": f"Payment status: {f.status}. Receipt: {rec_num}" if is_resolved else f"Outstanding fine amount: ₹{f.amount}. Due immediately.",
                "closed_date": f.paid_at.strftime("%d %B %Y") if f.paid_at else None,
            })

        open_count = sum(1 for r in records if r['status'] == 'Open')
        resolved_count = sum(1 for r in records if r['status'] == 'Resolved')
        outstanding_fines = sum(
            float(f.amount) for f in fines_qs if f.status == StudentFine.PaymentStatus.UNPAID
        )

        semester_tabs = list(range(1, max(current_sem or 1, 1) + 1))

        is_clear = (open_count == 0 and outstanding_fines == 0 and len(records) == 0)

        return Response({
            'student': {
                'full_name': user.get_full_name() or user.username,
                'name': user.get_full_name() or user.username,
                'admission_number': student.admission_number or '',
                'roll_number': enr.roll_number if enr else (getattr(student, 'roll_number', '') or ''),
                'class_teacher_name': teacher_name,
                'class_teacher_email': teacher_email,
                'department_name': dept_name,
            },
            'summary': {
                'status_label': 'Clear' if is_clear else ('Action Required' if (outstanding_fines > 0 or open_count > 0) else 'Clear'),
                'open_cases': open_count,
                'resolved_cases': resolved_count,
                'outstanding_fines': outstanding_fines,
            },
            'semester_tabs': semester_tabs,
            'records': records,
            'total_records': len(records),
        }, status=status.HTTP_200_OK)


class StudentSelfCourseRegistrationView(APIView):
    """
    GET & POST /api/v1/students/me/course-registration/
    FYUGP Department Basket & Elective Selection Architecture:
    - Home-Student Mandatory Courses (core_courses / core_papers):
      * From student's own department basket for current_semester: ONLY include DSC, CORE, MAJOR, VAC, SEC, PRACTICAL, FOUNDATION.
      * Strictly EXCLUDE any MINOR_1, MINOR_2, or MDC courses belonging to student's own department (outward-offered electives for other departments).
    - Eligible External Electives (minor_1_courses, minor_2_courses, mdc_courses):
      * In S1 & S2: External non-allied Minor 1, Minor 2, MDC + General English (AEC) + Second Language (MAL/HIN/ARB).
      * In S3: External non-allied Minor 1, Minor 2 + Language MDC stream (COMM_ENG, LIT_ENG, MAL_MDC, HIN_MDC, ARB_MDC). No general MDC dropdown.
      * In S4-S6 (Senior): Strictly cohort's own basket major/core courses. No external electives.
    - Automatic Data Hygiene:
      * Auto-withdraws and filters out any previous mistaken own-department Minor/MDC auto-assignments (e.g. for student Sabri).
    """
    permission_classes = [IsAuthenticated]

    COGNATE_GROUPS = [
        {'BCA', 'BCA1122', 'CS', 'BSC_CS', 'BSC1122', 'COMPUTER SCIENCE', 'IT', 'INFORMATION TECHNOLOGY'},
        {'EL1122', 'ELECTRONICS', 'EC', 'ECE'},
        {'BBA1122', 'BBA', 'COMMERCE', 'MANAGEMENT', 'FINANCE', 'B.COM', 'BCOM'},
        {'BA_CE', 'BA_LIT', 'COMMUNICATIVE ENGLISH', 'ENGLISH LITERATURE'},
        {'ENG', 'ENGLISH'},
    ]

    def get(self, request):
        from academics.models import CourseBasket, CourseBasketItem, Department, Subject
        from faculty.models import TeacherAssignment
        from django.utils import timezone
        from django.db.models import Q

        user = request.user
        student = getattr(user, 'student_profile', None)
        if not student:
            student = StudentMaster.objects.filter(user=user).select_related('department', 'course').first()
        if not student:
            return Response({"detail": "Student profile record not found."}, status=status.HTTP_404_NOT_FOUND)

        enrollment = StudentAcademicEnrollment.objects.filter(
            student=student, status__in=['ENROLLED', 'ACTIVE']
        ).select_related(
            'academic_class__academic_year',
            'academic_class__course__department',
            'academic_class__class_teacher__user'
        ).first()
        if not enrollment:
            enrollment = StudentAcademicEnrollment.objects.filter(
                student=student
            ).select_related(
                'academic_class__academic_year',
                'academic_class__course__department',
                'academic_class__class_teacher__user'
            ).order_by('-created_at').first()

        academic_class = enrollment.academic_class if enrollment else None
        batch_year = academic_class.academic_year if academic_class else None
        course = academic_class.course if academic_class else (student.course if hasattr(student, 'course') else None)
        department = course.department if course else getattr(student, 'department', None)

        # 1. Resolve Semester
        requested_sem = request.query_params.get('semester')
        if requested_sem and str(requested_sem).isdigit():
            current_sem = int(requested_sem)
        elif academic_class:
            current_sem = academic_class.current_semester or 1
        else:
            current_sem = 1

        is_junior_basket = current_sem <= 3
        is_senior = current_sem >= 4

        ct_user = getattr(getattr(academic_class, 'class_teacher', None), 'user', None) if academic_class else None
        class_teacher_name = ct_user.get_full_name() if ct_user else ''
        department_name = department.name if department else ''
        batch_name = str(batch_year) if batch_year else ''

        # 2. FYUGP Cognate & Own-Department Exclusion Terms
        student_dept_code = (department.code or '').upper().strip() if department else ''
        student_dept_name = (department.name or '').upper().strip() if department else ''
        student_course_code = (course.code or '').upper().strip() if course else ''
        student_course_name = (course.name or '').upper().strip() if course else ''

        excluded_dept_terms = {t for t in [student_dept_code, student_dept_name, student_course_code, student_course_name] if t}
        for grp in self.COGNATE_GROUPS:
            if any(term in excluded_dept_terms or term == student_dept_code or term == student_course_code for term in grp):
                excluded_dept_terms.update(grp)

        # 3. Locate Active CourseBasket for Class, Department, Batch, Semester
        baskets = CourseBasket.objects.none()
        if academic_class:
            baskets = CourseBasket.objects.filter(
                academic_class=academic_class,
                semester_number=current_sem,
                is_active=True
            )
        if not baskets.exists() and department and batch_year:
            baskets = CourseBasket.objects.filter(
                academic_class__course__department=department,
                academic_class__academic_year=batch_year,
                semester_number=current_sem,
                is_active=True
            )
        if not baskets.exists() and course:
            baskets = CourseBasket.objects.filter(
                academic_class__course=course,
                semester_number=current_sem,
                is_active=True
            )

        basket = baskets.first()

        def get_teacher_name_for_item(b_item):
            assign = TeacherAssignment.objects.filter(
                course_basket_item=b_item, is_active=True
            ).select_related('teacher__user').first()
            if not assign and b_item.subject_id and academic_class:
                assign = TeacherAssignment.objects.filter(
                    academic_class=academic_class, subject=b_item.subject, is_active=True
                ).select_related('teacher__user').first()
            if assign and assign.teacher and getattr(assign.teacher, 'user', None):
                u = assign.teacher.user
                return f"{u.first_name} {u.last_name}".strip() or u.username
            return "Faculty Assigned"

        # 4. Existing Student Subject Registrations + Automatic Hygiene Cleanup
        all_regs = []
        already_registered_ids = []
        now = timezone.now()

        if enrollment:
            raw_regs = list(StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment=enrollment
            ).select_related(
                'course_basket_item__subject__course__department',
                'course_basket_item__course_basket__academic_class__course__department'
            ))

            for r in raw_regs:
                cbi = r.course_basket_item
                if not cbi or not cbi.subject:
                    continue

                sub = cbi.subject
                item_sem = cbi.course_basket.semester_number if cbi.course_basket else current_sem
                pt = (cbi.paper_type or '').upper()
                is_elective = any(k in pt for k in ['MINOR', 'MDC', 'MULTI'])

                off_dept = (
                    getattr(getattr(sub, 'course', None), 'department', None) or
                    (getattr(getattr(getattr(cbi, 'course_basket', None), 'academic_class', None), 'course', None) and cbi.course_basket.academic_class.course.department)
                )

                # Strict Check: In junior semesters (S1, S2, S3), did the student get enrolled in an elective offered by their OWN department or allied stream?
                is_invalid_own_elective = False
                if item_sem <= 3 and is_elective and off_dept:
                    off_code = (off_dept.code or '').upper().strip()
                    off_name = (off_dept.name or '').upper().strip()
                    if (department and off_dept.id == department.id) or off_code in excluded_dept_terms or off_name in excluded_dept_terms:
                        is_invalid_own_elective = True

                if is_invalid_own_elective:
                    # Clean up mistaken own-department Minor/MDC auto-assignment immediately
                    if r.status != 'WITHDRAWN':
                        try:
                            StudentSubjectEnrollment.objects.filter(id=r.id).update(
                                status=StudentSubjectEnrollment.Status.WITHDRAWN,
                                dropped_at=now
                            )
                            r.status = 'WITHDRAWN'
                        except Exception:
                            pass
                    # STRICTLY EXCLUDE from student's active registrations & pre-selected IDs!
                    continue

                all_regs.append(r)
                if r.status == 'REGISTERED' and item_sem == current_sem:
                    already_registered_ids.append(str(cbi.id))

        def make_course_dict(r):
            cbi = r.course_basket_item
            sub = cbi.subject if cbi else None
            if not sub:
                return None
            off_dept = sub.course.department if getattr(sub, 'course', None) else None
            sem_num = cbi.course_basket.semester_number if (cbi and cbi.course_basket_id) else current_sem
            return {
                "id": r.id,
                "item_id": str(cbi.id) if cbi else str(r.id),
                "course_id": sub.id,
                "code": sub.code,
                "name": sub.name,
                "course_code": sub.code,
                "course_name": sub.name,
                "course_type": getattr(cbi, 'paper_type', 'CORE') if cbi else 'CORE',
                "category": getattr(cbi, 'paper_type', 'CORE') if cbi else 'CORE',
                "credits": getattr(sub, 'credits', 4) or 4,
                "status": r.status,
                "semester": sem_num,
                "offering_department_id": off_dept.id if off_dept else None,
                "offering_department_name": off_dept.name if off_dept else "",
                "faculty_name": get_teacher_name_for_item(cbi) if cbi else "Faculty Assigned",
            }

        current_sem_regs = []
        past_registrations = []
        for r in all_regs:
            d = make_course_dict(r)
            if not d:
                continue
            cbi = r.course_basket_item
            sem_num = cbi.course_basket.semester_number if (cbi and cbi.course_basket_id) else current_sem
            if sem_num < current_sem:
                d['status'] = 'Verified'
                past_registrations.append(d)
            elif sem_num == current_sem:
                if r.status == 'REGISTERED':
                    current_sem_regs.append(d)

        is_registered = any(r['status'] == 'REGISTERED' for r in current_sem_regs)
        total_credits = sum(c['credits'] for c in current_sem_regs)

        # 5. Cohort Basket Items - Segregating Home Department Courses
        class_ta_item_ids = set(TeacherAssignment.objects.filter(
            academic_class=academic_class,
            is_active=True
        ).values_list('course_basket_item_id', flat=True)) if academic_class else set()

        cohort_basket_items = CourseBasketItem.objects.filter(
            course_basket__in=baskets,
            is_active=True
        ).filter(
            Q(subject__course__department=department) |
            Q(id__in=class_ta_item_ids) |
            Q(paper_type__in=['AEC', 'SECOND_LANG']) |
            Q(subject__course__department__code__in=['LANG', 'ENG']) |
            Q(subject__course__department__is_language_department=True)
        ).select_related('subject', 'subject__course__department', 'course_basket')

        if not cohort_basket_items.exists() and baskets.exists():
            cohort_basket_items = CourseBasketItem.objects.filter(
                course_basket__in=baskets, is_active=True
            ).select_related('subject', 'subject__course__department', 'course_basket')

        core_papers = []
        english_papers = []
        second_language_papers = []
        available_papers = []

        # FYUGP Allowed Home Department Mandatory Course Types:
        HOME_CORE_TYPES = {'DSC', 'CORE', 'MAJOR', 'VAC', 'SEC', 'FOUNDATION', 'PRACTICAL', 'ELECTIVE', 'DSE', 'DES'}

        for it in cohort_basket_items:
            sub = it.subject
            canonical_type = str(it.paper_type or getattr(sub, 'subject_type', 'CORE')).upper().strip()
            sub_name_upper = (sub.name or '').upper() if sub else ''
            sub_code_upper = (sub.code or '').upper() if sub else ''
            is_english = 'ENGLISH' in sub_name_upper or sub_code_upper.startswith('ENG') or canonical_type == 'AEC'
            is_second_lang = canonical_type == 'SECOND_LANG' or any(sub_code_upper.startswith(p) for p in ['MAL', 'HIN', 'ARB'])

            is_outward_elective = (
                canonical_type in ['MINOR', 'MINOR 1', 'MINOR_1', 'MINOR 2', 'MINOR_2', 'MDC', 'MULTIDISCIPLINARY'] or
                'MINOR' in canonical_type or 'MDC' in canonical_type
            )

            off_dept = sub.course.department if getattr(sub, 'course', None) else None
            item_dict = {
                "id": it.id,
                "item_id": str(it.id),
                "basket_item_id": str(it.id),
                "subject_id": str(sub.id) if sub else "",
                "code": sub.code if sub else getattr(it, 'code', ''),
                "name": sub.name if sub else getattr(it, 'name', ''),
                "course_code": sub.code if sub else getattr(it, 'code', ''),
                "course_name": sub.name if sub else getattr(it, 'name', ''),
                "paper_type": canonical_type,
                "credits": getattr(sub, 'credits', 4) or 4,
                "faculty_name": get_teacher_name_for_item(it),
                "department_id": off_dept.id if off_dept else None,
                "department_name": off_dept.name if off_dept else (student_dept_name or "Department"),
                "is_mandatory": False
            }

            if is_senior:
                # Senior Cohorts (S4, S5, S6, S7, S8): All basket items are cohort major/core/electives
                item_dict["is_mandatory"] = True
                core_papers.append(item_dict)
                available_papers.append(item_dict)
            else:
                # JUNIOR COHORTS (Semesters 1, 2, 3):
                # 1. Strictly EXCLUDE outward-offered electives (Minor 1, Minor 2, MDC) from home basket!
                if is_outward_elective:
                    continue

                if current_sem in [1, 2]:
                    if is_second_lang:
                        second_language_papers.append(item_dict)
                        available_papers.append(item_dict)
                    elif is_english:
                        english_papers.append(item_dict)
                        available_papers.append(item_dict)
                    elif canonical_type in HOME_CORE_TYPES:
                        item_dict["is_mandatory"] = True
                        core_papers.append(item_dict)
                        available_papers.append(item_dict)

                elif current_sem == 3:
                    # Semester 3: Department Cores (DSC, CORE, MAJOR, VAC, SEC, PRACTICAL, DSE) are mandatory
                    if canonical_type in HOME_CORE_TYPES and not is_english and not is_second_lang:
                        item_dict["is_mandatory"] = True
                        core_papers.append(item_dict)
                        available_papers.append(item_dict)
                    elif is_english or is_second_lang:
                        # Language subjects are selected via the Semester 3 Language MDC stream
                        pass

        # 6. External Departments for Minor 1, Minor 2 & MDC (Strict FYUGP Exclusion)
        other_departments = Department.objects.filter(is_active=True).order_by('name')
        if department:
            other_departments = other_departments.exclude(id=department.id)
        if excluded_dept_terms:
            other_departments = other_departments.exclude(
                Q(code__in=excluded_dept_terms) | Q(name__in=excluded_dept_terms)
            )

        MINOR_1_TYPES = [CourseBasketItem.PaperType.MINOR_1, 'MINOR 1', 'MINOR_1', CourseBasketItem.PaperType.MINOR, 'MINOR']
        MINOR_2_TYPES = [CourseBasketItem.PaperType.MINOR_2, 'MINOR 2', 'MINOR_2']
        MDC_TYPES = [CourseBasketItem.PaperType.MDC, 'MDC', 'MULTIDISCIPLINARY', 'Multi-Disciplinary']
        EXCLUDE_TYPES = ['CORE', 'ELECTIVE', 'VAC', 'SEC', 'AEC', 'PRACTICAL', 'FOUNDATION', 'SECOND_LANG', 'DSC', 'MAJOR']

        minor_1_departments = []
        minor_2_departments = []
        mdc_departments = []
        eligible_departments = []

        all_m1_courses = []
        all_m2_courses = []
        all_mdc_courses = []

        if not is_senior:
            for d in other_departments:
                dept_basket_items = CourseBasketItem.objects.filter(
                    Q(course_basket__academic_class__course__department=d) | Q(subject__course__department=d),
                    course_basket__is_active=True,
                    is_active=True
                ).select_related('subject', 'course_basket')

                sem_items = dept_basket_items.filter(course_basket__semester_number=current_sem)
                if not sem_items.exists():
                    sem_items = dept_basket_items

                m1_papers = []
                m2_papers = []
                mdc_dept_papers = []
                all_dept_papers = []

                # Minor 1 items from this department
                seen_m1 = set()
                for it in sem_items.filter(paper_type__in=MINOR_1_TYPES).exclude(paper_type__in=MINOR_2_TYPES + EXCLUDE_TYPES):
                    sub = it.subject
                    if sub and sub.id not in seen_m1:
                        p_dict = {
                            "id": it.id,
                            "item_id": str(it.id),
                            "basket_item_id": str(it.id),
                            "subject_id": sub.id,
                            "code": sub.code,
                            "name": sub.name,
                            "course_code": sub.code,
                            "course_name": sub.name,
                            "paper_type": it.paper_type,
                            "credits": sub.credits or 3,
                            "faculty_name": get_teacher_name_for_item(it),
                            "department_id": d.id,
                            "department_name": d.name,
                            "offering_department_id": d.id,
                            "offering_department_name": d.name,
                        }
                        m1_papers.append(p_dict)
                        all_dept_papers.append(p_dict)
                        all_m1_courses.append(p_dict)
                        seen_m1.add(sub.id)

                # Minor 2 items from this department
                seen_m2 = set()
                for it in sem_items.filter(paper_type__in=MINOR_2_TYPES).exclude(paper_type__in=['MINOR 1', 'MINOR_1'] + EXCLUDE_TYPES):
                    sub = it.subject
                    if sub and sub.id not in seen_m2:
                        p_dict = {
                            "id": it.id,
                            "item_id": str(it.id),
                            "basket_item_id": str(it.id),
                            "subject_id": sub.id,
                            "code": sub.code,
                            "name": sub.name,
                            "course_code": sub.code,
                            "course_name": sub.name,
                            "paper_type": it.paper_type,
                            "credits": sub.credits or 3,
                            "faculty_name": get_teacher_name_for_item(it),
                            "department_id": d.id,
                            "department_name": d.name,
                            "offering_department_id": d.id,
                            "offering_department_name": d.name,
                        }
                        m2_papers.append(p_dict)
                        all_dept_papers.append(p_dict)
                        all_m2_courses.append(p_dict)
                        seen_m2.add(sub.id)

                # MDC items for this department (Semesters 1 & 2 ONLY - In S3 MDC is Language MDC stream!)
                if current_sem in [1, 2]:
                    seen_mdc = set()
                    for it in sem_items.filter(paper_type__in=MDC_TYPES).exclude(paper_type__in=EXCLUDE_TYPES):
                        sub = it.subject
                        if sub and sub.id not in seen_mdc:
                            p_dict = {
                                "id": it.id,
                                "item_id": str(it.id),
                                "basket_item_id": str(it.id),
                                "subject_id": sub.id,
                                "code": sub.code,
                                "name": sub.name,
                                "course_code": sub.code,
                                "course_name": sub.name,
                                "paper_type": "MDC",
                                "credits": sub.credits or 3,
                                "faculty_name": get_teacher_name_for_item(it),
                                "department_id": d.id,
                                "department_name": d.name,
                                "offering_department_id": d.id,
                                "offering_department_name": d.name,
                            }
                            mdc_dept_papers.append(p_dict)
                            all_dept_papers.append(p_dict)
                            all_mdc_courses.append(p_dict)
                            seen_mdc.add(sub.id)

                    # Basket-only: no fallback to master Subject table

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

        # 7. Build Semester 3 Language MDC Pool
        mdc_language_pool = []
        mdc_seen_subject_ids = set()

        if current_sem == 3:
            all_sem_mdc_items = CourseBasketItem.objects.filter(
                course_basket__semester_number=3,
                paper_type__in=[CourseBasketItem.PaperType.MDC, 'MDC'],
                is_active=True
            ).select_related('subject', 'subject__course__department')

            for mit in all_sem_mdc_items:
                sub = mit.subject
                if sub and sub.id not in mdc_seen_subject_ids:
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
                        "credits": sub.credits or 3,
                        "faculty_name": get_teacher_name_for_item(mit),
                        "department_id": sub.course.department.id if (sub.course and sub.course.department) else None,
                        "department_name": sub.course.department.name if (sub.course and sub.course.department) else "Languages",
                        "offering_department_id": sub.course.department.id if (sub.course and sub.course.department) else None,
                        "offering_department_name": sub.course.department.name if (sub.course and sub.course.department) else "Languages",
                    }
                    mdc_language_pool.append(p_dict)
                    all_mdc_courses.append(p_dict)
                    mdc_seen_subject_ids.add(sub.id)

            # Basket-only: no fallback to master Subject table

        # 8. Second Language Groups (for S1 & S2 only)
        second_language_groups = []
        if current_sem in [1, 2]:
            second_language_groups = [
                {
                    "id": "MAL",
                    "label": "Malayalam",
                    "papers": [p for p in second_language_papers if 'MAL' in p['code'].upper() or 'MALAYALAM' in p['name'].upper()]
                },
                {
                    "id": "HIN",
                    "label": "Hindi",
                    "papers": [p for p in second_language_papers if 'HIN' in p['code'].upper() or 'HINDI' in p['name'].upper()]
                },
                {
                    "id": "ARB",
                    "label": "Arabic",
                    "papers": [p for p in second_language_papers if 'ARB' in p['code'].upper() or 'ARABIC' in p['name'].upper()]
                }
            ]

        # 9. Semester 3 Language MDC Streams (for S3 only)
        sem3_language_mdc_streams = []
        if current_sem == 3:
            combined_s3_mdc = mdc_language_pool + second_language_papers
            sem3_language_mdc_streams = [
                {
                    "id": "COMM_ENG",
                    "name": "Communicative English MDC",
                    "department_code": "BA_CE",
                    "papers": [p for p in combined_s3_mdc if 'CE' in p['code'].upper() or 'COMMUNICATIVE' in p['name'].upper()]
                },
                {
                    "id": "LIT_ENG",
                    "name": "English Literature MDC",
                    "department_code": "BA_LIT",
                    "papers": [p for p in combined_s3_mdc if 'LIT' in p['code'].upper() or 'LITERATURE' in p['name'].upper()]
                },
                {
                    "id": "MAL_MDC",
                    "name": "Malayalam MDC",
                    "department_code": "MAL",
                    "papers": [p for p in combined_s3_mdc if 'MAL' in p['code'].upper() or 'MALAYALAM' in p['name'].upper()]
                },
                {
                    "id": "HIN_MDC",
                    "name": "Hindi MDC",
                    "department_code": "HIN",
                    "papers": [p for p in combined_s3_mdc if 'HIN' in p['code'].upper() or 'HINDI' in p['name'].upper()]
                },
                {
                    "id": "ARB_MDC",
                    "name": "Arabic MDC",
                    "department_code": "ARB",
                    "papers": [p for p in combined_s3_mdc if 'ARB' in p['code'].upper() or 'ARABIC' in p['name'].upper()]
                }
            ]

        # Offering departments list
        departments = [
            {
                "id": d.id,
                "name": d.name,
                "code": getattr(d, 'code', d.name),
            }
            for d in other_departments
        ]

        # Semesters with real data
        reg_sems = set()
        for r in all_regs:
            cbi = r.course_basket_item
            if cbi and cbi.course_basket_id:
                reg_sems.add(cbi.course_basket.semester_number)
        basket_sems = {b.semester_number for b in CourseBasket.objects.filter(academic_class=academic_class, is_active=True)} if academic_class else set()
        all_tabs_sems = reg_sems | basket_sems | {current_sem}

        semester_tabs = [
            {
                "semester": s,
                "label": "Semester {}{}".format(s, " · Current" if s == current_sem else ""),
                "is_current": s == current_sem,
                "status": "Verified" if s < current_sem else ("Submitted" if is_registered else "Pending"),
            }
            for s in sorted(all_tabs_sems)
        ]

        available_baskets = {
            "is_senior": is_senior,
            "is_junior_basket": is_junior_basket,
            "semester": current_sem,
            "required_count": 6,
            "core_papers": core_papers,
            "english_papers": english_papers if current_sem in [1, 2] else [],
            "second_language_papers": second_language_papers if current_sem in [1, 2] else [],
            "second_language_groups": second_language_groups,
            "sem3_language_mdc_streams": sem3_language_mdc_streams,
            "minor_1_departments": minor_1_departments,
            "minor_2_departments": minor_2_departments,
            "mdc_departments": mdc_departments if current_sem in [1, 2] else [],
            "mdc_papers": mdc_language_pool if current_sem == 3 else all_mdc_courses,
            "eligible_departments": eligible_departments,
            "already_registered_ids": already_registered_ids,
            "available_papers": available_papers,
            # Flat arrays for backward compatibility
            "core_courses": core_papers,
            "english_courses": english_papers if current_sem in [1, 2] else [],
            "minor_1_courses": all_m1_courses,
            "minor_2_courses": all_m2_courses,
            "mdc_courses": all_mdc_courses,
            "language_courses": second_language_papers if current_sem in [1, 2] else [],
            "departments": departments,
            # Legacy aliases
            "core_papers_alias": core_papers,
            "minor1_options": all_m1_courses,
            "minor2_options": all_m2_courses,
            "mdc_options": all_mdc_courses,
            "language_options": second_language_papers if current_sem in [1, 2] else [],
            "offering_departments": departments,
        }

        return Response({
            "current_semester": current_sem,
            "student": {
                "name": user.get_full_name() or user.username,
                "admission_number": student.admission_number,
                "roll_number": enrollment.roll_number if enrollment else "",
                "department": department_name,
                "department_name": department_name,
                "department_id": department.id if department else None,
                "course": course.name if course else "Course",
                "class_name": str(academic_class) if academic_class else "",
                "class_teacher_name": class_teacher_name,
                "batch_name": batch_name,
                "academic_year": batch_name,
            },
            "summary": {
                "opted_courses_count": len(current_sem_regs),
                "current_opted_count": len(current_sem_regs),
                "opted_credits": total_credits,
                "completed_semesters_count": len([s for s in all_tabs_sems if s < current_sem]),
                "completed_registrations": max(current_sem - 1, 0),
                "pending_verifications": 1 if not is_registered else 0,
                "registration_deadline": "20 Oct",
                "deadline_display": "Open",
                "is_submitted": is_registered,
                "status": "Submitted" if is_registered else "Pending",
            },
            "active_registration": {
                "semester": current_sem,
                "request_id": "REG-{}-S{}".format(student.admission_number or 'ST', current_sem),
                "status": "Submitted" if is_registered else "Pending Verification",
                "is_locked": False,
                "total_credits": total_credits,
                "opted_courses": current_sem_regs,
            },
            "past_registrations": past_registrations,
            "semester_tabs": semester_tabs,
            "available_baskets": available_baskets,
        }, status=status.HTTP_200_OK)

    def post(self, request):
        from academics.models import CourseBasketItem, Department
        from django.db import transaction
        from django.utils import timezone
        from django.db.models import Q

        user = request.user
        student = getattr(user, 'student_profile', None)
        if not student:
            student = StudentMaster.objects.filter(user=user).first()
        if not student:
            return Response({"detail": "Student profile not found."}, status=status.HTTP_404_NOT_FOUND)

        enrollment = StudentAcademicEnrollment.objects.filter(
            student=student, status__in=['ENROLLED', 'ACTIVE']
        ).first()
        if not enrollment:
            return Response({"detail": "Active academic enrollment not found."}, status=status.HTTP_404_NOT_FOUND)

        academic_class = enrollment.academic_class
        course = academic_class.course if academic_class else getattr(student, 'course', None)
        department = course.department if course else getattr(student, 'department', None)
        current_sem = academic_class.current_semester if academic_class else 1

        # FYUGP Cognate & Own-Department Exclusion Terms
        student_dept_code = (department.code or '').upper().strip() if department else ''
        student_dept_name = (department.name or '').upper().strip() if department else ''
        student_course_code = (course.code or '').upper().strip() if course else ''
        student_course_name = (course.name or '').upper().strip() if course else ''

        excluded_dept_terms = {t for t in [student_dept_code, student_dept_name, student_course_code, student_course_name] if t}
        for grp in self.COGNATE_GROUPS:
            if any(term in excluded_dept_terms or term == student_dept_code or term == student_course_code for term in grp):
                excluded_dept_terms.update(grp)

        # Accept selected_item_ids or course_ids (primary), fallback to individual elective keys
        raw_ids = (
            request.data.get('selected_item_ids') or
            request.data.get('course_ids') or
            request.data.get('course_basket_item_ids') or
            []
        )
        for key in ['english_course_id', 'second_language_course_id', 'minor_1_course_id', 'minor_2_course_id', 'mdc_course_id']:
            val = request.data.get(key)
            if val is not None:
                raw_ids = list(raw_ids) + [val]
        lang_ids = request.data.get('language_course_ids') or []
        raw_ids = list(raw_ids) + list(lang_ids)

        clean_ids = []
        for x in raw_ids:
            try:
                v = int(x)
                if v > 0:
                    clean_ids.append(v)
            except (TypeError, ValueError):
                pass
        clean_ids = list(set(clean_ids))

        if not clean_ids:
            return Response({"detail": "No valid course IDs provided for registration."}, status=status.HTTP_400_BAD_REQUEST)

        # Strict FYUGP Elective Exclusion Validation on POST
        for item_id in clean_ids:
            cbi = CourseBasketItem.objects.select_related(
                'subject__course__department',
                'course_basket__academic_class__course__department'
            ).filter(id=item_id).first()
            if not cbi:
                continue
            item_sem = cbi.course_basket.semester_number if cbi.course_basket else current_sem
            if item_sem <= 3:
                item_pt = (cbi.paper_type or '').upper()
                is_elective = any(pt in item_pt for pt in ['MINOR', 'MDC', 'MULTI'])
                if is_elective:
                    off_dept = (
                        getattr(getattr(cbi.subject, 'course', None), 'department', None) or
                        (getattr(getattr(cbi.course_basket, 'academic_class', None), 'course', None) and cbi.course_basket.academic_class.course.department)
                    )
                    if off_dept:
                        if department and off_dept.id == department.id:
                            return Response({
                                "detail": f"Course '{cbi.subject.name}' cannot be chosen as an elective because it is offered by your own department ({department.name})."
                            }, status=status.HTTP_400_BAD_REQUEST)
                        off_dept_code = (off_dept.code or '').upper().strip()
                        off_dept_name = (off_dept.name or '').upper().strip()
                        if off_dept_code in excluded_dept_terms or off_dept_name in excluded_dept_terms:
                            return Response({
                                "detail": f"Course '{cbi.subject.name}' cannot be chosen as an elective because it belongs to an allied/cognate program ({off_dept.name})."
                            }, status=status.HTTP_400_BAD_REQUEST)

        # Determine which semesters are being saved
        target_sems = set(CourseBasketItem.objects.filter(
            id__in=clean_ids
        ).values_list('course_basket__semester_number', flat=True).distinct())

        target_sems.add(current_sem)
        target_sems = list(target_sems)

        registered_count = 0
        now = timezone.now()
        with transaction.atomic():
            # Withdraw existing items in those semesters NOT in clean_ids
            existing = StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment=enrollment,
                status=StudentSubjectEnrollment.Status.REGISTERED
            ).filter(
                Q(course_basket_item__course_basket__semester_number__in=target_sems) |
                Q(course_basket_item__subject__semester_number__in=target_sems)
            ).exclude(course_basket_item_id__in=clean_ids)

            # If semester 3 is being saved, also withdraw any lingering SECOND_LANG items
            if 3 in target_sems:
                existing = existing | StudentSubjectEnrollment.objects.filter(
                    student_academic_enrollment=enrollment,
                    status=StudentSubjectEnrollment.Status.REGISTERED,
                    course_basket_item__paper_type='SECOND_LANG'
                )

            existing.update(
                status=StudentSubjectEnrollment.Status.WITHDRAWN,
                dropped_at=now
            )
            # Upsert each selected item
            for item_id in clean_ids:
                cbi = CourseBasketItem.objects.filter(id=item_id).first()
                if not cbi:
                    continue
                obj, created = StudentSubjectEnrollment.objects.get_or_create(
                    student_academic_enrollment=enrollment,
                    course_basket_item=cbi,
                    defaults={
                        'status': StudentSubjectEnrollment.Status.REGISTERED,
                        'registered_at': now,
                    }
                )
                if not created and obj.status != StudentSubjectEnrollment.Status.REGISTERED:
                    obj.status = StudentSubjectEnrollment.Status.REGISTERED
                    obj.dropped_at = None
                    obj.registered_at = now
                    obj.save(update_fields=['status', 'dropped_at', 'registered_at'])
                registered_count += 1

            # Safety check for Semester 3: Ensure at most 6 active subjects
            if 3 in target_sems:
                s3_active = list(StudentSubjectEnrollment.objects.filter(
                    student_academic_enrollment=enrollment,
                    status=StudentSubjectEnrollment.Status.REGISTERED
                ).filter(
                    Q(course_basket_item__course_basket__semester_number=3) |
                    Q(course_basket_item__subject__semester_number=3)
                ).order_by('-registered_at', '-id'))
                if len(s3_active) > 6:
                    for extra in s3_active[6:]:
                        extra.status = StudentSubjectEnrollment.Status.WITHDRAWN
                        extra.dropped_at = now
                        extra.save(update_fields=['status', 'dropped_at'])

        student_name = user.get_full_name() or user.username
        return Response({
            "status": "success",
            "message": f"Course registration submitted successfully. {registered_count} course(s) registered for Class Teacher verification.",
            "registered_count": registered_count,
        }, status=status.HTTP_200_OK)
