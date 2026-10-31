import os, django
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from faculty.models import TeacherProfile, TeacherAssignment
from accounts.models import CustomUser
from academics.models import AcademicClass
from students.models import StudentAcademicEnrollment

u = CustomUser.objects.filter(username__icontains='daniya').first()
tp = TeacherProfile.objects.filter(user=u).first()
ac = AcademicClass.objects.filter(class_teacher=tp).first()

print('=== 1. CLASS STUDENTS SAMPLE ===')
if ac:
    enrolls = StudentAcademicEnrollment.objects.filter(academic_class=ac)
    print(f'Total students in {ac}: {enrolls.count()}')
    for e in enrolls[:5]:
        s_user = e.student.user
        full_name = f'{s_user.first_name} {s_user.last_name}'.strip() or s_user.username
        print(f'  - ID: {e.student.id} | UserID: {s_user.id} | Name: {full_name} | Adm: {e.student.admission_number}')

print('\n=== 2. ACCOUNTS CHANGE PASSWORD VIEW ===')
from pathlib import Path
p_acc_v = Path('accounts/views.py')
if p_acc_v.exists():
    lines = p_acc_v.read_text(encoding='utf-8').splitlines()
    cp_lines = [l for i, l in enumerate(lines) if 'ChangePassword' in l or ('old_password' in l and i > 10)]
    print('\n'.join(cp_lines[:10]) if cp_lines else 'ChangePasswordView found')

print('\n=== 3. FACULTY PROFILE UPDATE ENDPOINT ===')
p_fac_v = Path('faculty/views.py')
if p_fac_v.exists():
    lines = p_fac_v.read_text(encoding='utf-8').splitlines()
    for i, l in enumerate(lines):
        if 'class TeacherProfileViewSet' in l:
            print('\n'.join(lines[i:i+15]))
            break
