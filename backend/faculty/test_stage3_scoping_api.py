from datetime import date as dt_date, time as dt_time
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import patch

from django.test import SimpleTestCase
from django.utils import timezone
from rest_framework.test import APIRequestFactory, force_authenticate

from academics.models import AcademicClass, AcademicYear, Course, Department
from accounts.models import CustomUser
from accounts.principal_portal_helpers import build_principal_faculty_filter_options
from accounts.views import PrincipalPortalViewSet
from attendance.models import DigitalLogBookEntry, LateRecord, MovementRequest
from attendance.views.late_movement_views import LateRecordListView, MovementRequestViewSet
from attendance.views.logbook_views import DigitalLogBookEntrySerializer, DigitalLogBookViewSet
from faculty.models import ApprovalStatusChoices, FacultyLeaveRequest, TeacherProfile
from faculty.serializers import ClassTeacherAssignmentSerializer, TeacherProfileListSerializer
from faculty.views.faculty_views import TeacherProfileViewSet
from faculty.views.hod_views import ClassTeacherAssignmentView
from faculty.views.leave_views import (
    FacultyLeaveHodListView,
    FacultyLeaveHodSummaryView,
    FacultySubstitutionListView,
    _get_free_teachers_for_slot,
)


class _ChainQS:
    """Minimal chainable queryset mock for SimpleTestCase tests without DB access."""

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


