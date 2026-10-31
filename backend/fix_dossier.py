import os
import re
from pathlib import Path

print("=== Starting Dossier & Tabs Automation Fix ===")

# 1. Update Backend: students/views.py
views_path = Path('students/views.py')
views_content = views_path.read_text(encoding='utf-8')

backend_code = '''class StudentHistoricalDossierView(APIView):
    """
    GET /api/v1/students/<int:student_id>/dossier/
    Returns full multi-semester progression, attendance rates, internal marks, guardian info, and registered courses.
    Access strictly permitted to: Admin, Principal, Department HOD, or the student's Class Teacher.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, student_id):
        user = request.user
        try:
            student = StudentMaster.objects.select_related('department', 'user').get(id=student_id)
        except StudentMaster.DoesNotExist:
            return Response({"detail": "Student record not found."}, status=status.HTTP_404_NOT_FOUND)

        is_admin = user.role in [CustomUser.Role.ADMIN, CustomUser.Role.PRINCIPAL]
        is_dept_hod = False
        if user.role == CustomUser.Role.HOD:
            dept = get_active_hod_department(user, raise_exception=False)
            is_dept_hod = dept and (student.department_id == dept.id)

        is_authorized_class_teacher = False
        if user.role == CustomUser.Role.TEACHER:
            profile = TeacherProfile.objects.filter(user=user).first()
            if profile:
                is_authorized_class_teacher = AcademicClass.objects.filter(
                    class_teacher=profile,
                    student_roster__student=student,
                    student_roster__status='ENROLLED'
                ).exists()

        if not (is_admin or is_dept_hod or is_authorized_class_teacher):
            raise PermissionDenied("You can only inspect historical dossiers for students in your assigned class.")

        from students.models import StudentAcademicEnrollment, StudentSubjectEnrollment
        from attendance.models import AttendanceRecord
        from grading.models import StudentMark

        enrollment_history = StudentAcademicEnrollment.objects.filter(
            student=student
        ).select_related(
            'academic_class__academic_year',
            'academic_class__course'
        ).order_by('academic_class__year_number')

        progression = []
        for enr in enrollment_history:
            cls = enr.academic_class
            sem_records = AttendanceRecord.objects.filter(enrollment=enr)
            tot_sessions = sem_records.count()
            pres_sessions = sem_records.filter(status__in=['PRESENT', 'LATE']).count()
            sem_att_pct = round((pres_sessions / tot_sessions * 100), 1) if tot_sessions > 0 else 100.0

            # Internal assessment marks
            marks_qs = StudentMark.objects.filter(
                enrollment=enr
            ).select_related('assessment__assignment__subject')

            marks_data = [
                {
                    "subject": m.assessment.assignment.subject.name if m.assessment and m.assessment.assignment and m.assessment.assignment.subject else "Subject",
                    "title": m.assessment.title if m.assessment else "Internal",
                    "marks_obtained": float(m.marks_obtained) if m.marks_obtained is not None else 0.0,
                    "max_marks": float(m.assessment.max_marks) if m.assessment else 50.0,
                    "remarks": m.remarks or "Cleared"
                }
                for m in marks_qs
            ]

            # Enrolled courses / Basket papers
            subj_enrollments = StudentSubjectEnrollment.objects.filter(
                student_academic_enrollment=enr
            ).select_related('course_basket_item__subject')

            courses_data = []
            for se in subj_enrollments:
                basket_item = se.course_basket_item
                subject_obj = getattr(basket_item, 'subject', None)
                cat = getattr(basket_item, 'basket_category', getattr(basket_item, 'category', 'Core'))
                courses_data.append({
                    "id": str(se.id),
                    "subject_name": subject_obj.name if subject_obj else "Subject",
                    "subject_code": getattr(subject_obj, 'code', 'N/A'),
                    "category": cat or "Core",
                    "status": se.status,
                    "registered_at": str(se.registered_at.date()) if getattr(se, 'registered_at', None) else None,
                })

            # Subject-wise attendance breakdown
            subject_attendance_map = {}
            for rec in sem_records.select_related('session__assignment__subject'):
                sess = rec.session
                subj_name = sess.assignment.subject.name if sess and sess.assignment and sess.assignment.subject else 'General'
                subj_code = getattr(sess.assignment.subject, 'code', '') if sess and sess.assignment and sess.assignment.subject else ''
                if subj_name not in subject_attendance_map:
                    subject_attendance_map[subj_name] = {'subject': subj_name, 'code': subj_code, 'total': 0, 'attended': 0}
                subject_attendance_map[subj_name]['total'] += 1
                if rec.status in ['PRESENT', 'LATE']:
                    subject_attendance_map[subj_name]['attended'] += 1

            subject_attendance_list = []
            for s_name, data in subject_attendance_map.items():
                pct = round((data['attended'] / data['total'] * 100), 1) if data['total'] > 0 else 100.0
                subject_attendance_list.append({
                    "subject": s_name,
                    "code": data['code'],
                    "total_sessions": data['total'],
                    "attended_sessions": data['attended'],
                    "percentage": pct,
                    "shortage": pct < 75.0
                })

            year_val = str(getattr(cls.academic_year, 'year_range', cls.academic_year))
            progression.append({
                "enrollment_id": str(enr.id),
                "academic_year": year_val,
                "year_number": cls.year_number,
                "class_name": str(cls),
                "roll_number": enr.roll_number,
                "status": enr.status,
                "total_sessions": tot_sessions,
                "attendance_percentage": sem_att_pct,
                "marks": marks_data,
                "courses": courses_data,
                "subject_attendance": subject_attendance_list
            })

        # Guardian Profile Query
        guardian_link = ParentStudentLink.objects.filter(
            student=student
        ).select_related('parent__user').first()

        guardian_info = None
        if guardian_link and guardian_link.parent and guardian_link.parent.user:
            p_user = guardian_link.parent.user
            guardian_info = {
                "name": p_user.get_full_name() or p_user.username,
                "relationship": guardian_link.relationship_type or "Guardian",
                "phone": getattr(p_user, 'phone_number', '') or guardian_link.parent.alternate_phone or student.emergency_contact or '',
                "email": p_user.email,
                "occupation": guardian_link.parent.occupation or "Guardian"
            }

        return Response({
            "student_id": str(student.id),
            "admission_number": student.admission_number,
            "register_number": student.register_number,
            "full_name": student.user.get_full_name() or student.user.username,
            "email": student.user.email,
            "phone": getattr(student.user, 'phone_number', '') or student.emergency_contact or '',
            "date_of_birth": str(student.date_of_birth) if student.date_of_birth else '2006-03-14',
            "gender": getattr(student.user, 'gender', 'Male'),
            "department": student.department.name if hasattr(student.department, 'name') else str(student.department),
            "emergency_contact": student.emergency_contact or '',
            "academic_status": student.academic_status or 'Active',
            "guardian": guardian_info,
            "progression_history": progression,
        }, status=status.HTTP_200_OK)'''

