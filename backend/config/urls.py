"""
URL configuration for config project.
"""
from django.contrib import admin
from django.urls import path, include
from config.routers import NoSuffixRouter
from rest_framework.routers import DefaultRouter
from accounts.views import (
    PrincipalHODApprovalViewSet,
    HODTeacherApprovalViewSet,
    TeacherStudentApprovalViewSet,
    PrincipalPortalViewSet
)

principal_router = NoSuffixRouter()
principal_router.register(r'approvals/hods', PrincipalHODApprovalViewSet, basename='principal-hod-approvals')
router = DefaultRouter()
router.register(r'principal', PrincipalPortalViewSet, basename='principal-portal')

hod_router = NoSuffixRouter()
hod_router.register(r'approvals/teachers', HODTeacherApprovalViewSet, basename='hod-teacher-approvals')

teacher_router = NoSuffixRouter()
teacher_router.register(r'approvals/students', TeacherStudentApprovalViewSet, basename='teacher-student-approvals')

urlpatterns = [
    path('admin/', admin.site.urls),
    path('api/v1/auth/', include('accounts.urls')),
    path('api/v1/academics/', include('academics.urls')),
    path('api/v1/faculty/', include('faculty.urls')),
    path('api/v1/attendance/', include('attendance.urls')),
    path('api/v1/parent/', include('students.parent_urls')),
    path('api/v1/students/', include('students.urls')),
    path('api/v1/grading/', include('grading.urls')),
    path('api/v1/marks/', include('grading.marks_urls')),
    path('api/v1/analytics/', include('analytics.urls')),
    path('api/v1/notifications/', include('notifications.urls')),
    path('api/v1/principal-portal/', include(principal_router.urls)),
    path('api/v1/hod-portal/', include(hod_router.urls)),
    path('api/v1/teacher-portal/', include(teacher_router.urls)),
    path('api/v1/timetable/', include('timetable.urls')),
    path('api/pg/mba/', include('academics.pg_mba_urls')),
    path('api/pg/mca/', include('academics.pg_mca_urls')),
    path('api/v1/', include(router.urls)),
]