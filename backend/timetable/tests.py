import datetime
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework import status

from accounts.models import CustomUser
from academics.models import (
    Department, Course, AcademicYear, AcademicClass, Subject,
    CourseBasket, CourseBasketItem
)
from faculty.models import TeacherProfile, TeacherAssignment
from students.models import (
    StudentMaster, StudentAcademicEnrollment, StudentSubjectEnrollment
)
from timetable.models import Classroom, PeriodDefinition, TimetableSlot
from timetable.services import TimetableConflictService


class TimetableModuleTests(TestCase):
    def setUp(self):
        now = timezone.now()

        # 1. Base Academic Structure
        self.academic_year = AcademicYear.objects.create(
            name="2026-2027",
            start_date=datetime.date(2026, 6, 1),
            end_date=datetime.date(2027, 4, 30),
            is_current=True
        )

        self.dept_bca = Department.objects.create(name="Computer Applications", code="BCA_TEST")
        self.dept_phy = Department.objects.create(name="Physics", code="PHY_TEST")

        self.course_bca = Course.objects.create(
            department=self.dept_bca,
            name="BCA",
            code="BCA_C",
            total_semesters=6
        )
        self.course_phy = Course.objects.create(
            department=self.dept_phy,
            name="BSc Physics",
            code="PHY_C",
            total_semesters=6
        )

        self.class_bca = AcademicClass.objects.create(
            course=self.course_bca,
            academic_year=self.academic_year,
            year_number=1,
            is_active=True
        )
        self.class_phy = AcademicClass.objects.create(
            course=self.course_phy,
            academic_year=self.academic_year,
            year_number=1,
            is_active=True
        )

        # 2. Periods & Rooms
        self.period_mon_1 = PeriodDefinition.objects.create(
            academic_year=self.academic_year,
            day_of_week=PeriodDefinition.DayOfWeek.MONDAY,
            period_number=1,
            start_time=datetime.time(9, 30),
            end_time=datetime.time(10, 30),
            name="Period 1"
        )
        self.period_mon_2 = PeriodDefinition.objects.create(
            academic_year=self.academic_year,
            day_of_week=PeriodDefinition.DayOfWeek.MONDAY,
            period_number=2,
            start_time=datetime.time(10, 30),
            end_time=datetime.time(11, 30),
            name="Period 2"
        )

        self.room_101 = Classroom.objects.create(room_number="R101", capacity=60)
        self.room_102 = Classroom.objects.create(room_number="R102", capacity=60)

        # 3. Faculty
        self.user_teacher_1 = CustomUser.objects.create_user(
            username="teacher_alan",
            email="alan@test.com",
            password="pass",
            role=CustomUser.Role.TEACHER
        )
        self.teacher_profile_1 = TeacherProfile.objects.create(
            user=self.user_teacher_1,
            department=self.dept_bca,
            employee_id="T_ALAN"
        )

        self.user_teacher_2 = CustomUser.objects.create_user(
            username="teacher_bob",
            email="bob@test.com",
            password="pass",
            role=CustomUser.Role.TEACHER
        )
        self.teacher_profile_2 = TeacherProfile.objects.create(
            user=self.user_teacher_2,
            department=self.dept_phy,
            employee_id="T_BOB"
        )

        # 4. Subjects
        self.sub_core_bca = Subject.objects.create(
            course=self.course_bca,
            name="Python Programming",
            code="BCA101",
            semester_number=1,
            credits=4,
            subject_type="THEORY",
            is_active=True
        )
        self.sub_core_phy = Subject.objects.create(
            course=self.course_phy,
            name="Classical Mechanics",
            code="PHY101",
            semester_number=1,
            credits=4,
            subject_type="THEORY",
            is_active=True
        )
        self.sub_minor_web = Subject.objects.create(
            course=self.course_bca,
            name="Web Technologies",
            code="BCA102",
            semester_number=1,
            credits=3,
            subject_type="THEORY",
            is_active=True
        )
        self.sub_minor_astro = Subject.objects.create(
            course=self.course_phy,
            name="Astronomy",
            code="PHY102",
            semester_number=1,
            credits=3,
            subject_type="THEORY",
            is_active=True
        )

        # 5. Core Teacher Assignments
        self.assign_core_bca = TeacherAssignment.objects.create(
            teacher=self.teacher_profile_1,
            academic_class=self.class_bca,
            subject=self.sub_core_bca,
            assigned_date=datetime.date.today(),
            is_active=True
        )
        self.assign_core_phy = TeacherAssignment.objects.create(
            teacher=self.teacher_profile_2,
            academic_class=self.class_phy,
            subject=self.sub_core_phy,
            assigned_date=datetime.date.today(),
            is_active=True
        )

        # 6. Course Baskets & Offerings
        self.basket_bca = CourseBasket.objects.create(
            academic_class=self.class_bca,
            name="Elective Basket 1",
            semester_number=1,
            registration_start=now,
            registration_end=now + datetime.timedelta(days=7),
            is_active=True
        )
        self.basket_item_web = CourseBasketItem.objects.create(
            course_basket=self.basket_bca,
            subject=self.sub_minor_web,
            paper_type="MINOR",
            is_active=True
        )
        self.assign_basket_web = TeacherAssignment.objects.create(
            teacher=self.teacher_profile_1,
            academic_class=self.class_bca,
            subject=self.sub_minor_web,
            course_basket_item=self.basket_item_web,
            assigned_date=datetime.date.today(),
            is_active=True
        )

        self.basket_phy = CourseBasket.objects.create(
            academic_class=self.class_phy,
            name="Physics Electives",
            semester_number=1,
            registration_start=now,
            registration_end=now + datetime.timedelta(days=7),
            is_active=True
        )
        self.basket_item_astro = CourseBasketItem.objects.create(
            course_basket=self.basket_phy,
            subject=self.sub_minor_astro,
            paper_type="MINOR",
            is_active=True
        )
        self.assign_basket_astro = TeacherAssignment.objects.create(
            teacher=self.teacher_profile_2,
            academic_class=self.class_phy,
            subject=self.sub_minor_astro,
            course_basket_item=self.basket_item_astro,
            assigned_date=datetime.date.today(),
            is_active=True
        )

    def test_teacher_clash_detection(self):
        """Teacher cannot be double booked in the same period."""
        TimetableSlot.objects.create(
            period=self.period_mon_1,
            slot_type=TimetableSlot.SlotType.CORE,
            academic_class=self.class_bca,
            teacher_assignment=self.assign_core_bca,
            classroom=self.room_101
        )

        conflicts = TimetableConflictService.check_conflicts(
            period=self.period_mon_1,
            teacher_assignment=self.assign_core_bca,
            slot_type=TimetableSlot.SlotType.CORE,
            academic_class=self.class_bca,
            classroom=self.room_102
        )
        self.assertTrue(any(c['type'] == 'TEACHER_CLASH' for c in conflicts))

    def test_room_clash_detection(self):
        """Two different lectures cannot occupy the same room in the same period."""
        TimetableSlot.objects.create(
            period=self.period_mon_1,
            slot_type=TimetableSlot.SlotType.CORE,
            academic_class=self.class_bca,
            teacher_assignment=self.assign_core_bca,
            classroom=self.room_101
        )

        conflicts = TimetableConflictService.check_conflicts(
            period=self.period_mon_1,
            teacher_assignment=self.assign_basket_astro,
            slot_type=TimetableSlot.SlotType.BASKET_ELECTIVE,
            academic_class=self.class_phy,
            course_basket_item=self.basket_item_astro,
            classroom=self.room_101
        )
        self.assertTrue(any(c['type'] == 'ROOM_CLASH' for c in conflicts))

    def test_parallel_basket_offerings_coexistence(self):
        """
        Two parallel basket offerings (Web Tech & Astronomy) can be scheduled
        at the same college-wide period if teachers, rooms, and students differ.
        """
        TimetableSlot.objects.create(
            period=self.period_mon_1,
            slot_type=TimetableSlot.SlotType.BASKET_ELECTIVE,
            academic_class=self.class_bca,
            teacher_assignment=self.assign_basket_web,
            course_basket_item=self.basket_item_web,
            course_category="MINOR",
            classroom=self.room_101
        )

        conflicts = TimetableConflictService.check_conflicts(
            period=self.period_mon_1,
            teacher_assignment=self.assign_basket_astro,
            slot_type=TimetableSlot.SlotType.BASKET_ELECTIVE,
            academic_class=self.class_phy,
            course_basket_item=self.basket_item_astro,
            classroom=self.room_102
        )
        self.assertEqual(len(conflicts), 0, "Parallel basket offerings should not conflict!")

    def test_student_driven_cross_department_clash(self):
        """
        If a Physics student enrolls in a basket paper offered to their cohort,
        scheduling a Core Physics lecture at that same period must trigger a clash.
        """
        user_student = CustomUser.objects.create_user(
            username="student_physics_alice",
            email="alice@phy.edu",
            password="pass",
            role=CustomUser.Role.STUDENT
        )
        student = StudentMaster.objects.create(
            user=user_student,
            department=self.dept_phy,
            admission_number="ADM_PHY_001",
            register_number="REG_PHY_001",
            admission_date=datetime.date(2026, 6, 1),
            emergency_contact="9876543210",
            academic_status="ACTIVE"
        )
        acad_enrollment = StudentAcademicEnrollment.objects.create(
            student=student,
            academic_class=self.class_phy,
            roll_number="PHY01",
            status='ENROLLED'
        )

        # Alice enrolls in the Astronomy elective offered to Physics cohort
        StudentSubjectEnrollment.objects.create(
            student_academic_enrollment=acad_enrollment,
            course_basket_item=self.basket_item_astro,
            status='REGISTERED'
        )

        # Basket elective lecture is scheduled in Room 101 with Alan
        assign_basket_alan = TeacherAssignment.objects.create(
            teacher=self.teacher_profile_1,
            academic_class=self.class_phy,
            subject=self.sub_minor_astro,
            course_basket_item=self.basket_item_astro,
            assigned_date=datetime.date.today(),
            is_active=True
        )
        TimetableSlot.objects.create(
            period=self.period_mon_1,
            slot_type=TimetableSlot.SlotType.BASKET_ELECTIVE,
            academic_class=self.class_phy,
            teacher_assignment=assign_basket_alan,
            course_basket_item=self.basket_item_astro,
            classroom=self.room_101
        )

        # Bob tries to schedule a Core Physics lecture (Classical Mechanics) in Room 102
        conflicts = TimetableConflictService.check_conflicts(
            period=self.period_mon_1,
            teacher_assignment=self.assign_core_phy,
            slot_type=TimetableSlot.SlotType.CORE,
            academic_class=self.class_phy,
            classroom=self.room_102
        )

        self.assertTrue(
            any(c['type'] == 'STUDENT_CORE_ELECTIVE_CLASH' for c in conflicts),
            "Expected STUDENT_CORE_ELECTIVE_CLASH due to cross-department enrollment!"
        )

    def test_student_unified_my_schedule_endpoint(self):
        """
        Student gets a merged timetable with their Core class slots + their chosen Basket slots.
        """
        user_student = CustomUser.objects.create_user(
            username="student_bca_john",
            email="john@bca.edu",
            password="pass",
            role=CustomUser.Role.STUDENT
        )
        student = StudentMaster.objects.create(
            user=user_student,
            department=self.dept_bca,
            admission_number="ADM_BCA_001",
            register_number="REG_BCA_001",
            admission_date=datetime.date(2026, 6, 1),
            emergency_contact="9876543211",
            academic_status="ACTIVE"
        )
        acad_enrollment = StudentAcademicEnrollment.objects.create(
            student=student,
            academic_class=self.class_bca,
            roll_number="BCA01",
            status='ENROLLED'
        )

        # John is BCA, so he enrolls in BCA's basket item (Web Technologies)
        StudentSubjectEnrollment.objects.create(
            student_academic_enrollment=acad_enrollment,
            course_basket_item=self.basket_item_web,
            status='REGISTERED'
        )

        # 1. Core BCA slot in Period 1
        TimetableSlot.objects.create(
            period=self.period_mon_1,
            slot_type=TimetableSlot.SlotType.CORE,
            academic_class=self.class_bca,
            teacher_assignment=self.assign_core_bca,
            classroom=self.room_101
        )

        # 2. Chosen Elective slot in Period 2
        TimetableSlot.objects.create(
            period=self.period_mon_2,
            slot_type=TimetableSlot.SlotType.BASKET_ELECTIVE,
            academic_class=self.class_bca,
            teacher_assignment=self.assign_basket_web,
            course_basket_item=self.basket_item_web,
            classroom=self.room_102
        )

        client = APIClient()
        client.force_authenticate(user=user_student)
        res = client.get('/api/v1/timetable/slots/my-schedule/')

        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.json()['count'], 2)
        slot_types = [item['slot_type'] for item in res.json()['schedule']]
        self.assertIn('CORE', slot_types)
        self.assertIn('BASKET_ELECTIVE', slot_types)