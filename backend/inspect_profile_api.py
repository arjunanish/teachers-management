import os, django
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from faculty.serializers import TeacherProfileSerializer
from faculty.models import TeacherProfile
from accounts.models import CustomUser

u = CustomUser.objects.filter(username__icontains='daniya').first()
tp = TeacherProfile.objects.filter(user=u).first()
print('Serialized Daniya Profile:')
print(TeacherProfileSerializer(tp).data if tp else 'No profile')

from pathlib import Path
p_p = Path('../frontend/src/pages/teacher/TeacherProfile.jsx')
print('TeacherProfile.jsx exists:', p_p.exists())

p_s = Path('../frontend/src/pages/teacher/TeacherSettings.jsx')
print('TeacherSettings.jsx exists:', p_s.exists())
