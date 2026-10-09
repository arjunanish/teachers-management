from rest_framework import status
from rest_framework.test import APITestCase
from accounts.models import CustomUser


class AccountStatusAuthenticationTests(APITestCase):

    def setUp(self):
        # 1. Active Admin
        # 1. Active Admin
        # 1. Active Admin
        self.active_admin = CustomUser.objects.create_user(
            username="admin_active",
            email="admin@test.com",
            password="Password@123",
            role=CustomUser.Role.ADMIN,
            account_status=CustomUser.AccountStatus.ACTIVE
        )

        # 2. Pending Principal
        # 2. Pending Principal
        self.pending_principal = CustomUser.objects.create_user(
            username='principal_pending',
            email='principal@test.com',
            password='Password@123',
            role=CustomUser.Role.PRINCIPAL,
            account_status=CustomUser.AccountStatus.PENDING
        )

        # 3. Rejected Teacher
        self.rejected_teacher = CustomUser.objects.create_user(
            username='teacher_rejected',
            email='teacher@test.com',
            password='Password@123',
            role=CustomUser.Role.TEACHER,
            account_status=CustomUser.AccountStatus.REJECTED,
            rejection_reason='Incomplete accreditation certificates.'
        )

        # 4. Suspended Student
        self.suspended_student = CustomUser.objects.create_user(
            username='student_suspended',
            email='suspended@test.com',
            password='Password@123',
            role=CustomUser.Role.STUDENT,
            account_status=CustomUser.AccountStatus.SUSPENDED
        )

    def test_active_user_login_succeeds(self):
        """Active user can login and receives access + refresh tokens."""
        response = self.client.post('/api/v1/auth/login/', {
            'username': 'admin_active',
            'password': 'Password@123'
        })
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn('access', response.data)
        self.assertIn('refresh', response.data)
        self.assertEqual(response.data['user']['role'], 'ADMIN')
        self.assertEqual(response.data['user']['account_status'], 'ACTIVE')

    def test_pending_user_login_denied(self):
        """Pending user cannot authenticate even with correct password."""
        response = self.client.post('/api/v1/auth/login/', {
            'username': 'principal_pending',
            'password': 'Password@123'
        })
        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertIn('pending administrative approval', str(response.data['detail']))

    def test_rejected_user_login_denied(self):
        """Rejected user cannot authenticate."""
        response = self.client.post('/api/v1/auth/login/', {
            'username': 'teacher_rejected',
            'password': 'Password@123'
        })
        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertIn('rejected', str(response.data['detail']))

    def test_suspended_user_login_denied(self):
        """Suspended user cannot authenticate."""
        response = self.client.post('/api/v1/auth/login/', {
            'username': 'student_suspended',
            'password': 'Password@123'
        })
        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertIn('suspended', str(response.data['detail']))