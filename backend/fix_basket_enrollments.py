import os
import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from django.db import transaction
from academics.models import AcademicClass
from faculty.models import TeacherAssignment
from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment

def register_basket_papers():
    print("=" * 60)
    print("ENROLLING STUDENTS INTO BASKET PAPERS")
    print("=" * 60)

    # 1. Target the active BCA classes (Class 25 and Class 13)
    classes = AcademicClass.objects.filter(is_active=True)

    # Check actual field names on StudentSubjectEnrollment
    model_fields = {f.name for f in StudentSubjectEnrollment._meta.get_fields() if hasattr(f, 'column')}
    print(f"StudentSubjectEnrollment fields: {sorted(list(model_fields))}")

    total_created = 0

    with transaction.atomic():
        for ac in classes:
            # Collect all course_basket_items mapped to this class
            assignments = TeacherAssignment.objects.filter(
                academic_class=ac,
                course_basket_item__isnull=False
            ).select_related('course_basket_item')

            basket_items = list({a.course_basket_item for a in assignments if a.course_basket_item})
            
            if not basket_items:
                continue

            print(f"\nClass: {ac} (ID {ac.id}) has {len(basket_items)} basket items:")
            for item in basket_items:
                print(f"  -> {item}")

            enrollments = StudentAcademicEnrollment.objects.filter(
                academic_class=ac,
                status='ENROLLED'
            )

            # Determine the matching registered status choice
            status_value = 'REGISTERED'
            if hasattr(StudentSubjectEnrollment, 'Status') and hasattr(StudentSubjectEnrollment.Status, 'REGISTERED'):
                status_value = StudentSubjectEnrollment.Status.REGISTERED
            elif hasattr(StudentSubjectEnrollment, 'Status') and hasattr(StudentSubjectEnrollment.Status, 'ENROLLED'):
                status_value = StudentSubjectEnrollment.Status.ENROLLED

            for enr in enrollments:
                for b_item in basket_items:
                    filter_kwargs = {
                        'student_academic_enrollment': enr,
                        'course_basket_item': b_item,
                    }
                    
                    defaults_dict = {}
                    if 'status' in model_fields:
                        defaults_dict['status'] = status_value

                    obj, created = StudentSubjectEnrollment.objects.update_or_create(
                        **filter_kwargs,
                        defaults=defaults_dict
                    )
                    if created:
                        total_created += 1

    print(f"\nSuccessfully registered {total_created} student basket enrollment records!")
    print("=" * 60)

if __name__ == '__main__':
    register_basket_papers()