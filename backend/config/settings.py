"""
Django settings for config project - Production Hardened.
"""
import os
from pathlib import Path
from datetime import timedelta
import dj_database_url
from dotenv import load_dotenv
from corsheaders.defaults import default_headers

# Build paths inside the project like this: BASE_DIR / 'subdir'.
BASE_DIR = Path(__file__).resolve().parent.parent

# Load environment variables from backend/.env
load_dotenv(BASE_DIR / '.env')

# ==============================================================================
# CORE SECURITY SETTINGS
# ==============================================================================

# SECURITY WARNING: don't run with debug turned on in production!
DEBUG = os.getenv('DEBUG', 'False').strip().lower() in ('true', '1', 'yes')

# SECURITY WARNING: keep the secret key used in production secret!
SECRET_KEY = os.getenv('SECRET_KEY')
if not SECRET_KEY:
    if DEBUG:
        SECRET_KEY = 'django-insecure-local-dev-secret-key-change-in-production'
    else:
        raise ValueError("CRITICAL SECURITY RISK: SECRET_KEY environment variable is not set in .env")

base_allowed_hosts = [
    host.strip()
    for host in os.getenv('ALLOWED_HOSTS', '127.0.0.1,localhost' if DEBUG else '').split(',')
    if host.strip()
]
render_hostname = os.getenv('RENDER_EXTERNAL_HOSTNAME', '').strip()
if render_hostname:
    base_allowed_hosts.append(render_hostname)

if DEBUG:
    # Local dev & tunnel hosts are permitted ONLY when DEBUG=True or explicitly set in ALLOWED_HOSTS
    dev_hosts = [
        '.devtunnels.ms',
        '.trycloudflare.com',
        '.onrender.com',
        '127.0.0.1',
        'localhost',
    ]
    ALLOWED_HOSTS = list(dict.fromkeys(base_allowed_hosts + dev_hosts))
else:
    if os.getenv('RENDER', '').strip().lower() == 'true' or render_hostname:
        base_allowed_hosts.append('.onrender.com')
    ALLOWED_HOSTS = list(dict.fromkeys(base_allowed_hosts))
    if not ALLOWED_HOSTS:
        raise ValueError("CRITICAL SECURITY RISK: ALLOWED_HOSTS environment variable must be set when DEBUG=False")

# Custom Authentication User Model
AUTH_USER_MODEL = 'accounts.CustomUser'

# ==============================================================================
# APPLICATION DEFINITION
# ==============================================================================

INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',

    # Third-party packages
    'rest_framework',
    'corsheaders',
    'rest_framework_simplejwt.token_blacklist',
    'django_filters',

    # Local domain apps
    'academics',
    'accounts',
    'faculty',
    'students',
    'attendance',
    'grading',
    'analytics',
    'notifications',
    'common',
    'timetable',
]

MIDDLEWARE = [
    'corsheaders.middleware.CorsMiddleware',  # Must be first
    'django.middleware.security.SecurityMiddleware',
    'whitenoise.middleware.WhiteNoiseMiddleware',  # Production static files
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
    'common.middleware.CurrentRequestMiddleware',
]

ROOT_URLCONF = 'config.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [BASE_DIR / 'templates'],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'config.wsgi.application'

# ==============================================================================
# DATABASE (PostgreSQL)
# ==============================================================================

db_sslmode = os.getenv('DB_SSLMODE', '').strip()
database_url = os.getenv('DATABASE_URL', '').strip()

if database_url:
    DATABASES = {
        'default': dj_database_url.config(
            default=database_url,
            conn_max_age=600,
            conn_health_checks=True,
            ssl_require=(not DEBUG and db_sslmode != 'disable'),
        )
    }
    if db_sslmode:
        DATABASES['default'].setdefault('OPTIONS', {})['sslmode'] = db_sslmode
else:
    db_name = os.getenv('DB_NAME', 'college_db' if DEBUG else '').strip()
    db_user = os.getenv('DB_USER', 'postgres' if DEBUG else '').strip()
    db_password = os.getenv('DB_PASSWORD', '' if DEBUG else None)
    db_host = os.getenv('DB_HOST', 'localhost' if DEBUG else '').strip()
    db_port = os.getenv('DB_PORT', '5432').strip()

    if not DEBUG and (not db_name or not db_user or not db_password or not db_host):
        raise ValueError(
            "CRITICAL SECURITY RISK: DATABASE_URL or DB_NAME/DB_USER/DB_PASSWORD/DB_HOST must be set in environment when DEBUG=False"
        )

    db_options = {'sslmode': db_sslmode} if db_sslmode else {}
    DATABASES = {
        'default': {
            'ENGINE': 'django.db.backends.postgresql',
            'NAME': db_name,
            'USER': db_user,
            'PASSWORD': db_password or '',
            'HOST': db_host,
            'PORT': db_port,
            'CONN_MAX_AGE': 600,  # 10-minute persistent connection pooling
            **({'OPTIONS': db_options} if db_options else {}),
        }
    }

# ==============================================================================
# REST FRAMEWORK & SIMPLEJWT
# ==============================================================================

REST_FRAMEWORK = {
    'DEFAULT_AUTHENTICATION_CLASSES': (
        'rest_framework_simplejwt.authentication.JWTAuthentication',
    ),
    'DEFAULT_PERMISSION_CLASSES': (
        'rest_framework.permissions.IsAuthenticated',
    ),
    'DEFAULT_THROTTLE_CLASSES': (
        'rest_framework.throttling.AnonRateThrottle',
        'rest_framework.throttling.UserRateThrottle',
        'rest_framework.throttling.ScopedRateThrottle',
    ),
    'DEFAULT_THROTTLE_RATES': {
        'anon': '200/day',
        'user': '2000/day',
        'login': '5/minute',
        'registration': '10/minute',
    },
    'DEFAULT_PAGINATION_CLASS': 'rest_framework.pagination.PageNumberPagination',
    'PAGE_SIZE': 25,
}

