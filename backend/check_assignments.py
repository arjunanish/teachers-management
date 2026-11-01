import os
import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from academics.models import AcademicClass
from faculty.models import TeacherProfile, TeacherAssignment, ClassTeacherAssignment

def check_all():
    print("=" * 65)
    print(" 1. ACADEMIC CLASSES & ASSIGNED CLASS TEACHERS")
    print("=" * 65)
    
    classes = AcademicClass.objects.all().order_by('name')
    if not classes.exists():
        print("No Academic Classes found in database.")
    else:
        for c in classes:
            # 1. ClassTeacherAssignment ടേബിൾ പരിശോധിക്കുന്നു
            cta = ClassTeacherAssignment.objects.filter(academic_class=c).first()
            cta_teacher = cta.faculty.get_full_name() or cta.faculty.username if cta and cta.faculty else None
            
            # 2. AcademicClass.class_teacher ഫീൽഡ് പരിശോധിക്കുന്നു
            direct_ct = c.class_teacher.user.get_full_name() if c.class_teacher and c.class_teacher.user else None
            
            ct_display = cta_teacher or direct_ct or "— Not Assigned —"
            print(f"ID: {c.id:<4} | Class: {str(c):<30} | Class Teacher: {ct_display}")

    print("\n" + "=" * 65)
    print(" 2. DEDICATED CLASS TEACHER ASSIGNMENTS TABLE (ClassTeacherAssignment)")
    print("=" * 65)
    assignments = ClassTeacherAssignment.objects.select_related('academic_class', 'faculty').all()
    if not assignments.exists():
        print("No records in ClassTeacherAssignment table.")
    else:
        for a in assignments:
            faculty_name = a.faculty.get_full_name() or a.faculty.username if a.faculty else "Unknown"
            print(f"ID: {a.id:<4} | Class: {str(a.academic_class):<30} | Faculty: {faculty_name}")

    print("\n" + "=" * 65)
    print(" 3. ACTIVE SUBJECT WORKLOAD ASSIGNMENTS (TeacherAssignment)")
    print("=" * 65)
    workloads = TeacherAssignment.objects.filter(is_active=True).select_related('teacher__user', 'academic_class', 'subject')
    if not workloads.exists():
        print("No active subject workloads found.")
    else:
        for w in workloads:
            t_name = w.teacher.user.get_full_name() if w.teacher and w.teacher.user else "Faculty"
            sub_name = w.subject.name if w.subject else "Subject"
            c_name = str(w.academic_class) if w.academic_class else "Class"
            print(f"Teacher: {t_name:<20} | Class: {c_name:<25} | Subject: {sub_name}")
    print("=" * 65 + "\n")

if __name__ == '__main__':
    check_all()