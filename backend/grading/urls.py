from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import (
    AssessmentViewSet,
    StudentMarkViewSet,
    InternalMarksViewSet,
    TermResultsViewSet,
    SubjectAssignmentViewSet,
)

router = DefaultRouter()
router.include_format_suffixes = False
router.register(r'assessments', AssessmentViewSet, basename='assessment')
router.register(r'marks', StudentMarkViewSet, basename='marks')
router.register(r'internal', InternalMarksViewSet, basename='internal-marks')
router.register(r'term-results', TermResultsViewSet, basename='term-results')
router.register(r'assignments', SubjectAssignmentViewSet, basename='assignment-marks')

urlpatterns = [
    path('', include(router.urls)),
]