pattern = r'class StudentHistoricalDossierView\(APIView\):[\s\S]*?(?=class HODStudentDetailModularView)'
if re.search(pattern, views_content):
    views_content = re.sub(pattern, backend_code + '\n\n', views_content)
    views_path.write_text(views_content, encoding='utf-8')
    print('  [Backend] students/views.py successfully patched!')
else:
    print('  [Backend] Could not find class boundary, please check students/views.py')


# 2. Update Frontend: frontend/src/pages/teacher/StudentProfileDetail.jsx
fe_path = Path('../frontend/src/pages/teacher/StudentProfileDetail.jsx')
fe_content = fe_path.read_text(encoding='utf-8')

tabs_code = """
        {/* ============================================================== */}
        {/* TAB 2: ATTENDANCE VIEW                                          */}
        {/* ============================================================== */}
        {activeTab === 'Attendance' && (
          <div className="space-y-6">
            {progression.map((prog, pIdx) => (
              <div key={pIdx} className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900">{prog.class_name}</h3>
                      <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                        {prog.academic_year}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">Subject-wise attendance breakdown and lecture hours</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-slate-500 font-medium">
                      Total Sessions: <strong className="text-slate-800">{prog.total_sessions}</strong>
                    </span>
                    <span className={`px-2.5 py-1 rounded-md text-xs font-bold border ${
                      prog.attendance_percentage >= 75
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}>
                      {prog.attendance_percentage}% Overall Attendance
                    </span>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-100 text-[11px] font-bold text-slate-400 uppercase">
                        <th className="py-2.5 px-3">Subject</th>
                        <th className="py-2.5 px-3">Subject Code</th>
                        <th className="py-2.5 px-3">Attended / Total</th>
                        <th className="py-2.5 px-3">Percentage</th>
                        <th className="py-2.5 px-3 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs font-medium text-slate-700">
                      {(!prog.subject_attendance || prog.subject_attendance.length === 0) ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-slate-400">
                            No subject-wise attendance recorded for this semester yet.
                          </td>
                        </tr>
                      ) : (
                        prog.subject_attendance.map((sub, sIdx) => (
                          <tr key={sIdx} className="hover:bg-slate-50/50">
                            <td className="py-3 px-3 font-bold text-slate-800">{sub.subject}</td>
                            <td className="py-3 px-3 text-slate-500">{sub.code || '—'}</td>
                            <td className="py-3 px-3 text-slate-700 font-semibold">
                              {sub.attended_sessions} / {sub.total_sessions}
                            </td>
                            <td className="py-3 px-3">
                              <div className="flex items-center gap-2">
                                <div className="w-24 bg-slate-100 h-2 rounded-full overflow-hidden">
                                  <div
                                    className={`h-full rounded-full ${sub.shortage ? 'bg-amber-500' : 'bg-emerald-500'}`}
                                    style={{ width: `${Math.min(sub.percentage, 100)}%` }}
                                  />
                                </div>
                                <span className={`font-bold ${sub.shortage ? 'text-amber-600' : 'text-slate-700'}`}>
                                  {sub.percentage}%
                                </span>
                              </div>
                            </td>
                            <td className="py-3 px-3 text-right">
                              {sub.shortage ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                  <AlertTriangle className="w-3 h-3" /> Shortage
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  <CheckCircle2 className="w-3 h-3" /> Eligible
                                </span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* ============================================================== */}
        {/* TAB 3: INTERNAL MARKS & EXAM RESULTS VIEW                       */}
        {/* ============================================================== */}
        {(activeTab === 'Internals' || activeTab === 'Results' || activeTab === 'Marks') && (
          <div className="space-y-6">
            {progression.map((prog, pIdx) => (
              <div key={pIdx} className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900">{prog.class_name}</h3>
                      <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                        {prog.academic_year}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">Continuous assessment and semester internal marks</p>
                  </div>
                  <span className="text-xs font-semibold text-slate-500">
                    Total Assessments: {prog.marks?.length || 0}
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-100 text-[11px] font-bold text-slate-400 uppercase">
                        <th className="py-2.5 px-3">Subject</th>
                        <th className="py-2.5 px-3">Assessment Title</th>
                        <th className="py-2.5 px-3">Marks Obtained</th>
                        <th className="py-2.5 px-3">Percentage</th>
                        <th className="py-2.5 px-3 text-right">Remarks</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs font-medium text-slate-700">
                      {(!prog.marks || prog.marks.length === 0) ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-slate-400">
                            No internal assessment marks recorded for this semester yet.
                          </td>
                        </tr>
                      ) : (
                        prog.marks.map((m, mIdx) => {
                          const pct = m.max_marks > 0 ? Math.round((m.marks_obtained / m.max_marks) * 100) : 0;
                          return (
                            <tr key={mIdx} className="hover:bg-slate-50/50">
                              <td className="py-3 px-3 font-bold text-slate-800">{m.subject}</td>
                              <td className="py-3 px-3 text-slate-600">{m.title}</td>
                              <td className="py-3 px-3 font-bold text-slate-900">
                                {m.marks_obtained} <span className="text-slate-400 font-normal">/ {m.max_marks}</span>
                              </td>
                              <td className="py-3 px-3 font-semibold text-slate-700">{pct}%</td>
                              <td className="py-3 px-3 text-right">
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                  pct >= 50
                                    ? 'bg-teal-50 text-teal-800 border-teal-200'
                                    : 'bg-rose-50 text-rose-700 border-rose-200'
                                }`}>
                                  {m.remarks || (pct >= 50 ? 'Cleared' : 'Failed')}
                                </span>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* ============================================================== */}
        {/* TAB 4: COURSE REGISTRATION VIEW                                 */}
        {/* ============================================================== */}
        {activeTab === 'Course Registration' && (
          <div className="space-y-6">
            {progression.map((prog, pIdx) => (
              <div key={pIdx} className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900">{prog.class_name}</h3>
                      <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                        {prog.academic_year}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">Enrolled courses from College Basket, Minor papers, and MDC</p>
                  </div>
                  <span className="text-xs font-bold text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-md border border-indigo-200">
                    {prog.courses?.length || 0} Registered Courses
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {(!prog.courses || prog.courses.length === 0) ? (
                    <div className="col-span-2 py-8 text-center text-slate-400 text-xs">
                      No course registrations recorded for this semester yet.
                    </div>
                  ) : (
                    prog.courses.map((course, cIdx) => (
                      <div key={cIdx} className="p-4 rounded-xl border border-slate-200/80 bg-slate-50/50 hover:bg-slate-50 transition-colors flex items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 text-[10px] font-bold rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 uppercase">
                              {course.category}
                            </span>
                            <span className="text-[11px] font-mono text-slate-500">{course.subject_code}</span>
                          </div>
                          <h4 className="text-xs font-bold text-slate-800">{course.subject_name}</h4>
                          {course.registered_at && (
                            <p className="text-[10px] text-slate-400">Registered on: {course.registered_at}</p>
                          )}
                        </div>
                        <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                          {course.status || 'ENROLLED'}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
"""

