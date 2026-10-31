import os
import django
from datetime import date
from decimal import Decimal

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from students.models import (
    StudentMaster,
    StudentAcademicEnrollment,
    StudentSubjectEnrollment
)
from academics.models import CourseBasketItem
from faculty.models import TeacherAssignment
from grading.models import Assessment, StudentMark

# 1. വിദ്യാർത്ഥിയെയും എൻറോൾമെന്റിനെയും കണ്ടെത്തുന്നു
student = StudentMaster.objects.filter(admission_number='BCA24101').first()
if not student:
    print("Error: Student BCA24101 not found.")
    exit(1)

enrollment = StudentAcademicEnrollment.objects.filter(
    student=student,
    status='ENROLLED'
).first()

if not enrollment:
    print("Error: Active enrollment not found for BCA24101.")
    exit(1)

print(f"Configuring records for: {student.user.get_full_name()} ({student.admission_number})")

# 2. ഇലക്ടീവ് ബാസ്കറ്റ് പേപ്പറായ c++ (ID: 17) രജിസ്റ്റർ ചെയ്യുന്നു
basket_item = CourseBasketItem.objects.filter(id=17).first()
if basket_item:
    sub_enr, created = StudentSubjectEnrollment.objects.update_or_create(
        student_academic_enrollment=enrollment,
        course_basket_item=basket_item,
        defaults={'status': StudentSubjectEnrollment.Status.REGISTERED}
    )
    print(f"1. Basket paper '{basket_item.subject.name}' registered successfully.")

# 3. കോർ സബ്ജക്റ്റുകളിലും c++ ലും അസസ്സ്മെന്റും മാർക്കുകളും രേഖപ്പെടുത്തുന്നു
# Assignments: 8 (c++), 47 (Data Structures), 48 (english), 49 (Ai), 50 (fundamentals of IOT)
target_assignments = TeacherAssignment.objects.filter(
    id__in=[8, 47, 48, 49, 50]
).select_related('subject')

marks_sample = [44, 46, 41, 47, 42]

for idx, asg in enumerate(target_assignments):
    # Assessment ഉണ്ടാക്കുന്നു (ആദ്യം DRAFT ആയി സേവ് ചെയ്യുന്നു)
    assessment, _ = Assessment.objects.get_or_create(
        assignment=asg,
        title=f"{asg.subject.name} - Mid Term Exam",
        defaults={
            'assessment_type': 'MIDTERM',
            'max_marks': 50,
            'pass_marks': 20,
            'assessment_date': date(2026, 9, 25),
            'status': Assessment.Status.DRAFT
        }
    )

    # അസസ്സ്മെന്റ് LOCKED ആണെങ്കിൽ മാർക്ക് സേവ് ചെയ്യാൻ താൽക്കാലികമായി DRAFT ആക്കുന്നു
    if assessment.status == Assessment.Status.LOCKED:
        assessment.status = Assessment.Status.DRAFT
        assessment.save()

    # മാർക്ക് സേവ് ചെയ്യുന്നു
    mark_val = Decimal(str(marks_sample[idx % len(marks_sample)]))
    sm, _ = StudentMark.objects.update_or_create(
        assessment=assessment,
        enrollment=enrollment,
        defaults={
            'marks_obtained': mark_val,
            'is_absent': False,
            'remarks': 'Consistent performance'
        }
    )

    # മാർക്ക് രേഖപ്പെടുത്തിയ ശേഷം അസസ്സ്മെന്റ് LOCKED ആക്കുന്നു
    assessment.status = Assessment.Status.LOCKED
    assessment.save()

    print(f"   Saved mark {sm.marks_obtained}/50 for {asg.subject.name}")

print("\nSUCCESS: All internal assessment marks inserted and locked!")