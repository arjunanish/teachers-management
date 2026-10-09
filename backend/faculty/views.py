from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from django.shortcuts import render, get_object_or_404
from rest_framework import viewsets, status, exceptions
from rest_framework.views import APIView
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.filters import SearchFilter

from common.permissions import IsAdminUserRole, IsHODUserRole
from common.utils import get_active_hod_department
from common.models import AuditLog

from accounts.models import CustomUser
from academics.models import (
    Subject,
    AcademicClass,
    Department,
    DepartmentHODAssignment,
    CourseBasketItem,
)
from students.models import StudentMaster, StudentAcademicEnrollment
from notifications.models import Notification
from attendance.models import AttendanceSession, AttendanceRecord

from .models import TeacherProfile, TeacherAssignment
from .serializers import TeacherProfileSerializer, TeacherAssignmentSerializer


class HODDashboardSummaryView(APIView):
    """
    GET /api/v1/faculty/dashboard-summary/
    Strictly scoped to the calling HOD's active DepartmentHODAssignment.
    Zero hardcoded department fallbacks.
    """
    permission_classes = [IsAuthenticated, IsHODUserRole]

    def get(self, request):
        user = request.user
        today = timezone.localdate()

        # 1. Authoritative active department resolution (Throws 403 if unassigned)
        dept = get_active_hod_department(user, raise_exception=True)

        # 2. Total Teachers (Filtered strictly to this department)
        teachers_qs = TeacherProfile.objects.filter(department=dept).select_related('user')
        total_teachers = teachers_qs.count()
        if hasattr(TeacherProfile, 'is_active'):
            active_teachers = teachers_qs.filter(is_active=True).count()
        else:
            active_teachers = teachers_qs.filter(user__account_status='ACTIVE').count()

        # 3. Total Students (Filtered strictly to this department)
        students_qs = StudentMaster.objects.filter(department=dept)
        if hasattr(StudentMaster, 'academic_status'):
            total_students = students_qs.filter(academic_status='ACTIVE').count()
        elif hasattr(StudentMaster, 'is_active'):
            total_students = students_qs.filter(is_active=True).count()
        else:
            total_students = students_qs.count()

        # 4. Total Subjects (Offered under courses of this department)
        subjects_qs = Subject.objects.filter(course__department=dept) if hasattr(Subject, 'course') else Subject.objects.filter(department=dept)
        total_subjects = subjects_qs.count()

        # 5. Pending Teacher Approvals
        pending_teachers_qs = TeacherProfile.objects.filter(
            department=dept,
            user__account_status='PENDING'
        ).select_related('user').order_by('-created_at') if hasattr(TeacherProfile, 'created_at') else TeacherProfile.objects.filter(
            department=dept,
            user__account_status='PENDING'
        ).select_related('user')

        pending_count = pending_teachers_qs.count()

        pending_items = []
        for p in pending_teachers_qs[:5]:
            pending_items.append({
                "id": str(p.user.id),
                "request_type": "Teacher registration",
                "submitted_by": p.user.get_full_name() or p.user.username,
                "meta": f"Application · {p.created_at.strftime('%b %d') if hasattr(p, 'created_at') and p.created_at else 'Recent'}",
                "status": "New"
            })

        # 6. Today's Late Comers (Live attendance records from today's sessions)
        late_comers = []
        try:
            late_records = AttendanceRecord.objects.filter(
                session__session_date=today,
                session__assignment__academic_class__course__department=dept,
                status='LATE'
            ).select_related('enrollment__student__user', 'session__assignment__academic_class').order_by('-id')[:5]

            for r in late_records:
                cls_obj = r.session.assignment.academic_class
                sem_str = f"S{cls_obj.year_number * 2 - 1}" if hasattr(cls_obj, 'year_number') else getattr(cls_obj, 'name', 'Class')
                arr_time = r.session.start_time.strftime("%I:%M %p") if getattr(r.session, 'start_time', None) else "09:45 AM"
                student_user = r.enrollment.student.user if hasattr(r, 'enrollment') and r.enrollment else None
                late_comers.append({
                    "id": str(r.enrollment.student.id) if r.enrollment else str(r.id),
                    "name": (student_user.get_full_name() or student_user.username) if student_user else "Student",
                    "class_name": sem_str,
                    "arrival_time": arr_time
                })
        except Exception:
            pass

        # 7. Departmental Attendance & Running Semesters
        semester_attendance = []
        total_records_all = 0
        present_records_all = 0
        try:
            active_classes = AcademicClass.objects.filter(
                course__department=dept,
                is_active=True
            ).order_by('year_number')

            for ac in active_classes:
                sem_label = f"Semester {ac.year_number * 2 - 1}" if hasattr(ac, 'year_number') else ac.name
                records = AttendanceRecord.objects.filter(
                    session__assignment__academic_class=ac
                )
                tot = records.count()
                pres = records.filter(status__in=['PRESENT', 'LATE']).count()
                rate = round((pres / tot * 100), 1) if tot > 0 else 0.0
                semester_attendance.append({
                    "label": sem_label,
                    "percentage": rate
                })
                total_records_all += tot
                present_records_all += pres
        except Exception:
            pass

        avg_attendance = round((present_records_all / total_records_all * 100), 1) if total_records_all > 0 else 0.0

        # 8. Notices (Department notices or announcements)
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

        # 9. Recent Activity
        recent_activity = []
        try:
            sessions = AttendanceSession.objects.filter(
                assignment__academic_class__course__department=dept
            ).select_related('assignment__academic_class', 'assignment__teacher__user').order_by('-id')[:2]

            for s in sessions:
                cls_name = s.assignment.academic_class.name if s.assignment and s.assignment.academic_class else "Class"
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

        # 10. Timetable Schedule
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

        return Response({
            "counts": {
                "teachers": total_teachers,
                "active_teachers": active_teachers,
                "students": total_students,
                "subjects": total_subjects,
                "pending_approvals": pending_count,
            },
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
    """
    Endpoints for HOD reviewing and approving newly registered teachers.
    GET  /api/v1/faculty/pending/
    POST /api/v1/faculty/pending/<id>/approve/
    POST /api/v1/faculty/pending/<id>/reject/
    """
    permission_classes = [IsAuthenticated, IsHODUserRole]

    def list(self, request):
        dept = get_active_hod_department(request.user, raise_exception=True)

        pending_teachers = TeacherProfile.objects.filter(
            department=dept,
            user__account_status='PENDING'
        ).select_related('user', 'department').order_by('-created_at' if hasattr(TeacherProfile, 'created_at') else '-id')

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
        dept = get_active_hod_department(request.user, raise_exception=True)
        try:
            teacher = TeacherProfile.objects.select_related('user').get(id=pk, department=dept)
        except TeacherProfile.DoesNotExist:
            return Response({"detail": "Pending teacher record not found in your department."}, status=status.HTTP_404_NOT_FOUND)

        with transaction.atomic():
            teacher.user.account_status = CustomUser.AccountStatus.ACTIVE
            teacher.user.is_active = True
            teacher.user.save(update_fields=['account_status', 'is_active', 'updated_at'] if hasattr(CustomUser, 'updated_at') else ['account_status', 'is_active'])

            teacher.is_active = True
            teacher.save(update_fields=['is_active', 'updated_at'] if hasattr(TeacherProfile, 'updated_at') else ['is_active'])

        return Response({"message": f"{teacher.user.get_full_name() or teacher.user.username} approved successfully."}, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'])
    def reject(self, request, pk=None):
        dept = get_active_hod_department(request.user, raise_exception=True)
        reason = request.data.get('rejection_reason', 'Rejected by HOD')

        try:
            teacher = TeacherProfile.objects.select_related('user').get(id=pk, department=dept)
        except TeacherProfile.DoesNotExist:
            return Response({"detail": "Pending teacher record not found in your department."}, status=status.HTTP_404_NOT_FOUND)

        with transaction.atomic():
            teacher.user.account_status = 'REJECTED'
            teacher.user.is_active = False
            teacher.user.save(update_fields=['account_status', 'is_active', 'updated_at'] if hasattr(CustomUser, 'updated_at') else ['account_status', 'is_active'])

            teacher.is_active = False
            teacher.save(update_fields=['is_active', 'updated_at'] if hasattr(TeacherProfile, 'updated_at') else ['is_active'])

        return Response({"message": f"{teacher.user.get_full_name() or teacher.user.username} registration rejected."}, status=status.HTTP_200_OK)
class HODFacultyManagementViewSet(viewsets.ViewSet):
    """
    Dedicated HOD faculty management & workload endpoints:
    GET  /api/v1/faculty/hod/teachers/
    POST /api/v1/faculty/hod/teachers/assign/
    POST /api/v1/faculty/hod/teachers/assign-class-teacher/
    """
    permission_classes = [IsAuthenticated, IsHODUserRole]

    def list(self, request):
        dept = get_active_hod_department(request.user, raise_exception=True)

        teachers = TeacherProfile.objects.filter(
            department=dept
        ).select_related('user', 'department').order_by('id')

        data = []
        for t in teachers:
            active_assignments = TeacherAssignment.objects.filter(
                teacher=t,
                is_active=True
            ).select_related('subject', 'academic_class')

            # Look up primary classes where this teacher is assigned as class teacher
            class_teacher_classes = AcademicClass.objects.filter(class_teacher=t)
            class_teacher_of = [str(c) for c in class_teacher_classes]

            total_credits = sum(getattr(a.subject, 'credits', 3) for a in active_assignments if a.subject)

            data.append({
                "id": str(t.id),
                "user_id": str(t.user.id),
                "full_name": t.user.get_full_name() or t.user.username,
                "username": t.user.username,
                "email": t.user.email,
                "phone": getattr(t.user, 'phone_number', '') or '',
                "employee_id": t.employee_id,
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
        dept = get_active_hod_department(request.user, raise_exception=True)
        teacher_id = request.data.get('teacher_id')
        class_id = request.data.get('academic_class_id')
        subject_id = request.data.get('subject_id')
        basket_item_id = request.data.get('course_basket_item_id')

        try:
            teacher_queryset = TeacherProfile.objects.select_related('user')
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

        with transaction.atomic():
            assignment = TeacherAssignment.objects.select_for_update().filter(
                teacher=teacher,
                academic_class=academic_class,
                subject=subject
            ).first()
            created = assignment is None
            if created:
                assignment = TeacherAssignment.objects.create(
                    teacher=teacher,
                    academic_class=academic_class,
                    subject=subject,
                    course_basket_item=basket_item,
                    is_active=True
                )
            elif basket_item and assignment.course_basket_item_id not in (None, basket_item.id):
                return Response(
                    {"detail": "This teacher, class, and subject already have a different basket assignment."},
                    status=status.HTTP_400_BAD_REQUEST
                )
            else:
                changed_fields = []
                if basket_item and assignment.course_basket_item_id is None:
                    assignment.course_basket_item = basket_item
                    changed_fields.append('course_basket_item')
                if not assignment.is_active:
                    assignment.is_active = True
                    changed_fields.append('is_active')
                if changed_fields:
                    assignment.save(update_fields=changed_fields + ['updated_at'])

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
                    "department_id": dept.id
                }
            )

        return Response({
            "message": f"Successfully assigned {subject.name} to {teacher.user.username} for {academic_class}."
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='assign-class-teacher')
    def assign_class_teacher(self, request):
        dept = get_active_hod_department(request.user, raise_exception=True)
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


class TeacherProfileViewSet(viewsets.ModelViewSet):
    """
    Teacher Profile management.
    HOD can view and manage faculty strictly belonging to their active department.
    """
    serializer_class = TeacherProfileSerializer
    permission_classes = [IsAuthenticated]
    filter_backends = [SearchFilter]
    search_fields = ['employee_id', 'user__first_name', 'user__last_name', 'user__email', 'specialization']

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return TeacherProfile.objects.none()

        qs = TeacherProfile.objects.select_related('user', 'department').order_by('id')

        # 1. HOD: Strictly scoped to active DepartmentHODAssignment
        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            return qs.filter(department=dept)

        # 2. Institutional Admin & Principal: College-wide access
        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            dept_id = self.request.query_params.get('department')
            if dept_id:
                qs = qs.filter(department_id=dept_id)
            return qs

        # 3. Teacher: Own profile only
        if user.role == CustomUser.Role.TEACHER:
            return qs.filter(user=user)

        return TeacherProfile.objects.none()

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
            profile = TeacherProfile.objects.select_related('user', 'department').get(user=request.user)
            serializer = self.get_serializer(profile)
            return Response(serializer.data, status=status.HTTP_200_OK)
        except TeacherProfile.DoesNotExist:
            return Response(
                {"error": "No faculty profile associated with this account."},
                status=status.HTTP_404_NOT_FOUND
            )

    @action(detail=True, methods=['get'])
    def workload(self, request, pk=None):
        """
        GET /api/v1/faculty/teachers/<id>/workload/
        Returns comprehensive workload breakdown and assigned subjects.
        """
        teacher = self.get_object()

        assignments = TeacherAssignment.objects.filter(
            teacher=teacher,
            is_active=True
        ).select_related(
            'subject',
            'academic_class__course',
            'course_basket_item'
        )

        total_credits = 0
        allocated_subjects = []

        for a in assignments:
            subj_credits = getattr(a.subject, 'credits', 3) if a.subject else 0
            total_credits += subj_credits

            allocated_subjects.append({
                "assignment_id": a.id,
                "subject_id": a.subject.id if a.subject else None,
                "subject_code": a.subject.code if a.subject else "—",
                "subject_name": a.subject.name if a.subject else "—",
                "credits": subj_credits,
                "class_id": a.academic_class.id if a.academic_class else None,
                "class_name": str(a.academic_class) if a.academic_class else "—",
                "paper_type": a.course_basket_item.paper_type if a.course_basket_item else "CORE",
                "assigned_date": a.assigned_date.strftime("%d %b %Y") if a.assigned_date else "—"
            })

        return Response({
            "teacher": {
                "id": teacher.id,
                "employee_id": teacher.employee_id,
                "name": teacher.user.get_full_name() or teacher.user.username,
                "email": teacher.user.email,
                "qualification": teacher.qualification or "—",
                "specialization": teacher.specialization or "—",
                "is_active": teacher.is_active,
                "department": teacher.department.name
            },
            "metrics": {
                "total_assignments": assignments.count(),
                "total_credits": total_credits,
                "estimated_weekly_hours": total_credits
            },
            "assignments": allocated_subjects
        }, status=status.HTTP_200_OK)


class TeacherAssignmentViewSet(viewsets.ModelViewSet):
    """
    Teacher Workload & Subject Assignment management.
    HOD authority over assignments is strictly determined by the TARGET AcademicClass department.
    """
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

        # 1. HOD:
        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            # For writes/updates/deletions, HOD ONLY owns assignments targeting their department's classes
            if self.action in ['update', 'partial_update', 'destroy']:
                return qs.filter(academic_class__course__department=dept)
            
            # For read/list: Sees all assignments targeting own classes OR where own teachers are assigned
            return qs.filter(
                Q(academic_class__course__department=dept) | Q(teacher__department=dept)
            ).distinct()

        # 2. Institutional Admin & Principal: College-wide access
        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return qs

        # 3. Teacher: Own workload assignments only
        if user.role == CustomUser.Role.TEACHER:
            return qs.filter(teacher__user=user, is_active=True)

        return TeacherAssignment.objects.none()

    def get_permissions(self):
        if self.action in ['create', 'update', 'partial_update', 'destroy']:
            return [IsAuthenticated(), IsHODUserRole()]
        return [IsAuthenticated()]

    def perform_create(self, serializer):
        user = self.request.user
        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            teacher = serializer.validated_data.get('teacher')
            acad_class = serializer.validated_data.get('academic_class')
            basket_item = serializer.validated_data.get('course_basket_item')

            # The target class MUST belong to the HOD's department
            is_own_class = acad_class and hasattr(acad_class, 'course') and acad_class.course.department_id == dept.id
            is_own_teacher = teacher and teacher.department_id == dept.id

            if not is_own_class:
                raise exceptions.PermissionDenied(
                    "You cannot create assignments for an academic class outside your department."
                )

            # Core subjects require a department teacher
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

        serializer.save()

    def perform_update(self, serializer):
        user = self.request.user
        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            acad_class = serializer.validated_data.get('academic_class')
            if acad_class and getattr(acad_class.course, 'department_id', None) != dept.id:
                raise exceptions.PermissionDenied(
                    "Cannot reassign target academic class outside your department."
                )
        serializer.save()

    @action(detail=False, methods=['get'], permission_classes=[IsAuthenticated])
    def my_assignments(self, request):
        user_assignments = self.get_queryset().filter(teacher__user=request.user, is_active=True)
        serializer = self.get_serializer(user_assignments, many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)