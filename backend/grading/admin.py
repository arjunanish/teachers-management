from django.contrib import admin
from .models import Assessment, StudentMark

class StudentMarkInline(admin.TabularInline):
    model = StudentMark
    extra = 0
    fields = ('enrollment', 'marks_obtained', 'is_absent', 'remarks')
    autocomplete_fields = ('enrollment',)

@admin.register(Assessment)
class AssessmentAdmin(admin.ModelAdmin):
    list_display = ('title', 'assignment', 'assessment_type', 'max_marks', 'pass_marks', 'status', 'assessment_date')
    list_filter = ('status', 'assessment_type', 'assignment__academic_class__academic_year')
    search_fields = ('title', 'assignment__subject__code', 'assignment__academic_class__course__code')
    inlines = [StudentMarkInline]

@admin.register(StudentMark)
class StudentMarkAdmin(admin.ModelAdmin):
    list_display = ('assessment', 'enrollment', 'marks_obtained', 'is_absent', 'updated_at')
    list_filter = ('is_absent', 'assessment__status')
    search_fields = ('enrollment__roll_number', 'enrollment__student__user__username')