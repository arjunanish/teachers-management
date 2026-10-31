import os
import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment

print("=== 1. TOTAL SUBJECT ENROLLMENT RECORDS ===")
total_records = StudentSubjectEnrollment.objects.count()
active_records = StudentSubjectEnrollment.objects.filter(status='REGISTERED').count()
print(f"Total Records in DB: {total_records} | Active Registered Records: {active_records}")

print("\n=== 2. STUDENTS WITH ACTIVE REGISTRATIONS ===")
registered_enrs = StudentAcademicEnrollment.objects.filter(
    subject_registrations__status='REGISTERED'
).distinct()

print(f"Total Registered Students: {registered_enrs.count()}\n")

for e in registered_enrs:
    student_name = e.student.user.get_full_name()
    print(f"Student: {student_name} (Roll: {e.roll_number})")
    regs = e.subject_registrations.filter(status='REGISTERED').select_related(
        'course_basket_item__subject',
        'course_basket_item__subject__course__department'
    )
    for r in regs:
        p_type = r.course_basket_item.paper_type
        sub_name = r.course_basket_item.subject.name
        sub_code = r.course_basket_item.subject.code
        dept_name = r.course_basket_item.subject.course.department.name
        print(f"   [{p_type:<8}] {sub_name} ({sub_code}) -> Dept: {dept_name}")
    print("-" * 65)