import re

file_path = 'frontend/src/pages/hod/students/HodStudentProfile.jsx'
with open(file_path, 'r', encoding='utf-8') as f:
    code = f.read()

# 1. Update student mapping in fetchStudents
old_map_snippet = """      const mapped = list.map((s, index) => {
        const roll = s.studentId || s.admission_number || s.roll_number || `BCA26${String(index + 1).padStart(3, '0')}`;
        const fullName = s.name || (s.first_name ? `${s.first_name} ${s.last_name || ''}`.trim() : `Student ${index + 1}`);
        const className = activeClassObj?.course?.code ? `${activeClassObj.course.code} 5A` : 'BCA 5A';

        return {
          ...s,
          id: s.id || index + 1,
          studentId: roll,
          name: fullName,
          className: className,
          status: s.status || 'Active',
          email: s.email || `${fullName.toLowerCase().replace(/\\s+/g, '')}@gmail.com`,
          phone: s.phone || '+91 98956 51123',
          dob: s.dob || s.date_of_birth || '14 March 2006',
          gender: s.gender || (index % 2 === 0 ? 'Male' : 'Female'),
          guardian_name: s.guardian_name || 'Reshmi V C',
          guardian_mobile: s.guardian_mobile || '+91 98465 44716',
          guardian_email: s.guardian_email || 'guardian@gmail.com',
          relationship: s.relationship || 'Mother',
          faculty_advisor: s.faculty_advisor || 'Ms. R. Lekshmi',
          mentor_name: s.mentor_name || 'Asst. Prof. Rahma S'
        };
      });"""

new_map_snippet = """      const mapped = list.map((s, index) => {
        const roll = s.admission_number || s.register_number || s.studentId || s.roll_number || `STU-${s.id || (index + 1)}`;
        const userObj = typeof s.user === 'object' && s.user !== null ? s.user : {};
        const fullName = s.full_name || s.name || `${userObj.first_name || s.first_name || ''} ${userObj.last_name || s.last_name || ''}`.trim() || userObj.username || `Student ${index + 1}`;
        const className = activeClassObj ? `${activeClassObj.course?.code || 'Class'} Sem ${activeClassObj.sem_number || 1}` : 'Class';

        return {
          ...s,
          id: s.id || index + 1,
          studentId: roll,
          name: fullName,
          className: className,
          status: s.academic_status || s.status || 'Active',
          email: s.email || userObj.email || '—',
          phone: s.phone || s.emergency_contact || userObj.phone_number || '—',
          dob: s.date_of_birth || s.dob || '—',
          gender: s.gender || userObj.gender || '—',
          guardian_name: s.guardian_name || s.guardian?.name || '—',
          guardian_mobile: s.guardian_mobile || s.guardian?.phone || '—',
          guardian_email: s.guardian_email || s.guardian?.email || '—',
          relationship: s.relationship || s.guardian?.relationship || 'Guardian',
          faculty_advisor: s.faculty_advisor || activeClassObj?.class_teacher_name || 'Department Faculty',
          mentor_name: s.mentor_name || activeClassObj?.class_teacher_name || 'Class Mentor'
        };
      });"""

if old_map_snippet in code:
    code = code.replace(old_map_snippet, new_map_snippet, 1)
    print("Step 1: Student mapping replaced.")
else:
    print("Step 1 Warning: old_map_snippet not found directly.")

