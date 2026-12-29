import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Users,
  Clock,
  Check,
  RefreshCw,
  AlertCircle,
  Plus,
  CheckCircle2,
  CalendarRange,
  FileBarChart2,
  UserCheck,
  UserX,
  FileCheck2,
  Bell,
} from 'lucide-react';
import principalService from '../../api/principalService';

const LEVEL_FILTERS = [
  { id: 'ALL', label: 'All' },
  { id: 'UG', label: 'UG (FYUGP)' },
  { id: 'PG', label: 'PG' },
];

const EXCLUDED_DEPT_CODES = new Set(['HINDI', 'HIN', 'LANG_HINDI']);

function isExcludedDepartment(dept) {
  const code = String(dept?.code || '').trim().toUpperCase();
  const name = String(dept?.name || '').trim().toUpperCase();
  return EXCLUDED_DEPT_CODES.has(code) || name === 'HINDI' || name === 'HINDI DEPARTMENT';
}

function formatDateLabel() {
  return new Date().toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatPct(val) {
  if (val === undefined || val === null || Number.isNaN(Number(val))) return '—';
  return `${Number(val).toFixed(1)}%`;
}

export default function PrincipalDashboard({ academicYear = '2026-27' }) {
  const navigate = useNavigate();

  const [levelFilter, setLevelFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionLoadingId, setActionLoadingId] = useState(null);

  const [summary, setSummary] = useState({
    absentStudentsTotal: 0,
    absentUg: 0,
    absentPg: 0,
    overallAttendancePct: null,

    lateComersTotal: 0,
    lateUg: 0,
    latePg: 0,
    lateMeta: '',

    facultyOnLeaveTotal: 0,
    leaveUg: 0,
    leavePg: 0,
    leaveMeta: '',

    pendingApprovalsCount: 0,
    approvalsUg: 0,
    approvalsPg: 0,
    approvalsMeta: '',

    ugTotalEnrolled: 0,
    ugActiveBatches: 0,
    ugAttendancePct: null,
    ugDepartments: [],

    pgTotalEnrolled: 0,
    pgActiveBatches: 0,
    pgAttendancePct: null,
    pgProgrammes: [],

    ugPeriods: [],
    ugLiveSummary: '',
    pgPeriods: [],
    pgLiveSummary: '',
    substitutionsSummary: '',
  });

  const [facultyLeaves, setFacultyLeaves] = useState([]);
  const [pendingApprovals, setPendingApprovals] = useState([]);

  const loadDashboardData = useCallback(async () => {
    try {
      setLoading(true);
      setError('');

      const params = {
        academic_year: academicYear,
        ...(levelFilter !== 'ALL' ? { academic_level: levelFilter } : {}),
      };

      const [summaryRes, approvalsRes, leavesRes] = await Promise.all([
        principalService.getDashboardSummary(params).catch(() => null),
        principalService
          .getPendingApprovals({ ...params, status: 'pending' })
          .catch(() => []),
        typeof principalService.getFacultyLeaves === 'function'
          ? principalService.getFacultyLeaves({ ...params, limit: 5 }).catch(() => [])
          : Promise.resolve([]),
      ]);

      if (summaryRes) {
        const rawUgDepts = Array.isArray(summaryRes.ug_departments)
          ? summaryRes.ug_departments
          : Array.isArray(summaryRes.department_strength)
          ? summaryRes.department_strength
          : [];

        const cleanUgDepts = rawUgDepts.filter((d) => !isExcludedDepartment(d));

        const rawPgProgs = Array.isArray(summaryRes.pg_programmes)
          ? summaryRes.pg_programmes
          : [];

        setSummary({
          absentStudentsTotal: Number(
            summaryRes.absent_students_today ?? summaryRes.absent_total ?? 0
          ),
          absentUg: Number(summaryRes.absent_ug ?? 0),
          absentPg: Number(summaryRes.absent_pg ?? 0),
          overallAttendancePct:
            summaryRes.overall_attendance_percentage ??
            summaryRes.today_attendance_percentage ??
            null,

          lateComersTotal: Number(summaryRes.late_comers_today ?? summaryRes.late_total ?? 0),
          lateUg: Number(summaryRes.late_ug ?? 0),
          latePg: Number(summaryRes.late_pg ?? 0),
          lateMeta: summaryRes.late_meta || 'Within acceptable threshold',

          facultyOnLeaveTotal: Number(
            summaryRes.faculty_on_leave_count ?? summaryRes.faculty_on_leave ?? 0
          ),
          leaveUg: Number(summaryRes.faculty_leave_ug ?? 0),
          leavePg: Number(summaryRes.faculty_leave_pg ?? 0),
          leaveMeta: summaryRes.faculty_leave_meta || 'Substitutes assigned',

          pendingApprovalsCount: Number(summaryRes.pending_approvals_count ?? 0),
          approvalsUg: Number(summaryRes.approvals_ug ?? 0),
          approvalsPg: Number(summaryRes.approvals_pg ?? 0),
          approvalsMeta: summaryRes.approvals_meta || 'Requires Principal action',

          ugTotalEnrolled: Number(summaryRes.ug_total_enrolled ?? summaryRes.total_students ?? 0),
          ugActiveBatches: Number(summaryRes.ug_active_batches ?? 0),
          ugAttendancePct: summaryRes.ug_attendance_percentage ?? null,
          ugDepartments: cleanUgDepts,

          pgTotalEnrolled: Number(summaryRes.pg_total_enrolled ?? 0),
          pgActiveBatches: Number(summaryRes.pg_active_batches ?? 0),
          pgAttendancePct: summaryRes.pg_attendance_percentage ?? null,
          pgProgrammes: rawPgProgs,

          ugPeriods: Array.isArray(summaryRes.ug_periods) ? summaryRes.ug_periods : [],
          ugLiveSummary: summaryRes.ug_live_summary || '',
          pgPeriods: Array.isArray(summaryRes.pg_periods) ? summaryRes.pg_periods : [],
          pgLiveSummary: summaryRes.pg_live_summary || '',
          substitutionsSummary: summaryRes.substitutions_summary || '',
        });

        const inlineLeaves = Array.isArray(summaryRes.faculty_on_leave_today)
          ? summaryRes.faculty_on_leave_today
          : [];
        const fetchedLeaves = Array.isArray(leavesRes)
          ? leavesRes
          : leavesRes?.results || [];
        setFacultyLeaves(fetchedLeaves.length ? fetchedLeaves : inlineLeaves);
      }

      setPendingApprovals(
        Array.isArray(approvalsRes) ? approvalsRes : approvalsRes?.results || []
      );
    } catch (err) {
      setError(err?.response?.data?.detail || err?.message || 'Failed to load dashboard data.');
    } finally {
      setLoading(false);
    }
  }, [academicYear, levelFilter]);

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

  const renderStatusPill = (status, pct) => {
    const normalized = String(status || '').toLowerCase();
    if (normalized.includes('alert') || normalized.includes('low')) {
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">
          Alert: {formatPct(pct)}
        </span>
      );
    }
    if (normalized.includes('archived') || normalized.includes('off')) {
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-500 whitespace-nowrap">
          Archived / OFF
        </span>
      );
    }
    if (normalized.includes('normal')) {
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200 whitespace-nowrap">
          Normal: {formatPct(pct)}
        </span>
      );
    }
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">
        Present: {formatPct(pct)}
      </span>
    );
  };

  const renderPeriodBadge = (p, idx) => {
    const state = String(p?.status || '').toUpperCase();
    const label = p?.label || `P${idx + 1}`;
    if (state === 'LIVE' || state === 'ACTIVE') {
      return (
        <span
          key={label}
          className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-[#0d7363] text-white"
        >
          {label} LIVE · Active
        </span>
      );
    }
    if (state === 'DONE' || state === 'COMPLETED') {
      return (
        <span
          key={label}
          className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200"
        >
          {label} Done
        </span>
      );
    }
    return (
      <span
        key={label}
        className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 text-slate-600"
      >
        {label} Next
      </span>
    );
  };

  return (
    <div className="space-y-3.5 pb-6">
      {/* Top Executive Header & Level Pills */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 bg-white rounded-2xl px-4 py-3 border border-slate-200/80 shadow-2xs">
        <div>
          <p className="text-[10px] font-extrabold uppercase tracking-widest text-[#085447]">
            INSTITUTIONAL ADMINISTRATION
          </p>
          <h2 className="text-xl font-black text-slate-900 tracking-tight leading-tight">
           Principal's Dashborad
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200/80">
            {LEVEL_FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setLevelFilter(item.id)}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                  levelFilter === item.id
                    ? 'bg-[#085447] text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <span className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700">
            Academic Year {academicYear}
          </span>

          <span className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-600">
            Today: {formatDateLabel()}
          </span>

          <button
            type="button"
            onClick={loadDashboardData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 transition cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#085447] ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('/principal/approvals')}
            className="p-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
            title="Notifications & Approvals"
          >
            <Bell className="w-4 h-4 text-[#085447]" />
          </button>
        </div>
      </div>

      {/* Quick Actions Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {quickActions.map(({ label, icon: Icon, onClick }) => (
            <button
              key={label}
              type="button"
              onClick={onClick}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-emerald-50/70 border border-slate-200/90 hover:border-[#085447]/40 text-xs font-bold text-slate-800 shadow-2xs transition cursor-pointer"
            >
              <Icon className="w-3.5 h-3.5 text-[#085447]" />
              <span>{label}</span>
            </button>
          ))}
        </div>
        <p className="text-xs text-slate-500 font-medium">
          Dashboard — Academic overview for session {academicYear}
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Top 4 Executive KPI Cards (UG + PG Split) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div
          onClick={() => navigate('/principal/students')}
          className="bg-white rounded-2xl p-4 border border-slate-200/80 hover:border-teal-300 shadow-2xs space-y-1.5 cursor-pointer transition"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-600">Absent Students Today</span>
            <div className="w-8 h-8 rounded-xl bg-teal-50 text-[#085447] flex items-center justify-center">
              <UserX className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-black text-slate-900 tabular-nums">
            {loading ? '—' : summary.absentStudentsTotal}
          </p>
          <p className="text-[11px] font-bold text-[#085447]">
            {summary.absentUg} UG · {summary.absentPg} PG
          </p>
          <p className="text-[11px] text-slate-500">
            {formatPct(summary.overallAttendancePct)} Overall Attendance
          </p>
        </div>

        <div
          onClick={() => navigate('/principal/students')}
          className="bg-white rounded-2xl p-4 border border-slate-200/80 hover:border-teal-300 shadow-2xs space-y-1.5 cursor-pointer transition"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-600">Late Comers Today</span>
            <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-black text-slate-900 tabular-nums">
            {loading ? '—' : summary.lateComersTotal}
          </p>
          <p className="text-[11px] font-bold text-amber-800">
            {summary.lateUg} UG · {summary.latePg} PG
          </p>
          <p className="text-[11px] text-slate-500 truncate">{summary.lateMeta}</p>
        </div>

        <div
          onClick={() => navigate('/principal/faculty')}
          className="bg-white rounded-2xl p-4 border border-slate-200/80 hover:border-teal-300 shadow-2xs space-y-1.5 cursor-pointer transition"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-600">Faculty on Leave</span>
            <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-black text-slate-900 tabular-nums">
            {loading ? '—' : summary.facultyOnLeaveTotal}
          </p>
          <p className="text-[11px] font-bold text-emerald-800">
            {summary.leaveUg} UG · {summary.leavePg} PG
          </p>
          <p className="text-[11px] text-slate-500 truncate">{summary.leaveMeta}</p>
        </div>

        <div
          onClick={() => navigate('/principal/approvals')}
          className="bg-white rounded-2xl p-4 border border-slate-200/80 hover:border-teal-300 shadow-2xs space-y-1.5 cursor-pointer transition"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-600">Pending Approvals</span>
            <div className="w-8 h-8 rounded-xl bg-cyan-50 text-cyan-800 flex items-center justify-center">
              <FileCheck2 className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-black text-slate-900 tabular-nums">
            {loading ? '—' : summary.pendingApprovalsCount}
          </p>
          <p className="text-[11px] font-bold text-cyan-900">
            {summary.approvalsUg} UG · {summary.approvalsPg} PG
          </p>
          <p className="text-[11px] text-slate-500 truncate">{summary.approvalsMeta}</p>
        </div>
      </div>

      {/* Middle Row: UG FYUGP Table & PG Programmes Table */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
        {/* UG — FYUGP (5 Periods/Day) */}
        {levelFilter !== 'PG' && (
          <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  UG — FYUGP (5 Periods/Day)
                </h3>
                <p className="text-[11px] text-slate-500">
                  {summary.ugTotalEnrolled} Total Enrolled · {summary.ugActiveBatches} Active
                  Batches · {formatPct(summary.ugAttendancePct)} Attendance
                </p>
              </div>
              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-600">
                FYUGP Scheme · 5 Periods
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[10px] font-extrabold uppercase text-slate-400">
                    <th className="py-1.5 pr-2">Department</th>
                    <th className="py-1.5 px-1.5">Batches</th>
                    <th className="py-1.5 px-1.5 text-right">Total</th>
                    <th className="py-1.5 px-1.5 text-right">Present</th>
                    <th className="py-1.5 px-1.5 text-right">Absent</th>
                    <th className="py-1.5 px-1.5 text-right">Late</th>
                    <th className="py-1.5 px-1.5 text-right">Att %</th>
                    <th className="py-1.5 pl-1.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summary.ugDepartments.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-6 text-center text-slate-400">
                        {loading ? 'Loading UG departments...' : 'No UG department data yet.'}
                      </td>
                    </tr>
                  ) : (
                    summary.ugDepartments.map((row) => (
                      <tr key={row.code || row.name} className="hover:bg-slate-50/70">
                        <td className="py-1.5 pr-2 font-bold text-slate-900">
                          {row.name || row.code}
                        </td>
                        <td className="py-1.5 px-1.5 text-slate-600 whitespace-nowrap">
                          {row.batches_label || `${row.batches_count ?? 0} Batches`}
                        </td>
                        <td className="py-1.5 px-1.5 text-right font-mono text-slate-800">
                          {row.student_count ?? row.total ?? 0}
                        </td>
                        <td className="py-1.5 px-1.5 text-right font-mono text-emerald-700">
                          {row.present ?? 0}
                        </td>
                        <td className="py-1.5 px-1.5 text-right font-mono text-rose-700">
                          {row.absent ?? 0}
                        </td>
                        <td className="py-1.5 px-1.5 text-right font-mono text-amber-700">
                          {row.late ?? 0}
                        </td>
                        <td className="py-1.5 px-1.5 text-right font-mono font-bold text-slate-900">
                          {formatPct(row.attendance_percentage)}
                        </td>
                        <td className="py-1.5 pl-1.5 text-right">
                          {renderStatusPill(row.status, row.attendance_percentage)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* PG — MCA, MBA, MSW, MCom (6 Periods/Day · 150 Marks) */}
        {levelFilter !== 'UG' && (
          <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  PG — MCA, MBA, MSW, MCom (6 Periods/Day)
                </h3>
                <p className="text-[11px] text-slate-500">
                  {summary.pgTotalEnrolled} Total Enrolled · {summary.pgActiveBatches} Active
                  Batches · {formatPct(summary.pgAttendancePct)} Attendance
                </p>
              </div>
              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-600">
                  6 Periods
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[10px] font-extrabold uppercase text-slate-400">
                    <th className="py-1.5 pr-2">Programme</th>
                    <th className="py-1.5 px-1.5">Batches</th>
                    <th className="py-1.5 px-1.5 text-right">Total</th>
                    <th className="py-1.5 px-1.5 text-right">Present</th>
                    <th className="py-1.5 px-1.5 text-right">Absent</th>
                    <th className="py-1.5 px-1.5 text-right">Late</th>
                    <th className="py-1.5 px-1.5 text-right">Att %</th>
                    <th className="py-1.5 pl-1.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summary.pgProgrammes.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-6 text-center text-slate-400">
                        {loading ? 'Loading PG programmes...' : 'No PG programme data yet.'}
                      </td>
                    </tr>
                  ) : (
                    summary.pgProgrammes.map((row) => (
                      <tr key={row.code || row.name} className="hover:bg-slate-50/70">
                        <td className="py-1.5 pr-2 font-bold text-slate-900">
                          {row.name || row.code}
                        </td>
                        <td className="py-1.5 px-1.5 text-slate-600 whitespace-nowrap">
                          {row.batches_label || `${row.batches_count ?? 0} Batches`}
                        </td>
                        <td className="py-1.5 px-1.5 text-right font-mono text-slate-800">
                          {row.student_count ?? row.total ?? 0}
                        </td>
                        <td className="py-1.5 px-1.5 text-right font-mono text-emerald-700">
                          {row.present ?? 0}
                        </td>
                        <td className="py-1.5 px-1.5 text-right font-mono text-rose-700">
                          {row.absent ?? 0}
                        </td>
                        <td className="py-1.5 px-1.5 text-right font-mono text-amber-700">
                          {row.late ?? 0}
                        </td>
                        <td className="py-1.5 px-1.5 text-right font-mono font-bold text-slate-900">
                          {formatPct(row.attendance_percentage)}
                        </td>
                        <td className="py-1.5 pl-1.5 text-right">
                          {renderStatusPill(row.status, row.attendance_percentage)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Row: Faculty on Leave Today, Classroom Timetable (Live), Pending Approvals Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
        {/* Faculty on Leave Today */}
        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-slate-900">Faculty on Leave Today</h3>
            <button
              type="button"
              onClick={() => navigate('/principal/faculty')}
              className="text-[11px] font-bold text-[#085447] hover:underline cursor-pointer"
            >
              Directory →
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead>
                <tr className="border-b border-slate-100 text-[10px] font-extrabold uppercase text-slate-400">
                  <th className="py-1 pr-2">Teacher</th>
                  <th className="py-1 px-1.5">Dept/Track</th>
                  <th className="py-1 px-1.5">Leave Type</th>
                  <th className="py-1 pl-1.5">Substitute</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {facultyLeaves.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-400">
                      {loading ? 'Loading...' : 'No faculty on leave today.'}
                    </td>
                  </tr>
                ) : (
                  facultyLeaves.slice(0, 5).map((item, idx) => (
                    <tr key={item.id || idx}>
                      <td className="py-1.5 pr-2 font-bold text-slate-900 truncate max-w-[110px]">
                        {item.teacher_name || item.name}
                      </td>
                      <td className="py-1.5 px-1.5 text-slate-600 whitespace-nowrap">
                        {item.dept_track || item.department || '—'}
                      </td>
                      <td className="py-1.5 px-1.5 text-slate-700 whitespace-nowrap">
                        {item.leave_type || item.reason || 'Leave'}
                      </td>
                      <td className="py-1.5 pl-1.5 text-slate-600 truncate max-w-[120px]">
                        {item.substitute_name || item.substitute || 'Pending'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Classroom Timetable (Live) */}
        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-slate-900">Classroom Timetable (Live)</h3>
            <button
              type="button"
              onClick={() => navigate('/principal/timetable')}
              className="text-[11px] font-bold text-[#085447] hover:underline cursor-pointer"
            >
              Master →
            </button>
          </div>

          <div className="space-y-2.5 text-xs">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-800">UG Track (5 Periods)</span>
                <span className="text-[11px] text-slate-500">{summary.ugLiveSummary}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {summary.ugPeriods.length > 0 ? (
                  summary.ugPeriods.map(renderPeriodBadge)
                ) : (
                  <span className="text-[11px] text-slate-400">
                    No UG period schedule configured yet.
                  </span>
                )}
              </div>
            </div>

            <div className="space-y-1 pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-800">PG Track (6 Periods)</span>
                <span className="text-[11px] text-slate-500">{summary.pgLiveSummary}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {summary.pgPeriods.length > 0 ? (
                  summary.pgPeriods.map(renderPeriodBadge)
                ) : (
                  <span className="text-[11px] text-slate-400">
                    No PG period schedule configured yet.
                  </span>
                )}
              </div>
            </div>
          </div>

          {summary.substitutionsSummary && (
            <p className="text-[11px] font-semibold text-emerald-700 pt-1 border-t border-slate-100">
              {summary.substitutionsSummary}
            </p>
          )}
        </div>

        {/* Pending Approvals Queue */}
        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-slate-900">Pending Approvals Queue</h3>
            <button
              type="button"
              onClick={() => navigate('/principal/approvals')}
              className="text-[11px] font-bold text-[#085447] hover:underline cursor-pointer"
            >
              View All {summary.pendingApprovalsCount} Pending →
            </button>
          </div>

          <div className="space-y-1.5">
            {pendingApprovals.length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">
                {loading ? 'Loading queue...' : 'No pending approvals.'}
              </p>
            ) : (
              pendingApprovals.slice(0, 4).map((req) => (
                <div
                  key={req.id}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-50/80 border border-slate-200/70 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-slate-900 truncate">
                      {req.title || req.requester_name || 'Approval Request'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {req.principal_actionable !== false &&
                      (req.item_type === 'FACULTY_LEAVE' ||
                        req.item_type === 'HOD_APPLICATION') && (
                        <button
                          type="button"
                          disabled={actionLoadingId === req.id}
                          onClick={() => handleReviewApproval(req.id, 'approve')}
                          className="px-2 py-0.5 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-bold cursor-pointer disabled:opacity-50 inline-flex items-center gap-0.5"
                        >
                          <Check className="w-3 h-3" />
                          Approve
                        </button>
                      )}
                    <button
                      type="button"
                      onClick={() => navigate('/principal/approvals')}
                      className="px-2 py-0.5 rounded-md bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-bold cursor-pointer"
                    >
                      Review
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}