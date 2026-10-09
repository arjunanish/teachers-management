from django.contrib import admin
from .models import AttendanceSession, AttendanceRecord

class AttendanceRecordInline(admin.TabularInline):
    model = AttendanceRecord
    extra = 0
    fields = ('enrollment', 'status', 'remarks')
    autocomplete_fields = ('enrollment',)

@admin.register(AttendanceSession)
class AttendanceSessionAdmin(admin.ModelAdmin):
    list_display = ('session_date', 'period_number', 'assignment', 'is_locked', 'created_at')
    list_filter = ('session_date', 'is_locked', 'assignment__academic_class__academic_year')
    search_fields = ('assignment__subject__code', 'assignment__academic_class__course__code')
    inlines = [AttendanceRecordInline]

@admin.register(AttendanceRecord)
class AttendanceRecordAdmin(admin.ModelAdmin):
    list_display = ('session', 'enrollment', 'status', 'updated_at')
    list_filter = ('status', 'session__session_date')
    search_fields = ('enrollment__roll_number', 'enrollment__student__user__username')