from django.contrib import admin
from .models import (
    Department,
    Course,
    AcademicYear,
    Semester,
    Subject,
    AcademicClass,
    CourseBasket,
    CourseBasketItem,
)

@admin.register(Department)
class DepartmentAdmin(admin.ModelAdmin):
    list_display = ('name', 'code', 'is_active')
    search_fields = ('name', 'code')

@admin.register(Course)
class CourseAdmin(admin.ModelAdmin):
    list_display = ('code', 'name', 'department', 'total_semesters', 'is_active')
    list_filter = ('department', 'is_active')
    search_fields = ('code', 'name')

@admin.register(AcademicYear)
class AcademicYearAdmin(admin.ModelAdmin):
    list_display = ('name', 'start_date', 'end_date', 'is_current')
    list_filter = ('is_current',)

@admin.register(Semester)
class SemesterAdmin(admin.ModelAdmin):
    list_display = ('course', 'semester_number', 'is_active')
    list_filter = ('course', 'semester_number')

@admin.register(Subject)
class SubjectAdmin(admin.ModelAdmin):
    list_display = ('code', 'name', 'course', 'semester_number', 'subject_type', 'is_active')
    list_filter = ('course', 'semester_number', 'subject_type')
    search_fields = ('code', 'name')

@admin.register(AcademicClass)
class AcademicClassAdmin(admin.ModelAdmin):
    list_display = ('__str__', 'academic_year', 'course', 'year_number', 'class_teacher', 'is_active')
    list_filter = ('academic_year', 'course', 'year_number', 'is_active')
    fields = ('academic_year', 'course', 'year_number', 'class_teacher', 'is_active')


@admin.register(CourseBasket)
class CourseBasketAdmin(admin.ModelAdmin):
    list_display = (
        'academic_class', 'semester_number', 'registration_start',
        'registration_end', 'is_active'
    )
    list_filter = ('semester_number', 'is_active', 'academic_class__academic_year')


@admin.register(CourseBasketItem)
class CourseBasketItemAdmin(admin.ModelAdmin):
    list_display = ('course_basket', 'subject', 'paper_type', 'is_active')
    list_filter = ('paper_type', 'is_active', 'course_basket__academic_class__academic_year')
    search_fields = ('subject__code', 'subject__name')