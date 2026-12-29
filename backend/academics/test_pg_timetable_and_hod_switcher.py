from datetime import date as dt_date

from django.test import TransactionTestCase
from rest_framework.test import APIClient

from academics.models import (
    AcademicClass,
    AcademicLevel,
    AcademicYear,
    Course,
    Department,
    DepartmentHODAssignment,
    MbaSchemeConfig,
    MbaSpecializationTrack,
    MbaStudentEnrollment,
    McaSchemeConfig,
    PgTimetableSlot,
    Subject,
)
from accounts.models import CustomUser
from accounts.views import _execute_hod_assignment_atomic
from faculty.models import ClassTeacherAssignment, TeacherProfile
from students.models import (
    ParentProfile,
    ParentStudentLink,
    StudentAcademicEnrollment,
    StudentMaster,
)


class PgHodSwitcherAndTimetableTests(TransactionTestCase):
    """
    Tests Single PG HOD (MBA | MCA) assignment + header scoping and isolated PG Timetable:
      - Single HOD assigned to BOTH PG MBA & PG MCA keeps both active tenures
      - HODDashboardSummaryView & /api/pg/mba|mca/* enforce strict programme/batch/semester isolation
      - Unauthorized X-Department-Id spoofing blocked with 403
      - Isolated PG MBA & MCA timetable CRUD (HOD-only write), Mix/shared teacher visibility,
        Principal/Class Teacher read-only views, MBA student/parent Major+Minor filtering,
        and MCA full batch/semester view + Parent IDOR enforcement.
    """

    def setUp(self):
        self.mba_dept = Department.objects.create(
            name="Master of Business Administration",
            code="MBA",
            academic_level=AcademicLevel.PG,
            is_active=True,
        )
        self.mca_dept = Department.objects.create(
            name="Master of Computer Applications",
            code="MCA",
            academic_level=AcademicLevel.PG,
            is_active=True,
        )
        self.ug_dept = Department.objects.create(
            name="Computer Science",
            code="CS",
            academic_level=AcademicLevel.UG,
            is_active=True,
        )

        self.pg_batch_1 = AcademicYear.objects.create(
            name="2025-27",
            academic_level=AcademicLevel.PG,
            semester_count=4,
            start_date=dt_date(2025, 7, 1),
            end_date=dt_date(2027, 5, 31),
            is_current=True,
            is_archived=False,
        )
        self.pg_batch_2 = AcademicYear.objects.create(
            name="2026-28",
            academic_level=AcademicLevel.PG,
            semester_count=4,
            start_date=dt_date(2026, 7, 1),
            end_date=dt_date(2028, 5, 31),
            is_current=False,
            is_archived=False,
        )

        self.mba_course = Course.objects.create(
            department=self.mba_dept,
            academic_level=AcademicLevel.PG,
            code="MBA",
            name="MBA PG",
            total_semesters=4,
        )
        self.mca_course = Course.objects.create(
            department=self.mca_dept,
            academic_level=AcademicLevel.PG,
            code="MCA",
            name="MCA PG",
            total_semesters=4,
        )

        self.principal = CustomUser.objects.create_user(
            username="pg_principal",
            email="pgprin@chmm.edu",
            password="Password123!",
            role=CustomUser.Role.PRINCIPAL,
            account_status=CustomUser.AccountStatus.ACTIVE,
        )
        self.pg_hod = CustomUser.objects.create_user(
            username="single_pg_hod",
            email="pghod@chmm.edu",
            password="Password123!",
            role=CustomUser.Role.HOD,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        # Assign BOTH MBA & MCA to the same PG HOD via atomic Principal helper
        _execute_hod_assignment_atomic(self.mba_dept, self.pg_hod, self.principal)
        _execute_hod_assignment_atomic(self.mca_dept, self.pg_hod, self.principal)

        self.ug_hod = CustomUser.objects.create_user(
            username="ug_cs_hod",
            email="ughod@chmm.edu",
            password="Password123!",
            role=CustomUser.Role.HOD,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.UG,
        )
        DepartmentHODAssignment.objects.create(
            department=self.ug_dept,
            hod=self.ug_hod,
            academic_level=AcademicLevel.UG,
            is_active=True,
        )

        self.mba_class_y2 = AcademicClass.objects.create(
            academic_year=self.pg_batch_1,
            course=self.mba_course,
            year_number=2,
            academic_level=AcademicLevel.PG,
            active_semester=3,
            active_semesters=[1, 2, 3, 4],
            is_active=True,
        )
        self.mca_class_y1 = AcademicClass.objects.create(
            academic_year=self.pg_batch_1,
            course=self.mca_course,
            year_number=1,
            academic_level=AcademicLevel.PG,
            active_semester=1,
            active_semesters=[1, 2],
            is_active=True,
        )

        # Faculty (CT + Mix Co-Teachers)
        self.ct_mca_user = CustomUser.objects.create_user(
            username="mca_ct",
            email="mcact@chmm.edu",
            password="Password123!",
            role=CustomUser.Role.TEACHER,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        self.ct_mca = TeacherProfile.objects.create(
            user=self.ct_mca_user,
            department=self.mca_dept,
            academic_level=AcademicLevel.PG,
            employee_id="MCACT101",
        )
        ClassTeacherAssignment.objects.create(
            academic_class=self.mca_class_y1,
            faculty=self.ct_mca_user,
        )

        self.st1_user = CustomUser.objects.create_user(
            username="pg_teacher_1",
            email="pgt1@chmm.edu",
            password="Password123!",
            role=CustomUser.Role.TEACHER,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        self.st1 = TeacherProfile.objects.create(
            user=self.st1_user,
            department=self.mca_dept,
            academic_level=AcademicLevel.PG,
            employee_id="PGT001",
        )
        self.st2_user = CustomUser.objects.create_user(
            username="pg_teacher_2",
            email="pgt2@chmm.edu",
            password="Password123!",
            role=CustomUser.Role.TEACHER,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        self.st2 = TeacherProfile.objects.create(
            user=self.st2_user,
            department=self.mba_dept,
            academic_level=AcademicLevel.PG,
            employee_id="PGT002",
        )

        # Subjects for MBA Sem 3 (Core + FIN Major + HR Major + MKT Minor)
        self.mba_core = Subject.objects.create(
            course=self.mba_course,
            code="MBA301",
            name="Strategic Management",
            credits=4,
            semester_number=3,
            subject_type="THEORY",
            is_active=True,
        )
        self.mba_fin_maj = Subject.objects.create(
            course=self.mba_course,
            code="FIN302",
            name="Corporate Valuation",
            credits=4,
            semester_number=3,
            subject_type="THEORY",
            is_active=True,
        )
        self.mba_hr_maj = Subject.objects.create(
            course=self.mba_course,
            code="HR302",
            name="Talent Analytics",
            credits=4,
            semester_number=3,
            subject_type="THEORY",
            is_active=True,
        )
        self.mba_mkt_min = Subject.objects.create(
            course=self.mba_course,
            code="MKT303",
            name="Consumer Behavior",
            credits=4,
            semester_number=3,
            subject_type="THEORY",
            is_active=True,
        )

        self.mba_scheme_s3 = MbaSchemeConfig.objects.create(
            department=self.mba_dept,
            academic_year=self.pg_batch_1,
            semester=3,
            is_common_flow=False,
            is_active=True,
        )
        self.mba_scheme_s3.core_subjects.add(self.mba_core)

        self.track_fin = MbaSpecializationTrack.objects.create(
            scheme=self.mba_scheme_s3,
            code="FIN",
            name="Finance",
            major_required_count=1,
            minor_required_count=1,
            disallow_self_minor=True,
            is_active=True,
        )
        self.track_fin.major_pool_subjects.add(self.mba_fin_maj)

        self.track_hr = MbaSpecializationTrack.objects.create(
            scheme=self.mba_scheme_s3,
            code="HR",
            name="Human Resources",
            major_required_count=1,
            minor_required_count=1,
            disallow_self_minor=True,
            is_active=True,
        )
        self.track_hr.major_pool_subjects.add(self.mba_hr_maj)

        self.track_mkt = MbaSpecializationTrack.objects.create(
            scheme=self.mba_scheme_s3,
            code="MKT",
            name="Marketing",
            major_required_count=1,
            minor_required_count=1,
            disallow_self_minor=True,
            is_active=True,
        )
        self.track_mkt.minor_pool_subjects.add(self.mba_mkt_min)

        # Subjects for MCA Sem 1
        self.mca_sub1 = Subject.objects.create(
            course=self.mca_course,
            code="MCA101",
            name="Discrete Mathematics",
            credits=4,
            semester_number=1,
            subject_type="THEORY",
            is_active=True,
        )
        self.mca_sub2 = Subject.objects.create(
            course=self.mca_course,
            code="MCA102",
            name="Operating Systems Lab",
            credits=2,
            semester_number=1,
            subject_type="PRACTICAL",
            is_active=True,
        )
        self.mca_scheme_s1 = McaSchemeConfig.objects.create(
            department=self.mca_dept,
            academic_year=self.pg_batch_1,
            semester=1,
            paper_types={str(self.mca_sub1.id): "CORE", str(self.mca_sub2.id): "PRACTICAL"},
            is_active=True,
        )
        self.mca_scheme_s1.subjects.add(self.mca_sub1, self.mca_sub2)

        # Students + Parents
        self.mba_stu_user = CustomUser.objects.create_user(
            username="mba_stu1",
            email="mbastu1@chmm.edu",
            password="Password123!",
            role=CustomUser.Role.STUDENT,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        self.mba_stu = StudentMaster.objects.create(
            user=self.mba_stu_user,
            admission_number="MBA2501",
            register_number="UKMBA2501",
            department=self.mba_dept,
            course=self.mba_course,
            is_approved=True,
            academic_status=StudentMaster.AcademicStatus.ACTIVE,
        )
        StudentAcademicEnrollment.objects.create(
            student=self.mba_stu,
            academic_class=self.mba_class_y2,
            roll_number="MBA01",
            status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
        )
        # Register FIN Major + MKT Minor (NOT HR Major!)
        self.mba_enr = MbaStudentEnrollment.objects.create(
            student=self.mba_stu,
            scheme=self.mba_scheme_s3,
            major_track=self.track_fin,
            status=MbaStudentEnrollment.Status.SUBMITTED,
        )
        self.mba_enr.selected_minor_subjects.add(self.mba_mkt_min)

        self.mca_stu_user = CustomUser.objects.create_user(
            username="mca_stu1",
            email="mcastu1@chmm.edu",
            password="Password123!",
            role=CustomUser.Role.STUDENT,
            account_status=CustomUser.AccountStatus.ACTIVE,
            academic_level=AcademicLevel.PG,
        )
        self.mca_stu = StudentMaster.objects.create(
            user=self.mca_stu_user,
            admission_number="MCA2501",
            register_number="UKMCA2501",
            department=self.mca_dept,
            course=self.mca_course,
            is_approved=True,
            academic_status=StudentMaster.AcademicStatus.ACTIVE,
        )
        StudentAcademicEnrollment.objects.create(
            student=self.mca_stu,
            academic_class=self.mca_class_y1,
            roll_number="MCA01",
            status=StudentAcademicEnrollment.EnrollmentStatus.ENROLLED,
        )

        self.parent_mba_user = CustomUser.objects.create_user(
            username="parent_mba1",
            email="pmba1@chmm.edu",
            password="Password123!",
            role=CustomUser.Role.PARENT,
            account_status=CustomUser.AccountStatus.ACTIVE,
        )
        p_mba = ParentProfile.objects.create(user=self.parent_mba_user)
        ParentStudentLink.objects.create(parent=p_mba, student=self.mba_stu, is_primary_contact=True)

        self.parent_mca_user = CustomUser.objects.create_user(
            username="parent_mca1",
            email="pmca1@chmm.edu",
            password="Password123!",
            role=CustomUser.Role.PARENT,
            account_status=CustomUser.AccountStatus.ACTIVE,
        )
        p_mca = ParentProfile.objects.create(user=self.parent_mca_user)
        ParentStudentLink.objects.create(parent=p_mca, student=self.mca_stu, is_primary_contact=True)

    def test_single_pg_hod_holds_mba_and_mca_with_header_scoping(self):
        active_dept_ids = set(
            DepartmentHODAssignment.objects.filter(hod=self.pg_hod, is_active=True)
            .values_list("department_id", flat=True)
        )
        self.assertEqual(active_dept_ids, {self.mba_dept.id, self.mca_dept.id})

        client = APIClient()
        client.force_authenticate(user=self.pg_hod)

        # Switched to MBA -> MBA summary & MBA routes work cleanly
        sum_mba = client.get(
            "/api/v1/faculty/dashboard-summary/",
            HTTP_X_DEPARTMENT_ID=str(self.mba_dept.id),
        )
        self.assertEqual(sum_mba.status_code, 200)
        self.assertEqual(sum_mba.json()["department"]["code"], "MBA")
        self.assertEqual(sum_mba.json()["counts"]["students"], 1)
        self.assertEqual(
            {d["code"] for d in sum_mba.json()["managed_departments"]},
            {"MBA", "MCA"},
        )

        # Switched to MCA -> MCA summary & MCA routes work cleanly
        sum_mca = client.get(
            "/api/v1/faculty/dashboard-summary/",
            HTTP_X_DEPARTMENT_ID=str(self.mca_dept.id),
        )
        self.assertEqual(sum_mca.status_code, 200)
        self.assertEqual(sum_mca.json()["department"]["code"], "MCA")
        self.assertEqual(sum_mca.json()["counts"]["students"], 1)

        self.assertEqual(client.get("/api/pg/mba/schemes/").status_code, 200)
        self.assertEqual(client.get("/api/pg/mca/schemes/").status_code, 200)

        # Spoofing unauthorized UG CS department blocked
        spoof = client.get(
            "/api/v1/faculty/dashboard-summary/",
            HTTP_X_DEPARTMENT_ID=str(self.ug_dept.id),
        )
        self.assertEqual(spoof.status_code, 403)

        # UG CS HOD cannot touch PG MBA or PG MCA endpoints
        client.force_authenticate(user=self.ug_hod)
        self.assertEqual(client.get("/api/pg/mba/schemes/").status_code, 403)
        self.assertEqual(client.get("/api/pg/mca/schemes/").status_code, 403)

    def test_pg_timetable_crud_mix_teachers_rbac_and_student_filtering(self):
        client = APIClient()

        # 1. Single PG HOD schedules MBA Sem 3: MON P1 (Core), MON P2 (parallel FIN Major & HR Major), TUE P1 (MKT Minor)
        client.force_authenticate(user=self.pg_hod)
        r_core = client.post(
            "/api/pg/mba/timetable/",
            {
                "batch": "2025-27",
                "semester": 3,
                "day_of_week": "MON",
                "period_number": 1,
                "subject_id": self.mba_core.id,
                "paper_category": "CORE",
                "teacher_ids": [self.st2.id],
                "primary_teacher_id": self.st2.id,
                "room": "MBA-101",
            },
            format="json",
        )
        self.assertEqual(r_core.status_code, 200)

        r_fin = client.post(
            "/api/pg/mba/timetable/",
            {
                "batch": "2025-27",
                "semester": 3,
                "day_of_week": "MON",
                "period_number": 2,
                "subject_id": self.mba_fin_maj.id,
                "paper_category": "MAJOR",
                "teacher_ids": [self.st1.id],
                "primary_teacher_id": self.st1.id,
                "room": "MBA-FIN",
                "replace_period": False,
            },
            format="json",
        )
        self.assertEqual(r_fin.status_code, 200)

        r_hr = client.post(
            "/api/pg/mba/timetable/",
            {
                "batch": "2025-27",
                "semester": 3,
                "day_of_week": "MON",
                "period_number": 2,
                "subject_id": self.mba_hr_maj.id,
                "paper_category": "MAJOR",
                "teacher_ids": [self.st2.id],
                "primary_teacher_id": self.st2.id,
                "room": "MBA-HR",
                "replace_period": False,
            },
            format="json",
        )
        self.assertEqual(r_hr.status_code, 200)

        r_mkt = client.post(
            "/api/pg/mba/timetable/",
            {
                "batch": "2025-27",
                "semester": 3,
                "day_of_week": "TUE",
                "period_number": 1,
                "subject_id": self.mba_mkt_min.id,
                "paper_category": "MINOR",
                "teacher_ids": [self.st2.id],
                "primary_teacher_id": self.st2.id,
                "room": "MBA-MKT",
            },
            format="json",
        )
        self.assertEqual(r_mkt.status_code, 200)

        # 2. Same PG HOD schedules MCA Sem 1 MON P1 with Mix shared faculty [st1 (Primary), st2 (Co-teacher)]
        r_mca = client.post(
            "/api/pg/mca/timetable/",
            {
                "batch": "2025-27",
                "semester": 1,
                "day_of_week": "MON",
                "period_number": 1,
                "subject_id": self.mca_sub1.id,
                "paper_category": "CORE",
                "teacher_ids": [self.st1.id, self.st2.id],
                "primary_teacher_id": self.st1.id,
                "room": "MCA-LAB1",
            },
            format="json",
        )
        self.assertEqual(r_mca.status_code, 200)
        self.assertTrue(r_mca.json()["slot"]["is_shared"])

        # Double-booking teacher st1 on MCA Sem 1 MON P1 blocked cleanly
        r_clash = client.post(
            "/api/pg/mca/timetable/",
            {
                "batch": "2025-27",
                "semester": 1,
                "day_of_week": "MON",
                "period_number": 1,
                "subject_id": self.mca_sub2.id,
                "paper_category": "PRACTICAL",
                "teacher_ids": [self.st1.id],
                "replace_period": False,
            },
            format="json",
        )
        self.assertEqual(r_clash.status_code, 400)

        # Batch isolation: 2026-28 Sem 1 MCA must NOT show 2025-27 slots
        iso_res = client.get("/api/pg/mca/timetable/?batch=2026-28&semester=1")
        self.assertEqual(iso_res.status_code, 200)
        self.assertEqual(len(iso_res.json()["slots"]), 0)

        # 3. Mix Co-Teacher st2 AND Primary st1 BOTH see the shared MCA period in personal timetable
        for t_user in (self.st1_user, self.st2_user):
            client.force_authenticate(user=t_user)
            tt_mca = client.get("/api/pg/mca/timetable/?batch=2025-27&semester=1&scope=subject_teacher")
            self.assertEqual(tt_mca.status_code, 200)
            self.assertEqual([s["subject_code"] for s in tt_mca.json()["slots"]], ["MCA101"])
            self.assertFalse(tt_mca.json()["permissions"]["can_edit"])

        # 4. Principal read-only oversight (can read MBA & MCA; POST blocked 403)
        client.force_authenticate(user=self.principal)
        p_mba = client.get("/api/pg/mba/timetable/?batch=2025-27&semester=3")
        self.assertEqual(p_mba.status_code, 200)
        self.assertEqual(len(p_mba.json()["slots"]), 4)
        self.assertFalse(p_mba.json()["permissions"]["can_edit"])
        self.assertEqual(
            client.post("/api/pg/mba/timetable/", {"batch": "2025-27", "semester": 3}, format="json").status_code,
            403,
        )

        # 5. Class Teacher read-only view for MCA class
        client.force_authenticate(user=self.ct_mca_user)
        ct_res = client.get("/api/pg/mca/timetable/?batch=2025-27&semester=1&scope=class_teacher")
        self.assertEqual(ct_res.status_code, 200)
        self.assertEqual(len(ct_res.json()["slots"]), 1)
        self.assertFalse(ct_res.json()["permissions"]["can_edit"])

        # 6. MBA Student & Linked Parent see Common Core + FIN Major + MKT Minor, excluding HR Major!
        for mba_viewer in (self.mba_stu_user, self.parent_mba_user):
            client.force_authenticate(user=mba_viewer)
            res = client.get("/api/pg/mba/timetable/?batch=2025-27&semester=3")
            self.assertEqual(res.status_code, 200)
            codes = {s["subject_code"] for s in res.json()["slots"]}
            self.assertEqual(codes, {"MBA301", "FIN302", "MKT303"})
            self.assertNotIn("HR302", codes)

        # 7. MCA Student & Linked Parent see full MCA batch/semester timetable; Parent IDOR on MBA child -> 403
        for mca_viewer in (self.mca_stu_user, self.parent_mca_user):
            client.force_authenticate(user=mca_viewer)
            res = client.get("/api/pg/mca/timetable/?batch=2025-27&semester=1")
            self.assertEqual(res.status_code, 200)
            self.assertEqual({s["subject_code"] for s in res.json()["slots"]}, {"MCA101"})

        client.force_authenticate(user=self.parent_mca_user)
        idor_res = client.get(f"/api/pg/mba/timetable/?student_id={self.mba_stu.id}&semester=3")
        self.assertEqual(idor_res.status_code, 403)

    def test_pg_timetable_default_six_periods_and_add_period_7_plus(self):
        client = APIClient()
        client.force_authenticate(user=self.pg_hod)

        # Both MBA & MCA default to 6 periods per day (Periods 1..6)
        mba_init = client.get("/api/pg/mba/timetable/?batch=2025-27&semester=3")
        self.assertEqual(mba_init.status_code, 200)
        self.assertEqual([p["period_number"] for p in mba_init.json()["periods"]], [1, 2, 3, 4, 5, 6])

        mca_init = client.get("/api/pg/mca/timetable/?batch=2025-27&semester=1")
        self.assertEqual(mca_init.status_code, 200)
        self.assertEqual([p["period_number"] for p in mca_init.json()["periods"]], [1, 2, 3, 4, 5, 6])

        # HOD adds Period 7 (16:15 - 17:05) for MCA Sem 1 with Mix faculty [st1, st2]
        add_p7 = client.post(
            "/api/pg/mca/timetable/",
            {
                "batch": "2025-27",
                "semester": 1,
                "day_of_week": "WED",
                "period_number": 7,
                "start_time": "16:15",
                "end_time": "17:05",
                "subject_id": self.mca_sub2.id,
                "paper_category": "PRACTICAL",
                "teacher_ids": [self.st1.id, self.st2.id],
                "primary_teacher_id": self.st1.id,
                "room": "MCA-LAB2",
            },
            format="json",
        )
        self.assertEqual(add_p7.status_code, 200)
        self.assertEqual(add_p7.json()["slot"]["period_number"], 7)
        self.assertEqual(add_p7.json()["slot"]["time_range"], "16:15 - 17:05")

        # Principal, Class Teacher, Subject Teachers (Primary & Mix), Student, Parent all see Period 7
        for viewer, url in [
            (self.principal, "/api/pg/mca/timetable/?batch=2025-27&semester=1"),
            (self.ct_mca_user, "/api/pg/mca/timetable/?batch=2025-27&semester=1&scope=class_teacher"),
            (self.st1_user, "/api/pg/mca/timetable/?batch=2025-27&semester=1&scope=subject_teacher"),
            (self.st2_user, "/api/pg/mca/timetable/?batch=2025-27&semester=1&scope=subject_teacher"),
            (self.mca_stu_user, "/api/pg/mca/timetable/?batch=2025-27&semester=1"),
            (self.parent_mca_user, "/api/pg/mca/timetable/?batch=2025-27&semester=1"),
        ]:
            client.force_authenticate(user=viewer)
            res = client.get(url)
            self.assertEqual(res.status_code, 200)
            p_nums = [p["period_number"] for p in res.json()["periods"]]
            self.assertIn(7, p_nums)
            p7_slots = [s for s in res.json()["slots"] if s["period_number"] == 7]
            self.assertEqual(len(p7_slots), 1)
            self.assertEqual(p7_slots[0]["subject_code"], "MCA102")
            self.assertEqual(p7_slots[0]["time_range"], "16:15 - 17:05")

        # HOD adds Period 7 (FIN Major) & HR Major (P7) to MBA Sem 3 -> Student sees ONLY registered FIN Major
        client.force_authenticate(user=self.pg_hod)
        client.post(
            "/api/pg/mba/timetable/",
            {
                "batch": "2025-27",
                "semester": 3,
                "day_of_week": "THU",
                "period_number": 7,
                "start_time": "16:15",
                "end_time": "17:05",
                "subject_id": self.mba_fin_maj.id,
                "paper_category": "MAJOR",
                "teacher_ids": [self.st1.id],
                "replace_period": False,
            },
            format="json",
        )
        client.post(
            "/api/pg/mba/timetable/",
            {
                "batch": "2025-27",
                "semester": 3,
                "day_of_week": "THU",
                "period_number": 7,
                "start_time": "16:15",
                "end_time": "17:05",
                "subject_id": self.mba_hr_maj.id,
                "paper_category": "MAJOR",
                "teacher_ids": [self.st2.id],
                "replace_period": False,
            },
            format="json",
        )
        client.force_authenticate(user=self.mba_stu_user)
        mba_stu_res = client.get("/api/pg/mba/timetable/?batch=2025-27&semester=3")
        self.assertEqual(mba_stu_res.status_code, 200)
        p7_mba_codes = {s["subject_code"] for s in mba_stu_res.json()["slots"] if s["period_number"] == 7}
        self.assertEqual(p7_mba_codes, {"FIN302"})

        # Default Period <= 6 cannot be bulk-deleted as a column; extra Period 7 CAN be removed cleanly
        client.force_authenticate(user=self.pg_hod)
        bad_del = client.delete("/api/pg/mca/timetable/?batch=2025-27&semester=1&period_number=6")
        self.assertEqual(bad_del.status_code, 400)

        del_p7 = client.delete("/api/pg/mca/timetable/?batch=2025-27&semester=1&period_number=7")
        self.assertEqual(del_p7.status_code, 200)
        mca_after = client.get("/api/pg/mca/timetable/?batch=2025-27&semester=1")
        self.assertEqual([p["period_number"] for p in mca_after.json()["periods"]], [1, 2, 3, 4, 5, 6])
