import os
import sys
from datetime import timedelta

# 1. Setup Django environment
with open('manage.py', 'r', encoding='utf-8') as f:
    for line in f:
        if 'DJANGO_SETTINGS_MODULE' in line:
            parts = line.split(',')
            if len(parts) >= 2:
                setting_mod = parts[1].strip().strip(")'\"\n ")
                os.environ.setdefault('DJANGO_SETTINGS_MODULE', setting_mod)
                break

import django
django.setup()

from django.utils import timezone
from django.apps import apps
from accounts.models import CustomUser
from faculty.models import TeacherProfile, TeacherAssignment
from academics.models import AcademicClass, AcademicYear, Subject
from timetable.models import TimetableSlot, PeriodDefinition, Classroom
from students.models import StudentMaster, StudentAcademicEnrollment, StudentLeaveRequest

print("=== Setting up Live Dashboard Data for Prof. Daniya ===")

# 2. Daniya's profile and class
daniya_user = CustomUser.objects.filter(username__icontains='daniya').first()
if not daniya_user:
    print("Error: daniya user not found!")
    sys.exit(1)

profile = getattr(daniya_user, 'teacher_profile', None)
if not profile:
    print("Error: TeacherProfile for Daniya not found!")
    sys.exit(1)

primary_class = AcademicClass.objects.filter(class_teacher=profile, is_active=True).first()
if not primary_class:
    primary_class = AcademicClass.objects.filter(name__icontains='S5').first() or AcademicClass.objects.first()
    if primary_class:
        primary_class.class_teacher = profile
        primary_class.is_active = True
        primary_class.save()

print(f"Assigned Class: {primary_class}")
course = primary_class.course
dept = getattr(primary_class, 'department', None) or getattr(course, 'department', None) or profile.department

# 3. Ensure Academic Year is current
ay = primary_class.academic_year
if ay:
    ay.is_current = True
    ay.save()
    print(f"Academic Year: {ay.name} (is_current=True)")

today = timezone.localdate()
day_map = {0: 'MON', 1: 'TUE', 2: 'WED', 3: 'THU', 4: 'FRI', 5: 'SAT', 6: 'SUN'}
current_code = day_map.get(today.weekday(), 'WED')
print(f"Targeting schedule for {today} ({current_code})")

# 4. Classroom Setup
room, _ = Classroom.objects.get_or_create(
    room_number='B-203',
    defaults={'building': 'Main Academic Block', 'capacity': 60, 'department': dept}
)

# 5. Subjects & Faculty Setup (Filtered by Course)
subjects = list(Subject.objects.filter(course=course))
if not subjects:
    subjects = list(Subject.objects.all()[:5])

if not subjects:
    subject_configs = [
        ("Data Structures", "CS301"),
        ("Database Systems", "CS302"),
        ("Computer Networks", "CS303"),
        ("Mathematics III", "MAT301"),
        ("Web Development", "CS305"),
    ]
    sub_fields = [f.name for f in Subject._meta.fields]
    for s_name, s_code in subject_configs:
        defaults = {'name': s_name}
        if 'course' in sub_fields:
            defaults['course'] = course
        if 'semester_number' in sub_fields:
            defaults['semester_number'] = 5
        if 'credits' in sub_fields:
            defaults['credits'] = 4
        sub_obj, _ = Subject.objects.get_or_create(code=s_code, defaults=defaults)
        subjects.append(sub_obj)

other_teachers = list(TeacherProfile.objects.exclude(id=profile.id))

schedule_configs = [
    ("09:00:00", "09:50:00", "Data Structures", profile),
    ("09:50:00", "10:40:00", "Database Systems", other_teachers[0] if len(other_teachers) > 0 else profile),
    ("10:50:00", "11:40:00", "Computer Networks", other_teachers[1] if len(other_teachers) > 1 else profile),
    ("11:40:00", "12:30:00", "Mathematics III", other_teachers[2] if len(other_teachers) > 2 else profile),
    ("13:30:00", "14:20:00", "Web Development", profile),
]

# Create period definitions & slots for all weekdays (MON-FRI)
weekdays = ['MON', 'TUE', 'WED', 'THU', 'FRI']
created_slots = []

