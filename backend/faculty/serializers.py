from rest_framework import serializers
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from accounts.serializers import find_users_by_phone, normalize_phone_digits
from academics.models import AcademicClass, Subject, CourseBasketItem, Department
from .models import TeacherProfile, TeacherAssignment, ClassTeacherAssignment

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
    academic_level = serializers.SerializerMethodField()

    department = serializers.SerializerMethodField()
    department_id = serializers.IntegerField(source='department.id', read_only=True)
    department_name = serializers.SerializerMethodField()
    department_code = serializers.SerializerMethodField()
    anchored_stream = serializers.SerializerMethodField()
    anchored_stream_label = serializers.SerializerMethodField()
    designation = serializers.CharField(required=False, allow_blank=True, default='')
    date_of_birth = serializers.DateField(required=False, allow_null=True)
    blood_group = serializers.CharField(required=False, allow_blank=True, default='')
    office_location = serializers.CharField(required=False, allow_blank=True, default='')
    certificates = serializers.CharField(required=False, allow_blank=True, default='')
    bio = serializers.CharField(required=False, allow_blank=True, default='')
    employee_id = serializers.CharField(required=False, allow_blank=True, allow_null=True)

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
            'email', 'phone_number', 'role', 'academic_level',
            'employee_id', 'department', 'department_id', 'department_name', 'department_code',
            'anchored_stream', 'anchored_stream_label',
            'designation', 'qualification', 'specialization', 'date_of_birth', 'blood_group',
            'office_location', 'certificates', 'bio', 'profile_picture', 'joining_date', 'is_active',
            'class_teacher_classes',
            'assigned_subjects_count', 'assigned_classes_count',
            'weekly_teaching_periods', 'total_workload', 'workload_status',
            'working_hours', 'leave_summary', 'timetable_schedule',
            'assigned_subjects', 'assigned_classes', 'documents',
            'created_at', 'updated_at'
        ]
        read_only_fields = [
            'id', 'user', 'user_id', 'username', 'name', 'role', 'academic_level',
            'department', 'department_id', 'joining_date', 'is_active',
            'created_at', 'updated_at',
        ]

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
        from accounts.principal_portal_helpers import resolve_department_academic_level
        dept = getattr(obj, 'department', None)
        if not dept:
            return None
        return {
            'id': dept.id,
            'name': dept.name,
            'code': getattr(dept, 'code', '') or '',
            'academic_level': resolve_department_academic_level(dept),
        }

    def get_academic_level(self, obj):
        from accounts.principal_portal_helpers import resolve_department_academic_level
        dept = getattr(obj, 'department', None)
        if dept:
            return resolve_department_academic_level(dept)
        return getattr(obj, 'academic_level', 'UG') or 'UG'

    def get_role(self, obj):
        user = getattr(obj, 'user', None)
        return getattr(user, 'role', 'TEACHER') if user else 'TEACHER'

    def get_department_name(self, obj):
        dept = getattr(obj, 'department', None)
        return dept.name if dept else ""

    def get_department_code(self, obj):
        dept = getattr(obj, 'department', None)
        return (getattr(dept, 'code', '') or '') if dept else ""

    def _classify_dept_cached(self, dept):
        if not dept:
            return {}
        if not hasattr(self, '_dept_lang_cache'):
            self._dept_lang_cache = {}
        if dept.id not in self._dept_lang_cache:
            from common.utils import classify_language_department
            self._dept_lang_cache[dept.id] = classify_language_department(dept) or {}
        return self._dept_lang_cache[dept.id]

    def get_anchored_stream(self, obj):
        dept = getattr(obj, 'department', None)
        if self._classify_dept_cached(dept).get('is_english_department'):
            return 'COMM_ENGLISH'
        return ''

    def get_anchored_stream_label(self, obj):
        dept = getattr(obj, 'department', None)
        if self._classify_dept_cached(dept).get('is_english_department'):
            return 'BA Communicative English'
        return ''

    def get_phone_number(self, obj):
        user = getattr(obj, 'user', None)
        if user:
            return getattr(user, 'phone_number', None) or getattr(user, 'phone', None) or ""
        return ""

    def to_representation(self, instance):
        data = super().to_representation(instance)
        user = getattr(instance, 'user', None)
        if not data.get('designation') and user and 'HOD' in str(getattr(user, 'role', '')).upper():
            data['designation'] = 'HOD'
        return data

    def get_class_teacher_classes(self, obj):
        if hasattr(obj, '_cached_primary_classes'):
            classes = obj._cached_primary_classes
        elif hasattr(obj, 'primary_classes'):
            classes = list(
                obj.primary_classes.filter(is_active=True).select_related('course', 'academic_year')
            )
        else:
            return []
        try:
            seen_ids = set()
            items = []
            for academic_class in classes:
                if academic_class.id in seen_ids:
                    continue
                seen_ids.add(academic_class.id)
                items.append({
                    'id': academic_class.id,
                    'name': str(academic_class),
                    'course_code': academic_class.course.code if getattr(academic_class, 'course', None) else '',
                    'year_number': academic_class.year_number,
                    'academic_year': academic_class.academic_year.name if getattr(academic_class, 'academic_year', None) else '',
                })
            return items
        except Exception:
            return []

    def _get_active_assignments(self, obj):
        if hasattr(obj, '_cached_active_assignments'):
            return obj._cached_active_assignments
        from django.db.models import Q
        raw_assignments = list(
            TeacherAssignment.objects.filter(
                teacher=obj,
                is_active=True,
            )
            .filter(
                Q(approval_status__in=['APPROVED', 'ACTIVE'])
                | Q(approval_status__isnull=True)
                | Q(approval_status='')
            )
            .select_related(
                'subject',
                'academic_class__course',
                'academic_class__academic_year',
                'course_basket_item__course_basket',
            )
            .order_by('id')
        )
        req = self.context.get('request') if hasattr(self, 'context') and self.context else None
        from faculty.views.leave_views import _extract_academic_context_params, assignment_matches_academic_context
        ay_id, yr_num, sem_num = _extract_academic_context_params(req)

        deduped = []
        seen_keys = set()
        for a in raw_assignments:
            if not assignment_matches_academic_context(
                a, academic_year_id=ay_id, year_number=yr_num, semester=sem_num
            ):
                continue
            key = (a.subject_id, a.academic_class_id)
            if key in seen_keys:
                continue
            seen_keys.add(key)
            deduped.append(a)
        obj._cached_active_assignments = deduped
        return deduped

    def _get_scheduled_slot_counts(self, obj):
        if hasattr(obj, '_cached_slot_counts'):
            return obj._cached_slot_counts
        from timetable.models import TimetableSlot
        from faculty.views.leave_views import _extract_academic_context_params, slot_matches_academic_context
        req = self.context.get('request') if hasattr(self, 'context') and self.context else None
        ay_id, yr_num, sem_num = _extract_academic_context_params(req)

        slots = (
            TimetableSlot.objects.filter(
                is_active=True,
                teacher_assignment__teacher=obj,
                teacher_assignment__is_active=True,
            )
            .exclude(teacher_assignment__approval_status='REJECTED')
            .select_related(
                'academic_class',
                'teacher_assignment__academic_class',
                'teacher_assignment__subject',
                'teacher_assignment__course_basket_item__course_basket',
                'course_basket_item__course_basket',
            )
        )
        seen_cells = set()
        by_assignment = {}
        by_class = {}
        for slot in slots:
            if not slot_matches_academic_context(
                slot, academic_year_id=ay_id, year_number=yr_num, semester=sem_num
            ):
                continue
            cell_key = (slot.period_id, slot.academic_class_id)
            if cell_key in seen_cells:
                continue
            seen_cells.add(cell_key)
            if slot.teacher_assignment_id:
                by_assignment[slot.teacher_assignment_id] = by_assignment.get(slot.teacher_assignment_id, 0) + 1
            if slot.academic_class_id:
                by_class[slot.academic_class_id] = by_class.get(slot.academic_class_id, 0) + 1
        result = {"by_assignment": by_assignment, "by_class": by_class}
        obj._cached_slot_counts = result
        return result

    def get_assigned_subjects_count(self, obj):
        return len(self._get_active_assignments(obj))

    def get_assigned_classes_count(self, obj):
        assignments = self._get_active_assignments(obj)
        return len(set(getattr(a, 'academic_class_id', None) for a in assignments if getattr(a, 'academic_class_id', None)))

    def get_weekly_teaching_periods(self, obj):
        wh = self.get_working_hours(obj)
        return wh.get('total_weekly_periods', 0)

    def get_total_workload(self, obj):
        wh = self.get_working_hours(obj)
        return wh.get('total_weekly_hours', 0.0)

    def get_working_hours(self, obj):
        if hasattr(obj, '_cached_working_hours'):
            return obj._cached_working_hours
        from faculty.views.leave_views import compute_teacher_working_hours, _extract_academic_context_params
        req = self.context.get('request') if hasattr(self, 'context') and self.context else None
        ay_id, yr_num, sem_num = _extract_academic_context_params(req)
        wh = compute_teacher_working_hours(
            obj, academic_year_id=ay_id, year_number=yr_num, semester=sem_num
        )
        obj._cached_working_hours = wh
        return wh

    def get_leave_summary(self, obj):
        from faculty.views.leave_views import compute_teacher_leave_summary
        return compute_teacher_leave_summary(obj)

    def get_timetable_schedule(self, obj):
        from faculty.views.leave_views import build_teacher_timetable_schedule, _extract_academic_context_params
        req = self.context.get('request') if hasattr(self, 'context') and self.context else None
        ay_id, yr_num, sem_num = _extract_academic_context_params(req)
        return build_teacher_timetable_schedule(
            obj, academic_year_id=ay_id, year_number=yr_num, semester=sem_num
        )

    def get_workload_status(self, obj):
        periods = self.get_weekly_teaching_periods(obj)
        if periods == 0:
            return "Unassigned"
        if 14 <= periods <= 22:
            return "Optimal"
        if periods > 22:
            return "Overload"
        return "Normal"

    def get_assigned_subjects(self, obj):
        assignments = self._get_active_assignments(obj)
        slot_counts = self._get_scheduled_slot_counts(obj)["by_assignment"]
        results = []
        for a in assignments:
            sub = getattr(a, 'subject', None)
            item = getattr(a, 'course_basket_item', None)
            credits_val = getattr(sub, 'credits', None) if sub else None
            results.append({
                "assignment_id": a.id,
                "code": getattr(sub, 'code', getattr(item, 'code', '')) or '',
                "name": getattr(sub, 'name', getattr(item, 'name', '')) or '',
                "credits": credits_val if credits_val is not None else 0,
                "periods": slot_counts.get(a.id, 0),
                "paper_type": getattr(item, 'paper_type', 'CORE') if item else 'CORE',
                "class_name": str(a.academic_class) if getattr(a, 'academic_class', None) else "",
            })
        return results

    def get_assigned_classes(self, obj):
        assignments = self._get_active_assignments(obj)
        slot_counts = self._get_scheduled_slot_counts(obj)["by_class"]
        class_map = {}
        for a in assignments:
            ac = getattr(a, 'academic_class', None)
            if ac and ac.id not in class_map:
                class_map[ac.id] = {
                    "class_id": ac.id,
                    "class_name": str(ac),
                    "periods": slot_counts.get(ac.id, 0),
                }
        return list(class_map.values())

    def get_documents(self, obj):
        return []

    def to_internal_value(self, data):
        """Normalize empty strings, null text fields, unchanged locked fields, and full_name input."""
        if hasattr(data, 'dict'):
            mutable = data.dict()
        elif isinstance(data, dict):
            mutable = dict(data)
        else:
            mutable = data

        if isinstance(mutable, dict):
            for field in ('date_of_birth', 'joining_date', 'employee_id'):
                if field in mutable and mutable[field] in ('', 'null', None):
                    mutable[field] = None

            for field in (
                'first_name', 'last_name', 'designation', 'qualification',
                'specialization', 'blood_group', 'office_location', 'certificates', 'bio',
            ):
                if field in mutable and mutable[field] is None:
                    mutable[field] = ''

            # Support full_name updates cleanly when explicit first_name/last_name are omitted
            nested_user = mutable.get('user') if isinstance(mutable.get('user'), dict) else None
            if 'full_name' in mutable and 'first_name' not in mutable and (not nested_user or 'first_name' not in nested_user):
                raw_full = str(mutable.get('full_name') or '').strip()
                if raw_full:
                    parts = raw_full.split(None, 1)
                    mutable['first_name'] = parts[0]
                    if 'last_name' not in mutable and (not nested_user or 'last_name' not in nested_user):
                        mutable['last_name'] = parts[1] if len(parts) > 1 else ''

            if self.instance is not None and 'email' in mutable:
                existing_email = (getattr(self.instance.user, 'email', '') or '').strip().lower()
                submitted_email = str(mutable.get('email') or '').strip().lower()
                if not submitted_email or submitted_email == existing_email:
                    mutable.pop('email', None)

        return super().to_internal_value(mutable)

    def validate_employee_id(self, value):
        clean = value.upper().strip() if value else None
        if clean:
            qs = TeacherProfile.objects.filter(employee_id__iexact=clean)
            if self.instance is not None:
                qs = qs.exclude(pk=self.instance.pk)
            if qs.exists():
                raise serializers.ValidationError("This Employee / Faculty ID is already assigned to another faculty member.")
        return clean

    def update(self, instance, validated_data):
        raw_user_data = (
            self.initial_data.get('user')
            if hasattr(self, 'initial_data') and isinstance(self.initial_data.get('user'), dict)
            else {}
        )
        validated_user_data = validated_data.pop('user', {})
        user_data = {}
        if isinstance(validated_user_data, dict):
            user_data.update(validated_user_data)
        if isinstance(raw_user_data, dict):
            user_data.update(raw_user_data)

        # Support top-level name / full_name / phone_number or nested user dict cleanly
        if hasattr(self, 'initial_data'):
            for top_key in ['first_name', 'last_name', 'full_name', 'phone_number', 'email', 'username']:
                if top_key in self.initial_data and top_key not in user_data:
                    user_data[top_key] = self.initial_data.get(top_key)

        user = getattr(instance, 'user', None)
        if user and isinstance(user_data, dict):
            new_email = user_data.get('email')
            if new_email is not None:
                clean_email = str(new_email).strip()
                if clean_email and clean_email.lower() != (user.email or '').strip().lower():
                    raise serializers.ValidationError({"email": "Email address is locked and cannot be changed."})

            new_username = user_data.get('username')
            if new_username is not None:
                clean_username = str(new_username).strip()
                if clean_username and clean_username.lower() != (user.username or '').strip().lower():
                    raise serializers.ValidationError({"username": "Username is locked and cannot be changed."})

            if 'phone_number' in user_data:
                clean_phone = str(user_data.get('phone_number') or '').strip()
                existing_phone = str(getattr(user, 'phone_number', '') or '').strip()
                existing_digits = normalize_phone_digits(existing_phone)
                new_digits = normalize_phone_digits(clean_phone)
                phone_changed = (
                    clean_phone.lower() != existing_phone.lower()
                    and not (existing_digits and new_digits and existing_digits == new_digits)
                )
                if clean_phone:
                    if len(new_digits) < 7:
                        raise serializers.ValidationError({"phone_number": "Enter a valid phone number."})
                    if phone_changed:
                        collisions = [
                            u for u in find_users_by_phone(clean_phone)
                            if u.pk != user.pk and getattr(u, 'is_active', True)
                        ]
                        if collisions:
                            raise serializers.ValidationError({"phone_number": "A user with this phone number already exists."})
                user.phone_number = clean_phone

            # Preserve exact casing on name edits; split full_name only when first_name is absent
            if 'full_name' in user_data and 'first_name' not in user_data:
                raw_full = str(user_data.get('full_name') or '').strip()
                if raw_full:
                    parts = raw_full.split(None, 1)
                    user.first_name = parts[0]
                    if 'last_name' not in user_data:
                        user.last_name = parts[1] if len(parts) > 1 else ''

            for field in ['first_name', 'last_name']:
                if field in user_data:
                    val = user_data[field]
                    setattr(user, field, str(val).strip() if val is not None else '')
            user.save()

        for attr, val in validated_data.items():
            setattr(instance, attr, val)
        instance.save()
        return instance


