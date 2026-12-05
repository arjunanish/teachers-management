import os
import re
from django.db import models
from django.utils import timezone
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer
from rest_framework.exceptions import AuthenticationFailed

from .models import CustomUser


def normalize_phone_digits(value):
    """Strip non-digit characters from a phone number string."""
    return re.sub(r'\D', '', str(value or ''))


def find_users_by_phone(raw_phone):
    """Return users whose stored phone_number matches the submitted phone input."""
    clean = str(raw_phone or '').strip()
    if not clean:
        return []
    digits = normalize_phone_digits(clean)
    if not re.fullmatch(r'[\d\s+\-().]{7,20}', clean) or len(digits) < 7:
        return []

    candidates = CustomUser.objects.exclude(phone_number__isnull=True).exclude(phone_number='')
    exact_matches = list(candidates.filter(phone_number__iexact=clean))
    if exact_matches:
        return exact_matches

    matched = []
    for candidate in candidates.only('id', 'username', 'phone_number', 'role', 'account_status', 'is_active'):
        cand_digits = normalize_phone_digits(candidate.phone_number)
        if not cand_digits:
            continue
        if cand_digits == digits or (len(digits) >= 10 and len(cand_digits) >= 10 and cand_digits[-10:] == digits[-10:]):
            matched.append(candidate)
    return matched