SIMPLE_JWT = {
    'ACCESS_TOKEN_LIFETIME': timedelta(minutes=int(os.getenv('JWT_ACCESS_MINUTES', 60))),
    'REFRESH_TOKEN_LIFETIME': timedelta(days=int(os.getenv('JWT_REFRESH_DAYS', 7))),
    'ROTATE_REFRESH_TOKENS': True,
    'BLACKLIST_AFTER_ROTATION': True,
    'UPDATE_LAST_LOGIN': True,
    'ALGORITHM': 'HS256',
    'SIGNING_KEY': SECRET_KEY,
    'AUTH_HEADER_TYPES': ('Bearer',),
    'USER_ID_FIELD': 'id',
    'USER_ID_CLAIM': 'user_id',
}

# ==============================================================================
# CORS & CSRF CONFIGURATION
# ==============================================================================

raw_cors = os.getenv(
    'CORS_ALLOWED_ORIGINS',
    'http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000,http://127.0.0.1:3000' if DEBUG else ''
)
CORS_ALLOWED_ORIGINS = [origin.strip() for origin in raw_cors.split(',') if origin.strip()]

# Explicit regex origins via env var; tunnel/hosting wildcards are only enabled in DEBUG mode
env_cors_regexes = [
    regex.strip()
    for regex in os.getenv('CORS_ALLOWED_ORIGIN_REGEXES', '').split(',')
    if regex.strip()
]
dev_cors_regexes = [
    r"^https://.*\.devtunnels\.ms$",
    r"^https://.*\.trycloudflare\.com$",
    r"^https://.*\.onrender\.com$",
] if DEBUG else []
CORS_ALLOWED_ORIGIN_REGEXES = list(dict.fromkeys(env_cors_regexes + dev_cors_regexes))

raw_csrf = os.getenv('CSRF_TRUSTED_ORIGINS', '')
env_csrf = [origin.strip() for origin in raw_csrf.split(',') if origin.strip()]
render_csrf = [f"https://{render_hostname}"] if render_hostname else []
dev_csrf_origins = [
    'https://*.devtunnels.ms',
    'https://*.trycloudflare.com',
    'https://*.onrender.com',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
] if DEBUG else []
CSRF_TRUSTED_ORIGINS = list(dict.fromkeys(
    env_csrf
    + render_csrf
    + [origin for origin in CORS_ALLOWED_ORIGINS if origin.startswith(('http://', 'https://'))]
    + dev_csrf_origins
))

CORS_ALLOW_CREDENTIALS = True

CORS_ALLOW_METHODS = [
    "DELETE",
    "GET",
    "OPTIONS",
    "PATCH",
    "POST",
    "PUT",
]

# Extend standard headers to support all standard browser headers plus custom portal headers
CORS_ALLOW_HEADERS = list(default_headers) + [
    "x-department-id",
    "x-active-department-id",
    "x-hod-stream",
    "x-portal-mode",
]

# ==============================================================================
# PASSWORD VALIDATION
# ==============================================================================

AUTH_PASSWORD_VALIDATORS = [
    {'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator'},
    {'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator'},
    {'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator'},
]

# ==============================================================================
# INTERNATIONALIZATION & LOCALIZATION
# ==============================================================================

LANGUAGE_CODE = 'en-us'
TIME_ZONE = os.getenv('TIME_ZONE', 'Asia/Kolkata')
USE_I18N = True
USE_TZ = True

# ==============================================================================
# STATIC & MEDIA FILE CONFIGURATION
# ==============================================================================

STATIC_URL = '/static/'
STATIC_ROOT = BASE_DIR / 'staticfiles'

STORAGES = {
    'default': {
        'BACKEND': 'django.core.files.storage.FileSystemStorage',
    },
    'staticfiles': {
        'BACKEND': 'whitenoise.storage.CompressedManifestStaticFilesStorage',
    },
}

MEDIA_URL = '/media/'
MEDIA_ROOT = BASE_DIR / 'media'

# ==============================================================================
# SECURITY TRANSPORT & COOKIE HEADERS
# ==============================================================================

# Trust reverse proxy SSL headers in production or when explicitly enabled
if not DEBUG or os.getenv('USE_PROXY_SSL_HEADER', '').strip().lower() in ('true', '1', 'yes'):
    SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')

# Default to secure in production (when not DEBUG), while allowing explicit override via env vars
SECURE_SSL_REDIRECT = os.getenv('SECURE_SSL_REDIRECT', str(not DEBUG)).strip().lower() in ('true', '1', 'yes')

SESSION_COOKIE_SECURE = os.getenv('SESSION_COOKIE_SECURE', str(not DEBUG)).strip().lower() in ('true', '1', 'yes')
CSRF_COOKIE_SECURE = os.getenv('CSRF_COOKIE_SECURE', str(not DEBUG)).strip().lower() in ('true', '1', 'yes')

SECURE_BROWSER_XSS_FILTER = True
SECURE_CONTENT_TYPE_NOSNIFF = True
X_FRAME_OPTIONS = 'DENY'

# HTTP Strict Transport Security (HSTS)
if SECURE_SSL_REDIRECT:
    SECURE_HSTS_SECONDS = int(os.getenv('SECURE_HSTS_SECONDS', 31536000))  # 1 year
    SECURE_HSTS_INCLUDE_SUBDOMAINS = True
    SECURE_HSTS_PRELOAD = True
