from rest_framework import serializers
from academics.models import AcademicClass, Subject, CourseBasketItem, Department
from .models import TeacherProfile, TeacherAssignment, ClassTeacherAssignment
from django.contrib.auth import get_user_model

User = get_user_model()


class TeacherProfileSerializer(serializers.ModelSerializer):
    user_id = serializers.CharField(source='user.id', read_only=True)
    username = serializers.CharField(source='user.username', read_only=True)
    first_name = serializers.CharField(source='user.first_name', required=False, allow_blank=True, default='')
    last_name = serializers.CharField(source='user.last_name', required=False, allow_blank=True, default='')
    full_name = serializers.SerializerMethodField()
    name = serializers.SerializerMethodField()
    email = serializers.EmailField(source='user.email', required=False, allow_blank=True, default='')
    phone_number = serializers.SerializerMethodField()
    role = serializers.SerializerMethodField()
    user = serializers.SerializerMethodField()
    
    department = serializers.SerializerMethodField()
    department_id = serializers.IntegerField(source='department.id', read_only=True)
    department_name = serializers.SerializerMethodField()
    department_code = serializers.SerializerMethodField()
    designation = serializers.SerializerMethodField()

    class_teacher_classes = serializers.SerializerMethodField()

    # Workload Metrics
    assigned_subjects_count = serializers.SerializerMethodField()
    assigned_classes_count = serializers.SerializerMethodField()
    weekly_teaching_periods = serializers.SerializerMethodField()
    total_workload = serializers.SerializerMethodField()
    workload_status = serializers.SerializerMethodField()

    # Detailed breakdown & live academic/leave metrics
    assigned_subjects = serializers.SerializerMethodField()
    assigned_classes = serializers.SerializerMethodField()
    working_hours = serializers.SerializerMethodField()
    leave_summary = serializers.SerializerMethodField()
    timetable_schedule = serializers.SerializerMethodField()
    documents = serializers.SerializerMethodField()

    class Meta:
        model = TeacherProfile
        fields = [
            'id', 'user', 'user_id', 'username', 'first_name', 'last_name', 'full_name', 'name',
            'email', 'phone_number', 'role',
            'employee_id', 'department', 'department_id', 'department_name', 'department_code',
            'designation', 'qualification', 'specialization', 'joining_date', 'is_active',
            'class_teacher_classes',
            'assigned_subjects_count', 'assigned_classes_count',
            'weekly_teaching_periods', 'total_workload', 'workload_status',
            'working_hours', 'leave_summary', 'timetable_schedule',
            'assigned_subjects', 'assigned_classes', 'documents',
            'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'user', 'user_id', 'username', 'name', 'role', 'department', 'department_id', 'created_at', 'updated_at']

    def get_full_name(self, obj):
        user = getattr(obj, 'user', None)
        if user:
            name = f"{user.first_name or ''} {user.last_name or ''}".strip()
            return name or user.username
        return f"Faculty #{obj.id}"

    def get_name(self, obj):
        return self.get_full_name(obj)

    def get_user(self, obj):
        u = getattr(obj, 'user', None)
        if not u:
            return None
        return {
            'id': str(u.id),
            'username': u.username,
            'first_name': getattr(u, 'first_name', ''),
            'last_name': getattr(u, 'last_name', ''),
            'email': getattr(u, 'email', ''),
            'role': getattr(u, 'role', 'TEACHER'),
        }

    def get_department(self, obj):
        dept = getattr(obj, 'department', None)
        if not dept:
            return None
        return {
            'id': dept.id,
            'name': dept.name,
            'code': getattr(dept, 'code', '') or ''
        }

    def get_role(self, obj):
        user = getattr(obj, 'user', None)
        return getattr(user, 'role', 'TEACHER') if user else 'TEACHER'

    def get_department_name(self, obj):
        dept = getattr(obj, 'department', None)
        return dept.name if dept else ""

    def get_department_code(self, obj):
        dept = getattr(obj, 'department', None)
        return (getattr(dept, 'code', '') or '') if dept else ""

    def get_phone_number(self, obj):
        user = getattr(obj, 'user', None)
        if user:
            return getattr(user, 'phone_number', None) or getattr(user, 'phone', None) or ""
        return ""

    def get_designation(self, obj):
        user = getattr(obj, 'user', None)
        role_str = str(getattr(user, 'role', '')).upper() if user else ''
        if 'HOD' in role_str:
            return "HOD"
        if hasattr(obj, 'designation') and getattr(obj, 'designation'):
            return getattr(obj, 'designation')
        if hasattr(obj, 'specialization') and getattr(obj, 'specialization'):
            return "Assistant Professor"
        return "Assistant Professor"

    def get_class_teacher_classes(self, obj):
        if not hasattr(obj, 'primary_classes'):
            return []
        try:
            return [
                {
                    'id': academic_class.id,
                    'name': str(academic_class),
                    'course_code': academic_class.course.code if getattr(academic_class, 'course', None) else '',
                    'year_number': academic_class.year_number,
                    'academic_year': academic_class.academic_year.name if getattr(academic_class, 'academic_year', None) else '',
                }
                for academic_class in obj.primary_classes.select_related(
                    'course', 'academic_year'
                ).all()
            ]
        except Exception:
            return []

    def _get_active_assignments(self, obj):
        try:
            return list(TeacherAssignment.objects.filter(
                teacher=obj,
                is_active=True
            ).select_related('subject', 'academic_class__course', 'course_basket_item'))
        except Exception:
            try:
                user_obj = getattr(obj, 'user', None)
                if user_obj:
                    return list(TeacherAssignment.objects.filter(
                        teacher=user_obj,
                        is_active=True
                    ).select_related('subject', 'academic_class__course', 'course_basket_item'))
            except Exception:
                pass
            return []

    def get_assigned_subjects_count(self, obj):
        return len(self._get_active_assignments(obj))

    def get_assigned_classes_count(self, obj):
        assignments = self._get_active_assignments(obj)
        return len(set(getattr(a, 'academic_class_id', None) for a in assignments if getattr(a, 'academic_class_id', None)))

    def get_weekly_teaching_periods(self, obj):
        wh = self.get_working_hours(obj)
        if wh.get('total_weekly_periods', 0) > 0:
            return wh['total_weekly_periods']
        assignments = self._get_active_assignments(obj)
        return sum((getattr(a.subject, 'credits', 4) or 4) for a in assignments if getattr(a, 'subject', None))

    def get_total_workload(self, obj):
        wh = self.get_working_hours(obj)
        if wh.get('total_weekly_hours', 0) > 0:
            return wh['total_weekly_hours']
        periods = self.get_weekly_teaching_periods(obj)
        return round(periods * 1.25, 1) if periods > 0 else 0.0

    def get_working_hours(self, obj):
        if hasattr(obj, '_cached_working_hours'):
            return obj._cached_working_hours
        from faculty.views.leave_views import compute_teacher_working_hours
        wh = compute_teacher_working_hours(obj)
        obj._cached_working_hours = wh
        return wh

    def get_leave_summary(self, obj):
        from faculty.views.leave_views import compute_teacher_leave_summary
        return compute_teacher_leave_summary(obj)

    def get_timetable_schedule(self, obj):
        from django.db.models import Q
        from timetable.models import TimetableSlot
        from timetable.serializers import TimetableSlotReadSerializer
        slots_qs = (
            TimetableSlot.objects.filter(is_active=True)
            .filter(
                Q(teacher_assignment__teacher=obj, teacher_assignment__is_active=True) |
                Q(substitute_teacher=obj)
            )
            .select_related(
                'period',
                'period__academic_year',
                'classroom',
                'academic_class__course',
                'academic_class__academic_year',
                'teacher_assignment__teacher__user',
                'teacher_assignment__teacher__department',
                'teacher_assignment__subject',
                'teacher_assignment__course_basket_item__course_basket',
                'course_basket_item__course_basket',
                'substitute_teacher__user',
            )
            .distinct()
            .order_by('period__day_of_week', 'period__period_number')
        )
        return TimetableSlotReadSerializer(slots_qs, many=True).data

    def get_workload_status(self, obj):
        periods = self.get_weekly_teaching_periods(obj)
        if periods == 0:
            return "Underload"
        if 14 <= periods <= 22:
            return "Optimal"
        if periods > 22:
            return "Overload"
        return "Normal"

    def get_assigned_subjects(self, obj):
        assignments = self._get_active_assignments(obj)
        results = []
        for a in assignments:
            sub = getattr(a, 'subject', None)
            item = getattr(a, 'course_basket_item', None)
            credits_val = getattr(sub, 'credits', 4) if sub else 4
            results.append({
                "assignment_id": a.id,
                "code": getattr(sub, 'code', getattr(item, 'code', '—')),
                "name": getattr(sub, 'name', getattr(item, 'name', '—')),
                "credits": credits_val,
                "periods": credits_val * 2,
                "paper_type": getattr(item, 'paper_type', 'Core') if item else 'Core',
                "class_name": str(a.academic_class) if getattr(a, 'academic_class', None) else "—",
            })
        return results

    def get_assigned_classes(self, obj):
        assignments = self._get_active_assignments(obj)
        class_map = {}
        for a in assignments:
            ac = getattr(a, 'academic_class', None)
            if ac:
                cname = str(ac)
                sub = getattr(a, 'subject', None)
                periods = getattr(sub, 'credits', 4) if sub else 4
                class_map[cname] = class_map.get(cname, 0) + periods
        return [{"class_name": cname, "periods": p} for cname, p in class_map.items()]

    def get_documents(self, obj):
        return []

    def validate_employee_id(self, value):
        return value.upper().strip() if value else None

    def update(self, instance, validated_data):
        user_data = self.initial_data.get('user') if hasattr(self, 'initial_data') and isinstance(self.initial_data.get('user'), dict) else validated_data.pop('user', {})
        user = getattr(instance, 'user', None)
        if user and isinstance(user_data, dict):
            for field in ['first_name', 'last_name', 'email']:
                if field in user_data:
                    setattr(user, field, user_data[field])
            user.save()

        for attr, val in validated_data.items():
            setattr(instance, attr, val)
        instance.save()
        return instance


class TeacherAssignmentSerializer(serializers.ModelSerializer):
    teacher_name = serializers.SerializerMethodField()
    teacher_employee_id = serializers.CharField(source='teacher.employee_id', read_only=True)
    academic_class_name = serializers.CharField(source='academic_class.__str__', read_only=True)
    subject_code = serializers.CharField(source='subject.code', read_only=True)
    subject_name = serializers.CharField(source='subject.name', read_only=True)
    paper_type = serializers.CharField(source='course_basket_item.paper_type', read_only=True)
    basket_item_name = serializers.CharField(source='course_basket_item.subject.name', read_only=True)

    class Meta:
        model = TeacherAssignment
        fields = [
            'id', 'teacher', 'teacher_name', 'teacher_employee_id',
            'academic_class', 'academic_class_name',
            'subject', 'subject_code', 'subject_name',
            'course_basket_item', 'paper_type', 'basket_item_name',
            'approval_status', 'is_cross_department', 'teacher_department', 'class_department',
            'is_active', 'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']

    is_cross_department = serializers.SerializerMethodField()
    teacher_department = serializers.CharField(source='teacher.department.name', read_only=True)
    class_department = serializers.CharField(source='academic_class.course.department.name', read_only=True)

    def get_is_cross_department(self, obj):
        try:
            return obj.teacher.department_id != obj.academic_class.course.department_id
        except Exception:
            return False

    def get_teacher_name(self, obj):
        return obj.teacher.user.get_full_name() or obj.teacher.user.username

    def validate(self, attrs):
        request = self.context.get('request')
        user = getattr(request, 'user', None)

        teacher = attrs.get('teacher') or (self.instance.teacher if self.instance else None)
        subject = attrs.get('subject') or (self.instance.subject if self.instance else None)
        academic_class = attrs.get('academic_class') or (self.instance.academic_class if self.instance else None)
        course_basket_item = attrs.get(
            'course_basket_item',
            self.instance.course_basket_item if self.instance else None
        )

        if subject and academic_class:
            if course_basket_item:
                if course_basket_item.subject_id != subject.id:
                    raise serializers.ValidationError({
                        "course_basket_item": "Basket item subject must match the assigned subject."
                    })
                if course_basket_item.course_basket.academic_class_id != academic_class.id:
                    raise serializers.ValidationError({
                        "course_basket_item": "Basket item cohort must match the assigned academic class."
                    })
                if not course_basket_item.is_active or not course_basket_item.course_basket.is_active:
                    raise serializers.ValidationError({
                        "course_basket_item": "Only active basket items can be assigned."
                    })
            elif subject.course != academic_class.course:
                raise serializers.ValidationError({
                    "subject": f"Subject '{subject.code}' does not belong to course '{academic_class.course.code}'."
                })

        # --- Language Department Central Faculty Allocation Rules ---
        if subject:
            paper_type = (getattr(course_basket_item, 'paper_type', '') or '').upper().strip()
            subj_dept_code = ''
            if subject.course and subject.course.department:
                subj_dept_code = (subject.course.department.code or '').upper().strip()

            is_language_subject = (
                subj_dept_code in ['LANG', 'LANGUAGE', 'ENG', 'ENGLISH'] or
                paper_type in ['AEC', 'LANGUAGE'] or
                any(lang in subject.name.upper() for lang in ['ENGLISH', 'MALAYALAM', 'HINDI', 'ARABIC'])
            )

            if is_language_subject and user and user.is_authenticated:
                user_role = getattr(user, 'role', '')
                is_admin = user.is_superuser or user_role in ['PRINCIPAL', 'ADMIN']
                
                # Check requesting HOD's department
                user_dept_code = ''
                if hasattr(user, 'department') and user.department:
                    user_dept_code = (user.department.code or '').upper().strip()
                elif hasattr(user, 'teacher_profile') and user.teacher_profile.department:
                    user_dept_code = (user.teacher_profile.department.code or '').upper().strip()

                if not is_admin and user_dept_code not in ['LANG', 'LANGUAGE', 'ENG', 'ENGLISH']:
                    raise serializers.ValidationError({
                        "subject": "Central Language Policy: Faculty allocation for General English and Second Languages (Malayalam, Hindi, Arabic) must be performed exclusively by the Department of Languages HOD."
                    })

                # Ensure assigned teacher also belongs to Language faculty
                if teacher and teacher.department:
                    teacher_dept_code = (teacher.department.code or '').upper().strip()
                    if teacher_dept_code not in ['LANG', 'LANGUAGE', 'ENG', 'ENGLISH']:
                        raise serializers.ValidationError({
                            "teacher": "Language subjects must be assigned to faculty members from the Department of Languages."
                        })

        return attrs
class FacultyMemberSerializer(serializers.ModelSerializer):
    full_name = serializers.SerializerMethodField()
    designation = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ['id', 'username', 'first_name', 'last_name', 'full_name', 'email', 'designation']

    def get_full_name(self, obj):
        name = f"{obj.first_name or ''} {obj.last_name or ''}".strip()
        return name or obj.username

    def get_designation(self, obj):
      
        profile = getattr(obj, 'teacher_profile', None) or getattr(obj, 'teacherprofile', None)
        if profile and getattr(profile, 'designation', None):
            return profile.designation
        return getattr(obj, 'designation', 'Assistant Professor')


class ClassTeacherAssignmentSerializer(serializers.ModelSerializer):
    faculty_name = serializers.SerializerMethodField()
    designation = serializers.SerializerMethodField()
    class_name = serializers.SerializerMethodField()
    assigned_date = serializers.SerializerMethodField()
    students_count = serializers.SerializerMethodField()

    class Meta:
        model = ClassTeacherAssignment
        fields = ['id', 'academic_class', 'faculty', 'faculty_name', 'designation', 'class_name', 'assigned_date', 'students_count']

    def get_faculty_name(self, obj):
        fac = getattr(obj, 'faculty', None)
        if fac:
          
            user = getattr(fac, 'user', fac)
            name = f"{getattr(user, 'first_name', '')} {getattr(user, 'last_name', '')}".strip()
            return name or getattr(user, 'username', 'Faculty')
        return 'N/A'

    def get_designation(self, obj):
        fac = getattr(obj, 'faculty', None)
        if fac:
            profile = getattr(fac, 'teacher_profile', None) or getattr(fac, 'teacherprofile', None)
            if profile and getattr(profile, 'designation', None):
                return profile.designation
            return getattr(fac, 'designation', 'Assistant Professor')
        return 'Assistant Professor'

    def get_class_name(self, obj):
        ac = getattr(obj, 'academic_class', None)
        return str(ac) if ac else 'N/A'

    def get_assigned_date(self, obj):
        date_val = getattr(obj, 'created_at', None) or getattr(obj, 'assigned_at', None)
        return date_val.strftime('%d %b %Y') if date_val else 'Active'

    def get_students_count(self, obj):
        ac = getattr(obj, 'academic_class', None)
        if not ac:
            return 0
        from students.models import StudentAcademicEnrollment
        return StudentAcademicEnrollment.objects.filter(
            academic_class=ac,
            status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
        ).count()
