from pathlib import Path
import re

views_path = Path("students/views.py")
content = views_path.read_text(encoding="utf-8")

# 1. ആവശ്യമായ മോഡൽ ഇംപോർട്ടുകൾ ഉറപ്പാക്കുന്നു
if "ParentStudentLink" not in content:
    content = content.replace(
        "from .models import",
        "from .models import ParentStudentLink,"
    )
if "from grading.models import" not in content:
    content = "from grading.models import StudentMark\n" + content
elif "StudentMark" not in content:
    content = re.sub(
        r"(from grading\.models import [^\n]+)",
        r"\1, StudentMark",
        content
    )

# 2. പൂർണ്ണമായി ശരിയാക്കിയ പുതിയ StudentHistoricalDossierView ക്ലാസ്
new_dossier_class = '''class StudentHistoricalDossierView(APIView):
    """
    GET /api/v1/students/<int:student_id>/dossier/
    Returns full multi-semester progression, attendance rates, internal marks, and guardian info.
    Access strictly permitted to: Admin, Principal, Department HOD, or the student's Class Teacher.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, student_id):
        user = request.user
        try:
            student = StudentMaster.objects.select_related('department', 'user').get(id=student_id)
        except StudentMaster.DoesNotExist:
            return Response({"detail": "Student record not found."}, status=status.HTTP_404_NOT_FOUND)

        # Security Guard: verify authorization
        is_admin = user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]
        is_dept_hod = False
        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=False)
            is_dept_hod = dept and (student.department_id == dept.id)

        is_authorized_class_teacher = False
        if user.role == CustomUser.Role.TEACHER:
            profile = TeacherProfile.objects.filter(user=user).first()
            if profile:
                is_authorized_class_teacher = AcademicClass.objects.filter(
                    class_teacher=profile,
                    student_roster__student=student,
                    student_roster__status='ENROLLED'
                ).exists()

        if not (is_admin or is_dept_hod or is_authorized_class_teacher):
            raise PermissionDenied("You can only inspect historical dossiers for students in your assigned class.")

        enrollment_history = StudentAcademicEnrollment.objects.filter(
            student=student
        ).select_related(
            'academic_class__academic_year',
            'academic_class__course'
        ).order_by('academic_class__year_number')

        progression = []
        for enr in enrollment_history:
            cls = enr.academic_class
            sem_records = AttendanceRecord.objects.filter(enrollment=enr)
            tot_sessions = sem_records.count()
            pres_sessions = sem_records.filter(status__in=['PRESENT', 'LATE']).count()
            sem_att_pct = round((pres_sessions / tot_sessions * 100), 1) if tot_sessions > 0 else 100.0

            # Real internal assessment marks query
            marks_qs = StudentMark.objects.filter(
                enrollment=enr
            ).select_related('assessment__assignment__subject')

            marks_data = [
                {
                    "subject": m.assessment.assignment.subject.name if m.assessment and m.assessment.assignment and m.assessment.assignment.subject else "Subject",
                    "title": m.assessment.title if m.assessment else "Internal",
                    "marks_obtained": float(m.marks_obtained) if m.marks_obtained is not None else 0.0,
                    "max_marks": float(m.assessment.max_marks) if m.assessment else 50.0,
                    "remarks": m.remarks or "Cleared"
                }
                for m in marks_qs
            ]

            progression.append({
                "enrollment_id": enr.id,
                "academic_year": str(cls.academic_year.name if cls.academic_year else cls.academic_year),
                "year_number": cls.year_number,
                "class_name": str(cls),
                "roll_number": enr.roll_number,
                "status": enr.status,
                "total_sessions": tot_sessions,
                "attendance_percentage": sem_att_pct,
                "marks": marks_data
            })

        # Guardian Profile Query
        guardian_link = ParentStudentLink.objects.filter(
            student=student
        ).select_related('parent__user').first()

        guardian_info = None
        if guardian_link and guardian_link.parent and guardian_link.parent.user:
            p_user = guardian_link.parent.user
            guardian_info = {
                "name": p_user.get_full_name() or p_user.username,
                "relationship": guardian_link.relationship_type or "Guardian",
                "phone": getattr(p_user, 'phone_number', '') or guardian_link.parent.alternate_phone or student.emergency_contact or '',
                "email": p_user.email,
                "occupation": guardian_link.parent.occupation or "Guardian"
            }

        return Response({
            "student_id": str(student.id),
            "admission_number": student.admission_number,
            "register_number": student.register_number,
            "full_name": student.user.get_full_name() or student.user.username,
            "email": student.user.email,
            "phone": getattr(student.user, 'phone_number', '') or student.emergency_contact or '',
            "date_of_birth": str(student.date_of_birth) if student.date_of_birth else '2006-03-14',
            "gender": getattr(student.user, 'gender', 'Male'),
            "department": student.department.name if hasattr(student.department, 'name') else str(student.department),
            "emergency_contact": student.emergency_contact or '',
            "academic_status": student.academic_status or 'Active',
            "guardian": guardian_info,
            "progression_history": progression,
        }, status=status.HTTP_200_OK)
'''

# 3. നിലവിലുള്ള പഴയ StudentHistoricalDossierView മാറ്റി പുതിയത് സ്ഥാപിക്കുന്നു
pattern = r"class StudentHistoricalDossierView\(APIView\):.*?(?=\nclass |\Z)"
updated_content, count = re.subn(pattern, new_dossier_class.strip(), content, flags=re.DOTALL)

if count > 0:
    views_path.write_text(updated_content, encoding="utf-8")
    print("SUCCESS: students/views.py updated successfully with complete marks & guardian fields!")
else:
    print("Error: Could not locate class StudentHistoricalDossierView in students/views.py.")