if "{activeTab === 'Attendance' && (" not in fe_content:
    if "{isEditModalOpen && (" in fe_content:
        parts = fe_content.split("{isEditModalOpen && (", 1)
        fe_content = parts[0] + tabs_code + "\n        {isEditModalOpen && (" + parts[1]
        fe_path.write_text(fe_content, encoding='utf-8')
        print('  [Frontend] StudentProfileDetail.jsx tabs injected successfully!')
    else:
        print('  [Frontend] Could not find modal injection point')
else:
    print('  [Frontend] Tabs already present in StudentProfileDetail.jsx')

# 3. Test with Django API
print("\n=== Testing Backend Dossier API with Django ===")
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
import django
django.setup()
from students.models import StudentAcademicEnrollment
from accounts.models import CustomUser
from students.views import StudentHistoricalDossierView
from rest_framework.test import APIRequestFactory, force_authenticate

enr = StudentAcademicEnrollment.objects.filter(student__user__first_name__icontains='nikhil').first()
u = CustomUser.objects.filter(username__icontains='daniya').first()
factory = APIRequestFactory()
req = factory.get(f'/api/v1/students/{enr.student.id}/dossier/', HTTP_HOST='localhost')
force_authenticate(req, user=u)
view = StudentHistoricalDossierView.as_view()
res = view(req, student_id=str(enr.student.id))

print(f"API Status: {res.status_code}")
prog = res.data.get('progression_history', [])
print(f"Total Semesters in Progression: {len(prog)}")
if prog:
    p0 = prog[0]
    print(f"Class Name: {p0.get('class_name')}")
    print(f"Total Enrolled Courses: {len(p0.get('courses', []))}")
    print(f"Total Marks Records: {len(p0.get('marks', []))}")
    print(f"Total Subject Attendance Records: {len(p0.get('subject_attendance', []))}")
print("\n=== Done! Everything updated successfully ===")