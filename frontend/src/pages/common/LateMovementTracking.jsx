import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Clock,
  Plus,
  Search,
  RotateCcw,
  Download,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Loader2,
  X,
  Calendar,
  Building2,
  ShieldCheck,
  UserCheck,
  ArrowRightLeft,
  Eye,
} from 'lucide-react';
import apiClient from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useHodStream } from '../../context/HodStreamContext';

const STATUS_BADGE = {
  PENDING: 'bg-amber-50 text-amber-800 border-amber-200',
  APPROVED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
};

const PG_DEPT_CODES = new Set(['MCA', 'MBA', 'MSW', 'MCOM', 'MA']);

const normalizeLevel = (val) => {
  const s = String(val || '').trim().toUpperCase();
  if (s === 'PG' || s === 'POSTGRADUATE' || s === 'MASTER') return 'PG';
  if (s === 'UG' || s === 'UNDERGRADUATE' || s === 'FYUGP') return 'UG';
  return null;
};

const inferDeptLevel = (dept) => {
  const explicit = normalizeLevel(
    dept?.academic_level || dept?.level || dept?.track || dept?.programme_level
  );
  if (explicit) return explicit;
  const code = String(dept?.code || dept?.department_code || '').trim().toUpperCase();
  if (PG_DEPT_CODES.has(code) || [...PG_DEPT_CODES].some((p) => code.startsWith(p))) {
    return 'PG';
  }
  return 'UG';
};

