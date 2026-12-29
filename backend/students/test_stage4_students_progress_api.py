import uuid
from datetime import date as dt_date
from types import SimpleNamespace
from unittest.mock import patch

from django.test import SimpleTestCase
from rest_framework.test import APIRequestFactory, force_authenticate

from academics.models import AcademicClass, AcademicYear, Course, Department
from academics.views.hod_views import CourseBasketViewSet
from accounts.models import CustomUser
from accounts.principal_portal_helpers import build_principal_faculty_filter_options
from faculty.views.class_teacher import TeacherFineViewSet
from faculty.views.notes_views import SubjectNoteViewSet
from students.models import StudentMaster
from students.views.enrollment_views import StudentDisciplinaryView
from students.views.external_outgoing_views import ExternalOutgoingStudentsView
from students.views.hod_student_views import HODInterDepartmentalStudentsView
from students.views.progress_report import (
    StudentProgressReportCohortsView,
    StudentProgressReportView,
    _resolve_reached_semesters_and_context,
    _resolve_student_academic_level,
    build_student_square_progress_report,
)


class _ChainQS:
    """Minimal chainable queryset mock for DB-free SimpleTestCase unit tests."""

    def __init__(self, items=None):
        self._items = list(items or [])

    def filter(self, *args, **kwargs):
        return self

    def exclude(self, *args, **kwargs):
        return self

    def select_related(self, *args, **kwargs):
        return self

    def prefetch_related(self, *args, **kwargs):
        return self

    def order_by(self, *args, **kwargs):
        return self

    def values(self, *args, **kwargs):
        return self

    def values_list(self, *args, **kwargs):
        return []

    def annotate(self, *args, **kwargs):
        return self

    def distinct(self):
        return self

    def only(self, *args, **kwargs):
        return self

    def all(self):
        return self

    def exists(self):
        return bool(self._items)

    def count(self):
        return len(self._items)

    def first(self):
        return self._items[0] if self._items else None

    def __iter__(self):
        return iter(self._items)

    def __len__(self):
        return len(self._items)

    def __getitem__(self, item):
        return self._items[item]


class Stage4FacultyFilterOptionsTests(SimpleTestCase):
    """Stage 4 Task 1: getFacultyFilterOptions UG vs PG semester & fallback isolation."""

    @patch('accounts.principal_portal_helpers.get_admin_enabled_semesters_for_class', return_value=[1, 2, 3, 4, 5, 6])
    @patch('accounts.principal_portal_helpers.AcademicClass.objects')
    @patch('accounts.principal_portal_helpers.Course.objects')
    @patch('accounts.principal_portal_helpers.Department.objects')
    def test_pg_department_bounds_semesters_to_four_and_blocks_cross_level_fallback(
        self, mock_dept_mgr, mock_crs_mgr, mock_ac_mgr, _mock_sems
    ):
        dept_ug = Department(id=1, name='BCA', code='BCA', academic_level='UG')
        dept_pg = Department(id=2, name='Master of Computer Applications', code='MCA', academic_level='PG')
        crs_ug = Course(id=10, department=dept_ug, code='BCA', name='BCA', total_semesters=8, academic_level='UG')
        crs_pg = Course(id=20, department=dept_pg, code='MCA', name='MCA', total_semesters=4, academic_level='PG')
        ay = AcademicYear(id=5, name='2026-27', academic_level='PG', is_current=True)
        ac_ug_y1 = AcademicClass(id=101, course=crs_ug, academic_year=ay, year_number=1, academic_level='UG', active_semester=2)
        ac_ug_y3 = AcademicClass(id=102, course=crs_ug, academic_year=ay, year_number=3, academic_level='UG', active_semester=6)
        ac_pg_y1 = AcademicClass(id=201, course=crs_pg, academic_year=ay, year_number=1, academic_level='PG', active_semester=2)
        ac_pg_y3 = AcademicClass(id=202, course=crs_pg, academic_year=ay, year_number=3, academic_level='PG', active_semester=6)

        mock_dept_mgr.filter.side_effect = lambda **kw: (
            _ChainQS([dept_pg]) if kw.get('id') == 2
            else (_ChainQS([dept_ug]) if kw.get('id') == 1 else _ChainQS([dept_ug, dept_pg]))
        )
        mock_crs_mgr.filter.return_value.order_by.return_value = [crs_ug, crs_pg]

        base_qs = _ChainQS([ac_ug_y1, ac_ug_y3, ac_pg_y1, ac_pg_y3])

        def _filtered_ac(*args, **kwargs):
            cid = kwargs.get('course__department_id')
            if cid == 2:
                return _ChainQS([ac_pg_y1, ac_pg_y3])
            if cid == 1:
                return _ChainQS([ac_ug_y1, ac_ug_y3])
            return base_qs

        base_qs.filter = _filtered_ac
        mock_ac_mgr.filter.return_value.select_related.return_value.order_by.return_value = base_qs

        pg_res = build_principal_faculty_filter_options(department_id=2, academic_level_param='PG')
        self.assertEqual(pg_res['academic_level'], 'PG')
        self.assertEqual(len(pg_res['years']), 1)
        self.assertEqual(pg_res['years'][0]['year_number'], 1)
        self.assertEqual(pg_res['years'][0]['academic_level'], 'PG')
        self.assertEqual([s['semester_number'] for s in pg_res['years'][0]['semesters']], [1, 2, 3, 4])

        # Cross-level query: PG param with UG department ID yields zero years (no UG fallback)
        cross_res = build_principal_faculty_filter_options(department_id=1, academic_level_param='PG')
        self.assertEqual(cross_res['years'], [])


