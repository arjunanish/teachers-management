from decimal import Decimal
from django.db.models import Count, Q
from attendance.models import AttendanceRecord, AttendanceSession
from grading.models import Assessment, StudentMark
from students.models import StudentAcademicEnrollment

def calculate_student_attendance(enrollment_id):
    """
    Computes attendance metrics for a specific student enrollment:
    Overall Daily Attendance (from CLASS_DAILY) and Subject-wise lecture breakdown (from SUBJECT_LECTURE).
    """
    all_records = list(AttendanceRecord.objects.filter(enrollment_id=enrollment_id).select_related(
        'session__assignment__subject', 'session'
    ))

    # 1. CLASS_DAILY Attendance Metrics
    daily_records = [r for r in all_records if r.session.session_type == AttendanceSession.SessionType.CLASS_DAILY]
    daily_total = len(daily_records)
    daily_attended = len([r for r in daily_records if r.status in [AttendanceRecord.Status.PRESENT, AttendanceRecord.Status.EXCUSED, AttendanceRecord.Status.LATE]])
    daily_absent = len([r for r in daily_records if r.status == AttendanceRecord.Status.ABSENT])
    daily_percentage = round((daily_attended / daily_total * 100), 2) if daily_total > 0 else 100.0

    # 2. SUBJECT_LECTURE Attendance Metrics
    lecture_records = [r for r in all_records if r.session.session_type == AttendanceSession.SessionType.SUBJECT_LECTURE]
    lecture_total = len(lecture_records)
    lecture_attended = len([r for r in lecture_records if r.status in [AttendanceRecord.Status.PRESENT, AttendanceRecord.Status.EXCUSED, AttendanceRecord.Status.LATE]])
    lecture_percentage = round((lecture_attended / lecture_total * 100), 2) if lecture_total > 0 else 100.0

    # Subject-wise Breakdown
    subject_map = {}
    for r in lecture_records:
        sub = r.session.assignment.subject if r.session.assignment else None
        if not sub:
            continue
        sub_id = str(sub.id)
        if sub_id not in subject_map:
            subject_map[sub_id] = {
                "subject_id": sub.id,
                "subject_code": sub.code,
                "subject_name": sub.name,
                "total_lectures": 0,
                "attended_lectures": 0,
                "absent_lectures": 0,
            }
        subject_map[sub_id]["total_lectures"] += 1
        if r.status in [AttendanceRecord.Status.PRESENT, AttendanceRecord.Status.EXCUSED, AttendanceRecord.Status.LATE]:
            subject_map[sub_id]["attended_lectures"] += 1
        elif r.status == AttendanceRecord.Status.ABSENT:
            subject_map[sub_id]["absent_lectures"] += 1

    subject_breakdown = []
    for item in subject_map.values():
        tot = item["total_lectures"]
        att = item["attended_lectures"]
        pct = round((att / tot * 100), 1) if tot > 0 else 100.0
        item["percentage"] = pct
        item["is_shortage"] = pct < 75.0
        subject_breakdown.append(item)

    # Effective overall attendance: prefer daily if recorded, else total across all sessions
    total_sessions = len(all_records)
    attended_sessions = len([r for r in all_records if r.status in [AttendanceRecord.Status.PRESENT, AttendanceRecord.Status.EXCUSED, AttendanceRecord.Status.LATE]])
    absent_sessions = len([r for r in all_records if r.status == AttendanceRecord.Status.ABSENT])
    overall_percentage = daily_percentage if daily_total > 0 else (round((attended_sessions / total_sessions * 100), 2) if total_sessions > 0 else 100.0)

    return {
        "daily_attendance": {
            "total_days": daily_total,
            "attended_days": daily_attended,
            "absent_days": daily_absent,
            "percentage": daily_percentage,
            "is_shortage": daily_percentage < 75.0
        },
        "lecture_attendance": {
            "total_lectures": lecture_total,
            "attended_lectures": lecture_attended,
            "percentage": lecture_percentage
        },
        "subject_breakdown": subject_breakdown,
        # Standard root fields for backwards compatibility
        "total_sessions": daily_total if daily_total > 0 else total_sessions,
        "attended_sessions": daily_attended if daily_total > 0 else attended_sessions,
        "absent_sessions": daily_absent if daily_total > 0 else absent_sessions,
        "percentage": overall_percentage,
        "is_shortage": overall_percentage < 75.0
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
