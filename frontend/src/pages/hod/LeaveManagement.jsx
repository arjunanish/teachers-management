import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  XCircle,
  Loader2,
  RefreshCw,
  Calendar,
  UserCheck,
  Repeat,
  Save,
  AlertCircle,
  Clock,
  Sliders,
  Pencil,
  X,
  Eye,
} from 'lucide-react';
import { subjectTeacherService } from '../../api/subjectTeacher';
import { principalService } from '../../api/principalService';
import { useHodStream, useResolvedReadOnly } from '../../context/HodStreamContext';

const PG_DEPT_CODES = new Set(['MCA', 'MBA', 'MSW', 'MCOM', 'MA']);

function normalizeLevel(val) {
  const s = String(val || '').trim().toUpperCase();
  if (s === 'PG' || s === 'POSTGRADUATE' || s === 'MASTER') return 'PG';
  if (s === 'UG' || s === 'UNDERGRADUATE' || s === 'FYUGP') return 'UG';
  return null;
}

function inferDeptLevel(dept) {
  const explicit = normalizeLevel(
    dept?.academic_level || dept?.level || dept?.track || dept?.programme_level
  );
  if (explicit) return explicit;
  const code = String(dept?.code || dept?.department_code || '').trim().toUpperCase();
  if (PG_DEPT_CODES.has(code) || [...PG_DEPT_CODES].some((p) => code.startsWith(p))) {
    return 'PG';
  }
  return 'UG';
}