const getLocalDateOffsetIso = (offsetDays = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const getLocalTodayIso = () => getLocalDateOffsetIso(0);

const formatDateGroupHeader = (isoDate) => {
  if (!isoDate) return { label: 'Unknown Date', sublabel: '', isToday: false, isYesterday: false };
  const todayIso = getLocalDateOffsetIso(0);
  const yesterdayIso = getLocalDateOffsetIso(-1);
  let formatted = isoDate;
  try {
    const [yy, mm, dd] = isoDate.split('-').map(Number);
    const dt = new Date(yy, (mm || 1) - 1, dd || 1);
    formatted = dt.toLocaleDateString('en-US', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    formatted = isoDate;
  }
  if (isoDate === todayIso) {
    return { label: 'Today', sublabel: formatted, isToday: true, isYesterday: false };
  }
  if (isoDate === yesterdayIso) {
    return { label: 'Yesterday', sublabel: formatted, isToday: false, isYesterday: true };
  }
  return { label: formatted, sublabel: isoDate, isToday: false, isYesterday: false };
};

const groupRowsChronologically = (rows, dateKeyField, timeKeyField) => {
  const sorted = [...rows].sort((a, b) => {
    const da = String(a?.[dateKeyField] || '');
    const db = String(b?.[dateKeyField] || '');
    if (db !== da) return db.localeCompare(da);
    const ta = String(a?.[timeKeyField] || '');
    const tb = String(b?.[timeKeyField] || '');
    if (tb !== ta) return tb.localeCompare(ta);
    return Number(b?.id || 0) - Number(a?.id || 0);
  });

  const groups = [];
  const groupMap = new Map();
  sorted.forEach((item) => {
    const dKey = String(item?.[dateKeyField] || 'Unknown');
    if (!groupMap.has(dKey)) {
      const meta = formatDateGroupHeader(dKey);
      const grp = { dateKey: dKey, ...meta, items: [] };
      groupMap.set(dKey, grp);
      groups.push(grp);
    }
    groupMap.get(dKey).items.push(item);
  });
  return groups;
};

export default function LateMovementTracking({ role = 'STUDENT' }) {
  const { user } = useAuth();
  const hodStream = useHodStream();
  const activeStream = hodStream?.activeStream || '';
  const isEnglishDept = Boolean(hodStream?.isEnglishDept);
  const activeCourse = hodStream?.activeCourse || null;

  const isPrincipalMode = role === 'PRINCIPAL';
  const [principalLevel, setPrincipalLevel] = useState('UG');
  const deptLevelMapRef = useRef(new Map());

  const [activeTab, setActiveTab] = useState(isPrincipalMode ? 'all' : 'movement');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [actionLoadingId, setActionLoadingId] = useState(null);

  const [mvData, setMvData] = useState(null);
  const [lateData, setLateData] = useState(null);

  const [selectedDept, setSelectedDept] = useState('ALL');
  const [selectedSemester, setSelectedSemester] = useState('ALL');
  const [selectedDate, setSelectedDate] = useState('');
  const [selectedStatus, setSelectedStatus] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formState, setFormState] = useState({
    student_id: '',
    movement_date: getLocalTodayIso(),
    exit_time: '11:30',
    return_time_or_session: 'Half-day (AN)',
    semester_number: '',
    reason: '',
    allow_department_fallback: false,
    auto_approve: false,
  });

  const loadData = useCallback(
    async (isBg = false) => {
      try {
        if (isBg) setRefreshing(true);
        else setLoading(true);
        setError('');

        const commonParams = {};
        if (isPrincipalMode) {
          commonParams.academic_level = principalLevel;
          if (selectedDept !== 'ALL') {
            commonParams.department_id = selectedDept;
          }
        }
        if (selectedSemester !== 'ALL') {
          commonParams.semester = selectedSemester;
        }
        if (selectedDate) {
          commonParams.date = selectedDate;
        }
        if (searchQuery.trim()) {
          commonParams.search = searchQuery.trim();
        }
        if (role === 'HOD' && isEnglishDept && activeCourse?.id) {
          commonParams.course_id = activeCourse.id;
        }
        if (role === 'HOD' && isEnglishDept && activeStream) {
          commonParams.stream = activeStream;
        }

        const mvParams = { ...commonParams };
        if (selectedStatus !== 'ALL') {
          mvParams.status = selectedStatus;
        }

        const [mvRes, lateRes] = await Promise.all([
          apiClient.get('/attendance/movement-requests/', { params: mvParams }),
          apiClient.get('/attendance/late-records/', { params: commonParams }),
        ]);

        const mvPayload = mvRes?.data || null;
        const latePayload = lateRes?.data || null;

        const rawDepts =
          latePayload?.filter_options?.departments ||
          mvPayload?.filter_options?.departments ||
          [];
        if (Array.isArray(rawDepts) && rawDepts.length > 0) {
          const nextMap = new Map();
          rawDepts.forEach((d) => {
            if (d?.id !== undefined && d?.id !== null) {
              nextMap.set(String(d.id), inferDeptLevel(d));
            }
          });
          deptLevelMapRef.current = nextMap;
        }

        setMvData(mvPayload);
        setLateData(latePayload);

        if (mvPayload?.students_options?.length > 0 && !formState.student_id) {
          const first = mvPayload.students_options[0];
          setFormState((prev) => ({
            ...prev,
            student_id: prev.student_id || first.student_id,
            semester_number: prev.semester_number || String(first.semester_number || ''),
          }));
        }
      } catch (err) {
        console.error('Failed to load late & movement data:', err);
        setError(err?.response?.data?.detail || 'Unable to load late and movement tracking records.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [
      role,
      isPrincipalMode,
      principalLevel,
      selectedDept,
      selectedSemester,
      selectedDate,
      selectedStatus,
      searchQuery,
      isEnglishDept,
      activeCourse?.id,
      activeStream,
      formState.student_id,
    ]
  );

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  const filterByPrincipalLevel = useCallback(
    (rows) => {
      if (!isPrincipalMode) return rows;
      return rows.filter((r) => {
        const lvl =
          normalizeLevel(r?.academic_level || r?.level || r?.programme_level) ||
          (r?.department_id
            ? deptLevelMapRef.current.get(String(r.department_id))
            : null);
        return !lvl || lvl === principalLevel;
      });
    },
    [isPrincipalMode, principalLevel]
  );

  const movementRows = useMemo(() => {
    const raw = Array.isArray(mvData?.results) ? mvData.results : [];
    return filterByPrincipalLevel(raw);
  }, [mvData, filterByPrincipalLevel]);

  const lateRows = useMemo(() => {
    const raw = Array.isArray(lateData?.results) ? lateData.results : [];
    return filterByPrincipalLevel(raw);
  }, [lateData, filterByPrincipalLevel]);

  const todayLateRows = useMemo(() => {
    const raw = Array.isArray(lateData?.today_late) ? lateData.today_late : [];
    return filterByPrincipalLevel(raw);
  }, [lateData, filterByPrincipalLevel]);

  const combinedRows = useMemo(() => {
    const mvMapped = movementRows.map((r) => ({
      ...r,
      _kind: 'MOVEMENT',
      _eventDate: r.movement_date || '',
      _sortTime: r.exit_time || '00:00',
    }));
    const lateMapped = lateRows.map((r) => ({
      ...r,
      _kind: 'LATE',
      _eventDate: r.late_date || '',
      _sortTime: r.arrival_time || '00:00',
    }));
    return [...mvMapped, ...lateMapped];
  }, [movementRows, lateRows]);

  const groupedCombined = useMemo(
    () => groupRowsChronologically(combinedRows, '_eventDate', '_sortTime'),
    [combinedRows]
  );
  const groupedMovement = useMemo(
    () => groupRowsChronologically(movementRows, 'movement_date', 'exit_time'),
    [movementRows]
  );
  const groupedLate = useMemo(
    () => groupRowsChronologically(lateRows, 'late_date', 'arrival_time'),
    [lateRows]
  );

  const canCreateMovement = Boolean(
    mvData?.can_create && (role === 'STUDENT' || role === 'CLASS_TEACHER')
  );

  const departmentOptions = useMemo(() => {
    const raw =
      lateData?.filter_options?.departments || mvData?.filter_options?.departments || [];
    const list = Array.isArray(raw) ? raw : [];
    if (!isPrincipalMode) return list;
    return list.filter((d) => inferDeptLevel(d) === principalLevel);
  }, [lateData, mvData, isPrincipalMode, principalLevel]);

  const semesterOptions = useMemo(() => {
    const raw =
      lateData?.filter_options?.semesters ||
      mvData?.filter_options?.semesters ||
      (isPrincipalMode && principalLevel === 'PG' ? [1, 2, 3, 4] : [1, 2, 3, 4, 5, 6, 7, 8]);
    return Array.isArray(raw) ? raw : [1, 2, 3, 4, 5, 6, 7, 8];
  }, [lateData, mvData, isPrincipalMode, principalLevel]);

  const handleCreateMovement = async (e) => {
    e.preventDefault();
    if (!formState.reason.trim()) {
      setFeedback({ type: 'error', text: 'Please enter a valid movement reason.' });
      return;
    }
    try {
      setSubmitting(true);
      setFeedback(null);
      const body = {
        movement_date: formState.movement_date,
        exit_time: formState.exit_time,
        return_time_or_session: formState.return_time_or_session,
        reason: formState.reason.trim(),
        allow_department_fallback: formState.allow_department_fallback,
      };
      if (formState.semester_number) {
        body.semester_number = Number(formState.semester_number);
      }
      if (role === 'CLASS_TEACHER') {
        body.student_id = formState.student_id;
        body.auto_approve = formState.auto_approve;
      }

      await apiClient.post('/attendance/movement-requests/', body);
      setShowCreateModal(false);
      setFormState((prev) => ({ ...prev, reason: '', auto_approve: false }));
      setFeedback({ type: 'success', text: 'Movement request submitted successfully.' });
      await loadData(true);
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err?.response?.data?.detail ||
          JSON.stringify(err?.response?.data || 'Submission failed.'),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleReviewAction = async (row, decision) => {
    try {
      setActionLoadingId(row.id);
      setFeedback(null);
      await apiClient.post(`/attendance/movement-requests/${row.id}/${decision}/`, {});
      setFeedback({
        type: 'success',
        text: `Movement request ${decision === 'approve' ? 'approved' : 'rejected'} cleanly.`,
      });
      await loadData(true);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err?.response?.data?.detail || `Failed to ${decision} movement request.`,
      });
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleToggleFallback = async (row) => {
    try {
      setActionLoadingId(row.id);
      await apiClient.post(`/attendance/movement-requests/${row.id}/toggle-fallback/`, {
        enabled: !row.allow_department_fallback,
      });
      await loadData(true);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err?.response?.data?.detail || 'Could not update department fallback flag.',
      });
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleExportCsv = () => {
    if (activeTab === 'all') {
      if (combinedRows.length === 0) return;
      const headers = [
        'Date',
        'Type',
        'Student',
        'Roll',
        'Class/Batch',
        'Department',
        'Semester',
        'Timing',
        'Details/Reason',
        'Status/Source',
      ];
      const ordered = groupedCombined.flatMap((g) => g.items);
      const rows = ordered.map((r) => [
        r._eventDate,
        r._kind === 'LATE' ? 'Late Arrival' : 'Movement',
        `"${(r.student_name || '').replace(/"/g, '""')}"`,
        `"${r.roll_number || ''}"`,
        `"${(r.class_name || r.batch_name || '').replace(/"/g, '""')}"`,
        `"${(r.department_name || r.department_code || '').replace(/"/g, '""')}"`,
        r.semester_number || '',
        `"${
          r._kind === 'LATE'
            ? `${r.arrival_time_display || ''} (${r.late_duration_display || ''})`
            : `${r.exit_time_display || ''} -> ${r.return_time_or_session || ''}`
        }"`,
        `"${(
          r._kind === 'LATE'
            ? r.remarks || r.source_label || ''
            : r.reason || ''
        ).replace(/"/g, '""')}"`,
        `"${r._kind === 'LATE' ? r.source_label || 'Recorded' : r.status || ''}"`,
      ]);
      const csv = [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'late-and-movement-records.csv';
      a.click();
      URL.revokeObjectURL(url);
    } else if (activeTab === 'movement') {
      if (movementRows.length === 0) return;
      const headers = [
        'Date',
        'Student',
        'Roll',
        'Dept',
        'Semester',
        'Exit Time',
        'Return / Session',
        'Reason',
        'Status',
        'Reviewed By',
      ];
      const rows = movementRows.map((r) => [
        r.movement_date,
        `"${(r.student_name || '').replace(/"/g, '""')}"`,
        `"${r.roll_number || ''}"`,
        `"${r.department_code || ''}"`,
        r.semester_number || '',
        `"${r.exit_time_display || ''}"`,
        `"${(r.return_time_or_session || '').replace(/"/g, '""')}"`,
        `"${(r.reason || '').replace(/"/g, '""')}"`,
        r.status,
        `"${(r.approved_by_display || '').replace(/"/g, '""')}"`,
      ]);
      const csv = [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'movement-requests.csv';
      a.click();
      URL.revokeObjectURL(url);
    } else {
      if (lateRows.length === 0) return;
      const headers = [
        'Date',
        'Student',
        'Roll',
        'Dept',
        'Semester',
        'Arrival Time',
        'Late Duration',
        'Source',
        'Logged By',
      ];
      const rows = lateRows.map((r) => [
        r.late_date,
        `"${(r.student_name || '').replace(/"/g, '""')}"`,
        `"${r.roll_number || ''}"`,
        `"${r.department_code || ''}"`,
        r.semester_number || '',
        `"${r.arrival_time_display || ''}"`,
        `"${r.late_duration_display || ''}"`,
        `"${(r.source_label || '').replace(/"/g, '""')}"`,
        `"${(r.logged_by_name || '').replace(/"/g, '""')}"`,
      ]);
      const csv = [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'late-history.csv';
      a.click();
      URL.revokeObjectURL(url);
    }
  };

  const lateSummary = lateData?.summary || {
    total_late_instances: 0,
    total_late_duration_minutes: 0,
    total_late_duration_display: '0 min',
    today_late_count: 0,
  };
  const mvSummary = mvData?.summary || { total: 0, pending: 0, approved: 0, rejected: 0 };

  return (
    <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col gap-5 pb-16 font-sans">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-[11px] font-bold text-[#0F4C3A] uppercase tracking-wider flex items-center gap-1.5">
              <ArrowRightLeft className="w-3.5 h-3.5" />
              <span>Attendance &amp; Campus Gate Governance</span>
            </p>
            {isPrincipalMode && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-teal-50 text-[#085447] border border-teal-200 text-[10px] font-extrabold uppercase tracking-wider">
                <Eye className="w-3 h-3" />
                Principal View-Only
              </span>
            )}
          </div>
          <h1 className="text-2xl sm:text-[28px] font-bold text-slate-900 tracking-tight leading-tight">
            Late &amp; Movement Tracking
          </h1>
          <p className="text-xs text-slate-500">
            {role === 'HOD'
              ? 'View all department late arrivals and review pending student movement requests.'
              : isPrincipalMode
              ? principalLevel === 'PG'
                ? 'Postgraduate (PG) late arrivals, gate passes & movement register (MCA, MBA, MSW, MCom).'
                : 'Undergraduate (UG · FYUGP) late arrivals, gate passes & movement register across departments.'
              : role === 'SUBJECT_TEACHER'
              ? 'Department-scoped movement approvals (active when Class Teacher is on leave / fallback enabled) & late logs.'
              : role === 'CLASS_TEACHER'
              ? 'Manage cohort movement requests, Class Teacher approvals, and attendance-linked late logs.'
              : 'Submit movement requests and review your attendance-logged late history.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
          {/* UG / PG Switcher — Strictly Principal only */}
          {isPrincipalMode && (
            <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200">
              {[
                { id: 'UG', label: 'UG (FYUGP)' },
                { id: 'PG', label: 'PG (Postgraduate)' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setPrincipalLevel(tab.id);
                    setSelectedDept('ALL');
                    setSelectedSemester('ALL');
                  }}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    principalLevel === tab.id
                      ? 'bg-[#085447] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}

          {canCreateMovement && (
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold shadow-xs transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>New Movement Request</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => loadData(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 transition shadow-2xs disabled:opacity-60 cursor-pointer"
          >
            <RotateCcw
              className={`w-3.5 h-3.5 text-slate-500 ${refreshing ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0F4C3A] bg-[#0F4C3A]/10 border border-[#0F4C3A]/20 rounded-xl hover:bg-[#0F4C3A]/20 transition shadow-2xs cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl flex items-center justify-between text-xs text-rose-800">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => loadData(false)}
            className="font-bold underline cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {feedback && (
        <div
          className={`p-3 rounded-2xl border text-xs font-semibold flex items-center justify-between ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* KPI Metrics Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-[11px] font-semibold text-slate-500">
              {isPrincipalMode ? `${principalLevel} Late Comers Today` : 'Movement Requests'}
            </p>
            <p className="text-2xl font-black text-slate-900 mt-0.5">
              {isPrincipalMode ? lateSummary.today_late_count : mvSummary.total}
            </p>
            <p className="text-[10.5px] text-amber-700 font-semibold mt-0.5">
              {isPrincipalMode ? 'Arrivals after threshold' : `${mvSummary.pending} pending`}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-teal-50 text-[#085447] flex items-center justify-center">
            <ArrowRightLeft className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-[11px] font-semibold text-slate-500">
              {isPrincipalMode ? 'Early Exits / Gate Passes' : 'Approved Passes'}
            </p>
            <p className="text-2xl font-black text-emerald-700 mt-0.5">
              {mvSummary.approved}
            </p>
            <p className="text-[10.5px] text-slate-400 mt-0.5">
              {mvSummary.rejected} rejected
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
            <UserCheck className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-[11px] font-semibold text-slate-500">
              {isPrincipalMode ? 'Active Movement Entries' : 'Late Instances'}
            </p>
            <p className="text-2xl font-black text-slate-900 mt-0.5">
              {isPrincipalMode ? movementRows.length : lateSummary.total_late_instances}
            </p>
            <p className="text-[10.5px] text-amber-700 font-semibold mt-0.5">
              {lateSummary.today_late_count} late today
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
            <Clock className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-[11px] font-semibold text-slate-500">Total Late Duration</p>
            <p className="text-2xl font-black text-slate-900 mt-0.5">
              {lateSummary.total_late_duration_display || '0 min'}
            </p>
            <p className="text-[10.5px] text-slate-400 mt-0.5">Filtered semester total</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-700 flex items-center justify-center">
            <Calendar className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Today's Late Arrivals Strip */}
      {todayLateRows.length > 0 && (
        <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-extrabold text-amber-900 uppercase tracking-wider flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-amber-700" />
              <span>Today&apos;s Late Arrivals ({todayLateRows.length})</span>
            </h3>
          </div>
          <div className="flex flex-wrap gap-2">
            {todayLateRows.map((tr) => (
              <div
                key={`today-late-${tr.id}`}
                className="bg-white border border-amber-200 rounded-xl px-3 py-1.5 text-xs flex items-center gap-2 shadow-2xs"
              >
                <span className="font-bold text-slate-900">{tr.student_name}</span>
                <span className="text-slate-400">·</span>
                <span className="text-[11px] font-semibold text-amber-800">
                  {tr.arrival_time_display}
                  {tr.late_duration_minutes ? ` (+${tr.late_duration_display})` : ''}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-bold text-slate-600">
                  {tr.source_label}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
        {isPrincipalMode && (
          <div className="flex flex-col gap-1">
            <label className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
              <Building2 className="w-3 h-3" /> {principalLevel} Department
            </label>
            <select
              value={selectedDept}
              onChange={(e) => setSelectedDept(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 rounded-xl px-3 py-2 outline-none focus:ring-2 focus:ring-[#085447]"
            >
              <option value="ALL">All {principalLevel} Departments</option>
              {departmentOptions.map((d) => (
                <option key={d.id} value={String(d.id)}>
                  {d.name} ({d.code})
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="flex flex-col gap-1">
          <label className="text-[11px] font-semibold text-slate-500">Semester</label>
          <select
            value={selectedSemester}
            onChange={(e) => setSelectedSemester(e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 rounded-xl px-3 py-2 outline-none focus:ring-2 focus:ring-[#085447]"
          >
            <option value="ALL">All Semesters</option>
            {semesterOptions.map((s) => (
              <option key={s} value={String(s)}>
                Semester {s}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-[11px] font-semibold text-slate-500 flex items-center justify-between">
            <span>Date Filter</span>
            {selectedDate && (
              <button
                type="button"
                onClick={() => setSelectedDate('')}
                className="text-[10px] font-bold text-rose-600 hover:underline cursor-pointer"
              >
                Clear
              </button>
            )}
          </label>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 rounded-xl px-3 py-1.5 outline-none focus:ring-2 focus:ring-[#085447]"
          />
        </div>

        {(activeTab === 'movement' || activeTab === 'all') && (
          <div className="flex flex-col gap-1">
            <label className="text-[11px] font-semibold text-slate-500">Status</label>
            <select
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 rounded-xl px-3 py-2 outline-none focus:ring-2 focus:ring-[#085447]"
            >
              <option value="ALL">All Statuses</option>
              <option value="PENDING">Pending</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
            </select>
          </div>
        )}

        <div
          className={`flex flex-col gap-1 ${
            !isPrincipalMode && activeTab === 'late' ? 'lg:col-span-3' : ''
          }`}
        >
          <label className="text-[11px] font-semibold text-slate-500">Search</label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Student, roll no, reason, subject..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 outline-none focus:ring-2 focus:ring-[#085447]"
            />
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('all')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
            activeTab === 'all'
              ? 'bg-[#085447] text-white shadow-xs'
              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          All Late &amp; Movement ({combinedRows.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('movement')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
            activeTab === 'movement'
              ? 'bg-[#085447] text-white shadow-xs'
              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          Movement Requests ({movementRows.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('late')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
            activeTab === 'late'
              ? 'bg-[#085447] text-white shadow-xs'
              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          Late History · View Only ({lateRows.length})
        </button>
      </div>

      {/* Content */}
      {loading ? (
        <div className="bg-white rounded-2xl p-12 border border-slate-200 flex items-center justify-center gap-2.5 text-xs font-semibold text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-[#085447]" />
          <span>Loading late and movement records from PostgreSQL...</span>
        </div>
      ) : activeTab === 'all' ? (
        groupedCombined.length === 0 ? (
          <div className="bg-white rounded-2xl p-12 border border-slate-200 text-center space-y-2">
            <Clock className="w-9 h-9 text-slate-300 mx-auto" />
            <h3 className="text-sm font-bold text-slate-800">No Late or Movement Records Found</h3>
            <p className="text-xs text-slate-500">
              {isPrincipalMode
                ? `No ${principalLevel} late arrivals or movement records match your active filters.`
                : 'No student late arrivals or movement records match your active filters.'}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {groupedCombined.map((group) => (
              <div
                key={`comb-${group.dateKey}`}
                className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden"
              >
                <div
                  className={`px-4 py-2.5 border-b border-slate-200 flex items-center justify-between ${
                    group.isToday
                      ? 'bg-emerald-50/70'
                      : group.isYesterday
                      ? 'bg-amber-50/60'
                      : 'bg-slate-50/90'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Calendar className="w-3.5 h-3.5 text-[#085447]" />
                    <span className="text-xs font-black text-slate-900">{group.label}</span>
                    {group.sublabel && group.sublabel !== group.label && (
                      <span className="text-[11px] font-semibold text-slate-500">
                        · {group.sublabel}
                      </span>
                    )}
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[10.5px] font-bold text-slate-700">
                    {group.items.length} record{group.items.length === 1 ? '' : 's'}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50/60 border-b border-slate-200 text-[10.5px] font-bold text-slate-500 uppercase tracking-wider">
                        <th className="py-2.5 px-4">Type &amp; Timing</th>
                        {role !== 'STUDENT' && <th className="py-2.5 px-4">Student</th>}
                        {role !== 'STUDENT' && (
                          <th className="py-2.5 px-4">Class / Batch &amp; Department</th>
                        )}
                        <th className="py-2.5 px-4">Details / Reason</th>
                        <th className="py-2.5 px-4">Status / Source</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {group.items.map((item) => {
                        const isLate = item._kind === 'LATE';
                        return (
                          <tr
                            key={`${item._kind}-${item.id}`}
                            className="hover:bg-slate-50/70 transition"
                          >
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                  isLate
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : 'bg-teal-50 text-[#085447] border-teal-200'
                                }`}
                              >
                                {isLate ? 'Late Arrival' : 'Movement'}
                              </span>
                              <div className="text-[11px] font-semibold text-slate-700 mt-1">
                                {isLate
                                  ? `Arrived ${item.arrival_time_display || '—'}`
                                  : `Exit ${item.exit_time_display || '—'} · ${
                                      item.return_time_or_session || ''
                                    }`}
                              </div>
                            </td>

                            {role !== 'STUDENT' && (
                              <td className="py-3 px-4">
                                <div className="font-bold text-slate-900">{item.student_name}</div>
                                <div className="text-[11px] text-slate-500">
                                  Roll {item.roll_number || '—'}
                                </div>
                              </td>
                            )}

                            {role !== 'STUDENT' && (
                              <td className="py-3 px-4">
                                <div className="font-semibold text-slate-800">
                                  {item.class_name || item.course_code || '—'}
                                  {item.batch_name &&
                                  !String(item.class_name || '').includes(item.batch_name)
                                    ? ` · ${item.batch_name}`
                                    : ''}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {item.department_name || item.department_code || '—'} · Sem{' '}
                                  {item.semester_number || '—'}
                                </div>
                              </td>
                            )}

                            <td className="py-3 px-4 max-w-md">
                              {isLate ? (
                                <div>
                                  <span className="font-semibold text-amber-800">
                                    {item.late_duration_display || 'Late marked'}
                                  </span>
                                  {item.remarks && (
                                    <p className="text-[11px] text-slate-600 mt-0.5">
                                      {item.remarks}
                                    </p>
                                  )}
                                </div>
                              ) : (
                                <p className="text-xs text-slate-800 font-medium">{item.reason}</p>
                              )}
                            </td>

                            <td className="py-3 px-4">
                              {isLate ? (
                                <div>
                                  <span className="inline-block px-2 py-0.5 rounded bg-slate-100 text-[10.5px] font-bold text-slate-700">
                                    {item.source_label}
                                  </span>
                                  <div className="text-[11px] text-slate-500 mt-1">
                                    By {item.logged_by_name || 'Faculty'}
                                  </div>
                                </div>
                              ) : (
                                <div>
                                  <span
                                    className={`inline-block px-2.5 py-0.5 rounded-full text-[10.5px] font-bold border ${
                                      STATUS_BADGE[item.status] || STATUS_BADGE.PENDING
                                    }`}
                                  >
                                    {item.status}
                                  </span>
                                  {item.approved_by_display && (
                                    <div className="text-[11px] font-semibold text-slate-600 mt-1">
                                      {item.approved_by_display}
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )
      ) : activeTab === 'movement' ? (
        groupedMovement.length === 0 ? (
          <div className="bg-white rounded-2xl p-12 border border-slate-200 text-center space-y-2">
            <ArrowRightLeft className="w-9 h-9 text-slate-300 mx-auto" />
            <h3 className="text-sm font-bold text-slate-800">No Movement Requests Found</h3>
            <p className="text-xs text-slate-500">
              No movement passes match your active date, semester, or status filters.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {groupedMovement.map((group) => (
              <div
                key={`mv-${group.dateKey}`}
                className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden"
              >
                <div
                  className={`px-4 py-2.5 border-b border-slate-200 flex items-center justify-between ${
                    group.isToday
                      ? 'bg-emerald-50/70'
                      : group.isYesterday
                      ? 'bg-amber-50/60'
                      : 'bg-slate-50/90'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Calendar className="w-3.5 h-3.5 text-[#085447]" />
                    <span className="text-xs font-black text-slate-900">{group.label}</span>
                    {group.sublabel && group.sublabel !== group.label && (
                      <span className="text-[11px] font-semibold text-slate-500">
                        · {group.sublabel}
                      </span>
                    )}
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[10.5px] font-bold text-slate-700">
                    {group.items.length} movement{group.items.length === 1 ? '' : 's'}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50/60 border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                        <th className="py-2.5 px-4">Date &amp; Timings</th>
                        {role !== 'STUDENT' && (
                          <th className="py-2.5 px-4">Student, Class/Batch &amp; Dept</th>
                        )}
                        <th className="py-2.5 px-4">Semester &amp; Reason</th>
                        <th className="py-2.5 px-4">Status &amp; Approval Audit</th>
                        {(role === 'CLASS_TEACHER' ||
                          role === 'HOD' ||
                          role === 'SUBJECT_TEACHER') && (
                          <th className="py-2.5 px-4 text-right">Actions</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {group.items.map((row) => (
                        <tr key={row.id} className="hover:bg-slate-50/70 transition">
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="font-bold text-slate-900">{row.movement_date}</div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              Exit:{' '}
                              <span className="font-semibold text-slate-700">
                                {row.exit_time_display}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500">
                              Return:{' '}
                              <span className="font-semibold text-teal-800">
                                {row.return_time_or_session}
                              </span>
                            </div>
                          </td>

                          {role !== 'STUDENT' && (
                            <td className="py-3 px-4">
                              <div className="font-bold text-slate-900">{row.student_name}</div>
                              <div className="text-[11px] font-semibold text-slate-700">
                                {row.class_name || row.course_code || '—'}
                                {row.batch_name &&
                                !String(row.class_name || '').includes(row.batch_name)
                                  ? ` (${row.batch_name})`
                                  : ''}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {row.department_name || row.department_code} · Roll{' '}
                                {row.roll_number || '—'}
                              </div>
                            </td>
                          )}

                          <td className="py-3 px-4 max-w-md">
                            <span className="inline-block px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold text-slate-700 mb-1">
                              Semester {row.semester_number || '—'} · By{' '}
                              {row.created_by_role || 'User'}
                            </span>
                            <p className="text-xs text-slate-800 font-medium">{row.reason}</p>
                          </td>

                          <td className="py-3 px-4">
                            <span
                              className={`inline-block px-2.5 py-0.5 rounded-full text-[10.5px] font-bold border ${
                                STATUS_BADGE[row.status] || STATUS_BADGE.PENDING
                              }`}
                            >
                              {row.status}
                            </span>
                            {row.approved_by_display && (
                              <div className="text-[11px] font-semibold text-slate-700 mt-1 flex items-center gap-1">
                                <ShieldCheck className="w-3.5 h-3.5 text-[#085447] shrink-0" />
                                <span>{row.approved_by_display}</span>
                              </div>
                            )}
                            {row.status === 'PENDING' && row.class_teacher_on_leave && (
                              <div className="text-[10.5px] font-bold text-amber-700 mt-1">
                                Class Teacher on Leave · Dept Faculty Fallback Active
                              </div>
                            )}
                            {row.status === 'PENDING' &&
                              !row.class_teacher_on_leave &&
                              row.allow_department_fallback && (
                                <div className="text-[10.5px] font-bold text-teal-700 mt-1">
                                  Dept Faculty Fallback Enabled
                                </div>
                              )}
                          </td>

                          {(role === 'CLASS_TEACHER' ||
                            role === 'HOD' ||
                            role === 'SUBJECT_TEACHER') && (
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5 justify-end">
                                {row.status === 'PENDING' &&
                                  (role === 'CLASS_TEACHER' || role === 'HOD') && (
                                    <button
                                      type="button"
                                      disabled={actionLoadingId === row.id}
                                      onClick={() => handleToggleFallback(row)}
                                      className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10.5px] font-semibold transition cursor-pointer"
                                      title="Toggle whether same-department faculty can approve"
                                    >
                                      {row.allow_department_fallback
                                        ? 'Disable Fallback'
                                        : 'Enable Dept Fallback'}
                                    </button>
                                  )}
                                {row.can_review && row.status === 'PENDING' && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={actionLoadingId === row.id}
                                      onClick={() => handleReviewAction(row, 'approve')}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold transition cursor-pointer disabled:opacity-50"
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      <span>Approve</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={actionLoadingId === row.id}
                                      onClick={() => handleReviewAction(row, 'reject')}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold transition cursor-pointer disabled:opacity-50"
                                    >
                                      <XCircle className="w-3.5 h-3.5" />
                                      <span>Reject</span>
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )
      ) : groupedLate.length === 0 ? (
        <div className="bg-white rounded-2xl p-12 border border-slate-200 text-center space-y-2">
          <Clock className="w-9 h-9 text-slate-300 mx-auto" />
          <h3 className="text-sm font-bold text-slate-800">No Late History Recorded</h3>
          <p className="text-xs text-slate-500">
            Late entries are automatically logged when students are marked Late during daily or
            subject attendance.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {groupedLate.map((group) => (
            <div
              key={`late-${group.dateKey}`}
              className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden"
            >
              <div
                className={`px-4 py-2.5 border-b border-slate-200 flex items-center justify-between ${
                  group.isToday
                    ? 'bg-emerald-50/70'
                    : group.isYesterday
                    ? 'bg-amber-50/60'
                    : 'bg-slate-50/90'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Calendar className="w-3.5 h-3.5 text-[#085447]" />
                  <span className="text-xs font-black text-slate-900">{group.label}</span>
                  {group.sublabel && group.sublabel !== group.label && (
                    <span className="text-[11px] font-semibold text-slate-500">
                      · {group.sublabel}
                    </span>
                  )}
                </div>
                <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[10.5px] font-bold text-slate-700">
                  {group.items.length} late entr{group.items.length === 1 ? 'y' : 'ies'}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50/60 border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                      <th className="py-2.5 px-4">Date &amp; Arrival</th>
                      {role !== 'STUDENT' && (
                        <th className="py-2.5 px-4">Student, Class/Batch &amp; Dept</th>
                      )}
                      <th className="py-2.5 px-4">Semester &amp; Session Source</th>
                      <th className="py-2.5 px-4">Late Duration</th>
                      <th className="py-2.5 px-4">Logged By</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {group.items.map((lr) => (
                      <tr key={lr.id} className="hover:bg-slate-50/70 transition">
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-bold text-slate-900">{lr.late_date}</div>
                          <div className="text-[11px] font-semibold text-amber-700 mt-0.5">
                            Arrived: {lr.arrival_time_display}
                          </div>
                        </td>

                        {role !== 'STUDENT' && (
                          <td className="py-3 px-4">
                            <div className="font-bold text-slate-900">{lr.student_name}</div>
                            <div className="text-[11px] font-semibold text-slate-700">
                              {lr.class_name || lr.course_code || '—'}
                              {lr.batch_name &&
                              !String(lr.class_name || '').includes(lr.batch_name)
                                ? ` (${lr.batch_name})`
                                : ''}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {lr.department_name || lr.department_code} · Roll{' '}
                              {lr.roll_number || '—'}
                            </div>
                          </td>
                        )}

                        <td className="py-3 px-4">
                          <span className="inline-block px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold text-slate-700">
                            Semester {lr.semester_number || '—'} · {lr.source_label}
                          </span>
                          {lr.remarks && (
                            <div className="text-[11px] text-slate-500 mt-1">{lr.remarks}</div>
                          )}
                        </td>

                        <td className="py-3 px-4">
                          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                            {lr.late_duration_display || 'Recorded'}
                          </span>
                        </td>

                        <td className="py-3 px-4 text-slate-700 font-semibold">
                          {lr.logged_by_name || 'Faculty'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Submit Movement Request Modal (Student & Class Teacher only) */}
      {showCreateModal && canCreateMovement && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateMovement}
            className="bg-white rounded-3xl max-w-lg w-full shadow-2xl overflow-hidden border border-slate-200"
          >
            <div className="px-6 py-4 bg-[#085447] text-white flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">Submit Movement Request</h3>
                <p className="text-xs text-emerald-100/80">
                  {role === 'STUDENT'
                    ? `Signed in as ${user?.first_name || user?.username}`
                    : 'Class Teacher Movement Entry'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              {role === 'CLASS_TEACHER' && (
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Student</label>
                  <select
                    required
                    value={formState.student_id}
                    onChange={(e) => {
                      const matched = (mvData?.students_options || []).find(
                        (s) => String(s.student_id) === String(e.target.value)
                      );
                      setFormState((prev) => ({
                        ...prev,
                        student_id: e.target.value,
                        semester_number: matched?.semester_number
                          ? String(matched.semester_number)
                          : prev.semester_number,
                      }));
                    }}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-semibold text-slate-800 outline-none focus:border-[#085447]"
                  >
                    {(mvData?.students_options || []).map((st) => (
                      <option key={st.student_id} value={st.student_id}>
                        {st.name} (Roll {st.roll_number})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Movement Date</label>
                  <input
                    type="date"
                    required
                    value={formState.movement_date}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, movement_date: e.target.value }))
                    }
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-semibold text-slate-800 outline-none focus:border-[#085447]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Exit Time</label>
                  <input
                    type="time"
                    required
                    value={formState.exit_time}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, exit_time: e.target.value }))
                    }
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-semibold text-slate-800 outline-none focus:border-[#085447]"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Return Time or Session
                </label>
                <div className="flex flex-wrap gap-1.5 mb-1.5">
                  {['Half-day (AN)', 'Half-day (FN)', '02:00 PM', '03:30 PM'].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        setFormState((prev) => ({ ...prev, return_time_or_session: preset }))
                      }
                      className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold border transition cursor-pointer ${
                        formState.return_time_or_session === preset
                          ? 'bg-[#085447] text-white border-[#085447]'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  required
                  placeholder="e.g., Half-day (AN) or 02:30 PM"
                  value={formState.return_time_or_session}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, return_time_or_session: e.target.value }))
                  }
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-semibold text-slate-800 outline-none focus:border-[#085447]"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Reason</label>
                <textarea
                  required
                  rows={3}
                  placeholder="Medical appointment, official college duty, family emergency..."
                  value={formState.reason}
                  onChange={(e) => setFormState((prev) => ({ ...prev, reason: e.target.value }))}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-medium text-slate-800 outline-none focus:border-[#085447]"
                />
              </div>

              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formState.allow_department_fallback}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        allow_department_fallback: e.target.checked,
                      }))
                    }
                    className="rounded border-slate-300 text-[#085447]"
                  />
                  <span className="text-[11px] font-semibold text-slate-700">
                    Enable same-department faculty fallback approval immediately
                  </span>
                </label>

                {role === 'CLASS_TEACHER' && (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formState.auto_approve}
                      onChange={(e) =>
                        setFormState((prev) => ({ ...prev, auto_approve: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-[#085447]"
                    />
                    <span className="text-[11px] font-semibold text-emerald-800">
                      Mark as Approved immediately by Class Teacher
                    </span>
                  </label>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 font-bold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] text-white font-bold shadow-xs disabled:opacity-50 cursor-pointer inline-flex items-center gap-1.5"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Submit Request</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}