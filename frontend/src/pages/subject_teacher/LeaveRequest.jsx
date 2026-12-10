import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Calendar,
  Clock,
  FileText,
  Users,
  Send,
  ChevronLeft,
  ChevronRight,
  Loader2,
  CheckCircle2,
  AlertCircle,
  X,
  Check,
} from 'lucide-react';
import { subjectTeacherService } from '../../api/subjectTeacher';

const LEAVE_TYPES = [
  { value: 'CASUAL', label: 'Casual Leave' },
  { value: 'MEDICAL', label: 'Medical Leave' },
  { value: 'DUTY', label: 'Duty Leave' },
];

const HALF_DAY_SESSIONS = [
  { value: 'MORNING', label: 'Morning Half (09:00–12:45)', start: '09:00', end: '12:45' },
  { value: 'AFTERNOON', label: 'Afternoon Half (13:00–15:30)', start: '13:00', end: '15:30' },
  { value: 'CUSTOM', label: 'Custom Time Window', start: '09:00', end: '12:30' },
];

const formatDaysDisplay = (val) => {
  const num = Number(val);
  if (Number.isNaN(num)) return '0';
  return Number.isInteger(num) ? String(num) : String(Number(num.toFixed(1)));
};

const calcDaysBetween = (fromStr, toStr) => {
  if (!fromStr || !toStr) return 0;
  const start = new Date(fromStr);
  const end = new Date(toStr);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  const diffMs = end.setHours(0, 0, 0, 0) - start.setHours(0, 0, 0, 0);
  if (diffMs < 0) return 0;
  return Math.floor(diffMs / (1000 * 60 * 60 * 24)) + 1;
};

const filterOnlyAvailableTeachers = (list, periodObj) => {
  if (!Array.isArray(list)) return [];
  const pNum = String(periodObj?.period ?? '');
  const pDate = String(periodObj?.date ?? '');
  return list.filter((ft) => {
    if (!ft) return false;
    if (
      ft.is_busy === true ||
      ft.has_class === true ||
      ft.is_occupied === true ||
      ft.is_free === false
    ) {
      return false;
    }
    if (Array.isArray(ft.busy_periods)) {
      const busyMatch = ft.busy_periods.some((bp) => {
        if (typeof bp === 'object' && bp !== null) {
          const samePeriod = String(bp.period ?? '') === pNum;
          const sameDate = !bp.date || !pDate || String(bp.date) === pDate;
          return samePeriod && sameDate;
        }
        return String(bp) === pNum;
      });
      if (busyMatch) return false;
    }
    return true;
  });
};

