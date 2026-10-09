"""
Multi-Department HOD Scoping and Isolation Test Suite
Verifies that CS HOD can never view, approve, or manipulate BCA data.
"""
from django.test import TestCase
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient
from rest_framework import status

from academics.models import Department, DepartmentHODAssignment, Course, AcademicClass, Subject
from faculty.models import TeacherProfile, TeacherAssignment
from students.models import StudentMaster

User = get_user_model()

class MultiDepartmentIsolationTestCase(TestCase):
    def setUp(self):
        self.client = APIClient()

        # 1. Departments
        self.dept_cs = Department.objects.create(name="Computer Science", code="CS", is_active=True)
        self.dept_bca = Department.objects.create(name="Bachelor of Computer Applications", code="BCA", is_active=True)

        # 2. HOD Users
        self.hod_cs = User.objects.create_user(
            username="hod_cs",
            email="cs_hod@college.edu",
            password="Password@123",
            role="HOD",
            account_status="ACTIVE"
        )
        self.hod_bca = User.objects.create_user(
            username="hod_bca",
            email="bca_hod@college.edu",
            password="Password@123",
            role="HOD",
            account_status="ACTIVE"
        )

        # 3. Active HOD Tenures
        DepartmentHODAssignment.objects.create(department=self.dept_cs, hod=self.hod_cs, is_active=True)
        DepartmentHODAssignment.objects.create(department=self.dept_bca, hod=self.hod_bca, is_active=True)

        # 4. Teachers
        self.teacher_cs = User.objects.create_user(
            username="teacher_cs", email="tcs@college.edu", role="TEACHER", account_status="PENDING"
        )
        self.profile_cs = TeacherProfile.objects.create(user=self.teacher_cs, department=self.dept_cs)

        self.teacher_bca = User.objects.create_user(
            username="teacher_bca", email="tbca@college.edu", role="TEACHER", account_status="PENDING"
        )
        self.profile_bca = TeacherProfile.objects.create(user=self.teacher_bca, department=self.dept_bca)

        # 5. Students
        self.student_cs_user = User.objects.create_user(
            username="student_cs", email="scs@college.edu", role="STUDENT", account_status="ACTIVE"
        )
        self.student_cs = StudentMaster.objects.create(user=self.student_cs_user, department=self.dept_cs)

        self.student_bca_user = User.objects.create_user(
            username="student_bca", email="sbca@college.edu", role="STUDENT", account_status="ACTIVE"
        )
        self.student_bca = StudentMaster.objects.create(user=self.student_bca_user, department=self.dept_bca)

    def test_cs_hod_dashboard_metrics_scoped_to_cs(self):
        """CS HOD dashboard must only count CS entities."""
        self.client.force_authenticate(user=self.hod_cs)
        response = self.client.get("/api/v1/faculty/dashboard-summary/")
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        data = response.json()
        self.assertEqual(data["department"]["code"], "CS")
        self.assertEqual(data["counts"]["students"], 1)
        self.assertEqual(data["counts"]["pending_approvals"], 1)

    def test_bca_hod_dashboard_metrics_scoped_to_bca(self):
        """BCA HOD dashboard must only count BCA entities."""
        self.client.force_authenticate(user=self.hod_bca)
        response = self.client.get("/api/v1/faculty/dashboard-summary/")
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        data = response.json()
        self.assertEqual(data["department"]["code"], "BCA")
        self.assertEqual(data["counts"]["students"], 1)
        self.assertEqual(data["counts"]["pending_approvals"], 1)

    def test_cs_hod_cannot_see_bca_pending_teacher(self):
        """CS HOD approval list must not contain BCA teacher."""
        self.client.force_authenticate(user=self.hod_cs)
        response = self.client.get("/api/v1/hod-portal/approvals/teachers/")
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        ids = [item["id"] for item in response.json()]
        self.assertIn(str(self.teacher_cs.id), ids)
        self.assertNotIn(str(self.teacher_bca.id), ids)

    def test_cs_hod_cannot_approve_bca_teacher(self):
        """CS HOD approval call on BCA teacher must fail with 404."""
        self.client.force_authenticate(user=self.hod_cs)
        response = self.client.post(f"/api/v1/hod-portal/approvals/teachers/{self.teacher_bca.id}/approve/")
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.teacher_bca.refresh_from_db()
        self.assertEqual(self.teacher_bca.account_status, "PENDING")

    def test_cs_hod_cannot_access_bca_student_modules(self):
        """CS HOD modular detail call on BCA student must fail with 404."""
        self.client.force_authenticate(user=self.hod_cs)
        response = self.client.get(f"/api/v1/students/hod/{self.student_bca.id}/modules/")
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_unassigned_hod_raises_permission_denied(self):
        """An HOD without an active assignment cannot access HOD dashboard."""
        orphan_hod = User.objects.create_user(
            username="orphan_hod", email="orphan@college.edu", role="HOD", account_status="ACTIVE"
        )
        self.client.force_authenticate(user=orphan_hod)
        response = self.client.get("/api/v1/faculty/dashboard-summary/")
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)