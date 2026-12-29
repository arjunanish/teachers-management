import base64
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from rest_framework import status
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser
from rest_framework.exceptions import PermissionDenied

from accounts.models import CustomUser
from academics.models import AcademicClass, CourseBasket, CourseBasketItem, Department, Subject
from common.utils import get_admin_enabled_semesters_for_class
from attendance.models import AttendanceRecord
from faculty.models import TeacherAssignment, ClassTeacherAssignment
from notifications.models import Notification
from timetable.models import TimetableSlot

from ..models import (
    StudentMaster,
    StudentAcademicEnrollment,
    StudentSubjectEnrollment,
    StudentFine,
    HistoricalSemesterMark,
)
from .utils import get_grading_mark_model


def _resolve_student_batch_context(student, requested_sem=None, role_key='STUDENT'):
    """
    Resolves the student's active enrollment, batch AcademicClass rows,
    and Admin-enabled semesters open for the requested portal role ('STUDENT' or 'PARENT').
    """
    active_enrs = list(
        StudentAcademicEnrollment.objects.filter(
            student=student, status__in=['ENROLLED', 'ACTIVE']
        )
        .select_related(
            'academic_class__academic_year',
            'academic_class__course__department',
            'academic_class__class_teacher__user',
        )
        .order_by('-academic_class__year_number', '-created_at')
    )
    if not active_enrs:
        active_enrs = list(
            StudentAcademicEnrollment.objects.filter(student=student)
            .select_related(
                'academic_class__academic_year',
                'academic_class__course__department',
                'academic_class__class_teacher__user',
            )
            .order_by('-created_at')
        )

    base_enr = active_enrs[0] if active_enrs else None
    base_ac = base_enr.academic_class if base_enr else None

    student_enabled_sems = []
    sem_class_map = {}
    has_explicit_governance = False

    course_id = base_ac.course_id if base_ac else getattr(student, 'course_id', None)
    ay_id = base_ac.academic_year_id if base_ac else None

    if course_id and not ay_id:
        fallback_ac = (
            AcademicClass.objects.filter(
                course_id=course_id,
                is_active=True,
                academic_year__is_archived=False,
            )
            .select_related('academic_year')
            .order_by('-academic_year__is_current', '-academic_year__start_date', 'year_number', 'id')
            .first()
        )
        if fallback_ac:
            ay_id = fallback_ac.academic_year_id
            if not base_ac:
                base_ac = fallback_ac

    if course_id and ay_id:
        batch_classes = list(
            AcademicClass.objects.filter(
                course_id=course_id,
                academic_year_id=ay_id,
                is_active=True,
                academic_year__is_archived=False,
            )
            .select_related('academic_year', 'course__department', 'class_teacher__user')
            .order_by('year_number', 'id')
        )
        sems_set = set()
        for cls in batch_classes:
            if (
                isinstance(getattr(cls, 'active_semesters', None), list)
                or cls.active_semester is not None
                or isinstance((getattr(cls, 'portal_sync_config', None) or {}).get('semester_roles'), dict)
            ):
                has_explicit_governance = True
            for s in get_admin_enabled_semesters_for_class(cls, role_key=role_key):
                s_int = int(s)
                sems_set.add(s_int)
                sem_class_map[s_int] = cls
        student_enabled_sems = sorted(sems_set)

    # Prefer the enrollment corresponding to the active enabled year when multiple enrollments exist
    enrollment = base_enr
    if len(active_enrs) > 1 and student_enabled_sems:
        target_yr = (max(student_enabled_sems) - 1) // 2 + 1
        matching = next(
            (e for e in active_enrs if e.academic_class and e.academic_class.year_number == target_yr),
            None,
        )
        if matching:
            enrollment = matching

    academic_class = enrollment.academic_class if enrollment else base_ac

    if requested_sem and str(requested_sem).isdigit() and 1 <= int(requested_sem) <= 8:
        current_sem = int(requested_sem)
    elif student_enabled_sems:
        if academic_class and academic_class.active_semester in student_enabled_sems:
            current_sem = int(academic_class.active_semester)
        else:
            current_sem = max(student_enabled_sems)
    elif has_explicit_governance:
        current_sem = (
            int(academic_class.active_semester)
            if (academic_class and academic_class.active_semester)
            else ((academic_class.year_number * 2 - 1) if (academic_class and academic_class.year_number) else 1)
        )
    else:
        current_sem = academic_class.current_semester if academic_class else 1

    target_ac = sem_class_map.get(current_sem) or academic_class
    return {
        "enrollment": enrollment,
        "academic_class": academic_class,
        "target_ac": target_ac,
        "current_sem": current_sem,
        "student_enabled_sems": student_enabled_sems,
        "has_explicit_governance": has_explicit_governance,
        "sem_class_map": sem_class_map,
    }


