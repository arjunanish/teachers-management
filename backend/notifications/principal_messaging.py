"""
Direct Principal <-> Department Faculty / HOD Messaging APIs.

Backed strictly by PostgreSQL records with authentication, role/RBAC enforcement,
department/faculty filtering, sanitized text inputs, and ownership-verified attachments.
"""
import os
import re

from django.db.models import Count, OuterRef, Q, Subquery
from django.http import FileResponse
from django.utils import timezone
from django.utils.html import strip_tags

from rest_framework import status
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import CustomUser
from academics.models import Department, DepartmentHODAssignment
from faculty.models import TeacherProfile

from .models import PrincipalFacultyConversation, PrincipalFacultyMessage


ALLOWED_ATTACHMENT_EXTS = {'.pdf', '.png', '.jpg', '.jpeg', '.doc', '.docx', '.txt'}
MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024  # 5 MB


def _sanitize_text(value, max_len=2000):
    cleaned = strip_tags(str(value or '')).strip()
    cleaned = re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f]', '', cleaned)
    return cleaned[:max_len]


def _validate_attachment(file_obj):
    if not file_obj:
        return None
    name = os.path.basename(getattr(file_obj, 'name', '') or 'attachment')
    _, ext = os.path.splitext(name.lower())
    if ext not in ALLOWED_ATTACHMENT_EXTS:
        raise ValidationError({
            'attachment': [f"Unsupported file format '{ext}'. Allowed: {', '.join(sorted(ALLOWED_ATTACHMENT_EXTS))}."]
        })
    if getattr(file_obj, 'size', 0) > MAX_ATTACHMENT_BYTES:
        raise ValidationError({'attachment': ['Attachment exceeds the 5 MB size limit.']})
    return name


def _require_principal(user):
    role = str(getattr(user, 'role', '') or '').upper()
    if role not in (CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN) and not user.is_superuser:
        raise PermissionDenied("Access restricted to authorized Principal accounts.")


def _require_faculty_or_hod(user):
    role = str(getattr(user, 'role', '') or '').upper()
    if role not in (CustomUser.Role.TEACHER, CustomUser.Role.HOD):
        raise PermissionDenied("Access restricted to authenticated Faculty and HOD accounts.")


def _serialize_principal_msg(msg, viewer='PRINCIPAL'):
    local_ts = timezone.localtime(msg.created_at)
    if viewer == 'PRINCIPAL':
        status_label = (
            'Seen' if (msg.sender_type == PrincipalFacultyMessage.SenderType.PRINCIPAL and msg.is_read_by_faculty)
            else ('Sent' if msg.sender_type == PrincipalFacultyMessage.SenderType.PRINCIPAL else '')
        )
    else:
        status_label = (
            'Seen by Principal' if (msg.sender_type == PrincipalFacultyMessage.SenderType.FACULTY and msg.is_read_by_principal)
            else ('Sent' if msg.sender_type == PrincipalFacultyMessage.SenderType.FACULTY else '')
        )
    return {
        'id': str(msg.id),
        'sender_type': msg.sender_type,
        'sender_name': msg.sender_user.get_full_name() or msg.sender_user.username,
        'body': msg.body,
        'text': msg.body,
        'attachment_name': msg.attachment_name or '',
        'attachment_url': f"/api/v1/notifications/principal-messages/attachment/{msg.id}/" if msg.attachment else '',
        'timestamp_label': local_ts.strftime('%d %b · %I:%M %p'),
        'created_at': local_ts.isoformat(),
        'status_label': status_label,
    }


def _resolve_faculty_department(user_obj):
    """Resolves primary Department object for a TEACHER or HOD user."""
    hod_assign = (
        DepartmentHODAssignment.objects.filter(hod=user_obj, is_active=True)
        .select_related('department')
        .first()
    )
    if hod_assign and hod_assign.department:
        return hod_assign.department
    tp = TeacherProfile.objects.filter(user=user_obj, is_active=True).select_related('department').first()
    if tp and tp.department:
        return tp.department
    return getattr(user_obj, 'requested_department', None)