class TeacherProfileListSerializer(TeacherProfileSerializer):
    """
    Lightweight directory & workload list serializer that omits heavy per-row
    timetable slot arrays, monthly leave breakdowns, and document lists while
    reusing bulk-prefetched assignment and weekly period metrics.
    """
    class Meta(TeacherProfileSerializer.Meta):
        fields = [
            'id', 'user', 'user_id', 'username', 'first_name', 'last_name', 'full_name', 'name',
            'email', 'phone_number', 'role', 'academic_level',
            'employee_id', 'department', 'department_id', 'department_name', 'department_code',
            'anchored_stream', 'anchored_stream_label',
            'designation', 'qualification', 'specialization', 'date_of_birth', 'blood_group',
            'office_location', 'certificates', 'bio', 'profile_picture', 'joining_date', 'is_active',
            'class_teacher_classes',
            'assigned_subjects_count', 'assigned_classes_count',
            'weekly_teaching_periods', 'total_workload', 'workload_status',
            'assigned_subjects', 'assigned_classes',
            'created_at', 'updated_at',
        ]


class TeacherProfileCompactSerializer(TeacherProfileSerializer):
    """
    Ultra-lightweight serializer for faculty directory tables that need only
    identity, department, qualification, and status fields.
    """
    class Meta(TeacherProfileSerializer.Meta):
        fields = [
            'id', 'user', 'user_id', 'username', 'first_name', 'last_name', 'full_name', 'name',
            'email', 'phone_number', 'role', 'academic_level',
            'employee_id', 'department', 'department_id', 'department_name', 'department_code',
            'anchored_stream', 'anchored_stream_label',
            'designation', 'qualification', 'specialization', 'joining_date', 'is_active',
            'created_at', 'updated_at',
        ]