class StudentSelfDashboardView(APIView):
    """
    GET /api/v1/students/me/dashboard/
    Returns live semester overview, attendance rates, CGPA/SGPA, course counts,
    latest published marks, pending items, and department notices.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        student = getattr(user, 'student_profile', None)
        if not student:
            student = StudentMaster.objects.filter(user=user).select_related('department', 'course').first()
        if not student:
            return Response({"detail": "Student profile record not found."}, status=status.HTTP_404_NOT_FOUND)

        ctx = _resolve_student_batch_context(student)
        enrollment = ctx["enrollment"]
        academic_class = ctx["target_ac"] or ctx["academic_class"]
        current_sem = ctx["current_sem"]
        student_enabled_sems = ctx["student_enabled_sems"]
        course_name = academic_class.course.name if (academic_class and academic_class.course) else (student.course.name if student.course else (student.department.name if student.department else ""))
        course_code = academic_class.course.code if (academic_class and academic_class.course) else (student.course.code if student.course else "")
        academic_year_name = academic_class.academic_year.name if (academic_class and academic_class.academic_year) else (student.batch.name if getattr(student, 'batch', None) else "")
        raw_section = getattr(academic_class, 'section', None)
        class_section = str(raw_section).strip() if raw_section else ""
        section_suffix = f" · Section {class_section}" if class_section else ""
        class_display = f"{course_code} - Semester {current_sem}{section_suffix}".strip() if course_code else f"Semester {current_sem}"

        # 1. Attendance Metrics
        all_records = AttendanceRecord.objects.filter(enrollment__student=student).select_related('session')
        tot_working = all_records.count()
        tot_present = all_records.filter(status__in=['PRESENT', 'LATE', 'EXCUSED']).count()
        overall_attendance_pct = round((tot_present / tot_working * 100), 1) if tot_working > 0 else 0.0

        curr_records = all_records.filter(enrollment=enrollment)
        curr_working = curr_records.count()
        curr_present = curr_records.filter(status__in=['PRESENT', 'LATE', 'EXCUSED']).count()
        curr_attendance_pct = round((curr_present / curr_working * 100), 1) if curr_working > 0 else 0.0

        # 2. Historical Marks & CGPA
        hist_marks = list(HistoricalSemesterMark.objects.filter(student=student).order_by('semester_number'))
        total_credits = sum([float(m.credits_earned or 0) for m in hist_marks if m.result_status == 'PASSED'])
        valid_sgpas = [float(m.sgpa) for m in hist_marks if m.sgpa is not None]
        cumulative_cgpa = round(sum(valid_sgpas) / len(valid_sgpas), 2) if valid_sgpas else None

        semester_progress = []
        for m in hist_marks:
            semester_progress.append({
                "semester": m.semester_number,
                "sgpa": float(m.sgpa) if m.sgpa is not None else None,
                "result": m.result_status,
                "published": True
            })

        if not any(sp['semester'] == current_sem for sp in semester_progress):
            semester_progress.append({
                "semester": current_sem,
                "sgpa": None,
                "result": "ONGOING",
                "published": False
            })

        # 3. Registered Courses
        subject_regs = StudentSubjectEnrollment.objects.filter(
            student_academic_enrollment=enrollment
        ).select_related('course_basket_item__subject')

        registered_regs = [r for r in subject_regs if r.status in ['REGISTERED', 'ENROLLED', 'APPROVED']]
        reg_count = len(registered_regs)
        reg_credits = 0
        for r in registered_regs:
            sub = (r.course_basket_item.subject if r.course_basket_item else None) or getattr(r, 'subject', None)
            if sub:
                reg_credits += getattr(sub, 'credits', 4) or 4
        if reg_credits == 0 and reg_count > 0:
            reg_credits = reg_count * 4

        # 4. Latest Internal Marks
        latest_marks = []
        MarkModel = get_grading_mark_model()
        for r in registered_regs:
            sub = (r.course_basket_item.subject if r.course_basket_item else None) or getattr(r, 'subject', None)
            if not sub:
                continue
            internal_val = getattr(r, 'internal_marks', None)
            if internal_val is None and MarkModel and enrollment:
                try:
                    m_rec = MarkModel.objects.filter(enrollment=enrollment, assessment__assignment__subject=sub).first()
                    if m_rec:
                        internal_val = getattr(m_rec, 'marks_obtained', getattr(m_rec, 'marks', None))
                except Exception:
                    pass
            if internal_val is not None:
                latest_marks.append({
                    "subject_name": sub.name,
                    "subject_code": sub.code,
                    "internal": int(internal_val),
                    "max_internal": 25,
                    "status": "Published"
                })

        # 5. Pending items
        pending_items = []
        pending_regs = [r for r in subject_regs if r.status in ['PENDING', 'REQUESTED', 'AWAITING_APPROVAL']]
        if pending_regs:
            pending_items.append({
                "type": "course_registration",
                "title": f"Semester {current_sem} course registration verification",
                "detail": f"{len(pending_regs)} papers submitted · Awaiting class teacher review",
                "status": "Pending",
                "badge_color": "amber"
            })
        elif reg_count > 0:
            pending_items.append({
                "type": "course_registration",
                "title": f"Semester {current_sem} courses verified",
                "detail": f"{reg_count} papers approved by Class Teacher",
                "status": "Verified",
                "badge_color": "emerald"
            })

        unpaid_fines = StudentFine.objects.filter(enrollment__student=student, status__in=['PENDING', 'UNPAID'])
        disciplinary_clear = (unpaid_fines.count() == 0)

        # 6. Notices / Notifications (Strictly targeted to this student or institutional broadcasts)
        user_notices = (
            Notification.objects.filter(
                status='PUBLISHED'
            )
            .filter(
                Q(recipient=user)
                | Q(sender__role__in=[CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN], target_audience='COLLEGE_ALL')
            )
            .select_related('sender')
            .order_by('-is_pinned', '-created_at')[:6]
        )

        recent_notices = []
        seen_stu_notices = set()
        for n in user_notices:
            dedup_key = (n.title, n.sender_id)
            if dedup_key in seen_stu_notices and n.recipient_id != user.id:
                continue
            seen_stu_notices.add(dedup_key)
            sender_name = (
                f"{n.sender.first_name} {n.sender.last_name}".strip() or n.sender.username
                if n.sender
                else "Academic Office"
            )
            recent_notices.append({
                "id": n.id,
                "title": n.title,
                "detail": n.message,
                "due_date": n.due_date.isoformat() if getattr(n, 'due_date', None) else None,
                "priority": getattr(n, 'priority', 'NORMAL'),
                "target_summary": getattr(n, 'target_summary', ''),
                "date": n.created_at.strftime('%d %b') if hasattr(n, 'created_at') and n.created_at else "Recent",
                "source": sender_name
            })

        student_name = user.get_full_name() or user.username
        adm_no = student.admission_number or ""
        roll_no = enrollment.roll_number if (enrollment and enrollment.roll_number) else ""
        dept_name = student.department.name if student.department else (academic_class.course.department.name if academic_class and academic_class.course and academic_class.course.department else "")

        # 7. Student Timetable (strictly scoped to student's enrolled class + registered electives)
        day_map = {0: 'MON', 1: 'TUE', 2: 'WED', 3: 'THU', 4: 'FRI', 5: 'SAT', 6: 'SUN'}
        today_code = day_map.get(timezone.localdate().weekday(), 'MON')
        display_day_code = today_code if today_code != 'SUN' else 'MON'

        registered_basket_ids = [
            r.course_basket_item_id for r in registered_regs if r.course_basket_item_id
        ]
        registered_sub_ids = [
            r.course_basket_item.subject_id
            for r in registered_regs
            if r.course_basket_item and r.course_basket_item.subject_id
        ]
        student_slots_qs = TimetableSlot.objects.none()
        if academic_class or registered_basket_ids:
            slot_filter = Q()
            if academic_class:
                slot_filter |= Q(slot_type=TimetableSlot.SlotType.CORE, academic_class=academic_class)
            if registered_basket_ids:
                slot_filter |= Q(
                    slot_type=TimetableSlot.SlotType.BASKET_ELECTIVE,
                    course_basket_item_id__in=registered_basket_ids
                )
            if academic_class and registered_sub_ids:
                slot_filter |= Q(
                    slot_type=TimetableSlot.SlotType.BASKET_ELECTIVE,
                    academic_class=academic_class,
                    course_basket_item__subject_id__in=registered_sub_ids,
                )
            has_reg_lang = any(
                str(getattr(r.course_basket_item, 'paper_type', '') or '').upper() in ('LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE')
                for r in registered_regs
                if r.course_basket_item
            )
            if academic_class and not has_reg_lang and current_sem in (1, 2):
                slot_filter |= Q(
                    academic_class=academic_class,
                    course_category__in=['LANGUAGE', 'SECOND LANGUAGE', 'SECOND_LANG'],
                ) | Q(
                    academic_class=academic_class,
                    course_basket_item__paper_type__in=['LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE'],
                )
            student_slots_qs = TimetableSlot.objects.filter(
                is_active=True
            ).filter(
                Q(teacher_assignment__is_active=True) & (
                    Q(teacher_assignment__approval_status__in=['APPROVED', 'ACTIVE'])
                    | Q(teacher_assignment__approval_status__isnull=True)
                    | Q(teacher_assignment__approval_status='')
                )
            ).filter(slot_filter)
            if current_sem:
                sem_q = (
                    Q(course_basket_item__course_basket__semester_number=current_sem)
                    | Q(teacher_assignment__course_basket_item__course_basket__semester_number=current_sem)
                    | Q(teacher_assignment__subject__semester_number=current_sem)
                    | Q(
                        course_basket_item__isnull=True,
                        teacher_assignment__course_basket_item__isnull=True,
                        teacher_assignment__subject__semester_number__isnull=True,
                    )
                )
                if current_sem in (1, 2) and getattr(academic_class, 'year_number', None) == 1:
                    sem_q |= (
                        Q(academic_class__year_number=1)
                        & (
                            Q(course_category__in=['LANGUAGE', 'SECOND LANGUAGE', 'SECOND_LANG'])
                            | Q(course_basket_item__paper_type__in=['LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE'])
                            | Q(teacher_assignment__course_basket_item__paper_type__in=['LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE'])
                        )
                    )
                student_slots_qs = student_slots_qs.filter(sem_q)
            student_slots_qs = student_slots_qs.select_related(
                'period',
                'academic_class__course',
                'teacher_assignment__subject',
                'teacher_assignment__teacher__user',
                'substitute_teacher__user',
                'classroom'
            ).distinct().order_by('period__day_of_week', 'period__period_number')

        today_timetable = []
        weekly_timetable_count = 0
        seen_today = set()
        for sl in student_slots_qs:
            weekly_timetable_count += 1
            if not sl.period or sl.period.day_of_week != display_day_code:
                continue
            if sl.id in seen_today:
                continue
            seen_today.add(sl.id)
            sub = sl.teacher_assignment.subject if (sl.teacher_assignment and sl.teacher_assignment.subject) else None
            fac = sl.substitute_teacher or (sl.teacher_assignment.teacher if sl.teacher_assignment else None)
            fac_name = (fac.user.get_full_name() or fac.user.username) if (fac and fac.user) else "Faculty"
            start_str = sl.period.start_time.strftime('%H:%M') if sl.period.start_time else ''
            end_str = sl.period.end_time.strftime('%H:%M') if sl.period.end_time else ''
            today_timetable.append({
                "slot_id": sl.id,
                "day_of_week": sl.period.day_of_week,
                "period_number": sl.period.period_number,
                "time_range": f"{start_str}–{end_str}" if (start_str and end_str) else f"Period {sl.period.period_number}",
                "subject_code": sub.code if sub else "",
                "subject_name": sub.name if sub else "Subject",
                "faculty_name": fac_name,
                "class_label": str(sl.academic_class) if sl.academic_class else class_display,
                "classroom": sl.classroom.room_number if sl.classroom else "",
            })

        return Response({
            "student": {
                "name": student_name,
                "admission_number": adm_no,
                "roll_number": roll_no,
                "department": dept_name,
                "photo": getattr(student, 'photo', None) or ""
            },
            "class_info": {
                "id": academic_class.id if academic_class else None,
                "name": class_display,
                "section": class_section if class_section else None,
                "year_number": academic_class.year_number if academic_class else 1,
                "active_semester": current_sem,
                "enabled_semesters": student_enabled_sems,
                "academic_year": academic_year_name,
                "course_code": course_code,
                "course_name": course_name
            },
            "stats": {
                "current_semester": current_sem,
                "overall_attendance_pct": overall_attendance_pct,
                "overall_days_present": tot_present,
                "overall_working_days": tot_working,
                "current_semester_attendance_pct": curr_attendance_pct,
                "current_semester_present": curr_present,
                "current_semester_working": curr_working,
                "cumulative_cgpa": cumulative_cgpa,
                "total_credits_earned": int(total_credits),
                "registered_courses_count": reg_count,
                "registered_credits": reg_credits
            },
            "semester_progress": semester_progress,
            "latest_marks": latest_marks,
            "pending_items": pending_items,
            "disciplinary_clear": disciplinary_clear,
            "recent_notices": recent_notices,
            "today_timetable": {
                "day_code": display_day_code,
                "weekly_count": weekly_timetable_count,
                "slots": today_timetable,
            },
        }, status=status.HTTP_200_OK)


class StudentSelfAttendanceView(APIView):
    """
    GET /api/v1/students/me/attendance/
    Returns all-semester attendance summary table, semester selector breakdown,
    and monthly working/present/absent days breakdown.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        student = getattr(user, 'student_profile', None)
        if not student:
            student = StudentMaster.objects.filter(user=user).select_related('department', 'course').first()
        if not student:
            return Response({"detail": "Student profile record not found."}, status=status.HTTP_404_NOT_FOUND)

        req_sem = request.query_params.get('semester') or request.data.get('semester')
        ctx = _resolve_student_batch_context(student, requested_sem=req_sem)
        enrollment = ctx["enrollment"]
        academic_class = ctx["target_ac"] or ctx["academic_class"]
        current_sem = ctx["current_sem"]
        student_enabled_sems = ctx["student_enabled_sems"]

        class_teacher_name = "Class Teacher"
        if academic_class and academic_class.class_teacher and academic_class.class_teacher.user:
            class_teacher_name = academic_class.class_teacher.user.get_full_name() or academic_class.class_teacher.user.username
        elif academic_class:
            cta = ClassTeacherAssignment.objects.filter(academic_class=academic_class).select_related('faculty').first()
            if cta and cta.faculty:
                class_teacher_name = cta.faculty.get_full_name() or cta.faculty.username

        all_records = list(AttendanceRecord.objects.filter(
            enrollment__student=student
        ).select_related('session', 'enrollment__academic_class').order_by('session__session_date'))

        tot_present = sum(1 for r in all_records if r.status in ['PRESENT', 'LATE', 'EXCUSED'])
        tot_absent = sum(1 for r in all_records if r.status == 'ABSENT')
        tot_working = tot_present + tot_absent if (tot_present + tot_absent) > 0 else len(all_records)
        overall_pct = round((tot_present / tot_working * 100), 1) if tot_working > 0 else 0.0

        semesters_data = []
        by_semester_dict = {}

        max_sem = max([current_sem] + student_enabled_sems + [1])
        for sem in range(1, max_sem + 1):
            is_current = (sem == current_sem)
            status_label = "Ongoing" if is_current else "Completed"

            sem_records = [
                r for r in all_records
                if (r.enrollment and getattr(r.enrollment.academic_class, 'current_semester', None) == sem)
                or (is_current and r.enrollment_id == (enrollment.id if enrollment else None))
            ]

            sem_pres = sum(1 for r in sem_records if r.status in ['PRESENT', 'LATE', 'EXCUSED'])
            sem_abs = sum(1 for r in sem_records if r.status == 'ABSENT')
            sem_work = sem_pres + sem_abs if (sem_pres + sem_abs) > 0 else len(sem_records)
            sem_pct = round((sem_pres / sem_work * 100), 1) if sem_work > 0 else 0.0

            sem_item = {
                "semester": sem,
                "semester_label": f"Semester {sem}",
                "period_status": status_label,
                "status": status_label,
                "is_current": is_current,
                "working_days": sem_work,
                "present_days": sem_pres,
                "absent_days": sem_abs,
                "attendance_pct": sem_pct
            }
            semesters_data.append(sem_item)

            monthly_map = {}
            for r in sem_records:
                s_date = getattr(r.session, 'session_date', None) if r.session else None
                if not s_date:
                    continue
                month_key = s_date.strftime('%B %Y')
                if month_key not in monthly_map:
                    monthly_map[month_key] = {"month": month_key, "working": 0, "present": 0, "absent": 0, "sort_key": s_date.strftime('%Y%m')}
                monthly_map[month_key]["working"] += 1
                if r.status in ['PRESENT', 'LATE', 'EXCUSED']:
                    monthly_map[month_key]["present"] += 1
                elif r.status == 'ABSENT':
                    monthly_map[month_key]["absent"] += 1

            monthly_list = []
            for m_item in sorted(monthly_map.values(), key=lambda x: x['sort_key']):
                m_pct = round((m_item["present"] / m_item["working"] * 100), 1) if m_item["working"] > 0 else 0.0
                monthly_list.append({
                    "month": m_item["month"],
                    "working": m_item["working"],
                    "present": m_item["present"],
                    "absent": m_item["absent"],
                    "attendance_pct": m_pct
                })

            by_semester_dict[str(sem)] = {
                "semester": sem,
                "status": status_label,
                "is_current": is_current,
                "total_working_days": sem_work,
                "present_days": sem_pres,
                "absent_days": sem_abs,
                "attendance_pct": sem_pct,
                "monthly_breakdown": monthly_list
            }

        return Response({
            "summary_stats": {
                "overall_pct": overall_pct,
                "total_present": tot_present,
                "total_absent": tot_absent,
                "total_working_days": tot_working,
                "minimum_requirement": 75,
                "threshold_met": overall_pct >= 75
            },
            "student_info": {
                "department": student.department.name if student.department else (academic_class.course.department.name if academic_class and academic_class.course and academic_class.course.department else ""),
                "academic_year": academic_class.academic_year.name if academic_class and academic_class.academic_year else ""
            },
            "all_semesters": semesters_data,
            "by_semester": by_semester_dict,
            "current_semester": current_sem,
            "class_teacher_name": class_teacher_name,
            "updated_through": timezone.now().strftime('%d %b %Y')
        }, status=status.HTTP_200_OK)


