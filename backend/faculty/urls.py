# backend/faculty/urls.py
from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import (
    HODDashboardSummaryView,
    HODFacultyManagementViewSet,
    PendingTeacherApprovalViewSet,
    TeacherProfileViewSet,
    TeacherAssignmentViewSet
)

router = DefaultRouter()
router.register(r'teachers', TeacherProfileViewSet, basename='teacher-profiles')
router.register(r'profiles', TeacherProfileViewSet, basename='faculty-profiles') # <-- Add alias for frontend compatibility
router.register(r'assignments', TeacherAssignmentViewSet, basename='teacher-assignments')
router.register(r'hod/teachers', HODFacultyManagementViewSet, basename='hod-teachers')
router.register(r'pending', PendingTeacherApprovalViewSet, basename='faculty-pending') #

urlpatterns = [
    path('dashboard-summary/', HODDashboardSummaryView.as_view(), name='hod-dashboard-summary'),
    path('', include(router.urls)),
]