export default function LeaveManagement({
  isPrincipalView = false,
  isPrincipalReadOnly = false,
  isPrincipalLeaveConsole = false,
  readOnly = false,
  canEdit = true,
  filterContext = null,
  onNavigateSection = null,
  onBackToHub = null,
}) {
  const { isPrincipalScope } = useHodStream();
  const isEmbeddedView = Boolean(isPrincipalView || isPrincipalScope);
  const isReadOnlyMode =
    useResolvedReadOnly({ readOnly, isPrincipalReadOnly, isPrincipalView, canEdit }) ||
    Boolean(isPrincipalLeaveConsole);

  // UG/PG switcher is strictly limited to Principal views/consoles — never shown in HOD
  const showLevelSwitcher = Boolean(isPrincipalLeaveConsole || isEmbeddedView);

  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const highlightedLeaveId = Number(searchParams.get('leaveId')) || null;

  const currentMonthStr = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }, []);

  const [academicLevel, setAcademicLevel] = useState(
    normalizeLevel(filterContext?.academic_level) || 'UG'
  );
  const [requests, setRequests] = useState([]);
  const [summaryData, setSummaryData] = useState(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedMonth, setSelectedMonth] = useState('ALL');
  const [selectedFacultyId, setSelectedFacultyId] = useState('');
  const [principalDepts, setPrincipalDepts] = useState([]);
  const [selectedDeptId, setSelectedDeptId] = useState('');
  const [loading, setLoading] = useState(true);
  const [actionId, setActionId] = useState(null);
  const [savingSubsId, setSavingSubsId] = useState(null);
  const [draftSubs, setDraftSubs] = useState({});
  const [editingLeaveSubs, setEditingLeaveSubs] = useState(() => new Set());
  const [savedLeaveSubs, setSavedLeaveSubs] = useState(() => new Set());
  const [otherDeptsList, setOtherDeptsList] = useState([]);
  const [crossModeSubs, setCrossModeSubs] = useState({});
  const [crossDeptBySub, setCrossDeptBySub] = useState({});
  const [crossFreeBySub, setCrossFreeBySub] = useState({});
  const [loadingCrossSub, setLoadingCrossSub] = useState({});
  const [feedback, setFeedback] = useState({ type: '', message: '' });

  // Leave quota modal state (HOD only)
  const [quotaModalOpen, setQuotaModalOpen] = useState(false);
  const [quotaRows, setQuotaRows] = useState([]);
  const [savingQuotas, setSavingQuotas] = useState(false);

  useEffect(() => {
    const ctxLvl = normalizeLevel(filterContext?.academic_level);
    if (showLevelSwitcher && ctxLvl) {
      setAcademicLevel(ctxLvl);
    }
  }, [filterContext?.academic_level, showLevelSwitcher]);

  useEffect(() => {
    if (!isPrincipalLeaveConsole) return;
    principalService
      .getFacultyFilterOptions()
      .then((res) => {
        setPrincipalDepts(Array.isArray(res?.departments) ? res.departments : []);
      })
      .catch(() => {});
  }, [isPrincipalLeaveConsole]);

  const scopedPrincipalDepts = useMemo(() => {
    if (!isPrincipalLeaveConsole) return [];
    return principalDepts.filter((d) => inferDeptLevel(d) === academicLevel);
  }, [isPrincipalLeaveConsole, principalDepts, academicLevel]);

  const deptLevelMap = useMemo(() => {
    const map = new Map();
    principalDepts.forEach((d) => {
      if (d?.id !== undefined && d?.id !== null) {
        map.set(String(d.id), inferDeptLevel(d));
      }
    });
    return map;
  }, [principalDepts]);

  const loadLeaveData = useCallback(async () => {
    setLoading(true);
    setFeedback({ type: '', message: '' });
    try {
      const ctxParams =
        filterContext && typeof filterContext === 'object' ? { ...filterContext } : {};
      if (isPrincipalLeaveConsole && selectedDeptId) {
        ctxParams.department_id = selectedDeptId;
      }
      if (showLevelSwitcher) {
        ctxParams.academic_level = academicLevel;
      }

      const reqParams = { ...ctxParams };
      if (statusFilter) reqParams.status = statusFilter;
      if (selectedMonth && selectedMonth !== 'ALL') reqParams.month = selectedMonth;
      if (selectedFacultyId) reqParams.faculty_id = selectedFacultyId;

      const summaryMonth =
        selectedMonth && selectedMonth !== 'ALL' ? selectedMonth : currentMonthStr;

      const [list, summaryRes] = await Promise.all([
        subjectTeacherService.getHodLeaveRequests(reqParams),
        subjectTeacherService
          .getHodLeaveSummary({ month: summaryMonth, ...ctxParams })
          .catch(() => null),
      ]);

      const rawList = Array.isArray(list) ? list : [];
      const safeList = showLevelSwitcher
        ? rawList.filter((lr) => {
            const lrLvl =
              normalizeLevel(lr?.academic_level || lr?.level || lr?.programme_level) ||
              (lr?.department_id ? deptLevelMap.get(String(lr.department_id)) : null);
            return !lrLvl || lrLvl === academicLevel;
          })
        : rawList;

      setRequests(safeList);
      setSummaryData(summaryRes);

      const initialDrafts = {};
      safeList.forEach((lr) => {
        initialDrafts[lr.id] = {};
        (lr.substitutes || []).forEach((sub) => {
          initialDrafts[lr.id][sub.id] = sub.substitute_teacher_id ?? '';
        });
      });
      setDraftSubs(initialDrafts);
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err?.userMessage ||
          err?.response?.data?.detail ||
          'Failed to load department leave requests.',
      });
    } finally {
      setLoading(false);
    }
  }, [
    statusFilter,
    selectedMonth,
    selectedFacultyId,
    selectedDeptId,
    isPrincipalLeaveConsole,
    showLevelSwitcher,
    academicLevel,
    deptLevelMap,
    currentMonthStr,
    filterContext,
  ]);

  useEffect(() => {
    loadLeaveData();
  }, [loadLeaveData]);

  const facultySummaries = useMemo(() => {
    if (
      Array.isArray(summaryData?.faculty_summaries) &&
      summaryData.faculty_summaries.length > 0
    ) {
      return summaryData.faculty_summaries;
    }
    const map = new Map();
    requests.forEach((lr) => {
      const reqId = lr.requester_id;
      if (!map.has(reqId)) {
        map.set(reqId, {
          requester_id: reqId,
          full_name: lr.requester_name || `Faculty #${reqId}`,
          total_requests: 0,
          leave_taken: 0,
          monthly_leave_count: 0,
          monthly_leave_days: 0,
          total_quota: null,
          remaining_leave: null,
          working_hours: null,
          by_type: {},
        });
      }
      const entry = map.get(reqId);
      entry.total_requests += 1;
      const isRejected =
        lr.hod_status === 'REJECTED' || lr.principal_status === 'REJECTED';
      if (!isRejected) {
        entry.leave_taken += Number(lr.days || 0);
      }
    });
    return Array.from(map.values());
  }, [summaryData, requests]);

  const selectedFacultySummary = useMemo(
    () =>
      facultySummaries.find(
        (f) => String(f.requester_id) === String(selectedFacultyId)
      ) || null,
    [facultySummaries, selectedFacultyId]
  );

  const deptTotals = summaryData?.department_totals || {};

  const principalSubstitutionsCovered = useMemo(() => {
    let total = 0;
    requests.forEach((lr) => {
      if (lr.hod_status === 'REJECTED') return;
      (lr.substitutes || []).forEach((sub) => {
        if (sub.substitute_teacher_id || sub.teacher_name) total += 1;
      });
    });
    return total;
  }, [requests]);

  const handleOpenQuotaModal = async () => {
    try {
      const rows = await subjectTeacherService.getLeaveQuotas();
      setQuotaRows(
        (Array.isArray(rows) ? rows : []).map((r) => ({
          leave_type: r.leave_type,
          label: r.label,
          monthly_quota: r.monthly_quota ?? '',
          annual_quota: r.annual_quota ?? '',
        }))
      );
      setQuotaModalOpen(true);
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err?.response?.data?.detail || 'Failed to load leave quota settings.',
      });
    }
  };

  const handleSaveQuotas = async (e) => {
    e.preventDefault();
    try {
      setSavingQuotas(true);
      await subjectTeacherService.saveLeaveQuotas(quotaRows);
      setQuotaModalOpen(false);
      setFeedback({
        type: 'success',
        message: 'Department leave quota policies updated.',
      });
      await loadLeaveData();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err?.response?.data?.detail || 'Failed to save leave quotas.',
      });
    } finally {
      setSavingQuotas(false);
    }
  };

  const handleSubChange = (leaveId, subId, value) => {
    setDraftSubs((prev) => ({
      ...prev,
      [leaveId]: {
        ...(prev[leaveId] || {}),
        [subId]: value === '' ? null : Number(value),
      },
    }));
  };

  const handleToggleOtherDeptSub = async (lr, sub) => {
    const next = !crossModeSubs[sub.id];
    setCrossModeSubs((prev) => ({ ...prev, [sub.id]: next }));
    if (next && otherDeptsList.length === 0) {
      try {
        const res = await subjectTeacherService.getCrossDepartmentFreeTeachers({
          date: sub.date,
          period: sub.period,
          leave_request_id: lr.id,
        });
        if (Array.isArray(res?.departments)) setOtherDeptsList(res.departments);
      } catch {
        // Ignore if lookup fails; dropdown shows empty state
      }
    }
  };

  const handlePickOtherDeptForSub = async (lr, sub, deptId) => {
    setCrossDeptBySub((prev) => ({ ...prev, [sub.id]: deptId }));
    handleSubChange(lr.id, sub.id, '');
    if (!deptId) {
      setCrossFreeBySub((prev) => ({ ...prev, [sub.id]: [] }));
      return;
    }
    try {
      setLoadingCrossSub((prev) => ({ ...prev, [sub.id]: true }));
      const res = await subjectTeacherService.getCrossDepartmentFreeTeachers({
        date: sub.date,
        period: sub.period,
        department_id: deptId,
        leave_request_id: lr.id,
      });
      if (Array.isArray(res?.departments)) setOtherDeptsList(res.departments);
      setCrossFreeBySub((prev) => ({
        ...prev,
        [sub.id]: Array.isArray(res?.free_teachers) ? res.free_teachers : [],
      }));
    } catch {
      setCrossFreeBySub((prev) => ({ ...prev, [sub.id]: [] }));
    } finally {
      setLoadingCrossSub((prev) => ({ ...prev, [sub.id]: false }));
    }
  };

  const persistSubstitutions = async (lr) => {
    const leaveDraft = draftSubs[lr.id] || {};
    const payload = (lr.substitutes || []).map((sub) => ({
      id: sub.id,
      date: sub.date,
      period: sub.period,
      substitute_teacher_id: Object.prototype.hasOwnProperty.call(
        leaveDraft,
        sub.id
      )
        ? leaveDraft[sub.id]
        : sub.substitute_teacher_id,
    }));
    return subjectTeacherService.updateLeaveSubstitutions(lr.id, payload);
  };

  const handleSaveSubstitutionsOnly = async (lr) => {
    setSavingSubsId(lr.id);
    setFeedback({ type: '', message: '' });
    try {
      const updated = await persistSubstitutions(lr);
      setRequests((prev) =>
        prev.map((item) => (item.id === lr.id ? updated : item))
      );
      setSavedLeaveSubs((prev) => {
        const next = new Set(prev);
        next.add(lr.id);
        return next;
      });
      setEditingLeaveSubs((prev) => {
        const next = new Set(prev);
        next.delete(lr.id);
        return next;
      });
      setFeedback({
        type: 'success',
        message: `Substitute assignments saved for ${lr.requester_name}. Click Edit to modify.`,
      });
      await loadLeaveData();
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err?.userMessage ||
          err?.response?.data?.detail ||
          'Failed to update substitutions.',
      });
    } finally {
      setSavingSubsId(null);
    }
  };

  const handleHodDecision = async (lr, decision) => {
    setActionId(lr.id);
    setFeedback({ type: '', message: '' });
    try {
      if (decision === 'APPROVED' && (lr.substitutes || []).length > 0) {
        await persistSubstitutions(lr);
      }
      await subjectTeacherService.hodReviewLeave(lr.id, decision);
      window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
      setFeedback({
        type: 'success',
        message:
          decision === 'APPROVED'
            ? `Leave approved for ${lr.requester_name}; teacher notified & substitutes synced to timetable.`
            : `Leave request for ${lr.requester_name} rejected.`,
      });
      await loadLeaveData();
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err?.userMessage ||
          err?.response?.data?.detail ||
          'Failed to process leave decision.',
      });
    } finally {
      setActionId(null);
    }
  };

  const handlePrincipalDecision = async (lr, decision) => {
    setActionId(lr.id);
    setFeedback({ type: '', message: '' });
    try {
      await subjectTeacherService.principalReviewLeave(lr.id, decision);
      setFeedback({
        type: 'success',
        message: `Final leave approval recorded for ${lr.requester_name}.`,
      });
      await loadLeaveData();
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err?.userMessage ||
          err?.response?.data?.detail ||
          'Failed to process Principal leave decision.',
      });
    } finally {
      setActionId(null);
    }
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-5 pb-12 animate-fadeIn">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-2xs">
        <div>
          {!isEmbeddedView && !isPrincipalLeaveConsole && (
            <button
              type="button"
              onClick={() => navigate('/hod/faculty')}
              className="flex items-center gap-1.5 text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-1 hover:underline cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Faculty Hub
            </button>
          )}
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
              <UserCheck className="w-5 h-5 text-teal-700" />
              {isPrincipalLeaveConsole
                ? 'Leave Management & Substitutions'
                : 'Department Leave & Substitution Management'}
            </h2>
            {showLevelSwitcher && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-teal-50 text-[#085447] border border-teal-200 text-[10px] font-extrabold uppercase tracking-wider">
                <Eye className="w-3 h-3" />
                Principal View-Only
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {isPrincipalLeaveConsole
              ? academicLevel === 'PG'
                ? 'Postgraduate (PG) Faculty Leaves, Duty Permissions & Period Substitutions (6 Periods/Day)'
                : 'Undergraduate (UG · FYUGP) Faculty Leaves, Duty Permissions & Period Substitutions (5 Periods/Day)'
              : 'Review leave quotas, monthly leave analytics, assign/override free substitute faculty, and approve requests.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* UG / PG Switcher — Principal only */}
          {showLevelSwitcher && (
            <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200">
              {[
                { id: 'UG', label: 'UG (FYUGP)' },
                { id: 'PG', label: 'PG (Postgraduate)' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setAcademicLevel(tab.id);
                    setSelectedDeptId('');
                    setSelectedFacultyId('');
                  }}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    academicLevel === tab.id
                      ? 'bg-[#085447] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() =>
              isPrincipalLeaveConsole
                ? navigate('/principal/substitutions')
                : isEmbeddedView && typeof onNavigateSection === 'function'
                ? onNavigateSection('SUBSTITUTIONS')
                : navigate('/hod/faculty/substitutions')
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-bold text-slate-700 cursor-pointer"
          >
            <Repeat className="w-3.5 h-3.5 text-teal-700" />
            <span>Substitutions View</span>
          </button>

          {!isReadOnlyMode && (
            <button
              type="button"
              onClick={handleOpenQuotaModal}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-xl text-xs font-bold text-[#085447] cursor-pointer"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Quota Policy</span>
            </button>
          )}

          <button
            type="button"
            onClick={loadLeaveData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-bold text-slate-700 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {feedback.message && (
        <div
          className={`p-4 rounded-2xl text-xs font-bold flex items-center gap-2.5 border ${
            feedback.type === 'error'
              ? 'bg-rose-50 text-rose-800 border-rose-200'
              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
          }`}
        >
          {feedback.type === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Summary Stats Strip */}
      {isPrincipalLeaveConsole ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <p className="text-xs font-bold text-slate-600">
              {academicLevel} Faculty on Leave Today
            </p>
            <p className="text-2xl font-black text-slate-900 mt-1">
              {deptTotals.active_leaves_today ?? requests.length}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Active {academicLevel} Leave Tracking
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <p className="text-xs font-bold text-slate-600">Substitutions Assigned</p>
            <p className="text-2xl font-black text-[#085447] mt-1">
              {deptTotals.substitutions_covered ?? principalSubstitutionsCovered} Periods Covered
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Synced to {academicLevel} timetable
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <p className="text-xs font-bold text-slate-600">Pending Leave Requests</p>
            <p className="text-2xl font-black text-amber-700 mt-1">
              {deptTotals.pending_count ??
                requests.filter((r) => r.principal_status === 'PENDING').length}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">Requires Principal action</p>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Total Leave Quota
            </p>
            <p className="text-2xl font-black text-slate-900 mt-1">
              {selectedFacultySummary
                ? selectedFacultySummary.total_quota ?? 'Not Set'
                : deptTotals.total_quota ?? 'Not Set'}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {selectedFacultySummary
                ? selectedFacultySummary.full_name
                : 'Department total quota'}
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Leave Taken
            </p>
            <p className="text-2xl font-black text-slate-900 mt-1">
              {selectedFacultySummary
                ? selectedFacultySummary.leave_taken ?? 0
                : deptTotals.total_leave_taken ?? 0}{' '}
              <span className="text-xs font-bold text-slate-500">days</span>
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Approved &amp; active pending
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Remaining Leave
            </p>
            <p className="text-2xl font-black text-[#085447] mt-1">
              {selectedFacultySummary
                ? selectedFacultySummary.remaining_leave ?? '—'
                : deptTotals.remaining_leave ?? '—'}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Annual balance remaining
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Monthly Leaves
            </p>
            <p className="text-2xl font-black text-slate-900 mt-1">
              {selectedFacultySummary
                ? selectedFacultySummary.monthly_leave_days ?? 0
                : deptTotals.monthly_leave_days ?? 0}{' '}
              <span className="text-xs font-bold text-slate-500">days</span>
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Month: {summaryData?.month || currentMonthStr}
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Pending Approvals
            </p>
            <p className="text-2xl font-black text-amber-700 mt-1">
              {deptTotals.pending_count ??
                requests.filter((r) => r.hod_status === 'PENDING').length}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">Awaiting HOD decision</p>
          </div>
        </div>
      )}

      {/* Compact Filter Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
          {[
            { label: 'ALL', value: '' },
            { label: 'PENDING', value: 'PENDING' },
            { label: 'APPROVED', value: 'APPROVED' },
            { label: 'REJECTED', value: 'REJECTED' },
          ].map((tab) => (
            <button
              key={tab.label}
              type="button"
              onClick={() => setStatusFilter(tab.value)}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                statusFilter === tab.value
                  ? 'bg-white text-teal-800 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isPrincipalLeaveConsole && (
            <select
              value={selectedDeptId}
              onChange={(e) => {
                setSelectedDeptId(e.target.value);
                setSelectedFacultyId('');
              }}
              aria-label="Filter Leave Requests by Department"
              className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800 focus:outline-none focus:border-teal-600"
            >
              <option value="">All {academicLevel} Departments</option>
              {scopedPrincipalDepts.map((d) => (
                <option key={d.id} value={String(d.id)}>
                  {d.name} ({d.code})
                </option>
              ))}
            </select>
          )}

          <div className="flex items-center gap-1.5">
            <select
              value={selectedMonth === 'ALL' ? 'ALL' : 'CUSTOM'}
              onChange={(e) =>
                setSelectedMonth(e.target.value === 'ALL' ? 'ALL' : currentMonthStr)
              }
              className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800"
            >
              <option value="ALL">All Months</option>
              <option value="CUSTOM">Filter Month</option>
            </select>
            {selectedMonth !== 'ALL' && (
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value || currentMonthStr)}
                className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800"
              />
            )}
          </div>

          <select
            value={selectedFacultyId}
            onChange={(e) => setSelectedFacultyId(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800 focus:outline-none focus:border-teal-600"
          >
            <option value="">All Faculty ({facultySummaries.length})</option>
            {facultySummaries.map((f) => (
              <option key={f.requester_id} value={f.requester_id}>
                {f.full_name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Leave Requests List */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
          <Loader2 className="w-6 h-6 animate-spin text-teal-700" />
          <span>Loading leave requests...</span>
        </div>
      ) : requests.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2">
          <p className="text-sm font-bold text-slate-800">
            No {showLevelSwitcher ? `${academicLevel} ` : ''}leave requests matched the current filters
          </p>
          <p className="text-xs text-slate-500">
            Submitted faculty leave requests and substitution arrangements will appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {requests.map((lr) => {
            const isPendingHod = lr.hod_status === 'PENDING';
            const isBusy = actionId === lr.id || savingSubsId === lr.id;
            const isHighlighted = highlightedLeaveId === lr.id;

            return (
              <div
                key={lr.id}
                className={`bg-white rounded-2xl border p-5 shadow-2xs space-y-4 ${
                  isHighlighted
                    ? 'border-teal-600 ring-2 ring-teal-500/20'
                    : 'border-slate-200'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold text-slate-900">
                        {lr.requester_name}
                      </h3>
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-teal-50 text-teal-800 border border-teal-200">
                        {lr.leave_type_label || lr.leave_type}
                      </span>
                      {showLevelSwitcher && (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-slate-100 text-slate-700">
                          {academicLevel}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600">
                        <Calendar className="w-3.5 h-3.5 text-slate-400" />
                        {lr.from_date} to {lr.to_date} ({lr.days}{' '}
                        {lr.days === 1 ? 'day' : 'days'})
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-1.5">
                      <strong className="text-slate-800">Reason:</strong> {lr.reason}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 text-xs font-bold">
                    <span
                      className={`px-2.5 py-1 rounded-lg ${
                        lr.hod_status === 'APPROVED'
                          ? 'bg-emerald-50 text-emerald-700'
                          : lr.hod_status === 'REJECTED'
                          ? 'bg-rose-50 text-rose-700'
                          : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      HOD: {lr.hod_status}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700">
                      Principal: {lr.principal_status}
                    </span>
                  </div>
                </div>

                {Array.isArray(lr.substitutes) &&
                  lr.substitutes.length > 0 &&
                  (() => {
                    const hasSavedSubs =
                      savedLeaveSubs.has(lr.id) ||
                      lr.substitutes.some((s) => Boolean(s.substitute_teacher_id));
                    const isEditingSubs = editingLeaveSubs.has(lr.id);
                    const isSubsLocked = hasSavedSubs && !isEditingSubs;

                    return (
                      <div className="pt-3 border-t border-slate-100 space-y-2.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                            <Repeat className="w-3.5 h-3.5 text-teal-700" />
                            Assigned Timetable &amp; Substitute Teachers
                          </span>
                          {!isReadOnlyMode && lr.hod_status !== 'REJECTED' && (
                            <div className="inline-flex items-center gap-1.5">
                              {isSubsLocked ? (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    setEditingLeaveSubs((prev) => {
                                      const next = new Set(prev);
                                      next.add(lr.id);
                                      return next;
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-bold border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                                >
                                  <Pencil className="w-3 h-3" />
                                  <span>Edit</span>
                                </button>
                              ) : (
                                hasSavedSubs && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      const resetMap = {};
                                      lr.substitutes.forEach((s) => {
                                        resetMap[s.id] = s.substitute_teacher_id ?? '';
                                      });
                                      setDraftSubs((prev) => ({
                                        ...prev,
                                        [lr.id]: resetMap,
                                      }));
                                      setEditingLeaveSubs((prev) => {
                                        const next = new Set(prev);
                                        next.delete(lr.id);
                                        return next;
                                      });
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 cursor-pointer"
                                  >
                                    <X className="w-3 h-3" />
                                    <span>Cancel</span>
                                  </button>
                                )
                              )}
                              <button
                                type="button"
                                disabled={isBusy || isSubsLocked}
                                onClick={() => handleSaveSubstitutionsOnly(lr)}
                                className={`inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-bold border transition ${
                                  isSubsLocked
                                    ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                                    : 'border-teal-200 bg-teal-50 text-teal-800 hover:bg-teal-100 cursor-pointer disabled:opacity-50'
                                }`}
                              >
                                {savingSubsId === lr.id ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Save className="w-3 h-3" />
                                )}
                                <span>{isSubsLocked ? 'Saved' : 'Save Substitutes'}</span>
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead>
                              <tr className="bg-slate-50 text-slate-500 uppercase text-[10px]">
                                <th className="py-2 px-3">Date / Day</th>
                                <th className="py-2 px-3">Period</th>
                                <th className="py-2 px-3">Assigned Timetable</th>
                                <th className="py-2 px-3">Substitute Teacher (Free Only)</th>
                                <th className="py-2 px-3">Sync Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {lr.substitutes.map((sub) => {
                                const selectedVal = Object.prototype.hasOwnProperty.call(
                                  draftSubs[lr.id] || {},
                                  sub.id
                                )
                                  ? draftSubs[lr.id][sub.id] ?? ''
                                  : sub.substitute_teacher_id ?? '';

                                const isCrossActive = Boolean(crossModeSubs[sub.id]);
                                const optionsMap = new Map();
                                if (sub.substitute_teacher_id && sub.teacher_name) {
                                  optionsMap.set(sub.substitute_teacher_id, {
                                    id: sub.substitute_teacher_id,
                                    full_name:
                                      sub.substitute_department_name &&
                                      sub.is_cross_department
                                        ? `${sub.teacher_name} (${sub.substitute_department_name})`
                                        : sub.teacher_name,
                                    context_subjects_label: '',
                                  });
                                }
                                const poolList = isCrossActive
                                  ? crossFreeBySub[sub.id] || []
                                  : sub.free_teachers || [];
                                poolList.forEach((ft) => {
                                  optionsMap.set(ft.id, ft);
                                });
                                const teacherOptions = Array.from(optionsMap.values());
                                const chosenTeacher = teacherOptions.find(
                                  (t) => String(t.id) === String(selectedVal)
                                );

                                return (
                                  <tr key={sub.id} className="align-top">
                                    <td className="py-2.5 px-3 font-semibold text-slate-800 whitespace-nowrap">
                                      {sub.date}
                                      {sub.day_name ? ` (${sub.day_name})` : ''}
                                    </td>
                                    <td className="py-2.5 px-3 font-mono font-bold text-slate-700 whitespace-nowrap">
                                      P{sub.period}
                                    </td>
                                    <td className="py-2.5 px-3 text-slate-700">
                                      <p className="font-semibold text-slate-800">
                                        {sub.subject_name || 'Class'}
                                        {sub.subject_code ? ` (${sub.subject_code})` : ''}
                                      </p>
                                      <p className="text-[10.5px] text-slate-400">
                                        {[sub.year_semester_label, sub.class_name]
                                          .filter(Boolean)
                                          .join(' · ') || '—'}
                                      </p>
                                    </td>
                                    <td className="py-2.5 px-3">
                                      {lr.hod_status !== 'REJECTED' ? (
                                        isReadOnlyMode ? (
                                          <span className="font-semibold text-slate-900">
                                            {sub.teacher_name || 'Unassigned'}
                                            {sub.substitute_department_name &&
                                            sub.is_cross_department
                                              ? ` (${sub.substitute_department_name})`
                                              : ''}
                                          </span>
                                        ) : (
                                          <div className="space-y-1 max-w-[280px]">
                                            {!isSubsLocked && (
                                              <div className="flex items-center justify-between gap-1.5">
                                                <span className="text-[10px] font-bold text-slate-400 uppercase">
                                                  {isCrossActive
                                                    ? 'Other Department'
                                                    : 'Own Department'}
                                                </span>
                                                <button
                                                  type="button"
                                                  disabled={isBusy}
                                                  onClick={() =>
                                                    handleToggleOtherDeptSub(lr, sub)
                                                  }
                                                  className={`text-[10px] font-bold px-2 py-0.5 rounded-md border cursor-pointer ${
                                                    isCrossActive
                                                      ? 'bg-teal-50 text-[#085447] border-teal-200'
                                                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:text-[#085447]'
                                                  }`}
                                                >
                                                  {isCrossActive
                                                    ? 'Own Dept'
                                                    : 'Choose Another Department'}
                                                </button>
                                              </div>
                                            )}

                                            {!isSubsLocked && isCrossActive && (
                                              <select
                                                value={crossDeptBySub[sub.id] || ''}
                                                disabled={isBusy}
                                                onChange={(e) =>
                                                  handlePickOtherDeptForSub(
                                                    lr,
                                                    sub,
                                                    e.target.value
                                                  )
                                                }
                                                className="w-full px-2.5 py-1.5 rounded-lg border border-teal-200 bg-teal-50/40 text-xs font-semibold text-slate-800 focus:outline-none focus:border-teal-600"
                                              >
                                                <option value="">— Select Department —</option>
                                                {otherDeptsList.map((d) => (
                                                  <option key={d.id} value={String(d.id)}>
                                                    {d.name} ({d.code})
                                                  </option>
                                                ))}
                                              </select>
                                            )}

                                            <select
                                              value={selectedVal}
                                              disabled={
                                                isSubsLocked ||
                                                isBusy ||
                                                (isCrossActive &&
                                                  (!crossDeptBySub[sub.id] ||
                                                    Boolean(loadingCrossSub[sub.id])))
                                              }
                                              onChange={(e) =>
                                                handleSubChange(lr.id, sub.id, e.target.value)
                                              }
                                              className={`w-full px-2.5 py-1.5 rounded-lg border text-xs font-semibold focus:outline-none ${
                                                isSubsLocked
                                                  ? 'border-slate-200 bg-slate-100 text-slate-500 cursor-not-allowed'
                                                  : 'border-slate-300 bg-white text-slate-800 focus:border-teal-600'
                                              }`}
                                            >
                                              <option value="">
                                                {loadingCrossSub[sub.id]
                                                  ? 'Loading free faculty...'
                                                  : '— Select Free Teacher —'}
                                              </option>
                                              {teacherOptions.map((t) => (
                                                <option key={t.id} value={t.id}>
                                                  {t.full_name}
                                                  {t.context_subjects_label
                                                    ? ` — ${t.context_subjects_label}`
                                                    : ''}
                                                </option>
                                              ))}
                                            </select>
                                            {chosenTeacher?.context_subjects_label && (
                                              <p className="text-[10px] font-medium text-teal-800">
                                                {sub.semester_number
                                                  ? `Sem ${sub.semester_number}`
                                                  : 'Context'}{' '}
                                                subjects: {chosenTeacher.context_subjects_label}
                                              </p>
                                            )}
                                          </div>
                                        )
                                      ) : (
                                        <span className="font-semibold text-slate-900">
                                          {sub.teacher_name || 'Unassigned'}
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3 whitespace-nowrap">
                                      {sub.is_cross_department &&
                                      sub.substitution_status === 'DRAFT' ? (
                                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                                          Draft · Pending{' '}
                                          {sub.target_department_name || 'Target'} HOD
                                        </span>
                                      ) : sub.is_cross_department &&
                                        sub.substitution_status === 'REJECTED' ? (
                                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                          Declined by Target HOD
                                        </span>
                                      ) : sub.timetable_synced ? (
                                        <span className="text-emerald-700 font-bold">
                                          Synced
                                        </span>
                                      ) : (
                                        <span className="text-slate-400">Pending</span>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })()}

                {isPrincipalLeaveConsole &&
                  lr.hod_status === 'APPROVED' &&
                  lr.principal_status === 'PENDING' && (
                    <div className="pt-3 border-t border-slate-100 flex justify-end gap-2.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handlePrincipalDecision(lr, 'REJECTED')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold border border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Principal Reject</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handlePrincipalDecision(lr, 'APPROVED')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#085447] hover:bg-[#064237] text-white cursor-pointer disabled:opacity-50"
                      >
                        {actionId === lr.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        <span>Principal Approve</span>
                      </button>
                    </div>
                  )}

                {!isReadOnlyMode && isPendingHod && (
                  <div className="pt-3 border-t border-slate-100 flex justify-end gap-2.5">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleHodDecision(lr, 'REJECTED')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold border border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer disabled:opacity-50"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleHodDecision(lr, 'APPROVED')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#085447] hover:bg-[#064237] text-white cursor-pointer disabled:opacity-50"
                    >
                      {actionId === lr.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      )}
                      <span>Approve Leave</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Leave Quota Policy Modal */}
      {quotaModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-black text-slate-900">Configure Leave Quotas</h3>
                <p className="text-[11px] text-slate-500">
                  Set real monthly &amp; annual limits per leave type for your department.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQuotaModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveQuotas} className="space-y-3 text-xs">
              {quotaRows.map((row, idx) => (
                <div
                  key={row.leave_type}
                  className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2"
                >
                  <p className="font-bold text-slate-900">{row.label}</p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 uppercase mb-0.5">
                        Monthly Quota
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={row.monthly_quota}
                        onChange={(e) =>
                          setQuotaRows((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, monthly_quota: e.target.value } : r
                            )
                          )
                        }
                        placeholder="No limit"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 uppercase mb-0.5">
                        Annual Quota
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={row.annual_quota}
                        onChange={(e) =>
                          setQuotaRows((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, annual_quota: e.target.value } : r
                            )
                          )
                        }
                        placeholder="No limit"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold"
                      />
                    </div>
                  </div>
                </div>
              ))}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setQuotaModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingQuotas}
                  className="px-4 py-2 rounded-xl bg-[#085447] text-white font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {savingQuotas && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Save Quotas</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}