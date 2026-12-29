import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useOutletContext, useNavigate } from 'react-router-dom';
import {
  Download,
  RefreshCw,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ArrowRight,
} from 'lucide-react';
import { parentService } from '../../api/parentService';
import { isMbaPgContext } from '../pg/shared/isMbaPgScope';
import { isMcaPgContext } from '../pg/shared/isMcaPgScope';
import PgTimetableView from '../pg/shared/PgTimetableView';

const DAYS_OF_WEEK = ['MON', 'TUE', 'WED', 'THU', 'FRI'];

const DAY_ALIASES = {
  MON: ['MON', 'MONDAY', 'M'],
  TUE: ['TUE', 'TUES', 'TUESDAY', 'TU'],
  WED: ['WED', 'WEDNESDAY', 'W'],
  THU: ['THU', 'THUR', 'THURS', 'THURSDAY', 'TH'],
  FRI: ['FRI', 'FRIDAY', 'F'],
};

function normalizeDayCode(raw) {
  if (!raw) return '';
  const upper = String(raw).trim().toUpperCase();
  if (DAYS_OF_WEEK.includes(upper)) return upper;
  for (const [code, aliases] of Object.entries(DAY_ALIASES)) {
    if (aliases.includes(upper)) return code;
  }
  return upper.slice(0, 3);
}

function findSlot(period, dayCode, dayObj) {
  const normDay = normalizeDayCode(dayCode);
  const candidates = DAY_ALIASES[normDay] || [normDay];

  // 1. Check period.slots object
  if (period?.slots && typeof period.slots === 'object' && !Array.isArray(period.slots)) {
    for (const [k, v] of Object.entries(period.slots)) {
      const kUpper = String(k).trim().toUpperCase();
      if (candidates.includes(kUpper) || normalizeDayCode(k) === normDay) {
        if (v) return v;
      }
    }
  }

  // 2. Check dayObj.periods / dayObj.slots if backend groups by day
  const dayPeriods = dayObj?.periods || dayObj?.slots;
  if (Array.isArray(dayPeriods) && period) {
    const pNum = period.period_number ?? period.number;
    const matched = dayPeriods.find(
      (dp) =>
        (period.id && dp.period_id === period.id) ||
        (pNum !== undefined && (dp.period_number === pNum || dp.period === pNum))
    );
    if (matched) return matched;
  }

  return null;
}

