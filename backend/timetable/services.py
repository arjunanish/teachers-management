from typing import List, Dict, Any, Optional
from django.core.exceptions import ValidationError
from django.db.models import Q
from timetable.models import TimetableSlot, PeriodDefinition, Classroom
from faculty.models import TeacherAssignment
from academics.models import AcademicClass, CourseBasketItem
from students.models import StudentSubjectEnrollment, StudentAcademicEnrollment


class TimetableConflictService:
    """
    Evaluates multi-dimensional timetable scheduling conflicts:
    1. Teacher double-booking (Core & Basket)
    2. Room double-booking (Core & Basket)
    3. Cohort double-booking (Core classes)
    4. Cross-department student elective clashes based on actual registrations
    """

    DAY_LABELS = {
        'MON': 'Monday',
        'TUE': 'Tuesday',
        'WED': 'Wednesday',
        'THU': 'Thursday',
        'FRI': 'Friday',
        'SAT': 'Saturday',
        'SUN': 'Sunday',
    }

    @classmethod
    def _format_slot_location(cls, slot) -> Dict[str, Any]:
        """Builds exact allocation metadata from a live PostgreSQL TimetableSlot."""
        if not slot:
            return {}
        pd = getattr(slot, 'period', None)
        day_code = str(getattr(pd, 'day_of_week', '') or '').upper()[:3]
        day_label = cls.DAY_LABELS.get(day_code, day_code or '')
        p_num = getattr(pd, 'period_number', None)
        start_str = pd.start_time.strftime('%H:%M') if (pd and getattr(pd, 'start_time', None)) else ''
        end_str = pd.end_time.strftime('%H:%M') if (pd and getattr(pd, 'end_time', None)) else ''
        time_range = f"{start_str} - {end_str}" if (start_str and end_str) else ''

        ac = getattr(slot, 'academic_class', None)
        course = getattr(ac, 'course', None) if ac else None
        dept = getattr(course, 'department', None) if course else None
        ay = getattr(ac, 'academic_year', None) if ac else None

        ta = getattr(slot, 'teacher_assignment', None)
        sub = getattr(ta, 'subject', None) if ta else None
        cbi = getattr(slot, 'course_basket_item', None) or (getattr(ta, 'course_basket_item', None) if ta else None)
        t_prof = getattr(ta, 'teacher', None) if ta else None
        t_user = getattr(t_prof, 'user', None) if t_prof else None
        t_name = (t_user.get_full_name() or t_user.username) if t_user else ''

        offering_dept = (
            getattr(getattr(sub, 'course', None), 'department', None)
            if sub else None
        )
        dept_name = (dept.name if dept else '') or (offering_dept.name if offering_dept else '')
        target_dept = getattr(ta, 'target_department', None) if ta else None
        if target_dept and target_dept.name and dept_name and target_dept.id != (dept.id if dept else None):
            dept_display = f"{dept_name} (Shared to {target_dept.name})"
        else:
            dept_display = dept_name

        room_obj = getattr(slot, 'classroom', None)
        room_num = room_obj.room_number if room_obj else ''

        return {
            'slot_id': slot.id,
            'day_code': day_code,
            'day_label': day_label,
            'period_number': p_num,
            'time_range': time_range,
            'class_name': str(ac) if ac else '',
            'department_name': dept_display,
            'batch_name': str(ay.name) if ay else '',
            'semester': cls.resolve_slot_semester(slot),
            'subject_code': sub.code if sub else '',
            'subject_name': sub.name if sub else '',
            'subject_category': (
                getattr(slot, 'course_category', None)
                or getattr(cbi, 'paper_type', None)
                or ''
            ),
            'teacher_name': t_name,
            'classroom': room_num,
        }

    @classmethod
    def _format_affected_students(cls, student_ids) -> List[Dict[str, Any]]:
        """Resolves real student display info for conflicting enrollments ordered deterministically."""
        clean_ids = [sid for sid in set(student_ids or []) if sid]
        if not clean_ids:
            return []
        enrs = list(
            StudentAcademicEnrollment.objects.filter(
                student_id__in=clean_ids,
                status__in=['ENROLLED', 'ACTIVE'],
            )
            .select_related('student__user', 'academic_class__course')
            .order_by('student__user__first_name', 'student__user__last_name', 'id')
        )
        seen = set()
        results = []
        for enr in enrs:
            stu = enr.student
            if not stu or stu.id in seen:
                continue
            seen.add(stu.id)
            u = getattr(stu, 'user', None)
            full_name = (u.get_full_name() or u.username) if u else str(stu.admission_number or stu.id)
            results.append({
                'student_id': str(stu.id),
                'name': full_name,
                'admission_number': stu.admission_number or '',
                'roll_number': enr.roll_number or '',
                'class_name': str(enr.academic_class) if enr.academic_class else '',
            })
        return results

    @staticmethod
    def resolve_slot_semester(slot) -> Optional[int]:
        if not slot:
            return None
        if getattr(slot, 'course_basket_item', None) and getattr(slot.course_basket_item, 'course_basket_id', None):
            return getattr(slot.course_basket_item.course_basket, 'semester_number', None)
        ta = getattr(slot, 'teacher_assignment', None)
        if ta:
            if getattr(ta, 'course_basket_item', None) and getattr(ta.course_basket_item, 'course_basket_id', None):
                return getattr(ta.course_basket_item.course_basket, 'semester_number', None)
            if getattr(ta, 'subject', None) and getattr(ta.subject, 'semester_number', None):
                return ta.subject.semester_number
        return None

    @classmethod
    def is_stale_disabled_semester_slot(cls, slot, enabled_sems=None) -> bool:
        """
        Returns True when an active TimetableSlot belongs to a historical/disabled
        semester that Admin no longer keeps active on that AcademicClass.
        """
        ac = getattr(slot, 'academic_class', None)
        if not ac or not getattr(ac, 'is_active', True):
            return True
        ay = getattr(ac, 'academic_year', None)
        if ay and getattr(ay, 'is_archived', False):
            return True
        ta = getattr(slot, 'teacher_assignment', None)
        if ta and (not getattr(ta, 'is_active', True) or getattr(ta, 'approval_status', '') == 'REJECTED'):
            return True
        if enabled_sems is None:
            from common.utils import get_admin_enabled_semesters_for_class
            enabled_sems = get_admin_enabled_semesters_for_class(ac)
        slot_sem = cls.resolve_slot_semester(slot)
        if enabled_sems and slot_sem is not None and slot_sem not in enabled_sems:
            cbi = getattr(slot, 'course_basket_item', None) or (getattr(ta, 'course_basket_item', None) if ta else None)
            cat_up = str(getattr(slot, 'course_category', '') or getattr(cbi, 'paper_type', '') or '').upper()
            is_year1_lang = (
                getattr(ac, 'year_number', None) == 1
                and int(slot_sem) in (1, 2)
                and any(tok in cat_up for tok in ('LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE'))
                and any(s in (1, 2) for s in enabled_sems)
            )
            if not is_year1_lang:
                return True
        return False

    @staticmethod
    def _slot_applies_to_cohort(slot, target_academic_class) -> bool:
        """
        Returns True only if `slot` genuinely schedules students belonging to
        `target_academic_class` (either directly on `target_academic_class`, or on
        an offering department's class that explicitly targets `target_academic_class`'s
        department/stream or is an untargeted offering-dept slot).
        Prevents split-teacher or other-cohort slots (e.g., BBA123 Monday P2) from
        causing false-positive student/basket collisions when scheduling BCA1122 Monday P2.
        """
        if not slot or not target_academic_class:
            return False
        if slot.academic_class_id == target_academic_class.id:
            return True
        if slot.slot_type != TimetableSlot.SlotType.BASKET_ELECTIVE:
            return False

        target_course = getattr(target_academic_class, 'course', None)
        target_dept_id = getattr(target_course, 'department_id', None) if target_course else None
        target_course_id = getattr(target_academic_class, 'course_id', None)
        target_ay_id = getattr(target_academic_class, 'academic_year_id', None)

        slot_ac = getattr(slot, 'academic_class', None)
        if target_ay_id and slot_ac and getattr(slot_ac, 'academic_year_id', None) != target_ay_id:
            return False

        ta = getattr(slot, 'teacher_assignment', None)
        ta_tgt_dept_id = getattr(ta, 'target_department_id', None) if ta else None
        ta_tgt_course_id = getattr(ta, 'target_course_id', None) if ta else None

        # Slot is scoped to a specific target department/course: applies only if it matches target_academic_class
        if ta_tgt_dept_id is not None:
            if not target_dept_id or ta_tgt_dept_id != target_dept_id:
                return False
            if ta_tgt_course_id is not None and target_course_id and ta_tgt_course_id != target_course_id:
                return False
            return True

        # Only treat an untargeted slot on ANOTHER class as shared if that slot is hosted
        # on the subject's own offering department class (not another consumer cohort like BBA123)
        sub = getattr(ta, 'subject', None) if ta else (
            getattr(slot.course_basket_item, 'subject', None) if slot.course_basket_item else None
        )
        offering_dept_id = getattr(getattr(sub, 'course', None), 'department_id', None) if sub else None
        slot_dept_id = getattr(getattr(slot_ac, 'course', None), 'department_id', None) if slot_ac else None
        return bool(offering_dept_id and slot_dept_id and offering_dept_id == slot_dept_id)

    @classmethod
    def check_conflicts(
        cls,
        period: PeriodDefinition,
        teacher_assignment: TeacherAssignment,
        slot_type: str,
        academic_class: AcademicClass,
        course_basket_item: Optional[CourseBasketItem] = None,
        classroom: Optional[Classroom] = None,
        exclude_slot_id: Optional[int] = None,
        replace_existing: bool = False,
    ) -> List[Dict[str, Any]]:
        conflicts = []

        if period and getattr(period, 'day_of_week', None) and getattr(period, 'period_number', None):
            active_slots_qs = TimetableSlot.objects.filter(
                period__day_of_week=period.day_of_week,
                period__period_number=period.period_number,
                is_active=True,
            )
        else:
            active_slots_qs = TimetableSlot.objects.filter(
                period=period,
                is_active=True,
            )
        active_slots_qs = active_slots_qs.select_related(
            'period',
            'academic_class__course__department',
            'academic_class__academic_year',
            'teacher_assignment__teacher__user',
            'teacher_assignment__target_department',
            'teacher_assignment__subject__course__department',
            'teacher_assignment__course_basket_item__course_basket',
            'course_basket_item__course_basket',
            'classroom',
        )
        if exclude_slot_id:
            active_slots_qs = active_slots_qs.exclude(id=exclude_slot_id)

        from common.utils import get_admin_enabled_semesters_for_class

        # Evaluate active slots once and filter stale/replaced slots in memory to avoid repeating 9-JOIN queries.
        raw_active_slots = list(active_slots_qs)
        enabled_sems_cache = {}
        live_slots = []
        for s in raw_active_slots:
            ac = getattr(s, 'academic_class', None)
            if ac and ac.id not in enabled_sems_cache:
                enabled_sems_cache[ac.id] = get_admin_enabled_semesters_for_class(ac)
            cached_sems = enabled_sems_cache.get(ac.id) if ac else None
            if cls.is_stale_disabled_semester_slot(s, enabled_sems=cached_sems):
                continue
            if replace_existing and academic_class and s.academic_class_id == academic_class.id:
                continue
            live_slots.append(s)

        # 1. Teacher Clash Detection (Global across all live assignments, allowing combined shared/language lectures)
        if teacher_assignment:
            teacher_id = teacher_assignment.teacher_id
            teacher_cbi = getattr(teacher_assignment, 'course_basket_item', None) or course_basket_item
            paper_type_upper = str(getattr(teacher_cbi, 'paper_type', '') or '').upper()
            is_combined_shared = bool(
                slot_type == 'BASKET_ELECTIVE'
                or getattr(teacher_assignment, 'is_sharing', False)
                or getattr(teacher_cbi, 'is_common_subject', False)
                or paper_type_upper in ('LANGUAGE', 'SECOND_LANG', 'SECOND LANGUAGE', 'AEC', 'MDC')
            )
            clashing_teacher_slot = next(
                (
                    s for s in live_slots
                    if s.teacher_assignment and s.teacher_assignment.teacher_id == teacher_id and not (
                        is_combined_shared and (
                            s.teacher_assignment_id == teacher_assignment.id
                            or s.teacher_assignment.subject_id == teacher_assignment.subject_id
                        )
                    )
                ),
                None,
            )

            if clashing_teacher_slot:
                teacher_name = (
                    clashing_teacher_slot.teacher_assignment.teacher.user.get_full_name()
                    or clashing_teacher_slot.teacher_assignment.teacher.user.username
                )
                loc = cls._format_slot_location(clashing_teacher_slot)
                conflicts.append({
                    'type': 'TEACHER_CLASH',
                    'message': (
                        f"Faculty member '{teacher_name}' is already assigned to "
                        f"'{clashing_teacher_slot.teacher_assignment.subject.code}' "
                        f"in '{loc.get('class_name')}' during {loc.get('day_label')} P{loc.get('period_number')}"
                        + (f" ({loc.get('time_range')})" if loc.get('time_range') else '')
                        + "."
                    ),
                    'conflicting_slot_id': clashing_teacher_slot.id,
                    'allocation': loc,
                })

        # 2. Room Clash Detection (Global across all live slots)
        if classroom:
            clashing_room_slot = next((s for s in live_slots if s.classroom_id == classroom.id), None)
            if clashing_room_slot:
                loc = cls._format_slot_location(clashing_room_slot)
                conflicts.append({
                    'type': 'ROOM_CLASH',
                    'message': (
                        f"Classroom '{classroom.room_number}' is already occupied during {loc.get('day_label')} "
                        f"P{loc.get('period_number')}"
                        + (f" ({loc.get('time_range')})" if loc.get('time_range') else '')
                        + f" by {clashing_room_slot.teacher_assignment.subject.code} ({loc.get('class_name')})."
                    ),
                    'conflicting_slot_id': clashing_room_slot.id,
                    'allocation': loc,
                })

        # 3. Class-Period Occupancy Detection (Matches unique_active_class_period_slot across Core & Elective)
        if academic_class and not replace_existing:
            clashing_class_slot = next((s for s in live_slots if s.academic_class_id == academic_class.id), None)
            if clashing_class_slot:
                sub = getattr(clashing_class_slot.teacher_assignment, 'subject', None) if clashing_class_slot.teacher_assignment else None
                t_user = (
                    clashing_class_slot.teacher_assignment.teacher.user
                    if (clashing_class_slot.teacher_assignment and clashing_class_slot.teacher_assignment.teacher)
                    else None
                )
                sub_code = sub.code if sub else 'Course'
                sub_name = sub.name if sub else 'Scheduled Lecture'
                t_name = (t_user.get_full_name() or t_user.username) if t_user else 'Assigned Faculty'
                slot_sem = cls.resolve_slot_semester(clashing_class_slot)
                sem_note = f" [Semester {slot_sem}]" if slot_sem else ""
                loc = cls._format_slot_location(clashing_class_slot)
                conflicts.append({
                    'type': 'CLASS_COHORT_CLASH',
                    'can_replace': True,
                    'conflicting_slot_id': clashing_class_slot.id,
                    'conflicting_subject_code': sub_code,
                    'conflicting_subject_name': sub_name,
                    'conflicting_teacher_name': t_name,
                    'conflicting_semester': slot_sem,
                    'allocation': loc,
                    'message': (
                        f"This slot is already occupied for '{academic_class}' during {period}{sem_note}: "
                        f"{sub_code} ({sub_name}) with {t_name}. Replace the existing slot or choose another period."
                    ),
                })

        # 4. Student-Level Elective Clash Detection (Strictly scoped to students & slots of target academic_class)
        if slot_type == TimetableSlot.SlotType.BASKET_ELECTIVE and course_basket_item and academic_class:
            # Fetch only students belonging to the target academic_class registered for this basket item
            registered_student_ids = list(
                StudentSubjectEnrollment.objects.filter(
                    course_basket_item=course_basket_item,
                    student_academic_enrollment__academic_class=academic_class,
                    student_academic_enrollment__status__in=['ENROLLED', 'ACTIVE'],
                    status='REGISTERED',
                ).values_list('student_academic_enrollment__student_id', flat=True).distinct()
            )

            if registered_student_ids:
                # Check 4a: Do any target-class students have a CORE lecture on academic_class at this period?
                core_conflicts = [
                    s for s in live_slots
                    if s.slot_type == TimetableSlot.SlotType.CORE and s.academic_class_id == academic_class.id
                ]

                # Check 4b: Are any target-class students enrolled in another elective slot that applies to academic_class?
                other_basket_regs = list(
                    StudentSubjectEnrollment.objects.filter(
                        student_academic_enrollment__academic_class=academic_class,
                        student_academic_enrollment__student_id__in=registered_student_ids,
                        student_academic_enrollment__status__in=['ENROLLED', 'ACTIVE'],
                        status='REGISTERED',
                    ).exclude(
                        course_basket_item=course_basket_item
                    ).values('course_basket_item_id', 'student_academic_enrollment__student_id')
                )
                other_basket_enrollments = {r['course_basket_item_id'] for r in other_basket_regs if r['course_basket_item_id']}

                other_basket_conflicts = [
                    b_slot for b_slot in live_slots
                    if (
                        b_slot.slot_type == TimetableSlot.SlotType.BASKET_ELECTIVE
                        and b_slot.course_basket_item_id in other_basket_enrollments
                        and cls._slot_applies_to_cohort(b_slot, academic_class)
                    )
                ]

                # Preload affected student display records once across Check 4a and 4b
                preloaded_ids = set(registered_student_ids) if core_conflicts else set()
                if other_basket_conflicts:
                    conflict_cbi_ids = {b_slot.course_basket_item_id for b_slot in other_basket_conflicts}
                    preloaded_ids.update(
                        r['student_academic_enrollment__student_id']
                        for r in other_basket_regs
                        if r['course_basket_item_id'] in conflict_cbi_ids
                    )
                sorted_students = cls._format_affected_students(preloaded_ids) if preloaded_ids else []

                if core_conflicts:
                    reg_id_strs = {str(sid) for sid in registered_student_ids}
                    affected_core_list = [item for item in sorted_students if item['student_id'] in reg_id_strs]
                    for c_slot in core_conflicts:
                        loc = cls._format_slot_location(c_slot)
                        sub_code = loc.get('subject_code') or 'CORE'
                        conflicts.append({
                            'type': 'STUDENT_CORE_ELECTIVE_CLASH',
                            'message': (
                                f"Elective slot conflicts with home core session '{sub_code}' in "
                                f"'{loc.get('class_name')}' ({loc.get('department_name')}) during "
                                f"{loc.get('day_label')} P{loc.get('period_number')}"
                                + (f" ({loc.get('time_range')})" if loc.get('time_range') else '')
                                + f" affecting {len(affected_core_list)} registered student(s)."
                            ),
                            'conflicting_slot_id': c_slot.id,
                            'allocation': loc,
                            'affected_students_count': len(affected_core_list),
                            'affected_students': affected_core_list,
                        })

                for b_slot in other_basket_conflicts:
                    clashing_str_ids = {
                        str(r['student_academic_enrollment__student_id'])
                        for r in other_basket_regs
                        if r['course_basket_item_id'] == b_slot.course_basket_item_id
                    }
                    affected_list = [item for item in sorted_students if item['student_id'] in clashing_str_ids]
                    loc = cls._format_slot_location(b_slot)
                    sub_code = loc.get('subject_code') or 'Elective'
                    conflicts.append({
                        'type': 'STUDENT_DUAL_ELECTIVE_CLASH',
                        'message': (
                            f"{len(affected_list)} student(s) in this basket are already scheduled for "
                            f"'{sub_code}' in '{loc.get('class_name')}' ({loc.get('department_name')}) "
                            f"during {loc.get('day_label')} P{loc.get('period_number')}"
                            + (f" ({loc.get('time_range')})" if loc.get('time_range') else '')
                            + "."
                        ),
                        'conflicting_slot_id': b_slot.id,
                        'allocation': loc,
                        'affected_students_count': len(affected_list),
                        'affected_students': affected_list,
                    })

        elif slot_type == TimetableSlot.SlotType.CORE and academic_class:
            # If scheduling a CORE class, ensure students in academic_class aren't registered
            # in an elective slot actually scheduled for academic_class during this same period
            active_elective_slots = [
                e_sl for e_sl in live_slots
                if (
                    e_sl.slot_type == TimetableSlot.SlotType.BASKET_ELECTIVE
                    and e_sl.course_basket_item_id is not None
                    and cls._slot_applies_to_cohort(e_sl, academic_class)
                )
            ]
            if active_elective_slots:
                class_student_ids = list(
                    StudentAcademicEnrollment.objects.filter(
                        academic_class=academic_class,
                        status__in=['ENROLLED', 'ACTIVE']
                    ).values_list('student_id', flat=True)
                )

                if class_student_ids:
                    slots_by_cbi = {}
                    for e_sl in active_elective_slots:
                        slots_by_cbi.setdefault(e_sl.course_basket_item_id, []).append(e_sl)

                    clashing_regs = list(
                        StudentSubjectEnrollment.objects.filter(
                            student_academic_enrollment__academic_class=academic_class,
                            student_academic_enrollment__student_id__in=class_student_ids,
                            course_basket_item_id__in=list(slots_by_cbi.keys()),
                            status='REGISTERED'
                        ).values('course_basket_item_id', 'student_academic_enrollment__student_id')
                    )
                    regs_by_cbi = {}
                    all_clashing_ids = set()
                    for reg in clashing_regs:
                        sid = reg['student_academic_enrollment__student_id']
                        regs_by_cbi.setdefault(reg['course_basket_item_id'], set()).add(sid)
                        all_clashing_ids.add(sid)

                    sorted_students = cls._format_affected_students(all_clashing_ids) if all_clashing_ids else []

                    for cbi_id, clashing_stu_ids in regs_by_cbi.items():
                        clashing_str_ids = {str(sid) for sid in clashing_stu_ids}
                        affected_list = [item for item in sorted_students if item['student_id'] in clashing_str_ids]
                        for e_slot in slots_by_cbi.get(cbi_id, []):
                            loc = cls._format_slot_location(e_slot)
                            sub_code = loc.get('subject_code') or 'Elective'
                            conflicts.append({
                                'type': 'STUDENT_CORE_ELECTIVE_CLASH',
                                'message': (
                                    f"{len(affected_list)} student(s) of '{academic_class}' are enrolled in "
                                    f"elective '{sub_code}' scheduled in '{loc.get('class_name')}' "
                                    f"({loc.get('department_name')}) during {loc.get('day_label')} "
                                    f"P{loc.get('period_number')}"
                                    + (f" ({loc.get('time_range')})" if loc.get('time_range') else '')
                                    + "."
                                ),
                                'conflicting_slot_id': e_slot.id,
                                'conflicting_basket_item_id': cbi_id,
                                'allocation': loc,
                                'affected_students_count': len(affected_list),
                                'affected_students': affected_list,
                            })

        return conflicts

    @classmethod
    def validate_or_raise(cls, **kwargs):
        conflicts = cls.check_conflicts(**kwargs)
        if conflicts:
            error_messages = [c['message'] for c in conflicts]
            raise ValidationError({'conflicts': error_messages})