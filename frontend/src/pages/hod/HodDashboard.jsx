import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { 
  Users, 
  GraduationCap, 
  BookOpen, 
  CheckSquare, 
  CheckCircle2, 
  FileText, 
  ChevronRight,
  Bell,
  Loader2,
  TrendingUp,
  AlertCircle,
  RefreshCw,
  Calendar
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { hodService } from '../../api/hodService';

export default function HodDashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(null);

  const [dashboardData, setDashboardData] = useState({
    counts: {
      teachers: 0,
      active_teachers: 0,
      students: 0,
      subjects: 0,
      pending_approvals: 0
    },
    pending_approvals_list: [],
    notices: [],
    recent_activity: [],
    timetable: {},
    late_comers: [],
    leave_requests: [],
    semester_attendance: [],
    avg_attendance: 0,
    attendance_threshold: null,
    department: null
  });

  const [actionLoading, setActionLoading] = useState(null);

  const fetchDashboard = async () => {
    try {
      setLoading(true);
      setFetchError(null);
      const sumRes = await hodService.getDashboardSummary();

      if (sumRes) {
        setDashboardData(prev => ({
          ...prev,
          counts: sumRes.counts || prev.counts,
          department: sumRes.department || prev.department,
          recent_activity: Array.isArray(sumRes.recent_activity) ? sumRes.recent_activity : prev.recent_activity,
          notices: Array.isArray(sumRes.notices) ? sumRes.notices : prev.notices,
          pending_approvals_list: Array.isArray(sumRes.pending_approvals_list) 
            ? sumRes.pending_approvals_list 
            : prev.pending_approvals_list,
          timetable: (typeof sumRes.timetable === 'object' && sumRes.timetable !== null) ? sumRes.timetable : prev.timetable,
          late_comers: Array.isArray(sumRes.late_comers) 
            ? sumRes.late_comers 
            : (Array.isArray(sumRes.today_late_comers) ? sumRes.today_late_comers : []),
          leave_requests: Array.isArray(sumRes.leave_requests)
            ? sumRes.leave_requests
            : (Array.isArray(sumRes.faculty_leaves) ? sumRes.faculty_leaves : []),
          semester_attendance: Array.isArray(sumRes.semester_attendance) ? sumRes.semester_attendance : [],
          avg_attendance: typeof sumRes.avg_attendance === 'number' ? sumRes.avg_attendance : 0,
          attendance_threshold: sumRes.attendance_threshold !== undefined ? sumRes.attendance_threshold : null
        }));
      }
    } catch (err) {
      console.error('Failed to load dashboard records:', err);
      setFetchError(err.response?.data?.detail || 'Unable to retrieve dashboard metrics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboard();
  }, []);

  const handleApproveTeacher = async (id, isCrossDept = false) => {
    try {
      setActionLoading(id);
      if (isCrossDept) {
        await hodService.actionCrossDeptFacultyRequest(id, 'APPROVE');
      } else {
        await hodService.approveTeacher(id);
      }
      await fetchDashboard();
    } catch (err) {
      console.error('Approval failed:', err);
    } finally {
      setActionLoading(null);
    }
  };

  const counts = dashboardData.counts || {};
  const notices = dashboardData.notices || [];
  const recent_activity = dashboardData.recent_activity || [];
  const pending_approvals_list = dashboardData.pending_approvals_list || [];
  const timetable = dashboardData.timetable || {};
  const lateComers = dashboardData.late_comers || [];
  const leaveRequests = dashboardData.leave_requests || [];
  const semesterAttendance = dashboardData.semester_attendance || [];
  const avgAttendance = dashboardData.avg_attendance || 0;
  const attendanceThreshold = dashboardData.attendance_threshold;

  const departmentDisplay = typeof dashboardData.department === 'object' && dashboardData.department !== null
    ? `${dashboardData.department.name} (${dashboardData.department.code})`
    : (dashboardData.department || user?.department_name || 'Academic Department');

  const greetingName = [user?.designation, user?.first_name || user?.username]
    .filter(Boolean)
    .join(' ')
    .toUpperCase();

  const timetableSemesters = Object.keys(timetable);

  const cleanMeta = (text) => {
    if (!text) return '';
    return text.replace(/Â·/g, '·').trim();
  };

  // Circular ring calculation for Departmental Avg Attendance
  const ringRadius = 34;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference - ((Math.min(100, Math.max(0, avgAttendance)) || 0) / 100) * ringCircumference;

  return (
    <div className="w-full max-w-[1600px] mx-auto px-3 sm:px-0 pb-6 lg:pb-2 lg:h-[calc(100vh-4.75rem)] flex flex-col justify-between gap-2.5 animate-fadeIn font-sans text-slate-800 overflow-x-hidden lg:overflow-hidden">
      
      {/* 1. Compact Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <p className="text-[9.5px] font-bold text-teal-700 uppercase tracking-wider truncate">
            {greetingName ? `GOOD MORNING, ${greetingName} · ` : ''}{departmentDisplay}
          </p>
          <h1 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight leading-tight">
            Dashboard
          </h1>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-[11px] font-semibold text-slate-700 shadow-2xs">
            <Calendar className="w-3 h-3 text-slate-500" />
            <span>2026-27</span>
          </div>
          <button
            onClick={fetchDashboard}
            disabled={loading}
            className="flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg text-[11px] font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 text-slate-500 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {fetchError && (
        <div className="px-3 py-1.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-[11px] font-semibold flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            <span className="truncate">{fetchError}</span>
          </div>
          <button onClick={fetchDashboard} className="font-bold underline text-rose-700 cursor-pointer shrink-0 ml-2">Retry</button>
        </div>
      )}

      {/* 2. Top 4 Metric Cards Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 shrink-0">
        
        {/* Total Teachers */}
        <Link 
          to="/hod/faculty"
          className="bg-white rounded-xl p-2.5 sm:p-3 border border-slate-100 shadow-[0_1px_6px_rgba(0,0,0,0.02)] hover:border-teal-200/80 transition-all group flex flex-col justify-between gap-1.5 min-w-0"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="w-7 h-7 rounded-lg bg-sky-50 text-sky-700 flex items-center justify-center group-hover:scale-105 transition-transform shrink-0">
              <Users className="w-3.5 h-3.5" />
            </div>
            <span className="text-[9.5px] font-bold text-emerald-700 truncate">
              {counts.active_teachers ?? 0} active
            </span>
          </div>
          <div>
            <h3 className="text-lg sm:text-xl font-black text-slate-900 leading-none">
              {loading ? <Loader2 className="w-4 h-4 animate-spin text-slate-300" /> : (counts.teachers ?? 0)}
            </h3>
            <p className="text-[10px] text-slate-400 font-medium mt-0.5 truncate">Total teachers</p>
          </div>
        </Link>

        {/* Total Students */}
        <Link 
          to="/hod/students"
          className="bg-white rounded-xl p-2.5 sm:p-3 border border-slate-100 shadow-[0_1px_6px_rgba(0,0,0,0.02)] hover:border-teal-200/80 transition-all group flex flex-col justify-between gap-1.5 min-w-0"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="w-7 h-7 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center group-hover:scale-105 transition-transform shrink-0">
              <GraduationCap className="w-3.5 h-3.5" />
            </div>
            <span className="text-[9.5px] font-bold text-teal-700 truncate">
              active enrolled
            </span>
          </div>
          <div>
            <h3 className="text-lg sm:text-xl font-black text-slate-900 leading-none">
              {loading ? <Loader2 className="w-4 h-4 animate-spin text-slate-300" /> : (counts.students ?? 0)}
            </h3>
            <p className="text-[10px] text-slate-400 font-medium mt-0.5 truncate">Total students</p>
          </div>
        </Link>

        {/* Total Subjects */}
        <Link 
          to="/hod/faculty"
          className="bg-white rounded-xl p-2.5 sm:p-3 border border-slate-100 shadow-[0_1px_6px_rgba(0,0,0,0.02)] hover:border-amber-200/80 transition-all group flex flex-col justify-between gap-1.5 min-w-0"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="w-7 h-7 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center group-hover:scale-105 transition-transform shrink-0">
              <BookOpen className="w-3.5 h-3.5" />
            </div>
            <span className="text-[9.5px] font-bold text-teal-700 truncate">
              {timetableSemesters.length > 0 ? `${timetableSemesters.length} semesters` : 'curriculum'}
            </span>
          </div>
          <div>
            <h3 className="text-lg sm:text-xl font-black text-slate-900 leading-none">
              {loading ? <Loader2 className="w-4 h-4 animate-spin text-slate-300" /> : (counts.subjects ?? 0)}
            </h3>
            <p className="text-[10px] text-slate-400 font-medium mt-0.5 truncate">Total subjects</p>
          </div>
        </Link>

        {/* Pending Approvals */}
        <Link 
          to="/hod/pending-approvals"
          className="bg-white rounded-xl p-2.5 sm:p-3 border border-slate-100 shadow-[0_1px_6px_rgba(0,0,0,0.02)] hover:border-rose-200/80 transition-all group flex flex-col justify-between gap-1.5 min-w-0"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center group-hover:scale-105 transition-transform shrink-0">
              <CheckSquare className="w-3.5 h-3.5" />
            </div>
            {(counts.pending_approvals ?? 0) > 0 && (
              <span className="text-[9.5px] font-bold text-rose-600 truncate">
                {counts.pending_approvals} urgent
              </span>
            )}
          </div>
          <div>
            <h3 className="text-lg sm:text-xl font-black text-slate-900 leading-none">
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin text-slate-300" />
              ) : (
                String(counts.pending_approvals ?? 0).padStart(2, '0')
              )}
            </h3>
            <p className="text-[10px] text-slate-400 font-medium mt-0.5 truncate">Pending approvals</p>
          </div>
        </Link>

      </div>

      {/* 3. Middle Row: Notice Board (3) | Today's late comers (3) | Departmental (6) */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 lg:flex-1 lg:min-h-0">
        
        {/* Notice Board (3 cols) */}
        <div className="md:col-span-4 lg:col-span-3 bg-white rounded-xl p-3 border border-slate-100 shadow-[0_1px_6px_rgba(0,0,0,0.02)] flex flex-col min-h-0">
          <div className="flex items-center justify-between pb-1.5 border-b border-slate-50 shrink-0">
            <div>
              <h3 className="text-xs font-bold text-slate-900 leading-tight">Notice Board</h3>
              <p className="text-[9px] text-slate-400">Latest updates</p>
            </div>
            <Bell className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </div>

          <div className="mt-1.5 space-y-1.5 text-xs overflow-y-auto pr-0.5 flex-1">
            {notices.length === 0 ? (
              <p className="py-4 text-center text-slate-400 text-[10.5px]">No active notices published.</p>
            ) : (
              notices.map((item, idx) => (
                <div key={`notice-${item.id || idx}`} className="py-1 border-b border-slate-50 last:border-b-0">
                  <p className="font-bold text-slate-800 text-[10.5px] leading-snug line-clamp-2">{item.title}</p>
                  <p className="text-[9px] text-slate-400 mt-0.5">Last date : {item.date}</p>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Today's Late Comers (3 cols) */}
        <div className="md:col-span-4 lg:col-span-3 bg-white rounded-xl p-3 border border-slate-100 shadow-[0_1px_6px_rgba(0,0,0,0.02)] flex flex-col min-h-0">
          <div className="flex items-center justify-between pb-1.5 border-b border-slate-50 shrink-0">
            <div>
              <h3 className="text-xs font-bold text-slate-900 leading-tight">Today&apos;s late comers</h3>
              <p className="text-[9px] text-slate-400">Daily arrival logs</p>
            </div>
            <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-amber-50 text-amber-700 border border-amber-100 shrink-0">
              {lateComers.length} late
            </span>
          </div>

          <div className="mt-1.5 space-y-1.5 text-xs overflow-y-auto pr-0.5 flex-1">
            {lateComers.length === 0 ? (
              <div className="py-4 text-center text-slate-400 text-[10.5px]">
                No students marked late today.
              </div>
            ) : (
              lateComers.slice(0, 5).map((student, idx) => {
                const semLabel = student.semester || student.cohort_display || '';
                const timeStr = student.arrival_time || student.time || 'Late';

                return (
                  <div 
                    key={`late-${student.id || student.student_id || idx}`}
                    className="py-1 px-1.5 rounded-lg hover:bg-slate-50 flex items-center justify-between gap-1.5 font-medium text-slate-700"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-bold text-slate-500 text-[10px] shrink-0">{idx + 1}.</span>
                      <span className="text-[10.5px] font-semibold text-slate-800 truncate">
                        {student.name} {semLabel ? `-${semLabel}` : ''}
                      </span>
                    </div>
                    <span className="text-[9.5px] font-bold text-amber-700 shrink-0 whitespace-nowrap">
                      -{timeStr}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Departmental Attendance Overview (6 cols) */}
        <div className="md:col-span-4 lg:col-span-6 bg-white rounded-xl p-3 border border-slate-100 shadow-[0_1px_6px_rgba(0,0,0,0.02)] flex flex-col justify-between min-h-0">
          <div className="flex items-center justify-between pb-1.5 border-b border-slate-50 shrink-0">
            <div>
              <h3 className="text-xs font-bold text-slate-900 leading-tight">Departmental</h3>
              <p className="text-[9px] text-slate-400">Academic performance and attendance at a glance</p>
            </div>
            <Link to="/hod/students" className="text-[10px] font-bold text-teal-700 hover:underline shrink-0">
              View report
            </Link>
          </div>

          <div className="my-auto py-1">
            {semesterAttendance.length === 0 && avgAttendance === 0 ? (
              <p className="py-4 text-center text-slate-400 text-[10.5px]">No attendance records computed yet.</p>
            ) : (
              <div className="flex items-center gap-4">
                <div className="relative w-20 h-20 flex items-center justify-center shrink-0">
                  <svg className="w-full h-full transform -rotate-90" viewBox="0 0 80 80">
                    <circle
                      cx="40"
                      cy="40"
                      r={ringRadius}
                      stroke="#e2e8f0"
                      strokeWidth="6"
                      fill="transparent"
                    />
                    <circle
                      cx="40"
                      cy="40"
                      r={ringRadius}
                      stroke="#0d9488"
                      strokeWidth="6"
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={ringDashOffset}
                      strokeLinecap="round"
                      fill="transparent"
                    />
                  </svg>
                  <div className="absolute flex flex-col items-center">
                    <span className="text-xs font-black text-slate-900 leading-none">{avgAttendance}%</span>
                    <span className="text-[7.5px] text-slate-400 mt-0.5">Avg. attendance</span>
                  </div>
                </div>

                <div className="flex-1 space-y-1.5 text-[10px] font-semibold text-slate-600 min-w-0 max-h-24 overflow-y-auto pr-0.5">
                  {semesterAttendance.map((sem, idx) => (
                    <div key={`sem-att-${sem.id || sem.label || 'sem'}-${idx}`}>
                      <div className="flex justify-between items-center mb-0.5 gap-1">
                        <div className="flex items-center gap-1 truncate">
                          <span className="truncate">{sem.label}</span>
                          {sem.batch && (
                            <span className="text-[8.5px] text-slate-400 font-normal shrink-0">({sem.batch})</span>
                          )}
                        </div>
                        <span className="font-bold text-slate-800 shrink-0">{sem.percentage}%</span>
                      </div>
                      <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div 
                          className={`h-full rounded-full transition-all duration-300 ${sem.percentage < 90 ? 'bg-amber-600' : 'bg-teal-700'}`}
                          style={{ width: `${Math.min(100, Math.max(0, sem.percentage))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {attendanceThreshold !== null && (
            <div className="px-2.5 py-1 bg-slate-50/80 rounded-lg border border-slate-100 flex items-center justify-between text-[9.5px] text-slate-500 shrink-0">
              <span className="flex items-center gap-1">
                <TrendingUp className="w-3 h-3 text-teal-700" />
                Department threshold
              </span>
              <span className="font-bold text-emerald-700">≥ {attendanceThreshold}% required</span>
            </div>
          )}
        </div>

      </div>

      {/* 4. Bottom Bento Section: Left 9 Cols (Recent Activity + Pending Approvals + Today's Timetable) & Right 3 Cols (Leave Management) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 lg:flex-[1.35] lg:min-h-0">
        
        {/* Left 9 Columns */}
        <div className="lg:col-span-9 flex flex-col justify-between gap-2.5 min-h-0">
          
          {/* Top Sub-Row: Recent Activity (3) + Pending Approvals (6) */}
          <div className="grid grid-cols-1 md:grid-cols-9 gap-2.5 lg:flex-1 lg:min-h-0">
            
            {/* Recent Activity (3 cols) */}
            <div className="md:col-span-3 bg-white rounded-xl p-3 border border-slate-100 shadow-[0_1px_6px_rgba(0,0,0,0.02)] flex flex-col min-h-0">
              <div className="pb-1.5 border-b border-slate-50 shrink-0">
                <h3 className="text-xs font-bold text-slate-900 leading-tight">Recent activity</h3>
                <p className="text-[9px] text-slate-400">Latest operational updates</p>
              </div>

              <div className="mt-1.5 space-y-1.5 text-xs overflow-y-auto pr-0.5 flex-1">
                {recent_activity.length === 0 ? (
                  <p className="py-4 text-center text-slate-400 text-[10.5px]">No recent activity recorded.</p>
                ) : (
                  recent_activity.map((act, idx) => (
                    <div key={`act-${act.id || idx}`} className="flex items-start gap-2">
                      <div className="w-6 h-6 rounded-md bg-teal-50 text-teal-700 flex items-center justify-center shrink-0 mt-0.5">
                        {act.type === 'attendance' ? <CheckCircle2 className="w-3 h-3" /> :
                         act.type === 'registration' ? <Users className="w-3 h-3" /> :
                         <FileText className="w-3 h-3" />}
                      </div>
                      <div className="min-w-0">
                        <p className="font-bold text-slate-800 text-[10px] truncate leading-tight">{act.title}</p>
                        <p className="text-[9px] text-slate-400 truncate leading-tight mt-0.5">{cleanMeta(act.subtitle)}</p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Pending Approvals (6 cols) */}
            <div className="md:col-span-6 bg-white rounded-xl p-3 border border-slate-100 shadow-[0_1px_6px_rgba(0,0,0,0.02)] flex flex-col min-h-0">
              <div className="flex items-center justify-between pb-1.5 border-b border-slate-50 shrink-0 gap-2">
                <div className="min-w-0">
                  <h3 className="text-xs font-bold text-slate-900 leading-tight truncate">Pending approvals</h3>
                  <p className="text-[9px] text-slate-400 truncate">Requests that need your attention</p>
                </div>
                <Link to="/hod/pending-approvals" className="text-[10px] font-bold text-teal-700 hover:underline flex items-center gap-0.5 shrink-0">
                  View all <ChevronRight className="w-3 h-3" />
                </Link>
              </div>

              <div className="overflow-x-auto overflow-y-auto w-full flex-1 mt-1">
                <table className="w-full text-left text-xs table-auto">
                  <thead>
                    <tr className="text-[9px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                      <th className="py-1 pr-2">Request</th>
                      <th className="py-1 px-1">Submitted By</th>
                      <th className="py-1 px-1">Status</th>
                      <th className="py-1 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-[10px]">
                    {pending_approvals_list.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-4 text-center text-slate-400 text-[10.5px]">
                          No pending approval requests.
                        </td>
                      </tr>
                    ) : (
                      pending_approvals_list.map((item, idx) => (
                        <tr key={`pending-appr-${item.id || idx}`} className="hover:bg-slate-50/50">
                          <td className="py-1.5 pr-2 font-bold text-slate-800 whitespace-nowrap">{item.request_type}</td>
                          <td className="py-1.5 px-1 max-w-[130px]">
                            <p className="font-bold text-slate-800 truncate">{item.submitted_by}</p>
                            <p className="text-[8.5px] text-slate-400 font-mono truncate">{cleanMeta(item.meta)}</p>
                          </td>
                          <td className="py-1.5 px-1 whitespace-nowrap">
                            <span className="px-2 py-0.5 rounded-full text-[8.5px] font-bold bg-sky-50 text-sky-700 border border-sky-100">
                              ● {item.status}
                            </span>
                          </td>
                          <td className="py-1.5 text-right whitespace-nowrap space-x-1">
                            <Link 
                              to="/hod/pending-approvals"
                              className="px-2 py-0.5 bg-white border border-slate-200 text-slate-700 rounded-md text-[9.5px] font-semibold hover:bg-slate-50 inline-block"
                            >
                              Review
                            </Link>
                            <button 
                              disabled={actionLoading === item.id}
                              onClick={() => handleApproveTeacher(item.id, Boolean(item.is_cross_dept))}
                              className="px-2.5 py-0.5 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-md text-[9.5px] font-bold shadow-2xs transition disabled:opacity-50 cursor-pointer"
                            >
                              {actionLoading === item.id ? '...' : 'Approve'}
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

          </div>

          {/* Bottom Sub-Row: Today's Timetable (Full 9 cols) */}
          <div className="bg-white rounded-xl p-3 border border-slate-100 shadow-[0_1px_6px_rgba(0,0,0,0.02)] flex flex-col lg:flex-1 lg:min-h-0">
            <div className="flex items-center justify-between pb-1.5 border-b border-slate-50 shrink-0 gap-2">
              <div className="min-w-0">
                <h3 className="text-xs font-bold text-slate-900 leading-tight truncate">Today&apos;s Timetable</h3>
              </div>
              <Link to="/hod/timetable" className="text-[10px] font-bold text-teal-700 hover:underline shrink-0">
                View full schedule
              </Link>
            </div>

            <div className="overflow-x-auto overflow-y-auto w-full flex-1 mt-1">
              {timetableSemesters.length === 0 ? (
                <p className="py-4 text-center text-slate-400 text-[10.5px]">No timetable schedule mapped for today.</p>
              ) : (
                <table className="w-full text-center text-xs table-fixed min-w-[500px]">
                  <thead>
                    <tr className="text-[9px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                      <th className="py-1 text-left w-20">Semester</th>
                      <th className="py-1">1ST</th>
                      <th className="py-1">2ND</th>
                      <th className="py-1">3RD</th>
                      <th className="py-1">4TH</th>
                      <th className="py-1">5TH</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-medium text-[10.5px]">
                    {timetableSemesters.map((sem, idx) => {
                      const subjectsForSem = timetable[sem] || [];
                      return (
                        <tr key={`tt-sem-row-${sem}-${idx}`} className="hover:bg-slate-50/50">
                          <td className="py-1.5 text-left font-bold text-slate-800 truncate">{sem}</td>
                          {[0, 1, 2, 3, 4].map((slotIdx) => (
                            <td key={`tt-sem-${sem}-slot-${slotIdx}`} className="py-1.5 px-1 font-semibold text-slate-700 truncate" title={subjectsForSem[slotIdx] || ''}>
                              {subjectsForSem[slotIdx] || '—'}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>

        </div>

        {/* Right 3 Columns: Leave Management Card */}
        <div className="lg:col-span-3 bg-white rounded-xl p-3 border border-slate-100 shadow-[0_1px_6px_rgba(0,0,0,0.02)] flex flex-col min-h-0">
          <div className="flex items-start justify-between pb-1.5 border-b border-slate-50 shrink-0 gap-2">
            <div>
              <h3 className="text-xs font-bold text-slate-900 leading-tight">Leave management</h3>
              <p className="text-[9px] text-slate-400">Review faculty leave requests and coverage</p>
            </div>
            <Link to="/hod/faculty" className="text-[10px] font-bold text-teal-700 hover:underline shrink-0">
              All
            </Link>
          </div>

          <div className="mt-1.5 flex-1 overflow-y-auto pr-0.5">
            {leaveRequests.length === 0 ? (
              <div className="py-6 text-center text-slate-400 text-[10.5px]">
                No faculty leave requests logged today.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="text-[9px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                    <th className="py-1">Faculty</th>
                    <th className="py-1 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-[10px]">
                  {leaveRequests.map((lv, idx) => {
                    const statusText = (lv.status || 'Pending').toUpperCase();
                    const isApproved = statusText === 'APPROVED';
                    return (
                      <tr key={`leave-${lv.id || idx}`} className="hover:bg-slate-50/50">
                        <td className="py-2 pr-1 font-bold text-slate-800 truncate max-w-[125px]">
                          {lv.faculty_name || lv.name}
                        </td>
                        <td className="py-2 text-right whitespace-nowrap">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[8.5px] font-bold border ${
                            isApproved
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${isApproved ? 'bg-emerald-500' : 'bg-amber-500'}`}></span>
                            <span>{lv.status || 'Pending'}</span>
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>

      </div>

    </div>
  );
}