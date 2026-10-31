from pathlib import Path
import re

views_path = Path("students/views.py")
content = views_path.read_text(encoding="utf-8")

# 1. StudentMasterViewSet-ൽ teacher_update ആക്ഷൻ ചേർക്കുന്നു
teacher_update_code = '''
    @action(detail=True, methods=['patch', 'put'], url_path='teacher-update')
    def teacher_update(self, request, pk=None):
        student = self.get_object()
        user = request.user
        
        # Security Guard: Only Class Teacher of this student (or Admin/HOD) can edit
        is_admin = user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]
        is_teacher = False
        if user.role == CustomUser.Role.TEACHER:
            teacher_prof = getattr(user, 'teacher_profile', None)
            if teacher_prof:
                is_teacher = AcademicClass.objects.filter(
                    class_teacher=teacher_prof,
                    student_roster__student=student,
                    student_roster__status='ENROLLED'
                ).exists()

        if not (is_admin or is_teacher):
            raise PermissionDenied("You can only edit profiles of students in your assigned class.")

        data = request.data
        # 1. Update Student User Fields
        s_user = student.user
        if 'phone' in data:
            if hasattr(s_user, 'phone_number'):
                s_user.phone_number = data['phone']
        if 'email' in data and data['email']:
            s_user.email = data['email']
        s_user.save()

        # 2. Update Student Master Fields
        if 'emergency_contact' in data:
            student.emergency_contact = data['emergency_contact']
        if 'date_of_birth' in data and data['date_of_birth']:
            student.date_of_birth = data['date_of_birth']
        student.save()

        # 3. Update Guardian Profile if provided
        guardian_data = data.get('guardian')
        if guardian_data and isinstance(guardian_data, dict):
            link = ParentStudentLink.objects.filter(student=student).first()
            if link and link.parent and link.parent.user:
                p_user = link.parent.user
                if 'name' in guardian_data and guardian_data['name']:
                    names = guardian_data['name'].split(' ', 1)
                    p_user.first_name = names[0]
                    p_user.last_name = names[1] if len(names) > 1 else ''
                if 'email' in guardian_data and guardian_data['email']:
                    p_user.email = guardian_data['email']
                if 'phone' in guardian_data and hasattr(p_user, 'phone_number'):
                    p_user.phone_number = guardian_data['phone']
                p_user.save()

                if 'relationship' in guardian_data:
                    link.relationship_type = guardian_data['relationship']
                    link.save()
                if 'phone' in guardian_data:
                    link.parent.alternate_phone = guardian_data['phone']
                    link.parent.save()

        return Response({"detail": "Student profile updated successfully."}, status=status.HTTP_200_OK)
'''

# 2. StudentSubjectEnrollmentViewSet-ൽ teacher_allocate ആക്ഷൻ ചേർക്കുന്നു
teacher_allocate_code = '''
    @action(detail=False, methods=['post'], url_path='teacher-allocate')
    def teacher_allocate(self, request):
        user = request.user
        teacher = getattr(user, 'teacher_profile', None)
        if not teacher and user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            raise PermissionDenied("Teacher profile authorization required.")

        student_id = request.data.get('student_id')
        enrollment_id = request.data.get('enrollment_id')
        basket_item_id = request.data.get('basket_item_id')
        action_type = request.data.get('action', 'ASSIGN') # 'ASSIGN' or 'WITHDRAW'

        enrollment = None
        if enrollment_id:
            enrollment = StudentAcademicEnrollment.objects.filter(id=enrollment_id).first()
        elif student_id:
            enrollment = StudentAcademicEnrollment.objects.filter(student_id=student_id, status='ENROLLED').first()

        if not enrollment:
            return Response({"detail": "Active academic enrollment not found for this student."}, status=status.HTTP_404_NOT_FOUND)

        # Check teacher owns this class
        if user.role == CustomUser.Role.TEACHER:
            if enrollment.academic_class.class_teacher_id != teacher.id:
                raise PermissionDenied("You can only manage course allocations for your assigned class.")

        item = CourseBasketItem.objects.filter(id=basket_item_id).first()
        if not item:
            return Response({"detail": "Course basket item not found."}, status=status.HTTP_404_NOT_FOUND)

        now = timezone.now()
        with transaction.atomic():
            if action_type == 'WITHDRAW':
                reg = StudentSubjectEnrollment.objects.filter(
                    student_academic_enrollment=enrollment,
                    course_basket_item=item
                ).first()
                if reg:
                    reg.status = StudentSubjectEnrollment.Status.WITHDRAWN
                    reg.dropped_at = now
                    reg.save()
                return Response({"detail": f"Successfully withdrawn from {item.subject.name}."}, status=status.HTTP_200_OK)
            else:
                reg, created = StudentSubjectEnrollment.objects.update_or_create(
                    student_academic_enrollment=enrollment,
                    course_basket_item=item,
                    defaults={
                        'status': StudentSubjectEnrollment.Status.REGISTERED,
                        'registered_at': now,
                        'dropped_at': None
                    }
                )
                return Response({"detail": f"Successfully registered for {item.subject.name}."}, status=status.HTTP_200_OK)
'''