class CustomTokenObtainPairSerializer(TokenObtainPairSerializer):
    """
    Enforces that only ACTIVE accounts can authenticate and receive JWT tokens.
    Attaches full user details, role, and department context to the login response.
    """
    @classmethod
    def get_token(cls, user):
        token = super().get_token(user)
        token['username'] = user.username
        token['role'] = user.role
        token['account_status'] = user.account_status
        return token

    def validate(self, attrs):
        # Step 1: Resolve case-insensitive username, email, or phone number to canonical username
        raw_login = attrs.get(self.username_field, '')
        matched_user = None
        if isinstance(raw_login, str):
            clean_login = raw_login.strip()
            matched_user = CustomUser.objects.filter(
                models.Q(username__iexact=clean_login) | models.Q(email__iexact=clean_login)
            ).first()

            if not matched_user:
                phone_matches = find_users_by_phone(clean_login)
                if len(phone_matches) > 1:
                    raise AuthenticationFailed({
                        "detail": "Multiple accounts share this phone number. Please sign in with your email address or username.",
                        "code": "ambiguous_phone"
                    })
                if len(phone_matches) == 1:
                    matched_user = phone_matches[0]

            if matched_user:
                attrs[self.username_field] = matched_user.username
            else:
                # No account found with this identifier — give a clear error immediately
                raise AuthenticationFailed({
                    "detail": "No account found with that username, email address, or phone number.",
                    "code": "user_not_found"
                })

        # Step 2: Check account status BEFORE attempting password verification
        # (gives specific blocked-account messages instead of generic "wrong credentials")
        if matched_user:
            if matched_user.account_status == CustomUser.AccountStatus.PENDING:
                raise AuthenticationFailed({
                    "detail": (
                        "Your account is awaiting Class Teacher approval. "
                        "You will be notified once it is approved."
                    ),
                    "code": "account_pending"
                })
            elif matched_user.account_status == CustomUser.AccountStatus.REJECTED:
                reason = f": {matched_user.rejection_reason}" if matched_user.rejection_reason else "."
                raise AuthenticationFailed({
                    "detail": f"Your account registration was declined{reason}",
                    "code": "account_rejected"
                })
            elif matched_user.account_status == CustomUser.AccountStatus.SUSPENDED:
                raise AuthenticationFailed({
                    "detail": "Your account has been suspended. Please contact the administration.",
                    "code": "account_suspended"
                })
            elif not matched_user.is_active:
                raise AuthenticationFailed({
                    "detail": "Your account is disabled. Please contact the administration.",
                    "code": "account_disabled"
                })

        # Step 3: Attempt password verification via SimpleJWT
        try:
            data = super().validate(attrs)
        except Exception:
            raise AuthenticationFailed({
                "detail": "Incorrect password. Please try again.",
                "code": "wrong_password"
            })

        # Step 4: Final guard — ensure account is still ACTIVE after token is issued
        if self.user.account_status == CustomUser.AccountStatus.PENDING:
            raise AuthenticationFailed({
                "detail": "Your account is awaiting approval. Please contact your class teacher.",
                "code": "account_pending"
            })
        elif self.user.account_status == CustomUser.AccountStatus.REJECTED:
            reason = f": {self.user.rejection_reason}" if self.user.rejection_reason else "."
            raise AuthenticationFailed({
                "detail": f"Your account registration was declined{reason}",
                "code": "account_rejected"
            })
        elif self.user.account_status == CustomUser.AccountStatus.SUSPENDED:
            raise AuthenticationFailed({
                "detail": "Your account has been suspended. Please contact administration.",
                "code": "account_suspended"
            })
        elif self.user.account_status != CustomUser.AccountStatus.ACTIVE:
            raise AuthenticationFailed({
                "detail": "Account is inactive or unverified. Contact administration.",
                "code": "account_inactive"
            })

        # Dynamically resolve department for HOD / Teacher / Student
        dept_name = None
        dept_code = None

        # 1. If user is HOD, check direct department assignment or tenure
        if self.user.role == CustomUser.Role.HOD:
            from academics.models import Department
            managed_dept = Department.objects.filter(
                models.Q(hod=self.user) |
                models.Q(hod_assignments__hod=self.user, hod_assignments__is_active=True),
                is_active=True
            ).distinct().first()
            if managed_dept:
                dept_name = managed_dept.name
                dept_code = managed_dept.code

        # 2. If Teacher, check TeacherProfile
        elif hasattr(self.user, 'teacher_profile') and self.user.teacher_profile and self.user.teacher_profile.department:
            dept_name = self.user.teacher_profile.department.name
            dept_code = self.user.teacher_profile.department.code

        # 3. If Student, check StudentMaster
        elif hasattr(self.user, 'student_profile') and self.user.student_profile and self.user.student_profile.department:
            dept_name = self.user.student_profile.department.name
            dept_code = self.user.student_profile.department.code

        full_name = self.user.get_full_name() or self.user.username

        data['user'] = {
            'id': str(self.user.id),
            'username': self.user.username,
            'email': self.user.email,
            'phone_number': getattr(self.user, 'phone_number', '') or '',
            'first_name': self.user.first_name,
            'last_name': self.user.last_name,
            'full_name': full_name,
            'role': self.user.role,
            'account_status': self.user.account_status,
            'department_name': dept_name or "Department of Academics",
            'department_code': dept_code or "ACAD",
        }
        return data


class UserProfileSerializer(serializers.ModelSerializer):
    class Meta:
        model = CustomUser
        fields = [
            'id', 'username', 'email', 'first_name', 'last_name',
            'phone_number', 'role', 'account_status', 'approved_by',
            'approval_date', 'created_at', 'updated_at',
        ]
        read_only_fields = [
            'id', 'role', 'account_status', 'approved_by',
            'approval_date', 'created_at', 'updated_at',
        ]


UserMinimalSerializer = UserProfileSerializer


class RejectionPayloadSerializer(serializers.Serializer):
    rejection_reason = serializers.CharField(required=True, min_length=5)


# ==================== PRINCIPAL SERIALIZERS ====================

