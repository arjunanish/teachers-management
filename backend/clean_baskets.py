from academics.models import CourseBasket, CourseBasketItem, Subject
from django.apps import apps
from django.db import transaction

TA = apps.get_model("faculty", "TeacherAssignment")

with transaction.atomic():
    b14 = CourseBasket.objects.filter(id=14).first()
    if b14:
        b14.name = "Semester 5 basket - 2024 scheme"
        if hasattr(b14, "curriculum_scheme"):
            b14.curriculum_scheme = "2024 scheme"
        b14.save()

    b14_item_ids = list(CourseBasketItem.objects.filter(course_basket_id=14).values_list("id", flat=True))
    b14_sub_ids = list(CourseBasketItem.objects.filter(course_basket_id=14).values_list("subject_id", flat=True))

    # ബാസ്കറ്റ് 14 ഒഴികെയുള്ളവ നീക്കം ചെയ്യുന്നു
    TA.objects.exclude(course_basket_item_id__in=b14_item_ids).delete()
    CourseBasketItem.objects.exclude(id__in=b14_item_ids).delete()
    CourseBasket.objects.exclude(id=14).delete()
    Subject.objects.exclude(id__in=b14_sub_ids).delete()

print("Cleanup Complete!")
print("Remaining Baskets:", list(CourseBasket.objects.values("id", "name", "semester_number")))
print("Remaining subjects in Basket 14:", CourseBasketItem.objects.filter(course_basket_id=14).count())
