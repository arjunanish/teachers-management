import os

with open('backend/academics/views.py', 'r', encoding='utf-8') as f:
    text = f.read()

# 1. Add APIView import if missing
if 'from rest_framework.views import APIView' not in text:
    text = 'from rest_framework.views import APIView\n' + text

# 2. Update save_cohort_package validation
old_alloc = '''        if not isinstance(allocations, list) or len(allocations) != 6:

            return Response(

                {"detail": f"Cohort package requires exactly 6 subjects. Received {len(allocations)}."},

                status=status.HTTP_400_BAD_REQUEST

            )'''

new_alloc = '''        required_count = getattr(basket, 'required_courses_count', 6) or 6

        if not isinstance(allocations, list) or len(allocations) != required_count:

            return Response(

                {"detail": f"You can only select exactly {required_count} subjects for this semester basket."},

                status=status.HTTP_400_BAD_REQUEST

            )'''

assert old_alloc in text, 'old_alloc not found in text!'
text = text.replace(old_alloc, new_alloc, 1)

# 3. Add required_courses_count to by_context
old_by_ctx = '''        data['has_existing_allocation'] = len(allocated_items) > 0

        return Response(data, status=status.HTTP_200_OK)'''

new_by_ctx = '''        data['has_existing_allocation'] = len(allocated_items) > 0
        data['required_courses_count'] = getattr(basket, 'required_courses_count', 6) or 6

        return Response(data, status=status.HTTP_200_OK)'''

assert old_by_ctx in text, 'old_by_ctx not found in text!'
text = text.replace(old_by_ctx, new_by_ctx, 1)

# 4. Add DepartmentPapersView at end of file
dept_view_code = '''

class DepartmentPapersView(APIView):
    """
    GET /api/v1/academics/department-papers/?department_id=<id>&semester=<sem>&stream=<MINOR_1|MINOR_2|MDC>
    Returns strictly segregated papers for a given department, semester, and stream.
    """
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        dept_id = request.query_params.get('department_id')
        sem_param = request.query_params.get('semester')
        raw_stream = request.query_params.get('stream', '')
        stream = raw_stream.upper().strip().replace(' ', '_')

        if not dept_id:
            return Response({"detail": "department_id is required."}, status=status.HTTP_400_BAD_REQUEST)

        dept = Department.objects.filter(id=dept_id, is_active=True).first()
        if not dept:
            return Response({"detail": "Department not found or inactive."}, status=status.HTTP_404_NOT_FOUND)

        sem_int = None
        if sem_param and str(sem_param).isdigit():
            sem_int = int(sem_param)

        def get_teacher_name(b_item):
            from faculty.models import TeacherAssignment
            assign = TeacherAssignment.objects.filter(
                course_basket_item=b_item, is_active=True
            ).select_related('teacher__user').first()
            if not assign and b_item.subject_id:
                assign = TeacherAssignment.objects.filter(
                    subject=b_item.subject, is_active=True
                ).select_related('teacher__user').first()
            if assign and assign.teacher and getattr(assign.teacher, 'user', None):
                u = assign.teacher.user
                return f"{u.first_name} {u.last_name}".strip() or u.username
            return "Faculty Assigned"

        if stream in ['MINOR_1', 'MINOR1', 'MINOR']:
            valid_types = [CourseBasketItem.PaperType.MINOR_1, 'MINOR 1', 'MINOR_1', CourseBasketItem.PaperType.MINOR, 'MINOR']
            exclude_types = [CourseBasketItem.PaperType.MINOR_2, 'MINOR 2', 'MINOR_2', 'CORE', 'ELECTIVE', 'MDC', 'VAC', 'SEC', 'AEC', 'PRACTICAL', 'FOUNDATION']
        elif stream in ['MINOR_2', 'MINOR2']:
            valid_types = [CourseBasketItem.PaperType.MINOR_2, 'MINOR 2', 'MINOR_2']
            exclude_types = [CourseBasketItem.PaperType.MINOR_1, 'MINOR 1', 'MINOR_1', CourseBasketItem.PaperType.MINOR, 'MINOR', 'CORE', 'ELECTIVE', 'MDC', 'VAC', 'SEC', 'AEC', 'PRACTICAL', 'FOUNDATION']
        elif stream in ['MDC']:
            valid_types = [CourseBasketItem.PaperType.MDC, 'MDC']
            exclude_types = ['CORE', 'ELECTIVE', 'MINOR', 'MINOR 1', 'MINOR_1', 'MINOR 2', 'MINOR_2', 'VAC', 'SEC', 'AEC', 'PRACTICAL', 'FOUNDATION']
        else:
            return Response({"detail": f"Invalid stream '{stream}'. Must be one of MINOR_1, MINOR_2, MDC."}, status=status.HTTP_400_BAD_REQUEST)

        items_qs = CourseBasketItem.objects.filter(
            is_active=True
        ).filter(
            Q(course_basket__academic_class__course__department=dept) |
            Q(subject__course__department=dept)
        ).filter(
            paper_type__in=valid_types
        ).exclude(
            paper_type__in=exclude_types
        ).select_related('subject', 'course_basket')

        if sem_int:
            sem_items = items_qs.filter(course_basket__semester_number=sem_int)
            if sem_items.exists():
                items_qs = sem_items

        papers = []
        seen_subject_ids = set()

        for it in items_qs:
            sub = it.subject
            if not sub or sub.id in seen_subject_ids:
                continue
            papers.append({
                "id": it.id,
                "basket_item_id": it.id,
                "item_id": str(it.id),
                "subject_id": sub.id,
                "code": sub.code,
                "name": sub.name,
                "paper_type": it.paper_type,
                "credits": getattr(sub, 'credits', 3) or 3,
                "department_id": dept.id,
                "department_name": dept.name,
                "faculty_name": get_teacher_name(it)
            })
            seen_subject_ids.add(sub.id)

        # Language Department MDC subjects
        if stream == 'MDC' and (getattr(dept, 'is_language_department', False) or 'language' in dept.name.lower()):
            lang_subs = Subject.objects.filter(
                course__department=dept,
                is_active=True
            ).select_related('course__department')
            if sem_int:
                sem_lang = lang_subs.filter(semester_number=sem_int)
                if sem_lang.exists():
                    lang_subs = sem_lang
            for lsub in lang_subs:
                if lsub.id not in seen_subject_ids:
                    existing_item = CourseBasketItem.objects.filter(subject=lsub, is_active=True).first()
                    item_id = existing_item.id if existing_item else None
                    papers.append({
                        "id": item_id,
                        "basket_item_id": item_id,
                        "item_id": str(item_id) if item_id else "",
                        "subject_id": lsub.id,
                        "code": lsub.code,
                        "name": lsub.name,
                        "paper_type": "MDC",
                        "credits": getattr(lsub, 'credits', 3) or 3,
                        "department_id": dept.id,
                        "department_name": dept.name,
                        "faculty_name": "Language Faculty"
                    })
                    seen_subject_ids.add(lsub.id)

        return Response({
            "department_id": dept.id,
            "department_name": dept.name,
            "department_code": dept.code,
            "semester": sem_int,
            "stream": stream,
            "count": len(papers),
            "papers": papers
        }, status=status.HTTP_200_OK)
'''

text = text + dept_view_code

with open('backend/academics/views.py', 'w', encoding='utf-8') as f:
    f.write(text)

print('Successfully patched backend/academics/views.py')

