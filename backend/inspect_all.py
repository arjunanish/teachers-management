import os, django
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from students.models import StudentMaster, StudentAcademicEnrollment
from faculty.models import TeacherProfile, TeacherAssignment
from accounts.models import CustomUser

print('=== 1. StudentMaster Fields ===')
print([f.name for f in StudentMaster._meta.get_fields()])

s = StudentMaster.objects.first()
if s:
    s_name = getattr(s, 'name', None) or getattr(s, 'first_name', None) or (s.user.get_full_name() if hasattr(s, 'user') and s.user else str(s))
    print('Sample Student Name:', s_name, '| Adm No:', getattr(s, 'admission_number', 'N/A'))

print('\n=== 2. TeacherProfile Fields ===')
print([f.name for f in TeacherProfile._meta.get_fields()])

print('\n=== 3. CustomUser Fields ===')
print([f.name for f in CustomUser._meta.get_fields()])

print('\n=== 4. Existing faculty/views.py functions ===')
from pathlib import Path
lines = Path('faculty/views.py').read_text(encoding='utf-8', errors='ignore').splitlines()
[print(f'   {l.strip()}') for l in lines if l.startswith(('class ', '    def get', '    def post', '    def update', '    def list'))][:20]

print('\n=== 5. Existing accounts/urls.py patterns ===')
if Path('accounts/urls.py').exists():
    [print(f'   {l.strip()}') for l in Path('accounts/urls.py').read_text(encoding='utf-8').splitlines() if 'path(' in l]
