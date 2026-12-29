import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Clock,
  Printer,
  Search,
  RefreshCw,
  Loader2,
  MapPin,
  User,
} from 'lucide-react';
import studentService from '../../api/studentService';
import { useAuth } from '../../context/AuthContext';
import { isMbaPgContext } from '../pg/shared/isMbaPgScope';
import { isMcaPgContext } from '../pg/shared/isMcaPgScope';
import PgTimetableView from '../pg/shared/PgTimetableView';
import SquareTimetableGrid, {
  WEEK_DAYS,
  normalizeSlotFields,
  getSlotTone,
  matchesSemesterFilter,
} from '../../components/timetable/SquareTimetableGrid';

const getTodayDayCode = () => {
  const map = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const code = map[new Date().getDay()];
  return ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'].includes(code) ? code : 'MON';
};

export default function StudentTimetable() {
  const { user } = useAuth();
  const [slots, setSlots] = useState([]);
  const [periods, setPeriods] = useState([]);
  const [classInfo, setClassInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [selectedSemester, setSelectedSemester] = useState('ALL');
  const [selectedDay, setSelectedDay] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const loadTimetable = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const [slotsRes, periodsRes, classRes] = await Promise.all([
        studentService.getTimetable(),
        studentService.getTimetablePeriods(),
        studentService.getTimetableClassDetails().catch(() => null),
      ]);
      const slotsList = Array.isArray(slotsRes) ? slotsRes : slotsRes?.results || [];
      setSlots(slotsList);
      setPeriods(Array.isArray(periodsRes) ? periodsRes : periodsRes?.results || []);
      if (classRes?.current_class) {
        setClassInfo(classRes.current_class);
      }
    } catch (err) {
      console.error('Failed to load student timetable:', err);
      setError(err?.response?.data?.detail || 'Unable to load your class timetable.');
    } finally {
      setLoading(false);
    }
  }, []);

  const isMbaPg = useMemo(
    () =>
      isMbaPgContext({
        user,
        contextData: {
          academic_level: classInfo?.academic_level || user?.academic_level,
          department_code: classInfo?.department_code || classInfo?.course_code || user?.department_code,
          department_name: classInfo?.department_name || classInfo?.course_name || user?.department_name,
        },
      }),
    [user, classInfo]
  );

  const isMcaPg = useMemo(
    () =>
      isMcaPgContext({
        user,
        contextData: {
          academic_level: classInfo?.academic_level || user?.academic_level,
          department_code: classInfo?.department_code || classInfo?.course_code || user?.department_code,
          department_name: classInfo?.department_name || classInfo?.course_name || user?.department_name,
        },
      }),
    [user, classInfo]
  );

  useEffect(() => {
    if (!isMbaPg && !isMcaPg) {
      loadTimetable();
    } else {
      setLoading(false);
    }
  }, [isMbaPg, isMcaPg, loadTimetable]);

  const semesterOptions = useMemo(() => {
    const set = new Set();
    if (classInfo?.semester) set.add(Number(classInfo.semester));
    (classInfo?.semesters || []).forEach((s) => set.add(Number(s)));
    slots.forEach((s) => {
      if (s.semester_number) set.add(Number(s.semester_number));
    });
    return Array.from(set).filter((n) => !Number.isNaN(n)).sort((a, b) => a - b);
  }, [classInfo, slots]);

  const filteredSlots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return slots.filter((s) => {
      if (!matchesSemesterFilter(s, selectedSemester)) {
        return false;
      }
      if (q) {
        const subCode = (s.subject_code || '').toLowerCase();
        const subName = (s.subject_name || '').toLowerCase();
        const teacher = (s.teacher_name || '').toLowerCase();
        const room = (s.classroom_number || '').toLowerCase();
        if (!subCode.includes(q) && !subName.includes(q) && !teacher.includes(q) && !room.includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [slots, selectedSemester, searchQuery]);

  const todayCode = getTodayDayCode();
  const todayLabel = WEEK_DAYS.find((d) => d.code === todayCode)?.label || todayCode;
  const todaySlots = useMemo(() => {
    return filteredSlots
      .map(normalizeSlotFields)
      .filter((n) => n.dayCode === todayCode)
      .sort((a, b) => a.periodNumber - b.periodNumber);
  }, [filteredSlots, todayCode]);

  if (isMbaPg || isMcaPg) {
    return (
      <PgTimetableView
        key={`stu-pg-tt-${isMbaPg ? 'MBA' : 'MCA'}`}
        programme={isMbaPg ? 'MBA' : 'MCA'}
        role="STUDENT"
        readOnly
      />
    );
  }

  if (loading && slots.length === 0) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-16 flex flex-col items-center justify-center gap-3 max-w-7xl mx-auto my-6">
        <Loader2 className="w-7 h-7 text-[#085447] animate-spin" />
        <span className="text-xs font-semibold text-slate-500">Loading your class timetable...</span>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-5 py-4 space-y-5 pb-12 text-slate-800">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:hidden">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#085447]">
            {classInfo?.name || 'Enrolled Class'}
            {classInfo?.academic_year ? ` · ${classInfo.academic_year}` : ''}
          </p>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Class Timetable
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Weekly schedule for your enrolled academic class and registered electives.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={loadTimetable}
            disabled={loading}
            className="px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-bold text-slate-700 flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-slate-500" />
            <span>Print</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs font-semibold text-rose-800">
          {error}
        </div>
      )}

      {/* Today's Periods Strip */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-[#085447]" />
              Today&apos;s Classes ({todayLabel})
            </h2>
            <p className="text-[11px] text-slate-500">Live schedule synced from department timetable</p>
          </div>
          <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold">
            {todaySlots.length} {todaySlots.length === 1 ? 'period' : 'periods'}
          </span>
        </div>

        {todaySlots.length === 0 ? (
          <p className="py-5 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
            No classes scheduled on {todayLabel}.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-3">
            {todaySlots.map((item) => {
              const tone = getSlotTone(item.subjectCode || item.subjectName);
              return (
                <div
                  key={`st-today-${item.id}`}
                  className={`rounded-2xl border ${tone.border} ${tone.bg} p-3.5 flex flex-col justify-between min-h-[124px]`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-bold ${tone.codeBg}`}>
                        {item.subjectCode || `P${item.periodNumber}`}
                      </span>
                      <span className="text-[10px] font-mono font-bold text-slate-600">
                        P{item.periodNumber} · {item.timeRange}
                      </span>
                    </div>
                    <p className="text-xs font-bold text-slate-900 leading-snug line-clamp-2">
                      {item.subjectName}
                    </p>
                  </div>
                  <div className="pt-2 border-t border-black/5 space-y-1 text-[10.5px] text-slate-700">
                    {item.teacherName && (
                      <div className="flex items-center gap-1 font-medium truncate">
                        <User className="w-3 h-3 text-slate-400 shrink-0" />
                        <span className="truncate">{item.teacherName}</span>
                      </div>
                    )}
                    {item.classroom && (
                      <div className="flex items-center gap-1 font-mono font-bold text-slate-700 truncate">
                        <MapPin className="w-3 h-3 text-[#085447] shrink-0" />
                        <span>{item.classroom}</span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Filters & Square-Box Weekly Grid */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search subject, faculty, room..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-[#085447]"
              />
            </div>

            {semesterOptions.length > 0 && (
              <select
                value={selectedSemester}
                onChange={(e) => setSelectedSemester(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none focus:border-[#085447] cursor-pointer"
              >
                <option value="ALL">All Semesters</option>
                {semesterOptions.map((sem) => (
                  <option key={sem} value={String(sem)}>
                    Semester {sem}
                  </option>
                ))}
              </select>
            )}

            <select
              value={selectedDay}
              onChange={(e) => setSelectedDay(e.target.value)}
              className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none focus:border-[#085447] cursor-pointer"
            >
              <option value="ALL">Full Week</option>
              {WEEK_DAYS.slice(0, 5).map((d) => (
                <option key={d.code} value={d.code}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>

          <span className="text-xs font-semibold text-slate-500">
            {filteredSlots.length} scheduled {filteredSlots.length === 1 ? 'period' : 'periods'}
          </span>
        </div>

        <SquareTimetableGrid
          slots={filteredSlots}
          periods={periods}
          selectedDay={selectedDay}
          onSelectDay={(dayCode) => setSelectedDay((prev) => (prev === dayCode ? 'ALL' : dayCode))}
          showTeacher={true}
          showClassLabel={false}
          emptyLabel="No Period"
        />
      </div>
    </div>
  );
}