class Stage3FacultyFilterDirectoryClassTeacherHODTests(SimpleTestCase):
    """Stage 3 Task 1: academic_level scoping and field exposure on faculty/CT/HOD endpoints."""

    @patch('accounts.principal_portal_helpers.get_admin_enabled_semesters_for_class', return_value=[1])
    @patch('accounts.principal_portal_helpers.AcademicClass.objects')
    @patch('accounts.principal_portal_helpers.Course.objects')
    @patch('accounts.principal_portal_helpers.Department.objects')
    def test_faculty_filter_options_scopes_ug_and_pg_and_returns_level(
        self, mock_dept_mgr, mock_crs_mgr, mock_ac_mgr, _mock_sems
    ):
        dept_ug = Department(id=1, name='BCA', code='BCA', academic_level='UG')
        dept_pg = Department(id=2, name='MCA', code='MCA', academic_level='PG')
        crs_ug = Course(id=10, department=dept_ug, code='BCA', name='BCA', total_semesters=8, academic_level='UG')
        crs_pg = Course(id=20, department=dept_pg, code='MCA', name='MCA', total_semesters=4, academic_level='PG')
        ay_ug = AcademicYear(id=1, name='2026-27', academic_level='UG', is_current=True)
        ay_pg = AcademicYear(id=2, name='2026-27', academic_level='PG', is_current=True)
        ac_ug = AcademicClass(id=101, course=crs_ug, academic_year=ay_ug, year_number=1, academic_level='UG')
        ac_pg = AcademicClass(id=102, course=crs_pg, academic_year=ay_pg, year_number=1, academic_level='PG')

        mock_dept_mgr.filter.return_value.order_by.return_value = [dept_ug, dept_pg]
        mock_crs_mgr.filter.return_value.order_by.return_value = [crs_ug, crs_pg]
        mock_ac_mgr.filter.return_value.select_related.return_value.order_by.return_value = _ChainQS([ac_ug, ac_pg])
        mock_ac_mgr.filter.return_value.select_related.return_value.order_by.return_value.filter = (
            lambda *a, **kw: [ac_pg]
        )

        res_pg = build_principal_faculty_filter_options(academic_level_param='PG')
        self.assertEqual([d['code'] for d in res_pg['departments']], ['MCA'])
        self.assertEqual(res_pg['departments'][0]['academic_level'], 'PG')

        principal = SimpleNamespace(
            id='p1', pk='p1', role=CustomUser.Role.PRINCIPAL, account_status='ACTIVE', is_authenticated=True
        )
        view = PrincipalPortalViewSet.as_view({'get': 'faculty_filter_options'})
        req_bad = APIRequestFactory().get('/api/v1/principal/faculty-filter-options/?academic_level=INVALID')
        force_authenticate(req_bad, user=principal)
        self.assertEqual(view(req_bad).status_code, 400)

    def test_teacher_profile_and_class_teacher_serializers_expose_academic_level(self):
        import uuid
        dept_pg = Department(id=2, name='Master of Business Administration', code='MBA', academic_level='UG')
        user_pg = CustomUser(id=uuid.uuid4(), username='fac_mba', first_name='Riya', last_name='S', email='r@chmm.edu', role='TEACHER')
        tp = TeacherProfile(id=55, user=user_pg, department=dept_pg, employee_id='EMP55', academic_level='UG')
        tp._cached_primary_classes = []
        tp._cached_active_assignments = []
        tp._cached_slot_counts = {'by_assignment': {}, 'by_class': {}}
        tp._cached_working_hours = {'total_weekly_periods': 0, 'total_weekly_hours': 0.0}

        with patch('academics.models.Course.objects', _ChainQS()):
            ser_tp = TeacherProfileListSerializer(tp).data
        self.assertEqual(ser_tp['id'], 55)
        self.assertEqual(ser_tp['academic_level'], 'PG')
        self.assertEqual(ser_tp['department']['academic_level'], 'PG')

        crs_pg = Course(id=20, department=dept_pg, code='MBA', name='MBA', total_semesters=4, academic_level='PG')
        ay_pg = AcademicYear(id=2, name='2026-27', academic_level='PG', is_archived=False)
        ac_pg = AcademicClass(id=201, course=crs_pg, academic_year=ay_pg, year_number=1, active_semester=1, academic_level='PG')
        cta = SimpleNamespace(
            id=88,
            academic_class=ac_pg,
            faculty=user_pg,
            created_at=timezone.now(),
        )
        with (
            patch('faculty.serializers.ClassTeacherAssignmentSerializer.get_enabled_semesters', return_value=[1]),
            patch('faculty.serializers.ClassTeacherAssignmentSerializer.get_students_count', return_value=30),
        ):
            ser_cta = ClassTeacherAssignmentSerializer(cta).data
        self.assertEqual(ser_cta['id'], 88)
        self.assertEqual(ser_cta['academic_level'], 'PG')
        self.assertEqual(ser_cta['department_code'], 'MBA')

    @patch('faculty.views.faculty_views.Department.objects')
    @patch('faculty.views.faculty_views.TeacherProfile.objects')
    def test_teacher_profile_viewset_scopes_when_level_provided_and_keeps_hod_intact(
        self, mock_tp_mgr, mock_dept_mgr
    ):
        dept_ug = Department(id=1, name='BCA', code='BCA', academic_level='UG')
        dept_pg = Department(id=2, name='MCA', code='MCA', academic_level='PG')
        mock_dept_mgr.filter.return_value = [dept_ug, dept_pg]
        mock_qs = _ChainQS([])
        mock_tp_mgr.select_related.return_value.order_by.return_value = mock_qs

        principal = SimpleNamespace(
            id='p1', pk='p1', role=CustomUser.Role.PRINCIPAL, is_staff=False, is_superuser=False, is_authenticated=True
        )
        vs = TeacherProfileViewSet()
        vs.action_map = {'get': 'list'}

        # Invalid level rejected cleanly
        req_bad = APIRequestFactory().get('/api/v1/faculty/teachers/?academic_level=XYZ')
        force_authenticate(req_bad, user=principal)
        vs.request = vs.initialize_request(req_bad)
        from rest_framework.exceptions import ValidationError as DRFValidationError
        with self.assertRaises(DRFValidationError):
            vs.get_queryset()

        # Valid PG level scopes by PG departments cleanly
        with patch.object(mock_qs, 'filter', wraps=mock_qs.filter) as spy_filter:
            req_pg = APIRequestFactory().get('/api/v1/faculty/teachers/?academic_level=PG')
            force_authenticate(req_pg, user=principal)
            vs.request = vs.initialize_request(req_pg)
            vs.get_queryset()
            self.assertTrue(any('department_id__in' in str(c) for c in spy_filter.call_args_list))

    @patch('faculty.views.hod_views.sync_batch_class_teachers')
    @patch('faculty.views.hod_views.ClassTeacherAssignmentSerializer')
    @patch('faculty.views.hod_views.ClassTeacherAssignment.objects')
    def test_class_teacher_assignments_filters_by_academic_level_when_provided(
        self, mock_cta_mgr, mock_ser_cls, _mock_sync
    ):
        dept_ug = Department(id=1, name='BCA', code='BCA', academic_level='UG')
        dept_pg = Department(id=2, name='MCA', code='MCA', academic_level='PG')
        crs_ug = Course(id=10, department=dept_ug, code='BCA', name='BCA', academic_level='UG')
        crs_pg = Course(id=20, department=dept_pg, code='MCA', name='MCA', academic_level='PG')
        ay = AcademicYear(id=1, name='2026-27', academic_level='UG', is_archived=False)
        ac_ug = AcademicClass(id=101, course=crs_ug, academic_year=ay, year_number=1, academic_level='UG')
        ac_pg = AcademicClass(id=102, course=crs_pg, academic_year=ay, year_number=1, academic_level='PG')
        row_ug = SimpleNamespace(id=1, academic_class=ac_ug)
        row_pg = SimpleNamespace(id=2, academic_class=ac_pg)

        mock_cta_mgr.select_related.return_value.filter.return_value.filter.return_value.all.return_value = [row_ug, row_pg]
        mock_ser_cls.return_value.data = [{'id': 2, 'academic_level': 'PG'}]

        principal = SimpleNamespace(
            id='p1', pk='p1', role=CustomUser.Role.PRINCIPAL, is_authenticated=True
        )
        view = ClassTeacherAssignmentView.as_view()
        req = APIRequestFactory().get('/api/v1/faculty/class-teacher-assignments/?academic_level=PG')
        force_authenticate(req, user=principal)
        res = view(req)
        self.assertEqual(res.status_code, 200)
        passed_rows = mock_ser_cls.call_args.args[0]
        self.assertEqual([r.id for r in passed_rows], [2])