for day in weekdays:
    for p_num, (st_str, et_str, sub_name, t_assigned) in enumerate(schedule_configs, 1):
        sub = None
        for s in subjects:
            if sub_name.lower() in s.name.lower():
                sub = s
                break
        if not sub:
            sub = subjects[(p_num - 1) % len(subjects)] if subjects else None

        asg = None
        if sub:
            asg, _ = TeacherAssignment.objects.get_or_create(
                academic_class=primary_class,
                subject=sub,
                defaults={'teacher': t_assigned}
            )
            if asg.teacher != t_assigned:
                asg.teacher = t_assigned
                asg.save()

        p, _ = PeriodDefinition.objects.get_or_create(
            academic_year=ay,
            day_of_week=day,
            period_number=p_num,
            defaults={'start_time': st_str, 'end_time': et_str, 'name': f'Period {p_num}'}
        )
        p.start_time = st_str
        p.end_time = et_str
        p.save()

        slot, _ = TimetableSlot.objects.get_or_create(
            academic_class=primary_class,
            period=p,
            defaults={'teacher_assignment': asg, 'classroom': room, 'is_active': True}
        )
        slot.teacher_assignment = asg
        slot.classroom = room
        slot.is_active = True
        slot.save()
        if day == current_code:
            created_slots.append(slot)

print(f"Verified {len(created_slots)} schedule periods for today ({current_code})")

# 6. Active Student Enrollments
all_enrolled = list(StudentAcademicEnrollment.objects.filter(
    academic_class=primary_class,
    status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED
).select_related('student__user').order_by('roll_number'))

print(f"Total Enrolled Cohort: {len(all_enrolled)} active students")

# 7. Today's Attendance Session (44 Present, 4 Absent)
AttendanceSession = apps.get_model('attendance', 'AttendanceSession')
AttendanceRecord = apps.get_model('attendance', 'AttendanceRecord')

active_slot = created_slots[0]
sess_fields = [f.name for f in AttendanceSession._meta.fields]
sess_defaults = {}

# Required period_number field
if 'period_number' in sess_fields:
    sess_defaults['period_number'] = active_slot.period.period_number

for f_name in ['taken_by', 'marked_by', 'faculty', 'teacher']:
    if f_name in sess_fields:
        sess_defaults[f_name] = profile
        break
else:
    if 'user' in sess_fields:
        sess_defaults['user'] = daniya_user

if 'assignment' in sess_fields and active_slot.teacher_assignment:
    sess_defaults['assignment'] = active_slot.teacher_assignment

sess, _ = AttendanceSession.objects.get_or_create(
    timetable_slot=active_slot,
    session_date=today,
    defaults=sess_defaults
)
if 'period_number' in sess_fields:
    sess.period_number = active_slot.period.period_number
sess.save()

rec_fields = [f.name for f in AttendanceRecord._meta.fields]
for idx, enr in enumerate(all_enrolled):
    status_val = 'ABSENT' if idx >= 44 else 'PRESENT'
    rec_defaults = {}
    if 'status' in rec_fields:
        rec_defaults['status'] = status_val

    rec, _ = AttendanceRecord.objects.get_or_create(
        session=sess,
        enrollment=enr,
        defaults=rec_defaults
    )
    if 'status' in rec_fields:
        rec.status = status_val
        rec.save()

print(f"Today's Attendance Recorded: 44 Present, 4 Absent (91.7%)")

# 8. Monthly Attendance History (~90.5% Average)
for day_offset in range(1, 10):
    past_date = today - timedelta(days=day_offset)
    if past_date.weekday() < 5:
        p_sess, _ = AttendanceSession.objects.get_or_create(
            timetable_slot=active_slot,
            session_date=past_date,
            defaults=sess_defaults
        )
        if 'period_number' in sess_fields:
            p_sess.period_number = active_slot.period.period_number
        if 'assignment' in sess_fields and active_slot.teacher_assignment:
            setattr(p_sess, 'assignment', active_slot.teacher_assignment)
        p_sess.save()

        for idx, enr in enumerate(all_enrolled):
            s_val = 'ABSENT' if (idx + day_offset) % 11 == 0 else 'PRESENT'
            r, _ = AttendanceRecord.objects.get_or_create(
                session=p_sess,
                enrollment=enr,
                defaults={'status': s_val} if 'status' in rec_fields else {}
            )
            if 'status' in rec_fields:
                r.status = s_val
                r.save()

print("Monthly Attendance History Populated (~91% Class Average)")

# 9. Pending Leave Requests (3 Requests)
absent_students = all_enrolled[44:47]
reasons = [
    "Internal assessment medical excuse",
    "Family wedding function",
    "Inter-collegiate tournament participation"
]
types = ["Medical Leave", "Casual Leave", "Duty Leave"]

for idx, enr in enumerate(absent_students):
    lr, _ = StudentLeaveRequest.objects.get_or_create(
        enrollment=enr,
        status=StudentLeaveRequest.LeaveStatus.PENDING,
        defaults={
            'leave_type': types[idx],
            'reason': reasons[idx]
        }
    )
    lr.status = StudentLeaveRequest.LeaveStatus.PENDING
    lr.save()

print("3 Pending Leave Requests generated successfully!")
print("\n=== SUCCESS: All Live Dashboard Metrics Active ===")