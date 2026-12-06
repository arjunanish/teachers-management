import os
import logging
from django.db import models, transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import generics, status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework_simplejwt.views import TokenObtainPairView

from common.permissions import IsPrincipalUserRole, IsPrincipalOrAdmin, IsActiveHODUser
from common.models import AuditLog
from faculty.models import TeacherProfile
from students.models import StudentMaster
from academics.models import Department, DepartmentHODAssignment, Course, AcademicClass, Subject
from notifications.models import Notification
from common.utils import get_active_hod_department

from .models import CustomUser
from .permissions import IsInstitutionalAdmin, IsCollegePrincipal, IsActiveHOD, IsActiveTeacher
from .serializers import (
    CustomTokenObtainPairSerializer,
    PrincipalRegistrationSerializer,
    PendingPrincipalApprovalSerializer,
    HODRegistrationSerializer,
    PendingHODApprovalSerializer,
    HODAssignAndApproveSerializer,
    RejectionPayloadSerializer,
    TeacherRegistrationSerializer,
    PendingTeacherApprovalSerializer,
    StudentRegistrationSerializer,
    PendingStudentApprovalSerializer,
)

logger = logging.getLogger(__name__)


class CustomTokenObtainPairView(TokenObtainPairView):
    """
    POST /api/v1/auth/login/
    Enforces account_status == 'ACTIVE'.
    """
    serializer_class = CustomTokenObtainPairSerializer
    throttle_scope = 'login'


class LogoutView(generics.GenericAPIView):
    """
    POST /api/v1/auth/logout/
    Blacklists the submitted refresh token so it can no longer be used.
    """
    permission_classes = [AllowAny]
    throttle_scope = 'login'

    def post(self, request):
        refresh_token = request.data.get('refresh') or request.data.get('refresh_token')
        if not refresh_token:
            return Response({"detail": "Refresh token is required."}, status=status.HTTP_400_BAD_REQUEST)
        try:
            from rest_framework_simplejwt.tokens import RefreshToken
            token = RefreshToken(refresh_token)
            token.blacklist()
            return Response({"message": "Successfully logged out."}, status=status.HTTP_200_OK)
        except Exception as e:
            logger.info(f"Logout token notice: {e}")
            return Response({"message": "Token was already invalid or expired."}, status=status.HTTP_200_OK)


def _execute_hod_assignment_atomic(department, candidate_user, actor_user):
    """
    Single source of truth utility for atomic HOD appointment and reassignment.
    Safely retires any existing active HOD for the department, links English streams
    (BA Communicative English & BA Literature) under one HOD account when applicable,
    and provisions the TeacherProfile so HOD/Subject Teacher access works seamlessly.
    """
    from common.utils import (
        classify_language_department,
        ensure_english_department_streams,
        ensure_hod_teacher_profile,
    )

    today = timezone.now().date()
    dept_info = classify_language_department(department)

    # Collect primary department plus any counterpart English stream departments if modeled separately
    target_departments = [department]
    if dept_info['is_english_department']:
        counterpart_depts = Department.objects.filter(
            is_active=True
        ).filter(
            Q(code__iexact='BA_CE')
            | Q(code__iexact='BA_LIT')
            | Q(code__iexact='ENG')
            | Q(name__icontains='Communicative English')
            | Q(name__icontains='English Literature')
        ).exclude(pk=department.pk)
        for extra_d in counterpart_depts:
            target_departments.append(extra_d)

    with transaction.atomic():
        # Activate candidate user account
        candidate_user.account_status = CustomUser.AccountStatus.ACTIVE
        candidate_user.is_active = True
        candidate_user.approved_by = actor_user
        candidate_user.approval_date = timezone.now()
        candidate_user.save(update_fields=['account_status', 'is_active', 'approved_by', 'approval_date', 'updated_at'])

        primary_assignment = None
        for idx, target_dept in enumerate(target_departments):
            active_tenures = DepartmentHODAssignment.objects.select_for_update().filter(
                department=target_dept,
                is_active=True
            )
            for tenure in active_tenures:
                tenure.is_active = False
                tenure.end_date = today
                tenure.save(update_fields=['is_active', 'end_date', 'updated_at'])

            assignment, _ = DepartmentHODAssignment.objects.update_or_create(
                department=target_dept,
                hod=candidate_user,
                defaults={
                    'is_active': True,
                    'start_date': today,
                    'end_date': None,
                    'assigned_by': actor_user
                }
            )
            if idx == 0:
                primary_assignment = assignment

            if hasattr(target_dept, 'hod'):
                target_dept.hod = candidate_user
                update_dept_fields = ['hod', 'updated_at']
                if dept_info['is_language_department'] and not target_dept.is_language_department:
                    target_dept.is_language_department = True
                    update_dept_fields.append('is_language_department')
                target_dept.save(update_fields=update_dept_fields)

        if dept_info['is_english_department']:
            ensure_english_department_streams(department, hod_user=candidate_user, actor_user=actor_user)
        elif dept_info['is_second_language_department'] and not department.is_language_department:
            department.is_language_department = True
            department.save(update_fields=['is_language_department', 'updated_at'])

        if dept_info['is_language_department'] or any(getattr(d, 'is_language_department', False) for d in target_departments):
            from academics.views.utils import sync_language_departments_with_admin_semesters
            sync_language_departments_with_admin_semesters(departments=target_departments)

        # Ensure candidate HOD has an active TeacherProfile (direct HOD + Subject Teacher link)
        ensure_hod_teacher_profile(candidate_user, department)

        AuditLog.objects.create(
            user=actor_user,
            action="HOD_ASSIGNED_AND_APPROVED",
            module="ACADEMICS",
            object_type="DepartmentHODAssignment",
            object_id=str(primary_assignment.id),
            metadata={
                "department_code": department.code,
                "department_id": department.id,
                "linked_department_ids": [d.id for d in target_departments],
                "is_english_department": dept_info['is_english_department'],
                "is_second_language_department": dept_info['is_second_language_department'],
                "hod_id": str(candidate_user.id),
                "hod_username": candidate_user.username,
                "approved_by": actor_user.username
            }
        )

        if dept_info['is_english_department']:
            notif_msg = (
                f"You have been appointed as HOD of {department.name} ({department.code}) "
                f"with unified access across BA Communicative English and BA Literature."
            )
        elif dept_info['is_second_language_department']:
            notif_msg = (
                f"You have been appointed as HOD & Subject Teacher for {department.name} ({department.code})."
            )
        else:
            notif_msg = (
                f"You have been officially appointed as Head of Department for {department.name} ({department.code})."
            )

        Notification.objects.create(
            recipient=candidate_user,
            title="HOD Appointment Approved",
            message=notif_msg,
            notification_type=Notification.NotificationType.SYSTEM
        )

    return primary_assignment


