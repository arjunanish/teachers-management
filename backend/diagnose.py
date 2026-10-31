import os
import django
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from pathlib import Path
from students.models import StudentAcademicEnrollment
from django.urls import resolve

print("=" * 60)
print("1. CHECKING STUDENTS/URLS.PY ROUTES")
print("=" * 60)
p = Path('students/urls.py')
if p.exists():
    for line in p.read_text(encoding='utf-8').splitlines():
        if 'dossier' in line:
            print("  ", line.strip())

print("\n" + "=" * 60)
print("2. CHECKING NIKHIL IDENTIFIERS")
print("=" * 60)
enr = StudentAcademicEnrollment.objects.filter(student__user__first_name__icontains='nikhil').first()
if enr:
    print(f"StudentMaster ID (UUID) : {enr.student.id}")
    print(f"User ID                 : {enr.student.user.id}")
    print(f"Enrollment ID           : {enr.id}")

    print("\n" + "=" * 60)
    print("3. TESTING URL RESOLUTION")
    print("=" * 60)
    test_urls = [
        f"/api/v1/students/{enr.student.id}/dossier/",
        f"/api/v1/students/{enr.student.user.id}/dossier/",
        f"/api/v1/students/{enr.id}/dossier/",
    ]
    for u in test_urls:
        try:
            m = resolve(u)
            print(f"  [SUCCESS] {u} -> {m.func.view_class.__name__ if hasattr(m.func, 'view_class') else m.func}")
        except Exception as e:
            print(f"  [FAILED]  {u} -> {e}")

print("\n" + "=" * 60)
print("4. CHECKING FRONTEND STUDENTDIRECTORY CLICK")
print("=" * 60)
sd_path = Path('../frontend/src/pages/teacher/StudentDirectory.jsx')
if sd_path.exists():
    for l in sd_path.read_text(encoding='utf-8').splitlines():
        if any(k in l for k in ['handleProfileClick', 'onOpenProfile', 'View 360', 'selectedStudentId']):
            print("  ", l.strip())

print("\n=== Diagnosis Complete ===")