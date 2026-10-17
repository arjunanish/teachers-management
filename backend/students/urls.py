from django.urls import path, include
from config.routers import NoSuffixRouter
from .views import (
    StudentMasterViewSet,
    StudentAcademicEnrollmentViewSet,
    StudentSubjectEnrollmentViewSet,
    HODStudentDetailModularView,
    ClassTeacherRosterView,
    StudentHistoricalDossierView,
)

router = NoSuffixRouter()
router.register(r'profiles', StudentMasterViewSet, basename='student-profile')
router.register(r'enrollments', StudentAcademicEnrollmentViewSet, basename='student-enrollment')
router.register(
    r'course-registration',
    StudentSubjectEnrollmentViewSet,
    basename='student-course-registration'
)

urlpatterns = [
    path(
        'hod/<str:student_id>/modules/',
        HODStudentDetailModularView.as_view(),
        name='hod-student-modules'
    ),
    path('class-roster/', ClassTeacherRosterView.as_view(), name='class-teacher-roster'),
    path('<int:student_id>/dossier/', StudentHistoricalDossierView.as_view(), name='student-historical-dossier'),
    path('', include(router.urls)),
]