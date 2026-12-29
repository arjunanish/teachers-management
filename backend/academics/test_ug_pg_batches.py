from datetime import date as dt_date
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from django.core.exceptions import (
    PermissionDenied as DjangoPermissionDenied,
    ValidationError as DjangoValidationError,
)
from django.test import SimpleTestCase
from rest_framework.exceptions import PermissionDenied
from rest_framework.test import APIRequestFactory, force_authenticate

from academics.models import (
    AcademicClass,
    AcademicLevel,
    AcademicYear,
    Course,
    Department,
    DepartmentHODAssignment,
    Semester,
)
from academics.views.admin_views import AdminBatchSemesterControlViewSet
from attendance.models import LateRecord, MovementRequest
from attendance.views.late_movement_views import MovementRequestViewSet
from faculty.models import FacultyLeaveRequest, TeacherProfile
from faculty.views.class_teacher import TeacherClassJoinCodeView
from faculty.views.hod_views import HODFacultyManagementViewSet
from faculty.views.leave_views import FacultyLeaveDetailView
from notifications.models import Notification
from students.models import StudentLeaveRequest


class _ChainQS:
    """Minimal chainable queryset stub supporting filter/exclude/select_related/values_list."""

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

    def distinct(self):
        return self

    def first(self):
        return self._items[0] if self._items else None

    def exists(self):
        return bool(self._items)

    def count(self):
        return len(self._items)

    def values(self, *args, **kwargs):
        return _ChainQS([])

    def values_list(self, *args, **kwargs):
        return _ChainQS([])

    def __iter__(self):
        return iter(self._items)


class AcademicLevelSchemaAndConstraintsTests(SimpleTestCase):
    """Validates explicit academic_level schema fields, constraints, indexes, and model clean rules."""

    def test_required_models_define_indexed_academic_level_and_constraints(self):
        target_models = [
            Department,
            DepartmentHODAssignment,
            Course,
            AcademicYear,
            Semester,
            AcademicClass,
            TeacherProfile,
            FacultyLeaveRequest,
            Notification,
            MovementRequest,
            LateRecord,
            StudentLeaveRequest,
        ]
        for model_cls in target_models:
            field = model_cls._meta.get_field('academic_level')
            self.assertTrue(field.db_index, f"{model_cls.__name__}.academic_level should be indexed")
            constraint_names = {c.name for c in model_cls._meta.constraints}
            self.assertTrue(
                any('academic_level' in n for n in constraint_names),
                f"{model_cls.__name__} missing academic_level CheckConstraint",
            )
            index_names = {idx.name for idx in model_cls._meta.indexes}
            self.assertTrue(
                any('lvl' in n for n in index_names),
                f"{model_cls.__name__} missing composite academic_level index",
            )

        ay_sem_field = AcademicYear._meta.get_field('semester_count')
        self.assertEqual(ay_sem_field.default, 8)
        self.assertIn('unique_academic_year_name_level', {c.name for c in AcademicYear._meta.constraints})

    def test_academic_year_and_semester_level_validation(self):
        pg_bad = AcademicYear(
            name='2026-2028',
            academic_level=AcademicLevel.PG,
            semester_count=6,
            start_date=dt_date(2026, 6, 1),
            end_date=dt_date(2028, 5, 31),
        )
        with self.assertRaises(DjangoValidationError) as ctx:
            pg_bad.clean()
        self.assertIn('semester_count', ctx.exception.message_dict)

        pg_good = AcademicYear(
            name='2026-2028',
            academic_level=AcademicLevel.PG,
            semester_count=4,
            start_date=dt_date(2026, 6, 1),
            end_date=dt_date(2028, 5, 31),
        )
        pg_good.clean()

        dept_pg = Department(id=1, name='Computer Applications (PG)', code='MCA', academic_level=AcademicLevel.PG)
        crs_pg = Course(id=2, department=dept_pg, code='MCA', name='MCA', total_semesters=4, academic_level=AcademicLevel.PG)
        sem_bad = Semester(course=crs_pg, academic_level=AcademicLevel.PG, semester_number=5)
        with self.assertRaises(DjangoValidationError):
            sem_bad.clean()

    def test_academic_class_clean_prevents_ug_pg_mismatch(self):
        ay_pg = AcademicYear(
            id=1,
            name='2026-2028',
            academic_level=AcademicLevel.PG,
            semester_count=4,
            start_date=dt_date(2026, 6, 1),
            end_date=dt_date(2028, 5, 31),
        )
        dept_ug = Department(id=1, name='BBA', code='BBA', academic_level=AcademicLevel.UG)
        crs_ug = Course(id=10, department=dept_ug, code='BBA', name='BBA', total_semesters=8, academic_level=AcademicLevel.UG)
        cls_mismatch = AcademicClass(academic_year=ay_pg, course=crs_ug, year_number=1)
        with self.assertRaises(DjangoValidationError) as ctx:
            cls_mismatch.clean()
        self.assertIn('course', ctx.exception.message_dict)


