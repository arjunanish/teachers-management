import os
import uuid
from decimal import Decimal
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from django.shortcuts import get_object_or_404

from rest_framework import viewsets, status
from rest_framework.views import APIView, PermissionDenied
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser

from accounts.models import CustomUser
from academics.models import Subject, AcademicClass
from students.models import (
    StudentFine,
    StudentMaster,
    StudentAcademicEnrollment,
    StudentSubjectEnrollment,
    StudentLeaveRequest,
    HistoricalSemesterMark,
)
from notifications.models import Notification

from ..models import SubjectNote, TeacherProfile, TeacherAssignment, ClassTeacherAssignment
from .utils import resolve_safe_hod_department, resolve_active_class_for_class_teacher


class TeacherPendingApprovalsView(APIView):
    permission_classes = [IsAuthenticated]

    def get_teacher_context(self, user):
        profile = TeacherProfile.objects.filter(user=user).select_related('department').first()
        ct_class = resolve_active_class_for_class_teacher(user, profile)
        if not ct_class and user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            if dept:
                ct_class = AcademicClass.objects.filter(
                    course__department=dept, is_active=True, academic_year__is_archived=False
                ).order_by('-year_number', '-id').first()
        elif not ct_class and user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            ct_class = AcademicClass.objects.filter(
                is_active=True, academic_year__is_archived=False
            ).order_by('-id').first()
        return profile, ct_class

    def get(self, request):
        user = request.user
        if user.role not in [
            CustomUser.Role.TEACHER,
            CustomUser.Role.HOD,
            CustomUser.Role.ADMIN,
            CustomUser.Role.PRINCIPAL,
        ]:
            raise PermissionDenied("You are not authorized to view class teacher approvals.")

        profile, ct_class = self.get_teacher_context(user)
        if user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            ct_classes = AcademicClass.objects.filter(
                course__department=dept, is_active=True, academic_year__is_archived=False
            ) if dept else AcademicClass.objects.none()
        elif user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            ct_classes = AcademicClass.objects.filter(is_active=True, academic_year__is_archived=False)
        elif ct_class:
            ct_classes = AcademicClass.objects.filter(
                course_id=ct_class.course_id,
                academic_year_id=ct_class.academic_year_id,
                is_active=True,
            )
        else:
            ct_classes = AcademicClass.objects.none()

        class_label = str(ct_class) if ct_class else ""

        if not ct_classes.exists():
            return Response({
                "class_name": class_label,
                "leave_requests": [],
                "leave_history": [],
                "registered_students": [],
                "registered_history": [],
                "pending_count": 0,
            }, status=status.HTTP_200_OK)

        leave_qs = StudentLeaveRequest.objects.filter(
            enrollment__academic_class__in=ct_classes
        ).select_related(
            'enrollment__student__user',
            'enrollment__academic_class',
            'reviewed_by'
        )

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
                "academic_year": ct_class.academic_year.name if (ct_class and ct_class.academic_year) else ""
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
        role = getattr(user, 'role', None)
        if role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot modify or delete student approvals.")
        if role not in [CustomUser.Role.TEACHER, CustomUser.Role.HOD, CustomUser.Role.ADMIN] and not getattr(user, 'is_superuser', False):
            raise PermissionDenied("You are not permitted to approve, reject, or delete student requests.")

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
            if user.role == CustomUser.Role.ADMIN or getattr(user, 'is_superuser', False):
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

            if enroll:
                if not is_authorized_for_class(enroll.academic_class):
                    raise PermissionDenied("You are not authorized to delete records from this cohort.")
            elif role == CustomUser.Role.ADMIN or getattr(user, 'is_superuser', False):
                pass
            elif role == CustomUser.Role.HOD:
                from common.utils import get_hod_managed_department_ids
                dept = resolve_safe_hod_department(user)
                managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or ({dept.id} if dept else set())
                if not managed_ids:
                    raise PermissionDenied("Active HOD department could not be resolved.")
                in_dept = (
                    (st.department_id in managed_ids)
                    if st.department_id is not None
                    else st.enrollments.filter(academic_class__course__department_id__in=managed_ids).exists()
                )
                if not in_dept:
                    raise PermissionDenied("You are not authorized to delete student records outside your department.")
            elif role == CustomUser.Role.TEACHER:
                st_enrollments = list(st.enrollments.select_related('academic_class__course'))
                if not st_enrollments or not any(is_authorized_for_class(en.academic_class) for en in st_enrollments):
                    raise PermissionDenied("You are not authorized to delete records outside your assigned class cohort.")
            else:
                raise PermissionDenied("You are not authorized to delete this student record.")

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
            from common.utils import resolve_principal_scoped_department
            scoped_d = resolve_principal_scoped_department(user, request=self.request)
            qs = AcademicClass.objects.filter(is_active=True, academic_year__is_archived=False)
            dept_filter = self.request.query_params.get('department_id') or self.request.query_params.get('department') or (scoped_d.id if scoped_d else None)
            if dept_filter and str(dept_filter).isdigit():
                qs = qs.filter(course__department_id=int(dept_filter))
            ay_id = self.request.query_params.get('academic_year_id')
            yr_num = self.request.query_params.get('year_number')
            if ay_id and str(ay_id).isdigit():
                qs = qs.filter(academic_year_id=int(ay_id))
            if yr_num and str(yr_num).isdigit():
                qs = qs.filter(year_number=int(yr_num))
            return qs.order_by('-academic_year__start_date', 'year_number', 'id').first()
        elif user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            return AcademicClass.objects.filter(course__department=dept, is_active=True, academic_year__is_archived=False).first() if dept else None
        elif user.role == CustomUser.Role.TEACHER:
            return resolve_active_class_for_class_teacher(user)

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
                "is_read_only": True,
                "can_edit": False,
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
        ay_id = request.query_params.get('academic_year_id')
        yr_num = request.query_params.get('year_number')
        sem_param = request.query_params.get('semester')
        dept_param = request.query_params.get('department_id') or request.query_params.get('department')
        raw_lvl = request.query_params.get('academic_level') or request.query_params.get('level')

        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            from accounts.principal_portal_helpers import (
                normalize_academic_level_param,
                resolve_department_academic_level,
            )
            from common.utils import resolve_principal_scoped_department, get_admin_enabled_semesters_for_class
            level_param = normalize_academic_level_param(raw_lvl, allow_all=True) if raw_lvl else 'ALL'
            if level_param == '__INVALID__':
                return Response({"detail": "academic_level must be 'UG', 'PG', or 'ALL'."}, status=status.HTTP_400_BAD_REQUEST)
            scoped_d = resolve_principal_scoped_department(user, request=request) if user.role == CustomUser.Role.PRINCIPAL else None
            cls_qs = AcademicClass.objects.filter(is_active=True, academic_year__is_archived=False).select_related('course__department')
            eff_dept = dept_param if (dept_param and str(dept_param).isdigit()) else (scoped_d.id if scoped_d else None)
            if eff_dept:
                cls_qs = cls_qs.filter(course__department_id=int(eff_dept))
            if class_id and str(class_id).isdigit():
                cls_qs = cls_qs.filter(id=int(class_id))
            if ay_id and str(ay_id).isdigit():
                cls_qs = cls_qs.filter(academic_year_id=int(ay_id))
            if yr_num and str(yr_num).isdigit():
                cls_qs = cls_qs.filter(year_number=int(yr_num))
            matched_classes = []
            for ac in cls_qs:
                if level_param in ('UG', 'PG'):
                    ac_dept = ac.course.department if ac.course else None
                    ac_lvl = (
                        'PG'
                        if (
                            getattr(ac, 'academic_level', None) == 'PG'
                            or (ac_dept and resolve_department_academic_level(ac_dept) == 'PG')
                        )
                        else 'UG'
                    )
                    if ac_lvl != level_param:
                        continue
                if sem_param and str(sem_param).isdigit() and int(sem_param) not in get_admin_enabled_semesters_for_class(ac):
                    continue
                matched_classes.append(ac)
            fines_qs = StudentFine.objects.filter(
                enrollment__academic_class__in=matched_classes
            ).select_related(
                'enrollment__student__user',
                'enrollment__academic_class',
                'issued_by'
            ) if matched_classes else StudentFine.objects.none()
            ct_class = matched_classes[0] if len(matched_classes) == 1 else None
        else:
            ct_class = self.get_teacher_class(user, class_id=class_id)
            if not ct_class:
                return Response({
                    "is_read_only": False,
                    "can_edit": True,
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
            "is_read_only": user.role == CustomUser.Role.PRINCIPAL,
            "can_edit": user.role != CustomUser.Role.PRINCIPAL,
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
        if request.user.role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot issue student fines.")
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
        elif request.user.role != CustomUser.Role.ADMIN:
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

    def update(self, request, pk=None, *args, **kwargs):
        if request.user.role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot update fine records.")
        return self.partial_update(request, pk=pk, *args, **kwargs)

    def partial_update(self, request, pk=None, *args, **kwargs):
        user = request.user
        if user.role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot update fine records.")
        if user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.HOD, CustomUser.Role.TEACHER]:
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
        if user.role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot delete fine records.")
        if user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.HOD, CustomUser.Role.TEACHER]:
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
        if user.role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot mark fines as paid.")
        if user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.HOD, CustomUser.Role.TEACHER]:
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
        user = request.user
        role = getattr(user, 'role', None)
        if role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot send fine reminders.")
        if role not in [CustomUser.Role.ADMIN, CustomUser.Role.HOD, CustomUser.Role.TEACHER] and not getattr(user, 'is_superuser', False):
            raise PermissionDenied("You are not authorized to send fine payment reminders.")

        unpaid = StudentFine.objects.filter(status=StudentFine.PaymentStatus.UNPAID).select_related(
            'enrollment__student__user'
        )
        if role == CustomUser.Role.TEACHER:
            ct_class = self.get_teacher_class(user)
            if not ct_class:
                raise PermissionDenied("Only assigned Class Teachers can send fine reminders for their class.")
            unpaid = unpaid.filter(enrollment__academic_class=ct_class)
        elif role == CustomUser.Role.HOD:
            from common.utils import get_hod_managed_department_ids
            dept = resolve_safe_hod_department(user)
            managed_ids = get_hod_managed_department_ids(user, raise_exception=False) or ({dept.id} if dept else set())
            if not managed_ids:
                raise PermissionDenied("Active HOD department could not be resolved.")
            unpaid = unpaid.filter(enrollment__academic_class__course__department_id__in=managed_ids)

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