class PrincipalMessagingDirectoryView(APIView):
    """
    GET /api/v1/notifications/principal-messages/directory/?department_id=&search=
    Returns active departments and active faculty/HOD directory filtered by department,
    paired with Principal conversation previews and unread counts.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        _require_principal(request.user)

        req_dept_id = str(request.query_params.get('department_id') or '').strip()
        search_q = str(request.query_params.get('search') or '').strip().lower()

        depts = list(Department.objects.filter(is_active=True).order_by('name'))
        departments_out = [
            {'id': d.id, 'name': d.name, 'code': d.code}
            for d in depts
        ]

        dept_id_int = int(req_dept_id) if req_dept_id.isdigit() else None

        # Collect active HODs & Faculty scoped cleanly to selected department (or all)
        faculty_map = {}

        hod_qs = DepartmentHODAssignment.objects.filter(is_active=True).select_related('hod', 'department')
        if dept_id_int is not None:
            hod_qs = hod_qs.filter(department_id=dept_id_int)
        for ha in hod_qs:
            u = ha.hod
            if not u or not u.is_active:
                continue
            uid = str(u.id)
            tp = getattr(u, 'teacher_profile', None)
            faculty_map[uid] = {
                'id': uid,
                'name': u.get_full_name() or u.username,
                'email': u.email or '',
                'phone': getattr(u, 'phone_number', '') or '',
                'role': u.role,
                'role_label': 'HOD',
                'department_id': ha.department_id,
                'department_name': ha.department.name if ha.department else '',
                'department_code': ha.department.code if ha.department else '',
                'employee_id': tp.employee_id if tp else '',
                'designation': (tp.designation if tp else '') or 'Head of Department',
            }

        tp_qs = (
            TeacherProfile.objects.filter(
                is_active=True,
                user__is_active=True,
                user__role__in=[CustomUser.Role.TEACHER, CustomUser.Role.HOD],
            )
            .select_related('user', 'department')
        )
        if dept_id_int is not None:
            tp_qs = tp_qs.filter(Q(department_id=dept_id_int) | Q(user__requested_department_id=dept_id_int))

        for tp in tp_qs:
            u = tp.user
            uid = str(u.id)
            if uid in faculty_map:
                continue
            dept_obj = tp.department or getattr(u, 'requested_department', None)
            faculty_map[uid] = {
                'id': uid,
                'name': u.get_full_name() or u.username,
                'email': u.email or '',
                'phone': getattr(u, 'phone_number', '') or '',
                'role': u.role,
                'role_label': 'HOD' if u.role == CustomUser.Role.HOD else 'Faculty',
                'department_id': dept_obj.id if dept_obj else None,
                'department_name': dept_obj.name if dept_obj else '',
                'department_code': dept_obj.code if dept_obj else '',
                'employee_id': tp.employee_id or '',
                'designation': tp.designation or ('Head of Department' if u.role == CustomUser.Role.HOD else 'Faculty'),
            }

        # Include active HOD/TEACHER users without a TeacherProfile row yet
        user_qs = CustomUser.objects.filter(
            is_active=True,
            account_status=CustomUser.AccountStatus.ACTIVE,
            role__in=[CustomUser.Role.TEACHER, CustomUser.Role.HOD],
        ).select_related('requested_department')
        if dept_id_int is not None:
            user_qs = user_qs.filter(requested_department_id=dept_id_int)
        for u in user_qs:
            uid = str(u.id)
            if uid in faculty_map:
                continue
            dept_obj = _resolve_faculty_department(u)
            if dept_id_int is not None and (not dept_obj or dept_obj.id != dept_id_int):
                continue
            faculty_map[uid] = {
                'id': uid,
                'name': u.get_full_name() or u.username,
                'email': u.email or '',
                'phone': getattr(u, 'phone_number', '') or '',
                'role': u.role,
                'role_label': 'HOD' if u.role == CustomUser.Role.HOD else 'Faculty',
                'department_id': dept_obj.id if dept_obj else None,
                'department_name': dept_obj.name if dept_obj else '',
                'department_code': dept_obj.code if dept_obj else '',
                'employee_id': '',
                'designation': 'Head of Department' if u.role == CustomUser.Role.HOD else 'Faculty',
            }

        latest_msg_qs = PrincipalFacultyMessage.objects.filter(
            conversation_id=OuterRef('pk')
        ).order_by('-created_at', '-id')
        convs_by_fid = {
            str(c.faculty_user_id): c
            for c in PrincipalFacultyConversation.objects.filter(principal=request.user).annotate(
                last_msg_body=Subquery(latest_msg_qs.values('body')[:1]),
                last_msg_attachment_name=Subquery(latest_msg_qs.values('attachment_name')[:1]),
                last_msg_created_at=Subquery(latest_msg_qs.values('created_at')[:1]),
                unread_cnt=Count(
                    'messages',
                    filter=Q(
                        messages__sender_type=PrincipalFacultyMessage.SenderType.FACULTY,
                        messages__is_read_by_principal=False,
                    ),
                ),
            )
        }

        faculty_out = []
        for entry in faculty_map.values():
            if search_q:
                hay = f"{entry['name']} {entry['email']} {entry['department_name']} {entry['role_label']} {entry['employee_id']}".lower()
                if search_q not in hay:
                    continue
            conv = convs_by_fid.get(entry['id'])
            last_created = getattr(conv, 'last_msg_created_at', None) if conv else None
            last_preview = (
                (getattr(conv, 'last_msg_body', None) or getattr(conv, 'last_msg_attachment_name', None) or '')
                if conv and last_created else ''
            )
            entry['has_conversation'] = bool(conv and last_created)
            entry['conversation_id'] = str(conv.id) if conv else None
            entry['last_message_preview'] = last_preview
            entry['last_message_time'] = (
                timezone.localtime(last_created).strftime('%d %b %I:%M %p')
                if last_created else ''
            )
            entry['unread_count'] = int(getattr(conv, 'unread_cnt', 0) or 0) if conv else 0
            faculty_out.append(entry)

        faculty_out.sort(key=lambda x: (0 if x['role_label'] == 'HOD' else 1, x['department_name'].lower(), x['name'].lower()))

        return Response({
            'departments': departments_out,
            'selected_department_id': dept_id_int,
            'faculty': faculty_out,
        }, status=status.HTTP_200_OK)


class PrincipalMessagingThreadView(APIView):
    """
    GET  /api/v1/notifications/principal-messages/thread/<uuid:faculty_id>/
    POST /api/v1/notifications/principal-messages/send/
    Allows an authenticated Principal to view a faculty thread and send messages.
    """
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def _validate_target_faculty(self, fid):
        faculty_user = (
            CustomUser.objects.filter(
                id=fid,
                is_active=True,
                role__in=[CustomUser.Role.TEACHER, CustomUser.Role.HOD],
            )
            .select_related('requested_department')
            .first()
        )
        if not faculty_user:
            raise PermissionDenied("Selected user is not an active Faculty member or HOD.")
        return faculty_user

    def get(self, request, faculty_id=None):
        _require_principal(request.user)
        fid = str(faculty_id or request.query_params.get('faculty_id') or '').strip()
        if not fid:
            raise ValidationError({'faculty_id': ['Faculty identifier is required.']})

        faculty_user = self._validate_target_faculty(fid)
        conv = PrincipalFacultyConversation.objects.filter(
            principal=request.user,
            faculty_user=faculty_user,
        ).first()

        if not conv:
            return Response({'conversation_id': None, 'messages': []}, status=status.HTTP_200_OK)

        conv.messages.filter(
            sender_type=PrincipalFacultyMessage.SenderType.FACULTY,
            is_read_by_principal=False,
        ).update(is_read_by_principal=True)

        msgs = [
            _serialize_principal_msg(m, viewer='PRINCIPAL')
            for m in conv.messages.select_related('sender_user').order_by('created_at', 'id')
        ]
        return Response({'conversation_id': str(conv.id), 'messages': msgs}, status=status.HTTP_200_OK)

    def post(self, request):
        _require_principal(request.user)
        fid = str(request.data.get('faculty_id') or '').strip()
        if not fid:
            raise ValidationError({'faculty_id': ['Recipient faculty or HOD is required.']})

        faculty_user = self._validate_target_faculty(fid)
        body_text = _sanitize_text(request.data.get('message') or request.data.get('body') or '', max_len=2000)
        file_obj = request.FILES.get('attachment')
        att_name = _validate_attachment(file_obj)

        if not body_text and not file_obj:
            raise ValidationError({'message': ['Please enter a message or attach a document.']})

        dept_obj = _resolve_faculty_department(faculty_user)
        req_dept_id = request.data.get('department_id')
        if req_dept_id and str(req_dept_id).isdigit():
            d_match = Department.objects.filter(id=int(req_dept_id), is_active=True).first()
            if d_match:
                dept_obj = d_match

        conv, _ = PrincipalFacultyConversation.objects.get_or_create(
            principal=request.user,
            faculty_user=faculty_user,
            defaults={'department': dept_obj, 'last_message_at': timezone.now()},
        )
        if dept_obj and not conv.department_id:
            conv.department = dept_obj
            conv.save(update_fields=['department'])

        msg = PrincipalFacultyMessage.objects.create(
            conversation=conv,
            sender_user=request.user,
            sender_type=PrincipalFacultyMessage.SenderType.PRINCIPAL,
            body=body_text,
            attachment=file_obj if file_obj else None,
            attachment_name=att_name or '',
            is_read_by_principal=True,
            is_read_by_faculty=False,
        )
        conv.last_message_at = msg.created_at
        conv.save(update_fields=['last_message_at', 'updated_at'])

        return Response({
            'conversation_id': str(conv.id),
            'message_item': _serialize_principal_msg(msg, viewer='PRINCIPAL'),
        }, status=status.HTTP_201_CREATED)


class FacultyPrincipalConversationsView(APIView):
    """
    GET /api/v1/notifications/faculty-principal/conversations/
    Lists Principal <-> Faculty conversations strictly for the authenticated Faculty or HOD.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        _require_faculty_or_hod(request.user)
        convs = (
            PrincipalFacultyConversation.objects.filter(faculty_user=request.user)
            .select_related('principal', 'department')
            .prefetch_related('messages')
            .order_by('-last_message_at', '-updated_at')
        )
        items = []
        unread_total = 0
        for conv in convs:
            msgs = list(conv.messages.all())
            last_m = msgs[-1] if msgs else None
            unread_cnt = sum(
                1 for m in msgs
                if m.sender_type == PrincipalFacultyMessage.SenderType.PRINCIPAL and not m.is_read_by_faculty
            )
            unread_total += unread_cnt
            pr = conv.principal
            items.append({
                'id': str(conv.id),
                'principal_name': pr.get_full_name() or pr.username,
                'principal_email': pr.email or '',
                'department_name': conv.department.name if conv.department else '',
                'last_message_preview': (last_m.body or last_m.attachment_name) if last_m else '',
                'last_message_time': timezone.localtime(last_m.created_at).strftime('%d %b %I:%M %p') if last_m else '',
                'unread_count': unread_cnt,
            })
        return Response({'conversations': items, 'unread_total': unread_total}, status=status.HTTP_200_OK)


