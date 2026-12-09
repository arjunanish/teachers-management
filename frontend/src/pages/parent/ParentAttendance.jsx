import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useOutletContext, useNavigate } from 'react-router-dom';
import {
  CalendarCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  HelpCircle,
  Plus,
  Loader2,
  AlertCircle,
  RefreshCw,
  FileText,
  X,
} from 'lucide-react';
import { parentService } from '../../api/parentService';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const LEAVE_TYPES = [
  'Medical / Illness',
  'Family Event',
  'Personal / Guardian Request',
  'Other',
];

function getInitialMonthKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function getTodayIso() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function shiftMonthKey(monthKey, delta) {
  const [yStr, mStr] = String(monthKey || getInitialMonthKey()).split('-');
  let y = Number(yStr) || new Date().getFullYear();
  let m = (Number(mStr) || 1) + delta;
  while (m < 1) {
    m += 12;
    y -= 1;
  }
  while (m > 12) {
    m -= 12;
    y += 1;
  }
  return `${y}-${String(m).padStart(2, '0')}`;
}

function isWeekendDay(year, month, day) {
  const dt = new Date(year, month - 1, day);
  const wd = dt.getDay(); // 0=Sun, 6=Sat
  return wd === 0 || wd === 6;
}

export default function ParentAttendance() {
  const navigate = useNavigate();
  const outletCtx = useOutletContext() || {};
  const activeChild = outletCtx?.activeChild || null;
  const activeChildId = activeChild?.id || null;
  const academicYear = outletCtx?.academicYear || '';

  const [monthKey, setMonthKey] = useState(getInitialMonthKey);
  const [selectedDay, setSelectedDay] = useState(new Date().getDate());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Leave request modal state
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [leaveForm, setLeaveForm] = useState({
    start_date: getTodayIso(),
    days: 1,
    leave_type: LEAVE_TYPES[0],
    reason: '',
  });
  const [submittingLeave, setSubmittingLeave] = useState(false);
  const [leaveError, setLeaveError] = useState('');
  const [leaveSuccess, setLeaveSuccess] = useState('');

  const fetchAttendance = useCallback(async () => {
    if (!activeChildId) {
      setLoading(false);
      setData(null);
      return;
    }
    try {
      setLoading(true);
      setError('');
      const params = {
        student_id: activeChildId,
        month: monthKey,
        day: selectedDay,
      };
      if (academicYear) params.academic_year = academicYear;
      const res = await parentService.getAttendance(params);
      setData(res || null);
    } catch (err) {
      setError(
        err?.response?.data?.detail ||
          err?.message ||
          'Unable to load attendance records.'
      );
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [activeChildId, academicYear, monthKey, selectedDay]);

  useEffect(() => {
    fetchAttendance();
  }, [fetchAttendance]);

  const handleMonthStep = (delta) => {
    setMonthKey((prev) => shiftMonthKey(prev, delta));
    setSelectedDay(1);
  };

  const handleJumpToday = () => {
    const now = new Date();
    setMonthKey(getInitialMonthKey());
    setSelectedDay(now.getDate());
  };

  const handleSubmitLeave = async (e) => {
    e.preventDefault();
    if (!activeChildId) return;
    if (!leaveForm.reason.trim()) {
      setLeaveError('Please enter a reason for leave.');
      return;
    }
    try {
      setSubmittingLeave(true);
      setLeaveError('');
      setLeaveSuccess('');
      await parentService.submitLeaveRequest({
        student_id: activeChildId,
        start_date: leaveForm.start_date,
        days: Number(leaveForm.days) || 1,
        leave_type: leaveForm.leave_type,
        reason: leaveForm.reason.trim(),
        academic_year: academicYear || undefined,
      });
      setShowLeaveModal(false);
      setLeaveForm({
        start_date: getTodayIso(),
        days: 1,
        leave_type: LEAVE_TYPES[0],
        reason: '',
      });
      setLeaveSuccess('Leave request submitted and saved successfully.');
      fetchAttendance();
    } catch (err) {
      const respErr = err?.response?.data;
      const detail =
        respErr?.detail ||
        (Array.isArray(respErr?.reason) ? respErr.reason[0] : null) ||
        err?.message ||
        'Failed to submit leave request.';
      setLeaveError(detail);
    } finally {
      setSubmittingLeave(false);
    }
  };

  const calendarCells = useMemo(() => {
    if (!data) return [];
    const offset = Number(data.startWeekdayOffset) || 0;
    const totalDays = Number(data.daysInMonth) || 30;
    const statusMap = data.dailyStatusMap || {};
    const cells = [];
    for (let i = 0; i < offset; i += 1) {
      cells.push({ empty: true, key: `empty-${i}` });
    }
    for (let d = 1; d <= totalDays; d += 1) {
      const entry = statusMap[String(d)] || null;
      const iso = `${data.year}-${String(data.month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const isFuture = data.todayIso ? iso > data.todayIso : false;
      const isWeekend = isWeekendDay(data.year, data.month, d);
      cells.push({
        empty: false,
        key: `day-${d}`,
        day: d,
        iso,
        entry,
        isFuture,
        isWeekend,
        isToday: iso === data.todayIso,
        isSelected: Number(data.selectedDay) === d,
      });
    }
    return cells;
  }, [data]);

  const selectedDayInfo = useMemo(() => {
    if (!data) return null;
    const d = Number(data.selectedDay) || selectedDay;
    const entry = data.dailyStatusMap?.[String(d)] || null;
    return {
      day: d,
      dateIso: data.selectedDateIso || '',
      entry,
    };
  }, [data, selectedDay]);

  if (!activeChildId && !loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center">
        <AlertCircle className="w-8 h-8 text-amber-500 mx-auto mb-2" />
        <h2 className="text-base font-bold text-slate-800">No Linked Student Selected</h2>
        <p className="text-sm text-slate-500 mt-1">
          Select a linked child from the top bar or contact the class teacher to link your account.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Attendance &amp; Leave</h1>
          <p className="text-sm text-slate-500">
            Daily presence calendar, subject-wise percentages, and leave tracking for{' '}
            <span className="font-semibold text-slate-700">
              {data?.firstName || activeChild?.name || 'Student'}
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={fetchAttendance}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setLeaveError('');
              setShowLeaveModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold shadow-sm cursor-pointer transition"
          >
            <Plus className="w-4 h-4" />
            <span>Apply for Leave</span>
          </button>
        </div>
      </div>

      {leaveSuccess && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            <span>{leaveSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setLeaveSuccess('')}
            className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {error && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-rose-700 text-sm">
            <AlertCircle className="w-5 h-5 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={fetchAttendance}
            className="px-3.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 cursor-pointer self-start sm:self-auto"
          >
            Retry
          </button>
        </div>
      )}

      {loading && !data ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 flex flex-col items-center justify-center gap-2">
          <Loader2 className="w-7 h-7 animate-spin text-[#085447]" />
          <p className="text-sm text-slate-500">Loading attendance records...</p>
        </div>
      ) : data ? (
        <>
          {/* KPI Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                Overall Attendance
              </p>
              <p className="text-2xl font-extrabold text-slate-900 mt-1">
                {data.overallPct ?? 0}%
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {data.attendedDays ?? 0} of {data.totalWorkingDays ?? 0} sessions attended
              </p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                Present This Month
              </p>
              <p className="text-2xl font-extrabold text-emerald-700 mt-1">
                {data.presentThisMonthDays ?? 0} Days
              </p>
              <p className="text-xs text-slate-500 mt-1">{data.monthDateRangeLabel}</p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                Today&apos;s Status
              </p>
              <p className="text-2xl font-extrabold text-slate-900 mt-1">
                {data.todayStatus || 'Not marked'}
              </p>
              <p className="text-xs text-slate-500 mt-1">{data.todayLabel}</p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                Subjects Below 75%
              </p>
              <p
                className={`text-2xl font-extrabold mt-1 ${
                  (data.below75Count || 0) > 0 ? 'text-rose-600' : 'text-emerald-700'
                }`}
              >
                {data.below75Count ?? 0}
              </p>
              <p className="text-xs text-slate-500 mt-1 truncate" title={data.below75Names}>
                {data.below75Names}
              </p>
            </div>
          </div>

          {/* Attendance Alert Banner */}
          {data.attentionSubject && (
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-bold text-amber-900">
                    Attendance Attention: {data.attentionSubject.name} ({data.attentionSubject.pct}%)
                  </p>
                  <p className="text-xs text-amber-800 mt-0.5">
                    Needs approximately{' '}
                    <span className="font-bold">{data.attentionSubject.classesNeeded}</span>{' '}
                    consecutive classes to reach the 75% threshold.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate('/parent/student-profile')}
                className="px-3.5 py-2 rounded-xl bg-white border border-amber-300 text-xs font-bold text-amber-900 hover:bg-amber-100 cursor-pointer shrink-0 self-start sm:self-auto"
              >
                Class Teacher Info
              </button>
            </div>
          )}

          {/* Main Grid: Calendar + Subject Breakdown & Leave Requests */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Monthly Calendar */}
            <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CalendarCheck className="w-5 h-5 text-[#085447]" />
                  <h2 className="text-base font-bold text-slate-900">
                    {data.monthLabel}
                  </h2>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleMonthStep(-1)}
                    className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
                    aria-label="Previous month"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleJumpToday}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMonthStep(1)}
                    className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
                    aria-label="Next month"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Weekday Labels */}
              <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-bold text-slate-400 uppercase">
                {WEEKDAYS.map((wd) => (
                  <div key={wd} className="py-1">
                    {wd}
                  </div>
                ))}
              </div>

              {/* Calendar Grid */}
              <div className="grid grid-cols-7 gap-1.5">
                {calendarCells.map((cell) => {
                  if (cell.empty) {
                    return <div key={cell.key} className="h-14 rounded-xl bg-slate-50/40" />;
                  }

                  const st = cell.entry?.status || null;
                  let toneClass = 'bg-slate-50 border-slate-200/70 text-slate-600';
                  let statusLabel = cell.isWeekend ? 'Weekend' : cell.isFuture ? '' : 'Not marked';

                  if (st === 'PRESENT' || st === 'LATE' || st === 'EXCUSED') {
                    toneClass = 'bg-emerald-50 border-emerald-200 text-emerald-900';
                    statusLabel =
                      cell.entry?.raw_status === 'LATE'
                        ? 'Late'
                        : cell.entry?.raw_status === 'EXCUSED'
                          ? 'Excused'
                          : 'Present';
                  } else if (st === 'ABSENT') {
                    toneClass = 'bg-rose-50 border-rose-200 text-rose-900';
                    statusLabel = 'Absent';
                  } else if (!cell.isWeekend && !cell.isFuture) {
                    toneClass = 'bg-amber-50/70 border-amber-200/80 text-amber-900';
                  }

                  return (
                    <button
                      key={cell.key}
                      type="button"
                      onClick={() => setSelectedDay(cell.day)}
                      className={`h-14 rounded-xl border p-1.5 flex flex-col justify-between text-left transition cursor-pointer ${toneClass} ${
                        cell.isSelected ? 'ring-2 ring-[#085447] ring-offset-1' : 'hover:border-slate-400'
                      }`}
                    >
                      <div className="flex items-center justify-between w-full">
                        <span className="text-xs font-bold">{cell.day}</span>
                        {cell.isToday && (
                          <span className="w-1.5 h-1.5 rounded-full bg-[#085447]" />
                        )}
                      </div>
                      {statusLabel && (
                        <span className="text-[10px] font-semibold truncate w-full">
                          {statusLabel}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Legend */}
              <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-slate-100 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                  Present
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                  Absent
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
                  Not Marked
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-slate-300" />
                  Weekend / Upcoming
                </span>
              </div>

              {/* Selected Date Detail Box */}
              {selectedDayInfo && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-slate-800">
                      Selected Date: {selectedDayInfo.dateIso || `${data.monthLabel} ${selectedDayInfo.day}`}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {selectedDayInfo.entry
                        ? `Status: ${selectedDayInfo.entry.raw_status || selectedDayInfo.entry.status} · Marked by ${selectedDayInfo.entry.markedBy}`
                        : 'No daily attendance record logged for this date.'}
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Right Column: Subject Attendance + Leave Requests */}
            <div className="lg:col-span-5 space-y-5">
              {/* Subject-wise Attendance */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3.5">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900">
                    Subject Attendance
                  </h2>
                  <span className="text-[11px] font-semibold text-slate-500">
                    Status for {data.selectedDateIso}
                  </span>
                </div>

                {Array.isArray(data.subjects) && data.subjects.length > 0 ? (
                  <div className="space-y-3">
                    {data.subjects.map((sub) => {
                      const pctNum = Number(sub.pct) || 0;
                      const isLow = (sub.total || 0) > 0 && pctNum < 75;
                      const state = sub.todayState || 'NOT_MARKED';
                      return (
                        <div
                          key={sub.id || sub.code}
                          className="p-3 rounded-xl border border-slate-100 bg-slate-50/70 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 truncate">
                                {sub.name}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {sub.code} · {sub.attended}/{sub.total} classes
                              </p>
                            </div>
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold shrink-0 ${
                                state === 'PRESENT'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : state === 'ABSENT'
                                    ? 'bg-rose-100 text-rose-800'
                                    : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {state === 'PRESENT' && <CheckCircle2 className="w-3 h-3" />}
                              {state === 'ABSENT' && <XCircle className="w-3 h-3" />}
                              {state === 'NOT_MARKED' && <HelpCircle className="w-3 h-3" />}
                              <span>
                                {state === 'PRESENT'
                                  ? 'Present'
                                  : state === 'ABSENT'
                                    ? 'Absent'
                                    : 'Not marked'}
                              </span>
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-2 bg-slate-200 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  isLow ? 'bg-rose-500' : 'bg-emerald-600'
                                }`}
                                style={{ width: `${Math.min(100, Math.max(0, pctNum))}%` }}
                              />
                            </div>
                            <span
                              className={`text-xs font-bold w-12 text-right ${
                                isLow ? 'text-rose-600' : 'text-slate-700'
                              }`}
                            >
                              {pctNum}%
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 py-4 text-center">
                    No enrolled subjects found for the current semester.
                  </p>
                )}
              </div>

              {/* Leave Requests History */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-[#085447]" />
                    <h2 className="text-base font-bold text-slate-900">
                      Leave Requests
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setLeaveError('');
                      setShowLeaveModal(true);
                    }}
                    className="text-xs font-bold text-[#085447] hover:underline cursor-pointer"
                  >
                    + New Request
                  </button>
                </div>

                {Array.isArray(data.leaveRequests) && data.leaveRequests.length > 0 ? (
                  <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                    {data.leaveRequests.map((lv) => {
                      const stLower = String(lv.status || '').toLowerCase();
                      const badgeTone = stLower.includes('approv')
                        ? 'bg-emerald-100 text-emerald-800'
                        : stLower.includes('reject') || stLower.includes('declin')
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-amber-100 text-amber-800';
                      return (
                        <div
                          key={lv.id}
                          className="p-3 rounded-xl border border-slate-100 bg-slate-50/70 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-900">
                              {lv.dateLabel}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${badgeTone}`}
                            >
                              {lv.status}
                            </span>
                          </div>
                          <p className="text-[11px] font-semibold text-slate-600">
                            {lv.leave_type}
                          </p>
                          <p className="text-xs text-slate-600">{lv.reason}</p>
                          {lv.review_remarks && (
                            <p className="text-[11px] text-slate-500 italic">
                              Remarks: {lv.review_remarks}
                            </p>
                          )}
                          <p className="text-[10px] text-slate-400 flex items-center gap-1 pt-0.5">
                            <Clock className="w-3 h-3" />
                            <span>{lv.submittedLabel}</span>
                          </p>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 py-4 text-center">
                    No leave requests submitted yet.
                  </p>
                )}
              </div>
            </div>
          </div>
        </>
      ) : null}

      {/* Apply Leave Modal */}
      {showLeaveModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-900">Apply for Student Leave</h3>
              <button
                type="button"
                onClick={() => setShowLeaveModal(false)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitLeave} className="p-5 space-y-4">
              {leaveError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                  {leaveError}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Start Date
                  </label>
                  <input
                    type="date"
                    required
                    value={leaveForm.start_date}
                    onChange={(e) =>
                      setLeaveForm((prev) => ({ ...prev, start_date: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#085447]/20 focus:border-[#085447]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Number of Days
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    required
                    value={leaveForm.days}
                    onChange={(e) =>
                      setLeaveForm((prev) => ({ ...prev, days: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#085447]/20 focus:border-[#085447]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Leave Type
                </label>
                <select
                  value={leaveForm.leave_type}
                  onChange={(e) =>
                    setLeaveForm((prev) => ({ ...prev, leave_type: e.target.value }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#085447]/20 focus:border-[#085447]"
                >
                  {LEAVE_TYPES.map((lt) => (
                    <option key={lt} value={lt}>
                      {lt}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Reason
                </label>
                <textarea
                  rows={3}
                  required
                  placeholder="Provide reason for leave..."
                  value={leaveForm.reason}
                  onChange={(e) =>
                    setLeaveForm((prev) => ({ ...prev, reason: e.target.value }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#085447]/20 focus:border-[#085447]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowLeaveModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingLeave}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
                >
                  {submittingLeave && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Submit Leave Request</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
