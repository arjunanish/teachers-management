from datetime import date, time
from django.test import TestCase
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient
from rest_framework import status
from academics.models import Department, DepartmentHODAssignment, Course, AcademicYear, AcademicClass, Subject
from faculty.models import TeacherProfile, TeacherAssignment
from timetable.models import PeriodDefinition, TimetableSlot

User = get_user_model()

class AcademicTimetableIntegrationTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.hod_user = User.objects.create_user(
            email='hod_cs@chmm.edu', username='hod_cs', password='password123', role='HOD'
        )
        self.client.force_authenticate(user=self.hod_user)
        self.dept = Department.objects.create(name='Computer Science', code='CS', hod=self.hod_user)
        DepartmentHODAssignment.objects.create(
            department=self.dept, hod=self.hod_user, is_active=True, start_date=date(2026, 1, 1)
        )
        self.acad_year = AcademicYear.objects.create(
            name='2026-27', start_date=date(2026, 6, 1), end_date=date(2027, 3, 31), is_current=True
        )
        self.course = Course.objects.create(
            name='Bachelor of Computer Applications', code='BCA', department=self.dept, total_semesters=6
        )
        self.academic_class = AcademicClass.objects.create(
            academic_year=self.acad_year, course=self.course, year_number=2
        )
        self.sub_sem3 = Subject.objects.create(
            course=self.course, semester_number=3, code='BCA301', name='Data Structures'
        )
        self.teacher_user = User.objects.create_user(
            email='teacher1@chmm.edu', username='teacher1', password='password123', role='TEACHER'
        )
        self.teacher = TeacherProfile.objects.create(
            user=self.teacher_user, department=self.dept, employee_id='EMP101'
        )
        self.assignment = TeacherAssignment.objects.create(
            academic_class=self.academic_class, teacher=self.teacher, subject=self.sub_sem3
        )
        self.period = PeriodDefinition.objects.create(
            academic_year=self.acad_year, day_of_week='MON', period_number=1,
            start_time=time(9, 30), end_time=time(10, 30)
        )

    def test_semester_validation_and_slot_creation(self):
        response = self.client.post('/api/v1/timetable/slots/', {
            'period': self.period.id,
            'slot_type': 'CORE',
            'academic_class': self.academic_class.id,
            'teacher_assignment': self.assignment.id,
            'is_active': True
        })
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)

    def test_prevent_teacher_double_booking_conflict(self):
        TimetableSlot.objects.create(
            period=self.period, slot_type='CORE', academic_class=self.academic_class,
            teacher_assignment=self.assignment, is_active=True
        )
        class2 = AcademicClass.objects.create(
            academic_year=self.acad_year, course=self.course, year_number=3
        )
        assign2 = TeacherAssignment.objects.create(
            academic_class=class2, teacher=self.teacher, subject=self.sub_sem3
        )
        response = self.client.post('/api/v1/timetable/slots/', {
            'period': self.period.id,
            'slot_type': 'CORE',
            'academic_class': class2.id,
            'teacher_assignment': assign2.id,
            'is_active': True
        })
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('non_field_errors', response.data)