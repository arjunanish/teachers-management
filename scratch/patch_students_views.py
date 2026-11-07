with open('backend/students/views.py', 'r', encoding='utf-8') as f:
    text = f.read()

old_section = '''        # 9. Build Eligible Non-Cognate Departments for Minor Streams (STRICT MINOR FILTER)
        VALID_MINOR_TYPES = [
            CourseBasketItem.PaperType.MINOR,
            CourseBasketItem.PaperType.MINOR_1,
            CourseBasketItem.PaperType.MINOR_2,
            'MINOR', 'MINOR 1', 'MINOR_1', 'MINOR 2', 'MINOR_2'
        ]

        eligible_departments = []
        other_departments = Department.objects.filter(is_active=True).exclude(
            Q(code__in=excluded_dept_terms) | Q(name__in=excluded_dept_terms)
        ).order_by('name')

        for d in other_departments:
            dept_papers = []

            # Query external department's active course baskets
            # STRICT FILTER: paper_type must be strictly in VALID_MINOR_TYPES!
            # Under NO circumstances should Core, Major, or non-minor papers be exposed!
            dept_basket_items = CourseBasketItem.objects.filter(
                course_basket__academic_class__course__department=d,
                course_basket__is_active=True,
                paper_type__in=VALID_MINOR_TYPES,
                is_active=True
            ).select_related('subject', 'course_basket')

            sem_items = dept_basket_items.filter(course_basket__semester_number=semester_int)
            if not sem_items.exists():
                sem_items = dept_basket_items

            seen_sub_ids = set()
            for dit in sem_items:
                sub = dit.subject
                if not sub or sub.id in seen_sub_ids:
                    continue
                dept_papers.append({
                    "item_id": str(dit.id),
                    "basket_item_id": str(dit.id),
                    "code": sub.code,
                    "name": sub.name,
                    "paper_type": 'MINOR',
                    "credits": sub.credits or 4,
                    "faculty_name": get_teacher_name_for_item(dit),
                    "department_id": d.id,
                    "department_name": d.name
                })
                seen_sub_ids.add(sub.id)

            if dept_papers:
                eligible_departments.append({
                    "department_id": d.id,
                    "department_code": d.code,
                    "department_name": d.name,
                    "papers": dept_papers
                })'''