class StudentSelfMarksView(APIView):
    """
    GET /api/v1/students/me/marks/
    Returns full semester-wise marks statement, cumulative CGPA, SGPA per semester,
    course-wise breakdown (internal & ESE), and credits earned with zero dummy numbers.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        student = getattr(user, 'student_profile', None)
        if not student:
            student = StudentMaster.objects.filter(user=user).select_related('department', 'course').first()
        if not student:
            return Response({"detail": "Student profile record not found."}, status=status.HTTP_404_NOT_FOUND)

        req_sem = request.query_params.get('semester')
        ctx = _resolve_student_batch_context(student, requested_sem=req_sem)
        enrollment = ctx["enrollment"]
        academic_class = ctx["target_ac"] or ctx["academic_class"]
        current_sem = ctx["current_sem"]
        dept_obj = student.department or (
            academic_class.course.department
            if academic_class and academic_class.course
            else None
        )
        dept_name = dept_obj.name if dept_obj else ""

        hist_marks = list(HistoricalSemesterMark.objects.filter(student=student).order_by('semester_number'))

        valid_sgpas = [float(m.sgpa) for m in hist_marks if m.sgpa is not None]
        cumulative_cgpa = round(sum(valid_sgpas) / len(valid_sgpas), 2) if valid_sgpas else None
        total_credits = sum([float(m.credits_earned or 0) for m in hist_marks if m.result_status == 'PASSED'])

        last_comp_sem = None
        latest_sgpa = None
        for m in reversed(hist_marks):
            if m.sgpa is not None:
                last_comp_sem = m.semester_number
                latest_sgpa = float(m.sgpa)
                break

        MarkModel = get_grading_mark_model()
        subject_regs = StudentSubjectEnrollment.objects.filter(
            student_academic_enrollment=enrollment
        ).select_related('course_basket_item__subject')
        registered_regs = [r for r in subject_regs if r.status in ['REGISTERED', 'ENROLLED', 'APPROVED']]

        from grading.models import FYUGPMarkRecord, Assessment
        from grading.fyugp import compute_subject_result_row
        from grading.internals import compute_subject_internal_breakdown

        fyugp_by_subj = {}
        marks_by_subj = {}
        assessments_by_subj = {}
        if enrollment:
            for fr in FYUGPMarkRecord.objects.filter(enrollment=enrollment).select_related(
                'assignment__subject', 'assignment__fyugp_mark_config'
            ):
                if fr.assignment and fr.assignment.subject_id:
                    fyugp_by_subj[fr.assignment.subject_id] = fr
            if MarkModel:
                for mr in MarkModel.objects.filter(enrollment=enrollment).select_related('assessment__assignment__subject'):
                    ta = getattr(getattr(mr, 'assessment', None), 'assignment', None)
                    if ta and ta.subject_id:
                        marks_by_subj.setdefault(ta.subject_id, []).append(mr)
            reg_cbi_ids = [r.course_basket_item_id for r in registered_regs if r.course_basket_item_id]
            reg_subj_ids = [
                (r.course_basket_item.subject_id if r.course_basket_item else getattr(r, 'subject_id', None))
                for r in registered_regs
            ]
            reg_subj_ids = [sid for sid in reg_subj_ids if sid]
            ass_q = Q()
            if academic_class:
                ass_q |= Q(assignment__academic_class=academic_class)
            if reg_cbi_ids:
                ass_q |= Q(assignment__course_basket_item_id__in=reg_cbi_ids)
            if dept_obj and reg_subj_ids:
                ass_q |= Q(assignment__target_department=dept_obj, assignment__subject_id__in=reg_subj_ids)
            if ass_q:
                for ass in Assessment.objects.filter(ass_q).select_related('assignment').distinct():
                    ta = getattr(ass, 'assignment', None)
                    if ta and ta.subject_id:
                        assessments_by_subj.setdefault(ta.subject_id, []).append(ass)

        curr_internal_total = 0
        curr_internal_max = 0
        current_courses = []

        for r in registered_regs:
            sub = (r.course_basket_item.subject if r.course_basket_item else None) or getattr(r, 'subject', None)
            if not sub:
                continue
            sub_credits = getattr(sub, 'credits', 4) or 4
            marks_obt = getattr(r, 'internal_marks', None)
            max_m = 25
            ese_obt = None
            ese_max = 75
            tot_scored = marks_obt
            tot_max = 100
            grade_lbl = "Ongoing"

            breakdown = compute_subject_internal_breakdown(
                subject=sub,
                student_marks=marks_by_subj.get(sub.id, []),
                subject_assessments=assessments_by_subj.get(sub.id, []),
                semester_number=current_sem,
            )

            fr = fyugp_by_subj.get(sub.id)
            if fr:
                cfg = getattr(fr.assignment, 'fyugp_mark_config', None)
                row = compute_subject_result_row(sub, cfg, fr)
                if row.get('cca_total') is not None:
                    marks_obt = float(row['cca_total'])
                    max_m = float(row.get('cca_max') or 24)
                else:
                    max_m = float(row.get('cca_max') or 24)
                ese_obt = row.get('ese_total')
                ese_max = float(row.get('ese_max') or 56)
                tot_scored = row.get('course_total') if row.get('course_total') is not None else marks_obt
                tot_max = float(row.get('grand_max') or (sub_credits * 20))
                grade_lbl = row.get('grade') or "Ongoing"

            if breakdown["internal_total"] is not None:
                marks_obt = breakdown["internal_total"]
                max_m = breakdown["internal_max"] or max_m
                tot_scored = breakdown["internal_total"] if tot_scored is None else tot_scored
                grade_lbl = breakdown["grade"] if grade_lbl == "Ongoing" else grade_lbl
            elif marks_obt is None and breakdown["internal_max"]:
                max_m = breakdown["internal_max"]

            if marks_obt is not None:
                curr_internal_total += marks_obt
            curr_internal_max += max_m

            current_courses.append({
                "code": sub.code,
                "name": sub.name,
                "credits": sub_credits,
                "assignment_obtained": breakdown["assignment_obtained"],
                "assignment_max": breakdown["assignment_max"],
                "model_exam_obtained": breakdown["model_exam_obtained"],
                "model_exam_max": breakdown["model_exam_max"],
                "internal_scored": marks_obt,
                "internal_max": max_m,
                "ese_scored": ese_obt,
                "ese_max": ese_max,
                "total_scored": tot_scored,
                "total_max": tot_max,
                "grade": grade_lbl,
            })

        semester_statements = []
        semesters_detail = []

        for m in hist_marks:
            c_list = []
            for sc in (m.subject_marks or []):
                c_list.append({
                    "code": sc.get('code') or sc.get('subject_code', ''),
                    "name": sc.get('name') or sc.get('subject_name', ''),
                    "credits": sc.get('credits', 4),
                    "internal_scored": sc.get('internal_marks'),
                    "internal_max": sc.get('internal_max', 25),
                    "ese_scored": sc.get('ese_marks'),
                    "ese_max": sc.get('ese_max', 75),
                    "total_scored": sc.get('total'),
                    "total_max": sc.get('max_total', 100),
                    "grade": sc.get('grade', 'Passed')
                })

            semesters_detail.append({
                "semester": m.semester_number,
                "is_current": False,
                "status_note": f"{len(c_list)} courses · {m.credits_earned or 0} credits earned · SGPA {m.sgpa or '—'}",
                "credits_earned": float(m.credits_earned or 0),
                "courses": c_list
            })

            semester_statements.append({
                "semester": m.semester_number,
                "internal_scored": float(m.internal_marks) if hasattr(m, 'internal_marks') and m.internal_marks is not None else None,
                "internal_max": 150,
                "ese_scored": float(m.ese_marks) if hasattr(m, 'ese_marks') and m.ese_marks is not None else None,
                "ese_max": 450,
                "total_scored": float(m.total_marks) if m.total_marks is not None else None,
                "total_max": float(m.max_marks or 600),
                "result_label": "Passed · Published" if m.result_status == 'PASSED' else m.result_status,
                "is_published": True,
                "sgpa": float(m.sgpa) if m.sgpa is not None else None,
                "cgpa": cumulative_cgpa
            })

        if not any(s['semester'] == current_sem for s in semesters_detail):
            semesters_detail.append({
                "semester": current_sem,
                "is_current": True,
                "status_note": f"{len(current_courses)} courses · Internal assessment in progress" if current_courses else "No courses registered yet",
                "credits_earned": 0,
                "courses": current_courses
            })

        if not any(st['semester'] == current_sem for st in semester_statements):
            semester_statements.append({
                "semester": current_sem,
                "internal_scored": round(curr_internal_total, 1) if curr_internal_total > 0 else None,
                "internal_max": curr_internal_max if curr_internal_max > 0 else 150,
                "ese_scored": None,
                "ese_max": 450,
                "total_scored": None,
                "total_max": 600,
                "result_label": "Ongoing",
                "is_published": False,
                "sgpa": None,
                "cgpa": cumulative_cgpa
            })

        from academics.models import is_mba_pg_department, is_mca_pg_department
        stu_dept = getattr(student, 'department', None)
        return Response({
            "student": {
                "name": user.get_full_name() or user.username,
                "full_name": user.get_full_name() or user.username,
                "admission_number": student.admission_number,
                "roll_number": enrollment.roll_number if enrollment else "",
                "department": dept_name,
                "department_name": getattr(stu_dept, 'name', None) or dept_name,
                "department_code": getattr(stu_dept, 'code', None) or "",
                "academic_level": getattr(stu_dept, 'academic_level', None) or "UG",
                "is_mba_pg": bool(stu_dept and is_mba_pg_department(stu_dept)),
                "is_mca_pg": bool(stu_dept and is_mca_pg_department(stu_dept)),
                "photo": getattr(student, 'photo', None) or ""
            },
            "current_semester": current_sem,
            "summary": {
                "cgpa": cumulative_cgpa,
                "cgpa_subtitle": f"{int(total_credits)} credits earned" if total_credits > 0 else "Completed semesters",
                "last_completed_semester": last_comp_sem,
                "latest_sgpa": latest_sgpa,
                "latest_sgpa_subtitle": f"Semester {last_comp_sem} result published" if last_comp_sem else "Awaiting examination",
                "credits_earned": int(total_credits),
                "total_credits_attempted": int(total_credits + (len(current_courses) * 4)),
                "backlogs_count": 0,
                "completed_courses_count": sum(len(s['courses']) for s in semesters_detail if not s['is_current']),
                "current_internal_total": round(curr_internal_total, 1),
                "current_internal_max": curr_internal_max if curr_internal_max > 0 else 150,
                "current_internal_subtitle": f"Semester {current_sem} · Internal assessment"
            },
            "semester_statements": semester_statements,
            "semesters": semesters_detail
        }, status=status.HTTP_200_OK)


class StudentSelfProfileView(APIView):
    """
    GET & PATCH /api/v1/students/me/profile/
    Returns full student profile for the authenticated student.
    Students can PATCH ONLY blood_group.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if user.role != CustomUser.Role.STUDENT:
            raise PermissionDenied("Only students can access this endpoint.")
        student = StudentMaster.objects.filter(user=user).select_related(
            'user', 'department', 'course__department'
        ).first()
        if not student:
            return Response({"detail": "Student profile not found."}, status=status.HTTP_404_NOT_FOUND)

        req_sid = str(request.query_params.get('student_id') or '').strip()
        if req_sid and req_sid != str(student.id):
            raise PermissionDenied("Students are only permitted to view their own records.")

        enr = StudentAcademicEnrollment.objects.filter(
            student=student, status__in=['ENROLLED', 'ACTIVE']
        ).select_related('academic_class__academic_year', 'academic_class__course__department').first()
        if not enr:
            enr = StudentAcademicEnrollment.objects.filter(
                student=student
            ).select_related('academic_class__academic_year', 'academic_class__course__department').order_by('-created_at').first()

        ac = enr.academic_class if enr else None
        teacher_name = ""
        if ac:
            ct_assign = ClassTeacherAssignment.objects.filter(academic_class=ac).select_related('faculty').first()
            if ct_assign and ct_assign.faculty:
                teacher_name = ct_assign.faculty.get_full_name() or ct_assign.faculty.username
            elif ac.class_teacher and ac.class_teacher.user:
                teacher_name = ac.class_teacher.user.get_full_name() or ac.class_teacher.user.username

        photo_url = student.photo if (student.photo and (student.photo.startswith('http') or student.photo.startswith('data:'))) else (student.photo if student.photo else None)

        dept_obj = student.course.department if (student.course and student.course.department) else student.department
        dept_name = dept_obj.name if dept_obj else ""
        dept_id = dept_obj.id if dept_obj else None

        full_name = user.get_full_name() or user.username

        return Response({
            "full_name": full_name,
            "name": full_name,
            "username": user.username,
            "email": user.email or "",
            "phone": getattr(user, 'phone_number', '') or getattr(student, 'emergency_contact', '') or "",
            "admission_number": student.admission_number or "",
            "register_number": student.register_number or "",
            "university_reg_no": student.register_number or "",
            "apaar_id": student.apaar_id or "",
            "gender": student.gender or "",
            "date_of_birth": student.date_of_birth.strftime("%Y-%m-%d") if student.date_of_birth else "",
            "blood_group": student.blood_group or "",
            "department": dept_name,
            "department_name": dept_name,
            "department_id": dept_id,
            "course": student.course.name if student.course else "",
            "programme_name": student.course.name if student.course else "",
            "current_semester": ac.current_semester if ac else 1,
            "batch": getattr(ac.academic_year, 'name', '') if (ac and ac.academic_year) else "",
            "batch_name": getattr(ac.academic_year, 'name', '') if (ac and ac.academic_year) else "",
            "class_name": str(ac) if ac else "",
            "section": getattr(ac, 'section', '') or "",
            "roll_number": enr.roll_number if enr else (getattr(student, 'roll_number', '') or ""),
            "class_teacher_name": teacher_name,
            "emergency_contact": student.emergency_contact or "",
            "address": student.address or "",
            "guardian_name": student.father_name or student.mother_name or "",
            "guardian_relationship": student.guardian_relationship or "Parent / Guardian",
            "guardian_email": student.guardian_email or "",
            "guardian_phone": student.guardian_phone or "",
            "photo_url": photo_url,
            "academic_status": student.get_academic_status_display() if hasattr(student, 'get_academic_status_display') else (student.academic_status or "Active"),
            
            "last_login": user.last_login.strftime("%d %b %Y, %I:%M %p") if user.last_login else None,
        }, status=status.HTTP_200_OK)

    def patch(self, request):
        user = request.user
        if user.role != CustomUser.Role.STUDENT:
            raise PermissionDenied("Only students can access this endpoint.")
        student = StudentMaster.objects.filter(user=user).first()
        if not student:
            return Response({"detail": "Student profile not found."}, status=status.HTTP_404_NOT_FOUND)

        req_sid = str(request.query_params.get('student_id') or '').strip()
        if req_sid and req_sid != str(student.id):
            raise PermissionDenied("Students are only permitted to view their own records.")

        disallowed = set(request.data.keys()) - {'blood_group'}
        if disallowed:
            return Response(
                {"detail": "Only blood_group may be updated by students. Contact your Class Teacher for other updates."},
                status=status.HTTP_400_BAD_REQUEST
            )

        if 'blood_group' in request.data:
            bg = str(request.data.get('blood_group') or '').strip().upper()
            allowed = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
            if bg and bg not in allowed:
                return Response(
                    {"detail": f"Invalid blood group. Allowed choices are {', '.join(allowed)}."},
                    status=status.HTTP_400_BAD_REQUEST
                )
            student.blood_group = bg
            student.save(update_fields=['blood_group'])
            return Response({
                "blood_group": student.blood_group,
                "detail": "Blood group updated successfully."
            }, status=status.HTTP_200_OK)

        return Response({"detail": "No valid fields to update."}, status=status.HTTP_400_BAD_REQUEST)


