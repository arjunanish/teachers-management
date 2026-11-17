import os
from django.core.management.base import BaseCommand
from django.contrib.auth import get_user_model

User = get_user_model()


class Command(BaseCommand):
    help = "Idempotently creates a default superuser/admin account if none exists (for fresh Render/cloud deployments)."

    def add_arguments(self, parser):
        parser.add_argument(
            '--username',
            type=str,
            default=os.getenv('DEFAULT_ADMIN_USERNAME', 'admin'),
            help='Username for the initial administrator account (defaults to $DEFAULT_ADMIN_USERNAME or "admin").',
        )
        parser.add_argument(
            '--email',
            type=str,
            default=os.getenv('DEFAULT_ADMIN_EMAIL', 'admin@college.edu'),
            help='Email for the initial administrator account (defaults to $DEFAULT_ADMIN_EMAIL or "admin@college.edu").',
        )
        parser.add_argument(
            '--password',
            type=str,
            default=os.getenv('DEFAULT_ADMIN_PASSWORD', 'Admin@12345'),
            help='Password for the initial administrator account (defaults to $DEFAULT_ADMIN_PASSWORD or "Admin@12345").',
        )
        parser.add_argument(
            '--force',
            action='store_true',
            help='Force creation or password reset for the specified initial administrator even if admins exist.',
        )

    def handle(self, *args, **options):
        username = options['username'].strip()
        email = options['email'].strip()
        password = options['password']
        force = options['force']

        # 1. Check if an active superuser or admin already exists
        existing_admins = User.objects.filter(is_superuser=True)
        if existing_admins.exists() and not force:
            first_admin = existing_admins.first()
            self.stdout.write(
                self.style.SUCCESS(
                    f"Admin account already exists: {first_admin.username} ({first_admin.email}). Skipping initial seed."
                )
            )
            return

        # 2. Check if this specific username or email already exists
        user = User.objects.filter(username__iexact=username).first() or User.objects.filter(email__iexact=email).first()

        if user:
            user.username = username
            user.email = email
            user.is_staff = True
            user.is_superuser = True
            user.account_status = getattr(user.AccountStatus, 'ACTIVE', 'ACTIVE')
            user.role = getattr(user.Role, 'ADMIN', 'ADMIN')
            user.set_password(password)
            user.save()
            self.stdout.write(
                self.style.SUCCESS(
                    f"Successfully updated initial administrator account '{username}' ({email}) to ACTIVE Superuser."
                )
            )
        else:
            user = User.objects.create(
                username=username,
                email=email,
                role=getattr(User.Role, 'ADMIN', 'ADMIN'),
                account_status=getattr(User.AccountStatus, 'ACTIVE', 'ACTIVE'),
                is_staff=True,
                is_superuser=True,
            )
            user.set_password(password)
            user.save()
            self.stdout.write(
                self.style.SUCCESS(
                    f"Successfully created initial administrator account '{username}' ({email}) with full superuser privileges."
                )
            )
