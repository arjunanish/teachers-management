import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Calendar,
  FileText,
  Users,
  Send,
  ChevronLeft,
  ChevronRight,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { subjectTeacherService } from '../../api/subjectTeacher';

const LEAVE_TYPES = [
  { value: 'CASUAL', label: 'Casual Leave' },
  { value: 'MEDICAL', label: 'Medical Leave' },
  { value: 'DUTY', label: 'Duty Leave' },
];

const calcDaysBetween = (fromStr, toStr) => {
  if (!fromStr || !toStr) return 0;
  const start = new Date(fromStr);
  const end = new Date(toStr);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  const diffMs = end.setHours(0, 0, 0, 0) - start.setHours(0, 0, 0, 0);
  if (diffMs < 0) return 0;
  return Math.floor(diffMs / (1000 * 60 * 60 * 24)) + 1;
};

export default function LeaveRequest() {
  const todayStr = useMemo(() => new Date().toISOString().split('T')[0], []);

  const [loadingInit, setLoadingInit] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [fromDate, setFromDate] = useState(todayStr);
  const [toDate, setToDate] = useState(todayStr);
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
  const [showSubstitutions, setShowSubstitutions] = useState(true);
  const [loadingPeriods, setLoadingPeriods] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 4;

  const numberOfDays = useMemo(
    () => calcDaysBetween(fromDate, toDate),
    [fromDate, toDate]
  );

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

  const loadAffectedPeriodsAndFreeFaculty = useCallback(async (startStr, endStr) => {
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
        });
        const periods = Array.isArray(res?.periods) ? res.periods : [];
        setAffectedPeriods(periods);
        setOtherDepartments(Array.isArray(res?.other_departments) ? res.other_departments : []);

        const freeMap = {};
        const preselected = {};
        periods.forEach((p) => {
          const key = String(p.slot_key ?? p.id ?? `${p.date}-${p.period}`);
          const freeList = Array.isArray(p.free_teachers) ? p.free_teachers : [];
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
    if (fromDate && toDate && new Date(toDate) >= new Date(fromDate)) {
      loadAffectedPeriodsAndFreeFaculty(fromDate, toDate);
    } else {
      setAffectedPeriods([]);
      setFreeTeachersByPeriod({});
    }
  }, [fromDate, toDate, loadAffectedPeriodsAndFreeFaculty]);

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
        ? Math.max(0, Number(monthlyTotal) - Number(monthlyUsed) - numberOfDays)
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
        ? Math.max(0, Number(totalQuota) - Number(totalUsed) - numberOfDays)
        : bucket?.remaining ?? bucket?.pending ?? null;

    return {
      monthlyTotal,
      monthlyUsed,
      monthlyRemaining,
      totalQuota,
      totalUsed,
      totalPending,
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
      setCrossFreeBySlot((prev) => ({
        ...prev,
        [slotKey]: Array.isArray(res?.free_teachers) ? res.free_teachers : [],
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

    if (!fromDate || !toDate || numberOfDays <= 0) {
      setErrorMsg('Please select a valid From and To date.');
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
        };
      });

      const payload = {
        from_date: fromDate,
        to_date: toDate,
        days: numberOfDays,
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
                    if (toDate && new Date(val) > new Date(toDate)) {
                      setToDate(val);
                    }
                  }}
                  className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                To Date
              </label>
              <div className="relative">
                <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="date"
                  min={fromDate || undefined}
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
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
              <div className="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-extrabold text-slate-900">
                {numberOfDays} {numberOfDays === 1 ? 'Day' : 'Days'}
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

          {/* Arrange Substitution Section */}
          <div className="pt-2 border-t border-slate-100 space-y-3">
            <button
              type="button"
              onClick={() => setShowSubstitutions((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer"
            >
              <Users className="w-3.5 h-3.5 text-[#085447]" />
              <span>Arrange Substitution</span>
            </button>

            {showSubstitutions && (
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 space-y-2.5">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                  <span>Affected Hours &amp; Free Substitutes</span>
                  {loadingPeriods && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#085447]" />}
                </div>

                {loadingPeriods ? (
                  <p className="text-xs text-slate-500">Checking timetable periods...</p>
                ) : affectedPeriods.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No scheduled periods returned for the selected date range.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {affectedPeriods.map((p) => {
                      const slotKey = String(p.slot_key ?? p.id ?? `${p.date}-${p.period}`);
                      const freeList = freeTeachersByPeriod[slotKey] || [];
                      const selectedSubObj = freeList.find(
                        (ft) => String(ft.id ?? ft.teacher_id) === String(selectedSubstitutes[slotKey] || '')
                      );
                      return (
                        <div
                          key={slotKey}
                          className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 bg-white p-2.5 rounded-xl border border-slate-200/75 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900 truncate">
                              {p.date ? `${p.date}${p.day_name ? ` (${p.day_name})` : ''} · ` : ''}Period {p.period}:{' '}
                              {p.subject_code ? `[${p.subject_code}] ` : ''}
                              {p.subject_name || 'Class'}
                            </p>
                            <p className="text-[10.5px] text-slate-500">
                              {[p.year_semester_label, p.class_name, p.time_label, p.classroom ? `Room: ${p.classroom}` : '']
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </div>

                          <div className="sm:w-72 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                {crossDeptModeBySlot[slotKey] ? 'Another Department' : 'Own Department'}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleToggleCrossDeptSlot(slotKey, p)}
                                className={`text-[10.5px] font-bold px-2 py-0.5 rounded-lg border cursor-pointer transition ${
                                  crossDeptModeBySlot[slotKey]
                                    ? 'bg-teal-50 text-[#085447] border-teal-200'
                                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:text-[#085447]'
                                }`}
                              >
                                {crossDeptModeBySlot[slotKey] ? 'Use Own Dept' : 'Choose Another Department'}
                              </button>
                            </div>

                            {crossDeptModeBySlot[slotKey] && (
                              <select
                                value={crossDeptIdBySlot[slotKey] || ''}
                                onChange={(e) => handleSelectOtherDeptForSlot(slotKey, p, e.target.value)}
                                className="w-full px-2.5 py-1.5 rounded-lg border border-teal-200 bg-teal-50/40 text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
                              >
                                <option value="">— Select Department —</option>
                                {otherDepartments.map((d) => (
                                  <option key={d.id} value={String(d.id)}>
                                    {d.name} ({d.code})
                                  </option>
                                ))}
                              </select>
                            )}

                            {(() => {
                              const activeList = crossDeptModeBySlot[slotKey]
                                ? crossFreeBySlot[slotKey] || []
                                : freeList;
                              const pickedSub = activeList.find(
                                (ft) => String(ft.id ?? ft.teacher_id) === String(selectedSubstitutes[slotKey] || '')
                              );
                              return (
                                <>
                                  <select
                                    value={selectedSubstitutes[slotKey] || ''}
                                    onChange={(e) => handleSubstituteChange(slotKey, e.target.value)}
                                    disabled={
                                      crossDeptModeBySlot[slotKey] &&
                                      (!crossDeptIdBySlot[slotKey] || Boolean(loadingCrossSlot[slotKey]))
                                    }
                                    aria-label={`Substitute for Period ${p.period}`}
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447] disabled:bg-slate-100"
                                  >
                                    <option value="">
                                      {loadingCrossSlot[slotKey]
                                        ? 'Loading free faculty...'
                                        : 'None (Free Hour)'}
                                    </option>
                                    {activeList.map((ft) => (
                                      <option key={ft.id ?? ft.teacher_id} value={String(ft.id ?? ft.teacher_id)}>
                                        {ft.full_name || ft.name || ft.username}
                                        {ft.context_subjects_label ? ` — ${ft.context_subjects_label}` : ''}
                                      </option>
                                    ))}
                                  </select>
                                  {crossDeptModeBySlot[slotKey] && selectedSubstitutes[slotKey] && (
                                    <p className="text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">
                                      Draft · Pending selected department HOD approval
                                    </p>
                                  )}
                                  {pickedSub?.context_subjects_label && (
                                    <p className="text-[10px] font-medium text-teal-800">
                                      {p.semester_number ? `Sem ${p.semester_number}` : 'Context'} subjects:{' '}
                                      {pickedSub.context_subjects_label}
                                    </p>
                                  )}
                                </>
                              );
                            })()}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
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

                      const subsText = Array.isArray(item.substitutes) && item.substitutes.length > 0
                        ? item.substitutes
                            .map((s) => {
                              const tName = s.teacher_name || s.name || s.substitute_name;
                              if (!tName) return null;
                              if (s.is_cross_department && s.substitution_status === 'DRAFT') {
                                return `${tName} (Draft · Pending HOD)`;
                              }
                              if (s.is_cross_department && s.substitution_status === 'REJECTED') {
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
                            {dateText}
                          </td>
                          <td className="py-3 px-2 font-semibold text-slate-700 whitespace-nowrap">
                            {item.leave_type_label || item.leave_type || '—'}
                          </td>
                          <td className="py-3 px-2 font-bold text-slate-900">
                            {item.days ?? 1}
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
    </div>
  );
}