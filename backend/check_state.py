from accounts.models import CustomUser
from faculty.models import TeacherProfile
from academics.models import AcademicClass, StudentClassEnrollment
from timetable.models import TimetableSlot
from django.utils import timezone

print('=== 1. USERS ===')
for u in CustomUser.objects.filter(username__icontains='daniya'):
    print(f'User: {u.username} (ID: {u.id}, Role: {u.role})')

cls = AcademicClass.objects.filter(id=13).first()
print(f'\n=== 2. CLASS: {cls} ===')
enrolled = StudentClassEnrollment.objects.filter(academic_class=cls).count()
print(f'Enrolled Students in Class 13: {enrolled}')

today = timezone.localdate()
day_map = {0: 'MON', 1: 'TUE', 2: 'WED', 3: 'THU', 4: 'FRI', 5: 'SAT', 6: 'SUN'}
current_code = day_map.get(today.weekday(), 'MON')
print(f'Today: {today} ({current_code})')

slots = TimetableSlot.objects.filter(academic_class=cls, period__day_of_week=current_code)
print(f'Slots for Class 13 on {current_code}: {slots.count()}')
for s in slots:
    print(f'  - Period {s.period.period_number}: {s.teacher_assignment.subject.name if s.teacher_assignment else "No Sub"}')
