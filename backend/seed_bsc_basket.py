import os
import django
from datetime import timedelta

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from django.utils import timezone
from academics.models import Department, Course, Subject, CourseBasket, CourseBasketItem, AcademicClass

def seed_bsc():
    # 1. BSC Department
    bsc_dept = Department.objects.filter(code__in=['BSC', 'BSC1122']).first()
    if not bsc_dept:
        bsc_dept = Department.objects.create(name='BSC', code='BSC1122')

    # 2. BSC Course
    bsc_course = Course.objects.filter(department=bsc_dept).first()
    if not bsc_course:
        bsc_course, _ = Course.objects.get_or_create(
            code='BSC_CS',
            department=bsc_dept,
            defaults={'name': 'B.Sc Computer Science'}
        )

    # 3. Existing Academic Year from another active class
    sample_class = AcademicClass.objects.filter(academic_year__isnull=False).first()
    acad_year = sample_class.academic_year if sample_class else None

    # AcademicClass uses 'year_number' (Year 3 for Semester 5)
    bsc_class, _ = AcademicClass.objects.get_or_create(
        course=bsc_course,
        year_number=3,
        defaults={
            'academic_year': acad_year,
            'is_active': True
        }
    )

    # 4. Registration Window Dates (Required by CourseBasket model)
    now = timezone.now()
    reg_start = now - timedelta(days=10)
    reg_end = now + timedelta(days=60)

    # 5. BSC CourseBasket with required dates
    bsc_basket, _ = CourseBasket.objects.get_or_create(
        academic_class=bsc_class,
        semester_number=5,
        defaults={
            'name': 'BSC Semester 5 Basket - 2024 scheme',
            'is_active': True,
            'registration_start': reg_start,
            'registration_end': reg_end
        }
    )

    # 6. Subjects Data (Minor 1, Minor 2, MDC)
    subjects_data = [
        {
            'code': 'BSC501_MIN',
            'name': 'Digital Electronics & Microprocessors',
            'subject_type': 'THEORY',
            'paper_type': 'MINOR',
            'credits': 4
        },
        {
            'code': 'BSC502_MIN',
            'name': 'Applied Mathematics & Statistics',
            'subject_type': 'THEORY',
            'paper_type': 'MINOR',
            'credits': 4
        },
        {
            'code': 'BSC503_MDC',
            'name': 'Sensors and Green Energy',
            'subject_type': 'THEORY',
            'paper_type': 'MDC',
            'credits': 3
        }
    ]

    created_items = []
    for s_info in subjects_data:
        sub, _ = Subject.objects.get_or_create(
            code=s_info['code'],
            defaults={
                'name': s_info['name'],
                'course': bsc_course,
                'semester_number': 5,
                'subject_type': s_info['subject_type'],
                'credits': s_info['credits'],
                'is_active': True
            }
        )
        item, _ = CourseBasketItem.objects.get_or_create(
            course_basket=bsc_basket,
            subject=sub,
            paper_type=s_info['paper_type'],
            defaults={'is_active': True}
        )
        created_items.append((sub.name, s_info['paper_type']))

    print(f"SUCCESS: Seeded {len(created_items)} subjects into {bsc_basket.name}:")
    for name, p_type in created_items:
        print(f" - [{p_type}] {name}")

if __name__ == '__main__':
    seed_bsc()