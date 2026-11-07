from datetime import date, time
from django.test import TestCase
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient
from rest_framework import status
from academics.models import Department, Course, AcademicYear, AcademicClass, Subject, CourseBasket, CourseBasketItem
from faculty.models import TeacherProfile, TeacherAssignment
from timetable.models import PeriodDefinition, TimetableSlot
from students.models import StudentMaster, StudentAcademicEnrollment, StudentSubjectEnrollment
from attendance.models import AttendanceSession, AttendanceRecord

User = get_user_model()


class TimetableAttendanceIntegrationTests(TestCase):
    def setUp(self):
        self.client = APIClient()

        # Departments & Academic Sessions
        self.dept_cs = Department.objects.create(name='Computer Science', code='CS')
        self.dept_phy = Department.objects.create(name='Physics', code='PHY')
        self.acad_year = AcademicYear.objects.create(
            name='2026-27', start_date=date(2026, 6, 1), end_date=date(2027, 3, 31), is_current=True
        )

        # Classes & Subjects: sub_elec is a cross-department paper offered by Physics
        self.course_bca = Course.objects.create(name='BCA', code='BCA', department=self.dept_cs, total_semesters=6)
        self.course_bsc = Course.objects.create(name='B.Sc Physics', code='BSC', department=self.dept_phy, total_semesters=6)
        self.class_bca = AcademicClass.objects.create(academic_year=self.acad_year, course=self.course_bca, year_number=1)
        self.class_phy = AcademicClass.objects.create(academic_year=self.acad_year, course=self.course_bsc, year_number=1)

        self.sub_core = Subject.objects.create(course=self.course_bca, semester_number=1, code='BCA101', name='Programming in C')
        self.sub_elec = Subject.objects.create(course=self.course_bsc, semester_number=1, code='PHY102', name='Physics Fundamentals')

        # Faculty Profiles
        self.teacher_user = User.objects.create_user(email='t1@chmm.edu', username='t1', password='pw', role='TEACHER')
        self.teacher = TeacherProfile.objects.create(user=self.teacher_user, department=self.dept_cs, employee_id='EMP1')

        self.sub_user = User.objects.create_user(email='sub@chmm.edu', username='sub', password='pw', role='TEACHER')
        self.sub_teacher = TeacherProfile.objects.create(user=self.sub_user, department=self.dept_cs, employee_id='EMP_SUB')

        self.unauth_user = User.objects.create_user(email='unauth@chmm.edu', username='unauth', password='pw', role='TEACHER')
        self.unauth_teacher = TeacherProfile.objects.create(user=self.unauth_user, department=self.dept_cs, employee_id='EMP_UNAUTH')

        # Core Assignment & Elective Basket Assignment
        self.assign_core = TeacherAssignment.objects.create(academic_class=self.class_bca, teacher=self.teacher, subject=self.sub_core)
        self.basket = CourseBasket.objects.create(
            name='MDC Basket', academic_class=self.class_bca, semester_number=1,
            registration_start='2026-06-01T00:00:00Z', registration_end='2026-12-31T00:00:00Z'
        )
        self.basket_item = CourseBasketItem.objects.create(course_basket=self.basket, subject=self.sub_elec, paper_type='MDC')
        self.assign_elec = TeacherAssignment.objects.create(
            academic_class=self.class_bca, teacher=self.teacher, subject=self.sub_elec, course_basket_item=self.basket_item
        )

        # Timetable: Monday Period 1 (09:30 - 10:30)
        self.period_mon = PeriodDefinition.objects.create(
            academic_year=self.acad_year, day_of_week='MON', period_number=1, start_time=time(9, 30), end_time=time(10, 30)
        )
        self.slot_core = TimetableSlot.objects.create(
            period=self.period_mon, slot_type='CORE', academic_class=self.class_bca,
            teacher_assignment=self.assign_core, is_active=True
        )

        # Student 1: Core BCA Student
        s1_u = User.objects.create_user(email='s1@chmm.edu', username='s1', password='pw', role='STUDENT')
        s1_m = StudentMaster.objects.create(user=s1_u, admission_number='ADM1', register_number='REG1', department=self.dept_cs)
        self.enroll_s1 = StudentAcademicEnrollment.objects.create(student=s1_m, academic_class=self.class_bca, roll_number='BCA-01', status='ENROLLED')

        # Student 2: Active registered student in MDC basket
        s2_u = User.objects.create_user(email='s2@chmm.edu', username='s2', password='pw', role='STUDENT')
        s2_m = StudentMaster.objects.create(user=s2_u, admission_number='ADM2', register_number='REG2', department=self.dept_cs)
        self.enroll_s2 = StudentAcademicEnrollment.objects.create(student=s2_m, academic_class=self.class_bca, roll_number='BCA-02', status='ENROLLED')
        self.subj_reg_s2 = StudentSubjectEnrollment.objects.create(
            student_academic_enrollment=self.enroll_s2, course_basket_item=self.basket_item, status='REGISTERED'
        )

        # Student 3: Withdrawn student from MDC basket
        s3_u = User.objects.create_user(email='s3@chmm.edu', username='s3', password='pw', role='STUDENT')
        s3_m = StudentMaster.objects.create(user=s3_u, admission_number='ADM3', register_number='REG3', department=self.dept_cs)
        self.enroll_s3 = StudentAcademicEnrollment.objects.create(student=s3_m, academic_class=self.class_bca, roll_number='BCA-03', status='ENROLLED')
        self.subj_reg_s3 = StudentSubjectEnrollment.objects.create(
            student_academic_enrollment=self.enroll_s3, course_basket_item=self.basket_item, status='WITHDRAWN'
        )

        self.monday_date = date(2026, 10, 12)  # Monday

    def test_core_slot_attendance_and_duplicate_prevention(self):
        self.client.force_authenticate(user=self.teacher_user)
        payload = {
            'timetable_slot': self.slot_core.id,
            'session_date': self.monday_date.isoformat(),
            'records': [{'enrollment': self.enroll_s1.id, 'status': 'PRESENT'}]
        }
        res1 = self.client.post('/api/v1/attendance/sessions/', payload, format='json')
        self.assertEqual(res1.status_code, status.HTTP_201_CREATED)
        self.assertEqual(AttendanceSession.objects.count(), 1)

        # Duplicate session for the same slot on the same day must be rejected
        res2 = self.client.post('/api/v1/attendance/sessions/', payload, format='json')
        self.assertEqual(res2.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('timetable_slot', res2.data)

    def test_unauthorized_teacher_rejected(self):
        self.client.force_authenticate(user=self.unauth_user)
        payload = {
            'timetable_slot': self.slot_core.id,
            'session_date': self.monday_date.isoformat(),
            'records': [{'enrollment': self.enroll_s1.id, 'status': 'PRESENT'}]
        }
        res = self.client.post('/api/v1/attendance/sessions/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

    def test_authorized_substitute_teacher_can_mark(self):
        self.slot_core.substitute_teacher = self.sub_teacher
        self.slot_core.save()

        self.client.force_authenticate(user=self.sub_user)
        payload = {
            'timetable_slot': self.slot_core.id,
            'session_date': self.monday_date.isoformat(),
            'records': [{'enrollment': self.enroll_s1.id, 'status': 'PRESENT'}]
        }
        res = self.client.post('/api/v1/attendance/sessions/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)

    def test_cross_department_elective_attendance_success(self):
        slot_elec = TimetableSlot.objects.create(
            period=self.period_mon, slot_type='BASKET_ELECTIVE', academic_class=self.class_bca,
            teacher_assignment=self.assign_elec, course_basket_item=self.basket_item, is_active=True
        )
        self.client.force_authenticate(user=self.teacher_user)
        payload = {
            'timetable_slot': slot_elec.id,
            'session_date': self.monday_date.isoformat(),
            'records': [{'enrollment': self.enroll_s2.id, 'status': 'PRESENT'}]
        }
        res = self.client.post('/api/v1/attendance/sessions/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(AttendanceRecord.objects.filter(enrollment=self.enroll_s2).count(), 1)

    def test_withdrawn_student_rejected_from_elective(self):
        slot_elec = TimetableSlot.objects.create(
            period=self.period_mon, slot_type='BASKET_ELECTIVE', academic_class=self.class_bca,
            teacher_assignment=self.assign_elec, course_basket_item=self.basket_item, is_active=True
        )
        self.client.force_authenticate(user=self.teacher_user)
        payload = {
            'timetable_slot': slot_elec.id,
            'session_date': self.monday_date.isoformat(),
            'records': [{'enrollment': self.enroll_s3.id, 'status': 'PRESENT'}]
        }
        res = self.client.post('/api/v1/attendance/sessions/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('records', res.data)

class DedicatedClassDailyAttendanceTests(TestCase):
    def setUp(self):
        self.client = APIClient()

        self.dept = Department.objects.create(name='Computer Science', code='CS_TEST')
        self.acad_year = AcademicYear.objects.create(
            name='2026-27', start_date=date(2026, 6, 1), end_date=date(2027, 3, 31), is_current=True
        )
        self.course = Course.objects.create(name='BCA', code='BCA_TEST', department=self.dept, total_semesters=6)
        
        self.teacher_user = User.objects.create_user(
            username='ct_teacher', email='ct@test.edu', role=User.Role.TEACHER, account_status='ACTIVE'
        )
        self.profile = TeacherProfile.objects.create(user=self.teacher_user, department=self.dept)

        self.other_user = User.objects.create_user(
            username='other_teacher', email='other@test.edu', role=User.Role.TEACHER, account_status='ACTIVE'
        )
        self.other_profile = TeacherProfile.objects.create(user=self.other_user, department=self.dept)

        self.class_obj = AcademicClass.objects.create(
            academic_year=self.acad_year, course=self.course, year_number=1,
            class_teacher=self.profile, is_active=True
        )

        # Enrolled Students
        self.std_user1 = User.objects.create_user(username='std1', email='std1@test.edu', role=User.Role.STUDENT, first_name='Alice')
        self.std_master1 = StudentMaster.objects.create(user=self.std_user1, admission_number='ADM001', register_number='REG001', department=self.dept)
        self.enr1 = StudentAcademicEnrollment.objects.create(
            student=self.std_master1, academic_class=self.class_obj, roll_number='1', status='ENROLLED'
        )

        self.std_user2 = User.objects.create_user(username='std2', email='std2@test.edu', role=User.Role.STUDENT, first_name='Bob')
        self.std_master2 = StudentMaster.objects.create(user=self.std_user2, admission_number='ADM002', register_number='REG002', department=self.dept)
        self.enr2 = StudentAcademicEnrollment.objects.create(
            student=self.std_master2, academic_class=self.class_obj, roll_number='2', status='ENROLLED'
        )

    def test_daily_session_get_and_mark_success(self):
        self.client.force_authenticate(user=self.teacher_user)

        # 1. GET daily session
        res_get = self.client.get(f'/api/v1/attendance/daily-session/?academic_class_id={self.class_obj.id}&date=2026-11-04')
        self.assertEqual(res_get.status_code, status.HTTP_200_OK)
        self.assertEqual(len(res_get.data['records']), 2)
        self.assertEqual(res_get.data['class_info']['id'], self.class_obj.id)

        # 2. POST mark daily attendance
        payload = {
            'academic_class_id': self.class_obj.id,
            'date': '2026-11-04',
            'records': [
                {'enrollment_id': self.enr1.id, 'status': 'PRESENT', 'remarks': 'On time'},
                {'enrollment_id': self.enr2.id, 'status': 'ABSENT', 'remarks': 'Medical'}
            ]
        }
        res_post = self.client.post('/api/v1/attendance/daily-session/mark/', payload, format='json')
        self.assertEqual(res_post.status_code, status.HTTP_200_OK)

        # 3. Verify session in DB
        session = AttendanceSession.objects.filter(
            academic_class=self.class_obj, session_date='2026-11-04', session_type='CLASS_DAILY'
        ).first()
        self.assertIsNotNone(session)
        self.assertIsNone(session.assignment)
        self.assertIsNone(session.period_number)
        self.assertEqual(session.marked_by, self.teacher_user)

        # 4. Verify records
        rec1 = AttendanceRecord.objects.get(session=session, enrollment=self.enr1)
        self.assertEqual(rec1.status, 'PRESENT')
        self.assertEqual(rec1.remarks, 'On time')

        rec2 = AttendanceRecord.objects.get(session=session, enrollment=self.enr2)
        self.assertEqual(rec2.status, 'ABSENT')
        self.assertEqual(rec2.remarks, 'Medical')

    def test_unauthorized_teacher_cannot_mark_daily_session(self):
        self.client.force_authenticate(user=self.other_user)

        payload = {
            'academic_class_id': self.class_obj.id,
            'date': '2026-11-04',
            'records': [
                {'enrollment_id': self.enr1.id, 'status': 'PRESENT'}
            ]
        }
        res_post = self.client.post('/api/v1/attendance/daily-session/mark/', payload, format='json')
        self.assertEqual(res_post.status_code, status.HTTP_403_FORBIDDEN)
