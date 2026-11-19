import logging
from decimal import Decimal
import secrets
import string
import uuid
from datetime import timedelta

logger = logging.getLogger(__name__)

from django.apps import apps
from django.db import transaction
from django.db.models import Q, Count, Avg, F, Max
from django.utils import timezone
from django.shortcuts import render, get_object_or_404

from rest_framework import viewsets, status, exceptions, generics
from rest_framework.views import APIView, PermissionDenied
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.filters import SearchFilter
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser

from grading.models import Assessment
from common.permissions import IsAdminUserRole, IsHODUserRole
from common.utils import get_active_hod_department, ensure_hod_teacher_profile
from common.models import AuditLog

from accounts.models import CustomUser
from academics.models import (
    Subject,
    AcademicClass,
    Department,
    DepartmentHODAssignment,
    CourseBasket,
    CourseBasketItem,
)
from students.models import (
    StudentFine,
    StudentMaster,
    StudentAcademicEnrollment,
    StudentSubjectEnrollment,
    StudentLeaveRequest,
)
from notifications.models import Notification
from attendance.models import AttendanceSession, AttendanceRecord
from timetable.models import TimetableSlot

from .models import SubjectNote, TeacherProfile, TeacherAssignment, ClassTeacherAssignment
from .serializers import (
    TeacherProfileSerializer,
    TeacherAssignmentSerializer,
    FacultyMemberSerializer,
    ClassTeacherAssignmentSerializer,
)


def resolve_safe_hod_department(user):
    """
    Safely resolves the department an HOD leads or belongs to without
    triggering FieldErrors on CustomUser.
    """
    if not user or not user.is_authenticated:
        return None
    try:
        dept = get_active_hod_department(user, raise_exception=False)
        if dept:
            return dept
    except Exception:
        pass

    if hasattr(user, 'headed_departments') and user.headed_departments.exists():
        return user.headed_departments.first()

    profile = getattr(user, 'teacher_profile', None)
    if profile and getattr(profile, 'department', None):
        return profile.department

    return None


# =============================================================================
# CLASS TEACHER ASSIGNMENT & FACULTY PROFILES API (HOD PORTAL)
# =============================================================================

class FacultyProfileListView(generics.ListAPIView):
    """
    GET /api/v1/faculty/profiles/
    Returns active faculty members scoped to the HOD's department.
    """
    permission_classes = [IsAuthenticated]
    serializer_class = FacultyMemberSerializer

    def get_queryset(self):
        user = self.request.user
        qs = CustomUser.objects.filter(role=CustomUser.Role.TEACHER, is_active=True).order_by('first_name', 'last_name')

        if user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            if dept:
                qs = qs.filter(Q(teacher_profile__department=dept) | Q(headed_departments=dept)).distinct()

        return qs


def sync_batch_class_teachers(dept=None):
    """
    Ensures that within each (course, academic_year) cohort batch, all AcademicClass records
    share the active ClassTeacherAssignment and class_teacher.
    """
    from academics.models import AcademicClass
    from faculty.models import ClassTeacherAssignment

    base_qs = AcademicClass.objects.all()
    if dept:
        base_qs = base_qs.filter(course__department=dept)

    # Use order_by() before distinct() to prevent Meta.ordering from breaking distinct on specific fields
    batches = base_qs.order_by().values('course_id', 'academic_year_id').distinct()

    for b in batches:
        course_id, ay_id = b['course_id'], b['academic_year_id']
        classes = list(AcademicClass.objects.filter(
            course_id=course_id,
            academic_year_id=ay_id
        ).select_related('class_teacher__user'))

        if len(classes) <= 1:
            for c in classes:
                if c.class_teacher and getattr(c.class_teacher, 'user', None):
                    ClassTeacherAssignment.objects.get_or_create(
                        academic_class=c,
                        defaults={'faculty': c.class_teacher.user}
                    )
            continue

        active_teacher_profile = None
        active_faculty_user = None

        # Check AcademicClass.class_teacher
        for c in classes:
            if c.class_teacher and getattr(c.class_teacher, 'user', None):
                active_teacher_profile = c.class_teacher
                active_faculty_user = c.class_teacher.user
                break

        # Check ClassTeacherAssignment if not found
        if not active_faculty_user:
            cta = ClassTeacherAssignment.objects.filter(
                academic_class__in=classes
            ).select_related('faculty__teacher_profile').first()
            if cta and cta.faculty:
                active_faculty_user = cta.faculty
                active_teacher_profile = getattr(cta.faculty, 'teacher_profile', None)

        if active_faculty_user:
            for c in classes:
                ClassTeacherAssignment.objects.update_or_create(
                    academic_class=c,
                    defaults={'faculty': active_faculty_user}
                )
                if active_teacher_profile and c.class_teacher != active_teacher_profile:
                    AcademicClass.objects.filter(pk=c.pk).update(class_teacher=active_teacher_profile)
                    c.class_teacher = active_teacher_profile


class ClassTeacherAssignmentView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        try:
            dept = None
            if user.role == CustomUser.Role.HOD:
                dept = resolve_safe_hod_department(user)
                if not dept:
                    return Response([], status=status.HTTP_200_OK)

            # Auto-inherit & sync class teachers batch-wide across all configured semesters
            sync_batch_class_teachers(dept=dept)

            qs = ClassTeacherAssignment.objects.select_related('academic_class__course__department', 'faculty')
            if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
                assignments = qs.all()
            elif user.role == CustomUser.Role.HOD:
                assignments = qs.filter(academic_class__course__department=dept)
            elif user.role == CustomUser.Role.TEACHER:
                assignments = qs.filter(faculty=user)
            else:
                raise PermissionDenied("You are not authorized to view class teacher assignments.")

            serializer = ClassTeacherAssignmentSerializer(assignments, many=True)
            return Response(serializer.data, status=status.HTTP_200_OK)
        except PermissionDenied:
            raise
        except Exception:
            return Response([], status=status.HTTP_200_OK)

    def post(self, request):
        user = request.user
        if user.role not in [CustomUser.Role.HOD, CustomUser.Role.ADMIN]:
            raise PermissionDenied("Only HODs and Institutional Admins can assign class teachers.")

        academic_class_id = request.data.get('academic_class_id')
        faculty_id = str(request.data.get('faculty_id', '')).strip()

        if not academic_class_id or not faculty_id:
            return Response(
                {"detail": "Both academic_class_id and faculty_id are required."},
                status=status.HTTP_400_BAD_REQUEST
            )

        try:
            academic_class = None
            if str(academic_class_id).isdigit():
                academic_class = AcademicClass.objects.filter(id=int(academic_class_id)).select_related('course__department').first()
            if not academic_class:
                academic_class = AcademicClass.objects.filter(id=academic_class_id).select_related('course__department').first()

            if not academic_class:
                return Response({"detail": "Academic Class not found."}, status=status.HTTP_404_NOT_FOUND)

            if user.role == CustomUser.Role.HOD:
                dept = resolve_safe_hod_department(user)
                if not dept or academic_class.course.department_id != dept.id:
                    raise PermissionDenied("You cannot assign class teachers for cohorts outside your department.")

            faculty_user = None
            teacher_profile = None

            if faculty_id.isdigit():
                teacher_profile = TeacherProfile.objects.filter(id=int(faculty_id)).select_related('user').first()
                if teacher_profile:
                    faculty_user = teacher_profile.user

            if not faculty_user:
                try:
                    uuid_obj = uuid.UUID(faculty_id)
                    faculty_user = CustomUser.objects.filter(id=uuid_obj).first()
                    if faculty_user:
                        teacher_profile = TeacherProfile.objects.filter(user=faculty_user).first()
                except ValueError:
                    pass

            if not faculty_user:
                return Response(
                    {"detail": f"Faculty record #{faculty_id} could not be resolved to a valid teacher."},
                    status=status.HTTP_400_BAD_REQUEST
                )

            with transaction.atomic():
                # 1. Update/create for target class
                assignment, created = ClassTeacherAssignment.objects.update_or_create(
                    academic_class=academic_class,
                    defaults={'faculty': faculty_user}
                )

                if teacher_profile and hasattr(academic_class, 'class_teacher'):
                    academic_class.class_teacher = teacher_profile
                    academic_class.save(update_fields=['class_teacher'])

                # 2. Sync Class Teacher batch-wide across ALL semesters of this (course, academic_year)
                sibling_classes = AcademicClass.objects.filter(
                    course_id=academic_class.course_id,
                    academic_year_id=academic_class.academic_year_id
                ).exclude(pk=academic_class.pk)

                for sib in sibling_classes:
                    ClassTeacherAssignment.objects.update_or_create(
                        academic_class=sib,
                        defaults={'faculty': faculty_user}
                    )
                    if teacher_profile and hasattr(sib, 'class_teacher'):
                        sib.class_teacher = teacher_profile
                        sib.save(update_fields=['class_teacher'])

            faculty_name = faculty_user.get_full_name() or faculty_user.username
            desig = getattr(teacher_profile, 'designation', 'Assistant Professor') if teacher_profile else 'Assistant Professor'

            return Response({
                "id": assignment.id,
                "academic_class": academic_class.id,
                "class_name": str(academic_class),
                "faculty_id": str(faculty_user.id),
                "faculty_name": faculty_name,
                "designation": desig,
                "status": "Assigned",
                "message": f"Successfully assigned {faculty_name} as Class Teacher across this batch."
            }, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)

        except Exception as err:
            logger.error("Class teacher assignment database error: %s", err, exc_info=True)
            return Response(
                {"detail": "A database error occurred while processing the assignment."},
                status=status.HTTP_400_BAD_REQUEST
            )


# =============================================================================
# HOD DASHBOARD & FACULTY WORKLOAD VIEWS
# =============================================================================

class HODDepartmentCodeUpdateView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        dept = resolve_safe_hod_department(request.user)
        if not dept:
            return Response(
                {"detail": "You are not an active HOD for any department."},
                status=status.HTTP_403_FORBIDDEN
            )
        return Response({
            "department_id": dept.id,
            "department_name": dept.name,
            "code": dept.code
        }, status=status.HTTP_200_OK)

    def post(self, request):
        dept = resolve_safe_hod_department(request.user)
        if not dept:
            return Response(
                {"detail": "You are not authorized to update department codes."},
                status=status.HTTP_403_FORBIDDEN
            )

        new_code = request.data.get('code', '').strip().upper()
        if not new_code:
            return Response(
                {"code": "Verification code cannot be empty."},
                status=status.HTTP_400_BAD_REQUEST
            )

        collision = Department.objects.filter(code__iexact=new_code, is_active=True).exclude(id=dept.id).first()
        if collision:
            return Response(
                {"code": f"The code '{new_code}' is already used by '{collision.name}'."},
                status=status.HTTP_400_BAD_REQUEST
            )

        dept.code = new_code
        dept.save(update_fields=['code', 'updated_at'] if hasattr(Department, 'updated_at') else ['code'])

        return Response({
            "message": f"Department verification code updated to '{dept.code}'.",
            "department_id": dept.id,
            "department_name": dept.name,
            "code": dept.code
        }, status=status.HTTP_200_OK)