class StudentSelfProfilePhotoView(APIView):
    """
    POST & DELETE /api/v1/students/me/profile/photo/
    Uploads or deletes the profile photo for the authenticated student.
    """
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def post(self, request):
        user = request.user
        if user.role != CustomUser.Role.STUDENT:
            raise PermissionDenied("Only students can access this endpoint.")
        student = StudentMaster.objects.filter(user=user).first()
        if not student:
            return Response({"detail": "Student profile not found."}, status=status.HTTP_404_NOT_FOUND)

        req_sid = str(request.query_params.get('student_id') or '').strip()
        if req_sid and req_sid != str(student.id):
            raise PermissionDenied("Students are only permitted to view their own records.")

        photo_file = request.FILES.get('photo')
        if photo_file:
            if photo_file.size > 3 * 1024 * 1024:
                return Response({"detail": "Profile photo must be smaller than 3 MB."}, status=status.HTTP_400_BAD_REQUEST)
            content = photo_file.read()
            mime_type = photo_file.content_type or 'image/jpeg'
            encoded = base64.b64encode(content).decode('utf-8')
            data_uri = f"data:{mime_type};base64,{encoded}"
            student.photo = data_uri
            student.save(update_fields=['photo'])
            return Response({
                "photo_url": data_uri,
                "detail": "Profile photo updated successfully."
            }, status=status.HTTP_200_OK)

        b64_photo = request.data.get('photo')
        if b64_photo and isinstance(b64_photo, str):
            student.photo = b64_photo
            student.save(update_fields=['photo'])
            return Response({
                "photo_url": student.photo,
                "detail": "Profile photo updated successfully."
            }, status=status.HTTP_200_OK)

        return Response({"detail": "No photo file provided."}, status=status.HTTP_400_BAD_REQUEST)

    def delete(self, request):
        user = request.user
        if user.role != CustomUser.Role.STUDENT:
            raise PermissionDenied("Only students can access this endpoint.")
        student = StudentMaster.objects.filter(user=user).first()
        if not student:
            return Response({"detail": "Student profile not found."}, status=status.HTTP_404_NOT_FOUND)

        req_sid = str(request.query_params.get('student_id') or '').strip()
        if req_sid and req_sid != str(student.id):
            raise PermissionDenied("Students are only permitted to view their own records.")

        student.photo = ''
        student.save(update_fields=['photo'])
        return Response({
            "photo_url": None,
            "detail": "Profile photo removed successfully."
        }, status=status.HTTP_200_OK)


