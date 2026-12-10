from django.urls import path, include
from rest_framework_simplejwt.views import TokenRefreshView
from config.routers import NoSuffixRouter
from .views import (
    ChangePasswordView,
    CustomTokenObtainPairView,
    LogoutView,
    PrincipalRegistrationView,
    PrincipalApprovalViewSet,
    AdminPrincipalManagementViewSet,
    HODRegistrationView,
    TeacherRegistrationView,
    StudentRegistrationView,
    PasswordResetRequestOTPView,
    PasswordResetVerifyOTPView,
)

router = NoSuffixRouter()
router.register(r'admin/approvals/principals', PrincipalApprovalViewSet, basename='admin-principal-approvals')
router.register(r'admin/principals', AdminPrincipalManagementViewSet, basename='admin-principals')

urlpatterns = [
    path('change-password/', ChangePasswordView.as_view(), name='change-password'),
    path('password-reset/request-otp/', PasswordResetRequestOTPView.as_view(), name='password-reset-request-otp'),
    path('password-reset/verify-otp/', PasswordResetVerifyOTPView.as_view(), name='password-reset-verify-otp'),
    path('login/', CustomTokenObtainPairView.as_view(), name='token_obtain_pair'),
    path('logout/', LogoutView.as_view(), name='auth_logout'),
    path('refresh/', TokenRefreshView.as_view(), name='token_refresh'),
    path('register/principal/', PrincipalRegistrationView.as_view(), name='register-principal'),
    path('register/hod/', HODRegistrationView.as_view(), name='register-hod'),
    path('register/teacher/', TeacherRegistrationView.as_view(), name='register-teacher'),
    path('register/student/', StudentRegistrationView.as_view(), name='register-student'),
    path('', include(router.urls)),
]