class HodDirectAddFacultySerializer(serializers.Serializer):
    """Validates direct faculty creation by an active HOD without a verification code."""
    name = serializers.CharField(required=False, allow_blank=True)
    first_name = serializers.CharField(required=False, allow_blank=True)
    last_name = serializers.CharField(required=False, allow_blank=True)
    email = serializers.EmailField()
    phone_number = serializers.CharField(required=False, allow_blank=True)
    phone = serializers.CharField(required=False, allow_blank=True)
    password = serializers.CharField(write_only=True, min_length=8)
    confirm_password = serializers.CharField(write_only=True, min_length=8)
    employee_id = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    designation = serializers.CharField(required=False, allow_blank=True, default='')
    qualification = serializers.CharField(required=False, allow_blank=True, default='')
    specialization = serializers.CharField(required=False, allow_blank=True, default='')

    def validate(self, attrs):
        raw_name = (attrs.get('name') or '').strip()
        first_name = (attrs.get('first_name') or '').strip()
        last_name = (attrs.get('last_name') or '').strip()

        if not first_name and raw_name:
            parts = raw_name.split()
            first_name = parts[0]
            last_name = ' '.join(parts[1:]) if len(parts) > 1 else last_name

        if not first_name:
            raise serializers.ValidationError({"name": "Faculty full name is required."})

        email = (attrs.get('email') or '').strip().lower()
        if not email:
            raise serializers.ValidationError({"email": "Email address is required."})
        if User.objects.filter(email__iexact=email).exists():
            raise serializers.ValidationError({"email": "A user with this email address already exists."})
        if User.objects.filter(username__iexact=email).exists():
            raise serializers.ValidationError({"email": "An account with this email/username already exists."})

        phone_raw = (attrs.get('phone_number') or attrs.get('phone') or '').strip()
        phone_digits = normalize_phone_digits(phone_raw)
        if not phone_raw or len(phone_digits) < 7:
            raise serializers.ValidationError({"phone_number": "A valid phone number (at least 7 digits) is required."})
        if find_users_by_phone(phone_raw):
            raise serializers.ValidationError({"phone_number": "A user with this phone number already exists."})

        pwd = attrs.get('password') or ''
        confirm = attrs.get('confirm_password') or ''
        if pwd != confirm:
            raise serializers.ValidationError({"confirm_password": "Passwords do not match."})

        try:
            validate_password(pwd)
        except DjangoValidationError as e:
            raise serializers.ValidationError({"password": list(e.messages)})

        emp_id = (attrs.get('employee_id') or '').strip().upper() or None
        if emp_id and TeacherProfile.objects.filter(employee_id__iexact=emp_id).exists():
            raise serializers.ValidationError({"employee_id": "This Employee / Faculty ID is already in use."})

        attrs['resolved_first_name'] = first_name
        attrs['resolved_last_name'] = last_name
        attrs['resolved_email'] = email
        attrs['resolved_phone'] = phone_raw
        attrs['resolved_employee_id'] = emp_id
        return attrs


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

        return attrs
