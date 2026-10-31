import os
from datetime import timedelta
import django

# Setup Django environment
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from django.utils import timezone
from accounts.models import CustomUser
from academics.models import (
    Department,
    Subject,
    AcademicClass,
    AcademicYear,
    CourseBasket,
    CourseBasketItem,
    Course,
)
from faculty.models import TeacherProfile, TeacherAssignment

print("Starting FYUGP data seeding...")

# 0. Active Academic Year
current_ay = (
    AcademicYear.objects.filter(is_current=True).first()
    or AcademicYear.objects.first()
)

# Detect if CourseBasket uses DateField or DateTimeField
field_type = CourseBasket._meta.get_field('registration_start').get_internal_type()
if field_type == 'DateField':
    reg_start = timezone.localdate()
    reg_end = timezone.localdate() + timedelta(days=180)
else:
    reg_start = timezone.now()
    reg_end = timezone.now() + timedelta(days=180)

today_date = timezone.localdate()

# -----------------------------------------------------------------------------
# 1. External Departments (For S1-S3 Minor / MDC Multi-Disciplinary Choices)
# -----------------------------------------------------------------------------
dept_data = [
    ('Physics', 'PHY', 'PHY101', 'Applied Physics & Sensors', 'PHY102', 'Green Energy & Solar Tech'),
    ('Commerce', 'COM', 'COM101', 'Principles of Management', 'COM102', 'E-Commerce & Digital Marketing'),
    ('Mathematics', 'MAT', 'MAT101', 'Discrete Mathematics & Graph Theory', 'MAT102', 'Applied Statistics & Probability'),
    ('English', 'ENG', 'ENG101', 'Professional & Technical Communication', 'ENG102', 'Media Studies & Content Writing'),
]

for d_name, d_code, p1_code, p1_name, p2_code, p2_name in dept_data:
    dept, _ = Department.objects.get_or_create(code=d_code, defaults={'name': d_name, 'is_active': True})
    course, _ = Course.objects.get_or_create(
        code=f'B.{d_code}', 
        defaults={'name': f'Bachelor of {d_name}', 'department': dept, 'total_semesters': 8}
    )
    
    # Faculty for external department
    u, _ = CustomUser.objects.get_or_create(
        username=f'faculty_{d_code.lower()}', 
        defaults={
            'email': f'{d_code.lower()}@college.edu', 
            'role': 'TEACHER', 
            'account_status': 'ACTIVE', 
            'first_name': f'Prof. {d_name}'
        }
    )
    t_prof, _ = TeacherProfile.objects.get_or_create(
        user=u, 
        defaults={'employee_id': f'EMP-{d_code}-01', 'department': dept, 'qualification': 'M.Phil / Ph.D', 'is_active': True}
    )
    
    # Minor & MDC Subjects
    s1, _ = Subject.objects.get_or_create(
        code=p1_code, 
        defaults={'name': p1_name, 'credits': 4, 'course': course, 'semester_number': 1}
    )
    s2, _ = Subject.objects.get_or_create(
        code=p2_code, 
        defaults={'name': p2_name, 'credits': 3, 'course': course, 'semester_number': 1}
    )
    
    # Class & Basket for S1-S3 cohorts
    for yr in [1, 2]:
        ac_defaults = {'is_active': True}
        if current_ay:
            ac_defaults['academic_year'] = current_ay
            
        ac, _ = AcademicClass.objects.get_or_create(course=course, year_number=yr, defaults=ac_defaults)
        
        b, _ = CourseBasket.objects.get_or_create(
            academic_class=ac, 
            defaults={
                'semester_number': yr * 2 - 1, 
                'is_active': True,
                'registration_start': reg_start,
                'registration_end': reg_end
            }
        )
        
        item1, _ = CourseBasketItem.objects.get_or_create(
            course_basket=b, 
            subject=s1, 
            defaults={'paper_type': 'MINOR', 'is_active': True}
        )
        item2, _ = CourseBasketItem.objects.get_or_create(
            course_basket=b, 
            subject=s2, 
            defaults={'paper_type': 'MDC', 'is_active': True}
        )
        
        TeacherAssignment.objects.get_or_create(
            teacher=t_prof, 
            academic_class=ac, 
            subject=s1, 
            defaults={'course_basket_item': item1, 'is_active': True, 'assigned_date': today_date}
        )
        TeacherAssignment.objects.get_or_create(
            teacher=t_prof, 
            academic_class=ac, 
            subject=s2, 
            defaults={'course_basket_item': item2, 'is_active': True, 'assigned_date': today_date}
        )

# -----------------------------------------------------------------------------
# 2. BCA S5 Clean Basket (All 6 Subjects in BCA Dept - Core + Electives)
# -----------------------------------------------------------------------------
bca_dept = Department.objects.filter(code__icontains='BCA').first() or Department.objects.first()
bca_course = Course.objects.filter(department=bca_dept).first()
bca_s5_class = AcademicClass.objects.filter(course__department=bca_dept, year_number=3).first()

if bca_s5_class:
    bca_basket, _ = CourseBasket.objects.get_or_create(
        academic_class=bca_s5_class, 
        defaults={
            'semester_number': 5, 
            'is_active': True,
            'registration_start': reg_start,
            'registration_end': reg_end
        }
    )
    
    bca_papers = [
        ('BCA501', 'PHP & Modern Web Applications', 'CORE', 4),
        ('BCA502', 'Java Enterprise Technologies', 'CORE', 4),
        ('BCA503', 'Database Administration & MySQL', 'CORE', 4),
        ('BCA504', 'Digital Forensics & Incident Response', 'CORE', 4),
        ('BCA505', 'Data Structures & Algorithms in Python', 'CORE', 4),
        ('BCA506A', 'Cybersecurity & Defense Fundamentals', 'ELECTIVE', 4),
        ('BCA506B', 'Cloud Architectures & DevOps', 'ELECTIVE', 4),
    ]
    
    valid_codes = [p[0] for p in bca_papers]
    for old_item in bca_basket.items.exclude(subject__code__in=valid_codes):
        old_item.is_active = False
        old_item.save(update_fields=['is_active'])
    
    t_bca = TeacherProfile.objects.filter(department=bca_dept).first()
    
    for code, name, ptype, cr in bca_papers:
        sub, _ = Subject.objects.get_or_create(
            code=code, 
            defaults={'name': name, 'credits': cr, 'course': bca_course, 'semester_number': 5}
        )
        c_item, _ = CourseBasketItem.objects.get_or_create(
            course_basket=bca_basket, 
            subject=sub, 
            defaults={'paper_type': ptype, 'is_active': True}
        )
        if not c_item.is_active:
            c_item.is_active = True
            c_item.save(update_fields=['is_active'])

        if t_bca:
            TeacherAssignment.objects.get_or_create(
                teacher=t_bca, 
                academic_class=bca_s5_class, 
                subject=sub, 
                defaults={'course_basket_item': c_item, 'is_active': True, 'assigned_date': today_date}
            )

print("=== FYUGP DEPARTMENTS & S5 BASKET SEEDED SUCCESSFULLY ===")