class PrincipalRegistrationSerializer(serializers.ModelSerializer):
    invite_code = serializers.CharField(write_only=True, required=False, allow_blank=True)
    password = serializers.CharField(write_only=True, min_length=8)
    confirm_password = serializers.CharField(write_only=True, min_length=8)

    class Meta:
        model = CustomUser
        fields = [
            'username', 'email', 'first_name', 'last_name',
            'phone_number', 'invite_code', 'password', 'confirm_password',
        ]

    def validate(self, attrs):
        if attrs['password'] != attrs['confirm_password']:
            raise serializers.ValidationError({"confirm_password": "Passwords do not match."})

        try:
            validate_password(attrs['password'])
        except DjangoValidationError as e:
            raise serializers.ValidationError({"password": list(e.messages)})

        required_secret = os.getenv('PRINCIPAL_REGISTRATION_SECRET', '').strip()
        if required_secret:
            request = self.context.get('request')
            provided_code = (
                attrs.get('invite_code') or
                (request.data.get('invite_code') if request else None) or
                (request.data.get('secret_code') if request else None) or
                (request.data.get('registration_secret') if request else None)
            )
            if not provided_code or provided_code.strip() != required_secret:
                raise serializers.ValidationError({"invite_code": "A valid Principal invitation secret code is required for registration."})

        return attrs

    def create(self, validated_data):
        validated_data.pop('confirm_password', None)
        validated_data.pop('invite_code', None)
        password = validated_data.pop('password')
        return CustomUser.objects.create_user(
            role=CustomUser.Role.PRINCIPAL,
            account_status=CustomUser.AccountStatus.PENDING,
            password=password,
            **validated_data
        )


class PendingPrincipalApprovalSerializer(serializers.ModelSerializer):
    class Meta:
        model = CustomUser
        fields = [
            'id', 'username', 'email', 'first_name', 'last_name',
            'phone_number', 'role', 'account_status', 'created_at',
        ]
        read_only_fields = fields


# ==================== HOD SERIALIZERS ====================

class HODRegistrationSerializer(serializers.ModelSerializer):
    department_id = serializers.IntegerField(write_only=True, required=False, allow_null=True)
    department_code = serializers.CharField(write_only=True, required=False, allow_blank=True)
    password = serializers.CharField(write_only=True, min_length=8)
    confirm_password = serializers.CharField(write_only=True, min_length=8)

    class Meta:
        model = CustomUser
        fields = [
            'username', 'email', 'first_name', 'last_name',
            'phone_number', 'department_id', 'department_code',
            'password', 'confirm_password',
        ]

    def validate(self, attrs):
        if attrs['password'] != attrs['confirm_password']:
            raise serializers.ValidationError({"confirm_password": "Passwords do not match."})

        try:
            validate_password(attrs['password'])
        except DjangoValidationError as e:
            raise serializers.ValidationError({"password": list(e.messages)})

        dept_id = attrs.get('department_id')
        dept_code = attrs.get('department_code')
        from academics.models import Department
        resolved_dept = None
        if dept_id:
            resolved_dept = Department.objects.filter(id=dept_id, is_active=True).first()
            if not resolved_dept:
                raise serializers.ValidationError({"department_id": f"Active department with ID '{dept_id}' does not exist."})
        elif dept_code:
            code = dept_code.strip().upper()
            resolved_dept = Department.objects.filter(code__iexact=code, is_active=True).first()
            if not resolved_dept:
                raise serializers.ValidationError({"department_code": f"Active department with code '{code}' does not exist."})
        attrs['_resolved_department'] = resolved_dept
        return attrs

    def create(self, validated_data):
        validated_data.pop('confirm_password')
        password = validated_data.pop('password')
        validated_data.pop('department_id', None)
        validated_data.pop('department_code', None)
        resolved_dept = validated_data.pop('_resolved_department', None)

        user = CustomUser.objects.create_user(
            role=CustomUser.Role.HOD,
            account_status=CustomUser.AccountStatus.PENDING,
            password=password,
            requested_department=resolved_dept,
            **validated_data
        )
        return user


