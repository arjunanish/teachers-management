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

    @classmethod
    def check_conflicts(
        cls,
        period: PeriodDefinition,
        teacher_assignment: TeacherAssignment,
        slot_type: str,
        academic_class: AcademicClass,
        course_basket_item: Optional[CourseBasketItem] = None,
        classroom: Optional[Classroom] = None,
        exclude_slot_id: Optional[int] = None
    ) -> List[Dict[str, Any]]:
        conflicts = []

        active_slots = TimetableSlot.objects.filter(
            period=period,
            is_active=True
        )
        if exclude_slot_id:
            active_slots = active_slots.exclude(id=exclude_slot_id)

        # 1. Teacher Clash Detection (Global across all assignments)
        teacher_id = teacher_assignment.teacher_id
        clashing_teacher_slot = active_slots.filter(
            teacher_assignment__teacher_id=teacher_id
        ).select_related('teacher_assignment__teacher__user', 'teacher_assignment__subject').first()

        if clashing_teacher_slot:
            teacher_name = (
                clashing_teacher_slot.teacher_assignment.teacher.user.get_full_name()
                or clashing_teacher_slot.teacher_assignment.teacher.user.username
            )
            conflicts.append({
                'type': 'TEACHER_CLASH',
                'message': (
                    f"Faculty member '{teacher_name}' is already assigned to "
                    f"'{clashing_teacher_slot.teacher_assignment.subject.code}' during {period}."
                ),
                'conflicting_slot_id': clashing_teacher_slot.id
            })

        # 2. Room Clash Detection (Global across all slots)
        if classroom:
            clashing_room_slot = active_slots.filter(classroom=classroom).first()
            if clashing_room_slot:
                conflicts.append({
                    'type': 'ROOM_CLASH',
                    'message': (
                        f"Classroom '{classroom.room_number}' is already occupied during {period} "
                        f"by {clashing_room_slot.teacher_assignment.subject.code}."
                    ),
                    'conflicting_slot_id': clashing_room_slot.id
                })

        # 3. Core Class Cohort Clash Detection
        if slot_type == TimetableSlot.SlotType.CORE:
            clashing_class_slot = active_slots.filter(
                slot_type=TimetableSlot.SlotType.CORE,
                academic_class=academic_class
            ).first()
            if clashing_class_slot:
                conflicts.append({
                    'type': 'CLASS_COHORT_CLASH',
                    'message': (
                        f"Academic Class '{academic_class}' already has core session "
                        f"'{clashing_class_slot.teacher_assignment.subject.code}' scheduled during {period}."
                    ),
                    'conflicting_slot_id': clashing_class_slot.id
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