import logging
from django.utils import timezone
from django.db.models import Count, Prefetch, Q
from django.db.models.deletion import ProtectedError
from django.db import transaction
from django.apps import apps
from django.shortcuts import get_object_or_404
from django.core.exceptions import ValidationError as DjangoValidationError

from rest_framework import viewsets, status, permissions
from rest_framework.views import APIView
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError as DRFValidationError
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.filters import SearchFilter
from rest_framework import serializers as drf_serializers
from django_filters.rest_framework import DjangoFilterBackend

from accounts.models import CustomUser
from faculty.models import TeacherAssignment, TeacherProfile
from notifications.models import Notification

from ..models import (
    Department,
    DepartmentHODAssignment,
    Course,
    Subject,
    AcademicYear,
    AcademicClass,
    CourseBasket,
    CourseBasketItem,
)
from ..serializers import (
    CourseBasketSerializer,
    CourseBasketItemSerializer,
    BulkSubjectAllocationSerializer,
    ManualSubjectCreationSerializer,
    normalize_paper_type,
    parse_year_of_study,
    parse_semester_number,
)
from common.utils import (
    classify_language_department,
    get_admin_enabled_semesters_for_class,
    resolve_hod_stream_context,
)
from .utils import (
    cleanup_superseded_assignments,
    get_hod_department_scope,
    get_safe_hod_department,
    get_teacher_display_name,
    IsHODOrAdminUser,
    resolve_college_basket_scope,
    sync_departments_with_admin_semesters,
)

logger = logging.getLogger(__name__)


