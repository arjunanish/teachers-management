import sys, datetime
from django.apps import apps
from django.utils import timezone
from django.db.models import Q
from rest_framework.test import APIRequestFactory, force_authenticate
from faculty.views import TeacherDashboardSummaryView
from faculty.models import TeacherProfile
from academics.models import AcademicClass, Department, Course

print('=== 1. TEACHER, CLASS & DEPARTMENT ===')
prof = TeacherProfile.objects.filter(Q(user__username='daniya123') | Q(user__first_name__icontains='daniya')).first()
user = prof.user
cls = AcademicClass.objects.get(id=13)
dept = Department.objects.filter(id=3).first() or Department.objects.first()
print(f'Teacher: {user.get_full_name() or user.username} ({user.username})')
print(f'Class: {cls}')
print(f'Department: {dept.name} (ID: {dept.id})')

print('\n=== 2. COURSE SETUP ===')
course_fields = [f.name for f in Course._meta.fields]
print('Course Model Fields:', course_fields)

course = Course.objects.filter(Q(name__icontains='data structure') | Q(code__icontains='ds') | Q(code='BCA501')).first()
if not course:
    c_kwargs = {}
    if 'code' in course_fields: c_kwargs['code'] = 'BCA501'
    if 'name' in course_fields: c_kwargs['name'] = 'Data Structures'
    if 'title' in course_fields: c_kwargs['title'] = 'Data Structures'
    if 'department' in course_fields and dept: c_kwargs['department'] = dept
    if 'is_active' in course_fields: c_kwargs['is_active'] = True
    course = Course.objects.create(**c_kwargs)
    print(f'Created Course: {getattr(course, "name", getattr(course, "title", ""))} ({getattr(course, "code", "")})')
else:
    print(f'Found Existing Course: {getattr(course, "name", getattr(course, "title", ""))} ({getattr(course, "code", "")})')

print('\n=== 3. TIMETABLE SLOT ALLOCATION ===')
tt_model = None
for m in apps.get_models():
    fnames = [f.name for f in m._meta.fields]
    if any(k in m.__name__.lower() for k in ['timetable', 'schedule']) and any(k in fnames for k in ['teacher', 'faculty']):
        tt_model = m
        break

tt_fields = [f.name for f in tt_model._meta.fields]
print('Timetable Model:', tt_model.__name__)
print('Timetable Fields:', tt_fields)

sample = tt_model.objects.first()
today = timezone.localdate()

day_field = next((df for df in ['day_of_week', 'day', 'weekday'] if df in tt_fields), None)
day_val = None
if day_field:
    if sample:
        sample_day = getattr(sample, day_field)
        if isinstance(sample_day, int):
            day_val = today.weekday() if sample_day < 6 else today.isoweekday()
        elif isinstance(sample_day, str):
            day_val = today.strftime('%a').upper() if len(sample_day) <= 3 and sample_day.isupper() else today.strftime('%a') if len(sample_day) <= 3 else today.strftime('%A')
    else:
        day_val = today.strftime('%A')

entry_kwargs = {}
if day_field and day_val is not None:
    entry_kwargs[day_field] = day_val
for cf in ['academic_class', 'class_assigned', 'class_name', 'cohort']:
    if cf in tt_fields:
        rel = tt_model._meta.get_field(cf).related_model
        entry_kwargs[cf] = cls if rel == AcademicClass else cls.id
        break
for tf in ['teacher', 'faculty', 'instructor', 'teacher_profile']:
    if tf in tt_fields:
        rel = tt_model._meta.get_field(tf).related_model
        entry_kwargs[tf] = prof if rel == TeacherProfile else user
        break
for sf in ['course', 'subject']:
    if sf in tt_fields:
        entry_kwargs[sf] = course
        break

if 'period_number' in tt_fields: entry_kwargs['period_number'] = 2
if 'start_time' in tt_fields: entry_kwargs['start_time'] = datetime.time(10, 0)
if 'end_time' in tt_fields: entry_kwargs['end_time'] = datetime.time(11, 0)
if 'room_number' in tt_fields: entry_kwargs['room_number'] = 'Lab 2'
if 'is_active' in tt_fields: entry_kwargs['is_active'] = True

lookup_kwargs = {}
if day_field: lookup_kwargs[day_field] = entry_kwargs[day_field]
for tf in ['teacher', 'faculty', 'instructor', 'teacher_profile']:
    if tf in entry_kwargs: lookup_kwargs[tf] = entry_kwargs[tf]
if 'period_number' in entry_kwargs: lookup_kwargs['period_number'] = entry_kwargs['period_number']

tt_entry, created = tt_model.objects.update_or_create(defaults=entry_kwargs, **lookup_kwargs)
print(f'Timetable Slot {"CREATED" if created else "UPDATED"} (ID: {tt_entry.id})')

factory = APIRequestFactory()
req = factory.get('/api/v1/faculty/teacher-dashboard/')
force_authenticate(req, user=user)
res = TeacherDashboardSummaryView.as_view()(req)
print('\n=== 4. DANIYA DASHBOARD TODAY TIMETABLE ===')
slots = res.data.get('today_timetable', [])
print(f'Total Today Slots: {len(slots)}')
for s in slots:
    p = s.get('period_number') or s.get('period') or 'N/A'
    t = s.get('time') or f"{s.get('start_time', '')} - {s.get('end_time', '')}"
    sub = s.get('subject') or s.get('subject_name') or 'N/A'
    cl = s.get('class_name') or s.get('class') or 'N/A'
    print(f'- Period {p} ({t}) | Subject: {sub} | Class: {cl}')
