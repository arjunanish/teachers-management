import os
import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from django.db import transaction
from academics.models import AcademicClass, Subject
from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment
from faculty.models import TeacherAssignment

def enroll_subjects():
    print("Enrolling students into their class subjects/basket papers...")
    
    # 1. Get the target BCA classes (e.g., BCA S3 / Class 25 and BCA S5 / Class 13)
    active_classes = AcademicClass.objects.filter(is_active=True)
    
    created_count = 0
    with transaction.atomic():
        for ac in active_classes:
            # Find all subjects taught in this class via TeacherAssignment or Course
            class_subjects = set()
            
            # From Teacher Assignments
            assignments = TeacherAssignment.objects.filter(academic_class=ac)
            for a in assignments:
                if a.subject:
                    class_subjects.add(a.subject)
            
            # If no assignments found, fallback to subjects linked to the class course
            if not class_subjects and ac.course:
                for sub in Subject.objects.filter(course=ac.course):
                    class_subjects.add(sub)
                    
            print(f"Class: {ac} | Subjects found: {[s.code for s in class_subjects]}")
            
            # Enroll all students in these subjects
            enrollments = StudentAcademicEnrollment.objects.filter(academic_class=ac, status='ENROLLED')
            
            for enr in enrollments:
                for subject in class_subjects:
                    _, created = StudentSubjectEnrollment.objects.get_or_create(
                        student_academic_enrollment=enr,
                        subject=subject,
                        defaults={'status': 'ENROLLED'}
                    )
                    if created:
                        created_count += 1

    print(f"\nDone! Created {created_count} subject enrollment entries.")

if __name__ == '__main__':
    enroll_subjects()