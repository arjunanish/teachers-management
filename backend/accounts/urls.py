from django.urls import path, include
from rest_framework_simplejwt.views import TokenRefreshView
from config.routers import NoSuffixRouter
from .views import (
    ChangePasswordView,
    CustomTokenObtainPairView,
    LogoutView,
    PrincipalRegistrationView,
    PrincipalApprovalViewSet,
    HODRegistrationView,
    TeacherRegistrationView,
    StudentRegistrationView
)

router = NoSuffixRouter()
router.register(r'admin/approvals/principals', PrincipalApprovalViewSet, basename='admin-principal-approvals')

urlpatterns = [
    path('change-password/', ChangePasswordView.as_view(), name='change-password'),
    path('login/', CustomTokenObtainPairView.as_view(), name='token_obtain_pair'),
    path('logout/', LogoutView.as_view(), name='auth_logout'),
    path('refresh/', TokenRefreshView.as_view(), name='token_refresh'),
    path('register/principal/', PrincipalRegistrationView.as_view(), name='register-principal'),
    path('register/hod/', HODRegistrationView.as_view(), name='register-hod'),
    path('register/teacher/', TeacherRegistrationView.as_view(), name='register-teacher'),
    path('register/student/', StudentRegistrationView.as_view(), name='register-student'),
    path('', include(router.urls)),
]