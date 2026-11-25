import logging
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from rest_framework import status, permissions
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser
from rest_framework.exceptions import PermissionDenied

from accounts.models import CustomUser
from academics.models import AcademicClass, CourseBasket, CourseBasketItem, Department, Subject
from academics.views import get_active_hod_department
from attendance.models import AttendanceRecord
from faculty.models import TeacherAssignment

from ..models import (
    StudentMaster,
    StudentAcademicEnrollment,
    StudentSubjectEnrollment,
    StudentFine,
)
from .utils import get_grading_mark_model