class PrincipalPortalViewSet(viewsets.ViewSet):
    """
    College Principal Operational Portal ViewSet:
    GET  /api/v1/principal/dashboard/
    GET  /api/v1/principal/hods/
    GET  /api/v1/principal/pending-hods/
    POST /api/v1/principal/<id>/approve-hod/
    POST /api/v1/principal/<id>/reject-hod/
    POST /api/v1/principal/hods/remove/
    POST /api/v1/principal/hods/approve-and-assign/
    """
    permission_classes = [IsAuthenticated, IsPrincipalOrAdmin]

    @action(detail=False, methods=['get'], url_path='dashboard')
    def dashboard(self, request):
        try:
            depts_qs = Department.objects.all()
            if hasattr(Department, 'is_active'):
                depts_qs = depts_qs.filter(is_active=True)
            total_depts = depts_qs.count()

            hods_qs = DepartmentHODAssignment.objects.all()
            if hasattr(DepartmentHODAssignment, 'is_active'):
                hods_qs = hods_qs.filter(is_active=True)
            total_hods = hods_qs.count()

            teacher_qs = TeacherProfile.objects.all()
            if hasattr(TeacherProfile, 'is_active'):
                teacher_qs = teacher_qs.filter(is_active=True)
            elif hasattr(TeacherProfile, 'user'):
                teacher_qs = teacher_qs.filter(user__account_status=CustomUser.AccountStatus.ACTIVE)
            total_teachers = teacher_qs.count()

            students_qs = StudentMaster.objects.all()
            if hasattr(StudentMaster, 'academic_status'):
                students_qs = students_qs.filter(academic_status=StudentMaster.AcademicStatus.ACTIVE)
            elif hasattr(StudentMaster, 'is_active'):
                students_qs = students_qs.filter(is_active=True)
            total_students = students_qs.count()

            courses_qs = Course.objects.all()
            if hasattr(Course, 'is_active'):
                courses_qs = courses_qs.filter(is_active=True)
            total_courses = courses_qs.count()

            classes_qs = AcademicClass.objects.all()
            if hasattr(AcademicClass, 'is_active'):
                classes_qs = classes_qs.filter(is_active=True)
            total_classes = classes_qs.count()

            pending_hods = CustomUser.objects.filter(
                role=CustomUser.Role.HOD, 
                account_status=CustomUser.AccountStatus.PENDING
            ).count()

            pending_teachers = CustomUser.objects.filter(
                role=CustomUser.Role.TEACHER, 
                account_status=CustomUser.AccountStatus.PENDING
            ).count()

            return Response({
                "counts": {
                    "departments": total_depts,
                    "hods": total_hods,
                    "faculty": total_teachers,
                    "students": total_students,
                    "courses": total_courses,
                    "classes": total_classes,
                    "pending_hods": pending_hods,
                    "pending_teachers": pending_teachers,
                }
            }, status=status.HTTP_200_OK)

        except Exception as e:
            logger.error(f"Principal dashboard aggregation error: {e}", exc_info=True)
            return Response(
                {"detail": "Unable to aggregate dashboard metrics."},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )
    @action(detail=False, methods=['post'], url_path='departments/add')
    def add_department(self, request):
        """
        POST /api/v1/principal/departments/add/
        Payload: { "name": "...", "code": "...", "is_language_department": bool, "department_type": "..." }
        """
        from common.utils import classify_language_department, ensure_english_department_streams

        name = request.data.get('name', '').strip()
        code = request.data.get('code', '').strip().upper()
        dept_type = str(request.data.get('department_type') or '').strip().upper()
        is_lang_req = bool(request.data.get('is_language_department', False))

        if not name or not code:
            return Response(
                {"detail": "Department Name and Code are required."},
                status=status.HTTP_400_BAD_REQUEST
            )

        if Department.objects.filter(Q(code__iexact=code) | Q(name__iexact=name)).exists():
            return Response(
                {"detail": f"Department with code '{code}' or name '{name}' already exists."},
                status=status.HTTP_400_BAD_REQUEST
            )

        is_lang = is_lang_req or dept_type in ('ENGLISH', 'SECOND_LANGUAGE', 'LANGUAGE')
        dept = Department.objects.create(
            name=name,
            code=code,
            is_language_department=is_lang,
            is_active=True
        )

        cls_info = classify_language_department(dept)
        if cls_info['is_language_department'] and not dept.is_language_department:
            dept.is_language_department = True
            dept.save(update_fields=['is_language_department', 'updated_at'])

        if cls_info['is_english_department'] or dept_type == 'ENGLISH':
            ensure_english_department_streams(dept)

        if dept.is_language_department or cls_info['is_language_department']:
            from academics.views.utils import sync_language_departments_with_admin_semesters
            sync_language_departments_with_admin_semesters(departments=[dept])

        AuditLog.objects.create(
            user=request.user,
            action="DEPARTMENT_CREATED",
            module="ACADEMICS",
            object_type="Department",
            object_id=str(dept.id),
            metadata={"code": dept.code, "name": dept.name, "is_language_department": dept.is_language_department}
        )

        return Response({
            "message": f"Department '{dept.name}' ({dept.code}) created successfully.",
            "department": {
                "id": dept.id,
                "name": dept.name,
                "code": dept.code,
                "is_language_department": dept.is_language_department,
                **classify_language_department(dept),
            }
        }, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['get'], url_path='hods')
    def list_hods(self, request):
        """
        GET /api/v1/principal/hods/
        Returns active departments, current active HOD details, and pending HOD applicants.
        """
        try:
            departments = Department.objects.all()
            if hasattr(Department, 'is_active'):
                departments = departments.filter(is_active=True)

            data = []
            for d in departments:
                # Direct lookup on DepartmentHODAssignment
                assignment = DepartmentHODAssignment.objects.filter(
                    department=d,
                    is_active=True
                ).select_related('hod').first()

                hod_user = assignment.hod if assignment else getattr(d, 'hod', None)
                assigned_date = str(assignment.start_date) if (assignment and assignment.start_date) else None

                hod_data = None
                if hod_user:
                    hod_data = {
                        "assignment_id": assignment.id if assignment else None,
                        "id": str(hod_user.id),
                        "username": hod_user.username,
                        "full_name": hod_user.get_full_name() or hod_user.username,
                        "email": hod_user.email,
                        "phone_number": getattr(hod_user, 'phone_number', '') or '',
                        "assigned_date": assigned_date,
                        "account_status": getattr(hod_user, 'account_status', 'ACTIVE'),
                    }

                faculty_count = TeacherProfile.objects.filter(department=d).count()
                student_count = StudentMaster.objects.filter(department=d).count()
                dept_courses = list(Course.objects.filter(department=d, is_active=True).values('id', 'code', 'name'))
                from common.utils import classify_language_department
                lang_meta = classify_language_department(d)

                data.append({
                    "department_id": d.id,
                    "department_name": d.name,
                    "department_code": d.code,
                    "is_language_department": lang_meta['is_language_department'],
                    "is_english_department": lang_meta['is_english_department'],
                    "is_second_language_department": lang_meta['is_second_language_department'],
                    "class_teacher_disabled": lang_meta['class_teacher_disabled'],
                    "courses": dept_courses,
                    "hod": hod_data,
                    "current_hod": hod_data,
                    "total_teachers": faculty_count,
                    "total_students": student_count,
                })

            # Pending HOD candidates with requested department metadata
            pending_hods = CustomUser.objects.filter(
                role=CustomUser.Role.HOD,
                account_status=CustomUser.AccountStatus.PENDING
            ).select_related('requested_department').order_by('-created_at')
            pending_serializer = PendingHODApprovalSerializer(pending_hods, many=True)

            return Response({
                "departments": data,
                "pending_hod_applications": pending_serializer.data
            }, status=status.HTTP_200_OK)

        except Exception as e:
            logger.error(f"Failed to list HODs: {e}", exc_info=True)
            return Response(
                {"detail": "Unable to retrieve department HOD listings."},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

    @action(detail=False, methods=['get'], url_path='pending-hods')
    def pending_hods(self, request):
        pending_users = CustomUser.objects.filter(
            role=CustomUser.Role.HOD,
            account_status=CustomUser.AccountStatus.PENDING
        ).order_by('-created_at')
        serializer = PendingHODApprovalSerializer(pending_users, many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='approve-hod')
    def approve_hod(self, request, pk=None):
        serializer = HODAssignAndApproveSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        department_id = serializer.validated_data['department_id']

        try:
            candidate = CustomUser.objects.get(
                id=pk,
                role=CustomUser.Role.HOD,
                account_status=CustomUser.AccountStatus.PENDING
            )
        except CustomUser.DoesNotExist:
            return Response({"detail": "Pending HOD candidate not found."}, status=status.HTTP_404_NOT_FOUND)

        try:
            department = Department.objects.get(id=department_id, is_active=True)
        except Department.DoesNotExist:
            return Response({"detail": "Active department does not exist."}, status=status.HTTP_404_NOT_FOUND)

        _execute_hod_assignment_atomic(department, candidate, request.user)
        from common.utils import classify_language_department
        lang_meta = classify_language_department(department)
        streams = list(Course.objects.filter(department=department, is_active=True).values('id', 'code', 'name'))

        return Response({
            "message": f"HOD '{candidate.username}' successfully assigned and approved for {department.name}.",
            "department": department.name,
            "department_code": department.code,
            "streams": streams,
            **lang_meta,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='hods/approve-and-assign')
    def approve_and_assign_hod(self, request):
        """Alternative route allowing user_id and department_id in payload."""
        user_id = request.data.get('user_id')
        dept_id = request.data.get('department_id')

        if not user_id or not dept_id:
            return Response({"detail": "user_id and department_id are required."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            candidate = CustomUser.objects.get(id=user_id, role=CustomUser.Role.HOD)
            department = Department.objects.get(id=dept_id, is_active=True)
        except (CustomUser.DoesNotExist, Department.DoesNotExist):
            return Response({"detail": "HOD candidate or active Department not found."}, status=status.HTTP_404_NOT_FOUND)

        _execute_hod_assignment_atomic(department, candidate, request.user)

        return Response({
            "message": f"Successfully appointed {candidate.get_full_name() or candidate.username} as HOD of {department.name}."
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='hods/remove')
    def remove_hod(self, request):
        dept_id = request.data.get('department_id')
        try:
            department = Department.objects.get(id=dept_id)
        except Department.DoesNotExist:
            return Response({"detail": "Department not found."}, status=status.HTTP_404_NOT_FOUND)

        today = timezone.now().date()
        with transaction.atomic():
            active_assign = DepartmentHODAssignment.objects.select_for_update().filter(
                department=department,
                is_active=True
            ).first()

            if active_assign:
                active_assign.is_active = False
                active_assign.end_date = today
                active_assign.save(update_fields=['is_active', 'end_date', 'updated_at'])

                hod_user = active_assign.hod
                has_other_tenures = DepartmentHODAssignment.objects.filter(
                    hod=hod_user, is_active=True
                ).exists()
                if not has_other_tenures:
                    hod_user.account_status = CustomUser.AccountStatus.SUSPENDED
                    hod_user.is_active = False
                    hod_user.save(update_fields=['account_status', 'is_active', 'updated_at'])

            if hasattr(department, 'hod'):
                department.hod = None
                department.save(update_fields=['hod'])

            AuditLog.objects.create(
                user=request.user,
                action="HOD_REVOKED",
                module="ACADEMICS",
                object_type="Department",
                object_id=str(department.id),
                metadata={"department_code": department.code}
            )

        return Response({"message": f"HOD appointment for {department.name} has been removed."}, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='reject-hod')
    def reject_hod(self, request, pk=None):
        serializer = RejectionPayloadSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        reason = serializer.validated_data['rejection_reason']

        try:
            candidate = CustomUser.objects.get(
                id=pk,
                role=CustomUser.Role.HOD,
                account_status=CustomUser.AccountStatus.PENDING
            )
        except CustomUser.DoesNotExist:
            return Response({"detail": "Pending HOD candidate not found."}, status=status.HTTP_404_NOT_FOUND)

        with transaction.atomic():
            candidate.account_status = CustomUser.AccountStatus.REJECTED
            candidate.is_active = False
            candidate.rejection_reason = reason
            candidate.save(update_fields=['account_status', 'is_active', 'rejection_reason', 'updated_at'])

            AuditLog.objects.create(
                user=request.user,
                action="HOD_REJECTED",
                module="ACADEMICS",
                object_type="CustomUser",
                object_id=str(candidate.id),
                metadata={"reason": reason}
            )

            Notification.objects.create(
                recipient=candidate,
                title="Registration Rejected",
                message=f"Your HOD registration was rejected: {reason}",
                notification_type=Notification.NotificationType.SYSTEM
            )

        return Response({"message": f"HOD candidate '{candidate.username}' was rejected."}, status=status.HTTP_200_OK)


class PrincipalRegistrationView(generics.CreateAPIView):
    """
    POST /api/v1/auth/register/principal/
    Registers candidate Principal with account_status='PENDING'.
    Requires an invitation secret from PRINCIPAL_REGISTRATION_SECRET env var.
    """
    serializer_class = PrincipalRegistrationSerializer
    permission_classes = [AllowAny]
    throttle_scope = 'registration'

    def perform_create(self, serializer):
        required_secret = os.getenv('PRINCIPAL_REGISTRATION_SECRET', '').strip()
        if required_secret:
            secret = (
                self.request.data.get('invite_code') or
                self.request.data.get('secret_code') or
                self.request.data.get('registration_secret')
            )
            if not secret or secret.strip() != required_secret:
                raise PermissionDenied("A valid Principal registration secret code is required.")

        user = serializer.save()
        admin_users = CustomUser.objects.filter(
            role=CustomUser.Role.ADMIN,
            account_status=CustomUser.AccountStatus.ACTIVE
        )
        for admin in admin_users:
            Notification.objects.create(
                recipient=admin,
                title="New Principal Registration Pending",
                message=f"Candidate {user.get_full_name() or user.username} ({user.email}) registered as Principal. Action required.",
                notification_type=Notification.NotificationType.SYSTEM
            )


class PrincipalApprovalViewSet(viewsets.ReadOnlyModelViewSet):
    """
    Admin-only viewset:
    GET   /api/v1/auth/admin/approvals/principals/
    POST  /api/v1/auth/admin/approvals/principals/<pk>/approve/
    POST  /api/v1/auth/admin/approvals/principals/<pk>/reject/
    """
    serializer_class = PendingPrincipalApprovalSerializer
    permission_classes = [IsInstitutionalAdmin]

    def get_queryset(self):
        return CustomUser.objects.filter(
            role=CustomUser.Role.PRINCIPAL,
            account_status=CustomUser.AccountStatus.PENDING
        ).order_by('-created_at')

    @action(detail=True, methods=['post'], url_path='approve')
    def approve(self, request, pk=None):
        candidate = self.get_object()
        candidate.account_status = CustomUser.AccountStatus.ACTIVE
        candidate.approved_by = request.user
        candidate.approval_date = timezone.now()
        candidate.save(update_fields=['account_status', 'approved_by', 'approval_date', 'updated_at'])

        Notification.objects.create(
            recipient=candidate,
            title="Principal Account Approved",
            message="Your registration as Principal has been approved by the Administrator.",
            notification_type=Notification.NotificationType.SYSTEM
        )
        return Response({"message": f"Principal account '{candidate.username}' approved."}, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='reject')
    def reject(self, request, pk=None):
        candidate = self.get_object()
        serializer = RejectionPayloadSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        candidate.account_status = CustomUser.AccountStatus.REJECTED
        candidate.approved_by = request.user
        candidate.approval_date = timezone.now()
        candidate.rejection_reason = serializer.validated_data['rejection_reason']
        candidate.save(update_fields=['account_status', 'approved_by', 'approval_date', 'rejection_reason', 'updated_at'])
        return Response({"message": f"Principal account '{candidate.username}' rejected."}, status=status.HTTP_200_OK)


class HODRegistrationView(generics.CreateAPIView):
    """
    POST /api/v1/auth/register/hod/
    Registers candidate HOD with account_status='PENDING'.
    """
    serializer_class = HODRegistrationSerializer
    permission_classes = [AllowAny]
    throttle_scope = 'registration'

    def perform_create(self, serializer):
        user = serializer.save()
        principals = CustomUser.objects.filter(
            role=CustomUser.Role.PRINCIPAL,
            account_status=CustomUser.AccountStatus.ACTIVE
        )
        for principal in principals:
            Notification.objects.create(
                recipient=principal,
                title="New HOD Registration Pending",
                message=f"HOD Candidate {user.get_full_name() or user.username} ({user.email}) registered. Action required.",
                notification_type=Notification.NotificationType.SYSTEM
            )


class TeacherRegistrationView(generics.CreateAPIView):
    """
    POST /api/v1/auth/register/teacher/
    Public endpoint. Registers Teacher with account_status='PENDING'.
    """
    serializer_class = TeacherRegistrationSerializer
    permission_classes = [AllowAny]
    throttle_scope = 'registration'

    def perform_create(self, serializer):
        user = serializer.save()
        department = getattr(user.teacher_profile, 'department', None)

        if department:
            active_assignment = getattr(department, 'current_hod_assignment', None) or \
                DepartmentHODAssignment.objects.filter(department=department, is_active=True).first()
            if active_assignment and active_assignment.hod:
                Notification.objects.create(
                    recipient=active_assignment.hod,
                    title="New Teacher Registration Pending",
                    message=f"Candidate {user.get_full_name() or user.username} registered for department {department.code}. Review required.",
                    notification_type=Notification.NotificationType.SYSTEM
                )


class HODTeacherApprovalViewSet(viewsets.ReadOnlyModelViewSet):
    """
    HOD-only viewset strictly scoped to the calling HOD's active department assignment:
    GET   /api/v1/hod-portal/approvals/teachers/
    POST  /api/v1/hod-portal/approvals/teachers/<uuid:pk>/approve/
    POST  /api/v1/hod-portal/approvals/teachers/<uuid:pk>/reject/
    """
    serializer_class = PendingTeacherApprovalSerializer
    permission_classes = [IsActiveHODUser]

    def get_queryset(self):
        dept = get_active_hod_department(self.request.user)
        if not dept:
            return CustomUser.objects.none()

        return CustomUser.objects.filter(
            role=CustomUser.Role.TEACHER,
            account_status=CustomUser.AccountStatus.PENDING,
            teacher_profile__department=dept
        ).select_related('teacher_profile__department').order_by('-created_at')

    @action(detail=True, methods=['post'], url_path='approve')
    def approve(self, request, pk=None):
        dept = get_active_hod_department(request.user)

        with transaction.atomic():
            try:
                candidate = CustomUser.objects.select_for_update().get(
                    id=pk,
                    role=CustomUser.Role.TEACHER,
                    account_status=CustomUser.AccountStatus.PENDING,
                    teacher_profile__department=dept
                )
            except CustomUser.DoesNotExist:
                return Response(
                    {"detail": f"Pending teacher candidate not found in {dept.name}."},
                    status=status.HTTP_404_NOT_FOUND
                )

            candidate.account_status = CustomUser.AccountStatus.ACTIVE
            candidate.is_active = True
            candidate.approved_by = request.user
            candidate.approval_date = timezone.now()
            candidate.save(update_fields=['account_status', 'is_active', 'approved_by', 'approval_date', 'updated_at'])

            profile = candidate.teacher_profile
            profile.is_active = True
            profile.save(update_fields=['is_active', 'updated_at'])

            AuditLog.objects.create(
                user=request.user,
                action="TEACHER_APPROVED",
                module="FACULTY",
                object_type="TeacherProfile",
                object_id=str(profile.id),
                metadata={
                    "teacher_username": candidate.username,
                    "teacher_email": candidate.email,
                    "department_id": dept.id,
                    "department_code": dept.code
                }
            )

            Notification.objects.create(
                recipient=candidate,
                title="Teacher Registration Approved",
                message=f"Your appointment in {dept.name} ({dept.code}) has been approved by the Head of Department.",
                notification_type=Notification.NotificationType.SYSTEM
            )

        return Response(
            {"message": f"Teacher '{candidate.username}' approved successfully for {dept.name}."},
            status=status.HTTP_200_OK
        )

    @action(detail=True, methods=['post'], url_path='reject')
    def reject(self, request, pk=None):
        dept = get_active_hod_department(request.user)
        serializer = RejectionPayloadSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        reason = serializer.validated_data['rejection_reason']

        with transaction.atomic():
            try:
                candidate = CustomUser.objects.select_for_update().get(
                    id=pk,
                    role=CustomUser.Role.TEACHER,
                    account_status=CustomUser.AccountStatus.PENDING,
                    teacher_profile__department=dept
                )
            except CustomUser.DoesNotExist:
                return Response(
                    {"detail": f"Pending teacher candidate not found in {dept.name}."},
                    status=status.HTTP_404_NOT_FOUND
                )

            candidate.account_status = CustomUser.AccountStatus.REJECTED
            candidate.is_active = False
            candidate.rejection_reason = reason
            candidate.approved_by = request.user
            candidate.approval_date = timezone.now()
            candidate.save(update_fields=['account_status', 'is_active', 'rejection_reason', 'approved_by', 'approval_date', 'updated_at'])

            AuditLog.objects.create(
                user=request.user,
                action="TEACHER_REJECTED",
                module="FACULTY",
                object_type="CustomUser",
                object_id=str(candidate.id),
                metadata={
                    "teacher_username": candidate.username,
                    "rejection_reason": reason,
                    "department_id": dept.id,
                    "department_code": dept.code
                }
            )

            Notification.objects.create(
                recipient=candidate,
                title="Teacher Registration Application Rejected",
                message=f"Your registration in {dept.name} was rejected: {reason}",
                notification_type=Notification.NotificationType.SYSTEM
            )

        return Response({"message": f"Teacher registration for '{candidate.username}' rejected."}, status=status.HTTP_200_OK)


class PrincipalHODApprovalViewSet(viewsets.ReadOnlyModelViewSet):
    """
    Principal-only viewset:
    GET   /api/v1/principal-portal/approvals/hods/
    POST  /api/v1/principal-portal/approvals/hods/<pk>/assign-and-approve/
    POST  /api/v1/principal-portal/approvals/hods/<pk>/reject/
    """
    serializer_class = PendingHODApprovalSerializer
    permission_classes = [IsCollegePrincipal]

    def get_queryset(self):
        return CustomUser.objects.filter(
            role=CustomUser.Role.HOD,
            account_status=CustomUser.AccountStatus.PENDING
        ).order_by('-created_at')

    @action(detail=True, methods=['post'], url_path='assign-and-approve')
    def assign_and_approve(self, request, pk=None):
        candidate = self.get_object()
        serializer = HODAssignAndApproveSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        department_id = serializer.validated_data['department_id']
        try:
            department = Department.objects.get(id=department_id, is_active=True)
        except Department.DoesNotExist:
            return Response(
                {"detail": "Specified active department does not exist."},
                status=status.HTTP_404_NOT_FOUND
            )

        _execute_hod_assignment_atomic(department, candidate, request.user)

        return Response(
            {
                "message": f"HOD '{candidate.username}' assigned to '{department.name}' and approved.",
                "department": {
                    "id": department.id,
                    "name": department.name,
                    "code": department.code
                }
            },
            status=status.HTTP_200_OK
        )

    @action(detail=True, methods=['post'], url_path='reject')
    def reject(self, request, pk=None):
        candidate = self.get_object()
        serializer = RejectionPayloadSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        candidate.account_status = CustomUser.AccountStatus.REJECTED
        candidate.approved_by = request.user
        candidate.approval_date = timezone.now()
        candidate.rejection_reason = serializer.validated_data['rejection_reason']
        candidate.save(update_fields=['account_status', 'approved_by', 'approval_date', 'rejection_reason', 'updated_at'])
        return Response({"message": f"HOD registration for '{candidate.username}' rejected."}, status=status.HTTP_200_OK)


class StudentRegistrationView(generics.CreateAPIView):
    """
    POST /api/v1/auth/register/student/
    Public endpoint. Registers Student with account_status='PENDING'.
    """
    serializer_class = StudentRegistrationSerializer
    permission_classes = [AllowAny]
    throttle_scope = 'registration'

    def perform_create(self, serializer):
        user = serializer.save()
        student_master = getattr(user, 'student_profile', None)
        if not student_master:
            return

        enrollment = student_master.enrollments.first()
        academic_class = enrollment.academic_class if enrollment else None

        teachers = CustomUser.objects.filter(
            teacher_profile__subject_assignments__academic_class=academic_class,
            teacher_profile__is_active=True,
            account_status=CustomUser.AccountStatus.ACTIVE
        ).distinct()

        for teacher in teachers:
            Notification.objects.create(
                recipient=teacher,
                title="New Student Registration Pending",
                message=f"Student {user.get_full_name() or user.username} ({enrollment.roll_number if enrollment else 'N/A'}) registered for {academic_class}. Review required.",
                notification_type=Notification.NotificationType.SYSTEM
            )


class TeacherStudentApprovalViewSet(viewsets.ReadOnlyModelViewSet):
    """
    Teacher portal viewset scoped to department / classes taught by the active teacher:
    GET   /api/v1/teacher-portal/approvals/students/
    POST  /api/v1/teacher-portal/approvals/students/<uuid:pk>/approve/
    POST  /api/v1/teacher-portal/approvals/students/<uuid:pk>/reject/
    """
    serializer_class = PendingStudentApprovalSerializer
    permission_classes = [IsActiveTeacher]

    def get_queryset(self):
        teacher = getattr(self.request.user, 'teacher_profile', None)
        if not teacher:
            return CustomUser.objects.none()

        taught_classes = teacher.subject_assignments.filter(is_active=True).values_list('academic_class_id', flat=True)

        return CustomUser.objects.filter(
            role=CustomUser.Role.STUDENT,
            account_status=CustomUser.AccountStatus.PENDING,
            student_profile__department=teacher.department
        ).filter(
            models.Q(student_profile__enrollments__academic_class_id__in=taught_classes) |
            models.Q(student_profile__department=teacher.department)
        ).select_related('student_profile__department').prefetch_related('student_profile__enrollments__academic_class').distinct().order_by('-created_at')

    @action(detail=True, methods=['post'], url_path='approve')
    def approve(self, request, pk=None):
        candidate = self.get_object()

        with transaction.atomic():
            candidate.account_status = CustomUser.AccountStatus.ACTIVE
            candidate.approved_by = request.user
            candidate.approval_date = timezone.now()
            candidate.save(update_fields=['account_status', 'approved_by', 'approval_date', 'updated_at'])

            student_master = candidate.student_profile
            student_master.academic_status = student_master.AcademicStatus.ACTIVE
            student_master.save(update_fields=['academic_status', 'updated_at'])

            for enrollment in student_master.enrollments.filter(status='PENDING'):
                enrollment.status = enrollment.EnrollmentStatus.ENROLLED
                enrollment.save(update_fields=['status', 'updated_at'])

            Notification.objects.create(
                recipient=candidate,
                title="Student Registration Approved",
                message="Your admission and enrollment have been approved.",
                notification_type=Notification.NotificationType.SYSTEM
            )

        return Response(
            {"message": f"Student '{candidate.username}' approved and enrolled successfully."},
            status=status.HTTP_200_OK
        )

    @action(detail=True, methods=['post'], url_path='reject')
    def reject(self, request, pk=None):
        candidate = self.get_object()
        serializer = RejectionPayloadSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        candidate.account_status = CustomUser.AccountStatus.REJECTED
        candidate.approved_by = request.user
        candidate.approval_date = timezone.now()
        candidate.rejection_reason = serializer.validated_data['rejection_reason']
        candidate.save(update_fields=['account_status', 'approved_by', 'approval_date', 'rejection_reason', 'updated_at'])

        return Response(
            {"message": f"Student registration for '{candidate.username}' rejected."},
            status=status.HTTP_200_OK
        )

from rest_framework.views import APIView
from rest_framework.permissions import IsAuthenticated

class ChangePasswordView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_scope = 'login'

    def post(self, request):
        user = request.user
        old_pwd = request.data.get("old_password", "")
        new_pwd = request.data.get("new_password", "")
        confirm_pwd = request.data.get("confirm_password")

        if not old_pwd or not new_pwd:
            msg = "Current password and new password are required."
            return Response({"detail": msg, "error": msg}, status=status.HTTP_400_BAD_REQUEST)

        if confirm_pwd is not None and new_pwd != confirm_pwd:
            msg = "New passwords do not match."
            return Response({"detail": msg, "error": msg}, status=status.HTTP_400_BAD_REQUEST)

        if not user.check_password(old_pwd):
            msg = "Current password is incorrect."
            return Response({"detail": msg, "error": msg}, status=status.HTTP_400_BAD_REQUEST)

        from django.contrib.auth.password_validation import validate_password
        from django.core.exceptions import ValidationError as DjangoValidationError
        try:
            validate_password(new_pwd, user=user)
        except DjangoValidationError as e:
            msg = e.messages[0] if e.messages else "Password does not meet security requirements."
            return Response({"detail": msg, "error": e.messages}, status=status.HTTP_400_BAD_REQUEST)

        user.set_password(new_pwd)
        user.save()
        return Response({"message": "Password updated successfully."}, status=status.HTTP_200_OK)


class PasswordResetRequestOTPView(APIView):
    permission_classes = [AllowAny]
    throttle_scope = 'login'

    def post(self, request):
        import secrets
        from datetime import timedelta
        from django.utils import timezone
        from django.conf import settings
        from accounts.models import PasswordResetOTP

        identifier = (request.data.get('email') or request.data.get('username') or request.data.get('identifier') or '').strip()
        if not identifier:
            return Response({"error": "Please provide your registered institutional email or username."}, status=status.HTTP_400_BAD_REQUEST)

        user = CustomUser.objects.filter(
            models.Q(email__iexact=identifier) | models.Q(username__iexact=identifier)
        ).first()

        if not user:
            return Response({
                "message": "If an account exists with this email, a 6-digit verification code has been sent.",
                "email_hint": identifier
            }, status=status.HTTP_200_OK)

        PasswordResetOTP.objects.filter(user=user, is_used=False).update(is_used=True)

        otp_code = ''.join([str(secrets.randbelow(10)) for _ in range(6)])
        expires_at = timezone.now() + timedelta(minutes=15)
        
        PasswordResetOTP.objects.create(
            user=user,
            otp_code=otp_code,
            expires_at=expires_at
        )

        user_email = user.email or identifier
        parts = user_email.split('@')
        if len(parts) == 2 and len(parts[0]) > 2:
            masked_email = f"{parts[0][0]}***{parts[0][-1]}@{parts[1]}"
        else:
            masked_email = user_email

        try:
            from django.core.mail import send_mail
            send_mail(
                subject="CHMM Portal - Password Reset Verification Code",
                message=f"Hello {user.get_full_name() or user.username},\n\nYour 6-digit password reset verification code is: {otp_code}\n\nThis code will expire in 15 minutes. If you did not request this reset, please contact your Class Teacher or Administrator immediately.",
                from_email=getattr(settings, 'DEFAULT_FROM_EMAIL', 'noreply@chmm.edu'),
                recipient_list=[user.email],
                fail_silently=True
            )
        except Exception:
            pass

        print(f"[OTP DEBUG] Generated OTP {otp_code} for user {user.username} ({user.email})")

        return Response({
            "status": "success",
            "message": "A 6-digit verification code has been dispatched to your email.",
            "email_hint": masked_email,
            "dev_otp": otp_code if getattr(settings, 'DEBUG', False) else None
        }, status=status.HTTP_200_OK)


class PasswordResetVerifyOTPView(APIView):
    permission_classes = [AllowAny]
    throttle_scope = 'login'

    def post(self, request):
        from django.utils import timezone
        from accounts.models import PasswordResetOTP
        from django.contrib.auth.password_validation import validate_password
        from django.core.exceptions import ValidationError as DjangoValidationError

        identifier = (request.data.get('email') or request.data.get('username') or request.data.get('identifier') or '').strip()
        otp = (request.data.get('otp') or request.data.get('code') or '').strip()
        new_pwd = request.data.get('new_password', '')
        confirm_pwd = request.data.get('confirm_password', '')

        if not identifier or not otp or not new_pwd:
            return Response({"error": "Email/username, OTP code, and new password are required."}, status=status.HTTP_400_BAD_REQUEST)

        if new_pwd != confirm_pwd:
            return Response({"error": "Passwords do not match."}, status=status.HTTP_400_BAD_REQUEST)

        user = CustomUser.objects.filter(
            models.Q(email__iexact=identifier) | models.Q(username__iexact=identifier)
        ).first()

        if not user:
            return Response({"error": "Invalid verification code or email."}, status=status.HTTP_400_BAD_REQUEST)

        otp_record = PasswordResetOTP.objects.filter(
            user=user,
            otp_code=otp,
            is_used=False,
            expires_at__gte=timezone.now()
        ).first()

        if not otp_record:
            return Response({"error": "Invalid or expired verification code. Please request a new code."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            validate_password(new_pwd, user=user)
        except DjangoValidationError as e:
            return Response({"error": e.messages}, status=status.HTTP_400_BAD_REQUEST)

        user.set_password(new_pwd)
        user.save()

        otp_record.is_used = True
        otp_record.save(update_fields=['is_used'])

        return Response({
            "status": "success",
            "message": "Password reset successfully. You can now log in with your new password."
        }, status=status.HTTP_200_OK)
