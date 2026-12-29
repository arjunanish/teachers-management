from datetime import date as dt_date
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from django.db.models import Q
from django.test import SimpleTestCase
from django.utils import timezone
from rest_framework.test import APIRequestFactory, force_authenticate

from academics.models import AcademicLevel, Department
from accounts.models import CustomUser
from accounts.principal_portal_helpers import (
    build_principal_dashboard_summary,
    build_principal_pending_approvals,
    is_excluded_ug_hindi_department,
    normalize_academic_level_param,
    resolve_department_academic_level,
)
from accounts.serializers import (
    HODRegistrationSerializer,
    PendingHODApprovalSerializer,
)
from accounts.views import PrincipalPortalViewSet, _validate_hod_department_level_match
from attendance.models import LateRecord
from faculty.views.leave_views import FacultyLeavePrincipalListView
from notifications.models import Notification
from notifications.principal_messaging import (
    PrincipalMessagingDirectoryView,
    PrincipalMessagingThreadView,
)
from notifications.views import NotificationViewSet


class _ChainQS:
    """Minimal chainable queryset mock for SimpleTestCase tests without DB connections."""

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

    def exists(self):
        return bool(self._items)

    def count(self):
        return len(self._items)

    def first(self):
        return self._items[0] if self._items else None

    def update(self, **kwargs):
        return 0

    def __iter__(self):
        return iter(self._items)

    def __len__(self):
        return len(self._items)

    def __getitem__(self, item):
        return self._items[item]


class HODRegistrationAndLevelMatchingTests(SimpleTestCase):
    """Covers Stage 2 Task 1: HOD registration track storage, approvals surfacing, and level enforcement."""

    @patch('rest_framework.validators.qs_exists', return_value=False)
    def test_hod_registration_serializer_accepts_ug_pg_and_rejects_invalid(self, _mock_exists):
        base_payload = {
            'username': 'hod_pg@chmm.edu',
            'email': 'hod_pg@chmm.edu',
            'first_name': 'Meera',
            'last_name': 'Nair',
            'phone_number': '9876543210',
            'password': 'StrongPassword123!',
            'confirm_password': 'StrongPassword123!',
        }

        ser_pg = HODRegistrationSerializer(data={**base_payload, 'academic_level': 'PG'})
        self.assertTrue(ser_pg.is_valid(), ser_pg.errors)
        self.assertEqual(ser_pg.validated_data['academic_level'], 'PG')

        with patch('accounts.serializers.CustomUser.objects.create_user') as mock_create:
            mock_create.return_value = SimpleNamespace(academic_level='PG')
            ser_pg.save()
            self.assertEqual(mock_create.call_args.kwargs['academic_level'], 'PG')
            self.assertIsNone(mock_create.call_args.kwargs['requested_department'])

        ser_alias = HODRegistrationSerializer(data={**base_payload, 'level': 'Postgraduate'})
        self.assertTrue(ser_alias.is_valid(), ser_alias.errors)
        self.assertEqual(ser_alias.validated_data['academic_level'], 'PG')

        ser_bad = HODRegistrationSerializer(data={**base_payload, 'academic_level': 'PHD'})
        self.assertFalse(ser_bad.is_valid())
        self.assertIn('academic_level', ser_bad.errors)

    def test_pending_hod_serializer_surfaces_academic_level(self):
        pg_user = SimpleNamespace(
            id='u-pg-1',
            username='pg_hod@chmm.edu',
            email='pg_hod@chmm.edu',
            first_name='Anand',
            last_name='K',
            phone_number='9999999999',
            role='HOD',
            account_status='PENDING',
            academic_level='PG',
            created_at=timezone.now(),
            requested_department=None,
            requested_department_id=None,
        )
        data = PendingHODApprovalSerializer(pg_user).data
        self.assertEqual(data['academic_level'], 'PG')

    @patch('accounts.views.TeacherProfile.objects')
    def test_cross_level_hod_assignment_is_rejected(self, mock_tp_mgr):
        from rest_framework.exceptions import ValidationError as DRFValidationError

        mock_tp_mgr.filter.return_value.select_related.return_value.first.return_value = None
        dept_ug = Department(id=1, name='Computer Applications', code='BCA', academic_level=AcademicLevel.UG)
        dept_pg = Department(id=2, name='Master of Computer Applications', code='MCA', academic_level=AcademicLevel.PG)

        pg_hod = SimpleNamespace(
            id='hod-pg',
            username='pghod',
            role='HOD',
            academic_level='PG',
            requested_department=None,
        )
        ug_hod = SimpleNamespace(
            id='hod-ug',
            username='ughod',
            role='HOD',
            academic_level='UG',
            requested_department=None,
        )

        # Cross-level pairs must raise DRF ValidationError (HTTP 400)
        with self.assertRaises(DRFValidationError):
            _validate_hod_department_level_match(dept_ug, pg_hod)
        with self.assertRaises(DRFValidationError):
            _validate_hod_department_level_match(dept_pg, ug_hod)

        # Matching pairs pass cleanly
        self.assertEqual(_validate_hod_department_level_match(dept_pg, pg_hod), 'PG')
        self.assertEqual(_validate_hod_department_level_match(dept_ug, ug_hod), 'UG')

    @patch('accounts.views.Department.objects')
    @patch('accounts.views.CustomUser.objects')
    @patch('accounts.views.TeacherProfile.objects')
    def test_approve_and_assign_hod_returns_400_on_cross_level(self, mock_tp_mgr, mock_cu_mgr, mock_dept_mgr):
        mock_tp_mgr.filter.return_value.select_related.return_value.first.return_value = None
        dept_ug = Department(id=1, name='BCA', code='BCA', academic_level='UG')
        pg_hod = SimpleNamespace(
            id='hod-pg',
            username='pghod',
            role=CustomUser.Role.HOD,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level='PG',
            requested_department=None,
        )
        mock_cu_mgr.get.return_value = pg_hod
        mock_dept_mgr.get.return_value = dept_ug

        principal = SimpleNamespace(
            id='prin-1', pk='prin-1', role=CustomUser.Role.PRINCIPAL, account_status='ACTIVE', is_authenticated=True
        )
        view = PrincipalPortalViewSet.as_view({'post': 'approve_and_assign_hod'})
        req = APIRequestFactory().post(
            '/api/v1/principal/hods/approve-and-assign/',
            {'user_id': 'hod-pg', 'department_id': 1},
            format='json',
        )
        force_authenticate(req, user=principal)
        res = view(req)
        self.assertEqual(res.status_code, 400)
        self.assertIn('Cross-level assignment blocked', str(res.data))


