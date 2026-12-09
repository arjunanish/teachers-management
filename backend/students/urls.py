from django.urls import path, include
from config.routers import NoSuffixRouter
from .views import (
    StudentMasterViewSet,
    StudentAcademicEnrollmentViewSet,
    StudentSubjectEnrollmentViewSet,
    HODStudentDetailModularView,
    ClassTeacherRosterView,
    ClassTeacherAddStudentView,
    StudentHistoricalDossierView,
    StudentSemesterResultView,
    StudentDisciplinaryView,
    HODInterDepartmentalStudentsView,
    StudentSelfDashboardView,
    StudentSelfAttendanceView,
    StudentSelfMarksView,
    StudentSelfProfileView,
    StudentSelfProfilePhotoView,
    StudentSelfProgressReportView,
    StudentSelfDisciplinaryView,
    StudentSelfCourseRegistrationView,
    StudentMarksResultSheetView,
    StudentInternalDetailsView,
    ExternalOutgoingStudentsView,
    StudentProgressReportView,
    StudentProgressReportCohortsView,
)

router = NoSuffixRouter()
router.register(r'profiles', StudentMasterViewSet, basename='student-profile')
router.register(r'enrollments', StudentAcademicEnrollmentViewSet, basename='student-enrollment')
router.register(
    r'course-registration',
    StudentSubjectEnrollmentViewSet,
    basename='student-course-registration'
)
router.register(
    r'subject-enrollments',
    StudentSubjectEnrollmentViewSet,
    basename='student-subject-enrollment'
)

urlpatterns = [
    # Core Student Self-Service Endpoints
    path('me/profile/', StudentSelfProfileView.as_view(), name='student-self-profile'),
    path('me/profile/photo/', StudentSelfProfilePhotoView.as_view(), name='student-self-profile-photo'),
    path('me/progress-report/', StudentSelfProgressReportView.as_view(), name='student-self-progress-report'),
    path('me/disciplinary/', StudentSelfDisciplinaryView.as_view(), name='student-self-disciplinary'),
    path('me/dashboard/', StudentSelfDashboardView.as_view(), name='student-self-dashboard'),
    path('me/attendance/', StudentSelfAttendanceView.as_view(), name='student-self-attendance'),
    path('me/marks/', StudentSelfMarksView.as_view(), name='student-self-marks'),
    path('me/course-registration/', StudentSelfCourseRegistrationView.as_view(), name='student-self-course-registration'),

    path(
        'inter-departmental/',
        HODInterDepartmentalStudentsView.as_view(),
        name='hod-inter-departmental-students'
    ),
    path(
        'external-outgoing/',
        ExternalOutgoingStudentsView.as_view(),
        name='external-outgoing-students'
    ),
    path(
        'hod/<str:student_id>/modules/',
        HODStudentDetailModularView.as_view(),
        name='hod-student-modules'
    ),
    path('class-roster/', ClassTeacherRosterView.as_view(), name='class-teacher-roster'),
    path('class-teacher/add-student/', ClassTeacherAddStudentView.as_view(), name='class-teacher-add-student'),
    path('<str:student_id>/dossier/', StudentHistoricalDossierView.as_view(), name='student-historical-dossier'),
    path('results/<str:student_id>/', StudentSemesterResultView.as_view(), name='student-semester-results'),
    path('marks/result-sheet/', StudentMarksResultSheetView.as_view(), name='student-marks-result-sheet'),
    path('marks/internal-details/', StudentInternalDetailsView.as_view(), name='student-marks-internal-details'),
    path('progress-report/cohorts/', StudentProgressReportCohortsView.as_view(), name='student-progress-report-cohorts'),
    path('progress-report/', StudentProgressReportView.as_view(), name='student-progress-report'),
    path('disciplinary/', StudentDisciplinaryView.as_view(), name='student-disciplinary'),
    path('disciplinary/<str:pk>/', StudentDisciplinaryView.as_view(), name='student-disciplinary-detail'),
    path('', include(router.urls)),
]