from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import (
    
    TeacherPendingApprovalsView,
    TeacherProfileViewSet,
    TeacherAssignmentViewSet,
    PendingTeacherApprovalViewSet,
    HODFacultyManagementViewSet,
    HODDashboardSummaryView,
    TeacherDashboardSummaryView,
    HODDepartmentCodeUpdateView,
    TeacherFineViewSet,
    TeacherNotesViewSet
)

router = DefaultRouter()
router.register(r'teachers', TeacherProfileViewSet, basename='teachers')
router.register(r'assignments', TeacherAssignmentViewSet, basename='assignments')
router.register(r'pending', PendingTeacherApprovalViewSet, basename='pending-teachers')
router.register(r'hod/teachers', HODFacultyManagementViewSet, basename='hod-teachers')
router.register(r'fines', TeacherFineViewSet, basename='teacher-fines')
router.register(r'notes', TeacherNotesViewSet, basename='teacher-notes')



urlpatterns = [
    path('dashboard-summary/', HODDashboardSummaryView.as_view(), name='hod-dashboard-summary'),
    path('teacher-dashboard/', TeacherDashboardSummaryView.as_view(), name='teacher-dashboard-summary'),
    path('approvals/', TeacherPendingApprovalsView.as_view(), name='teacher-approvals'),
path('approvals/<str:pk>/action/', TeacherPendingApprovalsView.as_view(), name='teacher-approval-action'),
path('department-code/', HODDepartmentCodeUpdateView.as_view(), name='hod-department-code'),
    path('', include(router.urls)),
]