class FacultyMemberSerializer(serializers.ModelSerializer):
    full_name = serializers.SerializerMethodField()
    designation = serializers.SerializerMethodField()
    department_id = serializers.SerializerMethodField()
    department_name = serializers.SerializerMethodField()
    department_code = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            'id', 'username', 'first_name', 'last_name', 'full_name',
            'email', 'designation', 'department_id', 'department_name', 'department_code',
        ]

    def get_full_name(self, obj):
        name = f"{obj.first_name or ''} {obj.last_name or ''}".strip()
        return name or obj.username

    def get_designation(self, obj):
        profile = getattr(obj, 'teacher_profile', None) or getattr(obj, 'teacherprofile', None)
        if profile and getattr(profile, 'designation', None):
            return profile.designation
        return getattr(obj, 'designation', 'Assistant Professor')

    def get_department_id(self, obj):
        profile = getattr(obj, 'teacher_profile', None) or getattr(obj, 'teacherprofile', None)
        return profile.department_id if profile and profile.department_id else None

    def get_department_name(self, obj):
        profile = getattr(obj, 'teacher_profile', None) or getattr(obj, 'teacherprofile', None)
        return profile.department.name if profile and profile.department else ''

    def get_department_code(self, obj):
        profile = getattr(obj, 'teacher_profile', None) or getattr(obj, 'teacherprofile', None)
        return profile.department.code if profile and profile.department else ''


