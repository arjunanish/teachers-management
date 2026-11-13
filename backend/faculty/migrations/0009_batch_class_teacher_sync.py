# Generated manually to backfill and synchronize batch-wide Class Teacher assignments

from django.db import migrations


def sync_existing_batches(apps, schema_editor):
    AcademicClass = apps.get_model('academics', 'AcademicClass')
    ClassTeacherAssignment = apps.get_model('faculty', 'ClassTeacherAssignment')

    batches = AcademicClass.objects.order_by().values('course_id', 'academic_year_id').distinct()

    for b in batches:
        course_id, ay_id = b['course_id'], b['academic_year_id']
        classes = list(AcademicClass.objects.filter(
            course_id=course_id,
            academic_year_id=ay_id
        ).select_related('class_teacher__user'))

        if len(classes) <= 1:
            for c in classes:
                if c.class_teacher and getattr(c.class_teacher, 'user', None):
                    ClassTeacherAssignment.objects.get_or_create(
                        academic_class=c,
                        defaults={'faculty': c.class_teacher.user}
                    )
            continue

        active_teacher_profile = None
        active_faculty_user = None

        for c in classes:
            if c.class_teacher and getattr(c.class_teacher, 'user', None):
                active_teacher_profile = c.class_teacher
                active_faculty_user = c.class_teacher.user
                break

        if not active_faculty_user:
            cta = ClassTeacherAssignment.objects.filter(
                academic_class__in=classes
            ).select_related('faculty__teacher_profile').first()
            if cta and cta.faculty:
                active_faculty_user = cta.faculty
                active_teacher_profile = getattr(cta.faculty, 'teacher_profile', None)

        if active_faculty_user:
            for c in classes:
                ClassTeacherAssignment.objects.update_or_create(
                    academic_class=c,
                    defaults={'faculty': active_faculty_user}
                )
                if active_teacher_profile and c.class_teacher_id != active_teacher_profile.id:
                    AcademicClass.objects.filter(pk=c.pk).update(class_teacher=active_teacher_profile)


def reverse_sync(apps, schema_editor):
    pass


class Migration(migrations.Migration):

    dependencies = [
        ('faculty', '0008_teacherassignment_approval_date_and_more'),
        ('academics', '0012_department_is_language_department'),
    ]

    operations = [
        migrations.RunPython(sync_existing_batches, reverse_sync),
    ]
