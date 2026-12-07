from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import (
    AttendanceSessionViewSet,
    DigitalLogBookViewSet,
    TodayLateComersView,
    DailyAttendanceSessionView,
    DailyAttendanceMarkView,
    StudentAttendanceDetailAPIView,
    MovementRequestViewSet,
    LateRecordListView,
    ParentLateMovementView,
)

router = DefaultRouter()
router.register(r'sessions', AttendanceSessionViewSet, basename='attendance-session')
router.register(r'logbook', DigitalLogBookViewSet, basename='digital-logbook')
router.register(r'movement-requests', MovementRequestViewSet, basename='movement-request')

urlpatterns = [
    path('student/<int:enrollment_id>/', StudentAttendanceDetailAPIView.as_view(), name='student-attendance-detail'),
    path('today-late/', TodayLateComersView.as_view(), name='today-late'),
    path('late-records/', LateRecordListView.as_view(), name='late-records-list'),
    path('parent/late-movement/', ParentLateMovementView.as_view(), name='parent-late-movement'),
    path('daily-session/', DailyAttendanceSessionView.as_view(), name='daily-attendance-session'),
    path('daily-session/mark/', DailyAttendanceMarkView.as_view(), name='daily-attendance-mark'),
    path('', include(router.urls)),
]
