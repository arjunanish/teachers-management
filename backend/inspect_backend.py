import os, django
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()
from django.apps import apps

for app in ['faculty', 'notifications', 'accounts', 'academics']:
    print(f'=== {app.upper()} MODELS ===')
    try:
        for m in apps.get_app_config(app).get_models():
            fields = [f.name for f in m._meta.get_fields() if hasattr(f, 'attname') or f.many_to_many]
            print(f'{m.__name__}: {fields}')
    except Exception as e: print(e)

print('\n=== URL PATTERNS ===')
from django.urls import get_resolver
def gu(pats, p=''):
    u = []
    for x in pats:
        if hasattr(x, 'url_patterns'): u.extend(gu(x.url_patterns, p + str(x.pattern)))
        else: u.append(p + str(x.pattern))
    return u
for u in gu(get_resolver().url_patterns):
    if any(k in u for k in ['faculty', 'profile', 'teacher-portal', 'setting', 'notice', 'notification']):
        print(u)