class TeacherNotesViewSet(viewsets.ModelViewSet):
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    queryset = SubjectNote.objects.all()

    ALLOWED_NOTE_EXTENSIONS = {'.pdf', '.doc', '.docx', '.ppt', '.pptx', '.txt', '.zip', '.png', '.jpg', '.jpeg'}
    MAX_NOTE_FILE_SIZE = 10 * 1024 * 1024  # 10 MB

    def validate_uploaded_note_file(self, file_obj):
        ext = os.path.splitext(file_obj.name)[1].lower()
        if ext not in self.ALLOWED_NOTE_EXTENSIONS:
            return f"Unsupported file extension '{ext}'. Allowed extensions are: {', '.join(sorted(self.ALLOWED_NOTE_EXTENSIONS))}."
        if file_obj.size > self.MAX_NOTE_FILE_SIZE:
            return f"File size ({round(file_obj.size / (1024 * 1024), 2)} MB) exceeds the maximum allowed limit of 10 MB."
        return None

    def get_teacher_class(self, user):
        return resolve_active_class_for_class_teacher(user)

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

    def update(self, request, pk=None, *args, **kwargs):
        if request.user.role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principals have view-only access and cannot update fine records.")
        return self.partial_update(request, pk=pk, *args, **kwargs)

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


class NoticeViewSet(viewsets.ModelViewSet):
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        role = getattr(user, 'role', '')

        if role in ['HOD', 'ADMIN']:
            return Notification.objects.all().order_by('-created_at')

        my_class = resolve_active_class_for_class_teacher(user)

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