class HODDashboardSummaryView(APIView):
    permission_classes = [IsAuthenticated, IsHODUserRole]

    def get(self, request):
        user = request.user
        today = timezone.localdate()

        dept = resolve_safe_hod_department(user)
        if not dept:
            return Response({"detail": "Active HOD department could not be resolved."}, status=status.HTTP_403_FORBIDDEN)

        teachers_qs = TeacherProfile.objects.filter(department=dept).select_related('user')
        total_teachers = teachers_qs.count()
        if hasattr(TeacherProfile, 'is_active'):
            active_teachers = teachers_qs.filter(is_active=True).count()
        else:
            active_teachers = teachers_qs.filter(user__account_status='ACTIVE').count()

        if getattr(dept, 'is_language_department', False):
            from students.models import StudentSubjectEnrollment
            lang_student_ids = set(StudentSubjectEnrollment.objects.filter(
                course_basket_item__subject__course__department=dept,
                status=StudentSubjectEnrollment.Status.REGISTERED
            ).values_list('student_academic_enrollment__student_id', flat=True))
            teacher_student_ids = set(StudentSubjectEnrollment.objects.filter(
                course_basket_item__teacher_assignments__teacher__department=dept,
                status=StudentSubjectEnrollment.Status.REGISTERED
            ).values_list('student_academic_enrollment__student_id', flat=True))
            all_lang_ids = lang_student_ids | teacher_student_ids
            total_students = len(all_lang_ids)
        else:
            students_qs = StudentMaster.objects.filter(department=dept)
            if hasattr(StudentMaster, 'academic_status'):
                total_students = students_qs.filter(academic_status='ACTIVE').count()
            elif hasattr(StudentMaster, 'is_active'):
                total_students = students_qs.filter(is_active=True).count()
            else:
                total_students = students_qs.count()

        subjects_qs = (
            Subject.objects.filter(course__department=dept)
            if hasattr(Subject, 'course')
            else Subject.objects.filter(department=dept)
        )
        total_subjects = subjects_qs.count()

        pending_teachers_qs = (
            TeacherProfile.objects.filter(
                department=dept,
                user__account_status='PENDING'
            ).select_related('user').order_by('-created_at')
            if hasattr(TeacherProfile, 'created_at')
            else TeacherProfile.objects.filter(
                department=dept,
                user__account_status='PENDING'
            ).select_related('user')
        )

        cross_dept_pending_count = TeacherAssignment.objects.filter(
            teacher__department=dept,
            approval_status='PENDING'
        ).count()

        pending_count = pending_teachers_qs.count() + cross_dept_pending_count

        pending_items = []
        for p in pending_teachers_qs[:5]:
            pending_items.append({
                "id": str(p.user.id),
                "request_type": "Teacher registration",
                "submitted_by": p.user.get_full_name() or p.user.username,
                "meta": f"Application · {p.created_at.strftime('%b %d') if hasattr(p, 'created_at') and p.created_at else 'Recent'}",
                "status": "New"
            })

        for ta in TeacherAssignment.objects.filter(
            teacher__department=dept,
            approval_status='PENDING'
        ).select_related(
            'teacher__user',
            'academic_class__course__department',
            'subject',
            'course_basket_item'
        )[:5]:
            req_dept = (
                ta.academic_class.course.department.name
                if (ta.academic_class and ta.academic_class.course and ta.academic_class.course.department)
                else "External Department"
            )
            sub_code = ta.subject.code if ta.subject else (ta.course_basket_item.code if ta.course_basket_item else "Paper")
            t_name = ta.teacher.user.get_full_name() or ta.teacher.user.username
            pending_items.append({
                "id": str(ta.id),
                "request_type": f"Cross-Dept Teaching ({sub_code})",
                "submitted_by": f"{t_name} (Requested by {req_dept})",
                "meta": f"Teaching Request · {ta.created_at.strftime('%b %d') if hasattr(ta, 'created_at') and ta.created_at else 'Recent'}",
                "status": "Pending",
                "is_cross_dept": True
            })

        late_comers = []
        try:
            if getattr(dept, 'is_language_department', False):
                late_filter = (
                    Q(session__assignment__teacher__department=dept) |
                    Q(session__assignment__subject__course__department=dept)
                )
            else:
                late_filter = (
                    Q(session__assignment__academic_class__course__department=dept) |
                    Q(session__academic_class__course__department=dept) |
                    Q(enrollment__student__department=dept)
                )

            late_records = AttendanceRecord.objects.filter(
                late_filter,
                session__session_date=today,
                status='LATE'
            ).select_related(
                'enrollment__student__user',
                'enrollment__academic_class__course',
                'enrollment__academic_class__academic_year',
                'session__assignment__academic_class__course',
                'session__assignment__academic_class__academic_year',
                'session__academic_class__course',
                'session__academic_class__academic_year'
            ).order_by('-id')[:5]

            for r in late_records:
                cls_obj = r.session.academic_class or (r.session.assignment.academic_class if r.session and r.session.assignment else None) or (r.enrollment.academic_class if r.enrollment else None)
                course_code = cls_obj.course.code if cls_obj and cls_obj.course else "BCA"
                course_name = cls_obj.course.name if cls_obj and cls_obj.course else ""
                year_num = cls_obj.year_number if cls_obj and hasattr(cls_obj, 'year_number') else 1
                year_of_study = f"Year {year_num}"
                admission_batch = cls_obj.academic_year.name if cls_obj and cls_obj.academic_year else ""
                sem_num = getattr(cls_obj, 'current_semester', None) or (year_num * 2 - 1)
                semester = f"Sem {sem_num}"
                academic_class_id = cls_obj.id if cls_obj else None
                class_name = f"{course_code} {semester}" if course_code else str(cls_obj)
                cohort_display = f"{course_code} · {year_of_study} · {semester}"

                arr_time = r.late_time.strftime("%I:%M %p").lstrip('0') if r.late_time else (r.created_at.strftime("%I:%M %p").lstrip('0') if hasattr(r, 'created_at') and r.created_at else "Late")
                student_user = r.enrollment.student.user if hasattr(r, 'enrollment') and r.enrollment else None
                student_name = (student_user.get_full_name() or student_user.username) if student_user else "Student"
                display = f"{student_name} — {cohort_display} · Late at {arr_time}"

                late_comers.append({
                    "id": str(r.enrollment.student.id) if r.enrollment else str(r.id),
                    "name": student_name,
                    "course_code": course_code,
                    "course_name": course_name,
                    "class_name": class_name,
                    "year_of_study": year_of_study,
                    "admission_batch": admission_batch,
                    "semester_number": sem_num,
                    "semester": semester,
                    "cohort_display": cohort_display,
                    "academic_class_id": academic_class_id,
                    "time": arr_time,
                    "arrival_time": arr_time,
                    "late_time": r.late_time.strftime("%H:%M") if r.late_time else None,
                    "display": display
                })
        except Exception:
            pass

        semester_attendance = []
        total_records_all = 0
        present_records_all = 0
        batch_cohorts = []
        try:
            if getattr(dept, 'is_language_department', False):
                for sem_num in [1, 2, 3, 4, 5, 6]:
                    records = AttendanceRecord.objects.filter(
                        Q(session__assignment__teacher__department=dept) | Q(session__assignment__subject__course__department=dept),
                        session__assignment__course_basket_item__course_basket__semester_number=sem_num
                    )
                    tot = records.count()
                    if tot > 0:
                        pres = records.filter(status__in=['PRESENT', 'LATE']).count()
                        rate = round((pres / tot * 100), 1)
                        semester_attendance.append({
                            "label": f"Semester {sem_num}",
                            "percentage": rate
                        })
                        total_records_all += tot
                        present_records_all += pres
            else:
                # Group active cohorts by (course, admission_batch) and select ONLY the latest active semester per batch
                batches = (
                    AcademicClass.objects.filter(course__department=dept, is_active=True)
                    .order_by()
                    .values('course_id', 'academic_year_id')
                    .distinct()
                )

                for b in batches:
                    c_id, ay_id = b['course_id'], b['academic_year_id']
                    b_classes = AcademicClass.objects.filter(
                        course_id=c_id,
                        academic_year_id=ay_id,
                        is_active=True
                    ).select_related('course', 'academic_year')

                    max_b_sem = (
                        CourseBasket.objects.filter(
                            academic_class__in=b_classes,
                            is_active=True
                        ).aggregate(max_sem=Max('semester_number'))['max_sem']
                    )

                    latest_cls = None
                    if max_b_sem:
                        latest_basket = CourseBasket.objects.filter(
                            academic_class__in=b_classes,
                            semester_number=max_b_sem,
                            is_active=True
                        ).select_related('academic_class').first()
                        if latest_basket:
                            latest_cls = latest_basket.academic_class

                    if not latest_cls:
                        latest_cls = b_classes.order_by('-year_number').first()

                    if not latest_cls:
                        continue

                    latest_sem = (
                        max_b_sem or
                        getattr(latest_cls, 'current_semester', None) or
                        (latest_cls.year_number * 2 - 1 if hasattr(latest_cls, 'year_number') else 1)
                    )

                    batch_cohorts.append({
                        'class': latest_cls,
                        'batch_classes': b_classes,
                        'course': latest_cls.course,
                        'academic_year': latest_cls.academic_year,
                        'semester_number': latest_sem,
                        'year_number': latest_cls.year_number,
                    })

                # Sort cohorts by semester number ascending (e.g. S1, S3, S5)
                batch_cohorts.sort(key=lambda x: x['semester_number'])

                seen_labels = set()
                multiple_courses = len({c['course'].id for c in batch_cohorts}) > 1

                for cohort in batch_cohorts:
                    ac = cohort['class']
                    sem_num = cohort['semester_number']
                    sem_label = f"Semester {sem_num}"
                    if multiple_courses or sem_label in seen_labels:
                        sem_label = f"Semester {sem_num} ({ac.course.code})"
                    seen_labels.add(sem_label)

                    records = AttendanceRecord.objects.filter(
                        Q(session__assignment__academic_class=ac) |
                        Q(session__academic_class=ac)
                    )
                    tot = records.count()
                    pres = records.filter(status__in=['PRESENT', 'LATE']).count()
                    rate = round((pres / tot * 100), 1) if tot > 0 else 0.0

                    semester_attendance.append({
                        "id": ac.id,
                        "label": sem_label,
                        "semester_number": sem_num,
                        "batch": ac.academic_year.name if ac.academic_year else "",
                        "course_code": ac.course.code if ac.course else "",
                        "percentage": rate
                    })
                    total_records_all += tot
                    present_records_all += pres
        except Exception:
            pass

        avg_attendance = round((present_records_all / total_records_all * 100), 1) if total_records_all > 0 else 0.0

        notices = []
        try:
            notices_qs = Notification.objects.filter(recipient=user).order_by('-created_at')[:4]
            for n in notices_qs:
                notices.append({
                    "id": str(n.id),
                    "title": getattr(n, 'title', 'Department Notice'),
                    "date": n.created_at.strftime("%d-%m-%Y") if hasattr(n, 'created_at') and n.created_at else "Active"
                })
        except Exception:
            pass

        recent_activity = []
        try:
            sessions = AttendanceSession.objects.filter(
                assignment__academic_class__course__department=dept
            ).select_related(
                'assignment__academic_class',
                'assignment__teacher__user'
            ).order_by('-id')[:2]

            for s in sessions:
                cls_name = str(s.assignment.academic_class) if s.assignment and s.assignment.academic_class else "Class"
                teacher_name = s.assignment.teacher.user.get_full_name() if s.assignment and s.assignment.teacher else "Faculty"
                recent_activity.append({
                    "id": f"att-{s.id}",
                    "type": "attendance",
                    "title": f"{cls_name} attendance submitted",
                    "subtitle": f"{teacher_name} · Session {s.session_date}"
                })
        except Exception:
            pass

        for p in pending_teachers_qs[:2]:
            recent_activity.append({
                "id": f"reg-{p.id}",
                "type": "registration",
                "title": "Teacher registration received",
                "subtitle": f"{p.user.get_full_name() or p.user.username} · Awaiting review"
            })

        timetable_data = {"S1": [], "S3": [], "S5": []}
        try:
            assignments = TeacherAssignment.objects.filter(
                academic_class__course__department=dept,
                is_active=True
            ).select_related('subject', 'academic_class')

            for a in assignments:
                sem_num = getattr(a.academic_class, 'semester', None)
                if not sem_num and hasattr(a.academic_class, 'year_number'):
                    sem_num = a.academic_class.year_number * 2 - 1
                sem_key = f"S{sem_num}" if sem_num else "S1"

                if sem_key in timetable_data and len(timetable_data[sem_key]) < 5:
                    timetable_data[sem_key].append(a.subject.name)
        except Exception:
            pass

        today_attendance = {
            "total_students": 0,
            "present_today": 0,
            "absent_today": 0,
            "attendance_rate_percentage": 0.0,
            "classes": []
        }
        try:
            if getattr(dept, 'is_language_department', False) or not batch_cohorts:
                dept_active_classes = AcademicClass.objects.filter(
                    course__department=dept,
                    is_active=True
                ).order_by('year_number')
            else:
                dept_active_classes = [c['class'] for c in batch_cohorts]

            total_dept_students = 0
            total_dept_present = 0
            total_dept_absent = 0

            for ac in dept_active_classes:
                enrolled_count = StudentAcademicEnrollment.objects.filter(
                    academic_class=ac,
                    status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
                ).count()
                total_dept_students += enrolled_count

                daily_session = AttendanceSession.objects.filter(
                    academic_class=ac,
                    session_date=today,
                    session_type=AttendanceSession.SessionType.CLASS_DAILY
                ).first()

                cls_present = 0
                cls_absent = 0
                cls_recorded = False

                if daily_session:
                    cls_recorded = True
                    records = AttendanceRecord.objects.filter(session=daily_session)
                    cls_present = records.filter(status__in=['PRESENT', 'LATE']).count()
                    cls_absent = records.filter(status='ABSENT').count()
                else:
                    lecture_records = AttendanceRecord.objects.filter(
                        session__assignment__academic_class=ac,
                        session__session_date=today
                    )
                    if lecture_records.exists():
                        cls_recorded = True
                        cls_present = lecture_records.filter(status__in=['PRESENT', 'LATE']).values('enrollment_id').distinct().count()
                        cls_absent = lecture_records.filter(status='ABSENT').values('enrollment_id').distinct().count()

                total_dept_present += cls_present
                total_dept_absent += cls_absent
                cls_marked = cls_present + cls_absent
                cls_rate = round((cls_present / cls_marked * 100), 1) if cls_marked > 0 else 0.0

                today_attendance["classes"].append({
                    "class_id": ac.id,
                    "class_name": str(ac),
                    "total_students": enrolled_count,
                    "present_today": cls_present,
                    "absent_today": cls_absent,
                    "is_recorded": cls_recorded,
                    "attendance_rate_percentage": cls_rate
                })

            today_attendance["total_students"] = total_dept_students
            today_attendance["present_today"] = total_dept_present
            today_attendance["absent_today"] = total_dept_absent
            tot_dept_marked = total_dept_present + total_dept_absent
            today_attendance["attendance_rate_percentage"] = (
                round((total_dept_present / tot_dept_marked * 100), 1)
                if tot_dept_marked > 0 else 0.0
            )
        except Exception:
            pass

        return Response({
            "counts": {
                "teachers": total_teachers,
                "active_teachers": active_teachers,
                "students": total_students,
                "subjects": total_subjects,
                "pending_approvals": pending_count,
            },
            "today_attendance": today_attendance,
            "late_comers": late_comers,
            "semester_attendance": semester_attendance,
            "avg_attendance": avg_attendance,
            "pending_approvals_list": pending_items,
            "notices": notices,
            "recent_activity": recent_activity,
            "timetable": timetable_data,
            "department": {
                "id": dept.id,
                "name": dept.name,
                "code": dept.code
            },
            "department_code": dept.code
        }, status=status.HTTP_200_OK)


# =============================================================================
# PENDING TEACHER & CROSS-DEPARTMENT APPROVAL VIEWSET
# =============================================================================

