import os
import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

import inspect
from common import utils
from academics.models import Department, DepartmentHODAssignment
from accounts.models import CustomUser
from faculty.models import TeacherProfile

print("=" * 70)
print("1. INSPECT get_active_hod_department IMPLEMENTATION")
print("=" * 70)
try:
    print(inspect.getsource(utils.get_active_hod_department))
except Exception as e:
    print("Could not inspect source:", e)

print("\n" + "=" * 70)
print("2. ASSIGN amritha123 AS ACTIVE HOD FOR BCA (Department ID 3)")
print("=" * 70)

dept = Department.objects.get(id=3)
user = CustomUser.objects.filter(username='amritha123').first()

if not user:
    print("Error: User 'amritha123' not found in database!")
    exit(1)

hod_field = DepartmentHODAssignment._meta.get_field('hod')
related_model_name = hod_field.related_model.__name__
print(f"DepartmentHODAssignment.hod foreign key points to: {related_model_name}")

# Prepare the target object based on whether FK expects TeacherProfile or CustomUser
if related_model_name == 'TeacherProfile':
    profile, _ = TeacherProfile.objects.get_or_create(
        user=user,
        defaults={'department': dept}
    )
    target_hod = profile
else:
    target_hod = user

# Deactivate previous assignments for Department 3 (such as dr_ajina)
DepartmentHODAssignment.objects.filter(department=dept).update(is_active=False)

# Activate amritha123
assignment, created = DepartmentHODAssignment.objects.update_or_create(
    department=dept,
    hod=target_hod,
    defaults={'is_active': True}
)
print(f"-> Set amritha123 as active HOD for '{dept.name}' ({dept.code}). Created: {created}")

# Update direct ForeignKey if Department model has a hod field
if hasattr(dept, 'hod'):
    dept_hod_field = Department._meta.get_field('hod')
    if dept_hod_field.related_model.__name__ == 'TeacherProfile':
        dept.hod = TeacherProfile.objects.filter(user=user).first()
    else:
        dept.hod = user
    dept.save(update_fields=['hod'])
    print(f"-> Updated Department.hod field to amritha123")

print("\n" + "=" * 70)
print("3. VERIFY get_active_hod_department(amritha123)")
print("=" * 70)
try:
    resolved_dept = utils.get_active_hod_department(user)
    print(f"[SUCCESS] get_active_hod_department returned: Department ID {resolved_dept.id} ('{resolved_dept.name}', Code: '{resolved_dept.code}')")
except Exception as e:
    print(f"[FAILED] Error: {e}")