new_section = '''        # 9. Build Segregated Minor 1, Minor 2 & MDC Department Offerings
        MINOR_1_TYPES = [
            CourseBasketItem.PaperType.MINOR_1, 'MINOR 1', 'MINOR_1',
            CourseBasketItem.PaperType.MINOR, 'MINOR'
        ]
        MINOR_2_TYPES = [
            CourseBasketItem.PaperType.MINOR_2, 'MINOR 2', 'MINOR_2'
        ]
        MDC_TYPES = [
            CourseBasketItem.PaperType.MDC, 'MDC'
        ]
        EXCLUDE_TYPES = ['CORE', 'ELECTIVE', 'VAC', 'SEC', 'AEC', 'PRACTICAL', 'FOUNDATION']

        eligible_departments = []
        minor_1_departments = []
        minor_2_departments = []
        mdc_departments = []

        other_departments = Department.objects.filter(is_active=True).exclude(
            Q(code__in=excluded_dept_terms) | Q(name__in=excluded_dept_terms)
        ).order_by('name')

        for d in other_departments:
            dept_basket_items = CourseBasketItem.objects.filter(
                Q(course_basket__academic_class__course__department=d) | Q(subject__course__department=d),
                course_basket__is_active=True,
                is_active=True
            ).select_related('subject', 'course_basket')

            sem_items = dept_basket_items.filter(course_basket__semester_number=semester_int)
            if not sem_items.exists():
                sem_items = dept_basket_items

            m1_papers = []
            m2_papers = []
            mdc_dept_papers = []
            all_dept_papers = []

            # M1 items
            seen_m1 = set()
            for it in sem_items.filter(paper_type__in=MINOR_1_TYPES).exclude(paper_type__in=MINOR_2_TYPES + EXCLUDE_TYPES):
                sub = it.subject
                if sub and sub.id not in seen_m1:
                    item_dict = {
                        "item_id": str(it.id),
                        "basket_item_id": str(it.id),
                        "subject_id": sub.id,
                        "code": sub.code,
                        "name": sub.name,
                        "paper_type": it.paper_type,
                        "credits": sub.credits or 3,
                        "faculty_name": get_teacher_name_for_item(it),
                        "department_id": d.id,
                        "department_name": d.name
                    }
                    m1_papers.append(item_dict)
                    all_dept_papers.append(item_dict)
                    seen_m1.add(sub.id)

            # M2 items
            seen_m2 = set()
            for it in sem_items.filter(paper_type__in=MINOR_2_TYPES).exclude(paper_type__in=['MINOR 1', 'MINOR_1'] + EXCLUDE_TYPES):
                sub = it.subject
                if sub and sub.id not in seen_m2:
                    item_dict = {
                        "item_id": str(it.id),
                        "basket_item_id": str(it.id),
                        "subject_id": sub.id,
                        "code": sub.code,
                        "name": sub.name,
                        "paper_type": it.paper_type,
                        "credits": sub.credits or 3,
                        "faculty_name": get_teacher_name_for_item(it),
                        "department_id": d.id,
                        "department_name": d.name
                    }
                    m2_papers.append(item_dict)
                    all_dept_papers.append(item_dict)
                    seen_m2.add(sub.id)

            # MDC items for this department
            seen_mdc = set()
            for it in sem_items.filter(paper_type__in=MDC_TYPES).exclude(paper_type__in=EXCLUDE_TYPES):
                sub = it.subject
                if sub and sub.id not in seen_mdc:
                    item_dict = {
                        "item_id": str(it.id),
                        "basket_item_id": str(it.id),
                        "subject_id": sub.id,
                        "code": sub.code,
                        "name": sub.name,
                        "paper_type": "MDC",
                        "credits": sub.credits or 3,
                        "faculty_name": get_teacher_name_for_item(it),
                        "department_id": d.id,
                        "department_name": d.name
                    }
                    mdc_dept_papers.append(item_dict)
                    all_dept_papers.append(item_dict)
                    seen_mdc.add(sub.id)

            # If language department, also gather language subjects for MDC
            if getattr(d, 'is_language_department', False) or 'language' in d.name.lower():
                lang_subs = Subject.objects.filter(course__department=d, is_active=True).select_related('course__department')
                if semester_int:
                    sem_lang = lang_subs.filter(semester_number=semester_int)
                    if sem_lang.exists():
                        lang_subs = sem_lang
                for lsub in lang_subs:
                    if lsub.id not in seen_mdc:
                        existing_item = CourseBasketItem.objects.filter(subject=lsub, is_active=True).first()
                        item_id = existing_item.id if existing_item else None
                        item_dict = {
                            "item_id": str(item_id) if item_id else "",
                            "basket_item_id": str(item_id) if item_id else "",
                            "subject_id": lsub.id,
                            "code": lsub.code,
                            "name": lsub.name,
                            "paper_type": "MDC",
                            "credits": lsub.credits or 3,
                            "faculty_name": "Language Faculty",
                            "department_id": d.id,
                            "department_name": d.name
                        }
                        mdc_dept_papers.append(item_dict)
                        seen_mdc.add(lsub.id)

            if m1_papers:
                minor_1_departments.append({
                    "department_id": d.id,
                    "department_code": d.code,
                    "department_name": d.name,
                    "papers": m1_papers
                })
            if m2_papers:
                minor_2_departments.append({
                    "department_id": d.id,
                    "department_code": d.code,
                    "department_name": d.name,
                    "papers": m2_papers
                })
            if mdc_dept_papers:
                mdc_departments.append({
                    "department_id": d.id,
                    "department_code": d.code,
                    "department_name": d.name,
                    "papers": mdc_dept_papers
                })
            if all_dept_papers:
                eligible_departments.append({
                    "department_id": d.id,
                    "department_code": d.code,
                    "department_name": d.name,
                    "papers": all_dept_papers
                })'''

assert old_section in text, "old_section not found in backend/students/views.py!"
text = text.replace(old_section, new_section, 1)

old_resp = '''        return Response({
            "is_senior": False,
            "is_junior_basket": True,
            "semester": semester_int,
            "class_name": str(acad_class),
            "department_name": student_dept.name if student_dept else "",
            "available_papers": all_available_papers,
            "core_papers": core_papers,
            "eligible_departments": eligible_departments,
            "mdc_papers": mdc_language_pool,
            "already_registered_ids": already_registered_ids,
            "required_count": required_count
        }, status=status.HTTP_200_OK)'''

new_resp = '''        return Response({
            "is_senior": False,
            "is_junior_basket": True,
            "semester": semester_int,
            "class_name": str(acad_class),
            "department_name": student_dept.name if student_dept else "",
            "available_papers": all_available_papers,
            "core_papers": core_papers,
            "eligible_departments": eligible_departments,
            "minor_1_departments": minor_1_departments,
            "minor_2_departments": minor_2_departments,
            "mdc_departments": mdc_departments,
            "mdc_papers": mdc_language_pool,
            "already_registered_ids": already_registered_ids,
            "required_count": required_count
        }, status=status.HTTP_200_OK)'''

assert old_resp in text, "old_resp not found in backend/students/views.py!"
text = text.replace(old_resp, new_resp, 1)

with open('backend/students/views.py', 'w', encoding='utf-8') as f:
    f.write(text)

print("Successfully patched backend/students/views.py")

