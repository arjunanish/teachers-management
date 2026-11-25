import csv
import io
import logging

logger = logging.getLogger(__name__)
from django.db import transaction, IntegrityError
from django.db.models import Q, Count
from django.utils import timezone

from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.filters import SearchFilter
from django_filters.rest_framework import DjangoFilterBackend

from accounts.models import CustomUser
from academics.models import AcademicClass, CourseBasket, CourseBasketItem, Department
from academics.views import get_active_hod_department
from common.permissions import IsHODUserRole
from faculty.models import TeacherAssignment

from ..models import (
    ParentStudentLink,
    ParentProfile,
    StudentMaster,
    StudentAcademicEnrollment,
    StudentSubjectEnrollment,
)
from ..serializers import (
    StudentMasterSerializer,
    StudentAcademicEnrollmentSerializer,
    ClassRosterSerializer,
    StudentSubjectEnrollmentSerializer,
)



# StudentSubjectEnrollmentViewSet-ലെ teacher_allocate മെത്തേഡിന്റെ അവസാന ഭാഗം ഇങ്ങനെയായിരിക്കും:
"""
                reg, created = StudentSubjectEnrollment.objects.update_or_create(
                    student_academic_enrollment=enrollment,
                    course_basket_item=item,
                    defaults=defaults_data
                )
                return Response({"detail": f"Successfully allocated {item.subject.name}."}, status=status.HTTP_200_OK)
"""