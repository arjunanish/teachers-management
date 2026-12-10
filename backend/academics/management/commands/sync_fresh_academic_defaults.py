from django.core.management.base import BaseCommand
from django.db import transaction

from academics.models import AcademicClass, AcademicYear, Semester
from academics.views.utils import (
    ensure_default_periods_for_academic_year,
    ensure_department_courses,
    sync_departments_with_admin_semesters,
)
from faculty.views.utils import sync_batch_class_teachers


class Command(BaseCommand):
    help = (
        "Idempotently initializes courses, daily period definitions, semester rows, "
        "and batch/class-teacher sync for fresh PostgreSQL databases."
    )

    def handle(self, *args, **options):
        with transaction.atomic():
            ensure_department_courses(min_semesters=8)

            years = list(AcademicYear.objects.filter(is_archived=False).order_by('id'))
            created_periods = 0
            for ay in years:
                created_periods += ensure_default_periods_for_academic_year(ay)

            synced_classes = sync_departments_with_admin_semesters(ensure_baskets=True)

            synced_semesters = 0
            for ac in AcademicClass.objects.filter(is_active=True, academic_year__is_archived=False).select_related('course'):
                for sem_num in (ac.active_semesters or []):
                    if str(sem_num).isdigit():
                        _, created = Semester.objects.update_or_create(
                            course=ac.course,
                            semester_number=int(sem_num),
                            defaults={'is_active': True},
                        )
                        if created:
                            synced_semesters += 1

            sync_batch_class_teachers()

        self.stdout.write(
            self.style.SUCCESS(
                f"Sync complete: {len(synced_classes)} active classes synced, "
                f"{created_periods} period definitions added, {synced_semesters} semester records created."
            )
        )
