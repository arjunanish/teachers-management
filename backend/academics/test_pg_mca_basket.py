from datetime import date as dt_date

from django.test import TransactionTestCase
from django.urls import resolve
from rest_framework.test import APIClient

from academics.models import (
    AcademicLevel,
    AcademicYear,
    Course,
    Department,
    DepartmentHODAssignment,
    McaSchemeConfig,
    Subject,
    is_mca_pg_department,
)
from accounts.models import CustomUser
from faculty.models import TeacherAssignment, TeacherProfile


class PgMcaBasketAndAllocationTests(TransactionTestCase):
    """
    Tests isolated PG MCA HOD Department Basket (Sem 1-4) and Faculty Subject Allocation:
      - Strict is_mca_pg_department & HTTP 403 isolation from MBA, UG, Principal writes, Students
      - Strict batch + semester scoping (Sem 1 vs Sem 3 never leak subjects)
      - Mix (is_shared, teacher_ids, primary_teacher_id) + cross-department faculty handling
      - Subject Teacher portal visibility & attendance access for both assigned Mix teachers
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
        self.ug_dept = Department.objects.create(
            name='Bachelor of Computer Applications',
            code='BCA',
            academic_level=AcademicLevel.UG,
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

        # Users
        self.mca_hod = CustomUser.objects.create_user(
            username='mca_hod_iso',
            email='mcahodiso@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.HOD,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        DepartmentHODAssignment.objects.create(department=self.mca_dept, hod=self.mca_hod, is_active=True)

        self.mba_hod = CustomUser.objects.create_user(
            username='mba_hod_iso',
            email='mbahodiso@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.HOD,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        DepartmentHODAssignment.objects.create(department=self.mba_dept, hod=self.mba_hod, is_active=True)

        self.ug_hod = CustomUser.objects.create_user(
            username='bca_hod_iso',
            email='bcahodiso@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.HOD,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.UG,
        )
        DepartmentHODAssignment.objects.create(department=self.ug_dept, hod=self.ug_hod, is_active=True)

        self.principal = CustomUser.objects.create_user(
            username='mca_principal_iso',
            email='mcaprincipal@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.PRINCIPAL,
            account_status=CustomUser.AccountStatus.ACTIVE,
        )

        self.mca_stu = CustomUser.objects.create_user(
            username='mca_stu_iso',
            email='mcastuiso@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.STUDENT,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )

        # Faculty: 2 MCA teachers + 1 UG BCA cross-department teacher
        self.t1_user = CustomUser.objects.create_user(
            username='mca_fac_1',
            email='mcafac1@chmm.edu',
            first_name='Arun',
            last_name='Kumar',
            password='Password123!',
            role=CustomUser.Role.TEACHER,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        self.t1 = TeacherProfile.objects.create(
            user=self.t1_user,
            department=self.mca_dept,
            academic_level=AcademicLevel.PG,
            employee_id='MCAF01',
        )

        self.t2_user = CustomUser.objects.create_user(
            username='mca_fac_2',
            email='mcafac2@chmm.edu',
            first_name='Meera',
            last_name='Nair',
            password='Password123!',
            role=CustomUser.Role.TEACHER,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        self.t2 = TeacherProfile.objects.create(
            user=self.t2_user,
            department=self.mca_dept,
            academic_level=AcademicLevel.PG,
            employee_id='MCAF02',
        )

        self.cross_user = CustomUser.objects.create_user(
            username='bca_fac_cross',
            email='bcafaccross@chmm.edu',
            first_name='Kiran',
            last_name='Das',
            password='Password123!',
            role=CustomUser.Role.TEACHER,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.UG,
        )
        self.cross_tp = TeacherProfile.objects.create(
            user=self.cross_user,
            department=self.ug_dept,
            academic_level=AcademicLevel.UG,
            employee_id='BCAF99',
        )

        # Subjects across MCA Sem 1 & Sem 3 + MBA Sem 1
        self.mca_s1_theory = Subject.objects.create(
            course=self.mca_course,
            semester_number=1,
            code='MCA101',
            name='Mathematical Foundations',
            subject_type=Subject.SubjectType.THEORY,
            credits=4,
        )
        self.mca_s1_lab = Subject.objects.create(
            course=self.mca_course,
            semester_number=1,
            code='MCA102',
            name='Python Programming Lab',
            subject_type=Subject.SubjectType.PRACTICAL,
            credits=2,
        )
        self.mca_s3_elec = Subject.objects.create(
            course=self.mca_course,
            semester_number=3,
            code='MCA301',
            name='Cloud Computing',
            subject_type=Subject.SubjectType.THEORY,
            credits=4,
        )
        self.mba_s1 = Subject.objects.create(
            course=self.mba_course,
            semester_number=1,
            code='MBA101X',
            name='Management Concepts',
            credits=4,
        )

    def _client(self, user=None):
        c = APIClient(HTTP_HOST='localhost')
        if user is not None:
            c.force_authenticate(user=user)
        return c

    def test_url_resolution_and_mca_strict_isolation(self):
        self.assertTrue(is_mca_pg_department(self.mca_dept))
        self.assertFalse(is_mca_pg_department(self.mba_dept))
        self.assertFalse(is_mca_pg_department(self.ug_dept))

        self.assertEqual(resolve('/api/pg/mca/schemes/').url_name, 'pg-mca-schemes')
        self.assertEqual(resolve('/api/pg/mca/allocations/').url_name, 'pg-mca-allocations')

        for blocked in (self.mba_hod, self.ug_hod, self.mca_stu):
            c = self._client(blocked)
            self.assertEqual(c.get('/api/pg/mca/schemes/').status_code, 403)
            self.assertEqual(
                c.post('/api/pg/mca/schemes/', {'batch': self.pg_batch.name, 'semester': 1, 'subject_ids': []}, format='json').status_code,
                403,
            )
            self.assertEqual(c.get('/api/pg/mca/allocations/').status_code, 403)

        # Principal is strictly view-only
        pri = self._client(self.principal)
        self.assertEqual(pri.get('/api/pg/mca/schemes/').status_code, 200)
        self.assertEqual(
            pri.post('/api/pg/mca/schemes/', {'batch': self.pg_batch.name, 'semester': 1, 'subject_ids': []}, format='json').status_code,
            403,
        )

    def test_semester_isolation_and_save_reload_edit(self):
        c = self._client(self.mca_hod)

        # Sem 1 GET only returns Sem 1 MCA subjects (never Sem 3 MCA or MBA)
        s1_get = c.get(f'/api/pg/mca/schemes/?batch={self.pg_batch.name}&semester=1')
        self.assertEqual(s1_get.status_code, 200)
        s1_ids = {s['id'] for s in s1_get.data['available_subjects']}
        self.assertEqual(s1_ids, {self.mca_s1_theory.id, self.mca_s1_lab.id})
        self.assertNotIn(self.mca_s3_elec.id, s1_ids)
        self.assertNotIn(self.mba_s1.id, s1_ids)

        # Sem 3 GET only returns Sem 3 MCA subjects
        s3_get = c.get(f'/api/pg/mca/schemes/?batch={self.pg_batch.name}&semester=3')
        self.assertEqual(s3_get.status_code, 200)
        self.assertEqual({s['id'] for s in s3_get.data['available_subjects']}, {self.mca_s3_elec.id})

        # Reject saving a Sem 3 subject into Sem 1
        bad_sem = c.post(
            '/api/pg/mca/schemes/',
            {'batch': self.pg_batch.name, 'semester': 1, 'subject_ids': [self.mca_s3_elec.id]},
            format='json',
        )
        self.assertEqual(bad_sem.status_code, 400)
        self.assertEqual(bad_sem.data.get('code'), 'OUT_OF_SCOPE_SUBJECT')

        # Save Sem 1 subjects, reload cleanly, and edit/swap to add elective in Sem 3
        save_s1 = c.post(
            '/api/pg/mca/schemes/',
            {
                'batch': self.pg_batch.name,
                'semester': 1,
                'subject_ids': [self.mca_s1_theory.id, self.mca_s1_lab.id],
                'paper_types': {str(self.mca_s1_theory.id): 'CORE', str(self.mca_s1_lab.id): 'PRACTICAL'},
            },
            format='json',
        )
        self.assertIn(save_s1.status_code, (200, 201))
        self.assertEqual(save_s1.data['subject_count'], 2)

        reload_s1 = c.get(f'/api/pg/mca/schemes/?batch={self.pg_batch.name}&semester=1')
        self.assertEqual(set(reload_s1.data['scheme']['subject_ids']), {self.mca_s1_theory.id, self.mca_s1_lab.id})

        # Edit Sem 1 to keep only theory subject -> cleanly updates
        edit_s1 = c.post(
            '/api/pg/mca/schemes/',
            {'batch': self.pg_batch.name, 'semester': 1, 'subject_ids': [self.mca_s1_theory.id]},
            format='json',
        )
        self.assertEqual(edit_s1.status_code, 200)
        self.assertEqual(edit_s1.data['subject_ids'], [self.mca_s1_theory.id])
        self.assertTrue(McaSchemeConfig.objects.filter(department=self.mca_dept, semester=1).exists())

    def test_faculty_mix_allocation_and_subject_teacher_attendance_visibility(self):
        c = self._client(self.mca_hod)
        c.post(
            '/api/pg/mca/schemes/',
            {
                'batch': self.pg_batch.name,
                'semester': 1,
                'subject_ids': [self.mca_s1_theory.id, self.mca_s1_lab.id],
            },
            format='json',
        )

        # Save Mix on MCA101 (t1=Primary, t2=Co-Teacher) + Cross-dept teacher on MCA102
        alloc_res = c.post(
            '/api/pg/mca/allocations/',
            {
                'batch': self.pg_batch.name,
                'semester': 1,
                'allocations': [
                    {
                        'subject_id': self.mca_s1_theory.id,
                        'is_shared': True,
                        'teacher_ids': [self.t1.id, self.t2.id],
                        'primary_teacher_id': self.t1.id,
                    },
                    {
                        'subject_id': self.mca_s1_lab.id,
                        'is_shared': False,
                        'teacher_ids': [self.cross_tp.id],
                        'primary_teacher_id': self.cross_tp.id,
                    },
                ],
            },
            format='json',
        )
        self.assertEqual(alloc_res.status_code, 200)

        # Reload allocations and verify Mix + Primary state
        get_alloc = c.get(f'/api/pg/mca/allocations/?batch={self.pg_batch.name}&semester=1')
        self.assertEqual(get_alloc.status_code, 200)
        by_sub = {s['id']: s for s in get_alloc.data['subjects']}
        m101 = by_sub[self.mca_s1_theory.id]
        self.assertTrue(m101['is_shared'])
        self.assertEqual(set(m101['assigned_teacher_ids']), {self.t1.id, self.t2.id})
        self.assertEqual(m101['primary_teacher_id'], self.t1.id)

        m102 = by_sub[self.mca_s1_lab.id]
        self.assertEqual(m102['approval_status'], 'PENDING')

        # Both assigned MCA Mix teachers appear in Subject Teacher subject-options with attendance enabled
        for u, expected_primary in ((self.t1_user, True), (self.t2_user, False)):
            tc = self._client(u)
            opts = tc.get('/api/v1/attendance/sessions/subject-options/?scope=subject_teacher')
            self.assertEqual(opts.status_code, 200)
            matched = [s for s in opts.data['subjects'] if s['subject_id'] == self.mca_s1_theory.id]
            self.assertEqual(len(matched), 1)
            self.assertTrue(matched[0]['can_take_attendance'])
            self.assertEqual(matched[0]['academic_level'], 'PG')
            self.assertEqual(matched[0]['is_primary'], expected_primary)
