from datetime import date, timedelta
from django.db import transaction
from django.db.models import Count, IntegerField, OuterRef, Q, Subquery, Value
from django.db.models.functions import Coalesce
from django.utils import timezone
from rest_framework import serializers, status, viewsets
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from academics.models import AcademicClass, Department
from accounts.models import CustomUser
from common.utils import get_active_hod_department, get_admin_enabled_semesters_for_class
from faculty.models import (
    ApprovalStatusChoices,
    ClassTeacherAssignment,
    FacultyLeaveRequest,
    TeacherProfile,
)
from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment
from ..models import AttendanceRecord, AttendanceSession, DigitalLogBookEntry
from ..services import sync_digital_logbook_entry


def _logbook_session_status_subquery(status_val=None):
    qs = AttendanceRecord.objects.filter(session_id=OuterRef("attendance_session_id"))
    if status_val:
        qs = qs.filter(status=status_val)
    return Coalesce(
        Subquery(
            qs.values("session_id").annotate(cnt=Count("id")).values("cnt")[:1],
            output_field=IntegerField(),
        ),
        Value(0),
    )


class DigitalLogBookEntrySerializer(serializers.ModelSerializer):
    log_number = serializers.SerializerMethodField()
    attendance_session_id = serializers.IntegerField(read_only=True)
    year_semester_label = serializers.SerializerMethodField()
    department_id = serializers.SerializerMethodField()
    department_name = serializers.SerializerMethodField()
    department_code = serializers.SerializerMethodField()
    academic_level = serializers.SerializerMethodField()
    class_name = serializers.SerializerMethodField()
    subject_code = serializers.CharField(source="subject.code", read_only=True)
    subject_name = serializers.CharField(source="subject.name", read_only=True)
    faculty_name = serializers.SerializerMethodField()
    absent_faculty_name = serializers.SerializerMethodField()
    leave_status = serializers.SerializerMethodField()
    logged_at_display = serializers.SerializerMethodField()
    updated_at_display = serializers.SerializerMethodField()
    can_edit = serializers.SerializerMethodField()
    total_students = serializers.SerializerMethodField()
    present_count = serializers.SerializerMethodField()
    late_count = serializers.SerializerMethodField()
    absent_count = serializers.SerializerMethodField()

    class Meta:
        model = DigitalLogBookEntry
        fields = [
            "id",
            "log_number",
            "attendance_session_id",
            "log_date",
            "period_number",
            "period_timing",
            "year_number",
            "semester_number",
            "year_semester_label",
            "department_id",
            "department_name",
            "department_code",
            "academic_level",
            "academic_class",
            "class_name",
            "subject",
            "subject_code",
            "subject_name",
            "faculty",
            "faculty_name",
            "absent_faculty",
            "absent_faculty_name",
            "is_substitution",
            "leave_status",
            "topics_taught",
            "remarks",
            "logged_at",
            "logged_at_display",
            "updated_at",
            "updated_at_display",
            "can_edit",
            "total_students",
            "present_count",
            "late_count",
            "absent_count",
        ]
        read_only_fields = [
            "id",
            "log_number",
            "attendance_session_id",
            "log_date",
            "period_number",
            "period_timing",
            "year_number",
            "semester_number",
            "academic_class",
            "subject",
            "faculty",
            "absent_faculty",
            "is_substitution",
            "logged_at",
            "updated_at",
        ]

    def get_log_number(self, obj):
        return f"LOG-{obj.id:04d}"

    def get_year_semester_label(self, obj):
        if obj.year_number and obj.semester_number:
            return f"Year {obj.year_number} · Semester {obj.semester_number}"
        if obj.semester_number:
            return f"Semester {obj.semester_number}"
        if obj.year_number:
            return f"Year {obj.year_number}"
        return "—"

    def get_department_id(self, obj):
        ac = obj.academic_class
        if ac and ac.course and ac.course.department_id:
            return ac.course.department_id
        return None

    def get_department_name(self, obj):
        ac = obj.academic_class
        if ac and ac.course and ac.course.department:
            return ac.course.department.name
        return "—"

    def get_academic_level(self, obj):
        from accounts.principal_portal_helpers import resolve_department_academic_level
        ac = obj.academic_class
        if ac:
            if getattr(ac, "academic_level", None) == "PG":
                return "PG"
            if ac.course and ac.course.department:
                return resolve_department_academic_level(ac.course.department)
            return getattr(ac, "academic_level", "UG") or "UG"
        return "UG"

    def get_department_code(self, obj):
        ac = obj.academic_class
        if ac and ac.course and ac.course.department:
            return ac.course.department.code
        return ""

    def get_class_name(self, obj):
        return str(obj.academic_class) if obj.academic_class else "—"

    def get_faculty_name(self, obj):
        if obj.faculty and obj.faculty.user:
            return obj.faculty.user.get_full_name() or obj.faculty.user.username
        return "—"

    def get_absent_faculty_name(self, obj):
        if obj.absent_faculty and obj.absent_faculty.user:
            return obj.absent_faculty.user.get_full_name() or obj.absent_faculty.user.username
        return None

    def get_leave_status(self, obj):
        if not obj.is_substitution:
            return None
        request = self.context.get("request")
        user = request.user if request else None
        if user and obj.absent_faculty and obj.absent_faculty.user_id == user.id:
            return "Leave"
        return "Leave (Substituted)"

    def get_logged_at_display(self, obj):
        ts = obj.logged_at or obj.created_at
        if not ts:
            return ""
        return timezone.localtime(ts).strftime("%I:%M %p, %d %b %Y")

    def get_updated_at_display(self, obj):
        if not obj.updated_at:
            return ""
        return timezone.localtime(obj.updated_at).strftime("%I:%M %p, %d %b %Y")

    def get_can_edit(self, obj):
        request = self.context.get("request")
        user = request.user if request else None
        if not user or not user.is_authenticated:
            return False
        if user.role == CustomUser.Role.STUDENT:
            return False
        if user.role == CustomUser.Role.ADMIN:
            return True
        if user.role == CustomUser.Role.PRINCIPAL:
            return False
        scope = str(request.query_params.get("scope") or "").upper().strip() if request else ""
        # Strictly allow editing only in Subject Teacher scope for the faculty member who conducted the class
        if scope == "SUBJECT_TEACHER":
            return bool(obj.faculty and obj.faculty.user_id == user.id)
        return False

    def _session_counts(self, obj):
        if not hasattr(obj, "_cached_counts"):
            if (
                hasattr(obj, "_total_students")
                and hasattr(obj, "_present_count")
                and hasattr(obj, "_late_count")
                and hasattr(obj, "_absent_count")
            ):
                obj._cached_counts = (
                    int(obj._total_students or 0),
                    int(obj._present_count or 0),
                    int(obj._late_count or 0),
                    int(obj._absent_count or 0),
                )
            else:
                sess_id = getattr(obj, "attendance_session_id", None)
                if sess_id:
                    agg = AttendanceRecord.objects.filter(session_id=sess_id).aggregate(
                        total=Count("id"),
                        present=Count("id", filter=Q(status="PRESENT")),
                        late=Count("id", filter=Q(status="LATE")),
                        absent=Count("id", filter=Q(status="ABSENT")),
                    )
                    obj._cached_counts = (
                        agg.get("total") or 0,
                        agg.get("present") or 0,
                        agg.get("late") or 0,
                        agg.get("absent") or 0,
                    )
                else:
                    obj._cached_counts = (0, 0, 0, 0)
        return obj._cached_counts

    def get_total_students(self, obj):
        return self._session_counts(obj)[0]

    def get_present_count(self, obj):
        return self._session_counts(obj)[1]

    def get_late_count(self, obj):
        return self._session_counts(obj)[2]

    def get_absent_count(self, obj):
        return self._session_counts(obj)[3]