class AdminUGPGBatchManagementTests(SimpleTestCase):
    """Tests AdminBatchSemesterControlViewSet UG/PG pool separation and PK lookups."""

    def _admin_user(self):
        return SimpleNamespace(
            id='admin-1',
            pk='admin-1',
            role='ADMIN',
            is_authenticated=True,
            is_superuser=True,
            is_staff=True,
        )

    @patch('academics.views.admin_views.CourseBasket.objects')
    @patch('academics.views.admin_views.AcademicClass.objects')
    @patch('academics.views.admin_views.AcademicYear.objects')
    def test_list_filters_ug_and_pg_tracks_and_semester_counts(self, mock_ay_mgr, mock_ac_mgr, mock_cb_mgr):
        ay_pg = SimpleNamespace(
            id=22,
            name='2026-2028',
            academic_level='PG',
            semester_count=4,
            start_date=dt_date(2026, 6, 1),
            end_date=dt_date(2028, 5, 31),
            is_current=True,
            is_archived=False,
        )
        mock_ay_mgr.all.return_value.order_by.return_value.filter.return_value = [ay_pg]
        mock_ac_mgr.filter.return_value.select_related.return_value = _ChainQS([])
        mock_cb_mgr.filter.return_value.values_list.return_value = [1]

        view = AdminBatchSemesterControlViewSet.as_view({'get': 'list'})
        req = APIRequestFactory().get('/api/v1/academics/admin-batches/?level=PG')
        force_authenticate(req, user=self._admin_user())
        res = view(req)

        self.assertEqual(res.status_code, 200)
        mock_ay_mgr.all.return_value.order_by.return_value.filter.assert_called_once_with(academic_level='PG')
        batches = res.data['batches']
        self.assertEqual(len(batches), 1)
        self.assertEqual(batches[0]['level'], 'PG')
        self.assertEqual(batches[0]['semester_count'], 4)
        self.assertEqual([s['semester_number'] for s in batches[0]['semesters']], [1, 2, 3, 4])

    def test_create_batch_rejects_sem5_for_pg_and_invalid_level(self):
        view = AdminBatchSemesterControlViewSet.as_view({'post': 'create_batch'})
        req_bad_sem = APIRequestFactory().post(
            '/api/v1/academics/admin-batches/create-batch/',
            {'name': '2026-2028', 'level': 'PG', 'semester_count': 4, 'initial_semester': 5},
            format='json',
        )
        force_authenticate(req_bad_sem, user=self._admin_user())
        res_bad_sem = view(req_bad_sem)
        self.assertEqual(res_bad_sem.status_code, 400)

        req_bad_cnt = APIRequestFactory().post(
            '/api/v1/academics/admin-batches/create-batch/',
            {'name': '2026-2028', 'level': 'PG', 'semester_count': 8, 'initial_semester': 1},
            format='json',
        )
        force_authenticate(req_bad_cnt, user=self._admin_user())
        res_bad_cnt = view(req_bad_cnt)
        self.assertEqual(res_bad_cnt.status_code, 400)

    @patch('academics.views.admin_views.transaction.atomic')
    @patch('academics.views.admin_views.AdminBatchSemesterControlViewSet._notify_targeted_roles')
    @patch('academics.views.admin_views.CourseBasket.objects')
    @patch('academics.views.admin_views.Semester.objects')
    @patch('academics.views.admin_views.AcademicClass.objects')
    @patch('academics.views.admin_views.Course.objects')
    @patch('academics.views.admin_views.Department.objects')
    @patch('academics.views.utils.ensure_default_periods_for_academic_year')
    @patch('academics.views.utils.ensure_department_courses')
    @patch('academics.views.admin_views.AcademicYear.objects')
    def test_create_batch_pg_isolates_pg_courses_and_persists_semester_count(
        self,
        mock_ay_mgr,
        mock_ensure_courses,
        _mock_periods,
        mock_dept_mgr,
        mock_crs_mgr,
        mock_ac_mgr,
        _mock_sem_mgr,
        _mock_cb_mgr,
        _mock_notify,
        _mock_atomic,
    ):
        mock_ay_mgr.filter.return_value.exists.return_value = False
        created_ay = SimpleNamespace(id=301, name='2026-2028', academic_level='PG', semester_count=4)
        mock_ay_mgr.create.return_value = created_ay
        pg_dept_qs = MagicMock()
        mock_dept_mgr.filter.return_value = pg_dept_qs
        pg_course = SimpleNamespace(id=91, code='MCA', academic_level='PG')
        mock_crs_mgr.filter.return_value = [pg_course]
        mock_ac_mgr.get_or_create.return_value = (SimpleNamespace(id=701), True)

        view = AdminBatchSemesterControlViewSet.as_view({'post': 'create_batch'})
        req = APIRequestFactory().post(
            '/api/v1/academics/admin-batches/create-batch/',
            {
                'name': '2026-2028',
                'level': 'PG',
                'semester_count': 4,
                'initial_semester': 1,
                'start_date': '2026-06-01',
                'end_date': '2028-05-31',
            },
            format='json',
        )
        force_authenticate(req, user=self._admin_user())
        res = view(req)

        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.data['level'], 'PG')
        self.assertEqual(res.data['semester_count'], 4)
        mock_ay_mgr.filter.assert_called_with(name__iexact='2026-2028', academic_level='PG')
        mock_ay_mgr.create.assert_called_once()
        self.assertEqual(mock_ay_mgr.create.call_args.kwargs['academic_level'], 'PG')
        self.assertEqual(mock_ay_mgr.create.call_args.kwargs['semester_count'], 4)
        mock_dept_mgr.filter.assert_called_once_with(is_active=True, academic_level='PG')
        mock_ensure_courses.assert_called_once_with(departments=pg_dept_qs, min_semesters=4, academic_level='PG')
        mock_crs_mgr.filter.assert_called_once_with(is_active=True, academic_level='PG')

    @patch('academics.views.admin_views.AcademicYear.objects')
    def test_toggle_semester_rejects_mismatched_level_and_pg_sem5(self, mock_ay_mgr):
        ay_pg = SimpleNamespace(id=22, name='2026-2028', academic_level='PG', semester_count=4)
        mock_ay_mgr.filter.return_value.first.return_value = ay_pg

        view = AdminBatchSemesterControlViewSet.as_view({'post': 'toggle_semester'})

        req_mismatch = APIRequestFactory().post(
            '/api/v1/academics/admin-batches/22/toggle-semester/',
            {'semester_number': 2, 'enabled': True, 'level': 'UG'},
            format='json',
        )
        force_authenticate(req_mismatch, user=self._admin_user())
        self.assertEqual(view(req_mismatch, pk='22').status_code, 400)

        req_sem5 = APIRequestFactory().post(
            '/api/v1/academics/admin-batches/22/toggle-semester/',
            {'semester_number': 5, 'enabled': True, 'level': 'PG'},
            format='json',
        )
        force_authenticate(req_sem5, user=self._admin_user())
        self.assertEqual(view(req_sem5, pk='22').status_code, 400)

    @patch('academics.views.admin_views.CourseBasket.objects')
    @patch('academics.views.admin_views.AcademicClass.objects')
    @patch('academics.views.admin_views.AcademicYear.objects')
    def test_retrieve_batch_by_exact_pk_and_404_on_invalid_pk(self, mock_ay_mgr, mock_ac_mgr, mock_cb_mgr):
        ay_ug = SimpleNamespace(
            id=15,
            name='2025-2029',
            academic_level='UG',
            semester_count=8,
            start_date=dt_date(2025, 6, 1),
            end_date=dt_date(2029, 5, 31),
            is_current=True,
            is_archived=False,
        )
        mock_ay_mgr.filter.return_value.first.return_value = ay_ug
        mock_ac_mgr.filter.return_value.select_related.return_value = _ChainQS([])
        mock_cb_mgr.filter.return_value.values_list.return_value = [4]

        view = AdminBatchSemesterControlViewSet.as_view({'get': 'retrieve'})
        req = APIRequestFactory().get('/api/v1/academics/admin-batches/15/')
        force_authenticate(req, user=self._admin_user())
        res = view(req, pk='15')
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data['id'], 15)
        self.assertEqual(res.data['semester_count'], 8)
        mock_ay_mgr.filter.assert_called_with(pk=15)

        req_bad = APIRequestFactory().get('/api/v1/academics/admin-batches/not-an-id/')
        force_authenticate(req_bad, user=self._admin_user())
        self.assertEqual(view(req_bad, pk='not-an-id').status_code, 404)


