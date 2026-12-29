import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Calendar,
  Clock,
  Printer,
  Search,
  RefreshCw,
  Loader2,
  BookOpen,
  MapPin,
  GraduationCap,
} from 'lucide-react';
import { subjectTeacherService } from '../../api/subjectTeacher';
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

export default function SubjectTeacherTimetable() {
  const { user } = useAuth();
  const [slots, setSlots] = useState([]);
  const [periods, setPeriods] = useState([]);
  const [assignedClasses, setAssignedClasses] = useState([]);
  const [subjectOptionsList, setSubjectOptionsList] = useState([]);
  const [profile, setProfile] = useState(null);
  const [selectedPgView, setSelectedPgView] = useState('AUTO'); // 'AUTO' | 'UG' | 'MBA' | 'MCA'
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Strict client-side filter state over real backend slots belonging to this teacher
  const [selectedYear, setSelectedYear] = useState('ALL');
  const [selectedSemester, setSelectedSemester] = useState('ALL');
  const [selectedClassId, setSelectedClassId] = useState('ALL');
  const [selectedDay, setSelectedDay] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const loadTimetable = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const [slotsRes, periodsRes, classDetailsRes, profileRes, subjOptsRes] = await Promise.all([
        subjectTeacherService.getMyTimetable(),
        subjectTeacherService.getTimetablePeriods(),
        subjectTeacherService.getTimetableClassDetails().catch(() => null),
        subjectTeacherService.getMyProfile().catch(() => null),
        subjectTeacherService.getSubjectOptions().catch(() => null),
      ]);
      setSlots(Array.isArray(slotsRes) ? slotsRes : slotsRes?.results || []);
      setPeriods(Array.isArray(periodsRes) ? periodsRes : periodsRes?.results || []);
      setAssignedClasses(classDetailsRes?.available_classes || []);
      setProfile(profileRes);
      setSubjectOptionsList(Array.isArray(subjOptsRes?.subjects) ? subjOptsRes.subjects : []);
    } catch (err) {
      console.error('Failed to load subject teacher timetable:', err);
      setError(err?.response?.data?.detail || 'Unable to load your teaching timetable.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTimetable();
  }, [loadTimetable]);

  const yearOptions = useMemo(() => {
    const map = new Map();
    slots.forEach((s) => {
      if (s.year_number) map.set(Number(s.year_number), s.year_display || `${s.year_number} Year`);
    });
    assignedClasses.forEach((c) => {
      if (c.year_number && !map.has(Number(c.year_number))) {
        map.set(Number(c.year_number), c.year_display || `${c.year_number} Year`);
      }
    });
    return Array.from(map.entries())
      .map(([value, label]) => ({ value: String(value), label }))
      .sort((a, b) => Number(a.value) - Number(b.value));
  }, [slots, assignedClasses]);

  const semesterOptions = useMemo(() => {
    const set = new Set();
    slots.forEach((s) => {
      if (selectedYear !== 'ALL' && String(s.year_number) !== selectedYear) return;
      if (s.semester_number) set.add(Number(s.semester_number));
    });
    assignedClasses.forEach((c) => {
      if (selectedYear !== 'ALL' && String(c.year_number) !== selectedYear) return;
      (c.semesters || []).forEach((sem) => set.add(Number(sem)));
    });
    return Array.from(set).sort((a, b) => a - b);
  }, [slots, assignedClasses, selectedYear]);

  const classOptions = useMemo(() => {
    const map = new Map();
    assignedClasses.forEach((c) => {
      if (selectedYear !== 'ALL' && String(c.year_number) !== selectedYear) return;
      map.set(String(c.id), c.name);
    });
    slots.forEach((s) => {
      if (selectedYear !== 'ALL' && String(s.year_number) !== selectedYear) return;
      if (s.academic_class && !map.has(String(s.academic_class))) {
        map.set(String(s.academic_class), s.academic_class_name || `Class ${s.academic_class}`);
      }
    });
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [slots, assignedClasses, selectedYear]);

  const filteredSlots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return slots.filter((s) => {
      if (selectedYear !== 'ALL' && String(s.year_number) !== selectedYear) return false;
      if (!matchesSemesterFilter(s, selectedSemester)) return false;
      if (selectedClassId !== 'ALL' && String(s.academic_class) !== selectedClassId) return false;
      if (q) {
        const subCode = (s.subject_code || '').toLowerCase();
        const subName = (s.subject_name || '').toLowerCase();
        const clsName = (s.academic_class_name || '').toLowerCase();
        const room = (s.classroom_number || '').toLowerCase();
        if (!subCode.includes(q) && !subName.includes(q) && !clsName.includes(q) && !room.includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [slots, selectedYear, selectedSemester, selectedClassId, searchQuery]);

  const todayCode = getTodayDayCode();
  const todayLabel = WEEK_DAYS.find((d) => d.code === todayCode)?.label || todayCode;
  const todaySlots = useMemo(() => {
    return filteredSlots
      .map(normalizeSlotFields)
      .filter((n) => n.dayCode === todayCode)
      .sort((a, b) => a.periodNumber - b.periodNumber);
  }, [filteredSlots, todayCode]);

  const uniqueSubjectsCount = useMemo(() => {
    return new Set(filteredSlots.map((s) => s.subject_id || s.subject_code).filter(Boolean)).size;
  }, [filteredSlots]);

  const pgTrackInfo = useMemo(() => {
    const hasMba =
      subjectOptionsList.some((s) => Boolean(s?.is_mba_pg) || isMbaPgContext({ contextData: s })) ||
      assignedClasses.some((c) => isMbaPgContext({ contextData: c })) ||
      isMbaPgContext({ user, contextData: profile });
    const hasMca =
      subjectOptionsList.some((s) => Boolean(s?.is_mca_pg) || isMcaPgContext({ contextData: s })) ||
      assignedClasses.some((c) => isMcaPgContext({ contextData: c })) ||
      isMcaPgContext({ user, contextData: profile });
    const hasUg =
      subjectOptionsList.some(
        (s) =>
          !s?.is_mba_pg &&
          !s?.is_mca_pg &&
          !isMbaPgContext({ contextData: s }) &&
          !isMcaPgContext({ contextData: s })
      ) || slots.length > 0;
    return { hasMba, hasMca, hasUg };
  }, [subjectOptionsList, assignedClasses, user, profile, slots.length]);

  const effectiveView = useMemo(() => {
    if (selectedPgView === 'MBA' && pgTrackInfo.hasMba) return 'MBA';
    if (selectedPgView === 'MCA' && pgTrackInfo.hasMca) return 'MCA';
    if (selectedPgView === 'UG') return 'UG';
    if (pgTrackInfo.hasMba && !pgTrackInfo.hasUg) return 'MBA';
    if (pgTrackInfo.hasMca && !pgTrackInfo.hasUg) return 'MCA';
    return 'UG';
  }, [selectedPgView, pgTrackInfo]);

  const availableScheduleTabs = useMemo(() => {
    const tabs = [];
    if (pgTrackInfo.hasUg) tabs.push({ key: 'UG', label: 'UG Schedule' });
    if (pgTrackInfo.hasMba) tabs.push({ key: 'MBA', label: 'PG MBA Schedule' });
    if (pgTrackInfo.hasMca) tabs.push({ key: 'MCA', label: 'PG MCA Schedule' });
    return tabs;
  }, [pgTrackInfo]);

  if (effectiveView === 'MBA' || effectiveView === 'MCA') {
    return (
      <div className="space-y-4 max-w-7xl mx-auto pb-12">
        {availableScheduleTabs.length > 1 && (
          <div className="bg-white rounded-2xl border border-slate-200 p-2 flex flex-wrap items-center gap-1.5 shadow-2xs">
            {availableScheduleTabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setSelectedPgView(tab.key)}
                className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer ${
                  effectiveView === tab.key
                    ? 'bg-[#085447] text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}
        <PgTimetableView
          key={`st-pg-tt-${effectiveView}`}
          programme={effectiveView}
          role="SUBJECT_TEACHER"
          readOnly
        />
      </div>
    );
  }

  if (loading && slots.length === 0) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-16 flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-7 h-7 text-[#085447] animate-spin" />
        <span className="text-xs font-semibold text-slate-500">Loading your subject timetable...</span>
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-7xl mx-auto pb-12 text-slate-800">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:hidden">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#085447]">
            {profile?.department_name || 'Faculty Schedule'} · My Assigned Subjects Only
          </p>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            My Teaching Timetable
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Displays only periods assigned to you across your allocated subjects and classes.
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

      {/* Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 print:hidden">
        <div className="bg-white rounded-xl border border-slate-200/90 p-3.5">
          <p className="text-[11px] font-semibold text-slate-500">Weekly Periods</p>
          <p className="text-2xl font-black text-slate-900 mt-1">{filteredSlots.length}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200/90 p-3.5">
          <p className="text-[11px] font-semibold text-slate-500">Assigned Subjects</p>
          <p className="text-2xl font-black text-[#085447] mt-1">{uniqueSubjectsCount}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200/90 p-3.5">
          <p className="text-[11px] font-semibold text-slate-500">Classes Taught</p>
          <p className="text-2xl font-black text-slate-900 mt-1">{classOptions.length}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200/90 p-3.5">
          <p className="text-[11px] font-semibold text-slate-500">{todayLabel} Periods</p>
          <p className="text-2xl font-black text-slate-900 mt-1">{todaySlots.length}</p>
        </div>
      </div>

      {/* Today's Periods Strip (Square Boxes) */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-[#085447]" />
              Today&apos;s Scheduled Periods ({todayLabel})
            </h2>
            <p className="text-[11px] text-slate-500">Your live classes for {todayLabel}</p>
          </div>
          <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold">
            {todaySlots.length} {todaySlots.length === 1 ? 'period' : 'periods'}
          </span>
        </div>

        {todaySlots.length === 0 ? (
          <p className="py-5 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
            No classes assigned to you on {todayLabel}.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-3">
            {todaySlots.map((item) => {
              const tone = getSlotTone(item.subjectCode || item.subjectName);
              return (
                <div
                  key={`today-${item.id}`}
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
                    {item.className && (
                      <div className="flex items-center gap-1 font-semibold truncate">
                        <GraduationCap className="w-3 h-3 text-[#085447] shrink-0" />
                        <span className="truncate">{item.className}</span>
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

      {/* Filters + Full Weekly Square-Box Grid */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 print:hidden">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search subject, class, room..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-[#085447]"
              />
            </div>

            <select
              value={selectedYear}
              onChange={(e) => {
                setSelectedYear(e.target.value);
                setSelectedSemester('ALL');
                setSelectedClassId('ALL');
              }}
              className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none focus:border-[#085447] cursor-pointer"
            >
              <option value="ALL">All Years</option>
              {yearOptions.map((y) => (
                <option key={y.value} value={y.value}>
                  {y.label}
                </option>
              ))}
            </select>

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

            <select
              value={selectedClassId}
              onChange={(e) => setSelectedClassId(e.target.value)}
              className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none focus:border-[#085447] cursor-pointer"
            >
              <option value="ALL">All Assigned Classes</option>
              {classOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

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
            Showing {filteredSlots.length} {filteredSlots.length === 1 ? 'period' : 'periods'}
          </span>
        </div>

        <SquareTimetableGrid
          slots={filteredSlots}
          periods={periods}
          selectedDay={selectedDay}
          onSelectDay={(dayCode) => setSelectedDay((prev) => (prev === dayCode ? 'ALL' : dayCode))}
          showTeacher={false}
          showClassLabel={true}
          emptyLabel="Free"
        />
      </div>
    </div>
  );
}
