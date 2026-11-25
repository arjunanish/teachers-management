from rest_framework.exceptions import PermissionDenied
from accounts.models import CustomUser
from common.utils import get_active_hod_department
from academics.models import AcademicClass
from faculty.models import ClassTeacherAssignment


def _resolve_target_class_for_daily_attendance(user, academic_class_id=None):
    if academic_class_id:
        target_class = AcademicClass.objects.filter(id=academic_class_id, is_active=True).first()
        if not target_class:
            return None, "Academic class not found."

        if user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            return target_class, None
        elif user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            if target_class.course.department_id != dept.id:
                raise PermissionDenied("You cannot access attendance for cohorts outside your department.")
            return target_class, None
        elif user.role == CustomUser.Role.TEACHER:
            is_ct = (
                (target_class.class_teacher and target_class.class_teacher.user == user) or
                ClassTeacherAssignment.objects.filter(academic_class=target_class, faculty=user).exists()
            )
            if not is_ct:
                raise PermissionDenied("You are not the designated Class Teacher for this cohort.")
            return target_class, None
        else:
            raise PermissionDenied("Unauthorized to access class daily attendance.")
    else:
        if user.role == CustomUser.Role.TEACHER:
            ct_assign = ClassTeacherAssignment.objects.filter(faculty=user, academic_class__is_active=True).first()
            if ct_assign:
                return ct_assign.academic_class, None
            target_class = AcademicClass.objects.filter(class_teacher__user=user, is_active=True).first()
            if target_class:
                return target_class, None
            return None, "You are not designated as a Class Teacher for any active cohort."
        elif user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=True)
            target_class = AcademicClass.objects.filter(course__department=dept, is_active=True).first()
            return target_class, None
        elif user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]:
            target_class = AcademicClass.objects.filter(is_active=True).first()
            return target_class, None
        else:
            raise PermissionDenied("Unauthorized.")