from datetime import date
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from accounts.models import CustomUser
from academics.models import Department, Course, AcademicYear, AcademicClass, Subject
from faculty.models import TeacherProfile, TeacherAssignment
from students.models import StudentMaster, StudentAcademicEnrollment
from attendance.models import AttendanceSession, AttendanceRecord
from grading.models import Assessment, StudentMark


class UniversitySystemCoreAPITests(APITestCase):

    def setUp(self):
        # 1. Setup Administrative & Role Users
        self.admin_user = CustomUser.objects.create_user(
            username='admin_test',
            email='admin@uni.edu',
            password='Password@123',
            role=CustomUser.Role.ADMIN
        )

        self.teacher_user = CustomUser.objects.create_user(
            username='prof_test',
            email='prof@uni.edu',
            password='Password@123',
            role=CustomUser.Role.TEACHER
        )

        self.student_user = CustomUser.objects.create_user(
            username='student_test',
            email='student@uni.edu',
            password='Password@123',
            role=CustomUser.Role.STUDENT
        )

        # 2. Setup Academic Hierarchy
        self.department = Department.objects.create(name='Computer Science', code='CS')
        self.course = Course.objects.create(
            department=self.department,
            name='Bachelor of Computer Applications',
            code='BCA',
            total_semesters=6
        )
        self.academic_year = AcademicYear.objects.create(
            name='2026-2027',
            start_date=date(2026, 6, 1),
            end_date=date(2027, 5, 31),
            is_current=True
        )
        self.academic_class = AcademicClass.objects.create(
            course=self.course,
            academic_year=self.academic_year,
            year_number=1,
            is_active=True
        )
        self.subject = Subject.objects.create(
            course=self.course,
            semester_number=1,
            name='Data Structures',
            code='CS101',
            subject_type=Subject.SubjectType.THEORY,
            credits=4
        )

        # 3. Setup Profiles & Allocations
        self.teacher_profile = TeacherProfile.objects.create(
            user=self.teacher_user,
            department=self.department,
            employee_id='FAC202601'
        )
        self.teacher_assignment = TeacherAssignment.objects.create(
            teacher=self.teacher_profile,
            academic_class=self.academic_class,
            subject=self.subject
        )

        self.student_profile = StudentMaster.objects.create(
            user=self.student_user,
            department=self.department,
            admission_number='ADM2026001',
            register_number='REG2026001',
            date_of_birth=date(2005, 1, 1)
        )
        self.enrollment = StudentAcademicEnrollment.objects.create(
            student=self.student_profile,
            academic_class=self.academic_class,
            roll_number='01',
            status='ENROLLED'
        )

    # -------------------------------------------------------------
    # 1. Role Permission Tests
    # -------------------------------------------------------------
    def test_student_cannot_create_academic_cohort(self):
        """Ensure a student role cannot create an academic class cohort."""
        self.client.force_authenticate(user=self.student_user)
        payload = {
            'course': self.course.id,
            'academic_year': self.academic_year.id,
            'year_number': 2,
            'is_active': True
        }
        response = self.client.post('/api/v1/academics/classes/', payload)
        self.assertIn(response.status_code, [status.HTTP_403_FORBIDDEN, status.HTTP_401_UNAUTHORIZED])

    # -------------------------------------------------------------
    # 2. Bulk Roll-Call Attendance Flow
    # -------------------------------------------------------------
    def test_bulk_attendance_mark_and_analytics(self):
        """Ensure teacher can mark attendance and analytics calculate accurately."""
        self.client.force_authenticate(user=self.teacher_user)

        # Record Session 1: PRESENT
        # Record Session 1: PRESENT
        # Record Session 1: PRESENT
        payload_1 = {
            'assignment': self.teacher_assignment.id,
            'session_date': '2026-09-01',
            'period_number': 1,
            'records': [
                {'enrollment': self.enrollment.id, 'status': 'PRESENT'}
            ]
        }
        res_1 = self.client.post('/api/v1/attendance/sessions/bulk-mark/', payload_1, format='json')
        self.assertEqual(res_1.status_code, status.HTTP_201_CREATED)

        # Record Session 2: ABSENT
        payload_2 = {
            'assignment': self.teacher_assignment.id,
            'session_date': '2026-09-02',
            'period_number': 1,
            'records': [
                {'enrollment': self.enrollment.id, 'status': 'ABSENT'}
            ]
        }
        res_2 = self.client.post('/api/v1/attendance/sessions/bulk-mark/', payload_2, format='json')
        self.assertEqual(res_2.status_code, status.HTTP_201_CREATED)

        # Verify Student Attendance Analytics (1 Present, 1 Absent = 50.0% -> Shortage Alert (< 75%))
        self.client.force_authenticate(user=self.student_user)
        analytics_res = self.client.get(f'/api/v1/analytics/attendance/student/{self.enrollment.id}/')
        
        self.assertEqual(analytics_res.status_code, status.HTTP_200_OK)
        self.assertEqual(analytics_res.data['total_sessions'], 2)
        self.assertEqual(analytics_res.data['attended_sessions'], 1)
        self.assertEqual(analytics_res.data['percentage'], 50.0)
        self.assertTrue(analytics_res.data['is_shortage'])

    # -------------------------------------------------------------
    # 3. Grading Engine & Validation Rules
    # -------------------------------------------------------------
    def test_marks_submission_validation_and_grade_card(self):
        """Verify mark validation bounds and pass/fail outcome calculation."""
        assessment = Assessment.objects.create(
            assignment=self.teacher_assignment,
            title='Mid-Term Examination',
            max_marks=50.0,
            pass_marks=20.0,
            assessment_date=date(2026, 9, 15)
        )

        self.client.force_authenticate(user=self.teacher_user)

        # Validation test: Marks exceed max_marks -> Should fail
        invalid_payload = {
            'marks': [
                {'enrollment': self.enrollment.id, 'marks_obtained': 55.0, 'is_absent': False}
            ]
        }
        res_fail = self.client.post(f'/api/v1/grading/assessments/{assessment.id}/submit-marks/', invalid_payload, format='json')
        self.assertEqual(res_fail.status_code, status.HTTP_400_BAD_REQUEST)

        # Valid test: Mark 35/50 -> Pass
        valid_payload = {
            'marks': [
                {'enrollment': self.enrollment.id, 'marks_obtained': 35.0, 'is_absent': False}
            ]
        }
        res_pass = self.client.post(f'/api/v1/grading/assessments/{assessment.id}/submit-marks/', valid_payload, format='json')
        self.assertEqual(res_pass.status_code, status.HTTP_200_OK)

        # Publish/submit marks to finalize grade card
        assessment.status = Assessment.Status.SUBMITTED
        assessment.save(update_fields=['status'])

        # Student inspects grade card
        self.client.force_authenticate(user=self.student_user)
        grade_res = self.client.get(f'/api/v1/analytics/grades/student/{self.enrollment.id}/')

        self.assertEqual(grade_res.status_code, status.HTTP_200_OK)
        self.assertEqual(grade_res.data['overall_percentage'], 70.0)
        self.assertEqual(len(grade_res.data['assessments']), 1)
        self.assertTrue(grade_res.data['assessments'][0]['has_passed'])