class CourseBasketViewSet(viewsets.ModelViewSet):
    serializer_class = CourseBasketSerializer
    permission_classes = [IsAuthenticated]
    filter_backends = [DjangoFilterBackend, SearchFilter]
    filterset_fields = ['academic_class', 'semester_number', 'is_active']
    search_fields = ['name', 'academic_class__course__name']

    def _get_teacher_assignment_model(self):
        for app_label in ['faculty', 'teachers', 'academics']:
            try:
                model = apps.get_model(app_label, 'TeacherAssignment')
                if model:
                    return model
            except LookupError:
                continue
        return None

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return CourseBasket.objects.none()
        qs = (
            CourseBasket.objects.select_related(
                'academic_class__course__department',
                'academic_class__academic_year',
            )
            .annotate(items_count=Count('items', filter=Q(items__is_active=True)))
            .prefetch_related(
                Prefetch(
                    'items',
                    queryset=CourseBasketItem.objects.filter(is_active=True)
                    .select_related('subject', 'subject__course__department')
                    .order_by('id'),
                    to_attr='_prefetched_active_items',
                )
            )
            .order_by('academic_class__year_number', 'semester_number', 'name')
        )

        user_role = getattr(user, 'role', '')
        is_privileged, _, target_depts, _ = resolve_college_basket_scope(user, request=self.request)
        if not is_privileged:
            if not target_depts:
                return CourseBasket.objects.none()
            if user_role == 'HOD':
                sync_departments_with_admin_semesters(departments=target_depts, ensure_baskets=True)
            qs = qs.filter(academic_class__course__department__in=target_depts)
        elif target_depts:
            sync_departments_with_admin_semesters(departments=target_depts, ensure_baskets=True)
            qs = qs.filter(academic_class__course__department__in=target_depts)

        course_param = self.request.query_params.get('course_id')
        if course_param and str(course_param).isdigit():
            qs = qs.filter(academic_class__course_id=int(course_param))
        elif target_depts and (user_role == 'HOD' or is_privileged):
            _, _, header_course = resolve_hod_stream_context(user, request=self.request)
            if header_course:
                qs = qs.filter(academic_class__course_id=header_course.id)

        lvl_param = (
            self.request.query_params.get('academic_level')
            or self.request.query_params.get('level')
            or ''
        ).strip().upper()
        if lvl_param in ('UG', 'PG'):
            from accounts.principal_portal_helpers import resolve_department_academic_level
            matched_dept_ids = [
                d.id for d in Department.objects.filter(is_active=True)
                if resolve_department_academic_level(d) == lvl_param
            ]
            qs = qs.filter(
                Q(academic_class__academic_level=lvl_param)
                | Q(academic_class__course__department_id__in=matched_dept_ids)
            )

        year_param = self.request.query_params.get('year_of_study') or self.request.query_params.get('year_number')
        if year_param:
            try:
                qs = qs.filter(academic_class__year_number=parse_year_of_study(year_param))
            except Exception:
                pass

        sem_param = self.request.query_params.get('semester') or self.request.query_params.get('semester_number')
        if sem_param:
            try:
                qs = qs.filter(semester_number=parse_semester_number(sem_param))
            except Exception:
                pass

        batch_param = self.request.query_params.get('admission_batch') or self.request.query_params.get('academic_year')
        if batch_param:
            clean_b = batch_param.strip().replace('–', '-').replace('—', '-')
            qs = qs.filter(
                Q(academic_class__academic_year__name__iexact=batch_param.strip()) |
                Q(academic_class__academic_year__name__iexact=clean_b)
            )

        scheme_param = self.request.query_params.get('curriculum_scheme') or self.request.query_params.get('scheme')
        if scheme_param:
            qs = qs.filter(name__icontains=scheme_param.strip())
        return qs

    def get_permissions(self):
        if self.action in [
            'create', 'update', 'partial_update', 'destroy',
            'delete_semester_basket', 'manual_create_subject',
            'save_cohort_package', 'common_subjects', 'add_mdc_language_subject',
            'reset_allocation', 'remove_assignment'
        ]:
            return [IsAuthenticated(), IsHODOrAdminUser()]
        return [IsAuthenticated()]

    def _validate_destination_class(self, academic_class):
        user = self.request.user
        is_privileged, _, target_depts, deny_reason = resolve_college_basket_scope(user, request=self.request)
        if is_privileged:
            return
        allowed_ids = {d.id for d in target_depts}
        if not allowed_ids:
            raise PermissionDenied(
                deny_reason or "No department has been assigned to your account yet."
            )
        class_dept_id = (
            getattr(academic_class.course, 'department_id', None)
            if (academic_class and getattr(academic_class, 'course', None))
            else None
        )
        if not academic_class or not class_dept_id or class_dept_id not in allowed_ids:
            raise PermissionDenied(
                "You cannot bind or reassign a course basket to an academic class outside your authorized department."
            )

    def perform_create(self, serializer):
        academic_class = serializer.validated_data.get('academic_class')
        self._validate_destination_class(academic_class)
        serializer.save()

    def perform_update(self, serializer):
        target_class = serializer.validated_data.get('academic_class')
        if target_class is not None:
            self._validate_destination_class(target_class)
        serializer.save()

    def _validate_basket_department_access(self, basket):
        user = self.request.user
        if not user or not user.is_authenticated:
            raise PermissionDenied("Authentication credentials were not provided.")

        user_role = getattr(user, 'role', '')
        if user.is_superuser or getattr(user, 'is_staff', False) or user_role in ['ADMIN', 'PRINCIPAL']:
            return

        is_hod = (
            user_role == getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD')
            or user_role == 'HOD'
        )
        if not is_hod:
            raise PermissionDenied("Only authorized HOD or Admin accounts can modify course baskets.")

        _, target_depts = get_hod_department_scope(user)
        allowed_ids = {d.id for d in target_depts}
        if not allowed_ids:
            raise PermissionDenied("No authorized department found for this HOD profile.")

        ac = getattr(basket, 'academic_class', None) if basket else None
        class_dept_id = (
            getattr(ac.course, 'department_id', None)
            if (ac and hasattr(ac, 'course') and ac.course)
            else None
        )
        if not class_dept_id or class_dept_id not in allowed_ids:
            raise PermissionDenied("You cannot modify course baskets outside your assigned department.")

    def get_object(self):
        if self.action in ['update', 'partial_update', 'destroy', 'delete_semester_basket', 'save_cohort_package']:
            lookup_url_kwarg = self.lookup_url_kwarg or self.lookup_field
            pk = self.kwargs.get(lookup_url_kwarg)
            obj = get_object_or_404(
                CourseBasket.objects.select_related('academic_class__course__department', 'academic_class__academic_year'),
                **{self.lookup_field: pk}
            )
            self.check_object_permissions(self.request, obj)
            self._validate_basket_department_access(obj)
            return obj
        return super().get_object()

    def _collect_sibling_baskets(self, basket):
        """
        Return the target basket along with any derived/sibling department/course baskets
        for the same department, batch (academic_year), and semester_number.
        """
        baskets = [basket]
        ac = getattr(basket, 'academic_class', None)
        sem_num = getattr(basket, 'semester_number', None)
        if ac and sem_num and getattr(ac, 'academic_year_id', None) and getattr(ac, 'course', None):
            dept_id = getattr(ac.course, 'department_id', None)
            sibling_qs = CourseBasket.objects.filter(
                semester_number=sem_num,
                academic_class__academic_year_id=ac.academic_year_id,
            )
            if ac.course_id:
                sibling_qs = sibling_qs.filter(academic_class__course_id=ac.course_id)
            elif dept_id:
                sibling_qs = sibling_qs.filter(academic_class__course__department_id=dept_id)
            else:
                sibling_qs = sibling_qs.filter(academic_class_id=ac.id)
            baskets = list({b.id: b for b in [basket, *sibling_qs]}.values())
        return baskets

    def _cleanup_orphaned_subjects(self, subject_ids):
        if not subject_ids:
            return
        for sub in Subject.objects.filter(id__in=subject_ids):
            has_basket_refs = CourseBasketItem.objects.filter(subject_id=sub.id).exists()
            has_ta_refs = False
            for app in ['faculty', 'teachers', 'academics']:
                try:
                    TA = apps.get_model(app, 'TeacherAssignment')
                    if TA and TA.objects.filter(subject_id=sub.id).exists():
                        has_ta_refs = True
                        break
                except LookupError:
                    pass
            has_note_refs = False
            try:
                SubjectNote = apps.get_model('faculty', 'SubjectNote')
                if SubjectNote and SubjectNote.objects.filter(subject_id=sub.id).exists():
                    has_note_refs = True
            except LookupError:
                pass

            if not has_basket_refs and not has_ta_refs and not has_note_refs:
                try:
                    sub.delete()
                    continue
                except ProtectedError:
                    pass

            if not CourseBasketItem.objects.filter(subject_id=sub.id, course_basket__is_active=True).exists():
                if sub.is_active:
                    sub.is_active = False
                    sub.save(update_fields=['is_active'])

    def perform_destroy(self, instance):
        self._validate_basket_department_access(instance)
        baskets_to_delete = self._collect_sibling_baskets(instance)
        basket_ids = [b.id for b in baskets_to_delete]
        items = CourseBasketItem.objects.filter(course_basket_id__in=basket_ids)
        item_ids = list(items.values_list('id', flat=True))
        subject_ids = list(items.values_list('subject_id', flat=True).distinct())

        with transaction.atomic():
            try:
                AttendanceSession = apps.get_model('attendance', 'AttendanceSession')
                if AttendanceSession:
                    for app in ['faculty', 'teachers', 'academics']:
                        try:
                            TA = apps.get_model(app, 'TeacherAssignment')
                            if TA and item_ids:
                                ta_ids = list(TA.objects.filter(course_basket_item_id__in=item_ids).values_list('id', flat=True))
                                if ta_ids and hasattr(AttendanceSession, 'assignment_id'):
                                    AttendanceSession.objects.filter(assignment_id__in=ta_ids).delete()
                        except LookupError:
                            pass
                    if hasattr(AttendanceSession, 'course_basket_item_id') and item_ids:
                        AttendanceSession.objects.filter(course_basket_item_id__in=item_ids).delete()
            except LookupError:
                pass

            try:
                TimetableSlot = apps.get_model('timetable', 'TimetableSlot')
                if TimetableSlot and item_ids:
                    TimetableSlot.objects.filter(course_basket_item_id__in=item_ids).delete()
            except LookupError:
                pass

            for app in ['faculty', 'teachers', 'academics']:
                try:
                    TA = apps.get_model(app, 'TeacherAssignment')
                    if TA and item_ids:
                        TA.objects.filter(course_basket_item_id__in=item_ids).delete()
                except LookupError:
                    pass

            try:
                StudentEnrollment = apps.get_model('students', 'StudentSubjectEnrollment')
                if StudentEnrollment and item_ids:
                    StudentEnrollment.objects.filter(course_basket_item_id__in=item_ids).delete()
            except LookupError:
                pass

            items.delete()
            CourseBasket.objects.filter(id__in=basket_ids).delete()
            self._cleanup_orphaned_subjects(subject_ids)

    def _enforce_admin_only_pool_delete(self, user):
        role = str(getattr(user, 'role', '') or '').upper()
        if not (user and user.is_authenticated and (user.is_superuser or role == 'ADMIN')):
            raise PermissionDenied(
                "Only System Admin can delete or disable enabled semester pools."
            )

    def destroy(self, request, *args, **kwargs):
        self._enforce_admin_only_pool_delete(request.user)
        instance = self.get_object()
        basket_id = instance.id
        sem_num = instance.semester_number
        self.perform_destroy(instance)
        return Response(
            {"detail": f"Semester {sem_num} basket (ID: {basket_id}) deleted successfully."},
            status=status.HTTP_200_OK
        )

    @action(detail=True, methods=['delete'], url_path='delete-semester-basket')
    def delete_semester_basket(self, request, pk=None):
        self._enforce_admin_only_pool_delete(request.user)
        basket = get_object_or_404(
            CourseBasket.objects.select_related('academic_class__course__department', 'academic_class__academic_year'),
            pk=pk
        )
        self._validate_basket_department_access(basket)

        try:
            baskets_to_delete = self._collect_sibling_baskets(basket)
            basket_ids = [b.id for b in baskets_to_delete]
            items_qs = CourseBasketItem.objects.filter(course_basket_id__in=basket_ids)
            item_ids = list(items_qs.values_list('id', flat=True))
            subject_ids = list(items_qs.values_list('subject_id', flat=True).distinct())

            try:
                StudentEnrollment = apps.get_model('students', 'StudentSubjectEnrollment')
                if StudentEnrollment and item_ids:
                    active_registered = StudentEnrollment.objects.filter(
                        course_basket_item_id__in=item_ids,
                        status='REGISTERED'
                    )
                    if active_registered.exists():
                        sem_label = getattr(basket, 'semester_number', getattr(basket, 'semester', 'Unknown'))
                        return Response(
                            {
                                "detail": (
                                    f"Cannot delete Semester {sem_label} basket because "
                                    f"{active_registered.count()} student(s) have confirmed registrations."
                                )
                            },
                            status=status.HTTP_400_BAD_REQUEST
                        )

                    StudentEnrollment.objects.filter(course_basket_item_id__in=item_ids).delete()
            except LookupError:
                pass

            with transaction.atomic():
                ta_ids = []
                for app in ['faculty', 'teachers', 'academics']:
                    try:
                        TA = apps.get_model(app, 'TeacherAssignment')
                        if TA and item_ids:
                            ta_ids.extend(list(TA.objects.filter(course_basket_item_id__in=item_ids).values_list('id', flat=True)))
                    except LookupError:
                        pass

                try:
                    AttendanceSession = apps.get_model('attendance', 'AttendanceSession')
                    if AttendanceSession:
                        if ta_ids and hasattr(AttendanceSession, 'assignment_id'):
                            AttendanceSession.objects.filter(assignment_id__in=ta_ids).delete()
                        if item_ids and hasattr(AttendanceSession, 'course_basket_item_id'):
                            AttendanceSession.objects.filter(course_basket_item_id__in=item_ids).delete()
                except LookupError:
                    pass

                try:
                    TimetableSlot = apps.get_model('timetable', 'TimetableSlot')
                    if TimetableSlot and item_ids:
                        TimetableSlot.objects.filter(course_basket_item_id__in=item_ids).delete()
                except LookupError:
                    pass

                for app in ['faculty', 'teachers', 'academics']:
                    try:
                        TA = apps.get_model(app, 'TeacherAssignment')
                        if TA and item_ids:
                            TA.objects.filter(course_basket_item_id__in=item_ids).delete()
                    except LookupError:
                        pass

                items_qs.delete()
                sem_label = getattr(basket, 'semester_number', getattr(basket, 'semester', 'Unknown'))
                basket_id = basket.id
                CourseBasket.objects.filter(id__in=basket_ids).delete()
                self._cleanup_orphaned_subjects(subject_ids)

            return Response(
                {"detail": f"Semester {sem_label} basket (ID: {basket_id}) deleted successfully."},
                status=status.HTTP_200_OK
            )

        except ProtectedError as pe:
            protected_names = [str(x) for x in pe.protected_objects][:3]
            return Response(
                {
                    "detail": f"Cannot delete basket due to protected database dependencies: {', '.join(protected_names)}"
                },
                status=status.HTTP_400_BAD_REQUEST
            )
        except Exception as e:
            logger.error("Failed to delete course basket: %s", e, exc_info=True)
            return Response({"detail": "Failed to delete course basket due to an internal error."}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=False, methods=['get'], url_path='college-catalogue')
    def college_catalogue(self, request):
        try:
            user = getattr(request, 'user', None)
            is_privileged, _, target_depts, deny_reason = resolve_college_basket_scope(user, request=request)
            if not is_privileged and not target_depts:
                return Response(
                    {"detail": deny_reason or "No department has been assigned to your account yet."},
                    status=status.HTTP_403_FORBIDDEN,
                )
            if target_depts and (is_privileged or getattr(user, 'role', '') == 'HOD'):
                sync_departments_with_admin_semesters(departments=target_depts, ensure_baskets=True)

            from common.utils import is_semester_enabled_by_admin

            qs = CourseBasket.objects.filter(
                is_active=True,
                academic_class__is_active=True,
                academic_class__academic_year__is_archived=False,
            ).select_related(
                'academic_class__academic_year',
                'academic_class__course__department'
            ).order_by('semester_number', 'id')

            if target_depts:
                qs = qs.filter(academic_class__course__department__in=target_depts)

            course_id_param = request.query_params.get('course_id')
            if course_id_param and str(course_id_param).isdigit():
                qs = qs.filter(academic_class__course_id=int(course_id_param))
            elif getattr(user, 'role', '') == 'HOD':
                _, _, header_course = resolve_hod_stream_context(user, request=request)
                if header_course:
                    qs = qs.filter(academic_class__course_id=header_course.id)

            data = []
            for b in qs:
                sem_num = getattr(b, 'semester_number', 1) or 1
                if b.academic_class and not is_semester_enabled_by_admin(b.academic_class, sem_num, role_key='HOD'):
                    continue

                if hasattr(b, 'items'):
                    items_qs = b.items.filter(subject__is_active=True)
                elif hasattr(b, 'coursebasketitem_set'):
                    items_qs = b.coursebasketitem_set.filter(subject__is_active=True)
                else:
                    items_qs = CourseBasketItem.objects.filter(
                        course_basket=b,
                        subject__is_active=True,
                    )
                items_qs = (
                    items_qs.exclude(is_active=False, student_enrollments__status='REGISTERED')
                    .select_related('subject')
                    .distinct()
                    .order_by('id')
                )

                items_data = []
                for item in items_qs:
                    sub = getattr(item, 'subject', None)
                    if sub:
                        items_data.append({
                            "item_id": item.id,
                            "subject_id": sub.id,
                            "code": getattr(sub, 'code', 'N/A') or 'N/A',
                            "name": getattr(sub, 'name', 'Untitled') or 'Untitled',
                            "credits": getattr(sub, 'credits', 4) or 4,
                            "paper_type": getattr(item, 'paper_type', 'CORE') or 'CORE',
                            "is_common": bool(getattr(item, 'is_common_subject', False)),
                            "is_common_subject": bool(getattr(item, 'is_common_subject', False)),
                            "is_sharing": bool(getattr(item, 'is_common_subject', False)),
                            "is_active": bool(item.is_active),
                            "is_selected_in_dept_basket": bool(item.is_active),
                        })

                # Only expose semester pool cards after HOD has configured and saved subjects
                if not items_data:
                    continue

                acad_year = "College Level"
                dept_name = "College Common"
                dept_code = "ALL"
                course_id_val = None
                course_code_val = None
                course_name_val = None

                if b.academic_class:
                    ac = b.academic_class
                    if getattr(ac, 'academic_year', None):
                        acad_year = getattr(ac.academic_year, 'name', 'College Level') or "College Level"
                    if getattr(ac, 'course', None):
                        course_id_val = ac.course_id
                        course_code_val = ac.course.code
                        course_name_val = ac.course.name
                    if getattr(ac, 'course', None) and getattr(ac.course, 'department', None):
                        dept_name = getattr(ac.course.department, 'name', 'College Common') or "College Common"
                        dept_code = getattr(ac.course.department, 'code', 'ALL') or "ALL"

                basket_name = getattr(b, 'name', '') or f"Semester {sem_num} Basket"

                scheme = "2024 scheme"
                if ' - ' in basket_name:
                    scheme = basket_name.split(' - ')[-1].strip()
                elif hasattr(b, 'curriculum_scheme') and b.curriculum_scheme:
                    scheme = b.curriculum_scheme

                data.append({
                    "id": b.id,
                    "name": basket_name,
                    "semester_number": sem_num,
                    "year_number": b.academic_class.year_number if b.academic_class else None,
                    "curriculum_scheme": scheme,
                    "academic_year": acad_year,
                    "department": dept_name,
                    "department_code": dept_code,
                    "course_id": course_id_val,
                    "course_code": course_code_val,
                    "course_name": course_name_val,
                    "subjects_count": len(items_data),
                    "subjects": items_data
                })

            return Response(data, status=status.HTTP_200_OK)
        except Exception as e:
            logger.error("Failed to load college catalogue: %s", e, exc_info=True)
            return Response({"detail": "Failed to load college catalogue due to an internal error."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
        
    @action(detail=True, methods=['post'], url_path='save-cohort-package')
    def save_cohort_package(self, request, pk=None):
        basket = self.get_object()
        if getattr(request.user, 'role', '') == 'HOD':
            _, _, scoped_course = resolve_hod_stream_context(request.user, request=request)
            if scoped_course and basket.academic_class_id and basket.academic_class.course_id != scoped_course.id:
                raise PermissionDenied(
                    f"Basket belongs to '{basket.academic_class.course.name}', which does not match active stream '{scoped_course.name}'."
                )
        allocations = request.data.get('allocations', [])

        if not isinstance(allocations, list) or len(allocations) == 0:
            return Response(
                {"detail": "Please select at least one subject for this semester basket."},
                status=status.HTTP_400_BAD_REQUEST
            )

        sem_number = getattr(basket, 'semester_number', 1) or 1
        required_count = getattr(basket, 'required_courses_count', None)
        dept_obj = (
            basket.academic_class.course.department
            if (basket.academic_class and basket.academic_class.course)
            else None
        )
        is_lang_dept = bool(
            dept_obj
            and (
                getattr(dept_obj, 'is_language_department', False)
                or classify_language_department(dept_obj).get('is_language_department')
            )
        )

        if sem_number <= 3 or is_lang_dept:
            if required_count != len(allocations):
                basket.required_courses_count = len(allocations)
                basket.save(update_fields=['required_courses_count'])
        else:
            expected_count = required_count or 6
            if len(allocations) != expected_count:
                return Response(
                    {"detail": f"You can only select exactly {expected_count} subjects for this semester basket."},
                    status=status.HTTP_400_BAD_REQUEST
                )

        with transaction.atomic():
            CourseBasketItem.objects.filter(course_basket=basket).update(is_active=False)
            for entry in allocations:
                item_id = int(entry.get('basket_item_id') or entry.get('id'))
                raw_type = entry.get('paper_type') or 'CORE'
                clean_type = normalize_paper_type(raw_type)
                CourseBasketItem.objects.filter(id=item_id, course_basket=basket).update(
                    paper_type=clean_type,
                    is_active=True
                )

            if basket.academic_class:
                ac = basket.academic_class
                calc_year = max(1, min(4, (sem_number - 1) // 2 + 1))

                existing_target = None
                if ac.course_id and ac.academic_year_id:
                    existing_target = AcademicClass.objects.filter(
                        course_id=ac.course_id,
                        academic_year_id=ac.academic_year_id,
                        year_number=calc_year
                    ).exclude(pk=ac.pk).first()

                if existing_target:
                    existing_target.active_semester = sem_number
                    existing_target.save(update_fields=['active_semester'])
                    basket.academic_class = existing_target
                    basket.save(update_fields=['academic_class'])
                else:
                    ac.active_semester = sem_number
                    ac.year_number = calc_year
                    ac.save(update_fields=['active_semester', 'year_number'])

        serializer = self.get_serializer(basket)
        return Response({
            "detail": "Cohort package saved successfully.",
            "basket": serializer.data
        }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='common-subjects')
    def common_subjects(self, request, pk=None):
        """
        POST /api/v1/academics/course-baskets/<id>/common-subjects/
        Persists whether this basket marks subjects as common/shared across departments
        and updates `CourseBasketItem.is_common_subject` flags atomically.
        """
        basket = self.get_object()
        if getattr(request.user, 'role', '') == 'HOD':
            _, _, scoped_course = resolve_hod_stream_context(request.user, request=request)
            if scoped_course and basket.academic_class_id and basket.academic_class.course_id != scoped_course.id:
                raise PermissionDenied(
                    f"Basket belongs to '{basket.academic_class.course.name}', which does not match active stream '{scoped_course.name}'."
                )
        has_common = bool(request.data.get('has_common_subjects', False))
        raw_ids = request.data.get('common_subject_ids') or []
        clean_ids = []
        if has_common and isinstance(raw_ids, list):
            for val in raw_ids:
                if val is not None and str(val).isdigit():
                    clean_ids.append(int(val))

        with transaction.atomic():
            basket.has_common_subjects = bool(has_common and len(clean_ids) > 0)
            basket.save(update_fields=['has_common_subjects', 'updated_at'])
            CourseBasketItem.objects.filter(course_basket=basket).update(is_common_subject=False)
            if basket.has_common_subjects and clean_ids:
                # Match CourseBasketItem IDs first so an item ID never collides with an unrelated Subject ID
                item_matched_qs = CourseBasketItem.objects.filter(
                    course_basket=basket,
                    id__in=clean_ids,
                )
                if item_matched_qs.exists():
                    item_matched_qs.update(is_common_subject=True)
                else:
                    CourseBasketItem.objects.filter(
                        course_basket=basket,
                        subject_id__in=clean_ids,
                    ).update(is_common_subject=True)

            # Clear standalone is_sharing flag for items no longer marked common unless target_department is mapped
            TeacherAssignment = self._get_teacher_assignment_model()
            if TeacherAssignment:
                non_common_item_ids = list(
                    CourseBasketItem.objects.filter(
                        course_basket=basket,
                        is_common_subject=False,
                    ).values_list('id', flat=True)
                )
                if non_common_item_ids:
                    TeacherAssignment.objects.filter(
                        course_basket_item_id__in=non_common_item_ids,
                        target_department__isnull=True,
                        is_sharing=True,
                    ).update(is_sharing=False)

        marked_ids = list(
            CourseBasketItem.objects.filter(
                course_basket=basket,
                is_common_subject=True,
            ).values_list('id', flat=True)
        )
        serializer = self.get_serializer(basket)
        return Response({
            "id": basket.id,
            "has_common_subjects": bool(basket.has_common_subjects),
            "common_subject_ids": [str(i) for i in marked_ids],
            "basket": serializer.data,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='hod-enabled-governance')
    def hod_enabled_governance(self, request):
        """
        GET /api/v1/academics/course-baskets/hod-enabled-governance/
        Strict Single Source of Truth: Returns ONLY the Admission Batches & Semesters
        that System Admin currently has toggled ON and opened for the HOD role.
        Automatically syncs Language Departments (English, Malayalam, Hindi, Arabic)
        with active institutional Admin governance.
        """
        user = request.user
        user_role = getattr(user, 'role', '')
        if user_role in ['STUDENT', 'PARENT']:
            raise PermissionDenied("Students and parents cannot access HOD governance settings.")

        is_privileged, _, target_depts, deny_reason = resolve_college_basket_scope(user, request=request)
        if not is_privileged and not target_depts:
            return Response({
                "batches": [],
                "department_assigned": False,
                "detail": deny_reason or "No department has been assigned to your account yet.",
            }, status=status.HTTP_200_OK)

        if target_depts and (is_privileged or user_role == 'HOD'):
            sync_departments_with_admin_semesters(departments=target_depts, ensure_baskets=True)

        years_qs = AcademicYear.objects.filter(is_archived=False).order_by('-start_date', '-id')
        enabled_batches = []

        for ay in years_qs:
            classes = AcademicClass.objects.filter(academic_year=ay, is_active=True)
            if not is_privileged or target_depts:
                if target_depts:
                    classes = classes.filter(course__department__in=target_depts)
                else:
                    classes = classes.none()

            active_sems = set()
            sem_roles_map = {}

            for cls in classes:
                # Only trust active_semesters list explicitly enabled by Admin
                if isinstance(cls.active_semesters, list):
                    for s in cls.active_semesters:
                        if str(s).isdigit():
                            active_sems.add(int(s))

                if cls.portal_sync_config and isinstance(cls.portal_sync_config.get('semester_roles'), dict):
                    for k, v in cls.portal_sync_config['semester_roles'].items():
                        role_set = sem_roles_map.setdefault(str(k), set())
                        if isinstance(v, list):
                            role_set.update(v)

            hod_allowed_sems = []
            for s in sorted(active_sems):
                allowed_roles = sem_roles_map.get(str(s))
                if allowed_roles is None or 'HOD' in allowed_roles:
                    hod_allowed_sems.append(s)

            from accounts.principal_portal_helpers import resolve_department_academic_level
            lvl_param = (
                request.query_params.get('academic_level')
                or request.query_params.get('level')
                or ''
            ).strip().upper()
            is_pg_scope = lvl_param == 'PG' or (
                bool(target_depts) and all(resolve_department_academic_level(d) == 'PG' for d in target_depts)
            )
            if is_pg_scope:
                hod_allowed_sems = [s for s in hod_allowed_sems if 1 <= int(s) <= 4]

            if hod_allowed_sems:
                enabled_batches.append({
                    "id": ay.id,
                    "name": ay.name,
                    "academic_level": "PG" if is_pg_scope else "UG",
                    "start_date": ay.start_date.isoformat() if ay.start_date else "",
                    "end_date": ay.end_date.isoformat() if ay.end_date else "",
                    "enabled_semesters": hod_allowed_sems,
                })

        return Response({
            "batches": enabled_batches,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='saved-structure')
    def saved_structure(self, request):
        user = request.user
        is_privileged, dept, target_depts, deny_reason = resolve_college_basket_scope(user, request=request)
        if not is_privileged and not target_depts:
            return Response({
                "detail": deny_reason or "No department has been assigned to your account yet.",
                "department_assigned": False,
                "department": None,
                "courses": [],
                "admission_batches": [],
                "years_of_study": [],
                "semesters": [],
                "curriculum_schemes": [],
            }, status=status.HTTP_403_FORBIDDEN)

        if target_depts and (is_privileged or getattr(user, 'role', '') == 'HOD'):
            sync_departments_with_admin_semesters(departments=target_depts, ensure_baskets=True)

        qs = CourseBasket.objects.filter(
            is_active=True,
            academic_class__academic_year__is_archived=False,
        ).select_related('academic_class__academic_year', 'academic_class__course')
        if target_depts:
            qs = qs.filter(academic_class__course__department__in=target_depts)

        _, _, scoped_course = resolve_hod_stream_context(user, request=request)
        if scoped_course:
            qs = qs.filter(academic_class__course=scoped_course)

        batch_set = {b.academic_class.academic_year.name for b in qs if b.academic_class and b.academic_class.academic_year}
        year_set = {b.academic_class.year_number for b in qs if b.academic_class}
        sem_set = {b.semester_number for b in qs}

        if target_depts:
            enabled_classes = AcademicClass.objects.filter(
                course__department__in=target_depts,
                is_active=True,
                academic_year__is_archived=False,
            ).select_related('academic_year', 'course')
            if scoped_course:
                enabled_classes = enabled_classes.filter(course=scoped_course)
            for ac in enabled_classes:
                sems_for_ac = get_admin_enabled_semesters_for_class(ac, role_key='HOD')
                if sems_for_ac:
                    if ac.academic_year:
                        batch_set.add(ac.academic_year.name)
                    if ac.year_number:
                        year_set.add(ac.year_number)
                    sem_set.update(sems_for_ac)

        batches = sorted(list(batch_set))
        years = sorted(list(year_set))
        semesters = sorted(list(sem_set))
        schemes = set()
        for b in qs:
            if hasattr(b, 'curriculum_scheme') and b.curriculum_scheme:
                schemes.add(b.curriculum_scheme)
            elif ' - ' in b.name:
                schemes.add(b.name.split(' - ')[-1].strip())

        courses_qs = Course.objects.filter(department__in=target_depts, is_active=True).order_by('id') if target_depts else Course.objects.none()
        courses_list = list(courses_qs.values('id', 'code', 'name', 'department_id'))
        lang_meta = classify_language_department(dept, courses=list(courses_qs)) if dept else {
            'is_language_department': False,
            'is_english_department': False,
            'is_second_language_department': False,
            'class_teacher_disabled': False,
        }
        dept_data = {
            "id": dept.id,
            "name": dept.name,
            "code": dept.code,
            "academic_level": getattr(dept, 'academic_level', 'UG') or 'UG',
            **lang_meta,
            "courses": courses_list,
        } if dept else {
            "id": None,
            "name": "Department",
            "code": "DEPT",
            **lang_meta,
            "courses": [],
        }
        return Response({
            "department": dept_data,
            "courses": courses_list,
            "admission_batches": batches,
            "years_of_study": years,
            "semesters": semesters,
            "curriculum_schemes": sorted(list(schemes))
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='by-context')
    def by_context(self, request):
        import datetime as dt_mod

        try:
            user = request.user
            is_privileged, dept, target_depts, deny_reason = resolve_college_basket_scope(user, request=request)
            if not is_privileged and not target_depts:
                return Response(
                    {
                        "detail": deny_reason or "No department has been assigned to your account yet.",
                        "items": [],
                        "subjects": [],
                        "allocated_subjects": [],
                        "has_existing_allocation": False,
                    },
                    status=status.HTTP_403_FORBIDDEN,
                )

            if target_depts and (is_privileged or getattr(user, 'role', '') == 'HOD'):
                sync_departments_with_admin_semesters(departments=target_depts, ensure_baskets=True)

            class_id = request.query_params.get('academic_class') or request.query_params.get('academic_class_id')
            course_id_param = request.query_params.get('course_id')
            if not course_id_param and getattr(user, 'role', '') == 'HOD':
                _, _, header_course = resolve_hod_stream_context(user, request=request)
                if header_course:
                    course_id_param = str(header_course.id)
            if not class_id and hasattr(user, 'teacher_profile') and user.teacher_profile:
                assigned_class = AcademicClass.objects.filter(class_teacher=user.teacher_profile, is_active=True).first()
                if assigned_class:
                    class_id = assigned_class.id

            batch_name = request.query_params.get('admission_batch') or request.query_params.get('academic_year')
            semester_param = request.query_params.get('semester')
            scheme_param = request.query_params.get('scheme') or request.query_params.get('curriculum_scheme')

            sem_val = None
            if semester_param:
                try:
                    sem_val = parse_semester_number(semester_param)
                except Exception:
                    return Response(
                        {"items": [], "subjects": [], "allocated_subjects": [], "has_existing_allocation": False},
                        status=status.HTTP_200_OK
                    )

            yr_for_sem = max(1, min(4, (sem_val - 1) // 2 + 1)) if sem_val else None

            # Resolve target AcademicClass for this department scope + stream + batch + semester year
            active_course_hint = None
            if course_id_param and str(course_id_param).isdigit():
                active_course_hint = Course.objects.filter(id=int(course_id_param)).first()

            target_class = None
            if class_id:
                target_class = AcademicClass.objects.filter(id=class_id).select_related('course__department', 'academic_year').first()
                if target_class and not is_privileged:
                    allowed_dept_ids = {d.id for d in target_depts}
                    if not allowed_dept_ids or getattr(target_class.course, 'department_id', None) not in allowed_dept_ids:
                        raise PermissionDenied("You cannot access academic classes outside your department.")
                if target_class and active_course_hint and target_class.course_id != active_course_hint.id:
                    rebound_class = AcademicClass.objects.filter(
                        course=active_course_hint,
                        academic_year=target_class.academic_year,
                        year_number=target_class.year_number,
                        is_active=True,
                    ).select_related('course__department', 'academic_year').first()
                    target_class = rebound_class
            elif target_depts and batch_name:
                clean_b = str(batch_name).strip().replace('–', '-').replace('—', '-')
                parts = clean_b.split('-')
                variants = {str(batch_name).strip(), clean_b}
                if len(parts) == 2:
                    y1, y2 = parts[0].strip(), parts[1].strip()
                    if len(y2) == 4 and y2.startswith(y1[:2]):
                        variants.add(f"{y1}-{y2[2:]}")
                        variants.add(f"{y1}–{y2[2:]}")
                    elif len(y2) == 2 and len(y1) == 4:
                        variants.add(f"{y1}-{y1[:2]}{y2}")
                        variants.add(f"{y1}–{y1[:2]}{y2}")

                q_batch = Q()
                for v in variants:
                    q_batch |= Q(academic_year__name__iexact=v)

                class_qs = AcademicClass.objects.filter(course__department__in=target_depts, is_active=True).filter(q_batch)
                if course_id_param and str(course_id_param).isdigit():
                    class_qs = class_qs.filter(course_id=int(course_id_param))
                if yr_for_sem:
                    yr_classes = list(class_qs.filter(year_number=yr_for_sem).order_by('course__id', 'id'))
                    if yr_classes and sem_val:
                        basket_class_ids = set(
                            CourseBasket.objects.filter(
                                academic_class__in=yr_classes,
                                semester_number=sem_val,
                                is_active=True,
                                items__is_active=True,
                            ).values_list('academic_class_id', flat=True)
                        )
                        if not basket_class_ids:
                            basket_class_ids = set(
                                CourseBasket.objects.filter(
                                    academic_class__in=yr_classes,
                                    semester_number=sem_val,
                                    is_active=True,
                                    items__isnull=False,
                                ).values_list('academic_class_id', flat=True)
                            )
                        target_class = next((c for c in yr_classes if c.id in basket_class_ids), yr_classes[0])
                    else:
                        target_class = yr_classes[0] if yr_classes else class_qs.order_by('course__id', 'id').first()
                else:
                    target_class = class_qs.order_by('course__id', 'id').first()

            # Ensure target_class matches yr_for_sem if semester is specified
            if target_class and yr_for_sem and target_class.year_number != yr_for_sem:
                matching_yr_class = AcademicClass.objects.filter(
                    course_id=target_class.course_id,
                    academic_year_id=target_class.academic_year_id,
                    year_number=yr_for_sem,
                    is_active=True
                ).select_related('course__department', 'academic_year').first()
                if matching_yr_class:
                    target_class = matching_yr_class
                elif target_class.course_id and target_class.academic_year_id:
                    target_class = AcademicClass.objects.create(
                        course_id=target_class.course_id,
                        academic_year_id=target_class.academic_year_id,
                        year_number=yr_for_sem,
                        is_active=True
                    )

            # 1. Search cohort-specific basket first (strictly stream/course-isolated)
            active_course_obj = target_class.course if (target_class and getattr(target_class, 'course', None)) else None
            if not active_course_obj and course_id_param and str(course_id_param).isdigit():
                active_course_obj = Course.objects.filter(id=int(course_id_param)).first()

            qs = CourseBasket.objects.filter(is_active=True).select_related(
                'academic_class__course__department',
                'academic_class__academic_year'
            )
            if target_depts:
                qs = qs.filter(academic_class__course__department__in=target_depts)
            elif not is_privileged:
                qs = CourseBasket.objects.none()
            if active_course_obj:
                if not is_privileged:
                    allowed_dept_ids = {d.id for d in target_depts}
                    if active_course_obj.department_id not in allowed_dept_ids:
                        raise PermissionDenied("You cannot access courses outside your assigned department.")
                qs = qs.filter(academic_class__course=active_course_obj)

            if sem_val:
                qs = qs.filter(semester_number=sem_val)

            cohort_qs = qs
            if target_class:
                cohort_qs = qs.filter(
                    academic_class__course=target_class.course,
                    academic_class__academic_year=target_class.academic_year,
                    academic_class__year_number=target_class.year_number
                )
            elif batch_name:
                clean_b = str(batch_name).strip().replace('–', '-').replace('—', '-')
                cohort_qs = qs.filter(
                    Q(academic_class__academic_year__name__iexact=batch_name.strip()) |
                    Q(academic_class__academic_year__name__iexact=clean_b)
                )

            basket = None
            if scheme_param:
                scheme_clean = str(scheme_param).strip()
                basket = cohort_qs.filter(name__icontains=scheme_clean).first()
            if not basket:
                basket = cohort_qs.first()

            # 2. Collect Master Syllabus Pool from College Basket (never cross-leaking across English streams or PG MBA batches)
            from academics.models import is_mba_pg_department
            master_pool_items_qs = CourseBasketItem.objects.filter(
                course_basket__is_active=True
            ).select_related('subject', 'course_basket__academic_class__course__department')

            if sem_val:
                master_pool_items_qs = master_pool_items_qs.filter(course_basket__semester_number=sem_val)

            if any(is_mba_pg_department(d) for d in (target_depts or [])):
                if target_class and target_class.academic_year_id:
                    master_pool_items_qs = master_pool_items_qs.filter(
                        course_basket__academic_class__academic_year_id=target_class.academic_year_id
                    )
                elif batch_name:
                    clean_b = str(batch_name).strip().replace('–', '-').replace('—', '-')
                    master_pool_items_qs = master_pool_items_qs.filter(
                        Q(course_basket__academic_class__academic_year__name__iexact=batch_name.strip())
                        | Q(course_basket__academic_class__academic_year__name__iexact=clean_b)
                    )

            if active_course_obj:
                master_pool_items_qs = master_pool_items_qs.filter(
                    Q(course_basket__academic_class__course=active_course_obj) |
                    Q(subject__course=active_course_obj)
                )
            elif target_depts:
                master_pool_items_qs = master_pool_items_qs.filter(
                    Q(course_basket__academic_class__course__department__in=target_depts) |
                    Q(subject__course__department__in=target_depts)
                )
            elif not is_privileged:
                master_pool_items_qs = CourseBasketItem.objects.none()

            # Also include active Subject records strictly belonging to this stream/course & semester
            dept_subjects_qs = Subject.objects.filter(is_active=True)
            if active_course_obj:
                dept_subjects_qs = dept_subjects_qs.filter(course=active_course_obj)
            elif target_depts:
                dept_subjects_qs = dept_subjects_qs.filter(course__department__in=target_depts)
            elif not is_privileged:
                dept_subjects_qs = Subject.objects.none()
            if sem_val:
                dept_subjects_qs = dept_subjects_qs.filter(semester_number=sem_val)

            # 3. Auto-materialize cohort basket when College Basket has subjects for this semester
            if not basket and target_class and sem_val and (master_pool_items_qs.exists() or dept_subjects_qs.exists()):
                ay = target_class.academic_year
                now_aware = timezone.now()
                if ay and ay.start_date:
                    reg_start = timezone.make_aware(dt_mod.datetime.combine(ay.start_date, dt_mod.time.min))
                else:
                    reg_start = now_aware

                if ay and ay.end_date:
                    reg_end = timezone.make_aware(dt_mod.datetime.combine(ay.end_date, dt_mod.time.max))
                else:
                    reg_end = reg_start + dt_mod.timedelta(days=180)

                if reg_end <= reg_start:
                    reg_end = reg_start + dt_mod.timedelta(days=180)

                basket_label = f"Semester {sem_val} Basket"
                if scheme_param:
                    basket_label = f"Semester {sem_val} Basket - {str(scheme_param).strip()}"

                basket, _ = CourseBasket.objects.get_or_create(
                    academic_class=target_class,
                    semester_number=sem_val,
                    name=basket_label,
                    defaults={
                        'registration_start': reg_start,
                        'registration_end': reg_end,
                        'required_courses_count': 6 if sem_val >= 4 else 4,
                        'is_active': True,
                    }
                )

            # Fallback to college-level basket only for privileged College-wide Admin/Principal views
            if is_privileged and not target_depts and not basket and not active_course_obj and not target_class:
                basket = qs.filter(academic_class__isnull=True).first() or qs.first()

            if not basket:
                return Response(
                    {
                        "detail": "No subjects entered in College Basket for this semester yet.",
                        "items": [],
                        "subjects": [],
                        "allocated_subjects": [],
                        "has_existing_allocation": False
                    },
                    status=status.HTTP_200_OK
                )

            # 4. Sync any newly added College Basket subjects into this cohort basket as unselected (`is_active=False`)
            existing_subject_ids = set(
                CourseBasketItem.objects.filter(course_basket=basket).values_list('subject_id', flat=True)
            )

            seen_new_subjects = {}
            for m_item in master_pool_items_qs:
                if m_item.subject_id and m_item.subject_id not in existing_subject_ids and m_item.subject_id not in seen_new_subjects:
                    seen_new_subjects[m_item.subject_id] = normalize_paper_type(m_item.paper_type or 'CORE')

            for sub in dept_subjects_qs:
                if sub.id not in existing_subject_ids and sub.id not in seen_new_subjects:
                    seen_new_subjects[sub.id] = normalize_paper_type(sub.subject_type or 'CORE')

            if seen_new_subjects:
                with transaction.atomic():
                    for sub_id, p_type in seen_new_subjects.items():
                        CourseBasketItem.objects.get_or_create(
                            course_basket=basket,
                            subject_id=sub_id,
                            defaults={
                                'paper_type': p_type,
                                'is_active': False,
                            }
                        )

            serializer = self.get_serializer(basket)
            data = serializer.data
            TeacherAssignment = self._get_teacher_assignment_model()
            assignments_by_item = {}
            if TeacherAssignment and basket.academic_class_id:
                existing_ta = TeacherAssignment.objects.filter(
                    academic_class_id=basket.academic_class_id,
                    course_basket_item__course_basket=basket,
                ).filter(
                    Q(is_active=True) | Q(approval_status__in=['PENDING', 'DRAFT'])
                ).select_related(
                    'teacher__department',
                    'teacher__user',
                    'academic_class__course__department',
                    'target_department',
                    'target_course',
                ).order_by('-is_primary', 'id')
                for ea in existing_ta:
                    assignments_by_item.setdefault(ea.course_basket_item_id, []).append(ea)

            items_qs = CourseBasketItem.objects.filter(
                course_basket=basket
            ).select_related('subject', 'course_basket__academic_class__academic_year').order_by('-is_active', 'paper_type', 'subject__code')

            all_items = []
            allocated_items = []
            unallocated_items = []
            hod_allowed_dept_ids = {d.id for d in target_depts} if target_depts else set()
            for it in items_qs:
                item_tas = assignments_by_item.get(it.id, [])
                primary_ta = next((x for x in item_tas if getattr(x, 'is_primary', True)), item_tas[0] if item_tas else None)
                assigned_teachers = []
                for x in item_tas:
                    t_dept_id = getattr(x.teacher, 'department_id', None) if x.teacher else None
                    c_dept_id = (
                        getattr(basket.academic_class.course, 'department_id', None)
                        if (basket.academic_class and hasattr(basket.academic_class, 'course') and basket.academic_class.course)
                        else None
                    )
                    tgt_dept = getattr(x, 'target_department', None)
                    tgt_dept_id = getattr(x, 'target_department_id', None)
                    tgt_course = getattr(x, 'target_course', None)
                    tgt_course_id = getattr(x, 'target_course_id', None)
                    x_cross = bool(
                        (tgt_dept_id and (
                            (hod_allowed_dept_ids and tgt_dept_id not in hod_allowed_dept_ids)
                            or (not hod_allowed_dept_ids and c_dept_id and tgt_dept_id != c_dept_id)
                        ))
                        or (
                            not tgt_dept_id and t_dept_id and c_dept_id and t_dept_id != c_dept_id
                            and (not hod_allowed_dept_ids or t_dept_id not in hod_allowed_dept_ids)
                        )
                    )
                    assigned_teachers.append({
                        "assignment_id": x.id,
                        "teacher_id": x.teacher_id,
                        "teacher_name": get_teacher_display_name(x.teacher),
                        "is_primary": bool(getattr(x, 'is_primary', True)),
                        "is_sharing": bool(getattr(x, 'is_sharing', False)),
                        "target_department_id": tgt_dept_id,
                        "target_department_name": tgt_dept.name if tgt_dept else None,
                        "target_department_code": tgt_dept.code if tgt_dept else None,
                        "target_course_id": tgt_course_id,
                        "target_course_code": tgt_course.code if tgt_course else None,
                        "target_course_name": tgt_course.name if tgt_course else None,
                        "approval_status": getattr(x, 'approval_status', 'APPROVED'),
                        "is_cross_department": x_cross,
                        "teacher_department": (
                            x.teacher.department.name if (x.teacher and x.teacher.department) else None
                        ),
                    })

                is_cross = any(t["is_cross_department"] for t in assigned_teachers)
                is_sharing_item = bool(
                    any(t.get("is_sharing") or t.get("target_department_id") for t in assigned_teachers)
                )
                is_common_flag = bool(getattr(it, 'is_common_subject', False))
                all_statuses = [t["approval_status"] for t in assigned_teachers]
                if "PENDING" in all_statuses:
                    resolved_status = "PENDING"
                elif "APPROVED" in all_statuses:
                    resolved_status = "APPROVED"
                elif all_statuses:
                    resolved_status = all_statuses[0]
                else:
                    resolved_status = None

                item_data = {
                    "id": it.id,
                    "basket_item_id": it.id,
                    "subject_id": it.subject.id if it.subject else None,
                    "code": it.subject.code if it.subject else getattr(it, 'code', ''),
                    "name": it.subject.name if it.subject else getattr(it, 'name', ''),
                    "subject_type": it.paper_type or getattr(it.subject, 'subject_type', 'Core'),
                    "paper_type": it.paper_type or "Core",
                    "credits": it.subject.credits if it.subject else 4,
                    "hours_per_week": it.subject.credits if it.subject else 4,
                    "year_of_study": basket.academic_class.year_number if basket.academic_class else 1,
                    "semester_number": basket.semester_number,
                    "admission_batch": basket.academic_class.academic_year.name if (basket.academic_class and basket.academic_class.academic_year) else (batch_name or ""),
                    "is_active": bool(it.is_active),
                    "is_common": is_common_flag,
                    "is_common_subject": is_common_flag,
                    "is_allocated": len(item_tas) > 0,
                    "is_mix": len(item_tas) > 1,
                    "is_sharing": is_sharing_item or is_common_flag,
                    "is_shared": len(item_tas) > 1 or is_cross or is_sharing_item or is_common_flag,
                    "assignment_id": primary_ta.id if primary_ta else None,
                    "primary_teacher_id": primary_ta.teacher_id if primary_ta else None,
                    "primary_teacher_name": get_teacher_display_name(primary_ta.teacher) if primary_ta else None,
                    "assigned_teacher_id": primary_ta.teacher_id if primary_ta else None,
                    "assigned_teacher_name": get_teacher_display_name(primary_ta.teacher) if primary_ta else None,
                    "assigned_teachers": assigned_teachers,
                    "department_mappings": [
                        {
                            "teacher_id": t["teacher_id"],
                            "target_department_id": t["target_department_id"],
                            "target_course_id": t.get("target_course_id"),
                        }
                        for t in assigned_teachers
                    ],
                    "approval_status": resolved_status,
                    "is_cross_department": is_cross,
                    "teacher_department": (
                        primary_ta.teacher.department.name
                        if (primary_ta and primary_ta.teacher and primary_ta.teacher.department)
                        else None
                    ),
                }
                all_items.append(item_data)
                if it.is_active:
                    allocated_items.append(item_data)
                else:
                    unallocated_items.append(item_data)

            sem_num = basket.semester_number or 1
            db_required = getattr(basket, 'required_courses_count', None)
            if sem_num <= 3:
                effective_required = len(allocated_items) if len(allocated_items) > 0 else (db_required or 4)
            else:
                effective_required = db_required or 6

            data['subjects'] = all_items
            data['items'] = all_items
            data['allocated_subjects'] = allocated_items
            data['mapped_assignments'] = [it for it in allocated_items if it.get('assignment_id') and it.get('assigned_teacher_id')]
            data['unallocated_subjects'] = unallocated_items
            data['academic_class_id'] = basket.academic_class_id
            data['semester_number'] = basket.semester_number
            data['year_of_study'] = basket.academic_class.year_number if basket.academic_class else 1
            data['admission_batch'] = basket.academic_class.academic_year.name if (basket.academic_class and basket.academic_class.academic_year) else (batch_name or "")
            data['curriculum_scheme'] = serializer.data.get('curriculum_scheme', '2024 scheme')
            data['has_common_subjects'] = bool(getattr(basket, 'has_common_subjects', False))
            data['common_subject_ids'] = [str(it['basket_item_id']) for it in all_items if it.get('is_common_subject')]
            data['total_basket_subjects'] = len(all_items)
            data['allocated_count'] = len(allocated_items)
            data['unallocated_count'] = len(unallocated_items)
            data['has_existing_allocation'] = len(allocated_items) > 0
            data['required_courses_count'] = effective_required
            return Response(data, status=status.HTTP_200_OK)
        except PermissionDenied:
            raise
        except Exception as exc:
            logger.error("Error in by_context: %s", exc, exc_info=True)
            return Response(
                {"detail": str(exc), "items": [], "subjects": [], "allocated_subjects": [], "has_existing_allocation": False},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )
    @action(detail=False, methods=['post'], url_path='reset-allocation')
    def reset_allocation(self, request):
        user = request.user
        academic_class_id = request.data.get('academic_class_id')
        semester_number = request.data.get('semester_number')
        if not academic_class_id:
            return Response({"detail": "academic_class_id is required."}, status=status.HTTP_400_BAD_REQUEST)

        academic_class = AcademicClass.objects.filter(id=academic_class_id).select_related('course__department').first()
        if not academic_class:
            return Response({"detail": "Academic class not found."}, status=status.HTTP_404_NOT_FOUND)

        user_role = getattr(user, 'role', '')
        if user_role == getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD') or user_role == 'HOD':
            _, _, target_depts, deny_reason = resolve_college_basket_scope(user, request=request)
            allowed_ids = {d.id for d in target_depts}
            if not allowed_ids:
                raise PermissionDenied(deny_reason or "No department has been assigned to your HOD account yet.")
            if not academic_class.course or academic_class.course.department_id not in allowed_ids:
                raise PermissionDenied("You cannot reset faculty allocations for a class outside your department.")
        elif not (user.is_superuser or user_role in ['ADMIN']):
            raise PermissionDenied("Unauthorized to reset allocations.")

        TeacherAssignment = self._get_teacher_assignment_model()
        if not TeacherAssignment:
            return Response({"detail": "TeacherAssignment model not found."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
        qs = TeacherAssignment.objects.filter(
            academic_class_id=academic_class_id
        ).filter(
            Q(is_active=True) | Q(approval_status='PENDING')
        )
        if semester_number:
            qs = qs.filter(course_basket_item__course_basket__semester_number=semester_number)
        old_assignments = list(qs)
        count = len(old_assignments)
        with transaction.atomic():
            cleanup_superseded_assignments(old_assignments)
        return Response({
            "detail": f"Successfully reset {count} assignments for this cohort.",
            "reset_count": count
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='remove-assignment')
    def remove_assignment(self, request):
        user = request.user
        assignment_id = request.data.get('assignment_id')
        basket_item_id = request.data.get('course_basket_item_id')
        TeacherAssignment = self._get_teacher_assignment_model()
        if not TeacherAssignment:
            return Response({"detail": "TeacherAssignment model not found."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
        qs = TeacherAssignment.objects.filter(
            Q(is_active=True) | Q(approval_status__in=['PENDING', 'DRAFT'])
        ).select_related('academic_class__course__department')
        if assignment_id:
            qs = qs.filter(id=assignment_id)
        elif basket_item_id:
            qs = qs.filter(course_basket_item_id=basket_item_id)
        else:
            return Response({"detail": "assignment_id or course_basket_item_id is required."}, status=status.HTTP_400_BAD_REQUEST)
        targets = list(qs)
        if targets:
            user_role = getattr(user, 'role', '')
            for assignment in targets:
                if user_role == getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD') or user_role == 'HOD':
                    _, _, target_depts, deny_reason = resolve_college_basket_scope(user, request=request)
                    allowed_ids = {d.id for d in target_depts}
                    if not allowed_ids:
                        raise PermissionDenied(deny_reason or "No department has been assigned to your HOD account yet.")
                    if (
                        not assignment.academic_class or
                        not assignment.academic_class.course or
                        assignment.academic_class.course.department_id not in allowed_ids
                    ):
                        raise PermissionDenied("You cannot remove faculty allocations for a class outside your department.")
                elif not (user.is_superuser or user_role in ['ADMIN']):
                    raise PermissionDenied("Unauthorized to remove allocations.")

            with transaction.atomic():
                cleanup_superseded_assignments(targets)
            return Response({"detail": "Assignment successfully removed."}, status=status.HTTP_200_OK)
        return Response({"detail": "Assignment not found."}, status=status.HTTP_404_NOT_FOUND)

    @action(detail=False, methods=['post'], url_path='manual-create-subject')
    def manual_create_subject(self, request):
        serializer = ManualSubjectCreationSerializer(data=request.data, context={'request': request})
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)
        try:
            result = serializer.save()
            if isinstance(result, CourseBasket):
                return Response(
                    CourseBasketSerializer(result).data,
                    status=status.HTTP_201_CREATED
                )
            return Response(
                CourseBasketItemSerializer(result).data,
                status=status.HTTP_201_CREATED
            )
        except (drf_serializers.ValidationError, DRFValidationError) as e:
            return Response(e.detail, status=status.HTTP_400_BAD_REQUEST)
        except DjangoValidationError as e:
            error_dict = e.message_dict if hasattr(e, 'message_dict') else {"detail": e.messages}
            return Response(error_dict, status=status.HTTP_400_BAD_REQUEST)
        except Exception as e:
            logger.error("Failed to save course basket items: %s", e, exc_info=True)
            return Response({"detail": "Failed to save course basket items due to an internal error."}, status=status.HTTP_400_BAD_REQUEST)


class CourseBasketItemViewSet(viewsets.ModelViewSet):
    serializer_class = CourseBasketItemSerializer
    permission_classes = [IsAuthenticated, IsHODOrAdminUser]
    filter_backends = [DjangoFilterBackend, SearchFilter]
    filterset_fields = ['course_basket', 'paper_type', 'is_active']
    search_fields = ['subject__name', 'subject__code', 'subject__course__department__name']

    def _base_queryset(self):
        return CourseBasketItem.objects.select_related(
            'course_basket__academic_class__course__department',
            'course_basket__academic_class__academic_year',
            'subject__course__department'
        ).annotate(
            annotated_registered_count=Count(
                'student_enrollments',
                filter=Q(student_enrollments__status='REGISTERED')
            )
        )

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return CourseBasketItem.objects.none()

        qs = self._base_queryset().order_by('paper_type', 'subject__code')

        is_active_param = self.request.query_params.get('is_active')
        if is_active_param is None:
            qs = qs.filter(is_active=True)
        elif is_active_param.lower() in ['true', '1']:
            qs = qs.filter(is_active=True)
        elif is_active_param.lower() in ['false', '0']:
            qs = qs.filter(is_active=False)

        basket_param = self.request.query_params.get('course_basket')
        if basket_param:
            qs = qs.filter(course_basket_id=basket_param)

        user_role = getattr(user, 'role', '')
        if user.is_superuser or getattr(user, 'is_staff', False) or user_role in ['ADMIN', 'PRINCIPAL']:
            return qs

        if user_role == getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD') or user_role == 'HOD':
            _, target_depts = get_hod_department_scope(user)
            if not target_depts:
                return CourseBasketItem.objects.none()
            qs = qs.filter(
                Q(course_basket__academic_class__course__department__in=target_depts) |
                (
                    Q(course_basket__academic_class__isnull=True) &
                    Q(subject__course__department__in=target_depts)
                )
            )
            _, _, scoped_course = resolve_hod_stream_context(user, request=self.request)
            if scoped_course:
                qs = qs.filter(
                    Q(course_basket__academic_class__course=scoped_course) | Q(subject__course=scoped_course)
                )
            return qs.distinct()

        return CourseBasketItem.objects.none()

    def get_object(self):
        # Resolve from unfiltered queryset so cross-department HOD access raises 403 Forbidden instead of 404.
        lookup_url_kwarg = self.lookup_url_kwarg or self.lookup_field
        pk = self.kwargs.get(lookup_url_kwarg)
        instance = get_object_or_404(self._base_queryset(), **{self.lookup_field: pk})
        self.check_object_permissions(self.request, instance)
        self._validate_department_access(instance)
        return instance

    def _validate_department_access(self, basket_item):
        user = self.request.user
        if not user or not user.is_authenticated:
            raise PermissionDenied("Authentication credentials were not provided.")

        if user.is_superuser or getattr(user, 'is_staff', False):
            return

        user_role = getattr(user, 'role', '')
        if user_role in ['ADMIN', 'PRINCIPAL']:
            return

        is_hod = (
            user_role == getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD')
            or user_role == 'HOD'
        )
        if not is_hod:
            raise PermissionDenied("Only authorized HOD or Admin accounts can modify course basket items.")

        if basket_item:
            _, target_depts = get_hod_department_scope(user)
            allowed_ids = {d.id for d in target_depts}
            if not allowed_ids:
                raise PermissionDenied("No authorized department found for this HOD profile.")

            course_basket = getattr(basket_item, 'course_basket', None)
            academic_class = getattr(course_basket, 'academic_class', None) if course_basket else None

            class_dept_id = None
            if academic_class and getattr(academic_class, 'course', None):
                class_dept_id = getattr(academic_class.course, 'department_id', None)

            subject_dept_id = None
            subject = getattr(basket_item, 'subject', None)
            if subject and getattr(subject, 'course', None):
                subject_dept_id = getattr(subject.course, 'department_id', None)

            if class_dept_id is not None:
                if class_dept_id not in allowed_ids:
                    raise PermissionDenied("You cannot modify courses outside your assigned department.")
            elif subject_dept_id is not None:
                if subject_dept_id not in allowed_ids:
                    raise PermissionDenied("You cannot modify courses outside your assigned department.")
            else:
                raise PermissionDenied("This course basket item is not bound to your assigned department.")

    def perform_create(self, serializer):
        with transaction.atomic():
            item = serializer.save()
            self._validate_department_access(item)

    def perform_update(self, serializer):
        with transaction.atomic():
            item = serializer.save()
            self._validate_department_access(item)

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        self._validate_department_access(instance)

        basket = getattr(instance, 'course_basket', None)
        sem_num = getattr(basket, 'semester_number', None) if basket else None
        ac = getattr(basket, 'academic_class', None) if basket else None
        ay_id = getattr(ac, 'academic_year_id', None) if ac else None
        dept_id = (
            getattr(ac.course, 'department_id', None)
            if (ac and getattr(ac, 'course', None))
            else None
        ) or (
            getattr(instance.subject.course, 'department_id', None)
            if (getattr(instance, 'subject', None) and getattr(instance.subject, 'course', None))
            else None
        )

        with transaction.atomic():
            related_qs = CourseBasketItem.objects.filter(subject_id=instance.subject_id)
            if sem_num is not None:
                related_qs = related_qs.filter(course_basket__semester_number=sem_num)
            if ay_id is not None:
                related_qs = related_qs.filter(
                    Q(course_basket__academic_class__academic_year_id=ay_id) |
                    Q(course_basket__academic_class__isnull=True)
                )
            course_id_scope = getattr(ac, 'course_id', None) if ac else None
            if course_id_scope is not None:
                related_qs = related_qs.filter(course_basket__academic_class__course_id=course_id_scope)
            elif dept_id is not None:
                related_qs = related_qs.filter(
                    Q(course_basket__academic_class__course__department_id=dept_id) |
                    Q(course_basket__academic_class__isnull=True)
                )
            related_item_ids = list(set([instance.id]) | set(related_qs.values_list('id', flat=True)))

            ta_ids = []
            for app_label in ['faculty', 'teachers', 'academics']:
                try:
                    TA = apps.get_model(app_label, 'TeacherAssignment')
                    if TA:
                        ta_ids.extend(list(TA.objects.filter(course_basket_item_id__in=related_item_ids).values_list('id', flat=True)))
                except LookupError:
                    pass

            has_enrollments = False
            student_count = 0
            try:
                StudentEnrollment = apps.get_model('students', 'StudentSubjectEnrollment')
                if StudentEnrollment:
                    active_enrs = StudentEnrollment.objects.filter(
                        course_basket_item_id__in=related_item_ids,
                        status='REGISTERED',
                    )
                    student_count = active_enrs.count()
                    has_enrollments = student_count > 0
            except LookupError:
                pass

            if has_enrollments:
                CourseBasketItem.objects.filter(id__in=related_item_ids).update(is_active=False)
                for app_label in ['faculty', 'teachers', 'academics']:
                    try:
                        TA = apps.get_model(app_label, 'TeacherAssignment')
                        if TA:
                            TA.objects.filter(course_basket_item_id__in=related_item_ids).update(is_active=False)
                    except LookupError:
                        pass
                return Response(
                    {
                        "detail": f"Course archived from active baskets. {student_count} registered student record(s) preserved."
                    },
                    status=status.HTTP_200_OK
                )

            try:
                AttendanceSession = apps.get_model('attendance', 'AttendanceSession')
                if AttendanceSession:
                    if ta_ids and hasattr(AttendanceSession, 'assignment_id'):
                        AttendanceSession.objects.filter(assignment_id__in=ta_ids).delete()
                    if hasattr(AttendanceSession, 'course_basket_item_id'):
                        AttendanceSession.objects.filter(course_basket_item_id__in=related_item_ids).delete()
            except LookupError:
                pass

            try:
                TimetableSlot = apps.get_model('timetable', 'TimetableSlot')
                if TimetableSlot:
                    TimetableSlot.objects.filter(course_basket_item_id__in=related_item_ids).delete()
            except LookupError:
                pass

            for app_label in ['faculty', 'teachers', 'academics']:
                try:
                    TA = apps.get_model(app_label, 'TeacherAssignment')
                    if TA:
                        TA.objects.filter(course_basket_item_id__in=related_item_ids).delete()
                except LookupError:
                    pass

            try:
                StudentEnrollment = apps.get_model('students', 'StudentSubjectEnrollment')
                if StudentEnrollment:
                    StudentEnrollment.objects.filter(course_basket_item_id__in=related_item_ids).delete()
            except LookupError:
                pass

            try:
                subject_id = instance.subject_id
                CourseBasketItem.objects.filter(id__in=related_item_ids).delete()

                # Clean up orphaned Subject so by-context does not resurrect it into Department/Course Basket
                if subject_id:
                    sub = Subject.objects.filter(id=subject_id).first()
                    if sub:
                        still_in_baskets = CourseBasketItem.objects.filter(subject_id=sub.id).exists()
                        still_in_assignments = False
                        for app_label in ['faculty', 'teachers', 'academics']:
                            try:
                                TA = apps.get_model(app_label, 'TeacherAssignment')
                                if TA and TA.objects.filter(subject_id=sub.id).exists():
                                    still_in_assignments = True
                                    break
                            except LookupError:
                                pass
                        if not still_in_baskets and not still_in_assignments:
                            try:
                                sub.delete()
                            except ProtectedError:
                                sub.is_active = False
                                sub.save(update_fields=['is_active'])
                        elif not CourseBasketItem.objects.filter(subject_id=sub.id, course_basket__is_active=True).exists():
                            if sub.is_active:
                                sub.is_active = False
                                sub.save(update_fields=['is_active'])

                return Response(status=status.HTTP_204_NO_CONTENT)
            except ProtectedError:
                CourseBasketItem.objects.filter(id__in=related_item_ids).update(is_active=False)
                return Response(
                    {
                        "detail": "Course has protected records (marks/grades). It has been archived from the basket."
                    },
                    status=status.HTTP_200_OK
                )

    @action(detail=True, methods=['patch', 'put'], url_path='update-subject')
    def update_subject(self, request, pk=None):
        """
        Update a listed College/Department basket subject's code, title, and credits in PostgreSQL
        with strict department RBAC and duplicate-code validation.
        """
        instance = self.get_object()
        self._validate_department_access(instance)

        subject = getattr(instance, 'subject', None)
        if not subject:
            return Response(
                {"detail": "Linked subject record was not found for this basket item."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        raw_code = request.data.get('code')
        raw_name = request.data.get('name')
        raw_credits = request.data.get('credits')

        new_code = str(raw_code or '').strip().upper()
        new_name = str(raw_name or '').strip()

        if not new_code:
            return Response({"code": "Subject code is required.", "detail": "Subject code is required."}, status=status.HTTP_400_BAD_REQUEST)
        if len(new_code) > 20:
            return Response(
                {"code": "Subject code cannot exceed 20 characters.", "detail": "Subject code cannot exceed 20 characters."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not new_name:
            return Response({"name": "Subject title is required.", "detail": "Subject title is required."}, status=status.HTTP_400_BAD_REQUEST)
        if len(new_name) > 150:
            return Response(
                {"name": "Subject title cannot exceed 150 characters.", "detail": "Subject title cannot exceed 150 characters."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            new_credits = int(raw_credits)
        except (TypeError, ValueError):
            return Response(
                {"credits": "Credits must be a whole number between 1 and 8.", "detail": "Credits must be a whole number between 1 and 8."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if new_credits < 1 or new_credits > 8:
            return Response(
                {"credits": "Credits must be between 1 and 8.", "detail": "Credits must be between 1 and 8."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        with transaction.atomic():
            if instance.course_basket_id:
                duplicate_in_basket = (
                    CourseBasketItem.objects.filter(
                        course_basket_id=instance.course_basket_id,
                        subject__code__iexact=new_code,
                        is_active=True,
                    )
                    .exclude(id=instance.id)
                    .exists()
                )
                if duplicate_in_basket:
                    msg = f"Subject code '{new_code}' already exists in this semester pool."
                    return Response({"code": msg, "detail": msg}, status=status.HTTP_400_BAD_REQUEST)

            conflicting_subject = (
                Subject.objects.select_related('course')
                .filter(code__iexact=new_code)
                .exclude(id=subject.id)
                .first()
            )
            if conflicting_subject:
                other_course = conflicting_subject.course.name if conflicting_subject.course else 'another stream'
                msg = f"Subject code '{new_code}' is already in use by '{conflicting_subject.name}' ({other_course})."
                return Response({"code": msg, "detail": msg}, status=status.HTTP_400_BAD_REQUEST)

            update_fields = []
            if subject.code != new_code:
                subject.code = new_code
                update_fields.append('code')
            if subject.name != new_name:
                subject.name = new_name
                update_fields.append('name')
            if subject.credits != new_credits:
                subject.credits = new_credits
                update_fields.append('credits')
            if update_fields:
                update_fields.append('updated_at')
                subject.save(update_fields=update_fields)

            instance.refresh_from_db()

        serialized = CourseBasketItemSerializer(instance).data
        serialized["detail"] = f"Subject {new_code} updated successfully."
        return Response(serialized, status=status.HTTP_200_OK)

    @action(detail=True, methods=['get'], url_path='registrations')
    def registrations(self, request, pk=None):
        item = self.get_object()
        try:
            StudentEnrollment = apps.get_model('students', 'StudentSubjectEnrollment')
            registrations = StudentEnrollment.objects.filter(
                course_basket_item=item,
                status='REGISTERED'
            ).select_related(
                'student_academic_enrollment__student__user',
                'student_academic_enrollment__academic_class'
            ).order_by('student_academic_enrollment__roll_number')
            from students.serializers import StudentSubjectEnrollmentSerializer
            return Response(
                StudentSubjectEnrollmentSerializer(registrations, many=True).data,
                status=status.HTTP_200_OK
            )
        except LookupError:
            return Response([], status=status.HTTP_200_OK)


class SubjectAllocationViewSet(viewsets.ViewSet):
    permission_classes = [IsAuthenticated, IsHODOrAdminUser]

    def _get_teacher_assignment_model(self):
        for app_label in ['faculty', 'teachers', 'academics']:
            try:
                model = apps.get_model(app_label, 'TeacherAssignment')
                if model:
                    return model
            except LookupError:
                continue
        return None

    @action(detail=False, methods=['get'], url_path='all-allocations')
    def all_allocations(self, request):
        user = request.user
        is_privileged, _, target_depts, deny_reason = resolve_college_basket_scope(user, request=request)
        if not is_privileged and not target_depts:
            return Response(
                {"detail": deny_reason or "No department has been assigned to your account yet."},
                status=status.HTTP_403_FORBIDDEN,
            )
        TeacherAssignment = self._get_teacher_assignment_model()
        if not TeacherAssignment:
            return Response([], status=status.HTTP_200_OK)
        qs = TeacherAssignment.objects.filter(
            Q(is_active=True) | Q(approval_status__in=['PENDING', 'DRAFT'])
        ).select_related(
            'academic_class__course__department',
            'academic_class__academic_year',
            'course_basket_item__subject',
            'course_basket_item__course_basket',
            'teacher__user',
            'teacher__department',
            'target_department',
            'target_course',
        ).order_by(
            '-academic_class__academic_year__name',
            'academic_class__year_number',
            'course_basket_item__course_basket__semester_number',
            'course_basket_item__subject__code'
        )
        if target_depts:
            qs = qs.filter(academic_class__course__department__in=target_depts)
        _, _, scoped_course = resolve_hod_stream_context(user, request=request)
        if scoped_course:
            qs = qs.filter(academic_class__course=scoped_course)
        qs_list = list(qs)
        item_counts = {}
        for row_ta in qs_list:
            key = (row_ta.academic_class_id, row_ta.course_basket_item_id or row_ta.subject_id)
            item_counts[key] = item_counts.get(key, 0) + 1

        allowed_dept_ids = {d.id for d in target_depts} if target_depts else set()
        results = []
        for a in qs_list:
            item = a.course_basket_item
            basket = getattr(item, 'course_basket', None)
            sub = getattr(item, 'subject', None) or getattr(a, 'subject', None)
            code = sub.code if sub else getattr(item, 'code', '—')
            name = sub.name if sub else getattr(item, 'name', '—')
            credits_val = sub.credits if sub else 4
            paper_type = getattr(item, 'paper_type', 'Core')
            sem_num = getattr(basket, 'semester_number', None)
            if not sem_num and a.academic_class:
                sem_num = a.academic_class.year_number * 2 - 1
            mix_key = (a.academic_class_id, a.course_basket_item_id or a.subject_id)
            tgt_dept = getattr(a, 'target_department', None)
            tgt_dept_id = getattr(a, 'target_department_id', None)
            tgt_course = getattr(a, 'target_course', None)
            tgt_course_id = getattr(a, 'target_course_id', None)
            tgt_display_name = tgt_course.name if tgt_course else (tgt_dept.name if tgt_dept else None)
            t_dept_id = a.teacher.department_id if a.teacher else None
            c_dept_id = (
                a.academic_class.course.department_id
                if (a.academic_class and a.academic_class.course)
                else None
            )
            is_cross_alloc = bool(
                (tgt_dept_id and ((allowed_dept_ids and tgt_dept_id not in allowed_dept_ids) or (c_dept_id and tgt_dept_id != c_dept_id)))
                or (not tgt_dept_id and t_dept_id and c_dept_id and t_dept_id != c_dept_id)
            )
            results.append({
                "id": a.id,
                "assignment_id": a.id,
                "course_basket_item_id": a.course_basket_item_id,
                "subject_code": code,
                "subject_name": name,
                "credits": credits_val,
                "paper_type": paper_type,
                "teacher_id": a.teacher_id,
                "teacher_name": get_teacher_display_name(a.teacher),
                "is_primary": bool(getattr(a, 'is_primary', True)),
                "is_common": bool(getattr(item, 'is_common_subject', False)),
                "is_common_subject": bool(getattr(item, 'is_common_subject', False)),
                "is_sharing": bool(
                    getattr(a, 'is_sharing', False)
                    or getattr(item, 'is_common_subject', False)
                    or tgt_dept_id is not None
                ),
                "is_mix": item_counts.get(mix_key, 1) > 1,
                "target_department_id": tgt_dept_id,
                "target_department_name": tgt_display_name,
                "target_course_id": tgt_course_id,
                "target_course_name": tgt_course.name if tgt_course else None,
                "teacher_department": a.teacher.department.name if (a.teacher and a.teacher.department) else "—",
                "is_cross_department": is_cross_alloc,
                "approval_status": getattr(a, 'approval_status', 'APPROVED'),
                "semester_number": sem_num or 1,
                "academic_year": a.academic_class.academic_year.name if (a.academic_class and a.academic_class.academic_year) else "—",
                "department": a.academic_class.course.department.name if (a.academic_class and a.academic_class.course and getattr(a.academic_class.course, 'department', None)) else "—"
            })
        return Response(results, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='check-existing')
    def check_existing(self, request):
        academic_class_id = request.query_params.get('academic_class_id')
        basket_id = request.query_params.get('basket_id')
        if not academic_class_id:
            return Response(
                {"detail": "academic_class_id parameter is required."},
                status=status.HTTP_400_BAD_REQUEST
            )
        is_privileged, _, target_depts, deny_reason = resolve_college_basket_scope(request.user, request=request)
        if not is_privileged:
            allowed_ids = {d.id for d in target_depts}
            if not allowed_ids:
                return Response(
                    {"detail": deny_reason or "No department has been assigned to your account yet."},
                    status=status.HTTP_403_FORBIDDEN,
                )
            cls_check = AcademicClass.objects.select_related('course').filter(id=academic_class_id).first()
            if cls_check and getattr(cls_check.course, 'department_id', None) not in allowed_ids:
                raise PermissionDenied("You cannot inspect faculty allocations outside your department.")
        TeacherAssignment = self._get_teacher_assignment_model()
        if not TeacherAssignment:
            return Response({"has_existing": False, "existing_assignments": []}, status=status.HTTP_200_OK)
        qs = TeacherAssignment.objects.filter(
            academic_class_id=academic_class_id
        ).filter(
            Q(is_active=True) | Q(approval_status__in=['PENDING', 'DRAFT'])
        ).select_related('course_basket_item__subject', 'teacher__user')
        if basket_id:
            qs = qs.filter(course_basket_item__course_basket_id=basket_id)
        assignments = []
        for ea in qs:
            item = ea.course_basket_item
            code = item.subject.code if (item and item.subject) else getattr(item, 'code', '')
            name = item.subject.name if (item and item.subject) else getattr(item, 'name', '')
            assignments.append({
                "assignment_id": ea.id,
                "course_basket_item_id": ea.course_basket_item_id,
                "subject_code": code,
                "subject_name": name,
                "teacher_id": ea.teacher_id,
                "teacher_name": get_teacher_display_name(ea.teacher)
            })
        return Response({
            "has_existing": len(assignments) > 0,
            "existing_assignments": assignments
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='bulk-save')
    def bulk_save(self, request):
        serializer = BulkSubjectAllocationSerializer(data=request.data, context={'request': request})
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        academic_class_id = data['academic_class_id']
        overwrite = data.get('overwrite', False)
        allocations = data['allocations']

        TeacherAssignment = self._get_teacher_assignment_model()
        if not TeacherAssignment:
            return Response(
                {"detail": "TeacherAssignment model not found in installed apps."},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

        academic_class = data.get('academic_class_obj') or get_object_or_404(
            AcademicClass.objects.select_related('course__department'),
            id=academic_class_id
        )

        is_privileged, _, target_depts, deny_reason = resolve_college_basket_scope(request.user, request=request)
        allowed_ids = {d.id for d in target_depts}
        if not is_privileged:
            if not allowed_ids:
                raise PermissionDenied(deny_reason or "No department has been assigned to your account yet.")
            if not hasattr(academic_class.course, 'department') or academic_class.course.department_id not in allowed_ids:
                raise PermissionDenied("You cannot allocate faculty to a class outside your assigned department.")

        submitted_basket_item_ids = [a['course_basket_item_id'] for a in allocations]
        basket_ids = list(CourseBasketItem.objects.filter(
            id__in=submitted_basket_item_ids
        ).values_list('course_basket_id', flat=True).distinct())

        cohort_assignments = TeacherAssignment.objects.filter(
            academic_class=academic_class,
            course_basket_item__course_basket_id__in=basket_ids,
        ).filter(
            Q(is_active=True) | Q(approval_status__in=['PENDING', 'DRAFT'])
        ).select_related('course_basket_item__subject', 'teacher__user')

        if cohort_assignments.exists() and not overwrite:
            conflict_data = []
            for ea in cohort_assignments:
                item = ea.course_basket_item
                code = item.subject.code if (item and item.subject) else getattr(item, 'code', '')
                name = item.subject.name if (item and item.subject) else getattr(item, 'name', '')
                conflict_data.append({
                    "course_basket_item_id": ea.course_basket_item_id,
                    "subject_code": code,
                    "subject_name": name,
                    "teacher_name": get_teacher_display_name(ea.teacher)
                })
            return Response(
                {
                    "detail": "Existing faculty assignments detected for this cohort.",
                    "existing_assignments": conflict_data
                },
                status=status.HTTP_409_CONFLICT
            )

        TeacherProfileModel = apps.get_model('faculty', 'TeacherProfile')
        class_dept_id = getattr(academic_class.course, 'department_id', None) or getattr(academic_class, 'department_id', None)

        saved_pairs = []
        with transaction.atomic():
            dropped_qs = list(
                cohort_assignments.exclude(
                    course_basket_item_id__in=submitted_basket_item_ids
                )
            )
            cleanup_superseded_assignments(dropped_qs)

            defer_approval = bool(data.get('defer_approval', False))

            for item in allocations:
                basket_item = get_object_or_404(
                    CourseBasketItem.objects.select_related('subject', 'course_basket__academic_class'),
                    id=item['course_basket_item_id']
                )

                if basket_item.course_basket.academic_class_id != academic_class.id:
                    raise DRFValidationError(
                        f"Subject {basket_item.subject.code} belongs to basket ID {basket_item.course_basket_id}, "
                        f"which does not match Academic Class ID {academic_class.id}."
                    )

                teacher_entries = item.get('teacher_entries') or [
                    {"teacher_id": item['teacher_id'], "target_department_id": None, "is_primary": True}
                ]
                is_sharing_item = bool(item.get('is_sharing'))
                is_mix_item = bool(item.get('is_mix') or len(teacher_entries) > 1)
                if is_sharing_item and any(e.get('target_department_id') for e in teacher_entries):
                    parent_basket = basket_item.course_basket
                    if not (getattr(parent_basket, 'has_common_subjects', False) and getattr(basket_item, 'is_common_subject', False)):
                        raise DRFValidationError(
                            f"Enable Common Subjects in Department Basket for '{basket_item.subject.code}' before using Sharing mode."
                        )
                desired_keys = {
                    (
                        int(e['teacher_id']),
                        int(e['target_department_id']) if e.get('target_department_id') else None,
                        int(e['target_course_id']) if e.get('target_course_id') else None,
                    )
                    for e in teacher_entries
                }

                # Identify any existing assignments for this subject/basket item whose (teacher, target_department, target_course) tuple was replaced or removed
                existing_for_item = TeacherAssignment.objects.filter(
                    academic_class=academic_class,
                ).filter(
                    Q(course_basket_item=basket_item)
                    | Q(subject=basket_item.subject, course_basket_item__isnull=True)
                )
                removed_tas = [
                    ea for ea in existing_for_item
                    if (ea.teacher_id, ea.target_department_id, getattr(ea, 'target_course_id', None)) not in desired_keys
                ]
                item_replacements = {}

                sub_name = basket_item.subject.name if (basket_item and basket_item.subject) else getattr(basket_item, 'name', '')
                sub_code = basket_item.subject.code if (basket_item and basket_item.subject) else getattr(basket_item, 'code', '')

                for t_entry in teacher_entries:
                    tid = int(t_entry['teacher_id'])
                    target_dept_id = int(t_entry['target_department_id']) if t_entry.get('target_department_id') else None
                    target_course_id = int(t_entry['target_course_id']) if t_entry.get('target_course_id') else None
                    is_primary_flag = bool(t_entry.get('is_primary'))

                    teacher_profile = TeacherProfileModel.objects.select_related('department').filter(id=tid).first()
                    teacher_dept_id = teacher_profile.department_id if teacher_profile else None

                    # External if shared to a target_department outside HOD's scope, using external faculty,
                    # or explicitly routed for counterpart-stream approval (e.g., BA Comm. English -> BA Literature)
                    is_target_external = bool(
                        target_dept_id
                        and ((allowed_ids and target_dept_id not in allowed_ids) or (not allowed_ids and class_dept_id and target_dept_id != class_dept_id))
                    )
                    is_teacher_external = bool(
                        teacher_dept_id
                        and ((allowed_ids and teacher_dept_id not in allowed_ids) or (not allowed_ids and class_dept_id and teacher_dept_id != class_dept_id))
                    )
                    class_course_blob = (
                        f"{getattr(academic_class.course, 'code', '')} {getattr(academic_class.course, 'name', '')}"
                        if academic_class and academic_class.course
                        else ""
                    ).upper()
                    is_lit_cohort = 'LIT' in class_course_blob
                    is_cross_stream_routed = bool(
                        t_entry.get('route_for_approval')
                        or (is_lit_cohort and str(t_entry.get('source_stream') or '').upper() in ('COMM_ENGLISH', 'BA_CE'))
                    )
                    is_cross_dept = is_target_external or (not target_dept_id and is_teacher_external) or is_cross_stream_routed

                    existing_tuple = TeacherAssignment.objects.filter(
                        teacher_id=tid,
                        academic_class=academic_class,
                        subject=basket_item.subject,
                        target_department_id=target_dept_id,
                        target_course_id=target_course_id,
                    ).first()

                    is_currently_approved = bool(
                        existing_tuple
                        and existing_tuple.is_active
                        and existing_tuple.approval_status == 'APPROVED'
                    )

                    if is_currently_approved:
                        assigned_status = 'APPROVED'
                        approved_by_user = existing_tuple.approved_by or request.user
                        approval_date_val = existing_tuple.approval_date or timezone.now()
                        is_active_val = True
                    elif is_cross_dept:
                        # Keep newly saved allocations as DRAFT until HOD explicitly clicks Route Approval
                        assigned_status = 'DRAFT' if defer_approval else 'PENDING'
                        approved_by_user = None
                        approval_date_val = None
                        is_active_val = False
                    else:
                        assigned_status = 'APPROVED'
                        approved_by_user = request.user
                        approval_date_val = timezone.now()
                        is_active_val = True

                    if existing_tuple:
                        existing_tuple.course_basket_item = basket_item
                        existing_tuple.is_primary = is_primary_flag
                        existing_tuple.is_sharing = is_sharing_item
                        existing_tuple.target_department_id = target_dept_id
                        existing_tuple.target_course_id = target_course_id
                        existing_tuple.is_active = is_active_val
                        existing_tuple.approval_status = assigned_status
                        existing_tuple.approved_by = approved_by_user
                        existing_tuple.approval_date = approval_date_val
                        existing_tuple.save()
                        assignment = existing_tuple
                    else:
                        assignment = TeacherAssignment.objects.create(
                            academic_class=academic_class,
                            course_basket_item=basket_item,
                            subject=basket_item.subject,
                            teacher_id=tid,
                            is_primary=is_primary_flag,
                            is_sharing=is_sharing_item,
                            target_department_id=target_dept_id,
                            target_course_id=target_course_id,
                            is_active=is_active_val,
                            approval_status=assigned_status,
                            approved_by=approved_by_user,
                            approval_date=approval_date_val,
                        )

                    if is_cross_dept and assigned_status == 'PENDING':
                        try:
                            notify_dept = (
                                Department.objects.filter(id=target_dept_id).first()
                                if is_target_external
                                else (teacher_profile.department if teacher_profile else None)
                            )
                            if notify_dept:
                                target_hod_ids = list(DepartmentHODAssignment.objects.filter(
                                    department=notify_dept, is_active=True
                                ).values_list('hod_id', flat=True))
                                if not target_hod_ids and notify_dept.hod_id:
                                    target_hod_ids = [notify_dept.hod_id]

                                teacher_name_str = get_teacher_display_name(assignment.teacher)
                                dept_code_str = notify_dept.code or notify_dept.name
                                notif_title = (
                                    "Shared Subject Allocation Request"
                                    if is_target_external
                                    else "Cross-Department Faculty Teaching Request"
                                )
                                source_dept_name = (
                                    academic_class.course.department.name
                                    if (academic_class and academic_class.course and academic_class.course.department)
                                    else "Offering Department"
                                )

                                for hid in target_hod_ids:
                                    recent_notif = Notification.objects.filter(
                                        recipient_id=hid,
                                        notification_type=Notification.NotificationType.SYSTEM,
                                        is_read=False,
                                        title=notif_title,
                                        message__icontains=str(sub_code)
                                    ).first()
                                    if not recent_notif:
                                        Notification.objects.create(
                                            recipient_id=hid,
                                            sender=request.user,
                                            title=notif_title,
                                            message=(
                                                f"{source_dept_name} mapped shared faculty {teacher_name_str} for "
                                                f"{sub_name} ({sub_code}) to {notify_dept.name} ({dept_code_str}) for approval."
                                                if is_target_external
                                                else f"A cross-department teaching request has been submitted for faculty member "
                                                f"{teacher_name_str} ({dept_code_str}) for course {sub_name} ({sub_code}) in {academic_class}."
                                            ),
                                            notification_type=Notification.NotificationType.SYSTEM,
                                            status='PUBLISHED'
                                        )
                        except Exception as notif_err:
                            logger.warning(f"Could not create cross-department notification for target HOD: {notif_err}")

                    if assignment.is_active:
                        rep_key = (target_dept_id, target_course_id)
                        if rep_key not in item_replacements or is_primary_flag:
                            item_replacements[rep_key] = assignment
                        if target_dept_id not in item_replacements or is_primary_flag:
                            item_replacements[target_dept_id] = assignment

                    saved_pairs.append({
                        "course_basket_item_id": basket_item.id,
                        "subject_name": sub_name,
                        "subject_code": sub_code,
                        "teacher_id": tid,
                        "teacher_name": get_teacher_display_name(assignment.teacher),
                        "is_primary": is_primary_flag,
                        "is_sharing": is_sharing_item,
                        "is_mix": is_mix_item,
                        "target_department_id": target_dept_id,
                        "target_department_name": assignment.target_department.name if assignment.target_department_id else None,
                        "target_course_id": target_course_id,
                        "target_course_name": assignment.target_course.name if getattr(assignment, 'target_course_id', None) else None,
                        "is_cross_department": is_cross_dept,
                        "approval_status": assigned_status,
                        "is_active": is_active_val,
                    })

                if removed_tas:
                    cleanup_superseded_assignments(removed_tas, replacement_by_target=item_replacements)

        return Response({
            "message": "Subject allocations saved successfully.",
            "total_assigned": len(saved_pairs),
            "saved_pairs": saved_pairs
        }, status=status.HTTP_200_OK)

    def _notify_cross_dept_approval_request(self, assignment, sender_user, allowed_ids, class_dept_id):
        try:
            target_dept_id = getattr(assignment, 'target_department_id', None)
            teacher_profile = getattr(assignment, 'teacher', None)
            teacher_dept_id = getattr(teacher_profile, 'department_id', None) if teacher_profile else None
            is_target_external = bool(
                target_dept_id
                and ((allowed_ids and target_dept_id not in allowed_ids) or (not allowed_ids and class_dept_id and target_dept_id != class_dept_id))
            )
            notify_dept = (
                Department.objects.filter(id=target_dept_id).first()
                if is_target_external
                else (
                    teacher_profile.department
                    if (teacher_profile and teacher_dept_id)
                    else (
                        assignment.academic_class.course.department
                        if (assignment.academic_class and assignment.academic_class.course)
                        else None
                    )
                )
            )
            if not notify_dept:
                return
            target_hod_ids = list(DepartmentHODAssignment.objects.filter(
                department=notify_dept, is_active=True
            ).values_list('hod_id', flat=True))
            if not target_hod_ids and notify_dept.hod_id:
                target_hod_ids = [notify_dept.hod_id]

            teacher_name_str = get_teacher_display_name(assignment.teacher)
            dept_code_str = notify_dept.code or notify_dept.name
            sub_name = assignment.subject.name if assignment.subject else "Course"
            sub_code = assignment.subject.code if assignment.subject else ""
            notif_title = (
                "Shared Subject Allocation Request"
                if is_target_external
                else "Cross-Department Faculty Teaching Request"
            )
            source_dept_name = (
                assignment.academic_class.course.department.name
                if (assignment.academic_class and assignment.academic_class.course and assignment.academic_class.course.department)
                else "Offering Department"
            )

            for hid in target_hod_ids:
                recent_notif = Notification.objects.filter(
                    recipient_id=hid,
                    notification_type=Notification.NotificationType.SYSTEM,
                    is_read=False,
                    title=notif_title,
                    message__icontains=str(sub_code)
                ).first()
                if not recent_notif:
                    Notification.objects.create(
                        recipient_id=hid,
                        sender=sender_user,
                        title=notif_title,
                        message=(
                            f"{source_dept_name} mapped shared faculty {teacher_name_str} for "
                            f"{sub_name} ({sub_code}) to {notify_dept.name} ({dept_code_str}) for approval."
                            if is_target_external
                            else f"A cross-department teaching request has been submitted for faculty member "
                            f"{teacher_name_str} ({dept_code_str}) for course {sub_name} ({sub_code}) in {assignment.academic_class}."
                        ),
                        notification_type=Notification.NotificationType.SYSTEM,
                        status='PUBLISHED'
                    )
        except Exception as notif_err:
            logger.warning(f"Could not create cross-department notification for target HOD: {notif_err}")

    @action(detail=False, methods=['post'], url_path='route-approval')
    def route_approval(self, request):
        """
        POST /api/v1/academics/subject-allocations/route-approval/
        Explicitly routes saved DRAFT/REJECTED cross-department or cross-stream
        allocations for approval and dispatches HOD notifications.
        """
        course_basket_item_id = request.data.get('course_basket_item_id')
        assignment_id = request.data.get('assignment_id')
        academic_class_id = request.data.get('academic_class_id')
        if not course_basket_item_id and not assignment_id:
            return Response(
                {"detail": "course_basket_item_id or assignment_id is required."},
                status=status.HTTP_400_BAD_REQUEST
            )

        TeacherAssignment = self._get_teacher_assignment_model()
        if not TeacherAssignment:
            return Response({"detail": "TeacherAssignment model not found."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        is_privileged, _, target_depts, deny_reason = resolve_college_basket_scope(request.user, request=request)
        allowed_ids = {d.id for d in target_depts}
        if not is_privileged and not allowed_ids:
            raise PermissionDenied(deny_reason or "No department has been assigned to your account yet.")

        qs = TeacherAssignment.objects.select_related(
            'teacher__department',
            'teacher__user',
            'subject',
            'academic_class__course__department',
            'target_department',
        )
        if assignment_id:
            qs = qs.filter(id=assignment_id)
        else:
            qs = qs.filter(course_basket_item_id=course_basket_item_id)
            if academic_class_id:
                qs = qs.filter(academic_class_id=academic_class_id)

        if not is_privileged or allowed_ids:
            qs = qs.filter(academic_class__course__department_id__in=allowed_ids)

        candidates = list(qs.filter(approval_status__in=['DRAFT', 'REJECTED', 'PENDING']))
        if not candidates:
            approved_exist = qs.filter(approval_status='APPROVED', is_active=True).exists()
            if approved_exist:
                return Response({
                    "message": "Allocations for this subject are already approved and active.",
                    "routed_count": 0,
                    "approval_status": "APPROVED",
                }, status=status.HTTP_200_OK)
            return Response(
                {"detail": "Save this subject allocation first before routing for approval."},
                status=status.HTTP_400_BAD_REQUEST
            )

        routed_count = 0
        with transaction.atomic():
            for ta in candidates:
                if ta.approval_status in ('DRAFT', 'REJECTED'):
                    ta.approval_status = 'PENDING'
                    ta.is_active = False
                    ta.approved_by = None
                    ta.approval_date = None
                    ta.save(update_fields=['approval_status', 'is_active', 'approved_by', 'approval_date', 'updated_at'])
                    routed_count += 1
                elif ta.approval_status == 'PENDING':
                    routed_count += 1
                class_dept_id = (
                    ta.academic_class.course.department_id
                    if (ta.academic_class and ta.academic_class.course)
                    else None
                )
                self._notify_cross_dept_approval_request(ta, request.user, allowed_ids, class_dept_id)

        return Response({
            "message": "Approval request routed to Pending Approvals.",
            "routed_count": routed_count,
            "approval_status": "PENDING",
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='reset-allocation')
    def reset_allocation(self, request):
        user = request.user
        academic_class_id = request.data.get('academic_class_id')
        semester_number = request.data.get('semester_number')
        if not academic_class_id:
            return Response({"detail": "academic_class_id is required."}, status=status.HTTP_400_BAD_REQUEST)

        academic_class = AcademicClass.objects.filter(id=academic_class_id).select_related('course__department').first()
        if not academic_class:
            return Response({"detail": "Academic class not found."}, status=status.HTTP_404_NOT_FOUND)

        user_role = getattr(user, 'role', '')
        if user_role == getattr(getattr(CustomUser, 'Role', None), 'HOD', 'HOD') or user_role == 'HOD':
            _, _, target_depts, deny_reason = resolve_college_basket_scope(user, request=request)
            allowed_ids = {d.id for d in target_depts}
            if not allowed_ids:
                raise PermissionDenied(deny_reason or "No department has been assigned to your HOD account yet.")
            if not academic_class.course or academic_class.course.department_id not in allowed_ids:
                raise PermissionDenied("You cannot reset faculty allocations for a class outside your department.")
        elif not (user.is_superuser or user_role in ['ADMIN']):
            raise PermissionDenied("Unauthorized to reset allocations.")

        TeacherAssignment = self._get_teacher_assignment_model()
        if not TeacherAssignment:
            return Response({"detail": "TeacherAssignment model not found."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
        qs = TeacherAssignment.objects.filter(
            academic_class_id=academic_class_id
        ).filter(
            Q(is_active=True) | Q(approval_status='PENDING')
        )
        if semester_number:
            qs = qs.filter(course_basket_item__course_basket__semester_number=semester_number)
        old_assignments = list(qs)
        count = len(old_assignments)
        with transaction.atomic():
            cleanup_superseded_assignments(old_assignments)
        return Response({
            "detail": f"Successfully reset {count} assignments for this cohort.",
            "reset_count": count
        }, status=status.HTTP_200_OK)


class DepartmentPapersView(APIView):
    """
    GET /api/v1/academics/department-papers/?department_id=<id>&semester=<sem>&stream=<MINOR_1|MINOR_2|MDC>
    Returns strictly segregated papers for a given department, semester, and stream,
    prioritizing the student's batch academic year when available.
    """
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        dept_id = request.query_params.get('department_id')
        sem_param = request.query_params.get('semester')
        raw_stream = request.query_params.get('stream', '')
        stream = raw_stream.upper().strip().replace(' ', '_')
        req_ay_id = request.query_params.get('academic_year_id')
        req_batch = request.query_params.get('batch')

        if not dept_id:
            return Response({"detail": "department_id is required."}, status=status.HTTP_400_BAD_REQUEST)

        dept = Department.objects.filter(id=dept_id, is_active=True).first()
        if not dept:
            return Response({"detail": "Department not found or inactive."}, status=status.HTTP_404_NOT_FOUND)

        sem_int = None
        if sem_param and str(sem_param).isdigit():
            sem_int = int(sem_param)

        target_ay_id = int(req_ay_id) if (req_ay_id and str(req_ay_id).isdigit()) else None
        if not target_ay_id and req_batch:
            ay_obj = AcademicYear.objects.filter(name__iexact=str(req_batch).strip()).first()
            if ay_obj:
                target_ay_id = ay_obj.id

        student_dept_id = None
        student_course_id = None
        if not target_ay_id and getattr(request.user, 'role', '') == CustomUser.Role.STUDENT:
            from students.models import StudentMaster
            from students.views.student_portal import _resolve_student_batch_context
            stu_obj = getattr(request.user, 'student_profile', None) or StudentMaster.objects.filter(user=request.user).first()
            if stu_obj:
                s_ctx = _resolve_student_batch_context(stu_obj, requested_sem=sem_int)
                s_ac = s_ctx.get("target_ac") or s_ctx.get("academic_class")
                if s_ac and s_ac.academic_year_id:
                    target_ay_id = s_ac.academic_year_id
                if s_ac and s_ac.course_id:
                    student_course_id = s_ac.course_id
                    student_dept_id = s_ac.course.department_id if s_ac.course else None
                elif getattr(stu_obj, 'department_id', None):
                    student_dept_id = stu_obj.department_id

        if stream in ['MINOR_1', 'MINOR1', 'MINOR']:
            valid_types = [CourseBasketItem.PaperType.MINOR_1, 'MINOR 1', 'MINOR_1', CourseBasketItem.PaperType.MINOR, 'MINOR']
            exclude_types = [CourseBasketItem.PaperType.MINOR_2, 'MINOR 2', 'MINOR_2', 'CORE', 'ELECTIVE', 'MDC', 'MULTIDISCIPLINARY', 'MULTI', 'VAC', 'SEC', 'AEC', 'PRACTICAL', 'FOUNDATION']
        elif stream in ['MINOR_2', 'MINOR2']:
            valid_types = [CourseBasketItem.PaperType.MINOR_2, 'MINOR 2', 'MINOR_2']
            exclude_types = [CourseBasketItem.PaperType.MINOR_1, 'MINOR 1', 'MINOR_1', CourseBasketItem.PaperType.MINOR, 'MINOR', 'CORE', 'ELECTIVE', 'MDC', 'MULTIDISCIPLINARY', 'MULTI', 'VAC', 'SEC', 'AEC', 'PRACTICAL', 'FOUNDATION']
        elif stream in ['MDC', 'MULTI', 'MULTIDISCIPLINARY']:
            valid_types = [CourseBasketItem.PaperType.MDC, 'MDC', 'MULTIDISCIPLINARY', 'MULTI', 'Multi-Disciplinary']
            exclude_types = ['CORE', 'ELECTIVE', 'MINOR', 'MINOR 1', 'MINOR_1', 'MINOR 2', 'MINOR_2', 'VAC', 'SEC', 'AEC', 'PRACTICAL', 'FOUNDATION']
        else:
            return Response(
                {"detail": f"Invalid stream '{stream}'. Must be one of MINOR_1, MINOR_2, MDC."},
                status=status.HTTP_400_BAD_REQUEST
            )

        items_qs = CourseBasketItem.objects.filter(
            is_active=True,
            course_basket__is_active=True,
        ).filter(
            Q(course_basket__academic_class__isnull=True)
            | (
                Q(course_basket__academic_class__is_active=True)
                & Q(course_basket__academic_class__academic_year__is_archived=False)
            )
        ).filter(
            Q(course_basket__academic_class__course__department=dept) |
            Q(subject__course__department=dept)
        ).filter(
            paper_type__in=valid_types
        ).exclude(
            paper_type__in=exclude_types
        ).select_related('subject', 'course_basket__academic_class__academic_year')

        if sem_int:
            items_qs = items_qs.filter(course_basket__semester_number=sem_int)

        raw_items = list(items_qs)
        if target_ay_id:
            ay_matched = [
                it for it in raw_items
                if it.course_basket and it.course_basket.academic_class and it.course_basket.academic_class.academic_year_id == target_ay_id
            ]
            other_items = [
                it for it in raw_items
                if not (it.course_basket and it.course_basket.academic_class and it.course_basket.academic_class.academic_year_id == target_ay_id)
            ]
            items_list = ay_matched + other_items
        else:
            items_list = raw_items

        item_ids = [it.id for it in items_list]
        subject_ids = [it.subject_id for it in items_list if it.subject_id]

        item_teacher_map = {}
        subject_teacher_map = {}
        targeted_only_item_ids = set()
        targeted_for_student_ids = set()
        if item_ids or subject_ids:
            active_assignments = list(
                TeacherAssignment.objects.filter(
                    Q(course_basket_item_id__in=item_ids) | Q(subject_id__in=subject_ids),
                    is_active=True
                ).filter(
                    Q(approval_status__in=['APPROVED', 'ACTIVE']) | Q(approval_status__isnull=True) | Q(approval_status='')
                ).select_related('teacher__user', 'academic_class')
            )
            has_targeted_ids = {ta.course_basket_item_id for ta in active_assignments if ta.course_basket_item_id and ta.target_department_id}
            has_global_ids = {ta.course_basket_item_id for ta in active_assignments if ta.course_basket_item_id and not ta.target_department_id}
            targeted_only_item_ids = has_targeted_ids - has_global_ids
            if student_dept_id:
                for ta in active_assignments:
                    if ta.course_basket_item_id and ta.target_department_id == student_dept_id:
                        if not ta.target_course_id or not student_course_id or ta.target_course_id == student_course_id:
                            targeted_for_student_ids.add(ta.course_basket_item_id)
                            item_teacher_map[ta.course_basket_item_id] = get_teacher_display_name(ta.teacher)
            for ta in active_assignments:
                if ta.course_basket_item_id and ta.course_basket_item_id not in item_teacher_map:
                    if not ta.target_department_id or (student_dept_id and ta.target_department_id == student_dept_id):
                        item_teacher_map[ta.course_basket_item_id] = get_teacher_display_name(ta.teacher)
                if ta.subject_id and (ta.subject_id not in subject_teacher_map or (target_ay_id and ta.academic_class and ta.academic_class.academic_year_id == target_ay_id)):
                    subject_teacher_map[ta.subject_id] = get_teacher_display_name(ta.teacher)

        papers = []
        seen_subject_ids = set()

        for it in items_list:
            sub = it.subject
            if not sub or sub.id in seen_subject_ids:
                continue
            if student_dept_id and it.id in targeted_only_item_ids and it.id not in targeted_for_student_ids:
                continue
            faculty_name = (
                item_teacher_map.get(it.id)
                or subject_teacher_map.get(sub.id)
                or "Faculty Assigned"
            )
            papers.append({
                "id": it.id,
                "basket_item_id": it.id,
                "item_id": str(it.id),
                "subject_id": sub.id,
                "code": sub.code,
                "name": sub.name,
                "paper_type": it.paper_type,
                "credits": getattr(sub, 'credits', 3) or 3,
                "department_id": dept.id,
                "department_name": dept.name,
                "faculty_name": faculty_name
            })
            seen_subject_ids.add(sub.id)

        return Response({
            "department_id": dept.id,
            "department_name": dept.name,
            "department_code": dept.code,
            "semester": sem_int,
            "stream": stream,
            "count": len(papers),
            "papers": papers
        }, status=status.HTTP_200_OK)