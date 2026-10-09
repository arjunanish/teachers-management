from decimal import Decimal
from django.db.models import Count, Q
from attendance.models import AttendanceRecord, AttendanceSession
from grading.models import Assessment, StudentMark
from students.models import StudentAcademicEnrollment

def calculate_student_attendance(enrollment_id):
    """
    Computes attendance metrics for a specific student enrollment:
    Total Sessions, Present, Absent, Excused, and Final Percentage.
    """
    records = AttendanceRecord.objects.filter(enrollment_id=enrollment_id)
    total_sessions = records.count()

    if total_sessions == 0:
        return {
            "total_sessions": 0,
            "attended_sessions": 0,
            "absent_sessions": 0,
            "percentage": 100.0,
            "is_shortage": False
        }

    attended = records.filter(status__in=[AttendanceRecord.Status.PRESENT, AttendanceRecord.Status.EXCUSED]).count()
    absent = records.filter(status=AttendanceRecord.Status.ABSENT).count()
    percentage = round((attended / total_sessions) * 100, 2)

    return {
        "total_sessions": total_sessions,
        "attended_sessions": attended,
        "absent_sessions": absent,
        "percentage": percentage,
        "is_shortage": percentage < 75.0
    }


def generate_student_grade_card(enrollment_id):
    """
    Compiles all published/locked assessment marks for a student enrollment.
    """
    enrollment = StudentAcademicEnrollment.objects.select_related(
        'student__user',
        'academic_class__course'
    ).get(id=enrollment_id)

    marks = StudentMark.objects.filter(
        enrollment_id=enrollment_id,
        assessment__status__in=[Assessment.Status.SUBMITTED, Assessment.Status.LOCKED]
    ).select_related('assessment__assignment__subject')

    assessments_summary = []
    total_obtained = Decimal('0.00')
    total_maximum = Decimal('0.00')

    for mark in marks:
        assessments_summary.append({
            "subject_code": mark.assessment.assignment.subject.code,
            "subject_name": mark.assessment.assignment.subject.name,
            "assessment_title": mark.assessment.title,
            "assessment_type": mark.assessment.assessment_type,
            "marks_obtained": mark.marks_obtained,
            "max_marks": mark.assessment.max_marks,
            "pass_marks": mark.assessment.pass_marks,
            "is_absent": mark.is_absent,
            "has_passed": (mark.marks_obtained >= mark.assessment.pass_marks) and not mark.is_absent
        })
        total_obtained += mark.marks_obtained
        total_maximum += mark.assessment.max_marks

    overall_percentage = (
        round(float(total_obtained / total_maximum) * 100, 2)
        if total_maximum > 0 else 0.0
    )

    return {
        "student_name": enrollment.student.user.get_full_name(),
        "register_number": enrollment.student.register_number,
        "roll_number": enrollment.roll_number,
        "class_name": str(enrollment.academic_class),
        "total_obtained": total_obtained,
        "total_maximum": total_maximum,
        "overall_percentage": overall_percentage,
        "assessments": assessments_summary
    }