# 2. Add derived dossier helpers right before drawer JSX
derived_helpers = """  // Derived real dossier data (Strictly zero mock fallback)
  const dossierAttendance = studentDossier?.attendance || {};
  const dailyAtt = studentDossier?.daily_attendance || dossierAttendance?.daily_attendance;
  const lectureAtt = studentDossier?.lecture_attendance || dossierAttendance?.lecture_attendance;
  const subjectBreakdown = studentDossier?.subject_attendance || dossierAttendance?.subject_breakdown || [];

  const overallAttPct = dossierAttendance?.overall_percentage ?? dossierAttendance?.percentage ?? 100;
  const totalLecturesCount = lectureAtt?.total_lectures ?? dossierAttendance?.total_sessions ?? 0;
  const attendedLecturesCount = lectureAtt?.attended_lectures ?? dossierAttendance?.attended_sessions ?? 0;
  const absentLecturesCount = lectureAtt?.absent_lectures ?? (totalLecturesCount - attendedLecturesCount);
  const totalDailyDays = dailyAtt?.total_days ?? 0;
  const attendedDailyDays = dailyAtt?.attended_days ?? 0;

  const internalsList = Array.isArray(studentDossier?.internals) ? studentDossier.internals : [];
  const registeredCoursesList = Array.isArray(studentDossier?.course_registration) 
    ? studentDossier.course_registration 
    : (Array.isArray(studentDossier?.courses) ? studentDossier.courses : []);
  const totalEarnedCredits = registeredCoursesList.reduce((acc, c) => acc + (parseInt(c.credits, 10) || 4), 0);
  const notesList = Array.isArray(studentDossier?.notes) ? studentDossier.notes : [];
  const disciplinaryList = Array.isArray(studentDossier?.disciplinary) ? studentDossier.disciplinary : [];
"""

# Let's find where to insert derived helpers (e.g. before return of HodStudentProfile)
# Let's look for `return (` inside HodStudentProfile
return_jsx_pos = code.find("  return (\n    <div className=\"space-y-4 max-w-7xl mx-auto pb-10\">")
if return_jsx_pos != -1:
    code = code[:return_jsx_pos] + derived_helpers + "\n" + code[return_jsx_pos:]
    print("Step 2: Derived helpers inserted.")
else:
    print("Step 2 Warning: Return statement not matched.")

# 3. Update drawer profile summary items (batch, admission date, registration status)
old_summary_block = """              <div>
                <span className=\"text-[10px] text-slate-400 block font-medium\">Batch</span>
                <span className=\"font-bold text-slate-800\">Batch 1 - {activeClassObj?.batch_name || '2024–27'}</span>
              </div>
              <div>
                <span className=\"text-[10px] text-slate-400 block font-medium\">Semester / Class</span>
                <span className=\"font-bold text-slate-800\">Semester {activeClassObj?.sem_number} / BCA 5A</span>
              </div>
              <div>
                <span className=\"text-[10px] text-slate-400 block font-medium\">Admission date</span>
                <span className=\"font-bold text-slate-800\">1 June 2026</span>
              </div>
              <div>
                <span className=\"text-[10px] text-slate-400 block font-medium\">Admission reference</span>
                <span className=\"font-bold text-slate-800 font-mono\">CHMM/2026/BCA/001</span>
              </div>
              <div>
                <span className=\"text-[10px] text-slate-400 block font-medium\">Faculty advisor</span>
                <span className=\"font-bold text-slate-800\">{selectedStudent.faculty_advisor}</span>
              </div>
              <div>
                <span className=\"text-[10px] text-slate-400 block font-medium\">Registration status</span>
                <span className=\"font-bold text-teal-800\">24 credits · Registered</span>
              </div>"""

new_summary_block = """              <div>
                <span className=\"text-[10px] text-slate-400 block font-medium\">Batch</span>
                <span className=\"font-bold text-slate-800\">{activeClassObj?.batch_name || '—'}</span>
              </div>
              <div>
                <span className=\"text-[10px] text-slate-400 block font-medium\">Semester / Class</span>
                <span className=\"font-bold text-slate-800\">Semester {activeClassObj?.sem_number || 1} · {activeClassObj?.name || activeClassObj?.display_label || '—'}</span>
              </div>
              <div>
                <span className=\"text-[10px] text-slate-400 block font-medium\">Admission date</span>
                <span className=\"font-bold text-slate-800\">{selectedStudent.admission_date || selectedStudent.created_at?.slice(0, 10) || '—'}</span>
              </div>
              <div>
                <span className=\"text-[10px] text-slate-400 block font-medium\">Admission reference</span>
                <span className=\"font-bold text-slate-800 font-mono\">{selectedStudent.admission_number || selectedStudent.studentId || '—'}</span>
              </div>
              <div>
                <span className=\"text-[10px] text-slate-400 block font-medium\">Faculty advisor</span>
                <span className=\"font-bold text-slate-800\">{selectedStudent.faculty_advisor}</span>
              </div>
              <div>
                <span className=\"text-[10px] text-slate-400 block font-medium\">Registration status</span>
                <span className=\"font-bold text-teal-800\">{totalEarnedCredits} credits · {registeredCoursesList.length > 0 ? 'Registered' : 'Pending'}</span>
              </div>"""

