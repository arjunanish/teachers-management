import logging
from django.core.management.base import BaseCommand
from django.db import transaction
from django.db.models import Q
from django.contrib.auth import get_user_model

from academics.models import AcademicClass
from faculty.models import TeacherProfile, ClassTeacherAssignment
from students.models import (
    StudentMaster,
    StudentAcademicEnrollment,
    StudentSubjectEnrollment,
    ParentStudentLink,
    StudentLeaveRequest,
    StudentFine
)
from attendance.models import AttendanceSession, AttendanceRecord

User = get_user_model()
logger = logging.getLogger(__name__)

BCA_STUDENTS_ROSTER = [
    {"roll": 1, "name": "ALAN JOSE FREDINAND", "gender": "Male"},
    {"roll": 2, "name": "FARIS HUSSAIN N", "gender": "Male"},
    {"roll": 3, "name": "ANANDHU SHYJU", "gender": "Male"},
    {"roll": 4, "name": "THAMBURU S", "gender": "Female"},
    {"roll": 5, "name": "SWALIHA JALEEL", "gender": "Female"},
    {"roll": 6, "name": "KAILAS S AJI", "gender": "Male"},
    {"roll": 7, "name": "ADITHYAN M", "gender": "Male"},
    {"roll": 8, "name": "MITHUN RAJ", "gender": "Male"},
    {"roll": 9, "name": "PARVATHI. S", "gender": "Female"},
    {"roll": 10, "name": "ABHIJITH S S", "gender": "Male"},
    {"roll": 11, "name": "AMBADI.A.S.NAIR", "gender": "Male"},
    {"roll": 12, "name": "ARJUN ANISH", "gender": "Male"},
    {"roll": 13, "name": "MALAVIKA M S", "gender": "Female"},
    {"roll": 14, "name": "ALIYA D", "gender": "Female"},
    {"roll": 15, "name": "ALIF AKBAR", "gender": "Male"},
    {"roll": 16, "name": "SREENANDH.S.S", "gender": "Male"},
    {"roll": 17, "name": "KRISHNA PRIYA. R", "gender": "Female"},
    {"roll": 18, "name": "NADIYA S", "gender": "Female"},
    {"roll": 19, "name": "HARIPRIYA S", "gender": "Female"},
    {"roll": 20, "name": "MOHAMMAD NIHAN H N", "gender": "Male"},
    {"roll": 21, "name": "MUHAMMAD SHAFI A M", "gender": "Male"},
    {"roll": 22, "name": "JAJANI S", "gender": "Female"},
    {"roll": 23, "name": "DILJITH D", "gender": "Male"},
    {"roll": 24, "name": "ASHITHA BINEESH", "gender": "Female"},
    {"roll": 25, "name": "AFTHAB NADARSHA", "gender": "Male"},
    {"roll": 26, "name": "DANIEL GREEVSON", "gender": "Male"},
    {"roll": 27, "name": "ASWANI KRISHNA A N", "gender": "Female"},
    {"roll": 28, "name": "KARTHIKA T C", "gender": "Female"},
    {"roll": 29, "name": "HAIFA FARVEEN NIJIL", "gender": "Female"},
    {"roll": 30, "name": "MUHAMMED ANZIL M", "gender": "Male"},
    {"roll": 31, "name": "MUHAMMED NAJAD. S", "gender": "Male"},
]


