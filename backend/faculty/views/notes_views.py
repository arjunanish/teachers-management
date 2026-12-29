import os
from django.db.models import Q
from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from accounts.models import CustomUser
from academics.models import AcademicClass, CourseBasketItem, Subject
from common.utils import (
    get_active_hod_department,
    get_admin_enabled_semesters_for_class,
    is_semester_enabled_by_admin,
)
from notifications.models import Notification
from students.models import StudentAcademicEnrollment, StudentMaster, StudentSubjectEnrollment

from ..models import ClassTeacherAssignment, SubjectNote, TeacherAssignment, TeacherProfile


def _format_year_label(yr):
    if not yr:
        return "Year 1"
    suffix = {1: "1st", 2: "2nd", 3: "3rd", 4: "4th"}.get(int(yr), f"{yr}th")
    return f"{suffix} Year"


def _format_file_size(num_bytes):
    if not num_bytes or num_bytes <= 0:
        return ""
    if num_bytes < 1024:
        return f"{num_bytes} B"
    if num_bytes < 1024 * 1024:
        return f"{num_bytes / 1024:.1f} KB"
    return f"{num_bytes / (1024 * 1024):.1f} MB"


def _resolve_assignment_semester(assignment):
    basket_item = getattr(assignment, 'course_basket_item', None)
    if basket_item and getattr(basket_item, 'course_basket', None):
        sem = getattr(basket_item.course_basket, 'semester_number', None)
        if sem:
            return int(sem)
    sub = getattr(assignment, 'subject', None)
    if sub and getattr(sub, 'semester_number', None):
        return int(sub.semester_number)
    ac = getattr(assignment, 'academic_class', None)
    if ac and getattr(ac, 'active_semester', None):
        return int(ac.active_semester)
    if ac and getattr(ac, 'year_number', None):
        return int(ac.year_number) * 2 - 1
    return 1


def _resolve_note_semester(note):
    if getattr(note, 'semester_number', None):
        return int(note.semester_number)
    if getattr(note, 'subject', None) and getattr(note.subject, 'semester_number', None):
        return int(note.subject.semester_number)
    ac = getattr(note, 'academic_class', None)
    if ac and getattr(ac, 'active_semester', None):
        return int(ac.active_semester)
    if ac and getattr(ac, 'year_number', None):
        return int(ac.year_number) * 2 - 1
    return None


