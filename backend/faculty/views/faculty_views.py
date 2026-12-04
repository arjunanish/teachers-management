from datetime import timedelta
from django.db import transaction
from django.db.models import Q, Count, F
from django.utils import timezone

from rest_framework import viewsets, status, exceptions
from rest_framework.views import APIView
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.filters import SearchFilter

from common.permissions import IsHODUserRole
from common.utils import ensure_hod_teacher_profile

from accounts.models import CustomUser
from academics.models import (
    Subject,
    AcademicClass,
    Department,
    DepartmentHODAssignment,
    CourseBasketItem,
)
from students.models import (
    StudentAcademicEnrollment,
    StudentSubjectEnrollment,
    StudentLeaveRequest,
)
from notifications.models import Notification
from attendance.models import AttendanceSession, AttendanceRecord
from timetable.models import TimetableSlot

from ..models import (
    ApprovalStatusChoices,
    TeacherProfile,
    TeacherAssignment,
    ClassTeacherAssignment,
    FacultyLeaveRequest,
    FacultyLeaveSubstitution,
)
from .leave_views import compute_teacher_working_hours, compute_teacher_leave_summary
from ..serializers import TeacherProfileSerializer, TeacherAssignmentSerializer
from .utils import resolve_safe_hod_department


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

    def _enforce_profile_access(self, request, teacher_obj):
        user = request.user
        role = str(getattr(user, 'role', '') or '').upper()
        if role in ['ADMIN', 'PRINCIPAL'] or user.is_staff or user.is_superuser:
            return
        if role == 'HOD':
            dept = resolve_safe_hod_department(user)
            if teacher_obj.user_id != user.id and (not dept or teacher_obj.department_id != dept.id):
                raise exceptions.PermissionDenied("You cannot access faculty profiles outside your department.")
            return
        if teacher_obj.user_id != user.id:
            raise exceptions.PermissionDenied("You can only access your own faculty profile.")

    def retrieve(self, request, *args, **kwargs):
        instance = self.get_object()
        self._enforce_profile_access(request, instance)
        serializer = self.get_serializer(instance)
        return Response(serializer.data)

    def perform_update(self, serializer):
        instance = serializer.instance
        user = self.request.user
        role = str(getattr(user, 'role', '') or '').upper()
        if role not in ['ADMIN', 'PRINCIPAL', 'HOD'] and instance.user_id != user.id:
            raise exceptions.PermissionDenied("You do not have permission to modify this faculty profile.")
        self._enforce_profile_access(self.request, instance)
        serializer.save()

    @action(detail=True, methods=['get'], url_path='workload')
    def workload(self, request, pk=None):
        teacher = self.get_object()
        self._enforce_profile_access(request, teacher)
        user_obj = getattr(teacher, 'user', None)

        assignments = TeacherAssignment.objects.filter(
            teacher=teacher,
            is_active=True
        ).filter(
            Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
        ).select_related(
            'subject',
            'academic_class__course',
            'academic_class__academic_year',
            'course_basket_item'
        )

        wh = compute_teacher_working_hours(teacher)
        leave_summary = compute_teacher_leave_summary(teacher)

        total_credits = sum((getattr(a.subject, 'credits', 4) or 4) for a in assignments if getattr(a, 'subject', None))
        weekly_periods = wh['total_weekly_periods'] or total_credits
        total_workload = wh['total_weekly_hours'] if wh['total_weekly_hours'] > 0 else round(weekly_periods * 1.25, 1)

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
                "base_weekly_periods": wh['base_weekly_periods'],
                "base_weekly_hours": wh['base_weekly_hours'],
                "substituted_periods": wh['substituted_periods'],
                "substituted_hours": wh['substituted_hours'],
            },
            "working_hours": wh,
            "leave_summary": leave_summary,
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
        profile = TeacherProfile.objects.select_related('user', 'department').filter(user=request.user).first()
        if not profile and getattr(request.user, 'role', '') == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(request.user)
            if dept:
                profile = ensure_hod_teacher_profile(request.user, dept)
        if not profile:
            return Response({'detail': 'Teacher profile not found.'}, status=status.HTTP_404_NOT_FOUND)

        if request.method == 'PATCH':
            user_data = request.data.get('user')
            if isinstance(user_data, dict):
                if 'first_name' in user_data:
                    request.user.first_name = user_data['first_name']
                if 'last_name' in user_data:
                    request.user.last_name = user_data['last_name']
                if 'phone_number' in user_data:
                    request.user.phone_number = user_data['phone_number']
                request.user.save()
            else:
                user_updated = False
                for field in ['first_name', 'last_name', 'phone_number']:
                    if field in request.data:
                        setattr(request.user, field, request.data[field])
                        user_updated = True
                if user_updated:
                    request.user.save()

            if 'qualification' in request.data:
                profile.qualification = request.data['qualification']
            if 'specialization' in request.data:
                profile.specialization = request.data['specialization']
            if 'designation' in request.data and hasattr(profile, 'designation'):
                profile.designation = request.data['designation']
            if 'office_location' in request.data and hasattr(profile, 'office_location'):
                profile.office_location = request.data['office_location']

            if 'profile_picture' in request.FILES and hasattr(profile, 'profile_picture'):
                profile.profile_picture = request.FILES['profile_picture']
            elif 'avatar' in request.FILES and hasattr(profile, 'profile_picture'):
                profile.profile_picture = request.FILES['avatar']
            elif 'profile_picture' in request.data and request.data.get('profile_picture') in [None, '', 'null']:
                if hasattr(profile, 'profile_picture'):
                    profile.profile_picture = None

            profile.save()

        serializer = self.get_serializer(profile)
        data = dict(serializer.data)

        ct_classes_qs = AcademicClass.objects.filter(
            Q(class_teacher=profile) | Q(class_teacher_mapping__faculty=request.user),
            is_active=True
        ).select_related('course', 'academic_year').distinct()

        ct_classes = [
            {
                "id": c.id,
                "name": str(c),
                "course_code": c.course.code if c.course else "",
                "course_name": c.course.name if c.course else "",
                "semester": getattr(c, 'current_semester', None) or (c.year_number * 2 - 1),
                "year_number": c.year_number,
                "academic_year": c.academic_year.name if c.academic_year else ""
            }
            for c in ct_classes_qs
        ]
        is_class_teacher = len(ct_classes) > 0

        assignments_qs = (
            TeacherAssignment.objects.filter(teacher=profile)
            .select_related(
                'subject',
                'academic_class__course',
                'academic_class__academic_year',
                'course_basket_item__course_basket',
            )
            .order_by('-is_active', '-academic_class__year_number', 'subject__code')
        )

        assigned_subjects = []
        current_subjects = []
        historical_subjects = []
        active_academic_year = ct_classes[0]['academic_year'] if ct_classes else ""

        for a in assignments_qs:
            sub = a.subject
            ac = a.academic_class
            if not active_academic_year and ac and ac.academic_year:
                active_academic_year = ac.academic_year.name

            credits_val = getattr(sub, 'credits', 4) if sub else 4
            yr_num = ac.year_number if ac else None
            sem_num = (
                (a.course_basket_item.course_basket.semester_number if a.course_basket_item and a.course_basket_item.course_basket_id else None)
                or (getattr(sub, 'semester_number', None) if sub else None)
                or (yr_num * 2 - 1 if yr_num else None)
            )
            ay_name = ac.academic_year.name if (ac and ac.academic_year) else ""

            is_current_sem = False
            if a.is_active:
                active_sems = list(getattr(ac, 'active_semesters', None) or []) if ac else []
                primary_sem = getattr(ac, 'active_semester', None) if ac else None
                if active_sems and sem_num is not None:
                    is_current_sem = sem_num in [int(s) for s in active_sems if str(s).isdigit()]
                elif primary_sem and sem_num is not None:
                    is_current_sem = (sem_num == int(primary_sem))
                else:
                    is_current_sem = True

            year_disp = {1: '1st Year', 2: '2nd Year', 3: '3rd Year', 4: '4th Year'}.get(yr_num, f'Year {yr_num}' if yr_num else '')
            item_data = {
                "id": a.id,
                "assignment_id": a.id,
                "subject_id": sub.id if sub else None,
                "name": sub.name if sub else "—",
                "code": sub.code if sub else "—",
                "paper_type": a.course_basket_item.paper_type if a.course_basket_item else "CORE",
                "class_id": ac.id if ac else None,
                "class_name": str(ac) if ac else "—",
                "course_code": ac.course.code if (ac and ac.course) else "",
                "course_name": ac.course.name if (ac and ac.course) else "",
                "year_number": yr_num,
                "year_display": year_disp,
                "semester_number": sem_num,
                "academic_year": ay_name,
                "credits": credits_val,
                "periods": credits_val,
                "is_active": a.is_active,
                "is_current": is_current_sem,
                "approval_status": a.approval_status,
            }
            assigned_subjects.append(item_data)
            if is_current_sem:
                current_subjects.append(item_data)
            else:
                historical_subjects.append(item_data)

        wh_summary = compute_teacher_working_hours(profile)
        lv_summary = compute_teacher_leave_summary(profile)

        full_name = request.user.get_full_name() or request.user.username
        dept_name = profile.department.name if profile.department else ""
        dept_code = profile.department.code if profile.department else ""

        photo_url = None
        if getattr(profile, 'profile_picture', None):
            photo_url = request.build_absolute_uri(profile.profile_picture.url)

        data.update({
            "full_name": full_name,
            "first_name": request.user.first_name or "",
            "last_name": request.user.last_name or "",
            "email": request.user.email or "",
            "phone_number": getattr(request.user, 'phone_number', '') or "",
            "department_name": dept_name,
            "department_code": dept_code,
            "designation": getattr(profile, 'designation', '') or "Assistant Professor",
            "qualification": getattr(profile, 'qualification', '') or "",
            "specialization": getattr(profile, 'specialization', '') or "",
            "office_location": getattr(profile, 'office_location', '') or "",
            "joining_date": profile.joining_date.strftime("%d %B %Y") if getattr(profile, 'joining_date', None) else (
                profile.created_at.strftime("%d %B %Y") if getattr(profile, 'created_at', None) else ""
            ),
            "profile_picture": photo_url,
            "is_class_teacher": is_class_teacher,
            "class_teacher_classes": ct_classes,
            "assigned_subjects": assigned_subjects,
            "current_subjects": current_subjects,
            "historical_subjects": historical_subjects,
            "working_hours": wh_summary,
            "leave_summary": lv_summary,
            "academic_year": active_academic_year
        })

        return Response(data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='subject-teacher-dashboard', permission_classes=[IsAuthenticated])
    def subject_teacher_dashboard(self, request):
        user = request.user
        profile = TeacherProfile.objects.select_related('user', 'department').filter(
            user=user, is_active=True
        ).first()
        if not profile:
            return Response(
                {"detail": "Active teacher profile not found."},
                status=status.HTTP_404_NOT_FOUND
            )

        today = timezone.localdate()
        day_map = {0: 'MON', 1: 'TUE', 2: 'WED', 3: 'THU', 4: 'FRI', 5: 'SAT', 6: 'SUN'}
        current_day_code = day_map.get(today.weekday(), 'MON')

        ct_classes_qs = AcademicClass.objects.filter(
            Q(class_teacher=profile) | Q(class_teacher_mapping__faculty=user),
            is_active=True
        ).select_related('course', 'academic_year').distinct()
        is_class_teacher = ct_classes_qs.exists()

        assignments = list(
            TeacherAssignment.objects.filter(
                teacher=profile,
                is_active=True
            ).filter(
                Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
            ).select_related(
                'subject',
                'academic_class__course',
                'academic_class__academic_year',
                'course_basket_item'
            ).order_by('academic_class__year_number', 'subject__code')
        )

        unique_student_ids = set()
        my_subjects_classes = []
        performance_items = []
        pct_values = []

        for assign in assignments:
            sub = assign.subject
            ac = assign.academic_class
            if not sub or not ac:
                continue

            if assign.course_basket_item_id:
                enr_qs = StudentAcademicEnrollment.objects.filter(
                    status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
                    subject_registrations__course_basket_item=assign.course_basket_item,
                    subject_registrations__status=StudentSubjectEnrollment.Status.REGISTERED
                ).values_list('student_id', flat=True).distinct()
            else:
                enr_qs = StudentAcademicEnrollment.objects.filter(
                    academic_class=ac,
                    status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
                ).values_list('student_id', flat=True).distinct()

            enr_ids = list(enr_qs)
            unique_student_ids.update(enr_ids)

            sem_num = (
                getattr(assign.course_basket_item, 'semester_number', None)
                or getattr(sub, 'semester_number', None)
                or (ac.year_number * 2 - 1 if ac.year_number else 1)
            )
            course_code = ac.course.code if ac.course else ''
            paper_type = assign.course_basket_item.paper_type if assign.course_basket_item else 'CORE'

            subj_records = AttendanceRecord.objects.filter(session__assignment=assign)
            total_recs = subj_records.count()
            present_recs = subj_records.filter(status__in=['PRESENT', 'LATE']).count()
            subj_pct = round((present_recs / total_recs * 100), 1) if total_recs > 0 else 0.0
            if total_recs > 0:
                pct_values.append(subj_pct)

            my_subjects_classes.append({
                "assignment_id": assign.id,
                "subject_id": sub.id,
                "subject_code": sub.code,
                "subject_name": sub.name,
                "credits": getattr(sub, 'credits', 4) or 4,
                "paper_type": paper_type,
                "academic_class_id": ac.id,
                "class_label": f"{course_code} S{sem_num}" if course_code else f"S{sem_num}",
                "semester_number": sem_num,
                "year_number": ac.year_number,
                "academic_year": ac.academic_year.name if ac.academic_year else "",
                "enrolled_students": len(enr_ids),
                "attendance_percentage": subj_pct,
                "sessions_conducted": AttendanceSession.objects.filter(assignment=assign).count(),
            })

            performance_items.append({
                "assignment_id": assign.id,
                "subject_id": sub.id,
                "subject_code": sub.code,
                "subject_name": sub.name,
                "semester_number": sem_num,
                "attendance_percentage": subj_pct,
                "total_records": total_recs,
            })

        avg_attendance = round(sum(pct_values) / len(pct_values), 1) if pct_values else 0.0

        st_base_slots_qs = TimetableSlot.objects.filter(
            is_active=True,
        ).filter(
            (
                Q(teacher_assignment__teacher=profile, teacher_assignment__is_active=True) &
                (
                    Q(teacher_assignment__approval_status__in=['APPROVED', 'ACTIVE'])
                    | Q(teacher_assignment__approval_status__isnull=True)
                    | Q(teacher_assignment__approval_status='')
                )
            ) |
            Q(substitute_teacher=profile)
        ).select_related(
            'period',
            'academic_class__course',
            'academic_class__academic_year',
            'teacher_assignment__subject',
            'teacher_assignment__course_basket_item__course_basket',
            'course_basket_item__course_basket',
            'classroom'
        ).order_by('period__day_of_week', 'period__period_number')

        def _serialize_st_slot(slot):
            p_num = slot.period.period_number if slot.period else 0
            day_code = slot.period.day_of_week if slot.period else 'MON'
            sub = slot.teacher_assignment.subject if (slot.teacher_assignment and slot.teacher_assignment.subject) else None
            ac = slot.academic_class
            sem_num = (
                (slot.course_basket_item.course_basket.semester_number if slot.course_basket_item and slot.course_basket_item.course_basket_id else None)
                or (slot.teacher_assignment.course_basket_item.course_basket.semester_number if slot.teacher_assignment and slot.teacher_assignment.course_basket_item and slot.teacher_assignment.course_basket_item.course_basket_id else None)
                or getattr(sub, 'semester_number', None)
                or (ac.year_number * 2 - 1 if ac and ac.year_number else 1)
            )
            course_code = ac.course.code if (ac and ac.course) else ''
            class_short = f"{course_code} S{sem_num}" if course_code else f"S{sem_num}"

            start_24 = slot.period.start_time.strftime('%H:%M') if (slot.period and slot.period.start_time) else ''
            end_24 = slot.period.end_time.strftime('%H:%M') if (slot.period and slot.period.end_time) else ''
            start_str = slot.period.start_time.strftime('%I:%M %p').lstrip('0') if (slot.period and slot.period.start_time) else ''
            end_str = slot.period.end_time.strftime('%I:%M %p').lstrip('0') if (slot.period and slot.period.end_time) else ''
            time_range = f"{start_24}–{end_24}" if (start_24 and end_24) else f"Period {p_num}"
            room_name = slot.classroom.room_number if slot.classroom else ''

            already_recorded = AttendanceSession.objects.filter(
                timetable_slot=slot,
                session_date=today
            ).exists()

            return {
                "slot_id": slot.id,
                "day_of_week": day_code,
                "period_number": p_num,
                "period_label": f"P{p_num}" if p_num else "Slot",
                "time_range": time_range,
                "start_time": start_str,
                "end_time": end_str,
                "subject_id": sub.id if sub else None,
                "subject_code": sub.code if sub else "",
                "subject_name": sub.name if sub else "Subject",
                "academic_class_id": ac.id if ac else None,
                "academic_class_name": str(ac) if ac else class_short,
                "class_label": class_short,
                "year_number": ac.year_number if ac else None,
                "semester_number": sem_num,
                "room": room_name,
                "already_recorded": already_recorded,
                "is_substitute": slot.substitute_teacher_id == profile.id,
            }

        seen_slot_keys = set()
        today_timetable = []
        weekly_timetable = []
        periods_order = []

        for slot in st_base_slots_qs:
            p_num = slot.period.period_number if slot.period else 0
            day_code = slot.period.day_of_week if slot.period else 'MON'
            sub = slot.teacher_assignment.subject if (slot.teacher_assignment and slot.teacher_assignment.subject) else None
            ac = slot.academic_class
            dedup_key = (day_code, p_num, sub.id if sub else None, ac.id if ac else None)
            if dedup_key in seen_slot_keys:
                continue
            seen_slot_keys.add(dedup_key)

            item = _serialize_st_slot(slot)
            weekly_timetable.append(item)
            if day_code == current_day_code:
                today_timetable.append(item)
                if p_num and p_num not in periods_order:
                    periods_order.append(p_num)

        periods_order.sort()

        taught_class_ids = list({a.academic_class_id for a in assignments if a.academic_class_id})
        leave_requests_data = []
        pending_leaves_count = 0

        if taught_class_ids:
            try:
                leaves_qs = StudentLeaveRequest.objects.filter(
                    enrollment__academic_class_id__in=taught_class_ids
                ).select_related(
                    'enrollment__student__user',
                    'enrollment__academic_class__course'
                ).order_by('-created_at')

                pending_leaves_count = leaves_qs.filter(status='PENDING').count()

                for lr in leaves_qs[:8]:
                    st_user = lr.enrollment.student.user
                    ac = lr.enrollment.academic_class
                    sem_num = getattr(ac, 'active_semester', None) or (ac.year_number * 2 - 1 if ac and ac.year_number else 1)
                    c_code = ac.course.code if (ac and ac.course) else ''
                    leave_requests_data.append({
                        "id": lr.id,
                        "student_name": st_user.get_full_name() or st_user.username,
                        "class_label": f"{c_code} S{sem_num}" if c_code else f"S{sem_num}",
                        "status": lr.status,
                        "leave_type": getattr(lr, 'leave_type', 'Leave'),
                        "date": lr.created_at.strftime("%d %b") if getattr(lr, 'created_at', None) else "",
                    })
            except Exception:
                leave_requests_data = []
                pending_leaves_count = 0

        faculty_leaves_qs = FacultyLeaveRequest.objects.filter(
            requester=profile
        ).order_by('-created_at')[:5]

        faculty_leave_requests_data = [
            {
                "id": flr.id,
                "from_date": flr.from_date.isoformat(),
                "to_date": flr.to_date.isoformat(),
                "days": flr.days,
                "leave_type": flr.leave_type,
                "leave_type_label": flr.get_leave_type_display(),
                "hod_status": flr.hod_status,
                "principal_status": flr.principal_status,
            }
            for flr in faculty_leaves_qs
        ]

        working_hours = compute_teacher_working_hours(profile)
        leave_summary = compute_teacher_leave_summary(profile)

        approved_sub_duties = FacultyLeaveSubstitution.objects.filter(
            substitute_teacher=profile,
            leave_request__hod_status=ApprovalStatusChoices.APPROVED,
            date__gte=today - timedelta(days=7),
        ).exclude(
            leave_request__principal_status=ApprovalStatusChoices.REJECTED
        ).select_related('leave_request__requester__user').order_by('date', 'period')[:10]

        substitution_alerts = [
            {
                "id": sd.id,
                "leave_request_id": sd.leave_request_id,
                "date": sd.date.isoformat(),
                "period": sd.period,
                "subject_name": sd.subject_name,
                "class_name": sd.class_name,
                "original_teacher_name": (
                    (sd.leave_request.requester.user.get_full_name() or sd.leave_request.requester.user.username)
                    if (sd.leave_request and sd.leave_request.requester and sd.leave_request.requester.user)
                    else ""
                ),
                "notified_at": sd.notified_at.isoformat() if sd.notified_at else None,
            }
            for sd in approved_sub_duties
        ]

        recent_sessions_qs = AttendanceSession.objects.filter(
            assignment__teacher=profile
        ).select_related('assignment__subject', 'assignment__academic_class__course').order_by('-session_date', '-id')[:6]

        recent_activity = []
        for s in recent_sessions_qs:
            ac = s.assignment.academic_class if s.assignment else None
            sub = s.assignment.subject if s.assignment else None
            sem_num = getattr(sub, 'semester_number', None) or (ac.year_number * 2 - 1 if ac and ac.year_number else 1)
            c_code = ac.course.code if (ac and ac.course) else ''
            recent_activity.append({
                "id": s.id,
                "title": f"Attendance Marked for {c_code} S{sem_num}".strip(),
                "subtitle": sub.name if sub else "",
                "date": s.session_date.strftime("%d %b %Y") if s.session_date else "",
            })

        notices_qs = (
            Notification.objects.filter(
                status='PUBLISHED'
            )
            .filter(
                Q(recipient=user)
                | Q(sender__role__in=[CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN], target_audience='COLLEGE_ALL')
            )
            .select_related('sender')
            .order_by('-is_pinned', '-created_at')[:8]
        )
        seen_notice_keys = set()
        notices_data = []
        for n in notices_qs:
            dedup_key = (n.title, n.sender_id)
            if dedup_key in seen_notice_keys and n.recipient_id != user.id:
                continue
            seen_notice_keys.add(dedup_key)
            s_name = (
                f"{n.sender.first_name} {n.sender.last_name}".strip() or n.sender.username
                if n.sender
                else "Academic Administration"
            )
            notices_data.append({
                "id": str(n.id),
                "title": getattr(n, 'title', 'Notice'),
                "message": getattr(n, 'message', ''),
                "sender_name": s_name,
                "sender_role": getattr(n.sender, 'role', '') if n.sender else 'SYSTEM',
                "notification_type": getattr(n, 'notification_type', 'ANNOUNCEMENT'),
                "priority": getattr(n, 'priority', 'NORMAL'),
                "due_date": n.due_date.isoformat() if getattr(n, 'due_date', None) else None,
                "target_summary": getattr(n, 'target_summary', ''),
                "date": n.created_at.strftime("%d %b %Y") if getattr(n, 'created_at', None) else "",
                "is_read": getattr(n, 'is_read', False),
            })

        active_academic_year = ""
        for a in assignments:
            if a.academic_class and a.academic_class.academic_year:
                active_academic_year = a.academic_class.academic_year.name
                break

        full_name = user.get_full_name() or user.username
        initials = "".join([w[0] for w in full_name.split() if w])[:2].upper() or "FT"

        return Response({
            "teacher": {
                "id": profile.id,
                "name": full_name,
                "first_name": user.first_name or user.username,
                "initials": initials,
                "employee_id": profile.employee_id,
                "department_name": profile.department.name if profile.department else "",
                "department_code": profile.department.code if profile.department else "",
                "designation": getattr(profile, 'designation', 'Faculty'),
                "is_class_teacher": is_class_teacher,
                "academic_year": active_academic_year,
            },
            "kpis": {
                "total_students": len(unique_student_ids),
                "assigned_subjects_count": len(my_subjects_classes),
                "assigned_subject_names": [item["subject_name"] for item in my_subjects_classes],
                "avg_attendance": avg_attendance,
                "pending_approvals_count": pending_leaves_count,
                "weekly_working_hours": working_hours["total_weekly_hours"],
                "substituted_periods_count": working_hours["substituted_periods"],
            },
            "working_hours": working_hours,
            "leave_summary": leave_summary,
            "substitution_alerts": substitution_alerts,
            "my_subjects_classes": my_subjects_classes,
            "upcoming_classes": today_timetable,
            "performance": performance_items,
            "recent_activity": recent_activity,
            "pending_approvals": [lr for lr in leave_requests_data if lr["status"] == "PENDING"],
            "student_leave_requests": leave_requests_data,
            "faculty_leave_requests": faculty_leave_requests_data,
            "today_timetable": {
                "day_code": current_day_code,
                "periods": periods_order,
                "slots": today_timetable,
            },
            "weekly_timetable": weekly_timetable,
            "notices": notices_data,
        }, status=status.HTTP_200_OK)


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
            return qs.filter(
                teacher__user=user,
                is_active=True,
            ).filter(
                Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
            )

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

        saved_instance = serializer.save(
            approval_status=assigned_status,
            approved_by=approved_by_user,
            approval_date=approval_date_val,
            is_active=is_active_val
        )
        if is_cross_dept and assigned_status == 'PENDING' and teacher and teacher.department_id:
            try:
                from academics.models import DepartmentHODAssignment
                from notifications.models import Notification
                hod_ids = list(
                    DepartmentHODAssignment.objects.filter(
                        department_id=teacher.department_id, is_active=True
                    ).values_list('hod_id', flat=True)
                )
                if not hod_ids and getattr(teacher.department, 'hod_id', None):
                    hod_ids = [teacher.department.hod_id]
                t_name = teacher.user.get_full_name() or teacher.user.username
                sub_code = saved_instance.subject.code if saved_instance.subject else "Course"
                for hid in hod_ids:
                    Notification.objects.create(
                        recipient_id=hid,
                        sender=user,
                        title="Cross-Department Faculty Teaching Request",
                        message=f"Cross-department request for {t_name} on {sub_code} ({acad_class}) awaits your approval.",
                        notification_type=Notification.NotificationType.SYSTEM,
                        status='PUBLISHED'
                    )
            except Exception:
                pass

    def perform_update(self, serializer):
        user = self.request.user
        instance = serializer.instance
        if user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            if not dept:
                raise exceptions.PermissionDenied("No authorized department found for this HOD profile.")
            acad_class = serializer.validated_data.get('academic_class') or instance.academic_class
            if acad_class and getattr(acad_class.course, 'department_id', None) != dept.id:
                raise exceptions.PermissionDenied(
                    "Cannot reassign target academic class outside your department."
                )

        teacher = serializer.validated_data.get('teacher') or instance.teacher
        acad_class = serializer.validated_data.get('academic_class') or instance.academic_class
        teacher_dept_id = getattr(teacher, 'department_id', None)
        class_dept_id = getattr(acad_class.course, 'department_id', None) if (acad_class and hasattr(acad_class, 'course')) else None
        is_cross_dept = bool(teacher_dept_id and class_dept_id and teacher_dept_id != class_dept_id)

        if is_cross_dept and (
            teacher.id != instance.teacher_id or instance.approval_status != 'APPROVED'
        ):
            serializer.save(
                approval_status='PENDING',
                approved_by=None,
                approval_date=None,
                is_active=False,
            )
        else:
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
            academic_class = AcademicClass.objects.select_related('course__department', 'academic_year').get(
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

                basket_item = CourseBasketItem.objects.select_related('subject').filter(id=item_id).first() if item_id else None

                subject = None
                if sub_id:
                    subject = Subject.objects.filter(id=sub_id).first()
                if not subject and basket_item:
                    subject = basket_item.subject

                if not subject:
                    raise exceptions.ValidationError({"subject": "Valid subject or course_basket_item_id is required."})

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
            "academic_year": academic_class.academic_year.name if academic_class.academic_year else "",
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
            if not dept or assignment.teacher.department_id != dept.id:
                raise exceptions.PermissionDenied(
                    "You can only action requests involving faculty from your own department."
                )

        from timetable.models import TimetableSlot
        from timetable.services import TimetableConflictService

        activated_slots = 0
        with transaction.atomic():
            if action_val == 'APPROVE':
                assignment.approval_status = 'APPROVED'
                assignment.is_active = True
                assignment.approved_by = request.user
                assignment.approval_date = timezone.now()
                assignment.save()
                for slot in TimetableSlot.objects.filter(teacher_assignment=assignment, is_active=False):
                    conflicts = TimetableConflictService.check_conflicts(
                        period=slot.period,
                        teacher_assignment=assignment,
                        slot_type=slot.slot_type,
                        academic_class=slot.academic_class,
                        course_basket_item=slot.course_basket_item,
                        classroom=slot.classroom,
                        exclude_slot_id=slot.id,
                    )
                    if not conflicts:
                        slot.is_active = True
                        slot.save(update_fields=['is_active', 'updated_at'])
                        activated_slots += 1
            else:
                assignment.approval_status = 'REJECTED'
                assignment.is_active = False
                assignment.save()
                TimetableSlot.objects.filter(teacher_assignment=assignment, is_active=False).delete()

        return Response({
            "message": f"Assignment {assignment.approval_status.lower()}.",
            "assignment_id": assignment.id,
            "approval_status": assignment.approval_status,
            "activated_slots": activated_slots,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], permission_classes=[IsAuthenticated])
    def my_assignments(self, request):
        user_assignments = self.get_queryset().filter(
            teacher__user=request.user,
            is_active=True,
        ).filter(
            Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
        )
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
        ).filter(
            Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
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


class TeacherDashboardSummaryView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if user.role not in [CustomUser.Role.TEACHER, CustomUser.Role.HOD] and not user.is_staff:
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
                    f"{slot.period.start_time.strftime('%H:%M')}–{slot.period.end_time.strftime('%H:%M')}"
                    if slot.period.start_time and slot.period.end_time
                    else f"Period {slot.period.period_number}"
                )

                class_timetable.append({
                    "slot_id": slot.id,
                    "day_of_week": slot.period.day_of_week,
                    "period_number": slot.period.period_number,
                    "time": time_str,
                    "subject": slot.teacher_assignment.subject.name if slot.teacher_assignment and slot.teacher_assignment.subject else "Scheduled Period",
                    "subject_code": slot.teacher_assignment.subject.code if slot.teacher_assignment and slot.teacher_assignment.subject else "",
                    "faculty": faculty_name,
                    "room": slot.classroom.room_number if slot.classroom else "",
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

        faculty_leaves_qs = FacultyLeaveRequest.objects.filter(
            requester=profile
        ).order_by('-created_at')[:5]

        faculty_leave_requests_data = [
            {
                "id": flr.id,
                "from_date": flr.from_date.isoformat(),
                "to_date": flr.to_date.isoformat(),
                "days": flr.days,
                "leave_type": flr.leave_type,
                "leave_type_label": flr.get_leave_type_display(),
                "hod_status": flr.hod_status,
                "principal_status": flr.principal_status,
            }
            for flr in faculty_leaves_qs
        ]

        working_hours = compute_teacher_working_hours(profile)
        leave_summary = compute_teacher_leave_summary(profile)

        approved_sub_duties = FacultyLeaveSubstitution.objects.filter(
            substitute_teacher=profile,
            leave_request__hod_status=ApprovalStatusChoices.APPROVED,
            date__gte=today - timedelta(days=7),
        ).exclude(
            leave_request__principal_status=ApprovalStatusChoices.REJECTED
        ).select_related('leave_request__requester__user').order_by('date', 'period')[:10]

        substitution_alerts = [
            {
                "id": sd.id,
                "leave_request_id": sd.leave_request_id,
                "date": sd.date.isoformat(),
                "period": sd.period,
                "subject_name": sd.subject_name,
                "class_name": sd.class_name,
                "original_teacher_name": (
                    (sd.leave_request.requester.user.get_full_name() or sd.leave_request.requester.user.username)
                    if (sd.leave_request and sd.leave_request.requester and sd.leave_request.requester.user)
                    else ""
                ),
                "notified_at": sd.notified_at.isoformat() if sd.notified_at else None,
            }
            for sd in approved_sub_duties
        ]

        personal_slots = TimetableSlot.objects.filter(
            is_active=True,
            period__day_of_week=current_day_code,
        ).filter(
            Q(
                teacher_assignment__teacher=profile,
                teacher_assignment__is_active=True,
            ) & (
                Q(teacher_assignment__approval_status__in=['APPROVED', 'ACTIVE'])
                | Q(teacher_assignment__approval_status__isnull=True)
                | Q(teacher_assignment__approval_status='')
            ) |
            Q(substitute_teacher=profile)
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
        ).filter(
            Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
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

        notices_qs = (
            Notification.objects.filter(
                status='PUBLISHED'
            )
            .filter(
                Q(recipient=user)
                | Q(sender__role__in=[CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN], target_audience='COLLEGE_ALL')
            )
            .select_related('sender')
            .order_by('-is_pinned', '-created_at')[:8]
        )

        recent_notices = []
        pinned_notice = None
        seen_ct_notices = set()

        for n in notices_qs:
            dedup_key = (n.title, n.sender_id)
            if dedup_key in seen_ct_notices and n.recipient_id != user.id:
                continue
            seen_ct_notices.add(dedup_key)
            s_name = (
                f"{n.sender.first_name} {n.sender.last_name}".strip() or n.sender.username
                if n.sender
                else "Academic Administration"
            )
            item = {
                "id": str(n.id),
                "title": getattr(n, 'title', 'Academic Announcement'),
                "message": getattr(n, 'message', ''),
                "sender_name": s_name,
                "due_date": n.due_date.isoformat() if getattr(n, 'due_date', None) else None,
                "priority": getattr(n, 'priority', 'NORMAL'),
                "target_summary": getattr(n, 'target_summary', ''),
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
            "faculty_leave_requests": faculty_leave_requests_data,
            "pinned_notice": pinned_notice,
            "recent_notices": recent_notices[:4],
            "notices": [pinned_notice] + recent_notices[:4] if pinned_notice else recent_notices[:5],
            "subject_classes": subject_classes,
            "current_date_formatted": today.strftime("%a, %d %b %Y"),
            "current_day_name": today.strftime("%A")
        }, status=status.HTTP_200_OK)