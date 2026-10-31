import datetime
from django.utils import timezone
from academics.models import AcademicClass, Subject
from faculty.models import TeacherProfile, TeacherAssignment
from timetable.models import Classroom, PeriodDefinition, TimetableSlot
from rest_framework.test import APIRequestFactory, force_authenticate
from faculty.views import TeacherDashboardSummaryView

today = timezone.localdate()
day_map = {0: "MON", 1: "TUE", 2: "WED", 3: "THU", 4: "FRI", 5: "SAT", 6: "SUN"}
current_day_code = day_map.get(today.weekday(), "MON")
print(f"=== 1. ALLOCATING FOR {today.strftime('%A').upper()} ({current_day_code}) ===")

prof = TeacherProfile.objects.filter(user__username="daniya123").first() or TeacherProfile.objects.filter(user__first_name__icontains="daniya").first()
cls = AcademicClass.objects.get(id=13)
ay = cls.academic_year
if not ay.is_current:
    ay.is_current = True
    ay.save()

st_field = Subject._meta.get_field("subject_type")
def_st = st_field.default if st_field.has_default() else (st_field.choices[0][0] if st_field.choices else "THEORY")
sub, _ = Subject.objects.get_or_create(
    code="BCA501",
    defaults={
        "course": cls.course,
        "semester_number": 5,
        "name": "Data Structures",
        "subject_type": def_st,
        "credits": 4,
        "is_active": True
    }
)

assign, _ = TeacherAssignment.objects.get_or_create(
    teacher=prof,
    academic_class=cls,
    subject=sub,
    defaults={"is_active": True, "assigned_date": today}
)

pdef, _ = PeriodDefinition.objects.get_or_create(
    academic_year=ay,
    day_of_week=current_day_code,
    period_number=2,
    defaults={
        "start_time": datetime.time(10, 0),
        "end_time": datetime.time(11, 0),
        "name": "Period 2"
    }
)

room = Classroom.objects.first()
if not room:
    room = Classroom.objects.create(room_number="Lab 2", building="Main Block", capacity=60, is_active=True)

slot_field = TimetableSlot._meta.get_field("slot_type")
def_slot = slot_field.default if slot_field.has_default() else (slot_field.choices[0][0] if slot_field.choices else "REGULAR")
slot, created = TimetableSlot.objects.update_or_create(
    period=pdef,
    academic_class=cls,
    defaults={
        "slot_type": def_slot,
        "teacher_assignment": assign,
        "classroom": room,
        "is_active": True
    }
)
print(f"TimetableSlot ID: {slot.id} (Created: {created})")

print("\n=== 2. VERIFYING DANIYA DASHBOARD ===")
factory = APIRequestFactory()
req = factory.get("/api/v1/faculty/teacher-dashboard/")
force_authenticate(req, user=prof.user)
res = TeacherDashboardSummaryView.as_view()(req)
print("Is Class Teacher:", res.data.get("is_class_teacher"))
print("Assigned Class:", res.data.get("class_summary", {}).get("class_name"))

personal = res.data.get("timetable_today", [])
print(f"Personal Timetable (timetable_today): {len(personal)} slot(s)")
for s in personal:
    print(f"  - Period {s.get('period_number')}: {s.get('subject_name')} ({s.get('subject_code')}) from {s.get('time')} in {s.get('classroom')}")

cohort = res.data.get("class_timetable", [])
print(f"Class Timetable (class_timetable): {len(cohort)} slot(s)")
for s in cohort:
    print(f"  - Period {s.get('period_number')}: {s.get('subject')} from {s.get('time')} in {s.get('room')}")
