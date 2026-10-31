from django.db import transaction
from django.db.models import Q
from rest_framework import viewsets, permissions, status
from rest_framework.decorators import action
from rest_framework.response import Response

from accounts.models import CustomUser
from academics.views import get_active_hod_department
from academics.models import AcademicClass, Course, Department
from inspect_basket_allocation import CourseBasket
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
            dept = get_active_hod_department(user, raise_exception=False)
            if dept:
                return qs.filter(Q(department=dept) | Q(department__isnull=True))
            return Classroom.objects.none()

        return qs


class PeriodDefinitionViewSet(viewsets.ModelViewSet):
    serializer_class = PeriodDefinitionSerializer
    permission_classes = [IsHODOrAdminOrReadOnly]
    filterset_fields = ['academic_year', 'day_of_week', 'is_break']

    def get_queryset(self):
        # പീരിയഡ് നമ്പറും സമയവും അടിസ്ഥാനമാക്കി കൃത്യമായി ക്രമീകരിക്കുന്നു
        return PeriodDefinition.objects.select_related('academic_year').order_by('day_of_week', 'period_number')

    def get_permissions(self):
        if self.action in ['create', 'update', 'partial_update', 'destroy']:
            if self.request.user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL, CustomUser.Role.HOD]:
                self.permission_classes = [permissions.IsAdminUser]
        return super().get_permissions()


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
            'course_basket_item__course_basket'
        ).filter(is_active=True)

        class_id = self.request.query_params.get('academic_class') or self.request.query_params.get('class_id')

        # 1. Admin & Principal
        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            if class_id:
                qs = qs.filter(academic_class_id=class_id)
            return qs

        # 2. HOD (Strict Department Isolation & Selected Class Filter)
        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=False)
            if not dept:
                teacher_prof = getattr(user, 'teacher_profile', None)
                dept = getattr(teacher_prof, 'department', None)

            if not dept:
                return TimetableSlot.objects.none()

            # എച്ച്.ഒ.ഡിയുടെ ഡിപ്പാർട്ട്‌മെന്റിലെ ക്ലാസുകൾ മാത്രം ഫിൽട്ടർ ചെയ്യുന്നു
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

    @action(detail=False, methods=['get'], url_path='class-details')
    def class_details(self, request):
        """
        Returns active class metadata, HOD isolated programmes, and 
        strictly the 6 allocated subjects for the selected cohort.
        """
        user = request.user
        teacher_profile = getattr(user, 'teacher_profile', None)
        target_dept = None

        if user.role == CustomUser.Role.HOD:
            target_dept = get_active_hod_department(user, raise_exception=False)
            if not target_dept and teacher_profile:
                target_dept = getattr(teacher_profile, 'department', None)
        elif teacher_profile:
            target_dept = getattr(teacher_profile, 'department', None)

        # 1. HOD-യുടെ സ്വന്തം ഡിപ്പാർട്ട്‌മെന്റിലെ ക്ലാസുകൾ മാത്രം ഫിൽട്ടർ ചെയ്യുന്നു
        classes_qs = AcademicClass.objects.filter(is_active=True).select_related('course__department', 'academic_year')
        if target_dept:
            classes_qs = classes_qs.filter(course__department=target_dept)

        requested_class_id = request.query_params.get('class_id') or request.query_params.get('academic_class')
        ct_class = None

        if requested_class_id:
            ct_class = classes_qs.filter(id=requested_class_id).first()

        # ക്ലാസ് ടീച്ചർ ആണെങ്കിൽ അവരുടെ ക്ലാസ്
        if not ct_class and teacher_profile and user.role == CustomUser.Role.TEACHER:
            ct_class = classes_qs.filter(class_teacher=teacher_profile).first()

        # എച്ച്.ഒ.ഡി ആണെങ്കിൽ ഡീഫോൾട്ടായി ഈ ഡിപ്പാർട്ട്‌മെന്റിലെ 3rd Year (Semester 5) ക്ലാസ് എടുക്കുന്നു
        if not ct_class:
            ct_class = classes_qs.filter(year_number=3).first() or classes_qs.first()

        # HOD-യുടെ ഡിപ്പാർട്ട്‌മെന്റിലുള്ള പ്രോഗ്രാമുകൾ മാത്രം (BCA)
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

        year_num = getattr(ct_class, 'year_number', 3) if ct_class else 3
        semester_val = getattr(ct_class, 'semester', None) or (year_num * 2 - 1 if year_num else 5)
        acad_year = str(ct_class.academic_year) if (ct_class and getattr(ct_class, 'academic_year', None)) else "2024-2027"

        # ---------------------------------------------------------------------
        # 2. സബ്ജക്റ്റ് അലോക്കേഷനിൽ എച്ച്.ഒ.ഡി നൽകിയിട്ടുള്ള ആ 6 സബ്ജക്റ്റുകൾ മാത്രം
        # ---------------------------------------------------------------------
        allocated_subjects = []
        if ct_class:
            assignments = TeacherAssignment.objects.filter(
                academic_class=ct_class,
                is_active=True
            ).select_related('subject', 'teacher__user', 'course_basket_item')

            seen_subjects = set()
            for a in assignments:
                sub = a.subject
                if not sub or sub.id in seen_subjects:
                    continue
                seen_subjects.add(sub.id)

                t_user = a.teacher.user if (a.teacher and a.teacher.user) else None
                t_name = f"{t_user.first_name} {t_user.last_name}".strip() or t_user.username if t_user else "Faculty"

                allocated_subjects.append({
                    "assignment_id": str(a.id),
                    "subject_id": str(sub.id),
                    "subject_code": sub.code,
                    "subject_name": sub.name,
                    "teacher_id": str(a.teacher.id) if a.teacher else None,
                    "teacher_name": t_name,
                    "credits": getattr(sub, 'credits', 4),
                    "paper_type": getattr(a.course_basket_item, 'paper_type', 'CORE') if a.course_basket_item else 'CORE'
                })

        return Response({
            "current_class": {
                "id": str(ct_class.id) if ct_class else "",
                "name": str(ct_class) if ct_class else "BCA Semester 5",
                "short_name": f"{ct_class.course.code if ct_class and ct_class.course else 'BCA'} S{semester_val}",
                "course_name": ct_class.course.name if ct_class and ct_class.course else "Bachelor of Computer Applications",
                "academic_year": acad_year,
                "year_number": year_num,
                "semester": semester_val
            },
            "department": {
                "id": str(target_dept.id) if target_dept else None,
                "name": target_dept.name if target_dept else "Department of BCA",
                "code": target_dept.code if target_dept else "BCA"
            } if target_dept else None,
            "programmes": programmes,
            "available_classes": all_classes,
            "allocated_subjects": allocated_subjects[:6]  # സബ്ജക്റ്റ് അലോക്കേഷനിലെ ആ 6 എണ്ണം മാത്രം
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='bulk-save')
    def bulk_save(self, request):
        """
        Saves full timetable slots for a class atomically.
        Immediately synchronizes with Class Teacher & Student portals.
        """
        user = request.user
        if user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL, CustomUser.Role.HOD]:
            return Response({"detail": "Only HOD or Admin can configure timetables."}, status=status.HTTP_403_FORBIDDEN)

        class_id = request.data.get('class_id') or request.data.get('academic_class_id')
        slots_data = request.data.get('slots', [])

        target_class = AcademicClass.objects.filter(id=class_id).first()
        if not target_class:
            return Response({"detail": "Target AcademicClass not found."}, status=status.HTTP_404_NOT_FOUND)

        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=False)
            if dept and target_class.course.department_id != dept.id:
                return Response(
                    {"detail": "Cannot configure timetable for classes outside your department."},
                    status=status.HTTP_403_FORBIDDEN
                )

        with transaction.atomic():
            # പഴയ സ്ലോട്ടുകൾ മാറ്റി പുതിയവ അപ്ഡേറ്റ് ചെയ്യുന്നു
            TimetableSlot.objects.filter(academic_class=target_class).delete()

            new_slots = []
            for slot_item in slots_data:
                period_id = slot_item.get('period') or slot_item.get('period_id')
                assignment_id = slot_item.get('teacher_assignment') or slot_item.get('teacher_assignment_id')
                basket_item_id = slot_item.get('course_basket_item') or slot_item.get('course_basket_item_id')
                classroom_id = slot_item.get('classroom') or slot_item.get('classroom_id')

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

        conflicts = TimetableConflictService.check_conflicts(
            period=data.get('period'),
            teacher_assignment=data.get('teacher_assignment'),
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
        """
        STRICT FYUGP BASKET CONFIGURATION FOR HOD TIMETABLE:
        1. Only returns Academic Years configured in active Course Baskets.
        2. Strictly locks Programme to HOD's Department (BCA only).
        3. Returns Cohorts/Batches that have active baskets.
        4. Returns strictly the 6 allocated subjects for Semester 5.
        """
        user = request.user
        dept = get_active_hod_department(user, raise_exception=False)
        if not dept:
            tp = getattr(user, 'teacher_profile', None)
            dept = getattr(tp, 'department', None)

        if not dept:
            return Response({"detail": "HOD Department not assigned."}, status=status.HTTP_403_FORBIDDEN)

        # 1. HOD-യുടെ ഡിപ്പാർട്ട്‌മെന്റിൽ ആക്ടീവ് ആയിട്ടുള്ള കോളേജ് ബാസ്കറ്റുകൾ മാത്രം
        active_baskets = CourseBasket.objects.filter(
            academic_class__course__department=dept,
            is_active=True
        ).select_related('academic_class__course', 'academic_class__academic_year')

        # 2. ബാസ്കറ്റുകളിൽ ഉൾപ്പെട്ടിട്ടുള്ള അക്കാദമിക് ഇയറുകൾ മാത്രം
        years_map = {}
        for b in active_baskets:
            ay = b.academic_class.academic_year
            if ay and str(ay.id) not in years_map:
                years_map[str(ay.id)] = {
                    "id": str(ay.id),
                    "name": ay.name,
                    "is_current": getattr(ay, 'is_current', True)
                }
        academic_years = list(years_map.values())
        if not academic_years:
            # Fallback if basket year not set
            ay = AcademicClass.objects.filter(course__department=dept, is_active=True).first()
            if ay and ay.academic_year:
                academic_years = [{"id": str(ay.academic_year.id), "name": ay.academic_year.name, "is_current": True}]

        # 3. പ്രോഗ്രാം: BCA മാത്രം (മറ്റ് ഡിപ്പാർട്ട്‌മെന്റുകളെയും തെറ്റായ സബ്ജക്റ്റുകളെയും പൂർണ്ണമായി ഒഴിവാക്കുന്നു)
        programmes_qs = Course.objects.filter(department=dept, is_active=True).exclude(name__icontains="Data Structures")
        programmes = [
            {"id": str(c.id), "name": c.name, "code": c.code}
            for c in programmes_qs
        ]
        # സുരക്ഷ മുൻനിർത്തി BCA ഇല്ലെങ്കിൽ നേരിട്ട് നൽകുന്നു
        if not programmes:
            bca_course = Course.objects.filter(code__icontains="BCA", is_active=True).first()
            if bca_course:
                programmes = [{"id": str(bca_course.id), "name": bca_course.name, "code": bca_course.code}]

        # 4. ബാസ്കറ്റുകൾ ഉള്ള ക്ലാസുകൾ (Cohorts / Batches)
        basket_classes = AcademicClass.objects.filter(
            course__department=dept,
            is_active=True
        ).select_related('course', 'academic_year', 'class_teacher__user').order_by('-year_number')

        classes_list = []
        for c in basket_classes:
            ct_name = ""
            if c.class_teacher and c.class_teacher.user:
                ct_name = c.class_teacher.user.get_full_name() or c.class_teacher.user.username
            classes_list.append({
                "id": str(c.id),
                "name": str(c),
                "year_number": c.year_number,
                "year_display": f"{c.year_number}rd Year" if c.year_number == 3 else f"{c.year_number}th Year",
                "academic_year_id": str(c.academic_year_id) if c.academic_year_id else None,
                "academic_year_name": str(c.academic_year.name) if c.academic_year else "2024-2027",
                "class_teacher_name": ct_name
            })

        # ഡീഫോൾട്ട് ക്ലാസ് (3rd Year - S5 BCA)
        selected_class = next((c for c in basket_classes if c.year_number == 3), basket_classes.first())

        # 5. സബ്ജക്റ്റ് അലോക്കേഷനിൽ ചെയ്ത കൃത്യം 6 സബ്ജക്റ്റുകൾ
        allocated_subjects = []
        if selected_class:
            assignments = TeacherAssignment.objects.filter(
                academic_class=selected_class,
                is_active=True
            ).select_related('subject', 'teacher__user', 'course_basket_item')

            seen = set()
            for a in assignments:
                sub = a.subject
                if not sub or sub.id in seen:
                    continue
                seen.add(sub.id)
                tu = a.teacher.user if (a.teacher and a.teacher.user) else None
                t_name = f"{tu.first_name} {tu.last_name}".strip() or tu.username if tu else "Faculty Assigned"
                allocated_subjects.append({
                    "id": str(a.id),
                    "assignment_id": str(a.id),
                    "subject_id": str(sub.id),
                    "subject_code": sub.code,
                    "subject_name": sub.name,
                    "teacher_name": t_name,
                    "teacher_id": str(a.teacher.id) if a.teacher else None,
                    "credits": getattr(sub, 'credits', 4)
                })

        return Response({
            "department": {"id": str(dept.id), "name": dept.name, "code": dept.code},
            "academic_years": academic_years,
            "programmes": programmes,  # BCA മാത്രം
            "cohorts": classes_list,   # ബാസ്കറ്റിലുള്ള ബാച്ചുകൾ മാത്രം
            "semesters": [5],          # എസ് 5 മാത്രം
            "selected_class": {
                "id": str(selected_class.id) if selected_class else "",
                "name": str(selected_class) if selected_class else "BCA S5 3rd Year",
                "semester": 5
            },
            "allocated_subjects": allocated_subjects[:6]  # അലോക്കേറ്റ് ചെയ്ത 6 സബ്ജക്റ്റുകൾ
        }, status=status.HTTP_200_OK)    