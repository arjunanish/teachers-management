from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import (
    AssessmentViewSet,
    StudentMarkViewSet,
)

router = DefaultRouter()
router.include_format_suffixes = False
router.register(r'assessments', AssessmentViewSet, basename='assessment')
router.register(r'marks', StudentMarkViewSet, basename='marks')

urlpatterns = [
    path('', include(router.urls)),
]