class StrictPKLookupDetailEndpointsTests(SimpleTestCase):
    """Verifies detail endpoints enforce exact PK/FK lookups and strict RBAC."""

    @patch('faculty.views.hod_views.resolve_safe_hod_department')
    @patch('faculty.views.hod_views.get_hod_managed_departments', return_value=[])
    @patch('faculty.views.hod_views.TeacherProfile.objects')
    def test_hod_faculty_retrieve_enforces_exact_pk_and_department_rbac(
        self,
        mock_tp_mgr,
        _mock_managed,
        mock_safe_dept,
    ):
        hod_user = SimpleNamespace(
            id='hod-1', pk='hod-1', role='HOD', is_authenticated=True, is_superuser=False
        )
        mock_safe_dept.return_value = SimpleNamespace(id=1, name='BCA')
        other_teacher = SimpleNamespace(id=77, user_id='t-77', department_id=9)
        mock_tp_mgr.select_related.return_value.filter.return_value.first.return_value = other_teacher

        view = HODFacultyManagementViewSet.as_view({'get': 'retrieve'})
        req = APIRequestFactory().get('/api/v1/faculty/hod/teachers/77/')
        force_authenticate(req, user=hod_user)
        res = view(req, pk='77')
        self.assertEqual(res.status_code, 403)
        mock_tp_mgr.select_related.return_value.filter.assert_called_with(pk=77, is_active=True)

        req_bad = APIRequestFactory().get('/api/v1/faculty/hod/teachers/abc/')
        force_authenticate(req_bad, user=hod_user)
        self.assertEqual(view(req_bad, pk='abc').status_code, 404)

    @patch('attendance.views.late_movement_views.MovementRequestViewSet._scoped_queryset')
    @patch('attendance.views.late_movement_views.MovementRequestViewSet._base_queryset')
    def test_movement_request_retrieve_enforces_exact_pk_and_scope(self, mock_base_qs, mock_scoped_qs):
        user = SimpleNamespace(id='stu-1', pk='stu-1', role='STUDENT', is_authenticated=True)
        mv_obj = SimpleNamespace(pk=501)
        mock_base_qs.return_value.filter.return_value.first.return_value = mv_obj
        mock_scoped_qs.return_value.filter.return_value.exists.return_value = False

        view = MovementRequestViewSet.as_view({'get': 'retrieve'})
        req = APIRequestFactory().get('/api/v1/attendance/movement-requests/501/')
        force_authenticate(req, user=user)
        res = view(req, pk='501')
        self.assertEqual(res.status_code, 403)
        mock_base_qs.return_value.filter.assert_called_with(pk=501)

    @patch('faculty.views.leave_views._resolve_user_hod_department_ids', return_value={1})
    @patch('faculty.views.leave_views.get_object_or_404')
    def test_faculty_leave_detail_resolves_exact_pk_and_enforces_hod_dept(self, mock_get_404, _mock_hod_depts):
        hod_user = SimpleNamespace(
            id='hod-1', pk='hod-1', role='HOD', is_authenticated=True, is_superuser=False
        )
        mock_get_404.return_value = SimpleNamespace(
            id=88,
            requester=SimpleNamespace(user_id='fac-99', department_id=2),
        )
        view = FacultyLeaveDetailView.as_view()
        req = APIRequestFactory().get('/api/v1/faculty/leaves/88/')
        force_authenticate(req, user=hod_user)
        res = view(req, pk=88)
        self.assertEqual(res.status_code, 403)

    @patch('faculty.views.class_teacher.AcademicClass.objects')
    @patch('faculty.views.class_teacher.TeacherProfile.objects')
    def test_class_join_code_does_not_fallback_when_explicit_class_id_missing(self, mock_tp_mgr, mock_ac_mgr):
        teacher_user = SimpleNamespace(id='t-1', pk='t-1', role='TEACHER', is_authenticated=True)
        mock_tp_mgr.filter.return_value.first.return_value = SimpleNamespace(id=5)
        mock_ac_mgr.filter.return_value.select_related.return_value.first.return_value = None

        helper = TeacherClassJoinCodeView()
        self.assertIsNone(helper.get_teacher_class(teacher_user, requested_class_id='9999'))

        mock_ac_mgr.filter.return_value.select_related.return_value.first.return_value = SimpleNamespace(
            id=9999,
            class_teacher=None,
            course=SimpleNamespace(department_id=3),
        )
        with patch('faculty.views.class_teacher.ClassTeacherAssignment.objects') as mock_cta_mgr:
            mock_cta_mgr.filter.return_value.exists.return_value = False
            with self.assertRaises((PermissionDenied, DjangoPermissionDenied)):
                helper.get_teacher_class(teacher_user, requested_class_id='9999')
