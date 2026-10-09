from django.contrib import admin
from .models import (
    StudentMaster,
    StudentAcademicEnrollment,
    StudentSubjectEnrollment,
    ParentProfile,
    ParentStudentLink,
)

@admin.register(StudentMaster)
class StudentMasterAdmin(admin.ModelAdmin):
    list_display = ('admission_number', 'register_number', 'user', 'department', 'academic_status')
    search_fields = ('admission_number', 'register_number', 'user__username', 'user__first_name', 'user__last_name')
    list_filter = ('department', 'academic_status')

@admin.register(StudentAcademicEnrollment)
class StudentAcademicEnrollmentAdmin(admin.ModelAdmin):
    list_display = ('roll_number', 'student', 'academic_class', 'status')
    search_fields = ('roll_number', 'student__admission_number', 'student__user__username')
    list_filter = ('academic_class__academic_year', 'academic_class__course', 'status')


@admin.register(StudentSubjectEnrollment)
class StudentSubjectEnrollmentAdmin(admin.ModelAdmin):
    list_display = (
        'student_academic_enrollment', 'course_basket_item', 'status',
        'registered_at', 'dropped_at'
    )
    list_filter = ('status', 'course_basket_item__paper_type')
    search_fields = (
        'student_academic_enrollment__student__register_number',
        'course_basket_item__subject__code',
        'course_basket_item__subject__name'
    )

@admin.register(ParentProfile)
class ParentProfileAdmin(admin.ModelAdmin):
    list_display = ('user', 'alternate_phone', 'occupation')
    search_fields = ('user__username', 'user__first_name', 'user__last_name')

@admin.register(ParentStudentLink)
class ParentStudentLinkAdmin(admin.ModelAdmin):
    list_display = ('parent', 'student', 'relationship_type', 'is_primary_contact')
    list_filter = ('relationship_type', 'is_primary_contact')