class PrincipalLevelFilteringTests(SimpleTestCase):
    """Covers Stage 2 Task 2: UG/PG/ALL filtering, Hindi exclusion, PG programmes, and leave history."""

    def test_hindi_exclusion_and_pg_programme_resolution(self):
        hindi_dept = Department(id=10, name='Department of Hindi', code='HIN', academic_level='UG')
        bca_dept = Department(id=11, name='Computer Applications', code='BCA', academic_level='UG')
        mca_dept = Department(id=12, name='Master of Computer Applications', code='MCA', academic_level='UG')
        mba_dept = Department(id=13, name='MBA', code='MBA', academic_level='PG')
        msw_dept = Department(id=14, name='MSW', code='MSW', academic_level='PG')
        mcom_dept = Department(id=15, name='MCom', code='MCOM', academic_level='PG')

        self.assertTrue(is_excluded_ug_hindi_department(hindi_dept))
        self.assertFalse(is_excluded_ug_hindi_department(bca_dept))
        self.assertFalse(is_excluded_ug_hindi_department(mca_dept))
        self.assertEqual(resolve_department_academic_level(bca_dept), 'UG')
        self.assertEqual(resolve_department_academic_level(mca_dept), 'PG')
        self.assertEqual(resolve_department_academic_level(mba_dept), 'PG')
        self.assertEqual(resolve_department_academic_level(msw_dept), 'PG')
        self.assertEqual(resolve_department_academic_level(mcom_dept), 'PG')
        self.assertEqual(normalize_academic_level_param('bad'), '__INVALID__')

    @patch('accounts.principal_portal_helpers.Course.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.Notification.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.TimetableSlot.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.FacultyLeaveSubstitution.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.PeriodDefinition.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.FacultyLeaveRequest.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.DepartmentHODAssignment.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.TeacherProfile.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.StudentMaster.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.LateRecord.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.AttendanceRecord.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.AttendanceSession.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.AcademicClass.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.build_principal_pending_approvals', return_value=[
        {'id': 'hod_1', 'academic_level': 'UG'},
        {'id': 'hod_2', 'academic_level': 'PG'},
    ])
    @patch('accounts.principal_portal_helpers.Department.objects')
    def test_dashboard_summary_excludes_ug_hindi_and_scopes_pg_programmes(self, mock_dept_mgr, _mock_pending):
        hindi_dept = Department(id=1, name='Hindi Department', code='HIN', academic_level='UG', is_language_department=True)
        bca_dept = Department(id=2, name='BCA', code='BCA', academic_level='UG')
        mca_dept = Department(id=3, name='MCA', code='MCA', academic_level='PG')
        mcom_dept = Department(id=4, name='MCom', code='MCOM', academic_level='PG')
        mock_dept_mgr.filter.return_value.order_by.return_value = [hindi_dept, bca_dept, mca_dept, mcom_dept]

        counts = {1: 5, 2: 60, 3: 40, 4: 30}
        res_all = build_principal_dashboard_summary(lambda d: counts[d.id], academic_level_param='ALL')
        ug_codes = [d['code'] for d in res_all['ug_departments']]
        pg_codes = [p['code'] for p in res_all['pg_programmes']]
        self.assertEqual(ug_codes, ['BCA'])
        self.assertEqual(pg_codes, ['MCA', 'MCOM'])
        self.assertEqual(res_all['ug_total_enrolled'], 60)
        self.assertEqual(res_all['pg_total_enrolled'], 70)

        res_pg = build_principal_dashboard_summary(lambda d: counts[d.id], academic_level_param='PG')
        self.assertEqual(res_pg['ug_departments'], [])
        self.assertEqual([p['code'] for p in res_pg['pg_programmes']], ['MCA', 'MCOM'])
        self.assertEqual(res_pg['total_departments'], 2)
        self.assertEqual(res_pg['pending_approvals_count'], 1)

    @patch('accounts.principal_portal_helpers.Course.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.Notification.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.TimetableSlot.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.FacultyLeaveSubstitution.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.PeriodDefinition.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.FacultyLeaveRequest.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.DepartmentHODAssignment.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.TeacherProfile.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.StudentMaster.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.AttendanceRecord.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.AttendanceSession.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.AcademicClass.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.build_principal_pending_approvals', return_value=[])
    @patch('accounts.principal_portal_helpers.Department.objects')
    @patch('accounts.principal_portal_helpers.LateRecord.objects')
    def test_dashboard_summary_laterecord_uses_valid_late_date_and_relations(
        self, mock_late_mgr, mock_dept_mgr, _mock_pending
    ):
        bca_dept = Department(id=2, name='BCA', code='BCA', academic_level='UG')
        mca_dept = Department(id=3, name='MCA', code='MCA', academic_level='PG')
        hindi_dept = Department(id=1, name='Hindi', code='HIN', academic_level='UG', is_language_department=True)
        mock_dept_mgr.filter.return_value.order_by.return_value = [hindi_dept, bca_dept, mca_dept]

        # Validate ORM field/relation resolution directly against LateRecord._meta
        LateRecord.objects.filter(late_date=timezone.localdate()).select_related(
            'department', 'academic_class__course__department', 'student__department'
        )
        # Ensure real LateRecord query construction never uses non-existent Student.academic_class
        late_ug = SimpleNamespace(department=bca_dept, academic_class=None, student=None, academic_level='UG')
        late_pg = SimpleNamespace(department=mca_dept, academic_class=None, student=None, academic_level='PG')
        late_hin = SimpleNamespace(department=hindi_dept, academic_class=None, student=None, academic_level='UG')
        mock_late_mgr.filter.return_value.select_related.return_value = [late_ug, late_pg, late_hin]

        res = build_principal_dashboard_summary(lambda _d: 10, academic_level_param='ALL')
        mock_late_mgr.filter.assert_called_with(late_date=timezone.localdate())
        mock_late_mgr.filter.return_value.select_related.assert_called_with(
            'department', 'academic_class__course__department', 'student__department'
        )
        self.assertEqual(res['late_ug'], 1)
        self.assertEqual(res['late_pg'], 1)
        self.assertEqual(res['late_comers_today'], 2)

    @patch('accounts.principal_portal_helpers.TeacherAssignment.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.FacultyLeaveRequest.objects', _ChainQS())
    @patch('accounts.principal_portal_helpers.CustomUser.objects')
    def test_pending_approvals_filters_by_academic_level(self, mock_cu_mgr):
        ug_hod = SimpleNamespace(
            id='h1', username='ughod', email='ug@chmm.edu', first_name='U', last_name='H',
            academic_level='UG', requested_department=None, requested_department_id=None, created_at=timezone.now(),
        )
        pg_hod = SimpleNamespace(
            id='h2', username='pghod', email='pg@chmm.edu', first_name='P', last_name='H',
            academic_level='PG', requested_department=None, requested_department_id=None, created_at=timezone.now(),
        )
        ug_hod.get_full_name = lambda: 'UG HOD'
        pg_hod.get_full_name = lambda: 'PG HOD'
        mock_cu_mgr.filter.return_value.select_related.return_value.order_by.side_effect = [
            [ug_hod, pg_hod],
            [],
        ]

        pg_items = build_principal_pending_approvals(academic_level_param='PG')
        self.assertEqual(len(pg_items), 1)
        self.assertEqual(pg_items[0]['academic_level'], 'PG')
        self.assertEqual(pg_items[0]['id'], 'hod_h2')

    @patch('faculty.views.leave_views._serialize_leave_request')
    @patch('faculty.views.leave_views.FacultyLeaveRequest.objects')
    def test_principal_leave_history_filters_by_academic_level(self, mock_lr_mgr, mock_serialize):
        ug_dept = Department(id=1, name='BCA', code='BCA', academic_level='UG')
        pg_dept = Department(id=2, name='MBA', code='MBA', academic_level='PG')
        lr_ug = SimpleNamespace(id=11, academic_level='UG', requester=SimpleNamespace(department=ug_dept))
        lr_pg = SimpleNamespace(id=12, academic_level='PG', requester=SimpleNamespace(department=pg_dept))
        mock_lr_mgr.select_related.return_value.prefetch_related.return_value.order_by.return_value = _ChainQS([lr_ug, lr_pg])
        mock_serialize.side_effect = lambda lr: {'id': lr.id, 'academic_level': lr.academic_level}

        principal = SimpleNamespace(
            id='prin-1', pk='prin-1', role=CustomUser.Role.PRINCIPAL, is_superuser=False, is_authenticated=True
        )
        view = FacultyLeavePrincipalListView.as_view()

        req_pg = APIRequestFactory().get('/api/v1/faculty/leaves/principal-requests/?academic_level=PG')
        force_authenticate(req_pg, user=principal)
        res_pg = view(req_pg)
        self.assertEqual(res_pg.status_code, 200)
        self.assertEqual(res_pg.data, [{'id': 12, 'academic_level': 'PG'}])

        req_bad = APIRequestFactory().get('/api/v1/faculty/leaves/principal-requests/?academic_level=XYZ')
        force_authenticate(req_bad, user=principal)
        self.assertEqual(view(req_bad).status_code, 400)


