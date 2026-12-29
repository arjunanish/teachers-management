from datetime import date as dt_date
from decimal import Decimal

from django.test import TransactionTestCase
from rest_framework.test import APIClient

from academics.models import (
    AcademicClass,
    AcademicLevel,
    AcademicYear,
    Course,
    Department,
    DepartmentHODAssignment,
    McaAssessmentRecord,
    McaSchemeConfig,
    McaStudentEnrollment,
    McaStudentMarkRecord,
    Subject,
)
from academics.pg_mca_marks_views import (
    compute_mca_course_result,
    compute_mca_semester_summary,
    map_mca_percentage_to_grade,
)
from accounts.models import CustomUser
from faculty.models import TeacherAssignment, TeacherProfile
from students.models import (
    ParentProfile,
    ParentStudentLink,
    StudentAcademicEnrollment,
    StudentMaster,
)


class PgMcaMarksAndGradeMemorandumTests(TransactionTestCase):
    """
    Tests isolated PG MCA Marks Calculation, Subject Teacher CA/ESA Entry, and Semester Grade Memorandum:
      - Exact percentage -> Grade & GP mapping (O, A+, A, B+, B, C, D, F, Ab, CI)
      - Standard Theory/Lab/Mini Project combined >= 50% (+ optional separate CA/ESA min)
      - Semester 4 Dissertation (Max 200: CA 50 + ESA 150) separate >= 50% in BOTH CA & ESA
      - Semester 4 Comprehensive Viva (Max 50) >= 50%
      - MCA-SE-* Skill Enhancement / Audit / MOOC (P/F only, excluded from SGPA & graded credits, gates Semester PASSED)
      - Separated CA & ESA save preserving opposite score + Primary-only edit lock on shared Mix assignments
      - Strict RBAC & IDOR isolation across Principal, HOD, Class Teacher, Subject Teacher, Student, Parent, MBA/UG
    """

    def setUp(self):
        self.mca_dept = Department.objects.create(
            name='Master of Computer Applications',
            code='MCA',
            academic_level=AcademicLevel.PG,
            is_active=True,
        )
        self.mba_dept = Department.objects.create(
            name='Master of Business Administration',
            code='MBA',
            academic_level=AcademicLevel.PG,
            is_active=True,
        )

        self.pg_batch = AcademicYear.objects.create(
            name='2025-27',
            academic_level=AcademicLevel.PG,
            semester_count=4,
            start_date=dt_date(2025, 7, 1),
            end_date=dt_date(2027, 5, 31),
            is_current=True,
            is_archived=False,
        )
        self.mca_course = Course.objects.create(
            department=self.mca_dept,
            academic_level=AcademicLevel.PG,
            code='MCA',
            name='MCA PG',
            total_semesters=4,
        )
        self.mba_course = Course.objects.create(
            department=self.mba_dept,
            academic_level=AcademicLevel.PG,
            code='MBA',
            name='MBA PG',
            total_semesters=4,
        )

        self.principal = CustomUser.objects.create_user(
            username='mca_principal_tst',
            email='mcaprincipal@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.PRINCIPAL,
            account_status=CustomUser.AccountStatus.ACTIVE,
        )
        self.mca_hod = CustomUser.objects.create_user(
            username='mca_hod_tst',
            email='mcahod@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.HOD,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        DepartmentHODAssignment.objects.create(department=self.mca_dept, hod=self.mca_hod, is_active=True)
        TeacherProfile.objects.create(
            user=self.mca_hod,
            department=self.mca_dept,
            academic_level=AcademicLevel.PG,
            employee_id='MCAHOD99',
        )

        self.mba_hod = CustomUser.objects.create_user(
            username='mba_hod_tst_iso',
            email='mbahodiso2@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.HOD,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        DepartmentHODAssignment.objects.create(department=self.mba_dept, hod=self.mba_hod, is_active=True)

        self.ct_user = CustomUser.objects.create_user(
            username='mca_ct_tst',
            email='mcact@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.TEACHER,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        self.ct_profile = TeacherProfile.objects.create(
            user=self.ct_user,
            department=self.mca_dept,
            academic_level=AcademicLevel.PG,
            employee_id='MCACT01',
        )

        self.st_primary_user = CustomUser.objects.create_user(
            username='mca_st_primary',
            email='mcast1@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.TEACHER,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        self.st_primary = TeacherProfile.objects.create(
            user=self.st_primary_user,
            department=self.mca_dept,
            academic_level=AcademicLevel.PG,
            employee_id='MCAST01',
        )

        self.st_co_user = CustomUser.objects.create_user(
            username='mca_st_co',
            email='mcast2@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.TEACHER,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        self.st_co = TeacherProfile.objects.create(
            user=self.st_co_user,
            department=self.mca_dept,
            academic_level=AcademicLevel.PG,
            employee_id='MCAST02',
        )

        self.class_y1 = AcademicClass.objects.create(
            academic_year=self.pg_batch,
            course=self.mca_course,
            class_teacher=self.ct_profile,
            year_number=1,
            academic_level=AcademicLevel.PG,
            active_semester=2,
            active_semesters=[1, 2],
            is_active=True,
        )
        self.class_y2 = AcademicClass.objects.create(
            academic_year=self.pg_batch,
            course=self.mca_course,
            class_teacher=self.ct_profile,
            year_number=2,
            academic_level=AcademicLevel.PG,
            active_semester=4,
            active_semesters=[3, 4],
            is_active=True,
        )

        self.stu1_user = CustomUser.objects.create_user(
            username='mca_stu_a',
            email='mcastua@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.STUDENT,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        self.stu1 = StudentMaster.objects.create(
            user=self.stu1_user,
            admission_number='MCA2501',
            register_number='UKMCA2501',
            department=self.mca_dept,
            course=self.mca_course,
            is_approved=True,
            academic_status=StudentMaster.AcademicStatus.ACTIVE,
        )
        StudentAcademicEnrollment.objects.create(
            student=self.stu1,
            academic_class=self.class_y1,
            roll_number='MCA01',
            status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
        )
        StudentAcademicEnrollment.objects.create(
            student=self.stu1,
            academic_class=self.class_y2,
            roll_number='MCA01',
            status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
        )

        self.stu2_user = CustomUser.objects.create_user(
            username='mca_stu_b',
            email='mcastub@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.STUDENT,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        self.stu2 = StudentMaster.objects.create(
            user=self.stu2_user,
            admission_number='MCA2502',
            register_number='UKMCA2502',
            department=self.mca_dept,
            course=self.mca_course,
            is_approved=True,
            academic_status=StudentMaster.AcademicStatus.ACTIVE,
        )
        StudentAcademicEnrollment.objects.create(
            student=self.stu2,
            academic_class=self.class_y1,
            roll_number='MCA02',
            status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
        )

        self.mba_stu_user = CustomUser.objects.create_user(
            username='mba_stu_iso_chk',
            email='mbastuisochk@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.STUDENT,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        self.mba_stu = StudentMaster.objects.create(
            user=self.mba_stu_user,
            admission_number='MBA2599',
            register_number='UKMBA2599',
            department=self.mba_dept,
            course=self.mba_course,
            is_approved=True,
            academic_status=StudentMaster.AcademicStatus.ACTIVE,
        )

        self.parent1_user = CustomUser.objects.create_user(
            username='mca_parent_1',
            email='mcaparent1@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.PARENT,
            account_status=CustomUser.AccountStatus.ACTIVE,
        )
        self.parent1 = ParentProfile.objects.create(user=self.parent1_user, alternate_phone='9876543210')
        ParentStudentLink.objects.create(
            parent=self.parent1,
            student=self.stu1,
            relationship_type='GUARDIAN',
            is_primary_contact=True,
        )

        # Sem 1 Subjects: 2 Core graded + 1 MCA-SE-1 pass/fail
        self.s1_sub1 = Subject.objects.create(
            course=self.mca_course,
            semester_number=1,
            code='MCA101',
            name='Mathematical Foundations',
            subject_type=Subject.SubjectType.THEORY,
            credits=4,
        )
        self.s1_sub2 = Subject.objects.create(
            course=self.mca_course,
            semester_number=1,
            code='MCA102',
            name='Advanced Data Structures',
            subject_type=Subject.SubjectType.PRACTICAL,
            credits=3,
        )
        self.s1_se = Subject.objects.create(
            course=self.mca_course,
            semester_number=1,
            code='MCA-SE-01',
            name='Technical Communication Skill Enhancement',
            subject_type=Subject.SubjectType.SEMINAR,
            evaluation_type=Subject.EvaluationType.MOOC_PASS_ONLY,
            credits=2,
        )
        self.s1_scheme = McaSchemeConfig.objects.create(
            department=self.mca_dept,
            academic_year=self.pg_batch,
            semester=1,
            paper_types={
                str(self.s1_sub1.id): 'CORE',
                str(self.s1_sub2.id): 'CORE',
                str(self.s1_se.id): 'SKILL_ENHANCEMENT',
            },
        )
        self.s1_scheme.subjects.add(self.s1_sub1, self.s1_sub2, self.s1_se)

        # Sem 4 Subjects: Dissertation (50 + 150 = 200) + Comprehensive Viva (50)
        self.s4_diss = Subject.objects.create(
            course=self.mca_course,
            semester_number=4,
            code='MCA401',
            name='Major Dissertation Work',
            subject_type=Subject.SubjectType.PROJECT,
            credits=12,
        )
        self.s4_viva = Subject.objects.create(
            course=self.mca_course,
            semester_number=4,
            code='MCA402',
            name='Comprehensive Course Viva',
            subject_type=Subject.SubjectType.THEORY,
            credits=4,
        )
        self.s4_scheme = McaSchemeConfig.objects.create(
            department=self.mca_dept,
            academic_year=self.pg_batch,
            semester=4,
            paper_types={
                str(self.s4_diss.id): 'DISSERTATION',
                str(self.s4_viva.id): 'VIVA',
            },
        )
        self.s4_scheme.subjects.add(self.s4_diss, self.s4_viva)

        # Shared Mix assignment on s1_sub1: st_primary (primary=True), st_co (primary=False)
        self.ta_primary = TeacherAssignment.objects.create(
            teacher=self.st_primary,
            subject=self.s1_sub1,
            academic_class=self.class_y1,
            is_primary=True,
            is_sharing=True,
            approval_status='APPROVED',
            is_active=True,
        )
        self.ta_co = TeacherAssignment.objects.create(
            teacher=self.st_co,
            subject=self.s1_sub1,
            academic_class=self.class_y1,
            is_primary=False,
            is_sharing=True,
            approval_status='APPROVED',
            is_active=True,
        )
        self.ta_diss = TeacherAssignment.objects.create(
            teacher=self.st_primary,
            subject=self.s4_diss,
            academic_class=self.class_y2,
            is_primary=True,
            approval_status='APPROVED',
            is_active=True,
        )
        self.ta_se = TeacherAssignment.objects.create(
            teacher=self.st_primary,
            subject=self.s1_se,
            academic_class=self.class_y1,
            is_primary=True,
            approval_status='APPROVED',
            is_active=True,
        )

    def test_exact_grade_boundaries_and_special_modes(self):
        cases = [
            (100, 'O', Decimal('10.00')),
            (90, 'O', Decimal('10.00')),
            (89.99, 'A+', Decimal('9.00')),
            (85, 'A+', Decimal('9.00')),
            (84.99, 'A', Decimal('8.50')),
            (80, 'A', Decimal('8.50')),
            (79.99, 'B+', Decimal('8.00')),
            (70, 'B+', Decimal('8.00')),
            (69.99, 'B', Decimal('7.00')),
            (60, 'B', Decimal('7.00')),
            (59.99, 'C', Decimal('6.00')),
            (55, 'C', Decimal('6.00')),
            (54.99, 'D', Decimal('5.00')),
            (50, 'D', Decimal('5.00')),
            (49.99, 'F', Decimal('0.00')),
        ]
        for pct, exp_grade, exp_gp in cases:
            g, gp = map_mca_percentage_to_grade(pct)
            self.assertEqual(g, exp_grade, f"pct={pct}")
            self.assertEqual(gp, exp_gp, f"pct={pct}")

        # Absent & CI
        res_ab = compute_mca_course_result(paper_mode='STANDARD', ca_marks=40, ese_marks=0, is_absent=True)
        self.assertEqual((res_ab['grade'], res_ab['grade_point'], res_ab['result']), ('Ab', Decimal('0.00'), 'Ab'))

        res_ci = compute_mca_course_result(paper_mode='STANDARD', ca_marks=40, ese_marks=0, is_incomplete=True)
        self.assertEqual((res_ci['grade'], res_ci['grade_point'], res_ci['result']), ('CI', Decimal('0.00'), 'CI'))

        # Dissertation separate >= 50% in BOTH CA (50) & ESA (150):
        # CA = 20 (< 25) and ESA = 140 => 160/200 = 80% combined, yet FAILS CA minimum!
        diss_fail_ca = compute_mca_course_result(
            paper_mode='DISSERTATION',
            ca_marks=Decimal('20'),
            ese_marks=Decimal('140'),
            ca_max=Decimal('50'),
            ese_max=Decimal('150'),
        )
        self.assertEqual(diss_fail_ca['result'], 'F')
        self.assertEqual(diss_fail_ca['grade'], 'F')
        self.assertEqual(diss_fail_ca['grade_point'], Decimal('0.00'))

        # CA = 45 and ESA = 60 (< 75) => FAILS ESA minimum!
        diss_fail_ese = compute_mca_course_result(
            paper_mode='DISSERTATION',
            ca_marks=Decimal('45'),
            ese_marks=Decimal('60'),
            ca_max=Decimal('50'),
            ese_max=Decimal('150'),
        )
        self.assertEqual(diss_fail_ese['result'], 'F')

        # CA = 25 (50%) and ESA = 75 (50%) => PASSES (50% -> D / 5.00)
        diss_pass = compute_mca_course_result(
            paper_mode='DISSERTATION',
            ca_marks=Decimal('25'),
            ese_marks=Decimal('75'),
            ca_max=Decimal('50'),
            ese_max=Decimal('150'),
        )
        self.assertEqual(diss_pass['result'], 'P')
        self.assertEqual(diss_pass['grade'], 'D')
        self.assertEqual(diss_pass['grade_point'], Decimal('5.00'))

        # S4 Comprehensive Viva (Max 50): 25 -> P, 24 -> F
        viva_pass = compute_mca_course_result(
            paper_mode='VIVA', ca_marks=None, ese_marks=Decimal('45'), ca_max=Decimal('0'), ese_max=Decimal('50')
        )
        self.assertEqual((viva_pass['grade'], viva_pass['result']), ('O', 'P'))
        viva_fail = compute_mca_course_result(
            paper_mode='VIVA', ca_marks=None, ese_marks=Decimal('24'), ca_max=Decimal('0'), ese_max=Decimal('50')
        )
        self.assertEqual((viva_fail['grade'], viva_fail['result']), ('F', 'F'))

        # MCA-SE-* excluded from SGPA, yet gates Semester PASSED
        summary_fail_se = compute_mca_semester_summary(
            graded_courses=[
                {'credits': 4, 'grade_point': 10.0, 'result': 'P'},
                {'credits': 3, 'grade_point': 8.0, 'result': 'P'},
            ],
            skill_enhancement_courses=[{'credits': 2, 'grade_point': None, 'result': 'F'}],
        )
        # SGPA = (4*10 + 3*8) / (4+3) = 64 / 7 = 9.14 (SE credits NOT included!)
        self.assertEqual(summary_fail_se['total_credits'], 7)
        self.assertEqual(summary_fail_se['sgpa'], 9.14)
        self.assertEqual(summary_fail_se['semester_status'], 'Semester FAILED')

        summary_pass_se = compute_mca_semester_summary(
            graded_courses=[
                {'credits': 4, 'grade_point': 10.0, 'result': 'P'},
                {'credits': 3, 'grade_point': 8.0, 'result': 'P'},
            ],
            skill_enhancement_courses=[{'credits': 2, 'grade_point': None, 'result': 'P'}],
        )
        self.assertEqual(summary_pass_se['total_credits'], 7)
        self.assertEqual(summary_pass_se['sgpa'], 9.14)
        self.assertEqual(summary_pass_se['semester_status'], 'Semester PASSED')

    def test_separated_ca_esa_and_primary_mix_lock(self):
        client = APIClient()

        # Co-teacher blocked from saving marks (Mix Primary-only)
        client.force_authenticate(user=self.st_co_user)
        resp_co = client.post(
            '/api/pg/mca/marks/',
            {
                'assignment_id': self.ta_co.id,
                'entry_mode': 'CA',
                'status': 'DRAFT',
                'entries': [{'student_id': str(self.stu1.id), 'ca_marks': 42}],
            },
            format='json',
        )
        self.assertEqual(resp_co.status_code, 403)

        # Primary teacher saves CA Draft first (42/50)
        client.force_authenticate(user=self.st_primary_user)
        resp_ca = client.post(
            '/api/pg/mca/marks/',
            {
                'assignment_id': self.ta_primary.id,
                'entry_mode': 'CA',
                'status': 'SUBMITTED',
                'entries': [{'student_id': str(self.stu1.id), 'ca_marks': 42}],
            },
            format='json',
        )
        self.assertEqual(resp_ca.status_code, 200)

        # Primary teacher now saves ESA (84/100) with entry_mode='ESA' -> CA 42 MUST be preserved!
        resp_esa = client.post(
            '/api/pg/mca/marks/',
            {
                'assignment_id': self.ta_primary.id,
                'entry_mode': 'ESA',
                'status': 'SUBMITTED',
                'entries': [{'student_id': str(self.stu1.id), 'ese_marks': 84}],
            },
            format='json',
        )
        self.assertEqual(resp_esa.status_code, 200)

        rec = McaStudentMarkRecord.objects.get(student=self.stu1, subject=self.s1_sub1, semester=1)
        self.assertEqual(rec.ca_marks, Decimal('42'))
        self.assertEqual(rec.ese_marks, Decimal('84'))
        self.assertEqual(rec.total_marks, Decimal('126'))  # 126/150 = 84% -> A (8.50)
        self.assertEqual(rec.percentage, Decimal('84.00'))
        self.assertEqual(rec.grade, 'A')
        self.assertEqual(rec.grade_point, Decimal('8.50'))
        self.assertEqual(rec.result_status, 'P')

        # Save remaining Sem 1 graded course (s1_sub2) + MCA-SE-01 (Pass)
        McaStudentMarkRecord.objects.create(
            student=self.stu1,
            subject=self.s1_sub2,
            academic_class=self.class_y1,
            scheme=self.s1_scheme,
            semester=1,
            paper_mode=McaStudentMarkRecord.PaperMode.STANDARD,
            ca_max=Decimal('50'),
            ese_max=Decimal('100'),
            ca_marks=Decimal('45'),
            ese_marks=Decimal('90'),  # 135/150 = 90% -> O (10.00)
            status='SUBMITTED',
        )
        resp_se = client.post(
            '/api/pg/mca/marks/',
            {
                'assignment_id': self.ta_se.id,
                'entry_mode': 'ALL',
                'status': 'SUBMITTED',
                'entries': [{'student_id': str(self.stu1.id), 'skill_result': 'P'}],
            },
            format='json',
        )
        self.assertEqual(resp_se.status_code, 200)

        # Verify Full Memorandum payload via /api/pg/mca/results/<student_id>/<semester>/
        client.force_authenticate(user=self.mca_hod)
        res = client.get(f'/api/pg/mca/results/{self.stu1.id}/1/')
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertIn('student_info', data)
        self.assertEqual(len(data['graded_courses']), 2)
        self.assertEqual(len(data['skill_enhancement_courses']), 1)
        self.assertEqual(data['total_credits'], 7)  # 4 + 3 (SE 2 credits excluded!)
        # SGPA = (4*8.5 + 3*10.0) / 7 = 64 / 7 = 9.14
        self.assertEqual(data['sgpa'], 9.14)
        self.assertEqual(data['semester_status'], 'Semester PASSED')

    def test_role_scoped_rbac_and_idor_on_mca_results(self):
        client = APIClient()

        # Student sees own result -> 200; Student requesting sibling stu2 -> 403
        client.force_authenticate(user=self.stu1_user)
        self.assertEqual(client.get(f'/api/pg/mca/results/{self.stu1.id}/1/').status_code, 200)
        self.assertEqual(client.get(f'/api/pg/mca/results/{self.stu2.id}/1/').status_code, 403)

        # Linked Parent sees stu1 -> 200; unlinked stu2 -> 403
        client.force_authenticate(user=self.parent1_user)
        self.assertEqual(client.get(f'/api/pg/mca/results/{self.stu1.id}/1/').status_code, 200)
        self.assertEqual(client.get(f'/api/pg/mca/results/{self.stu2.id}/1/').status_code, 403)

        # Principal & Class Teacher see full semester courses -> 200
        client.force_authenticate(user=self.principal)
        self.assertEqual(client.get(f'/api/pg/mca/results/{self.stu1.id}/1/').status_code, 200)
        client.force_authenticate(user=self.ct_user)
        self.assertEqual(client.get(f'/api/pg/mca/results/{self.stu1.id}/1/').status_code, 200)

        # Subject Teacher with scope=subject_teacher sees strictly assigned subjects
        client.force_authenticate(user=self.st_primary_user)
        st_res = client.get(f'/api/pg/mca/results/{self.stu1.id}/1/?scope=subject_teacher')
        self.assertEqual(st_res.status_code, 200)
        self.assertTrue(st_res.json()['is_partial_subject_teacher_view'])

        # Cross-dept MBA HOD & MBA student rejected -> 403
        client.force_authenticate(user=self.mba_hod)
        self.assertEqual(client.get(f'/api/pg/mca/results/{self.stu1.id}/1/').status_code, 403)
        client.force_authenticate(user=self.mca_hod)
        self.assertEqual(client.get(f'/api/pg/mca/results/{self.mba_stu.id}/1/').status_code, 403)

    def test_s4_dissertation_dual_minimum_and_viva_via_api(self):
        client = APIClient()
        client.force_authenticate(user=self.st_primary_user)

        # Enter Dissertation CA = 20/50 (40% < 50%) and ESA = 140/150 (93.3%) -> 160/200 = 80%, yet FAILS dual >= 50%!
        r_diss_ca = client.post(
            '/api/pg/mca/marks/',
            {
                'assignment_id': self.ta_diss.id,
                'semester': 4,
                'entry_mode': 'CA',
                'status': 'SUBMITTED',
                'entries': [{'student_id': str(self.stu1.id), 'ca_marks': 20}],
            },
            format='json',
        )
        self.assertEqual(r_diss_ca.status_code, 200)
        r_diss_esa = client.post(
            '/api/pg/mca/marks/',
            {
                'assignment_id': self.ta_diss.id,
                'semester': 4,
                'entry_mode': 'ESA',
                'status': 'SUBMITTED',
                'entries': [{'student_id': str(self.stu1.id), 'ese_marks': 140}],
            },
            format='json',
        )
        self.assertEqual(r_diss_esa.status_code, 200)

        McaStudentMarkRecord.objects.create(
            student=self.stu1,
            subject=self.s4_viva,
            academic_class=self.class_y2,
            scheme=self.s4_scheme,
            semester=4,
            paper_mode=McaStudentMarkRecord.PaperMode.VIVA,
            ca_max=Decimal('0'),
            ese_max=Decimal('50'),
            ese_marks=Decimal('45'),  # 90% -> O / 10.00 / P
            status='SUBMITTED',
        )

        client.force_authenticate(user=self.mca_hod)
        res_fail = client.get(f'/api/pg/mca/results/{self.stu1.id}/4/')
        self.assertEqual(res_fail.status_code, 200)
        d_fail = res_fail.json()
        self.assertEqual(d_fail['semester_status'], 'Semester FAILED')
        diss_row = next(c for c in d_fail['graded_courses'] if c['course_code'] == 'MCA401')
        self.assertEqual((diss_row['result'], diss_row['grade'], diss_row['grade_point']), ('F', 'F', 0.0))

        # Fix CA to 40/50 (80%) + ESA 140/150 (93.3%) -> 180/200 = 90% -> O (10.00) -> Semester PASSED
        client.force_authenticate(user=self.st_primary_user)
        r_diss_fix = client.post(
            '/api/pg/mca/marks/',
            {
                'assignment_id': self.ta_diss.id,
                'semester': 4,
                'entry_mode': 'CA',
                'status': 'SUBMITTED',
                'entries': [{'student_id': str(self.stu1.id), 'ca_marks': 40}],
            },
            format='json',
        )
        self.assertEqual(r_diss_fix.status_code, 200)

        client.force_authenticate(user=self.mca_hod)
        res_pass = client.get(f'/api/pg/mca/results/{self.stu1.id}/4/')
        self.assertEqual(res_pass.status_code, 200)
        d_pass = res_pass.json()
        self.assertEqual(d_pass['semester_status'], 'Semester PASSED')
        self.assertEqual(d_pass['total_credits'], 16)
        self.assertEqual(d_pass['sgpa'], 10.0)

    def test_direct_mca_registration_sync_student_and_class_teacher(self):
        client = APIClient()

        # Student sees HOD Department Basket subjects for Semester 1 without Major/Minor
        client.force_authenticate(user=self.stu1_user)
        opts_stu = client.get('/api/pg/mca/registration-options/?semester=1')
        self.assertEqual(opts_stu.status_code, 200)
        body = opts_stu.json()
        self.assertFalse(body['has_major_minor'])
        scheme_codes = [c['code'] for c in body['scheme']['courses']]
        self.assertEqual(scheme_codes, ['MCA-SE-01', 'MCA101', 'MCA102'])

        # Student submits direct registration
        reg_stu = client.post(
            '/api/pg/mca/register/',
            {
                'semester': 1,
                'selected_subject_ids': [self.s1_sub1.id, self.s1_sub2.id, self.s1_se.id],
            },
            format='json',
        )
        self.assertEqual(reg_stu.status_code, 200)
        self.assertEqual(
            McaStudentEnrollment.objects.filter(student=self.stu1, scheme=self.s1_scheme).count(),
            1,
        )

        # Class Teacher immediately sees stu1 Registered on the exact same McaStudentEnrollment
        client.force_authenticate(user=self.ct_user)
        ct_opts = client.get('/api/pg/mca/registration-options/?semester=1')
        self.assertEqual(ct_opts.status_code, 200)
        roster = {r['student_id']: r for r in ct_opts.json()['roster']}
        self.assertEqual(roster[str(self.stu1.id)]['status'], 'Registered')
        self.assertEqual(roster[str(self.stu2.id)]['status'], 'Pending')

        # Class Teacher registers stu2 directly on the shared enrollment model
        ct_reg = client.post(
            '/api/pg/mca/register/',
            {
                'student_id': str(self.stu2.id),
                'semester': 1,
                'selected_subject_ids': [self.s1_sub1.id, self.s1_sub2.id],
            },
            format='json',
        )
        self.assertEqual(ct_reg.status_code, 200)

        # Student 2 immediately sees Registered when querying their portal
        client.force_authenticate(user=self.stu2_user)
        stu2_opts = client.get('/api/pg/mca/registration-options/?semester=1')
        self.assertEqual(stu2_opts.status_code, 200)
        self.assertTrue(stu2_opts.json()['semester_registrations']['1']['is_registered'])

        # Principal is strictly read-only on /api/pg/mca/register/ -> 403
        client.force_authenticate(user=self.principal)
        self.assertEqual(
            client.post('/api/pg/mca/register/', {'student_id': str(self.stu1.id), 'semester': 1}, format='json').status_code,
            403,
        )
        # Non-MCA student rejected -> 403
        client.force_authenticate(user=self.mba_stu_user)
        self.assertEqual(client.get('/api/pg/mca/registration-options/?semester=1').status_code, 403)

    def test_consolidated_progress_report_single_source_and_rbac(self):
        client = APIClient()

        # Enter Sem 1 graded + SE marks
        McaStudentMarkRecord.objects.create(
            student=self.stu1,
            subject=self.s1_sub1,
            academic_class=self.class_y1,
            scheme=self.s1_scheme,
            semester=1,
            ca_max=Decimal('50'),
            ese_max=Decimal('100'),
            ca_marks=Decimal('45'),
            ese_marks=Decimal('90'),  # 135/150 = 90% -> O / 10.00
            exam_type='R',
            exam_month_year='Nov 2025',
            status='SUBMITTED',
        )
        McaStudentMarkRecord.objects.create(
            student=self.stu1,
            subject=self.s1_sub2,
            academic_class=self.class_y1,
            scheme=self.s1_scheme,
            semester=1,
            ca_max=Decimal('50'),
            ese_max=Decimal('100'),
            ca_marks=Decimal('40'),
            ese_marks=Decimal('80'),  # 120/150 = 80% -> A / 8.50
            exam_type='R',
            exam_month_year='Nov 2025',
            status='SUBMITTED',
        )
        McaStudentMarkRecord.objects.create(
            student=self.stu1,
            subject=self.s1_se,
            academic_class=self.class_y1,
            scheme=self.s1_scheme,
            semester=1,
            paper_mode=McaStudentMarkRecord.PaperMode.SKILL_ENHANCEMENT,
            ca_max=Decimal('0'),
            ese_max=Decimal('0'),
            skill_result='P',
            exam_type='R',
            exam_month_year='Nov 2025',
            status='SUBMITTED',
        )

        # Verify single source of truth parity for Student, Linked Parent, HOD, Principal
        for actor, url in [
            (self.stu1_user, '/api/pg/mca/progress-report/'),
            (self.parent1_user, f'/api/pg/mca/progress-report/{self.stu1.id}/'),
            (self.mca_hod, f'/api/pg/mca/progress-report/{self.stu1.id}/'),
            (self.principal, f'/api/pg/mca/progress-report/{self.stu1.id}/'),
        ]:
            client.force_authenticate(user=actor)
            res = client.get(url)
            self.assertEqual(res.status_code, 200)
            payload = res.json()
            cons = payload['consolidated']
            sem1 = payload['semesters'][0]
            # S1 obtained = 135 + 120 = 255 / 300; credits = 4 + 3 = 7 (SE excluded!)
            # SGPA = (4*10.0 + 3*8.5) / 7 = 65.5 / 7 = 9.36
            self.assertEqual(sem1['obtained_total'], 255)
            self.assertEqual(sem1['total_credits'], 7)
            self.assertEqual(sem1['sgpa'], 9.36)
            self.assertEqual(sem1['semester_status'], 'Semester PASSED')
            self.assertEqual(cons['obtained_total'], sum(s['obtained_total'] or 0 for s in payload['semesters']))
            self.assertEqual(cons['obtained_total'], 255)
            self.assertEqual(cons['max_total'], sum(s['max_total'] for s in payload['semesters']))
            self.assertEqual(cons['total_credits'], sum(s['total_credits'] for s in payload['semesters']))
            self.assertEqual(cons['total_credits'], 23)  # S1 (7) + S4 configured (16), SE excluded
            self.assertEqual(cons['evaluated_credits'], 7)  # Only S1 has evaluated graded marks
            self.assertEqual(cons['cgpa'], 9.36)
            self.assertEqual(cons['completed_semesters_count'], 1)
            self.assertEqual(sem1['graded_courses'][0]['exam_type'], 'R')
            self.assertEqual(sem1['graded_courses'][0]['exam_month_year'], 'Nov 2025')

        # Cross-child IDOR blocked for Parent -> 403
        client.force_authenticate(user=self.parent1_user)
        self.assertEqual(client.get(f'/api/pg/mca/progress-report/{self.stu2.id}/').status_code, 403)

        # Subject Teacher sees strictly assigned subjects only
        client.force_authenticate(user=self.st_primary_user)
        st_res = client.get(f'/api/pg/mca/progress-report/{self.stu1.id}/?scope=subject_teacher')
        self.assertEqual(st_res.status_code, 200)
        self.assertTrue(st_res.json()['is_subject_teacher_scoped'])

    def test_mca_registration_syncs_subject_teacher_workspace_mix_roster_marks_hod_and_principal(self):
        client = APIClient()

        # Assign s1_sub2 to st_primary via /api/pg/mca/allocations/ so TeacherAssignment + CourseBasketItem exist cleanly
        client.force_authenticate(user=self.mca_hod)
        alloc = client.post(
            '/api/pg/mca/allocations/',
            {
                'scheme_id': self.s1_scheme.id,
                'allocations': [
                    {
                        'subject_id': self.s1_sub1.id,
                        'teacher_ids': [self.st_primary.id, self.st_co.id],
                        'primary_teacher_id': self.st_primary.id,
                    },
                    {
                        'subject_id': self.s1_sub2.id,
                        'teacher_ids': [self.st_primary.id],
                        'primary_teacher_id': self.st_primary.id,
                    },
                    {
                        'subject_id': self.s1_se.id,
                        'teacher_ids': [self.st_primary.id],
                        'primary_teacher_id': self.st_primary.id,
                    },
                ],
            },
            format='json',
        )
        self.assertEqual(alloc.status_code, 200)

        # Register stu1 for [s1_sub1, s1_se] (and explicitly omit s1_sub2)
        client.force_authenticate(user=self.stu1_user)
        reg = client.post(
            '/api/pg/mca/register/',
            {
                'semester': 1,
                'selected_subject_ids': [self.s1_sub1.id, self.s1_se.id],
            },
            format='json',
        )
        self.assertEqual(reg.status_code, 200)

        ta_sub1_pri = TeacherAssignment.objects.get(
            academic_class=self.class_y1, subject=self.s1_sub1, teacher=self.st_primary, is_active=True
        )
        ta_sub1_co = TeacherAssignment.objects.get(
            academic_class=self.class_y1, subject=self.s1_sub1, teacher=self.st_co, is_active=True
        )
        ta_sub2 = TeacherAssignment.objects.get(
            academic_class=self.class_y1, subject=self.s1_sub2, teacher=self.st_primary, is_active=True
        )

        # Both Primary AND Mix Co-Teacher see stu1 in Workspace & Attendance Roster for s1_sub1
        for actor, ta in [(self.st_primary_user, ta_sub1_pri), (self.st_co_user, ta_sub1_co)]:
            client.force_authenticate(user=actor)
            ws = client.get(f'/api/v1/faculty/assignments/{ta.id}/workspace/')
            self.assertEqual(ws.status_code, 200)
            self.assertIn(str(self.stu1.id), {str(r['student_id']) for r in ws.data['roster']})

            sr = client.get(f'/api/v1/attendance/sessions/subject-roster/?assignment_id={ta.id}')
            self.assertEqual(sr.status_code, 200)
            self.assertIn(str(self.stu1.id), {str(r.get('student_uuid') or r.get('student_id')) for r in sr.data['roster']})

        # Primary Subject Teacher marks grid includes stu1 for registered s1_sub1, excludes stu1 for omitted s1_sub2
        client.force_authenticate(user=self.st_primary_user)
        mk1 = client.get(f'/api/pg/mca/marks/?assignment_id={ta_sub1_pri.id}&semester=1')
        self.assertEqual(mk1.status_code, 200)
        self.assertIn(str(self.stu1.id), {str(r['student_id']) for r in mk1.data['students']})

        mk2 = client.get(f'/api/pg/mca/marks/?assignment_id={ta_sub2.id}&semester=1')
        self.assertEqual(mk2.status_code, 200)
        self.assertNotIn(str(self.stu1.id), {str(r['student_id']) for r in mk2.data['students']})

        # HOD & Principal both see stu1 Registered in /api/pg/mca/registration-options/ & /api/pg/mca/progress-students/
        for lead_user in (self.mca_hod, self.principal):
            client.force_authenticate(user=lead_user)
            ropts = client.get(f'/api/pg/mca/registration-options/?semester=1&department_id={self.mca_dept.id}')
            self.assertEqual(ropts.status_code, 200)
            r_map = {r['student_id']: r['status'] for r in ropts.data['roster']}
            self.assertEqual(r_map[str(self.stu1.id)], 'Registered')

            ps = client.get('/api/pg/mca/progress-students/')
            self.assertEqual(ps.status_code, 200)
            self.assertIn(str(self.stu1.id), {s['student_id'] for s in ps.data['students']})

    def test_pg_mca_roster_endpoint_primary_mix_and_cohort_completeness(self):
        client = APIClient()

        # Primary and Mix Co-Teacher BOTH receive the complete enrolled cohort on /api/pg/mca/roster/
        for actor, ta, expect_edit in [
            (self.st_primary_user, self.ta_primary, True),
            (self.st_co_user, self.ta_co, False),
        ]:
            client.force_authenticate(user=actor)
            res = client.get(f'/api/pg/mca/roster/?assignment_id={ta.id}')
            self.assertEqual(res.status_code, 200)
            data = res.json()
            ids = {str(r['student_id']) for r in data['roster']}
            self.assertIn(str(self.stu1.id), ids)
            self.assertIn(str(self.stu2.id), ids)
            self.assertEqual(len(ids), 2)
            self.assertEqual(data['can_edit_marks'], expect_edit)

        # MBA HOD cannot query PG MCA roster -> 403
        client.force_authenticate(user=self.mba_hod)
        forbidden = client.get(f'/api/pg/mca/roster/?assignment_id={self.ta_primary.id}')
        self.assertEqual(forbidden.status_code, 403)

    def test_pg_mca_absent_flag_preserves_ca_and_esa_marks(self):
        client = APIClient()
        client.force_authenticate(user=self.st_primary_user)

        # Save numeric CA = 40 and ESA = 80
        r_ca = client.post(
            '/api/pg/mca/marks/',
            {
                'assignment_id': self.ta_primary.id,
                'entry_mode': 'CA',
                'status': 'DRAFT',
                'entries': [{'student_id': str(self.stu1.id), 'ca_marks': 40, 'is_absent': False}],
            },
            format='json',
        )
        self.assertEqual(r_ca.status_code, 200)

        r_esa = client.post(
            '/api/pg/mca/marks/',
            {
                'assignment_id': self.ta_primary.id,
                'entry_mode': 'ESA',
                'status': 'DRAFT',
                'entries': [{'student_id': str(self.stu1.id), 'ese_marks': 80, 'is_absent': False}],
            },
            format='json',
        )
        self.assertEqual(r_esa.status_code, 200)

        # Toggle Absent on CA tab with preserve_when_absent=True -> ca_marks=40 & ese_marks=80 preserved!
        r_abs = client.post(
            '/api/pg/mca/marks/',
            {
                'assignment_id': self.ta_primary.id,
                'entry_mode': 'CA',
                'status': 'SUBMITTED',
                'entries': [
                    {
                        'student_id': str(self.stu1.id),
                        'is_absent': True,
                        'preserve_when_absent': True,
                    }
                ],
            },
            format='json',
        )
        self.assertEqual(r_abs.status_code, 200)

        rec = McaStudentMarkRecord.objects.get(student=self.stu1, subject=self.s1_sub1, semester=1)
        self.assertTrue(rec.is_absent)
        self.assertEqual(rec.ca_marks, Decimal('40'))
        self.assertEqual(rec.ese_marks, Decimal('80'))

    def test_pg_mca_assessments_assignments_and_model_exam_lifecycle(self):
        client = APIClient()

        # Co-teacher can READ assessments (can_edit_marks=False) but cannot POST/DELETE
        client.force_authenticate(user=self.st_co_user)
        co_get = client.get(f'/api/pg/mca/assessments/?assignment_id={self.ta_co.id}&kind=ASSIGNMENT')
        self.assertEqual(co_get.status_code, 200)
        self.assertFalse(co_get.json()['permissions']['can_edit_marks'])

        co_post = client.post(
            '/api/pg/mca/assessments/',
            {
                'assignment_id': self.ta_co.id,
                'kind': 'ASSIGNMENT',
                'status': 'DRAFT',
                'max_marks': 20,
                'entries': [{'student_id': str(self.stu1.id), 'marks_obtained': 18}],
            },
            format='json',
        )
        self.assertEqual(co_post.status_code, 403)

        # Primary teacher saves Assignment (max 20) & Model Exam (max 50)
        client.force_authenticate(user=self.st_primary_user)
        bad_save = client.post(
            '/api/pg/mca/assessments/',
            {
                'assignment_id': self.ta_primary.id,
                'kind': 'ASSIGNMENT',
                'status': 'DRAFT',
                'max_marks': 20,
                'entries': [{'student_id': str(self.stu1.id), 'marks_obtained': 25}],
            },
            format='json',
        )
        self.assertEqual(bad_save.status_code, 400)

        save_assign = client.post(
            '/api/pg/mca/assessments/',
            {
                'assignment_id': self.ta_primary.id,
                'kind': 'ASSIGNMENT',
                'status': 'SUBMITTED',
                'title': 'Module 1 Lab',
                'criteria': 'Lab Record / Coding Practical',
                'max_marks': 20,
                'entries': [
                    {
                        'student_id': str(self.stu1.id),
                        'marks_obtained': 18,
                        'submission_status': 'Submitted',
                        'remarks': 'Clean code',
                    },
                    {
                        'student_id': str(self.stu2.id),
                        'is_absent': True,
                        'submission_status': 'Pending',
                    },
                ],
            },
            format='json',
        )
        self.assertEqual(save_assign.status_code, 200)
        self.assertEqual(
            McaAssessmentRecord.objects.filter(
                subject=self.s1_sub1, semester=1, kind=McaAssessmentRecord.Kind.ASSIGNMENT
            ).count(),
            2,
        )

        # Model Exam with score then Absent preserve
        save_model = client.post(
            '/api/pg/mca/assessments/',
            {
                'assignment_id': self.ta_primary.id,
                'kind': 'MODEL_EXAM',
                'status': 'DRAFT',
                'title': 'Model Exam 1',
                'max_marks': 50,
                'entries': [{'student_id': str(self.stu1.id), 'marks_obtained': 44}],
            },
            format='json',
        )
        self.assertEqual(save_model.status_code, 200)

        model_abs = client.post(
            '/api/pg/mca/assessments/',
            {
                'assignment_id': self.ta_primary.id,
                'kind': 'MODEL_EXAM',
                'status': 'SUBMITTED',
                'title': 'Model Exam 1',
                'max_marks': 50,
                'entries': [
                    {
                        'student_id': str(self.stu1.id),
                        'is_absent': True,
                        'preserve_when_absent': True,
                    }
                ],
            },
            format='json',
        )
        self.assertEqual(model_abs.status_code, 200)
        rec = McaAssessmentRecord.objects.get(
            student=self.stu1,
            subject=self.s1_sub1,
            semester=1,
            kind=McaAssessmentRecord.Kind.MODEL_EXAM,
        )
        self.assertTrue(rec.is_absent)
        self.assertEqual(rec.marks_obtained, Decimal('44'))

        # Delete Assignment clears records cleanly
        del_res = client.delete(
            f'/api/pg/mca/assessments/?assignment_id={self.ta_primary.id}&kind=ASSIGNMENT'
        )
        self.assertEqual(del_res.status_code, 200)
        self.assertEqual(
            McaAssessmentRecord.objects.filter(
                subject=self.s1_sub1, semester=1, kind=McaAssessmentRecord.Kind.ASSIGNMENT
            ).count(),
            0,
        )