export default function ParentTimetable() {
  const navigate = useNavigate();
  const outletCtx = useOutletContext() || {};
  const activeChild = outletCtx?.activeChild || null;
  const activeChildId = activeChild?.id || null;
  const academicYear = outletCtx?.academicYear || '';

  const isMbaPg = useMemo(
    () => isMbaPgContext({ contextData: activeChild }),
    [activeChild]
  );
  const isMcaPg = useMemo(
    () => isMcaPgContext({ contextData: activeChild }),
    [activeChild]
  );

  const [timetableData, setTimetableData] = useState(null);
  const [selectedSemester, setSelectedSemester] = useState('');
  const [viewMode, setViewMode] = useState('WEEK'); // 'WEEK' | 'DAY'
  const [selectedDay, setSelectedDay] = useState('MON');
  const [weekOffset, setWeekOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const prevChildIdRef = useRef(activeChildId);

  useEffect(() => {
    setSelectedSemester('');
    setWeekOffset(0);
    setTimetableData(null);
  }, [activeChildId]);

  const fetchTimetable = useCallback(async () => {
    if (!activeChildId || isMbaPg || isMcaPg) {
      setLoading(false);
      setTimetableData(null);
      return;
    }
    const isChildSwitch = prevChildIdRef.current !== activeChildId;
    prevChildIdRef.current = activeChildId;
    try {
      setLoading(true);
      setError('');

      const params = { student_id: activeChildId };
      if (academicYear) params.academic_year = academicYear;
      if (selectedSemester && !isChildSwitch) params.semester = selectedSemester;
      if (weekOffset !== 0) params.week_offset = weekOffset;

      const data = await parentService.getTimetable(params);
      setTimetableData(data || null);

      const availableSems = Array.isArray(data?.available_semesters)
        ? data.available_semesters.map(String)
        : [];
      const resolvedSem =
        data?.selected_semester ??
        data?.current_semester ??
        (availableSems.length > 0 ? availableSems[availableSems.length - 1] : '');

      if (resolvedSem !== '' && resolvedSem !== null && resolvedSem !== undefined) {
        setSelectedSemester((prev) => (prev === String(resolvedSem) ? prev : String(resolvedSem)));
      }
    } catch (err) {
      setError(
        err?.response?.data?.detail || err?.message || 'Unable to load timetable.'
      );
      setTimetableData(null);
    } finally {
      setLoading(false);
    }
  }, [activeChildId, academicYear, selectedSemester, weekOffset]);

  useEffect(() => {
    fetchTimetable();
  }, [fetchTimetable]);

  const semesterOptions = useMemo(() => {
    if (
      Array.isArray(timetableData?.available_semesters) &&
      timetableData.available_semesters.length > 0
    ) {
      return [...timetableData.available_semesters]
        .map(String)
        .sort((a, b) => Number(a) - Number(b));
    }
    return [];
  }, [timetableData]);

  const periods = useMemo(() => {
    return Array.isArray(timetableData?.periods) ? timetableData.periods : [];
  }, [timetableData]);

  const dayRows = useMemo(() => {
    if (Array.isArray(timetableData?.days) && timetableData.days.length > 0) {
      return timetableData.days.map((d) => {
        if (typeof d === 'string') {
          const code = normalizeDayCode(d);
          return { code, label: code, header_label: code };
        }
        const code = normalizeDayCode(d.code || d.day || d.label);
        return { ...d, code };
      });
    }
    return DAYS_OF_WEEK.map((code) => ({ code, label: code, header_label: code }));
  }, [timetableData]);

  const pendingAssignments = useMemo(() => {
    return Array.isArray(timetableData?.pending_assignments)
      ? timetableData.pending_assignments
      : [];
  }, [timetableData]);

  const examSchedules = useMemo(() => {
    if (Array.isArray(timetableData?.exam_dates)) return timetableData.exam_dates;
    if (Array.isArray(timetableData?.exams)) return timetableData.exams;
    return [];
  }, [timetableData]);

  const handleDownloadTimetable = async () => {
    try {
      if (parentService.downloadReport) {
        const blob = await parentService.downloadReport({
          type: 'timetable',
          student_id: activeChildId,
          semester: selectedSemester,
          academic_year: academicYear,
        });
        if (blob instanceof Blob) {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `timetable-sem-${selectedSemester || 'current'}.pdf`;
          a.click();
          URL.revokeObjectURL(url);
          return;
        }
      }
      window.print();
    } catch {
      window.print();
    }
  };

  if (isMbaPg || isMcaPg) {
    return (
      <PgTimetableView
        key={`parent-pg-tt-${activeChildId}-${isMbaPg ? 'MBA' : 'MCA'}`}
        programme={isMbaPg ? 'MBA' : 'MCA'}
        role="PARENT"
        studentId={activeChildId}
        readOnly
      />
    );
  }

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[380px] gap-2.5 text-xs text-slate-500">
        <RefreshCw className="w-6 h-6 animate-spin text-[#085447]" />
        <span>Loading timetable, assignments, and exam dates...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center space-y-3 max-w-xl mx-auto mt-6">
        <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
        <p className="text-sm font-bold text-slate-800">{error}</p>
        <button
          type="button"
          onClick={fetchTimetable}
          className="px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  const studentFirstName =
    timetableData?.student_first_name || timetableData?.student_name || '';

  const activeDayObj =
    dayRows.find((d) => d.code === selectedDay) || dayRows[0] || { code: 'MON', label: 'MON' };

  return (
    <div className="space-y-5 pb-10">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#085447]">
            WEEKLY SCHEDULE
          </p>
          <h1 className="text-2xl sm:text-[28px] font-extrabold text-slate-900 tracking-tight mt-0.5">
            A little structure for the week
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            {timetableData?.subtitle ||
              (studentFirstName
                ? `See ${studentFirstName}'s classes by semester and day, plus upcoming deadlines and exam dates.`
                : 'See classes by semester and day, plus upcoming deadlines and exam dates.')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
          {semesterOptions.length > 0 && (
            <div className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-800 shadow-2xs">
              <span className="text-slate-400">Semester:</span>
              <select
                value={selectedSemester}
                onChange={(e) => setSelectedSemester(e.target.value)}
                aria-label="Select semester for timetable"
                className="bg-transparent font-extrabold text-[#085447] outline-none cursor-pointer"
              >
                {semesterOptions.map((sem) => (
                  <option key={sem} value={sem}>
                    Semester {sem}
                  </option>
                ))}
              </select>
            </div>
          )}

          <button
            type="button"
            onClick={handleDownloadTimetable}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-bold text-slate-800 shadow-2xs cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#085447]" />
            <span>Download timetable</span>
          </button>
        </div>
      </div>

      {/* Date Range + Week / Day Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-800">
            <button
              type="button"
              onClick={() => setWeekOffset((w) => w - 1)}
              aria-label="Previous week"
              className="p-0.5 rounded hover:bg-slate-100 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span>{timetableData?.week_range_label || 'Current Week'}</span>
            <button
              type="button"
              onClick={() => setWeekOffset((w) => w + 1)}
              aria-label="Next week"
              className="p-0.5 rounded hover:bg-slate-100 cursor-pointer"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <span className="text-xs text-slate-400">
            {timetableData?.timezone_label || 'All timings in IST'}
          </span>
        </div>

        <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200/80 text-xs font-bold">
          <button
            type="button"
            onClick={() => setViewMode('WEEK')}
            className={`px-3.5 py-1 rounded-lg transition cursor-pointer ${
              viewMode === 'WEEK'
                ? 'bg-[#085447] text-white shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Week
          </button>
          <button
            type="button"
            onClick={() => setViewMode('DAY')}
            className={`px-3.5 py-1 rounded-lg transition cursor-pointer ${
              viewMode === 'DAY'
                ? 'bg-[#085447] text-white shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Day
          </button>
        </div>
      </div>

      {/* Day Selector Pills when Day view is active */}
      {viewMode === 'DAY' && (
        <div className="flex flex-wrap items-center gap-2">
          {dayRows.map((d) => {
            const active = selectedDay === d.code;
            return (
              <button
                key={d.code}
                type="button"
                onClick={() => setSelectedDay(d.code)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  active
                    ? 'bg-[#085447] text-white border-[#085447]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {d.label || d.code}
                {d.date_label ? ` · ${d.date_label}` : ''}
              </button>
            );
          })}
        </div>
      )}

      {/* Timetable Grid: Days as ROWS, Periods as COLUMNS */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-6 overflow-x-auto">
        {periods.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-400">
            No timetable periods scheduled for the selected semester.
          </div>
        ) : viewMode === 'WEEK' ? (
          <table className="w-full min-w-[780px] border-collapse">
            <thead>
              <tr className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                <th className="py-2 pr-3 text-left w-32">Day</th>
                {periods.map((period, pIdx) => (
                  <th key={period.id || period.period_number || pIdx} className="py-2 px-1.5 text-center">
                    <div className="py-2 px-2.5 rounded-xl bg-[#F4F7F6] text-slate-600 text-xs font-extrabold">
                      <div>{period.label || `Period ${period.period_number || pIdx + 1}`}</div>
                      {(period.time_label || period.time) && (
                        <div className="text-[10px] font-medium text-slate-400 mt-0.5">
                          {period.time_label || period.time}
                        </div>
                      )}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {dayRows.map((dayObj) => {
                const isToday = Boolean(dayObj.is_today);
                return (
                  <tr key={dayObj.code}>
                    <td className="py-2.5 pr-3 align-middle whitespace-nowrap">
                      <div
                        className={`py-2.5 px-3 rounded-xl text-xs font-extrabold ${
                          isToday
                            ? 'bg-[#085447] text-white'
                            : 'bg-[#F4F7F6] text-slate-700'
                        }`}
                      >
                        {dayObj.header_label ||
                          `${dayObj.label || dayObj.code}${dayObj.date_label ? ` · ${dayObj.date_label}` : ''}`}
                      </div>
                    </td>
                    {periods.map((period, pIdx) => {
                      const slot = findSlot(period, dayObj.code, dayObj);
                      const subjectText = slot?.subject_name || slot?.subject || slot?.title;
                      return (
                        <td
                          key={period.id || period.period_number || pIdx}
                          className="py-2 px-1.5 align-top"
                        >
                          {slot && subjectText ? (
                            <div className="rounded-xl bg-[#F4F8F6] border border-emerald-200/50 p-3 min-h-[82px] flex flex-col justify-between">
                              <div>
                                {slot.subject_code && (
                                  <span className="inline-block text-[9.5px] font-bold font-mono text-[#085447] bg-white px-1.5 py-0.5 rounded border border-emerald-200/60 mb-1">
                                    {slot.subject_code}
                                  </span>
                                )}
                                <p className="text-xs font-extrabold text-slate-900 leading-snug">
                                  {subjectText}
                                </p>
                                {(slot.faculty_name || slot.faculty) && (
                                  <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                                    {slot.faculty_name || slot.faculty}
                                  </p>
                                )}
                              </div>
                              {(slot.room_name || slot.room) && (
                                <p className="text-[10.5px] text-slate-400 mt-1.5">
                                  {slot.room_name || slot.room}
                                </p>
                              )}
                            </div>
                          ) : (
                            <div className="rounded-xl bg-slate-50/50 border border-dashed border-slate-200/70 p-3 min-h-[82px] flex items-center justify-center text-[11px] text-slate-300">
                              —
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h2 className="text-sm font-bold text-slate-900">
                Schedule for {activeDayObj.label || activeDayObj.code}
              </h2>
              <span className="text-xs text-slate-400">
                {selectedSemester ? `Semester ${selectedSemester}` : ''}
              </span>
            </div>

            <div className="divide-y divide-slate-100">
              {periods.map((period, idx) => {
                const slot = findSlot(period, activeDayObj.code, activeDayObj);
                return (
                  <div
                    key={period.id || idx}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-4">
                      <span className="font-mono font-semibold text-slate-500 w-32 shrink-0">
                        {period.time_label || period.time || `Period ${period.period_number || idx + 1}`}
                      </span>
                      <div>
                        <p className="font-extrabold text-slate-900">
                          {slot?.subject_name || slot?.subject || slot?.title || 'Free / No Class'}
                        </p>
                        {(slot?.faculty_name || slot?.faculty) && (
                          <p className="text-[11px] text-slate-500">
                            {slot.faculty_name || slot.faculty}
                          </p>
                        )}
                      </div>
                    </div>
                    {(slot?.room_name || slot?.room) && (
                      <span className="px-2.5 py-1 rounded-lg bg-[#F4F7F6] text-slate-700 font-semibold self-start sm:self-auto">
                        {slot.room_name || slot.room}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Split: Pending Assignments & Published Exam Dates */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Pending Assignments */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">Pending assignments</h2>
            <span className="px-3 py-1 rounded-full bg-[#FFF7E6] text-amber-800 text-xs font-bold">
              {pendingAssignments.length} pending
            </span>
          </div>

          {pendingAssignments.length === 0 ? (
            <p className="text-xs text-slate-400 py-4">
              No pending assignments for the selected semester.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {pendingAssignments.map((item, idx) => (
                <div
                  key={item.id || idx}
                  className="py-3.5 first:pt-1 last:pb-1 flex items-start justify-between gap-4 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <p className="font-extrabold text-[#085447]">
                      {item.subject_name || item.subject || 'Assignment'}
                    </p>
                    <p className="text-slate-600 font-medium">
                      {item.title || item.description || '—'}
                    </p>
                  </div>

                  <div className="text-right shrink-0 space-y-0.5">
                    {item.due_label && (
                      <p className="text-[11px] text-slate-400">{item.due_label}</p>
                    )}
                    {item.status_label && (
                      <p className="text-[11px] font-bold text-amber-600">
                        {item.status_label}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Exam Dates */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <h2 className="text-base font-bold text-slate-900">Exam dates</h2>

            {examSchedules.length === 0 ? (
              <p className="text-xs text-slate-400 py-3">
                No exam dates published yet for this semester.
              </p>
            ) : (
              <div className="space-y-3">
                {examSchedules.map((exam, idx) => (
                  <div
                    key={exam.id || idx}
                    className="space-y-1 pb-3 border-b border-slate-100 last:border-b-0 last:pb-0"
                  >
                    {exam.badge && (
                      <span className="inline-block px-2.5 py-0.5 rounded-md bg-[#EAF6F2] text-[#085447] text-[11px] font-bold">
                        {exam.badge}
                      </span>
                    )}
                    <p className="text-lg font-extrabold text-slate-900 pt-1">
                      {exam.date_range || exam.date_label || '—'}
                    </p>
                    {(exam.timing_venue || exam.venue || exam.time_label) && (
                      <p className="text-xs text-slate-500">
                        {[exam.time_label, exam.timing_venue || exam.venue]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                    {exam.instructions && (
                      <p className="text-xs text-slate-400 pt-1">{exam.instructions}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => navigate('/parent/announcements')}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#085447] hover:underline cursor-pointer"
            >
              <span>View examination schedule</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}