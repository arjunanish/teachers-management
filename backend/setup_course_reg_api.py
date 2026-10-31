from pathlib import Path
import re

views_path = Path("students/views.py")
content = views_path.read_text(encoding="utf-8")

# Registration Config & Bulk Save endpoints
new_endpoints_code = '''
    @action(detail=False, methods=['get'], url_path='registration-config')
    def registration_config(self, request):
        """
        Returns Own Dept (Core/Elective) and Cross-Dept (Minor/MDC) options
        specifically excluding the student's own department from Minor/MDC choices.
        """
        student_id = request.query_params.get('student_id')
        enrollment_id = request.query_params.get('enrollment_id')

        enrollment = None
        if enrollment_id:
            enrollment = StudentAcademicEnrollment.objects.filter(id=enrollment_id).first()
        elif student_id:
            enrollment = StudentAcademicEnrollment.objects.filter(student_id=student_id, status='ENROLLED').first()

        if not enrollment:
            return Response({"detail": "Active academic enrollment not found."}, status=status.HTTP_404_NOT_FOUND)

        student_dept = enrollment.academic_class.course.department
        semester = enrollment.academic_class.semester_number if hasattr(enrollment.academic_class, 'semester_number') else 5

        # 1. Own Department Basket (Core & Elective)
        own_basket = CourseBasket.objects.filter(
            academic_class__course__department=student_dept,
            semester_number=semester,
            is_active=True
        ).first()

        own_core = []
        own_elective = []
        if own_basket:
            for item in own_basket.items.filter(is_active=True).select_related('subject'):
                item_data = {
                    'item_id': item.id,
                    'subject_id': item.subject.id,
                    'name': item.subject.name,
                    'code': item.subject.code,
                    'credits': item.subject.credits,
                    'paper_type': item.paper_type
                }
                if item.paper_type == 'CORE':
                    own_core.append(item_data)
                elif item.paper_type == 'ELECTIVE':
                    own_elective.append(item_data)

        # 2. External Departments for Minor 1, Minor 2, and MDC (Strictly excluding student's own department)
        external_baskets = CourseBasket.objects.filter(
            semester_number=semester,
            is_active=True
        ).exclude(
            academic_class__course__department=student_dept
        ).select_related('academic_class__course__department')

        external_departments = []
        for b in external_baskets:
            dept = b.academic_class.course.department
            minors = []
            mdcs = []
            for item in b.items.filter(is_active=True).select_related('subject'):
                item_data = {
                    'item_id': item.id,
                    'subject_id': item.subject.id,
                    'name': item.subject.name,
                    'code': item.subject.code,
                    'credits': item.subject.credits,
                    'paper_type': item.paper_type
                }
                if item.paper_type == 'MINOR':
                    minors.append(item_data)
                elif item.paper_type == 'MDC':
                    mdcs.append(item_data)

            external_departments.append({
                'department_id': dept.id,
                'department_name': dept.name,
                'department_code': dept.code,
                'basket_id': b.id,
                'basket_name': b.name,
                'minors': minors,
                'mdcs': mdcs
            })

        # 3. Current active registrations for this student
        active_regs = StudentSubjectEnrollment.objects.filter(
            student_academic_enrollment=enrollment,
            status=StudentSubjectEnrollment.Status.REGISTERED
        ).values_list('course_basket_item_id', flat=True)

        return Response({
            'student_id': enrollment.student.id,
            'enrollment_id': enrollment.id,
            'student_name': enrollment.student.user.get_full_name(),
            'roll_number': enrollment.roll_number,
            'admission_number': enrollment.student.admission_number,
            'own_department': {
                'id': student_dept.id,
                'name': student_dept.name,
                'core_papers': own_core,
                'elective_papers': own_elective
            },
            'external_departments': external_departments,
            'currently_registered_item_ids': list(active_regs)
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='save-student-registration')
    def save_student_registration(self, request):
        """
        Saves full course package (Core + Elective + Minor1 + Minor2 + MDC) atomically.
        """
        enrollment_id = request.data.get('enrollment_id')
        student_id = request.data.get('student_id')
        selected_item_ids = request.data.get('selected_item_ids', []) # List of CourseBasketItem IDs

        enrollment = None
        if enrollment_id:
            enrollment = StudentAcademicEnrollment.objects.filter(id=enrollment_id).first()
        elif student_id:
            enrollment = StudentAcademicEnrollment.objects.filter(student_id=student_id, status='ENROLLED').first()

        if not enrollment:
            return Response({"detail": "Active enrollment not found."}, status=status.HTTP_404_NOT_FOUND)

        now = timezone.now()
        with transaction.atomic():
            # Soft withdraw old registrations not in the new selection
            StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment=enrollment
            ).exclude(course_basket_item_id__in=selected_item_ids).update(
                status=StudentSubjectEnrollment.Status.WITHDRAWN,
                dropped_at=now
            )

            # Register/Activate all selected basket items
            for item_id in selected_item_ids:
                item = CourseBasketItem.objects.filter(id=item_id).first()
                if item:
                    StudentSubjectEnrollment.objects.update_or_create(
                        student_academic_enrollment=enrollment,
                        course_basket_item=item,
                        defaults={
                            'status': StudentSubjectEnrollment.Status.REGISTERED,
                            'registered_at': now,
                            'dropped_at': None
                        }
                    )

        return Response({
            "detail": f"Course registration successfully saved for {enrollment.student.user.get_full_name()}."
        }, status=status.HTTP_200_OK)
'''

if "def registration_config(" not in content:
    pattern = r"(class StudentSubjectEnrollmentViewSet\(viewsets\.ModelViewSet\):[\s\S]*?)(?=\nclass |\Z)"
    match = re.search(pattern, content)
    if match:
        body = match.group(1)
        content = content.replace(body, body + "\n" + new_endpoints_code)
        views_path.write_text(content, encoding="utf-8")
        print("SUCCESS: Attached registration_config and save_student_registration to StudentSubjectEnrollmentViewSet!")
    else:
        print("ERROR: Could not locate StudentSubjectEnrollmentViewSet.")
else:
    print("ALREADY EXISTS: registration_config is already in students/views.py.")