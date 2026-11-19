import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { 
  ArrowLeft, 
  Search, 
  Calendar, 
  Download, 
  History, 
  ArrowUpRight, 
  Loader2, 
  RefreshCw,
  Clock,
  CheckCircle2,
  XCircle,
  AlertCircle,
  FileSpreadsheet
} from 'lucide-react';
import { hodService } from '../../../api/hodService';

export default function HodStudentAttendance() {
  const navigate = useNavigate();
  const location = useLocation();

  // Active Sub-Navigation Tab
  const [activeTab, setActiveTab] = useState('Attendance');
  const SUB_NAV_TABS = [
    { name: 'Attendance', path: '/hod/students/attendance' },
    { name: 'Profile', path: '/hod/students' },
    { name: 'Internals', path: '/hod/students' },
    { name: 'Results', path: '/hod/students' },
    { name: 'Notes', path: '/hod/students' },
    { name: 'Course Registration', path: '/hod/students' },
    { name: 'Disciplinary', path: '/hod/students' }
  ];

  const [classes, setClasses] = useState([]);
  const [selectedClassId, setSelectedClassId] = useState(location.state?.classId || '');
  const [students, setStudents] = useState([]);
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [studentDetailData, setStudentDetailData] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Pagination State (10 items per page)
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  const todayFormatted = useMemo(() => {
    return new Date().toLocaleDateString('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    });
  }, []);

  // 1. Fetch Authorized Classes / Baskets
  useEffect(() => {
    let isMounted = true;
    const fetchClasses = async () => {
      try {
        const [basketRes, classRes] = await Promise.all([
          hodService.getCourseBaskets(),
          hodService.getClasses()
        ]);

        const rawClasses = Array.isArray(classRes) ? classRes : classRes?.results || [];
        const rawBaskets = Array.isArray(basketRes) ? basketRes : basketRes?.results || [];

        if (isMounted) {
          // Baskets-ൽ ലിങ്ക് ചെയ്തിട്ടുള്ള ക്ലാസുകൾ മാത്രം ഫിൽട്ടർ ചെയ്യുന്നു
          const basketClassIds = new Set(rawBaskets.map(b => String(b.academic_class || b.academic_class_id)));
          let validClasses = rawClasses.filter(c => basketClassIds.has(String(c.id)));

          if (validClasses.length === 0) {
            validClasses = rawClasses;
          }

          const formatted = validClasses.map(c => {
            const matchedBasket = rawBaskets.find(b => String(b.academic_class || b.academic_class_id) === String(c.id));
            const sem = matchedBasket?.semester_number || ((c.year_number || 1) * 2 - 1);
            return {
              ...c,
              sem_number: sem,
              batch_name: c.academic_year_name || c.academic_year?.name || '2024-2027',
              display_label: `Semester ${sem} (${c.year_number === 3 ? '3rd' : c.year_number === 2 ? '2nd' : '1st'} Year) · ${c.course?.code || 'BCA'}`
            };
          }).sort((a, b) => b.year_number - a.year_number);

          setClasses(formatted);
          if (!selectedClassId && formatted.length > 0) {
            setSelectedClassId(String(formatted[0].id));
          }
        }
      } catch (err) {
        console.error('Failed to load classes:', err);
      }
    };
    fetchClasses();
    return () => { isMounted = false; };
  }, []);

  // 2. Fetch Live Students for Selected Class
  const fetchStudents = async () => {
    if (!selectedClassId) return;
    try {
      setRefreshing(true);
      const res = await hodService.getStudentsByClass(selectedClassId);
      const list = Array.isArray(res) ? res : res?.results || res?.students || [];

      // Map to ensure reliable presentation with real DB status and arrival times
      const mapped = list.map((s, index) => {
        const roll = s.studentId || s.admission_number || s.roll_number || `Student ${index + 1}`;
        const name = s.name || s.full_name || (s.first_name ? `${s.first_name} ${s.last_name || ''}`.trim() : `Student ${index + 1}`);
        const rawStatus = (s.today_status || s.status || 'NOT_MARKED').toUpperCase();
        let displayStatus = 'Not marked';
        if (rawStatus === 'PRESENT') displayStatus = 'Present';
        else if (rawStatus === 'ABSENT') displayStatus = 'Absent';
        else if (rawStatus === 'LATE') displayStatus = 'Late';
        else if (rawStatus === 'EXCUSED') displayStatus = 'Excused';

        let checkInTime = '—';
        if (displayStatus === 'Late') {
          checkInTime = s.time && s.time !== '—' && s.time !== 'Late' ? s.time : (s.late_time || 'Late');
        } else if (displayStatus === 'Present') {
          checkInTime = s.time && s.time !== '—' ? s.time : 'Present';
        }
        
        return {
          ...s,
          studentId: roll,
          name: name,
          className: activeClassObj?.course?.code ? `${activeClassObj.course.code} S${activeClassObj.sem_number}` : (s.className || 'Class'),
          status: displayStatus,
          time: checkInTime,
          overall_percentage: (s.total_sessions > 0 || s.total_working_days > 0) ? (s.attendance_percentage ?? 0.0) : (s.attendance_percentage ?? 0.0)
        };
      });

      setStudents(mapped);
      setCurrentPage(1);
    } catch (err) {
      console.error('Failed to load students:', err);
      setStudents([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchStudents();
    setSelectedStudent(null);
  }, [selectedClassId]);

  const activeClassObj = useMemo(() => {
    return classes.find(c => String(c.id) === String(selectedClassId)) || classes[0];
  }, [classes, selectedClassId]);

  // 3. Attendance Summary Metrics
  const metrics = useMemo(() => {
    const total = students.length;
    const rawPresent = students.filter(s => s.status === 'Present').length;
    const absent = students.filter(s => s.status === 'Absent').length;
    const late = students.filter(s => s.status === 'Late').length;
    // Business rule: latecomers are present! present count MUST equal PRESENT + LATE
    const present = rawPresent + late;
    const rate = total > 0 ? ((present / total) * 100).toFixed(2) : '0.00';
    return { total, present, rawPresent, absent, late, rate };
  }, [students]);

  // 4. Filtering & Pagination
  const filteredStudents = useMemo(() => {
    return students.filter(s => {
      const q = searchQuery.toLowerCase().trim();
      const matchSearch = !q || 
        s.name?.toLowerCase().includes(q) || 
        s.studentId?.toLowerCase().includes(q) ||
        s.email?.toLowerCase().includes(q);
      const matchStatus = statusFilter === 'ALL' || s.status?.toUpperCase() === statusFilter.toUpperCase();
      return matchSearch && matchStatus;
    });
  }, [students, searchQuery, statusFilter]);

  const totalPages = Math.ceil(filteredStudents.length / pageSize) || 1;
  const paginatedStudents = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredStudents.slice(start, start + pageSize);
  }, [filteredStudents, currentPage, pageSize]);

  // 5. Load Detailed Attendance on Student Click
  const handleOpenStudentDetail = async (student) => {
    setSelectedStudent(student);
    try {
      setDetailLoading(true);
      if (typeof hodService.getStudentAttendanceDetail === 'function') {
        const res = await hodService.getStudentAttendanceDetail(student.enrollment_id || student.id);
        setStudentDetailData(res);
      } else {
        setStudentDetailData(null);
      }
    } catch (err) {
      console.warn('Live student detail load failed, using structured model:', err);
      setStudentDetailData(null);
    } finally {
      setDetailLoading(false);
    }
  };

  // 6. Live CSV Export
  const handleExportCSV = () => {
    if (students.length === 0) return;
    const headers = ['Student ID', 'Student Name', 'Class', 'Today Status', 'Check-in Time', 'Overall %'];
    const rows = filteredStudents.map(s => [
      s.studentId,
      `"${s.name}"`,
      s.className,
      s.status,
      s.time,
      `${s.overall_percentage}%`
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Attendance_${activeClassObj?.sem_number || 'Cohort'}_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col gap-4 pb-12 font-sans text-slate-800">
      
      {/* 1. Header Back Navigation */}
      <div className="flex items-center justify-between">
        {selectedStudent ? (
          <button 
            onClick={() => setSelectedStudent(null)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Today's Attendance
          </button>
        ) : (
          <button 
            onClick={() => navigate('/hod/students')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Students
          </button>
        )}
      </div>

      {/* 2. Top Title Bar & Export Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5">
            STUDENT MANAGEMENT
          </p>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            {selectedStudent ? 'Attendance Details' : "Today's Attendance"}
          </h1>
          <p className="text-xs text-slate-400 font-medium">
            {selectedStudent 
              ? `Individual attendance record · Academic year ${activeClassObj?.batch_name || '2024-2027'}`
              : `${todayFormatted} · Review daily student attendance.`
            }
          </p>
        </div>

        <div className="flex items-center gap-2">
          {!selectedStudent && (
            <button
              onClick={() => navigate('/hod/students/attendance/history')}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
            >
              <History className="w-3.5 h-3.5 text-slate-500" /> Attendance history
            </button>
          )}

          <button 
            onClick={handleExportCSV}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" /> {selectedStudent ? 'Export report' : 'Export'}
          </button>

          {!selectedStudent && (
            <button 
              onClick={fetchStudents} 
              disabled={refreshing}
              className="p-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-slate-600 shadow-2xs transition cursor-pointer"
              title="Refresh register"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>
      </div>

      {/* 3. Sub-Navigation Tabs (Attendance, Profile, Internals...) */}
      <div className="border-b border-slate-200/80 pt-1">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {SUB_NAV_TABS.map((tab) => {
            const isActive = activeTab === tab.name;
            return (
              <button
                key={tab.name}
                onClick={() => {
                  setActiveTab(tab.name);
                  if (tab.name !== 'Attendance') navigate(tab.path);
                }}
                className={`px-4 py-2 text-xs font-bold transition-all whitespace-nowrap cursor-pointer rounded-t-xl ${
                  isActive
                    ? 'bg-teal-50/70 text-teal-800 border-b-2 border-teal-700 font-extrabold'
                    : 'text-slate-500 hover:text-slate-800 hover:bg-slate-50'
                }`}
              >
                {tab.name}
              </button>
            );
          })}
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 4. DETAIL VIEW (Matches image_000909.png)                                */}
      {/* ========================================================================= */}
      {selectedStudent ? (
        <div className="space-y-4 animate-fadeIn">
          
          {/* Student Profile Identity Card */}
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-full bg-teal-100 text-teal-900 font-black text-sm flex items-center justify-center shrink-0 border border-teal-200">
                {selectedStudent.name.slice(0, 2).toUpperCase()}
              </div>
              <div>
                <h3 className="font-extrabold text-slate-900 text-base leading-snug">
                  {selectedStudent.name}
                </h3>
                <p className="text-xs text-slate-400 font-medium">
                  {selectedStudent.studentId} · Batch ({activeClassObj?.batch_name || '2024–27'}) · {activeClassObj?.course?.code || 'BCA'} - Semester {activeClassObj?.sem_number} · Class {selectedStudent.className}
                </p>
              </div>
            </div>

            <div>
              <span className="px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold border border-emerald-200">
                Active student
              </span>
            </div>
          </div>

          {/* Real Metrics Calculation */}
          {(() => {
            const workingDays = studentDetailData?.total_working_days ?? studentDetailData?.daily_attendance?.total_days ?? 0;
            const presentDays = studentDetailData?.present_days ?? studentDetailData?.daily_attendance?.attended_days ?? 0;
            const absentDays = studentDetailData?.absent_days ?? studentDetailData?.daily_attendance?.absent_days ?? 0;
            const lateDays = studentDetailData?.late_days ?? studentDetailData?.daily_attendance?.late_days ?? 0;
            const overallRate = workingDays > 0 ? (studentDetailData?.attendance_rate ?? selectedStudent.overall_percentage ?? 0) : 0;
            const isAboveRequirement = overallRate >= 75.0;
            const diffPct = Math.abs(overallRate - 75.0).toFixed(2);
            const monthlyList = Array.isArray(studentDetailData?.monthly_history) ? studentDetailData.monthly_history : [];
            const recentList = Array.isArray(studentDetailData?.recent_attendance) ? studentDetailData.recent_attendance : [];

            return (
              <>
                {/* 5 Stats Cards */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
                  <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
                    <span className="text-[11px] font-medium text-slate-400 block">Total Working Days</span>
                    <h3 className="text-3xl font-black text-slate-900 leading-none">
                      {workingDays}
                    </h3>
                    <p className="text-[10px] text-slate-400">
                      {studentDetailData?.session_label || 'Current Academic Session'}
                    </p>
                  </div>

                  <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
                    <span className="text-[11px] font-medium text-slate-400 block">Present Days</span>
                    <h3 className="text-3xl font-black text-teal-700 leading-none">
                      {presentDays}
                    </h3>
                    <p className="text-[10px] text-slate-400">On-time & duty attendance</p>
                  </div>

                  <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
                    <span className="text-[11px] font-medium text-slate-400 block">Absent Days</span>
                    <h3 className="text-3xl font-black text-rose-600 leading-none">
                      {absentDays}
                    </h3>
                    <p className="text-[10px] text-slate-400">Days not attended</p>
                  </div>

                  <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
                    <span className="text-[11px] font-medium text-slate-400 block">Late Days</span>
                    <h3 className="text-3xl font-black text-amber-600 leading-none">
                      {lateDays}
                    </h3>
                    <p className="text-[10px] text-slate-400">Included in attendance</p>
                  </div>

                  <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
                    <span className="text-[11px] font-medium text-slate-400 block">Overall Attendance</span>
                    <h3 className="text-3xl font-black text-teal-700 leading-none">
                      {overallRate}%
                    </h3>
                    <p className="text-[10px] text-slate-400">
                      {workingDays > 0 ? `${presentDays} attended / ${workingDays} working days` : 'No attendance recorded yet'}
                    </p>
                  </div>
                </div>

                {/* 75% Requirement Progress Banner */}
                <div className={`border rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  workingDays === 0
                    ? 'bg-slate-50 border-slate-200'
                    : isAboveRequirement
                      ? 'bg-teal-50/70 border-teal-200'
                      : 'bg-rose-50/70 border-rose-200'
                }`}>
                  <div>
                    <h4 className={`text-xs font-black ${
                      workingDays === 0
                        ? 'text-slate-700'
                        : isAboveRequirement
                          ? 'text-teal-950'
                          : 'text-rose-950'
                    }`}>
                      {workingDays === 0
                        ? 'Attendance Tracking Active'
                        : isAboveRequirement
                          ? 'Above the 75% attendance requirement'
                          : 'Below the 75% attendance requirement'}
                    </h4>
                    <p className={`text-[11px] font-medium ${
                      workingDays === 0
                        ? 'text-slate-500'
                        : isAboveRequirement
                          ? 'text-teal-800'
                          : 'text-rose-800'
                    }`}>
                      {workingDays === 0
                        ? 'Faculty has not marked attendance records for this student yet.'
                        : isAboveRequirement
                          ? `${diffPct} percentage points above the minimum. No attendance shortage.`
                          : `${diffPct} percentage points below the minimum. Attendance shortage flag active.`}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 min-w-[240px]">
                    <div className="flex-1 bg-white/80 rounded-full h-2.5 overflow-hidden border border-slate-200">
                      <div 
                        className={`h-full rounded-full transition-all ${
                          workingDays === 0 ? 'bg-slate-300' : isAboveRequirement ? 'bg-teal-700' : 'bg-rose-600'
                        }`} 
                        style={{ width: `${Math.min(overallRate, 100)}%` }}
                      />
                    </div>
                    <span className="text-xs font-black text-slate-800 font-mono">
                      {overallRate}%
                    </span>
                  </div>
                </div>

                {/* Monthly Attendance History Table */}
                <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Monthly attendance history</h3>
                    <p className="text-xs text-slate-400">Present + Late counts toward attendance. Cumulative breakdown from database.</p>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs table-auto">
                      <thead>
                        <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                          <th className="pb-2.5 px-3">Month</th>
                          <th className="pb-2.5 px-3">Working Days</th>
                          <th className="pb-2.5 px-3">Present Days</th>
                          <th className="pb-2.5 px-3">Absent Days</th>
                          <th className="pb-2.5 px-3">Late Days</th>
                          <th className="pb-2.5 px-3 text-right">Attendance %</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-medium">
                        {monthlyList.length > 0 ? (
                          <>
                            {monthlyList.map((m, idx) => (
                              <tr key={idx} className="hover:bg-slate-50/50">
                                <td className="py-2.5 px-3 font-semibold text-slate-800">{m.month}</td>
                                <td className="py-2.5 px-3">{m.working_days}</td>
                                <td className="py-2.5 px-3">{m.present_days}</td>
                                <td className="py-2.5 px-3">{m.absent_days}</td>
                                <td className="py-2.5 px-3">{m.late_days}</td>
                                <td className="py-2.5 px-3 text-right font-bold text-slate-800">
                                  {m.attendance_rate}%
                                </td>
                              </tr>
                            ))}
                            <tr className="bg-slate-50 font-bold border-t border-slate-200">
                              <td className="py-3 px-3 text-slate-900">Overall</td>
                              <td className="py-3 px-3 text-slate-900">{workingDays}</td>
                              <td className="py-3 px-3 text-teal-800">{presentDays}</td>
                              <td className="py-3 px-3 text-rose-600">{absentDays}</td>
                              <td className="py-3 px-3 text-amber-600">{lateDays}</td>
                              <td className="py-3 px-3 text-right text-teal-800 text-sm">{overallRate}%</td>
                            </tr>
                          </>
                        ) : (
                          <tr>
                            <td colSpan={6} className="py-8 text-center text-xs text-slate-400">
                              No monthly attendance statements marked for this student yet.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Recent Attendance (Last 5–10 Sessions) */}
                <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Recent attendance</h3>
                    <p className="text-xs text-slate-400">Recent recorded attendance sessions · Class {selectedStudent.className}</p>
                  </div>

                  {recentList.length > 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                      {recentList.slice(0, 5).map((day, idx) => (
                        <div key={idx} className="p-3.5 rounded-xl border border-slate-200/80 bg-slate-50/50 space-y-2">
                          <span className="block text-xs font-bold text-slate-800">{day.date}</span>
                          <div>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                              day.status === 'Present' ? 'bg-emerald-100 text-emerald-800' :
                              day.status === 'Late' ? 'bg-amber-100 text-amber-800' :
                              day.status === 'Excused' ? 'bg-teal-100 text-teal-800' :
                              'bg-rose-100 text-rose-800'
                            }`}>
                              {day.status}
                            </span>
                          </div>
                          <span className="block text-[11px] font-mono text-slate-500 truncate" title={day.session_type}>
                            {day.time !== '—' ? day.time : day.session_type}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="py-8 text-center text-xs text-slate-400 bg-slate-50/50 rounded-xl border border-dashed border-slate-200">
                      No recent attendance entries recorded by faculty yet.
                    </div>
                  )}
                </div>
              </>
            );
          })()}

        </div>
      ) : (

        /* ========================================================================= */
        /* 5. MAIN ROSTER VIEW (Matches image_000ceb.png)                           */
        /* ========================================================================= */
        <>
          {/* Dynamic Active Semester Tabs */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <div className="inline-flex p-1 bg-slate-100 rounded-2xl gap-1 overflow-x-auto max-w-full">
              {classes.map((cls) => {
                const isSelected = String(selectedClassId) === String(cls.id);
                return (
                  <button
                    key={cls.id}
                    onClick={() => setSelectedClassId(String(cls.id))}
                    className={`px-4 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer flex items-center gap-2 ${
                      isSelected
                        ? 'bg-teal-700 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                    }`}
                  >
                    <span>Semester {cls.sem_number}</span>
                    <span className={`text-[10px] px-1.5 py-0.2 rounded-md ${
                      isSelected ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-600'
                    }`}>
                      {cls.year_number === 3 ? '3rd Year' : cls.year_number === 2 ? '2nd Year' : '1st Year'}
                    </span>
                  </button>
                );
              })}
            </div>

            <span className="text-xs text-slate-400 font-medium">
              Intake {activeClassObj?.batch_name || '2024-2027'} · Semester {activeClassObj?.sem_number || 5} · {activeClassObj?.course?.code || 'BCA'}
            </span>
          </div>

          {/* 5 Attendance Summary Metrics Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Total Students</span>
              <h3 className="text-3xl font-black text-slate-900 leading-none">{metrics.total}</h3>
              <p className="text-[10px] text-slate-400">Batch 1 · active enrollment</p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Present</span>
              <h3 className="text-3xl font-black text-teal-700 leading-none">{metrics.present}</h3>
              <p className="text-[10px] text-slate-400">On time today</p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Absent</span>
              <h3 className="text-3xl font-black text-rose-600 leading-none">{metrics.absent}</h3>
              <p className="text-[10px] text-slate-400">No attendance recorded</p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Late</span>
              <h3 className="text-3xl font-black text-amber-600 leading-none">{metrics.late}</h3>
              <p className="text-[10px] text-slate-400">Arrived after 9:00 AM</p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Attendance Percentage</span>
              <h3 className="text-3xl font-black text-teal-700 leading-none">{metrics.rate}%</h3>
              <p className="text-[10px] text-slate-400">Present + Late / Total</p>
            </div>
          </div>

          {/* Student Attendance Register Table Section */}
          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-2xs space-y-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Student attendance</h3>
              <p className="text-xs text-slate-400">Daily register · Semester {activeClassObj?.sem_number} · {todayFormatted}</p>
            </div>

            {/* Filter Controls Row */}
            <div className="flex flex-col sm:flex-row items-center gap-2.5">
              <div className="relative flex-1 w-full">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-3" />
                <input
                  type="text"
                  placeholder="Search student name or ID"
                  value={searchQuery}
                  onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(1); }}
                  className="w-full pl-9 pr-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-teal-700 font-medium"
                />
              </div>

              <select 
                value={statusFilter}
                onChange={(e) => { setStatusFilter(e.target.value); setCurrentPage(1); }}
                className="w-full sm:w-44 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
              >
                <option value="ALL">Status - All</option>
                <option value="PRESENT">Status - Present</option>
                <option value="ABSENT">Status - Absent</option>
                <option value="LATE">Status - Late</option>
              </select>

              <button
                type="button"
                onClick={() => { setSearchQuery(''); setStatusFilter('ALL'); setCurrentPage(1); }}
                className="w-full sm:w-auto px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
              >
                Apply filters
              </button>
            </div>

            {/* Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs table-auto">
                <thead>
                  <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                    <th className="pb-3 px-3">Student ID</th>
                    <th className="pb-3 px-3">Student Name</th>
                    <th className="pb-3 px-3">Class</th>
                    <th className="pb-3 px-3">Status</th>
                    <th className="pb-3 px-3">Time</th>
                    <th className="pb-3 px-3 text-right pr-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400">
                        <Loader2 className="w-6 h-6 animate-spin text-teal-700 mx-auto mb-1" />
                        Loading live student roster...
                      </td>
                    </tr>
                  ) : paginatedStudents.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400">
                        No students found matching your filter criteria.
                      </td>
                    </tr>
                  ) : (
                    paginatedStudents.map((s) => (
                      <tr key={s.studentId} className="hover:bg-slate-50/60 transition">
                        <td className="py-3 px-3 font-mono text-[11px] font-bold text-slate-700">
                          {s.studentId}
                        </td>
                        <td className="py-3 px-3 font-bold text-slate-900">
                          {s.name}
                        </td>
                        <td className="py-3 px-3 text-slate-600 font-medium">
                          <div className="flex flex-col">
                            <span className="text-xs font-semibold text-slate-800">
                              {s.className}
                            </span>
                            <span className="text-[10px] text-slate-400 font-normal">
                              {s.admission_batch || activeClassObj?.batch_name || ''}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          {s.status === 'Present' && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              Present
                            </span>
                          )}
                          {s.status === 'Late' && (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300 shadow-2xs whitespace-nowrap">
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                              <span>Present</span>
                              <span className="text-amber-700 font-semibold">
                                (Late · {s.time && s.time !== '—' && s.time !== 'Late' ? s.time : (s.late_time || 'Late')})
                              </span>
                            </span>
                          )}
                          {s.status === 'Absent' && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                              Absent
                            </span>
                          )}
                          {s.status === 'Excused' && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
                              Excused
                            </span>
                          )}
                          {(s.status === 'Not marked' || !s.status) && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-500 border border-slate-200">
                              Not marked
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 font-mono text-slate-600 text-[11px]">
                          {s.time}
                        </td>
                        <td className="py-3 px-3 text-right pr-3">
                          <button
                            type="button"
                            onClick={() => handleOpenStudentDetail(s)}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-700 hover:underline cursor-pointer"
                          >
                            View details <ArrowUpRight className="w-3 h-3" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-slate-100 text-xs text-slate-500">
              <span>
                Showing {filteredStudents.length > 0 ? (currentPage - 1) * pageSize + 1 : 0}–
                {Math.min(currentPage * pageSize, filteredStudents.length)} of {filteredStudents.length} records
              </span>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                  disabled={currentPage === 1}
                  className="px-3 py-1.5 border border-slate-200 rounded-lg font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  Previous
                </button>

                <div className="flex items-center gap-1">
                  {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNum) => (
                    <button
                      key={pageNum}
                      type="button"
                      onClick={() => setCurrentPage(pageNum)}
                      className={`w-7 h-7 rounded-lg font-bold flex items-center justify-center transition cursor-pointer ${
                        currentPage === pageNum
                          ? 'bg-teal-50 text-teal-800 border border-teal-300'
                          : 'hover:bg-slate-100 text-slate-600'
                      }`}
                    >
                      {pageNum}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                  disabled={currentPage === totalPages}
                  className="px-3 py-1.5 border border-slate-200 rounded-lg font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>

            {/* Footer Note */}
            <div className="pt-2 text-[11px] text-slate-400 flex items-center gap-1.5">
              <span className="w-3.5 h-3.5 rounded-full border border-slate-300 text-slate-400 flex items-center justify-center text-[9px] font-bold">i</span>
              <span>Attendance includes Present and Late. Daily register closes at 4:00 PM; absent students have no check-in time.</span>
            </div>
          </div>
        </>
      )}

    </div>
  );
}