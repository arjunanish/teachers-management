import os
import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from django.contrib.auth import get_user_model
from django.db import transaction
from academics.models import Department, Course, AcademicClass, AcademicYear
from students.models import StudentMaster, StudentAcademicEnrollment

User = get_user_model()

students_data = [
    (1, "7691", "AADIL MOHAMMED A R"),
    (2, "7446", "ABHINAV PRINCE"),
    (3, "7482", "ABHISHEK S"),
    (4, "7423", "ABIN S"),
    (5, "7560", "ADITHYA VAMSI"),
    (6, "7638", "ADITHYAN SANTHOSH"),
    (7, "7641", "ADITHYAN S"),
    (8, "7618", "AJINBHADRAN"),
    (9, "7387", "ALAN RAJ R"),
    (10, "7451", "ALIF MUHAMMED N J"),
    (11, "7643", "ALIYA THASNEEM N"),
    (12, "7472", "AMEENSHA A S"),
    (13, "7502", "ANANDAN A"),
    (14, "7582", "ANASWARA A P"),
    (15, "7383", "ARYA KRISHNA T S"),
    (16, "7478", "ARYANANDHA A K"),
    (17, "7537", "ASNA T"),
    (18, "7438", "ASWATHY A R"),
    (19, "7511", "AYMAN FAHAD ASIF"),
    (20, "7473", "AYSHA BEEVI S"),
    (21, "7505", "DIYA N"),
    (22, "7386", "FATHIMA BEEVI S"),
    (23, "7664", "FATHIMA FARHANA S"),
    (24, "7521", "FATHIMA RASHID"),
    (25, "7466", "FATHIMA SAJEEV"),
    (26, "7558", "FIDHA FATHIMA"),
    (27, "7651", "GOUTHAM PRASAD"),
    (28, "7603", "HILAL SHAJAHAN"),
    (29, "7463", "JEWEL RAMESH"),
    (30, "7373", "JOMOL S R"),
    (31, "7371", "KAMALA PRIYA D S"),
    (32, "7710", "MINHA MARIYAM"),
    (33, "7652", "MOHAMMED FADIL M R"),
    (34, "7542", "MUHAMMAD SYED ALI N"),
    (35, "7701", "MUHAMMED HYDER B"),
    (36, "7425", "MUHAMMED SABIR M"),
    (37, "7600", "MUHAMMED IRFAN NAVAS"),
    (38, "7635", "MUHAMMED NAFI"),
    (39, "7449", "NEHA A"),
    (40, "7579", "NEHA FATHIMA S"),
    (41, "7434", "NIRANJANA R"),
    (42, "7389", "NISI ILLIAS"),
    (43, "7376", "NISMA S"),
    (44, "7574", "PRANAV S"),
    (45, "7368", "RAJASREE S"),
    (46, "7524", "ROHINI S"),
    (47, "7448", "SETHULEKSHMI S"),
    (48, "7557", "SHIFA FATHIMA"),
    (49, "7468", "SREEKUTTY S"),
    (50, "7488", "SRI SIVA S"),
    (51, "7379", "THEJAS M S"),
    (52, "7447", "VAISHNAV M"),
    (53, "7467", "VAISHNAV R"),
    (54, "7670", "VAISHNAVI M"),
    (55, "7400", "VINAYAK V A"),
    (56, "7614", "VISHNU V"),
    (57, "7624", "VRINDA SREEKUMAR"),
    (58, "7629", "YASEEN SALEEL"),
    (59, "7559", "YUMNA HALEEMA S")
]

with transaction.atomic():
    # 1. നിലവിലുള്ള BCA Class ID 31 നേരിട്ട് എടുക്കുന്നു
    cls_obj = AcademicClass.objects.get(id=31)
    dept = cls_obj.course.department

    print(f"Target Class: {cls_obj} (ID: {cls_obj.id})")
    print(f"Class Teacher: {cls_obj.class_teacher}")

    created_users = 0
    created_masters = 0
    enrolled_count = 0

    for roll, adm, name in students_data:
        roll_str = str(roll).zfill(2)
        username = adm
        unique_email = f"student_{adm}@chmm.edu"

        # User അക്കൗണ്ട് (Unique Email ഉൾപ്പെടുത്തി)
        user = User.objects.filter(username=username).first()
        if not user:
            user = User.objects.create(
                username=username,
                email=unique_email,
                first_name=name,
                role='STUDENT',
                is_active=True
            )
            user.set_password("Student@123")
            user.save()
            created_users += 1

        # StudentMaster റെക്കോർഡ്
        student, s_created = StudentMaster.objects.get_or_create(
            admission_number=adm,
            defaults={
                'user': user,
                'register_number': adm,
                'department': dept,
                'academic_status': 'ACTIVE'
            }
        )
        if s_created:
            created_masters += 1

        # StudentAcademicEnrollment
        enr, e_created = StudentAcademicEnrollment.objects.get_or_create(
            student=student,
            academic_class=cls_obj,
            defaults={
                'roll_number': roll_str,
                'status': 'ENROLLED'
            }
        )
        if e_created:
            enrolled_count += 1
        elif enr.roll_number != roll_str:
            enr.roll_number = roll_str
            enr.save(update_fields=['roll_number'])

    print("--- SUCCESS: ALL 59 STUDENTS IMPORTED ---")
    print(f"Total students in list: {len(students_data)}")
    print(f"New User accounts created: {created_users}")
    print(f"New StudentMaster profiles created: {created_masters}")
    print(f"New Academic Enrollments created: {enrolled_count}")
    print(f"Total Students in Class Roster (ID 31): {cls_obj.student_roster.count()}")