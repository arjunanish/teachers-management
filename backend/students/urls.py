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
    HODInterDepartmentalStudentsView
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
    path(
        'inter-departmental/',
        HODInterDepartmentalStudentsView.as_view(),
        name='hod-inter-departmental-students'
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
    path('disciplinary/', StudentDisciplinaryView.as_view(), name='student-disciplinary'),
    path('', include(router.urls)),
]