class StudentSelfProgressReportView(APIView):
    """
    GET /api/v1/students/me/progress-report/
    Consolidated progress report: marks history, attendance statement, registered courses, fines.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if user.role != CustomUser.Role.STUDENT:
            raise PermissionDenied("Only students can access this endpoint.")
        student = StudentMaster.objects.filter(user=user).select_related(
            'user', 'department', 'course__department'
        ).first()
        if not student:
            return Response({"detail": "Student profile not found."}, status=status.HTTP_404_NOT_FOUND)

        req_sid = str(request.query_params.get('student_id') or '').strip()
        if req_sid and req_sid != str(student.id):
            raise PermissionDenied("Students are only permitted to view their own records.")

        ctx = _resolve_student_batch_context(student)
        enr = ctx["enrollment"]
        ac = ctx["target_ac"] or ctx["academic_class"]
        current_sem = ctx["current_sem"]

        teacher_name = ""
        if ac:
            ct_assign = ClassTeacherAssignment.objects.filter(academic_class=ac).select_related('faculty').first()
            if ct_assign and ct_assign.faculty:
                teacher_name = ct_assign.faculty.get_full_name() or ct_assign.faculty.username
            elif ac.class_teacher and ac.class_teacher.user:
                teacher_name = ac.class_teacher.user.get_full_name() or ac.class_teacher.user.username

        dept_obj = student.course.department if (student.course and student.course.department) else student.department
        dept_name = dept_obj.name if dept_obj else ""

        photo_url = student.photo if (student.photo and (student.photo.startswith('http') or student.photo.startswith('data:'))) else (student.photo if student.photo else None)

        hist_marks = list(HistoricalSemesterMark.objects.filter(student=student).order_by('semester_number'))
        academic_performance = []
        total_credits = 0
        weighted_grade_sum = 0.0

        for hm in hist_marks:
            sgpa = float(hm.sgpa) if getattr(hm, 'sgpa', None) is not None else None
            cgpa_val = float(hm.cgpa) if getattr(hm, 'cgpa', None) is not None else None
            credits = int(hm.credits_earned) if getattr(hm, 'credits_earned', None) is not None else 0

            int_m = getattr(hm, 'internal_marks_obtained', None)
            if int_m is None and hm.subject_marks:
                sub_ints = [sc.get('internal_marks') for sc in hm.subject_marks if sc.get('internal_marks') is not None]
                int_m = sum(sub_ints) if sub_ints else '—'
            ese_m = getattr(hm, 'ese_marks_obtained', None)
            if ese_m is None and hm.subject_marks:
                sub_eses = [sc.get('ese_marks') for sc in hm.subject_marks if sc.get('ese_marks') is not None]
                ese_m = sum(sub_eses) if sub_eses else '—'

            tot_m = getattr(hm, 'total_marks_obtained', None)
            if tot_m is not None and getattr(hm, 'max_total_marks', None):
                tot_str = f"{tot_m} / {hm.max_total_marks}"
            else:
                tot_str = tot_m if tot_m is not None else '—'

            academic_performance.append({
                "semester": hm.semester_number,
                "internal": int_m if int_m is not None else '—',
                "ese": ese_m if ese_m is not None else '—',
                "total": tot_str,
                "credits": credits,
                "sgpa": sgpa,
                "cgpa": cgpa_val,
                "result": getattr(hm, 'result_status', None) or getattr(hm, 'result', 'Pass'),
            })
            if sgpa and credits:
                weighted_grade_sum += sgpa * credits
                total_credits += credits

        cumulative_cgpa = round(weighted_grade_sum / total_credits, 2) if total_credits > 0 else (
            round(sum(float(hm.sgpa) for hm in hist_marks if hm.sgpa is not None) / len([hm for hm in hist_marks if hm.sgpa is not None]), 2)
            if any(hm.sgpa is not None for hm in hist_marks) else None
        )

        registered_courses = []
        registered_regs = []
        if enr:
            sub_enrollments = StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment=enr, status='REGISTERED'
            ).select_related('course_basket_item__subject', 'course_basket_item__course_basket')
            registered_regs = list(sub_enrollments)
            for se in sub_enrollments:
                item = se.course_basket_item
                sub = item.subject if item else None
                if not sub:
                    continue
                registered_courses.append({
                    "course_code": sub.code,
                    "course_name": sub.name,
                    "course_type": getattr(item, 'paper_type', '') or getattr(sub, 'paper_type', 'Core') or 'Core',
                    "credits": getattr(item, 'credits', None) or getattr(sub, 'credits', 4) or 4,
                    "semester": (getattr(item.course_basket, 'semester_number', None) if getattr(item, 'course_basket', None) else None) or sub.semester_number or current_sem or 1,
                })

        if current_sem and not any(r['semester'] == current_sem for r in academic_performance):
            curr_internal_total = 0
            MarkModel = get_grading_mark_model()
            for r in registered_regs:
                item = r.course_basket_item
                sub = item.subject if item else None
                if not sub:
                    continue
                m_obt = getattr(r, 'internal_marks', None)
                if m_obt is None and MarkModel and enr:
                    try:
                        m_rec = MarkModel.objects.filter(enrollment=enr, assessment__assignment__subject=sub).first()
                        if m_rec and m_rec.marks_obtained is not None:
                            m_obt = float(m_rec.marks_obtained)
                    except Exception:
                        pass
                if m_obt is not None:
                    curr_internal_total += m_obt

            tot_curr_credits = sum(c['credits'] for c in registered_courses)
            academic_performance.append({
                "semester": current_sem,
                "internal": round(curr_internal_total, 1) if curr_internal_total > 0 else '—',
                "ese": 'Awaiting',
                "total": 'In progress',
                "credits": tot_curr_credits if tot_curr_credits > 0 else (len(registered_courses) * 4),
                "sgpa": 'Ongoing',
                "cgpa": cumulative_cgpa,
                "result": 'In Progress',
            })

        all_att_records = list(AttendanceRecord.objects.filter(
            enrollment__student=student
        ).select_related('session', 'enrollment__academic_class').order_by('session__session_date'))

        attendance_statement = []
        max_sem = max(current_sem or 1, 1)
        tot_present = 0
        tot_absent = 0
        tot_working = 0

        for sem in range(1, max_sem + 1):
            is_current = (sem == current_sem)
            status_label = "Ongoing" if is_current else "Completed"
            sem_records = [
                r for r in all_att_records
                if (r.enrollment and getattr(r.enrollment.academic_class, 'current_semester', None) == sem)
                or (is_current and r.enrollment_id == (enr.id if enr else None))
            ]
            sem_pres = sum(1 for r in sem_records if r.status in ['PRESENT', 'LATE', 'EXCUSED'])
            sem_abs = sum(1 for r in sem_records if r.status == 'ABSENT')
            sem_work = sem_pres + sem_abs if (sem_pres + sem_abs) > 0 else len(sem_records)
            sem_pct = round((sem_pres / sem_work * 100), 1) if sem_work > 0 else 0.0

            tot_present += sem_pres
            tot_absent += sem_abs
            tot_working += sem_work

            attendance_statement.append({
                "semester": sem,
                "label": f"Semester {sem}",
                "status": status_label,
                "working_days": sem_work,
                "present_days": sem_pres,
                "absent_days": sem_abs,
                "attendance_pct": sem_pct,
                "is_summary": False
            })

        if len(attendance_statement) > 1:
            overall_pct = round((tot_present / tot_working * 100), 1) if tot_working > 0 else 0.0
            attendance_statement.append({
                "semester": None,
                "label": "Consolidated Total",
                "status": "All Semesters",
                "working_days": tot_working,
                "present_days": tot_present,
                "absent_days": tot_absent,
                "attendance_pct": overall_pct,
                "is_summary": True
            })

        fines = StudentFine.objects.filter(enrollment__student=student)
        open_fines = fines.filter(status=StudentFine.PaymentStatus.UNPAID)
        outstanding_amount = sum(float(f.amount) for f in open_fines)
        disciplinary_summary = {
            "total_actions": fines.count(),
            "open_cases": open_fines.count(),
            "resolved_cases": fines.filter(status__in=[StudentFine.PaymentStatus.PAID, StudentFine.PaymentStatus.WAIVED]).count(),
            "outstanding_fine": outstanding_amount,
        }

        sem_range_label = f"Semester 1 – {current_sem}" if current_sem and current_sem > 1 else (f"Semester {current_sem}" if current_sem else "—")
        curr_sem_att = next((s for s in attendance_statement if s.get('semester') == current_sem), None)
        curr_att_pct = curr_sem_att['attendance_pct'] if curr_sem_att else (
            round((tot_present / tot_working * 100), 1) if tot_working > 0 else None
        )

        is_good_standing = (open_fines.count() == 0) and (curr_att_pct is None or curr_att_pct >= 75.0)

        from .progress_report import build_student_square_progress_report
        box_report = build_student_square_progress_report(student)

        return Response({
            "student": {
                **box_report["student"],
                "name": box_report["student"]["full_name"],
                "guardian_name": box_report["student"].get("guardian_name") or student.father_name or student.mother_name or "",
                "guardian_phone": box_report["student"].get("guardian_phone") or student.guardian_phone or "",
            },
            "generated_date": timezone.now().strftime("%d %B %Y"),
            "semester_range_label": sem_range_label,
            "cumulative_cgpa": cumulative_cgpa,
            "reached_semesters": box_report["reached_semesters"],
            "semesters_boxes": box_report["semesters_boxes"],
            "summary": box_report["summary"],
            "read_only": True,
            "overall_status": {
                "badge": "Good standing" if is_good_standing else "Action Required",
                "note": "Academic standing and attendance compliance are actively tracked for your current semester." if is_good_standing else "Attention required: verify your attendance compliance and resolve any pending disciplinary fines.",
                "cgpa": cumulative_cgpa,
                "attendance_pct": curr_att_pct,
                "disciplinary_clear": open_fines.count() == 0,
            },
            "attendance_statement": attendance_statement,
            "academic_performance": academic_performance,
            "registered_courses": registered_courses,
            "disciplinary_summary": disciplinary_summary,
        }, status=status.HTTP_200_OK)


class StudentSelfDisciplinaryView(APIView):
    """
    GET /api/v1/students/me/disciplinary/
    Returns disciplinary records for the authenticated student only.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if user.role != CustomUser.Role.STUDENT:
            raise PermissionDenied("Only students can access this endpoint.")
        student = StudentMaster.objects.filter(user=user).select_related(
            'user', 'department', 'course__department'
        ).first()
        if not student:
            return Response({"detail": "Student profile not found."}, status=status.HTTP_404_NOT_FOUND)

        req_sid = str(request.query_params.get('student_id') or '').strip()
        if req_sid and req_sid != str(student.id):
            raise PermissionDenied("Students are only permitted to view their own records.")

        ctx_disc = _resolve_student_batch_context(student)
        enr = ctx_disc["enrollment"]
        ac = ctx_disc["target_ac"] or ctx_disc["academic_class"]
        current_sem = ctx_disc["current_sem"]

        teacher_name = ""
        teacher_email = ""
        if ac:
            ct_assign = ClassTeacherAssignment.objects.filter(academic_class=ac).select_related('faculty').first()
            if ct_assign and ct_assign.faculty:
                teacher_name = ct_assign.faculty.get_full_name() or ct_assign.faculty.username
                teacher_email = ct_assign.faculty.email or ""
            elif ac.class_teacher and ac.class_teacher.user:
                teacher_name = ac.class_teacher.user.get_full_name() or ac.class_teacher.user.username
                teacher_email = ac.class_teacher.user.email or ""

        dept_obj = student.course.department if (student.course and student.course.department) else student.department
        dept_name = dept_obj.name if dept_obj else ""

        fines_qs = StudentFine.objects.filter(
            enrollment__student=student
        ).select_related(
            'enrollment__academic_class__academic_year',
            'issued_by'
        ).order_by('-date', '-created_at')

        records = []
        for f in fines_qs:
            f_enr = f.enrollment
            f_ac = f_enr.academic_class if f_enr else None
            enr_semester = getattr(f_ac, 'current_semester', None) or current_sem or 1
            is_resolved = f.status in [StudentFine.PaymentStatus.PAID, StudentFine.PaymentStatus.WAIVED]
            rec_num = f.receipt_number or (f"REC-{f.id:04d}" if isinstance(f.id, int) else f"REC-{str(f.id)[:6].upper()}")
            rec_id = f"DR26{f.id:04d}" if isinstance(f.id, int) else f"DR26{str(f.id)[:6].upper()}"
            records.append({
                "id": str(f.id),
                "record_id": rec_id,
                "semester": enr_semester,
                "date": f.date.strftime("%d %b %Y") if f.date else "Recent",
                "incident_date": f.date.strftime("%d %B %Y") if f.date else "Recent",
                "category": f.fine_type or "Disciplinary",
                "reason": f.reason or f"Disciplinary fine of ₹{f.amount} issued for {f.fine_type}.",
                "action_taken": f.fine_type or "Disciplinary Action",
                "fine_amount": float(f.amount) if f.amount else 0,
                "severity": "Moderate" if float(f.amount) >= 200 else "Low",
                "status": "Resolved" if is_resolved else "Open",
                "reported_by": (f.issued_by.get_full_name() or f.issued_by.username) if f.issued_by else "Department Faculty",
                "description": f.reason or f"Disciplinary fine of ₹{f.amount} issued for {f.fine_type}.",
                "resolution_notes": f"Payment status: {f.status}. Receipt: {rec_num}" if is_resolved else f"Outstanding fine amount: ₹{f.amount}. Due immediately.",
                "closed_date": f.paid_at.strftime("%d %B %Y") if f.paid_at else None,
            })

        open_count = sum(1 for r in records if r['status'] == 'Open')
        resolved_count = sum(1 for r in records if r['status'] == 'Resolved')
        outstanding_fines = sum(
            float(f.amount) for f in fines_qs if f.status == StudentFine.PaymentStatus.UNPAID
        )

        semester_tabs = list(range(1, max(current_sem or 1, 1) + 1))

        is_clear = (open_count == 0 and outstanding_fines == 0 and len(records) == 0)

        return Response({
            'student': {
                'full_name': user.get_full_name() or user.username,
                'name': user.get_full_name() or user.username,
                'admission_number': student.admission_number or '',
                'roll_number': enr.roll_number if enr else (getattr(student, 'roll_number', '') or ''),
                'class_teacher_name': teacher_name,
                'class_teacher_email': teacher_email,
                'department_name': dept_name,
            },
            'summary': {
                'status_label': 'Clear' if is_clear else ('Action Required' if (outstanding_fines > 0 or open_count > 0) else 'Clear'),
                'open_cases': open_count,
                'resolved_cases': resolved_count,
                'outstanding_fines': outstanding_fines,
            },
            'semester_tabs': semester_tabs,
            'records': records,
            'total_records': len(records),
        }, status=status.HTTP_200_OK)