class PendingHODApprovalSerializer(serializers.ModelSerializer):
    requested_department_id = serializers.SerializerMethodField()
    requested_department_name = serializers.SerializerMethodField()
    requested_department_code = serializers.SerializerMethodField()
    is_language_department = serializers.SerializerMethodField()

    class Meta:
        model = CustomUser
        fields = [
            'id', 'username', 'email', 'first_name', 'last_name',
            'phone_number', 'role', 'account_status', 'created_at',
            'requested_department_id', 'requested_department_name',
            'requested_department_code', 'is_language_department',
        ]
        read_only_fields = fields

    def get_requested_department_id(self, obj):
        return obj.requested_department_id if obj.requested_department else None

    def get_requested_department_name(self, obj):
        return obj.requested_department.name if obj.requested_department else None

    def get_requested_department_code(self, obj):
        return obj.requested_department.code if obj.requested_department else None

    def get_is_language_department(self, obj):
        return bool(getattr(obj.requested_department, 'is_language_department', False)) if obj.requested_department else False


class HODAssignAndApproveSerializer(serializers.Serializer):
    department_id = serializers.IntegerField(required=True)


# ==================== TEACHER SERIALIZERS ====================

class TeacherRegistrationSerializer(serializers.ModelSerializer):
    department_code = serializers.CharField(write_only=True)
    qualification = serializers.CharField(write_only=True, required=False, allow_blank=True)
    specialization = serializers.CharField(write_only=True, required=False, allow_blank=True)
    password = serializers.CharField(write_only=True, min_length=8)
    confirm_password = serializers.CharField(write_only=True, min_length=8)

    class Meta:
        model = CustomUser
        fields = [
            'username', 'email', 'first_name', 'last_name',
            'phone_number', 'department_code', 'qualification',
            'specialization', 'password', 'confirm_password',
        ]

    def validate_department_code(self, value):
        from academics.models import Department
        code = value.strip().upper()
        if not Department.objects.filter(code__iexact=code, is_active=True).exists():
            raise serializers.ValidationError(f"Active department with code '{code}' does not exist.")
        return code

    def validate(self, attrs):
        if attrs['password'] != attrs['confirm_password']:
            raise serializers.ValidationError({"confirm_password": "Passwords do not match."})

        raw_phone = (attrs.get('phone_number') or '').strip()
        if raw_phone and find_users_by_phone(raw_phone):
            raise serializers.ValidationError({"phone_number": "A user with this phone number already exists."})

        try:
            validate_password(attrs['password'])
        except DjangoValidationError as e:
            raise serializers.ValidationError({"password": list(e.messages)})

        return attrs

    def create(self, validated_data):
        from academics.models import Department
        from faculty.models import TeacherProfile

        department_code = validated_data.pop('department_code')
        qualification = validated_data.pop('qualification', '')
        specialization = validated_data.pop('specialization', '')
        validated_data.pop('confirm_password')
        password = validated_data.pop('password')

        department = Department.objects.get(code__iexact=department_code, is_active=True)

        user = CustomUser.objects.create_user(
            role=CustomUser.Role.TEACHER,
            account_status=CustomUser.AccountStatus.PENDING,
            password=password,
            **validated_data
        )

        TeacherProfile.objects.create(
            user=user,
            department=department,
            qualification=qualification,
            specialization=specialization,
            is_active=False
        )

        return user


class PendingTeacherApprovalSerializer(serializers.ModelSerializer):
    department = serializers.SerializerMethodField()
    department_code = serializers.SerializerMethodField()
    qualification = serializers.SerializerMethodField()
    specialization = serializers.SerializerMethodField()

    class Meta:
        model = CustomUser
        fields = [
            'id', 'username', 'email', 'first_name', 'last_name',
            'phone_number', 'department', 'department_code',
            'qualification', 'specialization', 'role',
            'account_status', 'created_at',
        ]
        read_only_fields = fields

    def get_department(self, obj):
        return getattr(getattr(obj, 'teacher_profile', None), 'department', None) and obj.teacher_profile.department.name

    def get_department_code(self, obj):
        return getattr(getattr(obj, 'teacher_profile', None), 'department', None) and obj.teacher_profile.department.code

    def get_qualification(self, obj):
        return getattr(getattr(obj, 'teacher_profile', None), 'qualification', '')

    def get_specialization(self, obj):
        return getattr(getattr(obj, 'teacher_profile', None), 'specialization', '')

