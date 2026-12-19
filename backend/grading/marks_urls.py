from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import InternalMarksViewSet, TermResultsViewSet

router = DefaultRouter()
router.include_format_suffixes = False
router.register(r'internal', InternalMarksViewSet, basename='internal-marks')
router.register(r'term-results', TermResultsViewSet, basename='term-results')

urlpatterns = [
    path('', include(router.urls)),
]