class Stage4ProgressReportCohortsAndBoxesTests(SimpleTestCase):
    """Stage 4 Tasks 1 & 2: Progress Report cohorts + square boxes UG/PG isolation and strict ID checks."""

    def _make_principal(self):
        return SimpleNamespace(
            id=uuid.uuid4(),
            pk='p1',
            role=CustomUser.Role.PRINCIPAL,
            account_status='ACTIVE',
            is_authenticated=True,
            is_staff=False,
            is_superuser=False,
        )

    def test_cohorts_rejects_invalid_academic_level_and_non_staff_role(self):
        view = StudentProgressReportCohortsView.as_view()
        principal = self._make_principal()

        req_bad = APIRequestFactory().get('/api/v1/students/progress-report/cohorts/?academic_level=XYZ')
        force_authenticate(req_bad, user=principal)
        self.assertEqual(view(req_bad).status_code, 400)

        student_user = SimpleNamespace(
            id=uuid.uuid4(),
            pk='stu1',
            role=CustomUser.Role.STUDENT,
            is_authenticated=True,
            is_staff=False,
        )
        req_stu = APIRequestFactory().get('/api/v1/students/progress-report/cohorts/')
        force_authenticate(req_stu, user=student_user)
        self.assertEqual(view(req_stu).status_code, 403)

    @patch('students.views.progress_report.classify_language_department', return_value={'is_language_department': False})
    @patch('students.views.progress_report.AcademicClass.objects')
    @patch('students.views.progress_report.Department.objects')
    def test_cohorts_cross_level_department_and_class_id_return_400(
        self, mock_dept_mgr, mock_ac_mgr, _mock_lang
    ):
        view = StudentProgressReportCohortsView.as_view()
        principal = self._make_principal()

        dept_ug = Department(id=1, name='BCA', code='BCA', academic_level='UG', is_active=True)
        dept_pg = Department(id=2, name='MCA', code='MCA', academic_level='PG', is_active=True)
        crs_ug = Course(id=10, department=dept_ug, code='BCA', name='BCA', total_semesters=8, academic_level='UG')
        ay = AcademicYear(id=1, name='2026-27', is_archived=False)
        ac_ug = AcademicClass(id=55, course=crs_ug, academic_year=ay, year_number=1, academic_level='UG')

        mock_dept_mgr.filter.side_effect = lambda **kw: (
            _ChainQS([dept_ug]) if kw.get('id') == 1
            else (_ChainQS([dept_pg]) if kw.get('id') == 2 else _ChainQS([dept_ug, dept_pg]))
        )
        mock_ac_mgr.filter.return_value.select_related.return_value.order_by.return_value = _ChainQS([])
        mock_ac_mgr.select_related.return_value.filter.return_value = _ChainQS([ac_ug])

        # PG request trying to load UG department_id=1 must return HTTP 400
        req_cross_dept = APIRequestFactory().get(
            '/api/v1/students/progress-report/cohorts/?academic_level=PG&department_id=1'
        )
        force_authenticate(req_cross_dept, user=principal)
        self.assertEqual(view(req_cross_dept).status_code, 400)

        # PG request for MCA (dept 2) trying to load UG academic_class_id=55 must return HTTP 400
        req_cross_cls = APIRequestFactory().get(
            '/api/v1/students/progress-report/cohorts/?academic_level=PG&department_id=2&academic_class_id=55'
        )
        force_authenticate(req_cross_cls, user=principal)
        self.assertEqual(view(req_cross_cls).status_code, 400)

    @patch('students.views.progress_report.classify_language_department', return_value={'is_language_department': False})
    @patch('students.views.progress_report.ClassTeacherAssignment.objects', _ChainQS([]))
    @patch('students.views.progress_report.AttendanceRecord.objects', _ChainQS([]))
    @patch('students.views.progress_report.StudentAcademicEnrollment.objects')
    @patch('students.views.progress_report.get_admin_enabled_semesters_for_class', return_value=[1, 2, 3, 4, 5, 6])
    @patch('students.views.progress_report.AcademicClass.objects')
    @patch('students.views.progress_report.Department.objects')
    def test_cohorts_pg_filters_hindi_and_ug_and_bounds_semesters(
        self, mock_dept_mgr, mock_ac_mgr, _mock_sems, mock_enr_mgr, _mock_lang
    ):
        view = StudentProgressReportCohortsView.as_view()
        principal = self._make_principal()

        dept_ug = Department(id=1, name='BCA', code='BCA', academic_level='UG', is_active=True)
        dept_hin = Department(id=2, name='Hindi', code='HIN', academic_level='UG', is_active=True)
        dept_pg = Department(id=3, name='MCA', code='MCA', academic_level='PG', is_active=True)
        crs_pg = Course(id=30, department=dept_pg, code='MCA', name='MCA', total_semesters=4, academic_level='PG')
        ay = AcademicYear(id=1, name='2026-27', is_archived=False)
        ac_pg = AcademicClass(id=301, course=crs_pg, academic_year=ay, year_number=1, academic_level='PG', active_semester=2)

        mock_dept_mgr.filter.side_effect = lambda **kw: (
            _ChainQS([dept_pg]) if kw.get('id') == 3 else _ChainQS([dept_ug, dept_hin, dept_pg])
        )
        mock_ac_mgr.filter.return_value.select_related.return_value.order_by.return_value = _ChainQS([ac_pg])

        stu_pg_user = SimpleNamespace(
            get_full_name=lambda: 'Anu PG',
            username='anu_pg',
            email='anu@chmm.edu',
        )
        stu_pg_id = uuid.uuid4()
        stu_pg = SimpleNamespace(
            id=stu_pg_id,
            user=stu_pg_user,
            department=dept_pg,
            admission_number='MCA2601',
            register_number='UKPG2601',
        )
        enr_pg = SimpleNamespace(id=901, student=stu_pg, student_id=stu_pg_id, roll_number='1', academic_class_id=301)

        def _enr_filter(**kw):
            qs = _ChainQS([enr_pg])
            qs.values = lambda *a, **k: _ChainQS([])
            return qs

        mock_enr_mgr.filter.side_effect = _enr_filter

        req = APIRequestFactory().get('/api/v1/students/progress-report/cohorts/?academic_level=PG')
        force_authenticate(req, user=principal)
        res = view(req)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data['academic_level'], 'PG')
        self.assertEqual([d['code'] for d in res.data['departments']], ['MCA'])
        self.assertEqual(res.data['departments'][0]['academic_level'], 'PG')
        self.assertEqual(res.data['batches'][0]['enabled_semesters'], [1, 2, 3, 4])
        self.assertEqual(res.data['batches'][0]['academic_level'], 'PG')
        self.assertEqual(res.data['students'][0]['student_id'], str(stu_pg_id))
        self.assertEqual(res.data['students'][0]['academic_level'], 'PG')

    @patch('students.views.progress_report._resolve_student_academic_level', return_value='PG')
    @patch('students.views.progress_report.AcademicClass.objects', _ChainQS([]))
    @patch('students.views.progress_report.AttendanceRecord.objects', _ChainQS([]))
    @patch('students.views.progress_report.StudentMark.objects', _ChainQS([]))
    @patch('students.views.progress_report.FYUGPMarkRecord.objects', _ChainQS([]))
    @patch('students.views.progress_report.StudentSubjectEnrollment.objects', _ChainQS([]))
    @patch('students.views.progress_report.HistoricalSemesterMark.objects', _ChainQS([]))
    @patch('students.views.progress_report.get_admin_enabled_semesters_for_class', return_value=[1, 2, 3, 4, 5, 6])
    def test_pg_reached_semesters_capped_at_four(self, _mock_sems, _mock_lvl):
        dept_pg = Department(id=3, name='MCA', code='MCA', academic_level='PG')
        crs_pg = Course(id=30, department=dept_pg, code='MCA', name='MCA', total_semesters=4, academic_level='PG')
        ay = AcademicYear(id=1, name='2026-27', start_date=dt_date(2026, 6, 1))
        ac_pg = AcademicClass(id=301, course=crs_pg, academic_year=ay, year_number=2, academic_level='PG', active_semester=4)
        stu = StudentMaster(id=uuid.uuid4(), department=dept_pg, course=crs_pg, admission_number='MCA2602')
        enr = SimpleNamespace(id=902, academic_class=ac_pg, academic_class_id=301, roll_number='2', status='ENROLLED')
        ctx = _resolve_reached_semesters_and_context(stu, [enr])
        self.assertEqual(ctx['reached_semesters'], [1, 2, 3, 4])

    @patch('students.views.progress_report.build_student_square_progress_report')
    @patch('students.views.progress_report._find_student_by_identifier')
    def test_progress_report_rejects_cross_level_student_id(self, mock_find, mock_build):
        dept_ug = Department(id=1, name='BCA', code='BCA', academic_level='UG')
        crs_ug = Course(id=10, department=dept_ug, code='BCA', name='BCA', total_semesters=8, academic_level='UG')
        stu_ug = StudentMaster(id=uuid.uuid4(), department=dept_ug, course=crs_ug, admission_number='BCA2601')
        mock_find.return_value = stu_ug
        mock_build.return_value = {"student": {"id": str(stu_ug.id), "academic_level": "UG"}, "academic_level": "UG"}

        view = StudentProgressReportView.as_view()
        principal = self._make_principal()

        req_mismatch = APIRequestFactory().get(
            f'/api/v1/students/progress-report/?student_id={stu_ug.id}&academic_level=PG'
        )
        force_authenticate(req_mismatch, user=principal)
        self.assertEqual(view(req_mismatch).status_code, 400)

        req_match = APIRequestFactory().get(
            f'/api/v1/students/progress-report/?student_id={stu_ug.id}&academic_level=UG'
        )
        force_authenticate(req_match, user=principal)
        res_ok = view(req_match)
        self.assertEqual(res_ok.status_code, 200)
        self.assertEqual(res_ok.data['academic_level'], 'UG')


