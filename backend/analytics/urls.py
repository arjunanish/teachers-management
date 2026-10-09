from django.urls import path
from .views import (
    StudentAttendanceAnalyticsView,
    StudentGradeCardView,
    ClassAttendanceSummaryView
)

urlpatterns = [
    path('attendance/student/<int:enrollment_id>/', StudentAttendanceAnalyticsView.as_view(), name='student-attendance-analytics'),
    path('grades/student/<int:enrollment_id>/', StudentGradeCardView.as_view(), name='student-grade-card'),
    path('attendance/class/<int:class_id>/', ClassAttendanceSummaryView.as_view(), name='class-attendance-summary'),
]