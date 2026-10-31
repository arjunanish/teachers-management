import sys
from pathlib import Path

backend_dir = Path(__file__).resolve().parent
page_path = backend_dir.parent / 'frontend' / 'src' / 'pages' / 'teacher' / 'TeacherAttendance.jsx'

jsx_code = '''// frontend/src/pages/teacher/TeacherAttendance.jsx
import React, { useState, useEffect, useMemo } from 'react';
import { 
  Users, CheckCircle2, XCircle, AlertTriangle, Calendar, 
  ArrowLeft, Save, RefreshCw, BarChart2, List, Clock,
  Check, X, ShieldAlert, Award
} from 'lucide-react';
import { teacherService } from '../../api/teacherService';

export default function TeacherAttendance() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);

  const getTodayISO = () => {
    const d = new Date();
    return d.toISOString().split('T')[0];
  };

  const [selectedDate, setSelectedDate] = useState(getTodayISO());
  const [viewMode, setViewMode] = useState('register'); // 'register' | 'marking'
  const [activeTab, setActiveTab] = useState('students'); // 'students' | 'history' | 'analytics'
  const [searchTerm, setSearchTerm] = useState('');

  const [registerData, setRegisterData] = useState({
    class_info: {},
    kpi: {},
    today_session: {},
    students: [],
    monthly_chart: [],
    date_wise_history: [],
    shortage_alerts: []
  });

  const [markingRecords, setMarkingRecords] = useState({});

  const fetchRegister = async (dateStr) => {
    try {
      setLoading(true);
      setError(null);
      const res = await teacherService.getClassAttendanceRegister({ date: dateStr });
      setRegisterData(res);

      const initialMap = {};
      (res.students || []).forEach(st => {
        initialMap[st.enrollment_id] = {
          status: st.today_status === 'NOT_MARKED' ? 'PRESENT' : st.today_status,
          remarks: st.remarks || ''
        };
      });
      setMarkingRecords(initialMap);
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to load class attendance register.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRegister(selectedDate);
  }, [selectedDate]);

  const handleBulkSet = (status) => {
    setMarkingRecords(prev => {
      const updated = { ...prev };
      Object.keys(updated).forEach(id => {
        updated[id] = { ...updated[id], status };
      });
      return updated;
    });
  };

  const handleSingleChange = (enrollmentId, field, value) => {
    setMarkingRecords(prev => ({
      ...prev,
      [enrollmentId]: {
        ...prev[enrollmentId],
        [field]: value
      }
    }));
  };

  const handleSaveAttendance = async () => {
    try {
      setSaving(true);
      setError(null);
      const recordsPayload = Object.entries(markingRecords).map(([enrId, rec]) => ({
        enrollment: parseInt(enrId),
        status: rec.status,
        remarks: rec.remarks || ''
      }));

      await teacherService.saveClassAttendance({
        session_date: selectedDate,
        class_id: registerData.class_info?.id,
        records: recordsPayload
      });

      setSuccessMsg('Attendance records saved successfully!');
      setTimeout(() => setSuccessMsg(null), 4000);
      setViewMode('register');
      await fetchRegister(selectedDate);
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to save attendance. Please verify permissions.');
    } finally {
      setSaving(false);
    }
  };

  const filteredStudents = useMemo(() => {
    if (!searchTerm.trim()) return registerData.students || [];
    const q = searchTerm.toLowerCase();
    return (registerData.students || []).filter(s => 
      s.name.toLowerCase().includes(q) || 
      String(s.roll_number).includes(q) || 
      (s.student_id && s.student_id.toLowerCase().includes(q))
    );
  }, [registerData.students, searchTerm]);

  const markingSummary = useMemo(() => {
    const values = Object.values(markingRecords);
    const present = values.filter(v => v.status === 'PRESENT').length;
    const absent = values.filter(v => v.status === 'ABSENT').length;
    return { present, absent, total: values.length };
  }, [markingRecords]);

  if (loading && !registerData.class_info?.name) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-600"></div>
        <span className="ml-3 text-sm font-medium text-slate-600">Loading Attendance Register...</span>
      </div>
    );
  }

  const kpi = registerData.kpi || {};
  const classInfo = registerData.class_info || {};
  const canEditToday = registerData.today_session?.can_edit !== false;

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Top Notification / Toast */}
      {successMsg && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg flex items-center justify-between animate-fade-in">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-600" />
            <span className="font-medium text-sm">{successMsg}</span>
          </div>
          <button onClick={() => setSuccessMsg(null)} className="text-emerald-500 hover:text-emerald-700 font-bold">&times;</button>
        </div>
      )}

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg flex items-center justify-between animate-fade-in">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-rose-600" />
            <span className="font-medium text-sm">{error}</span>
          </div>
          <button onClick={() => setError(null)} className="text-rose-500 hover:text-rose-700 font-bold">&times;</button>
        </div>
      )}

      {/* Main Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-slate-900">{classInfo.name || 'Class Attendance'}</h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
              {classInfo.total_students || 0} Students
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Academic Year {classInfo.academic_year || '2026-27'} &bull; Daily & Monthly Attendance Management
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5">
            <Calendar className="w-4 h-4 text-slate-500" />
            <input 
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="bg-transparent text-sm font-medium text-slate-700 focus:outline-none"
            />
          </div>

          <button
            onClick={() => fetchRegister(selectedDate)}
            className="p-2 border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-50 transition"
            title="Refresh Register"
          >
            <RefreshCw className="w-4 h-4" />
          </button>

          {viewMode === 'register' ? (
            <button
              onClick={() => setViewMode('marking')}
              className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-semibold shadow-sm transition"
            >
              <CheckCircle2 className="w-4 h-4" />
              Mark Attendance
            </button>
          ) : (
            <button
              onClick={() => setViewMode('register')}
              className="flex items-center gap-2 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-sm font-semibold transition"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Register
            </button>
          )}
        </div>
      </div>

      {/* VIEW MODE 1: REGISTER & ANALYTICS */}
      {viewMode === 'register' && (
        <div className="space-y-6">
          {/* 4 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Present Today</p>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="text-2xl font-bold text-slate-900">{kpi.present_today ?? 0}</span>
                  <span className="text-xs text-slate-400">/ {kpi.total_students ?? 0}</span>
                </div>
              </div>
              <div className="w-10 h-10 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
                <CheckCircle2 className="w-5 h-5" />
              </div>
            </div>

            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Absent Today</p>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="text-2xl font-bold text-rose-600">{String(kpi.absent_today ?? 0).padStart(2, '0')}</span>
                  <span className="text-xs text-slate-400">students</span>
                </div>
              </div>
              <div className="w-10 h-10 rounded-lg bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600">
                <XCircle className="w-5 h-5" />
              </div>
            </div>

            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Today's Attendance</p>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="text-2xl font-bold text-indigo-600">{kpi.today_percentage ?? 0}%</span>
                </div>
              </div>
              <div className="w-10 h-10 rounded-lg bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600">
                <BarChart2 className="w-5 h-5" />
              </div>
            </div>

            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Monthly Attendance</p>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="text-2xl font-bold text-slate-900">{kpi.monthly_percentage ?? 0}%</span>
                </div>
              </div>
              <div className="w-10 h-10 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-600">
                <Award className="w-5 h-5" />
              </div>
            </div>
          </div>

          {/* Shortage Alerts Banner */}
          {registerData.shortage_alerts && registerData.shortage_alerts.length > 0 && (
            <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-600 mt-0.5 flex-shrink-0" />
              <div className="flex-1">
                <h4 className="text-sm font-semibold text-amber-900">Attendance Shortage Alert (Below 75%)</h4>
                <p className="text-xs text-amber-700 mt-0.5">
                  The following {registerData.shortage_alerts.length} students have cumulative attendance below 75%:
                </p>
                <div className="flex flex-wrap gap-2 mt-2">
                  {registerData.shortage_alerts.map(s => (
                    <span key={s.enrollment_id} className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-amber-300 rounded-md text-xs font-medium text-amber-900">
                      <span>Roll {s.roll_number}: {s.name}</span>
                      <strong className="text-rose-600 font-bold">{s.attendance_percentage}%</strong>
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Navigation Tabs */}
          <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
            <button
              onClick={() => setActiveTab('students')}
              className={`px-4 py-2 text-sm font-medium rounded-lg transition ${
                activeTab === 'students' 
                  ? 'bg-indigo-50 text-indigo-700 font-semibold' 
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Student Register
            </button>
            <button
              onClick={() => setActiveTab('history')}
              className={`px-4 py-2 text-sm font-medium rounded-lg transition ${
                activeTab === 'history' 
                  ? 'bg-indigo-50 text-indigo-700 font-semibold' 
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Date-wise Summary
            </button>
            <button
              onClick={() => setActiveTab('analytics')}
              className={`px-4 py-2 text-sm font-medium rounded-lg transition ${
                activeTab === 'analytics' 
                  ? 'bg-indigo-50 text-indigo-700 font-semibold' 
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Monthly Analytics
            </button>
          </div>

          {/* TAB 1: Student Register Table */}
          {activeTab === 'students' && (
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-100 flex items-center justify-between gap-4">
                <div className="relative w-full max-w-sm">
                  <input
                    type="text"
                    placeholder="Search by name, roll no, or ID..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="w-full pl-9 pr-4 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <Users className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                </div>
                <span className="text-xs text-slate-500 font-medium">
                  Showing {filteredStudents.length} of {registerData.students?.length || 0}
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600 uppercase tracking-wider">
                      <th className="py-3 px-4">Roll No</th>
                      <th className="py-3 px-4">Student ID</th>
                      <th className="py-3 px-4">Student Name</th>
                      <th className="py-3 px-4">Today's Status</th>
                      <th className="py-3 px-4">Cumulative %</th>
                      <th className="py-3 px-4">Conducted</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredStudents.map(student => (
                      <tr key={student.enrollment_id} className="hover:bg-slate-50 transition">
                        <td className="py-3 px-4 font-semibold text-slate-800">
                          #{String(student.roll_number).padStart(2, '0')}
                        </td>
                        <td className="py-3 px-4 text-xs font-mono text-slate-500">
                          {student.student_id}
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-900">
                          {student.name}
                        </td>
                        <td className="py-3 px-4">
                          {student.today_status === 'PRESENT' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Present
                            </span>
                          ) : student.today_status === 'ABSENT' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                              <XCircle className="w-3.5 h-3.5" /> Absent
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-600">
                              Not Marked
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2">
                            <div className="w-16 bg-slate-100 h-2 rounded-full overflow-hidden">
                              <div 
                                className={`h-full ${student.attendance_percentage >= 75 ? 'bg-emerald-500' : 'bg-rose-500'}`} 
                                style={{ width: `${Math.min(100, student.attendance_percentage)}%` }}
                              />
                            </div>
                            <span className={`text-xs font-bold ${student.attendance_percentage >= 75 ? 'text-slate-700' : 'text-rose-600'}`}>
                              {student.attendance_percentage}%
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-500">
                          {student.present_count} / {student.total_conducted}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 2: Date-wise History */}
          {activeTab === 'history' && (
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-100 font-semibold text-sm text-slate-800">
                Recorded Attendance Sessions
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600 uppercase">
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Period</th>
                      <th className="py-3 px-4">Subject</th>
                      <th className="py-3 px-4">Present</th>
                      <th className="py-3 px-4">Absent</th>
                      <th className="py-3 px-4">Percentage</th>
                      <th className="py-3 px-4">Edit Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(registerData.date_wise_history || []).map(sess => (
                      <tr key={sess.session_id} className="hover:bg-slate-50 transition">
                        <td className="py-3 px-4 font-medium text-slate-900">{sess.date}</td>
                        <td className="py-3 px-4 font-semibold text-slate-700">Period {sess.period}</td>
                        <td className="py-3 px-4 text-slate-600">{sess.subject}</td>
                        <td className="py-3 px-4 font-semibold text-emerald-600">{sess.present}</td>
                        <td className="py-3 px-4 font-semibold text-rose-600">{sess.absent}</td>
                        <td className="py-3 px-4 font-bold text-indigo-600">{sess.percentage}%</td>
                        <td className="py-3 px-4">
                          {sess.can_edit ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <Clock className="w-3 h-3" /> 24h Active
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-slate-100 text-slate-500 border border-slate-200">
                              Locked (HOD)
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: Monthly Analytics Bar Visual */}
          {activeTab === 'analytics' && (
            <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-800">Daily Attendance Breakdown (October 2026)</h3>
                  <p className="text-xs text-slate-500">Attendance percentages recorded for each working day</p>
                </div>
              </div>

              <div className="space-y-3 pt-2">
                {(registerData.monthly_chart || []).map(bar => (
                  <div key={bar.date} className="flex items-center gap-4 text-xs">
                    <span className="w-16 font-semibold text-slate-600">{bar.day_label}</span>
                    <div className="flex-1 bg-slate-100 h-4 rounded-full overflow-hidden flex">
                      <div className="bg-indigo-600 h-full" style={{ width: `${bar.percentage}%` }} />
                      <div className="bg-rose-400 h-full" style={{ width: `${100 - bar.percentage}%` }} />
                    </div>
                    <span className="w-12 text-right font-bold text-slate-800">{bar.percentage}%</span>
                    <span className="w-24 text-right text-slate-400">({bar.present}P / {bar.absent}A)</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* VIEW MODE 2: ATTENDANCE MARKING SHEET */}
      {viewMode === 'marking' && (
        <div className="space-y-6">
          {/* Lock / Permission Warning */}
          {!canEditToday && (
            <div className="p-4 bg-amber-50 border border-amber-300 rounded-xl flex items-center gap-3 text-amber-900 text-sm">
              <Clock className="w-5 h-5 text-amber-600 flex-shrink-0" />
              <div>
                <span className="font-bold">Editing Window Expired: </span>
                This session was marked over 24 hours ago. Teachers cannot modify locked sessions. Please contact the Head of Department (HOD) for administrative amendments.
              </div>
            </div>
          )}

          {/* Quick Actions Bar */}
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Quick Actions:</span>
              <button
                type="button"
                onClick={() => handleBulkSet('PRESENT')}
                className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-bold rounded-lg border border-emerald-200 transition"
              >
                Mark All Present
              </button>
              <button
                type="button"
                onClick={() => handleBulkSet('ABSENT')}
                className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold rounded-lg border border-rose-200 transition"
              >
                Mark All Absent
              </button>
            </div>

            <div className="flex items-center gap-4 text-xs font-semibold">
              <span className="text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-md border border-emerald-200">
                Present: {markingSummary.present}
              </span>
              <span className="text-rose-700 bg-rose-50 px-2.5 py-1 rounded-md border border-rose-200">
                Absent: {markingSummary.absent}
              </span>
              <span className="text-slate-600 bg-slate-50 px-2.5 py-1 rounded-md border border-slate-200">
                Total: {markingSummary.total}
              </span>
            </div>
          </div>

          {/* Marking Table */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600 uppercase">
                    <th className="py-3 px-4 w-16">Roll</th>
                    <th className="py-3 px-4 w-28">Student ID</th>
                    <th className="py-3 px-4">Student Name</th>
                    <th className="py-3 px-4 w-44">Status</th>
                    <th className="py-3 px-4">Remarks (Optional)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(registerData.students || []).map(student => {
                    const currentRec = markingRecords[student.enrollment_id] || { status: 'PRESENT', remarks: '' };
                    return (
                      <tr key={student.enrollment_id} className="hover:bg-slate-50 transition">
                        <td className="py-3 px-4 font-bold text-slate-800">
                          #{String(student.roll_number).padStart(2, '0')}
                        </td>
                        <td className="py-3 px-4 text-xs font-mono text-slate-500">
                          {student.student_id}
                        </td>
                        <td className="py-3 px-4 font-semibold text-slate-900">
                          {student.name}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleSingleChange(student.enrollment_id, 'status', 'PRESENT')}
                              className={`flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-bold transition ${
                                currentRec.status === 'PRESENT'
                                  ? 'bg-emerald-600 text-white shadow-sm'
                                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                              }`}
                            >
                              <Check className="w-3.5 h-3.5" /> P
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSingleChange(student.enrollment_id, 'status', 'ABSENT')}
                              className={`flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-bold transition ${
                                currentRec.status === 'ABSENT'
                                  ? 'bg-rose-600 text-white shadow-sm'
                                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                              }`}
                            >
                              <X className="w-3.5 h-3.5" /> A
                            </button>
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <input
                            type="text"
                            placeholder="Reason for absence or note..."
                            value={currentRec.remarks || ''}
                            onChange={(e) => handleSingleChange(student.enrollment_id, 'remarks', e.target.value)}
                            className="w-full text-xs px-3 py-1.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-indigo-500"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Bottom Sticky Save Bar */}
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
              <span className="text-xs text-slate-500 font-medium">
                Ensure all present/absent statuses are verified before submitting.
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setViewMode('register')}
                  className="px-4 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-700 hover:bg-white transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving || !canEditToday}
                  onClick={handleSaveAttendance}
                  className={`flex items-center gap-2 px-5 py-2 rounded-lg text-xs font-bold text-white shadow-sm transition ${
                    !canEditToday 
                      ? 'bg-slate-400 cursor-not-allowed' 
                      : 'bg-indigo-600 hover:bg-indigo-700'
                  }`}
                >
                  <Save className="w-4 h-4" />
                  {saving ? 'Saving...' : 'Save Attendance'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
'''

page_path.write_text(jsx_code, encoding='utf-8')
print(f"Successfully created TeacherAttendance.jsx at {page_path}")