class ClassTeacherAssignmentSerializer(serializers.ModelSerializer):
    faculty_name = serializers.SerializerMethodField()
    designation = serializers.SerializerMethodField()
    class_name = serializers.SerializerMethodField()
    assigned_date = serializers.SerializerMethodField()
    students_count = serializers.SerializerMethodField()
    course_id = serializers.IntegerField(source='academic_class.course_id', read_only=True)
    course_code = serializers.CharField(source='academic_class.course.code', read_only=True)
    academic_year_id = serializers.IntegerField(source='academic_class.academic_year_id', read_only=True)
    academic_year_name = serializers.CharField(source='academic_class.academic_year.name', read_only=True)
    is_archived = serializers.BooleanField(source='academic_class.academic_year.is_archived', read_only=True)
    year_number = serializers.IntegerField(source='academic_class.year_number', read_only=True)
    active_semester = serializers.IntegerField(source='academic_class.active_semester', read_only=True)
    active_semesters = serializers.JSONField(source='academic_class.active_semesters', read_only=True)
    enabled_semesters = serializers.SerializerMethodField()
    is_active_semester = serializers.SerializerMethodField()
    effective_semester = serializers.SerializerMethodField()
    current_semester = serializers.SerializerMethodField()
    academic_level = serializers.SerializerMethodField()
    department_id = serializers.SerializerMethodField()
    department_name = serializers.SerializerMethodField()
    department_code = serializers.SerializerMethodField()

    class Meta:
        model = ClassTeacherAssignment
        fields = [
            'id',
            'academic_class',
            'faculty',
            'faculty_name',
            'designation',
            'class_name',
            'assigned_date',
            'students_count',
            'academic_level',
            'department_id',
            'department_name',
            'department_code',
            'course_id',
            'course_code',
            'academic_year_id',
            'academic_year_name',
            'is_archived',
            'year_number',
            'active_semester',
            'active_semesters',
            'enabled_semesters',
            'is_active_semester',
            'effective_semester',
            'current_semester',
        ]

    def get_academic_level(self, obj):
        from accounts.principal_portal_helpers import resolve_department_academic_level
        ac = getattr(obj, 'academic_class', None)
        if ac:
            if getattr(ac, 'academic_level', None) == 'PG':
                return 'PG'
            dept = ac.course.department if getattr(ac, 'course', None) else None
            if dept:
                return resolve_department_academic_level(dept)
            return getattr(ac, 'academic_level', 'UG') or 'UG'
        return 'UG'

    def get_department_id(self, obj):
        ac = getattr(obj, 'academic_class', None)
        return ac.course.department_id if (ac and getattr(ac, 'course', None)) else None

    def get_department_name(self, obj):
        ac = getattr(obj, 'academic_class', None)
        dept = ac.course.department if (ac and getattr(ac, 'course', None)) else None
        return dept.name if dept else ''

    def get_department_code(self, obj):
        ac = getattr(obj, 'academic_class', None)
        dept = ac.course.department if (ac and getattr(ac, 'course', None)) else None
        return (getattr(dept, 'code', '') or '') if dept else ''

    def get_enabled_semesters(self, obj):
        ac = getattr(obj, 'academic_class', None)
        if not ac or not getattr(ac, 'is_active', True):
            return []
        if getattr(ac, 'academic_year', None) and getattr(ac.academic_year, 'is_archived', False):
            return []
        from common.utils import get_admin_enabled_semesters_for_class
        return get_admin_enabled_semesters_for_class(ac, role_key='CLASS_TEACHER')

    def get_is_active_semester(self, obj):
        return len(self.get_enabled_semesters(obj)) > 0

    def get_effective_semester(self, obj):
        ac = getattr(obj, 'academic_class', None)
        enabled = self.get_enabled_semesters(obj)
        if not enabled:
            return None
        if ac and ac.active_semester in enabled:
            return int(ac.active_semester)
        return int(enabled[-1])

    def get_current_semester(self, obj):
        return self.get_effective_semester(obj)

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
        direct_count = StudentAcademicEnrollment.objects.filter(
            academic_class=ac,
            status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
        ).count()
        if direct_count > 0:
            return direct_count
        return StudentAcademicEnrollment.objects.filter(
            academic_class__course_id=ac.course_id,
            academic_class__academic_year_id=ac.academic_year_id,
            status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
        ).values('student_id').distinct().count()
