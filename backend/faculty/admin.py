from django.contrib import admin
from .models import TeacherProfile, TeacherAssignment

@admin.register(TeacherProfile)
class TeacherProfileAdmin(admin.ModelAdmin):
    list_display = ('employee_id', 'user', 'department', 'qualification', 'is_active')
    search_fields = ('employee_id', 'user__username', 'user__first_name', 'user__last_name')
    list_filter = ('department', 'is_active')

@admin.register(TeacherAssignment)
class TeacherAssignmentAdmin(admin.ModelAdmin):
    list_display = ('teacher', 'academic_class', 'subject', 'is_active')
    list_filter = ('is_active', 'academic_class__academic_year', 'subject__course')