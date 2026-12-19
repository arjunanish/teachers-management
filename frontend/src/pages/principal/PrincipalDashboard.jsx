import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Building2,
  Users,
  GraduationCap,
  Clock,
  Check,
  X,
  Eye,
  Megaphone,
  CalendarClock,
  TrendingUp,
  RefreshCw,
  AlertCircle,
  Plus,
  CheckCircle2,
  CalendarRange,
  FileBarChart2,
  UserCheck,
  Activity,
} from 'lucide-react';
import principalService from '../../api/principalService';

export default function PrincipalDashboard({ academicYear = '2026-27' }) {
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionLoadingId, setActionLoadingId] = useState(null);

  const [summary, setSummary] = useState({
    totalDepartments: 0,
    departmentMeta: '',
    totalFaculty: 0,
    facultyMeta: '',
    totalStudents: 0,
    studentsMeta: '',
    pendingApprovalsCount: 0,
    approvalsMeta: '',
    departmentStrength: [],
    semester1Attendance: null,
    semester3Attendance: null,
    todayAttendancePct: null,
    attendanceRecordsCount: null,
    attendanceComparisonText: '',
    recentActivities: [],
  });

  const [todayTimetable, setTodayTimetable] = useState([]);
  const [pendingApprovals, setPendingApprovals] = useState([]);
  const [notices, setNotices] = useState([]);

  const loadDashboardData = useCallback(async () => {
    try {
      setLoading(true);
      setError('');

      const [summaryRes, timetableRes, approvalsRes, noticesRes, activitiesRes] =
        await Promise.all([
          principalService.getDashboardSummary({ academic_year: academicYear }).catch(() => null),
          principalService.getTodayTimetable({ academic_year: academicYear }).catch(() => []),
          principalService
            .getPendingApprovals({ academic_year: academicYear, status: 'pending' })
            .catch(() => []),
          principalService.getNotices({ academic_year: academicYear, limit: 5 }).catch(() => []),
          typeof principalService.getRecentActivities === 'function'
            ? principalService.getRecentActivities({ academic_year: academicYear, limit: 6 }).catch(() => [])
            : Promise.resolve([]),
        ]);

      if (summaryRes) {
        const rawActivities = Array.isArray(activitiesRes)
          ? activitiesRes
          : activitiesRes?.results || summaryRes.recent_activities || [];

        setSummary({
          totalDepartments: Number(summaryRes.total_departments ?? 0),
          departmentMeta: summaryRes.department_meta || '',
          totalFaculty: Number(summaryRes.total_faculty ?? 0),
          facultyMeta: summaryRes.faculty_meta || '',
          totalStudents: Number(summaryRes.total_students ?? 0),
          studentsMeta: summaryRes.students_meta || '',
          pendingApprovalsCount: Number(summaryRes.pending_approvals_count ?? 0),
          approvalsMeta: summaryRes.approvals_meta || '',
          departmentStrength: Array.isArray(summaryRes.department_strength)
            ? summaryRes.department_strength
            : [],
          semester1Attendance:
            summaryRes.semester_1_attendance !== undefined &&
            summaryRes.semester_1_attendance !== null
              ? Number(summaryRes.semester_1_attendance)
              : null,
          semester3Attendance:
            summaryRes.semester_3_attendance !== undefined &&
            summaryRes.semester_3_attendance !== null
              ? Number(summaryRes.semester_3_attendance)
              : null,
          todayAttendancePct:
            summaryRes.today_attendance_percentage !== undefined &&
            summaryRes.today_attendance_percentage !== null
              ? Number(summaryRes.today_attendance_percentage)
              : summaryRes.today_attendance !== undefined && summaryRes.today_attendance !== null
              ? Number(summaryRes.today_attendance)
              : null,
          attendanceRecordsCount:
            summaryRes.attendance_records_count !== undefined &&
            summaryRes.attendance_records_count !== null
              ? Number(summaryRes.attendance_records_count)
              : null,
          attendanceComparisonText: summaryRes.attendance_comparison_text || '',
          recentActivities: Array.isArray(rawActivities) ? rawActivities : [],
        });
      }

      setTodayTimetable(
        Array.isArray(timetableRes) ? timetableRes : timetableRes?.results || []
      );
      setPendingApprovals(
        Array.isArray(approvalsRes) ? approvalsRes : approvalsRes?.results || []
      );
      setNotices(Array.isArray(noticesRes) ? noticesRes : noticesRes?.results || []);
    } catch (err) {
      setError(err?.response?.data?.detail || err?.message || 'Failed to load dashboard data.');
    } finally {
      setLoading(false);
    }
  }, [academicYear]);

  useEffect(() => {
    loadDashboardData();
  }, [loadDashboardData]);

  const handleReviewApproval = async (itemId, decision) => {
    if (!itemId || actionLoadingId) return;
    try {
      setActionLoadingId(itemId);
      await principalService.reviewApproval(itemId, decision);
      setPendingApprovals((prev) => prev.filter((row) => row.id !== itemId));
      setSummary((prev) => ({
        ...prev,
        pendingApprovalsCount: Math.max(0, prev.pendingApprovalsCount - 1),
      }));
    } catch (err) {
      setError(err?.response?.data?.detail || `Could not ${decision} request.`);
    } finally {
      setActionLoadingId(null);
    }
  };

  const maxDeptCount = summary.departmentStrength.reduce(
    (max, d) => Math.max(max, Number(d.student_count || 0)),
    1
  );

  const sem1Val = summary.semester1Attendance;
  const sem3Val = summary.semester3Attendance;
  const sem1Y = sem1Val !== null ? Math.max(12, Math.min(72, 76 - (sem1Val / 100) * 60)) : 52;
  const sem3Y = sem3Val !== null ? Math.max(12, Math.min(72, 76 - (sem3Val / 100) * 60)) : 32;

  const quickActions = [
    {
      label: '+ New Announcement',
      icon: Plus,
      onClick: () => navigate('/principal/notices'),
    },
    {
      label: 'Approve Leaves',
      icon: CheckCircle2,
      onClick: () => navigate('/principal/approvals'),
    },
    {
      label: 'Master Timetable',
      icon: CalendarRange,
      onClick: () => navigate('/principal/timetable'),
    },
    {
      label: 'Department Reports',
      icon: FileBarChart2,
      onClick: () => navigate('/principal/departments'),
    },
    {
      label: 'Faculty Directory',
      icon: UserCheck,
      onClick: () => navigate('/principal/faculty'),
    },
  ];

  return (
    <div className="space-y-4 pb-10">
      {/* Top Executive Bar & Refresh */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs">
        <div>
          <p className="text-[10px] font-extrabold uppercase tracking-widest text-[#085447]">
            INSTITUTIONAL ADMINISTRATION
          </p>
          <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Executive Overview
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700">
            Academic Year {academicYear}
          </span>
          <button
            type="button"
            onClick={loadDashboardData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 transition cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-teal-700 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Quick Actions Strip */}
      <div className="flex flex-wrap items-center gap-2">
        {quickActions.map(({ label, icon: Icon, onClick }) => (
          <button
            key={label}
            type="button"
            onClick={onClick}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-emerald-50/60 border border-slate-200/90 hover:border-[#085447]/40 text-xs font-bold text-slate-800 shadow-2xs transition cursor-pointer"
          >
            <Icon className="w-3.5 h-3.5 text-[#085447]" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* Subheader */}
      <div>
        <h3 className="text-sm font-black text-slate-900">
          Dashboard{' '}
          <span className="font-medium text-slate-500">
            — Academic overview for session {academicYear}
          </span>
        </h3>
      </div>

      {error && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Top 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div
          onClick={() => navigate('/principal/departments')}
          className="bg-white rounded-2xl p-5 border border-slate-200/80 hover:border-teal-300 shadow-2xs space-y-3 transition cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-600">Total Departments</span>
            <div className="w-9 h-9 rounded-xl bg-teal-50 text-[#085447] flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4" />
            </div>
          </div>
          <p className="text-3xl font-black text-slate-900 tracking-tight">
            {loading ? '—' : summary.totalDepartments}
          </p>
          <p className="text-[11px] font-semibold text-slate-500 truncate">
            {summary.departmentMeta || 'Active academic & language departments'}
          </p>
        </div>

        <div
          onClick={() => navigate('/principal/faculty')}
          className="bg-white rounded-2xl p-5 border border-slate-200/80 hover:border-teal-300 shadow-2xs space-y-3 transition cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-600">Total Faculty</span>
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <p className="text-3xl font-black text-slate-900 tracking-tight">
            {loading ? '—' : summary.totalFaculty}
          </p>
          <p className="text-[11px] font-semibold text-slate-500 truncate">
            {summary.facultyMeta || 'Teaching staff & assigned HODs'}
          </p>
        </div>

        <div
          onClick={() => navigate('/principal/students')}
          className="bg-white rounded-2xl p-5 border border-slate-200/80 hover:border-teal-300 shadow-2xs space-y-3 transition cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-600">Total Students</span>
            <div className="w-9 h-9 rounded-xl bg-cyan-50 text-cyan-800 flex items-center justify-center shrink-0">
              <GraduationCap className="w-4 h-4" />
            </div>
          </div>
          <p className="text-3xl font-black text-slate-900 tracking-tight">
            {loading ? '—' : summary.totalStudents.toLocaleString()}
          </p>
          <p className="text-[11px] font-semibold text-slate-500 truncate">
            {summary.studentsMeta || 'Enrolled students across active batches'}
          </p>
        </div>

        <div
          onClick={() => navigate('/principal/approvals')}
          className="bg-white rounded-2xl p-5 border border-slate-200/80 hover:border-teal-300 shadow-2xs space-y-3 transition cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-600">Pending Approvals</span>
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <p className="text-3xl font-black text-slate-900 tracking-tight">
            {loading ? '—' : summary.pendingApprovalsCount}
          </p>
          <p className="text-[11px] font-bold text-amber-800 truncate">
            {summary.approvalsMeta || 'Awaiting Principal action'}
          </p>
        </div>
      </div>

      {/* Middle Row: Department Strength, Academic Performance Graph, Pending Approvals */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Department-wise Student Strength */}
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs space-y-4">
          <div>
            <h3 className="text-sm font-black text-slate-900">Department-wise Student Strength</h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Live student distribution by department
            </p>
          </div>

          {loading ? (
            <p className="text-xs text-slate-400 py-10 text-center">Loading...</p>
          ) : summary.departmentStrength.length === 0 ? (
            <p className="text-xs text-slate-400 py-10 text-center">
              No department strength records available yet.
            </p>
          ) : (
            <div className="space-y-3">
              {summary.departmentStrength.map((dept) => {
                const count = Number(dept.student_count || 0);
                const pct = Math.min(100, Math.round((count / maxDeptCount) * 100));
                const attLabel =
                  dept.attendance_percentage !== undefined && dept.attendance_percentage !== null
                    ? `${Number(dept.attendance_percentage).toFixed(1)}%`
                    : null;

                return (
                  <div key={dept.code || dept.name} className="space-y-1">
                    <div className="flex items-center justify-between text-xs font-bold text-slate-800 gap-2">
                      <span className="truncate">{dept.name || dept.code}</span>
                      <div className="flex items-center gap-2 shrink-0">
                        {attLabel && (
                          <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                            {attLabel}
                          </span>
                        )}
                        <span className="font-mono text-slate-900">{count}</span>
                      </div>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#0d7363] transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Academic Performance & Semester Attendance (with Trend Graph) */}
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div>
              <h3 className="text-sm font-black text-slate-900">
                Academic Performance &amp; Semester Attendance
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Comparative semester trends &amp; daily attendance
              </p>
            </div>

            <div className="flex items-end justify-between gap-2 pt-1">
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">Semester 1</p>
                <p className="text-base font-black text-[#085447] font-mono">
                  {sem1Val !== null ? `${sem1Val.toFixed(1)}%` : '—'}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[10px] font-bold uppercase text-slate-400">Semester 3</p>
                <p className="text-base font-black text-teal-800 font-mono">
                  {sem3Val !== null ? `${sem3Val.toFixed(1)}%` : '—'}
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-gradient-to-b from-emerald-50/70 to-white border border-emerald-100/80 p-2.5">
              <svg viewBox="0 0 300 85" className="w-full h-20 overflow-visible">
                <defs>
                  <linearGradient id="semTrendFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#0d7363" stopOpacity="0.24" />
                    <stop offset="100%" stopColor="#0d7363" stopOpacity="0.01" />
                  </linearGradient>
                </defs>
                <line
                  x1="16"
                  y1="74"
                  x2="284"
                  y2="74"
                  stroke="#cbd5e1"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                <path
                  d={`M 24 ${sem1Y} C 110 ${sem1Y - 10}, 190 ${sem3Y + 8}, 276 ${sem3Y} L 276 74 L 24 74 Z`}
                  fill="url(#semTrendFill)"
                />
                <path
                  d={`M 24 ${sem1Y} C 110 ${sem1Y - 10}, 190 ${sem3Y + 8}, 276 ${sem3Y}`}
                  fill="none"
                  stroke="#0d7363"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                />
                <circle cx="24" cy={sem1Y} r="4" fill="#085447" />
                <circle cx="276" cy={sem3Y} r="4" fill="#085447" />
              </svg>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-100">
            <div className="flex items-center justify-between text-xs font-bold text-slate-700">
              <span>Today&apos;s Attendance</span>
              <span className="font-mono text-[#085447]">
                {summary.todayAttendancePct !== null
                  ? `${summary.todayAttendancePct.toFixed(1)}%`
                  : '—'}
                {summary.attendanceRecordsCount !== null
                  ? ` · ${summary.attendanceRecordsCount} records`
                  : ''}
              </span>
            </div>
            {summary.attendanceComparisonText && (
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700">
                <TrendingUp className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{summary.attendanceComparisonText}</span>
              </div>
            )}
          </div>
        </div>

        {/* Pending Approvals & Requests */}
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs flex flex-col justify-between space-y-3">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black text-slate-900">Pending Approvals &amp; Requests</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  HOD-approved leaves &amp; registrations awaiting Principal action
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/principal/approvals')}
                className="text-xs font-bold text-[#085447] hover:underline cursor-pointer shrink-0"
              >
                Open Queue →
              </button>
            </div>

            {loading ? (
              <p className="text-xs text-slate-400 py-10 text-center">Loading...</p>
            ) : pendingApprovals.length === 0 ? (
              <p className="text-xs text-slate-400 py-10 text-center">
                No pending approval requests.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                {pendingApprovals.map((req) => (
                  <div
                    key={req.id}
                    className="p-2.5 rounded-xl border border-slate-200/80 bg-slate-50/60 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-slate-900 truncate">
                        {req.requester_name || req.title || 'Request'}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {req.subtitle || req.category || ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => navigate('/principal/approvals')}
                        className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
                        title="Open in Pending Approvals"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      {req.principal_actionable !== false &&
                        (req.item_type === 'FACULTY_LEAVE' ||
                          req.item_type === 'HOD_APPLICATION') && (
                          <>
                            <button
                              type="button"
                              disabled={actionLoadingId === req.id}
                              onClick={() => handleReviewApproval(req.id, 'approve')}
                              className="p-1.5 rounded-lg bg-[#085447] hover:bg-[#064237] text-white cursor-pointer disabled:opacity-50"
                              title="Approve"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={actionLoadingId === req.id}
                              onClick={() => handleReviewApproval(req.id, 'reject')}
                              className="p-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white cursor-pointer disabled:opacity-50"
                              title="Reject"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Row: Today's Timetable & Live Sessions, College Notices, Recent Campus Activities */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Today's Timetable & Live Sessions */}
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-slate-900">
                Today&apos;s Timetable &amp; Live Sessions
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Scheduled sessions &amp; campus activities
              </p>
            </div>
            <CalendarClock className="w-4 h-4 text-teal-700 shrink-0" />
          </div>

          {loading ? (
            <p className="text-xs text-slate-400 py-8 text-center">Loading...</p>
          ) : todayTimetable.length === 0 ? (
            <p className="text-xs text-slate-400 py-8 text-center">
              No timetable slots or live sessions scheduled for today.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto pr-1">
              {todayTimetable.map((slot, idx) => (
                <div
                  key={slot.id || idx}
                  className="py-2.5 flex items-center justify-between gap-2.5"
                >
                  <div className="min-w-0 flex-1 flex items-start gap-2">
                    <span className="text-[11px] font-mono font-bold text-teal-800 bg-teal-50 px-2 py-0.5 rounded-md shrink-0">
                      {slot.period_label ? `${slot.period_label} · ` : ''}
                      {slot.time_label || slot.start_time || '—'}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 truncate">
                        {slot.title || slot.subject_name || slot.activity_title}
                      </p>
                      {(slot.subtitle || slot.department_name) && (
                        <p className="text-[11px] text-slate-500 truncate">
                          {slot.subtitle || slot.department_name}
                        </p>
                      )}
                    </div>
                  </div>
                  {slot.status_label && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                      {slot.status_label}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* College Notices & Announcements */}
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Megaphone className="w-4 h-4 text-teal-700 shrink-0" />
              <h3 className="text-sm font-black text-slate-900">
                College Notices &amp; Announcements
              </h3>
            </div>
            <button
              type="button"
              onClick={() => navigate('/principal/notices')}
              className="text-xs font-bold text-[#085447] hover:underline cursor-pointer shrink-0"
            >
              Manage →
            </button>
          </div>

          {loading ? (
            <p className="text-xs text-slate-400 py-8 text-center">Loading notices...</p>
          ) : notices.length === 0 ? (
            <p className="text-xs text-slate-400 py-8 text-center">
              No notices or announcements published yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto pr-1">
              {notices.map((notice) => (
                <div
                  key={notice.id}
                  className="py-2.5 flex items-start justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 truncate">{notice.title}</p>
                    {notice.posted_by && (
                      <p className="text-[11px] text-slate-500 truncate">{notice.posted_by}</p>
                    )}
                  </div>
                  {notice.time_ago && (
                    <span className="text-[11px] text-slate-400 shrink-0">{notice.time_ago}</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Campus Activities & Movement Log */}
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-teal-700 shrink-0" />
              <h3 className="text-sm font-black text-slate-900">
                Recent Campus Activities &amp; Movement Log
              </h3>
            </div>
          </div>

          {loading ? (
            <p className="text-xs text-slate-400 py-8 text-center">Loading activities...</p>
          ) : summary.recentActivities.length === 0 ? (
            <p className="text-xs text-slate-400 py-8 text-center">
              No recent campus activity logs recorded yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto pr-1">
              {summary.recentActivities.map((act, idx) => (
                <div
                  key={act.id || idx}
                  className="py-2.5 flex items-start justify-between gap-2.5"
                >
                  <span className="text-[11px] font-mono font-bold text-slate-500 shrink-0">
                    {act.time_label || act.time_ago || '—'}
                  </span>
                  <p className="text-xs font-semibold text-slate-800 flex-1 truncate">
                    {act.title || act.message || act.description}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}