class TeacherClassJoinCodeView(APIView):
    permission_classes = [IsAuthenticated]

    def get_teacher_class(self, user, requested_class_id=None):
        tp = TeacherProfile.objects.filter(user=user).first()
        if requested_class_id is not None and str(requested_class_id).strip() != '':
            if not str(requested_class_id).strip().isdigit():
                return None
            candidate = AcademicClass.objects.filter(
                id=int(requested_class_id), is_active=True
            ).select_related('course__department', 'academic_year', 'class_teacher__user').first()
            if not candidate:
                return None
            if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
                return candidate
            if user.role == CustomUser.Role.HOD:
                dept = resolve_safe_hod_department(user)
                if dept and getattr(getattr(candidate, 'course', None), 'department_id', None) == dept.id:
                    return candidate
                raise PermissionDenied("Requested class does not belong to your department.")
            if (candidate.class_teacher and candidate.class_teacher.user == user) or \
               ClassTeacherAssignment.objects.filter(academic_class=candidate, faculty=user).exists():
                return candidate
            raise PermissionDenied("You are not authorized as Class Teacher for the requested class.")

        primary_ct = resolve_active_class_for_class_teacher(user, tp)
        if primary_ct:
            return primary_ct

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
        student = get_object_or_404(StudentMaster.objects.select_related('user', 'department', 'course'), id=student_id)
        if not self.check_authorization(request.user, student):
            raise PermissionDenied("You are not authorized to view official details for this student.")

        req_enr_id = request.query_params.get('enrollment_id')
        enr = None
        if req_enr_id and str(req_enr_id).isdigit():
            enr = student.enrollments.filter(pk=int(req_enr_id)).select_related('academic_class').first()
        if not enr:
            enr = (
                student.enrollments.filter(status__in=['ENROLLED', 'ACTIVE'])
                .select_related('academic_class')
                .order_by('-academic_class__year_number', '-created_at', '-id')
                .first()
                or student.enrollments.select_related('academic_class').order_by('-created_at', '-id').first()
            )
        g_name = getattr(student, 'father_name', '') or getattr(student, 'mother_name', '') or 'Guardian'
        g_phone = getattr(student, 'guardian_phone', '') or getattr(student.user, 'phone_number', '') or getattr(student, 'emergency_contact', '') or ''
        g_email = getattr(student, 'guardian_email', '') or ''
        g_rel = 'Father' if getattr(student, 'father_name', '') else ('Mother' if getattr(student, 'mother_name', '') else 'Guardian')

        from students.models import ParentStudentLink
        link = ParentStudentLink.objects.filter(student=student).select_related('parent__user').first()
        parent_uname = link.parent.user.username if (link and link.parent and link.parent.user) else ''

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
            "parent_username": parent_uname,
            "guardian": {
                "name": g_name,
                "phone": g_phone,
                "email": g_email,
                "relationship": g_rel,
                "username": parent_uname,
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
            req_enr_id = data.get('enrollment_id') or request.query_params.get('enrollment_id')
            enr = None
            if req_enr_id and str(req_enr_id).isdigit():
                enr = student.enrollments.filter(pk=int(req_enr_id)).select_related('academic_class').first()
            if not enr:
                enr = (
                    student.enrollments.filter(status__in=['ENROLLED', 'ACTIVE'])
                    .select_related('academic_class')
                    .order_by('-academic_class__year_number', '-created_at', '-id')
                    .first()
                    or student.enrollments.select_related('academic_class').order_by('-created_at', '-id').first()
                )
            if enr:
                enr.roll_number = str(data['roll_number']).strip().upper()
                enr.save(update_fields=['roll_number'])

        from students.views.utils import sync_student_parent_account
        sync_student_parent_account(student, data)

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
            "message": f"Student '{student_name}' and all associated enrollments, marks, attendance, and login credentials have been permanently deleted from the database."
        }, status=status.HTTP_200_OK)