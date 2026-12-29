from django.urls import path
from .pg_mba_marks_views import (
    MbaMarksSheetView,
    MbaProgressStudentsView,
    MbaS4ProjectClearanceView,
    MbaSubjectMarksView,
    MbaTeacherClassesView,
)
from .pg_mba_views import (
    MbaSchemeAllocationsView,
    MbaSchemeListCreateView,
    MbaSchemeTracksUpdateView,
    MbaSelectionOptionsView,
    MbaSelectionSubmitView,
    MbaTrackRosterView,
)
from .pg_timetable_views import PgMbaTimetableView

urlpatterns = [
    path('schemes/', MbaSchemeListCreateView.as_view(), name='pg-mba-schemes'),
    path('schemes/<int:scheme_id>/tracks/', MbaSchemeTracksUpdateView.as_view(), name='pg-mba-scheme-tracks'),
    path('allocations/', MbaSchemeAllocationsView.as_view(), name='pg-mba-allocations'),
    path('selection-options/', MbaSelectionOptionsView.as_view(), name='pg-mba-selection-options'),
    path('selection/', MbaSelectionSubmitView.as_view(), name='pg-mba-selection-submit'),
    path('track-roster/', MbaTrackRosterView.as_view(), name='pg-mba-track-roster'),
    path('marks/', MbaSubjectMarksView.as_view(), name='pg-mba-marks'),
    path('s4-project-clearance/', MbaS4ProjectClearanceView.as_view(), name='pg-mba-s4-project-clearance'),
    path('marks-sheet/', MbaMarksSheetView.as_view(), name='pg-mba-marks-sheet'),
    path('progress-students/', MbaProgressStudentsView.as_view(), name='pg-mba-progress-students'),
    path('teacher-classes/', MbaTeacherClassesView.as_view(), name='pg-mba-teacher-classes'),
    path('timetable/', PgMbaTimetableView.as_view(), name='pg-mba-timetable'),
]
