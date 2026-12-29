import uuid
from datetime import date as dt_date

from django.core.exceptions import ValidationError
from django.test import TransactionTestCase
from django.urls import resolve
from rest_framework.test import APIClient

from academics.models import (
    AcademicClass,
    AcademicLevel,
    AcademicYear,
    Course,
    CourseBasket,
    CourseBasketItem,
    Department,
    DepartmentHODAssignment,
    MbaSchemeConfig,
    MbaSpecializationTrack,
    MbaStudentEnrollment,
    Subject,
    is_mba_pg_department,
)
from accounts.models import CustomUser
from faculty.models import ClassTeacherAssignment, TeacherAssignment, TeacherProfile
from students.models import (
    ParentProfile,
    ParentStudentLink,
    StudentAcademicEnrollment,
    StudentMaster,
    StudentSubjectEnrollment,
)


class PgMbaBasketAndSpecializationTests(TransactionTestCase):
    """
    Tests PG MBA course basket, specialization tracks, pool vs pick count decoupling,
    common-flow Sem 1/2 enforcement, strict non-MBA HTTP 403 isolation, and DB constraints.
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
        self.ug_dept = Department.objects.create(
            name='Bachelor of Business Administration',
            code='BBA',
            academic_level=AcademicLevel.UG,
            is_active=True,
        )

        self.pg_batch = AcademicYear.objects.create(
            name='2026-28',
            academic_level=AcademicLevel.PG,
            semester_count=4,
            start_date=dt_date(2026, 7, 1),
            end_date=dt_date(2028, 5, 31),
            is_current=True,
            is_archived=False,
        )
        self.ug_batch = AcademicYear.objects.create(
            name='2026-30',
            academic_level=AcademicLevel.UG,
            semester_count=8,
            start_date=dt_date(2026, 7, 1),
            end_date=dt_date(2030, 5, 31),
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

        # Create Users
        self.mba_hod = CustomUser.objects.create_user(
            username='mba_hod_test',
            email='mbahod@chmm.edu',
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
            employee_id='MBAHOD01',
        )

        self.mca_hod = CustomUser.objects.create_user(
            username='mca_hod_test',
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
            employee_id='MCAHOD01',
        )

        self.ug_hod = CustomUser.objects.create_user(
            username='bba_hod_test',
            email='bbahod@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.HOD,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.UG,
        )
        DepartmentHODAssignment.objects.create(department=self.ug_dept, hod=self.ug_hod, is_active=True)

        self.principal = CustomUser.objects.create_user(
            username='principal_mba_test',
            email='principal@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.PRINCIPAL,
            account_status=CustomUser.AccountStatus.ACTIVE,
        )

        self.mba_stu_user = CustomUser.objects.create_user(
            username='mba_stu1',
            email='mbastu1@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.STUDENT,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        self.mba_student = StudentMaster.objects.create(
            user=self.mba_stu_user,
            admission_number='MBA26001',
            register_number='UKMBA26001',
            department=self.mba_dept,
            course=self.mba_course,
            is_approved=True,
            academic_status=StudentMaster.AcademicStatus.ACTIVE,
        )

        self.mca_stu_user = CustomUser.objects.create_user(
            username='mca_stu1',
            email='mcastu1@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.STUDENT,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        self.mca_student = StudentMaster.objects.create(
            user=self.mca_stu_user,
            admission_number='MCA26001',
            register_number='UKMCA26001',
            department=self.mca_dept,
            course=self.mca_course,
            is_approved=True,
            academic_status=StudentMaster.AcademicStatus.ACTIVE,
        )

        # Create real MBA Subjects across Sem 1 & Sem 3 + an MCA subject
        self.s1_subs = [
            Subject.objects.create(course=self.mba_course, semester_number=1, code=f'MBA10{i}', name=f'MBA Common {i}', credits=4)
            for i in range(1, 5)
        ]
        self.core_s3 = [
            Subject.objects.create(course=self.mba_course, semester_number=3, code=f'MBA3C{i}', name=f'MBA S3 Core {i}', credits=4)
            for i in range(1, 4)
        ]
        self.fin_maj = [
            Subject.objects.create(course=self.mba_course, semester_number=3, code=f'MBA3FM{i}', name=f'Finance Major {i}', credits=4)
            for i in range(1, 5)
        ]
        self.fin_min = [
            Subject.objects.create(course=self.mba_course, semester_number=3, code=f'MBA3Fn{i}', name=f'Finance Minor {i}', credits=3)
            for i in range(1, 5)
        ]
        self.hr_maj = [
            Subject.objects.create(course=self.mba_course, semester_number=3, code=f'MBA3HM{i}', name=f'HR Major {i}', credits=4)
            for i in range(1, 4)
        ]
        self.hr_min = [
            Subject.objects.create(course=self.mba_course, semester_number=3, code=f'MBA3Hn{i}', name=f'HR Minor {i}', credits=3)
            for i in range(1, 5)
        ]
        self.mkt_maj = [
            Subject.objects.create(course=self.mba_course, semester_number=3, code=f'MBA3MM{i}', name=f'MKT Major {i}', credits=4)
            for i in range(1, 4)
        ]
        self.mkt_min = [
            Subject.objects.create(course=self.mba_course, semester_number=3, code=f'MBA3Mn{i}', name=f'MKT Minor {i}', credits=3)
            for i in range(1, 4)
        ]
        self.mca_sub = Subject.objects.create(
            course=self.mca_course, semester_number=3, code='MCA301', name='MCA Core Paper', credits=4
        )

    def _client(self, user):
        c = APIClient()
        c.force_authenticate(user=user)
        return c

    def test_url_resolution_and_mba_dept_detection(self):
        self.assertTrue(is_mba_pg_department(self.mba_dept))
        self.assertFalse(is_mba_pg_department(self.mca_dept))
        self.assertFalse(is_mba_pg_department(self.ug_dept))

        self.assertEqual(resolve('/api/pg/mba/schemes/').url_name, 'pg-mba-schemes')
        self.assertEqual(resolve('/api/pg/mba/schemes/12/tracks/').url_name, 'pg-mba-scheme-tracks')
        self.assertEqual(resolve('/api/pg/mba/allocations/').url_name, 'pg-mba-allocations')
        self.assertEqual(resolve('/api/pg/mba/selection-options/').url_name, 'pg-mba-selection-options')
        self.assertEqual(resolve('/api/pg/mba/selection/').url_name, 'pg-mba-selection-submit')

    def test_non_mba_and_unauthorized_roles_return_403(self):
        scheme = MbaSchemeConfig.objects.create(
            department=self.mba_dept, academic_year=self.pg_batch, semester=3, is_common_flow=False
        )
        kw = {'HTTP_HOST': 'localhost'}

        # MCA HOD (PG non-MBA) & UG BBA HOD -> 403
        for u in (self.mca_hod, self.ug_hod):
            c = self._client(u)
            self.assertEqual(c.get('/api/pg/mba/schemes/', **kw).status_code, 403)
            self.assertEqual(c.put(f'/api/pg/mba/schemes/{scheme.id}/tracks/', {'tracks': []}, format='json', **kw).status_code, 403)
            self.assertEqual(c.get(f'/api/pg/mba/selection-options/?batch={self.pg_batch.id}&semester=3', **kw).status_code, 403)
            self.assertEqual(c.post('/api/pg/mba/selection/', {'scheme_id': scheme.id}, format='json', **kw).status_code, 403)

        # MCA Student -> 403
        mca_c = self._client(self.mca_stu_user)
        self.assertEqual(mca_c.get(f'/api/pg/mba/selection-options/?batch={self.pg_batch.id}&semester=3', **kw).status_code, 403)
        self.assertEqual(mca_c.post('/api/pg/mba/selection/', {'scheme_id': scheme.id}, format='json', **kw).status_code, 403)

        # MBA Student cannot access HOD management endpoints -> 403
        mba_stu_c = self._client(self.mba_stu_user)
        self.assertEqual(mba_stu_c.get('/api/pg/mba/schemes/', **kw).status_code, 403)
        self.assertEqual(mba_stu_c.put(f'/api/pg/mba/schemes/{scheme.id}/tracks/', {'tracks': []}, format='json', **kw).status_code, 403)

        # Principal is read-only: GET 200, POST/PUT 403, and cross-dept MCA header -> 403
        pri_c = self._client(self.principal)
        r_pri_get = pri_c.get('/api/pg/mba/schemes/', **kw)
        self.assertEqual(r_pri_get.status_code, 200)
        self.assertTrue(r_pri_get.data['read_only'])
        self.assertEqual(pri_c.put(f'/api/pg/mba/schemes/{scheme.id}/tracks/', {'tracks': []}, format='json', **kw).status_code, 403)
        self.assertEqual(pri_c.get(f'/api/pg/mba/schemes/?department_id={self.mca_dept.id}', **kw).status_code, 403)

    def test_sem1_and_sem2_common_flow_rejects_tracks_and_specialization_selection(self):
        kw = {'HTTP_HOST': 'localhost'}
        hod_c = self._client(self.mba_hod)

        # Model rejects non-common-flow on Sem 1
        with self.assertRaises(ValidationError):
            MbaSchemeConfig.objects.create(
                department=self.mba_dept, academic_year=self.pg_batch, semester=1, is_common_flow=False
            )

        # Create Sem 1 common scheme via API
        res_create = hod_c.post(
            '/api/pg/mba/schemes/',
            {
                'batch': self.pg_batch.name,
                'semester': 1,
                'core_subject_ids': [s.id for s in self.s1_subs],
            },
            format='json',
            **kw,
        )
        self.assertEqual(res_create.status_code, 201)
        self.assertTrue(res_create.data['is_common_flow'])
        scheme_id = res_create.data['id']

        # Reject track setup on common-flow scheme
        res_tracks = hod_c.put(
            f'/api/pg/mba/schemes/{scheme_id}/tracks/',
            {'tracks': [{'code': 'FIN', 'name': 'Finance', 'major_required_count': 4, 'minor_required_count': 1}]},
            format='json',
            **kw,
        )
        self.assertEqual(res_tracks.status_code, 400)
        self.assertEqual(res_tracks.data['code'], 'COMMON_FLOW_SCHEME')

        # Student selection-options shows common flow with zero tracks
        stu_c = self._client(self.mba_stu_user)
        res_opts = stu_c.get(f'/api/pg/mba/selection-options/?batch={self.pg_batch.name}&semester=1', **kw)
        self.assertEqual(res_opts.status_code, 200)
        self.assertTrue(res_opts.data['is_common_flow'])
        self.assertFalse(res_opts.data['requires_specialization'])
        self.assertEqual(len(res_opts.data['core_subjects']), 4)
        self.assertEqual(res_opts.data['tracks'], [])

        # Student specialization submission on common-flow scheme must fail with HTTP 400
        res_sel = stu_c.post(
            '/api/pg/mba/selection/',
            {'batch': self.pg_batch.name, 'semester': 1, 'major_track_id': 999},
            format='json',
            **kw,
        )
        self.assertEqual(res_sel.status_code, 400)
        self.assertEqual(res_sel.data['code'], 'COMMON_FLOW_SCHEME')

    def test_sem3_configurable_tracks_pool_decoupling_and_validation_codes(self):
        kw = {'HTTP_HOST': 'localhost'}
        hod_c = self._client(self.mba_hod)

        # Create Sem 3 scheme with 3 Core papers (proving dynamic totals like 3+4+1=8 or 2+3+2=7, never hardcoded)
        res_s3 = hod_c.post(
            '/api/pg/mba/schemes/',
            {
                'batch': self.pg_batch.name,
                'semester': 3,
                'is_common_flow': False,
                'core_subject_ids': [s.id for s in self.core_s3],
            },
            format='json',
            **kw,
        )
        self.assertEqual(res_s3.status_code, 201)
        scheme_id = res_s3.data['id']

        # Put 4 subjects into FIN minor_pool while minor_required_count=1 (pool size decoupled from required picks)
        tracks_payload = {
            'tracks': [
                {
                    'code': 'FIN',
                    'name': 'Finance',
                    'major_required_count': 4,
                    'minor_required_count': 1,
                    'disallow_self_minor': True,
                    'major_pool_subject_ids': [s.id for s in self.fin_maj],
                    'minor_pool_subject_ids': [s.id for s in self.fin_min],
                },
                {
                    'code': 'HR',
                    'name': 'Human Resource',
                    'major_required_count': 3,
                    'minor_required_count': 2,
                    'disallow_self_minor': True,
                    'major_pool_subject_ids': [s.id for s in self.hr_maj],
                    'minor_pool_subject_ids': [s.id for s in self.hr_min],
                },
                {
                    'code': 'MKT',
                    'name': 'Marketing',
                    'major_required_count': 3,
                    'minor_required_count': 2,
                    'disallow_self_minor': True,
                    'major_pool_subject_ids': [s.id for s in self.mkt_maj],
                    'minor_pool_subject_ids': [s.id for s in self.mkt_min],
                },
            ]
        }
        res_put = hod_c.put(f'/api/pg/mba/schemes/{scheme_id}/tracks/', tracks_payload, format='json', **kw)
        self.assertEqual(res_put.status_code, 200)
        tracks_by_code = {t['code']: t for t in res_put.data['tracks']}
        self.assertEqual(tracks_by_code['FIN']['minor_pool_size'], 4)
        self.assertEqual(tracks_by_code['FIN']['minor_required_count'], 1)
        # eligible_minor_subjects for FIN must NOT contain any FIN minor subjects
        fin_eligible_ids = {s['id'] for s in tracks_by_code['FIN']['eligible_minor_subjects']}
        self.assertTrue(fin_eligible_ids.isdisjoint({s.id for s in self.fin_min}))

        # Reject cross-department (MCA) subject ID inside HOD track configuration
        bad_tracks = {
            'tracks': [{
                'code': 'FIN',
                'name': 'Finance',
                'major_required_count': 1,
                'minor_required_count': 1,
                'major_pool_subject_ids': [self.mca_sub.id],
                'minor_pool_subject_ids': [],
            }]
        }
        self.assertEqual(
            hod_c.put(f'/api/pg/mba/schemes/{scheme_id}/tracks/', bad_tracks, format='json', **kw).status_code,
            400,
        )

        # Student inspects selection-options
        stu_c = self._client(self.mba_stu_user)
        res_opts = stu_c.get(f'/api/pg/mba/selection-options/?batch={self.pg_batch.id}&semester=3', **kw)
        self.assertEqual(res_opts.status_code, 200)
        fin_id = tracks_by_code['FIN']['id']
        hr_id = tracks_by_code['HR']['id']

        # 1. SELF_MINOR_NOT_ALLOWED (FIN major picking a FIN minor paper)
        res_self = stu_c.post(
            '/api/pg/mba/selection/',
            {'scheme_id': scheme_id, 'major_track_id': fin_id, 'selected_minor_subject_ids': [self.fin_min[0].id]},
            format='json',
            **kw,
        )
        self.assertEqual(res_self.status_code, 400)
        self.assertEqual(res_self.data['code'], 'SELF_MINOR_NOT_ALLOWED')

        # 2. OUT_OF_POOL_SUBJECT (picking Core paper or MCA paper as Minor)
        res_oop_core = stu_c.post(
            '/api/pg/mba/selection/',
            {'scheme_id': scheme_id, 'major_track_id': fin_id, 'selected_minor_subject_ids': [self.core_s3[0].id]},
            format='json',
            **kw,
        )
        self.assertEqual(res_oop_core.status_code, 400)
        self.assertEqual(res_oop_core.data['code'], 'OUT_OF_POOL_SUBJECT')

        res_oop_mca = stu_c.post(
            '/api/pg/mba/selection/',
            {'scheme_id': scheme_id, 'major_track_id': fin_id, 'selected_minor_subject_ids': [self.mca_sub.id]},
            format='json',
            **kw,
        )
        self.assertEqual(res_oop_mca.status_code, 400)
        self.assertEqual(res_oop_mca.data['code'], 'OUT_OF_POOL_SUBJECT')

        # 3. INVALID_MINOR_COUNT (FIN requires 1 minor, sent 2 HR minors)
        res_cnt = stu_c.post(
            '/api/pg/mba/selection/',
            {'scheme_id': scheme_id, 'major_track_id': fin_id, 'selected_minor_subject_ids': [self.hr_min[0].id, self.hr_min[1].id]},
            format='json',
            **kw,
        )
        self.assertEqual(res_cnt.status_code, 400)
        self.assertEqual(res_cnt.data['code'], 'INVALID_MINOR_COUNT')

        # 4. Valid FIN submission (4 major + 1 HR minor + 3 core) -> HTTP 201
        res_ok = stu_c.post(
            '/api/pg/mba/selection/',
            {'scheme_id': scheme_id, 'major_track_id': fin_id, 'selected_minor_subject_ids': [self.hr_min[0].id]},
            format='json',
            **kw,
        )
        self.assertEqual(res_ok.status_code, 201)
        self.assertEqual(res_ok.data['enrollment']['major_track_code'], 'FIN')
        self.assertEqual(res_ok.data['enrollment']['selected_minor_subject_ids'], [self.hr_min[0].id])

        # 5. Dynamic reconfiguration (proves total papers != hardcoded 8, e.g., HR with 2 core + 2 major + 2 minor = 6;
        # and student updating selection reuses unique (student, scheme) row via HTTP 200)
        tracks_payload['tracks'][1]['major_required_count'] = 2
        tracks_payload['tracks'][1]['minor_required_count'] = 2
        hod_c.put(
            f'/api/pg/mba/schemes/{scheme_id}/tracks/',
            {
                'core_subject_ids': [self.core_s3[0].id, self.core_s3[1].id],
                'tracks': tracks_payload['tracks'],
            },
            format='json',
            **kw,
        )
        res_upd = stu_c.post(
            '/api/pg/mba/selection/',
            {'scheme_id': scheme_id, 'major_track_id': hr_id, 'selected_minor_subject_ids': [self.fin_min[0].id, self.mkt_min[0].id]},
            format='json',
            **kw,
        )
        self.assertEqual(res_upd.status_code, 200)
        self.assertEqual(res_upd.data['enrollment']['total_papers'], 6)
        self.assertEqual(MbaStudentEnrollment.objects.filter(student=self.mba_student, scheme_id=scheme_id).count(), 1)

    def test_mba_allocations_and_class_teacher_student_sync(self):
        kw = {'HTTP_HOST': 'localhost'}
        hod_c = self._client(self.mba_hod)

        # Create MBA Teacher (also assigned as MBA Class Teacher) + cohort enrollment for MBA student
        mba_fac_user = CustomUser.objects.create_user(
            username='mba_fac1',
            email='mbafac1@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.TEACHER,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        mba_fac = TeacherProfile.objects.create(
            user=mba_fac_user,
            department=self.mba_dept,
            academic_level=AcademicLevel.PG,
            employee_id='MBAFAC01',
        )
        mba_ac_y2 = AcademicClass.objects.create(
            academic_year=self.pg_batch,
            course=self.mba_course,
            class_teacher=mba_fac,
            year_number=2,
            academic_level=AcademicLevel.PG,
            active_semester=3,
            active_semesters=[3],
            is_active=True,
        )
        ClassTeacherAssignment.objects.update_or_create(
            academic_class=mba_ac_y2,
            defaults={'faculty': mba_fac_user},
        )
        StudentAcademicEnrollment.objects.create(
            student=self.mba_student,
            academic_class=mba_ac_y2,
            roll_number='MBA01',
            status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
        )

        # Configure Sem 3 scheme & tracks
        res_s3 = hod_c.post(
            '/api/pg/mba/schemes/',
            {'batch': self.pg_batch.name, 'semester': 3, 'is_common_flow': False, 'core_subject_ids': [self.core_s3[0].id]},
            format='json',
            **kw,
        )
        self.assertEqual(res_s3.status_code, 201)
        scheme_id = res_s3.data['id']
        res_tr = hod_c.put(
            f'/api/pg/mba/schemes/{scheme_id}/tracks/',
            {
                'tracks': [
                    {
                        'code': 'FIN',
                        'name': 'Finance',
                        'major_required_count': 4,
                        'minor_required_count': 1,
                        'major_pool_subject_ids': [s.id for s in self.fin_maj],
                        'minor_pool_subject_ids': [s.id for s in self.fin_min],
                    },
                    {
                        'code': 'HR',
                        'name': 'Human Resource',
                        'major_required_count': 3,
                        'minor_required_count': 2,
                        'major_pool_subject_ids': [s.id for s in self.hr_maj],
                        'minor_pool_subject_ids': [s.id for s in self.hr_min],
                    },
                ]
            },
            format='json',
            **kw,
        )
        self.assertEqual(res_tr.status_code, 200)
        fin_id = next(t['id'] for t in res_tr.data['tracks'] if t['code'] == 'FIN')

        # Reload scheme GET returns saved core + tracks cleanly (Task 2 persistence)
        res_reload = hod_c.get(f'/api/pg/mba/schemes/?batch={self.pg_batch.name}&semester=3', **kw)
        self.assertEqual(res_reload.status_code, 200)
        self.assertEqual(len(res_reload.data['scheme']['core_subjects']), 1)
        self.assertEqual(len(res_reload.data['scheme']['tracks']), 2)

        # Task 3: Save PG MBA allocations grouped by Common Core + Track Major/Minor
        alloc_res = hod_c.post(
            '/api/pg/mba/allocations/',
            {
                'scheme_id': scheme_id,
                'allocations': [
                    {'subject_id': self.core_s3[0].id, 'teacher_ids': [mba_fac.id]},
                    {'subject_id': self.fin_maj[0].id, 'teacher_ids': [mba_fac.id]},
                    {'subject_id': self.hr_min[0].id, 'teacher_ids': [mba_fac.id]},
                ],
            },
            format='json',
            **kw,
        )
        self.assertEqual(alloc_res.status_code, 200)
        self.assertEqual(alloc_res.data['common_core'][0]['assigned_teacher_id'], mba_fac.id)
        # Verify real TeacherAssignment rows exist for Subject Teacher portal visibility
        self.assertEqual(
            TeacherAssignment.objects.filter(teacher=mba_fac, academic_class=mba_ac_y2, is_active=True, approval_status='APPROVED').count(),
            3,
        )

        # Non-MBA HOD cannot access allocations -> 403
        self.assertEqual(self._client(self.mca_hod).get('/api/pg/mba/allocations/', **kw).status_code, 403)

        # Task 4: Class Teacher saves selection -> Student portal immediately sees Registered
        ct_c = self._client(mba_fac_user)
        res_ct_save = ct_c.post(
            '/api/pg/mba/selection/',
            {
                'scheme_id': scheme_id,
                'student_id': str(self.mba_student.id),
                'major_track_id': fin_id,
                'selected_minor_subject_ids': [self.hr_min[0].id],
            },
            format='json',
            **kw,
        )
        self.assertEqual(res_ct_save.status_code, 201)

        # Student portal reads same selection + Class Teacher roster/audit shows Registered
        stu_opts = self._client(self.mba_stu_user).get(
            f'/api/pg/mba/selection-options/?batch={self.pg_batch.name}&semester=3', **kw
        )
        self.assertEqual(stu_opts.status_code, 200)
        self.assertEqual(stu_opts.data['current_selection']['major_track_id'], fin_id)
        self.assertEqual(stu_opts.data['current_selection']['selected_minor_subject_ids'], [self.hr_min[0].id])

        audit_res = ct_c.get(
            f'/api/v1/students/course-registration/class-audit/?class_id={mba_ac_y2.id}&semester=3', **kw
        )
        self.assertEqual(audit_res.status_code, 200)
        self.assertEqual(audit_res.data['students'][0]['status'], 'Registered')

    def test_scheme_subject_id_validation_and_resave_preserves_tracks(self):
        from datetime import timedelta
        from django.utils import timezone

        mba_ac_y2 = AcademicClass.objects.create(
            academic_year=self.pg_batch,
            course=self.mba_course,
            year_number=2,
            academic_level=AcademicLevel.PG,
            active_semester=3,
            active_semesters=[3],
            is_active=True,
        )
        now = timezone.now()
        basket = CourseBasket.objects.create(
            academic_class=mba_ac_y2,
            semester_number=3,
            name='MBA Sem 3 Test Pool',
            registration_start=now - timedelta(days=1),
            registration_end=now + timedelta(days=30),
            required_courses_count=6,
            is_active=True,
        )
        # Ensure CourseBasketItem PK differs from valid Subject PKs so invalid CourseBasketItem IDs are tested
        basket_item = CourseBasketItem.objects.create(
            id=999123,
            course_basket=basket,
            subject=self.core_s3[0],
            paper_type='CORE',
            is_active=False,
        )

        hod_c = self._client(self.mba_hod)
        kw = {'HTTP_X_DEPARTMENT_ID': str(self.mba_dept.id)}

        # Sending CourseBasketItem.id as Subject ID must return HTTP 400 with structured field details
        bad_res = hod_c.post(
            '/api/pg/mba/schemes/',
            {
                'batch': self.pg_batch.name,
                'semester': 3,
                'is_common_flow': False,
                'core_subject_ids': [basket_item.id],
            },
            format='json',
            **kw,
        )
        self.assertEqual(bad_res.status_code, 400)
        self.assertEqual(bad_res.data.get('code'), 'OUT_OF_POOL_SUBJECT')
        self.assertEqual(bad_res.data.get('field'), 'core_subject_ids')
        self.assertEqual(bad_res.data.get('invalid_ids'), [basket_item.id])
        self.assertIn('All core subjects must be active subjects belonging to the PG MBA department.', bad_res.data.get('detail', ''))

        # Non-integer / negative values return INVALID_SUBJECT_ID on core_subject_ids
        bad_fmt = hod_c.post(
            '/api/pg/mba/schemes/',
            {
                'batch': self.pg_batch.name,
                'semester': 3,
                'is_common_flow': False,
                'core_subject_ids': ['abc', -5],
            },
            format='json',
            **kw,
        )
        self.assertEqual(bad_fmt.status_code, 400)
        self.assertEqual(bad_fmt.data.get('code'), 'INVALID_SUBJECT_ID')
        self.assertEqual(bad_fmt.data.get('field'), 'core_subject_ids')

        # Valid integer / numeric-string MBA Subject IDs succeed
        ok_res = hod_c.post(
            '/api/pg/mba/schemes/',
            {
                'batch': self.pg_batch.name,
                'semester': 3,
                'is_common_flow': False,
                'core_subject_ids': [str(self.core_s3[0].id), self.core_s3[1].id],
            },
            format='json',
            **kw,
        )
        self.assertEqual(ok_res.status_code, 201)
        scheme_id = ok_res.data['id']
        self.assertEqual([s['subject_id'] for s in ok_res.data['core_subjects']], [self.core_s3[0].id, self.core_s3[1].id])

        # Configure tracks on Sem 3 scheme
        tr_res = hod_c.put(
            f'/api/pg/mba/schemes/{scheme_id}/tracks/',
            {
                'tracks': [
                    {
                        'code': 'FIN',
                        'name': 'Finance',
                        'major_required_count': 4,
                        'minor_required_count': 1,
                        'major_pool_subject_ids': [s.id for s in self.fin_maj],
                        'minor_pool_subject_ids': [s.id for s in self.fin_min],
                    }
                ]
            },
            format='json',
            **kw,
        )
        self.assertEqual(tr_res.status_code, 200)
        self.assertEqual(len(tr_res.data['tracks']), 1)

        # Re-saving core_subject_ids via POST /api/pg/mba/schemes/ keeps existing tracks intact
        resave_res = hod_c.post(
            '/api/pg/mba/schemes/',
            {
                'batch': self.pg_batch.name,
                'semester': 3,
                'is_common_flow': False,
                'core_subject_ids': [self.core_s3[0].id, self.core_s3[1].id, self.core_s3[2].id],
            },
            format='json',
            **kw,
        )
        self.assertEqual(resave_res.status_code, 200)
        self.assertEqual(len(resave_res.data['core_subjects']), 3)
        self.assertEqual(len(resave_res.data['tracks']), 1)
        self.assertEqual(resave_res.data['tracks'][0]['code'], 'FIN')

        # Sem 1 common flow saves cleanly and reloads
        sem1_res = hod_c.post(
            '/api/pg/mba/schemes/',
            {
                'batch': self.pg_batch.name,
                'semester': 1,
                'is_common_flow': True,
                'core_subject_ids': [self.s1_subs[0].id, self.s1_subs[1].id],
            },
            format='json',
            **kw,
        )
        self.assertEqual(sem1_res.status_code, 201)
        reload_sem1 = hod_c.get(f'/api/pg/mba/schemes/?batch={self.pg_batch.name}&semester=1', **kw)
        self.assertEqual(reload_sem1.status_code, 200)
        self.assertEqual(len(reload_sem1.data['scheme']['core_subjects']), 2)

    def test_mba_mix_shared_allocations_and_primary_only_marks_entry(self):
        # Set up MBA Year 2 class, enrolled student, two MBA teachers + one cross-dept teacher
        mba_ac_y2 = AcademicClass.objects.create(
            academic_year=self.pg_batch,
            course=self.mba_course,
            year_number=2,
            academic_level=AcademicLevel.PG,
            active_semester=3,
            active_semesters=[3],
            is_active=True,
        )
        stu_enr = StudentAcademicEnrollment.objects.create(
            student=self.mba_student,
            academic_class=mba_ac_y2,
            roll_number='MBA99',
            status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
        )

        fac1_user = CustomUser.objects.create_user(
            username='mba_mix_fac1',
            email='mbamix1@chmm.edu',
            password='Password123!',
            first_name='Alice',
            last_name='Primary',
            role=CustomUser.Role.TEACHER,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        fac1 = TeacherProfile.objects.create(
            user=fac1_user,
            department=self.mba_dept,
            academic_level=AcademicLevel.PG,
            employee_id='MBAMIX01',
        )

        fac2_user = CustomUser.objects.create_user(
            username='mba_mix_fac2',
            email='mbamix2@chmm.edu',
            password='Password123!',
            first_name='Bob',
            last_name='CoTeacher',
            role=CustomUser.Role.TEACHER,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        fac2 = TeacherProfile.objects.create(
            user=fac2_user,
            department=self.mba_dept,
            academic_level=AcademicLevel.PG,
            employee_id='MBAMIX02',
        )

        cross_user = CustomUser.objects.create_user(
            username='mca_cross_fac',
            email='mcacross@chmm.edu',
            password='Password123!',
            first_name='Cara',
            last_name='Cross',
            role=CustomUser.Role.TEACHER,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        cross_fac = TeacherProfile.objects.create(
            user=cross_user,
            department=self.mca_dept,
            academic_level=AcademicLevel.PG,
            employee_id='MCACROSS01',
        )

        admin_user = CustomUser.objects.create_user(
            username='mba_admin_test',
            email='mbaadmin@chmm.edu',
            password='Password123!',
            role=CustomUser.Role.ADMIN,
            account_status=CustomUser.AccountStatus.ACTIVE,
            is_staff=True,
        )

        hod_c = self._client(self.mba_hod)
        kw = {'HTTP_X_DEPARTMENT_ID': str(self.mba_dept.id)}

        # Configure Sem 3 scheme with core_s3[0] & core_s3[1]
        res_s3 = hod_c.post(
            '/api/pg/mba/schemes/',
            {
                'batch': self.pg_batch.name,
                'semester': 3,
                'is_common_flow': False,
                'core_subject_ids': [self.core_s3[0].id, self.core_s3[1].id],
            },
            format='json',
            **kw,
        )
        self.assertEqual(res_s3.status_code, 201)
        scheme_id = res_s3.data['id']

        # Invalid primary_teacher_id not in teacher_ids must fail with 400
        bad_prim = hod_c.post(
            '/api/pg/mba/allocations/',
            {
                'scheme_id': scheme_id,
                'allocations': [
                    {
                        'subject_id': self.core_s3[0].id,
                        'is_shared': True,
                        'teacher_ids': [fac1.id, fac2.id],
                        'primary_teacher_id': cross_fac.id,
                    }
                ],
            },
            format='json',
            **kw,
        )
        self.assertEqual(bad_prim.status_code, 400)
        self.assertEqual(bad_prim.data.get('code'), 'INVALID_PRIMARY_TEACHER')

        # Save Mix allocation: fac2 is Primary, fac1 is Co-teacher, cross_fac on core_s3[1]
        save_mix = hod_c.post(
            '/api/pg/mba/allocations/',
            {
                'scheme_id': scheme_id,
                'allocations': [
                    {
                        'subject_id': self.core_s3[0].id,
                        'is_shared': True,
                        'teacher_ids': [fac1.id, fac2.id],
                        'primary_teacher_id': fac2.id,
                    },
                    {
                        'subject_id': self.core_s3[1].id,
                        'is_shared': True,
                        'teacher_ids': [fac1.id, cross_fac.id],
                        'primary_teacher_id': fac1.id,
                    },
                ],
            },
            format='json',
            **kw,
        )
        self.assertEqual(save_mix.status_code, 200)

        paper0 = next(p for p in save_mix.data['common_core'] if p['id'] == self.core_s3[0].id)
        self.assertTrue(paper0['is_shared'])
        self.assertEqual(paper0['primary_teacher_id'], fac2.id)
        self.assertEqual(set(paper0['assigned_teacher_ids']), {fac1.id, fac2.id})

        # Reload via GET /api/pg/mba/allocations/ returns accurate Mix fields
        reload_res = hod_c.get(f'/api/pg/mba/allocations/?batch={self.pg_batch.name}&semester=3', **kw)
        self.assertEqual(reload_res.status_code, 200)
        reloaded_p0 = next(p for p in reload_res.data['common_core'] if p['id'] == self.core_s3[0].id)
        self.assertTrue(reloaded_p0['is_shared'])
        self.assertEqual(reloaded_p0['primary_teacher_id'], fac2.id)
        self.assertEqual(set(reloaded_p0['assigned_teacher_ids']), {fac1.id, fac2.id})

        # Verify exact single Primary row in PostgreSQL
        ta_fac2 = TeacherAssignment.objects.get(academic_class=mba_ac_y2, subject=self.core_s3[0], teacher=fac2, is_active=True)
        ta_fac1 = TeacherAssignment.objects.get(academic_class=mba_ac_y2, subject=self.core_s3[0], teacher=fac1, is_active=True)
        self.assertTrue(ta_fac2.is_primary)
        self.assertFalse(ta_fac2.is_sharing)
        self.assertFalse(ta_fac1.is_primary)
        self.assertFalse(ta_fac1.is_sharing)

        # Enroll student into core_s3[0]'s CourseBasketItem so marks payload targets valid student enrollment
        StudentSubjectEnrollment.objects.get_or_create(
            student_academic_enrollment=stu_enr,
            course_basket_item=ta_fac2.course_basket_item,
            defaults={'status': StudentSubjectEnrollment.Status.REGISTERED},
        )

        # Co-teacher (non-primary) MUST be blocked (HTTP 403) across internal/external/assignment marks entry
        c_co = self._client(fac1_user)
        c_prim = self._client(fac2_user)
        c_admin = self._client(admin_user)

        cca_payload_co = {
            'assignment_id': ta_fac1.id,
            'status': 'DRAFT',
            'marks': [{'enrollment_id': stu_enr.id, 'lecture_sa': 10, 'lecture_fa': 10}],
        }
        self.assertEqual(c_co.post('/api/v1/marks/internal/bulk-save/', cca_payload_co, format='json').status_code, 403)

        ese_payload_co = {
            'assignment_id': ta_fac1.id,
            'exam_type': 'UNIVERSITY_THEORY_ESE',
            'status': 'DRAFT',
            'marks': [{'enrollment_id': stu_enr.id, 'marks': 45}],
        }
        self.assertEqual(c_co.post('/api/v1/marks/term-results/bulk-save/', ese_payload_co, format='json').status_code, 403)

        model_payload_co = {
            'assignment_id': ta_fac1.id,
            'term_code': 'model_exam',
            'max_marks': 50,
            'records': [{'enrollment_id': stu_enr.id, 'marks_obtained': 38}],
        }
        self.assertEqual(c_co.post('/api/v1/marks/term-results/bulk-save/', model_payload_co, format='json').status_code, 403)

        assg_payload_co = {
            'assignment_id': ta_fac1.id,
            'criteria': 'Assignment 1',
            'max_marks': 10,
            'records': [{'enrollment_id': stu_enr.id, 'marks_obtained': 8}],
        }
        self.assertEqual(c_co.post('/api/v1/academics/assignments/', assg_payload_co, format='json').status_code, 403)

        # Primary teacher (fac2) succeeds across Internal CCA, External ESE, Model Exam, and Assignment
        cca_payload_prim = {**cca_payload_co, 'assignment_id': ta_fac2.id}
        ese_payload_prim = {**ese_payload_co, 'assignment_id': ta_fac2.id}
        model_payload_prim = {**model_payload_co, 'assignment_id': ta_fac2.id}
        assg_payload_prim = {**assg_payload_co, 'assignment_id': ta_fac2.id}

        self.assertEqual(c_prim.post('/api/v1/marks/internal/bulk-save/', cca_payload_prim, format='json').status_code, 200)
        self.assertEqual(c_prim.post('/api/v1/marks/term-results/bulk-save/', ese_payload_prim, format='json').status_code, 200)
        self.assertEqual(c_prim.post('/api/v1/marks/term-results/bulk-save/', model_payload_prim, format='json').status_code, 200)
        self.assertEqual(c_prim.post('/api/v1/academics/assignments/', assg_payload_prim, format='json').status_code, 200)

        # AssessmentViewSet enforces Primary-only for teachers too
        self.assertEqual(
            c_co.post(
                '/api/v1/grading/assessments/',
                {
                    'assignment': ta_fac1.id,
                    'title': 'Quiz',
                    'assessment_type': 'CLASS_TEST',
                    'max_marks': 20,
                    'pass_marks': 8,
                    'assessment_date': '2026-10-15',
                },
                format='json',
            ).status_code,
            403,
        )
        self.assertEqual(
            c_prim.post(
                '/api/v1/grading/assessments/',
                {
                    'assignment': ta_fac2.id,
                    'title': 'Quiz',
                    'assessment_type': 'CLASS_TEST',
                    'max_marks': 20,
                    'pass_marks': 8,
                    'assessment_date': '2026-10-15',
                },
                format='json',
            ).status_code,
            201,
        )

        # Policy allows MBA HOD and Admin on shared subject marks entry
        self.assertEqual(hod_c.post('/api/v1/marks/internal/bulk-save/', cca_payload_co, format='json', **kw).status_code, 200)
        self.assertEqual(c_admin.post('/api/v1/marks/term-results/bulk-save/', ese_payload_co, format='json').status_code, 200)

        # Turning Mix OFF (is_shared=False) keeps only single teacher as primary & clears removed pending teacher
        collapse_res = hod_c.post(
            '/api/pg/mba/allocations/',
            {
                'scheme_id': scheme_id,
                'allocations': [
                    {
                        'subject_id': self.core_s3[0].id,
                        'is_shared': False,
                        'teacher_ids': [fac1.id, fac2.id],
                        'primary_teacher_id': fac1.id,
                    },
                    {
                        'subject_id': self.core_s3[1].id,
                        'is_shared': False,
                        'teacher_ids': [fac1.id],
                        'primary_teacher_id': fac1.id,
                    },
                ],
            },
            format='json',
            **kw,
        )
        self.assertEqual(collapse_res.status_code, 200)
        col_p0 = next(p for p in collapse_res.data['common_core'] if p['id'] == self.core_s3[0].id)
        col_p1 = next(p for p in collapse_res.data['common_core'] if p['id'] == self.core_s3[1].id)
        self.assertFalse(col_p0['is_shared'])
        self.assertEqual(col_p0['assigned_teacher_ids'], [fac1.id])
        self.assertEqual(col_p0['primary_teacher_id'], fac1.id)
        self.assertFalse(col_p1['is_shared'])
        self.assertEqual(col_p1['assigned_teacher_ids'], [fac1.id])
        self.assertFalse(
            TeacherAssignment.objects.get(academic_class=mba_ac_y2, subject=self.core_s3[0], teacher=fac2).is_active
        )
        self.assertTrue(
            TeacherAssignment.objects.get(academic_class=mba_ac_y2, subject=self.core_s3[0], teacher=fac1).is_primary
        )
        # Superseded PENDING cross-dept teacher must be rejected, not reloaded
        self.assertEqual(
            TeacherAssignment.objects.get(academic_class=mba_ac_y2, subject=self.core_s3[1], teacher=cross_fac).approval_status,
            'REJECTED',
        )

    def test_sem1_vs_sem3_isolation_track_roster_and_parent_student_courses(self):
        from datetime import timedelta
        from django.utils import timezone

        mba_ac_y1 = AcademicClass.objects.create(
            academic_year=self.pg_batch,
            course=self.mba_course,
            year_number=1,
            academic_level=AcademicLevel.PG,
            active_semester=1,
            active_semesters=[1, 2],
            is_active=True,
        )
        mba_ac_y2 = AcademicClass.objects.create(
            academic_year=self.pg_batch,
            course=self.mba_course,
            year_number=2,
            academic_level=AcademicLevel.PG,
            active_semester=3,
            active_semesters=[3, 4],
            is_active=True,
        )

        # Put Sem 3 subjects in a Sem 3 basket and Sem 1 subjects in a Sem 1 basket
        now = timezone.now()
        basket_s1 = CourseBasket.objects.create(
            academic_class=mba_ac_y1,
            semester_number=1,
            name='MBA Sem 1 Basket',
            registration_start=now - timedelta(days=1),
            registration_end=now + timedelta(days=30),
            required_courses_count=4,
            is_active=True,
        )
        for s in self.s1_subs:
            CourseBasketItem.objects.create(course_basket=basket_s1, subject=s, paper_type='CORE', is_active=True)

        basket_s3 = CourseBasket.objects.create(
            academic_class=mba_ac_y2,
            semester_number=3,
            name='MBA Sem 3 Basket',
            registration_start=now - timedelta(days=1),
            registration_end=now + timedelta(days=30),
            required_courses_count=6,
            is_active=True,
        )
        for s in self.core_s3 + self.fin_maj + self.hr_min:
            CourseBasketItem.objects.create(course_basket=basket_s3, subject=s, paper_type='CORE', is_active=True)

        # Second student for cross-track roster verification
        stu2_user = CustomUser.objects.create_user(
            username='mba_stu2',
            email='mbastu2@chmm.edu',
            password='Password123!',
            first_name='Meera',
            last_name='Nair',
            role=CustomUser.Role.STUDENT,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        mba_student2 = StudentMaster.objects.create(
            user=stu2_user,
            admission_number='MBA26002',
            register_number='UKMBA26002',
            department=self.mba_dept,
            course=self.mba_course,
            is_approved=True,
            academic_status=StudentMaster.AcademicStatus.ACTIVE,
        )

        # Faculty + Class Teacher + Parent
        fac_user = CustomUser.objects.create_user(
            username='mba_ct_ro',
            email='mbactro@chmm.edu',
            password='Password123!',
            first_name='Priya',
            last_name='Menon',
            role=CustomUser.Role.TEACHER,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        mba_fac = TeacherProfile.objects.create(
            user=fac_user,
            department=self.mba_dept,
            academic_level=AcademicLevel.PG,
            employee_id='MBACTRO1',
        )
        ClassTeacherAssignment.objects.create(academic_class=mba_ac_y2, faculty=fac_user)
        mba_ac_y2.class_teacher = mba_fac
        mba_ac_y2.save(update_fields=['class_teacher'])

        StudentAcademicEnrollment.objects.create(
            student=self.mba_student,
            academic_class=mba_ac_y2,
            roll_number='MBA01',
            status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
        )
        StudentAcademicEnrollment.objects.create(
            student=mba_student2,
            academic_class=mba_ac_y2,
            roll_number='MBA02',
            status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
        )

        parent_user = CustomUser.objects.create_user(
            username='mba_parent1',
            email='mbaparent1@chmm.edu',
            password='Password123!',
            first_name='Suresh',
            last_name='Parent',
            role=CustomUser.Role.PARENT,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        parent_profile = ParentProfile.objects.create(user=parent_user, alternate_phone='9876543210')
        ParentStudentLink.objects.create(
            parent=parent_profile,
            student=self.mba_student,
            is_primary_contact=True,
        )

        hod_c = self._client(self.mba_hod)
        kw = {'HTTP_X_DEPARTMENT_ID': str(self.mba_dept.id)}

        # 1. Sem 1 scheme available_subjects MUST strictly exclude Sem 3 subjects
        sem1_get = hod_c.get(f'/api/pg/mba/schemes/?batch={self.pg_batch.name}&semester=1', **kw)
        self.assertEqual(sem1_get.status_code, 200)
        sem1_sub_ids = {s['id'] for s in sem1_get.data['available_subjects']}
        self.assertEqual(sem1_sub_ids, {s.id for s in self.s1_subs})
        for s3 in self.core_s3 + self.fin_maj + self.hr_min:
            self.assertNotIn(s3.id, sem1_sub_ids)

        # Create Sem 3 scheme & tracks
        res_s3 = hod_c.post(
            '/api/pg/mba/schemes/',
            {
                'batch': self.pg_batch.name,
                'semester': 3,
                'is_common_flow': False,
                'core_subject_ids': [self.core_s3[0].id, self.core_s3[1].id],
            },
            format='json',
            **kw,
        )
        self.assertEqual(res_s3.status_code, 201)
        scheme_id = res_s3.data['id']

        tr_res = hod_c.put(
            f'/api/pg/mba/schemes/{scheme_id}/tracks/',
            {
                'tracks': [
                    {
                        'code': 'FIN',
                        'name': 'Finance',
                        'major_required_count': 4,
                        'minor_required_count': 1,
                        'major_pool_subject_ids': [s.id for s in self.fin_maj],
                        'minor_pool_subject_ids': [s.id for s in self.fin_min],
                    },
                    {
                        'code': 'HR',
                        'name': 'Human Resource',
                        'major_required_count': 3,
                        'minor_required_count': 2,
                        'major_pool_subject_ids': [s.id for s in self.hr_maj],
                        'minor_pool_subject_ids': [s.id for s in self.hr_min],
                    },
                ]
            },
            format='json',
            **kw,
        )
        self.assertEqual(tr_res.status_code, 200)
        fin_id = next(t['id'] for t in tr_res.data['tracks'] if t['code'] == 'FIN')
        hr_id = next(t['id'] for t in tr_res.data['tracks'] if t['code'] == 'HR')

        # Save primary faculty allocation on core_s3[0]
        hod_c.post(
            '/api/pg/mba/allocations/',
            {
                'scheme_id': scheme_id,
                'allocations': [
                    {'subject_id': self.core_s3[0].id, 'is_shared': False, 'teacher_ids': [mba_fac.id], 'primary_teacher_id': mba_fac.id},
                ],
            },
            format='json',
            **kw,
        )

        # 2. Student 1 submits FIN Major + HR Minor -> Class Teacher sees Registered immediately
        stu1_c = self._client(self.mba_stu_user)
        sub1 = stu1_c.post(
            '/api/pg/mba/selection/',
            {
                'scheme_id': scheme_id,
                'major_track_id': fin_id,
                'selected_minor_subject_ids': [self.hr_min[0].id],
            },
            format='json',
        )
        self.assertEqual(sub1.status_code, 201)

        ct_c = self._client(fac_user)
        ct_opts = ct_c.get(f'/api/pg/mba/selection-options/?batch={self.pg_batch.name}&semester=3')
        self.assertEqual(ct_opts.status_code, 200)
        stu1_row = next(r for r in ct_opts.data['roster'] if r['student_id'] == str(self.mba_student.id))
        self.assertEqual(stu1_row['status'], 'Registered')
        self.assertEqual(stu1_row['major_track_code'], 'FIN')

        # Class Teacher assigns Student 2 to HR Major + FIN Minor -> Student 2 sees Registered immediately
        sub2 = ct_c.post(
            '/api/pg/mba/selection/',
            {
                'scheme_id': scheme_id,
                'student_id': str(mba_student2.id),
                'major_track_id': hr_id,
                'selected_minor_subject_ids': [self.fin_min[0].id, self.fin_min[1].id],
            },
            format='json',
        )
        self.assertEqual(sub2.status_code, 201)
        stu2_opts = self._client(stu2_user).get(f'/api/pg/mba/selection-options/?batch={self.pg_batch.name}&semester=3')
        self.assertEqual(stu2_opts.status_code, 200)
        self.assertEqual(stu2_opts.data['current_selection']['major_track_id'], hr_id)
        self.assertEqual(set(stu2_opts.data['current_selection']['selected_minor_subject_ids']), {self.fin_min[0].id, self.fin_min[1].id})

        # 3. Track / Cross-Track Minor Roster for HOD & Class Teacher + 403 for Student/Parent/MCA HOD
        roster_hod = hod_c.get(f'/api/pg/mba/track-roster/?batch={self.pg_batch.name}&semester=3', **kw)
        self.assertEqual(roster_hod.status_code, 200)
        self.assertEqual(roster_hod.data['summary']['registered_count'], 2)
        fin_tr = next(t for t in roster_hod.data['tracks'] if t['code'] == 'FIN')
        hr_tr = next(t for t in roster_hod.data['tracks'] if t['code'] == 'HR')
        self.assertEqual([s['student_id'] for s in fin_tr['major_students']], [str(self.mba_student.id)])
        self.assertEqual([s['student_id'] for s in fin_tr['minor_takers']], [str(mba_student2.id)])
        self.assertEqual([s['student_id'] for s in hr_tr['major_students']], [str(mba_student2.id)])
        self.assertEqual([s['student_id'] for s in hr_tr['minor_takers']], [str(self.mba_student.id)])

        roster_ct = ct_c.get(f'/api/pg/mba/track-roster/?batch={self.pg_batch.name}&semester=3')
        self.assertEqual(roster_ct.status_code, 200)
        self.assertEqual(self._client(self.mca_hod).get('/api/pg/mba/track-roster/', **kw).status_code, 403)
        self.assertEqual(stu1_c.get('/api/pg/mba/track-roster/').status_code, 403)
        self.assertEqual(self._client(parent_user).get('/api/pg/mba/track-roster/').status_code, 403)

        # 4. Parent & Student Course views expose PG MBA Core, Major, and Minor accurately
        stu_self = stu1_c.get('/api/v1/students/me/course-registration/?semester=3')
        self.assertEqual(stu_self.status_code, 200)
        self.assertEqual(stu_self.data['student']['department_code'], 'MBA')
        self.assertEqual(stu_self.data['student']['academic_level'], 'PG')
        stu_opted = stu_self.data['active_registration']['opted_courses']
        stu_opted_ids = {int(c['course_id']) for c in stu_opted}
        expected_ids = {self.core_s3[0].id, self.core_s3[1].id, *(s.id for s in self.fin_maj), self.hr_min[0].id}
        self.assertEqual(stu_opted_ids, expected_ids)
        self.assertEqual(
            next(c for c in stu_opted if int(c['course_id']) == self.hr_min[0].id)['course_type'],
            'Human Resource Minor',
        )

        # Class Teacher class-audit roster reflects Registered with all MBA subjects intact (not WITHDRAWN)
        ct_audit = ct_c.get(f'/api/v1/students/course-registration/class-audit/?class_id={mba_ac_y2.id}&semester=3')
        self.assertEqual(ct_audit.status_code, 200)
        audit_s1 = next(r for r in ct_audit.data['students'] if r['student_id'] == str(self.mba_student.id))
        self.assertEqual(audit_s1['status'], 'Registered')
        self.assertEqual(len(audit_s1['registered_package']), len(expected_ids))

        parent_c = self._client(parent_user)
        p_courses = parent_c.get(f'/api/v1/parent/course-subjects/?student_id={self.mba_student.id}&semester=3')
        self.assertEqual(p_courses.status_code, 200)
        p_subs_by_id = {s['id']: s for s in p_courses.data['subjects']}
        self.assertIn(self.core_s3[0].id, p_subs_by_id)
        self.assertEqual(p_subs_by_id[self.core_s3[0].id]['course_type'], 'Common Core')
        self.assertEqual(p_subs_by_id[self.core_s3[0].id]['faculty_name'], 'Priya Menon')
        for fm in self.fin_maj:
            self.assertEqual(p_subs_by_id[fm.id]['course_type'], 'Finance Major')
        self.assertEqual(p_subs_by_id[self.hr_min[0].id]['course_type'], 'Human Resource Minor')

        # 5. Display-formatted batch string, track schema fields, minor_subject_ids alias & field-level 400/403
        disp_opts = stu1_c.get(
            f'/api/pg/mba/selection-options/?batch={self.pg_batch.name} (PG) (Current)&semester=3'
        )
        self.assertEqual(disp_opts.status_code, 200)
        for tr_item in disp_opts.data['tracks']:
            for k in (
                'id',
                'code',
                'name',
                'major_required_count',
                'minor_required_count',
                'major_pool_subjects',
                'eligible_minor_subjects',
            ):
                self.assertIn(k, tr_item)

        fin_opt = next(t for t in disp_opts.data['tracks'] if t['code'] == 'FIN')
        fin_elig_ids = {s['id'] for s in fin_opt['eligible_minor_subjects']}
        self.assertTrue(fin_elig_ids.isdisjoint({s.id for s in self.fin_min}))

        # Alternate minor_subject_ids key + display batch string succeeds
        alias_sub = stu1_c.post(
            '/api/pg/mba/selection/',
            {
                'batch': f'{self.pg_batch.name} (PG) (Current)',
                'semester': 3,
                'major_track_id': fin_id,
                'minor_subject_ids': [self.hr_min[1].id],
            },
            format='json',
        )
        self.assertEqual(alias_sub.status_code, 200)
        self.assertEqual(alias_sub.data['enrollment']['selected_minor_subject_ids'], [self.hr_min[1].id])

        # Field-level 400 on invalid major_track_id and self-minor
        bad_track = stu1_c.post(
            '/api/pg/mba/selection/',
            {'scheme_id': scheme_id, 'major_track_id': 'bad', 'minor_subject_ids': [self.hr_min[0].id]},
            format='json',
        )
        self.assertEqual(bad_track.status_code, 400)
        self.assertEqual(bad_track.data['code'], 'INVALID_MAJOR_TRACK')
        self.assertEqual(bad_track.data['field'], 'major_track_id')
        self.assertIn('major_track_id', bad_track.data['errors'])

        bad_self = stu1_c.post(
            '/api/pg/mba/selection/',
            {'scheme_id': scheme_id, 'major_track_id': fin_id, 'minor_subject_ids': [self.fin_min[0].id]},
            format='json',
        )
        self.assertEqual(bad_self.status_code, 400)
        self.assertEqual(bad_self.data['code'], 'SELF_MINOR_NOT_ALLOWED')
        self.assertEqual(bad_self.data['field'], 'selected_minor_subject_ids')

        # 403 for student submitting another student_id or non-MBA student accessing MBA options
        other_stu = stu1_c.post(
            '/api/pg/mba/selection/',
            {'scheme_id': scheme_id, 'student_id': str(mba_student2.id), 'major_track_id': fin_id, 'minor_subject_ids': [self.hr_min[0].id]},
            format='json',
        )
        self.assertEqual(other_stu.status_code, 403)
        self.assertEqual(self._client(self.mca_stu_user).get('/api/pg/mba/selection-options/').status_code, 403)
