with open('scratch/verify_course_basket_and_streams.py', 'r', encoding='utf-8') as f:
    text = f.read()

old_b_select = '''    basket_view = CourseBasketViewSet.as_view({'post': 'save_cohort_package'})
    basket = CourseBasket.objects.filter(is_active=True).first()
    required_count = getattr(basket, 'required_courses_count', 6) or 6
    print(f"Testing Basket ID {basket.id} ({basket.name}), required_courses_count = {required_count}")

    # Fetch available items in this basket
    all_items = list(CourseBasketItem.objects.filter(course_basket=basket))
    if len(all_items) < required_count + 1:
        # Link extra subjects temporarily if needed
        subs = Subject.objects.exclude(id__in=[it.subject_id for it in all_items])[: (required_count + 2)]
        for s in subs:
            it, _ = CourseBasketItem.objects.get_or_create(course_basket=basket, subject=s)
            all_items.append(it)

    # 1.1 Attempt to save 7 items when required_count is 6 (or required_count + 1)
    invalid_count = required_count + 1
    allocations_invalid = [
        {'id': it.id, 'basket_item_id': it.id, 'paper_type': 'CORE'}
        for it in all_items[:invalid_count]
    ]'''

new_b_select = '''    basket_view = CourseBasketViewSet.as_view({'post': 'save_cohort_package'})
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
    ]'''

assert old_b_select in text, "old_b_select not found!"
text = text.replace(old_b_select, new_b_select, 1)

old_valid_alloc = '''    # 1.2 Attempt to save exactly required_count subjects
    allocations_valid = [
        {'id': it.id, 'basket_item_id': it.id, 'paper_type': 'CORE'}
        for it in all_items[:required_count]
    ]'''

new_valid_alloc = '''    # 1.2 Attempt to save exactly required_count subjects with their proper designated types
    allocations_valid = [
        {'id': items_map[code].id, 'basket_item_id': items_map[code].id, 'paper_type': pt}
        for code, pt in b14_papers
    ]'''

assert old_valid_alloc in text, "old_valid_alloc not found!"
text = text.replace(old_valid_alloc, new_valid_alloc, 1)

with open('scratch/verify_course_basket_and_streams.py', 'w', encoding='utf-8') as f:
    f.write(text)

print("Updated verify_course_basket_and_streams.py")

