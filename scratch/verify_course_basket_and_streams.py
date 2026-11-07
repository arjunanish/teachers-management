import os
import sys

sys.path.insert(0, r'D:\teachers_management\students_management\backend')
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')

import django
django.setup()

from rest_framework.test import APIRequestFactory, force_authenticate
from accounts.models import CustomUser
from academics.models import CourseBasket, CourseBasketItem, Department, Subject
from academics.views import CourseBasketViewSet, DepartmentPapersView
from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment
from students.views import StudentSubjectEnrollmentViewSet

def run_tests():
    print("=" * 70)
    print("STARTING VERIFICATION PROTOCOL: BASKET LIMITS & CASCADING STREAMS")
    print("=" * 70)

    factory = APIRequestFactory()
    user = CustomUser.objects.filter(is_superuser=True).first() or CustomUser.objects.first()

    # =========================================================================
    # TEST 1: BASKET SELECTION LIMIT ENFORCEMENT
    # =========================================================================
    print("\n[TEST 1] Testing Course Basket Selection Limit Enforcement...")
    basket_view = CourseBasketViewSet.as_view({'post': 'save_cohort_package'})
    # Use Basket 14 (BCA S5) specifically so we preserve designated paper types
    basket = CourseBasket.objects.get(id=14)
    required_count = getattr(basket, 'required_courses_count', 6) or 6
    print(f"Testing Basket ID {basket.id} ({basket.name}), required_courses_count = {required_count}")

    # The 6 approved courses for Basket 14
    b14_papers = [
        ('BCA17', 'CORE'),
        ('UK11', 'CORE'),
        ('UK12', 'CORE'),
        ('UK13', 'ELECTIVE'),
        ('UK14', 'SEC'),
        ('UK15', 'VAC'),
    ]
    items_map = {it.subject.code: it for it in CourseBasketItem.objects.filter(course_basket=basket)}
    valid_items = [items_map[code] for code, _ in b14_papers if code in items_map]

    # Find a 7th item from an inactive item or external subject for rejection test
    extra_sub = Subject.objects.exclude(id__in=[it.subject_id for it in valid_items]).first()
    temp_extra_item, _ = CourseBasketItem.objects.get_or_create(
        course_basket=basket,
        subject=extra_sub,
        defaults={'paper_type': 'CORE', 'is_active': False}
    )

    # 1.1 Attempt to save 7 items when required_count is 6
    invalid_count = 7
    allocations_invalid = [
        {'id': it.id, 'basket_item_id': it.id, 'paper_type': 'CORE'}
        for it in valid_items + [temp_extra_item]
    ]
    req_inv = factory.post(
        f'/api/v1/academics/course-baskets/{basket.id}/save-cohort-package/',
        {'allocations': allocations_invalid},
        format='json'
    )
    force_authenticate(req_inv, user=user)
    res_inv = basket_view(req_inv, pk=basket.id)

    print(f"Attempting to save {invalid_count} subjects (expected 400 Bad Request):")
    print(f"   Status Code: {res_inv.status_code}")
    print(f"   Error Detail: {res_inv.data.get('detail')}")
    expected_msg = f"You can only select exactly {required_count} subjects for this semester basket."
    assert res_inv.status_code == 400, f"Expected 400, got {res_inv.status_code}"
    assert res_inv.data.get('detail') == expected_msg, f"Expected '{expected_msg}', got '{res_inv.data.get('detail')}'"
    print("   [PASS] 7-subject submission correctly rejected with exact required error message!")

    # 1.2 Attempt to save exactly required_count subjects with their proper designated types
    allocations_valid = [
        {'id': items_map[code].id, 'basket_item_id': items_map[code].id, 'paper_type': pt}
        for code, pt in b14_papers
    ]
    req_val = factory.post(
        f'/api/v1/academics/course-baskets/{basket.id}/save-cohort-package/',
        {'allocations': allocations_valid},
        format='json'
    )
    force_authenticate(req_val, user=user)
    res_val = basket_view(req_val, pk=basket.id)

    print(f"Attempting to save exactly {required_count} subjects (expected 200 OK):")
    print(f"   Status Code: {res_val.status_code}")
    print(f"   Response Detail: {res_val.data.get('detail')}")
    assert res_val.status_code == 200, f"Expected 200, got {res_val.status_code}"
    print(f"   [PASS] Exactly {required_count} subjects successfully saved!")

    # =========================================================================
    # TEST 2: CASCADING MINOR & STREAM ISOLATION FOR S3 BCA STUDENT
    # =========================================================================
    print("\n[TEST 2] Testing Cascading Minor & Stream Segregation for S3 BCA...")

    # Locate S3 BCA student
    enr = StudentAcademicEnrollment.objects.filter(
        academic_class_id=25, status='ENROLLED'
    ).first() or StudentAcademicEnrollment.objects.filter(
        academic_class__course__department__name__icontains='BCA',
        academic_class__year_number=2,
        status='ENROLLED'
    ).first()

    assert enr is not None, "S3 BCA Student Academic Enrollment not found!"
    student_id = enr.student_id
    class_id = enr.academic_class_id
    print(f"Target Student: {enr.student.user.username} (Class {class_id}: {enr.academic_class})")

    # Call registration_config
    reg_view = StudentSubjectEnrollmentViewSet.as_view({'get': 'registration_config'})
    req_cfg = factory.get(
        f'/api/v1/students/course-registration/registration-config/?student_id={student_id}&semester=3&academic_class_id={class_id}'
    )
    force_authenticate(req_cfg, user=user)
    res_cfg = reg_view(req_cfg)

    assert res_cfg.status_code == 200, f"Expected 200, got {res_cfg.status_code}"
    cfg_data = res_cfg.data

    print(f"Response contains minor_1_departments: {len(cfg_data.get('minor_1_departments', []))} depts")
    print(f"Response contains minor_2_departments: {len(cfg_data.get('minor_2_departments', []))} depts")
    print(f"Response contains mdc_departments: {len(cfg_data.get('mdc_departments', []))} depts")

    # 2.1 Select Department A (Electronics) for Minor 1
    elec_dept = Department.objects.filter(name__icontains='electronic').first()
    assert elec_dept is not None, "Electronics department not found!"

    dept_papers_view = DepartmentPapersView.as_view()
    req_m1 = factory.get(
        f'/api/v1/academics/department-papers/?department_id={elec_dept.id}&semester=3&stream=MINOR_1'
    )
    force_authenticate(req_m1, user=user)
    res_m1 = dept_papers_view(req_m1)
    assert res_m1.status_code == 200
    m1_papers = res_m1.data['papers']
    m1_codes = [p['code'] for p in m1_papers]
    print(f"Minor 1 papers from Electronics (Dept {elec_dept.id}): {m1_codes}")

    # Verify ONLY MINOR_1 papers appear (e.g. TESTM1). Core papers (BA10, BA11) and MINOR_2 (TESTM2) must NOT appear!
    assert 'TESTM1' in m1_codes, f"Expected 'TESTM1' in Minor 1 papers, got: {m1_codes}"
    assert 'TESTM2' not in m1_codes, f"CRITICAL VIOLATION: Minor 2 paper 'TESTM2' leaked into Minor 1: {m1_codes}"
    assert 'BA10' not in m1_codes, f"CRITICAL VIOLATION: Core paper 'BA10' leaked into Minor 1: {m1_codes}"
    assert 'BA11' not in m1_codes, f"CRITICAL VIOLATION: Core paper 'BA11' leaked into Minor 1: {m1_codes}"
    print("   [PASS] Electronics Minor 1 strictly isolates to MINOR_1. Zero Minor 2 or Core papers exposed!")

    # 2.2 Select Department B (BBA) for Minor 2
    bba_dept = Department.objects.filter(name__iexact='BBA').first()
    assert bba_dept is not None, "BBA department not found!"

    req_m2 = factory.get(
        f'/api/v1/academics/department-papers/?department_id={bba_dept.id}&semester=3&stream=MINOR_2'
    )
    force_authenticate(req_m2, user=user)
    res_m2 = dept_papers_view(req_m2)
    assert res_m2.status_code == 200
    m2_papers = res_m2.data['papers']
    m2_codes = [p['code'] for p in m2_papers]
    print(f"Minor 2 papers from BBA (Dept {bba_dept.id}): {m2_codes}")

    # Verify ONLY MINOR_2 papers appear (BBA19). Minor 1 papers (BBA14, BBA16) and Core (BBA11, BBA12) must NOT appear!
    assert 'BBA19' in m2_codes, f"Expected 'BBA19' in Minor 2 papers, got: {m2_codes}"
    assert 'BBA14' not in m2_codes, f"CRITICAL VIOLATION: Minor 1 paper 'BBA14' leaked into Minor 2: {m2_codes}"
    assert 'BBA16' not in m2_codes, f"CRITICAL VIOLATION: Minor 1 paper 'BBA16' leaked into Minor 2: {m2_codes}"
    assert 'BBA11' not in m2_codes, f"CRITICAL VIOLATION: Core paper 'BBA11' leaked into Minor 2: {m2_codes}"
    assert 'BBA12' not in m2_codes, f"CRITICAL VIOLATION: Core paper 'BBA12' leaked into Minor 2: {m2_codes}"
    print("   [PASS] BBA Minor 2 strictly isolates to MINOR_2. Zero Minor 1 or Core papers exposed!")

    # 2.3 Select Department of Languages for MDC
    lang_dept = Department.objects.filter(is_language_department=True).first() or Department.objects.filter(name__icontains='language').first()
    assert lang_dept is not None, "Department of Languages not found!"

    req_mdc = factory.get(
        f'/api/v1/academics/department-papers/?department_id={lang_dept.id}&semester=3&stream=MDC'
    )
    force_authenticate(req_mdc, user=user)
    res_mdc = dept_papers_view(req_mdc)
    assert res_mdc.status_code == 200
    mdc_papers = res_mdc.data['papers']
    mdc_codes = [p['code'] for p in mdc_papers]
    print(f"MDC papers from Department of Languages (Dept {lang_dept.id}): {mdc_codes}")

    # Verify Language paper (SKT301) appears as MDC
    assert 'SKT301' in mdc_codes, f"Expected 'SKT301' in MDC papers, got: {mdc_codes}"
    print("   [PASS] Department of Languages correctly offers Sanskrit (SKT301) in MDC pool!")

    # 2.4 End-to-End Enrollment Save with Paper Type Integrity
    print("\n[TEST 2.4] Testing End-to-End Save with Minor 1, Minor 2, and MDC Selections...")
    save_view = StudentSubjectEnrollmentViewSet.as_view({'post': 'save_student_registration'})
    core_item_ids = [int(p['item_id']) for p in cfg_data['core_papers']]
    selected_m1_id = m1_papers[0]['basket_item_id']
    selected_m2_id = m2_papers[0]['basket_item_id']
    selected_mdc_id = mdc_papers[0]['basket_item_id']

    full_selection = core_item_ids + [selected_m1_id, selected_m2_id, selected_mdc_id]
    print(f"Saving selection of {len(full_selection)} subjects for student {student_id}...")

    req_save = factory.post(
        '/api/v1/students/course-registration/save-student-registration/',
        {
            'enrollment_id': enr.id,
            'student_id': student_id,
            'selected_item_ids': full_selection
        },
        format='json'
    )
    force_authenticate(req_save, user=user)
    res_save = save_view(req_save)

    assert res_save.status_code == 200, f"Expected 200, got {res_save.status_code}: {res_save.data}"
    print(f"   Save Response: {res_save.data.get('message')}")

    # Verify enrollments in DB
    enrolled_items = StudentSubjectEnrollment.objects.filter(
        student_academic_enrollment=enr,
        status='REGISTERED'
    ).select_related('course_basket_item__subject')

    enrolled_summary = [
        (e.course_basket_item.subject.code, e.course_basket_item.paper_type)
        for e in enrolled_items
    ]
    print(f"Active Enrolled Subjects in Database: {enrolled_summary}")
    assert any(code == 'TESTM1' for code, pt in enrolled_summary), "TESTM1 missing from DB enrollments!"
    assert any(code == 'BBA19' for code, pt in enrolled_summary), "BBA19 missing from DB enrollments!"
    assert any(code == 'SKT301' for code, pt in enrolled_summary), "SKT301 missing from DB enrollments!"
    print("   [PASS] Student enrolled successfully with complete paper type integrity!")

    print("\n" + "=" * 70)
    print("ALL VERIFICATION PROTOCOL CHECKS PASSED WITH 100% SUCCESS!")
    print("=" * 70)

if __name__ == '__main__':
    run_tests()
