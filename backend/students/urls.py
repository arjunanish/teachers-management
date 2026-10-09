from django.urls import path, include
from config.routers import NoSuffixRouter
from .views import (
    StudentMasterViewSet,
    StudentAcademicEnrollmentViewSet,
    StudentSubjectEnrollmentViewSet,
    HODStudentDetailModularView,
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
    path('', include(router.urls)),
]