import os
import django
from datetime import date

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from django.contrib.auth import get_user_model
from django.db import transaction
from django.apps import apps
from academics.models import AcademicClass, Department, Course, Subject
from students.models import (
    StudentMaster, 
    StudentAcademicEnrollment, 
    StudentSubjectEnrollment,
    StudentLeaveRequest,
    StudentFine
)
from faculty.models import TeacherProfile, ClassTeacherAssignment, TeacherAssignment
from attendance.models import AttendanceSession, AttendanceRecord
from timetable.models import TimetableSlot

User = get_user_model()

def cleanup_and_seed():
    print("=" * 65)
    print(" STARTING COMPLETE CLEANUP & BCA CONFIGURATION")
    print("=" * 65)

    with transaction.atomic():
        # 1. നിലനിർത്തേണ്ട രണ്ട് BCA ക്ലാസുകൾ (Class 13 & Class 25)
        bca_s5_class = AcademicClass.objects.filter(id=13).first()
        bca_s3_class = AcademicClass.objects.filter(id=25).first()

        keep_class_ids = [c.id for c in [bca_s5_class, bca_s3_class] if c]
        print(f"Retaining Target BCA Classes: {keep_class_ids}")

        classes_to_remove = AcademicClass.objects.exclude(id__in=keep_class_ids)

        # 2. നോൺ-BCA ഫാക്കൽറ്റികളെ കണ്ടെത്തുന്നു (HOD അക്കൗണ്ടുകൾ ഒഴിവാക്കില്ല)
        other_faculty = TeacherProfile.objects.exclude(
            department_id=3
        ).exclude(
            user__role='HOD'
        )

        assignments_to_remove = TeacherAssignment.objects.filter(
            academic_class__in=classes_to_remove
        ) | TeacherAssignment.objects.filter(teacher__in=other_faculty)

        print(f"Clearing workloads and assessments for removal...")

        # 3. TeacherAssignment-ലേക്ക് ലിങ്ക് ചെയ്തിട്ടുള്ള assessments & marks ക്ലിയർ ചെയ്യുന്നു
        for model in apps.get_models():
            for f in model._meta.get_fields():
                if f.is_relation and hasattr(f, 'related_model') and f.related_model == TeacherAssignment:
                    try:
                        filter_kwargs = {f"{f.name}__in": assignments_to_remove}
                        deleted_count, _ = model.objects.filter(**filter_kwargs).delete()
                        if deleted_count > 0:
                            print(f"  -> Cleared {deleted_count} records from {model._meta.label}")
                    except Exception:
                        pass

        # 4. ക്ലാസ് ലെവൽ ഡിപെൻഡൻസികൾ ക്ലിയർ ചെയ്യുന്നു
        AttendanceRecord.objects.filter(session__assignment__in=assignments_to_remove).delete()
        AttendanceSession.objects.filter(assignment__in=assignments_to_remove).delete()
        
        StudentFine.objects.filter(enrollment__academic_class__in=classes_to_remove).delete()
        StudentLeaveRequest.objects.filter(enrollment__academic_class__in=classes_to_remove).delete()
        StudentSubjectEnrollment.objects.filter(student_academic_enrollment__academic_class__in=classes_to_remove).delete()
        StudentAcademicEnrollment.objects.filter(academic_class__in=classes_to_remove).delete()

        TimetableSlot.objects.filter(academic_class__in=classes_to_remove).delete()
        assignments_to_remove.delete()
        ClassTeacherAssignment.objects.filter(academic_class__in=classes_to_remove).delete()

        # നോൺ-BCA ക്ലാസുകൾ നീക്കം ചെയ്യുന്നു
        del_classes, _ = classes_to_remove.delete()
        print(f"Deleted {del_classes} non-target academic classes.")

        # 5. നോൺ-BCA ഫാക്കൽറ്റി പ്രൊഫൈലുകൾ നീക്കം ചെയ്യുന്നു (HOD സംരക്ഷിക്കുന്നു)
        faculty_users_to_del = [tp.user for tp in other_faculty if tp.user]
        del_fac, _ = other_faculty.delete()
        for u in faculty_users_to_del:
            u.delete()
        print(f"Cleaned up {del_fac} non-BCA faculty accounts (HODs preserved).")

        # 6. 🔥 എല്ലാ വിദ്യാർത്ഥികളുടെയും department BCA (ID 3)-ലേക്ക് മാറ്റുന്നു
        bca_dept = Department.objects.filter(id=3).first()
        StudentMaster.objects.all().update(department=bca_dept)
        print("Reassigned all students strictly to BCA Department (ID 3).")

        # 7. 🔥 നോൺ-BCA കോഴ്സുകളും (B.PHY, B.COM, B.MAT, B.ENG) സബ്ജക്റ്റുകളും നീക്കം ചെയ്യുന്നു
        courses_to_remove = Course.objects.exclude(department_id__in=[3, 4])
        Subject.objects.filter(course__in=courses_to_remove).delete()
        del_courses, _ = courses_to_remove.delete()
        print(f"Deleted {del_courses} non-BCA courses and their subjects.")

        # 8. നോൺ-BCA ഡിപ്പാർട്ട്മെന്റുകൾ നീക്കം ചെയ്യുന്നു
        del_dept, _ = Department.objects.exclude(id__in=[3, 4]).delete()
        print(f"Deleted {del_dept} non-BCA departments. Retained BCA & HOD departments.")

        # 9. ക്ലാസ് ടീച്ചർ അസൈൻമെന്റുകൾ ഉറപ്പാക്കുന്നു
        # Rahma s -> Class 25 (BCA 2nd Year 2025-2028)
        rahma_user = User.objects.filter(first_name__icontains='Rahma').first() or User.objects.filter(username__icontains='rahma').first()
        if rahma_user and bca_s3_class:
            rahma_profile = TeacherProfile.objects.filter(user=rahma_user).first()
            if rahma_profile:
                bca_s3_class.class_teacher = rahma_profile
                bca_s3_class.save()
            ClassTeacherAssignment.objects.filter(faculty=rahma_user).delete()
            ClassTeacherAssignment.objects.create(
                academic_class=bca_s3_class,
                faculty=rahma_user
            )
            print(f"Rahma s configured as Class Teacher for #{bca_s3_class.id} ({bca_s3_class})")

        # Daniya Jijo -> Class 13 (BCA 3rd Year 2024-2027)
        daniya_user = User.objects.filter(first_name__icontains='daniya').first() or User.objects.filter(username__icontains='daniya').first()
        if daniya_user and bca_s5_class:
            daniya_profile = TeacherProfile.objects.filter(user=daniya_user).first()
            if daniya_profile:
                bca_s5_class.class_teacher = daniya_profile
                bca_s5_class.save()
            ClassTeacherAssignment.objects.filter(faculty=daniya_user).delete()
            ClassTeacherAssignment.objects.create(
                academic_class=bca_s5_class,
                faculty=daniya_user
            )
            print(f"Daniya Jijo configured as Class Teacher for #{bca_s5_class.id} ({bca_s5_class})")

        # 10. 50 വിദ്യാർത്ഥികളെ BCA 2nd Year (Class 25)-ലേക്ക് എൻറോൾ ചെയ്യുന്നു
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
        StudentAcademicEnrollment.objects.filter(student__admission_number__in=adm_numbers).delete()

        enrolled_count = 0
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

            if bca_s3_class:
                StudentAcademicEnrollment.objects.create(
                    student=student,
                    academic_class=bca_s3_class,
                    roll_number=roll_no,
                    status='ENROLLED'
                )
                enrolled_count += 1

        print(f"Successfully enrolled {enrolled_count} students into BCA 2nd Year (Class #{bca_s3_class.id})!")

    print("=" * 65)
    print(" ALL CLEANUP & BCA SETUP COMPLETED SUCCESSFULLY!")
    print("=" * 65)

if __name__ == '__main__':
    cleanup_and_seed()