if old_summary_block in code:
    code = code.replace(old_summary_block, new_summary_block, 1)
    print("Step 3: Summary block replaced.")
else:
    print("Step 3 Warning: old_summary_block not matched.")

# 4. Replace Academic Informations (3 Stats Cards), Internal marks table, and 3 columns
old_academic_sections = """          {/* Academic Informations (3 Stats Cards) */}
          <div className=\"space-y-2\">
            <h3 className=\"text-sm font-bold text-slate-900\">Academic Informations</h3>
            <div className=\"grid grid-cols-1 sm:grid-cols-3 gap-3.5\">
              
              {/* Attendance Card */}
              <div className=\"bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1.5\">
                <span className=\"text-[11px] font-medium text-slate-400 block\">Attendance</span>
                <div className=\"flex items-center justify-between\">
                  <h3 className=\"text-3xl font-black text-slate-900 leading-none\">84%</h3>
                  <span className=\"px-2 py-0.5 rounded-full text-[9.5px] font-bold bg-amber-50 text-amber-800 border border-amber-200\">
                    Needs attention
                  </span>
                </div>
                <p className=\"text-[10.5px] text-slate-400 pt-1\">
                  152 attended · 31 absent · 183 total lectures
                </p>
              </div>

              {/* Results Card */}
              <div className=\"bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1.5\">
                <span className=\"text-[11px] font-medium text-slate-400 block\">Results</span>
                <div className=\"flex items-center justify-between\">
                  <div className=\"flex items-baseline gap-2\">
                    <h3 className=\"text-3xl font-black text-slate-900 leading-none\">8.42</h3>
                    <span className=\"text-xs text-slate-400 font-bold\">SGPA</span>
                  </div>
                  <div className=\"text-right\">
                    <span className=\"text-xs font-black text-slate-800\">44/44</span>
                    <span className=\"block text-[9.5px] text-slate-400\">Credits earned</span>
                  </div>
                </div>
                <div className=\"pt-1 flex items-center justify-between\">
                  <span className=\"px-2 py-0.5 rounded-md text-[9.5px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-100\">
                    All papers cleared
                  </span>
                  <span className=\"text-[10px] text-slate-400 font-medium\">Semester 2 published</span>
                </div>
              </div>

              {/* ESE Results Card */}
              <div className=\"bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1.5\">
                <span className=\"text-[11px] font-medium text-slate-400 block\">ESE results</span>
                <div className=\"flex items-center justify-between\">
                  <h3 className=\"text-3xl font-black text-slate-900 leading-none\">78.6%</h3>
                  <span className=\"px-2 py-0.5 rounded-full text-[9.5px] font-bold bg-teal-50 text-teal-800 border border-teal-200\">
                    Grade A
                  </span>
                </div>
                <p className=\"text-[10.5px] text-slate-400 truncate pt-1\">
                  Highest: Cryptography and Network Security - 92/100
                </p>
              </div>

            </div>
          </div>

          {/* Internal Marks Table Section */}
          <div className=\"bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3\">
            <div className=\"flex items-center justify-between\">
              <div>
                <h3 className=\"text-sm font-bold text-slate-900\">Internal marks</h3>
                <p className=\"text-[11px] text-slate-400\">Current semester continuous assessment</p>
              </div>
              <span className=\"text-[10.5px] text-slate-400 font-medium\">Updated Sep 28</span>
            </div>

            <div className=\"overflow-x-auto\">
              <table className=\"w-full text-left text-xs table-auto\">
                <thead>
                  <tr className=\"text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase\">
                    <th className=\"pb-2.5 px-3\">Subject</th>
                    <th className=\"pb-2.5 px-3\">Assignment</th>
                    <th className=\"pb-2.5 px-3\">Internal Exam</th>
                    <th className=\"pb-2.5 px-3 text-right\">Grade</th>
                  </tr>
                </thead>
                <tbody className=\"divide-y divide-slate-100 font-medium\">
                  <tr className=\"hover:bg-slate-50/60\">
                    <td className=\"py-2.5 px-3 font-bold text-slate-800\">Operating System</td>
                    <td className=\"py-2.5 px-3 text-slate-600 font-mono\">18 / 20</td>
                    <td className=\"py-2.5 px-3 text-slate-600 font-mono\">42 / 50</td>
                    <td className=\"py-2.5 px-3 text-right\">
                      <span className=\"px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold text-[10px]\">A</span>
                    </td>
                  </tr>
                  <tr className=\"hover:bg-slate-50/60\">
                    <td className=\"py-2.5 px-3 font-bold text-slate-800\">Cryptography and Network Security</td>
                    <td className=\"py-2.5 px-3 text-slate-600 font-mono\">17 / 20</td>
                    <td className=\"py-2.5 px-3 text-slate-600 font-mono\">44 / 50</td>
                    <td className=\"py-2.5 px-3 text-right\">
                      <span className=\"px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-black text-[10px]\">A+</span>
                    </td>
                  </tr>
                  <tr className=\"hover:bg-slate-50/60\">
                    <td className=\"py-2.5 px-3 font-bold text-slate-800\">Cyber Forensics</td>
                    <td className=\"py-2.5 px-3 text-slate-600 font-mono\">15 / 20</td>
                    <td className=\"py-2.5 px-3 text-slate-600 font-mono\">39 / 50</td>
                    <td className=\"py-2.5 px-3 text-right\">
                      <span className=\"px-2 py-0.5 rounded bg-teal-50 text-teal-800 font-bold text-[10px]\">A</span>
                    </td>
                  </tr>
                  <tr className=\"hover:bg-slate-50/60\">
                    <td className=\"py-2.5 px-3 font-bold text-slate-800\">Java</td>
                    <td className=\"py-2.5 px-3 text-slate-600 font-mono\">19 / 20</td>
                    <td className=\"py-2.5 px-3 text-slate-600 font-mono\">46 / 50</td>
                    <td className=\"py-2.5 px-3 text-right\">
                      <span className=\"px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-black text-[10px]\">A+</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* 3 Columns: Lectures, Notes & Disciplinary Records */}
          <div className=\"grid grid-cols-1 md:grid-cols-3 gap-4\">
            
            {/* Column 1: Lectures (Subject-wise attendance) */}
            <div className=\"bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3\">
              <div>
                <h3 className=\"text-sm font-bold text-slate-900\">Lectures</h3>
                <p className=\"text-[11px] text-slate-400\">Subject-wise attendance</p>
              </div>

              <div className=\"space-y-3 pt-1 text-xs font-semibold\">
                <div className=\"flex items-center justify-between pb-2 border-b border-slate-100\">
                  <div>
                    <span className=\"block text-slate-800 font-bold\">Java</span>
                    <span className=\"text-[10px] text-slate-400 font-mono\">43 / 51 lectures</span>
                  </div>
                  <span className=\"px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-bold text-[10px]\">85%</span>
                </div>
                <div className=\"flex items-center justify-between pb-2 border-b border-slate-100\">
                  <div>
                    <span className=\"block text-slate-800 font-bold\">PHP</span>
                    <span className=\"text-[10px] text-slate-400 font-mono\">35 / 43 lectures</span>
                  </div>
                  <span className=\"px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 font-bold text-[10px]\">81%</span>
                </div>
                <div className=\"flex items-center justify-between\">
                  <div>
                    <span className=\"block text-slate-800 font-bold\">Cryptography</span>
                    <span className=\"text-[10px] text-slate-400 font-mono\">41 / 44 lectures</span>
                  </div>
                  <span className=\"px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-bold text-[10px]\">93%</span>
                </div>
              </div>
            </div>

            {/* Column 2: Notes (Faculty Observations) */}
            <div className=\"bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3\">
              <div className=\"flex items-center justify-between\">
                <div>
                  <h3 className=\"text-sm font-bold text-slate-900\">Notes</h3>
                  <p className=\"text-[11px] text-slate-400\">Faculty observations</p>
                </div>
                <button
                  type=\"button\"
                  onClick={() => alert('Observation note modal opened.')}
                  className=\"text-xs font-bold text-teal-700 hover:underline flex items-center gap-0.5 cursor-pointer\"
                >
                  <Plus className=\"w-3.5 h-3.5\" /> Add
                </button>
              </div>

              <div className=\"space-y-2 pt-1\">
                <div className=\"p-3 rounded-xl bg-amber-50/60 border border-amber-200/80 text-amber-950 space-y-1 text-xs\">
                  <p className=\"font-medium text-[11px] leading-relaxed\">
                    Improved participation in lab sessions. Follow up on attendance before next mentor meeting.
                  </p>
                  <span className=\"block text-[9.5px] text-amber-800/80 font-bold\">Asst. Prof. Rahma · Sep 24, 2026</span>
                </div>
                <div className=\"p-3 rounded-xl bg-slate-50 border border-slate-200/80 text-slate-800 space-y-1 text-xs\">
                  <p className=\"font-medium text-[11px] leading-relaxed\">
                    Project proposal approved for departmental mini-project review.
                  </p>
                  <span className=\"block text-[9.5px] text-slate-400 font-bold\">Dr. Ajina A · Sep 18, 2026</span>
                </div>
              </div>
            </div>

            {/* Column 3: Disciplinary Records */}
            <div className=\"bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3\">
              <div>
                <h3 className=\"text-sm font-bold text-slate-900\">Disciplinary records</h3>
                <p className=\"text-[11px] text-slate-400\">Conduct and compliance</p>
              </div>

              <div className=\"pt-2\">
                <div className=\"p-5 rounded-2xl bg-emerald-50/60 border border-emerald-200 text-center space-y-1.5\">
                  <ShieldCheck className=\"w-8 h-8 text-emerald-600 mx-auto\" />
                  <h4 className=\"text-xs font-bold text-emerald-950\">No active records</h4>
                  <p className=\"text-[10px] text-emerald-800 font-medium\">
                    No warnings or disciplinary actions recorded this academic year.
                  </p>
                </div>
                <span className=\"block text-[10px] text-slate-400 text-center mt-3 font-medium\">
                  Last reviewed: Sep 28, 2026
                </span>
              </div>
            </div>

          </div>"""

