import os
import sys
import django
from pathlib import Path

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from django.apps import apps
from django.core.management import call_command
from academics.models import Department, DepartmentHODAssignment

print("=" * 80)
print("1. DJANGO SYSTEM CHECK & MIGRATIONS STATUS")
print("=" * 80)
try:
    call_command('check')
    print("[OK] Django system check passed.")
except Exception as e:
    print(f"[!] System check error: {e}")

print("\n" + "=" * 80)
print("2. MODEL FIELD INSPECTION ACROSS ACADEMICS, FACULTY & TIMETABLE")
print("=" * 80)

relevant_apps = ['academics', 'faculty', 'timetable']
for app_name in relevant_apps:
    try:
        app_config = apps.get_app_config(app_name)
        print(f"\n--- APP: {app_name.upper()} ---")
        for model in app_config.get_models():
            fields = []
            for f in model._meta.get_fields():
                f_type = f.get_internal_type() if hasattr(f, 'get_internal_type') else type(f).__name__
                rel = f" -> {f.related_model.__name__}" if getattr(f, 'related_model', None) else ""
                fields.append(f"{f.name} ({f_type}{rel})")
            print(f"Model [{model.__name__}]:")
            print(f"   Fields: {', '.join(fields[:10])}")
            if len(fields) > 10:
                print(f"           {', '.join(fields[10:])}")
    except LookupError:
        print(f"[!] App '{app_name}' not installed or registered.")

print("\n" + "=" * 80)
print("3. EXISTING DATABASE RECORDS")
print("=" * 80)

def safe_count(model_name, app_label):
    try:
        m = apps.get_model(app_label, model_name)
        return m.objects.count()
    except Exception:
        return "Model not found"

for app_label, model_name in [
    ('academics', 'Department'),
    ('academics', 'AcademicYear'),
    ('academics', 'Course'),
    ('academics', 'Subject'),
    ('academics', 'CourseBasket'),
    ('academics', 'CourseBasketItem'),
    ('academics', 'Semester'),
    ('academics', 'AcademicClass'),
    ('faculty', 'TeacherProfile'),
    ('faculty', 'TeacherAssignment'),
    ('timetable', 'TimetableSlot'),
]:
    print(f"   {app_label}.{model_name}: {safe_count(model_name, app_label)} record(s)")

# Display sample Academic Years and Courses
try:
    AcademicYear = apps.get_model('academics', 'AcademicYear')
    print("\nAcademic Years in DB:")
    for ay in AcademicYear.objects.all()[:5]:
        print(f"   ID: {ay.id} | Name/Year: {ay}")
except Exception as e:
    print(f"   Could not query AcademicYear: {e}")

try:
    CourseBasket = apps.get_model('academics', 'CourseBasket')
    print("\nExisting Course Baskets in DB:")
    for cb in CourseBasket.objects.all()[:5]:
        dept_str = getattr(cb, 'department', 'No Dept')
        print(f"   ID: {cb.id} | Dept: {dept_str} | Data: {cb.__dict__}")
except Exception as e:
    print(f"   Could not query CourseBasket: {e}")

print("\n" + "=" * 80)
print("4. FRONTEND ROUTES & BASKET / ALLOCATION COMPONENTS")
print("=" * 80)

frontend_src = Path(__file__).resolve().parent.parent / "frontend" / "src"
if not frontend_src.exists():
    frontend_src = Path("D:/teachers_management/students_management/frontend/src")

if frontend_src.exists():
    print("Scanning frontend components:")
    for fpath in frontend_src.rglob("*.jsx"):
        name_lower = fpath.name.lower()
        if any(term in name_lower for term in ['basket', 'allocation', 'subject', 'course']):
            print(f"   Found file: {fpath.relative_to(frontend_src)}")

    # Check App.jsx or routes configuration
    router_file = None
    for cand in ['App.jsx', 'routes.jsx', 'AppRoutes.jsx', 'router.jsx']:
        p = frontend_src / cand
        if p.exists():
            router_file = p
            break

    if router_file:
        print(f"\nRouter file ({router_file.name}) matches for Basket/Allocation:")
        content = router_file.read_text(encoding='utf-8', errors='ignore')
        for line in content.splitlines():
            if any(term in line.lower() for term in ['basket', 'allocation', 'faculty', 'subject']):
                print(f"   {line.strip()}")
else:
    print(f"[!] Frontend directory not found at: {frontend_src}")

print("\n" + "=" * 80)
print("INSPECTION SCRIPT COMPLETED")
print("=" * 80)