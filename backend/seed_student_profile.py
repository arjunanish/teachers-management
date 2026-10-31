import os
import django
from datetime import date

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from accounts.models import CustomUser
from students.models import StudentMaster, StudentAcademicEnrollment, ParentProfile, ParentStudentLink
from faculty.models import TeacherAssignment
from grading.models import Assessment, StudentMark

# 1. നിഖിൽ രാജ് എന്ന വിദ്യാർത്ഥിയെ കണ്ടെത്തുന്നു
st = StudentMaster.objects.filter(admission_number='BCA24101').first()
if not st:
    print("Error: Student BCA24101 not found.")
    exit(1)

print(f"Configuring complete profile for: {st.user.get_full_name()} ({st.admission_number})")

# 2. വ്യക്തിഗത വിവരങ്ങൾ അപ്ഡേറ്റ് ചെയ്യുന്നു
st.date_of_birth = date(2006, 3, 14)
st.emergency_contact = '+91 94470 22001'
st.academic_status = 'REGULAR'
st.save()

u = st.user
if hasattr(u, 'phone_number'):
    u.phone_number = '+91 98470 12001'
    u.save()

# 3. രക്ഷിതാവിന്റെ പ്രൊഫൈൽ (Parent Profile & Link) ഉണ്ടാക്കുന്നു
p_user, _ = CustomUser.objects.get_or_create(
    username='reshmi_parent',
    defaults={
        'first_name': 'Reshmi',
        'last_name': 'V C',
        'email': 'reshmi.vc@gmail.com',
        'role': 'PARENT' if hasattr(CustomUser, 'Role') else 'PARENT'
    }
)
if hasattr(p_user, 'phone_number'):
    p_user.phone_number = '+91 94470 22001'
    p_user.save()

parent_prof, _ = ParentProfile.objects.get_or_create(
    user=p_user,
    defaults={
        'occupation': 'Government Employee',
        'alternate_phone': '+91 94470 22002'
    }
)

ParentStudentLink.objects.update_or_create(
    student=st,
    defaults={
        'parent': parent_prof,
        'relationship_type': 'MOTHER',
        'is_primary_contact': True
    }
)
print("Parent / Guardian profile linked successfully.")

# 4. അസൈൻമെന്റുകളും ഇന്റേണൽ മാർക്കുകളും (Assessments & Marks) നൽകുന്നു
enr = StudentAcademicEnrollment.objects.filter(student=st, status='ENROLLED').first()
if enr:
    assignments = TeacherAssignment.objects.filter(academic_class=enr.academic_class)
    sample_marks = [42, 44, 39, 46, 48]

    for idx, asg in enumerate(assignments[:5]):
        assessment, _ = Assessment.objects.get_or_create(
            assignment=asg,
            title=f"{asg.subject.name} - Mid Term Exam",
            defaults={
                'assessment_type': 'INTERNAL_EXAM',
                'max_marks': 50,
                'pass_marks': 20,
                'assessment_date': date(2026, 9, 25),
                'status': 'PUBLISHED'
            }
        )
        StudentMark.objects.update_or_create(
            assessment=assessment,
            enrollment=enr,
            defaults={
                'marks_obtained': sample_marks[idx % len(sample_marks)],
                'is_absent': False,
                'remarks': 'Good continuous performance.'
            }
        )
    print(f"Created real internal assessment marks for enrollment ID {enr.id}.")

print("ALL SEED DATA INSERTED SUCCESSFULLY!")