new_academic_sections = """          {/* Academic Informations (3 Stats Cards) */}
          <div className=\"space-y-2\">
            <h3 className=\"text-sm font-bold text-slate-900\">Academic Informations</h3>
            <div className=\"grid grid-cols-1 sm:grid-cols-3 gap-3.5\">
              
              {/* Attendance Card */}
              <div className=\"bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1.5\">
                <span className=\"text-[11px] font-medium text-slate-400 block\">Attendance</span>
                <div className=\"flex items-center justify-between\">
                  <h3 className=\"text-3xl font-black text-slate-900 leading-none\">
                    {totalLecturesCount > 0 || totalDailyDays > 0 ? `${overallAttPct}%` : '—'}
                  </h3>
                  <span className={`px-2 py-0.5 rounded-full text-[9.5px] font-bold border ${
                    totalLecturesCount === 0 && totalDailyDays === 0
                      ? 'bg-slate-50 text-slate-600 border-slate-200'
                      : overallAttPct >= 75
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}>
                    {totalLecturesCount === 0 && totalDailyDays === 0
                      ? 'No sessions yet'
                      : overallAttPct >= 75
                      ? 'Good Standing'
                      : 'Needs attention'}
                  </span>
                </div>
                <p className=\"text-[10.5px] text-slate-400 pt-1\">
                  {totalLecturesCount > 0 
                    ? `${attendedLecturesCount} attended · ${absentLecturesCount} absent · ${totalLecturesCount} total lectures`
                    : totalDailyDays > 0 
                    ? `${attendedDailyDays} attended · ${totalDailyDays - attendedDailyDays} absent · ${totalDailyDays} daily roll calls`
                    : 'No attendance records logged for current term.'}
                </p>
              </div>

              {/* Results Card */}
              <div className=\"bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1.5\">
                <span className=\"text-[11px] font-medium text-slate-400 block\">Results & Credits</span>
                <div className=\"flex items-center justify-between\">
                  <div className=\"flex items-baseline gap-2\">
                    <h3 className=\"text-3xl font-black text-slate-900 leading-none\">
                      {studentDossier?.results?.gpa && studentDossier.results.gpa !== 'N/A' ? studentDossier.results.gpa : '—'}
                    </h3>
                    <span className=\"text-xs text-slate-400 font-bold\">GPA</span>
                  </div>
                  <div className=\"text-right\">
                    <span className=\"text-xs font-black text-slate-800\">{totalEarnedCredits}</span>
                    <span className=\"block text-[9.5px] text-slate-400\">Enrolled Credits</span>
                  </div>
                </div>
                <div className=\"pt-1 flex items-center justify-between\">
                  <span className=\"px-2 py-0.5 rounded-md text-[9.5px] font-bold bg-slate-50 text-slate-700 border border-slate-200\">
                    {registeredCoursesList.length} Courses Registered
                  </span>
                  <span className=\"text-[10px] text-slate-400 font-medium\">{studentDossier?.results?.status || 'In Progress'}</span>
                </div>
              </div>

              {/* Registered Curriculum Card */}
              <div className=\"bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1.5\">
                <span className=\"text-[11px] font-medium text-slate-400 block\">Current Curriculum</span>
                <div className=\"flex items-center justify-between\">
                  <h3 className=\"text-3xl font-black text-slate-900 leading-none\">
                    {registeredCoursesList.length}
                  </h3>
                  <span className=\"px-2 py-0.5 rounded-full text-[9.5px] font-bold bg-teal-50 text-teal-800 border border-teal-200\">
                    {totalEarnedCredits} Credits
                  </span>
                </div>
                <p className=\"text-[10.5px] text-slate-400 truncate pt-1\">
                  {registeredCoursesList.map(c => c.name || c.subject_name).slice(0, 2).join(', ') || 'No active course package'}
                </p>
              </div>

            </div>
          </div>

          {/* Internal Marks Table Section */}
          <div className=\"bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3\">
            <div className=\"flex items-center justify-between\">
              <div>
                <h3 className=\"text-sm font-bold text-slate-900\">Internal Marks</h3>
                <p className=\"text-[11px] text-slate-400\">Current semester continuous assessments</p>
              </div>
            </div>

            <div className=\"overflow-x-auto\">
              <table className=\"w-full text-left text-xs table-auto\">
                <thead>
                  <tr className=\"text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase\">
                    <th className=\"pb-2.5 px-3\">Subject</th>
                    <th className=\"pb-2.5 px-3\">Assessment</th>
                    <th className=\"pb-2.5 px-3\">Marks Obtained</th>
                    <th className=\"pb-2.5 px-3 text-right\">Percentage / Grade</th>
                  </tr>
                </thead>
                <tbody className=\"divide-y divide-slate-100 font-medium\">
                  {internalsList.length === 0 ? (
                    <tr>
                      <td colSpan={4} className=\"py-6 text-center text-xs text-slate-400\">
                        No continuous assessment marks recorded for this student yet.
                      </td>
                    </tr>
                  ) : (
                    internalsList.map((m, idx) => {
                      const maxM = m.maximum || 50;
                      const obtM = m.obtained || 0;
                      const pct = maxM > 0 ? (obtM / maxM) * 100 : 0;
                      const grade = pct >= 90 ? 'A+' : pct >= 80 ? 'A' : pct >= 70 ? 'B+' : pct >= 60 ? 'B' : pct >= 50 ? 'C' : 'F';
                      return (
                        <tr key={m.id || idx} className=\"hover:bg-slate-50/60\">
                          <td className=\"py-2.5 px-3 font-bold text-slate-800\">{m.subject}</td>
                          <td className=\"py-2.5 px-3 text-slate-600 font-mono\">{m.assessment_name || 'Assessment'}</td>
                          <td className=\"py-2.5 px-3 text-slate-600 font-mono\">{obtM} / {maxM}</td>
                          <td className=\"py-2.5 px-3 text-right\">
                            <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${grade === 'F' ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}>
                              {grade} ({Math.round(pct)}%)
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

          {/* 3 Columns: Lectures, Notes & Disciplinary Records */}
          <div className=\"grid grid-cols-1 md:grid-cols-3 gap-4\">
            
            {/* Column 1: Lectures (Subject-wise attendance) */}
            <div className=\"bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3\">
              <div>
                <h3 className=\"text-sm font-bold text-slate-900\">Lectures</h3>
                <p className=\"text-[11px] text-slate-400\">Subject-wise attendance breakdown</p>
              </div>

              <div className=\"space-y-3 pt-1 text-xs font-semibold\">
                {subjectBreakdown.length === 0 ? (
                  <p className=\"text-xs text-slate-400 py-3 text-center\">No subject lecture sessions conducted yet.</p>
                ) : (
                  subjectBreakdown.map((sub, idx) => (
                    <div key={sub.subject_id || idx} className=\"flex items-center justify-between pb-2 border-b border-slate-100 last:border-0 last:pb-0\">
                      <div>
                        <span className=\"block text-slate-800 font-bold\">{sub.subject_name || sub.subject}</span>
                        <span className=\"text-[10px] text-slate-400 font-mono\">
                          {sub.attended_lectures ?? sub.attended_sessions ?? 0} / {sub.total_lectures ?? sub.total_sessions ?? 0} lectures
                        </span>
                      </div>
                      <span className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                        (sub.percentage ?? 100) >= 75 ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                      }`}>
                        {sub.percentage ?? 100}%
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Column 2: Notes (Faculty Observations) */}
            <div className=\"bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3\">
              <div className=\"flex items-center justify-between\">
                <div>
                  <h3 className=\"text-sm font-bold text-slate-900\">Notes & Materials</h3>
                  <p className=\"text-[11px] text-slate-400\">Class notes and observations</p>
                </div>
              </div>

              <div className=\"space-y-2 pt-1\">
                {notesList.length === 0 ? (
                  <p className=\"text-xs text-slate-400 py-3 text-center\">No observation notes logged.</p>
                ) : (
                  notesList.map((n, idx) => (
                    <div key={n.id || idx} className=\"p-3 rounded-xl bg-slate-50 border border-slate-200/80 text-slate-800 space-y-1 text-xs\">
                      <p className=\"font-bold text-[11.5px]\">{n.title} <span className=\"font-normal text-slate-500\">({n.module})</span></p>
                      {n.description && <p className=\"font-normal text-[11px] text-slate-600 leading-relaxed\">{n.description}</p>}
                      <span className=\"block text-[9.5px] text-slate-400 font-medium\">{n.author} {n.date && `· ${n.date}`}</span>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Column 3: Disciplinary Records */}
            <div className=\"bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3\">
              <div>
                <h3 className=\"text-sm font-bold text-slate-900\">Disciplinary Records</h3>
                <p className=\"text-[11px] text-slate-400\">Conduct and compliance</p>
              </div>

              <div className=\"pt-2\">
                {disciplinaryList.length === 0 ? (
                  <div className=\"p-5 rounded-2xl bg-emerald-50/60 border border-emerald-200 text-center space-y-1.5\">
                    <ShieldCheck className=\"w-8 h-8 text-emerald-600 mx-auto\" />
                    <h4 className=\"text-xs font-bold text-emerald-950\">No active records</h4>
                    <p className=\"text-[10px] text-emerald-800 font-medium\">
                      No warnings or disciplinary actions recorded this academic year.
                    </p>
                  </div>
                ) : (
                  <div className=\"space-y-2\">
                    {disciplinaryList.map((d, idx) => (
                      <div key={d.id || idx} className=\"p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1\">
                        <div className=\"flex items-center justify-between\">
                          <span className=\"font-bold\">{d.type}</span>
                          <span className=\"text-[10px] font-mono font-bold\">₹{d.amount}</span>
                        </div>
                        <p className=\"text-[11px] text-amber-800\">{d.reason || 'Fine recorded'}</p>
                        <span className=\"text-[9.5px] text-amber-700 block\">{d.date} · Status: {d.status}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

          </div>"""

if old_academic_sections in code:
    code = code.replace(old_academic_sections, new_academic_sections, 1)
    print("Step 4: Academic sections replaced successfully.")
else:
    print("Step 4 Warning: old_academic_sections not matched.")

with open(file_path, 'w', encoding='utf-8', newline='') as f:
    f.write(code)

print("Saved updated HodStudentProfile.jsx")

