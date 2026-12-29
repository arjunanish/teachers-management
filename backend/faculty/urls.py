from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views.faculty_views import (
    TeacherProfileViewSet,
    TeacherAssignmentViewSet,
    TeacherDashboardSummaryView,
)
from .views import (
    TeacherPendingApprovalsView,
    PendingTeacherApprovalViewSet,
    HODFacultyManagementViewSet,
    HODDashboardSummaryView,
    HODDepartmentCodeUpdateView,
    TeacherFineViewSet,
    SubjectNoteViewSet,
    FacultyProfileListView,
    ClassTeacherAssignmentView,
    TeacherClassJoinCodeView,
    TeacherStudentOfficialDetailsView,
    TeacherStudentHistoricalMarksView,
    TeacherStudentDeleteView,
    FacultyLeaveBalanceView,
    FacultyLeaveAffectedPeriodsView,
    FacultyLeaveCrossDeptTeachersView,
    FacultyLeaveRequestsView,
    FacultyLeaveDetailView,
    FacultyLeaveHodActionView,
    FacultyLeavePrincipalActionView,
    FacultyLeaveHodListView,
    FacultyLeaveHodSummaryView,
    FacultyLeaveQuotaPolicyView,
    FacultyLeavePrincipalListView,
    FacultyLeaveSubstitutionsUpdateView,
    FacultySubstitutionListView,
)

router = DefaultRouter()
router.register(r'teachers', TeacherProfileViewSet, basename='teachers')
router.register(r'assignments', TeacherAssignmentViewSet, basename='assignments')
router.register(r'pending', PendingTeacherApprovalViewSet, basename='pending-teachers')
router.register(r'hod/teachers', HODFacultyManagementViewSet, basename='hod-teachers')
router.register(r'fines', TeacherFineViewSet, basename='teacher-fines')
router.register(r'notes', SubjectNoteViewSet, basename='teacher-notes')
router.register(r'subject-notes', SubjectNoteViewSet, basename='subject-notes')

urlpatterns = [
    path('profiles/', FacultyProfileListView.as_view(), name='faculty-profiles'),
    path('class-teacher-assignments/', ClassTeacherAssignmentView.as_view(), name='class-teacher-assignments'),

    path('dashboard-summary/', HODDashboardSummaryView.as_view(), name='hod-dashboard-summary'),
    path('teacher-dashboard/', TeacherDashboardSummaryView.as_view(), name='teacher-dashboard-summary'),

    # Cross-department faculty approval endpoints (placed BEFORE generic <str:pk>)
    path(
        'approvals/cross-department/',
        PendingTeacherApprovalViewSet.as_view({'get': 'list_cross_department_requests'}),
        name='cross-department-requests'
    ),
    path(
        'approvals/<str:pk>/action-cross-department/',
        PendingTeacherApprovalViewSet.as_view({'post': 'action_cross_department'}),
        name='action-cross-department-request'
    ),

    # Standard class-teacher approvals
    path('approvals/', TeacherPendingApprovalsView.as_view(), name='teacher-approvals'),
    path('approvals/<str:pk>/action/', TeacherPendingApprovalsView.as_view(), name='teacher-approval-action'),

    # Class join code management
    path('class/join-code/', TeacherClassJoinCodeView.as_view(), name='teacher-class-join-code'),
    path('class/regenerate-join-code/', TeacherClassJoinCodeView.as_view(), name='teacher-class-regenerate-join-code'),

    # Official student management & historical semester marks
    path('students/<str:student_id>/official-details/', TeacherStudentOfficialDetailsView.as_view(), name='teacher-student-official-details'),
    path('students/<str:student_id>/historical-marks/', TeacherStudentHistoricalMarksView.as_view(), name='teacher-student-historical-marks'),
    path('students/<str:student_id>/delete/', TeacherStudentDeleteView.as_view(), name='teacher-student-delete'),

    path('department-code/', HODDepartmentCodeUpdateView.as_view(), name='hod-department-code'),

    # Faculty leave management & substitution arrangement
    path('leaves/my-balance/', FacultyLeaveBalanceView.as_view(), name='faculty-leave-my-balance'),
    path('leaves/affected-periods/', FacultyLeaveAffectedPeriodsView.as_view(), name='faculty-leave-affected-periods'),
    path('leaves/cross-department-teachers/', FacultyLeaveCrossDeptTeachersView.as_view(), name='faculty-leave-cross-dept-teachers'),
    path('leaves/my-requests/', FacultyLeaveRequestsView.as_view(), name='faculty-leave-my-requests'),
    path('leaves/hod-requests/', FacultyLeaveHodListView.as_view(), name='faculty-leave-hod-requests'),
    path('leaves/hod-summary/', FacultyLeaveHodSummaryView.as_view(), name='faculty-leave-hod-summary'),
    path('leaves/quotas/', FacultyLeaveQuotaPolicyView.as_view(), name='faculty-leave-quotas'),
    path('leaves/principal-requests/', FacultyLeavePrincipalListView.as_view(), name='faculty-leave-principal-requests'),
    path('leaves/', FacultyLeaveRequestsView.as_view(), name='faculty-leave-requests'),
    path('leaves/<int:pk>/', FacultyLeaveDetailView.as_view(), name='faculty-leave-detail'),
    path('leaves/<int:pk>/hod-approve/', FacultyLeaveHodActionView.as_view(), name='faculty-leave-hod-approve'),
    path('leaves/<int:pk>/principal-approve/', FacultyLeavePrincipalActionView.as_view(), name='faculty-leave-principal-approve'),
    path('leaves/<int:pk>/substitutions/', FacultyLeaveSubstitutionsUpdateView.as_view(), name='faculty-leave-substitutions'),
    path('substitutions/', FacultySubstitutionListView.as_view(), name='faculty-substitutions'),

    path('', include(router.urls)),
]