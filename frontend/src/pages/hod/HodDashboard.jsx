import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { 
  Users, 
  GraduationCap, 
  BookOpen, 
  CheckSquare, 
  Clock, 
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
  const semesterAttendance = dashboardData.semester_attendance || [];
  const avgAttendance = dashboardData.avg_attendance || 0;
  const attendanceThreshold = dashboardData.attendance_threshold;

  const departmentDisplay = typeof dashboardData.department === 'object' && dashboardData.department !== null
    ? `${dashboardData.department.name} (${dashboardData.department.code})`
    : (dashboardData.department || user?.department_name || 'Academic Department');

  const timetableSemesters = Object.keys(timetable);

  const cleanMeta = (text) => {
    if (!text) return '';
    return text.replace(/Â·/g, '·').trim();
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-4 animate-fadeIn pb-12 font-sans text-slate-800">
      
      {/* 1. Header with Refresh */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider">
            {departmentDisplay}
          </p>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Dashboard
          </h1>
          <p className="text-xs text-slate-400 font-medium">Department administrative overview and daily operational metrics.</p>
        </div>
        <button
          onClick={fetchDashboard}
          disabled={loading}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs self-start sm:self-auto transition cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {fetchError && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 rounded-2xl text-xs font-semibold flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{fetchError}</span>
          </div>
          <button onClick={fetchDashboard} className="font-bold underline text-rose-700 cursor-pointer">Retry</button>
        </div>
      )}

      {/* 2. Top Metric Cards Row (Real Counts) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        
        {/* Total Teachers */}
        <Link 
          to="/hod/faculty"
          className="bg-white rounded-2xl p-4 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-2 hover:border-teal-200/80 transition-all group block"
        >
          <div className="flex items-center justify-between">
            <div className="w-8 h-8 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center group-hover:scale-105 transition-transform">
              <Users className="w-4 h-4" />
            </div>
            <span className="text-[10px] font-bold text-slate-400">
              {counts.active_teachers ?? 0} active
            </span>
          </div>
          <div>
            <h3 className="text-2xl font-black text-slate-900 leading-tight">
              {loading ? <Loader2 className="w-5 h-5 animate-spin text-slate-300" /> : (counts.teachers ?? 0)}
            </h3>
            <p className="text-[11px] text-slate-400 font-medium">Total teachers</p>
          </div>
        </Link>

        {/* Total Students */}
        <Link 
          to="/hod/students"
          className="bg-white rounded-2xl p-4 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-2 hover:border-teal-200/80 transition-all group block"
        >
          <div className="flex items-center justify-between">
            <div className="w-8 h-8 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center group-hover:scale-105 transition-transform">
              <GraduationCap className="w-4 h-4" />
            </div>
            <span className="text-[10px] font-bold text-teal-700 bg-teal-50 px-2 py-0.5 rounded-full border border-teal-100">
              active enrolled
            </span>
          </div>
          <div>
            <h3 className="text-2xl font-black text-slate-900 leading-tight">
              {loading ? <Loader2 className="w-5 h-5 animate-spin text-slate-300" /> : (counts.students ?? 0)}
            </h3>
            <p className="text-[11px] text-slate-400 font-medium">Total students</p>
          </div>
        </Link>

        {/* Total Subjects */}
        <Link 
          to="/hod/faculty"
          className="bg-white rounded-2xl p-4 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-2 hover:border-amber-200/80 transition-all group block"
        >
          <div className="flex items-center justify-between">
            <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center group-hover:scale-105 transition-transform">
              <BookOpen className="w-4 h-4" />
            </div>
            <span className="text-[10px] font-bold text-slate-400">curriculum</span>
          </div>
          <div>
            <h3 className="text-2xl font-black text-slate-900 leading-tight">
              {loading ? <Loader2 className="w-5 h-5 animate-spin text-slate-300" /> : (counts.subjects ?? 0)}
            </h3>
            <p className="text-[11px] text-slate-400 font-medium">Total subjects</p>
          </div>
        </Link>

        {/* Pending Approvals */}
        <Link 
          to="/hod/faculty"
          className="bg-white rounded-2xl p-4 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-2 hover:border-rose-200/80 transition-all group block"
        >
          <div className="flex items-center justify-between">
            <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center group-hover:scale-105 transition-transform">
              <CheckSquare className="w-4 h-4" />
            </div>
            {(counts.pending_approvals ?? 0) > 0 && (
              <span className="text-[10px] font-bold text-rose-600 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-100">
                {counts.pending_approvals} action required
              </span>
            )}
          </div>
          <div>
            <h3 className="text-2xl font-black text-slate-900 leading-tight">
              {loading ? (
                <Loader2 className="w-5 h-5 animate-spin text-slate-300" />
              ) : (
                String(counts.pending_approvals ?? 0).padStart(2, '0')
              )}
            </h3>
            <p className="text-[11px] text-slate-400 font-medium">Pending approvals</p>
          </div>
        </Link>

      </div>

      {/* 3. Middle Section: Notice Board | Today's Late Comers | Departmental */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        
        {/* Notice Board */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-xs font-bold text-slate-900">Notice Board</h3>
              <p className="text-[10px] text-slate-400">Latest department updates</p>
            </div>
            <Bell className="w-3.5 h-3.5 text-slate-400" />
          </div>

          <div className="space-y-2.5 text-xs">
            {notices.length === 0 ? (
              <p className="py-6 text-center text-slate-400 text-xs">No active notices published.</p>
            ) : (
              notices.map((item, idx) => (
                <div key={`notice-${item.id || idx}`} className="p-2.5 bg-slate-50/80 rounded-xl space-y-0.5 border border-slate-100">
                  <p className="font-bold text-slate-800 text-[11px] truncate">{item.title}</p>
                  <p className="text-[10px] text-slate-400">Date: {item.date}</p>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Today's Late Comers */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-xs font-bold text-slate-900">Today's late comers</h3>
              <p className="text-[10px] text-slate-400">Daily session arrival logs</p>
            </div>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-100">
              {lateComers.length} late
            </span>
          </div>

          <div className="space-y-2 text-xs">
            {lateComers.length === 0 ? (
              <div className="py-6 text-center text-slate-400 text-xs">
                No students marked late today.
              </div>
            ) : (
              lateComers.slice(0, 5).map((student, idx) => {
                const cohortStr = student.cohort_display || [
                  student.course_code || 'BCA',
                  student.year_of_study || 'Year 1',
                  student.semester || 'Sem 1',
                ].filter(Boolean).join(' · ');
                const batchStr = student.admission_batch ? ` (${student.admission_batch})` : '';
                const timeStr = student.arrival_time || student.time || 'Late';

                return (
                  <div 
                    key={`late-${student.id || student.student_id || idx}`}
                    className="py-2 px-2.5 rounded-xl bg-slate-50/70 border border-slate-100/80 flex items-center justify-between gap-2.5 font-medium text-slate-700"
                  >
                    <div className="flex items-center gap-2 min-w-0 pr-1">
                      <span className="font-bold text-slate-400 text-[10px] shrink-0">{idx + 1}.</span>
                      <div className="flex flex-col min-w-0">
                        <span className="text-[11px] font-bold text-slate-800 truncate">
                          {student.name}
                        </span>
                        <span className="text-[10px] text-slate-500 font-medium truncate">
                          {cohortStr}{batchStr}
                        </span>
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-white text-emerald-800 border border-emerald-300 shadow-2xs shrink-0 whitespace-nowrap">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"></span>
                      <span>Present</span>
                      <span className="text-amber-700 font-semibold">(Late · {timeStr})</span>
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Departmental Performance & Attendance */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-xs font-bold text-slate-900">Departmental</h3>
              <p className="text-[10px] text-slate-400">Overall academic attendance</p>
            </div>
            <Link to="/hod/students" className="text-[10px] font-bold text-teal-700 hover:underline">
              View report
            </Link>
          </div>

          {semesterAttendance.length === 0 && avgAttendance === 0 ? (
            <p className="py-6 text-center text-slate-400 text-xs">No attendance records computed yet.</p>
          ) : (
            <div className="flex items-center gap-4 pt-1">
              <div className="w-20 h-20 rounded-full border-4 border-teal-500/20 border-t-teal-700 flex flex-col items-center justify-center shrink-0">
                <span className="text-sm font-black text-slate-900">{avgAttendance}%</span>
                <span className="text-[8px] text-slate-400">Avg. rate</span>
              </div>

              <div className="flex-1 space-y-2 text-[10px] font-semibold text-slate-600">
                {semesterAttendance.map((sem, idx) => (
                  <div key={`sem-att-${sem.id || sem.label || 'sem'}-${idx}`}>
                    <div className="flex justify-between items-center mb-0.5">
                      <div className="flex items-center gap-1.5 truncate pr-1">
                        <span>{sem.label}</span>
                        {sem.batch && (
                          <span className="text-[9px] text-slate-400 font-normal">({sem.batch})</span>
                        )}
                      </div>
                      <span className="font-bold text-slate-800 shrink-0">{sem.percentage}%</span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div 
                        className="bg-teal-700 h-full rounded-full transition-all duration-300"
                        style={{ width: `${Math.min(100, Math.max(0, sem.percentage))}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {attendanceThreshold !== null && (
            <div className="pt-2 border-t border-slate-50 flex items-center justify-between text-[10px] text-slate-500">
              <span>Department threshold</span>
              <span className="font-bold text-emerald-600">≥ {attendanceThreshold}% required</span>
            </div>
          )}
        </div>

      </div>

      {/* 4. Lower-Middle Section: Recent Activity & Pending Approvals */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        
        {/* Recent Activity */}
        <div className="lg:col-span-5 bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-3">
          <div>
            <h3 className="text-xs font-bold text-slate-900">Recent activity</h3>
            <p className="text-[10px] text-slate-400">Live operational ledger</p>
          </div>

          <div className="space-y-3 text-xs">
            {recent_activity.length === 0 ? (
              <p className="py-6 text-center text-slate-400 text-xs">No recent operational activity recorded.</p>
            ) : (
              recent_activity.map((act, idx) => (
                <div key={`act-${act.id || idx}`} className="flex items-start gap-2.5">
                  <div className="w-7 h-7 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center shrink-0 mt-0.5">
                    {act.type === 'attendance' ? <CheckCircle2 className="w-3.5 h-3.5" /> :
                     act.type === 'registration' ? <Users className="w-3.5 h-3.5" /> :
                     <FileText className="w-3.5 h-3.5" />}
                  </div>
                  <div className="min-w-0">
                    <p className="font-bold text-slate-800 text-[11px] truncate">{act.title}</p>
                    <p className="text-[10px] text-slate-400 truncate">{cleanMeta(act.subtitle)}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Pending Approvals Table */}
        <div className="lg:col-span-7 bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-xs font-bold text-slate-900">Pending approvals</h3>
              <p className="text-[10px] text-slate-400">Faculty onboarding requests awaiting department approval</p>
            </div>
            <Link to="/hod/faculty" className="text-[10px] font-bold text-teal-700 hover:underline flex items-center gap-1">
              View directory <ChevronRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="overflow-x-auto w-full">
            <table className="w-full text-left text-xs table-auto">
              <thead>
                <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                  <th className="pb-2">Request</th>
                  <th className="pb-2">Submitted By</th>
                  <th className="pb-2">Status</th>
                  <th className="pb-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-[11px]">
                {pending_approvals_list.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-400 text-xs">
                      No pending approval requests.
                    </td>
                  </tr>
                ) : (
                  pending_approvals_list.map((item, idx) => (
                    <tr key={`pending-appr-${item.id || idx}`} className="hover:bg-slate-50/50">
                      <td className="py-2.5 font-bold text-slate-800">{item.request_type}</td>
                      <td className="py-2.5">
                        <p className="font-bold text-slate-800">{item.submitted_by}</p>
                        <p className="text-[9.5px] text-slate-400 font-mono">{cleanMeta(item.meta)}</p>
                      </td>
                      <td className="py-2.5">
                        <span className="px-2 py-0.5 rounded-full text-[9.5px] font-bold bg-sky-50 text-sky-700 border border-sky-100">
                          ● {item.status}
                        </span>
                      </td>
                      <td className="py-2.5 text-right space-x-1">
                        <Link 
                          to="/hod/pending-approvals"
                          className="px-2 py-1 bg-white border border-slate-200 text-slate-700 rounded-lg text-[10px] font-semibold hover:bg-slate-50 inline-block"
                        >
                          Review
                        </Link>
                        <button 
                          disabled={actionLoading === item.id}
                          onClick={() => handleApproveTeacher(item.id, Boolean(item.is_cross_dept))}
                          className="px-2.5 py-1 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-lg text-[10px] font-bold shadow-2xs transition disabled:opacity-50 cursor-pointer"
                        >
                          {actionLoading === item.id ? 'Approving...' : 'Approve'}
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

      {/* 5. Bottom Section: Today's Timetable Grid */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-xs font-bold text-slate-900">Today's Timetable</h3>
            <p className="text-[10px] text-slate-400">Class schedule mapped to department subjects</p>
          </div>
          <span className="text-[10px] font-bold text-teal-700 bg-teal-50 px-2.5 py-0.5 rounded-full border border-teal-100">
            Active Semester Schedule
          </span>
        </div>

        <div className="overflow-x-auto w-full">
          {timetableSemesters.length === 0 ? (
            <p className="py-8 text-center text-slate-400 text-xs">No timetable schedule mapped for today.</p>
          ) : (
            <table className="w-full text-center text-xs table-fixed min-w-[650px]">
              <thead>
                <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                  <th className="pb-2 text-left w-24">Semester</th>
                  <th className="pb-2">1ST</th>
                  <th className="pb-2">2ND</th>
                  <th className="pb-2">3RD</th>
                  <th className="pb-2">4TH</th>
                  <th className="pb-2">5TH</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-[11px]">
                {timetableSemesters.map((sem, idx) => {
                  const subjectsForSem = timetable[sem] || [];
                  return (
                    <tr key={`tt-sem-row-${sem}-${idx}`}>
                      <td className="py-3 text-left font-bold text-slate-800">{sem}</td>
                      {[0, 1, 2, 3, 4].map((slotIdx) => (
                        <td key={`tt-sem-${sem}-slot-${slotIdx}`} className="py-3 font-semibold text-slate-700">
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
  );
}