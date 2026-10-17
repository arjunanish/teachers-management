import os
import re
import sys
from pathlib import Path

# Setup Django environment
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
import django
django.setup()

from academics.models import Department, DepartmentHODAssignment
from accounts.models import CustomUser

print("=" * 80)
print("PHASE 1: LIVE DATABASE & MODEL INSPECTION")
print("=" * 80)

print("\n1. Department Model Fields:")
for field in Department._meta.get_fields():
    print(f"   - {field.name} ({field.get_internal_type() if hasattr(field, 'get_internal_type') else type(field).__name__})")

print("\n2. Active Department Records in PostgreSQL:")
for d in Department.objects.all():
    print(f"   ID: {d.id} | Code: '{d.code}' | Name: '{d.name}' | Active: {d.is_active}")

print("\n3. Active HOD Assignments:")
for h in DepartmentHODAssignment.objects.filter(is_active=True):
    hod_user = getattr(h.hod, 'user', h.hod)
    username = getattr(hod_user, 'username', str(hod_user))
    print(f"   HOD: {username} -> Dept ID: {h.department_id} ('{h.department.name}', Code: '{h.department.code}')")

print("\n" + "=" * 80)
print("PHASE 2: LOCATING FRONTEND HOD PENDING APPROVALS CODE-CHANGE UI")
print("=" * 80)

frontend_dir = Path(__file__).resolve().parent.parent / "frontend" / "src"
if not frontend_dir.exists():
    frontend_dir = Path("D:/teachers_management/students_management/frontend/src")

code_keywords = re.compile(r'(department_code|registration_code|invite_code|change.*code|update.*code|edit.*code|regen)', re.IGNORECASE)

if frontend_dir.exists():
    for root, _, files in os.walk(frontend_dir):
        for f in files:
            if f.endswith(('.jsx', '.tsx', '.js', '.ts')):
                fpath = Path(root) / f
                content = fpath.read_text(encoding='utf-8', errors='ignore')
                
                # Check for Pending Approvals component or code-change UI
                if any(k in f.lower() for k in ['approval', 'pending', 'hod', 'department']) or 'Pending' in content:
                    matches = [line.strip() for line in content.splitlines() if code_keywords.search(line)]
                    if matches:
                        rel_path = fpath.relative_to(frontend_dir.parent)
                        print(f"\n[FRONTEND MATCH] File: {rel_path}")
                        print("Relevant lines:")
                        for line in matches[:8]:
                            print(f"   {line}")
else:
    print(f"[!] Frontend directory not found at: {frontend_dir}")

print("\n" + "=" * 80)
print("PHASE 3: LOCATING BACKEND CODE-UPDATE ENDPOINTS")
print("=" * 80)

backend_dir = Path(__file__).resolve().parent
for app in ['faculty', 'academics', 'accounts']:
    app_path = backend_dir / app
    if not app_path.exists():
        continue
    for root, _, files in os.walk(app_path):
        for f in files:
            if f in ['views.py', 'serializers.py', 'urls.py']:
                fpath = Path(root) / f
                content = fpath.read_text(encoding='utf-8', errors='ignore')
                lines = content.splitlines()
                matched_lines = []
                for idx, line in enumerate(lines, 1):
                    if re.search(r'(department_code|code.*=|code__iexact|def update_code|def change_code)', line, re.IGNORECASE):
                        matched_lines.append((idx, line.strip()))
                if matched_lines:
                    rel_path = fpath.relative_to(backend_dir)
                    print(f"\n[BACKEND MATCH] File: {rel_path}")
                    for idx, line in matched_lines[:6]:
                        print(f"   Line {idx}: {line}")

print("\n" + "=" * 80)
print("INSPECTION COMPLETE")
print("=" * 80)