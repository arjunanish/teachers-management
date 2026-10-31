import os
import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from django.conf import settings
settings.ALLOWED_HOSTS = ['*']  # testserver അനുവദിക്കുന്നു

from rest_framework.test import APIClient
from accounts.models import CustomUser

# Teacher ഉപയോക്താവിനെ കണ്ടെത്തുന്നു
u = CustomUser.objects.filter(username__icontains='daniya').first()
if not u:
    u = CustomUser.objects.filter(role__icontains='teacher').first() or CustomUser.objects.first()

print(f"Authenticated as: {u.username} (Role: {getattr(u, 'role', 'N/A')})")

client = APIClient()
client.force_authenticate(user=u)

# API കോൾ ചെയ്യുന്നു
res = client.get('/api/v1/students/class-roster/', HTTP_HOST='localhost')
print(f"API Response Status: {res.status_code}")

if res.status_code == 200:
    data = res.data if isinstance(res.data, dict) else {}
    stus = data.get('students', []) if isinstance(data, dict) else res.data

    headers = ['Roll No', 'Admission No', 'Student Name', 'Email', 'Phone', 'Attendance %', 'Status']
    print("\n" + "=" * 65)
    print("=== GENERATED CSV PREVIEW (FIRST 5 ROWS) ===")
    print("=" * 65)
    print(",".join(headers))

    for s in stus[:5]:
        roll = s.get('roll_number') or 'N/A'
        adm = s.get('admission_number') or 'N/A'
        name = f"\"{s.get('full_name') or 'N/A'}\""
        email = s.get('email') or 'N/A'
        phone = s.get('phone') or 'N/A'
        att = f"{s.get('attendance_percentage', 0)}%"
        status = 'At Risk' if s.get('has_shortage') else 'Good Standing'
        print(f"{roll},{adm},{name},{email},{phone},{att},{status}")
    print("=" * 65)
else:
    error_content = getattr(res, 'data', res.content.decode('utf-8'))
    print(f"API Error Detail: {error_content}")