class Stage3LeaveSubstitutionsLogBookLateMovementTests(SimpleTestCase):
    """Stage 3 Tasks 2 & 3: leave, free substitutes, substitutions, logbook, late & movement scoping."""

    @patch('faculty.views.leave_views.TimetableSlot.objects', _ChainQS())
    @patch('faculty.views.leave_views.FacultyLeaveSubstitution.objects', _ChainQS())
    @patch('faculty.views.leave_views.FacultyLeaveRequest.objects', _ChainQS())
    @patch('faculty.views.leave_views.PeriodDefinition.objects')
    @patch('faculty.views.leave_views.TeacherProfile.objects')
    @patch('faculty.views.leave_views.Department.objects')
    def test_free_teachers_for_slot_prevents_cross_level_substitute_leakage(
        self, mock_dept_mgr, mock_tp_mgr, mock_pd_mgr
    ):
        dept_ug = Department(id=1, name='BCA', code='BCA', academic_level='UG')
        dept_pg = Department(id=2, name='MCA', code='MCA', academic_level='PG')
        mock_dept_mgr.filter.return_value = _ChainQS([dept_ug, dept_pg])
        mock_pd_mgr.filter.return_value.first.return_value = None

        requester_pg = TeacherProfile(id=10, department=dept_pg, academic_level='PG', is_active=True)
        crs_pg = Course(id=20, department=dept_pg, code='MCA', name='MCA', academic_level='PG')
        ac_pg = AcademicClass(id=201, course=crs_pg, year_number=1, academic_level='PG')

        chain = _ChainQS([])
        with patch.object(chain, 'filter', wraps=chain.filter) as spy_filter:
            mock_tp_mgr.filter.return_value = chain
            _get_free_teachers_for_slot(
                requester_pg,
                dt_date(2026, 12, 18),
                1,
                academic_class=ac_pg,
                department_id='OTHER',
            )
            self.assertTrue(any('department_id__in' in str(c) for c in spy_filter.call_args_list))

    @patch('faculty.views.leave_views._serialize_leave_request')
    @patch('faculty.views.leave_views.FacultyLeaveRequest.objects')
    def test_hod_leave_requests_filters_by_level_and_preserves_ids(self, mock_lr_mgr, mock_ser):
        dept_ug = Department(id=1, name='BCA', code='BCA', academic_level='UG')
        dept_pg = Department(id=2, name='MSW', code='MSW', academic_level='PG')
        lr_ug = SimpleNamespace(id=301, academic_level='UG', requester=SimpleNamespace(id=11, department=dept_ug))
        lr_pg = SimpleNamespace(id=302, academic_level='PG', requester=SimpleNamespace(id=12, department=dept_pg))
        mock_lr_mgr.select_related.return_value.prefetch_related.return_value.order_by.return_value = _ChainQS([lr_ug, lr_pg])
        mock_ser.side_effect = lambda lr, include_free_teachers=True: {
            'id': lr.id,
            'requester_id': lr.requester.id,
            'academic_level': lr.academic_level,
        }

        principal = SimpleNamespace(
            id='p1', pk='p1', role=CustomUser.Role.PRINCIPAL, is_superuser=False, is_authenticated=True
        )
        view = FacultyLeaveHodListView.as_view()
        req = APIRequestFactory().get('/api/v1/faculty/leaves/hod-requests/?academic_level=PG')
        force_authenticate(req, user=principal)
        res = view(req)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data, [{'id': 302, 'requester_id': 12, 'academic_level': 'PG'}])

    @patch('faculty.views.leave_views._resolve_department_policy_map', return_value={})
    @patch('faculty.views.leave_views.compute_teacher_monthly_workload_and_leave', return_value={})
    @patch('faculty.views.leave_views.compute_teacher_working_hours', return_value={})
    @patch('faculty.views.leave_views.compute_teacher_leave_summary', return_value={
        'total_requests': 1, 'pending_count': 0, 'approved_count': 1, 'rejected_count': 0,
        'leave_taken': 1.0, 'monthly_leave_days': 1.0, 'total_quota': 12.0,
    })
    @patch('faculty.views.leave_views.TeacherProfile.objects')
    def test_hod_leave_summary_returns_academic_level_and_scopes_by_level(
        self, mock_tp_mgr, _m1, _m2, _m3, _m4
    ):
        dept_ug = Department(id=1, name='BCA', code='BCA', academic_level='UG')
        dept_pg = Department(id=2, name='MBA', code='MBA', academic_level='PG')
        tp_ug = SimpleNamespace(id=51, user=SimpleNamespace(username='u1', role='TEACHER', get_full_name=lambda: 'UG T'), department=dept_ug, employee_id='E1', designation='Asst Prof', academic_level='UG')
        tp_pg = SimpleNamespace(id=52, user=SimpleNamespace(username='u2', role='TEACHER', get_full_name=lambda: 'PG T'), department=dept_pg, employee_id='E2', designation='Asst Prof', academic_level='PG')
        mock_tp_mgr.filter.return_value.select_related.return_value.order_by.return_value = [tp_ug, tp_pg]

        principal = SimpleNamespace(
            id='p1', pk='p1', role=CustomUser.Role.PRINCIPAL, is_superuser=False, is_authenticated=True
        )
        view = FacultyLeaveHodSummaryView.as_view()
        req = APIRequestFactory().get('/api/v1/faculty/leaves/hod-summary/?academic_level=PG')
        force_authenticate(req, user=principal)
        res = view(req)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data['academic_level'], 'PG')
        self.assertEqual(len(res.data['faculty_summaries']), 1)
        self.assertEqual(res.data['faculty_summaries'][0]['requester_id'], 52)
        self.assertEqual(res.data['faculty_summaries'][0]['academic_level'], 'PG')
        self.assertEqual(res.data['faculty_summaries'][0]['department_code'], 'MBA')

    @patch('faculty.views.leave_views.Department.objects', _ChainQS())
    @patch('faculty.views.leave_views.Subject.objects', _ChainQS())
    @patch('faculty.views.leave_views.TeacherAssignment.objects', _ChainQS())
    @patch('faculty.views.leave_views.TimetableSlot.objects', _ChainQS())
    @patch('faculty.views.leave_views.get_admin_enabled_semesters_for_class', return_value=[1])
    @patch('faculty.views.leave_views.AcademicClass.objects')
    @patch('faculty.views.leave_views.FacultyLeaveSubstitution.objects')
    def test_substitutions_list_filters_by_level_and_preserves_ids(
        self, mock_sub_mgr, mock_ac_mgr, _mock_sems
    ):
        dept_ug = Department(id=1, name='BCA', code='BCA', academic_level='UG')
        dept_pg = Department(id=2, name='MCom', code='MCOM', academic_level='PG')
        crs_ug = Course(id=10, department=dept_ug, code='BCA', name='BCA', academic_level='UG')
        crs_pg = Course(id=20, department=dept_pg, code='MCOM', name='MCom', academic_level='PG')
        ay = AcademicYear(id=1, name='2026-27', academic_level='PG', start_date=dt_date(2026, 6, 1))
        ac_ug = AcademicClass(id=101, course=crs_ug, academic_year=ay, year_number=1, active_semester=1, academic_level='UG')
        ac_pg = AcademicClass(id=102, course=crs_pg, academic_year=ay, year_number=1, active_semester=1, academic_level='PG')
        mock_ac_mgr.filter.return_value.select_related.return_value.order_by.return_value = [ac_ug, ac_pg]

        req_u_pg = SimpleNamespace(username='pg_fac', get_full_name=lambda: 'PG Faculty')
        req_u_ug = SimpleNamespace(username='ug_fac', get_full_name=lambda: 'UG Faculty')
        lr_ug = SimpleNamespace(
            id=801, requester_id=21, academic_level='UG',
            requester=SimpleNamespace(id=21, department=dept_ug, user=req_u_ug),
            from_date=dt_date(2026, 12, 18), to_date=dt_date(2026, 12, 18), days=Decimal('1.0'),
            hod_status=ApprovalStatusChoices.APPROVED, principal_status=ApprovalStatusChoices.PENDING,
            leave_type='CASUAL', get_leave_type_display=lambda: 'Casual Leave',
        )
        lr_pg = SimpleNamespace(
            id=802, requester_id=22, academic_level='PG',
            requester=SimpleNamespace(id=22, department=dept_pg, user=req_u_pg),
            from_date=dt_date(2026, 12, 18), to_date=dt_date(2026, 12, 18), days=Decimal('1.0'),
            hod_status=ApprovalStatusChoices.APPROVED, principal_status=ApprovalStatusChoices.PENDING,
            leave_type='CASUAL', get_leave_type_display=lambda: 'Casual Leave',
        )
        sub_ug = SimpleNamespace(
            id=901, leave_request=lr_ug, date=dt_date(2026, 12, 18), period=1, slot_key='P1',
            subject_name='Python', class_name=str(ac_ug), substitute_teacher=None, substitute_teacher_id=None,
            is_cross_department=False, target_department=None, target_department_id=None,
            substitution_status='ACTIVE', target_hod_status='APPROVED', timetable_synced=True,
        )
        sub_pg = SimpleNamespace(
            id=902, leave_request=lr_pg, date=dt_date(2026, 12, 18), period=2, slot_key='P2',
            subject_name='Advanced Accounting', class_name=str(ac_pg), substitute_teacher=None, substitute_teacher_id=None,
            is_cross_department=False, target_department=None, target_department_id=None,
            substitution_status='ACTIVE', target_hod_status='APPROVED', timetable_synced=True,
        )
        mock_sub_mgr.select_related.return_value.order_by.return_value = [sub_ug, sub_pg]

        principal = SimpleNamespace(
            id='p1', pk='p1', role=CustomUser.Role.PRINCIPAL, is_superuser=False, is_authenticated=True
        )
        view = FacultySubstitutionListView.as_view()
        with patch('faculty.views.leave_views._resolve_sub_record_context', side_effect=[
            (None, ac_ug, None, 1, 1),
            (None, ac_pg, None, 1, 1),
        ]):
            req = APIRequestFactory().get('/api/v1/faculty/substitutions/?scope=PRINCIPAL&academic_level=PG')
            force_authenticate(req, user=principal)
            res = view(req)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(res.data['items']), 1)
        self.assertEqual(res.data['items'][0]['id'], 902)
        self.assertEqual(res.data['items'][0]['leave_request_id'], 802)
        self.assertEqual(res.data['items'][0]['academic_level'], 'PG')

    def test_logbook_serializer_and_view_scope_by_academic_level(self):
        dept_pg = Department(id=2, name='MCA', code='MCA', academic_level='PG')
        crs_pg = Course(id=20, department=dept_pg, code='MCA', name='MCA', academic_level='PG')
        ay_pg = AcademicYear(id=1, name='2026-27', academic_level='PG')
        ac_pg = AcademicClass(id=102, course=crs_pg, academic_year=ay_pg, year_number=1, academic_level='PG')
        entry_pg = SimpleNamespace(
            id=501,
            attendance_session_id=77,
            log_date=dt_date(2026, 12, 18),
            period_number=1,
            period_timing='09:30 - 10:30',
            year_number=1,
            semester_number=1,
            academic_class=ac_pg,
            subject=SimpleNamespace(pk=9, id=9, code='MCA101', name='Algorithms'),
            faculty=None,
            absent_faculty=None,
            is_substitution=False,
            topics_taught='Trees',
            remarks='',
            logged_at=timezone.now(),
            updated_at=timezone.now(),
            _total_students=30,
            _present_count=28,
            _late_count=1,
            _absent_count=1,
        )
        ser = DigitalLogBookEntrySerializer(entry_pg, context={})
        self.assertEqual(ser.data['id'], 501)
        self.assertEqual(ser.data['academic_level'], 'PG')

        principal = SimpleNamespace(
            id='p1', pk='p1', role=CustomUser.Role.PRINCIPAL, is_authenticated=True
        )
        view = DigitalLogBookViewSet.as_view({'get': 'list'})
        req_bad = APIRequestFactory().get('/api/v1/attendance/logbook/?academic_level=BOGUS')
        force_authenticate(req_bad, user=principal)
        self.assertEqual(view(req_bad).status_code, 400)

    @patch('attendance.views.late_movement_views.Department.objects')
    @patch('attendance.views.late_movement_views.MovementRequestViewSet._scoped_queryset')
    @patch('attendance.views.late_movement_views.LateRecord.objects')
    @patch('attendance.views.late_movement_views.ensure_late_records_backfilled')
    def test_late_and_movement_endpoints_return_academic_level_and_filter_pg(
        self, _mock_bf, mock_late_mgr, mock_mv_scoped, mock_dept_mgr
    ):
        dept_ug = Department(id=1, name='BCA', code='BCA', academic_level='UG')
        dept_pg = Department(id=2, name='MCA', code='MCA', academic_level='PG')
        crs_pg = Course(id=20, department=dept_pg, code='MCA', name='MCA', academic_level='PG')
        ay = AcademicYear(id=1, name='2026-27', academic_level='PG')
        ac_pg = AcademicClass(id=102, course=crs_pg, academic_year=ay, year_number=1, academic_level='PG')
        st_u = SimpleNamespace(username='pg_s1', get_full_name=lambda: 'PG Student')
        st = SimpleNamespace(id='st-uuid-1', user=st_u, admission_number='MCA01', register_number='REG01', department=dept_pg)
        late_pg = SimpleNamespace(
            id=701, attendance_record_id=None, attendance_session_id=None, student=st, enrollment=None,
            department=dept_pg, academic_class=ac_pg, academic_level='PG', semester_number=1,
            late_date=timezone.localdate(), arrival_time=dt_time(9, 45), late_duration_minutes=15,
            period_number=1, subject=None, source_type='CLASS_DAILY', logged_by=None, remarks='',
        )
        mv_pg = SimpleNamespace(
            id=801, student=st, enrollment=None, department=dept_pg, academic_class=ac_pg,
            academic_level='PG', semester_number=1, movement_date=timezone.localdate(),
            exit_time=dt_time(11, 15), return_time_or_session='13:00', reason='Seminar',
            status='APPROVED', allow_department_fallback=False, created_by=None, created_by_role='TEACHER',
            approved_by=None, approved_by_role='', approved_at=None, approval_remarks='', created_at=timezone.now(),
        )

        mock_dept_mgr.filter.return_value = _ChainQS([dept_ug, dept_pg])
        mock_late_mgr.select_related.return_value = _ChainQS([late_pg])
        mock_mv_scoped.return_value = _ChainQS([mv_pg])

        principal = SimpleNamespace(
            id='p1', pk='p1', role=CustomUser.Role.PRINCIPAL, is_authenticated=True
        )

        late_view = LateRecordListView.as_view()
        req_late = APIRequestFactory().get('/api/v1/attendance/late-records/?academic_level=PG')
        force_authenticate(req_late, user=principal)
        res_late = late_view(req_late)
        self.assertEqual(res_late.status_code, 200)
        self.assertEqual(res_late.data['academic_level'], 'PG')
        self.assertEqual(res_late.data['filter_options']['semesters'], [1, 2, 3, 4])
        self.assertEqual(res_late.data['results'][0]['student_id'], 'st-uuid-1')
        self.assertEqual(res_late.data['results'][0]['academic_level'], 'PG')

        mv_view = MovementRequestViewSet.as_view({'get': 'list'})
        req_mv = APIRequestFactory().get('/api/v1/attendance/movement-requests/?academic_level=PG')
        force_authenticate(req_mv, user=principal)
        res_mv = mv_view(req_mv)
        self.assertEqual(res_mv.status_code, 200)
        self.assertEqual(res_mv.data['academic_level'], 'PG')
        self.assertEqual(res_mv.data['filter_options']['semesters'], [1, 2, 3, 4])
        self.assertEqual(res_mv.data['results'][0]['id'], 801)
        self.assertEqual(res_mv.data['results'][0]['student_id'], 'st-uuid-1')
        self.assertEqual(res_mv.data['results'][0]['academic_level'], 'PG')