# ==================== STUDENT SERIALIZERS ====================

class StudentRegistrationSerializer(serializers.ModelSerializer):
    username = serializers.CharField(required=False, allow_blank=True)
    full_name = serializers.CharField(write_only=True, required=False, max_length=150)
    class_join_code = serializers.CharField(write_only=True, required=False, max_length=30)
    phone = serializers.CharField(write_only=True, required=False, allow_blank=True, max_length=20)
    department_code = serializers.CharField(write_only=True, required=False)
    academic_class_id = serializers.IntegerField(write_only=True, required=False)
    admission_number = serializers.CharField(write_only=True, required=False, max_length=50)
    register_number = serializers.CharField(write_only=True, required=False, max_length=50)
    roll_number = serializers.CharField(write_only=True, required=False, max_length=20)
    date_of_birth = serializers.DateField(write_only=True, required=False, allow_null=True)
    emergency_contact = serializers.CharField(write_only=True, required=False, allow_blank=True)
    password = serializers.CharField(write_only=True, min_length=8)
    confirm_password = serializers.CharField(write_only=True, min_length=8)

    class Meta:
        model = CustomUser
        fields = [
            'username', 'email', 'first_name', 'last_name', 'full_name',
            'phone', 'phone_number', 'class_join_code',
            'department_code', 'academic_class_id',
            'admission_number', 'register_number', 'roll_number',
            'date_of_birth', 'emergency_contact',
            'password', 'confirm_password',
        ]

    def validate_department_code(self, value):
        if not value:
            return value
        from academics.models import Department
        code = value.strip().upper()
        if not Department.objects.filter(code__iexact=code, is_active=True).exists():
            raise serializers.ValidationError(f"Active department with code '{code}' does not exist.")
        return code

    def validate(self, attrs):
        from academics.models import AcademicClass
        from students.models import StudentMaster, StudentAcademicEnrollment
        import re

        if attrs['password'] != attrs['confirm_password']:
            raise serializers.ValidationError({"confirm_password": "Passwords do not match."})

        try:
            validate_password(attrs['password'])
        except DjangoValidationError as e:
            raise serializers.ValidationError({"password": list(e.messages)})

        email = (attrs.get('email') or '').strip().lower()
        if not email:
            raise serializers.ValidationError({"email": "Email address is required."})

        # Permanent immutable username is student's lowercase email
        attrs['email'] = email
        attrs['username'] = email

        if CustomUser.objects.filter(models.Q(email__iexact=email) | models.Q(username__iexact=email)).exists():
            raise serializers.ValidationError({"email": "An account with this email address already exists. Please log in instead."})

        # Process full_name
        full_name = (attrs.get('full_name') or '').strip()
        if full_name:
            name_parts = full_name.split(maxsplit=1)
            attrs['first_name'] = name_parts[0]
            attrs['last_name'] = name_parts[1] if len(name_parts) > 1 else ''

        # Join code validation
        join_code = (attrs.get('class_join_code') or '').strip().upper()
        academic_class = None
        if join_code:
            try:
                academic_class = AcademicClass.objects.select_related('course__department', 'academic_year').get(
                    join_code__iexact=join_code,
                    is_active=True
                )
                attrs['_academic_class'] = academic_class
            except AcademicClass.DoesNotExist:
                raise serializers.ValidationError({
                    "class_join_code": f"Invalid Class Join Code '{join_code}'. Please request the current active join code from your Class Teacher."
                })
        else:
            # Fallback to legacy academic_class_id
            class_id = attrs.get('academic_class_id')
            if not class_id:
                raise serializers.ValidationError({
                    "class_join_code": "Class Join Code is required to register."
                })
            try:
                academic_class = AcademicClass.objects.select_related('course__department', 'academic_year').get(id=class_id, is_active=True)
                attrs['_academic_class'] = academic_class
            except AcademicClass.DoesNotExist:
                raise serializers.ValidationError({"academic_class_id": "Specified academic class does not exist."})

        # Optional admission / register number check
        adm_no = (attrs.get('admission_number') or '').strip().upper()
        if adm_no and StudentMaster.objects.filter(admission_number=adm_no).exists():
            raise serializers.ValidationError({"admission_number": "Admission number already registered."})

        reg_no = (attrs.get('register_number') or '').strip().upper()
        if reg_no and StudentMaster.objects.filter(register_number=reg_no).exists():
            raise serializers.ValidationError({"register_number": "Register number already registered."})

        roll_no = (attrs.get('roll_number') or '').strip().upper()
        if roll_no and StudentAcademicEnrollment.objects.filter(academic_class=academic_class, roll_number=roll_no).exists():
            raise serializers.ValidationError({"roll_number": f"Roll number {roll_no} already exists in this class."})

        return attrs

    def create(self, validated_data):
        import uuid
        from academics.models import Department, AcademicClass
        from students.models import StudentMaster, StudentAcademicEnrollment

        academic_class = validated_data.pop('_academic_class', None)
        validated_data.pop('full_name', None)
        validated_data.pop('class_join_code', None)
        validated_data.pop('department_code', None)
        validated_data.pop('academic_class_id', None)
        
        phone = validated_data.pop('phone', None)
        if phone and not validated_data.get('phone_number'):
            validated_data['phone_number'] = phone

        token = uuid.uuid4().hex[:6].upper()
        admission_number = (validated_data.pop('admission_number', None) or f"ADM-P-{token}").strip().upper()
        register_number = (validated_data.pop('register_number', None) or f"REG-P-{token}").strip().upper()
        roll_number = (validated_data.pop('roll_number', None) or f"P-{token[:4]}").strip().upper()
        date_of_birth = validated_data.pop('date_of_birth', None)
        emergency_contact = validated_data.pop('emergency_contact', '') or validated_data.get('phone_number', '')
        validated_data.pop('confirm_password', None)
        password = validated_data.pop('password')

        department = academic_class.course.department if (academic_class and academic_class.course) else None

        user = CustomUser.objects.create_user(
            role=CustomUser.Role.STUDENT,
            account_status=CustomUser.AccountStatus.PENDING,
            password=password,
            requested_department=department,
            **validated_data
        )

        student_master = StudentMaster.objects.create(
            user=user,
            department=department,
            course=academic_class.course if academic_class else None,
            admission_number=admission_number,
            register_number=register_number,
            date_of_birth=date_of_birth,
            emergency_contact=emergency_contact,
            academic_status=StudentMaster.AcademicStatus.PENDING,
            is_approved=False
        )

        StudentAcademicEnrollment.objects.create(
            student=student_master,
            academic_class=academic_class,
            roll_number=roll_number,
            status=StudentAcademicEnrollment.EnrollmentStatus.PENDING
        )

        return user


class PendingStudentApprovalSerializer(serializers.ModelSerializer):
    admission_number = serializers.CharField(source='student_profile.admission_number', read_only=True)
    register_number = serializers.CharField(source='student_profile.register_number', read_only=True)
    department_code = serializers.CharField(source='student_profile.department.code', read_only=True)
    current_class = serializers.SerializerMethodField()
    roll_number = serializers.SerializerMethodField()

    class Meta:
        model = CustomUser
        fields = [
            'id', 'username', 'email', 'first_name', 'last_name',
            'phone_number', 'admission_number', 'register_number',
            'department_code', 'current_class', 'roll_number',
            'role', 'account_status', 'created_at',
        ]
        read_only_fields = fields

    def get_current_class(self, obj):
        enrollment = getattr(obj, 'student_profile', None) and obj.student_profile.enrollments.order_by('-created_at').first()
        return str(enrollment.academic_class) if enrollment else None

    def get_roll_number(self, obj):
        enrollment = getattr(obj, 'student_profile', None) and obj.student_profile.enrollments.order_by('-created_at').first()
        return enrollment.roll_number if enrollment else None    