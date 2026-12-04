from django.urls import path, include
from config.routers import NoSuffixRouter
from .views import (
    DepartmentViewSet,
    CourseViewSet,
    AcademicYearViewSet,
    SemesterViewSet,
    SubjectAllocationViewSet,
    SubjectViewSet,
    AcademicClassViewSet,
    CourseBasketViewSet,
    CourseBasketItemViewSet,
    DepartmentPapersView,
    AdminBatchSemesterControlViewSet,
)
from grading.views import SubjectAssignmentViewSet
from faculty.views.notes_views import SubjectNoteViewSet

router = NoSuffixRouter()
router.register(r'departments', DepartmentViewSet, basename='department')
router.register(r'courses', CourseViewSet, basename='course')
router.register(r'academic-years', AcademicYearViewSet, basename='academic-year')
router.register(r'semesters', SemesterViewSet, basename='semester')
router.register(r'subjects', SubjectViewSet, basename='subject')
router.register(r'classes', AcademicClassViewSet, basename='academic-class')
router.register(r'course-baskets', CourseBasketViewSet, basename='course-basket')
router.register(r'course-basket-items', CourseBasketItemViewSet, basename='course-basket-item')
router.register(r'subject-allocations', SubjectAllocationViewSet, basename='subject-allocation')
router.register(r'admin-batches', AdminBatchSemesterControlViewSet, basename='admin-batches')
router.register(r'assignments', SubjectAssignmentViewSet, basename='subject-assignment')
router.register(r'course-notes', SubjectNoteViewSet, basename='course-notes')

urlpatterns = [
    path('department-papers/', DepartmentPapersView.as_view(), name='department-papers'),
    path('', include(router.urls)),
]
