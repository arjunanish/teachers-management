import os
import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from django.conf import settings
settings.ALLOWED_HOSTS = ['*']

from rest_framework.test import APIClient
from accounts.models import CustomUser

# Teacher യൂസറെ ഓതന്റിക്കേറ്റ് ചെയ്യുന്നു
u = CustomUser.objects.filter(username__icontains='daniya').first()
client = APIClient()
client.force_authenticate(user=u)

# 1. റസ്റ്ററിൽ നിന്ന് നിഖിൽ രാജിന്റെ student_id കണ്ടെത്തുന്നു
roster_res = client.get('/api/v1/students/class-roster/', HTTP_HOST='localhost')
stus = roster_res.data.get('students', []) if isinstance(roster_res.data, dict) else roster_res.data
nikhil = next((s for s in stus if 'nikhil' in (s.get('full_name') or '').lower()), None)

if not nikhil:
    print("Nikhil Raj not found in roster! Available students:", [s.get('full_name') for s in stus[:5]])
else:
    s_id = nikhil.get('student_id') or nikhil.get('id')
    print(f"Found: {nikhil.get('full_name')} (ID: {s_id})")

    # 2. Dossier API കോൾ ചെയ്യുന്നു
    url = f'/api/v1/students/{s_id}/dossier/'
    res = client.get(url, HTTP_HOST='localhost')
    print(f"GET {url} -> Status: {res.status_code}")

    if res.status_code == 200:
        data = res.data if isinstance(res.data, dict) else {}
        print("\n=== Dossier Top-Level Keys ===")
        print(list(data.keys()))

        print("\n=== Attendance Section ===")
        for key in ['attendance', 'attendance_summary', 'subject_attendance', 'attendance_stats']:
            if key in data:
                print(f"[{key}]:", data[key])

        print("\n=== Internals / Academic Marks Section ===")
        for key in ['internals', 'internal_marks', 'results', 'marks', 'academic_history']:
            if key in data:
                print(f"[{key}]:", data[key])
    else:
        err = getattr(res, 'data', res.content.decode('utf-8'))
        print(f"Dossier Error: {err}")