class DigitalLogBookViewSet(viewsets.ModelViewSet):
    """
    Role-scoped Digital Log Book API automatically populated from recorded
    SUBJECT_LECTURE AttendanceSessions. Supports Subject Teacher editing,
    Class Teacher read-only monitoring, HOD department oversight + filters,
    Student portions-covered view, and Principal API oversight.
    """

    serializer_class = DigitalLogBookEntrySerializer
    permission_classes = [IsAuthenticated]
    http_method_names = ["get", "patch", "put", "head", "options"]

    base_queryset = (
        DigitalLogBookEntry.objects.select_related(
            "attendance_session",
            "academic_class__course__department",
            "academic_class__academic_year",
            "subject",
            "assignment__course_basket_item__course_basket",
            "timetable_slot__period",
            "faculty__user",
            "absent_faculty__user",
        )
        .annotate(
            _total_students=_logbook_session_status_subquery(),
            _present_count=_logbook_session_status_subquery("PRESENT"),
            _late_count=_logbook_session_status_subquery("LATE"),
            _absent_count=_logbook_session_status_subquery("ABSENT"),
        )
        .all()
    )

    def _sync_missing_entries(self, user=None):
        # Never execute DB write backfill during read-only role GET requests
        if getattr(user, "role", None) in (CustomUser.Role.STUDENT, CustomUser.Role.PRINCIPAL):
            return
        missing_sessions = list(
            AttendanceSession.objects.filter(
                session_type=AttendanceSession.SessionType.SUBJECT_LECTURE,
                log_entry__isnull=True,
                assignment__subject__isnull=False,
            )
            .select_related(
                "assignment__subject",
                "assignment__teacher",
                "assignment__academic_class",
                "assignment__course_basket_item__course_basket",
                "timetable_slot__period",
                "academic_class",
                "substitute_teacher",
            )[:100]
        )
        if not missing_sessions:
            return
        with transaction.atomic():
            for sess in missing_sessions:
                sync_digital_logbook_entry(sess)

    def _resolve_scope(self, request):
        user = request.user
        raw_scope = str(request.query_params.get("scope") or "").upper().strip()

        if user.role == CustomUser.Role.STUDENT:
            if raw_scope and raw_scope != "STUDENT":
                raise PermissionDenied("Students may only access student portion-covered logs.")
            return "STUDENT"

        if user.role == CustomUser.Role.TEACHER:
            if raw_scope in ("HOD", "PRINCIPAL", "ADMIN"):
                raise PermissionDenied("Teachers are not authorized to access administrative log book scopes.")
            if raw_scope == "CLASS_TEACHER":
                return "CLASS_TEACHER"
            return "SUBJECT_TEACHER"

        if user.role == CustomUser.Role.HOD:
            if raw_scope in ("PRINCIPAL", "ADMIN"):
                raise PermissionDenied("HOD cannot access institution-wide Principal log book scope.")
            if raw_scope == "SUBJECT_TEACHER":
                return "SUBJECT_TEACHER"
            if raw_scope == "CLASS_TEACHER":
                return "CLASS_TEACHER"
            return "HOD"

        if user.role == CustomUser.Role.PRINCIPAL:
            from common.utils import resolve_principal_scoped_department
            if raw_scope == "HOD" and resolve_principal_scoped_department(user, request=request):
                return "HOD"
            if raw_scope == "SUBJECT_TEACHER":
                return "SUBJECT_TEACHER"
            return "PRINCIPAL"

        if user.role == CustomUser.Role.ADMIN:
            return raw_scope or "PRINCIPAL"

        raise PermissionDenied("You are not authorized to access digital log book records.")

    def _get_class_teacher_class_ids(self, user):
        ids = set(
            AcademicClass.objects.filter(
                class_teacher__user=user,
                is_active=True,
                academic_year__is_archived=False,
            ).values_list("id", flat=True)
        )
        ids.update(
            ClassTeacherAssignment.objects.filter(
                faculty=user,
                academic_class__is_active=True,
                academic_class__academic_year__is_archived=False,
            ).values_list("academic_class_id", flat=True)
        )
        return sorted(ids)

    def _filter_by_admin_enabled_semesters(self, qs, role_key):
        distinct_pairs = [
            (cid, int(sem))
            for cid, sem in qs.values_list("academic_class_id", "semester_number").distinct()
            if cid and sem
        ]
        if not distinct_pairs:
            return qs.none()

        distinct_cids = {cid for cid, _ in distinct_pairs}
        class_cache = {
            ac.id: ac
            for ac in AcademicClass.objects.filter(
                id__in=distinct_cids,
                is_active=True,
                academic_year__is_archived=False,
            ).select_related("academic_year")
        }
        enabled_by_cid = {
            cid: set(get_admin_enabled_semesters_for_class(ac, role_key=role_key))
            for cid, ac in class_cache.items()
        }
        allowed_pairs = {
            (cid, sem)
            for cid, sem in distinct_pairs
            if sem in enabled_by_cid.get(cid, ())
        }
        if not allowed_pairs:
            return qs.none()
        pair_q = Q()
        for cid, sem in allowed_pairs:
            pair_q |= Q(academic_class_id=cid, semester_number=sem)
        return qs.filter(pair_q).distinct()

    def get_queryset(self):
        user = self.request.user
        if not user.is_authenticated:
            return DigitalLogBookEntry.objects.none()

        scope = self._resolve_scope(self.request)
        qs = self.base_queryset

        if scope == "STUDENT":
            enrollments = list(
                StudentAcademicEnrollment.objects.filter(
                    student__user=user,
                    status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
                ).select_related("academic_class__course__department", "academic_class__academic_year")
            )
            if not enrollments:
                return DigitalLogBookEntry.objects.none()

            enr_class_ids = [e.academic_class_id for e in enrollments if e.academic_class_id]
            reg_basket_ids = list(
                StudentSubjectEnrollment.objects.filter(
                    student_academic_enrollment__in=enrollments,
                    status=StudentSubjectEnrollment.Status.REGISTERED,
                ).values_list("course_basket_item_id", flat=True)
            )
            qs = qs.filter(
                Q(academic_class_id__in=enr_class_ids, assignment__course_basket_item__isnull=True)
                | Q(assignment__course_basket_item_id__in=reg_basket_ids)
            ).exclude(topics_taught="").distinct()

            allowed_pairs = set()
            for enr in enrollments:
                if enr.academic_class:
                    for sem in get_admin_enabled_semesters_for_class(enr.academic_class, role_key="STUDENT"):
                        allowed_pairs.add((enr.academic_class_id, int(sem)))
            if not allowed_pairs:
                return DigitalLogBookEntry.objects.none()

            pair_q = Q()
            for cid, sem in allowed_pairs:
                pair_q |= Q(academic_class_id=cid, semester_number=sem)
            return qs.filter(pair_q).distinct()

        if scope == "CLASS_TEACHER":
            ct_class_ids = self._get_class_teacher_class_ids(user)
            if user.role == CustomUser.Role.TEACHER and not ct_class_ids:
                raise PermissionDenied("You are not assigned as a Class Teacher for any active class.")
            if user.role == CustomUser.Role.HOD:
                dept = get_active_hod_department(user, raise_exception=True)
                dept_class_ids = list(
                    AcademicClass.objects.filter(
                        course__department=dept,
                        is_active=True,
                        academic_year__is_archived=False,
                    ).values_list("id", flat=True)
                )
                ct_class_ids = sorted(set(ct_class_ids) | set(dept_class_ids))
            req_class_id = self.request.query_params.get("academic_class_id")
            if req_class_id and str(req_class_id).isdigit() and int(req_class_id) not in ct_class_ids:
                raise PermissionDenied("You are not authorized to view log books for this class.")
            return self._filter_by_admin_enabled_semesters(
                qs.filter(academic_class_id__in=ct_class_ids).distinct(),
                role_key="CLASS_TEACHER",
            )

        if scope == "SUBJECT_TEACHER":
            return self._filter_by_admin_enabled_semesters(
                qs.filter(Q(faculty__user=user) | Q(absent_faculty__user=user)).distinct(),
                role_key="SUBJECT_TEACHER",
            )

        if scope == "HOD":
            from common.utils import (
                get_hod_managed_department_ids,
                resolve_hod_stream_context,
                resolve_principal_scoped_department,
            )
            scoped_p_dept = (
                resolve_principal_scoped_department(user, request=self.request)
                if user.role in (CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN)
                else None
            )
            if scoped_p_dept:
                dept_ids = {scoped_p_dept.id}
            else:
                dept = get_active_hod_department(user, raise_exception=True)
                dept_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
            hod_qs = qs.filter(academic_class__course__department_id__in=dept_ids)
            if user.role == CustomUser.Role.HOD:
                _, _, scoped_course = resolve_hod_stream_context(user, request=self.request)
                if scoped_course:
                    hod_qs = hod_qs.filter(academic_class__course=scoped_course)
            return self._filter_by_admin_enabled_semesters(
                hod_qs.distinct(),
                role_key="HOD",
            )

        if scope == "PRINCIPAL":
            return self._filter_by_admin_enabled_semesters(qs, role_key="PRINCIPAL")

        return DigitalLogBookEntry.objects.none()

    def _build_filters_and_leaves(self, request, scope, level_param="ALL"):
        from accounts.principal_portal_helpers import resolve_department_academic_level

        user = request.user
        role_key = scope if scope in ("HOD", "CLASS_TEACHER", "SUBJECT_TEACHER", "STUDENT", "PRINCIPAL") else None

        classes_qs = AcademicClass.objects.filter(is_active=True).select_related(
            "course__department", "academic_year"
        )
        faculty_qs = TeacherProfile.objects.filter(is_active=True).select_related("user", "department")

        level_dept_ids = None
        if level_param in ("UG", "PG"):
            level_dept_ids = [
                d.id for d in Department.objects.filter(is_active=True)
                if resolve_department_academic_level(d) == level_param
            ]
            classes_qs = classes_qs.filter(
                Q(academic_level=level_param) | Q(course__department_id__in=level_dept_ids)
            )
            faculty_qs = faculty_qs.filter(
                Q(department_id__in=level_dept_ids)
                | Q(department__isnull=True, academic_level=level_param)
            )

        dept = None
        dept_ids = set()
        req_dept_id = request.query_params.get("department_id")

        if scope == "SUBJECT_TEACHER":
            # Filter strictly to classes taught or covered by the logged-in user (no HOD department leak)
            from faculty.models import TeacherAssignment
            taught_class_ids = set(
                TeacherAssignment.objects.filter(teacher__user=user, is_active=True)
                .values_list("academic_class_id", flat=True)
            )
            taught_class_ids.update(
                DigitalLogBookEntry.objects.filter(
                    Q(faculty__user=user) | Q(absent_faculty__user=user)
                ).values_list("academic_class_id", flat=True)
            )
            classes_qs = classes_qs.filter(id__in=taught_class_ids)
            faculty_qs = TeacherProfile.objects.none()
        elif scope == "HOD":
            from common.utils import (
                get_hod_managed_department_ids,
                resolve_hod_stream_context,
                resolve_principal_scoped_department,
            )
            scoped_p_dept = (
                resolve_principal_scoped_department(user, request=request)
                if user.role in (CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN)
                else None
            )
            if scoped_p_dept:
                dept = scoped_p_dept
                dept_ids = {scoped_p_dept.id}
            else:
                dept = get_active_hod_department(user, raise_exception=True)
                dept_ids = get_hod_managed_department_ids(user, raise_exception=False) or {dept.id}
            classes_qs = classes_qs.filter(course__department_id__in=dept_ids)
            if user.role == CustomUser.Role.HOD:
                _, _, scoped_course = resolve_hod_stream_context(user, request=request)
                if scoped_course:
                    classes_qs = classes_qs.filter(course=scoped_course)
            faculty_qs = faculty_qs.filter(department_id__in=dept_ids)
        elif user.role in (CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN) and req_dept_id and str(req_dept_id).isdigit():
            dept = Department.objects.filter(id=int(req_dept_id), is_active=True).first()
            if dept:
                dept_ids = {dept.id}
                classes_qs = classes_qs.filter(course__department=dept)
                faculty_qs = faculty_qs.filter(department=dept)
        elif scope == "CLASS_TEACHER" and user.role == CustomUser.Role.TEACHER:
            ct_ids = self._get_class_teacher_class_ids(user)
            classes_qs = classes_qs.filter(id__in=ct_ids)
        elif scope == "STUDENT":
            enr_ids = StudentAcademicEnrollment.objects.filter(
                student__user=user,
                status__in=[StudentAcademicEnrollment.EnrollmentStatus.ENROLLED, "ACTIVE"],
            ).values_list("academic_class_id", flat=True)
            classes_qs = classes_qs.filter(id__in=enr_ids)
            faculty_qs = TeacherProfile.objects.none()

        enabled_ys_map = {}
        class_options = []
        for ac in classes_qs:
            enabled_sems = get_admin_enabled_semesters_for_class(ac, role_key=role_key)
            if not enabled_sems:
                continue
            class_options.append({
                "id": ac.id,
                "name": str(ac),
                "year_number": ac.year_number,
                "enabled_semesters": enabled_sems,
            })
            for sem in enabled_sems:
                yr_num = ac.year_number or ((int(sem) - 1) // 2 + 1)
                key = (yr_num, int(sem))
                if key not in enabled_ys_map:
                    enabled_ys_map[key] = {
                        "year_number": yr_num,
                        "semester_number": int(sem),
                        "label": f"Year {yr_num} · Semester {int(sem)}",
                    }

        enabled_year_semesters = sorted(
            enabled_ys_map.values(),
            key=lambda x: (x["year_number"], x["semester_number"]),
        )
        enabled_years = sorted({item["year_number"] for item in enabled_year_semesters})
        enabled_semesters = sorted({item["semester_number"] for item in enabled_year_semesters})

        faculty_options = [
            {
                "id": tp.id,
                "name": tp.user.get_full_name() or tp.user.username,
                "employee_id": tp.employee_id,
            }
            for tp in faculty_qs.order_by("user__first_name", "user__username")
            if tp.user
        ]

        # Approved leave notices (scoped) for quick Leave visibility in Log Book
        leave_qs = (
            FacultyLeaveRequest.objects.filter(hod_status=ApprovalStatusChoices.APPROVED)
            .exclude(principal_status=ApprovalStatusChoices.REJECTED)
            .select_related("requester__user")
            .prefetch_related("substitutions__substitute_teacher__user")
        )
        if scope == "SUBJECT_TEACHER":
            leave_qs = leave_qs.filter(
                Q(requester__user=user) | Q(substitutions__substitute_teacher__user=user)
            ).distinct()
        elif scope == "HOD" and (dept_ids or dept):
            target_dept_ids = dept_ids or {dept.id}
            leave_qs = leave_qs.filter(requester__department_id__in=target_dept_ids)
        elif scope == "STUDENT":
            leave_qs = FacultyLeaveRequest.objects.none()

        if level_dept_ids is not None:
            leave_qs = leave_qs.filter(
                Q(requester__department_id__in=level_dept_ids)
                | Q(requester__department__isnull=True, academic_level=level_param)
            )

        date_preset = str(request.query_params.get("date_preset") or "all").lower().strip()
        date_str = request.query_params.get("date")
        target_filter_date = None
        today = timezone.localdate()
        if date_str:
            try:
                target_filter_date = date.fromisoformat(date_str)
            except ValueError:
                target_filter_date = None
        elif date_preset == "today":
            target_filter_date = today
        elif date_preset == "yesterday":
            target_filter_date = today - timedelta(days=1)

        if target_filter_date:
            leave_qs = leave_qs.filter(from_date__lte=target_filter_date, to_date__gte=target_filter_date)
        else:
            # Show leave alerts only while the leave period is active today
            leave_qs = leave_qs.filter(from_date__lte=today, to_date__gte=today)

        leave_notices = []
        for lr in leave_qs.order_by("-from_date")[:25]:
            req_name = (lr.requester.user.get_full_name() or lr.requester.user.username) if lr.requester and lr.requester.user else "Faculty"
            subs_info = []
            for s in lr.substitutions.all():
                if target_filter_date and s.date != target_filter_date:
                    continue
                sub_name = (
                    s.substitute_teacher.user.get_full_name() or s.substitute_teacher.user.username
                    if (s.substitute_teacher and s.substitute_teacher.user)
                    else "Unassigned"
                )
                subs_info.append({
                    "date": s.date.isoformat(),
                    "period": s.period,
                    "subject_name": s.subject_name,
                    "class_name": s.class_name,
                    "substitute_teacher": sub_name,
                })
            leave_notices.append({
                "leave_id": lr.id,
                "faculty_id": lr.requester_id,
                "faculty_name": req_name,
                "from_date": lr.from_date.isoformat(),
                "to_date": lr.to_date.isoformat(),
                "leave_type": lr.leave_type,
                "status": "Leave",
                "substitutions": subs_info,
            })

        departments = []
        if user.role in (CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN):
            departments = [
                {
                    "id": d.id,
                    "name": d.name,
                    "code": d.code,
                    "academic_level": resolve_department_academic_level(d),
                }
                for d in Department.objects.filter(is_active=True).order_by("name")
                if level_param not in ("UG", "PG") or resolve_department_academic_level(d) == level_param
            ]

        return {
            "enabled_year_semesters": enabled_year_semesters,
            "years": enabled_years,
            "semesters": enabled_semesters,
            "classes": class_options,
            "faculty_options": faculty_options,
            "departments": departments,
            "leave_notices": leave_notices,
        }

    def list(self, request, *args, **kwargs):
        from accounts.principal_portal_helpers import (
            normalize_academic_level_param,
            resolve_department_academic_level,
        )

        raw_lvl = request.query_params.get("academic_level") or request.query_params.get("level")
        level_param = normalize_academic_level_param(raw_lvl, allow_all=True) if raw_lvl not in (None, "") else "ALL"
        if level_param == "__INVALID__":
            return Response(
                {"detail": "academic_level must be 'UG', 'PG', or 'ALL'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        scope = self._resolve_scope(request)
        if scope != "STUDENT":
            self._sync_missing_entries(user=request.user)
        qs = self.get_queryset()

        if level_param in ("UG", "PG"):
            lvl_dept_ids = [
                d.id for d in Department.objects.filter(is_active=True)
                if resolve_department_academic_level(d) == level_param
            ]
            qs = qs.filter(
                Q(academic_class__academic_level=level_param)
                | Q(academic_class__course__department_id__in=lvl_dept_ids)
            )

        today = timezone.localdate()
        date_preset = str(request.query_params.get("date_preset") or "all").lower().strip()
        date_str = request.query_params.get("date")
        date_from = request.query_params.get("date_from")
        date_to = request.query_params.get("date_to")

        if date_str:
            try:
                qs = qs.filter(log_date=date.fromisoformat(date_str))
            except ValueError:
                return Response({"detail": "Invalid date format. Expected YYYY-MM-DD."}, status=status.HTTP_400_BAD_REQUEST)
        elif date_preset == "today":
            qs = qs.filter(log_date=today)
        elif date_preset == "yesterday":
            qs = qs.filter(log_date=today - timedelta(days=1))

        if date_from:
            qs = qs.filter(log_date__gte=date_from)
        if date_to:
            qs = qs.filter(log_date__lte=date_to)

        faculty_id = request.query_params.get("faculty_id")
        if faculty_id and str(faculty_id).isdigit():
            fid = int(faculty_id)
            qs = qs.filter(Q(faculty_id=fid) | Q(absent_faculty_id=fid))

        year_num = request.query_params.get("year_number")
        if year_num and str(year_num).isdigit():
            qs = qs.filter(year_number=int(year_num))

        sem_num = request.query_params.get("semester_number")
        if sem_num and str(sem_num).isdigit():
            qs = qs.filter(semester_number=int(sem_num))

        class_id = request.query_params.get("academic_class_id")
        if class_id and str(class_id).isdigit():
            qs = qs.filter(academic_class_id=int(class_id))

        subject_id = request.query_params.get("subject_id")
        if subject_id and str(subject_id).isdigit():
            qs = qs.filter(subject_id=int(subject_id))

        dept_id = request.query_params.get("department_id")
        if dept_id and str(dept_id).isdigit() and request.user.role in (
            CustomUser.Role.PRINCIPAL,
            CustomUser.Role.ADMIN,
        ):
            qs = qs.filter(academic_class__course__department_id=int(dept_id))

        search = (request.query_params.get("search") or "").strip()
        if search:
            qs = qs.filter(
                Q(topics_taught__icontains=search)
                | Q(subject__name__icontains=search)
                | Q(subject__code__icontains=search)
                | Q(faculty__user__first_name__icontains=search)
                | Q(faculty__user__last_name__icontains=search)
                | Q(academic_class__course__name__icontains=search)
            )

        entries = list(qs.order_by("-log_date", "-period_number", "-id")[:200])
        serializer = self.get_serializer(entries, many=True)
        filter_data = self._build_filters_and_leaves(request, scope, level_param=level_param)

        # Build subject options from scoped queryset for quick filtering
        subj_seen = {}
        for item in serializer.data:
            sid = item.get("subject")
            if sid and sid not in subj_seen:
                subj_seen[sid] = {
                    "id": sid,
                    "code": item.get("subject_code"),
                    "name": item.get("subject_name"),
                }

        return Response(
            {
                "scope": scope,
                "academic_level": level_param,
                "count": len(serializer.data),
                "results": serializer.data,
                "filters": {
                    "enabled_year_semesters": filter_data["enabled_year_semesters"],
                    "years": filter_data["years"],
                    "semesters": filter_data["semesters"],
                    "classes": filter_data["classes"],
                    "faculty_options": filter_data["faculty_options"],
                    "subjects": sorted(subj_seen.values(), key=lambda x: (x.get("name") or "")),
                    "departments": filter_data["departments"],
                },
                "leave_notices": filter_data["leave_notices"],
            },
            status=status.HTTP_200_OK,
        )

    def create(self, request, *args, **kwargs):
        if getattr(request.user, "role", None) == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principal log book view is read-only.")
        return super().create(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        if getattr(request.user, "role", None) == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principal log book view is read-only.")
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        if getattr(request.user, "role", None) == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principal log book view is read-only.")
        return super().partial_update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        if getattr(request.user, "role", None) == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principal log book view is read-only.")
        return super().destroy(request, *args, **kwargs)

    def perform_update(self, serializer):
        instance = self.get_object()
        user = self.request.user
        scope = self._resolve_scope(self.request)

        if user.role == CustomUser.Role.STUDENT:
            raise PermissionDenied("Students cannot edit log book entries.")
        if user.role == CustomUser.Role.PRINCIPAL:
            raise PermissionDenied("Principal log book view is read-only.")
        if user.role != CustomUser.Role.ADMIN:
            if scope != "SUBJECT_TEACHER":
                raise PermissionDenied("HOD and Class Teacher log book views are read-only. Switch to Subject Teacher mode to edit topics.")
            if not instance.faculty or instance.faculty.user_id != user.id:
                raise PermissionDenied(
                    "Only the faculty member who taught this period can edit its topics taught."
                )

        serializer.save(logged_at=instance.logged_at or timezone.now())
