import os
import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from django.db import transaction
from academics.models import Department, Course, Subject, CourseBasket, CourseBasketItem

with transaction.atomic():
    # 1. ബാസ്കറ്റ് 33 എടുക്കുന്നു
    b33 = CourseBasket.objects.get(id=33)

    # 2. ലാംഗ്വേജ് / ഇംഗ്ലീഷ് ഡിപ്പാർട്ട്മെന്റും കോഴ്സും സജ്ജമാക്കുന്നു
    lang_dept = Department.objects.filter(is_language_department=True).first() or \
                Department.objects.filter(name__icontains='Language').first() or \
                Department.objects.filter(name__icontains='English').first() or \
                Department.objects.first()

    print(f"Using Language Department: {lang_dept.name} ({lang_dept.code})")

    lang_course = Course.objects.filter(department=lang_dept).first()
    if not lang_course:
        lang_course = Course.objects.create(
            department=lang_dept,
            name="Common Language Pool",
            code="LANG_POOL",
            is_active=True
        )

    # 3. ജനറൽ ഇംഗ്ലീഷും രണ്ടാം ഭാഷകളും (മലയാളം, ഹിന്ദി, അറബിക്)
    papers = [
        ('ENG101', 'Listening and Speaking Skills', 3, 'AEC'),
        ('MAL101', 'Malayalam Kavitha Mathrukakal', 3, 'SECOND_LANG'),
        ('HIN101', 'Prose and Functional Hindi', 3, 'SECOND_LANG'),
        ('ARB101', 'Communicative Arabic I', 3, 'SECOND_LANG')
    ]

    for code, name, creds, p_type in papers:
        # Subject ക്രിയേറ്റ് അല്ലെങ്കിൽ അപ്ഡേറ്റ് ചെയ്യുന്നു
        sub, _ = Subject.objects.update_or_create(
            code=code,
            defaults={
                'name': name,
                'course': lang_course,
                'credits': creds,
                'semester_number': 1,
                'subject_type': 'THEORY',
                'is_active': True
            }
        )

        # ബാസ്കറ്റ് 33-ലേക്ക് ഘടിപ്പിക്കുന്നു
        item, created = CourseBasketItem.objects.get_or_create(
            course_basket=b33,
            subject=sub,
            defaults={
                'paper_type': p_type,
                'is_active': True
            }
        )
        if not created and (item.paper_type != p_type or not item.is_active):
            item.paper_type = p_type
            item.is_active = True
            item.save(update_fields=['paper_type', 'is_active'])

    print("--- SUCCESS: All Language & English papers injected into Basket 33 ---")
    for it in CourseBasketItem.objects.filter(course_basket=b33):
        print(f"{it.subject.code} | {it.subject.name} | Type: {it.paper_type} | Active: {it.is_active}")