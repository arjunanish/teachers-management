import os
import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from pathlib import Path

print("=== 1. CHECKING IMPORTS IN students/views.py ===")
views_path = Path("students/views.py")
content = views_path.read_text(encoding="utf-8")

imports_to_check = ['transaction', 'timezone', 'CourseBasket', 'CourseBasketItem', 'StudentAcademicEnrollment', 'StudentSubjectEnrollment']
for item in imports_to_check:
    print(f" - {item}:", "FOUND" if item in content else "MISSING!")

print("\n=== 2. CHECKING students/urls.py ROUTING ===")
urls_path = Path("students/urls.py")
if urls_path.exists():
    print(urls_path.read_text(encoding="utf-8"))
else:
    print("students/urls.py not found")

print("\n=== 3. TESTING API ENDPOINT DIRECTLY ===")
try:
    from accounts.models import CustomUser
    from students.models import StudentAcademicEnrollment
    from students.views import StudentSubjectEnrollmentViewSet
    from rest_framework.test import APIRequestFactory, force_authenticate

    u = CustomUser.objects.filter(username__icontains='daniya').first()
    enr = StudentAcademicEnrollment.objects.filter(student__user__first_name__icontains='sana').first() or StudentAcademicEnrollment.objects.first()

    factory = APIRequestFactory()
    
    # Test GET registration-config
    req_get = factory.get(f'/api/v1/students/course-registration/registration-config/?enrollment_id={enr.id}')
    force_authenticate(req_get, user=u)
    view_get = StudentSubjectEnrollmentViewSet.as_view({'get': 'registration_config'})
    res_get = view_get(req_get)
    print("GET registration_config Status:", res_get.status_code)
    if res_get.status_code != 200:
        print("GET Data/Error:", res_get.data)

    # Test POST save-student-registration
    req_post = factory.post('/api/v1/students/course-registration/save-student-registration/', {
        'enrollment_id': enr.id,
        'student_id': enr.student.id,
        'selected_item_ids': [16, 10, 17] # Core php, java, c++
    }, format='json')
    force_authenticate(req_post, user=u)
    view_post = StudentSubjectEnrollmentViewSet.as_view({'post': 'save_student_registration'})
    res_post = view_post(req_post)
    print("POST save_student_registration Status:", res_post.status_code)
    print("POST Data/Response:", res_post.data)

except Exception as e:
    import traceback
    print("EXCEPTION OCCURRED:")
    traceback.print_exc()