class SubjectNoteViewSet(viewsets.ModelViewSet):
    """
    Unified, strictly scoped Course Notes & Study Materials ViewSet.
    - Upload/Update/Delete restricted strictly to the assigned Subject Teacher
      with an active TeacherAssignment for an Admin-enabled semester.
    - Read/View/Download scoped strictly by role and Admin-enabled semesters:
      * Student/Parent: enrolled class + registered basket subjects only.
      * Class Teacher: assigned class subjects only (403 on other classes).
      * HOD: own department classes & subjects only (403 on other departments).
    """
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    queryset = SubjectNote.objects.select_related(
        'subject__course__department',
        'academic_class__course__department',
        'academic_class__academic_year',
        'uploaded_by',
    ).all()

    ALLOWED_NOTE_EXTENSIONS = {
        '.pdf', '.doc', '.docx', '.ppt', '.pptx', '.txt', '.zip', '.png', '.jpg', '.jpeg'
    }
    MAX_NOTE_FILE_SIZE = 25 * 1024 * 1024  # 25 MB

    def _validate_uploaded_file(self, file_obj):
        ext = os.path.splitext(file_obj.name)[1].lower()
        if ext not in self.ALLOWED_NOTE_EXTENSIONS:
            return (
                f"Unsupported file extension '{ext}'. Allowed extensions: "
                f"{', '.join(sorted(self.ALLOWED_NOTE_EXTENSIONS))}."
            )
        if file_obj.size > self.MAX_NOTE_FILE_SIZE:
            size_mb = round(file_obj.size / (1024 * 1024), 2)
            return f"File size ({size_mb} MB) exceeds the 25 MB limit."
        return None

    def _get_class_teacher_classes(self, user):
        tp = TeacherProfile.objects.filter(user=user, is_active=True).first()
        ct_ids = set(
            ClassTeacherAssignment.objects.filter(faculty=user).values_list('academic_class_id', flat=True)
        )
        if tp:
            ct_ids.update(
                AcademicClass.objects.filter(class_teacher=tp, is_active=True).values_list('id', flat=True)
            )
        if not ct_ids:
            return AcademicClass.objects.none()
        return AcademicClass.objects.filter(
            id__in=ct_ids,
            is_active=True,
            academic_year__is_archived=False,
        ).select_related('course__department', 'academic_year')

    def _get_student_for_user(self, user):
        if getattr(user, 'role', '') == CustomUser.Role.STUDENT:
            stu = getattr(user, 'student_profile', None)
            if stu:
                return stu
            return StudentMaster.objects.filter(user=user).select_related('department', 'course').first()
        return None

    def _get_student_allowed_scope(self, student, role_key='STUDENT'):
        """
        Returns (enrollment, enabled_semesters, allowed_pairs, subject_meta_map).
        allowed_pairs is a set of (academic_class_id, subject_id) tuples strictly matching
        the student's enrolled class and registered basket electives in Admin-enabled semesters.
        """
        enrollment = (
            StudentAcademicEnrollment.objects.filter(
                student=student,
                status__in=['ENROLLED', 'ACTIVE'],
            )
            .select_related('academic_class__course__department', 'academic_class__academic_year')
            .order_by('-created_at')
            .first()
        )
        if not enrollment or not enrollment.academic_class:
            return None, [], set(), {}

        ac = enrollment.academic_class
        enabled_sems = get_admin_enabled_semesters_for_class(ac, role_key=role_key)
        if not enabled_sems:
            return enrollment, [], set(), {}

        enabled_sem_set = set(enabled_sems)
        allowed_pairs = set()
        subject_meta = {}

        # Registered basket subjects (core + electives)
        regs = (
            StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment=enrollment,
                status__in=['REGISTERED', 'ENROLLED', 'APPROVED'],
            )
            .select_related(
                'course_basket_item__subject',
                'course_basket_item__course_basket__academic_class',
            )
        )

        registered_sems = set()
        for r in regs:
            cbi = r.course_basket_item
            if not cbi or not cbi.subject_id:
                continue
            basket = cbi.course_basket
            sem_num = basket.semester_number if basket else getattr(cbi.subject, 'semester_number', None)
            if not sem_num or int(sem_num) not in enabled_sem_set:
                continue
            sem_int = int(sem_num)
            registered_sems.add(sem_int)
            target_ac_id = basket.academic_class_id if (basket and basket.academic_class_id) else ac.id
            # Match notes uploaded for either the student's home class or the basket host class
            allowed_pairs.add((ac.id, cbi.subject_id))
            allowed_pairs.add((target_ac_id, cbi.subject_id))
            subject_meta[(cbi.subject_id, sem_int)] = {
                "subject": cbi.subject,
                "academic_class": basket.academic_class if (basket and basket.academic_class) else ac,
                "semester_number": sem_int,
                "paper_type": cbi.paper_type or "CORE",
            }

        # Fallback for enrolled classes where Admin enabled a semester & assigned core teachers
        # without explicit StudentSubjectEnrollment rows for that semester yet.
        NON_ELECTIVE_TYPES = {'CORE', 'MAJOR', 'DSC', 'FOUNDATION', 'PRACTICAL', 'AEC', 'VAC', 'SEC'}
        class_assignments = TeacherAssignment.objects.filter(
            academic_class=ac,
            is_active=True,
            approval_status='APPROVED',
        ).select_related('subject', 'teacher__user', 'course_basket_item__course_basket')

        for ta in class_assignments:
            if not ta.subject_id:
                continue
            sem_int = _resolve_assignment_semester(ta)
            if sem_int not in enabled_sem_set:
                continue
            if sem_int in registered_sems:
                # If the student has registered courses for this semester, only expose
                # registered courses (do not leak unselected Minor/MDC/elective papers).
                if (ac.id, ta.subject_id) not in allowed_pairs:
                    continue
            else:
                if ta.course_basket_item_id:
                    pt = str(ta.course_basket_item.paper_type or '').upper().strip()
                    if pt and pt not in NON_ELECTIVE_TYPES:
                        continue
                allowed_pairs.add((ac.id, ta.subject_id))
                subject_meta.setdefault((ta.subject_id, sem_int), {
                    "subject": ta.subject,
                    "academic_class": ac,
                    "semester_number": sem_int,
                    "paper_type": ta.course_basket_item.paper_type if ta.course_basket_item else "CORE",
                })

        return enrollment, enabled_sems, allowed_pairs, subject_meta

    def _serialize_note(self, request, note):
        up_user = note.uploaded_by
        uploader_name = (
            up_user.get_full_name().strip() or up_user.username
            if up_user else "Faculty"
        )
        file_url = None
        file_name = None
        if note.file:
            file_url = request.build_absolute_uri(note.file.url)
            file_name = os.path.basename(note.file.name)
        elif note.file_url:
            file_url = note.file_url
            file_name = "External Resource"

        ac = note.academic_class
        sem_num = _resolve_note_semester(note)
        ext_type = (note.file_type or "").upper().strip()
        if not ext_type and note.file:
            ext_type = os.path.splitext(note.file.name)[1].lstrip('.').upper()
        if not ext_type:
            ext_type = "LINK" if note.file_url else "FILE"

        size_bytes = note.file_size or 0
        if not size_bytes and note.file:
            try:
                size_bytes = note.file.size
            except Exception:
                size_bytes = 0

        return {
            "id": str(note.id),
            "academic_class_id": ac.id if ac else None,
            "class_name": str(ac) if ac else "",
            "year_number": ac.year_number if ac else None,
            "year_label": _format_year_label(ac.year_number) if ac and ac.year_number else "",
            "semester_number": sem_num,
            "subject_id": str(note.subject_id),
            "subject_name": note.subject.name if note.subject else "",
            "subject_code": note.subject.code if note.subject else "",
            "title": note.title,
            "material_title": note.title,
            "module": note.module or "",
            "topic": note.module or "",
            "category": note.category or "Lecture Notes",
            "reference_type": note.reference_type or "Reference Book",
            "description": note.description or "",
            "file_url": file_url,
            "file_name": file_name,
            "file_type": ext_type,
            "file_size": size_bytes,
            "file_size_display": _format_file_size(size_bytes),
            "uploaded_by": str(up_user.id) if up_user else None,
            "uploaded_by_name": uploader_name,
            "faculty_name": uploader_name,
            "uploaded_at": note.created_at.strftime("%d %b %Y") if note.created_at else "",
            "created_at": note.created_at.isoformat() if note.created_at else "",
            "is_mine": bool(up_user and up_user.id == request.user.id),
        }

    def _determine_read_scope(self, request):
        user = request.user
        role = str(getattr(user, 'role', '') or '').upper()
        req_scope = str(request.query_params.get('scope') or '').lower().strip()

        if role == CustomUser.Role.STUDENT:
            return 'student'
        if role == CustomUser.Role.PARENT:
            return 'parent'
        if role == CustomUser.Role.HOD:
            if req_scope == 'class_teacher':
                return 'class_teacher'
            return 'hod'
        if role == CustomUser.Role.TEACHER:
            if req_scope in ('class_teacher', 'subject_teacher'):
                return req_scope
            if request.query_params.get('assignment_id'):
                return 'subject_teacher'
            if self._get_class_teacher_classes(user).exists() and req_scope != 'subject_teacher':
                return 'subject_teacher' if request.query_params.get('mine') == 'true' else 'subject_teacher'
            return 'subject_teacher'
        if role in (CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL):
            from common.utils import resolve_principal_scoped_department
            scoped_d = resolve_principal_scoped_department(user, request=request) if role == CustomUser.Role.PRINCIPAL else None
            if scoped_d and (req_scope == 'hod' or request.headers.get('X-Department-Id') or request.query_params.get('department_id')):
                return 'hod'
            return 'admin'
        raise PermissionDenied("You do not have permission to access study materials.")

    @action(detail=False, methods=['get'], url_path='options')
    def options(self, request):
        """
        Returns strictly role-scoped Years, Admin-enabled Semesters, Classes, and Subjects.
        Returns empty lists when System Admin has not enabled any semesters.
        """
        user = request.user
        scope = self._determine_read_scope(request)

        years_map = {}
        semesters_map = {}
        classes_map = {}
        subjects_list = []
        can_upload = False
        total_assigned_count = 0
        inactive_details = []

        if scope == 'subject_teacher':
            can_upload = str(getattr(user, 'role', '') or '').upper() == CustomUser.Role.TEACHER
            assignments = TeacherAssignment.objects.filter(
                teacher__user=user,
                is_active=True,
            ).filter(
                Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
            ).select_related(
                'subject', 'academic_class__course__department',
                'academic_class__academic_year', 'course_basket_item__course_basket'
            )
            for a in assignments:
                if not a.subject or not a.academic_class:
                    continue
                total_assigned_count += 1
                ac = a.academic_class
                sem_num = _resolve_assignment_semester(a)
                enabled_sems = get_admin_enabled_semesters_for_class(ac, role_key='SUBJECT_TEACHER')
                if sem_num not in enabled_sems:
                    ay = getattr(ac, 'academic_year', None)
                    if ay and getattr(ay, 'is_archived', False):
                        reason = f"Batch {ay.name} is archived in Admin settings"
                    elif not getattr(ac, 'is_active', True):
                        reason = "Class is inactive in Admin settings"
                    else:
                        reason = f"Semester {sem_num} is currently inactive in Admin settings"
                    inactive_details.append({
                        "assignment_id": a.id,
                        "subject_code": a.subject.code,
                        "subject_name": a.subject.name,
                        "class_name": str(ac),
                        "semester_number": sem_num,
                        "reason": reason,
                    })
                    continue
                yr_num = ac.year_number or ((sem_num - 1) // 2 + 1)
                years_map[yr_num] = {"year_number": yr_num, "label": _format_year_label(yr_num)}
                semesters_map[(yr_num, sem_num)] = {
                    "year_number": yr_num,
                    "semester_number": sem_num,
                    "label": f"Semester {sem_num}",
                }
                classes_map[ac.id] = {
                    "id": ac.id,
                    "name": str(ac),
                    "year_number": yr_num,
                    "academic_year": ac.academic_year.name if ac.academic_year else "",
                    "enabled_semesters": enabled_sems,
                }
                subjects_list.append({
                    "assignment_id": a.id,
                    "subject_id": str(a.subject_id),
                    "subject_code": a.subject.code,
                    "subject_name": a.subject.name,
                    "academic_class_id": ac.id,
                    "class_name": str(ac),
                    "year_number": yr_num,
                    "semester_number": sem_num,
                    "credits": getattr(a.subject, 'credits', 4) or 4,
                })

        elif scope == 'class_teacher':
            req_class_id = request.query_params.get('academic_class_id') or request.query_params.get('class_id')
            ct_classes = list(self._get_class_teacher_classes(user))
            ct_class_ids = {c.id for c in ct_classes}
            if req_class_id:
                if not str(req_class_id).isdigit() or int(req_class_id) not in ct_class_ids:
                    raise PermissionDenied("You are not authorized to inspect notes for this class.")
                ct_classes = [c for c in ct_classes if c.id == int(req_class_id)]

            seen_sub_keys = set()
            for ac in ct_classes:
                enabled_sems = get_admin_enabled_semesters_for_class(ac, role_key='CLASS_TEACHER')
                if not enabled_sems:
                    continue
                yr_num = ac.year_number
                years_map[yr_num] = {"year_number": yr_num, "label": _format_year_label(yr_num)}
                classes_map[ac.id] = {
                    "id": ac.id,
                    "name": str(ac),
                    "year_number": yr_num,
                    "academic_year": ac.academic_year.name if ac.academic_year else "",
                    "enabled_semesters": enabled_sems,
                }
                for sem_num in enabled_sems:
                    semesters_map[(yr_num, sem_num)] = {
                        "year_number": yr_num,
                        "semester_number": sem_num,
                        "label": f"Semester {sem_num}",
                    }

                # Subjects assigned to this class in enabled semesters
                tas = TeacherAssignment.objects.filter(
                    academic_class=ac, is_active=True
                ).select_related('subject', 'teacher__user', 'course_basket_item__course_basket')
                for ta in tas:
                    if not ta.subject:
                        continue
                    sem_num = _resolve_assignment_semester(ta)
                    if sem_num not in enabled_sems:
                        continue
                    key = (ac.id, sem_num, ta.subject_id)
                    if key in seen_sub_keys:
                        continue
                    seen_sub_keys.add(key)
                    fac_name = ta.teacher.user.get_full_name().strip() or ta.teacher.user.username if ta.teacher and ta.teacher.user else "Faculty"
                    subjects_list.append({
                        "subject_id": str(ta.subject_id),
                        "subject_code": ta.subject.code,
                        "subject_name": ta.subject.name,
                        "academic_class_id": ac.id,
                        "class_name": str(ac),
                        "year_number": yr_num,
                        "semester_number": sem_num,
                        "faculty_name": fac_name,
                    })

        elif scope == 'hod':
            dept = get_active_hod_department(user, raise_exception=True, request=request)
            req_dept = request.query_params.get('department_id')
            if req_dept and str(req_dept) != str(dept.id):
                raise PermissionDenied("You cannot access notes for another department.")
            req_class_id = request.query_params.get('academic_class_id') or request.query_params.get('academic_class') or request.query_params.get('class_id')
            dept_classes = list(
                AcademicClass.objects.filter(
                    course__department=dept,
                    is_active=True,
                    academic_year__is_archived=False,
                ).select_related('course', 'academic_year').order_by('year_number', 'id')
            )
            dept_class_ids = {c.id for c in dept_classes}
            if req_class_id:
                if not str(req_class_id).isdigit() or int(req_class_id) not in dept_class_ids:
                    raise PermissionDenied("The requested class does not belong to your department.")
                dept_classes = [c for c in dept_classes if c.id == int(req_class_id)]

            seen_sub_keys = set()
            for ac in dept_classes:
                enabled_sems = get_admin_enabled_semesters_for_class(ac, role_key='HOD')
                if not enabled_sems:
                    continue
                yr_num = ac.year_number
                years_map[yr_num] = {"year_number": yr_num, "label": _format_year_label(yr_num)}
                classes_map[ac.id] = {
                    "id": ac.id,
                    "name": str(ac),
                    "year_number": yr_num,
                    "academic_year": ac.academic_year.name if ac.academic_year else "",
                    "enabled_semesters": enabled_sems,
                }
                for sem_num in enabled_sems:
                    semesters_map[(yr_num, sem_num)] = {
                        "year_number": yr_num,
                        "semester_number": sem_num,
                        "label": f"Semester {sem_num}",
                    }

                tas = TeacherAssignment.objects.filter(
                    academic_class=ac, is_active=True
                ).select_related('subject', 'teacher__user', 'course_basket_item__course_basket')
                for ta in tas:
                    if not ta.subject:
                        continue
                    sem_num = _resolve_assignment_semester(ta)
                    if sem_num not in enabled_sems:
                        continue
                    key = (ac.id, sem_num, ta.subject_id)
                    if key in seen_sub_keys:
                        continue
                    seen_sub_keys.add(key)
                    fac_name = ta.teacher.user.get_full_name().strip() or ta.teacher.user.username if ta.teacher and ta.teacher.user else "Faculty"
                    subjects_list.append({
                        "subject_id": str(ta.subject_id),
                        "subject_code": ta.subject.code,
                        "subject_name": ta.subject.name,
                        "academic_class_id": ac.id,
                        "class_name": str(ac),
                        "year_number": yr_num,
                        "semester_number": sem_num,
                        "faculty_name": fac_name,
                    })

        elif scope in ('student', 'parent'):
            student = self._get_student_for_user(user)
            if not student:
                return Response({
                    "years": [], "semesters": [], "classes": [], "subjects": [], "can_upload": False
                }, status=status.HTTP_200_OK)

            role_key = 'PARENT' if scope == 'parent' else 'STUDENT'
            enrollment, enabled_sems, _, subject_meta = self._get_student_allowed_scope(
                student, role_key=role_key
            )
            if enrollment and enrollment.academic_class and enabled_sems:
                ac = enrollment.academic_class
                yr_num = ac.year_number
                years_map[yr_num] = {"year_number": yr_num, "label": _format_year_label(yr_num)}
                classes_map[ac.id] = {
                    "id": ac.id,
                    "name": str(ac),
                    "year_number": yr_num,
                    "academic_year": ac.academic_year.name if ac.academic_year else "",
                    "enabled_semesters": enabled_sems,
                }
                for sem_num in enabled_sems:
                    semesters_map[(yr_num, sem_num)] = {
                        "year_number": yr_num,
                        "semester_number": sem_num,
                        "label": f"Semester {sem_num}",
                    }
                for (_, sem_int), meta in subject_meta.items():
                    sub = meta["subject"]
                    subjects_list.append({
                        "subject_id": str(sub.id),
                        "subject_code": sub.code,
                        "subject_name": sub.name,
                        "academic_class_id": ac.id,
                        "class_name": str(ac),
                        "year_number": yr_num,
                        "semester_number": sem_int,
                        "paper_type": meta.get("paper_type", "CORE"),
                    })

        elif scope == 'admin':
            classes = AcademicClass.objects.filter(
                is_active=True, academic_year__is_archived=False
            ).select_related('course', 'academic_year')
            for ac in classes:
                enabled_sems = get_admin_enabled_semesters_for_class(ac)
                if not enabled_sems:
                    continue
                yr_num = ac.year_number
                years_map[yr_num] = {"year_number": yr_num, "label": _format_year_label(yr_num)}
                classes_map[ac.id] = {
                    "id": ac.id,
                    "name": str(ac),
                    "year_number": yr_num,
                    "academic_year": ac.academic_year.name if ac.academic_year else "",
                    "enabled_semesters": enabled_sems,
                }
                for sem_num in enabled_sems:
                    semesters_map[(yr_num, sem_num)] = {
                        "year_number": yr_num,
                        "semester_number": sem_num,
                        "label": f"Semester {sem_num}",
                    }

        status_message = ""
        if scope == 'subject_teacher' and not subjects_list:
            if total_assigned_count > 0:
                status_message = (
                    "Your assigned subjects belong to semesters currently disabled or archived "
                    "in Admin Batch & Semester Settings."
                )
            else:
                status_message = "No active subject allocations are assigned to your account."

        return Response({
            "years": sorted(years_map.values(), key=lambda x: x["year_number"]),
            "semesters": sorted(semesters_map.values(), key=lambda x: (x["year_number"], x["semester_number"])),
            "classes": sorted(classes_map.values(), key=lambda x: (x["year_number"], x["id"])),
            "subjects": sorted(subjects_list, key=lambda x: (x["semester_number"], x["subject_code"])),
            "can_upload": can_upload,
            "total_assigned_count": total_assigned_count,
            "disabled_by_admin_count": len(inactive_details),
            "inactive_details": inactive_details,
            "status_message": status_message,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='subjects')
    def class_subjects(self, request):
        """Legacy helper aligned to strictly scoped options."""
        opts = self.options(request).data
        return Response({
            "class_name": opts["classes"][0]["name"] if opts["classes"] else "",
            "subjects": opts["subjects"],
        }, status=status.HTTP_200_OK)

    def list(self, request, *args, **kwargs):
        user = request.user
        scope = self._determine_read_scope(request)

        assignment_id = request.query_params.get('assignment_id')
        req_class_id = (
            request.query_params.get('academic_class_id')
            or request.query_params.get('academic_class')
            or request.query_params.get('class_id')
        )
        req_dept_id = request.query_params.get('department_id')
        req_year = request.query_params.get('year') or request.query_params.get('year_number')
        req_sem = request.query_params.get('semester') or request.query_params.get('semester_number')
        req_subject_id = request.query_params.get('subject_id') or request.query_params.get('subject')
        req_category = (request.query_params.get('category') or '').strip()
        req_file_type = (request.query_params.get('file_type') or '').strip()
        req_search = (request.query_params.get('search') or '').strip()

        qs = self.queryset
        role_key_for_sem = None

        if scope == 'student' or scope == 'parent':
            role_key_for_sem = 'PARENT' if scope == 'parent' else 'STUDENT'
            student = self._get_student_for_user(user)
            if not student:
                return Response([], status=status.HTTP_200_OK)
            enrollment, enabled_sems, allowed_pairs, _ = self._get_student_allowed_scope(
                student, role_key=role_key_for_sem
            )
            if not enrollment or not enabled_sems or not allowed_pairs:
                return Response([], status=status.HTTP_200_OK)
            if req_class_id and str(req_class_id) != str(enrollment.academic_class_id):
                raise PermissionDenied("You can only view study materials for your enrolled class.")
            pair_q = Q()
            for ac_id, sub_id in allowed_pairs:
                pair_q |= Q(academic_class_id=ac_id, subject_id=sub_id)
            qs = qs.filter(pair_q)

        elif scope == 'class_teacher':
            role_key_for_sem = 'CLASS_TEACHER'
            ct_classes = list(self._get_class_teacher_classes(user))
            ct_class_ids = {c.id for c in ct_classes}
            if req_class_id:
                if not str(req_class_id).isdigit() or int(req_class_id) not in ct_class_ids:
                    raise PermissionDenied("You are only permitted to view notes for your assigned class.")
                ct_class_ids = {int(req_class_id)}
            if not ct_class_ids:
                return Response([], status=status.HTTP_200_OK)
            qs = qs.filter(academic_class_id__in=ct_class_ids)

        elif scope == 'hod':
            role_key_for_sem = 'PRINCIPAL' if getattr(user, 'role', '') == CustomUser.Role.PRINCIPAL else 'HOD'
            dept = get_active_hod_department(user, raise_exception=True, request=request)
            if req_dept_id and str(req_dept_id) != str(dept.id):
                raise PermissionDenied("You cannot view study materials from another department.")
            dept_classes = AcademicClass.objects.filter(
                course__department=dept,
                is_active=True,
                academic_year__is_archived=False,
            )
            if req_class_id:
                target_ac = dept_classes.filter(id=req_class_id).first()
                if not target_ac:
                    raise PermissionDenied("The selected class does not belong to your department.")
                qs = qs.filter(academic_class=target_ac)
            else:
                qs = qs.filter(academic_class__in=dept_classes)

        elif scope == 'subject_teacher':
            role_key_for_sem = 'SUBJECT_TEACHER'
            ta_qs = TeacherAssignment.objects.filter(
                teacher__user=user,
                is_active=True,
                approval_status='APPROVED',
            ).select_related('academic_class', 'subject')
            if assignment_id:
                ta = ta_qs.filter(id=assignment_id).first()
                if not ta:
                    if TeacherAssignment.objects.filter(id=assignment_id).exists():
                        raise PermissionDenied("You are not assigned to this subject allocation.")
                    return Response([], status=status.HTTP_200_OK)
                qs = qs.filter(academic_class_id=ta.academic_class_id, subject_id=ta.subject_id)
            else:
                pairs = list(ta_qs.values_list('academic_class_id', 'subject_id'))
                if not pairs:
                    return Response([], status=status.HTTP_200_OK)
                pair_q = Q()
                for ac_id, sub_id in pairs:
                    pair_q |= Q(academic_class_id=ac_id, subject_id=sub_id)
                qs = qs.filter(pair_q)

        elif scope == 'admin':
            from academics.models import Department
            from accounts.principal_portal_helpers import (
                normalize_academic_level_param,
                resolve_department_academic_level,
            )
            from common.utils import resolve_principal_scoped_department
            raw_lvl = request.query_params.get('academic_level') or request.query_params.get('level')
            level_param = normalize_academic_level_param(raw_lvl, allow_all=True) if raw_lvl else 'ALL'
            if level_param == '__INVALID__':
                return Response({"detail": "academic_level must be 'UG', 'PG', or 'ALL'."}, status=status.HTTP_400_BAD_REQUEST)
            scoped_d = resolve_principal_scoped_department(user, request=request)
            eff_dept = int(req_dept_id) if (req_dept_id and str(req_dept_id).isdigit()) else (scoped_d.id if scoped_d else None)
            if eff_dept:
                qs = qs.filter(academic_class__course__department_id=eff_dept)
            if req_class_id and str(req_class_id).isdigit():
                qs = qs.filter(academic_class_id=int(req_class_id))
            if level_param in ('UG', 'PG'):
                matched_dept_ids = [
                    d.id for d in Department.objects.filter(is_active=True)
                    if resolve_department_academic_level(d) == level_param
                ]
                qs = qs.filter(
                    Q(academic_class__academic_level=level_param)
                    | Q(academic_class__course__department_id__in=matched_dept_ids)
                )

        if req_year and str(req_year).isdigit():
            qs = qs.filter(academic_class__year_number=int(req_year))

        if req_subject_id and str(req_subject_id).upper() != 'ALL':
            qs = qs.filter(subject_id=req_subject_id)

        if req_category and req_category.upper() != 'ALL':
            qs = qs.filter(category__iexact=req_category)

        if req_file_type and req_file_type.upper() != 'ALL':
            qs = qs.filter(file_type__iexact=req_file_type)

        if req_search:
            qs = qs.filter(
                Q(title__icontains=req_search)
                | Q(module__icontains=req_search)
                | Q(description__icontains=req_search)
                | Q(subject__name__icontains=req_search)
                | Q(subject__code__icontains=req_search)
            )

        notes_out = []
        sem_filter = int(req_sem) if req_sem and str(req_sem).isdigit() else None
        for note in qs.order_by('-created_at'):
            note_sem = _resolve_note_semester(note)
            if sem_filter is not None and note_sem != sem_filter:
                continue
            enabled_sems = get_admin_enabled_semesters_for_class(note.academic_class, role_key=role_key_for_sem)
            if not enabled_sems or (note_sem is not None and note_sem not in enabled_sems):
                continue
            notes_out.append(self._serialize_note(request, note))

        return Response(notes_out, status=status.HTTP_200_OK)

    def create(self, request, *args, **kwargs):
        user = request.user
        role = str(getattr(user, 'role', '') or '').upper()
        if role != CustomUser.Role.TEACHER:
            raise PermissionDenied(
                "Only the assigned Subject Teacher can upload course notes or study materials."
            )

        assignment_id = request.data.get('assignment_id')
        subject_id = request.data.get('subject_id') or request.data.get('subject')
        academic_class_id = (
            request.data.get('academic_class_id')
            or request.data.get('academic_class')
            or request.data.get('class_id')
        )

        assignment = None
        if assignment_id:
            assignment = TeacherAssignment.objects.select_related(
                'academic_class__course__department',
                'academic_class__academic_year',
                'subject',
                'course_basket_item__course_basket',
                'teacher__user',
            ).filter(id=assignment_id, is_active=True, approval_status='APPROVED').first()
            if not assignment:
                return Response({"detail": "Subject assignment not found."}, status=status.HTTP_404_NOT_FOUND)
            if assignment.teacher.user_id != user.id:
                raise PermissionDenied("You are not assigned to this subject allocation.")
        else:
            if not subject_id:
                return Response(
                    {"detail": "Either assignment_id or subject_id is required."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            ta_qs = TeacherAssignment.objects.select_related(
                'academic_class__course__department',
                'academic_class__academic_year',
                'subject',
                'course_basket_item__course_basket',
                'teacher__user',
            ).filter(
                teacher__user=user,
                subject_id=subject_id,
                is_active=True,
                approval_status='APPROVED',
            )
            if academic_class_id:
                ta_qs = ta_qs.filter(academic_class_id=academic_class_id)
            assignment = ta_qs.first()
            if not assignment:
                raise PermissionDenied(
                    "You can only upload study materials for subjects actively assigned to you."
                )

        sem_num = _resolve_assignment_semester(assignment)
        if not is_semester_enabled_by_admin(assignment.academic_class, sem_num, role_key='SUBJECT_TEACHER'):
            raise PermissionDenied(
                f"Semester {sem_num} is not currently enabled by Admin for Subject Teacher uploads."
            )

        title = str(request.data.get('title') or '').strip()
        if not title:
            return Response({"detail": "Material title is required."}, status=status.HTTP_400_BAD_REQUEST)

        module = str(request.data.get('topic') or request.data.get('module') or 'Theory').strip()
        category = str(request.data.get('category') or 'Lecture Notes').strip()
        reference_type = str(request.data.get('reference_type') or 'Reference Book').strip()
        description = str(request.data.get('description') or '').strip()
        file_obj = request.FILES.get('file')
        file_url = str(request.data.get('file_url') or '').strip() or None

        if not file_obj and not file_url:
            return Response(
                {"detail": "Please attach a document file or provide a resource URL."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        file_type = str(request.data.get('file_type') or '').upper().strip()
        file_size = 0
        if file_obj:
            val_err = self._validate_uploaded_file(file_obj)
            if val_err:
                return Response({"detail": val_err}, status=status.HTTP_400_BAD_REQUEST)
            ext = os.path.splitext(file_obj.name)[1].lstrip('.').upper()
            if not file_type:
                file_type = ext or 'PDF'
            file_size = int(getattr(file_obj, 'size', 0) or 0)
        elif not file_type:
            file_type = 'LINK'

        note = SubjectNote.objects.create(
            academic_class=assignment.academic_class,
            subject=assignment.subject,
            uploaded_by=user,
            title=title,
            module=module,
            semester_number=sem_num,
            category=category,
            reference_type=reference_type,
            file_type=file_type,
            file_size=file_size,
            description=description,
            file=file_obj,
            file_url=file_url,
        )

        # Notify enrolled students if requested
        notify_flag = str(request.data.get('notify_students') or 'true').lower().strip() in ('true', '1', 'yes')
        notified_count = 0
        if notify_flag:
            recipient_users = set()
            if assignment.course_basket_item_id:
                sub_regs = StudentSubjectEnrollment.objects.filter(
                    course_basket_item=assignment.course_basket_item,
                    status__in=['REGISTERED', 'ENROLLED', 'APPROVED'],
                ).select_related('student_academic_enrollment__student__user')
                for sr in sub_regs:
                    stu = getattr(getattr(sr, 'student_academic_enrollment', None), 'student', None)
                    if stu and stu.user_id and stu.user_id != user.id:
                        recipient_users.add(stu.user)

            if not recipient_users:
                enrolls = StudentAcademicEnrollment.objects.filter(
                    academic_class=assignment.academic_class,
                    status__in=['ENROLLED', 'ACTIVE'],
                ).select_related('student__user')
                for e in enrolls:
                    if e.student and e.student.user_id and e.student.user_id != user.id:
                        recipient_users.add(e.student.user)

            dept = assignment.academic_class.course.department if assignment.academic_class.course else None
            summary_lbl = f"{assignment.subject.code} · {assignment.academic_class}"
            notif_objs = [
                Notification(
                    recipient=ru,
                    sender=user,
                    notification_type=Notification.NotificationType.ANNOUNCEMENT,
                    priority='NORMAL',
                    title=f"New Study Material: {title}",
                    message=f"{user.get_full_name() or user.username} uploaded {module} ({category}) for {assignment.subject.name}.",
                    target_audience='ENTIRE_CLASS',
                    target_summary=summary_lbl,
                    academic_class=assignment.academic_class,
                    department=dept,
                    year_number=assignment.academic_class.year_number,
                    semester_number=sem_num,
                    status='PUBLISHED',
                )
                for ru in recipient_users
            ]
            if notif_objs:
                Notification.objects.bulk_create(notif_objs)
                notified_count = len(notif_objs)

        payload = self._serialize_note(request, note)
        payload["notified_students"] = notified_count
        return Response(payload, status=status.HTTP_201_CREATED)

    def _enforce_modify_permission(self, user, note):
        if str(getattr(user, 'role', '') or '').upper() != CustomUser.Role.TEACHER:
            raise PermissionDenied("Only the assigned Subject Teacher can modify or delete course notes.")
        if note.uploaded_by_id != user.id:
            raise PermissionDenied("You can only modify or delete study materials that you uploaded.")
        has_active_ta = TeacherAssignment.objects.filter(
            teacher__user=user,
            academic_class_id=note.academic_class_id,
            subject_id=note.subject_id,
            is_active=True,
        ).exists()
        if not has_active_ta:
            raise PermissionDenied("You do not hold an active subject assignment for this note.")

    def partial_update(self, request, pk=None, *args, **kwargs):
        note = self.queryset.filter(id=pk).first()
        if not note:
            return Response({"detail": "Note not found."}, status=status.HTTP_404_NOT_FOUND)
        self._enforce_modify_permission(request.user, note)

        if 'title' in request.data and str(request.data['title']).strip():
            note.title = str(request.data['title']).strip()
        if 'topic' in request.data or 'module' in request.data:
            note.module = str(request.data.get('topic') or request.data.get('module') or '').strip()
        if 'category' in request.data:
            note.category = str(request.data['category']).strip()
        if 'reference_type' in request.data:
            note.reference_type = str(request.data['reference_type']).strip()
        if 'description' in request.data:
            note.description = str(request.data['description']).strip()

        file_obj = request.FILES.get('file')
        if file_obj:
            val_err = self._validate_uploaded_file(file_obj)
            if val_err:
                return Response({"detail": val_err}, status=status.HTTP_400_BAD_REQUEST)
            note.file = file_obj
            note.file_type = os.path.splitext(file_obj.name)[1].lstrip('.').upper() or 'PDF'
            note.file_size = int(getattr(file_obj, 'size', 0) or 0)

        note.save()
        return Response(self._serialize_note(request, note), status=status.HTTP_200_OK)

    def destroy(self, request, pk=None, *args, **kwargs):
        note = self.queryset.filter(id=pk).first()
        if not note:
            return Response({"detail": "Note not found."}, status=status.HTTP_404_NOT_FOUND)
        self._enforce_modify_permission(request.user, note)
        note.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
