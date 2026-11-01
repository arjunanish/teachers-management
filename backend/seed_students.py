import os
import django
from datetime import date

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from django.contrib.auth import get_user_model
from django.db import transaction
from academics.models import AcademicClass, Department, Course
from students.models import StudentMaster, StudentAcademicEnrollment
from faculty.models import TeacherProfile, ClassTeacherAssignment

User = get_user_model()

def run():
    print("Starting update for BCA 2025-28 Batch...")

    # 1. BCA ഡിപ്പാർട്ട്മെന്റും കോഴ്സും കണ്ടെത്തുന്നു
    bca_dept = Department.objects.filter(name__icontains='BCA').first() or Department.objects.filter(code__icontains='BCA').first()
    bca_course = Course.objects.filter(code__icontains='BCA').first() or Course.objects.filter(name__icontains='BCA').first()

    # 2. BCA 2nd Year (2025-28) ക്ലാസ്സ് കണ്ടെത്തുന്നു അല്ലെങ്കിൽ നിർമ്മിക്കുന്നു
    target_class = AcademicClass.objects.filter(
        name__icontains='BCA',
        year_number=2
    ).first()

    if not target_class:
        target_class = AcademicClass.objects.filter(name__icontains='BCA').first()

    # ക്ലാസ്സ് ഇതുവരെ ഇല്ലെങ്കിൽ പുതിയത് ഉണ്ടാക്കുന്നു
    if not target_class:
        target_class = AcademicClass.objects.create(
            name="BCA 2nd Year (2025-2028)",
            year_number=2,
            course=bca_course,
            department=bca_dept,
            is_active=True
        )

    print(f"Target Class confirmed: {target_class}")

    # 3. റഹ്മ ടീച്ചറെ ഈ BCA ക്ലാസ്സിലേക്ക് ക്ലാസ് ടീച്ചറായി അസൈൻ ചെയ്യുന്നു
    rahman_profile = (
        TeacherProfile.objects.filter(user__first_name__icontains='Rahma').first() or 
        TeacherProfile.objects.filter(user__username__icontains='rahma').first()
    )

    if rahman_profile:
        target_class.class_teacher = rahman_profile
        target_class.save()
        ClassTeacherAssignment.objects.update_or_create(
            academic_class=target_class,
            defaults={'faculty': rahman_profile.user}
        )
        print(f"Class Teacher Linked: {rahman_profile.user.get_full_name() or rahman_profile.user.username}")

    # 4. വിദ്യാർത്ഥികളുടെ വിവരങ്ങൾ
    students_data = [
        ("Abhinav R. S", "7182", "Kollam"),
        ("Abhiram.B. A", "7209", "Chathannoor"),
        ("Abijith. B", "7150", "Kottarakkara"),
        ("Abin Thwalib. S", "7282", "Paravur"),
        ("Adithya Ajay", "7305", "Kundara"),
        ("Afsana N S", "7118", "Karunagappally"),
        ("Akash B", "7112", "Kollam"),
        ("Alan.A", "7341", "Anchal"),
        ("Aleena N V", "7137", "Punalur"),
        ("Alfiya A T", "7100", "Chathannoor"),
        ("Al Safa Biji", "7061", "Oyoor"),
        ("Anamika R M", "7052", "Kollam"),
        ("Anand Anil", "7139", "Kottarakkara"),
        ("Anaswar. B", "7247", "Kundara"),
        ("Angith Krishnan", "7222", "Paravur"),
        ("Ansaf Sulaiman", "7177", "Karunagappally"),
        ("Anu. B", "7106", "Kollam"),
        ("Anurag J B", "7121", "Chathannoor"),
        ("Aparna A", "7183", "Punalur"),
        ("Ardra T", "7046", "Anchal"),
        ("Arjun A", "7140", "Kollam"),
        ("Aswanth Krishna", "7095", "Kottarakkara"),
        ("Divya Bharathi", "7125", "Paravur"),
        ("Farhan Najumudeen", "7299", "Karunagappally"),
        ("Gowri Sankar S", "7114", "Kollam"),
        ("Haris Muhammed M", "7284", "Chathannoor"),
        ("Midhun Sunil", "7074", "Kundara"),
        ("Muhammad Bilal N", "7212", "Karunagappally"),
        ("Muhammad Ramees D", "7165", "Paravur"),
        ("Muhammed Asif. S", "7202", "Kollam"),
        ("N.Afsal Ahammad", "7283", "Oyoor"),
        ("Naishana. S", "7198", "Chathannoor"),
        ("Neeraj. R", "7053", "Kottarakkara"),
        ("Nikhil S", "7203", "Kollam"),
        ("Parvathy. S", "7186", "Kundara"),
        ("Pranav P V", "7057", "Punalur"),
        ("Pranav R", "7163", "Anchal"),
        ("Reveen. J", "7215", "Paravur"),
        ("Salin R D", "7040", "Kollam"),
        ("Sanjai. R", "7237", "Karunagappally"),
        ("Sanoop S. R", "7048", "Chathannoor"),
        ("Shahna. Z", "7148", "Oyoor"),
        ("Sharon Symon", "7210", "Kollam"),
        ("Shifana S", "7159", "Kundara"),
        ("Soubhagya. S.S", "7070", "Kottarakkara"),
        ("Sreerang. S", "7146", "Paravur"),
        ("Sreya S Kumar", "7278", "Punalur"),
        ("Suhail N S", "7191", "Karunagappally"),
        ("Suhana", "7162", "Chathannoor"),
        ("V S Abhishek", "7240", "Kollam"),
    ]

    adm_numbers = [item[1] for item in students_data]

    with transaction.atomic():
        # 5. മുമ്പ് തെറ്റായി ചെയ്ത എൻറോൾമെന്റുകൾ നീക്കം ചെയ്യുന്നു
        deleted_count, _ = StudentAcademicEnrollment.objects.filter(
            student__admission_number__in=adm_numbers
        ).exclude(academic_class=target_class).delete()

        print(f"Removed {deleted_count} previous incorrect enrollments.")

        # 6. വിദ്യാർത്ഥികളെ പുതിയ BCA ക്ലാസ്സിലേക്ക് എൻറോൾ ചെയ്യുന്നു
        count = 0
        for idx, (name, adm_no, place) in enumerate(students_data, start=1):
            clean_username = f"std_{adm_no}"
            email = f"{clean_username}@chmm.edu"
            student_phone = f"9847{idx:06d}"
            parent_phone = f"9447{idx:06d}"
            roll_no = f"{idx:02d}"
            reg_no = f"REG{adm_no}"

            user, _ = User.objects.get_or_create(
                username=clean_username,
                defaults={
                    'first_name': name,
                    'email': email,
                    'role': 'STUDENT',
                    'phone_number': student_phone,
                    'is_active': True
                }
            )
            if not user.password:
                user.set_password(f"Student@{adm_no}")
                user.save()

            student, _ = StudentMaster.objects.update_or_create(
                admission_number=adm_no,
                defaults={
                    'user': user,
                    'register_number': reg_no,
                    'department': bca_dept,
                    'emergency_contact': parent_phone,
                    'academic_status': 'ACTIVE',
                    'admission_date': date(2025, 6, 1),
                    'date_of_birth': date(2005, 1, 1),
                }
            )

            # BCA 2nd Year ക്ലാസ്സിലേക്ക് ചേർക്കുന്നു
            StudentAcademicEnrollment.objects.update_or_create(
                student=student,
                academic_class=target_class,
                defaults={
                    'roll_number': roll_no,
                    'status': 'ENROLLED'
                }
            )
            count += 1

    print(f"\n>>> Success! {count} students moved and enrolled into {target_class} for Rahma teacher! <<<\n")

if __name__ == '__main__':
    run()