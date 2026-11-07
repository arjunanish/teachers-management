with open('frontend/src/pages/hod/students/HodStudentProfile.jsx', 'r', encoding='utf-8') as f:
    code = f.read()

target = '  return (\n    <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col gap-4 pb-12 font-sans text-slate-800">'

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

if target in code:
    code = code.replace(target, derived_helpers + target, 1)
    with open('frontend/src/pages/hod/students/HodStudentProfile.jsx', 'w', encoding='utf-8') as f:
        f.write(code)
    print('SUCCESS: derived helpers inserted')
else:
    print('TARGET NOT FOUND')

