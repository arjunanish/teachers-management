import os
import django
import traceback

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment
from academics.models import CourseBasketItem
from rest_framework.test import APIClient
from accounts.models import CustomUser

print("=== 1. CHECKING BSC ITEMS IN DATABASE ===")
bsc_items = list(CourseBasketItem.objects.filter(
    course_basket__academic_class__course__department__code__in=['BSC', 'BSC1122']
).values('id', 'paper_type', 'subject__name'))
for bi in bsc_items:
    print(f" - ID: {bi['id']} | Type: {bi['paper_type']} | Subject: {bi['subject__name']}")

enr = StudentAcademicEnrollment.objects.filter(student__user__first_name__icontains='sana').first() or StudentAcademicEnrollment.objects.first()
print(f"\nTarget Student: {enr.student.user.get_full_name()} (Enrollment ID: {enr.id})")

print("\n=== 2. TESTING DIRECT MODEL CREATION WITH BSC ITEM ===")
if bsc_items:
    item_obj = CourseBasketItem.objects.get(id=bsc_items[0]['id'])
    try:
        obj, created = StudentSubjectEnrollment.objects.update_or_create(
            student_academic_enrollment=enr,
            course_basket_item=item_obj,
            defaults={'status': StudentSubjectEnrollment.Status.REGISTERED}
        )
        print(f"Direct Creation SUCCESS! Enrollment Item ID: {obj.id}")
    except Exception as e:
        print("Direct Creation FAILED with exception:")
        traceback.print_exc()

print("\n=== 3. TESTING API ENDPOINT VIA APICLIENT (FULL PACKAGE) ===")
u = CustomUser.objects.filter(username__icontains='daniya').first()
client = APIClient()
client.force_authenticate(user=u)

# Full package: BCA core (16, 10, 17) + BCA elective (11) + BSC minors & mdc
full_items = [16, 10, 17, 11] + [bi['id'] for bi in bsc_items]
payload = {
    'enrollment_id': enr.id,
    'student_id': enr.student.id,
    'selected_item_ids': full_items
}

# Test with trailing slash
res_slash = client.post('/api/v1/students/course-registration/save-student-registration/', payload, format='json')
print(f"POST with slash (/) -> Status: {res_slash.status_code}")
if res_slash.status_code != 200:
    print("Response data:", getattr(res_slash, 'data', res_slash.content))

# Test without trailing slash
res_noslash = client.post('/api/v1/students/course-registration/save-student-registration', payload, format='json')
print(f"POST without slash -> Status: {res_noslash.status_code}")