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
    def is_stale_disabled_semester_slot(cls, slot) -> bool:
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
        from common.utils import get_admin_enabled_semesters_for_class
        enabled_sems = get_admin_enabled_semesters_for_class(ac)
        slot_sem = cls.resolve_slot_semester(slot)
        if enabled_sems and slot_sem is not None and slot_sem not in enabled_sems:
            return True
        return False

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
            'academic_class__course',
            'academic_class__academic_year',
            'teacher_assignment__teacher__user',
            'teacher_assignment__subject',
            'teacher_assignment__course_basket_item__course_basket',
            'course_basket_item__course_basket',
            'classroom',
        )
        if exclude_slot_id:
            active_slots_qs = active_slots_qs.exclude(id=exclude_slot_id)

        # Ignore historical/disabled-semester slots (auto-archived on write)
        live_slot_ids = [
            s.id for s in active_slots_qs if not cls.is_stale_disabled_semester_slot(s)
        ]
        # Exclude the slot being replaced in the same (period, academic_class) when replace_existing=True
        replaced_slot_ids = []
        if replace_existing and academic_class:
            replaced_slot_ids = [
                s.id for s in active_slots_qs
                if s.academic_class_id == academic_class.id and s.id in live_slot_ids
            ]

        active_slots = active_slots_qs.filter(id__in=[sid for sid in live_slot_ids if sid not in replaced_slot_ids])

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
            teacher_clash_qs = active_slots.filter(teacher_assignment__teacher_id=teacher_id)
            if is_combined_shared:
                teacher_clash_qs = teacher_clash_qs.exclude(
                    Q(teacher_assignment_id=teacher_assignment.id)
                    | Q(teacher_assignment__subject_id=teacher_assignment.subject_id)
                )
            clashing_teacher_slot = teacher_clash_qs.first()

            if clashing_teacher_slot:
                teacher_name = (
                    clashing_teacher_slot.teacher_assignment.teacher.user.get_full_name()
                    or clashing_teacher_slot.teacher_assignment.teacher.user.username
                )
                conflicts.append({
                    'type': 'TEACHER_CLASH',
                    'message': (
                        f"Faculty member '{teacher_name}' is already assigned to "
                        f"'{clashing_teacher_slot.teacher_assignment.subject.code}' "
                        f"({clashing_teacher_slot.academic_class}) during {period}."
                    ),
                    'conflicting_slot_id': clashing_teacher_slot.id
                })

        # 2. Room Clash Detection (Global across all live slots)
        if classroom:
            clashing_room_slot = active_slots.filter(classroom=classroom).first()
            if clashing_room_slot:
                conflicts.append({
                    'type': 'ROOM_CLASH',
                    'message': (
                        f"Classroom '{classroom.room_number}' is already occupied during {period} "
                        f"by {clashing_room_slot.teacher_assignment.subject.code} ({clashing_room_slot.academic_class})."
                    ),
                    'conflicting_slot_id': clashing_room_slot.id
                })

        # 3. Class-Period Occupancy Detection (Matches unique_active_class_period_slot across Core & Elective)
        if academic_class and not replace_existing:
            clashing_class_slot = active_slots.filter(
                academic_class=academic_class
            ).first()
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
                conflicts.append({
                    'type': 'CLASS_COHORT_CLASH',
                    'can_replace': True,
                    'conflicting_slot_id': clashing_class_slot.id,
                    'conflicting_subject_code': sub_code,
                    'conflicting_subject_name': sub_name,
                    'conflicting_teacher_name': t_name,
                    'conflicting_semester': slot_sem,
                    'message': (
                        f"This slot is already occupied for '{academic_class}' during {period}{sem_note}: "
                        f"{sub_code} ({sub_name}) with {t_name}. Replace the existing slot or choose another period."
                    ),
                })

        # 4. Student-Level Elective Clash Detection (Cross-department)
      # 4. Student-Level Elective Clash Detection (Cross-department)
        if slot_type == TimetableSlot.SlotType.BASKET_ELECTIVE and course_basket_item:
            # Fetch all students currently registered for this basket offering
            registered_student_ids = list(
                StudentSubjectEnrollment.objects.filter(
                    course_basket_item=course_basket_item,
                    status='REGISTERED'
                ).values_list('student_academic_enrollment__student_id', flat=True)
            )

            if registered_student_ids:
                # Check 4a: Do any of these students have a CORE lecture at this period?
                student_home_classes = StudentAcademicEnrollment.objects.filter(
                    student_id__in=registered_student_ids,
                    status='ENROLLED'
                ).values_list('academic_class_id', flat=True).distinct()

                core_conflicts = active_slots.filter(
                    slot_type=TimetableSlot.SlotType.CORE,
                    academic_class_id__in=student_home_classes
                ).select_related('academic_class', 'teacher_assignment__subject')

                for c_slot in core_conflicts:
                    conflicts.append({
                        'type': 'STUDENT_CORE_ELECTIVE_CLASH',
                        'message': (
                            f"Elective slot conflicts with home core session for class "
                            f"'{c_slot.academic_class}' ({c_slot.teacher_assignment.subject.code}). "
                            f"Registered students would have simultaneous lectures."
                        ),
                        'conflicting_slot_id': c_slot.id
                    })

                # Check 4b: Are any of these students enrolled in another elective basket slot at this period?
                other_basket_enrollments = StudentSubjectEnrollment.objects.filter(
                    student_academic_enrollment__student_id__in=registered_student_ids,
                    status='REGISTERED'
                ).exclude(
                    course_basket_item=course_basket_item
                ).values_list('course_basket_item_id', flat=True).distinct()

                other_basket_conflicts = active_slots.filter(
                    slot_type=TimetableSlot.SlotType.BASKET_ELECTIVE,
                    course_basket_item_id__in=other_basket_enrollments
                ).select_related('teacher_assignment__subject')

                for b_slot in other_basket_conflicts:
                    conflicts.append({
                        'type': 'STUDENT_DUAL_ELECTIVE_CLASH',
                        'message': (
                            f"One or more students in this basket are also scheduled for elective "
                            f"'{b_slot.teacher_assignment.subject.code}' during {period}."
                        ),
                        'conflicting_slot_id': b_slot.id
                    })

        elif slot_type == TimetableSlot.SlotType.CORE:
            # If scheduling a CORE class, ensure enrolled students aren't registered
            # in an elective scheduled during this same period
            class_student_ids = list(
                StudentAcademicEnrollment.objects.filter(
                    academic_class=academic_class,
                    status='ENROLLED'
                ).values_list('student_id', flat=True)
            )

            if class_student_ids:
                active_elective_basket_ids = active_slots.filter(
                    slot_type=TimetableSlot.SlotType.BASKET_ELECTIVE
                ).values_list('course_basket_item_id', flat=True)

                clashing_electives = StudentSubjectEnrollment.objects.filter(
                    student_academic_enrollment__student_id__in=class_student_ids,
                    course_basket_item_id__in=active_elective_basket_ids,
                    status='REGISTERED'
                ).select_related('course_basket_item__subject').distinct()

                for ce in clashing_electives:
                    conflicts.append({
                        'type': 'STUDENT_CORE_ELECTIVE_CLASH',
                        'message': (
                            f"Students of '{academic_class}' are enrolled in elective "
                            f"'{ce.course_basket_item.subject.code}' which is scheduled during {period}."
                        ),
                        'conflicting_basket_item_id': ce.course_basket_item_id
                    })

        return conflicts

    @classmethod
    def validate_or_raise(cls, **kwargs):
        conflicts = cls.check_conflicts(**kwargs)
        if conflicts:
            error_messages = [c['message'] for c in conflicts]
            raise ValidationError({'conflicts': error_messages})