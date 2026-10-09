from django.urls import path, include
from rest_framework.routers import DefaultRouter
from timetable.views import ClassroomViewSet, PeriodDefinitionViewSet, TimetableSlotViewSet

router = DefaultRouter()
router.register(r'classrooms', ClassroomViewSet, basename='classroom')
router.register(r'periods', PeriodDefinitionViewSet, basename='period')
router.register(r'slots', TimetableSlotViewSet, basename='timetable-slot')

urlpatterns = [
    path('', include(router.urls)),
]