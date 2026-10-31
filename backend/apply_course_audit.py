from pathlib import Path
import re

views_path = Path("students/views.py")
content = views_path.read_text(encoding="utf-8")

audit_action_code = '''
    @action(detail=False, methods=['get'], url_path='class-audit')
    def class_audit(self, request):
        user = request.user
        if not user or not user.is_authenticated:
            raise PermissionDenied("Authentication required.")

        # Teacher profile lookup
        teacher = TeacherProfile.objects.filter(user=user).first()
        academic_class = None
        if teacher:
            academic_class = AcademicClass.objects.filter(class_teacher=teacher).first()

        if not academic_class and user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return Response(
                {"detail": "You are not assigned as a Class Teacher for any active class."},
                status=status.HTTP_403_FORBIDDEN
            )

        if not academic_class:
            academic_class = AcademicClass.objects.first()

        # 1. Fetch active course baskets and subjects
        baskets = CourseBasket.objects.filter(
            academic_class=academic_class,
            is_active=True
        )
        baskets_data = []
        for b in baskets:
            items = CourseBasketItem.objects.filter(
                course_basket=b,
                is_active=True
            ).select_related('subject')
            baskets_data.append({
                "id": b.id,
                "name": b.name,
                "semester_number": b.semester_number,
                "registration_start": b.registration_start,
                "registration_end": b.registration_end,
                "is_active": b.is_active,
                "available_papers": [
                    {
                        "item_id": it.id,
                        "subject_id": it.subject_id,
                        "subject_name": it.subject.name,
                        "subject_code": it.subject.code,
                        "paper_type": it.paper_type
                    }
                    for it in items
                ]
            })

        # 2. Fetch enrolled students
        enrollments = StudentAcademicEnrollment.objects.filter(
            academic_class=academic_class,
            status='ENROLLED'
        ).select_related('student__user').order_by('roll_number')

        # 3. Fetch registered subjects for these enrollments
        registrations = StudentSubjectEnrollment.objects.filter(
            student_academic_enrollment__in=enrollments
        ).select_related('course_basket_item__subject', 'course_basket_item__course_basket')

        reg_map = {}
        for reg in registrations:
            reg_map.setdefault(reg.student_academic_enrollment_id, []).append({
                "registration_id": reg.id,
                "basket_item_id": reg.course_basket_item_id,
                "subject_name": reg.course_basket_item.subject.name,
                "subject_code": reg.course_basket_item.subject.code,
                "paper_type": reg.course_basket_item.paper_type,
                "basket_name": reg.course_basket_item.course_basket.name,
                "status": reg.status,
                "registered_at": reg.registered_at
            })

        student_roster = []
        for enr in enrollments:
            st = enr.student
            st_regs = reg_map.get(enr.id, [])
            is_completed = len(st_regs) > 0 and any(r['status'] == 'REGISTERED' for r in st_regs)
            student_roster.append({
                "enrollment_id": enr.id,
                "student_id": str(st.id),
                "full_name": st.user.get_full_name() or st.user.username,
                "admission_number": st.admission_number,
                "roll_number": enr.roll_number,
                "email": st.user.email,
                "phone": getattr(st.user, 'phone_number', '') or st.emergency_contact or '',
                "registrations": st_regs,
                "is_completed": is_completed
            })

        total_students = len(student_roster)
        completed_count = sum(1 for s in student_roster if s["is_completed"])
        pending_count = total_students - completed_count

        return Response({
            "class_name": str(academic_class),
            "academic_year": academic_class.academic_year.name if academic_class.academic_year else '',
            "course_name": academic_class.course.name if academic_class.course else '',
            "total_students": total_students,
            "completed_count": completed_count,
            "pending_count": pending_count,
            "baskets": baskets_data,
            "students": student_roster
        }, status=status.HTTP_200_OK)
'''

if "def class_audit(" not in content:
    # StudentSubjectEnrollmentViewSet ക്ലാസിന്റെ അവസാനം ആക്ഷൻ ചേർക്കുന്നു
    target = "class StudentSubjectEnrollmentViewSet(viewsets.ModelViewSet):"
    if target in content:
        # വ്യൂസെറ്റിന്റെ ഉള്ളിലേക്ക് മെത്തേഡ് അറ്റാച്ച് ചെയ്യുന്നു
        pattern = r"(class StudentSubjectEnrollmentViewSet\(viewsets\.ModelViewSet\):[\s\S]*?)(?=\nclass |\Z)"
        match = re.search(pattern, content)
        if match:
            cls_body = match.group(1)
            updated_cls = cls_body + "\n" + audit_action_code
            content = content.replace(cls_body, updated_cls)
            views_path.write_text(content, encoding="utf-8")
            print("SUCCESS: class-audit endpoint attached to StudentSubjectEnrollmentViewSet!")
        else:
            print("Error: Could not locate StudentSubjectEnrollmentViewSet body.")
    else:
        print("Error: StudentSubjectEnrollmentViewSet not found.")
else:
    print("Notice: class-audit endpoint is already present.")