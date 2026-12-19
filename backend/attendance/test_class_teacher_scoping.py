from datetime import date as dt_date
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from django.db.models import Q
from django.test import SimpleTestCase
from rest_framework.exceptions import PermissionDenied
from rest_framework.test import APIRequestFactory, force_authenticate

from attendance.serializers import BulkAttendanceCreateSerializer
from attendance.views.faculty_views import (
    AttendanceSessionViewSet,
    _class_teacher_assignment_scope_q,
    _is_class_teacher_for_assignment,
)


class _DummyQuerySet:
    """Minimal chainable queryset stub supporting common ORM chaining methods without DB hits."""

    def __init__(self, items):
        self._items = list(items)
        self.filter_calls = []

    def filter(self, *args, **kwargs):
        self.filter_calls.append((args, kwargs))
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

    def none(self):
        return _DummyQuerySet([])

    def first(self):
        return self._items[0] if self._items else None

    def exists(self):
        return bool(self._items)

    def values_list(self, *args, **kwargs):
        return _DummyQuerySet([])

    def __iter__(self):
        return iter(self._items)

    def __len__(self):
        return len(self._items)


class ClassTeacherSubjectAttendanceScopingTests(SimpleTestCase):
    """Verifies Class Teacher subject-wise attendance scoping and read-only enforcement."""

    def _make_teacher_user(self, user_id=42):
        return SimpleNamespace(
            id=user_id,
            pk=user_id,
            role='TEACHER',
            is_authenticated=True,
            is_superuser=False,
            department=SimpleNamespace(id=1, name='BCA'),
            department_id=1,
        )

    def _make_ct_class(self, class_id=10, dept_id=1, course_id=5):
        course = SimpleNamespace(id=course_id, pk=course_id, department_id=dept_id, name='BCA', code='BCA')
        ay = SimpleNamespace(id=2, name='2026-2030', is_archived=False)
        ac = MagicMock()
        ac.id = class_id
        ac.pk = class_id
        ac.name = 'BCA S2'
        ac.course = course
        ac.course_id = course_id
        ac.academic_year = ay
        ac.academic_year_id = 2
        ac.semester_number = 2
        ac.year_number = 1
        ac.is_active = True
        ac.active_semesters = [2]
        ac.active_semester = 2
        ac.portal_sync_config = None
        ac.__str__ = lambda s: 'BCA S2 (2026-2030)'
        return ac

    @patch('attendance.views.faculty_views.StudentSubjectEnrollment.objects')
    def test_scope_q_excludes_global_teacher_user_assignments(self, mock_sse_mgr):
        mock_sse_mgr.filter.return_value.filter.return_value.values_list.return_value = [(77, 15, 33)]
        ct_class = self._make_ct_class()
        scope_q = _class_teacher_assignment_scope_q(ct_class, [ct_class], target_semester=2)

        self.assertIsInstance(scope_q, Q)
        q_repr = repr(scope_q)
        self.assertNotIn('teacher__user', q_repr)
        self.assertIn('academic_class_id__in', q_repr)
        self.assertIn('target_department', q_repr)
        self.assertIn('course_basket_item_id__in', q_repr)

    @patch('attendance.views.faculty_views.StudentSubjectEnrollment.objects')
    @patch('attendance.views.faculty_views._get_class_teacher_owned_classes')
    @patch('attendance.views.faculty_views.ClassTeacherAssignment.objects')
    @patch('attendance.views.faculty_views.AcademicClass.objects')
    def test_is_class_teacher_for_assignment_checks_section_and_not_other_teaching(
        self,
        mock_ac_mgr,
        mock_cta_mgr,
        mock_owned_classes,
        mock_sse_mgr,
    ):
        user = self._make_teacher_user(42)
        ct_class = self._make_ct_class(class_id=10, dept_id=1, course_id=5)
        other_class = self._make_ct_class(class_id=99, dept_id=2, course_id=8)

        # Unrelated class where user is NOT Class Teacher and students in CT class did not register
        mock_ac_mgr.filter.return_value.filter.return_value.exists.return_value = False
        mock_cta_mgr.filter.return_value.exists.return_value = False
        mock_owned_classes.return_value.filter.return_value.values_list.return_value = [10]
        mock_sse_mgr.filter.return_value.filter.return_value.exists.return_value = False

        unrelated_assignment = SimpleNamespace(
            id=501,
            academic_class=other_class,
            academic_class_id=99,
            target_department_id=None,
            target_course_id=None,
            course_basket_item_id=None,
            subject_id=88,
        )
        self.assertFalse(_is_class_teacher_for_assignment(user, unrelated_assignment))

        # Direct Class Teacher section matches AcademicClass ownership check
        mock_ac_mgr.filter.return_value.filter.return_value.exists.return_value = True
        own_section_assignment = SimpleNamespace(
            id=502,
            academic_class=ct_class,
            academic_class_id=10,
            target_department_id=None,
            target_course_id=None,
            course_basket_item_id=None,
            subject_id=11,
        )
        self.assertTrue(_is_class_teacher_for_assignment(user, own_section_assignment))

    @patch('attendance.views.faculty_views.FacultyLeaveSubstitution.objects')
    @patch('attendance.views.faculty_views.FacultyLeaveRequest.objects')
    @patch('attendance.views.faculty_views._get_class_teacher_batch_classes', return_value=(None, []))
    @patch('attendance.views.faculty_views.TeacherAssignment.objects')
    def test_subject_options_class_teacher_scope_returns_empty_without_ct_class(
        self,
        mock_ta_mgr,
        _mock_batch_classes,
        mock_lr_mgr,
        mock_sub_mgr,
    ):
        user = self._make_teacher_user(42)
        base_qs = _DummyQuerySet([])
        mock_ta_mgr.filter.return_value.filter.return_value.select_related.return_value = base_qs
        mock_lr_mgr.filter.return_value.exclude.return_value.order_by.return_value = _DummyQuerySet([])
        mock_sub_mgr.filter.return_value.exclude.return_value.select_related.return_value.order_by.return_value = _DummyQuerySet([])

        view = AttendanceSessionViewSet.as_view({'get': 'subject_options'})
        request = APIRequestFactory().get('/api/v1/attendance/sessions/subject-options/?scope=class_teacher')
        force_authenticate(request, user=user)

        response = view(request)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['subjects'], [])
        # Ensure base_qs.filter was never called with teacher__user=user
        for args, kwargs in base_qs.filter_calls:
            self.assertNotIn('teacher__user', kwargs)
            self.assertNotIn('teacher__user', repr(args))

    @patch('attendance.views.faculty_views.FacultyLeaveSubstitution.objects')
    @patch('attendance.views.faculty_views.FacultyLeaveRequest.objects')
    @patch('attendance.views.faculty_views._is_assignment_attendance_open', return_value=True)
    @patch('attendance.views.faculty_views._is_assignment_semester_enabled_by_admin', return_value=True)
    @patch('attendance.views.faculty_views._resolve_assignment_year', return_value=1)
    @patch('attendance.views.faculty_views._resolve_assignment_semester', return_value=2)
    @patch('attendance.views.faculty_views.get_admin_enabled_semesters_for_class', return_value=[2])
    @patch('students.views.class_teacher_views.get_batch_enabled_semesters', return_value=[2])
    @patch('attendance.views.faculty_views._class_teacher_assignment_scope_q', return_value=Q(id__in=[101, 102]))
    @patch('attendance.views.faculty_views._get_class_teacher_batch_classes')
    @patch('attendance.views.faculty_views.TeacherAssignment.objects')
    def test_subject_options_class_teacher_scope_marks_other_faculty_readonly(
        self,
        mock_ta_mgr,
        mock_batch_classes,
        _mock_scope_q,
        _mock_batch_sems,
        _mock_admin_sems,
        _mock_resolve_sem,
        _mock_resolve_yr,
        _mock_sem_enabled,
        _mock_att_open,
        mock_lr_mgr,
        mock_sub_mgr,
    ):
        user = self._make_teacher_user(42)
        ct_class = self._make_ct_class(class_id=10, dept_id=1, course_id=5)
        mock_batch_classes.return_value = (ct_class, [ct_class])
        mock_lr_mgr.filter.return_value.exclude.return_value.order_by.return_value = _DummyQuerySet([])
        mock_sub_mgr.filter.return_value.exclude.return_value.select_related.return_value.order_by.return_value = _DummyQuerySet([])

        own_ta = SimpleNamespace(
            id=101,
            academic_class=ct_class,
            academic_class_id=10,
            semester_number=2,
            subject=SimpleNamespace(id=1, name='Core Python', code='BCA201', credits=4, subject_type='THEORY'),
            teacher=SimpleNamespace(
                id=7,
                user_id=42,
                user=SimpleNamespace(get_full_name=lambda: 'Self Teacher', username='self_t'),
            ),
            course_basket_item=None,
            course_basket_item_id=None,
            is_active=True,
            approval_status='APPROVED',
            target_department=None,
            target_department_id=None,
            target_course_id=None,
            is_sharing=False,
            is_primary=True,
        )
        other_ta = SimpleNamespace(
            id=102,
            academic_class=ct_class,
            academic_class_id=10,
            semester_number=2,
            subject=SimpleNamespace(id=2, name='Business Stats', code='MGT201', credits=4, subject_type='THEORY'),
            teacher=SimpleNamespace(
                id=8,
                user_id=99,
                user=SimpleNamespace(get_full_name=lambda: 'Other Faculty', username='other_f'),
            ),
            course_basket_item=None,
            course_basket_item_id=None,
            is_active=True,
            approval_status='APPROVED',
            target_department=None,
            target_department_id=None,
            target_course_id=None,
            is_sharing=False,
            is_primary=True,
        )
        base_qs = _DummyQuerySet([own_ta, other_ta])
        mock_ta_mgr.filter.return_value.filter.return_value.select_related.return_value = base_qs

        view = AttendanceSessionViewSet.as_view({'get': 'subject_options'})
        request = APIRequestFactory().get('/api/v1/attendance/sessions/subject-options/?scope=class_teacher')
        force_authenticate(request, user=user)

        response = view(request)
        self.assertEqual(response.status_code, 200)
        subjects = response.data['subjects']
        self.assertEqual(len(subjects), 2)

        for args, kwargs in base_qs.filter_calls:
            self.assertNotIn('teacher__user', kwargs)
            self.assertNotIn('teacher__user', repr(args))

        by_id = {item['assignment_id']: item for item in subjects}
        self.assertTrue(by_id[101]['is_own_assignment'])
        self.assertTrue(by_id[101]['can_take_attendance'])
        self.assertFalse(by_id[102]['is_own_assignment'])
        self.assertFalse(by_id[102]['can_take_attendance'])

    @patch('attendance.views.faculty_views.resolve_period_leave_authority', return_value={})
    @patch('attendance.views.faculty_views.is_session_editable_by_teacher', return_value=(True, False, False, None))
    @patch('attendance.views.faculty_views._is_assignment_attendance_open', return_value=True)
    def test_perform_update_blocks_class_teacher_editing_other_subject_session(
        self,
        _mock_att_open,
        _mock_editable,
        _mock_auth,
    ):
        user = self._make_teacher_user(42)
        other_assignment = SimpleNamespace(
            id=102,
            teacher=SimpleNamespace(id=8, user_id=99, user=SimpleNamespace(id=99)),
            academic_class=self._make_ct_class(),
            academic_class_id=10,
        )
        session_obj = SimpleNamespace(
            id=55,
            session_type='SUBJECT_LECTURE',
            assignment=other_assignment,
            assignment_id=102,
            academic_class=other_assignment.academic_class,
            academic_class_id=10,
            timetable_slot=None,
            timetable_slot_id=None,
            substitute_teacher=None,
            period_number=1,
            session_date=dt_date(2026, 12, 18),
            is_locked=False,
        )

        view = AttendanceSessionViewSet()
        view.request = SimpleNamespace(user=user)
        view.get_object = lambda: session_obj
        serializer = MagicMock()

        with self.assertRaises(PermissionDenied):
            view.perform_update(serializer)

    @patch('attendance.views.faculty_views.resolve_period_leave_authority', return_value={})
    def test_perform_create_blocks_class_teacher_creating_other_subject_session(self, _mock_auth):
        user = self._make_teacher_user(42)
        other_assignment = SimpleNamespace(
            id=102,
            teacher=SimpleNamespace(id=8, user_id=99, user=SimpleNamespace(id=99)),
            academic_class=self._make_ct_class(),
            academic_class_id=10,
            is_active=True,
        )

        view = AttendanceSessionViewSet()
        view.request = SimpleNamespace(user=user)
        serializer = MagicMock(
            validated_data={
                'session_type': 'SUBJECT_LECTURE',
                'assignment': other_assignment,
                'academic_class': other_assignment.academic_class,
                'session_date': dt_date(2026, 12, 18),
                'period_number': 1,
            }
        )

        with self.assertRaises(PermissionDenied):
            view.perform_create(serializer)

    @patch('attendance.views.faculty_views._is_assignment_semester_enabled_by_admin', return_value=True)
    @patch('attendance.views.faculty_views._is_assignment_attendance_open', return_value=True)
    @patch('attendance.views.faculty_views._resolve_assignment_year', return_value=1)
    @patch('attendance.views.faculty_views._resolve_assignment_semester', return_value=2)
    @patch('attendance.views.faculty_views.resolve_period_timing', return_value='09:30 - 10:30')
    @patch('common.utils.get_assignment_target_students_queryset', return_value=[])
    @patch('attendance.views.faculty_views._is_class_teacher_for_assignment')
    @patch('attendance.views.faculty_views.resolve_period_leave_authority', return_value={})
    @patch('attendance.views.faculty_views.resolve_timetable_periods_for_assignment', return_value={})
    @patch('attendance.views.faculty_views.AttendanceSession.objects')
    @patch('attendance.views.faculty_views.TeacherAssignment.objects')
    def test_subject_roster_readonly_for_ct_and_403_for_unrelated(
        self,
        mock_ta_mgr,
        mock_sess_mgr,
        _mock_tt,
        _mock_leave_auth,
        mock_is_ct,
        _mock_students,
        _mock_timing,
        _mock_sem,
        _mock_yr,
        _mock_open,
        _mock_admin_sem,
    ):
        user = self._make_teacher_user(42)
        ct_class = self._make_ct_class(class_id=10, dept_id=1, course_id=5)
        other_ta = SimpleNamespace(
            id=102,
            academic_class=ct_class,
            academic_class_id=10,
            semester_number=2,
            subject=SimpleNamespace(id=2, name='Business Stats', code='MGT201'),
            teacher=SimpleNamespace(
                id=8,
                user_id=99,
                user=SimpleNamespace(get_full_name=lambda: 'Other Faculty', username='other_f'),
            ),
            course_basket_item=None,
            is_active=True,
        )
        mock_ta_mgr.select_related.return_value.filter.return_value.first.return_value = other_ta
        mock_sess_mgr.filter.return_value.select_related.return_value = _DummyQuerySet([])

        view = AttendanceSessionViewSet.as_view({'get': 'subject_roster'})

        # 1. Class Teacher of the section can inspect read-only
        mock_is_ct.return_value = True
        req_ct = APIRequestFactory().get('/api/v1/attendance/sessions/subject-roster/?assignment_id=102')
        force_authenticate(req_ct, user=user)
        resp_ct = view(req_ct)
        self.assertEqual(resp_ct.status_code, 200)
        self.assertTrue(resp_ct.data['is_class_teacher_readonly'])
        self.assertFalse(resp_ct.data['can_edit'])

        # 2. Unrelated faculty (not owner, not sub, not CT for this class) gets 403
        mock_is_ct.return_value = False
        req_unrel = APIRequestFactory().get('/api/v1/attendance/sessions/subject-roster/?assignment_id=102')
        force_authenticate(req_unrel, user=user)
        resp_unrel = view(req_unrel)
        self.assertEqual(resp_unrel.status_code, 403)

    def test_bulk_serializer_rejects_assignment_reassignment_on_update(self):
        orig_assignment = SimpleNamespace(id=102)
        instance = SimpleNamespace(
            assignment=orig_assignment,
            assignment_id=102,
            timetable_slot=None,
            timetable_slot_id=None,
        )
        serializer = BulkAttendanceCreateSerializer(instance=instance)
        attrs = {
            'assignment': SimpleNamespace(id=101),
            'timetable_slot': None,
            'records': [{'enrollment_id': 1, 'status': 'PRESENT'}],
        }
        with self.assertRaises(PermissionDenied):
            serializer.validate(attrs)

    @patch('attendance.views.faculty_views.TimetableSlot.objects')
    @patch('attendance.views.faculty_views.FacultyLeaveSubstitution.objects')
    @patch('attendance.views.faculty_views.FacultyLeaveRequest.objects')
    @patch('attendance.views.faculty_views.get_admin_enabled_semesters_for_class', return_value=[4])
    @patch('students.views.class_teacher_views.get_batch_enabled_semesters', return_value=[3, 4])
    @patch('attendance.views.faculty_views._class_teacher_assignment_scope_q', return_value=Q(id__in=[201, 202, 203, 204, 205]))
    @patch('attendance.views.faculty_views._get_class_teacher_batch_classes')
    @patch('attendance.views.faculty_views.TeacherAssignment.objects')
    def test_subject_options_scopes_to_active_semester_and_deduplicates_stale_rows(
        self,
        mock_ta_mgr,
        mock_batch_classes,
        _mock_scope_q,
        _mock_batch_sems,
        _mock_admin_sems,
        mock_lr_mgr,
        mock_sub_mgr,
        mock_tt_mgr,
    ):
        user = self._make_teacher_user(42)
        course = SimpleNamespace(id=5, pk=5, department_id=1, name='BBA', code='BBA123', is_active=True, department=SimpleNamespace(is_active=True, is_language_department=False))
        ay = SimpleNamespace(id=2, name='2025-2029', is_archived=False)
        ct_class = MagicMock(
            id=20,
            pk=20,
            course=course,
            course_id=5,
            academic_year=ay,
            academic_year_id=2,
            year_number=2,
            active_semester=4,
            active_semesters=[4],
            portal_sync_config=None,
            is_active=True,
            attendance_enabled=True,
        )
        ct_class.__str__ = lambda s: 'BBA123 S4 2nd Year (2025-2029)'
        mock_batch_classes.return_value = (ct_class, [ct_class])
        mock_lr_mgr.filter.return_value.exclude.return_value.order_by.return_value = _DummyQuerySet([])
        mock_sub_mgr.filter.return_value.exclude.return_value.select_related.return_value.order_by.return_value = _DummyQuerySet([])
        mock_tt_mgr.filter.return_value.values_list.return_value = [202]

        basket_s4 = SimpleNamespace(id=80, semester_number=4, is_active=True)
        cbi_ops = SimpleNamespace(id=801, course_basket=basket_s4, paper_type='CORE', is_active=True)
        cbi_own = SimpleNamespace(id=802, course_basket=basket_s4, paper_type='CORE', is_active=True)
        cbi_inactive = SimpleNamespace(id=803, course_basket=basket_s4, paper_type='CORE', is_active=False)

        subj_own = SimpleNamespace(id=301, code='UK4DSCBMT001', name='Financial Accounting', semester_number=4, credits=4, subject_type='THEORY', is_active=True)
        subj_ops = SimpleNamespace(id=302, code='UK4DSCBMT003', name='Operation Management', semester_number=4, credits=4, subject_type='THEORY', is_active=True)
        subj_old_sem = SimpleNamespace(id=303, code='UK2DSCBMT009', name='Old Sem 2 Paper', semester_number=2, credits=4, subject_type='THEORY', is_active=True)

        # Anandhu's own Sem 4 subject
        own_ta = SimpleNamespace(
            id=201, academic_class=ct_class, academic_class_id=20, subject=subj_own, subject_id=301,
            teacher=SimpleNamespace(id=7, user_id=42, user=SimpleNamespace(get_full_name=lambda: 'Anandhu', username='anandhu')),
            teacher_id=7, course_basket_item=cbi_own, course_basket_item_id=802,
            is_active=True, approval_status='APPROVED', target_department=None, target_department_id=None,
            target_course_id=None, is_sharing=False, is_primary=True, updated_at=None,
        )
        # Active Operation Management row (scheduled on timetable)
        ops_active = SimpleNamespace(
            id=202, academic_class=ct_class, academic_class_id=20, subject=subj_ops, subject_id=302,
            teacher=SimpleNamespace(id=8, user_id=99, user=SimpleNamespace(get_full_name=lambda: 'Teacher A', username='ta')),
            teacher_id=8, course_basket_item=cbi_ops, course_basket_item_id=801,
            is_active=True, approval_status='APPROVED', target_department=None, target_department_id=None,
            target_course_id=None, is_sharing=False, is_primary=True, updated_at=None,
        )
        # Stale duplicate Operation Management row for another faculty (not scheduled, non-co-taught)
        ops_stale = SimpleNamespace(
            id=203, academic_class=ct_class, academic_class_id=20, subject=subj_ops, subject_id=302,
            teacher=SimpleNamespace(id=9, user_id=100, user=SimpleNamespace(get_full_name=lambda: 'Stale Faculty', username='stale')),
            teacher_id=9, course_basket_item=cbi_ops, course_basket_item_id=801,
            is_active=True, approval_status='APPROVED', target_department=None, target_department_id=None,
            target_course_id=None, is_sharing=False, is_primary=True, updated_at=None,
        )
        # Old Semester 2 subject (should be excluded for active Sem 4)
        sem2_ta = SimpleNamespace(
            id=204, academic_class=ct_class, academic_class_id=20, subject=subj_old_sem, subject_id=303,
            teacher=SimpleNamespace(id=8, user_id=99, user=SimpleNamespace(get_full_name=lambda: 'Teacher A', username='ta')),
            teacher_id=8, course_basket_item=None, course_basket_item_id=None,
            is_active=True, approval_status='APPROVED', target_department=None, target_department_id=None,
            target_course_id=None, is_sharing=False, is_primary=True, updated_at=None,
        )
        # Inactive CourseBasketItem subject (should be excluded)
        inactive_cbi_ta = SimpleNamespace(
            id=205, academic_class=ct_class, academic_class_id=20, subject=subj_ops, subject_id=304,
            teacher=SimpleNamespace(id=10, user_id=101, user=SimpleNamespace(get_full_name=lambda: 'Archived', username='arch')),
            teacher_id=10, course_basket_item=cbi_inactive, course_basket_item_id=803,
            is_active=True, approval_status='APPROVED', target_department=None, target_department_id=None,
            target_course_id=None, is_sharing=False, is_primary=True, updated_at=None,
        )

        base_qs = _DummyQuerySet([own_ta, ops_active, ops_stale, sem2_ta, inactive_cbi_ta])
        mock_ta_mgr.filter.return_value.filter.return_value.select_related.return_value = base_qs

        view = AttendanceSessionViewSet.as_view({'get': 'subject_options'})
        request = APIRequestFactory().get('/api/v1/attendance/sessions/subject-options/?scope=class_teacher')
        force_authenticate(request, user=user)

        response = view(request)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['active_semester'], 4)
        self.assertEqual(response.data['selected_semester'], 4)

        subjects = response.data['subjects']
        # Only 2 subjects: Anandhu's own + single deduplicated Operation Management (Sem 2 & inactive CBI excluded)
        self.assertEqual(len(subjects), 2)
        by_id = {item['assignment_id']: item for item in subjects}
        self.assertIn(201, by_id)
        self.assertIn(202, by_id)
        self.assertNotIn(203, by_id)
        self.assertNotIn(204, by_id)
        self.assertNotIn(205, by_id)
        self.assertTrue(by_id[201]['is_own_assignment'])
        self.assertTrue(by_id[201]['can_take_attendance'])
        self.assertFalse(by_id[202]['is_own_assignment'])
        self.assertFalse(by_id[202]['can_take_attendance'])
        self.assertFalse(by_id[202]['is_co_taught'])

    @patch('attendance.views.faculty_views.TimetableSlot.objects')
    @patch('attendance.views.faculty_views.FacultyLeaveSubstitution.objects')
    @patch('attendance.views.faculty_views.FacultyLeaveRequest.objects')
    @patch('attendance.views.faculty_views.get_admin_enabled_semesters_for_class', return_value=[4])
    @patch('students.views.class_teacher_views.get_batch_enabled_semesters', return_value=[4])
    @patch('attendance.views.faculty_views._class_teacher_assignment_scope_q', return_value=Q(id__in=[301, 302]))
    @patch('attendance.views.faculty_views._get_class_teacher_batch_classes')
    @patch('attendance.views.faculty_views.TeacherAssignment.objects')
    def test_subject_options_groups_genuinely_cotaught_subject_cleanly(
        self,
        mock_ta_mgr,
        mock_batch_classes,
        _mock_scope_q,
        _mock_batch_sems,
        _mock_admin_sems,
        mock_lr_mgr,
        mock_sub_mgr,
        mock_tt_mgr,
    ):
        user = self._make_teacher_user(42)
        course = SimpleNamespace(id=5, pk=5, department_id=1, name='BBA', code='BBA123', is_active=True, department=SimpleNamespace(is_active=True, is_language_department=False))
        ay = SimpleNamespace(id=2, name='2025-2029', is_archived=False)
        ct_class = MagicMock(
            id=20, pk=20, course=course, course_id=5, academic_year=ay, academic_year_id=2,
            year_number=2, active_semester=4, active_semesters=[4], portal_sync_config=None,
            is_active=True, attendance_enabled=True,
        )
        ct_class.__str__ = lambda s: 'BBA123 S4 2nd Year (2025-2029)'
        mock_batch_classes.return_value = (ct_class, [ct_class])
        mock_lr_mgr.filter.return_value.exclude.return_value.order_by.return_value = _DummyQuerySet([])
        mock_sub_mgr.filter.return_value.exclude.return_value.select_related.return_value.order_by.return_value = _DummyQuerySet([])
        mock_tt_mgr.filter.return_value.values_list.return_value = [301, 302]

        basket_s4 = SimpleNamespace(id=80, semester_number=4, is_active=True)
        cbi_ops = SimpleNamespace(id=801, course_basket=basket_s4, paper_type='CORE', is_active=True)
        subj_ops = SimpleNamespace(id=302, code='UK4DSCBMT003', name='Operation Management', semester_number=4, credits=4, subject_type='THEORY', is_active=True)

        co_ta_own = SimpleNamespace(
            id=301, academic_class=ct_class, academic_class_id=20, subject=subj_ops, subject_id=302,
            teacher=SimpleNamespace(id=7, user_id=42, user=SimpleNamespace(get_full_name=lambda: 'Anandhu', username='anandhu')),
            teacher_id=7, course_basket_item=cbi_ops, course_basket_item_id=801,
            is_active=True, approval_status='APPROVED', target_department=None, target_department_id=None,
            target_course_id=None, is_sharing=False, is_primary=True, updated_at=None,
        )
        co_ta_other = SimpleNamespace(
            id=302, academic_class=ct_class, academic_class_id=20, subject=subj_ops, subject_id=302,
            teacher=SimpleNamespace(id=8, user_id=99, user=SimpleNamespace(get_full_name=lambda: 'Co Faculty', username='cofac')),
            teacher_id=8, course_basket_item=cbi_ops, course_basket_item_id=801,
            is_active=True, approval_status='APPROVED', target_department=None, target_department_id=None,
            target_course_id=None, is_sharing=False, is_primary=False, updated_at=None,
        )
        base_qs = _DummyQuerySet([co_ta_other, co_ta_own])
        mock_ta_mgr.filter.return_value.filter.return_value.select_related.return_value = base_qs

        view = AttendanceSessionViewSet.as_view({'get': 'subject_options'})
        request = APIRequestFactory().get('/api/v1/attendance/sessions/subject-options/?scope=class_teacher')
        force_authenticate(request, user=user)

        response = view(request)
        self.assertEqual(response.status_code, 200)
        subjects = response.data['subjects']
        self.assertEqual(len(subjects), 2)
        # Own co-taught row appears first and editable; co-teacher row stays View Only
        self.assertEqual(subjects[0]['assignment_id'], 301)
        self.assertTrue(subjects[0]['is_own_assignment'])
        self.assertTrue(subjects[0]['can_take_attendance'])
        self.assertTrue(subjects[0]['is_co_taught'])
        self.assertEqual(subjects[0]['co_teacher_role'], 'Primary Faculty')
        self.assertEqual(subjects[0]['co_teacher_count'], 2)

        self.assertEqual(subjects[1]['assignment_id'], 302)
        self.assertFalse(subjects[1]['is_own_assignment'])
        self.assertFalse(subjects[1]['can_take_attendance'])
        self.assertTrue(subjects[1]['is_co_taught'])
        self.assertEqual(subjects[1]['co_teacher_role'], 'Co-Teacher')