class StudentSelfCourseRegistrationView(APIView):
    """
    GET & POST /api/v1/students/me/course-registration/
    FYUGP Department Basket & Elective Selection Architecture.
    """
    permission_classes = [IsAuthenticated]

    COGNATE_GROUPS = [
        {'BCA', 'BCA1122', 'CS', 'BSC_CS', 'BSC1122', 'COMPUTER SCIENCE', 'IT', 'INFORMATION TECHNOLOGY'},
        {'EL1122', 'ELECTRONICS', 'EC', 'ECE'},
        {'BBA1122', 'BBA', 'COMMERCE', 'MANAGEMENT', 'FINANCE', 'B.COM', 'BCOM'},
        {'BA_CE', 'BA_LIT', 'COMMUNICATIVE ENGLISH', 'ENGLISH LITERATURE'},
        {'ENG', 'ENGLISH'},
    ]

    def get(self, request):
        user = request.user
        student = getattr(user, 'student_profile', None)
        if not student:
            student = StudentMaster.objects.filter(user=user).select_related('department', 'course').first()
        if not student:
            return Response({"detail": "Student profile record not found."}, status=status.HTTP_404_NOT_FOUND)

        requested_sem = request.query_params.get('semester')
        ctx = _resolve_student_batch_context(student, requested_sem=requested_sem)
        enrollment = ctx["enrollment"]
        academic_class = ctx["target_ac"] or ctx["academic_class"]
        current_sem = ctx["current_sem"]
        student_enabled_sems = ctx["student_enabled_sems"]
        has_explicit_governance = ctx["has_explicit_governance"]
        is_sem_open_for_student = (current_sem in student_enabled_sems) or (not has_explicit_governance)

        batch_year = academic_class.academic_year if academic_class else None
        course = academic_class.course if academic_class else (student.course if hasattr(student, 'course') else None)
        department = course.department if course else getattr(student, 'department', None)

        is_junior_basket = current_sem <= 3
        is_senior = current_sem >= 4

        ct_user = getattr(getattr(academic_class, 'class_teacher', None), 'user', None) if academic_class else None
        class_teacher_name = ct_user.get_full_name() if ct_user else ''
        department_name = department.name if department else ''
        batch_name = str(batch_year) if batch_year else ''

        student_dept_code = (department.code or '').upper().strip() if department else ''
        student_dept_name = (department.name or '').upper().strip() if department else ''
        student_course_code = (course.code or '').upper().strip() if course else ''
        student_course_name = (course.name or '').upper().strip() if course else ''

        excluded_dept_terms = {t for t in [student_dept_code, student_dept_name, student_course_code, student_course_name] if t}
        for grp in self.COGNATE_GROUPS:
            if any(term in excluded_dept_terms or term == student_dept_code or term == student_course_code for term in grp):
                excluded_dept_terms.update(grp)

        baskets = CourseBasket.objects.none()
        if is_sem_open_for_student:
            if academic_class:
                baskets = CourseBasket.objects.filter(
                    academic_class=academic_class,
                    semester_number=current_sem,
                    is_active=True
                )
            if not baskets.exists() and department and batch_year:
                baskets = CourseBasket.objects.filter(
                    academic_class__course__department=department,
                    academic_class__academic_year=batch_year,
                    semester_number=current_sem,
                    is_active=True
                )
            if not baskets.exists() and course:
                baskets = CourseBasket.objects.filter(
                    academic_class__course=course,
                    semester_number=current_sem,
                    is_active=True
                )

        def get_teacher_name_for_item(b_item):
            approved_q = Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
            if b_item and department:
                mapped_qs = TeacherAssignment.objects.filter(
                    approved_q,
                    target_department=department,
                    is_active=True,
                ).filter(
                    Q(course_basket_item=b_item) | Q(subject_id=b_item.subject_id)
                )
                if course:
                    stream_assign = mapped_qs.filter(target_course=course).select_related('teacher__user').order_by('-is_primary', 'id').first()
                    if stream_assign and stream_assign.teacher and getattr(stream_assign.teacher, 'user', None):
                        u = stream_assign.teacher.user
                        return f"{u.first_name} {u.last_name}".strip() or u.username
                mapped_assign = mapped_qs.filter(
                    Q(target_course=course) | Q(target_course__isnull=True) if course else Q()
                ).select_related('teacher__user').order_by('-is_primary', 'id').first()
                if mapped_assign and mapped_assign.teacher and getattr(mapped_assign.teacher, 'user', None):
                    u = mapped_assign.teacher.user
                    return f"{u.first_name} {u.last_name}".strip() or u.username

            if academic_class and b_item.subject_id:
                assign = TeacherAssignment.objects.filter(
                    approved_q,
                    academic_class=academic_class, subject=b_item.subject, is_active=True
                ).select_related('teacher__user').order_by('-is_primary', 'id').first()
                if assign and assign.teacher and getattr(assign.teacher, 'user', None):
                    u = assign.teacher.user
                    return f"{u.first_name} {u.last_name}".strip() or u.username

            assign = TeacherAssignment.objects.filter(
                approved_q,
                course_basket_item=b_item, target_department__isnull=True, is_active=True
            ).select_related('teacher__user').order_by('-is_primary', 'id').first()
            if not assign:
                assign = TeacherAssignment.objects.filter(
                    approved_q,
                    course_basket_item=b_item, is_active=True
                ).select_related('teacher__user').order_by('-is_primary', 'id').first()
            if not assign and b_item.subject_id and batch_year:
                assign = TeacherAssignment.objects.filter(
                    approved_q,
                    academic_class__academic_year=batch_year, subject_id=b_item.subject_id, is_active=True
                ).select_related('teacher__user').first()
            if assign and assign.teacher and getattr(assign.teacher, 'user', None):
                u = assign.teacher.user
                return f"{u.first_name} {u.last_name}".strip() or u.username
            return "Faculty Assigned"

        all_regs = []
        already_registered_ids = []
        now = timezone.now()
        from academics.models import MbaSchemeConfig, MbaStudentEnrollment, is_mba_pg_department
        is_mba_pg = bool(department and is_mba_pg_department(department))

        if enrollment:
            raw_regs = list(StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment=enrollment
            ).select_related(
                'course_basket_item__subject__course__department',
                'course_basket_item__course_basket__academic_class__course__department'
            ))

            for r in raw_regs:
                cbi = r.course_basket_item
                if not cbi or not cbi.subject:
                    continue

                sub = cbi.subject
                item_sem = cbi.course_basket.semester_number if cbi.course_basket else current_sem
                pt = (cbi.paper_type or '').upper()
                is_elective = any(k in pt for k in ['MINOR', 'MDC', 'MULTI'])

                off_dept = (
                    getattr(getattr(sub, 'course', None), 'department', None) or
                    (getattr(getattr(getattr(cbi, 'course_basket', None), 'academic_class', None), 'course', None) and cbi.course_basket.academic_class.course.department)
                )

                is_invalid_own_elective = False
                if not is_mba_pg and item_sem <= 3 and is_elective and off_dept:
                    off_code = (off_dept.code or '').upper().strip()
                    off_name = (off_dept.name or '').upper().strip()
                    if (department and off_dept.id == department.id) or off_code in excluded_dept_terms or off_name in excluded_dept_terms:
                        is_invalid_own_elective = True

                if is_invalid_own_elective:
                    if r.status != 'WITHDRAWN':
                        try:
                            StudentSubjectEnrollment.objects.filter(id=r.id).update(
                                status=StudentSubjectEnrollment.Status.WITHDRAWN,
                                dropped_at=now
                            )
                            r.status = 'WITHDRAWN'
                        except Exception:
                            pass
                    continue

                all_regs.append(r)
                if r.status == 'REGISTERED' and item_sem == current_sem:
                    already_registered_ids.append(str(cbi.id))

        def make_course_dict(r):
            cbi = r.course_basket_item
            sub = cbi.subject if cbi else None
            if not sub:
                return None
            off_dept = sub.course.department if getattr(sub, 'course', None) else None
            sem_num = cbi.course_basket.semester_number if (cbi and cbi.course_basket_id) else current_sem
            return {
                "id": r.id,
                "item_id": str(cbi.id) if cbi else str(r.id),
                "course_id": sub.id,
                "code": sub.code,
                "name": sub.name,
                "course_code": sub.code,
                "course_name": sub.name,
                "course_type": getattr(cbi, 'paper_type', 'CORE') if cbi else 'CORE',
                "category": getattr(cbi, 'paper_type', 'CORE') if cbi else 'CORE',
                "credits": getattr(sub, 'credits', 4) or 4,
                "status": r.status,
                "semester": sem_num,
                "offering_department_id": off_dept.id if off_dept else None,
                "offering_department_name": off_dept.name if off_dept else "",
                "faculty_name": get_teacher_name_for_item(cbi) if cbi else "Faculty Assigned",
            }

        current_sem_regs = []
        past_registrations = []
        for r in all_regs:
            d = make_course_dict(r)
            if not d:
                continue
            cbi = r.course_basket_item
            sem_num = cbi.course_basket.semester_number if (cbi and cbi.course_basket_id) else current_sem
            if sem_num < current_sem:
                d['status'] = 'Verified'
                past_registrations.append(d)
            elif sem_num == current_sem:
                if r.status == 'REGISTERED':
                    current_sem_regs.append(d)

        if is_mba_pg and department and current_sem:
            mba_scheme_qs = (
                MbaSchemeConfig.objects.filter(
                    department=department,
                    semester=int(current_sem),
                    is_active=True,
                )
                .prefetch_related(
                    'core_subjects',
                    'tracks__major_pool_subjects',
                    'tracks__minor_pool_subjects',
                )
                .order_by('-id')
            )
            if batch_year:
                mba_scheme_qs = mba_scheme_qs.filter(academic_year=batch_year)
            mba_scheme = mba_scheme_qs.first()

            def _mba_faculty_name(sub_obj):
                if academic_class and sub_obj:
                    ta = (
                        TeacherAssignment.objects.filter(
                            academic_class=academic_class,
                            subject=sub_obj,
                            is_active=True,
                            approval_status='APPROVED',
                        )
                        .select_related('teacher__user')
                        .order_by('-is_primary', 'id')
                        .first()
                    )
                    if ta and ta.teacher and ta.teacher.user:
                        u = ta.teacher.user
                        return f"{u.first_name} {u.last_name}".strip() or u.username
                return "Faculty Assigned"

            if mba_scheme:
                mba_enr = (
                    MbaStudentEnrollment.objects.filter(student=student, scheme=mba_scheme)
                    .exclude(status=MbaStudentEnrollment.Status.WITHDRAWN)
                    .select_related('major_track')
                    .prefetch_related('major_track__major_pool_subjects', 'selected_minor_subjects')
                    .first()
                )
                mba_opted = []
                if mba_scheme.is_common_flow or (mba_enr and mba_enr.major_track):
                    seen_mba_subs = set()

                    def _add_mba_course(sub_obj, cat_label, type_code, status_txt='Registered'):
                        if not sub_obj or not getattr(sub_obj, 'is_active', True) or sub_obj.id in seen_mba_subs:
                            return
                        seen_mba_subs.add(sub_obj.id)
                        mba_opted.append({
                            "id": f"mba-{mba_scheme.id}-{sub_obj.id}",
                            "item_id": str(sub_obj.id),
                            "course_id": sub_obj.id,
                            "code": sub_obj.code,
                            "name": sub_obj.name,
                            "course_code": sub_obj.code,
                            "course_name": sub_obj.name,
                            "course_type": cat_label,
                            "category": type_code,
                            "credits": getattr(sub_obj, 'credits', 4) or 4,
                            "status": status_txt,
                            "semester": int(current_sem),
                            "offering_department_id": department.id,
                            "offering_department_name": department.name,
                            "faculty_name": _mba_faculty_name(sub_obj),
                        })

                    for s in mba_scheme.core_subjects.filter(is_active=True):
                        _add_mba_course(s, "Common Core", "CORE", "Registered")

                    if not mba_scheme.is_common_flow and mba_enr and mba_enr.major_track:
                        maj_t = mba_enr.major_track
                        for s in maj_t.major_pool_subjects.filter(is_active=True):
                            _add_mba_course(s, f"{maj_t.name} Major", "MAJOR", "Registered")

                        tracks_by_minor = {}
                        for tr in mba_scheme.tracks.all():
                            if tr.is_active:
                                for ms in tr.minor_pool_subjects.all():
                                    tracks_by_minor.setdefault(ms.id, []).append(tr)
                        for s in mba_enr.selected_minor_subjects.filter(is_active=True):
                            cands = tracks_by_minor.get(s.id, [])
                            src_t = next((t for t in cands if t.id != maj_t.id), cands[0] if cands else None)
                            lbl = f"{src_t.name} Minor" if src_t else "Minor Elective"
                            _add_mba_course(s, lbl, "MINOR", "Registered")

                current_sem_regs = mba_opted
                is_sem_open_for_student = True

        is_registered = len(current_sem_regs) > 0
        total_credits = sum(c['credits'] for c in current_sem_regs)

        class_ta_item_ids = set(TeacherAssignment.objects.filter(
            academic_class=academic_class,
            is_active=True
        ).values_list('course_basket_item_id', flat=True)) if academic_class else set()

        approved_q = Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
        shared_target_item_ids = set()
        if department:
            shared_tas_qs = TeacherAssignment.objects.filter(
                approved_q,
                target_department=department,
                is_active=True,
                course_basket_item__isnull=False,
                course_basket_item__is_active=True,
                course_basket_item__course_basket__semester_number=current_sem,
            )
            if course:
                shared_tas_qs = shared_tas_qs.filter(Q(target_course=course) | Q(target_course__isnull=True))
            if batch_year:
                ay_shared_qs = shared_tas_qs.filter(academic_class__academic_year=batch_year)
                if ay_shared_qs.exists():
                    shared_tas_qs = ay_shared_qs
            shared_target_item_ids = set(shared_tas_qs.values_list('course_basket_item_id', flat=True))

        cohort_basket_items = CourseBasketItem.objects.filter(
            Q(course_basket__in=baskets) | Q(id__in=shared_target_item_ids),
            is_active=True
        ).filter(
            Q(subject__course__department=department) |
            Q(id__in=class_ta_item_ids) |
            Q(id__in=shared_target_item_ids) |
            Q(paper_type__in=['AEC', 'SECOND_LANG', 'LANGUAGE'])
        ).select_related('subject', 'subject__course__department', 'course_basket').order_by('id').distinct()

        if not cohort_basket_items.exists() and baskets.exists():
            cohort_basket_items = CourseBasketItem.objects.filter(
                course_basket__in=baskets, is_active=True
            ).select_related('subject', 'subject__course__department', 'course_basket').order_by('id')

        core_papers = []
        english_papers = []
        second_language_papers = []
        available_papers = []

        HOME_CORE_TYPES = {'DSC', 'CORE', 'MAJOR', 'VAC', 'SEC', 'FOUNDATION', 'PRACTICAL', 'ELECTIVE', 'DSE', 'DES'}

        for it in cohort_basket_items:
            sub = it.subject
            canonical_type = str(it.paper_type or getattr(sub, 'subject_type', 'CORE')).upper().strip()
            sub_name_upper = (sub.name or '').upper() if sub else ''
            sub_code_upper = (sub.code or '').upper() if sub else ''
            is_second_lang = canonical_type in ('SECOND_LANG', 'LANGUAGE', 'SECOND LANGUAGE') or any(sub_code_upper.startswith(p) for p in ['MAL', 'HIN', 'ARB', 'SAN'])
            is_english = bool(
                not is_second_lang
                and (
                    canonical_type == 'AEC'
                    or bool(getattr(it, 'is_common_subject', False) and ('ENGLISH' in sub_name_upper or sub_code_upper.startswith('ENG')))
                    or (canonical_type not in HOME_CORE_TYPES and ('ENGLISH' in sub_name_upper or sub_code_upper.startswith('ENG')))
                )
            )

            is_outward_elective = (
                canonical_type in ['MINOR', 'MINOR 1', 'MINOR_1', 'MINOR 2', 'MINOR_2', 'MDC', 'MULTIDISCIPLINARY'] or
                'MINOR' in canonical_type or 'MDC' in canonical_type
            )

            off_dept = sub.course.department if getattr(sub, 'course', None) else None
            # For items explicitly mapped to target_department=department via Common/Sharing, keep English/SecondLang routed via language buckets cleanly
            if it.id in shared_target_item_ids and is_outward_elective:
                continue
            item_dict = {
                "id": it.id,
                "item_id": str(it.id),
                "basket_item_id": str(it.id),
                "subject_id": str(sub.id) if sub else "",
                "code": sub.code if sub else getattr(it, 'code', ''),
                "name": sub.name if sub else getattr(it, 'name', ''),
                "course_code": sub.code if sub else getattr(it, 'code', ''),
                "course_name": sub.name if sub else getattr(it, 'name', ''),
                "paper_type": canonical_type,
                "credits": getattr(sub, 'credits', 4) or 4,
                "faculty_name": get_teacher_name_for_item(it),
                "department_id": off_dept.id if off_dept else None,
                "department_name": off_dept.name if off_dept else (student_dept_name or "Department"),
                "is_mandatory": False
            }

            if is_senior:
                item_dict["is_mandatory"] = True
                core_papers.append(item_dict)
                available_papers.append(item_dict)
            else:
                if is_outward_elective:
                    continue

                # Avoid double-counting shared English/Language items handled by collect_sem12_language_papers
                if it.id in shared_target_item_ids and (is_english or is_second_lang):
                    continue

                if current_sem in [1, 2]:
                    if is_second_lang:
                        second_language_papers.append(item_dict)
                        available_papers.append(item_dict)
                    elif is_english:
                        english_papers.append(item_dict)
                        available_papers.append(item_dict)
                    elif canonical_type in HOME_CORE_TYPES:
                        item_dict["is_mandatory"] = True
                        core_papers.append(item_dict)
                        available_papers.append(item_dict)

                elif current_sem == 3:
                    if canonical_type in HOME_CORE_TYPES and not is_english and not is_second_lang:
                        item_dict["is_mandatory"] = True
                        core_papers.append(item_dict)
                        available_papers.append(item_dict)

        # Include department-mapped Common English & active Second Language items in Sem 1-2
        # using shared language collection logic
        second_language_groups = []
        if current_sem in [1, 2] and (academic_class or department):
            from .utils import collect_sem12_language_papers
            second_language_groups = collect_sem12_language_papers(
                acad_class=academic_class,
                student_dept=department,
                semester_int=current_sem,
                get_teacher_name_for_item=get_teacher_name_for_item,
                available_papers=available_papers,
                english_papers=english_papers,
                second_language_papers=second_language_papers,
                student_course=course,
            )

        other_departments = Department.objects.filter(is_active=True).order_by('name')
        if department:
            other_departments = other_departments.exclude(id=department.id)
        if excluded_dept_terms:
            other_departments = other_departments.exclude(
                Q(code__in=excluded_dept_terms) | Q(name__in=excluded_dept_terms)
            )

        MINOR_1_TYPES = [CourseBasketItem.PaperType.MINOR_1, 'MINOR 1', 'MINOR_1', CourseBasketItem.PaperType.MINOR, 'MINOR']
        MINOR_2_TYPES = [CourseBasketItem.PaperType.MINOR_2, 'MINOR 2', 'MINOR_2']
        MDC_TYPES = [CourseBasketItem.PaperType.MDC, 'MDC', 'MULTIDISCIPLINARY', 'MULTI', 'Multi-Disciplinary']
        EXCLUDE_TYPES = ['CORE', 'ELECTIVE', 'VAC', 'SEC', 'AEC', 'PRACTICAL', 'FOUNDATION', 'SECOND_LANG', 'LANGUAGE', 'DSC', 'MAJOR']

        minor_1_departments = []
        minor_2_departments = []
        mdc_departments = []
        eligible_departments = []

        all_m1_courses = []
        all_m2_courses = []
        all_mdc_courses = []

        if not is_senior:
            approved_map_q = Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
            for d in other_departments:
                dept_basket_items = CourseBasketItem.objects.filter(
                    Q(course_basket__academic_class__course__department=d) | Q(subject__course__department=d),
                    course_basket__is_active=True,
                    is_active=True
                ).filter(
                    Q(course_basket__academic_class__isnull=True)
                    | (
                        Q(course_basket__academic_class__is_active=True)
                        & Q(course_basket__academic_class__academic_year__is_archived=False)
                    )
                ).select_related('subject', 'course_basket__academic_class')

                sem_items = dept_basket_items.filter(course_basket__semester_number=current_sem)
                if batch_year:
                    batch_sem_items = sem_items.filter(course_basket__academic_class__academic_year=batch_year)
                    if batch_sem_items.exists():
                        sem_items = batch_sem_items
                if not sem_items.exists():
                    batch_items = dept_basket_items.filter(course_basket__academic_class__academic_year=batch_year) if batch_year else CourseBasketItem.objects.none()
                    sem_items = batch_items if batch_items.exists() else dept_basket_items

                sem_item_ids = list(sem_items.values_list('id', flat=True))
                restricted_away_ids = set()
                if sem_item_ids and department:
                    sem_tas = list(
                        TeacherAssignment.objects.filter(
                            approved_map_q,
                            course_basket_item_id__in=sem_item_ids,
                            is_active=True,
                        ).values('course_basket_item_id', 'target_department_id', 'target_course_id')
                    )
                    has_tgt = {t['course_basket_item_id'] for t in sem_tas if t['target_department_id']}
                    has_glob = {t['course_basket_item_id'] for t in sem_tas if not t['target_department_id']}
                    matched_for_stu = {
                        t['course_basket_item_id']
                        for t in sem_tas
                        if t['target_department_id'] == department.id
                        and (not t['target_course_id'] or not course or t['target_course_id'] == course.id)
                    }
                    restricted_away_ids = (has_tgt - has_glob) - matched_for_stu

                m1_papers = []
                m2_papers = []
                mdc_dept_papers = []
                all_dept_papers = []

                seen_m1 = set()
                for it in sem_items.filter(paper_type__in=MINOR_1_TYPES).exclude(paper_type__in=MINOR_2_TYPES + EXCLUDE_TYPES):
                    sub = it.subject
                    if sub and sub.id not in seen_m1 and it.id not in restricted_away_ids:
                        p_dict = {
                            "id": it.id,
                            "item_id": str(it.id),
                            "basket_item_id": str(it.id),
                            "subject_id": sub.id,
                            "code": sub.code,
                            "name": sub.name,
                            "course_code": sub.code,
                            "course_name": sub.name,
                            "paper_type": it.paper_type,
                            "credits": sub.credits or 3,
                            "faculty_name": get_teacher_name_for_item(it),
                            "department_id": d.id,
                            "department_name": d.name,
                            "offering_department_id": d.id,
                            "offering_department_name": d.name,
                        }
                        m1_papers.append(p_dict)
                        all_dept_papers.append(p_dict)
                        all_m1_courses.append(p_dict)
                        seen_m1.add(sub.id)

                seen_m2 = set()
                for it in sem_items.filter(paper_type__in=MINOR_2_TYPES).exclude(paper_type__in=['MINOR 1', 'MINOR_1'] + EXCLUDE_TYPES):
                    sub = it.subject
                    if sub and sub.id not in seen_m2 and it.id not in restricted_away_ids:
                        p_dict = {
                            "id": it.id,
                            "item_id": str(it.id),
                            "basket_item_id": str(it.id),
                            "subject_id": sub.id,
                            "code": sub.code,
                            "name": sub.name,
                            "course_code": sub.code,
                            "course_name": sub.name,
                            "paper_type": it.paper_type,
                            "credits": sub.credits or 3,
                            "faculty_name": get_teacher_name_for_item(it),
                            "department_id": d.id,
                            "department_name": d.name,
                            "offering_department_id": d.id,
                            "offering_department_name": d.name,
                        }
                        m2_papers.append(p_dict)
                        all_dept_papers.append(p_dict)
                        all_m2_courses.append(p_dict)
                        seen_m2.add(sub.id)

                if current_sem in [1, 2]:
                    seen_mdc = set()
                    for it in sem_items.filter(paper_type__in=MDC_TYPES).exclude(paper_type__in=EXCLUDE_TYPES):
                        sub = it.subject
                        if sub and sub.id not in seen_mdc and it.id not in restricted_away_ids:
                            p_dict = {
                                "id": it.id,
                                "item_id": str(it.id),
                                "basket_item_id": str(it.id),
                                "subject_id": sub.id,
                                "code": sub.code,
                                "name": sub.name,
                                "course_code": sub.code,
                                "course_name": sub.name,
                                "paper_type": "MDC",
                                "credits": sub.credits or 3,
                                "faculty_name": get_teacher_name_for_item(it),
                                "department_id": d.id,
                                "department_name": d.name,
                                "offering_department_id": d.id,
                                "offering_department_name": d.name,
                            }
                            mdc_dept_papers.append(p_dict)
                            all_dept_papers.append(p_dict)
                            all_mdc_courses.append(p_dict)
                            seen_mdc.add(sub.id)

                if m1_papers:
                    minor_1_departments.append({
                        "department_id": d.id,
                        "department_code": d.code,
                        "department_name": d.name,
                        "papers": m1_papers
                    })
                if m2_papers:
                    minor_2_departments.append({
                        "department_id": d.id,
                        "department_code": d.code,
                        "department_name": d.name,
                        "papers": m2_papers
                    })
                if mdc_dept_papers:
                    mdc_departments.append({
                        "department_id": d.id,
                        "department_code": d.code,
                        "department_name": d.name,
                        "papers": mdc_dept_papers
                    })
                if all_dept_papers:
                    eligible_departments.append({
                        "department_id": d.id,
                        "department_code": d.code,
                        "department_name": d.name,
                        "papers": all_dept_papers
                    })

        mdc_language_pool = []
        sem3_language_mdc_streams = []
        sem3_mdc_departments = []

        if current_sem == 3:
            from .utils import build_sem3_mdc_data
            mdc_language_pool, sem3_language_mdc_streams, sem3_mdc_departments = build_sem3_mdc_data(
                academic_class,
                department,
                excluded_dept_terms,
                get_teacher_name_for_item,
            )
            seen_s3_all = {str(x.get('item_id')) for x in all_mdc_courses}
            for mp in mdc_language_pool:
                if str(mp['item_id']) not in seen_s3_all:
                    all_mdc_courses.append(mp)
                    seen_s3_all.add(str(mp['item_id']))

        departments = [
            {
                "id": d.id,
                "name": d.name,
                "code": getattr(d, 'code', d.name),
            }
            for d in other_departments
        ]

        reg_sems = set()
        for r in all_regs:
            cbi = r.course_basket_item
            if cbi and cbi.course_basket_id:
                reg_sems.add(cbi.course_basket.semester_number)
        if has_explicit_governance:
            basket_sems = set(student_enabled_sems)
        else:
            basket_sems = {b.semester_number for b in CourseBasket.objects.filter(academic_class=academic_class, is_active=True)} if academic_class else set()
        all_tabs_sems = reg_sems | basket_sems | ({current_sem} if is_sem_open_for_student else set())
        if not all_tabs_sems:
            all_tabs_sems = {current_sem}

        semester_tabs = [
            {
                "semester": s,
                "label": "Semester {}{}".format(s, " · Current" if s == current_sem else ""),
                "is_current": s == current_sem,
                "status": "Verified" if s < current_sem else ("Submitted" if is_registered else "Pending"),
            }
            for s in sorted(all_tabs_sems)
        ]

        available_baskets = {
            "is_senior": is_senior,
            "is_junior_basket": is_junior_basket,
            "semester": current_sem,
            "required_count": 6,
            "core_papers": core_papers,
            "english_papers": english_papers if current_sem in [1, 2] else [],
            "second_language_papers": second_language_papers if current_sem in [1, 2] else [],
            "second_language_groups": second_language_groups,
            "sem3_language_mdc_streams": sem3_language_mdc_streams,
            "minor_1_departments": minor_1_departments,
            "minor_2_departments": minor_2_departments,
            "mdc_departments": mdc_departments if current_sem in [1, 2] else sem3_mdc_departments,
            "mdc_papers": mdc_language_pool if current_sem == 3 else all_mdc_courses,
            "eligible_departments": eligible_departments,
            "already_registered_ids": already_registered_ids,
            "available_papers": available_papers,
            "core_courses": core_papers,
            "english_courses": english_papers if current_sem in [1, 2] else [],
            "minor_1_courses": all_m1_courses,
            "minor_2_courses": all_m2_courses,
            "mdc_courses": all_mdc_courses,
            "language_courses": second_language_papers if current_sem in [1, 2] else [],
            "departments": departments,
            "core_papers_alias": core_papers,
            "minor1_options": all_m1_courses,
            "minor2_options": all_m2_courses,
            "mdc_options": all_mdc_courses,
            "language_options": second_language_papers if current_sem in [1, 2] else [],
            "offering_departments": departments,
        }

        return Response({
            "current_semester": current_sem,
            "student": {
                "name": user.get_full_name() or user.username,
                "admission_number": student.admission_number,
                "roll_number": enrollment.roll_number if enrollment else "",
                "department": department_name,
                "department_name": department_name,
                "department_code": department.code if department else "",
                "department_id": department.id if department else None,
                "academic_level": getattr(department, "academic_level", "UG") if department else "UG",
                "course": course.name if course else "Course",
                "class_name": str(academic_class) if academic_class else "",
                "class_teacher_name": class_teacher_name,
                "batch_name": batch_name,
                "academic_year": batch_name,
            },
            "summary": {
                "opted_courses_count": len(current_sem_regs),
                "current_opted_count": len(current_sem_regs),
                "opted_credits": total_credits,
                "completed_semesters_count": len([s for s in all_tabs_sems if s < current_sem]),
                "completed_registrations": max(current_sem - 1, 0),
                "pending_verifications": 1 if not is_registered else 0,
                "registration_deadline": "20 Oct" if is_sem_open_for_student else "Closed",
                "deadline_display": "Open" if is_sem_open_for_student else "Closed by Admin",
                "registration_open": is_sem_open_for_student,
                "enabled_semesters": student_enabled_sems,
                "is_submitted": is_registered,
                "status": "Submitted" if is_registered else ("Pending" if is_sem_open_for_student else "Closed"),
            },
            "active_registration": {
                "semester": current_sem,
                "request_id": "REG-{}-S{}".format(student.admission_number or 'ST', current_sem),
                "status": "Submitted" if is_registered else "Pending Verification",
                "is_locked": False,
                "total_credits": total_credits,
                "opted_courses": current_sem_regs,
            },
            "past_registrations": past_registrations,
            "semester_tabs": semester_tabs,
            "available_baskets": available_baskets,
        }, status=status.HTTP_200_OK)

    def post(self, request):
        user = request.user
        student = getattr(user, 'student_profile', None)
        if not student:
            student = StudentMaster.objects.filter(user=user).first()
        if not student:
            return Response({"detail": "Student profile not found."}, status=status.HTTP_404_NOT_FOUND)

        req_sid = str(request.query_params.get('student_id') or '').strip()
        if req_sid and req_sid != str(student.id):
            raise PermissionDenied("Students are only permitted to view their own records.")

        req_sem = request.data.get('semester')
        ctx = _resolve_student_batch_context(student, requested_sem=req_sem)
        enrollment = ctx["enrollment"]
        if not enrollment:
            return Response({"detail": "Active academic enrollment not found."}, status=status.HTTP_404_NOT_FOUND)

        academic_class = ctx["target_ac"] or ctx["academic_class"]
        course = academic_class.course if academic_class else getattr(student, 'course', None)
        department = course.department if course else getattr(student, 'department', None)
        current_sem = ctx["current_sem"]

        if ctx["has_explicit_governance"] and current_sem not in ctx["student_enabled_sems"]:
            raise PermissionDenied(
                f"Course registration for Semester {current_sem} is currently disabled for Students by Admin."
            )

        student_dept_code = (department.code or '').upper().strip() if department else ''
        student_dept_name = (department.name or '').upper().strip() if department else ''
        student_course_code = (course.code or '').upper().strip() if course else ''
        student_course_name = (course.name or '').upper().strip() if course else ''

        excluded_dept_terms = {t for t in [student_dept_code, student_dept_name, student_course_code, student_course_name] if t}
        for grp in self.COGNATE_GROUPS:
            if any(term in excluded_dept_terms or term == student_dept_code or term == student_course_code for term in grp):
                excluded_dept_terms.update(grp)

        raw_ids = (
            request.data.get('selected_item_ids') or
            request.data.get('course_ids') or
            request.data.get('course_basket_item_ids') or
            []
        )
        for key in ['english_course_id', 'second_language_course_id', 'minor_1_course_id', 'minor_2_course_id', 'mdc_course_id']:
            val = request.data.get(key)
            if val is not None:
                raw_ids = list(raw_ids) + [val]
        lang_ids = request.data.get('language_course_ids') or []
        raw_ids = list(raw_ids) + list(lang_ids)

        clean_ids = []
        for x in raw_ids:
            try:
                v = int(x)
                if v > 0:
                    clean_ids.append(v)
            except (TypeError, ValueError):
                pass
        clean_ids = list(set(clean_ids))

        if not clean_ids:
            return Response({"detail": "No valid course IDs provided for registration."}, status=status.HTTP_400_BAD_REQUEST)

        for item_id in clean_ids:
            cbi = CourseBasketItem.objects.select_related(
                'subject__course__department',
                'course_basket__academic_class__course__department'
            ).filter(id=item_id).first()
            if not cbi:
                continue
            item_sem = cbi.course_basket.semester_number if cbi.course_basket else current_sem
            if item_sem <= 3:
                item_pt = (cbi.paper_type or '').upper()
                is_elective = any(pt in item_pt for pt in ['MINOR', 'MDC', 'MULTI'])
                if is_elective:
                    from .utils import classify_sem3_mdc_stream
                    from common.utils import classify_language_department
                    off_dept = (
                        getattr(getattr(cbi.subject, 'course', None), 'department', None) or
                        (getattr(getattr(cbi.course_basket, 'academic_class', None), 'course', None) and cbi.course_basket.academic_class.course.department)
                    )
                    mdc_stream = classify_sem3_mdc_stream(cbi.subject, off_dept)
                    student_is_eng = bool(department and classify_language_department(department).get('is_english_department'))
                    is_exempt_lang_mdc = (
                        mdc_stream in ('MAL_MDC', 'HIN_MDC', 'ARB_MDC')
                        or bool(off_dept and classify_language_department(off_dept).get('is_second_language_department'))
                        or (mdc_stream in ('COMM_ENG', 'LIT_ENG') and not student_is_eng)
                    )
                    if off_dept and not is_exempt_lang_mdc:
                        if department and off_dept.id == department.id:
                            return Response({
                                "detail": f"Course '{cbi.subject.name}' cannot be chosen as an elective because it is offered by your own department ({department.name})."
                            }, status=status.HTTP_400_BAD_REQUEST)
                        off_dept_code = (off_dept.code or '').upper().strip()
                        off_dept_name = (off_dept.name or '').upper().strip()
                        if off_dept_code in excluded_dept_terms or off_dept_name in excluded_dept_terms:
                            return Response({
                                "detail": f"Course '{cbi.subject.name}' cannot be chosen as an elective because it belongs to an allied/cognate program ({off_dept.name})."
                            }, status=status.HTTP_400_BAD_REQUEST)

        target_sems = set(CourseBasketItem.objects.filter(
            id__in=clean_ids
        ).values_list('course_basket__semester_number', flat=True).distinct())

        target_sems.add(current_sem)
        target_sems = list(target_sems)

        registered_count = 0
        now = timezone.now()
        with transaction.atomic():
            existing = StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment=enrollment,
                status=StudentSubjectEnrollment.Status.REGISTERED
            ).filter(
                Q(course_basket_item__course_basket__semester_number__in=target_sems) |
                Q(course_basket_item__subject__semester_number__in=target_sems)
            ).exclude(course_basket_item_id__in=clean_ids)

            existing.update(
                status=StudentSubjectEnrollment.Status.WITHDRAWN,
                dropped_at=now
            )

            for item_id in clean_ids:
                cbi = CourseBasketItem.objects.select_related(
                    'course_basket__academic_class'
                ).filter(id=item_id, is_active=True).first()
                if not cbi:
                    continue
                # Align cross-department item to the student's batch academic_year & current_sem if a matching batch basket item exists
                cbi_ac = getattr(getattr(cbi, 'course_basket', None), 'academic_class', None)
                stu_ay_id = getattr(academic_class, 'academic_year_id', None) if academic_class else None
                if (
                    cbi.subject_id
                    and stu_ay_id
                    and cbi_ac
                    and (cbi_ac.academic_year_id != stu_ay_id or cbi.course_basket.semester_number != current_sem)
                ):
                    pt_up = str(cbi.paper_type or '').upper()
                    if any(k in pt_up for k in ('MINOR', 'MDC', 'MULTI')):
                        exact_cbi = CourseBasketItem.objects.filter(
                            subject_id=cbi.subject_id,
                            paper_type=cbi.paper_type,
                            is_active=True,
                            course_basket__is_active=True,
                            course_basket__semester_number=current_sem,
                            course_basket__academic_class__academic_year_id=stu_ay_id,
                        ).first()
                        if exact_cbi:
                            cbi = exact_cbi
                obj, created = StudentSubjectEnrollment.objects.get_or_create(
                    student_academic_enrollment=enrollment,
                    course_basket_item=cbi,
                    defaults={
                        'status': StudentSubjectEnrollment.Status.REGISTERED,
                        'registered_at': now,
                    }
                )
                if not created and obj.status != StudentSubjectEnrollment.Status.REGISTERED:
                    obj.status = StudentSubjectEnrollment.Status.REGISTERED
                    obj.dropped_at = None
                    obj.registered_at = now
                    obj.save(update_fields=['status', 'dropped_at', 'registered_at'])
                registered_count += 1

        return Response({
            "status": "success",
            "message": f"Course registration submitted successfully. {registered_count} course(s) registered for Class Teacher verification.",
            "registered_count": registered_count,
        }, status=status.HTTP_200_OK)