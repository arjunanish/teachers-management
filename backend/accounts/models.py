import uuid
from django.contrib.auth.models import AbstractUser, BaseUserManager
from django.db import models


class CustomUserManager(BaseUserManager):
    """
    Custom manager where email/username is the unique identifier
    for authentication instead of default usernames.
    """
    def create_user(self, username, email, password=None, **extra_fields):
        if not username:
            raise ValueError('The Username field must be set')
        if not email:
            raise ValueError('The Email field must be set')

        email = self.normalize_email(email)
        user = self.model(username=username, email=email, **extra_fields)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_superuser(self, username, email, password=None, **extra_fields):
        extra_fields.setdefault('is_staff', True)
        extra_fields.setdefault('is_superuser', True)
        extra_fields.setdefault('role', CustomUser.Role.ADMIN)
        extra_fields.setdefault('account_status', CustomUser.AccountStatus.ACTIVE)

        if extra_fields.get('is_staff') is not True:
            raise ValueError('Superuser must have is_staff=True.')
        if extra_fields.get('is_superuser') is not True:
            raise ValueError('Superuser must have is_superuser=True.')

        return self.create_user(username, email, password, **extra_fields)


class CustomUser(AbstractUser):
    class Role(models.TextChoices):
        ADMIN = 'ADMIN', 'Institution Admin'
        PRINCIPAL = 'PRINCIPAL', 'Principal'
        HOD = 'HOD', 'Head of Department'
        TEACHER = 'TEACHER', 'Faculty / Teacher'
        STUDENT = 'STUDENT', 'Student'
        PARENT = 'PARENT', 'Parent'

    class AccountStatus(models.TextChoices):
        PENDING = 'PENDING', 'Pending Approval'
        ACTIVE = 'ACTIVE', 'Active'
        REJECTED = 'REJECTED', 'Rejected'
        SUSPENDED = 'SUSPENDED', 'Suspended'

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    role = models.CharField(
        max_length=20,
        choices=Role.choices,
        default=Role.STUDENT
    )
    account_status = models.CharField(
        max_length=20,
        choices=AccountStatus.choices,
        default=AccountStatus.ACTIVE  # Preserves access for any existing records
    )
    email = models.EmailField(unique=True)
    phone_number = models.CharField(max_length=15, blank=True, null=True)
    academic_level = models.CharField(
        max_length=4,
        choices=[('UG', 'UG (FYUGP)'), ('PG', 'PG (Postgraduate)')],
        default='UG',
        db_index=True,
        help_text="Institutional track chosen or assigned for this account (UG vs PG)",
    )

    # Multi-tier approval tracking
    requested_department = models.ForeignKey(
        'academics.Department',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='pending_users',
        help_text="Target department chosen during registration pending approval"
    )
    approved_by = models.ForeignKey(
        'self',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='approved_accounts'
    )
    approval_date = models.DateTimeField(null=True, blank=True)
    rejection_reason = models.TextField(blank=True, default='')

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    objects = CustomUserManager()

    class Meta(AbstractUser.Meta):
        constraints = [
            models.CheckConstraint(
                condition=models.Q(academic_level__in=['UG', 'PG']),
                name='check_user_academic_level',
            ),
        ]

    def __str__(self):
        return f"{self.username} ({self.get_role_display()}) - [{self.get_account_status_display()}]"


class PasswordResetOTP(models.Model):
    MAX_FAILED_ATTEMPTS = 5

    user = models.ForeignKey(
        CustomUser,
        on_delete=models.CASCADE,
        related_name='password_otps'
    )
    otp_code = models.CharField(max_length=128)
    failed_attempts = models.PositiveSmallIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    is_used = models.BooleanField(default=False)

    class Meta:
        ordering = ['-created_at']

    def set_otp(self, raw_otp):
        from django.contrib.auth.hashers import make_password
        self.otp_code = make_password(str(raw_otp).strip())

    def verify_otp(self, raw_otp):
        from django.contrib.auth.hashers import check_password
        if not self.otp_code or not raw_otp:
            return False
        return check_password(str(raw_otp).strip(), self.otp_code)

    def is_valid(self):
        from django.utils import timezone
        return (
            not self.is_used
            and self.failed_attempts < self.MAX_FAILED_ATTEMPTS
            and timezone.now() <= self.expires_at
        )

    def __str__(self):
        return f"OTP for {self.user.username} (expires {self.expires_at})"


class PrincipalProfile(models.Model):
    """
    Extended institutional profile details for Principal users persisted in PostgreSQL.
    """
    user = models.OneToOneField(
        CustomUser,
        on_delete=models.CASCADE,
        related_name='principal_profile',
        limit_choices_to=models.Q(role__in=['PRINCIPAL', 'ADMIN']),
    )
    employee_id = models.CharField(max_length=50, blank=True, default='')
    designation = models.CharField(max_length=120, blank=True, default='')
    qualification = models.CharField(max_length=255, blank=True, default='')
    specialization = models.CharField(max_length=150, blank=True, default='')
    experience_years = models.PositiveIntegerField(null=True, blank=True)
    date_of_birth = models.DateField(null=True, blank=True)
    blood_group = models.CharField(max_length=15, blank=True, default='')
    office_location = models.CharField(max_length=150, blank=True, default='')
    joining_date = models.DateField(null=True, blank=True)
    bio = models.TextField(blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"PrincipalProfile({self.user.username})"