class Stage4UGOnlyExternalInterDeptAndSubModulesTests(SimpleTestCase):
    """Stage 4 Task 2: PG excluded from External Inter-Department + student sub-modules respect academic_level."""

    def _make_principal(self):
        return SimpleNamespace(
            id=uuid.uuid4(),
            pk='p1',
            role=CustomUser.Role.PRINCIPAL,
            account_status='ACTIVE',
            is_authenticated=True,
            is_staff=False,
            is_superuser=False,
        )

    @patch('students.views.hod_student_views.Department.objects')
    def test_inter_departmental_excludes_pg_and_validates_level(self, mock_dept_mgr):
        dept_pg = Department(id=7, name='MBA', code='MBA', academic_level='PG', is_active=True)
        mock_dept_mgr.filter.return_value.first.return_value = dept_pg
        view = HODInterDepartmentalStudentsView.as_view()
        principal = self._make_principal()

        req_invalid = APIRequestFactory().get('/api/v1/students/inter-departmental/?academic_level=BAD')
        force_authenticate(req_invalid, user=principal)
        self.assertEqual(view(req_invalid).status_code, 400)

        req_pg = APIRequestFactory().get('/api/v1/students/inter-departmental/?department_id=7&academic_level=PG')
        force_authenticate(req_pg, user=principal)
        res_pg = view(req_pg)
        self.assertEqual(res_pg.status_code, 200)
        self.assertTrue(res_pg.data['ug_only'])
        self.assertEqual(res_pg.data['academic_level'], 'PG')
        self.assertEqual(res_pg.data['students'], [])
        self.assertEqual(res_pg.data['course_summaries'], [])

    @patch('students.views.external_outgoing_views.Department.objects')
    def test_external_outgoing_excludes_pg_and_validates_level(self, mock_dept_mgr):
        dept_pg = Department(id=8, name='MSW', code='MSW', academic_level='PG', is_active=True)
        mock_dept_mgr.filter.return_value = _ChainQS([dept_pg])
        view = ExternalOutgoingStudentsView.as_view()
        principal = self._make_principal()

        req_invalid = APIRequestFactory().get('/api/v1/students/external-outgoing/?academic_level=FOO')
        force_authenticate(req_invalid, user=principal)
        self.assertEqual(view(req_invalid).status_code, 400)

        req_pg = APIRequestFactory().get('/api/v1/students/external-outgoing/?department_id=8&academic_level=PG')
        force_authenticate(req_pg, user=principal)
        res_pg = view(req_pg)
        self.assertEqual(res_pg.status_code, 200)
        self.assertTrue(res_pg.data['ug_only'])
        self.assertEqual(res_pg.data['academic_level'], 'PG')
        self.assertEqual(res_pg.data['students'], [])

    def test_fine_and_disciplinary_reject_invalid_academic_level(self):
        principal = self._make_principal()

        fine_view = TeacherFineViewSet.as_view({'get': 'list'})
        req_fine_bad = APIRequestFactory().get('/api/v1/faculty/fines/?academic_level=NOPE')
        force_authenticate(req_fine_bad, user=principal)
        self.assertEqual(fine_view(req_fine_bad).status_code, 400)

        disc_view = StudentDisciplinaryView.as_view()
        req_disc_bad = APIRequestFactory().get('/api/v1/students/disciplinary/?academic_level=NOPE')
        force_authenticate(req_disc_bad, user=principal)
        self.assertEqual(disc_view(req_disc_bad).status_code, 400)

    def test_subject_notes_principal_department_scope_uses_hod_read_mode(self):
        principal = self._make_principal()
        dept_pg = Department(id=9, name='MCom', code='MCOM', academic_level='PG', is_active=True)
        viewset = SubjectNoteViewSet()
        req = APIRequestFactory().get(
            '/api/v1/faculty/notes/options/?scope=hod',
            HTTP_X_DEPARTMENT_ID='9',
        )
        req.user = principal
        req.query_params = {'scope': 'hod'}
        with patch('common.utils.resolve_principal_scoped_department', return_value=dept_pg):
            self.assertEqual(viewset._determine_read_scope(req), 'hod')

    @patch('academics.views.hod_views.sync_departments_with_admin_semesters')
    @patch('academics.views.hod_views.AcademicClass.objects')
    @patch('academics.views.hod_views.AcademicYear.objects')
    @patch('academics.views.hod_views.resolve_college_basket_scope')
    def test_hod_enabled_governance_bounds_pg_semesters_to_four(
        self, mock_scope, mock_ay_mgr, mock_ac_mgr, _mock_sync
    ):
        dept_pg = Department(id=12, name='MBA', code='MBA', academic_level='PG', is_active=True)
        principal = self._make_principal()
        mock_scope.return_value = (True, dept_pg, [dept_pg], None)
        ay = AcademicYear(id=1, name='2026-27', start_date=dt_date(2026, 6, 1), end_date=dt_date(2027, 4, 30))
        mock_ay_mgr.filter.return_value.order_by.return_value = [ay]
        crs_pg = Course(id=40, department=dept_pg, code='MBA', name='MBA', total_semesters=4, academic_level='PG')
        ac_pg = AcademicClass(
            id=401,
            course=crs_pg,
            academic_year=ay,
            year_number=1,
            academic_level='PG',
            active_semesters=[1, 2, 3, 4, 5, 6],
        )
        mock_ac_mgr.filter.return_value = _ChainQS([ac_pg])

        view = CourseBasketViewSet.as_view({'get': 'hod_enabled_governance'})
        req = APIRequestFactory().get('/api/v1/academics/course-baskets/hod-enabled-governance/?academic_level=PG')
        force_authenticate(req, user=principal)
        res = view(req)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data['batches'][0]['academic_level'], 'PG')
        self.assertEqual(res.data['batches'][0]['enabled_semesters'], [1, 2, 3, 4])
