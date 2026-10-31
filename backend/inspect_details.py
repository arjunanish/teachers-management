import os, django
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()
from accounts.models import CustomUser
from faculty.models import TeacherProfile, TeacherAssignment
from academics.models import AcademicClass, Subject, Department
from students.models import StudentMaster, StudentAcademicEnrollment

u = CustomUser.objects.filter(username__icontains='daniya').first()
print('1. Daniya User:', u.id, u.username, u.email, u.phone_number, u.first_name, u.last_name)

tp = TeacherProfile.objects.filter(user=u).first()
if tp:
    print('2. TeacherProfile:', tp.id, tp.employee_id, tp.qualification, tp.specialization, tp.joining_date, tp.department)
else:
    print('2. TeacherProfile: None')

ac = AcademicClass.objects.filter(class_teacher=tp).first() if tp else None
if not ac:
    ac = AcademicClass.objects.filter(class_teacher__user=u).first() if tp else None
print('3. Assigned Class as Class Teacher:', ac)

assigns = TeacherAssignment.objects.filter(teacher=tp) if tp else []
print('4. Teaching Assignments count:', assigns.count())
for a in assigns:
    print(f'   - {a.subject.name} ({a.subject.code}) for {a.academic_class}')

if ac:
    enrolls = StudentAcademicEnrollment.objects.filter(academic_class=ac)
    print(f'5. Students in {ac}: {enrolls.count()} students')
    for e in enrolls[:3]:
        print(f'   - {e.student.full_name} ({e.student.admission_number})')

from pathlib import Path
p_fv = Path('faculty/views.py')
print("\n6. faculty/views.py endpoints/classes:")
[print(f'   {l.strip()}') for l in p_fv.read_text(encoding='utf-8').splitlines() if l.startswith(('class ', 'def '))][:20]
