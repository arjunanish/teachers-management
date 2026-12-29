from datetime import date as dt_date
from decimal import Decimal

from django.core.exceptions import ValidationError
from django.test import TransactionTestCase
from rest_framework.test import APIClient

from academics.models import (
    AcademicClass,
    AcademicLevel,
    AcademicYear,
    Course,
    Department,
    DepartmentHODAssignment,
    MbaSchemeConfig,
    MbaSpecializationTrack,
    MbaStudentEnrollment,
    MbaStudentMarkRecord,
    Subject,
)
from accounts.models import CustomUser
from faculty.models import TeacherAssignment, TeacherProfile
from students.models import (
    ParentProfile,
    ParentStudentLink,
    StudentAcademicEnrollment,
    StudentMaster,
)


class PgMbaMarksSchemeMoocAndSheetTests(TransactionTestCase):
    """
    Verifies PG MBA 4-semester marks scheme:
      - evaluation_type storage (STANDARD_100, MOOC_PASS_ONLY, INTERNSHIP_100, PROJECT_VIVA)
      - CA (max 25) + ESE (max 75) bounds, auto Total, Pass (>=50 & ESE>=38), MOOC exclusion from totals
      - Primary-only enforcement on shared MBA subjects
      - S4 Project & Viva MOOC dependency lock (mooc_locked=True until MOOC 1 & MOOC 2 are PASSED)
      - Strict Role-Scoped & IDOR-safe /api/pg/mba/marks-sheet/ across Principal, HOD, CT, ST, Student, Parent
    """

    def setUp(self):
        self.mba_dept = Department.objects.create(
            name='Master of Business Administration',
            code='MBA',
            academic_level=AcademicLevel.PG,
            is_active=True,
        )
        self.mca_dept = Department.objects.create(
            name='Master of Computer Applications',
            code='MCA',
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
        self.mba_course = Course.objects.create(
            department=self.mba_dept,
            academic_level=AcademicLevel.PG,
            code='MBA',
            name='MBA PG',
            total_semesters=4,
        )
        self.mca_course = Course.objects.create(
            department=self.mca_dept,
            academic_level=AcademicLevel.PG,
            code='MCA',
            name='MCA PG',
            total_semesters=4,
        )

        # Users
        self.principal = CustomUser.objects.create_user(
            username='mba_principal_test',
            email='mbaprincipal@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.PRINCIPAL,
            account_status=CustomUser.AccountStatus.ACTIVE,
        )
        self.mba_hod = CustomUser.objects.create_user(
            username='mba_hod_mrk',
            email='mbahodmrk@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.HOD,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        DepartmentHODAssignment.objects.create(department=self.mba_dept, hod=self.mba_hod, is_active=True)
        TeacherProfile.objects.create(
            user=self.mba_hod,
            department=self.mba_dept,
            academic_level=AcademicLevel.PG,
            employee_id='MBAHOD99',
        )

        self.mca_hod = CustomUser.objects.create_user(
            username='mca_hod_mrk',
            email='mcahodmrk@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.HOD,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        DepartmentHODAssignment.objects.create(department=self.mca_dept, hod=self.mca_hod, is_active=True)

        # Faculty: Class Teacher, Primary Subject Teacher, Co-Teacher
        self.ct_user = CustomUser.objects.create_user(
            username='mba_ct_user',
            email='mbact@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.TEACHER,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        self.ct_profile = TeacherProfile.objects.create(
            user=self.ct_user,
            department=self.mba_dept,
            academic_level=AcademicLevel.PG,
            employee_id='MBACT01',
        )

        self.st_primary_user = CustomUser.objects.create_user(
            username='mba_st_primary',
            email='mbast1@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.TEACHER,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        self.st_primary = TeacherProfile.objects.create(
            user=self.st_primary_user,
            department=self.mba_dept,
            academic_level=AcademicLevel.PG,
            employee_id='MBAST01',
        )

        self.st_co_user = CustomUser.objects.create_user(
            username='mba_st_co',
            email='mbast2@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.TEACHER,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        self.st_co = TeacherProfile.objects.create(
            user=self.st_co_user,
            department=self.mba_dept,
            academic_level=AcademicLevel.PG,
            employee_id='MBAST02',
        )

        # Classes (Year 1 covers S1-S2, Year 2 covers S3-S4)
        self.class_y1 = AcademicClass.objects.create(
            academic_year=self.pg_batch,
            course=self.mba_course,
            class_teacher=self.ct_profile,
            year_number=1,
            academic_level=AcademicLevel.PG,
            active_semester=2,
            active_semesters=[1, 2],
            is_active=True,
        )
        self.class_y2 = AcademicClass.objects.create(
            academic_year=self.pg_batch,
            course=self.mba_course,
            class_teacher=self.ct_profile,
            year_number=2,
            academic_level=AcademicLevel.PG,
            active_semester=4,
            active_semesters=[3, 4],
            is_active=True,
        )

        # Students + Parents
        self.stu1_user = CustomUser.objects.create_user(
            username='mba_stu_a',
            email='mbastua@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.STUDENT,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        self.stu1 = StudentMaster.objects.create(
            user=self.stu1_user,
            admission_number='MBA2501',
            register_number='UKMBA2501',
            department=self.mba_dept,
            course=self.mba_course,
            is_approved=True,
            academic_status=StudentMaster.AcademicStatus.ACTIVE,
        )
        StudentAcademicEnrollment.objects.create(
            student=self.stu1,
            academic_class=self.class_y1,
            roll_number='MBA01',
            status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
        )
        StudentAcademicEnrollment.objects.create(
            student=self.stu1,
            academic_class=self.class_y2,
            roll_number='MBA01',
            status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
        )

        self.stu2_user = CustomUser.objects.create_user(
            username='mba_stu_b',
            email='mbastub@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.STUDENT,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        self.stu2 = StudentMaster.objects.create(
            user=self.stu2_user,
            admission_number='MBA2502',
            register_number='UKMBA2502',
            department=self.mba_dept,
            course=self.mba_course,
            is_approved=True,
            academic_status=StudentMaster.AcademicStatus.ACTIVE,
        )
        StudentAcademicEnrollment.objects.create(
            student=self.stu2,
            academic_class=self.class_y2,
            roll_number='MBA02',
            status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
        )

        self.mca_stu_user = CustomUser.objects.create_user(
            username='mca_stu_other',
            email='mcastuother@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.STUDENT,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        self.mca_student = StudentMaster.objects.create(
            user=self.mca_stu_user,
            admission_number='MCA2501',
            register_number='UKMCA2501',
            department=self.mca_dept,
            course=self.mca_course,
            is_approved=True,
            academic_status=StudentMaster.AcademicStatus.ACTIVE,
        )

        self.parent1_user = CustomUser.objects.create_user(
            username='mba_parent_1',
            email='mbaparent1@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.PARENT,
            account_status=CustomUser.AccountStatus.ACTIVE,
        )
        self.parent1_profile = ParentProfile.objects.create(
            user=self.parent1_user,
            alternate_phone='9876543210',
        )
        ParentStudentLink.objects.create(
            parent=self.parent1_profile,
            student=self.stu1,
            relationship_type='GUARDIAN',
            is_primary_contact=True,
        )

        # Build Kerala MBA 4-Semester Subjects
        # S1: 7 papers (700)
        self.s1_subs = [
            Subject.objects.create(
                course=self.mba_course,
                semester_number=1,
                code=f'MBA10{i}',
                name=f'S1 Core Paper {i}',
                credits=4,
                evaluation_type=Subject.EvaluationType.STANDARD_100,
            )
            for i in range(1, 8)
        ]
        # S2: 8 numeric papers (800) + MOOC 1
        self.s2_subs = [
            Subject.objects.create(
                course=self.mba_course,
                semester_number=2,
                code=f'MBA20{i}',
                name=f'S2 Common Paper {i}',
                credits=4,
                evaluation_type=Subject.EvaluationType.STANDARD_100,
            )
            for i in range(1, 9)
        ]
        self.mooc1_sub = Subject.objects.create(
            course=self.mba_course,
            semester_number=2,
            code='MBAMOOC1',
            name='MOOC 1 Digital Business',
            credits=2,
            evaluation_type=Subject.EvaluationType.MOOC_PASS_ONLY,
        )
        # S3: 3 Core + 5 Electives (4 FIN Major + 1 HR Minor) + Internship + MOOC 2
        self.s3_cores = [
            Subject.objects.create(
                course=self.mba_course,
                semester_number=3,
                code=f'MBA3C{i}',
                name=f'S3 Core {i}',
                credits=4,
                evaluation_type=Subject.EvaluationType.STANDARD_100,
            )
            for i in range(1, 4)
        ]
        self.s3_fin_majors = [
            Subject.objects.create(
                course=self.mba_course,
                semester_number=3,
                code=f'MBA3FM{i}',
                name=f'S3 Finance Major {i}',
                credits=4,
                evaluation_type=Subject.EvaluationType.STANDARD_100,
            )
            for i in range(1, 5)
        ]
        self.s3_hr_minor = Subject.objects.create(
            course=self.mba_course,
            semester_number=3,
            code='MBA3HN1',
            name='S3 HR Minor 1',
            credits=4,
            evaluation_type=Subject.EvaluationType.STANDARD_100,
        )
        self.s3_internship = Subject.objects.create(
            course=self.mba_course,
            semester_number=3,
            code='MBA3INT1',
            name='Summer Internship',
            credits=4,
            evaluation_type=Subject.EvaluationType.INTERNSHIP_100,
        )
        self.mooc2_sub = Subject.objects.create(
            course=self.mba_course,
            semester_number=3,
            code='MBAMOOC2',
            name='MOOC 2 Analytics',
            credits=2,
            evaluation_type=Subject.EvaluationType.MOOC_PASS_ONLY,
        )
        # S4: 3 Electives + Project & Viva
        self.s4_electives = [
            Subject.objects.create(
                course=self.mba_course,
                semester_number=4,
                code=f'MBA4E{i}',
                name=f'S4 Elective {i}',
                credits=4,
                evaluation_type=Subject.EvaluationType.STANDARD_100,
            )
            for i in range(1, 4)
        ]
        self.s4_project = Subject.objects.create(
            course=self.mba_course,
            semester_number=4,
            code='MBA4PRJ1',
            name='Major Project & Comprehensive Viva',
            subject_type=Subject.SubjectType.PROJECT,
            credits=6,
            evaluation_type=Subject.EvaluationType.PROJECT_VIVA,
        )

        # Schemes S1..S4
        self.sch1 = MbaSchemeConfig.objects.create(
            department=self.mba_dept, academic_year=self.pg_batch, semester=1, is_common_flow=True
        )
        self.sch1.core_subjects.set(self.s1_subs)

        self.sch2 = MbaSchemeConfig.objects.create(
            department=self.mba_dept, academic_year=self.pg_batch, semester=2, is_common_flow=True
        )
        self.sch2.core_subjects.set([*self.s2_subs, self.mooc1_sub])

        self.sch3 = MbaSchemeConfig.objects.create(
            department=self.mba_dept, academic_year=self.pg_batch, semester=3, is_common_flow=False
        )
        self.sch3.core_subjects.set([*self.s3_cores, self.mooc2_sub])
        self.fin_track = MbaSpecializationTrack.objects.create(
            scheme=self.sch3, code='FIN', name='Finance', major_required_count=4, minor_required_count=1
        )
        self.fin_track.major_pool_subjects.set(self.s3_fin_majors)
        self.fin_track.internship_pool_subjects.set([self.s3_internship])
        self.hr_track = MbaSpecializationTrack.objects.create(
            scheme=self.sch3, code='HR', name='Human Resources', major_required_count=3, minor_required_count=2
        )
        self.hr_track.minor_pool_subjects.set([self.s3_hr_minor])

        self.mba_enr_s3 = MbaStudentEnrollment.objects.create(
            student=self.stu1, scheme=self.sch3, major_track=self.fin_track
        )
        self.mba_enr_s3.selected_minor_subjects.set([self.s3_hr_minor])

        self.sch4 = MbaSchemeConfig.objects.create(
            department=self.mba_dept, academic_year=self.pg_batch, semester=4, is_common_flow=False
        )
        self.sch4.core_subjects.set([*self.s4_electives, self.s4_project])

        # TeacherAssignments (Shared S1 Paper 1 with Primary + Co-Teacher; MOOC 1; MOOC 2; S4 Project)
        self.ta_s1_primary = TeacherAssignment.objects.create(
            teacher=self.st_primary,
            academic_class=self.class_y1,
            subject=self.s1_subs[0],
            is_primary=True,
            is_active=True,
            approval_status='APPROVED',
        )
        self.ta_s1_co = TeacherAssignment.objects.create(
            teacher=self.st_co,
            academic_class=self.class_y1,
            subject=self.s1_subs[0],
            is_primary=False,
            is_active=True,
            approval_status='APPROVED',
        )
        self.ta_mooc1 = TeacherAssignment.objects.create(
            teacher=self.st_primary,
            academic_class=self.class_y1,
            subject=self.mooc1_sub,
            is_primary=True,
            is_active=True,
            approval_status='APPROVED',
        )
        self.ta_mooc2 = TeacherAssignment.objects.create(
            teacher=self.st_primary,
            academic_class=self.class_y2,
            subject=self.mooc2_sub,
            is_primary=True,
            is_active=True,
            approval_status='APPROVED',
        )
        self.ta_s4_proj = TeacherAssignment.objects.create(
            teacher=self.st_primary,
            academic_class=self.class_y2,
            subject=self.s4_project,
            is_primary=True,
            is_active=True,
            approval_status='APPROVED',
        )

    def test_mba_mark_record_validation_and_pass_thresholds(self):
        # CA=20, ESE=35 -> Total=55, but ESE < 38 -> FAIL
        rec_low_ese = MbaStudentMarkRecord.objects.create(
            student=self.stu1,
            subject=self.s1_subs[0],
            academic_class=self.class_y1,
            scheme=self.sch1,
            semester=1,
            evaluation_type=Subject.EvaluationType.STANDARD_100,
            ca_marks=Decimal('20'),
            ese_marks=Decimal('35'),
        )
        self.assertEqual(rec_low_ese.total_marks, Decimal('55'))
        self.assertFalse(rec_low_ese.is_passed)

        # CA=12, ESE=38 -> Total=50 -> PASS
        rec_low_ese.ca_marks = Decimal('12')
        rec_low_ese.ese_marks = Decimal('38')
        rec_low_ese.save()
        self.assertEqual(rec_low_ese.total_marks, Decimal('50'))
        self.assertTrue(rec_low_ese.is_passed)

        # CA > 25 must fail ValidationError
        with self.assertRaises(ValidationError):
            MbaStudentMarkRecord.objects.create(
                student=self.stu1,
                subject=self.s1_subs[1],
                academic_class=self.class_y1,
                scheme=self.sch1,
                semester=1,
                evaluation_type=Subject.EvaluationType.STANDARD_100,
                ca_marks=Decimal('26'),
                ese_marks=Decimal('50'),
            )

        # Non-MBA student cannot save MBA marks
        with self.assertRaises(ValidationError):
            MbaStudentMarkRecord.objects.create(
                student=self.mca_student,
                subject=self.s1_subs[1],
                semester=1,
                evaluation_type=Subject.EvaluationType.STANDARD_100,
                ca_marks=Decimal('20'),
                ese_marks=Decimal('50'),
            )

    def _client(self, user=None):
        client = APIClient(HTTP_HOST='localhost')
        if user is not None:
            client.force_authenticate(user=user)
        return client

    def test_teacher_marks_entry_primary_enforcement_and_mooc_lock(self):
        client = self._client()

        # Co-teacher cannot submit marks on shared MBA paper
        client.force_authenticate(user=self.st_co_user)
        resp_co = client.post(
            '/api/pg/mba/marks/',
            {
                'assignment_id': self.ta_s1_co.id,
                'action': 'SUBMIT',
                'marks': [{'student_id': str(self.stu1.id), 'ca_marks': 20, 'ese_marks': 55}],
            },
            format='json',
        )
        self.assertEqual(resp_co.status_code, 403)
        self.assertEqual(resp_co.data.get('code'), 'PRIMARY_TEACHER_REQUIRED')

        # Primary teacher saves S1 CA=22, ESE=58 -> Total 80, Passed
        client.force_authenticate(user=self.st_primary_user)
        resp_ok = client.post(
            '/api/pg/mba/marks/',
            {
                'assignment_id': self.ta_s1_primary.id,
                'action': 'SUBMIT',
                'marks': [{'student_id': str(self.stu1.id), 'ca_marks': 22, 'ese_marks': 58}],
            },
            format='json',
        )
        self.assertEqual(resp_ok.status_code, 200)
        self.assertEqual(resp_ok.data['results'][0]['total_marks'], 80)
        self.assertTrue(resp_ok.data['results'][0]['is_passed'])

        # Save S4 Project & Viva (Total 78 >= 50) BEFORE MOOC 1 & MOOC 2 are PASSED
        resp_proj = client.post(
            '/api/pg/mba/marks/',
            {
                'assignment_id': self.ta_s4_proj.id,
                'action': 'SUBMIT',
                'marks': [{'student_id': str(self.stu1.id), 'ca_marks': 20, 'ese_marks': 58}],
            },
            format='json',
        )
        self.assertEqual(resp_proj.status_code, 200)

        # Clearance endpoint MUST report mooc_locked=True and reject POST clearance
        chk_locked = client.get(f'/api/pg/mba/s4-project-clearance/?student_id={self.stu1.id}')
        self.assertEqual(chk_locked.status_code, 200)
        self.assertTrue(chk_locked.data['mooc_locked'])
        self.assertFalse(chk_locked.data['mooc_cleared'])

        post_locked = client.post(
            '/api/pg/mba/s4-project-clearance/',
            {'student_id': str(self.stu1.id), 'subject_id': self.s4_project.id, 'clear': True},
            format='json',
        )
        self.assertEqual(post_locked.status_code, 400)
        self.assertTrue(post_locked.data['mooc_locked'])
        self.assertFalse(post_locked.data['mooc_cleared'])
        self.assertIn('MOOC', post_locked.data.get('warning', ''))

        # Pass MOOC 1 only -> still locked because MOOC 2 is PENDING
        client.post(
            '/api/pg/mba/marks/',
            {
                'assignment_id': self.ta_mooc1.id,
                'action': 'SUBMIT',
                'marks': [{'student_id': str(self.stu1.id), 'mooc_status': 'PASSED'}],
            },
            format='json',
        )
        still_locked = client.post(
            '/api/pg/mba/s4-project-clearance/',
            {'student_id': str(self.stu1.id), 'clear': True},
            format='json',
        )
        self.assertEqual(still_locked.status_code, 400)
        self.assertTrue(still_locked.data['mooc_locked'])

        # Pass MOOC 2 -> unlocks S4 Project & Viva clearance!
        client.post(
            '/api/pg/mba/marks/',
            {
                'assignment_id': self.ta_mooc2.id,
                'action': 'SUBMIT',
                'marks': [{'student_id': str(self.stu1.id), 'mooc_status': 'PASSED'}],
            },
            format='json',
        )
        unlocked = client.post(
            '/api/pg/mba/s4-project-clearance/',
            {'student_id': str(self.stu1.id), 'clear': True},
            format='json',
        )
        self.assertEqual(unlocked.status_code, 200)
        self.assertFalse(unlocked.data['mooc_locked'])
        self.assertTrue(unlocked.data['mooc_cleared'])
        self.assertTrue(unlocked.data['s4_project_cleared'])

        # Separate CA & ESA tab saves must preserve the other score cleanly
        ca_only = client.post(
            '/api/pg/mba/marks/',
            {
                'assignment_id': self.ta_s1_primary.id,
                'entry_mode': 'CA',
                'action': 'SUBMIT',
                'marks': [{'student_id': str(self.stu1.id), 'ca_marks': 24}],
            },
            format='json',
        )
        self.assertEqual(ca_only.status_code, 200)
        self.assertEqual(ca_only.data['results'][0]['ca_marks'], 24)
        self.assertEqual(ca_only.data['results'][0]['ese_marks'], 58)

        esa_only = client.post(
            '/api/pg/mba/marks/',
            {
                'assignment_id': self.ta_s1_primary.id,
                'entry_mode': 'ESA',
                'action': 'SUBMIT',
                'marks': [{'student_id': str(self.stu1.id), 'ese_marks': 60}],
            },
            format='json',
        )
        self.assertEqual(esa_only.status_code, 200)
        self.assertEqual(esa_only.data['results'][0]['ca_marks'], 24)
        self.assertEqual(esa_only.data['results'][0]['ese_marks'], 60)
        self.assertEqual(esa_only.data['results'][0]['total_marks'], 84)

    def test_role_scoped_marks_sheet_kerala_scheme_and_idor(self):
        # Record one S1 mark (80) and one MOOC 1 PASSED mark (S2)
        MbaStudentMarkRecord.objects.create(
            student=self.stu1,
            subject=self.s1_subs[0],
            academic_class=self.class_y1,
            scheme=self.sch1,
            semester=1,
            evaluation_type=Subject.EvaluationType.STANDARD_100,
            ca_marks=Decimal('22'),
            ese_marks=Decimal('58'),
            status=MbaStudentMarkRecord.RecordStatus.SUBMITTED,
        )
        MbaStudentMarkRecord.objects.create(
            student=self.stu1,
            subject=self.mooc1_sub,
            academic_class=self.class_y1,
            scheme=self.sch2,
            semester=2,
            evaluation_type=Subject.EvaluationType.MOOC_PASS_ONLY,
            mooc_status=MbaStudentMarkRecord.MoocStatus.PASSED,
            status=MbaStudentMarkRecord.RecordStatus.SUBMITTED,
        )

        client = self._client()

        # 1. Principal can view MBA student marks sheet read-only with S1=700, S2=800+MOOC1, S3=900+MOOC2, S4=400+Lock
        client.force_authenticate(user=self.principal)
        p_res = client.get(f'/api/pg/mba/marks-sheet/?student_id={self.stu1.id}&semester=ALL')
        self.assertEqual(p_res.status_code, 200)
        self.assertTrue(p_res.data['read_only'])
        sems = {b['semester']: b for b in p_res.data['semesters']}
        self.assertEqual(sems[1]['max_total'], 700)
        self.assertEqual(sems[1]['obtained_total'], 80)
        self.assertEqual(sems[2]['max_total'], 800)  # MOOC 1 excluded from 800 max total
        self.assertEqual(sems[2]['mooc_paper_count'], 1)
        self.assertEqual(sems[3]['max_total'], 900)  # 3 Core + 4 Maj + 1 Min + 1 Internship = 9*100
        self.assertEqual(sems[3]['mooc_paper_count'], 1)
        self.assertEqual(sems[4]['max_total'], 400)  # 3 Electives + 1 Project/Viva
        self.assertTrue(sems[4]['mooc_clearance']['mooc_locked'])  # MOOC 2 still PENDING
        self.assertEqual(p_res.data['consolidated']['obtained_total'], 80)
        self.assertEqual(p_res.data['consolidated']['max_total'], 2800)  # 700 + 800 + 900 + 400 (no MOOC)

        # Principal querying non-MBA student on MBA sheet is rejected with 403
        p_non_mba = client.get(f'/api/pg/mba/marks-sheet/?student_id={self.mca_student.id}')
        self.assertEqual(p_non_mba.status_code, 403)

        # 2. HOD: MBA HOD allowed (200); MCA HOD blocked (403)
        client.force_authenticate(user=self.mba_hod)
        self.assertEqual(
            client.get(f'/api/pg/mba/marks-sheet/?student_id={self.stu1.id}').status_code,
            200,
        )
        client.force_authenticate(user=self.mca_hod)
        self.assertEqual(
            client.get(f'/api/pg/mba/marks-sheet/?student_id={self.stu1.id}').status_code,
            403,
        )

        # 3. Class Teacher sees all MBA papers
        client.force_authenticate(user=self.ct_user)
        ct_res = client.get(f'/api/pg/mba/marks-sheet/?student_id={self.stu1.id}')
        self.assertEqual(ct_res.status_code, 200)
        self.assertFalse(ct_res.data['is_subject_teacher_scoped'])

        # 4. Subject Teacher sees ONLY their assigned subjects
        client.force_authenticate(user=self.st_primary_user)
        st_res = client.get(f'/api/pg/mba/marks-sheet/?student_id={self.stu1.id}')
        self.assertEqual(st_res.status_code, 200)
        self.assertTrue(st_res.data['is_subject_teacher_scoped'])
        st_sems = {b['semester']: b for b in st_res.data['semesters']}
        self.assertEqual(len(st_sems[1]['numeric_papers']), 1)  # Only s1_subs[0] assigned

        # 5. Student sees own ONLY; another student's ID returns 403
        client.force_authenticate(user=self.stu1_user)
        self.assertEqual(client.get('/api/pg/mba/marks-sheet/').status_code, 200)
        self.assertEqual(
            client.get(f'/api/pg/mba/marks-sheet/?student_id={self.stu2.id}').status_code,
            403,
        )

        # 6. Parent sees linked child (stu1) ONLY; unlinked child (stu2) returns 403
        client.force_authenticate(user=self.parent1_user)
        self.assertEqual(
            client.get(f'/api/pg/mba/marks-sheet/?student_id={self.stu1.id}').status_code,
            200,
        )
        self.assertEqual(
            client.get(f'/api/pg/mba/marks-sheet/?student_id={self.stu2.id}').status_code,
            403,
        )

        # 7. Enriched header KPIs & /api/pg/mba/progress-students/ role scoping
        self.assertEqual(p_res.data['consolidated']['cgpa'], 8.0)  # 80 / 100 * 10
        self.assertIn('completed_semesters_count', p_res.data['consolidated'])
        self.assertIn('avg_attendance_pct', p_res.data['consolidated'])
        self.assertEqual(p_res.data['student']['guardian_phone'], '9876543210')

        for allowed_user in (self.principal, self.mba_hod, self.ct_user, self.st_primary_user):
            client.force_authenticate(user=allowed_user)
            ps = client.get('/api/pg/mba/progress-students/')
            self.assertEqual(ps.status_code, 200)
            self.assertGreaterEqual(len(ps.data['students']), 1)

        for blocked_user in (self.mca_hod, self.stu1_user, self.parent1_user):
            client.force_authenticate(user=blocked_user)
            self.assertEqual(client.get('/api/pg/mba/progress-students/').status_code, 403)

    def test_mba_selection_syncs_subject_teacher_workspace_roster_marks_hod_and_principal(self):
        client = APIClient()

        # Allocate S3 subjects (Core, Finance Major, Finance Internship, HR Minor) via MBA HOD endpoint
        client.force_authenticate(user=self.mba_hod)
        alloc_res = client.post(
            '/api/pg/mba/allocations/',
            {
                'scheme_id': self.sch3.id,
                'allocations': [
                    {'subject_id': self.s3_cores[0].id, 'teacher_ids': [self.st_primary.id], 'primary_teacher_id': self.st_primary.id},
                    {'subject_id': self.s3_fin_majors[0].id, 'teacher_ids': [self.st_primary.id], 'primary_teacher_id': self.st_primary.id},
                    {'subject_id': self.s3_internship.id, 'teacher_ids': [self.st_primary.id], 'primary_teacher_id': self.st_primary.id},
                    {'subject_id': self.s3_hr_minor.id, 'teacher_ids': [self.st_primary.id], 'primary_teacher_id': self.st_primary.id},
                ],
            },
            format='json',
        )
        self.assertEqual(alloc_res.status_code, 200)

        # Create a 3rd MBA student in Y1 only (unregistered for S3) to verify no track-leakage + cross-year sync
        stu3_user = CustomUser.objects.create_user(
            username='mba_stu_c_unreg',
            email='mbastuc@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.STUDENT,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        stu3 = StudentMaster.objects.create(
            user=stu3_user,
            admission_number='MBA2503',
            register_number='UKMBA2503',
            department=self.mba_dept,
            course=self.mba_course,
            is_approved=True,
            academic_status=StudentMaster.AcademicStatus.ACTIVE,
        )
        StudentAcademicEnrollment.objects.create(
            student=stu3,
            academic_class=self.class_y1,
            roll_number='MBA03',
            status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
        )

        # Student 2 submits S3 Finance Major + HR Minor (also auto-resolving internship + core)
        client.force_authenticate(user=self.stu2_user)
        sel_res = client.post(
            '/api/pg/mba/selection/',
            {
                'scheme_id': self.sch3.id,
                'major_track_id': self.fin_track.id,
                'selected_minor_subject_ids': [self.s3_hr_minor.id],
            },
            format='json',
        )
        self.assertIn(sel_res.status_code, (200, 201))

        # Look up created TeacherAssignments for S3
        ta_core = TeacherAssignment.objects.get(academic_class=self.class_y2, subject=self.s3_cores[0], is_active=True)
        ta_maj = TeacherAssignment.objects.get(academic_class=self.class_y2, subject=self.s3_fin_majors[0], is_active=True)
        ta_int = TeacherAssignment.objects.get(academic_class=self.class_y2, subject=self.s3_internship, is_active=True)
        ta_min = TeacherAssignment.objects.get(academic_class=self.class_y2, subject=self.s3_hr_minor, is_active=True)

        # Subject Teacher sees stu2 immediately in Workspace, Attendance roster, AND MBA Marks grid across all 4 effective papers
        client.force_authenticate(user=self.st_primary_user)
        for ta in (ta_core, ta_maj, ta_int, ta_min):
            ws = client.get(f'/api/v1/faculty/assignments/{ta.id}/workspace/')
            self.assertEqual(ws.status_code, 200)
            ws_stu_ids = {str(r['student_id']) for r in ws.data['roster']}
            self.assertIn(str(self.stu2.id), ws_stu_ids, f"Missing stu2 in workspace for {ta.subject.code}")

            sr = client.get(f'/api/v1/attendance/sessions/subject-roster/?assignment_id={ta.id}')
            self.assertEqual(sr.status_code, 200)
            sr_stu_ids = {str(r.get('student_uuid') or r.get('student_id')) for r in sr.data['roster']}
            self.assertIn(str(self.stu2.id), sr_stu_ids, f"Missing stu2 in attendance roster for {ta.subject.code}")

            mk = client.get(f'/api/pg/mba/marks/?assignment_id={ta.id}&semester=3')
            self.assertEqual(mk.status_code, 200)
            mk_stu_ids = {str(r['student_id']) for r in mk.data['roster']}
            self.assertIn(str(self.stu2.id), mk_stu_ids, f"Missing stu2 in MBA marks grid for {ta.subject.code}")
            if ta.id in (ta_maj.id, ta_min.id):
                # Unregistered stu3 must NOT leak into track-exclusive Major/Minor marks grids
                self.assertNotIn(str(stu3.id), mk_stu_ids)

        # Both HOD and Principal see stu1 & stu2 registered in Track Roster (FIN major + HR minor takers = 2)
        for lead_user in (self.mba_hod, self.principal):
            client.force_authenticate(user=lead_user)
            tr = client.get(f'/api/pg/mba/track-roster/?batch={self.pg_batch.name}&semester=3')
            self.assertEqual(tr.status_code, 200)
            tr_data = tr.data
            self.assertGreaterEqual(tr_data['summary']['registered_count'], 2)
            fin = next(t for t in tr_data['tracks'] if t['code'] == 'FIN')
            hr = next(t for t in tr_data['tracks'] if t['code'] == 'HR')
            self.assertIn(str(self.stu2.id), {m['student_id'] for m in fin['major_students']})
            self.assertIn(str(self.stu2.id), {m['student_id'] for m in hr['minor_takers']})

    def test_pg_mba_teacher_classes_summary_status_and_rbac(self):
        client = self._client()

        # Student and Parent must be blocked from teacher-classes endpoint
        for blocked_user in (self.stu1_user, self.parent1_user):
            client.force_authenticate(user=blocked_user)
            self.assertEqual(client.get('/api/pg/mba/teacher-classes/').status_code, 403)

        # Primary teacher gets isolated MBA classes summary and card status pills
        client.force_authenticate(user=self.st_primary_user)
        initial_res = client.get('/api/pg/mba/teacher-classes/')
        self.assertEqual(initial_res.status_code, 200)
        summary = initial_res.data['summary']
        self.assertGreaterEqual(summary['total_classes'], 1)
        self.assertGreaterEqual(summary['unique_enrolled_students'], 1)
        self.assertGreaterEqual(summary['mix_shared_count'], 1)

        s1_card = next(
            c for c in initial_res.data['classes'] if c['assignment_id'] == self.ta_s1_primary.id
        )
        self.assertTrue(s1_card['is_primary'])
        self.assertTrue(s1_card['is_shared'])
        self.assertEqual(s1_card['enrolled_count'], 1)
        self.assertEqual(s1_card['ca_status'], 'PENDING')
        self.assertEqual(s1_card['esa_status'], 'PENDING')

        # Save a CA draft mark -> ca_status becomes DRAFT and pending_ca_esa_drafts increments
        MbaStudentMarkRecord.objects.create(
            student=self.stu1,
            subject=self.s1_subs[0],
            academic_class=self.class_y1,
            scheme=self.sch1,
            semester=1,
            evaluation_type=Subject.EvaluationType.STANDARD_100,
            ca_marks=Decimal('20'),
            status=MbaStudentMarkRecord.RecordStatus.DRAFT,
        )
        draft_res = client.get('/api/pg/mba/teacher-classes/')
        self.assertEqual(draft_res.status_code, 200)
        s1_draft_card = next(
            c for c in draft_res.data['classes'] if c['assignment_id'] == self.ta_s1_primary.id
        )
        self.assertEqual(s1_draft_card['ca_status'], 'DRAFT')
        self.assertGreaterEqual(draft_res.data['summary']['pending_ca_esa_drafts'], 1)

        # Submit CA + ESA marks -> both pills move to SUBMITTED
        MbaStudentMarkRecord.objects.filter(
            student=self.stu1, subject=self.s1_subs[0], academic_class=self.class_y1
        ).update(
            ese_marks=Decimal('60'),
            status=MbaStudentMarkRecord.RecordStatus.SUBMITTED,
        )
        submitted_res = client.get('/api/pg/mba/teacher-classes/')
        self.assertEqual(submitted_res.status_code, 200)
        s1_sub_card = next(
            c for c in submitted_res.data['classes'] if c['assignment_id'] == self.ta_s1_primary.id
        )
        self.assertEqual(s1_sub_card['ca_status'], 'SUBMITTED')
        self.assertEqual(s1_sub_card['esa_status'], 'SUBMITTED')

        # Co-teacher sees non-primary shared badge cleanly
        client.force_authenticate(user=self.st_co_user)
        co_res = client.get('/api/pg/mba/teacher-classes/')
        self.assertEqual(co_res.status_code, 200)
        co_card = next(
            c for c in co_res.data['classes'] if c['assignment_id'] == self.ta_s1_co.id
        )
        self.assertFalse(co_card['is_primary'])
        self.assertTrue(co_card['is_shared'])