class PendingTeacherApprovalViewSet(viewsets.ViewSet):
    permission_classes = [IsAuthenticated, IsHODUserRole]

    def list(self, request):
        dept = resolve_safe_hod_department(request.user)
        if not dept:
            return Response([], status=status.HTTP_200_OK)

        pending_teachers = TeacherProfile.objects.filter(
            department=dept,
            user__account_status='PENDING'
        ).select_related('user', 'department').order_by(
            '-created_at' if hasattr(TeacherProfile, 'created_at') else '-id'
        )

        data = []
        for p in pending_teachers:
            data.append({
                "id": str(p.id),
                "user_id": str(p.user.id),
                "name": p.user.get_full_name() or p.user.username,
                "email": p.user.email,
                "phone": getattr(p.user, 'phone_number', '') or '',
                "employee_id": p.employee_id,
                "qualification": getattr(p, 'qualification', '') or 'Not Provided',
                "specialization": getattr(p, 'specialization', '') or 'General',
                "applied_date": p.created_at.strftime("%d %b %Y") if hasattr(p, 'created_at') and p.created_at else "Recent",
                "status": "PENDING"
            })

        return Response(data, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'])
    def approve(self, request, pk=None):
        dept = resolve_safe_hod_department(request.user)
        try:
            teacher = TeacherProfile.objects.select_related('user').get(id=pk, department=dept)
        except TeacherProfile.DoesNotExist:
            return Response({"detail": "Pending teacher record not found in your department."}, status=status.HTTP_404_NOT_FOUND)

        with transaction.atomic():
            teacher.user.account_status = CustomUser.AccountStatus.ACTIVE
            teacher.user.is_active = True
            teacher.user.save(
                update_fields=['account_status', 'is_active', 'updated_at']
                if hasattr(CustomUser, 'updated_at')
                else ['account_status', 'is_active']
            )

            teacher.is_active = True
            teacher.save(
                update_fields=['is_active', 'updated_at']
                if hasattr(TeacherProfile, 'updated_at')
                else ['is_active']
            )

        return Response(
            {"message": f"{teacher.user.get_full_name() or teacher.user.username} approved successfully."},
            status=status.HTTP_200_OK
        )

    @action(detail=False, methods=['get'], url_path='cross-department')
    def list_cross_department_requests(self, request):
        """
        Lists allocations where teachers from THIS HOD's department are requested
        by outside departments and are currently PENDING approval.
        """
        dept = resolve_safe_hod_department(request.user)
        if not dept:
            return Response([], status=status.HTTP_200_OK)

        pending_assignments = TeacherAssignment.objects.filter(
            teacher__department=dept,
            approval_status='PENDING'
        ).select_related(
            'teacher__user',
            'teacher__department',
            'academic_class__course__department',
            'academic_class__academic_year',
            'subject',
            'course_basket_item'
        ).order_by('-id')

        data = []
        for ta in pending_assignments:
            req_dept = (
                ta.academic_class.course.department.name
                if (ta.academic_class and ta.academic_class.course and ta.academic_class.course.department)
                else "External Department"
            )
            acad_batch = (
                ta.academic_class.academic_year.name
                if (ta.academic_class and ta.academic_class.academic_year)
                else "All Batches"
            )
            class_title = (
                f"{ta.academic_class.course.name} (Year {ta.academic_class.year_number})"
                if (ta.academic_class and ta.academic_class.course)
                else "Academic Class"
            )

            data.append({
                "id": str(ta.id),
                "assignment_id": ta.id,
                "type_key": "CROSS_DEPT_FACULTY",
                "teacher_id": ta.teacher_id,
                "teacher_name": ta.teacher.user.get_full_name() or ta.teacher.user.username,
                "teacher_email": ta.teacher.user.email,
                "employee_id": ta.teacher.employee_id,
                "requesting_department": req_dept,
                "class_name": class_title,
                "academic_batch": acad_batch,
                "subject_code": ta.subject.code if ta.subject else (ta.course_basket_item.code if ta.course_basket_item else "—"),
                "subject_name": ta.subject.name if ta.subject else (ta.course_basket_item.name if ta.course_basket_item else "—"),
                "paper_type": getattr(ta.course_basket_item, 'paper_type', 'CORE') if ta.course_basket_item else 'CORE',
                "credits": getattr(ta.subject, 'credits', 4) if ta.subject else 4,
                "submitted_on": ta.created_at.strftime("%d %b %Y") if hasattr(ta, 'created_at') and ta.created_at else "Recent",
                "approval_status": "PENDING"
            })

        return Response(data, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='action-cross-department')
    def action_cross_department(self, request, pk=None):
        """
        Approve or Reject a pending cross-department faculty allocation request.
        Sends an automated notification back to the requesting department HOD.
        """
        dept = resolve_safe_hod_department(request.user)
        action_choice = request.data.get('action', 'APPROVE').upper()

        assignment = get_object_or_404(
            TeacherAssignment.objects.select_related(
                'teacher__user',
                'teacher__department',
                'subject',
                'academic_class__course__department'
            ),
            pk=pk
        )

        if dept and assignment.teacher.department_id != dept.id:
            raise PermissionDenied("You can only action requests involving faculty from your own department.")

        requesting_dept = assignment.academic_class.course.department if (assignment.academic_class and assignment.academic_class.course) else None
        teacher_full_name = assignment.teacher.user.get_full_name() or assignment.teacher.user.username
        sub_display = f"{assignment.subject.code} - {assignment.subject.name}" if assignment.subject else "assigned course"

        if action_choice == 'APPROVE':
            assignment.approval_status = 'APPROVED'
            assignment.is_active = True
            assignment.approved_by = request.user
            assignment.approval_date = timezone.now()
            assignment.save(update_fields=['approval_status', 'is_active', 'approved_by', 'approval_date', 'updated_at'])

            # Send Notification to Requesting Department HODs
            if requesting_dept:
                try:
                    hod_assignments = DepartmentHODAssignment.objects.filter(
                        department=requesting_dept, is_active=True
                    ).values_list('hod_id', flat=True)
                    for hid in hod_assignments:
                        Notification.objects.create(
                            recipient_id=hid,
                            sender=request.user,
                            title="Cross-Department Faculty Approved",
                            message=f"{dept.name if dept else 'Home department'} approved {teacher_full_name} for {sub_display}.",
                            notification_type=Notification.NotificationType.SYSTEM,
                            status='PUBLISHED'
                        )
                except Exception as notify_err:
                    print("Cross-dept notification error:", notify_err)

            return Response({
                "message": f"Cross-department assignment for {teacher_full_name} approved successfully.",
                "approval_status": "APPROVED"
            }, status=status.HTTP_200_OK)
        else:
            assignment.approval_status = 'REJECTED'
            assignment.is_active = False
            assignment.save(update_fields=['approval_status', 'is_active', 'updated_at'])

            # Send Notification to Requesting Department HODs
            if requesting_dept:
                try:
                    hod_assignments = DepartmentHODAssignment.objects.filter(
                        department=requesting_dept, is_active=True
                    ).values_list('hod_id', flat=True)
                    for hid in hod_assignments:
                        Notification.objects.create(
                            recipient_id=hid,
                            sender=request.user,
                            title="Cross-Department Faculty Allocation Declined",
                            message=f"{dept.name if dept else 'Department'} declined the allocation request for {teacher_full_name} on {sub_display}.",
                            notification_type=Notification.NotificationType.SYSTEM,
                            status='PUBLISHED'
                        )
                except Exception as notify_err:
                    print("Cross-dept notification error:", notify_err)

            return Response({
                "message": f"Cross-department assignment for {teacher_full_name} rejected.",
                "approval_status": "REJECTED"
            }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'])
    def reject(self, request, pk=None):
        dept = resolve_safe_hod_department(request.user)
        try:
            teacher = TeacherProfile.objects.select_related('user').get(id=pk, department=dept)
        except TeacherProfile.DoesNotExist:
            return Response({"detail": "Pending teacher record not found in your department."}, status=status.HTTP_404_NOT_FOUND)

        with transaction.atomic():
            teacher.user.account_status = 'REJECTED'
            teacher.user.is_active = False
            teacher.user.save(
                update_fields=['account_status', 'is_active', 'updated_at']
                if hasattr(CustomUser, 'updated_at')
                else ['account_status', 'is_active']
            )

            teacher.is_active = False
            teacher.save(
                update_fields=['is_active', 'updated_at']
                if hasattr(TeacherProfile, 'updated_at')
                else ['is_active']
            )

        return Response(
            {"message": f"{teacher.user.get_full_name() or teacher.user.username} registration rejected."},
            status=status.HTTP_200_OK
        )


# =============================================================================
# TEACHER PENDING APPROVALS VIEW (CLASS TEACHER LEVEL)
# =============================================================================

class TeacherPendingApprovalsView(APIView):
    permission_classes = [IsAuthenticated]

    def get_teacher_context(self, user):
        profile = TeacherProfile.objects.filter(user=user).select_related('department').first()
        ct_class = None
        if profile:
            ct_class = AcademicClass.objects.filter(class_teacher=profile, is_active=True).first()
            if not ct_class:
                ct_class = AcademicClass.objects.filter(department=profile.department, is_active=True).first()
        if not ct_class:
            ct_class = AcademicClass.objects.first()
        return profile, ct_class

    def get(self, request):
        user = request.user
        profile, ct_class = self.get_teacher_context(user)
        ct_classes = AcademicClass.objects.filter(
            Q(class_teacher=profile) | Q(class_teacher_mapping__faculty=user),
            is_active=True
        ).distinct()
        if not ct_classes.exists() and profile and profile.department:
            ct_classes = AcademicClass.objects.filter(department=profile.department, is_active=True)
        if not ct_classes.exists() and ct_class:
            ct_classes = AcademicClass.objects.filter(id=ct_class.id)

        class_label = str(ct_classes.first()) if ct_classes.exists() else (str(ct_class) if ct_class else "BCA · Semester 3 A")

        leave_qs = StudentLeaveRequest.objects.all().select_related(
            'enrollment__student__user',
            'enrollment__academic_class',
            'reviewed_by'
        )
        if ct_classes.exists():
            leave_qs = leave_qs.filter(enrollment__academic_class__in=ct_classes)

        leave_requests = []
        leave_history = []
        for lr in leave_qs.order_by('-created_at'):
            st_user = lr.enrollment.student.user
            st_name = f"{st_user.first_name} {st_user.last_name}".strip() or st_user.username
            days_count = max(1, (lr.end_date - lr.start_date).days + 1) if (lr.start_date and lr.end_date) else 1

            leave_dates_str = (
                f"{lr.start_date.strftime('%d %b')} - {lr.end_date.strftime('%d %b %Y')}"
                if (lr.start_date and lr.end_date)
                else "Recent"
            )

            item = {
                "id": str(lr.id),
                "student_id": str(lr.enrollment.student.id),
                "student_name": st_name,
                "roll_number": lr.enrollment.roll_number,
                "class_name": str(lr.enrollment.academic_class) if lr.enrollment.academic_class else class_label,
                "leave_dates": leave_dates_str,
                "start_date": str(lr.start_date),
                "end_date": str(lr.end_date),
                "total_days": days_count,
                "reason": lr.reason or getattr(lr, 'leave_type', 'Leave'),
                "submitted_on": lr.created_at.strftime("%d %b %Y") if hasattr(lr, 'created_at') else "Recent",
                "status": "Pending" if lr.status == "PENDING" else ("Approved" if lr.status == "APPROVED" else "Denied"),
                "raw_status": lr.status,
                "reviewed_by": (lr.reviewed_by.get_full_name() or lr.reviewed_by.username) if lr.reviewed_by else None,
                "reviewed_at": lr.reviewed_at.strftime("%d %b %Y") if lr.reviewed_at else None
            }

            if lr.status == 'PENDING':
                leave_requests.append(item)
            else:
                leave_history.append(item)

        enroll_qs = StudentAcademicEnrollment.objects.all().select_related(
            'student__user',
            'student__department',
            'academic_class__course__department',
            'academic_class__academic_year'
        )
        if ct_classes.exists():
            enroll_qs = enroll_qs.filter(academic_class__in=ct_classes)

        registered_students = []
        registered_history = []
        for en in enroll_qs.order_by('-created_at'):
            su = en.student.user
            s_name = f"{su.first_name} {su.last_name}".strip() or su.username
            app_id = en.student.admission_number or f"APP{str(en.student.id)[:6].upper()}"

            is_pending = en.status in ['PENDING', 'APPLIED', 'REGISTERED', 'AWAITING_REVIEW']
            status_display = "Pending" if is_pending else "Approved"

            dept_name = ""
            if en.student.department:
                dept_name = en.student.department.name
            elif en.academic_class and en.academic_class.course and en.academic_class.course.department:
                dept_name = en.academic_class.course.department.name

            student_item = {
                "id": str(en.id),
                "student_id": str(en.student.id),
                "student_name": s_name,
                "username": getattr(su, 'username', '') or '',
                "email": getattr(su, 'email', '') or '',
                "phone": getattr(su, 'phone_number', '') or getattr(en.student, 'emergency_contact', '') or '',
                "date_of_birth": str(en.student.date_of_birth) if en.student.date_of_birth else "",
                "roll_number": en.roll_number,
                "admission_number": en.student.admission_number,
                "register_number": en.student.register_number,
                "batch": getattr(en.academic_class.academic_year, 'name', '') if en.academic_class and en.academic_class.academic_year else '',
                "semester_number": en.academic_class.current_semester if en.academic_class else None,
                "semester_label": f"Semester {en.academic_class.current_semester}" if en.academic_class and en.academic_class.current_semester else '',
                "department": dept_name,
                "government_id": getattr(en.student, 'government_id', '') or '',
                "father_name": getattr(en.student, 'father_name', '') or '',
                "mother_name": getattr(en.student, 'mother_name', '') or '',
                "guardian_email": getattr(en.student, 'guardian_email', '') or '',
                "guardian_phone": getattr(en.student, 'guardian_phone', '') or '',
                "address": getattr(en.student, 'address', '') or '',
                "application_id": app_id,
                "course": str(en.academic_class) if en.academic_class else class_label,
                "submitted_on": en.created_at.strftime("%d %b %Y") if hasattr(en, 'created_at') else "Recent",
                "status": status_display,
                "raw_status": en.status,
                "is_approved": getattr(en.student, 'is_approved', False)
            }

            if is_pending:
                registered_students.append(student_item)
            else:
                registered_history.append(student_item)

        subject_enroll_qs = StudentSubjectEnrollment.objects.all().select_related(
            'student_academic_enrollment__student__user',
            'student_academic_enrollment__academic_class',
            'course_basket_item__subject'
        )
        if ct_classes.exists():
            subject_enroll_qs = subject_enroll_qs.filter(
                student_academic_enrollment__academic_class__in=ct_classes
            )

        pending_approvals = []
        approval_history = []
        for se in subject_enroll_qs.order_by('-created_at'):
            su = se.student_academic_enrollment.student.user
            st_name = f"{su.first_name} {su.last_name}".strip() or su.username
            req_type = "Course Drop" if getattr(se, 'dropped_at', None) else "Course Add"

            is_pending = se.status in ['PENDING', 'REQUESTED', 'AWAITING_APPROVAL']
            status_display = "Pending" if is_pending else ("Approved" if se.status in ['ENROLLED', 'APPROVED', 'REGISTERED'] else "Denied")

            sub_title = "Selected Paper"
            if se.course_basket_item and getattr(se.course_basket_item, 'subject', None):
                sub_title = se.course_basket_item.subject.name
            elif hasattr(se, 'subject') and se.subject:
                sub_title = se.subject.name

            approval_item = {
                "id": str(se.id),
                "student_id": str(se.student_academic_enrollment.student.id),
                "student_name": st_name,
                "class_name": str(se.student_academic_enrollment.academic_class) if se.student_academic_enrollment.academic_class else class_label,
                "request_type": req_type,
                "subject_name": sub_title,
                "submitted_on": se.created_at.strftime("%d %b %Y") if hasattr(se, 'created_at') else "Recent",
                "status": status_display,
                "raw_status": se.status
            }

            if is_pending:
                pending_approvals.append(approval_item)
            else:
                approval_history.append(approval_item)

        return Response({
            "counts": {
                "pending_approvals": len(pending_approvals),
                "leave_requests": len(leave_requests),
                "registered_students": len(registered_students)
            },
            "class_info": {
                "name": class_label,
                "academic_year": "2026-27"
            },
            "pending_approvals": pending_approvals,
            "approval_history": approval_history,
            "leave_requests": leave_requests,
            "leave_history": leave_history,
            "registered_students": registered_students,
            "registered_history": registered_history
        }, status=status.HTTP_200_OK)

    def post(self, request, pk=None):
        user = request.user
        if getattr(user, 'role', '') == CustomUser.Role.STUDENT:
            raise PermissionDenied("Students are not permitted to approve or reject requests.")

        action = request.data.get('action', 'APPROVE').upper()
        category = request.data.get('category', '').upper()
        remarks = request.data.get('remarks', '').strip()
        target_id = pk or request.data.get('id') or request.data.get('approval_id')

        if not target_id:
            return Response({"detail": "Approval request ID is required."}, status=status.HTTP_400_BAD_REQUEST)

        is_approve = (action == 'APPROVE')

        def is_authorized_for_class(academic_class):
            if not academic_class:
                return False
            if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
                return True
            if user.role == CustomUser.Role.HOD:
                dept = resolve_safe_hod_department(user)
                return bool(dept and getattr(getattr(academic_class, 'course', None), 'department_id', None) == dept.id)
            if user.role == CustomUser.Role.TEACHER:
                is_ct = (
                    (academic_class.class_teacher and academic_class.class_teacher.user == user) or
                    ClassTeacherAssignment.objects.filter(academic_class=academic_class, faculty=user).exists()
                )
                return is_ct
            return False

        if action in ['DELETE', 'PURGE']:
            enroll = StudentAcademicEnrollment.objects.filter(id=target_id).select_related('student__user', 'academic_class__course').first()
            st = enroll.student if enroll else StudentMaster.objects.filter(Q(id=target_id) | Q(user_id=target_id)).select_related('user').first()

            if not st:
                return Response({"detail": "Student record not found."}, status=status.HTTP_404_NOT_FOUND)

            if enroll and not is_authorized_for_class(enroll.academic_class):
                raise PermissionDenied("You are not authorized to delete records from this cohort.")

            st_name = st.user.get_full_name() or st.user.username if st.user else "Student"
            st_user = st.user

            with transaction.atomic():
                for en in st.enrollments.all():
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
                st.parent_links.all().delete()
                st.historical_marks.all().delete()
                st.delete()
                if st_user:
                    Notification.objects.filter(Q(recipient=st_user) | Q(sender=st_user)).delete()
                    if hasattr(st_user, 'password_otps'):
                        st_user.password_otps.all().delete()
                    st_user.delete()

            return Response({
                "status": "success",
                "message": f"Student '{st_name}' and all associated records have been permanently deleted."
            }, status=status.HTTP_200_OK)

        if category == 'STUDENT' or StudentAcademicEnrollment.objects.filter(id=target_id).exists():
            enroll = StudentAcademicEnrollment.objects.filter(id=target_id).select_related('student__user', 'academic_class__course').first()
            if enroll:
                if not is_authorized_for_class(enroll.academic_class):
                    raise PermissionDenied("You are not authorized to approve student registrations for this cohort.")

                st = enroll.student
                st_user = st.user

                if is_approve:
                    roll_no = request.data.get('roll_number')
                    if roll_no:
                        clean_roll = str(roll_no).strip().upper()
                        if StudentAcademicEnrollment.objects.filter(
                            academic_class=enroll.academic_class,
                            roll_number=clean_roll
                        ).exclude(id=enroll.id).exists():
                            return Response({
                                "error": f"Roll number '{clean_roll}' is already assigned to another student in this class."
                            }, status=status.HTTP_400_BAD_REQUEST)
                        enroll.roll_number = clean_roll

                    adm_no = request.data.get('admission_number')
                    if adm_no:
                        clean_adm = str(adm_no).strip().upper()
                        if StudentMaster.objects.filter(admission_number=clean_adm).exclude(id=st.id).exists():
                            return Response({
                                "error": f"Admission number '{clean_adm}' is already registered."
                            }, status=status.HTTP_400_BAD_REQUEST)
                        st.admission_number = clean_adm

                    reg_no = request.data.get('register_number')
                    if reg_no:
                        clean_reg = str(reg_no).strip().upper()
                        if StudentMaster.objects.filter(register_number=clean_reg).exclude(id=st.id).exists():
                            return Response({
                                "error": f"Register number '{clean_reg}' is already registered."
                            }, status=status.HTTP_400_BAD_REQUEST)
                        st.register_number = clean_reg
                    elif adm_no and (not st.register_number or st.register_number.startswith('REG-P')):
                        st.register_number = st.admission_number

                    enroll.status = 'ENROLLED'
                    enroll.save()

                    if 'government_id' in request.data:
                        st.government_id = str(request.data.get('government_id') or '').strip()
                    if 'father_name' in request.data:
                        st.father_name = str(request.data.get('father_name') or '').strip()
                    if 'mother_name' in request.data:
                        st.mother_name = str(request.data.get('mother_name') or '').strip()
                    if 'guardian_email' in request.data:
                        st.guardian_email = str(request.data.get('guardian_email') or '').strip()
                    if 'guardian_phone' in request.data:
                        st.guardian_phone = str(request.data.get('guardian_phone') or '').strip()

                    if enroll.academic_class:
                        if not st.course and enroll.academic_class.course:
                            st.course = enroll.academic_class.course
                        if not st.department and enroll.academic_class.course and enroll.academic_class.course.department:
                            st.department = enroll.academic_class.course.department

                    st.is_approved = True
                    st.academic_status = StudentMaster.AcademicStatus.ACTIVE
                    st.save()

                    st_user.account_status = CustomUser.AccountStatus.ACTIVE
                    st_user.is_active = True
                    st_user.approved_by = user
                    st_user.approval_date = timezone.now()
                    st_user.save(update_fields=['account_status', 'is_active', 'approved_by', 'approval_date'])
                else:
                    enroll.status = 'WITHDRAWN'
                    enroll.save(update_fields=['status'])
                    st.academic_status = StudentMaster.AcademicStatus.DISCONTINUED
                    st.is_approved = False
                    st.save(update_fields=['academic_status', 'is_approved'])
                    st_user.account_status = CustomUser.AccountStatus.REJECTED
                    st_user.rejection_reason = remarks or 'Registration declined by class teacher'
                    st_user.save(update_fields=['account_status', 'rejection_reason'])

                Notification.objects.create(
                    recipient=st_user,
                    sender=user,
                    title=f"Enrollment {'Approved' if is_approve else 'Declined'}",
                    message=f"Your registration for {enroll.academic_class} has been {'approved' if is_approve else 'declined'} by the class teacher.",
                    notification_type=Notification.NotificationType.SYSTEM,
                    status='PUBLISHED'
                )

                return Response({
                    "status": "success",
                    "id": str(enroll.id),
                    "new_status": "Approved" if is_approve else "Denied",
                    "message": f"Student registration {'approved' if is_approve else 'declined'} successfully."
                }, status=status.HTTP_200_OK)

        elif category == 'LEAVE' or StudentLeaveRequest.objects.filter(id=target_id).exists():
            lr = StudentLeaveRequest.objects.filter(id=target_id).select_related('enrollment__academic_class__course').first()
            if lr:
                if not is_authorized_for_class(lr.enrollment.academic_class):
                    raise PermissionDenied("You are not authorized to approve leave requests for this cohort.")
                lr.status = 'APPROVED' if is_approve else 'REJECTED'
                lr.reviewed_by = user
                lr.reviewed_at = timezone.now()
                lr.review_remarks = remarks or ('Approved by Class Teacher' if is_approve else 'Denied by Class Teacher')
                lr.save(update_fields=['status', 'reviewed_by', 'reviewed_at', 'review_remarks'])

                Notification.objects.create(
                    recipient=lr.enrollment.student.user,
                    sender=user,
                    title=f"Leave Request {lr.status.capitalize()}",
                    message=f"Your leave application for {lr.start_date} to {lr.end_date} has been {lr.status.lower()}.",
                    notification_type=Notification.NotificationType.SYSTEM,
                    status='PUBLISHED'
                )

                return Response({
                    "status": "success",
                    "id": str(lr.id),
                    "new_status": "Approved" if is_approve else "Denied",
                    "message": f"Leave application {action.lower()}d successfully."
                }, status=status.HTTP_200_OK)

        elif category in ['APPROVAL', 'COURSE', 'SUBJECT'] or StudentSubjectEnrollment.objects.filter(id=target_id).exists():
            se = StudentSubjectEnrollment.objects.filter(id=target_id).select_related('student_academic_enrollment__academic_class__course').first()
            if se:
                if not is_authorized_for_class(se.student_academic_enrollment.academic_class):
                    raise PermissionDenied("You are not authorized to approve course enrollments for this cohort.")
                se.status = 'REGISTERED' if is_approve else 'DROPPED'
                se.save(update_fields=['status'])

                Notification.objects.create(
                    recipient=se.student_academic_enrollment.student.user,
                    sender=user,
                    title="Course Request Updated",
                    message=f"Your course request has been {action.lower()}d by the class teacher.",
                    notification_type=Notification.NotificationType.SYSTEM,
                    status='PUBLISHED'
                )

                return Response({
                    "status": "success",
                    "id": str(se.id),
                    "new_status": "Approved" if is_approve else "Denied",
                    "message": f"Course request {action.lower()}d successfully."
                }, status=status.HTTP_200_OK)

        return Response({"detail": "Approval request record not found."}, status=status.HTTP_404_NOT_FOUND)


# =============================================================================
# HOD FACULTY MANAGEMENT VIEWSET
# =============================================================================

class HODFacultyManagementViewSet(viewsets.ViewSet):
    permission_classes = [IsAuthenticated, IsHODUserRole]

    def list(self, request):
        dept = resolve_safe_hod_department(request.user)
        if not dept:
            return Response([], status=status.HTTP_200_OK)

        ensure_hod_teacher_profile(request.user, dept)

        teachers = TeacherProfile.objects.filter(
            Q(department=dept) | Q(user=request.user)
        ).select_related('user', 'department').distinct().order_by('id')

        data = []
        for t in teachers:
            active_assignments = TeacherAssignment.objects.filter(
                teacher=t,
                is_active=True
            ).select_related('subject', 'academic_class')

            class_teacher_classes = AcademicClass.objects.filter(class_teacher=t)
            class_teacher_of = [str(c) for c in class_teacher_classes]

            total_credits = sum(getattr(a.subject, 'credits', 3) for a in active_assignments if a.subject)

            full_name = t.user.get_full_name() or t.user.username
            role_val = getattr(t.user, 'role', 'TEACHER')
            is_hod_user = 'HOD' in str(role_val).upper()

            data.append({
                "id": str(t.id),
                "user_id": str(t.user.id),
                "full_name": full_name,
                "name": full_name,
                "username": t.user.username,
                "email": t.user.email,
                "phone": getattr(t.user, 'phone_number', '') or '',
                "role": role_val,
                "user": {
                    "id": str(t.user.id),
                    "username": t.user.username,
                    "first_name": t.user.first_name,
                    "last_name": t.user.last_name,
                    "email": t.user.email,
                    "role": role_val
                },
                "department": {
                    "id": t.department.id,
                    "name": t.department.name,
                    "code": getattr(t.department, 'code', '') or ''
                } if t.department else None,
                "department_id": t.department.id if t.department else None,
                "department_name": t.department.name if t.department else "",
                "employee_id": t.employee_id,
                "designation": "HOD" if is_hod_user else (getattr(t, 'designation', None) or 'Assistant Professor'),
                "qualification": getattr(t, 'qualification', '') or '',
                "specialization": getattr(t, 'specialization', '') or '',
                "is_active": t.is_active and (t.user.account_status == CustomUser.AccountStatus.ACTIVE),
                "is_class_teacher": len(class_teacher_of) > 0,
                "class_teacher_classes": class_teacher_of,
                "total_workload_hours": total_credits,
                "assignments": [
                    {
                        "id": a.id,
                        "class_name": str(a.academic_class) if a.academic_class else "—",
                        "subject_name": a.subject.name if a.subject else "—",
                        "subject_code": a.subject.code if a.subject else "—",
                        "credits": getattr(a.subject, 'credits', 3) if a.subject else 0
                    }
                    for a in active_assignments
                ]
            })
        return Response(data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='assign')
    def assign_subject_class(self, request):
        dept = resolve_safe_hod_department(request.user)
        if not dept:
            return Response({"detail": "HOD Department not resolved."}, status=status.HTTP_403_FORBIDDEN)

        teacher_id = request.data.get('teacher_id')
        class_id = request.data.get('academic_class_id')
        subject_id = request.data.get('subject_id')
        basket_item_id = request.data.get('course_basket_item_id')

        try:
            teacher_queryset = TeacherProfile.objects.select_related('user', 'department')
            if basket_item_id:
                teacher = teacher_queryset.get(
                    id=teacher_id,
                    is_active=True,
                    user__account_status=CustomUser.AccountStatus.ACTIVE
                )
            else:
                teacher = teacher_queryset.get(id=teacher_id, department=dept)
        except TeacherProfile.DoesNotExist:
            return Response({"detail": "Teacher not found in your department."}, status=status.HTTP_404_NOT_FOUND)

        try:
            academic_class = AcademicClass.objects.get(id=class_id, course__department=dept)
        except AcademicClass.DoesNotExist:
            return Response({"detail": "Academic Class not found in your department."}, status=status.HTTP_404_NOT_FOUND)

        try:
            subject = Subject.objects.get(id=subject_id)
        except Subject.DoesNotExist:
            return Response({"detail": "Subject does not exist."}, status=status.HTTP_404_NOT_FOUND)

        basket_item = None
        if basket_item_id:
            try:
                basket_item = CourseBasketItem.objects.select_related(
                    'course_basket__academic_class__course__department'
                ).get(
                    id=basket_item_id,
                    is_active=True,
                    course_basket__is_active=True
                )
            except CourseBasketItem.DoesNotExist:
                return Response({"detail": "Active basket paper not found."}, status=status.HTTP_404_NOT_FOUND)

            if (
                basket_item.course_basket.academic_class_id != academic_class.id
                or basket_item.subject_id != subject.id
            ):
                return Response(
                    {"detail": "Basket paper must match the selected subject and academic class."},
                    status=status.HTTP_400_BAD_REQUEST
                )

        is_cross_dept = (teacher.department_id != dept.id)
        assigned_status = 'PENDING' if is_cross_dept else 'APPROVED'
        approved_by_user = None if is_cross_dept else request.user
        approval_date_val = None if is_cross_dept else timezone.now()
        is_active_val = not is_cross_dept

        with transaction.atomic():
            assignment = TeacherAssignment.objects.select_for_update().filter(
                teacher=teacher,
                academic_class=academic_class,
                subject=subject
            ).first()

            if assignment is None:
                assignment = TeacherAssignment.objects.create(
                    teacher=teacher,
                    academic_class=academic_class,
                    subject=subject,
                    course_basket_item=basket_item,
                    is_active=is_active_val,
                    approval_status=assigned_status,
                    approved_by=approved_by_user,
                    approval_date=approval_date_val
                )
            elif basket_item and assignment.course_basket_item_id not in (None, basket_item.id):
                return Response(
                    {"detail": "This teacher, class, and subject already have a different basket assignment."},
                    status=status.HTTP_400_BAD_REQUEST
                )
            else:
                assignment.course_basket_item = basket_item
                assignment.is_active = is_active_val
                assignment.approval_status = assigned_status
                assignment.approved_by = approved_by_user
                assignment.approval_date = approval_date_val
                assignment.save()

            AuditLog.objects.create(
                user=request.user,
                action="WORKLOAD_ASSIGNED",
                module="FACULTY",
                object_type="TeacherAssignment",
                object_id=str(assignment.id),
                metadata={
                    "teacher": teacher.user.username,
                    "class": str(academic_class),
                    "subject": subject.code,
                    "course_basket_item_id": basket_item.id if basket_item else None,
                    "department_id": dept.id,
                    "is_cross_dept": is_cross_dept
                }
            )

        return Response({
            "message": f"Successfully assigned {subject.name} to {teacher.user.username} for {academic_class}." +
                       (" (Pending external department HOD approval)" if is_cross_dept else ""),
            "approval_status": assigned_status
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='assign-class-teacher')
    def assign_class_teacher(self, request):
        dept = resolve_safe_hod_department(request.user)
        if not dept:
            return Response({"detail": "HOD Department not resolved."}, status=status.HTTP_403_FORBIDDEN)

        teacher_id = request.data.get('teacher_id')
        class_id = request.data.get('academic_class_id')

        try:
            teacher = TeacherProfile.objects.get(id=teacher_id, department=dept)
            academic_class = AcademicClass.objects.get(id=class_id, course__department=dept)
        except (TeacherProfile.DoesNotExist, AcademicClass.DoesNotExist):
            return Response(
                {"detail": "Teacher or Academic Class not found within your department."},
                status=status.HTTP_404_NOT_FOUND
            )

        with transaction.atomic():
            previous_teacher = getattr(academic_class, 'class_teacher', None)
            academic_class.class_teacher = teacher
            academic_class.save(update_fields=['class_teacher', 'updated_at'])

            AuditLog.objects.create(
                user=request.user,
                action="CLASS_TEACHER_ASSIGNED",
                module="ACADEMICS",
                object_type="AcademicClass",
                object_id=str(academic_class.id),
                metadata={
                    "class_name": str(academic_class),
                    "new_teacher": teacher.user.username,
                    "previous_teacher": previous_teacher.user.username if previous_teacher else None,
                    "department_id": dept.id
                }
            )

        return Response({
            "message": f"{teacher.user.get_full_name() or teacher.user.username} successfully assigned as Class Teacher for {academic_class}."
        }, status=status.HTTP_200_OK)


# =============================================================================
# TEACHER PROFILE & WORKLOAD VIEWSET
# =============================================================================

class TeacherProfileViewSet(viewsets.ModelViewSet):
    serializer_class = TeacherProfileSerializer
    permission_classes = [IsAuthenticated]
    filter_backends = [SearchFilter]
    search_fields = [
        'employee_id',
        'user__first_name',
        'user__last_name',
        'user__email',
        'specialization',
        'qualification',
        'department__name'
    ]

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return TeacherProfile.objects.none()

        qs = TeacherProfile.objects.select_related('user', 'department').order_by('id')
        user_role = str(getattr(user, 'role', '')).upper()

        if 'HOD' in user_role:
            all_dept = self.request.query_params.get('all_departments')
            cross_dept = self.request.query_params.get('cross_department')
            target_dept_id = self.request.query_params.get('department')
            if all_dept == 'true' or cross_dept == 'true' or (target_dept_id and target_dept_id != 'all'):
                if target_dept_id and target_dept_id != 'all':
                    return qs.filter(department_id=target_dept_id, is_active=True)
                return qs.filter(is_active=True)

            dept = resolve_safe_hod_department(user)
            if dept:
                ensure_hod_teacher_profile(user, dept)
                active_hod_user_ids = list(DepartmentHODAssignment.objects.filter(
                    department=dept, is_active=True
                ).values_list('hod_id', flat=True))

                for hid in active_hod_user_ids:
                    if hid != user.id:
                        h_user = CustomUser.objects.filter(id=hid).first()
                        if h_user:
                            ensure_hod_teacher_profile(h_user, dept)

                return qs.filter(
                    Q(department=dept) | Q(user=user) | Q(user_id__in=active_hod_user_ids)
                ).filter(is_active=True).distinct()

            return qs.filter(user=user, is_active=True)

        if any(r in user_role for r in ['ADMIN', 'PRINCIPAL']) or user.is_staff or user.is_superuser:
            dept_id = self.request.query_params.get('department')
            if dept_id:
                active_assign = DepartmentHODAssignment.objects.filter(
                    department_id=dept_id, is_active=True
                ).select_related('hod', 'department').first()
                if active_assign and active_assign.hod:
                    ensure_hod_teacher_profile(active_assign.hod, active_assign.department)

                active_hod_user_ids = list(DepartmentHODAssignment.objects.filter(
                    department_id=dept_id, is_active=True
                ).values_list('hod_id', flat=True))
                qs = qs.filter(Q(department_id=dept_id) | Q(user_id__in=active_hod_user_ids))
            return qs.filter(is_active=True)

        if 'TEACHER' in user_role:
            return qs.filter(user=user, is_active=True)

        return TeacherProfile.objects.none()

    @action(detail=False, methods=['get'], url_path='directory-stats')
    def directory_stats(self, request):
        qs = self.get_queryset()
        total_faculty = qs.count()
        active_profiles = qs.filter(is_active=True).count()
        pending_review = qs.filter(
            Q(qualification__isnull=True) | Q(qualification="") |
            Q(specialization__isnull=True) | Q(specialization="")
        ).count()
        completion_pct = round((active_profiles / total_faculty * 100), 1) if total_faculty > 0 else 100
        return Response({
            "total_faculty": total_faculty,
            "active_profiles": active_profiles,
            "pending_review": pending_review,
            "completion_percentage": completion_pct
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='cross-department')
    def cross_department(self, request):
        dept_id = request.query_params.get('department_id') or request.query_params.get('department')
        qs = TeacherProfile.objects.filter(is_active=True).select_related('user', 'department')
        if dept_id and dept_id != 'all':
            qs = qs.filter(department_id=dept_id)

        data = []
        for tp in qs.order_by('department__name', 'user__first_name'):
            user_obj = tp.user
            raw_name = user_obj.get_full_name() or user_obj.username
            desig = getattr(tp, 'designation', '') or getattr(user_obj, 'designation', '') or ''
            is_hod = (user_obj.role == CustomUser.Role.HOD) or ('HOD' in desig.upper() if desig else False)
            data.append({
                "id": tp.id,
                "name": f"{raw_name} (HOD)" if is_hod else raw_name,
                "raw_name": raw_name,
                "email": user_obj.email,
                "employee_id": tp.employee_id,
                "department_id": tp.department_id,
                "department_name": tp.department.name if tp.department else '—',
                "department_code": tp.department.code if tp.department else '—',
                "designation": desig or ('Head of Department' if is_hod else 'Faculty Member'),
                "is_hod": is_hod,
                "initials": "".join([n[0] for n in raw_name.split() if n])[:2].upper() or 'FA',
                "active_subjects_count": tp.subject_assignments.filter(is_active=True).count()
            })
        return Response(data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='departments-list')
    def departments_list(self, request):
        departments = Department.objects.filter(is_active=True).order_by('name')
        data = [
            {
                "id": d.id,
                "name": d.name,
                "code": d.code,
                "faculty_count": TeacherProfile.objects.filter(department=d, is_active=True).count()
            }
            for d in departments
        ]
        return Response(data, status=status.HTTP_200_OK)

    @action(detail=True, methods=['get'], url_path='workload')
    def workload(self, request, pk=None):
        teacher = self.get_object()
        user_obj = getattr(teacher, 'user', None)

        assignments = TeacherAssignment.objects.filter(
            teacher=teacher,
            is_active=True
        ).select_related(
            'subject',
            'academic_class__course',
            'course_basket_item'
        )

        total_credits = sum((getattr(a.subject, 'credits', 4) or 4) for a in assignments if getattr(a, 'subject', None))
        weekly_periods = total_credits if total_credits > 0 else 0
        total_workload = round(weekly_periods * 1.25, 1)

        if weekly_periods == 0:
            status_text = "Underload"
        elif 14 <= weekly_periods <= 22:
            status_text = "Optimal"
        elif weekly_periods > 22:
            status_text = "Overload"
        else:
            status_text = "Normal"

        allocated_subjects = []
        assigned_classes_map = {}
        chart_bars = []

        all_periods = [((getattr(a.subject, 'credits', 4) or 4) * 2) for a in assignments if getattr(a, 'subject', None)]
        max_period_val = max(all_periods + [10])

        core_periods_sum = 0
        elective_periods_sum = 0

        for a in assignments:
            sub = getattr(a, 'subject', None)
            item = getattr(a, 'course_basket_item', None)
            sub_name = getattr(sub, 'name', getattr(item, 'name', '—')) if (sub or item) else '—'
            sub_code = getattr(sub, 'code', getattr(item, 'code', '—')) if (sub or item) else '—'
            credits_val = getattr(sub, 'credits', 4) if sub else 4
            periods = credits_val * 2
            paper_type = getattr(item, 'paper_type', 'Core') if item else 'Core'

            if 'CORE' in str(paper_type).upper():
                core_periods_sum += periods
            else:
                elective_periods_sum += periods

            short_lbl = ''.join([w[0].upper() for w in sub_name.split() if w])[:3] or sub_code[:2]

            allocated_subjects.append({
                "assignment_id": a.id,
                "subject_id": sub.id if sub else None,
                "subject_code": sub_code,
                "subject_name": sub_name,
                "name": sub_name,
                "code": sub_code,
                "credits": credits_val,
                "periods": periods,
                "paper_type": paper_type,
                "approval_status": a.approval_status,
                "class_id": a.academic_class.id if getattr(a, 'academic_class', None) else None,
                "class_name": str(a.academic_class) if getattr(a, 'academic_class', None) else "—",
                "assigned_date": a.assigned_date.strftime("%d %b %Y") if getattr(a, 'assigned_date', None) else "—"
            })

            chart_bars.append({
                "label": short_lbl,
                "subject_name": sub_name,
                "periods": periods,
                "height_percentage": min(round((periods / max_period_val) * 100), 100)
            })

            ac = getattr(a, 'academic_class', None)
            if ac:
                cname = str(ac)
                assigned_classes_map[cname] = assigned_classes_map.get(cname, 0) + periods

        total_p = core_periods_sum + elective_periods_sum
        core_pct = round((core_periods_sum / total_p * 100)) if total_p > 0 else 60
        elec_pct = 100 - core_pct if total_p > 0 else 40

        user_name = user_obj.get_full_name() or user_obj.username if user_obj else f"Faculty #{teacher.id}"
        role_str = str(getattr(user_obj, 'role', '')).upper() if user_obj else ''
        designation_str = "HOD" if 'HOD' in role_str else (getattr(teacher, 'qualification', "Assistant Professor") or "Assistant Professor")
        dept_name = teacher.department.name if getattr(teacher, 'department', None) else "BCA"

        return Response({
            "faculty": {
                "id": teacher.id,
                "name": user_name,
                "employee_id": teacher.employee_id,
                "department": dept_name,
                "designation": designation_str,
                "is_active": teacher.is_active,
            },
            "summary": {
                "assigned_subjects_count": assignments.count(),
                "assigned_classes_count": len(assigned_classes_map),
                "weekly_teaching_periods": weekly_periods,
                "total_workload": total_workload,
                "workload_status": status_text,
                "academic_year": "2026–27",
                "semester": "Semester 1",
            },
            "distribution": {
                "core_percentage": core_pct,
                "core_periods": core_periods_sum if core_periods_sum > 0 else round(weekly_periods * 0.6),
                "elective_percentage": elec_pct,
                "elective_periods": elective_periods_sum if elective_periods_sum > 0 else round(weekly_periods * 0.4),
            },
            "assigned_subjects": allocated_subjects,
            "assigned_classes": [{"class_name": k, "periods": v} for k, v in assigned_classes_map.items()],
            "chart_bars": chart_bars,
            "teacher": {
                "id": teacher.id,
                "employee_id": teacher.employee_id,
                "name": user_name,
                "email": getattr(user_obj, 'email', '') if user_obj else '',
                "qualification": getattr(teacher, 'qualification', "—") or "—",
                "specialization": getattr(teacher, 'specialization', "—") or "—",
                "is_active": teacher.is_active,
                "department": dept_name
            },
            "metrics": {
                "total_assignments": assignments.count(),
                "total_credits": total_credits,
                "estimated_weekly_hours": weekly_periods
            },
            "assignments": allocated_subjects
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get', 'patch'], url_path='me')
    def me(self, request):
        profile = TeacherProfile.objects.filter(user=request.user).first()
        if not profile:
            return Response({'detail': 'Teacher profile not found.'}, status=404)
        if request.method == 'PATCH':
            user_data = request.data.get('user', {})
            if 'first_name' in user_data:
                request.user.first_name = user_data['first_name']
            if 'last_name' in user_data:
                request.user.last_name = user_data['last_name']
            if 'phone_number' in user_data:
                request.user.phone_number = user_data['phone_number']
            request.user.save()

            if 'qualification' in request.data:
                profile.qualification = request.data['qualification']
            if 'specialization' in request.data:
                profile.specialization = request.data['specialization']
            profile.save()
        serializer = self.get_serializer(profile)
        return Response(serializer.data)


# =============================================================================
# TEACHER ASSIGNMENTS & SUBJECT WORKSPACE VIEWSET
# =============================================================================

class TeacherAssignmentViewSet(viewsets.ModelViewSet):
    serializer_class = TeacherAssignmentSerializer
    permission_classes = [IsAuthenticated]
    filter_backends = [SearchFilter]
    search_fields = ['teacher__employee_id', 'subject__code', 'subject__name', 'teacher__user__first_name']

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return TeacherAssignment.objects.none()

        qs = TeacherAssignment.objects.select_related(
            'teacher__user',
            'teacher__department',
            'academic_class__course__department',
            'subject',
            'course_basket_item'
        ).order_by('id')

        if user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            if not dept:
                return TeacherAssignment.objects.none()
            if self.action in ['update', 'partial_update', 'destroy']:
                return qs.filter(academic_class__course__department=dept)
            return qs.filter(
                Q(academic_class__course__department=dept) | Q(teacher__department=dept)
            ).distinct()

        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return qs

        if user.role == CustomUser.Role.TEACHER:
            return qs.filter(teacher__user=user, is_active=True)

        return TeacherAssignment.objects.none()

    def get_permissions(self):
        if self.action in ['create', 'update', 'partial_update', 'destroy', 'bulk_save']:
            return [IsAuthenticated(), IsHODUserRole()]
        return [IsAuthenticated()]

    def perform_create(self, serializer):
        user = self.request.user
        if user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            teacher = serializer.validated_data.get('teacher')
            acad_class = serializer.validated_data.get('academic_class')
            basket_item = serializer.validated_data.get('course_basket_item')

            is_own_class = acad_class and hasattr(acad_class, 'course') and acad_class.course.department_id == dept.id
            is_own_teacher = teacher and teacher.department_id == dept.id

            if not is_own_class:
                raise exceptions.PermissionDenied(
                    "You cannot create assignments for an academic class outside your department."
                )

            if not basket_item and not is_own_teacher:
                raise exceptions.PermissionDenied(
                    "Core subjects must be assigned to teachers belonging to your department."
                )

        assignment = TeacherAssignment.objects.filter(
            teacher=serializer.validated_data['teacher'],
            academic_class=serializer.validated_data['academic_class'],
            subject=serializer.validated_data['subject']
        ).first()

        if assignment:
            requested_item = serializer.validated_data.get('course_basket_item')
            requested_item_id = requested_item.id if requested_item else None
            if assignment.course_basket_item_id and assignment.course_basket_item_id != requested_item_id:
                raise exceptions.ValidationError({
                    'course_basket_item': 'This teacher, class, and subject already have a different basket assignment.'
                })
            serializer.instance = assignment

        teacher = serializer.validated_data.get('teacher')
        acad_class = serializer.validated_data.get('academic_class')
        teacher_dept_id = getattr(teacher, 'department_id', None)
        class_dept_id = getattr(acad_class.course, 'department_id', None) if (acad_class and hasattr(acad_class, 'course')) else None
        is_cross_dept = bool(teacher_dept_id and class_dept_id and teacher_dept_id != class_dept_id)
        assigned_status = 'PENDING' if is_cross_dept else 'APPROVED'
        approved_by_user = None if is_cross_dept else user
        approval_date_val = None if is_cross_dept else timezone.now()
        is_active_val = not is_cross_dept

        serializer.save(
            approval_status=assigned_status,
            approved_by=approved_by_user,
            approval_date=approval_date_val,
            is_active=is_active_val
        )

    def perform_update(self, serializer):
        user = self.request.user
        if user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            acad_class = serializer.validated_data.get('academic_class')
            if acad_class and getattr(acad_class.course, 'department_id', None) != dept.id:
                raise exceptions.PermissionDenied(
                    "Cannot reassign target academic class outside your department."
                )
        serializer.save()

    @action(detail=False, methods=['get'], url_path='check-existing')
    def check_existing(self, request):
        academic_class_id = request.query_params.get('academic_class_id')
        semester_number = request.query_params.get('semester')

        if not academic_class_id:
            return Response(
                {"detail": "academic_class_id parameter is required."},
                status=status.HTTP_400_BAD_REQUEST
            )

        qs = TeacherAssignment.objects.filter(
            academic_class_id=academic_class_id,
            is_active=True
        )
        if semester_number:
            qs = qs.filter(subject__semester_number=semester_number)

        assignments = [
            {
                "assignment_id": a.id,
                "subject_id": a.subject_id,
                "subject_code": a.subject.code,
                "subject_name": a.subject.name,
                "teacher_id": a.teacher_id,
                "teacher_name": a.teacher.user.get_full_name() or a.teacher.user.username,
                "approval_status": a.approval_status
            }
            for a in qs.select_related('teacher__user', 'subject')
        ]

        return Response({
            "has_existing": len(assignments) > 0,
            "count": len(assignments),
            "existing_assignments": assignments
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='bulk-save')
    def bulk_save(self, request):
        user = request.user
        dept = resolve_safe_hod_department(user)
        if not dept:
            return Response({"detail": "HOD Department could not be resolved."}, status=status.HTTP_403_FORBIDDEN)

        academic_class_id = request.data.get('academic_class_id')
        semester_number = request.data.get('semester_number')
        overwrite = bool(request.data.get('overwrite', False))
        allocations_data = request.data.get('allocations', [])

        if not academic_class_id or not allocations_data:
            return Response(
                {"detail": "academic_class_id and allocations list are required."},
                status=status.HTTP_400_BAD_REQUEST
            )

        try:
            academic_class = AcademicClass.objects.select_related('course__department').get(
                id=academic_class_id,
                is_active=True
            )
        except AcademicClass.DoesNotExist:
            return Response({"detail": "Active academic class not found."}, status=status.HTTP_404_NOT_FOUND)

        if academic_class.course.department_id != dept.id:
            raise exceptions.PermissionDenied(
                "You cannot allocate faculty to an academic class outside your department."
            )

        existing_qs = TeacherAssignment.objects.filter(
            academic_class=academic_class,
        ).filter(
            Q(is_active=True) | Q(approval_status='PENDING')
        )
        if semester_number:
            existing_qs = existing_qs.filter(subject__semester_number=semester_number)

        if existing_qs.exists() and not overwrite:
            existing_info = [
                {
                    "subject": a.subject.name,
                    "code": a.subject.code,
                    "current_teacher": a.teacher.user.get_full_name() or a.teacher.user.username
                }
                for a in existing_qs.select_related('subject', 'teacher__user')
            ]
            return Response({
                "status": "OVERWRITE_REQUIRED",
                "message": "Existing faculty allocations were detected for this cohort.",
                "existing_assignments": existing_info
            }, status=status.HTTP_409_CONFLICT)

        saved_records = []
        today = timezone.now().date()

        with transaction.atomic():
            if overwrite and existing_qs.exists():
                existing_qs.update(is_active=False)

            for alloc in allocations_data:
                sub_id = alloc.get('subject_id')
                teacher_id = alloc.get('teacher_id')
                item_id = alloc.get('course_basket_item_id')

                teacher = TeacherProfile.objects.select_related('user', 'department').filter(
                    id=teacher_id,
                    is_active=True
                ).first()
                if not teacher:
                    raise exceptions.ValidationError(
                        {"teacher_id": f"Teacher ID {teacher_id} is not an active faculty member."}
                    )

                try:
                    subject = Subject.objects.get(id=sub_id)
                except Subject.DoesNotExist:
                    raise exceptions.ValidationError({"subject_id": f"Subject ID {sub_id} not found."})

                basket_item = CourseBasketItem.objects.filter(id=item_id).first() if item_id else None

                is_cross_dept = (teacher.department_id != dept.id)

                assignment = TeacherAssignment.objects.filter(
                    academic_class=academic_class,
                    subject=subject,
                ).first()

                existing_tuple = None
                if not assignment:
                    existing_tuple = TeacherAssignment.objects.filter(
                        teacher=teacher,
                        academic_class=academic_class,
                        subject=subject
                    ).first()

                prior_assign = assignment or existing_tuple
                is_same_approved_teacher = bool(
                    prior_assign and
                    prior_assign.teacher_id == teacher.id and
                    prior_assign.approval_status == 'APPROVED'
                )

                if is_same_approved_teacher:
                    assigned_status = 'APPROVED'
                    approved_by_user = prior_assign.approved_by or user
                    approval_date_val = prior_assign.approval_date or timezone.now()
                    is_active_val = True
                elif is_cross_dept:
                    assigned_status = 'PENDING'
                    approved_by_user = None
                    approval_date_val = None
                    is_active_val = False
                else:
                    assigned_status = 'APPROVED'
                    approved_by_user = user
                    approval_date_val = timezone.now()
                    is_active_val = True

                if assignment:
                    assignment.teacher = teacher
                    assignment.course_basket_item = basket_item
                    assignment.assigned_date = today
                    assignment.approval_status = assigned_status
                    assignment.approved_by = approved_by_user
                    assignment.approval_date = approval_date_val
                    assignment.is_active = is_active_val
                    assignment.save()
                elif existing_tuple:
                    existing_tuple.course_basket_item = basket_item
                    existing_tuple.assigned_date = today
                    existing_tuple.is_active = is_active_val
                    existing_tuple.approval_status = assigned_status
                    existing_tuple.approved_by = approved_by_user
                    existing_tuple.approval_date = approval_date_val
                    existing_tuple.save()
                    assignment = existing_tuple
                else:
                    assignment = TeacherAssignment.objects.create(
                        teacher=teacher,
                        academic_class=academic_class,
                        subject=subject,
                        course_basket_item=basket_item,
                        assigned_date=today,
                        approval_status=assigned_status,
                        approved_by=approved_by_user,
                        approval_date=approval_date_val,
                        is_active=is_active_val
                    )

                saved_records.append({
                    "assignment_id": assignment.id,
                    "subject_name": subject.name,
                    "subject_code": subject.code,
                    "teacher_name": teacher.user.get_full_name() or teacher.user.username,
                    "teacher_id": teacher.id,
                    "is_cross_department": is_cross_dept,
                    "approval_status": assigned_status
                })

        return Response({
            "message": "Allocations saved successfully.",
            "count": len(saved_records),
            "department": dept.name,
            "department_code": dept.code,
            "saved_pairs": saved_records
        }, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['get'], url_path='cross-department')
    def cross_department_list(self, request):
        user = request.user
        qs = TeacherAssignment.objects.filter(
            is_active=True
        ).exclude(
            academic_class__course__department=F('teacher__department')
        ).select_related(
            'academic_class__course__department',
            'teacher__department',
            'teacher__user',
            'subject',
            'course_basket_item'
        )
        if user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            if dept:
                qs = qs.filter(Q(academic_class__course__department=dept) | Q(teacher__department=dept))

        serializer = TeacherAssignmentSerializer(qs, many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='approve')
    def approve_assignment(self, request, pk=None):
        assignment = self.get_object()
        action_val = str(request.data.get('action', '')).upper()
        if action_val not in ['APPROVE', 'REJECT']:
            return Response({"detail": "action must be APPROVE or REJECT."}, status=status.HTTP_400_BAD_REQUEST)

        if request.user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(request.user)
            if dept and assignment.teacher.department_id != dept.id:
                raise PermissionDenied("You can only action requests involving faculty from your own department.")

        if action_val == 'APPROVE':
            assignment.approval_status = 'APPROVED'
            assignment.is_active = True
            assignment.approved_by = request.user
            assignment.approval_date = timezone.now()
        else:
            assignment.approval_status = 'REJECTED'
            assignment.is_active = False

        assignment.save()
        return Response({
            "message": f"Assignment {assignment.approval_status.lower()}.",
            "assignment_id": assignment.id,
            "approval_status": assignment.approval_status
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], permission_classes=[IsAuthenticated])
    def my_assignments(self, request):
        user_assignments = self.get_queryset().filter(teacher__user=request.user, is_active=True)
        serializer = self.get_serializer(user_assignments, many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='my-subject-classes', permission_classes=[IsAuthenticated])
    def my_subject_classes(self, request):
        user = request.user
        try:
            profile = TeacherProfile.objects.get(user=user)
        except TeacherProfile.DoesNotExist:
            return Response({"detail": "Teacher profile not found."}, status=status.HTTP_404_NOT_FOUND)

        assignments = TeacherAssignment.objects.filter(
            teacher=profile,
            is_active=True
        ).select_related(
            'academic_class__course',
            'subject',
            'course_basket_item'
        ).order_by('academic_class__year_number', 'subject__code')

        cards = []
        for assign in assignments:
            if assign.course_basket_item_id:
                count = StudentSubjectEnrollment.objects.filter(
                    course_basket_item=assign.course_basket_item,
                    status=StudentSubjectEnrollment.Status.REGISTERED,
                    student_academic_enrollment__status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
                ).count()
            else:
                count = StudentAcademicEnrollment.objects.filter(
                    academic_class=assign.academic_class,
                    status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
                ).count()

            sessions_count = AttendanceSession.objects.filter(assignment=assign).count()

            cards.append({
                "id": assign.id,
                "subject_id": assign.subject.id,
                "subject_code": assign.subject.code,
                "subject_name": assign.subject.name,
                "credits": getattr(assign.subject, 'credits', 3),
                "academic_class_id": assign.academic_class.id,
                "academic_class_name": str(assign.academic_class),
                "course_name": assign.academic_class.course.name,
                "year_number": assign.academic_class.year_number,
                "semester_number": getattr(assign.subject, 'semester_number', assign.academic_class.year_number * 2 - 1),
                "enrolled_students": count,
                "total_sessions": sessions_count,
                "is_elective": bool(assign.course_basket_item_id),
                "paper_type": assign.course_basket_item.paper_type if assign.course_basket_item else "CORE"
            })

        return Response(cards, status=status.HTTP_200_OK)

    @action(detail=True, methods=['get'], url_path='workspace', permission_classes=[IsAuthenticated])
    def workspace(self, request, pk=None):
        assignment = self.get_object()
        user = request.user

        is_assigned_teacher = (assignment.teacher.user_id == user.id)
        is_admin = user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]
        is_dept_hod = False
        if user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            is_dept_hod = dept and (assignment.academic_class.course.department_id == dept.id)

        if not (is_assigned_teacher or is_admin or is_dept_hod):
            raise exceptions.PermissionDenied("You are not authorized to access this subject workspace.")

        if assignment.course_basket_item_id:
            enrollments = StudentAcademicEnrollment.objects.filter(
                status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
                subject_registrations__course_basket_item=assignment.course_basket_item,
                subject_registrations__status=StudentSubjectEnrollment.Status.REGISTERED
            ).select_related('student__user', 'academic_class').distinct().order_by('roll_number')
        else:
            enrollments = StudentAcademicEnrollment.objects.filter(
                academic_class=assignment.academic_class,
                status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
            ).select_related('student__user', 'academic_class').order_by('roll_number')

        roster = []
        for e in enrollments:
            total_subj_sessions = AttendanceRecord.objects.filter(
                enrollment=e,
                session__assignment=assignment
            ).count()
            attended_subj = AttendanceRecord.objects.filter(
                enrollment=e,
                session__assignment=assignment,
                status__in=['PRESENT', 'LATE']
            ).count()
            rate = round((attended_subj / total_subj_sessions * 100), 1) if total_subj_sessions > 0 else 100.0

            roster.append({
                "enrollment_id": e.id,
                "student_id": e.student.id,
                "roll_number": e.roll_number,
                "student_name": e.student.user.get_full_name() or e.student.user.username,
                "email": e.student.user.email,
                "attendance_rate": rate,
                "sessions_attended": attended_subj,
                "total_sessions": total_subj_sessions
            })

        recent_sessions = AttendanceSession.objects.filter(
            assignment=assignment
        ).order_by('-session_date', '-period_number')[:10]

        sessions_data = []
        for s in recent_sessions:
            rec_qs = s.records.all()
            tot = rec_qs.count()
            pres = rec_qs.filter(status='PRESENT').count()
            sessions_data.append({
                "id": s.id,
                "session_date": s.session_date.isoformat(),
                "period_number": s.period_number,
                "is_locked": s.is_locked,
                "total_roster": tot,
                "present_count": pres,
                "absent_count": tot - pres
            })

        return Response({
            "assignment": {
                "id": assignment.id,
                "subject_code": assignment.subject.code,
                "subject_name": assignment.subject.name,
                "credits": getattr(assignment.subject, 'credits', 3),
                "academic_class_id": assignment.academic_class.id,
                "academic_class_name": str(assignment.academic_class),
                "is_elective": bool(assignment.course_basket_item_id),
                "paper_type": assignment.course_basket_item.paper_type if assignment.course_basket_item else "CORE"
            },
            "roster": roster,
            "recent_sessions": sessions_data
        }, status=status.HTTP_200_OK)


# =============================================================================
# TEACHER DASHBOARD: ROLE-BASED SUMMARY VIEW
# =============================================================================

class TeacherDashboardSummaryView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if user.role != CustomUser.Role.TEACHER and not user.is_staff:
            return Response(
                {"detail": "Access restricted to teaching faculty."},
                status=status.HTTP_403_FORBIDDEN
            )

        try:
            profile = TeacherProfile.objects.select_related('department').get(user=user)
        except TeacherProfile.DoesNotExist:
            return Response(
                {"detail": "Teacher profile not found for this account."},
                status=status.HTTP_404_NOT_FOUND
            )

        today = timezone.localdate()
        day_map = {0: 'MON', 1: 'TUE', 2: 'WED', 3: 'THU', 4: 'FRI', 5: 'SAT', 6: 'SUN'}
        current_day_code = day_map.get(today.weekday(), 'MON')

        ct_assignment = ClassTeacherAssignment.objects.filter(faculty=user).select_related('academic_class').first()
        if ct_assignment:
            primary_class = ct_assignment.academic_class
        else:
            class_teacher_classes = AcademicClass.objects.filter(
                class_teacher=profile,
                is_active=True
            ).select_related('course', 'academic_year').order_by('-academic_year__is_current', '-id')
            primary_class = class_teacher_classes.first()

        is_class_teacher = primary_class is not None

        class_summary = None
        class_timetable = []
        pending_approvals = []
        pending_leaves_count = 0
        today_leaves_count = 0

        if is_class_teacher:
            active_enrollments = StudentAcademicEnrollment.objects.filter(
                academic_class=primary_class,
                status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
            )
            total_students = active_enrollments.count()

            daily_session = AttendanceSession.objects.filter(
                academic_class=primary_class,
                session_date=today,
                session_type=AttendanceSession.SessionType.CLASS_DAILY
            ).first()

            if daily_session:
                today_records = AttendanceRecord.objects.filter(session=daily_session)
                attendance_recorded_today = True
                present_today = today_records.filter(status__in=['PRESENT', 'LATE']).count()
                absent_today = today_records.filter(status='ABSENT').count()
                today_marked = today_records.count()
                today_attendance_pct = round((present_today / today_marked * 100), 1) if today_marked > 0 else 0.0
            else:
                class_session_filter = (
                    Q(academic_class=primary_class) |
                    Q(assignment__academic_class=primary_class) |
                    Q(timetable_slot__academic_class=primary_class)
                )
                today_sessions = AttendanceSession.objects.filter(
                    class_session_filter,
                    session_date=today
                )
                attendance_recorded_today = today_sessions.exists()

                class_record_filter = (
                    Q(session__academic_class=primary_class) |
                    Q(session__assignment__academic_class=primary_class) |
                    Q(session__timetable_slot__academic_class=primary_class)
                )
                today_records = AttendanceRecord.objects.filter(
                    class_record_filter,
                    session__session_date=today
                )
                present_today = today_records.filter(status__in=['PRESENT', 'LATE']).values('enrollment_id').distinct().count()
                absent_today = today_records.filter(status='ABSENT').values('enrollment_id').distinct().count()

                today_marked = present_today + absent_today
                today_attendance_pct = round((present_today / today_marked * 100), 1) if today_marked > 0 else 0.0

            late_today = today_records.filter(status='LATE').values('enrollment_id').distinct().count()
            late_comers_today = []
            for lr in today_records.filter(status='LATE').select_related(
                'enrollment__student__user',
                'enrollment__academic_class__course',
                'enrollment__academic_class__academic_year',
                'session__academic_class__course',
                'session__academic_class__academic_year'
            )[:10]:
                u = lr.enrollment.student.user
                arr_t = lr.late_time.strftime("%I:%M %p").lstrip('0') if lr.late_time else (lr.created_at.strftime("%I:%M %p").lstrip('0') if lr.created_at else "Late")
                cls_obj = primary_class or (lr.session.academic_class if lr.session else None) or (lr.enrollment.academic_class if lr.enrollment else None)
                course_code = cls_obj.course.code if cls_obj and cls_obj.course else "BCA"
                year_num = cls_obj.year_number if cls_obj and hasattr(cls_obj, 'year_number') else 1
                year_of_study = f"Year {year_num}"
                admission_batch = cls_obj.academic_year.name if cls_obj and cls_obj.academic_year else ""
                sem_num = getattr(cls_obj, 'current_semester', None) or (year_num * 2 - 1)
                semester = f"Sem {sem_num}"
                cohort_display = f"{course_code} · {year_of_study} · {semester}"
                late_comers_today.append({
                    "id": str(lr.id),
                    "student_name": u.get_full_name() or u.username,
                    "roll_number": lr.enrollment.roll_number,
                    "arrival_time": arr_t,
                    "course_code": course_code,
                    "year_of_study": year_of_study,
                    "admission_batch": admission_batch,
                    "semester_number": sem_num,
                    "semester": semester,
                    "cohort_display": cohort_display
                })

            class_record_filter = (
                Q(session__academic_class=primary_class) |
                Q(session__assignment__academic_class=primary_class) |
                Q(session__timetable_slot__academic_class=primary_class)
            )

            first_of_month = today.replace(day=1)
            month_records = AttendanceRecord.objects.filter(
                class_record_filter,
                session__session_date__gte=first_of_month,
                session__session_date__lte=today
            )
            total_month_recs = month_records.count()
            present_month_recs = month_records.filter(status__in=['PRESENT', 'LATE']).count()
            monthly_pct = round((present_month_recs / total_month_recs * 100), 1) if total_month_recs > 0 else 0.0

            all_records = AttendanceRecord.objects.filter(class_record_filter)
            total_all_recs = all_records.count()
            present_all_recs = all_records.filter(status__in=['PRESENT', 'LATE']).count()
            overall_pct = round((present_all_recs / total_all_recs * 100), 1) if total_all_recs > 0 else 0.0

            att_agg = AttendanceRecord.objects.filter(class_record_filter).values('enrollment_id').annotate(
                total=Count('id'),
                present=Count('id', filter=Q(status__in=['PRESENT', 'LATE']))
            )
            shortage_count = sum(
                1 for row in att_agg
                if row['total'] >= 3 and (row['present'] / row['total']) < 0.75
            )

            try:
                pending_leaves_qs = StudentLeaveRequest.objects.filter(
                    enrollment__academic_class=primary_class,
                    status='PENDING'
                ).select_related('enrollment__student__user').order_by('-created_at')

                pending_leaves_count = pending_leaves_qs.count()
                today_leaves_count = pending_leaves_qs.filter(created_at__date=today).count()

                for lr in pending_leaves_qs[:4]:
                    st_user = lr.enrollment.student.user
                    pending_approvals.append({
                        "id": str(lr.id),
                        "applicant_name": st_user.get_full_name() or st_user.username,
                        "type": getattr(lr, 'leave_type', 'Student Leave'),
                        "date": lr.created_at.strftime("%d %b") if hasattr(lr, 'created_at') and lr.created_at else "Recent",
                        "status": lr.status,
                        "action_url": f"/teacher/approvals?id={lr.id}"
                    })
            except Exception:
                pass

            class_slots = TimetableSlot.objects.filter(
                academic_class=primary_class,
                period__day_of_week=current_day_code,
                period__academic_year__is_current=True,
                is_active=True
            ).select_related(
                'period',
                'teacher_assignment__subject',
                'teacher_assignment__teacher__user',
                'substitute_teacher__user',
                'classroom'
            ).order_by('period__period_number')

            for slot in class_slots:
                assigned_faculty = slot.substitute_teacher or (
                    slot.teacher_assignment.teacher if slot.teacher_assignment else None
                )
                faculty_name = (
                    assigned_faculty.user.get_full_name() or assigned_faculty.user.username
                    if assigned_faculty and assigned_faculty.user else "Faculty TBD"
                )

                time_str = (
                    f"{slot.period.start_time.strftime('%H:%M')}-{slot.period.end_time.strftime('%H:%M')}"
                    if slot.period.start_time and slot.period.end_time
                    else f"Period {slot.period.period_number}"
                )

                class_timetable.append({
                    "slot_id": slot.id,
                    "period_number": slot.period.period_number,
                    "time": time_str,
                    "subject": slot.teacher_assignment.subject.name if slot.teacher_assignment and slot.teacher_assignment.subject else "Scheduled Period",
                    "subject_code": slot.teacher_assignment.subject.code if slot.teacher_assignment and slot.teacher_assignment.subject else "",
                    "faculty": faculty_name,
                    "room": slot.classroom.room_number if slot.classroom else "Classroom",
                    "slot_type": slot.slot_type
                })

            class_summary = {
                "class_id": primary_class.id,
                "class_name": str(primary_class),
                "year_number": primary_class.year_number,
                "course_code": primary_class.course.code,
                "academic_year": primary_class.academic_year.name if primary_class.academic_year else "2026-27",
                "total_students": total_students,
                "present_today": present_today,
                "absent_today": absent_today,
                "late_today": late_today,
                "late_comers_today": late_comers_today,
                "today_attendance_percentage": today_attendance_pct,
                "monthly_attendance_percentage": monthly_pct,
                "attendance_percentage": overall_pct,
                "attendance_recorded_today": attendance_recorded_today,
                "attendance_shortage_count": shortage_count,
                "pending_leave_requests": pending_leaves_count,
                "leave_requests_today": today_leaves_count
            }

        personal_slots = TimetableSlot.objects.filter(
            is_active=True,
            period__day_of_week=current_day_code,
            period__academic_year__is_current=True
        ).filter(
            Q(teacher_assignment__teacher=profile) | Q(substitute_teacher=profile)
        ).select_related(
            'period',
            'academic_class',
            'teacher_assignment__subject',
            'teacher_assignment__teacher__user',
            'substitute_teacher__user',
            'classroom'
        ).order_by('period__period_number')

        personal_timetable = []
        for slot in personal_slots:
            already_recorded = AttendanceSession.objects.filter(
                timetable_slot=slot,
                session_date=today
            ).exists()
            is_sub = (slot.substitute_teacher_id == profile.id)

            personal_timetable.append({
                "slot_id": slot.id,
                "period_number": slot.period.period_number,
                "time": (
                    f"{slot.period.start_time.strftime('%I:%M %p')} - {slot.period.end_time.strftime('%I:%M %p')}"
                    if slot.period.start_time and slot.period.end_time
                    else f"Period {slot.period.period_number}"
                ),
                "subject_code": slot.teacher_assignment.subject.code if slot.teacher_assignment and slot.teacher_assignment.subject else "",
                "subject_name": slot.teacher_assignment.subject.name if slot.teacher_assignment and slot.teacher_assignment.subject else "Subject",
                "academic_class_id": slot.academic_class.id,
                "academic_class_name": str(slot.academic_class),
                "classroom": slot.classroom.room_number if slot.classroom else "Standard Room",
                "is_substitute": is_sub,
                "already_recorded": already_recorded,
                "slot_type": slot.slot_type
            })

        assignments = TeacherAssignment.objects.filter(
            teacher=profile,
            is_active=True
        ).select_related('academic_class__course', 'subject', 'course_basket_item')

        subject_classes = []
        for assign in assignments:
            if assign.course_basket_item_id:
                enrolled_count = StudentSubjectEnrollment.objects.filter(
                    course_basket_item=assign.course_basket_item,
                    status=StudentSubjectEnrollment.Status.REGISTERED,
                    student_academic_enrollment__status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
                ).count()
            else:
                enrolled_count = StudentAcademicEnrollment.objects.filter(
                    academic_class=assign.academic_class,
                    status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
                ).count()

            sessions_count = AttendanceSession.objects.filter(assignment=assign).count()

            subject_classes.append({
                "assignment_id": assign.id,
                "subject_id": assign.subject.id,
                "subject_code": assign.subject.code,
                "subject_name": assign.subject.name,
                "academic_class_id": assign.academic_class.id,
                "academic_class_name": str(assign.academic_class),
                "semester_number": getattr(assign.subject, 'semester_number', assign.academic_class.year_number * 2 - 1),
                "enrolled_count": enrolled_count,
                "sessions_conducted": sessions_count,
                "is_elective": bool(assign.course_basket_item_id),
                "paper_type": assign.course_basket_item.paper_type if assign.course_basket_item else "CORE"
            })

        notices_qs = Notification.objects.filter(
            Q(recipient=user) | Q(sender=user)
        ).order_by('-created_at')[:8]

        recent_notices = []
        pinned_notice = None

        for n in notices_qs:
            item = {
                "id": str(n.id),
                "title": getattr(n, 'title', 'Academic Announcement'),
                "message": getattr(n, 'message', getattr(n, 'content', '')),
                "date": n.created_at.strftime("%d %b %Y") if hasattr(n, 'created_at') and n.created_at else "Recent",
                "category": getattr(n, 'notification_type', 'Academic'),
                "is_read": getattr(n, 'is_read', False)
            }
            if not pinned_notice:
                pinned_notice = item
            else:
                recent_notices.append(item)

        return Response({
            "teacher_profile": {
                "id": profile.id,
                "name": user.get_full_name() or user.username,
                "first_name": user.first_name or user.username,
                "employee_id": profile.employee_id,
                "department": profile.department.name,
                "department_code": profile.department.code,
                "designation": getattr(profile, 'designation', 'Assistant Professor')
            },
            "is_class_teacher": is_class_teacher,
            "class_summary": class_summary,
            "class_timetable": class_timetable,
            "timetable_today": personal_timetable,
            "personal_timetable": personal_timetable,
            "pending_approvals": pending_approvals,
            "pinned_notice": pinned_notice,
            "recent_notices": recent_notices[:4],
            "notices": [pinned_notice] + recent_notices[:4] if pinned_notice else recent_notices[:5],
            "subject_classes": subject_classes,
            "current_date_formatted": today.strftime("%a, %d %b %Y"),
            "current_day_name": today.strftime("%A")
        }, status=status.HTTP_200_OK)


# =============================================================================
# FINE VIEWSET
# =============================================================================

class TeacherFineViewSet(viewsets.ModelViewSet):
    queryset = StudentFine.objects.all()
    permission_classes = [IsAuthenticated]

    def get_teacher_class(self, user, class_id=None):
        if class_id:
            if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
                return AcademicClass.objects.filter(id=class_id, is_active=True).first()
            elif user.role == CustomUser.Role.HOD:
                dept = resolve_safe_hod_department(user)
                if not dept:
                    raise PermissionDenied("You are not an active HOD.")
                target = AcademicClass.objects.filter(id=class_id, course__department=dept, is_active=True).first()
                if not target:
                    raise PermissionDenied("Class does not belong to your department.")
                return target
            elif user.role == CustomUser.Role.TEACHER:
                target = AcademicClass.objects.filter(id=class_id, is_active=True).first()
                if not target:
                    return None
                is_ct = (
                    (target.class_teacher and target.class_teacher.user == user) or
                    ClassTeacherAssignment.objects.filter(academic_class=target, faculty=user).exists()
                )
                if not is_ct:
                    raise PermissionDenied("You are not authorized to access fines for this class.")
                return target

        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return AcademicClass.objects.filter(is_active=True).first()
        elif user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            return AcademicClass.objects.filter(course__department=dept, is_active=True).first() if dept else None
        elif user.role == CustomUser.Role.TEACHER:
            ct_assign = ClassTeacherAssignment.objects.filter(faculty=user, academic_class__is_active=True).first()
            if ct_assign:
                return ct_assign.academic_class
            tp = TeacherProfile.objects.filter(user=user).first()
            return AcademicClass.objects.filter(class_teacher=tp, is_active=True).first() if tp else None

        return None

    def list(self, request, *args, **kwargs):
        user = request.user

        if user.role == CustomUser.Role.STUDENT:
            fines_qs = StudentFine.objects.filter(
                enrollment__student__user=user
            ).select_related(
                'enrollment__student__user',
                'enrollment__academic_class',
                'issued_by'
            )
            all_fines = list(fines_qs)
            unpaid_fines = [f for f in all_fines if f.status == StudentFine.PaymentStatus.UNPAID]
            paid_fines = [f for f in all_fines if f.status == StudentFine.PaymentStatus.PAID]

            total_issued = sum(f.amount for f in all_fines) if all_fines else 0
            outstanding = sum(f.amount for f in unpaid_fines) if unpaid_fines else 0
            collected = sum(f.amount for f in paid_fines) if paid_fines else 0

            fines_data = []
            for f in all_fines:
                su = f.enrollment.student.user
                student_name = f"{su.first_name} {su.last_name}".strip() or su.username
                student_id = f.enrollment.student.admission_number or f.enrollment.roll_number or "BCA"
                rec_no = f.receipt_number or (f"REC-{f.id:04d}" if isinstance(f.id, int) else f"REC-{str(f.id)[:6].upper()}")
                fines_data.append({
                    "id": str(f.id),
                    "student_name": student_name,
                    "student_roll": student_id,
                    "fine_type": f.fine_type,
                    "reason": f.reason,
                    "amount": int(f.amount),
                    "date": f.date.strftime("%d %b %Y") if f.date else "Recent",
                    "status": f.status,
                    "receipt_number": rec_no,
                    "paid_at": f.paid_at.strftime("%d %b %Y") if f.paid_at else None
                })

            return Response({
                "metrics": {
                    "total_issued": int(total_issued),
                    "total_records": len(all_fines),
                    "outstanding": int(outstanding),
                    "unpaid_records": len(unpaid_fines),
                    "collected": int(collected),
                    "paid_records": len(paid_fines),
                    "students_with_dues": 1 if unpaid_fines else 0
                },
                "fines": fines_data,
                "students": []
            }, status=status.HTTP_200_OK)

        class_id = request.query_params.get('class_id') or request.query_params.get('academic_class_id')
        ct_class = self.get_teacher_class(user, class_id=class_id)
        if not ct_class:
            return Response({
                "metrics": {
                    "total_issued": 0,
                    "total_records": 0,
                    "outstanding": 0,
                    "unpaid_records": 0,
                    "collected": 0,
                    "paid_records": 0,
                    "students_with_dues": 0
                },
                "fines": [],
                "students": []
            }, status=status.HTTP_200_OK)

        fines_qs = StudentFine.objects.filter(
            enrollment__academic_class=ct_class
        ).select_related(
            'enrollment__student__user',
            'enrollment__academic_class',
            'issued_by'
        )

        all_fines = list(fines_qs)
        unpaid_fines = [f for f in all_fines if f.status == StudentFine.PaymentStatus.UNPAID]
        paid_fines = [f for f in all_fines if f.status == StudentFine.PaymentStatus.PAID]

        total_issued = sum(f.amount for f in all_fines) if all_fines else 0
        outstanding = sum(f.amount for f in unpaid_fines) if unpaid_fines else 0
        collected = sum(f.amount for f in paid_fines) if paid_fines else 0
        students_with_dues = len(set(f.enrollment.student_id for f in unpaid_fines)) if unpaid_fines else 0

        fines_data = []
        for f in all_fines:
            su = f.enrollment.student.user
            student_name = f"{su.first_name} {su.last_name}".strip() or su.username
            student_id = f.enrollment.student.admission_number or f.enrollment.roll_number or "BCA24001"

            rec_no = f.receipt_number
            if not rec_no:
                rec_no = f"REC-{f.id:04d}" if isinstance(f.id, int) else f"REC-{str(f.id)[:6].upper()}"

            fines_data.append({
                "id": str(f.id),
                "student_name": student_name,
                "student_roll": student_id,
                "fine_type": f.fine_type,
                "reason": f.reason,
                "amount": int(f.amount),
                "date": f.date.strftime("%d %b %Y") if f.date else "Recent",
                "status": f.status,
                "receipt_number": rec_no,
                "paid_at": f.paid_at.strftime("%d %b %Y") if f.paid_at else None
            })

        students_roster = []
        if ct_class:
            enrolls = StudentAcademicEnrollment.objects.filter(
                academic_class=ct_class
            ).select_related('student__user')

            for e in enrolls:
                if e.student and e.student.user:
                    su = e.student.user
                    students_roster.append({
                        "enrollment_id": str(e.id),
                        "name": f"{su.first_name} {su.last_name}".strip() or su.username,
                        "admission_number": e.student.admission_number or e.roll_number or "BCA"
                    })

        return Response({
            "metrics": {
                "total_issued": int(total_issued),
                "total_records": len(all_fines),
                "outstanding": int(outstanding),
                "unpaid_records": len(unpaid_fines),
                "collected": int(collected),
                "paid_records": len(paid_fines),
                "students_with_dues": students_with_dues
            },
            "fines": fines_data,
            "students": students_roster
        }, status=status.HTTP_200_OK)

    def create(self, request, *args, **kwargs):
        enrollment_id = request.data.get('enrollment_id')
        fine_type = request.data.get('fine_type', 'Disciplinary')
        reason = request.data.get('reason', '').strip()
        amount = request.data.get('amount', 100)
        date_val = request.data.get('date') or timezone.now().date()

        enrollment = StudentAcademicEnrollment.objects.filter(id=enrollment_id).select_related('academic_class__course__department').first()
        if not enrollment:
            return Response({"detail": "Student enrollment not found."}, status=status.HTTP_400_BAD_REQUEST)

        target_class = enrollment.academic_class
        if request.user.role == CustomUser.Role.TEACHER:
            is_ct = (
                (target_class.class_teacher and target_class.class_teacher.user == request.user) or
                ClassTeacherAssignment.objects.filter(academic_class=target_class, faculty=request.user).exists()
            )
            if not is_ct:
                raise PermissionDenied("You can only issue fines for students in your assigned class cohort.")
        elif request.user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(request.user)
            if not dept or target_class.course.department_id != dept.id:
                raise PermissionDenied("You can only issue fines for students in your department.")
        elif request.user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            raise PermissionDenied("You do not have permission to issue fines.")

        try:
            parsed_amount = Decimal(str(amount))
        except Exception:
            parsed_amount = Decimal('100.00')

        fine = StudentFine.objects.create(
            enrollment=enrollment,
            fine_type=fine_type,
            reason=reason,
            amount=parsed_amount,
            date=date_val,
            status=StudentFine.PaymentStatus.UNPAID,
            issued_by=request.user
        )

        if enrollment.student and enrollment.student.user:
            Notification.objects.create(
                recipient=enrollment.student.user,
                sender=request.user,
                title=f"Fine Issued: {fine_type}",
                message=f"A fine of ₹{parsed_amount} has been issued for: {reason}. Due immediately.",
                notification_type=Notification.NotificationType.SYSTEM,
                status='PUBLISHED'
            )

        return Response({"status": "success", "id": str(fine.id)}, status=status.HTTP_201_CREATED)

    def partial_update(self, request, pk=None, *args, **kwargs):
        user = request.user
        if user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL, CustomUser.Role.HOD, CustomUser.Role.TEACHER]:
            raise PermissionDenied("You are not authorized to update fine records.")

        fine = StudentFine.objects.filter(id=pk).select_related('enrollment__academic_class__course').first()
        if not fine:
            return Response({"detail": "Fine not found."}, status=status.HTTP_404_NOT_FOUND)

        if user.role == CustomUser.Role.TEACHER:
            ct_class = self.get_teacher_class(user)
            if not ct_class or fine.enrollment.academic_class_id != ct_class.id:
                raise PermissionDenied("You can only manage fines for students in your assigned class cohort.")
        elif user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            if not dept or fine.enrollment.academic_class.course.department_id != dept.id:
                raise PermissionDenied("You can only manage fines for students in your department.")

        fine_type = request.data.get('fine_type')
        reason = request.data.get('reason')
        amount = request.data.get('amount')
        date_val = request.data.get('date')
        status_val = request.data.get('status')

        if fine_type is not None:
            fine.fine_type = fine_type
        if reason is not None:
            fine.reason = reason.strip()
        if amount is not None:
            try:
                fine.amount = Decimal(str(amount))
            except Exception:
                pass
        if date_val:
            fine.date = date_val
        if status_val is not None:
            fine.status = status_val
            if status_val == StudentFine.PaymentStatus.PAID and not fine.paid_at:
                fine.paid_at = timezone.now()
                if not fine.receipt_number:
                    rec_id = f"{fine.id:04d}" if isinstance(fine.id, int) else str(fine.id)[:6].upper()
                    fine.receipt_number = f"REC-{timezone.now().strftime('%y%m')}-{rec_id}"

        fine.save()
        return Response({
            "status": "success",
            "id": str(fine.id),
            "message": "Fine updated successfully."
        }, status=status.HTTP_200_OK)

    def destroy(self, request, pk=None, *args, **kwargs):
        user = request.user
        if user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL, CustomUser.Role.HOD, CustomUser.Role.TEACHER]:
            raise PermissionDenied("You are not authorized to delete fines.")

        fine = StudentFine.objects.filter(id=pk).select_related('enrollment__academic_class__course').first()
        if not fine:
            return Response({"detail": "Fine not found."}, status=status.HTTP_404_NOT_FOUND)

        if user.role == CustomUser.Role.TEACHER:
            ct_class = self.get_teacher_class(user)
            if not ct_class or fine.enrollment.academic_class_id != ct_class.id:
                raise PermissionDenied("You can only manage fines for students in your assigned class cohort.")
        elif user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            if not dept or fine.enrollment.academic_class.course.department_id != dept.id:
                raise PermissionDenied("You can only manage fines for students in your department.")

        fine.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=['post'], url_path='mark-paid')
    def mark_paid(self, request, pk=None):
        user = request.user
        if user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL, CustomUser.Role.HOD, CustomUser.Role.TEACHER]:
            raise PermissionDenied("You are not authorized to mark fines as paid.")

        fine = StudentFine.objects.filter(id=pk).select_related('enrollment__academic_class__course').first()
        if not fine:
            return Response({"detail": "Fine not found."}, status=status.HTTP_404_NOT_FOUND)

        if user.role == CustomUser.Role.TEACHER:
            ct_class = self.get_teacher_class(user)
            if not ct_class or fine.enrollment.academic_class_id != ct_class.id:
                raise PermissionDenied("You can only manage fines for students in your assigned class cohort.")
        elif user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            if not dept or fine.enrollment.academic_class.course.department_id != dept.id:
                raise PermissionDenied("You can only manage fines for students in your department.")

        fine.status = StudentFine.PaymentStatus.PAID
        fine.paid_at = timezone.now()
        rec_id = f"{fine.id:04d}" if isinstance(fine.id, int) else str(fine.id)[:6].upper()
        fine.receipt_number = f"REC-{timezone.now().strftime('%y%m')}-{rec_id}"
        fine.save(update_fields=['status', 'paid_at', 'receipt_number'])

        return Response({
            "status": "success",
            "receipt_number": fine.receipt_number,
            "paid_at": fine.paid_at.strftime("%d %b %Y")
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='send-reminders')
    def send_reminders(self, request):
        ct_class = self.get_teacher_class(request.user)
        unpaid = StudentFine.objects.filter(status=StudentFine.PaymentStatus.UNPAID)
        if ct_class:
            unpaid = unpaid.filter(enrollment__academic_class=ct_class)

        count = 0
        for f in unpaid:
            if f.enrollment and f.enrollment.student and f.enrollment.student.user:
                Notification.objects.create(
                    recipient=f.enrollment.student.user,
                    sender=request.user,
                    title="Fine Payment Reminder",
                    message=f"Reminder: You have an outstanding fine of ₹{f.amount} ({f.fine_type}). Please clear the dues.",
                    notification_type=Notification.NotificationType.SYSTEM,
                    status='PUBLISHED'
                )
                count += 1

        return Response({"status": "success", "reminders_sent": count}, status=status.HTTP_200_OK)


# =============================================================================
# NOTES & STUDY MATERIAL VIEWSET
# =============================================================================

class TeacherNotesViewSet(viewsets.ModelViewSet):
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    queryset = SubjectNote.objects.all()

    ALLOWED_NOTE_EXTENSIONS = {'.pdf', '.doc', '.docx', '.ppt', '.pptx', '.txt', '.zip', '.png', '.jpg', '.jpeg'}
    MAX_NOTE_FILE_SIZE = 10 * 1024 * 1024  # 10 MB

    def validate_uploaded_note_file(self, file_obj):
        import os
        ext = os.path.splitext(file_obj.name)[1].lower()
        if ext not in self.ALLOWED_NOTE_EXTENSIONS:
            return f"Unsupported file extension '{ext}'. Allowed extensions are: {', '.join(sorted(self.ALLOWED_NOTE_EXTENSIONS))}."
        if file_obj.size > self.MAX_NOTE_FILE_SIZE:
            return f"File size ({round(file_obj.size / (1024 * 1024), 2)} MB) exceeds the maximum allowed limit of 10 MB."
        return None

    def get_teacher_class(self, user):
        ct_assign = ClassTeacherAssignment.objects.filter(faculty=user).first()
        if ct_assign:
            return ct_assign.academic_class
        tp = TeacherProfile.objects.filter(user=user).first()
        ct_class = AcademicClass.objects.filter(class_teacher=tp, is_active=True).first() if tp else None
        if not ct_class:
            ct_class = AcademicClass.objects.first()
        return ct_class

    @action(detail=False, methods=['get'], url_path='subjects')
    def class_subjects(self, request):
        user = request.user
        ct_class = self.get_teacher_class(user)
        if not ct_class:
            return Response([], status=status.HTTP_200_OK)

        assignments = TeacherAssignment.objects.filter(
            academic_class=ct_class,
            is_active=True
        ).select_related('subject', 'teacher__user')

        cards = []
        for a in assignments:
            sub = a.subject
            teacher_user = a.teacher.user if a.teacher else None
            teacher_name = (
                f"{teacher_user.first_name} {teacher_user.last_name}".strip() or teacher_user.username
                if teacher_user else "Faculty"
            )

            notes_count = SubjectNote.objects.filter(
                academic_class=ct_class,
                subject=sub
            ).count()

            cards.append({
                "assignment_id": str(a.id),
                "subject_id": str(sub.id),
                "subject_code": sub.code,
                "subject_name": sub.name,
                "credits": getattr(sub, 'credits', 4),
                "faculty_name": teacher_name,
                "notes_count": notes_count,
                "class_name": str(ct_class)
            })

        return Response({
            "class_name": str(ct_class),
            "subjects": cards
        }, status=status.HTTP_200_OK)

    def list(self, request, *args, **kwargs):
        user = request.user
        ct_class = self.get_teacher_class(user)
        subject_id = request.query_params.get('subject_id')

        qs = SubjectNote.objects.select_related('subject', 'uploaded_by', 'academic_class')
        if ct_class:
            qs = qs.filter(academic_class=ct_class)
        if subject_id:
            qs = qs.filter(subject_id=subject_id)

        notes_data = []
        for n in qs:
            up_user = n.uploaded_by
            uploader_name = (
                f"{up_user.first_name} {up_user.last_name}".strip() or up_user.username
                if up_user else "Class Teacher"
            )

            file_url = None
            file_name = None
            if n.file:
                file_url = request.build_absolute_uri(n.file.url)
                file_name = n.file.name.split('/')[-1]
            elif n.file_url:
                file_url = n.file_url
                file_name = "Download Document"

            notes_data.append({
                "id": str(n.id),
                "subject_id": str(n.subject_id),
                "subject_name": n.subject.name,
                "subject_code": n.subject.code,
                "title": n.title,
                "module": n.module,
                "description": n.description,
                "uploaded_by": uploader_name,
                "uploaded_at": n.created_at.strftime("%d %b %Y"),
                "file_url": file_url,
                "file_name": file_name,
                "is_mine": (n.uploaded_by == user)
            })

        return Response(notes_data, status=status.HTTP_200_OK)

    def create(self, request, *args, **kwargs):
        user = request.user
        ct_class = self.get_teacher_class(user)
        subject_id = request.data.get('subject_id')
        title = request.data.get('title', '').strip()
        module = request.data.get('module', 'Module 1')
        description = request.data.get('description', '').strip()
        file_obj = request.FILES.get('file')
        file_url = request.data.get('file_url', '').strip()

        if not subject_id or not title:
            return Response({"detail": "Subject and Title are required."}, status=status.HTTP_400_BAD_REQUEST)

        if file_obj:
            val_err = self.validate_uploaded_note_file(file_obj)
            if val_err:
                return Response({"detail": val_err}, status=status.HTTP_400_BAD_REQUEST)

        subject = Subject.objects.filter(id=subject_id).first()
        if not subject:
            return Response({"detail": "Subject not found."}, status=status.HTTP_404_NOT_FOUND)

        note = SubjectNote.objects.create(
            academic_class=ct_class,
            subject=subject,
            uploaded_by=user,
            title=title,
            module=module,
            description=description,
            file=file_obj,
            file_url=file_url or None
        )

        return Response({"status": "success", "id": str(note.id)}, status=status.HTTP_201_CREATED)

    def _check_note_permission(self, user, note):
        if not user or not user.is_authenticated:
            raise PermissionDenied("Authentication required.")
        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return True
        if note.uploaded_by == user:
            return True
        if user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            note_dept = (
                getattr(getattr(note.academic_class, 'course', None), 'department', None) or
                getattr(getattr(note.subject, 'course', None), 'department', None)
            )
            if dept and note_dept and note_dept.id == dept.id:
                return True
        raise PermissionDenied("You can only modify or delete notes that you uploaded or belong to your department.")

    def partial_update(self, request, pk=None, *args, **kwargs):
        note = SubjectNote.objects.filter(id=pk).select_related('academic_class__course__department', 'subject__course__department', 'uploaded_by').first()
        if not note:
            return Response({"detail": "Note not found."}, status=status.HTTP_404_NOT_FOUND)

        self._check_note_permission(request.user, note)

        title = request.data.get('title')
        module = request.data.get('module')
        description = request.data.get('description')
        file_obj = request.FILES.get('file')

        if title is not None:
            note.title = title.strip()
        if module is not None:
            note.module = module
        if description is not None:
            note.description = description.strip()
        if file_obj:
            val_err = self.validate_uploaded_note_file(file_obj)
            if val_err:
                return Response({"detail": val_err}, status=status.HTTP_400_BAD_REQUEST)
            note.file = file_obj

        note.save()
        return Response({"status": "success", "message": "Note updated."}, status=status.HTTP_200_OK)

    def destroy(self, request, pk=None, *args, **kwargs):
        note = SubjectNote.objects.filter(id=pk).select_related('academic_class__course__department', 'subject__course__department', 'uploaded_by').first()
        if not note:
            return Response({"detail": "Note not found."}, status=status.HTTP_404_NOT_FOUND)

        self._check_note_permission(request.user, note)

        note.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


# =============================================================================
# NOTICE VIEWSET
# =============================================================================

class NoticeViewSet(viewsets.ModelViewSet):
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        role = getattr(user, 'role', '')

        if role in ['HOD', 'ADMIN']:
            return Notification.objects.all().order_by('-created_at')

        ct_assignment = ClassTeacherAssignment.objects.filter(faculty=user).first()
        my_class = ct_assignment.academic_class if ct_assignment else None

        q_filter = Q(sender=user)

        if my_class and hasattr(Notification, 'academic_class'):
            q_filter |= Q(academic_class=my_class)

        return Notification.objects.filter(q_filter).distinct().order_by('-created_at')

    def perform_destroy(self, instance):
        if instance.sender != self.request.user and self.request.user.role not in ['HOD', 'ADMIN']:
            raise PermissionDenied("You are only allowed to delete notices created by you.")
        instance.delete()

    def perform_update(self, serializer):
        if serializer.instance.sender != self.request.user and self.request.user.role not in ['HOD', 'ADMIN']:
            raise PermissionDenied("You are only allowed to edit notices created by you.")
        serializer.save()



# =============================================================================
# CLASS TEACHER JOIN CODE & STUDENT OFFICIAL DETAILS & HISTORICAL MARKS
# =============================================================================

class TeacherClassJoinCodeView(APIView):
    permission_classes = [IsAuthenticated]

    def get_teacher_class(self, user, requested_class_id=None):
        tp = TeacherProfile.objects.filter(user=user).first()
        if requested_class_id:
            candidate = AcademicClass.objects.filter(id=requested_class_id, is_active=True).select_related('course__department', 'academic_year', 'class_teacher__user').first()
            if candidate:
                if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
                    return candidate
                if user.role == CustomUser.Role.HOD:
                    dept = resolve_safe_hod_department(user)
                    if dept and getattr(getattr(candidate, 'course', None), 'department_id', None) == dept.id:
                        return candidate
                if (candidate.class_teacher and candidate.class_teacher.user == user) or \
                   ClassTeacherAssignment.objects.filter(academic_class=candidate, faculty=user).exists():
                    return candidate

        ct_classes = AcademicClass.objects.filter(
            Q(class_teacher=tp) | Q(class_teacher_mapping__faculty=user),
            is_active=True
        ).select_related('course__department', 'academic_year', 'class_teacher__user')

        if ct_classes.exists():
            return ct_classes.first()

        if user.role in [CustomUser.Role.HOD, CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            dept = resolve_safe_hod_department(user) if user.role == CustomUser.Role.HOD else None
            if dept:
                return AcademicClass.objects.filter(course__department=dept, is_active=True).first()
            return AcademicClass.objects.filter(is_active=True).first()

        return None

    def get(self, request):
        user = request.user
        class_id = request.query_params.get('class_id')
        ct_class = self.get_teacher_class(user, class_id)
        if not ct_class:
            return Response({"detail": "No active class cohort assigned to your account."}, status=status.HTTP_404_NOT_FOUND)

        if not ct_class.join_code:
            from academics.models import generate_class_join_code
            ct_class.join_code = generate_class_join_code(ct_class)
            ct_class.save(update_fields=['join_code'])

        # Also collect all active classes assigned to this teacher
        tp = TeacherProfile.objects.filter(user=user).first()
        all_classes = AcademicClass.objects.filter(
            Q(class_teacher=tp) | Q(class_teacher_mapping__faculty=user),
            is_active=True
        ).select_related('course__department', 'academic_year').distinct()

        classes_data = [
            {
                "class_id": c.id,
                "class_name": str(c),
                "join_code": c.join_code,
                "course": c.course.code if c.course else "Course",
                "batch": c.academic_year.name if c.academic_year else "Batch",
                "semester": c.current_semester,
                "year_number": c.year_number
            }
            for c in all_classes
        ]

        return Response({
            "join_code": ct_class.join_code,
            "class_id": ct_class.id,
            "class_name": str(ct_class),
            "course": ct_class.course.code if ct_class.course else "Course",
            "department": ct_class.course.department.name if (ct_class.course and ct_class.course.department) else "Department",
            "batch": ct_class.academic_year.name if ct_class.academic_year else "Batch",
            "semester": ct_class.current_semester,
            "year_number": ct_class.year_number,
            "assigned_classes": classes_data
        }, status=status.HTTP_200_OK)

    def post(self, request):
        user = request.user
        class_id = request.data.get('class_id') or request.query_params.get('class_id')
        ct_class = self.get_teacher_class(user, class_id)
        if not ct_class:
            return Response({"detail": "No active class cohort assigned to your account."}, status=status.HTTP_404_NOT_FOUND)

        from academics.models import generate_class_join_code
        new_code = generate_class_join_code(ct_class)
        ct_class.join_code = new_code
        ct_class.save(update_fields=['join_code'])

        return Response({
            "status": "success",
            "join_code": ct_class.join_code,
            "class_id": ct_class.id,
            "class_name": str(ct_class),
            "message": "Class join code regenerated successfully."
        }, status=status.HTTP_200_OK)


class TeacherStudentOfficialDetailsView(APIView):
    permission_classes = [IsAuthenticated]

    def check_authorization(self, user, student):
        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return True
        if user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            return bool(dept and student.department_id == dept.id)
        if user.role == CustomUser.Role.TEACHER:
            tp = getattr(user, 'teacher_profile', None)
            if not tp:
                return False
            return AcademicClass.objects.filter(
                Q(class_teacher=tp) | Q(class_teacher_mapping__faculty=user),
                student_roster__student=student
            ).exists()
        return False

    def get(self, request, student_id):
        from students.models import StudentMaster
        student = get_object_or_404(StudentMaster.objects.select_related('user', 'department', 'course'), id=student_id)
        if not self.check_authorization(request.user, student):
            raise PermissionDenied("You are not authorized to view official details for this student.")

        enr = student.enrollments.order_by('-created_at').first()
        g_name = getattr(student, 'father_name', '') or getattr(student, 'mother_name', '') or 'Guardian'
        g_phone = getattr(student, 'guardian_phone', '') or getattr(student.user, 'phone_number', '') or getattr(student, 'emergency_contact', '') or ''
        g_email = getattr(student, 'guardian_email', '') or student.user.email
        g_rel = 'Father' if getattr(student, 'father_name', '') else ('Mother' if getattr(student, 'mother_name', '') else 'Guardian')

        return Response({
            "id": str(student.id),
            "full_name": student.user.get_full_name() or student.user.username,
            "email": student.user.email,
            "phone": getattr(student.user, 'phone_number', '') or student.emergency_contact or '',
            "admission_number": student.admission_number,
            "register_number": student.register_number,
            "roll_number": enr.roll_number if enr else "",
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
            "date_of_birth": str(student.date_of_birth) if student.date_of_birth else "",
            "is_approved": getattr(student, 'is_approved', False),
            "academic_status": student.academic_status,
            "class_name": str(enr.academic_class) if enr and enr.academic_class else ""
        }, status=status.HTTP_200_OK)

    def post(self, request, student_id):
        from students.models import StudentMaster
        student = get_object_or_404(StudentMaster.objects.select_related('user'), id=student_id)
        if not self.check_authorization(request.user, student):
            raise PermissionDenied("You are not authorized to edit official details for this student.")

        data = request.data
        if 'admission_number' in data and data['admission_number']:
            student.admission_number = str(data['admission_number']).strip().upper()
        if 'register_number' in data and data['register_number']:
            student.register_number = str(data['register_number']).strip().upper()
        if 'government_id' in data:
            student.government_id = str(data['government_id']).strip()
        if 'father_name' in data and data['father_name']:
            student.father_name = str(data['father_name']).strip()
        elif 'guardian_name' in data and data['guardian_name']:
            student.father_name = str(data['guardian_name']).strip()

        if 'mother_name' in data:
            student.mother_name = str(data['mother_name']).strip()
        if 'guardian_email' in data:
            student.guardian_email = str(data['guardian_email']).strip()
        if 'guardian_phone' in data and data['guardian_phone']:
            student.guardian_phone = str(data['guardian_phone']).strip()
        elif 'guardian_mobile' in data and data['guardian_mobile']:
            student.guardian_phone = str(data['guardian_mobile']).strip()

        if 'address' in data:
            student.address = str(data['address']).strip()
        elif 'home_city' in data and data['home_city']:
            student.address = str(data['home_city']).strip()

        if 'date_of_birth' in data and data['date_of_birth']:
            student.date_of_birth = data['date_of_birth']
        elif 'dob' in data and data['dob']:
            student.date_of_birth = data['dob']

        if 'phone' in data and data['phone']:
            if hasattr(student.user, 'phone_number'):
                student.user.phone_number = str(data['phone']).strip()
            student.emergency_contact = str(data['phone']).strip()
            student.user.save(update_fields=['phone_number'] if hasattr(student.user, 'phone_number') else [])

        if 'email' in data and data['email']:
            student.user.email = str(data['email']).strip()
            student.user.save(update_fields=['email'])

        student.save()

        if 'roll_number' in data and data['roll_number']:
            enr = student.enrollments.order_by('-created_at').first()
            if enr:
                enr.roll_number = str(data['roll_number']).strip().upper()
                enr.save(update_fields=['roll_number'])

        return Response({
            "status": "success",
            "message": "Student official details updated successfully."
        }, status=status.HTTP_200_OK)


class TeacherStudentHistoricalMarksView(APIView):
    permission_classes = [IsAuthenticated]

    def check_authorization(self, user, student):
        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return True
        if user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            return bool(dept and student.department_id == dept.id)
        if user.role == CustomUser.Role.TEACHER:
            tp = getattr(user, 'teacher_profile', None)
            if not tp:
                return False
            return AcademicClass.objects.filter(
                Q(class_teacher=tp) | Q(class_teacher_mapping__faculty=user),
                student_roster__student=student
            ).exists()
        return False

    def get(self, request, student_id):
        from students.models import StudentMaster, HistoricalSemesterMark
        student = get_object_or_404(StudentMaster, id=student_id)
        if not self.check_authorization(request.user, student):
            raise PermissionDenied("You are not authorized to view historical marks for this student.")

        marks = HistoricalSemesterMark.objects.filter(student=student).order_by('semester_number')
        data = []
        for m in marks:
            data.append({
                "id": str(m.id),
                "semester_number": m.semester_number,
                "sgpa": float(m.sgpa) if m.sgpa is not None else None,
                "total_marks": float(m.total_marks) if m.total_marks is not None else None,
                "max_marks": float(m.max_marks) if m.max_marks is not None else 600.0,
                "percentage": float(m.percentage) if m.percentage is not None else None,
                "credits_earned": float(m.credits_earned) if m.credits_earned is not None else None,
                "result_status": m.result_status,
                "subject_marks": m.subject_marks or [],
                "remarks": m.remarks or "",
                "entered_by": m.entered_by.get_full_name() if m.entered_by else None,
                "updated_at": m.updated_at.strftime("%d %b %Y") if m.updated_at else None
            })
        return Response(data, status=status.HTTP_200_OK)

    def post(self, request, student_id):
        from students.models import StudentMaster, HistoricalSemesterMark
        student = get_object_or_404(StudentMaster, id=student_id)
        if not self.check_authorization(request.user, student):
            raise PermissionDenied("You are not authorized to enter historical marks for this student.")

        data = request.data
        sem_num = int(data.get('semester_number') or 1)
        if not (1 <= sem_num <= 8):
            return Response({"detail": "Semester number must be between 1 and 8."}, status=status.HTTP_400_BAD_REQUEST)

        sgpa = data.get('sgpa')
        total_marks = data.get('total_marks')
        max_marks = data.get('max_marks', 600)
        credits_earned = data.get('credits_earned')
        percentage = data.get('percentage')
        if percentage is None and total_marks and max_marks and float(max_marks) > 0:
            percentage = round((float(total_marks) / float(max_marks)) * 100, 2)

        result_status = data.get('result_status', 'PASSED')
        subject_marks = data.get('subject_marks', [])
        remarks = data.get('remarks', '')

        record, created = HistoricalSemesterMark.objects.update_or_create(
            student=student,
            semester_number=sem_num,
            defaults={
                'sgpa': sgpa,
                'total_marks': total_marks,
                'max_marks': max_marks,
                'percentage': percentage,
                'credits_earned': credits_earned,
                'result_status': result_status,
                'subject_marks': subject_marks,
                'remarks': remarks,
                'entered_by': request.user
            }
        )

        return Response({
            "status": "success",
            "message": f"Semester {sem_num} marks {'recorded' if created else 'updated'} successfully.",
            "record_id": str(record.id)
        }, status=status.HTTP_200_OK)


class TeacherStudentDeleteView(APIView):
    """
    DELETE & POST /api/v1/faculty/students/<str:student_id>/delete/
    Permanently purges a student, cascade-deleting all academic enrollments,
    subject registrations, attendance records, marks, fines, leave requests,
    parent links, historical marks, and the associated auth CustomUser account.
    """
    permission_classes = [IsAuthenticated]

    def delete(self, request, student_id):
        return self._purge_student(request, student_id)

    def post(self, request, student_id):
        return self._purge_student(request, student_id)

    def _purge_student(self, request, student_id):
        user = request.user
        allowed_roles = [
            CustomUser.Role.TEACHER,
            CustomUser.Role.HOD,
            CustomUser.Role.ADMIN,
            CustomUser.Role.PRINCIPAL
        ]
        if user.role not in allowed_roles and not user.is_staff:
            raise PermissionDenied("You do not have permission to delete student records.")

        target_str = str(student_id).strip()
        student = None
        is_uuid = False
        try:
            uuid.UUID(target_str)
            is_uuid = True
        except (ValueError, TypeError):
            is_uuid = False

        if is_uuid:
            student = StudentMaster.objects.filter(
                Q(id=target_str) | Q(user_id=target_str)
            ).select_related('user', 'department', 'course').first()

        if not student:
            lookup = Q(admission_number__iexact=target_str) | Q(register_number__iexact=target_str)
            if target_str.isdigit():
                lookup |= Q(enrollments__id=int(target_str))
            student = StudentMaster.objects.filter(lookup).select_related('user', 'department', 'course').first()

        if not student and target_str.isdigit():
            enr = StudentAcademicEnrollment.objects.filter(id=int(target_str)).select_related('student__user').first()
            if enr:
                student = enr.student

        if not student:
            return Response({"detail": "Student record not found."}, status=status.HTTP_404_NOT_FOUND)

        # Authorization checks
        if user.role == CustomUser.Role.TEACHER:
            tp = getattr(user, 'teacher_profile', None)
            is_ct = False
            for en in student.enrollments.all():
                ac = en.academic_class
                if ac and (ac.class_teacher == tp or ClassTeacherAssignment.objects.filter(academic_class=ac, faculty=user).exists()):
                    is_ct = True
                    break
            if not is_ct and not user.is_staff:
                raise PermissionDenied("You can only delete students belonging to your assigned class cohort.")

        elif user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            if dept and student.department_id and student.department_id != dept.id:
                raise PermissionDenied("You can only delete students from your department.")

        student_name = student.user.get_full_name() or student.user.username if student.user else student.admission_number
        auth_user = student.user

        from attendance.models import AttendanceRecord
        from notifications.models import Notification

        with transaction.atomic():
            # 1. Purge all academic enrollments and related items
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

            # 2. Purge student master and relations
            student.parent_links.all().delete()
            student.historical_marks.all().delete()
            student.delete()

            # 3. Purge user account and associated auth records
            if auth_user:
                Notification.objects.filter(Q(recipient=auth_user) | Q(sender=auth_user)).delete()
                if hasattr(auth_user, 'password_otps'):
                    auth_user.password_otps.all().delete()
                auth_user.delete()

        return Response({
            "status": "success",
            "message": f"Student '{student_name}' and all associated enrollments, marks, attendance, and login credentials have been permanently deleted from the database."
        }, status=status.HTTP_200_OK)
