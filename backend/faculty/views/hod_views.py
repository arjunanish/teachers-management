import logging
import uuid
from django.db import transaction
from django.db.models import Q, Max
from django.utils import timezone
from django.shortcuts import get_object_or_404

from rest_framework import viewsets, status, generics
from rest_framework.views import APIView, PermissionDenied
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated

from common.permissions import IsHODUserRole
from common.utils import ensure_hod_teacher_profile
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
    StudentMaster,
    StudentAcademicEnrollment,
    StudentSubjectEnrollment,
)
from notifications.models import Notification
from attendance.models import AttendanceSession, AttendanceRecord

from ..models import TeacherProfile, TeacherAssignment, ClassTeacherAssignment
from ..serializers import FacultyMemberSerializer, ClassTeacherAssignmentSerializer
from .utils import resolve_safe_hod_department, sync_batch_class_teachers

logger = logging.getLogger(__name__)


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
                assignment, created = ClassTeacherAssignment.objects.update_or_create(
                    academic_class=academic_class,
                    defaults={'faculty': faculty_user}
                )

                if teacher_profile and hasattr(academic_class, 'class_teacher'):
                    academic_class.class_teacher = teacher_profile
                    academic_class.save(update_fields=['class_teacher'])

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
            notices_qs = (
                Notification.objects.filter(
                    status='PUBLISHED'
                )
                .filter(
                    Q(recipient=user)
                    | Q(sender__role__in=[CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN], target_audience='COLLEGE_ALL')
                )
                .select_related('sender')
                .order_by('-is_pinned', '-created_at')[:6]
            )
            seen_hod_notices = set()
            for n in notices_qs:
                dedup_key = (n.title, n.sender_id)
                if dedup_key in seen_hod_notices and n.recipient_id != user.id:
                    continue
                seen_hod_notices.add(dedup_key)
                s_name = (
                    f"{n.sender.first_name} {n.sender.last_name}".strip() or n.sender.username
                    if n.sender
                    else "Academic Administration"
                )
                notices.append({
                    "id": str(n.id),
                    "title": getattr(n, 'title', 'Department Notice'),
                    "message": getattr(n, 'message', ''),
                    "sender_name": s_name,
                    "due_date": n.due_date.isoformat() if getattr(n, 'due_date', None) else None,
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

        from timetable.models import TimetableSlot

        data = []
        pending_list = list(pending_assignments)
        pending_ids = [ta.id for ta in pending_list]
        slots_by_ta = {}
        if pending_ids:
            for s in TimetableSlot.objects.filter(
                teacher_assignment_id__in=pending_ids,
                is_active=False,
            ).select_related('period', 'classroom').order_by('period__day_of_week', 'period__period_number'):
                slots_by_ta.setdefault(s.teacher_assignment_id, []).append({
                    "slot_id": s.id,
                    "day_of_week": s.period.day_of_week if s.period else "",
                    "period_number": s.period.period_number if s.period else None,
                    "classroom": s.classroom.room_number if s.classroom else "",
                })

        for ta in pending_list:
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
            pending_slots = slots_by_ta.get(ta.id, [])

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
                "approval_status": "PENDING",
                "pending_slots_count": len(pending_slots),
                "pending_slots": pending_slots,
            })

        return Response(data, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='action-cross-department')
    def action_cross_department(self, request, pk=None):
        dept = resolve_safe_hod_department(request.user)
        action_choice = str(request.data.get('action', 'APPROVE')).upper()
        if action_choice not in ['APPROVE', 'REJECT']:
            return Response({"detail": "action must be APPROVE or REJECT."}, status=status.HTTP_400_BAD_REQUEST)

        assignment = get_object_or_404(
            TeacherAssignment.objects.select_related(
                'teacher__user',
                'teacher__department',
                'subject',
                'academic_class__course__department'
            ),
            pk=pk
        )

        if getattr(request.user, 'role', '') == CustomUser.Role.HOD:
            if not dept or assignment.teacher.department_id != dept.id:
                raise PermissionDenied("You can only action requests involving faculty from your own department.")

        requesting_dept = assignment.academic_class.course.department if (assignment.academic_class and assignment.academic_class.course) else None
        teacher_full_name = assignment.teacher.user.get_full_name() or assignment.teacher.user.username
        sub_display = f"{assignment.subject.code} - {assignment.subject.name}" if assignment.subject else "assigned course"

        from timetable.models import TimetableSlot
        from timetable.services import TimetableConflictService

        if action_choice == 'APPROVE':
            activated_slots = 0
            slot_conflicts = []
            with transaction.atomic():
                assignment.approval_status = 'APPROVED'
                assignment.is_active = True
                assignment.approved_by = request.user
                assignment.approval_date = timezone.now()
                assignment.save(update_fields=['approval_status', 'is_active', 'approved_by', 'approval_date', 'updated_at'])

                pending_slots = TimetableSlot.objects.filter(
                    teacher_assignment=assignment,
                    is_active=False,
                ).select_related('period', 'academic_class', 'course_basket_item', 'classroom')
                for slot in pending_slots:
                    conflicts = TimetableConflictService.check_conflicts(
                        period=slot.period,
                        teacher_assignment=assignment,
                        slot_type=slot.slot_type,
                        academic_class=slot.academic_class,
                        course_basket_item=slot.course_basket_item,
                        classroom=slot.classroom,
                        exclude_slot_id=slot.id,
                    )
                    if conflicts:
                        slot_conflicts.extend([c['message'] for c in conflicts])
                    else:
                        slot.is_active = True
                        slot.save(update_fields=['is_active', 'updated_at'])
                        activated_slots += 1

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
                    logger.error("Cross-dept notification error: %s", notify_err)

            return Response({
                "message": f"Cross-department assignment for {teacher_full_name} approved successfully.",
                "approval_status": "APPROVED",
                "activated_slots": activated_slots,
                "slot_conflicts": slot_conflicts,
            }, status=status.HTTP_200_OK)
        else:
            with transaction.atomic():
                assignment.approval_status = 'REJECTED'
                assignment.is_active = False
                assignment.save(update_fields=['approval_status', 'is_active', 'updated_at'])
                TimetableSlot.objects.filter(teacher_assignment=assignment, is_active=False).delete()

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
                    logger.error("Cross-dept notification error: %s", notify_err)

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