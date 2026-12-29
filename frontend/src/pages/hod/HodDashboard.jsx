import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  Users,
  GraduationCap,
  CheckSquare,
  CheckCircle2,
  FileText,
  ChevronRight,
  Bell,
  Loader2,
  AlertCircle,
  RefreshCw,
  Calendar,
  Pin,
  Clock,
  ArrowRightLeft,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { hodService } from '../../api/hodService';
import { subjectTeacherService } from '../../api/subjectTeacher';
import { useResolvedReadOnly } from '../../context/HodStreamContext';
import LanguageHodDashboard from './language_hod/LanguageHodDashboard';

export default function HodDashboard({
  department = null,
  isPrincipalView = false,
  isPrincipalReadOnly = false,
  readOnly = false,
  canEdit = true,
}) {
  const isReadOnlyMode = useResolvedReadOnly({
    readOnly,
    isPrincipalReadOnly,
    isPrincipalView,
    canEdit,
  });
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [enabledGovernance, setEnabledGovernance] = useState([]);
  const [govLoaded, setGovLoaded] = useState(false);

  const [dashboardData, setDashboardData] = useState({
    counts: {
      teachers: 0,
      active_teachers: 0,
      present_teachers: null,
      students: 0,
      present_students: null,
      absent_students: null,
      pending_approvals: 0,
    },
    pending_approvals_list: [],
    notices: [],
    recent_activity: [],
    timetable: {},
    late_comers: [],
    movement_passes: [],
    leave_requests: [],
    semester_attendance: [],
    avg_attendance: 0,
    attendance_threshold: null,
    department: null,
  });

  const [actionLoading, setActionLoading] = useState(null);
  const fetchSeqRef = useRef(0);

  const fetchDashboard = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    try {
      setLoading(true);
      setFetchError(null);

      const [sumRes, govRes] = await Promise.all([
        hodService.getDashboardSummary(),
        hodService.getHodEnabledGovernance().catch(() => null),
      ]);

      if (seq !== fetchSeqRef.current) return;

      if (Array.isArray(govRes)) {
        setEnabledGovernance(govRes);
        setGovLoaded(true);
      } else {
        setGovLoaded(false);
      }

      if (sumRes) {
        setDashboardData((prev) => ({
          ...prev,
          counts: { ...prev.counts, ...(sumRes.counts || {}) },
          department: sumRes.department || prev.department,
          recent_activity: Array.isArray(sumRes.recent_activity)
            ? sumRes.recent_activity
            : prev.recent_activity,
          notices: Array.isArray(sumRes.notices) ? sumRes.notices : prev.notices,
          pending_approvals_list: Array.isArray(sumRes.pending_approvals_list)
            ? sumRes.pending_approvals_list
            : prev.pending_approvals_list,
          timetable:
            typeof sumRes.timetable === 'object' && sumRes.timetable !== null
              ? sumRes.timetable
              : prev.timetable,
          late_comers: Array.isArray(sumRes.late_comers)
            ? sumRes.late_comers
            : Array.isArray(sumRes.today_late_comers)
            ? sumRes.today_late_comers
            : [],
          movement_passes: Array.isArray(sumRes.movement_passes)
            ? sumRes.movement_passes
            : Array.isArray(sumRes.gate_passes)
            ? sumRes.gate_passes
            : [],
          leave_requests: Array.isArray(sumRes.leave_requests)
            ? sumRes.leave_requests
            : Array.isArray(sumRes.faculty_leaves)
            ? sumRes.faculty_leaves
            : [],
          semester_attendance: Array.isArray(sumRes.semester_attendance)
            ? sumRes.semester_attendance
            : Array.isArray(sumRes.batch_attendance)
            ? sumRes.batch_attendance
            : [],
          avg_attendance: typeof sumRes.avg_attendance === 'number' ? sumRes.avg_attendance : 0,
          attendance_threshold:
            sumRes.attendance_threshold !== undefined ? sumRes.attendance_threshold : null,
        }));
      }
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      console.error('Failed to load dashboard records:', err);
      setFetchError(err.response?.data?.detail || 'Unable to retrieve dashboard metrics.');
    } finally {
      if (seq === fetchSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchDashboard();
  }, [fetchDashboard]);

  const handleReviewAction = async (itemOrId, decision = 'APPROVE', isCrossDeptFlag = false) => {
    const item =
      typeof itemOrId === 'object' && itemOrId !== null
        ? itemOrId
        : { id: itemOrId, is_cross_dept: isCrossDeptFlag };
    const targetId = item.id;
    const upperDecision = String(decision).toUpperCase();
    try {
      setActionLoading(targetId);
      setActionError(null);
      if (item.item_type === 'LEAVE') {
        await subjectTeacherService.hodReviewLeave(targetId, upperDecision);
      } else if (item.is_cross_dept || isCrossDeptFlag) {
        await hodService.actionCrossDeptFacultyRequest(targetId, upperDecision);
      } else if (upperDecision === 'REJECT' && typeof hodService.rejectTeacher === 'function') {
        await hodService.rejectTeacher(targetId);
      } else {
        await hodService.approveTeacher(targetId);
      }
      window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
      await fetchDashboard();
    } catch (err) {
      console.error('Approval action failed:', err);
      setActionError(err.response?.data?.detail || err.message || 'Unable to process request.');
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
  const movementPasses = dashboardData.movement_passes || [];
  const leaveRequests = dashboardData.leave_requests || [];
  const semesterAttendance = dashboardData.semester_attendance || [];
  const avgAttendance = dashboardData.avg_attendance || 0;

  const totalTeachers = counts.teachers ?? 0;
  const activeTeachers = counts.active_teachers ?? totalTeachers;
  const onLeaveFacultyCount = useMemo(() => {
    const activeLeaves = leaveRequests.filter((lv) => {
      const st = String(lv.status || '').toUpperCase();
      return st === 'APPROVED' || st === 'ON LEAVE' || st === 'LEAVE';
    });
    return new Set(
      activeLeaves.map((lv) => lv.faculty_id || lv.teacher_id || lv.faculty_name || lv.name)
    ).size;
  }, [leaveRequests]);

  const teachersPresentCount =
    typeof counts.present_teachers === 'number'
      ? counts.present_teachers
      : Math.max(0, activeTeachers - onLeaveFacultyCount);

  const teacherAttendancePct =
    activeTeachers > 0 ? Math.round((teachersPresentCount / activeTeachers) * 100) : 0;

  const totalStudents = counts.students ?? 0;
  const studentsPresentCount =
    typeof counts.present_students === 'number' ? counts.present_students : null;
  const studentsAbsentCount =
    typeof counts.absent_students === 'number'
      ? counts.absent_students
      : studentsPresentCount !== null
      ? Math.max(0, totalStudents - studentsPresentCount)
      : 0;
  const studentAttendancePct =
    totalStudents > 0 && studentsPresentCount !== null
      ? ((studentsPresentCount / totalStudents) * 100).toFixed(1)
      : null;

  const activeTimetableEntries = useMemo(() => {
    const entries = Object.entries(timetable || {});
    if (!govLoaded) return entries;
    if (!Array.isArray(enabledGovernance) || enabledGovernance.length === 0) return [];

    const enabledSemNumbers = new Set();
    const enabledBatchPairs = [];
    enabledGovernance.forEach((g) => {
      const bName = g?.name ? String(g.name).toLowerCase() : '';
      const sems = Array.isArray(g?.enabled_semesters)
        ? g.enabled_semesters.map((s) => String(s))
        : [];
      sems.forEach((s) => enabledSemNumbers.add(s));
      if (bName) enabledBatchPairs.push({ bName, sems: new Set(sems) });
    });

    if (enabledSemNumbers.size === 0 && enabledBatchPairs.length === 0) return [];

    return entries.filter(([label]) => {
      const lowerLabel = String(label).toLowerCase();
      const semMatch =
        lowerLabel.match(/sem(?:ester)?\s*(\d+)/i) || lowerLabel.match(/\bs(\d+)\b/i);
      const semStr = semMatch ? semMatch[1] : null;
      const matchedBatch = enabledBatchPairs.find((bp) => lowerLabel.includes(bp.bName));
      if (matchedBatch) {
        return semStr ? matchedBatch.sems.has(semStr) : matchedBatch.sems.size > 0;
      }
      return semStr ? enabledSemNumbers.has(semStr) : false;
    });
  }, [timetable, enabledGovernance, govLoaded]);

  const departmentDisplay =
    typeof dashboardData.department === 'object' && dashboardData.department !== null
      ? `${dashboardData.department.name} (${dashboardData.department.code})`
      : dashboardData.department || user?.department_name || 'Academic Department';

  const greetingName = [user?.designation, user?.first_name || user?.username]
    .filter(Boolean)
    .join(' ')
    .toUpperCase();

  const cleanMeta = (text) => (text ? text.replace(/Â·/g, '·').trim() : '');

  const getLeaveSubstitutionLabel = (lv) => {
    const subs =
      Array.isArray(lv.substitutions) && lv.substitutions.length > 0
        ? lv.substitutions
        : Array.isArray(lv.substitutes)
        ? lv.substitutes
        : [];
    if (subs.length > 0) {
      const formatted = subs
        .map((sub) => {
          const p = sub.period ? `P${sub.period}: ` : '';
          const subj = sub.subject_name || sub.subject || '';
          const teacher = sub.substitute_teacher || sub.teacher_name || '';
          if (subj && teacher) return `${p}${subj} → ${teacher}`;
          return `${p}${subj || teacher}`;
        })
        .filter(Boolean);
      if (formatted.length > 0) return formatted.join(', ');
    }
    return (
      lv.substitution_subject ||
      lv.substitute_subject ||
      lv.subject_name ||
      lv.subject ||
      lv.substitution_summary ||
      ''
    );
  };

  const isLanguageHod = Boolean(
    dashboardData?.department?.is_language_department ||
      dashboardData?.department?.is_english_department ||
      dashboardData?.department?.is_second_language_department
  );

  if (
    loading &&
    (user?.is_language_department ||
      user?.is_second_language_department ||
      user?.is_english_department)
  ) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
        <RefreshCw className="w-5 h-5 animate-spin text-[#085447]" />
        <span>Loading language department dashboard...</span>
      </div>
    );
  }

  if (!loading && isLanguageHod) {
    return (
      <LanguageHodDashboard
        initialDashboard={dashboardData}
        initialGovernance={enabledGovernance}
        readOnly={isReadOnlyMode}
      />
    );
  }

  return (
    <div className="w-full max-w-[1600px] mx-auto px-3 sm:px-0 pb-4 flex flex-col gap-2.5 animate-fadeIn font-sans text-slate-800 overflow-x-hidden">
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white/80 px-3 py-2 rounded-xl border border-slate-100">
        <div className="min-w-0">
          <p className="text-[9.5px] font-bold text-teal-700 uppercase tracking-wider truncate">
            {greetingName ? `Welcome Back, ${greetingName} · ` : ''}
            {departmentDisplay}
          </p>
          <h1 className="text-base sm:text-lg font-black text-slate-900 tracking-tight leading-tight">
            Your Dashboard
          </h1>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="hidden sm:flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-[10.5px] font-semibold text-slate-700">
            <Calendar className="w-3 h-3 text-slate-500" />
            <span>2026-27</span>
          </div>
          <button
            type="button"
            onClick={fetchDashboard}
            disabled={loading}
            className="flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg text-[10.5px] font-semibold text-slate-700 transition cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 text-slate-500 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {fetchError && (
        <div className="px-3 py-1.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs font-semibold flex items-center justify-between">
          <span className="flex items-center gap-1.5 truncate">
            <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            <span className="truncate">{fetchError}</span>
          </span>
          <button
            type="button"
            onClick={fetchDashboard}
            className="font-bold underline text-rose-700 cursor-pointer ml-2"
          >
            Retry
          </button>
        </div>
      )}

      {/* Row 1: 4 KPI Cards */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5">
        <Link
          to="/hod/faculty"
          className="bg-white rounded-xl p-3 border border-slate-100 hover:border-teal-200 transition flex flex-col justify-between gap-1.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <div className="w-6 h-6 rounded-md bg-sky-50 text-sky-700 flex items-center justify-center shrink-0">
                <Users className="w-3.5 h-3.5" />
              </div>
              <span className="text-[11.5px] font-bold text-slate-700 truncate">Teachers Present</span>
            </div>
            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-lg sm:text-xl font-black text-slate-900 leading-none">
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin text-slate-300" />
              ) : (
                `${teachersPresentCount}/${activeTeachers}`
              )}
            </h3>
            <span className="text-[10px] text-slate-500 font-medium truncate">
              {teacherAttendancePct}% present
            </span>
          </div>
        </Link>

        <Link
          to="/hod/students"
          className="bg-white rounded-xl p-3 border border-slate-100 hover:border-teal-200 transition flex flex-col justify-between gap-1.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <div className="w-6 h-6 rounded-md bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
                <GraduationCap className="w-3.5 h-3.5" />
              </div>
              <span className="text-[11.5px] font-bold text-slate-700 truncate">Students Present</span>
            </div>
            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-lg sm:text-xl font-black text-slate-900 leading-none">
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin text-slate-300" />
              ) : studentsPresentCount !== null ? (
                `${studentsPresentCount}/${totalStudents}`
              ) : (
                totalStudents
              )}
            </h3>
            <span className="text-[10px] text-slate-500 font-medium truncate">
              {studentAttendancePct !== null ? `${studentAttendancePct}% att.` : 'Enrolled'}
            </span>
          </div>
        </Link>

        <Link
          to="/hod/students"
          className="bg-white rounded-xl p-3 border border-slate-100 hover:border-amber-200 transition flex flex-col justify-between gap-1.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <div className="w-6 h-6 rounded-md bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                <AlertCircle className="w-3.5 h-3.5" />
              </div>
              <span className="text-[11.5px] font-bold text-slate-700 truncate">Absent Today</span>
            </div>
            <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-lg sm:text-xl font-black text-slate-900 leading-none">
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin text-slate-300" />
              ) : (
                studentsAbsentCount
              )}
            </h3>
            <span className="text-[10px] text-slate-500 font-medium truncate">
              {semesterAttendance.length} batches
            </span>
          </div>
        </Link>

        <Link
          to="/hod/pending-approvals"
          className="bg-white rounded-xl p-3 border border-slate-100 hover:border-rose-200 transition flex flex-col justify-between gap-1.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <div className="w-6 h-6 rounded-md bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                <CheckSquare className="w-3.5 h-3.5" />
              </div>
              <span className="text-[11.5px] font-bold text-slate-700 truncate">Pending Approvals</span>
            </div>
            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-lg sm:text-xl font-black text-slate-900 leading-none">
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin text-slate-300" />
              ) : (
                counts.pending_approvals ?? 0
              )}
            </h3>
            <span className="text-[10px] text-slate-500 font-medium truncate">
              {(counts.pending_approvals ?? 0) > 0 ? 'Action needed' : 'Clear'}
            </span>
          </div>
        </Link>
      </div>

      {/* Row 2: Notice Board | Today's Late Comers & Movement | Batch-wise Attendance */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5">
        {/* Notice Board */}
        <div className="lg:col-span-4 bg-white rounded-xl p-3 border border-slate-100 flex flex-col h-44 overflow-hidden">
          <div className="flex items-center justify-between pb-1.5 border-b border-slate-50 shrink-0">
            <div>
              <h3 className="text-xs font-bold text-slate-900">Notice Board</h3>
              <p className="text-[9.5px] text-slate-400">Latest operational updates</p>
            </div>
            <Bell className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <div className="mt-1.5 space-y-1.5 overflow-y-auto pr-0.5 flex-1">
            {notices.length === 0 ? (
              <p className="py-6 text-center text-slate-400 text-[11px]">No active notices.</p>
            ) : (
              notices.slice(0, 4).map((item, idx) => {
                const isPinned = Boolean(item.is_pinned || item.pinned);
                return (
                  <div
                    key={`notice-${item.id || idx}`}
                    className="py-1 border-b border-slate-50 last:border-b-0"
                  >
                    <p className="text-[11px] font-bold text-slate-800 truncate flex items-center gap-1">
                      {isPinned && (
                        <span className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[8.5px] font-extrabold shrink-0">
                          <Pin className="w-2 h-2" /> PINNED
                        </span>
                      )}
                      <span className="truncate">{item.title}</span>
                    </p>
                    {item.date && (
                      <p className="text-[9px] text-slate-400">Last date: {item.date}</p>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Today's Late Comers & Movement */}
        <div className="lg:col-span-4 bg-white rounded-xl p-3 border border-slate-100 flex flex-col h-44 overflow-hidden">
          <div className="flex items-center justify-between pb-1.5 border-b border-slate-50 shrink-0">
            <div>
              <h3 className="text-xs font-bold text-slate-900">
                Today&apos;s Late Comers &amp; Movement
              </h3>
              <Link
                to="/hod/late-movement"
                className="text-[9.5px] text-teal-700 font-semibold hover:underline"
              >
                Late arrivals &amp; gate pass logs →
              </Link>
            </div>
            <Clock className="w-3.5 h-3.5 text-amber-600" />
          </div>
          <div className="mt-1.5 space-y-1.5 overflow-y-auto pr-0.5 flex-1 text-[10.5px]">
            {lateComers.slice(0, 2).map((student, idx) => (
              <div
                key={`late-${student.id || idx}`}
                className="flex items-center justify-between gap-1.5 py-0.5"
              >
                <span className="font-semibold text-slate-800 truncate">
                  • {student.name}{' '}
                  <span className="text-slate-400 font-normal">
                    {student.arrival_time || student.time || ''}
                  </span>
                </span>
                <span className="px-1.5 py-0.2 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[8.5px] font-bold shrink-0">
                  Late
                </span>
              </div>
            ))}
            {movementPasses.slice(0, 2).map((mv, idx) => (
              <div
                key={`mv-${mv.id || idx}`}
                className="flex items-center justify-between gap-1.5 py-0.5 border-t border-slate-50"
              >
                <span className="font-semibold text-slate-800 truncate flex items-center gap-1">
                  <ArrowRightLeft className="w-2.5 h-2.5 text-teal-700 shrink-0" />
                  <span className="truncate">{mv.student_name || mv.name}</span>
                </span>
                <span className="px-1.5 py-0.2 rounded bg-teal-50 text-[#085447] border border-teal-200 text-[8.5px] font-bold shrink-0">
                  {mv.tag || 'Gate Pass'}
                </span>
              </div>
            ))}
            {lateComers.length === 0 && movementPasses.length === 0 && (
              <p className="py-6 text-center text-slate-400 text-[11px]">
                No late arrivals or gate passes today.
              </p>
            )}
          </div>
        </div>

        {/* Batch-wise Attendance */}
        <div className="lg:col-span-4 bg-white rounded-xl p-3 border border-slate-100 flex flex-col h-44 overflow-hidden">
          <div className="flex items-center justify-between pb-1.5 border-b border-slate-50 shrink-0">
            <div>
              <h3 className="text-xs font-bold text-slate-900">Batch-wise Attendance</h3>
              <p className="text-[9.5px] text-slate-400">
                Cohorts{avgAttendance ? ` · Avg ${avgAttendance}%` : ''}
              </p>
            </div>
            <Link
              to="/hod/students"
              className="text-[10px] font-bold text-teal-700 hover:underline"
            >
              View report
            </Link>
          </div>
          <div className="mt-1.5 space-y-2 overflow-y-auto pr-0.5 flex-1">
            {semesterAttendance.length === 0 ? (
              <p className="py-6 text-center text-slate-400 text-[11px]">
                No attendance records yet.
              </p>
            ) : (
              semesterAttendance.slice(0, 4).map((sem, idx) => {
                const pct = Number(sem.percentage ?? 0);
                return (
                  <div key={`sem-${sem.id || sem.label || idx}`}>
                    <div className="flex justify-between text-[10px] mb-0.5">
                      <span className="font-bold text-slate-800 truncate">{sem.label}</span>
                      <span className="text-slate-600 font-semibold shrink-0">
                        {sem.present !== undefined && sem.total !== undefined
                          ? `${sem.present}/${sem.total} · `
                          : ''}
                        <strong className="text-slate-900">{pct}%</strong>
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          pct < 75 ? 'bg-rose-500' : pct < 90 ? 'bg-amber-500' : 'bg-[#085447]'
                        }`}
                        style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Row 3: Left (Pending Approvals + Today's Timetable) | Right (Leaves & Substitutions + Recent Activity) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5">
        {/* Left 7 Columns */}
        <div className="lg:col-span-7 flex flex-col gap-2.5">
          {/* Pending Approvals Queue */}
          <div className="bg-white rounded-xl p-3 border border-slate-100 flex flex-col h-48 overflow-hidden">
            <div className="flex items-center justify-between pb-1.5 border-b border-slate-50 shrink-0">
              <div>
                <h3 className="text-xs font-bold text-slate-900">Pending Approvals Queue</h3>
                <p className="text-[9.5px] text-slate-400">
                  {pending_approvals_list.length} requests awaiting action
                </p>
              </div>
              <Link
                to="/hod/pending-approvals"
                className="text-[10px] font-bold text-teal-700 hover:underline flex items-center gap-0.5"
              >
                View all <ChevronRight className="w-3 h-3" />
              </Link>
            </div>
            {actionError && (
              <div className="mt-1 px-2 py-1 rounded bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-medium shrink-0">
                {actionError}
              </div>
            )}
            <div className="overflow-auto flex-1 mt-1">
              <table className="w-full text-left text-[10.5px] table-auto">
                <thead>
                  <tr className="text-[9px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                    <th className="py-1 pr-2">Type</th>
                    <th className="py-1 px-1.5">Submitted By</th>
                    <th className="py-1 px-1.5">Details</th>
                    <th className="py-1 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {pending_approvals_list.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-slate-400">
                        No pending requests.
                      </td>
                    </tr>
                  ) : (
                    pending_approvals_list.slice(0, 5).map((item, idx) => (
                      <tr key={`appr-${item.id || idx}`} className="hover:bg-slate-50/60">
                        <td className="py-1.5 pr-2 font-bold text-slate-800 whitespace-nowrap">
                          {item.request_type}
                        </td>
                        <td className="py-1.5 px-1.5 font-semibold text-slate-800 whitespace-nowrap">
                          {item.submitted_by}
                        </td>
                        <td className="py-1.5 px-1.5 text-slate-500 truncate max-w-[160px]">
                          {cleanMeta(item.meta || item.details || item.status)}
                        </td>
                        <td className="py-1.5 text-right whitespace-nowrap space-x-1">
                          {isReadOnlyMode ? (
                            <span className="px-1.5 py-0.5 rounded-full text-[8.5px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                              View Only
                            </span>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={actionLoading === item.id}
                                onClick={() => handleReviewAction(item, 'APPROVE')}
                                className="px-2 py-0.5 bg-[#085447] hover:bg-[#064237] text-white rounded text-[9.5px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                {actionLoading === item.id ? '...' : 'Approve'}
                              </button>
                              <button
                                type="button"
                                disabled={actionLoading === item.id}
                                onClick={() => handleReviewAction(item, 'REJECT')}
                                className="px-2 py-0.5 bg-white border border-rose-200 text-rose-700 hover:bg-rose-50 rounded text-[9.5px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                Reject
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Today's Timetable */}
          <div className="bg-white rounded-xl p-3 border border-slate-100 flex flex-col h-48 overflow-hidden">
            <div className="flex items-center justify-between pb-1.5 border-b border-slate-50 shrink-0">
              <div>
                <h3 className="text-xs font-bold text-slate-900">
                  Today&apos;s Timetable ({activeTimetableEntries.length} Batches · 5 Periods)
                </h3>
                <p className="text-[9.5px] text-slate-400">Admin-enabled schedule</p>
              </div>
              <Link
                to="/hod/timetable"
                className="text-[10px] font-bold text-teal-700 hover:underline"
              >
                Full schedule
              </Link>
            </div>
            <div className="overflow-auto flex-1 mt-1">
              {activeTimetableEntries.length === 0 ? (
                <p className="py-6 text-center text-slate-400 text-[11px]">
                  No active timetable schedule for today.
                </p>
              ) : (
                <table className="w-full text-center text-[10.5px] table-fixed min-w-[460px]">
                  <thead>
                    <tr className="text-[9px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                      <th className="py-1 text-left w-32">Batch</th>
                      <th className="py-1">P1</th>
                      <th className="py-1">P2</th>
                      <th className="py-1">P3</th>
                      <th className="py-1">P4</th>
                      <th className="py-1">P5</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {activeTimetableEntries.slice(0, 4).map(([sem, subjectsForSem], idx) => {
                      const slotList = Array.isArray(subjectsForSem) ? subjectsForSem : [];
                      return (
                        <tr key={`tt-${sem}-${idx}`}>
                          <td className="py-1.5 text-left font-bold text-slate-800 truncate">
                            {sem}
                          </td>
                          {[0, 1, 2, 3, 4].map((slotIdx) => (
                            <td
                              key={`tt-${sem}-${slotIdx}`}
                              className="py-1.5 px-1 text-slate-700 truncate"
                              title={slotList[slotIdx] || ''}
                            >
                              {slotList[slotIdx] || '—'}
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

        {/* Right 5 Columns: Faculty Leave & Substitutions + Recent Activity (Always Visible) */}
        <div className="lg:col-span-5 flex flex-col gap-2.5">
          {/* Faculty Leave & Substitutions */}
          <div className="bg-white rounded-xl p-3 border border-slate-100 flex flex-col h-48 overflow-hidden">
            <div className="flex items-center justify-between pb-1.5 border-b border-slate-50 shrink-0">
              <div>
                <h3 className="text-xs font-bold text-slate-900">Faculty Leave &amp; Substitutions</h3>
                <p className="text-[9.5px] text-slate-400">Leave status &amp; arranged coverage</p>
              </div>
              <Link
                to="/hod/faculty/leave"
                className="text-[10px] font-bold text-teal-700 hover:underline"
              >
                All
              </Link>
            </div>
            <div className="mt-1.5 divide-y divide-slate-50 overflow-y-auto flex-1">
              {leaveRequests.length === 0 ? (
                <p className="py-6 text-center text-slate-400 text-[11px]">
                  No leave requests today.
                </p>
              ) : (
                leaveRequests.slice(0, 4).map((lv, idx) => {
                  const st = (lv.status || 'Pending').toUpperCase();
                  const isCovered =
                    st === 'APPROVED' || st === 'COVERED' || st === 'LEAVE' || st === 'ON LEAVE';
                  const subLabel = getLeaveSubstitutionLabel(lv);
                  return (
                    <div
                      key={`lv-${lv.id || idx}`}
                      className="py-1.5 flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold text-slate-800 truncate">
                          • {lv.faculty_name || lv.name}
                        </p>
                        {subLabel && (
                          <p className="text-[9.5px] font-semibold text-teal-800 truncate">
                            Sub: {subLabel}
                          </p>
                        )}
                      </div>
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[8.5px] font-bold border shrink-0 ${
                          isCovered
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-sky-50 text-sky-700 border-sky-200'
                        }`}
                      >
                        {isCovered ? 'Covered' : lv.status || 'Pending'}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Recent Activity */}
          <div className="bg-white rounded-xl p-3 border border-slate-100 flex flex-col h-48 overflow-hidden">
            <div className="pb-1.5 border-b border-slate-50 shrink-0">
              <h3 className="text-xs font-bold text-slate-900">Recent Activity</h3>
              <p className="text-[9.5px] text-slate-400">Faculty submissions &amp; academic log</p>
            </div>
            <div className="mt-1.5 space-y-1.5 overflow-y-auto flex-1">
              {recent_activity.length === 0 ? (
                <p className="py-6 text-center text-slate-400 text-[11px]">
                  No recent activity recorded.
                </p>
              ) : (
                recent_activity.slice(0, 5).map((act, idx) => (
                  <div key={`act-${act.id || idx}`} className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-1.5 min-w-0">
                      <div className="w-5 h-5 rounded bg-teal-50 text-teal-700 flex items-center justify-center shrink-0 mt-0.5">
                        {act.type === 'attendance' ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : act.type === 'registration' ? (
                          <Users className="w-3 h-3" />
                        ) : (
                          <FileText className="w-3 h-3" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-[10.5px] font-bold text-slate-800 truncate leading-tight">
                          {act.title}
                        </p>
                        <p className="text-[9px] text-slate-400 truncate leading-tight">
                          {cleanMeta(act.subtitle)}
                        </p>
                      </div>
                    </div>
                    {act.time && (
                      <span className="text-[9px] font-semibold text-slate-400 shrink-0">
                        {act.time}
                      </span>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}