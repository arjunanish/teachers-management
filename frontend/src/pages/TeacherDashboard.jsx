import { useState, useEffect } from 'react';
import TeacherLayout from '../layouts/TeacherLayout';
import apiClient from '../api/client';
import { Award, CheckSquare, Save } from 'lucide-react';

export default function TeacherDashboard() {
  const [assignments, setAssignments] = useState([]);
  const [classTeacherClasses, setClassTeacherClasses] = useState([]);
  const [classTeacherRosters, setClassTeacherRosters] = useState({});
  const [selectedAssignment, setSelectedAssignment] = useState(null);
  const [activeTab, setActiveTab] = useState('attendance'); // 'attendance' | 'grading'
  const [roster, setRoster] = useState([]);
  const [loading, setLoading] = useState(true);

  // Attendance Form State
  const [attendanceDate, setAttendanceDate] = useState(new Date().toISOString().split('T')[0]);
  const [periodSlot, setPeriodSlot] = useState(1);
  const [attendanceSheet, setAttendanceSheet] = useState({});
  const [attendanceSuccess, setAttendanceSuccess] = useState('');

  // Grading Form State
  const [assessments, setAssessments] = useState([]);
  const [selectedAssessment, setSelectedAssessment] = useState(null);
  const [marksGrid, setMarksGrid] = useState({});
  const [gradingSuccess, setGradingSuccess] = useState('');

  const fetchAssignments = async () => {
    try {
      setLoading(true);
      const [res, profileRes] = await Promise.all([
        apiClient.get('/faculty/assignments/my_assignments/'),
        apiClient.get('/faculty/profiles/me/'),
      ]);
      const list = res.data.results || res.data;
      setAssignments(list);
      const primaryClasses = profileRes.data.class_teacher_classes || [];
      setClassTeacherClasses(primaryClasses);
      const rosters = await Promise.all(primaryClasses.map(async (classItem) => {
        const rosterRes = await apiClient.get(`/students/enrollments/by-class/${classItem.id}/`);
        return [classItem.id, rosterRes.data.results || rosterRes.data];
      }));
      setClassTeacherRosters(Object.fromEntries(rosters));
      if (list.length > 0) {
        selectAssignment(list[0]);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const selectAssignment = async (assign) => {
    setSelectedAssignment(assign);
    setAttendanceSuccess('');
    setGradingSuccess('');
    try {
      const rosterUrl = assign.course_basket_item
        ? `/students/enrollments/by-class/${assign.academic_class}/?course_basket_item=${assign.course_basket_item}`
        : `/students/enrollments/by-class/${assign.academic_class}/`;
      const rosterRes = await apiClient.get(rosterUrl);
      setRoster(rosterRes.data);

      // Default attendance: all marked PRESENT
      const initialSheet = {};
      rosterRes.data.forEach((st) => {
        initialSheet[st.id] = 'PRESENT';
      });
      setAttendanceSheet(initialSheet);

      // Fetch assessments for this assignment
      const assessRes = await apiClient.get(`/grading/assessments/?assignment=${assign.id}`);
      const assessList = assessRes.data.results || assessRes.data;
      setAssessments(assessList);
      if (assessList.length > 0) {
        selectAssessment(assessList[0], rosterRes.data);
      } else {
        setSelectedAssessment(null);
        setMarksGrid({});
      }
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    Promise.resolve().then(fetchAssignments);
  }, []);

  const selectAssessment = (assess, currentRoster = roster) => {
    setSelectedAssessment(assess);
    const grid = {};
    currentRoster.forEach((st) => {
      const existing = assess.marks?.find((m) => m.enrollment === st.id);
      grid[st.id] = {
        marks_obtained: existing ? existing.marks_obtained : '',
        is_absent: existing ? existing.is_absent : false,
      };
    });
    setMarksGrid(grid);
  };

  const toggleAttendance = (enrollmentId, status) => {
    setAttendanceSheet((prev) => ({
      ...prev,
      [enrollmentId]: status,
    }));
  };

  const submitAttendance = async () => {
    try {
      const records = Object.keys(attendanceSheet).map((enrollmentId) => ({
        enrollment: parseInt(enrollmentId, 10),
        status: attendanceSheet[enrollmentId],
      }));

      await apiClient.post('/attendance/sessions/', {
        assignment: selectedAssignment.id,
        session_date: attendanceDate,
        period_number: parseInt(periodSlot, 10),
        records,
      });

      setAttendanceSuccess('Attendance roll-call saved successfully.');
      setTimeout(() => setAttendanceSuccess(''), 4000);
    } catch (err) {
      console.error(err);
      alert(err.response?.data?.records || err.response?.data?.non_field_errors || err.response?.data?.detail || 'Failed to submit attendance.');
    }
  };

  const updateMarks = (enrollmentId, field, val) => {
    setMarksGrid((prev) => ({
      ...prev,
      [enrollmentId]: {
        ...prev[enrollmentId],
        [field]: val,
      },
    }));
  };

  const submitMarks = async () => {
    if (!selectedAssessment) return;
    try {
      const marksPayload = Object.keys(marksGrid).map((eid) => ({
        enrollment: parseInt(eid, 10),
        marks_obtained: marksGrid[eid].is_absent ? 0 : parseFloat(marksGrid[eid].marks_obtained) || 0,
        is_absent: marksGrid[eid].is_absent,
      }));

      await apiClient.post(`/grading/assessments/${selectedAssessment.id}/submit-marks/`, {
        marks: marksPayload,
      });

      setGradingSuccess('Marks recorded successfully.');
      setTimeout(() => setGradingSuccess(''), 4000);
    } catch (err) {
      alert(err.response?.data?.marks || 'Failed to submit marks.');
    }
  };

  return (
    <TeacherLayout>
      <div className="space-y-6">
        {classTeacherClasses.length > 0 && (
          <section className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-800">Class Teacher responsibilities</h3>
            <p className="mb-4 mt-1 text-xs text-indigo-700">Cohort-wide roster access is separate from subject-paper teaching allocations.</p>
            <div className="grid gap-3 md:grid-cols-2">
              {classTeacherClasses.map((classItem) => (
                <article key={classItem.id} className="rounded-xl border border-indigo-100 bg-white p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold text-slate-900">{classItem.name}</div>
                    <span className="rounded-full bg-indigo-50 px-2 py-1 text-[10px] font-bold text-indigo-700">
                      {classTeacherRosters[classItem.id]?.length ?? '…'} students
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">{classItem.course_code} · {classItem.academic_year}</p>
                  <div className="mt-3 max-h-32 space-y-1 overflow-y-auto border-t border-slate-100 pt-2">
                    {(classTeacherRosters[classItem.id] || []).map((student) => (
                      <div key={student.id} className="flex justify-between gap-2 text-[11px]">
                        <span className="truncate font-medium text-slate-700">{student.student_name}</span>
                        <span className="shrink-0 text-slate-400">{student.roll_number}</span>
                      </div>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}
        {/* Assignment Scroller */}
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-3">
            My Allocated Subjects & Cohorts
          </h3>
          {loading ? (
            <div className="text-sm text-slate-400">Loading assignments...</div>
          ) : assignments.length === 0 ? (
            <div className="p-4 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl text-sm">
              You do not have any teaching allocations assigned yet.
            </div>
          ) : (
            <div className="flex gap-3 overflow-x-auto pb-2">
              {assignments.map((as) => {
                const isSelected = selectedAssignment?.id === as.id;
                return (
                  <button
                    key={as.id}
                    onClick={() => selectAssignment(as)}
                    className={`p-4 rounded-2xl border text-left flex-shrink-0 w-64 transition ${
                      isSelected
                        ? 'border-emerald-600 bg-emerald-50/50 shadow-sm'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="font-bold text-slate-900 text-sm truncate">{as.subject_name}</div>
                    <div className="text-xs text-slate-500 font-mono mt-0.5">{as.subject_code}</div>
                    {as.course_basket_item && (
                      <div className="mt-2 inline-block rounded-md bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                        {as.paper_type || 'Basket paper'}
                      </div>
                    )}
                    <div className="mt-3 inline-block px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-semibold">
                      {as.class_name}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {selectedAssignment && (
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
            {/* Action Bar Tabs */}
            <div className="flex border-b border-slate-200 bg-slate-50/70 px-6 pt-4 gap-6">
              <button
                onClick={() => setActiveTab('attendance')}
                className={`pb-3 text-sm font-bold flex items-center gap-2 border-b-2 transition ${
                  activeTab === 'attendance'
                    ? 'border-emerald-600 text-emerald-600'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <CheckSquare className="w-4 h-4" />
                Roll-Call Attendance
              </button>
              <button
                onClick={() => setActiveTab('grading')}
                className={`pb-3 text-sm font-bold flex items-center gap-2 border-b-2 transition ${
                  activeTab === 'grading'
                    ? 'border-emerald-600 text-emerald-600'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Award className="w-4 h-4" />
                Internal Marks Entry
              </button>
            </div>

            {/* TAB 1: ATTENDANCE ROLL-CALL */}
            {activeTab === 'attendance' && (
              <div className="p-6 space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200">
                  <div className="flex items-center gap-4">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Session Date</label>
                      <input
                        type="date"
                        value={attendanceDate}
                        onChange={(e) => setAttendanceDate(e.target.value)}
                        className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Period Slot</label>
                      <select
                        value={periodSlot}
                        onChange={(e) => setPeriodSlot(e.target.value)}
                        className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium"
                      >
                        {[1, 2, 3, 4, 5, 6, 7].map((num) => (
                          <option key={num} value={num}>Period {num}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <button
                    onClick={submitAttendance}
                    className="flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition"
                  >
                    <Save className="w-4 h-4" /> Save Attendance
                  </button>
                </div>

                {attendanceSuccess && (
                  <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-semibold">
                    {attendanceSuccess}
                  </div>
                )}

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs text-slate-400 uppercase">
                        <th className="pb-3 font-semibold">Roll No</th>
                        <th className="pb-3 font-semibold">Student Name</th>
                        <th className="pb-3 font-semibold">Register No</th>
                        <th className="pb-3 font-semibold text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {roster.map((st) => {
                        const currentStatus = attendanceSheet[st.id] || 'PRESENT';
                        return (
                          <tr key={st.id} className="hover:bg-slate-50/50">
                            <td className="py-3 font-bold text-emerald-600">{st.roll_number}</td>
                            <td className="py-3 text-slate-800 font-medium">{st.student_name}</td>
                            <td className="py-3 text-slate-500 font-mono text-xs">{st.register_number}</td>
                            <td className="py-3 text-center">
                              <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50 gap-1">
                                <button
                                  type="button"
                                  onClick={() => toggleAttendance(st.id, 'PRESENT')}
                                  className={`px-3 py-1 text-xs font-bold rounded-md transition ${
                                    currentStatus === 'PRESENT'
                                      ? 'bg-emerald-600 text-white shadow-sm'
                                      : 'text-slate-500 hover:text-slate-800'
                                  }`}
                                >
                                  P
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleAttendance(st.id, 'ABSENT')}
                                  className={`px-3 py-1 text-xs font-bold rounded-md transition ${
                                    currentStatus === 'ABSENT'
                                      ? 'bg-rose-600 text-white shadow-sm'
                                      : 'text-slate-500 hover:text-slate-800'
                                  }`}
                                >
                                  A
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleAttendance(st.id, 'EXCUSED')}
                                  className={`px-3 py-1 text-xs font-bold rounded-md transition ${
                                    currentStatus === 'EXCUSED'
                                      ? 'bg-amber-500 text-white shadow-sm'
                                      : 'text-slate-500 hover:text-slate-800'
                                  }`}
                                >
                                  E
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* TAB 2: GRADING / INTERNAL MARKS ENTRY */}
            {activeTab === 'grading' && (
              <div className="p-6 space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200">
                  <div className="flex items-center gap-3">
                    <label className="text-xs font-bold text-slate-500 uppercase">Assessment:</label>
                    {assessments.length === 0 ? (
                      <span className="text-xs text-slate-400">No assessments created for this cohort.</span>
                    ) : (
                      <select
                        value={selectedAssessment?.id || ''}
                        onChange={(e) => {
                          const target = assessments.find((a) => a.id === parseInt(e.target.value, 10));
                          if (target) selectAssessment(target);
                        }}
                        className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium"
                      >
                        {assessments.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.title} (Max: {a.max_marks} | Pass: {a.pass_marks})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  {selectedAssessment && (
                    <button
                      onClick={submitMarks}
                      className="flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition"
                    >
                      <Save className="w-4 h-4" /> Save Marks Grid
                    </button>
                  )}
                </div>

                {gradingSuccess && (
                  <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-semibold">
                    {gradingSuccess}
                  </div>
                )}

                {selectedAssessment ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 text-xs text-slate-400 uppercase">
                          <th className="pb-3 font-semibold">Roll No</th>
                          <th className="pb-3 font-semibold">Student Name</th>
                          <th className="pb-3 font-semibold">Score (/ {selectedAssessment.max_marks})</th>
                          <th className="pb-3 font-semibold text-center">Absent</th>
                          <th className="pb-3 font-semibold">Outcome</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {roster.map((st) => {
                          const row = marksGrid[st.id] || { marks_obtained: '', is_absent: false };
                          const numericScore = parseFloat(row.marks_obtained);
                          const isPass = !row.is_absent && numericScore >= parseFloat(selectedAssessment.pass_marks);

                          return (
                            <tr key={st.id} className="hover:bg-slate-50/50">
                              <td className="py-3 font-bold text-emerald-600">{st.roll_number}</td>
                              <td className="py-3 text-slate-800 font-medium">{st.student_name}</td>
                              <td className="py-3">
                                <input
                                  type="number"
                                  disabled={row.is_absent}
                                  value={row.marks_obtained}
                                  onChange={(e) => updateMarks(st.id, 'marks_obtained', e.target.value)}
                                  max={selectedAssessment.max_marks}
                                  min={0}
                                  step="0.5"
                                  className="w-24 px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold disabled:bg-slate-100 disabled:text-slate-400"
                                  placeholder="0.00"
                                />
                              </td>
                              <td className="py-3 text-center">
                                <input
                                  type="checkbox"
                                  checked={row.is_absent}
                                  onChange={(e) => updateMarks(st.id, 'is_absent', e.target.checked)}
                                  className="rounded border-slate-300 text-rose-600 focus:ring-rose-500"
                                />
                              </td>
                              <td className="py-3">
                                {row.is_absent ? (
                                  <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                    ABSENT
                                  </span>
                                ) : !row.marks_obtained ? (
                                  <span className="text-xs text-slate-400">—</span>
                                ) : isPass ? (
                                  <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                    PASS
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                    FAIL
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="py-12 text-center text-xs text-slate-400">
                    No active assessment selected.
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </TeacherLayout>
  );
}