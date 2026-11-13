from decimal import Decimal
from django.db.models import Count, Q
from attendance.models import AttendanceRecord, AttendanceSession
from grading.models import Assessment, StudentMark
from students.models import StudentAcademicEnrollment

def calculate_batch_student_attendance(enrollment_ids):
    """
    Computes attendance metrics for a batch of student enrollment IDs using batched
    Django ORM annotate and Count aggregations, eliminating N+1 queries.
    Returns a dict mapping enrollment_id -> attendance metrics dict.
    """
    if not enrollment_ids:
        return {}

    records_qs = AttendanceRecord.objects.filter(enrollment_id__in=enrollment_ids)

    attended_filter = Q(status__in=[
        AttendanceRecord.Status.PRESENT,
        AttendanceRecord.Status.EXCUSED,
        AttendanceRecord.Status.LATE
    ])
    absent_filter = Q(status=AttendanceRecord.Status.ABSENT)
    late_filter = Q(status=AttendanceRecord.Status.LATE)

    # 1. Daily attendance grouped by enrollment_id
    daily_aggs = records_qs.filter(
        session__session_type=AttendanceSession.SessionType.CLASS_DAILY
    ).values('enrollment_id').annotate(
        total=Count('id'),
        attended=Count('id', filter=attended_filter),
        absent=Count('id', filter=absent_filter),
        late=Count('id', filter=late_filter)
    )
    daily_map = {row['enrollment_id']: row for row in daily_aggs}

    # 2. Lecture attendance grouped by enrollment_id
    lecture_aggs = records_qs.filter(
        session__session_type=AttendanceSession.SessionType.SUBJECT_LECTURE
    ).values('enrollment_id').annotate(
        total=Count('id'),
        attended=Count('id', filter=attended_filter),
        late=Count('id', filter=late_filter)
    )
    lecture_map = {row['enrollment_id']: row for row in lecture_aggs}

    # 3. Overall attendance across all sessions grouped by enrollment_id
    overall_aggs = records_qs.values('enrollment_id').annotate(
        total=Count('id'),
        attended=Count('id', filter=attended_filter),
        absent=Count('id', filter=absent_filter),
        late=Count('id', filter=late_filter)
    )
    overall_map = {row['enrollment_id']: row for row in overall_aggs}

    # 4. Subject breakdown grouped by enrollment_id and subject
    subject_aggs = records_qs.filter(
        session__session_type=AttendanceSession.SessionType.SUBJECT_LECTURE,
        session__assignment__subject__isnull=False
    ).values(
        'enrollment_id',
        'session__assignment__subject__id',
        'session__assignment__subject__code',
        'session__assignment__subject__name'
    ).annotate(
        total_lectures=Count('id'),
        attended_lectures=Count('id', filter=attended_filter),
        absent_lectures=Count('id', filter=absent_filter),
        late_lectures=Count('id', filter=late_filter)
    )
    subject_map = {}
    for s in subject_aggs:
        enr_id = s['enrollment_id']
        if enr_id not in subject_map:
            subject_map[enr_id] = []
        tot = s['total_lectures']
        att = s['attended_lectures']
        pct = round((att / tot * 100), 1) if tot > 0 else 100.0
        subject_map[enr_id].append({
            "subject_id": s['session__assignment__subject__id'],
            "subject_code": s['session__assignment__subject__code'],
            "subject_name": s['session__assignment__subject__name'],
            "total_lectures": tot,
            "attended_lectures": att,
            "absent_lectures": s['absent_lectures'],
            "late_lectures": s['late_lectures'],
            "percentage": pct,
            "is_shortage": pct < 75.0
        })

    results = {}
    for eid in enrollment_ids:
        d_row = daily_map.get(eid, {'total': 0, 'attended': 0, 'absent': 0, 'late': 0})
        l_row = lecture_map.get(eid, {'total': 0, 'attended': 0, 'late': 0})
        o_row = overall_map.get(eid, {'total': 0, 'attended': 0, 'absent': 0, 'late': 0})

        d_total = d_row['total']
        d_attended = d_row['attended']
        d_absent = d_row['absent']
        d_late = d_row['late']
        d_pct = round((d_attended / d_total * 100), 2) if d_total > 0 else 100.0

        l_total = l_row['total']
        l_attended = l_row['attended']
        l_late = l_row['late']
        l_pct = round((l_attended / l_total * 100), 2) if l_total > 0 else 100.0

        tot_sess = o_row['total']
        att_sess = o_row['attended']
        abs_sess = o_row['absent']
        late_sess = o_row['late']
        ov_pct = d_pct if d_total > 0 else (round((att_sess / tot_sess * 100), 2) if tot_sess > 0 else 100.0)

        results[eid] = {
            "daily_attendance": {
                "total_days": d_total,
                "attended_days": d_attended,
                "absent_days": d_absent,
                "late_days": d_late,
                "percentage": d_pct,
                "is_shortage": d_pct < 75.0
            },
            "lecture_attendance": {
                "total_lectures": l_total,
                "attended_lectures": l_attended,
                "late_lectures": l_late,
                "percentage": l_pct
            },
            "subject_breakdown": subject_map.get(eid, []),
            "total_sessions": d_total if d_total > 0 else tot_sess,
            "attended_sessions": d_attended if d_total > 0 else att_sess,
            "absent_sessions": d_absent if d_total > 0 else abs_sess,
            "late_sessions": d_late if d_total > 0 else late_sess,
            "percentage": ov_pct,
            "is_shortage": ov_pct < 75.0
        }

    return results


def calculate_student_attendance(enrollment_id):
    """
    Computes attendance metrics for a specific student enrollment:
    Overall Daily Attendance (from CLASS_DAILY) and Subject-wise lecture breakdown (from SUBJECT_LECTURE).
    """
    res = calculate_batch_student_attendance([enrollment_id])
    return res.get(enrollment_id, {
        "daily_attendance": {
            "total_days": 0,
            "attended_days": 0,
            "absent_days": 0,
            "percentage": 100.0,
            "is_shortage": False
        },
        "lecture_attendance": {
            "total_lectures": 0,
            "attended_lectures": 0,
            "percentage": 100.0
        },
        "subject_breakdown": [],
        "total_sessions": 0,
        "attended_sessions": 0,
        "absent_sessions": 0,
        "percentage": 100.0,
        "is_shortage": False
    })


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