# 3. StudentAcademicEnrollmentViewSet-ൽ withdraw_student ആക്ഷൻ ചേർക്കുന്നു
withdraw_student_code = '''
    @action(detail=False, methods=['post'], url_path='withdraw-student')
    def withdraw_student(self, request):
        user = request.user
        teacher = getattr(user, 'teacher_profile', None)
        if not teacher and user.role not in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            raise PermissionDenied("Teacher profile authorization required.")

        enrollment_id = request.data.get('enrollment_id')
        student_id = request.data.get('student_id')
        reason = request.data.get('reason', 'Dropped from class by Class Teacher')

        enrollment = None
        if enrollment_id:
            enrollment = StudentAcademicEnrollment.objects.filter(id=enrollment_id).first()
        elif student_id:
            enrollment = StudentAcademicEnrollment.objects.filter(student_id=student_id, status='ENROLLED').first()

        if not enrollment:
            return Response({"detail": "Active enrollment not found."}, status=status.HTTP_404_NOT_FOUND)

        if user.role == CustomUser.Role.TEACHER:
            if enrollment.academic_class.class_teacher_id != teacher.id:
                raise PermissionDenied("You can only drop students from your assigned class.")

        # Soft Delete / Mark as WITHDRAWN so history is preserved
        enrollment.status = StudentAcademicEnrollment.EnrollmentStatus.WITHDRAWN
        enrollment.save(update_fields=['status', 'updated_at'])

        return Response({
            "detail": f"Student {enrollment.student.user.get_full_name()} has been successfully withdrawn from {enrollment.academic_class}."
        }, status=status.HTTP_200_OK)
'''

# Append actions to appropriate viewsets
if "def teacher_update(" not in content:
    pattern = r"(class StudentMasterViewSet\(viewsets\.ModelViewSet\):[\s\S]*?)(?=\nclass |\Z)"
    match = re.search(pattern, content)
    if match:
        body = match.group(1)
        content = content.replace(body, body + "\n" + teacher_update_code)

if "def teacher_allocate(" not in content:
    pattern = r"(class StudentSubjectEnrollmentViewSet\(viewsets\.ModelViewSet\):[\s\S]*?)(?=\nclass |\Z)"
    match = re.search(pattern, content)
    if match:
        body = match.group(1)
        content = content.replace(body, body + "\n" + teacher_allocate_code)

if "def withdraw_student(" not in content:
    pattern = r"(class StudentAcademicEnrollmentViewSet\(viewsets\.ModelViewSet\):[\s\S]*?)(?=\nclass |\Z)"
    match = re.search(pattern, content)
    if match:
        body = match.group(1)
        content = content.replace(body, body + "\n" + withdraw_student_code)

views_path.write_text(content, encoding="utf-8")
print("SUCCESS: Attached teacher_update, teacher_allocate, and withdraw_student actions to students/views.py!")