import os
import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from django.contrib.auth import get_user_model
from academics.models import AcademicClass, Department
from faculty.models import TeacherProfile, ClassTeacherAssignment

User = get_user_model()

print("\n" + "=" * 65)
print(" 1. DEPARTMENTS & HODS")
print("=" * 65)
for dept in Department.objects.all():
    hod_users = User.objects.filter(role='HOD', teacher_profile__department=dept)
    hod_names = ", ".join([h.get_full_name() or h.username for h in hod_users]) or "None"
    faculty_count = TeacherProfile.objects.filter(department=dept).count()
    print(f"Dept ID: {dept.id:<2} | {dept.name} ({dept.code})")
    print(f"  -> HOD: {hod_names}")
    print(f"  -> Total Faculty: {faculty_count}")

print("\n" + "=" * 65)
print(" 2. ALL ACADEMIC CLASSES & CLASS TEACHERS")
print("=" * 65)
for c in AcademicClass.objects.select_related('course__department', 'class_teacher__user', 'academic_year').all().order_by('id'):
    c_name = c.course.name if c.course else "Unknown Course"
    c_code = c.course.code if c.course else "—"
    ay_str = c.academic_year.name if hasattr(c, 'academic_year') and c.academic_year else "No AY"
    
    # ClassTeacherAssignment ടേബിൾ പരിശോധിക്കുന്നു
    cta = ClassTeacherAssignment.objects.filter(academic_class=c).first()
    ct_user = cta.faculty if cta else (c.class_teacher.user if c.class_teacher else None)
    ct_name = (ct_user.get_full_name() or ct_user.username) if ct_user else "— Not Assigned —"
    
    print(f"Class ID: {c.id:<3} | {c_code} - Year {c.year_number} ({ay_str})")
    print(f"           Full Name: {str(c)}")
    print(f"           Class Teacher: {ct_name}")

print("\n" + "=" * 65)
print(" 3. TEACHER PROFILES & ASSIGNMENTS")
print("=" * 65)
for tp in TeacherProfile.objects.select_related('user', 'department').all().order_by('id'):
    u = tp.user
    t_name = u.get_full_name() or u.username
    d_name = tp.department.name if tp.department else "No Dept"
    
    ct_classes = AcademicClass.objects.filter(class_teacher=tp)
    ct_mapped = ClassTeacherAssignment.objects.filter(faculty=u)
    combined = list({str(ac) for ac in ct_classes} | {str(m.academic_class) for m in ct_mapped})
    ct_assigned_to = ", ".join(combined) if combined else "None"
    
    print(f"Teacher: {t_name:<20} | Role: {u.role:<7} | Dept: {d_name}")
    print(f"  -> Assigned as Class Teacher of: {ct_assigned_to}")

print("=" * 65 + "\n")