export default function LeaveRequest() {
  const todayStr = useMemo(() => new Date().toISOString().split('T')[0], []);

  const [loadingInit, setLoadingInit] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [fromDate, setFromDate] = useState(todayStr);
  const [toDate, setToDate] = useState(todayStr);
  const [durationType, setDurationType] = useState('FULL_DAY');
  const [halfDaySession, setHalfDaySession] = useState('MORNING');
  const [customStartTime, setCustomStartTime] = useState('09:00');
  const [customEndTime, setCustomEndTime] = useState('12:30');
  const [leaveType, setLeaveType] = useState('CASUAL');
  const [reason, setReason] = useState('');

  const [leaveBalance, setLeaveBalance] = useState(null);
  const [historyList, setHistoryList] = useState([]);
  const [affectedPeriods, setAffectedPeriods] = useState([]);
  const [freeTeachersByPeriod, setFreeTeachersByPeriod] = useState({});
  const [otherDepartments, setOtherDepartments] = useState([]);
  const [crossDeptModeBySlot, setCrossDeptModeBySlot] = useState({});
  const [crossDeptIdBySlot, setCrossDeptIdBySlot] = useState({});
  const [crossFreeBySlot, setCrossFreeBySlot] = useState({});
  const [loadingCrossSlot, setLoadingCrossSlot] = useState({});
  const [selectedSubstitutes, setSelectedSubstitutes] = useState({});
  const [isSubModalOpen, setIsSubModalOpen] = useState(false);
  const [activeModalDate, setActiveModalDate] = useState('');
  const [loadingPeriods, setLoadingPeriods] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 4;

  const activeTimeWindow = useMemo(() => {
    if (durationType !== 'HALF_DAY') {
      return { start_time: '', end_time: '', label: 'Full Day' };
    }
    if (halfDaySession === 'CUSTOM') {
      return {
        start_time: customStartTime,
        end_time: customEndTime,
        label: customStartTime && customEndTime ? `${customStartTime}–${customEndTime}` : 'Custom Half Day',
      };
    }
    const preset = HALF_DAY_SESSIONS.find((s) => s.value === halfDaySession) || HALF_DAY_SESSIONS[0];
    return {
      start_time: preset.start,
      end_time: preset.end,
      label: `${preset.start}–${preset.end}`,
    };
  }, [durationType, halfDaySession, customStartTime, customEndTime]);

  const numberOfDays = useMemo(() => {
    if (durationType === 'HALF_DAY') {
      return fromDate ? 0.5 : 0;
    }
    return calcDaysBetween(fromDate, toDate);
  }, [durationType, fromDate, toDate]);

  const loadLeaveDashboard = useCallback(async () => {
    try {
      setLoadingInit(true);
      setErrorMsg('');

      const [balanceRes, historyRes] = await Promise.all([
        typeof subjectTeacherService.getLeaveBalance === 'function'
          ? subjectTeacherService.getLeaveBalance().catch(() => null)
          : Promise.resolve(null),
        typeof subjectTeacherService.getLeaveHistory === 'function'
          ? subjectTeacherService.getLeaveHistory().catch(() => [])
          : Promise.resolve([]),
      ]);

      setLeaveBalance(balanceRes);
      const rawHist = Array.isArray(historyRes)
        ? historyRes
        : Array.isArray(historyRes?.results)
        ? historyRes.results
        : [];
      setHistoryList(rawHist);
    } catch (err) {
      if (err?.response?.status === 404) {
        setLeaveBalance(null);
        setHistoryList([]);
      } else {
        setErrorMsg(
          err?.response?.data?.detail || err?.message || 'Unable to load leave details.'
        );
      }
    } finally {
      setLoadingInit(false);
    }
  }, []);

  useEffect(() => {
    loadLeaveDashboard();
  }, [loadLeaveDashboard]);

  const loadAffectedPeriodsAndFreeFaculty = useCallback(async (startStr, endStr, timingCfg = {}) => {
    if (!startStr || !endStr) {
      setAffectedPeriods([]);
      setFreeTeachersByPeriod({});
      return;
    }

    try {
      setLoadingPeriods(true);

      if (typeof subjectTeacherService.getLeavePeriodsForRange === 'function') {
        const res = await subjectTeacherService.getLeavePeriodsForRange({
          from_date: startStr,
          to_date: endStr,
          duration_type: timingCfg.durationType || 'FULL_DAY',
          half_day_session: timingCfg.halfDaySession || '',
          start_time: timingCfg.startTime || '',
          end_time: timingCfg.endTime || '',
        });
        const periods = Array.isArray(res?.periods) ? res.periods : [];
        setAffectedPeriods(periods);
        setOtherDepartments(Array.isArray(res?.other_departments) ? res.other_departments : []);

        const freeMap = {};
        const preselected = {};
        periods.forEach((p) => {
          const key = String(p.slot_key ?? p.id ?? `${p.date}-${p.period}`);
          const freeList = filterOnlyAvailableTeachers(
            Array.isArray(p.free_teachers) ? p.free_teachers : [],
            p
          );
          freeMap[key] = freeList;
          if (p.assigned_substitute_id) {
            preselected[key] = String(p.assigned_substitute_id);
          }
        });
        setFreeTeachersByPeriod(freeMap);
        setSelectedSubstitutes(preselected);
        setCrossDeptModeBySlot({});
        setCrossDeptIdBySlot({});
        setCrossFreeBySlot({});
      } else {
        setAffectedPeriods([]);
        setFreeTeachersByPeriod({});
      }
    } catch {
      setAffectedPeriods([]);
      setFreeTeachersByPeriod({});
    } finally {
      setLoadingPeriods(false);
    }
  }, []);

  useEffect(() => {
    const effectiveTo = durationType === 'HALF_DAY' ? fromDate : toDate;
    if (fromDate && effectiveTo && new Date(effectiveTo) >= new Date(fromDate)) {
      if (durationType === 'HALF_DAY' && activeTimeWindow.start_time && activeTimeWindow.end_time && activeTimeWindow.end_time <= activeTimeWindow.start_time) {
        setAffectedPeriods([]);
        setFreeTeachersByPeriod({});
        return;
      }
      loadAffectedPeriodsAndFreeFaculty(fromDate, effectiveTo, {
        durationType,
        halfDaySession,
        startTime: activeTimeWindow.start_time,
        endTime: activeTimeWindow.end_time,
      });
    } else {
      setAffectedPeriods([]);
      setFreeTeachersByPeriod({});
    }
  }, [fromDate, toDate, durationType, halfDaySession, activeTimeWindow, loadAffectedPeriodsAndFreeFaculty]);

  const distinctDates = useMemo(() => {
    const dates = affectedPeriods
      .map((p) => p.date)
      .filter(Boolean);
    return Array.from(new Set(dates));
  }, [affectedPeriods]);

  useEffect(() => {
    if (distinctDates.length > 0 && !distinctDates.includes(activeModalDate)) {
      setActiveModalDate(distinctDates[0]);
    }
  }, [distinctDates, activeModalDate]);

  const modalMatrix = useMemo(() => {
    const targetDate = activeModalDate || distinctDates[0] || fromDate;
    const dayPeriods = affectedPeriods.filter(
      (p) => !targetDate || !p.date || String(p.date) === String(targetDate)
    );

    const classMap = new Map();
    dayPeriods.forEach((p) => {
      const colKey = String(p.class_id ?? p.class_name ?? 'Class');
      const colLabel = p.class_name || p.year_semester_label || 'Class';
      if (!classMap.has(colKey)) {
        classMap.set(colKey, { key: colKey, label: colLabel });
      }
    });
    const columns = Array.from(classMap.values());

    const rowMap = new Map();
    dayPeriods.forEach((p) => {
      const periodKey = String(p.period ?? '');
      if (!rowMap.has(periodKey)) {
        rowMap.set(periodKey, {
          period: p.period,
          timeLabel: p.time_label || '',
          byCol: {},
        });
      }
      const row = rowMap.get(periodKey);
      if (!row.timeLabel && p.time_label) row.timeLabel = p.time_label;
      const colKey = String(p.class_id ?? p.class_name ?? 'Class');
      row.byCol[colKey] = p;
    });

    const rows = Array.from(rowMap.values()).sort(
      (a, b) => Number(a.period || 0) - Number(b.period || 0)
    );

    return { targetDate, columns, rows };
  }, [affectedPeriods, activeModalDate, distinctDates, fromDate]);

  const quotaSummary = useMemo(() => {
    const typeKey = leaveType.toLowerCase();
    const bucket =
      leaveBalance?.[typeKey] ||
      leaveBalance?.types?.[typeKey] ||
      leaveBalance?.summary?.[typeKey] ||
      null;

    const monthlyTotal =
      bucket?.monthly_quota ??
      leaveBalance?.monthly_quota ??
      leaveBalance?.monthly_limit ??
      null;
    const monthlyUsed =
      bucket?.monthly_used ??
      leaveBalance?.monthly_used ??
      0;
    const monthlyRemaining =
      monthlyTotal !== null && monthlyTotal !== undefined
        ? Number(Math.max(0, Number(monthlyTotal) - Number(monthlyUsed) - numberOfDays).toFixed(1))
        : bucket?.monthly_remaining ?? null;

    const totalQuota =
      bucket?.total_quota ??
      bucket?.allowed ??
      leaveBalance?.total_quota ??
      null;
    const totalUsed =
      bucket?.used ??
      bucket?.taken ??
      leaveBalance?.total_used ??
      0;
    const totalPending =
      totalQuota !== null && totalQuota !== undefined
        ? Number(Math.max(0, Number(totalQuota) - Number(totalUsed) - numberOfDays).toFixed(1))
        : bucket?.remaining ?? bucket?.pending ?? null;

    const overall = leaveBalance?.summary || {};
    const workload = leaveBalance?.workload || {};

    return {
      monthlyTotal,
      monthlyUsed,
      monthlyRemaining,
      totalQuota,
      totalUsed,
      totalPending,
      overallTaken: overall.leave_taken ?? totalUsed,
      overallApproved: overall.approved_days ?? 0,
      overallPending: overall.pending_days ?? 0,
      overallQuota: overall.total_quota ?? totalQuota,
      overallRemaining: overall.remaining_leave ?? null,
      baseWeeklyPeriods: workload.base_weekly_periods ?? 0,
      baseWeeklyHours: workload.base_weekly_hours ?? 0,
      weeklySubPeriods: workload.weekly_substituted_periods ?? 0,
      weeklySubHours: workload.weekly_substituted_hours ?? 0,
      totalWeeklyPeriods: workload.total_weekly_periods ?? 0,
      totalWeeklyHours: workload.total_weekly_hours ?? 0,
    };
  }, [leaveBalance, leaveType, numberOfDays]);

  const handleSubstituteChange = (slotKey, teacherId) => {
    setSelectedSubstitutes((prev) => ({
      ...prev,
      [slotKey]: teacherId,
    }));
  };

  const handleToggleCrossDeptSlot = (slotKey, p) => {
    const nextMode = !crossDeptModeBySlot[slotKey];
    setCrossDeptModeBySlot((prev) => ({ ...prev, [slotKey]: nextMode }));
    setSelectedSubstitutes((prev) => ({ ...prev, [slotKey]: '' }));
    if (!nextMode) {
      setCrossDeptIdBySlot((prev) => ({ ...prev, [slotKey]: '' }));
    } else if (otherDepartments.length === 0 && p?.date && p?.period) {
      subjectTeacherService
        .getCrossDepartmentFreeTeachers({ date: p.date, period: p.period })
        .then((res) => {
          if (Array.isArray(res?.departments)) setOtherDepartments(res.departments);
        })
        .catch(() => {});
    }
  };

  const handleSelectOtherDeptForSlot = async (slotKey, p, deptId) => {
    setCrossDeptIdBySlot((prev) => ({ ...prev, [slotKey]: deptId }));
    setSelectedSubstitutes((prev) => ({ ...prev, [slotKey]: '' }));
    if (!deptId) {
      setCrossFreeBySlot((prev) => ({ ...prev, [slotKey]: [] }));
      return;
    }
    try {
      setLoadingCrossSlot((prev) => ({ ...prev, [slotKey]: true }));
      const res = await subjectTeacherService.getCrossDepartmentFreeTeachers({
        date: p.date || fromDate,
        period: p.period,
        department_id: deptId,
      });
      if (Array.isArray(res?.departments)) setOtherDepartments(res.departments);
      const rawCrossFree = Array.isArray(res?.free_teachers) ? res.free_teachers : [];
      setCrossFreeBySlot((prev) => ({
        ...prev,
        [slotKey]: filterOnlyAvailableTeachers(rawCrossFree, p),
      }));
    } catch {
      setCrossFreeBySlot((prev) => ({ ...prev, [slotKey]: [] }));
    } finally {
      setLoadingCrossSlot((prev) => ({ ...prev, [slotKey]: false }));
    }
  };

  const handleSubmitLeave = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    const effectiveToDate = durationType === 'HALF_DAY' ? fromDate : toDate;
    if (!fromDate || !effectiveToDate || numberOfDays <= 0) {
      setErrorMsg('Please select a valid From and To date.');
      return;
    }

    if (
      durationType === 'HALF_DAY' &&
      (!activeTimeWindow.start_time || !activeTimeWindow.end_time || activeTimeWindow.end_time <= activeTimeWindow.start_time)
    ) {
      setErrorMsg('Please select a valid half-day start and end time window.');
      return;
    }

    if (!reason.trim()) {
      setErrorMsg('Please enter the reason for your leave.');
      return;
    }

    try {
      setSubmitting(true);

      const substitutionsPayload = affectedPeriods.map((p) => {
        const slotKey = String(p.slot_key ?? p.id ?? `${p.date}-${p.period}`);
        const isCross = Boolean(crossDeptModeBySlot[slotKey]);
        return {
          slot_key: slotKey,
          date: p.date || fromDate,
          period: p.period,
          subject_id: p.subject_id ?? null,
          subject_name: p.subject_name || '',
          class_id: p.class_id ?? null,
          class_name: p.class_name || '',
          substitute_teacher_id: selectedSubstitutes[slotKey]
            ? Number(selectedSubstitutes[slotKey])
            : null,
          is_cross_department: isCross,
          target_department_id: isCross && crossDeptIdBySlot[slotKey]
            ? Number(crossDeptIdBySlot[slotKey])
            : null,
          substitution_status:
            isCross && selectedSubstitutes[slotKey] ? 'DRAFT' : 'ASSIGNED',
        };
      });

      const payload = {
        from_date: fromDate,
        to_date: effectiveToDate,
        days: numberOfDays,
        duration_type: durationType,
        half_day_session: durationType === 'HALF_DAY' ? halfDaySession : '',
        start_time: durationType === 'HALF_DAY' ? activeTimeWindow.start_time : null,
        end_time: durationType === 'HALF_DAY' ? activeTimeWindow.end_time : null,
        leave_type: leaveType,
        reason: reason.trim(),
        substitutions: substitutionsPayload,
        route_to_hod: true,
        forward_to_principal_on_hod_approval: true,
      };

      if (typeof subjectTeacherService.submitLeaveRequest === 'function') {
        await subjectTeacherService.submitLeaveRequest(payload);
      }

      setSuccessMsg(
        'Leave request sent to HOD. Once approved by HOD, it will be forwarded to Principal and assigned substitutes will be notified.'
      );
      setReason('');
      await loadLeaveDashboard();
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.detail || err?.message || 'Unable to submit leave request.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(historyList.length / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const paginatedHistory = historyList.slice(startIdx, startIdx + pageSize);

  const renderStatusBadge = (statusVal) => {
    const norm = String(statusVal || 'Pending').toLowerCase();
    if (norm.includes('approv')) {
      return (
        <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
          Approved
        </span>
      );
    }
    if (norm.includes('reject') || norm.includes('declin')) {
      return (
        <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
          Rejected
        </span>
      );
    }
    return (
      <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
        Pending
      </span>
    );
  };

  if (loadingInit) {
    return (
      <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-600 text-xs font-semibold">
        <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
        <span>Loading Leave Management...</span>
      </div>
    );
  }

  return (
    <div className="bg-[#eef1f5] -m-3.5 sm:-m-4 p-3.5 sm:p-5 space-y-4 text-slate-800">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            ACADEMIC MANAGEMENT · LEAVE REQUESTS
          </p>
          <h1 className="text-xl font-extrabold text-slate-900">Leave Request</h1>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Live Leave Balance & Weekly Workload Overview */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200/85 p-3.5 shadow-2xs">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Leave Quota &amp; Taken
          </p>
          <p className="text-lg font-extrabold text-slate-900 mt-1">
            {formatDaysDisplay(quotaSummary.overallTaken)}
            {quotaSummary.overallQuota !== null ? ` / ${formatDaysDisplay(quotaSummary.overallQuota)}` : ''} days
          </p>
          <p className="text-[11px] font-semibold text-teal-800 mt-0.5">
            {quotaSummary.overallRemaining !== null
              ? `${formatDaysDisplay(quotaSummary.overallRemaining)} days remaining`
              : 'Live leave count across types'}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/85 p-3.5 shadow-2xs">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Approved / Pending Leave
          </p>
          <p className="text-lg font-extrabold text-slate-900 mt-1">
            {formatDaysDisplay(quotaSummary.overallApproved)}d · {formatDaysDisplay(quotaSummary.overallPending)}d
          </p>
          <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
            Approved vs pending half/full days
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/85 p-3.5 shadow-2xs">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Weekly Teaching Workload
          </p>
          <p className="text-lg font-extrabold text-slate-900 mt-1">
            {quotaSummary.totalWeeklyHours} hrs ({quotaSummary.totalWeeklyPeriods} periods)
          </p>
          <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
            Base {quotaSummary.baseWeeklyHours}h · Substituted {quotaSummary.weeklySubHours}h
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/85 p-3.5 shadow-2xs">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Selected Request Impact
          </p>
          <p className="text-lg font-extrabold text-[#085447] mt-1">
            {formatDaysDisplay(numberOfDays)} {numberOfDays === 1 ? 'Day' : 'Days'} · {affectedPeriods.length} slot(s)
          </p>
          <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
            {durationType === 'HALF_DAY' ? `Half Day (${activeTimeWindow.label})` : 'Full Day Schedule'}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left Column: Apply for Leave Form + Substitution Arrangement */}
        <form
          onSubmit={handleSubmitLeave}
          className="xl:col-span-6 bg-white rounded-2xl border border-slate-200/85 shadow-2xs p-5 space-y-4"
        >
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-base font-extrabold text-slate-900">
              Apply for Leave (Sent to HOD &amp; Principal)
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Requests go to HOD first; upon HOD approval, they route to Principal and notify assigned substitutes.
            </p>
          </div>

          {/* Full Day vs Half Day Mode & Timing Window */}
          <div className="space-y-2.5 p-3 rounded-xl bg-slate-50/80 border border-slate-200/80">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-700">Leave Duration</label>
              <div className="inline-flex rounded-xl bg-white border border-slate-200 p-0.5 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setDurationType('FULL_DAY')}
                  className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                    durationType === 'FULL_DAY'
                      ? 'bg-[#085447] text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Full Day (1.0+)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDurationType('HALF_DAY');
                    if (fromDate) setToDate(fromDate);
                  }}
                  className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                    durationType === 'HALF_DAY'
                      ? 'bg-[#085447] text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Half Day (0.5)
                </button>
              </div>
            </div>

            {durationType === 'HALF_DAY' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                <div className={halfDaySession === 'CUSTOM' ? 'sm:col-span-1' : 'sm:col-span-3'}>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Half-Day Session / Timing
                  </label>
                  <select
                    value={halfDaySession}
                    onChange={(e) => setHalfDaySession(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
                  >
                    {HALF_DAY_SESSIONS.map((sess) => (
                      <option key={sess.value} value={sess.value}>
                        {sess.label}
                      </option>
                    ))}
                  </select>
                </div>

                {halfDaySession === 'CUSTOM' && (
                  <>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Start Time
                      </label>
                      <input
                        type="time"
                        value={customStartTime}
                        onChange={(e) => setCustomStartTime(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        End Time
                      </label>
                      <input
                        type="time"
                        value={customEndTime}
                        onChange={(e) => setCustomEndTime(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
                      />
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                From Date
              </label>
              <div className="relative">
                <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => {
                    const val = e.target.value;
                    setFromDate(val);
                    if (durationType === 'HALF_DAY' || (toDate && new Date(val) > new Date(toDate))) {
                      setToDate(val);
                    }
                  }}
                  className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                To Date {durationType === 'HALF_DAY' && <span className="text-[10px] font-semibold text-teal-700">(Single Day Half)</span>}
              </label>
              <div className="relative">
                <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="date"
                  min={fromDate || undefined}
                  value={durationType === 'HALF_DAY' ? fromDate : toDate}
                  disabled={durationType === 'HALF_DAY'}
                  onChange={(e) => setToDate(e.target.value)}
                  className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447] disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-start">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Leave Type
              </label>
              <select
                value={leaveType}
                onChange={(e) => setLeaveType(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
              >
                {LEAVE_TYPES.map((lt) => (
                  <option key={lt.value} value={lt.value}>
                    {lt.label}
                  </option>
                ))}
              </select>

              <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-bold">
                <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                  Monthly: {quotaSummary.monthlyUsed ?? 0}
                  {quotaSummary.monthlyTotal !== null ? ` / ${quotaSummary.monthlyTotal}` : ''}
                </span>
                {quotaSummary.monthlyRemaining !== null && (
                  <span className="px-2.5 py-1 rounded-full bg-teal-50 text-[#085447] border border-teal-200">
                    Month Left: {quotaSummary.monthlyRemaining}
                  </span>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Number of Days
              </label>
              <div className="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-extrabold text-slate-900 flex items-center justify-between gap-2">
                <span>
                  {formatDaysDisplay(numberOfDays)} {numberOfDays === 1 ? 'Day' : 'Days'}
                </span>
                {durationType === 'HALF_DAY' && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-teal-50 text-[#085447] text-[10px] font-bold border border-teal-200">
                    <Clock className="w-3 h-3" /> {activeTimeWindow.label}
                  </span>
                )}
              </div>

              <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-bold">
                <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                  Total Taken: {quotaSummary.totalUsed ?? 0}
                  {quotaSummary.totalQuota !== null ? ` / ${quotaSummary.totalQuota}` : ''}
                </span>
                {quotaSummary.totalPending !== null && (
                  <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                    Pending/Left: {quotaSummary.totalPending}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Purpose / Reason
            </label>
            <textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Please describe the reason for your leave request..."
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:border-[#085447]"
            />
          </div>

          {/* Arrange Substitution Trigger + Selected Summary */}
          <div className="pt-2 border-t border-slate-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  if (distinctDates.length > 0 && !activeModalDate) {
                    setActiveModalDate(distinctDates[0]);
                  }
                  setIsSubModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer"
              >
                <Users className="w-3.5 h-3.5 text-[#085447]" />
                <span>Arrange Substitution</span>
              </button>

              {loadingPeriods ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#085447]" />
                  Checking periods...
                </span>
              ) : (
                <span className="text-[11px] font-bold text-slate-600">
                  {affectedPeriods.length} period slot(s) ·{' '}
                  {Object.values(selectedSubstitutes).filter(Boolean).length} assigned
                </span>
              )}
            </div>

            {Object.values(selectedSubstitutes).some(Boolean) && (
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 space-y-1.5 text-xs">
                <p className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
                  Assigned Substitutes Summary
                </p>
                {affectedPeriods
                  .filter((p) => {
                    const slotKey = String(p.slot_key ?? p.id ?? `${p.date}-${p.period}`);
                    return Boolean(selectedSubstitutes[slotKey]);
                  })
                  .map((p) => {
                    const slotKey = String(p.slot_key ?? p.id ?? `${p.date}-${p.period}`);
                    const isCross = Boolean(crossDeptModeBySlot[slotKey]);
                    const pool = isCross
                      ? crossFreeBySlot[slotKey] || []
                      : freeTeachersByPeriod[slotKey] || [];
                    const chosen = pool.find(
                      (ft) => String(ft.id ?? ft.teacher_id) === String(selectedSubstitutes[slotKey])
                    );
                    const tName =
                      chosen?.full_name ||
                      chosen?.name ||
                      chosen?.username ||
                      `Teacher #${selectedSubstitutes[slotKey]}`;
                    return (
                      <div
                        key={slotKey}
                        className="flex items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200/70"
                      >
                        <span className="font-semibold text-slate-700 truncate">
                          {p.date ? `${p.date} · ` : ''}P{p.period} · {p.class_name || 'Class'}
                        </span>
                        <span className="font-bold text-[#085447] shrink-0">
                          {tName}
                          {isCross ? ' (Draft · Other Dept)' : ''}
                        </span>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 px-4 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
            <span>{submitting ? 'Submitting...' : 'Submit Leave Request'}</span>
          </button>
        </form>

        {/* Right Column: My Leave History & Approval Status */}
        <div className="xl:col-span-6 bg-white rounded-2xl border border-slate-200/85 shadow-2xs p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-extrabold text-slate-900">
                My Leave History &amp; Approval Status
              </h2>
              <p className="text-[11px] font-bold text-slate-500 mt-0.5">History &amp; Status</p>
            </div>
            <FileText className="w-4 h-4 text-[#085447]" />
          </div>

          {paginatedHistory.length === 0 ? (
            <p className="py-10 text-center text-xs font-medium text-slate-400">
              No leave requests found.
            </p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs min-w-[540px]">
                  <thead>
                    <tr className="border-b border-slate-100 text-[11px] font-bold text-slate-500">
                      <th className="py-2.5 pr-2">Date</th>
                      <th className="py-2.5 px-2">Leave Type</th>
                      <th className="py-2.5 px-2">Days</th>
                      <th className="py-2.5 px-2">Substitutes Assigned</th>
                      <th className="py-2.5 px-2">HOD Status</th>
                      <th className="py-2.5 pl-2">Principal Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {paginatedHistory.map((item, idx) => {
                      const dateText =
                        item.from_date && item.to_date
                          ? item.from_date === item.to_date
                            ? item.from_date
                            : `${item.from_date} to ${item.to_date}`
                          : item.date || '—';

                      const subsText =
                        Array.isArray(item.substitutes) && item.substitutes.length > 0
                          ? item.substitutes
                              .map((s) => {
                                const tName = s.teacher_name || s.name || s.substitute_name;
                                if (!tName) return null;
                                if (
                                  s.is_cross_department &&
                                  s.substitution_status === 'DRAFT'
                                ) {
                                  return `${tName} (Draft · Pending HOD)`;
                                }
                                if (
                                  s.is_cross_department &&
                                  s.substitution_status === 'REJECTED'
                                ) {
                                  return `${tName} (Declined)`;
                                }
                                return tName;
                              })
                              .filter(Boolean)
                              .join(', ')
                          : item.substitutes_assigned || 'None (Free Hours)';

                      return (
                        <tr key={item.id || idx} className="hover:bg-slate-50/70">
                          <td className="py-3 pr-2 font-bold text-slate-800 whitespace-nowrap">
                            <div>{dateText}</div>
                            {item.duration_type === 'HALF_DAY' && (
                              <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-teal-50 text-[#085447] border border-teal-200 text-[10px] font-bold">
                                Half Day {item.time_window_label ? `· ${item.time_window_label}` : ''}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-2 font-semibold text-slate-700 whitespace-nowrap">
                            {item.leave_type_label || item.leave_type || '—'}
                          </td>
                          <td className="py-3 px-2 font-bold text-slate-900 whitespace-nowrap">
                            {formatDaysDisplay(item.days ?? 1)}
                          </td>
                          <td className="py-3 px-2 font-semibold text-slate-700">
                            {subsText}
                          </td>
                          <td className="py-3 px-2 whitespace-nowrap">
                            {renderStatusBadge(item.hod_status)}
                          </td>
                          <td className="py-3 pl-2 whitespace-nowrap">
                            {renderStatusBadge(item.principal_status)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span>
                  Showing <strong className="text-slate-800">{startIdx + 1}</strong>–
                  <strong className="text-slate-800">
                    {Math.min(startIdx + pageSize, historyList.length)}
                  </strong>{' '}
                  of <strong className="text-slate-800">{historyList.length}</strong> records
                </span>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center justify-center px-2 py-1 rounded border border-slate-200 bg-white text-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Previous</span>
                  </button>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex items-center justify-center px-2 py-1 rounded border border-slate-200 bg-white text-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* ================================================================= */}
      {/* MODAL: ARRANGE SUBSTITUTION (PERIOD x CLASS MATRIX)               */}
      {/* ================================================================= */}
      {isSubModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  Arrange Substitution — {modalMatrix.targetDate || fromDate}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Assign available (free) teachers for your scheduled periods{' '}
                  {durationType === 'HALF_DAY'
                    ? `within your Half-Day window (${activeTimeWindow.label}).`
                    : 'on the leave day.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsSubModalOpen(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Date Tabs if multi-day leave */}
            {distinctDates.length > 1 && (
              <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-100 flex items-center gap-2 overflow-x-auto shrink-0">
                {distinctDates.map((dt) => (
                  <button
                    key={dt}
                    type="button"
                    onClick={() => setActiveModalDate(dt)}
                    className={`px-3 py-1 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition ${
                      modalMatrix.targetDate === dt
                        ? 'bg-[#085447] text-white'
                        : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {dt}
                  </button>
                ))}
              </div>
            )}

            {/* Modal Table Body */}
            <div className="p-5 overflow-y-auto flex-1">
              {loadingPeriods ? (
                <div className="py-12 flex items-center justify-center gap-2 text-xs font-semibold text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin text-[#085447]" />
                  <span>Loading available teachers for each period...</span>
                </div>
              ) : modalMatrix.rows.length === 0 ? (
                <div className="py-10 text-center text-xs font-medium text-slate-400">
                  No scheduled classes found for {modalMatrix.targetDate || fromDate}.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-800">
                        <th className="py-3 px-3.5 font-extrabold border-r border-slate-200 whitespace-nowrap">
                          Period / Time
                        </th>
                        {modalMatrix.columns.map((col) => (
                          <th
                            key={col.key}
                            className="py-3 px-3.5 font-extrabold text-center border-r last:border-r-0 border-slate-200 whitespace-nowrap"
                          >
                            {col.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {modalMatrix.rows.map((row) => (
                        <tr key={String(row.period)} className="align-middle">
                          <td className="py-3 px-3.5 font-bold text-slate-800 border-r border-slate-200 bg-slate-50/40 whitespace-nowrap">
                            <div>Period {row.period}</div>
                            {row.timeLabel && (
                              <div className="text-[11px] font-medium text-slate-500">
                                ({row.timeLabel})
                              </div>
                            )}
                          </td>

                          {modalMatrix.columns.map((col) => {
                            const slot = row.byCol[col.key];
                            if (!slot) {
                              return (
                                <td
                                  key={col.key}
                                  className="py-3 px-3.5 text-center text-slate-400 font-medium border-r last:border-r-0 border-slate-200"
                                >
                                  No Class
                                </td>
                              );
                            }

                            const slotKey = String(
                              slot.slot_key ?? slot.id ?? `${slot.date}-${slot.period}`
                            );
                            const isCross = Boolean(crossDeptModeBySlot[slotKey]);
                            const ownFree = freeTeachersByPeriod[slotKey] || [];
                            const crossFree = crossFreeBySlot[slotKey] || [];
                            const activeFreeList = isCross ? crossFree : ownFree;
                            const currentVal = selectedSubstitutes[slotKey] || '';
                            const isAssigned = Boolean(currentVal);

                            return (
                              <td
                                key={col.key}
                                className="py-2.5 px-3 border-r last:border-r-0 border-slate-200 min-w-[190px]"
                              >
                                <div className="space-y-1.5">
                                  {slot.subject_name && (
                                    <div className="text-[10.5px] font-bold text-slate-600 truncate">
                                      {slot.subject_code ? `[${slot.subject_code}] ` : ''}
                                      {slot.subject_name}
                                    </div>
                                  )}

                                  <select
                                    value={currentVal}
                                    onChange={(e) =>
                                      handleSubstituteChange(slotKey, e.target.value)
                                    }
                                    disabled={
                                      isCross &&
                                      (!crossDeptIdBySlot[slotKey] ||
                                        Boolean(loadingCrossSlot[slotKey]))
                                    }
                                    className={`w-full px-2.5 py-1.5 rounded-lg border text-xs font-semibold outline-none cursor-pointer transition ${
                                      isAssigned
                                        ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
                                        : 'bg-white text-slate-700 border-slate-200 focus:border-[#085447]'
                                    }`}
                                  >
                                    <option value="">
                                      {loadingCrossSlot[slotKey]
                                        ? 'Loading free faculty...'
                                        : '(Select Teacher)'}
                                    </option>
                                    {activeFreeList.map((ft) => (
                                      <option
                                        key={ft.id ?? ft.teacher_id}
                                        value={String(ft.id ?? ft.teacher_id)}
                                      >
                                        {ft.full_name || ft.name || ft.username}
                                        {isAssigned &&
                                        String(ft.id ?? ft.teacher_id) === String(currentVal)
                                          ? ' (Assigned)'
                                          : ''}
                                      </option>
                                    ))}
                                  </select>

                                  <div className="flex items-center justify-between gap-1">
                                    <button
                                      type="button"
                                      onClick={() => handleToggleCrossDeptSlot(slotKey, slot)}
                                      className="text-[10px] font-bold text-[#085447] hover:underline cursor-pointer"
                                    >
                                      {isCross ? 'Own Department' : 'Choose Another Department'}
                                    </button>
                                    {isCross && isAssigned && (
                                      <span className="text-[9.5px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded">
                                        Draft
                                      </span>
                                    )}
                                  </div>

                                  {isCross && (
                                    <select
                                      value={crossDeptIdBySlot[slotKey] || ''}
                                      onChange={(e) =>
                                        handleSelectOtherDeptForSlot(
                                          slotKey,
                                          slot,
                                          e.target.value
                                        )
                                      }
                                      className="w-full px-2 py-1 rounded-lg border border-teal-200 bg-teal-50/50 text-[11px] font-semibold text-slate-800 outline-none"
                                    >
                                      <option value="">Select Department</option>
                                      {otherDepartments.map((d) => (
                                        <option key={d.id} value={String(d.id)}>
                                          {d.name} ({d.code})
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                </div>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex items-center justify-end gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setIsSubModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => setIsSubModalOpen(false)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Save Substitutions</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