class FacultyPrincipalMessagesView(APIView):
    """
    GET  /api/v1/notifications/faculty-principal/conversations/<uuid:conversation_id>/messages/
    POST /api/v1/notifications/faculty-principal/conversations/<uuid:conversation_id>/messages/
    """
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def _get_conv(self, request, conversation_id):
        _require_faculty_or_hod(request.user)
        conv = PrincipalFacultyConversation.objects.filter(
            id=conversation_id,
            faculty_user=request.user,
        ).first()
        if not conv:
            raise PermissionDenied("You are not authorized to access this conversation.")
        return conv

    def get(self, request, conversation_id):
        conv = self._get_conv(request, conversation_id)
        conv.messages.filter(
            sender_type=PrincipalFacultyMessage.SenderType.PRINCIPAL,
            is_read_by_faculty=False,
        ).update(is_read_by_faculty=True)
        msgs = [
            _serialize_principal_msg(m, viewer='FACULTY')
            for m in conv.messages.select_related('sender_user').order_by('created_at', 'id')
        ]
        return Response({'conversation_id': str(conv.id), 'messages': msgs}, status=status.HTTP_200_OK)

    def post(self, request, conversation_id):
        conv = self._get_conv(request, conversation_id)
        body_text = _sanitize_text(request.data.get('message') or request.data.get('body') or '', max_len=2000)
        file_obj = request.FILES.get('attachment')
        att_name = _validate_attachment(file_obj)
        if not body_text and not file_obj:
            raise ValidationError({'message': ['Reply text or attachment is required.']})

        msg = PrincipalFacultyMessage.objects.create(
            conversation=conv,
            sender_user=request.user,
            sender_type=PrincipalFacultyMessage.SenderType.FACULTY,
            body=body_text,
            attachment=file_obj if file_obj else None,
            attachment_name=att_name or '',
            is_read_by_principal=False,
            is_read_by_faculty=True,
        )
        conv.last_message_at = msg.created_at
        conv.save(update_fields=['last_message_at', 'updated_at'])
        return Response({
            'conversation_id': str(conv.id),
            'message_item': _serialize_principal_msg(msg, viewer='FACULTY'),
        }, status=status.HTTP_201_CREATED)


class PrincipalMessageAttachmentView(APIView):
    """
    GET /api/v1/notifications/principal-messages/attachment/<uuid:message_id>/
    Streams attachment strictly to the conversation Principal or target Faculty/HOD.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, message_id):
        msg = (
            PrincipalFacultyMessage.objects.select_related('conversation__principal', 'conversation__faculty_user')
            .filter(id=message_id)
            .first()
        )
        if not msg or not msg.attachment:
            raise NotFound("Attachment not found.")

        conv = msg.conversation
        user = request.user
        role = str(getattr(user, 'role', '') or '').upper()
        is_owner_principal = conv.principal_id == user.id and role in (CustomUser.Role.PRINCIPAL, CustomUser.Role.ADMIN)
        is_owner_faculty = conv.faculty_user_id == user.id and role in (CustomUser.Role.TEACHER, CustomUser.Role.HOD)
        if not (is_owner_principal or is_owner_faculty or user.is_superuser):
            raise PermissionDenied("You are not authorized to access this attachment.")

        return FileResponse(msg.attachment.open('rb'), as_attachment=True, filename=msg.attachment_name or 'attachment')
