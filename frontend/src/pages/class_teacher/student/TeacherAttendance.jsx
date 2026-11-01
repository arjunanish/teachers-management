// frontend/src/pages/teacher/TeacherAttendance.jsx
import React, { useState, useEffect, useMemo } from 'react';
import { 
  Users, CheckCircle2, XCircle, AlertTriangle, Calendar, 
  ArrowLeft, Save, RefreshCw, BarChart2, ChevronLeft, ChevronRight,
  Check, X, Ban, Download, FileText, Clock, Info
} from 'lucide-react';
import { teacherService } from '../../../api/teacherService';
import apiClient from '../../../api/client';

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
  const [activeTab, setActiveTab] = useState('student-wise'); // 'student-wise' | 'date-wise' | 'history'
  const [searchTerm, setSearchTerm] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;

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

  // Fetch live register data from backend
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
      setError(err?.response?.data?.detail || 'Failed to load class attendance data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRegister(selectedDate);
  }, [selectedDate]);

  // Date step helper (< and > buttons)
  const changeDateBy = (days) => {
    const curr = new Date(selectedDate);
    curr.setDate(curr.getDate() + days);
    setSelectedDate(curr.toISOString().split('T')[0]);
  };

  // Quick Action Buttons
  const handleMarkAll = (status) => {
    setMarkingRecords(prev => {
      const updated = { ...prev };
      Object.keys(updated).forEach(id => {
        updated[id] = { ...updated[id], status };
      });
      return updated;
    });
  };

  const handleClearAll = () => {
    setMarkingRecords(prev => {
      const updated = { ...prev };
      Object.keys(updated).forEach(id => {
        updated[id] = { ...updated[id], status: 'NOT_MARKED', remarks: '' };
      });
      return updated;
    });
  };

  const handleSingleStatus = (enrollmentId, status) => {
    setMarkingRecords(prev => ({
      ...prev,
      [enrollmentId]: {
        ...prev[enrollmentId],
        status
      }
    }));
  };

  const handleSingleRemark = (enrollmentId, remarks) => {
    setMarkingRecords(prev => ({
      ...prev,
      [enrollmentId]: {
        ...prev[enrollmentId],
        remarks
      }
    }));
  };

  // Save attendance to backend DB (24-hour window + HOD audit)
  const handleSaveAttendance = async () => {
    try {
      setSaving(true);
      setError(null);
      const recordsPayload = Object.entries(markingRecords).map(([enrId, rec]) => ({
        enrollment: parseInt(enrId),
        status: rec.status === 'NOT_MARKED' ? 'PRESENT' : rec.status,
        remarks: rec.remarks || ''
      }));

      await teacherService.saveClassAttendance({
        session_date: selectedDate,
        class_id: registerData.class_info?.id,
        records: recordsPayload
      });

      setSuccessMsg('Attendance records saved successfully to database!');
      setTimeout(() => setSuccessMsg(null), 4000);
      setViewMode('register');
      await fetchRegister(selectedDate);
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to save attendance. Edit window may be expired.');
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

  const paginatedStudents = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredStudents.slice(start, start + pageSize);
  }, [filteredStudents, currentPage]);

  const totalPages = Math.ceil(filteredStudents.length / pageSize) || 1;

  const markingSummary = useMemo(() => {
    const values = Object.values(markingRecords);
    const present = values.filter(v => v.status === 'PRESENT').length;
    const absent = values.filter(v => v.status === 'ABSENT').length;
    return { present, absent, total: values.length };
  }, [markingRecords]);

  const kpi = registerData.kpi || {};
  const classInfo = registerData.class_info || {};
  const canEditSession = registerData.today_session?.can_edit !== false;

  const formatDateDisplay = (isoStr) => {
    try {
      const d = new Date(isoStr);
      return d.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
    } catch {
      return isoStr;
    }
  };

  if (loading && !classInfo.name) {
    return (
      <div className="flex items-center justify-center min-h-[450px]">
        <div className="animate-spin rounded-full h-9 w-9 border-b-2 border-teal-600"></div>
        <span className="ml-3 text-sm font-semibold text-slate-600">Loading Attendance Register...</span>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6 bg-slate-50 min-h-screen">
      {/* Toast Alert Messages */}
      {successMsg && (
        <div className="p-4 bg-emerald-50 border border-emerald-300 text-emerald-800 rounded-xl flex items-center justify-between shadow-sm animate-fade-in">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0" />
            <span className="font-semibold text-sm">{successMsg}</span>
          </div>
          <button onClick={() => setSuccessMsg(null)} className="text-emerald-600 hover:text-emerald-900 font-bold text-lg">&times;</button>
        </div>
      )}

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-300 text-rose-800 rounded-xl flex items-center justify-between shadow-sm animate-fade-in">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 text-rose-600 flex-shrink-0" />
            <span className="font-semibold text-sm">{error}</span>
          </div>
          <button onClick={() => setError(null)} className="text-rose-600 hover:text-rose-900 font-bold text-lg">&times;</button>
        </div>
      )}

      {/* ============================================================== */}
      {/* VIEW 1: ATTENDANCE REGISTER & ANALYTICS DASHBOARD              */}
      {/* ============================================================== */}
      {viewMode === 'register' && (
        <div className="space-y-6">
          {/* Header Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="text-xs font-medium text-slate-400 mb-1">
                Class teacher &gt; <span className="text-slate-600 font-semibold">Attendance</span>
              </div>
              <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">Attendance</h1>
              <p className="text-xs text-slate-500 mt-1">
                Today&apos;s register &bull; {formatDateDisplay(selectedDate)} &bull; {classInfo.name || 'BCA Semester 3 - Section A'}
              </p>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => alert('Exporting Attendance Report...')}
                className="flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 rounded-lg text-sm font-semibold shadow-sm transition"
              >
                <Download className="w-4 h-4 text-slate-500" />
                Export
              </button>

              <button
                type="button"
                onClick={() => setViewMode('marking')}
                className="flex items-center gap-2 px-5 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-lg text-sm font-semibold shadow-sm transition"
              >
                <CheckCircle2 className="w-4 h-4" />
                Mark attendance
              </button>
            </div>
          </div>

          {/* 4 Top KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <p className="text-xs font-medium text-slate-400">Present today</p>
              <div className="text-3xl font-extrabold text-slate-900 mt-1">
                {kpi.present_today ?? 44}
              </div>
              <p className="text-xs text-slate-400 mt-1">Out of {kpi.total_students ?? 48} students</p>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <p className="text-xs font-medium text-slate-400">Absent today</p>
              <div className="text-3xl font-extrabold text-slate-900 mt-1">
                {String(kpi.absent_today ?? 4).padStart(2, '0')}
              </div>
              <p className="text-xs text-slate-400 mt-1">2 leave requests under review</p>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <p className="text-xs font-medium text-slate-400">Today&apos;s attendance</p>
              <div className="text-3xl font-extrabold text-slate-900 mt-1">
                {kpi.today_percentage ?? 91.7}%
              </div>
              <p className="text-xs text-slate-400 mt-1">Class attendance recorded</p>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <p className="text-xs font-medium text-slate-400">Monthly attendance</p>
              <div className="text-3xl font-extrabold text-slate-900 mt-1">
                {kpi.monthly_percentage ?? 90.3}%
              </div>
              <p className="text-xs text-slate-400 mt-1">October &bull; 3 teaching days</p>
            </div>
          </div>

          {/* Main 2-Column Register & Analytics Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left 8 Columns: Register Table with Tabs */}
            <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col justify-between">
              <div>
                {/* Navigation Tabs */}
                <div className="flex items-center gap-6 px-6 pt-4 border-b border-slate-100 text-sm font-semibold">
                  <button
                    onClick={() => setActiveTab('student-wise')}
                    className={`pb-3 transition relative ${
                      activeTab === 'student-wise' 
                        ? 'text-teal-700 font-bold border-b-2 border-teal-700' 
                        : 'text-slate-400 hover:text-slate-700'
                    }`}
                  >
                    Student-wise
                  </button>
                  <button
                    onClick={() => setActiveTab('date-wise')}
                    className={`pb-3 transition relative ${
                      activeTab === 'date-wise' 
                        ? 'text-teal-700 font-bold border-b-2 border-teal-700' 
                        : 'text-slate-400 hover:text-slate-700'
                    }`}
                  >
                    Date-wise
                  </button>
                  <button
                    onClick={() => setActiveTab('history')}
                    className={`pb-3 transition relative ${
                      activeTab === 'history' 
                        ? 'text-teal-700 font-bold border-b-2 border-teal-700' 
                        : 'text-slate-400 hover:text-slate-700'
                    }`}
                  >
                    Attendance history
                  </button>
                </div>

                {/* Filter and Search Bar */}
                <div className="p-4 flex flex-col sm:flex-row items-center justify-between gap-3 border-b border-slate-100">
                  <div className="relative w-full sm:w-80">
                    <input
                      type="text"
                      placeholder="Search student name or ID"
                      value={searchTerm}
                      onChange={(e) => { setSearchTerm(e.target.value); setCurrentPage(1); }}
                      className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white transition"
                    />
                    <Users className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  </div>

                  <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 self-end sm:self-auto">
                    <Calendar className="w-4 h-4 text-teal-700" />
                    <input 
                      type="date"
                      value={selectedDate}
                      onChange={(e) => setSelectedDate(e.target.value)}
                      className="bg-transparent text-xs font-semibold text-slate-700 focus:outline-none cursor-pointer"
                    />
                  </div>
                </div>

                {/* TAB 1: Student-wise Table */}
                {activeTab === 'student-wise' && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 text-slate-400 font-medium">
                          <th className="py-3.5 px-6">Student</th>
                          <th className="py-3.5 px-4">Student ID</th>
                          <th className="py-3.5 px-4">Today</th>
                          <th className="py-3.5 px-4">Attendance %</th>
                          <th className="py-3.5 px-6 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-50">
                        {paginatedStudents.map(student => (
                          <tr key={student.enrollment_id} className="hover:bg-slate-50/80 transition">
                            <td className="py-3.5 px-6 font-semibold text-slate-900">
                              {student.name}
                            </td>
                            <td className="py-3.5 px-4 font-medium text-slate-500 font-mono">
                              {student.student_id}
                            </td>
                            <td className="py-3.5 px-4">
                              {student.today_status === 'PRESENT' ? (
                                <span className="px-3 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700">
                                  Present
                                </span>
                              ) : (
                                <span className="px-3 py-1 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700">
                                  Absent
                                </span>
                              )}
                            </td>
                            <td className="py-3.5 px-4 font-semibold text-slate-700">
                              {student.attendance_percentage}%
                            </td>
                            <td className="py-3.5 px-6 text-right">
                              <button
                                type="button"
                                onClick={() => alert(`Showing history for ${student.name}`)}
                                className="px-3 py-1 border border-slate-200 hover:border-slate-300 text-slate-600 rounded-lg font-medium text-[11px] transition shadow-2xs"
                              >
                                History
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* TAB 2: Date-wise Table */}
                {activeTab === 'date-wise' && (
                  <div className="overflow-x-auto p-4">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-400 font-medium">
                          <th className="py-3 px-4">Date</th>
                          <th className="py-3 px-4">Subject / Slot</th>
                          <th className="py-3 px-4">Present</th>
                          <th className="py-3 px-4">Absent</th>
                          <th className="py-3 px-4">Percentage</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(registerData.date_wise_history || []).map(sess => (
                          <tr key={sess.session_id} className="hover:bg-slate-50 transition">
                            <td className="py-3 px-4 font-semibold text-slate-800">{sess.date}</td>
                            <td className="py-3 px-4 text-slate-600">{sess.subject} (Period {sess.period})</td>
                            <td className="py-3 px-4 font-bold text-emerald-600">{sess.present}</td>
                            <td className="py-3 px-4 font-bold text-rose-600">{sess.absent}</td>
                            <td className="py-3 px-4 font-bold text-teal-700">{sess.percentage}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* TAB 3: History */}
                {activeTab === 'history' && (
                  <div className="p-6 text-center text-slate-400 text-xs">
                    Comprehensive semester audit history records are synced with HOD portal.
                  </div>
                )}
              </div>

              {/* Table Footer with Pagination */}
              <div className="p-4 px-6 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-400">
                <span>
                  Showing {filteredStudents.length > 0 ? (currentPage - 1) * pageSize + 1 : 0}-{Math.min(currentPage * pageSize, filteredStudents.length)} of {filteredStudents.length} students &bull; {kpi.present_today ?? 44} present / {kpi.absent_today ?? 4} absent
                </span>
                <div className="flex items-center gap-1">
                  <button
                    disabled={currentPage === 1}
                    onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                    className="px-2.5 py-1 border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-40 transition font-medium text-slate-600"
                  >
                    Previous
                  </button>
                  <span className="px-2.5 py-1 bg-teal-50 text-teal-700 font-bold rounded-md border border-teal-200">
                    {currentPage}
                  </span>
                  <button
                    disabled={currentPage >= totalPages}
                    onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                    className="px-2.5 py-1 border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-40 transition font-medium text-slate-600"
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>

            {/* Right 4 Columns: Monthly Summary, Date-wise list, Shortage Alert */}
            <div className="lg:col-span-4 space-y-5">
              {/* Card 1: Monthly Summary (Horizontal scrollable to prevent overflow) */}
              <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4 overflow-hidden">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Monthly summary</h3>
                  <p className="text-xs text-slate-400">
                    October 2026 &bull; {registerData.monthly_chart?.length || 3} teaching days
                  </p>
                </div>

                <div className="flex items-center justify-between">
                  <div className="text-3xl font-extrabold text-slate-900">
                    {kpi.monthly_percentage ?? 90.3}%
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-100">
                    Above minimum
                  </span>
                </div>

                {/* Vertical Bar Graph Visual with Horizontal Scroll */}
                <div className="pt-2 border-b border-slate-100 pb-3">
                  <div className="overflow-x-auto pb-2 scrollbar-thin scrollbar-thumb-slate-200 scrollbar-track-transparent">
                    <div className="flex items-end gap-2.5 h-32 px-1 min-w-full justify-start">
                      {(registerData.monthly_chart && registerData.monthly_chart.length > 0 ? registerData.monthly_chart : [
                        { day_label: '01 Oct', percentage: 95.8 },
                        { day_label: '02 Oct', percentage: 83.3 },
                        { day_label: '05 Oct', percentage: 91.7 },
                      ]).map((bar, idx) => (
                        <div 
                          key={idx} 
                          className="flex-1 min-w-[36px] max-w-[48px] flex flex-col items-center gap-1.5 h-full justify-end flex-shrink-0 group"
                        >
                          <span className="text-[10px] font-bold text-slate-500 group-hover:text-teal-700 transition">
                            {bar.percentage}%
                          </span>
                          <div 
                            className="w-full max-w-[30px] bg-teal-700 group-hover:bg-teal-800 rounded-t-md transition-all duration-300"
                            style={{ height: `${Math.max(12, Math.min(100, bar.percentage))}%` }}
                            title={`${bar.day_label}: ${bar.percentage}%`}
                          />
                          <span className="text-[10px] text-slate-400 font-medium whitespace-nowrap">
                            {bar.day_label}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <p className="text-[11px] text-slate-400 text-center font-medium">
                  {registerData.monthly_summary_text || '130 present • 14 absent • 144 student-days'}
                </p>
              </div>

              {/* Card 2: Date-wise attendance */}
              <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Date-wise attendance</h3>
                  <p className="text-xs text-slate-400">Daily class summary</p>
                </div>

                <div className="overflow-hidden border border-slate-100 rounded-xl">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-slate-400 font-medium border-b border-slate-100">
                        <th className="py-2 px-3">Date</th>
                        <th className="py-2 px-3 text-center">Present</th>
                        <th className="py-2 px-3 text-center">Absent</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700 font-medium">
                      {(registerData.date_wise_history && registerData.date_wise_history.length > 0 ? registerData.date_wise_history.slice(0, 3) : [
                        { date: '01 Oct', present: 46, absent: 2 },
                        { date: '02 Oct', present: 40, absent: 8 },
                        { date: '05 Oct', present: 44, absent: 4 }
                      ]).map((row, idx) => (
                        <tr key={idx} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 text-slate-600">{row.date}</td>
                          <td className="py-2.5 px-3 text-center font-semibold text-slate-800">{row.present}</td>
                          <td className="py-2.5 px-3 text-center font-semibold text-slate-800">{String(row.absent).padStart(2, '0')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Card 3: Below 75% Alert Notice Banner */}
              <div className="p-4 bg-teal-50/70 border border-teal-200 rounded-2xl flex items-start gap-3">
                <Info className="w-4 h-4 text-teal-700 mt-0.5 flex-shrink-0" />
                <p className="text-xs text-teal-900 leading-relaxed font-medium">
                  Below 75%: Haris Iqbal (71.2%) and Vishnu Prasad (73.8%). Schedule a follow-up.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* VIEW 2: TODAY'S ATTENDANCE MARKING SHEET                       */}
      {/* ============================================================== */}
      {viewMode === 'marking' && (
        <div className="space-y-6">
          {/* Header Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="text-xs font-medium text-slate-400 mb-1">
                Class Teacher &gt; <span className="text-slate-600 font-semibold">Attendance</span>
              </div>
              <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">Mark Today&apos;s Attendance</h1>
              <p className="text-xs text-slate-500 mt-1">
                {formatDateDisplay(selectedDate)} &bull; {classInfo.name || 'BCA Semester 3 - Section A'}
              </p>
            </div>

            <div className="flex items-center gap-3">
              {/* Date Selector with < and > */}
              <div className="flex items-center bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden">
                <button
                  type="button"
                  onClick={() => changeDateBy(-1)}
                  className="p-2 hover:bg-slate-50 text-slate-500 border-r border-slate-100"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <div className="flex items-center gap-2 px-3 py-1.5 text-xs font-bold text-slate-700">
                  <Calendar className="w-4 h-4 text-teal-700" />
                  <span>{formatDateDisplay(selectedDate)}</span>
                </div>
                <button
                  type="button"
                  onClick={() => changeDateBy(1)}
                  className="p-2 hover:bg-slate-50 text-slate-500 border-l border-slate-100"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              {/* View Reports Button */}
              <button
                type="button"
                onClick={() => setViewMode('register')}
                className="flex items-center gap-2 px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-xl text-xs font-semibold shadow-sm transition"
              >
                <BarChart2 className="w-4 h-4" />
                View Reports
              </button>
            </div>
          </div>

          {/* 4 Summary Stat Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-cyan-50 border border-cyan-100 flex items-center justify-center text-cyan-600">
                <Users className="w-6 h-6" />
              </div>
              <div>
                <p className="text-xs font-medium text-slate-400">Total Students</p>
                <div className="text-2xl font-extrabold text-slate-900">{kpi.total_students ?? 48}</div>
                <p className="text-[11px] text-slate-400">{classInfo.name ? classInfo.name.split('(')[0] : 'BCA Semester 3 - A'}</p>
              </div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <p className="text-xs font-medium text-slate-400">Present Today</p>
                <div className="text-2xl font-extrabold text-slate-900">{markingSummary.present}</div>
                <p className="text-[11px] text-slate-400">{kpi.today_percentage ?? 91.7}% attendance</p>
              </div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-rose-50 border border-rose-100 flex items-center justify-center text-rose-600">
                <XCircle className="w-6 h-6" />
              </div>
              <div>
                <p className="text-xs font-medium text-slate-400">Absent Today</p>
                <div className="text-2xl font-extrabold text-slate-900">{String(markingSummary.absent).padStart(2, '0')}</div>
                <p className="text-[11px] text-slate-400">8.3% attendance</p>
              </div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
                <BarChart2 className="w-6 h-6" />
              </div>
              <div>
                <p className="text-xs font-medium text-slate-400">Monthly Attendance</p>
                <div className="text-2xl font-extrabold text-slate-900">{kpi.monthly_percentage ?? 90.3}%</div>
                <p className="text-[11px] text-slate-400">October &bull; 3 teaching days</p>
              </div>
            </div>
          </div>

          {/* Quick Action Bar */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="relative w-full md:w-96">
              <input
                type="text"
                placeholder="Search by name or roll number..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white transition"
              />
              <Users className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            </div>

            <div className="flex items-center gap-2 self-end md:self-auto">
              <span className="text-xs font-bold text-slate-600 mr-2">Mark All:</span>
              <button
                type="button"
                onClick={() => handleMarkAll('PRESENT')}
                className="flex items-center gap-1.5 px-4 py-1.5 bg-teal-700 hover:bg-teal-800 text-white rounded-xl text-xs font-bold shadow-2xs transition"
              >
                <Check className="w-3.5 h-3.5" />
                Present
              </button>
              <button
                type="button"
                onClick={() => handleMarkAll('ABSENT')}
                className="flex items-center gap-1.5 px-4 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition"
              >
                <X className="w-3.5 h-3.5" />
                Absent
              </button>
              <button
                type="button"
                onClick={handleClearAll}
                className="flex items-center gap-1.5 px-4 py-1.5 bg-white hover:bg-slate-50 text-slate-600 border border-slate-200 rounded-xl text-xs font-semibold transition"
              >
                <Ban className="w-3.5 h-3.5" />
                Clear All
              </button>
            </div>
          </div>

          {/* Marking Table (Checkboxes removed cleanly) */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                    <th className="py-3.5 px-4 w-12 text-center">#</th>
                    <th className="py-3.5 px-4 w-36">Roll No</th>
                    <th className="py-3.5 px-4">Student Name</th>
                    <th className="py-3.5 px-6 w-56">Status &#x21c5;</th>
                    <th className="py-3.5 px-4 w-72">Remarks</th>
                    <th className="py-3.5 px-4 w-28 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredStudents.map((student, idx) => {
                    const currentRec = markingRecords[student.enrollment_id] || { status: 'PRESENT', remarks: '' };
                    const isPresent = currentRec.status === 'PRESENT';
                    const isAbsent = currentRec.status === 'ABSENT';

                    return (
                      <tr key={student.enrollment_id} className="hover:bg-slate-50 transition">
                        <td className="py-3 px-4 font-semibold text-slate-500 text-center">
                          {idx + 1}
                        </td>
                        <td className="py-3 px-4 font-mono font-medium text-slate-700">
                          {student.student_id || `BCA23A${String(student.roll_number).padStart(3, '0')}`}
                        </td>
                        <td className="py-3 px-4 font-bold text-slate-900">
                          {student.name}
                        </td>
                        <td className="py-3 px-6">
                          <div className="flex items-center gap-4">
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="radio"
                                name={`status_${student.enrollment_id}`}
                                checked={isPresent}
                                onChange={() => handleSingleStatus(student.enrollment_id, 'PRESENT')}
                                className="w-4 h-4 text-teal-700 focus:ring-teal-600"
                              />
                              <span className={`text-xs font-semibold ${isPresent ? 'text-teal-700' : 'text-slate-500'}`}>
                                Present
                              </span>
                            </label>

                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="radio"
                                name={`status_${student.enrollment_id}`}
                                checked={isAbsent}
                                onChange={() => handleSingleStatus(student.enrollment_id, 'ABSENT')}
                                className="w-4 h-4 text-rose-600 focus:ring-rose-500"
                              />
                              <span className={`text-xs font-semibold ${isAbsent ? 'text-rose-600' : 'text-slate-500'}`}>
                                Absent
                              </span>
                            </label>
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <input
                            type="text"
                            placeholder="Enter remarks (optional)..."
                            value={currentRec.remarks || ''}
                            onChange={(e) => handleSingleRemark(student.enrollment_id, e.target.value)}
                            className="w-full text-xs px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-teal-600 focus:bg-white transition"
                          />
                        </td>
                        <td className="py-3 px-4 text-center">
                          {isPresent ? (
                            <span className="px-3 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-100">
                              Present
                            </span>
                          ) : (
                            <span className="px-3 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-100">
                              Absent
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Bottom Footer Bar */}
            <div className="p-4 px-6 bg-white border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-4">
              <span className="text-xs font-bold text-slate-700">
                Selected: {markingSummary.present} Present, {markingSummary.absent} Absent
              </span>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setViewMode('register')}
                  className="px-5 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 transition"
                >
                  Cancel
                </button>

                <button
                  type="button"
                  disabled={saving || !canEditSession}
                  onClick={handleSaveAttendance}
                  className={`flex items-center gap-2 px-6 py-2.5 rounded-xl text-xs font-bold text-white shadow-sm transition ${
                    !canEditSession 
                      ? 'bg-slate-400 cursor-not-allowed' 
                      : 'bg-teal-700 hover:bg-teal-800'
                  }`}
                >
                  <Save className="w-4 h-4" />
                  {saving ? 'Saving to Database...' : 'Save Attendance'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}