from django.db import transaction
from django.db.models import Q
from rest_framework import viewsets, permissions, status
from rest_framework.decorators import action
from rest_framework.response import Response

from accounts.models import CustomUser
from academics.views import get_active_hod_department
from academics.models import AcademicClass, Course, CourseBasket, Department

from faculty.models import TeacherProfile, TeacherAssignment
from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment
from timetable.models import Classroom, PeriodDefinition, TimetableSlot
from timetable.serializers import (
    ClassroomSerializer,
    PeriodDefinitionSerializer,
    TimetableSlotReadSerializer,
    TimetableSlotWriteSerializer,
)
from timetable.services import TimetableConflictService


def resolve_safe_hod_department(user):
    """
    Safely resolves active HOD department for HODs without FieldError.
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


def format_year_display(year_number):
    if year_number == 1:
        return "1st Year"
    elif year_number == 2:
        return "2nd Year"
    elif year_number == 3:
        return "3rd Year"
    elif year_number == 4:
        return "4th Year"
    return f"{year_number} Year"


class IsHODOrAdminOrReadOnly(permissions.BasePermission):
    def has_permission(self, request, view):
        if request.method in permissions.SAFE_METHODS:
            return bool(request.user and request.user.is_authenticated)
        return bool(
            request.user and request.user.is_authenticated and
            request.user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL, CustomUser.Role.HOD]
        )


class ClassroomViewSet(viewsets.ModelViewSet):
    serializer_class = ClassroomSerializer
    permission_classes = [IsHODOrAdminOrReadOnly]

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return Classroom.objects.none()

        qs = Classroom.objects.select_related('department').filter(is_active=True)

        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return qs

        if user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            if dept:
                return qs.filter(Q(department=dept) | Q(department__isnull=True))
            return Classroom.objects.none()

        return qs


class PeriodDefinitionViewSet(viewsets.ModelViewSet):
    serializer_class = PeriodDefinitionSerializer
    permission_classes = [IsHODOrAdminOrReadOnly]
    filterset_fields = ['academic_year', 'day_of_week', 'is_break']

    def get_queryset(self):
        return PeriodDefinition.objects.select_related('academic_year').order_by('day_of_week', 'period_number')

    def get_permissions(self):
        if self.action in ['create', 'update', 'partial_update', 'destroy']:
            if self.request.user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL, CustomUser.Role.HOD]:
                self.permission_classes = [permissions.IsAdminUser]
        return super().get_permissions()

    @action(detail=False, methods=['post'], url_path='bulk-update-timings')
    def bulk_update_timings(self, request):
        """
        HOD/Admin-ന് മുഴുവൻ കോളേജിനുമായി പീരിയഡ് ടൈമിംഗുകൾ (Start & End Time)
        ഒറ്റയടിക്ക് അപ്ഡേറ്റ് ചെയ്യാനുള്ള എൻഡ്പോയിന്റ്.
        """
        timings_data = request.data.get('timings', [])
        if not timings_data:
            return Response({"detail": "timings list required."}, status=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            for item in timings_data:
                p_num = item.get('period_number')
                s_time = item.get('start_time')
                e_time = item.get('end_time')
                p_name = item.get('name')

                update_fields = {}
                if s_time:
                    update_fields['start_time'] = s_time
                if e_time:
                    update_fields['end_time'] = e_time
                if p_name:
                    update_fields['name'] = p_name

                if update_fields and p_num is not None:
                    PeriodDefinition.objects.filter(period_number=p_num).update(**update_fields)

        all_periods = PeriodDefinition.objects.all().order_by('day_of_week', 'period_number')
        serializer = self.get_serializer(all_periods, many=True)
        return Response({
            "detail": "Period timings updated successfully across all college schedules.",
            "periods": serializer.data
        }, status=status.HTTP_200_OK)


class TimetableSlotViewSet(viewsets.ModelViewSet):
    permission_classes = [IsHODOrAdminOrReadOnly]
    filterset_fields = ['period', 'slot_type', 'academic_class', 'course_category', 'classroom']

    def get_serializer_class(self):
        if self.action in ['create', 'update', 'partial_update']:
            return TimetableSlotWriteSerializer
        return TimetableSlotReadSerializer

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return TimetableSlot.objects.none()

        qs = TimetableSlot.objects.select_related(
            'period',
            'period__academic_year',
            'classroom',
            'academic_class',
            'academic_class__course__department',
            'teacher_assignment__teacher__user',
            'teacher_assignment__subject',
            'teacher_assignment__course_basket_item__course_basket'
        ).filter(is_active=True)

        class_id = self.request.query_params.get('academic_class') or self.request.query_params.get('class_id')
        sem_param = self.request.query_params.get('semester') or self.request.query_params.get('semester_number')

        if sem_param:
            try:
                sem_num = int(sem_param)
                qs = qs.filter(
                    Q(course_basket_item__course_basket__semester_number=sem_num) |
                    Q(teacher_assignment__course_basket_item__course_basket__semester_number=sem_num) |
                    Q(teacher_assignment__subject__semester_number=sem_num)
                )
            except (ValueError, TypeError):
                pass

        teacher_param = self.request.query_params.get('teacher_id') or self.request.query_params.get('teacher')
        if teacher_param:
            qs = qs.filter(teacher_assignment__teacher_id=teacher_param)

        # 1. Admin & Principal
        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            if class_id:
                qs = qs.filter(academic_class_id=class_id)
            return qs

        # 2. HOD
        if user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            if not dept:
                return TimetableSlot.objects.none()

            qs = qs.filter(academic_class__course__department=dept)
            if class_id:
                qs = qs.filter(academic_class_id=class_id)
            return qs.order_by('period__day_of_week', 'period__period_number')

        # 3. Faculty / Teacher
        if user.role == CustomUser.Role.TEACHER:
            teacher_profile = getattr(user, 'teacher_profile', None)
            if not teacher_profile:
                return TimetableSlot.objects.none()

            mine = self.request.query_params.get('mine')
            if mine == 'true' or self.action == 'my_schedule':
                return qs.filter(
                    teacher_assignment__teacher=teacher_profile,
                    teacher_assignment__is_active=True
                )

            if class_id:
                return qs.filter(academic_class_id=class_id)

            ct_class = AcademicClass.objects.filter(
                class_teacher=teacher_profile,
                is_active=True
            ).first()
            if ct_class:
                return qs.filter(academic_class=ct_class)

            return qs.filter(
                teacher_assignment__teacher=teacher_profile,
                teacher_assignment__is_active=True
            )

        # 4. Student
        if user.role == CustomUser.Role.STUDENT:
            return self._get_student_schedule_queryset(user, qs)

        return TimetableSlot.objects.none()

    def _get_student_schedule_queryset(self, user, base_qs):
        enrolled_class_ids = StudentAcademicEnrollment.objects.filter(
            student__user=user,
            status='ENROLLED'
        ).values_list('academic_class_id', flat=True)

        enrolled_basket_item_ids = StudentSubjectEnrollment.objects.filter(
            student_academic_enrollment__student__user=user,
            status='REGISTERED',
            course_basket_item__isnull=False
        ).values_list('course_basket_item_id', flat=True)

        return base_qs.filter(
            Q(slot_type=TimetableSlot.SlotType.CORE, academic_class_id__in=enrolled_class_ids) |
            Q(slot_type=TimetableSlot.SlotType.BASKET_ELECTIVE, course_basket_item_id__in=enrolled_basket_item_ids)
        ).distinct()

    def perform_create(self, serializer):
        assignment = serializer.validated_data.get('teacher_assignment')
        if assignment:
            self._validate_assignment_approval(assignment)
        serializer.save()

    def perform_update(self, serializer):
        assignment = serializer.validated_data.get('teacher_assignment')
        if assignment:
            self._validate_assignment_approval(assignment)
        serializer.save()

    def _validate_assignment_approval(self, assignment):
        """
        Cross-Department Faculty Guard:
        Prevents scheduling if the faculty belongs to another department
        and approval_status is not APPROVED.
        """
        if not assignment:
            return

        class_dept_id = None
        if assignment.academic_class and hasattr(assignment.academic_class, 'course') and assignment.academic_class.course:
            class_dept_id = assignment.academic_class.course.department_id

        teacher_dept_id = getattr(assignment.teacher, 'department_id', None)
        is_cross = bool(class_dept_id and teacher_dept_id and class_dept_id != teacher_dept_id)

        if is_cross and assignment.approval_status != 'APPROVED':
            teacher_name = assignment.teacher.user.get_full_name() or assignment.teacher.user.username
            home_dept = assignment.teacher.department.name if assignment.teacher.department else "Home Department"
            raise permissions.exceptions.ValidationError({
                "teacher_assignment": (
                    f"Cannot schedule {teacher_name}. This allocation is currently '{assignment.approval_status}' "
                    f"awaiting approval from {home_dept}."
                )
            })

    @action(detail=False, methods=['get'], url_path='class-details')
    def class_details(self, request):
        user = request.user
        teacher_profile = getattr(user, 'teacher_profile', None)
        target_dept = None

        if user.role == CustomUser.Role.HOD:
            target_dept = resolve_safe_hod_department(user)
        elif teacher_profile:
            target_dept = getattr(teacher_profile, 'department', None)

        classes_qs = AcademicClass.objects.filter(is_active=True).select_related('course__department', 'academic_year')
        if target_dept:
            classes_qs = classes_qs.filter(course__department=target_dept)

        requested_class_id = request.query_params.get('class_id') or request.query_params.get('academic_class')
        req_sem = request.query_params.get('semester')
        ct_class = None

        if requested_class_id:
            ct_class = classes_qs.filter(id=requested_class_id).first()

        if not ct_class and teacher_profile and user.role == CustomUser.Role.TEACHER:
            ct_class = classes_qs.filter(class_teacher=teacher_profile).first()

        if not ct_class:
            ct_class = classes_qs.first()

        programmes = []
        if target_dept:
            programmes = list(Course.objects.filter(department=target_dept, is_active=True).values('id', 'name', 'code'))
        elif ct_class and ct_class.course:
            programmes = [{"id": str(ct_class.course.id), "name": ct_class.course.name, "code": ct_class.course.code}]

        all_classes = [
            {
                "id": str(c.id),
                "name": str(c),
                "year_number": c.year_number,
                "course_name": c.course.name if c.course else ""
            }
            for c in classes_qs
        ]

        year_num = getattr(ct_class, 'year_number', 1) if ct_class else 1
        semester_val = int(req_sem) if req_sem else (year_num * 2 - 1)
        acad_year = str(ct_class.academic_year) if (ct_class and getattr(ct_class, 'academic_year', None)) else ""

        allocated_subjects = []
        if ct_class:
            class_dept_id = ct_class.course.department_id if ct_class.course else None

            assignments = TeacherAssignment.objects.filter(
                academic_class=ct_class,
                is_active=True
            ).select_related(
                'subject',
                'teacher__user',
                'teacher__department',
                'course_basket_item__course_basket'
            )

            if semester_val:
                assignments = assignments.filter(course_basket_item__course_basket__semester_number=semester_val)

            seen_subjects = set()
            for a in assignments:
                sub = a.subject
                if not sub or sub.id in seen_subjects:
                    continue
                seen_subjects.add(sub.id)

                t_user = a.teacher.user if (a.teacher and a.teacher.user) else None
                t_name = f"{t_user.first_name} {t_user.last_name}".strip() or t_user.username if t_user else "Faculty"

                t_dept = a.teacher.department if (a.teacher and a.teacher.department) else None
                is_cross = bool(class_dept_id and t_dept and t_dept.id != class_dept_id)

                allocated_subjects.append({
                    "assignment_id": str(a.id),
                    "subject_id": str(sub.id),
                    "subject_code": sub.code,
                    "subject_name": sub.name,
                    "teacher_id": str(a.teacher.id) if a.teacher else None,
                    "teacher_name": t_name,
                    "teacher_department": t_dept.name if t_dept else "",
                    "teacher_department_code": t_dept.code if t_dept else "",
                    "is_cross_department": is_cross,
                    "approval_status": a.approval_status or ('APPROVED' if not is_cross else 'PENDING'),
                    "is_schedulable": (not is_cross) or (a.approval_status == 'APPROVED'),
                    "credits": getattr(sub, 'credits', 4),
                    "paper_type": getattr(a.course_basket_item, 'paper_type', 'CORE') if a.course_basket_item else 'CORE'
                })

        return Response({
            "current_class": {
                "id": str(ct_class.id) if ct_class else "",
                "name": str(ct_class) if ct_class else "",
                "short_name": f"{ct_class.course.code if ct_class and ct_class.course else 'BCA'} S{semester_val}",
                "course_name": ct_class.course.name if ct_class and ct_class.course else "",
                "academic_year": acad_year,
                "year_number": year_num,
                "semester": semester_val
            },
            "department": {
                "id": str(target_dept.id) if target_dept else None,
                "name": target_dept.name if target_dept else "",
                "code": target_dept.code if target_dept else ""
            } if target_dept else None,
            "programmes": programmes,
            "available_classes": all_classes,
            "allocated_subjects": allocated_subjects
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='bulk-save')
    def bulk_save(self, request):
        user = request.user
        if user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL, CustomUser.Role.HOD]:
            return Response({"detail": "Only HOD or Admin can configure timetables."}, status=status.HTTP_403_FORBIDDEN)

        class_id = request.data.get('class_id') or request.data.get('academic_class_id')
        semester = request.data.get('semester')
        slots_data = request.data.get('slots', [])

        target_class = AcademicClass.objects.select_related('course__department').filter(id=class_id).first()
        if not target_class:
            return Response({"detail": "Target AcademicClass not found."}, status=status.HTTP_404_NOT_FOUND)

        if user.role == CustomUser.Role.HOD:
            dept = resolve_safe_hod_department(user)
            if dept and target_class.course.department_id != dept.id:
                return Response(
                    {"detail": "Cannot configure timetable for classes outside your department."},
                    status=status.HTTP_403_FORBIDDEN
                )

        class_dept_id = target_class.course.department_id

        # -------------------------------------------------------------
        # CROSS-DEPARTMENT FACULTY GUARD CHECK
        # Verify that all assigned faculties are either own-dept or APPROVED
        # -------------------------------------------------------------
        assignment_ids = [
            s.get('teacher_assignment') or s.get('teacher_assignment_id')
            for s in slots_data
            if s.get('teacher_assignment') or s.get('teacher_assignment_id')
        ]

        if assignment_ids:
            blocked_assignments = TeacherAssignment.objects.filter(
                id__in=assignment_ids
            ).select_related('teacher__user', 'teacher__department', 'subject').exclude(
                teacher__department_id=class_dept_id
            ).filter(
                ~Q(approval_status='APPROVED')
            )

            if blocked_assignments.exists():
                blocked_item = blocked_assignments.first()
                t_name = blocked_item.teacher.user.get_full_name() or blocked_item.teacher.user.username
                t_dept = blocked_item.teacher.department.name if blocked_item.teacher.department else "Home Department"
                sub_name = blocked_item.subject.name if blocked_item.subject else "Course"
                return Response({
                    "detail": (
                        f"Cannot schedule slot for {t_name} on {sub_name}. "
                        f"This cross-department allocation is currently '{blocked_item.approval_status}' "
                        f"and requires approval from {t_dept}."
                    )
                }, status=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            del_qs = TimetableSlot.objects.filter(academic_class=target_class)
            if semester:
                try:
                    sem_num = int(semester)
                    del_qs = del_qs.filter(teacher_assignment__course_basket_item__course_basket__semester_number=sem_num)
                except ValueError:
                    pass
            del_qs.delete()

            new_slots = []
            for slot_item in slots_data:
                period_id = slot_item.get('period') or slot_item.get('period_id')
                assignment_id = slot_item.get('teacher_assignment') or slot_item.get('teacher_assignment_id')
                basket_item_id = slot_item.get('course_basket_item') or slot_item.get('course_basket_item_id')
                classroom_id = slot_item.get('classroom') or slot_item.get('classroom_id') or None

                if period_id and assignment_id:
                    new_slots.append(TimetableSlot(
                        academic_class=target_class,
                        period_id=period_id,
                        teacher_assignment_id=assignment_id,
                        course_basket_item_id=basket_item_id,
                        classroom_id=classroom_id,
                        slot_type=slot_item.get('slot_type', TimetableSlot.SlotType.CORE),
                        is_active=True
                    ))

            if new_slots:
                TimetableSlot.objects.bulk_create(new_slots)

        return Response({
            "status": "success",
            "message": f"Successfully updated {len(new_slots)} timetable slots for {str(target_class)}."
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='check-conflict')
    def check_conflict(self, request):
        serializer = TimetableSlotWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        assignment = data.get('teacher_assignment')
        if assignment:
            try:
                self._validate_assignment_approval(assignment)
            except permissions.exceptions.ValidationError as e:
                return Response({
                    'has_conflicts': True,
                    'conflict_count': 1,
                    'conflicts': [str(e.detail.get('teacher_assignment', ['Faculty not approved'])[0])]
                }, status=status.HTTP_200_OK)

        conflicts = TimetableConflictService.check_conflicts(
            period=data.get('period'),
            teacher_assignment=assignment,
            slot_type=data.get('slot_type'),
            academic_class=data.get('academic_class'),
            course_basket_item=data.get('course_basket_item'),
            classroom=data.get('classroom'),
            instance_id=request.data.get('id')
        )

        return Response({
            'has_conflicts': len(conflicts) > 0,
            'conflict_count': len(conflicts),
            'conflicts': conflicts
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='my-schedule')
    def my_schedule(self, request):
        user = request.user
        qs = TimetableSlot.objects.select_related(
            'period',
            'period__academic_year',
            'classroom',
            'academic_class',
            'teacher_assignment__teacher__user',
            'teacher_assignment__subject'
        ).filter(is_active=True)

        if user.role == CustomUser.Role.TEACHER:
            teacher_profile = getattr(user, 'teacher_profile', None)
            if teacher_profile:
                qs = qs.filter(
                    teacher_assignment__teacher=teacher_profile,
                    teacher_assignment__is_active=True
                )
            else:
                qs = qs.none()
        elif user.role == CustomUser.Role.STUDENT:
            qs = self._get_student_schedule_queryset(user, qs)
        else:
            qs = self.get_queryset()

        qs = qs.order_by('period__day_of_week', 'period__period_number')
        serializer = TimetableSlotReadSerializer(qs, many=True)
        return Response({
            'count': qs.count(),
            'schedule': serializer.data
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='hod-config')
    def hod_config(self, request):
        user = request.user
        dept = resolve_safe_hod_department(user)

        if not dept:
            return Response({"detail": "HOD Department not assigned."}, status=status.HTTP_403_FORBIDDEN)

        # 1. HOD-യുടെ സ്വന്തം ഡിപ്പാർട്ട്മെന്റിലെ ആക്ടീവ് കോളേജ് ബാസ്കറ്റുകൾ
        active_baskets = CourseBasket.objects.filter(
            academic_class__course__department=dept,
            is_active=True
        ).select_related('academic_class__course', 'academic_class__academic_year')

        cohort_semesters_map = {}
        for b in active_baskets:
            if b.academic_class_id:
                cohort_semesters_map.setdefault(b.academic_class_id, set()).add(b.semester_number)

        # 2. ബാസ്കറ്റുകളിലുള്ള അക്കാദമിക് ഇയറുകൾ
        years_map = {}
        for b in active_baskets:
            ay = b.academic_class.academic_year if b.academic_class else None
            if ay and str(ay.id) not in years_map:
                years_map[str(ay.id)] = {
                    "id": str(ay.id),
                    "name": ay.name,
                    "is_current": getattr(ay, 'is_current', True)
                }
        academic_years = list(years_map.values())
        if not academic_years:
            ay = AcademicClass.objects.filter(course__department=dept, is_active=True).first()
            if ay and ay.academic_year:
                academic_years = [{"id": str(ay.academic_year.id), "name": ay.academic_year.name, "is_current": True}]

        # 3. ഡിപ്പാർട്ട്മെന്റ് പ്രോഗ്രാം (BCA)
        programmes_qs = Course.objects.filter(department=dept, is_active=True)
        programmes = [
            {"id": str(c.id), "name": c.name, "code": c.code}
            for c in programmes_qs
        ]

        # 4. ബാച്ചുകൾ (Cohorts)
        basket_classes = AcademicClass.objects.filter(
            course__department=dept,
            is_active=True
        ).select_related('course', 'academic_year', 'class_teacher__user').order_by('-year_number')

        classes_list = []
        for c in basket_classes:
            ct_name = ""
            if c.class_teacher and c.class_teacher.user:
                ct_name = c.class_teacher.user.get_full_name() or c.class_teacher.user.username

            sems = sorted(list(cohort_semesters_map.get(c.id, [])))
            if not sems and c.year_number:
                sems = [c.year_number * 2 - 1]

            classes_list.append({
                "id": str(c.id),
                "name": str(c),
                "year_number": c.year_number,
                "year_display": format_year_display(c.year_number),
                "academic_year_id": str(c.academic_year_id) if c.academic_year_id else None,
                "academic_year_name": str(c.academic_year.name) if c.academic_year else "",
                "class_teacher_name": ct_name,
                "semesters": sems
            })

        req_class_id = request.query_params.get('class_id') or request.query_params.get('academic_class')
        req_sem = request.query_params.get('semester')

        selected_class = None
        if req_class_id:
            selected_class = basket_classes.filter(id=req_class_id).first()
        if not selected_class:
            selected_class = basket_classes.first()

        selected_sem = None
        if selected_class:
            available_sems = cohort_semesters_map.get(selected_class.id, set())
            if req_sem:
                try:
                    selected_sem = int(req_sem)
                except ValueError:
                    selected_sem = min(available_sems) if available_sems else 5
            elif available_sems:
                selected_sem = sorted(list(available_sems))[0]
            elif selected_class.year_number:
                selected_sem = selected_class.year_number * 2 - 1

        # 5. ആ ബാച്ചിലും സെമസ്റ്ററിലും അലോക്കേറ്റ് ചെയ്ത മുഴുവൻ അധ്യാപകരും
        # ഇവിടെ cross-department approval status & schedulable flag പാസ്സ് ചെയ്യുന്നു
        allocated_subjects = []
        if selected_class and selected_sem:
            class_dept_id = selected_class.course.department_id if selected_class.course else None

            assignments = TeacherAssignment.objects.filter(
                academic_class=selected_class,
                course_basket_item__course_basket__semester_number=selected_sem,
                is_active=True
            ).select_related('subject', 'teacher__user', 'teacher__department', 'course_basket_item')

            seen = set()
            for a in assignments:
                sub = a.subject
                if not sub or sub.id in seen:
                    continue
                seen.add(sub.id)
                tu = a.teacher.user if (a.teacher and a.teacher.user) else None
                t_name = f"{tu.first_name} {tu.last_name}".strip() or tu.username if tu else "Faculty Assigned"
                t_dept = a.teacher.department if (a.teacher and a.teacher.department) else None

                is_cross = bool(class_dept_id and t_dept and t_dept.id != class_dept_id)
                is_approved = (not is_cross) or (a.approval_status == 'APPROVED')

                allocated_subjects.append({
                    "id": str(a.id),
                    "assignment_id": str(a.id),
                    "subject_id": str(sub.id),
                    "subject_code": sub.code,
                    "subject_name": sub.name,
                    "teacher_name": t_name,
                    "teacher_id": str(a.teacher.id) if a.teacher else None,
                    "teacher_department": t_dept.name if t_dept else "",
                    "teacher_department_code": t_dept.code if t_dept else "",
                    "is_cross_department": is_cross,
                    "approval_status": a.approval_status or ('APPROVED' if not is_cross else 'PENDING'),
                    "is_schedulable": is_approved,
                    "credits": getattr(sub, 'credits', 4)
                })

        return Response({
            "department": {"id": str(dept.id), "name": dept.name, "code": dept.code},
            "academic_years": academic_years,
            "programmes": programmes,
            "cohorts": classes_list,
            "semesters": sorted(list(cohort_semesters_map.get(selected_class.id, [selected_sem]))) if selected_class and selected_sem else [5],
            "selected_class": {
                "id": str(selected_class.id) if selected_class else "",
                "name": str(selected_class) if selected_class else "",
                "semester": selected_sem or 5
            },
            "allocated_subjects": allocated_subjects
        }, status=status.HTTP_200_OK)