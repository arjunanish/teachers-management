from datetime import date as dt_date
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from django.core.exceptions import ValidationError as DjangoValidationError
from django.test import SimpleTestCase
from rest_framework.test import APIRequestFactory, force_authenticate

from grading.models import Assessment, StudentMark
from grading.views import SubjectAssignmentViewSet, TermResultsViewSet


class StudentMarkCrossSectionTests(SimpleTestCase):
    """Tests cross-department roster validation and HTTP 400 conversion for Subject Teacher assignments."""

    def _build_mark(self, same_class=False):
        ac_bba = MagicMock(id=1, academic_year_id=1)
        ac_bba.__str__ = lambda s: 'BBA123 S2 1st Year (2026-2030)'
        ac_bca = MagicMock(id=2, academic_year_id=1)
        ac_bca.__str__ = lambda s: 'BCA1122 S2 1st Year (2026-2030)'

        basket_item = SimpleNamespace(paper_type='MINOR 1', is_common_subject=False)
        subject = SimpleNamespace(id=10, code='UK2DSCMGT101', semester_number=2)
        assignment = SimpleNamespace(
            academic_class=ac_bba,
            academic_class_id=1,
            course_basket_item=basket_item,
            course_basket_item_id=100,
            is_sharing=False,
            target_department_id=None,
            subject=subject,
            subject_id=10,
        )
        assessment = SimpleNamespace(assignment=assignment, max_marks=Decimal('10.00'))
        enrollment = SimpleNamespace(
            id=55,
            academic_class=ac_bba if same_class else ac_bca,
            academic_class_id=1 if same_class else 2,
        )
        mark = StudentMark(is_absent=False, marks_obtained=Decimal('8.00'))
        mark._state.fields_cache['assessment'] = assessment
        mark._state.fields_cache['enrollment'] = enrollment
        mark.__dict__['assessment_id'] = 7
        mark.__dict__['enrollment_id'] = 55
        return mark

    @patch('common.utils.get_assignment_target_students_queryset')
    def test_cross_department_registered_enrollment_passes_clean(self, mock_target_qs):
        mock_target_qs.return_value.filter.return_value.exists.return_value = True
        mark = self._build_mark(same_class=False)
        mark.clean()
        mock_target_qs.return_value.filter.assert_called_once_with(pk=55)

    @patch('common.utils.get_assignment_target_students_queryset')
    def test_cross_department_unregistered_enrollment_raises_validation_error(self, mock_target_qs):
        mock_target_qs.return_value.filter.return_value.exists.return_value = False
        mark = self._build_mark(same_class=False)
        with self.assertRaises(DjangoValidationError) as ctx:
            mark.clean()
        self.assertIn('enrollment', ctx.exception.message_dict)

    @patch('grading.views.transaction.atomic')
    @patch('grading.views.StudentMark.objects.update_or_create')
    @patch('grading.views.Assessment.objects')
    @patch('grading.views._eligible_enrollment_ids', return_value={55})
    @patch('grading.views._resolve_authorized_assignment')
    def test_subject_assignment_create_converts_django_validation_error_to_400(
        self,
        mock_resolve_ta,
        _mock_eligible,
        mock_assessment_mgr,
        mock_update_or_create,
        _mock_atomic,
    ):
        mock_resolve_ta.return_value = MagicMock(id=1)
        mock_assessment_mgr.filter.return_value.order_by.return_value.first.return_value = MagicMock(id=7)
        mock_update_or_create.side_effect = DjangoValidationError({
            'enrollment': ["Student section 'BCA1122 S2 1st Year (2026-2030)' does not match assessment section 'BBA123 S2 1st Year (2026-2030)'."]
        })

        view = SubjectAssignmentViewSet.as_view({'post': 'create'})
        request = APIRequestFactory().post(
            '/api/v1/academics/assignments/',
            {
                'assignment_id': 1,
                'max_marks': '10',
                'records': [{'enrollment_id': 55, 'marks_obtained': '8'}],
            },
            format='json',
        )
        user = MagicMock(is_authenticated=True, role='TEACHER', id=9)
        force_authenticate(request, user=user)

        response = view(request)
        self.assertEqual(response.status_code, 400)
        self.assertIn('enrollment', response.data)


