import os, json
from pathlib import Path

print('=== 1. FRONTEND: TeacherDashboard.jsx API CALLS ===')
fe_path = Path('../frontend/src/pages/teacher/TeacherDashboard.jsx')
if fe_path.exists():
    lines = fe_path.read_text(encoding='utf-8').splitlines()
    for i, line in enumerate(lines):
        if any(k in line for k in ['apiClient', 'teacherService', 'useEffect', 'fetch', 'setStats', 'summary', 'cohort', 'total_students', 'present']):
            print(f'{i+1}: {line}')

with open('manage.py', 'r', encoding='utf-8') as mf:
    for line in mf:
        if 'DJANGO_SETTINGS_MODULE' in line:
            setting_mod = line.split(',')[1].strip().strip("'").strip('"').strip()
            os.environ.setdefault('DJANGO_SETTINGS_MODULE', setting_mod)
            break

import django; django.setup()
from accounts.models import CustomUser
from django.test import RequestFactory
from faculty.views import TeacherDashboardSummaryView

u = CustomUser.objects.filter(username__icontains='daniya').first()
req = RequestFactory().get('/api/v1/faculty/teacher-dashboard/')
req.user = u
res = TeacherDashboardSummaryView.as_view()(req)

print('\n=== 2. BACKEND: /api/v1/faculty/teacher-dashboard/ RESPONSE ===')
print(json.dumps(res.data, indent=2, default=str))