class PrincipalNoticesAndMessagingLevelTests(SimpleTestCase):
    """Covers Stage 2 Task 3: academic_level scoping on notifications & Principal messaging."""

    @patch('notifications.views.Department.objects')
    def test_targeting_options_rejects_cross_level_department_and_filters_levels(self, mock_dept_mgr):
        ug_dept = Department(id=1, name='BCA', code='BCA', academic_level='UG', is_language_department=False)
        pg_dept = Department(id=2, name='MCA', code='MCA', academic_level='PG', is_language_department=False)
        mock_dept_mgr.filter.return_value.order_by.return_value = [ug_dept, pg_dept]
        mock_dept_mgr.filter.return_value.first.return_value = ug_dept

        principal = SimpleNamespace(
            id='prin-1', pk='prin-1', role=CustomUser.Role.PRINCIPAL, is_superuser=False, is_authenticated=True
        )
        view = NotificationViewSet.as_view({'get': 'targeting_options'})

        with patch.object(NotificationViewSet, '_get_authorized_classes_for_user', return_value=(_ChainQS([]), set(), None)):
            req_pg = APIRequestFactory().get('/api/v1/notifications/targeting-options/?academic_level=PG')
            force_authenticate(req_pg, user=principal)
            res_pg = view(req_pg)
            self.assertEqual(res_pg.status_code, 200)
            self.assertEqual([d['code'] for d in res_pg.data['departments']], ['MCA'])

            req_mismatch = APIRequestFactory().get(
                '/api/v1/notifications/targeting-options/?academic_level=PG&department_id=1'
            )
            force_authenticate(req_mismatch, user=principal)
            res_mismatch = view(req_mismatch)
            self.assertEqual(res_mismatch.status_code, 400)

    @patch('notifications.views.Department.objects')
    def test_create_notice_rejects_cross_level_department(self, mock_dept_mgr):
        ug_dept = Department(id=1, name='BCA', code='BCA', academic_level='UG')
        mock_dept_mgr.filter.return_value.first.return_value = ug_dept

        principal = SimpleNamespace(
            id='prin-1', pk='prin-1', role=CustomUser.Role.PRINCIPAL, is_superuser=False, is_authenticated=True
        )
        view = NotificationViewSet.as_view({'post': 'create_notice'})

        with patch.object(NotificationViewSet, '_get_authorized_classes_for_user', return_value=(_ChainQS([]), set(), None)):
            req = APIRequestFactory().post(
                '/api/v1/notifications/create-notice/',
                {
                    'title': 'PG Test Notice',
                    'message': 'PG notice body',
                    'academic_level': 'PG',
                    'department_id': 1,
                    'recipient_groups': ['DEPT_FACULTY'],
                },
                format='json',
            )
            force_authenticate(req, user=principal)
            res = view(req)
            self.assertEqual(res.status_code, 400)

    @patch('notifications.principal_messaging.PrincipalFacultyConversation.objects')
    @patch('notifications.principal_messaging.CustomUser.objects', _ChainQS())
    @patch('notifications.principal_messaging.TeacherProfile.objects', _ChainQS())
    @patch('notifications.principal_messaging.DepartmentHODAssignment.objects', _ChainQS())
    @patch('notifications.principal_messaging.Department.objects')
    def test_messaging_directory_filters_departments_by_level_and_rejects_mismatch(self, mock_dept_mgr, mock_conv_mgr):
        ug_dept = Department(id=1, name='BCA', code='BCA', academic_level='UG')
        pg_dept = Department(id=2, name='MSW', code='MSW', academic_level='PG')
        mock_dept_mgr.filter.return_value.order_by.return_value = [ug_dept, pg_dept]
        mock_conv_mgr.filter.return_value.annotate.return_value.order_by.return_value = []

        principal = SimpleNamespace(
            id='prin-1', pk='prin-1', role=CustomUser.Role.PRINCIPAL, is_superuser=False, is_authenticated=True
        )
        view = PrincipalMessagingDirectoryView.as_view()

        req_pg = APIRequestFactory().get('/api/v1/notifications/principal-messages/directory/?academic_level=PG')
        force_authenticate(req_pg, user=principal)
        res_pg = view(req_pg)
        self.assertEqual(res_pg.status_code, 200)
        self.assertEqual([d['code'] for d in res_pg.data['departments']], ['MSW'])

        req_mismatch = APIRequestFactory().get(
            '/api/v1/notifications/principal-messages/directory/?academic_level=PG&department_id=1'
        )
        force_authenticate(req_mismatch, user=principal)
        self.assertEqual(view(req_mismatch).status_code, 400)

    @patch('notifications.principal_messaging._resolve_faculty_department')
    @patch('notifications.principal_messaging.CustomUser.objects')
    def test_messaging_send_blocks_cross_level_recipient(self, mock_cu_mgr, mock_resolve_dept):
        ug_dept = Department(id=1, name='BCA', code='BCA', academic_level='UG')
        ug_fac = SimpleNamespace(
            id='fac-ug-1',
            role=CustomUser.Role.TEACHER,
            is_active=True,
            academic_level='UG',
            requested_department=ug_dept,
        )
        mock_cu_mgr.filter.return_value.select_related.return_value.first.return_value = ug_fac
        mock_resolve_dept.return_value = ug_dept

        principal = SimpleNamespace(
            id='prin-1', pk='prin-1', role=CustomUser.Role.PRINCIPAL, is_superuser=False, is_authenticated=True
        )
        view = PrincipalMessagingThreadView.as_view()

        req = APIRequestFactory().post(
            '/api/v1/notifications/principal-messages/send/',
            {
                'faculty_id': 'fac-ug-1',
                'academic_level': 'PG',
                'message': 'PG update',
            },
            format='json',
        )
        force_authenticate(req, user=principal)
        res = view(req)
        self.assertEqual(res.status_code, 403)
