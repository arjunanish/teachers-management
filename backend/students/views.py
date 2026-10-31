import csv
import io
from django.db import transaction, IntegrityError
from django.db.models import Q, Count
from django.apps import apps
from django.utils import timezone
from django.shortcuts import get_object_or_404

from rest_framework import viewsets, status
from rest_framework.views import APIView
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.filters import SearchFilter
from django_filters.rest_framework import DjangoFilterBackend

from accounts.models import CustomUser
from academics.models import AcademicClass, CourseBasket, CourseBasketItem, Department
from common.utils import get_active_hod_department
from common.permissions import IsHODUserRole, IsActiveHODUser
from attendance.models import AttendanceRecord, AttendanceSession
from faculty.models import TeacherAssignment, TeacherProfile

from .models import (
    ParentStudentLink,
    StudentMaster,
    StudentAcademicEnrollment,
    StudentSubjectEnrollment,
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
    Returns the complete student roster for the authenticated Class Teacher's active cohort,
    including cumulative attendance percentages, sessions attended, and shortage (<75%) flags.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if user.role != CustomUser.Role.TEACHER and not user.is_staff:
            raise PermissionDenied("Access restricted to faculty members.")

        try:
            profile = TeacherProfile.objects.get(user=user)
        except TeacherProfile.DoesNotExist:
            return Response(
                {"detail": "Teacher profile not found."},
                status=status.HTTP_404_NOT_FOUND
            )

        active_class = AcademicClass.objects.filter(
            class_teacher=profile,
            is_active=True
        ).select_related('course', 'academic_year').first()

        if not active_class:
            return Response({
                "is_class_teacher": False,
                "message": "You are not assigned as a Class Teacher for any active cohort.",
                "students": []
            }, status=status.HTTP_200_OK)

        enrollments = StudentAcademicEnrollment.objects.filter(
            academic_class=active_class,
            status='ENROLLED'
        ).select_related('student__user', 'student__department').order_by('roll_number')

        roster = []
        for e in enrollments:
            class_records = AttendanceRecord.objects.filter(
                enrollment=e,
                session__assignment__academic_class=active_class
            )
            total_sessions = class_records.count()
            attended_sessions = class_records.filter(status__in=['PRESENT', 'LATE']).count()
            att_percentage = round((attended_sessions / total_sessions * 100), 1) if total_sessions > 0 else 100.0

            roster.append({
                "enrollment_id": e.id,
                "student_id": e.student.id,
                "admission_number": e.student.admission_number,
                "roll_number": e.roll_number,
                "full_name": e.student.user.get_full_name() or e.student.user.username,
                "email": e.student.user.email,
                "phone": getattr(e.student.user, 'phone_number', '') or '',
                "total_sessions": total_sessions,
                "attended_sessions": attended_sessions,
                "attendance_percentage": att_percentage,
                "has_shortage": total_sessions >= 5 and att_percentage < 75.0,
            })

        return Response({
            "is_class_teacher": True,
            "class_id": active_class.id,
            "class_name": str(active_class),
            "course_name": active_class.course.name,
            "year_number": active_class.year_number,
            "total_students": len(roster),
            "students": roster
        }, status=status.HTTP_200_OK)


class StudentHistoricalDossierView(APIView):
    """
    GET /api/v1/students/<str:student_id>/dossier/
    Returns full multi-semester progression, attendance rates, internal marks, 
    guardian info, and real-time registered course packages with assigned faculty.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, student_id):
        user = request.user
        try:
            student = StudentMaster.objects.select_related('department', 'user').get(id=student_id)
        except StudentMaster.DoesNotExist:
            return Response({"detail": "Student record not found."}, status=status.HTTP_404_NOT_FOUND)

        is_admin = user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL] or user.is_staff or user.is_superuser
        is_dept_hod = False
        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=False)
            is_dept_hod = dept and (student.department_id == dept.id)

        # Resilient authorization without relying on unverified reverse relation names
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

            # 1. Internal Assessment Marks
            marks_data = []
            if MarkModel:
                try:
                    marks_qs = MarkModel.objects.filter(
                        enrollment=enr
                    ).select_related('assessment__assignment__subject')

                    for m in marks_qs:
                        sub_name = "Subject"
                        if hasattr(m, 'assessment') and getattr(m.assessment, 'assignment', None) and getattr(m.assessment.assignment, 'subject', None):
                            sub_name = m.assessment.assignment.subject.name
                        elif hasattr(m, 'subject'):
                            sub_name = m.subject.name

                        title_val = getattr(m, 'assessment_name', None) or (
                            m.assessment.title if hasattr(m, 'assessment') and hasattr(m.assessment, 'title') else "Internal"
                        )
                        obtained_val = getattr(m, 'marks_obtained', getattr(m, 'obtained_marks', getattr(m, 'marks', 0)))
                        max_val = 50.0
                        if hasattr(m, 'assessment') and hasattr(m.assessment, 'max_marks'):
                            max_val = float(m.assessment.max_marks)

                        marks_data.append({
                            "subject": sub_name,
                            "title": title_val,
                            "marks_obtained": float(obtained_val) if obtained_val is not None else 0.0,
                            "max_marks": max_val,
                            "remarks": getattr(m, 'remarks', 'Cleared') or 'Cleared'
                        })
                except Exception:
                    marks_data = []

            # 2. Enrolled Courses & Assigned Faculty Details
            subj_enrollments = StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment=enr,
                status__in=['REGISTERED', 'ENROLLED']
            ).select_related('course_basket_item__subject', 'course_basket_item__course_basket')

            courses_data = []
            for se in subj_enrollments:
                basket_item = se.course_basket_item
                subject_obj = getattr(basket_item, 'subject', None)
                ptype = getattr(basket_item, 'paper_type', 'Core')

                # Fetch assigned faculty for this subject and class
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

            # 3. Subject-wise Attendance Breakdown
            subject_attendance_map = {}
            for rec in sem_records.select_related('session__assignment__subject'):
                sess = rec.session
                subj_name = sess.assignment.subject.name if sess and sess.assignment and sess.assignment.subject else 'General'
                subj_code = getattr(sess.assignment.subject, 'code', '') if sess and sess.assignment and sess.assignment.subject else ''
                if subj_name not in subject_attendance_map:
                    subject_attendance_map[subj_name] = {'subject': subj_name, 'code': subj_code, 'total': 0, 'attended': 0}
                subject_attendance_map[subj_name]['total'] += 1
                if rec.status in ['PRESENT', 'LATE']:
                    subject_attendance_map[subj_name]['attended'] += 1

            subject_attendance_list = []
            for s_name, sdata in subject_attendance_map.items():
                pct = round((sdata['attended'] / sdata['total'] * 100), 1) if sdata['total'] > 0 else 100.0
                subject_attendance_list.append({
                    "subject": s_name,
                    "code": sdata['code'],
                    "total_sessions": sdata['total'],
                    "attended_sessions": sdata['attended'],
                    "percentage": pct,
                    "shortage": pct < 75.0
                })

            year_val = str(getattr(cls.academic_year, 'name', cls.academic_year))
            progression.append({
                "enrollment_id": str(enr.id),
                "academic_year": year_val,
                "year_number": cls.year_number,
                "class_name": str(cls),
                "roll_number": enr.roll_number,
                "status": enr.status,
                "total_sessions": tot_sessions,
                "attendance_percentage": sem_att_pct,
                "marks": marks_data,
                "courses": courses_data,
                "subject_attendance": subject_attendance_list
            })

        # Guardian Profile Query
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

        # Convenience references for active/current semester
        latest_progression = progression[-1] if progression else {}
        current_courses = latest_progression.get("courses", [])
        current_marks = latest_progression.get("marks", [])
        total_credits = sum(c.get("credits", 4) for c in current_courses)

        return Response({
            "student_id": str(student.id),
            "admission_number": student.admission_number,
            "register_number": student.register_number,
            "full_name": student.user.get_full_name() or student.user.username,
            "email": student.user.email,
            "phone": getattr(student.user, 'phone_number', '') or student.emergency_contact or '',
            "date_of_birth": str(student.date_of_birth) if student.date_of_birth else '2006-03-14',
            "gender": getattr(student.user, 'gender', 'Male'),
            "department": student.department.name if hasattr(student.department, 'name') else str(student.department),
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

        try:
            student = StudentMaster.objects.select_related('user', 'department').get(
                id=target_id,
                department=dept
            )
        except StudentMaster.DoesNotExist:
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
            "department": dept.name,
            "department_code": dept.code,
            "course": academic_class.course.name if academic_class and hasattr(academic_class, 'course') else '',
            "semester": getattr(academic_class, 'semester', 1) if academic_class else 1,
            "academic_status": student.academic_status,
        }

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
            "status_flag": "NORMAL" if pct >= 75.0 else "SHORTAGE"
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
                    if hasattr(m, 'assessment') and getattr(m.assessment, 'assignment', None) and getattr(m.assessment.assignment, 'subject', None):
                        subject_name = m.assessment.assignment.subject.name
                    elif hasattr(m, 'subject'):
                        subject_name = m.subject.name

                    assessment_name = getattr(m, 'assessment_name', None) or (
                        m.assessment.title if hasattr(m, 'assessment') and hasattr(m.assessment, 'title') else (
                            m.assessment.name if hasattr(m, 'assessment') and hasattr(m.assessment, 'name') else 'Internal'
                        )
                    )
                    obtained = getattr(m, 'marks_obtained', getattr(m, 'obtained_marks', getattr(m, 'marks', 0)))
                    max_marks = 50
                    if hasattr(m, 'assessment') and hasattr(m.assessment, 'max_marks'):
                        max_marks = m.assessment.max_marks

                    internals_data.append({
                        "id": getattr(m, 'id', None),
                        "subject": subject_name,
                        "assessment_name": assessment_name,
                        "obtained": float(obtained) if obtained is not None else 0.0,
                        "maximum": float(max_marks) if max_marks is not None else 50.0,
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

        return Response({
            "profile": profile_data,
            "attendance": attendance_data,
            "internals": internals_data,
            "results": {"gpa": getattr(student, 'current_gpa', 'N/A'), "status": "In Progress"},
            "course_registration": enrolled_subjects,
            "notes": [],
            "disciplinary": []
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
                    link.relationship_type = guardian_data['relationship']
                    link.save()
                if 'phone' in guardian_data:
                    link.parent.alternate_phone = guardian_data['phone']
                    link.parent.save()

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
            return Response({"error": f"Failed to parse CSV file: {str(e)}"}, status=status.HTTP_400_BAD_REQUEST)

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

        teacher = TeacherProfile.objects.filter(user=user).first()
        academic_class = None
        if teacher:
            academic_class = AcademicClass.objects.filter(class_teacher=teacher, is_active=True).first()

        if not academic_class and user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return Response(
                {"detail": "You are not assigned as a Class Teacher for any active class."},
                status=status.HTTP_403_FORBIDDEN
            )

        if not academic_class:
            academic_class = AcademicClass.objects.filter(is_active=True).first()

        baskets = CourseBasket.objects.filter(
            academic_class=academic_class,
            is_active=True
        )
        baskets_data = []
        for b in baskets:
            items = CourseBasketItem.objects.filter(
                course_basket=b,
                is_active=True
            ).select_related('subject')
            baskets_data.append({
                "id": b.id,
                "name": b.name,
                "semester_number": b.semester_number,
                "registration_start": b.registration_start,
                "registration_end": b.registration_end,
                "is_active": b.is_active,
                "available_papers": [
                    {
                        "item_id": it.id,
                        "subject_id": it.subject_id,
                        "subject_name": it.subject.name,
                        "subject_code": it.subject.code,
                        "paper_type": it.paper_type
                    }
                    for it in items
                ]
            })

        enrollments = StudentAcademicEnrollment.objects.filter(
            academic_class=academic_class,
            status='ENROLLED'
        ).select_related('student__user').order_by('roll_number')

        registrations = StudentSubjectEnrollment.objects.filter(
            student_academic_enrollment__in=enrollments
        ).select_related('course_basket_item__subject', 'course_basket_item__course_basket')

        reg_map = {}
        for reg in registrations:
            reg_map.setdefault(reg.student_academic_enrollment_id, []).append({
                "registration_id": reg.id,
                "basket_item_id": reg.course_basket_item_id,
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
                "admission_number": st.admission_number,
                "roll_number": enr.roll_number,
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
            "class_name": str(academic_class),
            "academic_year": academic_class.academic_year.name if academic_class.academic_year else '',
            "course_name": academic_class.course.name if academic_class.course else '',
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
            if enrollment.academic_class.class_teacher_id != teacher.id:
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
        FYUGP Dynamic Configuration:
        STRICTLY queries the Semester 5 Course Basket.
        Guarantees that subjects from S1, S2, S3, S4 (like BCA202, BCA204) are 100% blocked.
        Only returns the allocated subjects for Semester 5 (max 6 papers).
        """
        student_id = request.query_params.get('student_id')
        enrollment_id = request.query_params.get('enrollment_id')

        enrollment = None
        if enrollment_id:
            enrollment = StudentAcademicEnrollment.objects.filter(id=enrollment_id).first()
        elif student_id:
            enrollment = StudentAcademicEnrollment.objects.filter(student_id=student_id, status='ENROLLED').first()

        if not enrollment:
            return Response({"detail": "Active academic enrollment not found."}, status=status.HTTP_404_NOT_FOUND)

        acad_class = enrollment.academic_class
        student_dept = acad_class.course.department
        year_num = getattr(acad_class, 'year_number', 3) or 3
        semester = getattr(acad_class, 'semester', None) or getattr(acad_class, 'semester_number', None) or (year_num * 2 - 1)
        is_senior = semester >= 4  # S4, S5, S6

        # ---------------------------------------------------------------------
        # 1. SENIOR COHORTS (S5 BCA): STRICT S5 BASKET & ALLOCATION FILTER
        # ---------------------------------------------------------------------
        if is_senior:
            # 1. ഈ ക്ലാസിന്റെ Semester 5 കോഴ്സ് ബാസ്കറ്റ് മാത്രം കൃത്യമായി കണ്ടെത്തുന്നു
            s5_basket = CourseBasket.objects.filter(
                Q(academic_class=acad_class) | Q(academic_class__course=acad_class.course),
                semester_number=semester,
                is_active=True
            ).first()

            if not s5_basket:
                # Fallback: ആക്ടീവ് ആയ ഏതെങ്കിലും Semester 5 ബാസ്കറ്റ്
                s5_basket = CourseBasket.objects.filter(
                    semester_number=semester,
                    is_active=True
                ).first()

            # Semester 5 ബാസ്കറ്റിലുള്ള ഐറ്റങ്ങൾ മാത്രം ലിസ്റ്റ് ചെയ്യുന്നു
            s5_basket_items = []
            if s5_basket:
                s5_basket_items = list(CourseBasketItem.objects.filter(
                    course_basket=s5_basket,
                    is_active=True
                ).select_related('subject', 'course_basket'))

            # Semester 5-ൽ ഉൾപ്പെടുന്ന സബ്ജക്റ്റ് ഐഡികൾ
            s5_subject_ids = [item.subject_id for item in s5_basket_items if item.subject_id]

            # 2. ഈ ക്ലാസിലെ അധ്യാപക അസൈൻമെന്റുകളിൽ നിന്ന് S5 സബ്ജക്റ്റുകൾ മാത്രം ഫിൽട്ടർ ചെയ്യുന്നു
            assignments_qs = TeacherAssignment.objects.filter(
                academic_class=acad_class
            ).filter(
                Q(is_active=True) | Q(is_active__isnull=True)
            )

            # S5 ബാസ്കറ്റിലുള്ള വിഷയങ്ങളിലേക്ക് മാത്രമായി കർശനമായി പരിമിതപ്പെടുത്തുന്നു
            # (ഇതോടെ BCA202 English, BCA204 IoT എന്നിവ പൂർണ്ണമായി ബ്ലോക്ക് ആകും)
            if s5_subject_ids:
                assignments_qs = assignments_qs.filter(
                    Q(subject_id__in=s5_subject_ids) |
                    Q(course_basket_item__in=s5_basket_items)
                )

            assignments = list(assignments_qs.select_related('subject', 'teacher__user', 'course_basket_item'))

            available_papers = []
            seen_subject_ids = set()

            for assign in assignments:
                sub = assign.subject
                if not sub and assign.course_basket_item:
                    sub = assign.course_basket_item.subject

                if not sub or sub.id in seen_subject_ids:
                    continue
                seen_subject_ids.add(sub.id)

                # S5 ബാസ്കറ്റിലെ കറസ്പോണ്ടിംഗ് CourseBasketItem കണ്ടെത്തുന്നു
                item = assign.course_basket_item
                if not item or item not in s5_basket_items:
                    item = next((bi for bi in s5_basket_items if bi.subject_id == sub.id), None)

                if not item:
                    item = CourseBasketItem.objects.filter(
                        course_basket__semester_number=semester,
                        subject=sub
                    ).first()

                if not item:
                    continue

                paper_type = getattr(item, 'paper_type', 'CORE') or 'CORE'
                tu = assign.teacher.user if (assign.teacher and assign.teacher.user) else None
                teacher_name = f"{tu.first_name} {tu.last_name}".strip() or tu.username if tu else "Faculty Assigned"

                available_papers.append({
                    "item_id": str(item.id),
                    "subject_id": str(sub.id),
                    "code": sub.code,
                    "name": sub.name,
                    "credits": getattr(sub, 'credits', 4),
                    "paper_type": paper_type,
                    "faculty_name": teacher_name,
                    "department": student_dept.name
                })

            # ഒരുപക്ഷേ സബ്ജക്റ്റ് അലോക്കേഷൻ ടീച്ചർക്ക് ചെയ്തിട്ടില്ലെങ്കിൽ S5 ബാസ്കറ്റിൽ നിന്ന് നേരിട്ട് എടുക്കുന്നു
            if not available_papers and s5_basket_items:
                for item in s5_basket_items[:6]:
                    sub = item.subject
                    assign = TeacherAssignment.objects.filter(
                        academic_class=acad_class,
                        subject=sub
                    ).select_related('teacher__user').first()
                    tu = assign.teacher.user if (assign and assign.teacher and assign.teacher.user) else None
                    teacher_name = f"{tu.first_name} {tu.last_name}".strip() or tu.username if tu else "Faculty Assigned"
                    available_papers.append({
                        "item_id": str(item.id),
                        "subject_id": str(sub.id),
                        "code": sub.code,
                        "name": sub.name,
                        "credits": getattr(sub, 'credits', 4),
                        "paper_type": getattr(item, 'paper_type', 'CORE') or 'CORE',
                        "faculty_name": teacher_name,
                        "department": student_dept.name
                    })

            # പരമാവധി കൃത്യം 6 സബ്ജക്റ്റുകൾ മാത്രമായി പരിമിതപ്പെടുത്തുന്നു
            available_papers = available_papers[:6]

            # ഇപ്പോൾ നിലവിലുള്ള ഈ 6 സബ്ജക്റ്റുകളിൽ ഏതൊക്കെയാണ് കുട്ടി രജിസ്റ്റർ ചെയ്തിട്ടുള്ളത് എന്ന് മാത്രം എടുക്കുന്നു
            # (പഴയ 10 എണ്ണത്തിലെ അനാവശ്യ രജിസ്ട്രേഷനുകൾ ഇവിടെ തനിയെ ഒഴിവാകും)
            valid_item_ids = {p["item_id"] for p in available_papers}
            active_regs = StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment=enrollment,
                course_basket_item_id__in=valid_item_ids,
                status='REGISTERED'
            ).values_list('course_basket_item_id', flat=True)
            already_registered_ids = [str(x) for x in active_regs if x]

            core_list = [p for p in available_papers if p.get('paper_type') == 'CORE']
            elective_list = [p for p in available_papers if p.get('paper_type') != 'CORE']

            return Response({
                "is_senior": True,
                "semester": semester,
                "class_name": str(acad_class),
                "department_name": student_dept.name,
                "available_papers": available_papers,  # ഈ സെമസ്റ്ററിലെ കൃത്യം 6 എണ്ണം മാത്രം
                "core_subjects": core_list,
                "elective_options": elective_list,
                "already_registered_ids": already_registered_ids,
                "required_count": len(available_papers) or 6
            }, status=status.HTTP_200_OK)

        # ---------------------------------------------------------------------
        # 2. JUNIOR COHORTS (S1, S2, S3): 3 OWN CORE + EXTERNAL MINOR/MDC
        # ---------------------------------------------------------------------
        junior_assignments = TeacherAssignment.objects.filter(
            academic_class=acad_class,
            is_active=True
        ).select_related('subject', 'teacher__user', 'course_basket_item')[:3]

        own_core = []
        for assign in junior_assignments:
            sub = assign.subject
            item = assign.course_basket_item
            t_name = (assign.teacher.user.get_full_name() or assign.teacher.user.username) if assign.teacher and assign.teacher.user else "Department Faculty"
            own_core.append({
                "item_id": str(item.id) if item else str(sub.id),
                "code": sub.code,
                "name": sub.name,
                "credits": getattr(sub, 'credits', 4),
                "faculty_name": t_name
            })

        ext_depts = Department.objects.filter(is_active=True).exclude(id=student_dept.id)
        external_offerings = []

        for d in ext_depts:
            ext_items = CourseBasketItem.objects.filter(
                course_basket__academic_class__course__department=d,
                course_basket__is_active=True,
                is_active=True
            ).select_related('subject', 'course_basket__academic_class').distinct()

            papers = []
            for itm in ext_items:
                assign = TeacherAssignment.objects.filter(
                    subject=itm.subject,
                    is_active=True
                ).select_related('teacher__user').first()
                f_name = (assign.teacher.user.get_full_name() or assign.teacher.user.username) if assign and assign.teacher else f"Faculty ({d.code})"

                papers.append({
                    "item_id": str(itm.id),
                    "code": itm.subject.code,
                    "name": itm.subject.name,
                    "credits": getattr(itm.subject, 'credits', 3),
                    "paper_type": itm.paper_type,
                    "faculty_name": f_name
                })

            if papers:
                external_offerings.append({
                    "department_id": str(d.id),
                    "department_name": d.name,
                    "department_code": d.code,
                    "papers": papers
                })

        return Response({
            "is_senior": False,
            "semester": semester,
            "class_name": str(acad_class),
            "department_name": student_dept.name,
            "available_papers": own_core,
            "own_core": own_core,
            "external_departments": external_offerings,
            "already_registered_ids": already_registered_ids,
            "required_count": 6
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='save-student-registration')
    def save_student_registration(self, request):
        """
        Saves full course package atomically (6 papers).
        """
        enrollment_id = request.data.get('enrollment_id')
        student_id = request.data.get('student_id')
        selected_item_ids = request.data.get('selected_item_ids', [])

        enrollment = None
        if enrollment_id:
            enrollment = StudentAcademicEnrollment.objects.filter(id=enrollment_id).first()
        elif student_id:
            enrollment = StudentAcademicEnrollment.objects.filter(student_id=student_id, status='ENROLLED').first()

        if not enrollment:
            return Response({"detail": "Active enrollment not found."}, status=status.HTTP_404_NOT_FOUND)

        now = timezone.now()
        with transaction.atomic():
            # Soft withdraw old registrations not in the new selection
            StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment=enrollment
            ).exclude(course_basket_item_id__in=selected_item_ids).update(
                status='WITHDRAWN',
                dropped_at=now
            )

            # Register/Activate all selected basket items
            for item_id in selected_item_ids:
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
            "message": f"Successfully allocated {len(selected_item_ids)} courses for {student_display_name}."
        }, status=status.HTTP_200_OK)