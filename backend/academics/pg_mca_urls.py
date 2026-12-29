from django.urls import path
from .pg_mca_views import (
    McaSchemeAllocationsView,
    McaSchemeListCreateView,
    McaCourseRegistrationOptionsView,
    McaCourseRegistrationSubmitView,
)
from .pg_mca_marks_views import (
    McaSubjectMarksView,
    McaSemesterResultView,
    McaProgressStudentsView,
    McaProgressReportView,
    McaSubjectRosterView,
    McaAssessmentView,
)
from .pg_timetable_views import PgMcaTimetableView

urlpatterns = [
    path('schemes/', McaSchemeListCreateView.as_view(), name='pg-mca-schemes'),
    path('allocations/', McaSchemeAllocationsView.as_view(), name='pg-mca-allocations'),
    path('registration-options/', McaCourseRegistrationOptionsView.as_view(), name='pg-mca-registration-options'),
    path('register/', McaCourseRegistrationSubmitView.as_view(), name='pg-mca-register'),
    path('roster/', McaSubjectRosterView.as_view(), name='pg-mca-roster'),
    path('assessments/', McaAssessmentView.as_view(), name='pg-mca-assessments'),
    path('marks/', McaSubjectMarksView.as_view(), name='pg-mca-marks'),
    path('results/<str:student_id>/<int:semester>/', McaSemesterResultView.as_view(), name='pg-mca-student-semester-result'),
    path('results/', McaSemesterResultView.as_view(), name='pg-mca-results'),
    path('progress-students/', McaProgressStudentsView.as_view(), name='pg-mca-progress-students'),
    path('progress-report/<str:student_id>/', McaProgressReportView.as_view(), name='pg-mca-student-progress-report'),
    path('progress-report/', McaProgressReportView.as_view(), name='pg-mca-progress-report'),
    path('timetable/', PgMcaTimetableView.as_view(), name='pg-mca-timetable'),
]