class TermResultsSaveAndReloadTests(SimpleTestCase):
    """Tests cross-department Model Exam bulk_save -> list read-back consistency."""

    @patch('grading.views.FYUGPMarkRecord.objects')
    @patch('grading.views._get_effective_config_dict')
    @patch('grading.views.StudentMark.objects')
    @patch('grading.views.Assessment.objects')
    @patch('grading.views.transaction.atomic')
    @patch('grading.views._eligible_enrollment_ids', return_value={201, 202})
    @patch('grading.views._resolve_marks_context')
    @patch('grading.views._resolve_authorized_assignment')
    def test_term_results_save_then_list_returns_cross_dept_records(
        self,
        mock_resolve_ta,
        mock_marks_ctx,
        _mock_eligible,
        _mock_atomic,
        mock_assessment_mgr,
        mock_mark_mgr,
        mock_cfg,
        mock_fyugp,
    ):
        mock_fyugp.filter.return_value.select_related.return_value = []
        subject = SimpleNamespace(code='UK2DSCMGT102', name='Human Resource', subject_type='THEORY')
        ta = MagicMock(id=44, subject=subject)
        mock_resolve_ta.return_value = ta
        mock_marks_ctx.return_value = (ta, True, False, 'Teacher')
        mock_cfg.return_value = {
            "total_credits": 4,
            "theory_credits": 4,
            "practical_credits": 0,
            "ese_theory_max": 56.0,
            "ese_practical_program_max": 0.0,
            "ese_practical_output_max": 0.0,
            "ese_practical_viva_max": 0.0,
            "ese_practical_record_max": 0.0,
        }

        stored_marks = []
        created_assessment = Assessment(
            id=88,
            title='term_exam_1 - Written test',
            max_marks=Decimal('20.00'),
            pass_marks=Decimal('8.00'),
            assessment_date=dt_date(2026, 12, 18),
            status='SUBMITTED',
        )

        # Simulate bulk_save creating Assessment + bulk StudentMark rows, then GET reading them back
        mock_assessment_mgr.filter.return_value.order_by.return_value.first.side_effect = [
            None,
            created_assessment,
        ]
        mock_assessment_mgr.filter.return_value.filter.return_value.order_by.return_value.first.return_value = created_assessment
        mock_assessment_mgr.create.return_value = created_assessment
        mock_mark_mgr.select_for_update.return_value.filter.return_value = []

        def fake_bulk_create(objs):
            stored_marks.extend(objs)
            return objs

        mock_mark_mgr.bulk_create.side_effect = fake_bulk_create
        mock_mark_mgr.filter.side_effect = lambda **kwargs: stored_marks

        factory = APIRequestFactory()
        user = MagicMock(is_authenticated=True, role='TEACHER', id=9)

        save_view = TermResultsViewSet.as_view({'post': 'bulk_save'})
        save_req = factory.post(
            '/api/v1/marks/term-results/bulk-save/',
            {
                'assignment_id': 44,
                'term_code': 'term_exam_1',
                'criteria': 'Written test',
                'max_marks': 20,
                'exam_date': '2026-12-18',
                'status': 'SUBMITTED',
                'records': [
                    {'enrollment_id': 201, 'exam_status': 'PRESENT', 'marks_obtained': 17, 'grade': 'A'},
                    {'enrollment_id': 202, 'exam_status': 'PRESENT', 'marks_obtained': None, 'grade': '-'},
                ],
            },
            format='json',
        )
        force_authenticate(save_req, user=user)
        save_resp = save_view(save_req)
        self.assertEqual(save_resp.status_code, 200)
        self.assertEqual(save_resp.data['saved_count'], 1)
        self.assertEqual(len(stored_marks), 1)
        self.assertEqual(stored_marks[0].enrollment_id, 201)
        self.assertEqual(stored_marks[0].marks_obtained, Decimal('17'))

        list_view = TermResultsViewSet.as_view({'get': 'list'})
        list_req = factory.get('/api/v1/marks/term-results/', {'assignment_id': 44})
        force_authenticate(list_req, user=user)
        list_resp = list_view(list_req)
        self.assertEqual(list_resp.status_code, 200)
        self.assertEqual(list_resp.data['results'], [])
        self.assertEqual(len(list_resp.data['records']), 1)
        self.assertEqual(list_resp.data['records'][0]['enrollment_id'], 201)
        self.assertEqual(list_resp.data['records'][0]['marks_obtained'], 17.0)
        self.assertEqual(list_resp.data['max_marks'], 20.0)
        self.assertEqual(list_resp.data['term_code'], 'term_exam_1')