class Command(BaseCommand):
    help = "Purges dummy students and imports Daniya's 31 BCA students (2024-2027 cohort) with 0 initial course registrations (Pending)."

    def add_arguments(self, parser):
        parser.add_argument(
            '--teacher-username',
            type=str,
            default='daniya123',
            help='Username of the Class Teacher (default: "daniya123").'
        )
        parser.add_argument(
            '--class-id',
            type=int,
            default=13,
            help='Primary AcademicClass ID for the active Semester 5 class (default: 13).'
        )
        parser.add_argument(
            '--purge-only',
            action='store_true',
            help='Only purge existing dummy records without inserting the 31 real students.'
        )

    def handle(self, *args, **options):
        teacher_username = options['teacher_username']
        primary_class_id = options['class_id']
        purge_only = options['purge_only']

        self.stdout.write(self.style.MIGRATE_HEADING(f"=== Starting BCA Student Reset & Import for '{teacher_username}' ==="))

        # 1. Resolve Class Teacher and Target Classes
        teacher_user = User.objects.filter(username__iexact=teacher_username).first()
        if not teacher_user:
            self.stderr.write(self.style.ERROR(f"Teacher user '{teacher_username}' not found in database!"))
            return

        teacher_profile = getattr(teacher_user, 'teacher_profile', None)
        self.stdout.write(f"Found Teacher User: {teacher_user.username} ({teacher_user.get_full_name()})")

        primary_class = AcademicClass.objects.select_related('course__department', 'academic_year').filter(id=primary_class_id).first()
        if not primary_class:
            self.stderr.write(self.style.ERROR(f"Primary AcademicClass with ID {primary_class_id} not found!"))
            return

        self.stdout.write(f"Target Primary Class: ID {primary_class.id} - {primary_class}")

        # Find all classes for this cohort (e.g., 2024-2027 BCA classes)
        cohort_classes = list(AcademicClass.objects.filter(
            course=primary_class.course,
            academic_year=primary_class.academic_year
        ))
        cohort_class_ids = [c.id for c in cohort_classes]
        self.stdout.write(f"Cohort Classes in Scope: {cohort_class_ids} ({[str(c) for c in cohort_classes]})")

        # 2. Purge Existing Dummy Records in Strict FK Order
        with transaction.atomic():
            self.stdout.write(self.style.WARNING("Purging existing cohort students, attendance, marks, and registrations..."))

            # Gather all enrollments in these cohort classes
            enrollments = StudentAcademicEnrollment.objects.filter(academic_class__in=cohort_classes)
            enr_ids = list(enrollments.values_list('id', flat=True))
            student_ids = list(enrollments.values_list('student_id', flat=True))

            self.stdout.write(f"Found {len(enr_ids)} enrollments and {len(set(student_ids))} students to purge.")

            # a. Delete Attendance Records
            att_recs_deleted, _ = AttendanceRecord.objects.filter(
                Q(enrollment_id__in=enr_ids) |
                Q(session__academic_class__in=cohort_classes)
            ).delete()
            self.stdout.write(f"  - Deleted {att_recs_deleted} AttendanceRecord rows.")

            # b. Delete Attendance Sessions
            att_sess_deleted, _ = AttendanceSession.objects.filter(
                academic_class__in=cohort_classes
            ).delete()
            self.stdout.write(f"  - Deleted {att_sess_deleted} AttendanceSession rows.")

            # c. Delete Grading Marks (Dynamic & Standard models)
            try:
                from grading.models import StudentMark
                marks_deleted, _ = StudentMark.objects.filter(enrollment_id__in=enr_ids).delete()
                self.stdout.write(f"  - Deleted {marks_deleted} StudentMark rows.")
            except Exception as e:
                self.stdout.write(f"  - StudentMark deletion skipped/failed: {e}")

            # d. Delete Leave Requests & Fines
            leaves_deleted, _ = StudentLeaveRequest.objects.filter(enrollment_id__in=enr_ids).delete()
            fines_deleted, _ = StudentFine.objects.filter(enrollment_id__in=enr_ids).delete()
            self.stdout.write(f"  - Deleted {leaves_deleted} Leave Requests and {fines_deleted} Fines.")

            # e. Delete Course Basket Subject Registrations
            sub_regs_deleted, _ = StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment_id__in=enr_ids
            ).delete()
            self.stdout.write(f"  - Deleted {sub_regs_deleted} StudentSubjectEnrollment rows.")

            # f. Delete Parent Links
            parents_deleted, _ = ParentStudentLink.objects.filter(student_id__in=student_ids).delete()
            self.stdout.write(f"  - Deleted {parents_deleted} ParentStudentLink rows.")

            # g. Delete Academic Enrollments
            enrs_deleted, _ = enrollments.delete()
            self.stdout.write(f"  - Deleted {enrs_deleted} StudentAcademicEnrollment rows.")

            # h. Delete StudentMaster and associated CustomUser accounts (if not enrolled elsewhere)
            purged_students = 0
            purged_users = 0
            for s_id in set(student_ids):
                remaining_enrs = StudentAcademicEnrollment.objects.filter(student_id=s_id).count()
                if remaining_enrs == 0:
                    st = StudentMaster.objects.filter(id=s_id).first()
                    if st:
                        user_obj = st.user
                        st.delete()
                        purged_students += 1
                        if user_obj and user_obj.role == User.Role.STUDENT:
                            user_obj.delete()
                            purged_users += 1

            self.stdout.write(f"  - Deleted {purged_students} StudentMaster and {purged_users} CustomUser accounts.")

            # Ensure Class Teacher assignment is securely linked to Daniya
            if teacher_profile:
                if primary_class.class_teacher != teacher_profile:
                    primary_class.class_teacher = teacher_profile
                    primary_class.save(update_fields=['class_teacher'])
                    self.stdout.write(f"  - Updated primary class class_teacher to {teacher_profile.user.username}.")

                cta, created = ClassTeacherAssignment.objects.update_or_create(
                    academic_class=primary_class,
                    defaults={'faculty': teacher_user}
                )

        if purge_only:
            self.stdout.write(self.style.SUCCESS("Purge complete (--purge-only was specified). Exiting."))
            return

        # 3. Bulk Import Daniya's 31 Students with Clean Identifiers
        self.stdout.write(self.style.MIGRATE_HEADING("\n=== Importing 31 Real Students for Daniya's BCA Cohort ==="))

        dept = primary_class.course.department
        course = primary_class.course

        created_count = 0
        with transaction.atomic():
            for item in BCA_STUDENTS_ROSTER:
                roll_int = item['roll']
                roll_str = f"{roll_int:02d}"
                adm_no = f"BCA24{roll_int:02d}"
                reg_no = f"REG{adm_no}"
                apaar_id = f"90240000{roll_int:04d}"
                username = adm_no.lower()
                email = f"{username}@chmm.edu"
                password = f"Student@{adm_no}"
                full_name = item['name'].strip()
                gender = item['gender']

                name_parts = full_name.split(' ', 1)
                first_name = name_parts[0]
                last_name = name_parts[1] if len(name_parts) > 1 else ''

                # Delete any stale user or student record if leftover with same username/admission/email
                User.objects.filter(Q(username__iexact=username) | Q(email__iexact=email)).delete()
                StudentMaster.objects.filter(Q(admission_number=adm_no) | Q(register_number=reg_no) | Q(apaar_id=apaar_id)).delete()

                # 1. Create Student CustomUser
                user = User.objects.create_user(
                    username=username,
                    email=email,
                    first_name=first_name,
                    last_name=last_name,
                    role=User.Role.STUDENT,
                    account_status=User.AccountStatus.ACTIVE,
                    requested_department=dept
                )
                user.set_password(password)
                user.save()

                # 2. Create StudentMaster Profile (NO subject enrollments)
                student = StudentMaster.objects.create(
                    user=user,
                    admission_number=adm_no,
                    register_number=reg_no,
                    apaar_id=apaar_id,
                    department=dept,
                    course=course,
                    gender=gender,
                    academic_status=StudentMaster.AcademicStatus.ACTIVE
                )

                # 3. Create StudentAcademicEnrollment in Primary Class
                enrollment = StudentAcademicEnrollment.objects.create(
                    student=student,
                    academic_class=primary_class,
                    roll_number=roll_str,
                    status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
                )

                # CRITICAL: We deliberately DO NOT create StudentSubjectEnrollment rows.
                # Students default to 0 registered courses ('PENDING') until Class Teacher registers them.

                created_count += 1
                self.stdout.write(f"  [{roll_str}/31] Created: {adm_no} - {full_name} ({gender}) | User: {username} | Pass: {password}")

        self.stdout.write(self.style.SUCCESS(f"\nSuccessfully imported {created_count} students into '{primary_class}'."))

        # 4. Verification Check
        total_enrolled = StudentAcademicEnrollment.objects.filter(academic_class=primary_class, status='ENROLLED').count()
        total_course_regs = StudentSubjectEnrollment.objects.filter(student_academic_enrollment__academic_class=primary_class).count()
        total_att_records = AttendanceRecord.objects.filter(enrollment__academic_class=primary_class).count()

        self.stdout.write(self.style.MIGRATE_HEADING("\n=== Verification Summary ==="))
        self.stdout.write(f"  Target AcademicClass: {primary_class.id} ({primary_class})")
        self.stdout.write(f"  Class Teacher: {primary_class.class_teacher.user.username if primary_class.class_teacher else 'None'}")
        self.stdout.write(f"  Total Enrolled Students: {total_enrolled} (Expected: 31)")
        self.stdout.write(f"  Total Subject Registrations: {total_course_regs} (Expected: 0 - All Pending)")
        self.stdout.write(f"  Total Attendance Records: {total_att_records} (Expected: 0)")

        if total_enrolled == 31 and total_course_regs == 0:
            self.stdout.write(self.style.SUCCESS("All validation checks passed! Roster is ready for Class Teacher Course Registration."))
        else:
            self.stdout.write(self.style.WARNING("Validation checks finished with discrepancies, please inspect."))
