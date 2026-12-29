import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  AlertCircle,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  Edit3,
  Layers,
  Loader2,
  Lock,
  MapPin,
  Plus,
  Printer,
  RefreshCw,
  Share2,
  Star,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import mbaBasketService from '../../../api/pg/mbaBasketService';
import mcaBasketService from '../../../api/pg/mcaBasketService';

const CATEGORY_OPTIONS = [
  'CORE',
  'COMMON',
  'MAJOR',
  'MINOR',
  'PRACTICAL',
  'ELECTIVE',
  'INTERNSHIP',
  'PROJECT',
  'SEMINAR',
  'MOOC',
];

const CATEGORY_BADGES = {
  CORE: 'bg-emerald-50 text-[#085447] border-emerald-200',
  COMMON: 'bg-emerald-50 text-[#085447] border-emerald-200',
  MAJOR: 'bg-teal-50 text-teal-800 border-teal-200',
  MINOR: 'bg-amber-50 text-amber-800 border-amber-200',
  PRACTICAL: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  ELECTIVE: 'bg-sky-50 text-sky-800 border-sky-200',
  INTERNSHIP: 'bg-purple-50 text-purple-800 border-purple-200',
  PROJECT: 'bg-emerald-100/80 text-[#085447] border-emerald-300',
  SEMINAR: 'bg-fuchsia-50 text-fuchsia-800 border-fuchsia-200',
  MOOC: 'bg-slate-100 text-slate-700 border-slate-200',
};

const ROLE_SUBTITLES = {
  HOD: 'Create, edit, and synchronize periods with single or Mix shared faculty.',
  PRINCIPAL: 'Read-only institutional oversight scoped by PG batch and semester.',
  CLASS_TEACHER: 'Read-only weekly schedule for your assigned PG class cohort.',
  SUBJECT_TEACHER: 'Your personal PG teaching schedule (includes Mix/shared classes).',
  STUDENT: 'Your live weekly PG class schedule synced from the department.',
  PARENT: "Your ward's live weekly PG schedule synced from the department.",
};

const getTodayDayCode = () => {
  const map = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const code = map[new Date().getDay()];
  return ['MON', 'TUE', 'WED', 'THU', 'FRI'].includes(code) ? code : 'MON';
};

const addMinutesToHHMM = (hhmm, mins = 55) => {
  if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return '';
  const [h, m] = hhmm.split(':').map(Number);
  const total = Math.min(23 * 60 + 55, h * 60 + m + mins);
  const nh = String(Math.floor(total / 60)).padStart(2, '0');
  const nm = String(total % 60).padStart(2, '0');
  return `${nh}:${nm}`;
};

/**
 * Isolated PG Timetable component shared strictly across PG MBA & PG MCA contexts.
 * Talks exclusively to /api/pg/mba/timetable/ or /api/pg/mca/timetable/.
 */
export default function PgTimetableView({
  programme = 'MBA',
  role = 'HOD',
  studentId = null,
  readOnly = false,
}) {
  const normProg = String(programme || 'MBA').toUpperCase() === 'MCA' ? 'MCA' : 'MBA';
  const normRole = String(role || 'HOD').toUpperCase();
  const service = normProg === 'MCA' ? mcaBasketService : mbaBasketService;

  const [selectedBatch, setSelectedBatch] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);
  const [data, setData] = useState(null);

  const [viewMode, setViewMode] = useState('GRID'); // GRID | DAY
  const [activeDay, setActiveDay] = useState(getTodayDayCode);
  const [extraPeriodsByContext, setExtraPeriodsByContext] = useState({});

  // HOD Slot Editor Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState('');
  const [slotForm, setSlotForm] = useState({
    slotId: null,
    dayOfWeek: 'MON',
    periodNumber: 1,
    startTime: '09:30',
    endTime: '10:25',
    subjectId: '',
    paperCategory: 'CORE',
    isMix: false,
    teacherIds: [],
    primaryTeacherId: '',
    room: '',
    notes: '',
    replacePeriod: true,
  });

  const refreshTimetable = useCallback(() => {
    setReloadTick((t) => t + 1);
  }, []);

  useEffect(() => {
    let active = true;
    const params = {};
    if (selectedBatch) params.batch = selectedBatch;
    if (selectedSemester) params.semester = selectedSemester;
    if (normRole === 'CLASS_TEACHER') params.scope = 'class_teacher';
    if (normRole === 'SUBJECT_TEACHER') params.scope = 'subject_teacher';
    if (normRole === 'PARENT' && studentId) params.student_id = studentId;

    Promise.resolve()
      .then(() => {
        if (!active) return null;
        setLoading(true);
        setError('');
        return service.getTimetable(params);
      })
      .then((res) => {
        if (!active || !res) return;
        setData(res);
        if (!selectedBatch && res.selected_batch) {
          setSelectedBatch(String(res.selected_batch));
        }
        if (!selectedSemester && res.selected_semester) {
          setSelectedSemester(String(res.selected_semester));
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err?.response?.data?.detail ||
            err?.message ||
            `Unable to load PG ${normProg} timetable.`
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [normProg, normRole, studentId, selectedBatch, selectedSemester, reloadTick, service]);

  const canEdit = Boolean(data?.permissions?.can_edit) && !readOnly;
  const availableBatches = useMemo(
    () => (Array.isArray(data?.available_batches) ? data.available_batches : []),
    [data]
  );
  const enabledSemesters = useMemo(
    () =>
      Array.isArray(data?.enabled_semesters) && data.enabled_semesters.length > 0
        ? data.enabled_semesters.map(Number)
        : [1, 2, 3, 4],
    [data]
  );
  const days = useMemo(
    () =>
      Array.isArray(data?.days) && data.days.length > 0
        ? data.days
        : [
            { code: 'MON', label: 'Monday', short: 'Mon' },
            { code: 'TUE', label: 'Tuesday', short: 'Tue' },
            { code: 'WED', label: 'Wednesday', short: 'Wed' },
            { code: 'THU', label: 'Thursday', short: 'Thu' },
            { code: 'FRI', label: 'Friday', short: 'Fri' },
          ],
    [data]
  );
  const contextKey = `${data?.selected_batch || selectedBatch || ''}::${
    data?.selected_semester || selectedSemester || ''
  }`;

  const periods = useMemo(() => {
    const raw = Array.isArray(data?.periods) ? data.periods : [];
    const byNum = new Map();
    raw
      .filter((p) => !p.is_break)
      .forEach((p) => {
        byNum.set(Number(p.period_number), { ...p });
      });
    const localExtras = extraPeriodsByContext[contextKey] || [];
    localExtras.forEach((ep) => {
      const pNum = Number(ep.period_number);
      if (!byNum.has(pNum)) {
        byNum.set(pNum, { ...ep, is_extra: true });
      }
    });
    return Array.from(byNum.values()).sort((a, b) => a.period_number - b.period_number);
  }, [data, extraPeriodsByContext, contextKey]);
  const slots = useMemo(() => (Array.isArray(data?.slots) ? data.slots : []), [data]);
  const availableSubjects = useMemo(
    () => (Array.isArray(data?.available_subjects) ? data.available_subjects : []),
    [data]
  );
  const teachers = useMemo(
    () => (Array.isArray(data?.teachers) ? data.teachers : []),
    [data]
  );

  const slotsByCell = useMemo(() => {
    const map = {};
    slots.forEach((s) => {
      const key = `${s.day_of_week}::${s.period_number}`;
      if (!map[key]) map[key] = [];
      map[key].push(s);
    });
    return map;
  }, [slots]);

  const todayCode = getTodayDayCode();
  const todayLabel = days.find((d) => d.code === todayCode)?.label || 'Today';
  const todaySlots = useMemo(
    () =>
      slots
        .filter((s) => s.day_of_week === todayCode)
        .sort((a, b) => a.period_number - b.period_number),
    [slots, todayCode]
  );

  const activeDaySlots = useMemo(
    () =>
      slots
        .filter((s) => s.day_of_week === activeDay)
        .sort((a, b) => a.period_number - b.period_number),
    [slots, activeDay]
  );

  const openCreateModal = (dayCode, periodNumber, { parallelElective = false, timeOverride = null } = {}) => {
    if (!canEdit) return;
    const firstSub = availableSubjects[0] || null;
    const initTeachers = Array.isArray(firstSub?.teacher_ids)
      ? firstSub.teacher_ids.map(String)
      : [];
    const initPrimary = firstSub?.primary_teacher_id
      ? String(firstSub.primary_teacher_id)
      : initTeachers[0] || '';
    const matchedPeriod = periods.find((p) => Number(p.period_number) === Number(periodNumber));
    setModalError('');
    setSlotForm({
      slotId: null,
      dayOfWeek: dayCode,
      periodNumber,
      startTime: timeOverride?.start_time || matchedPeriod?.start_time || '09:30',
      endTime: timeOverride?.end_time || matchedPeriod?.end_time || '10:25',
      subjectId: firstSub ? String(firstSub.subject_id) : '',
      paperCategory: firstSub?.paper_category || 'CORE',
      isMix: initTeachers.length > 1 || Boolean(firstSub?.is_shared),
      teacherIds: initTeachers,
      primaryTeacherId: initPrimary,
      room: '',
      notes: '',
      replacePeriod: !parallelElective,
    });
    setModalOpen(true);
  };

  const openEditModal = (slot) => {
    if (!canEdit || !slot) return;
    const tIds = Array.isArray(slot.teacher_ids) ? slot.teacher_ids.map(String) : [];
    const matchedPeriod = periods.find((p) => Number(p.period_number) === Number(slot.period_number));
    setModalError('');
    setSlotForm({
      slotId: slot.id,
      dayOfWeek: slot.day_of_week,
      periodNumber: slot.period_number,
      startTime: slot.start_time || matchedPeriod?.start_time || '09:30',
      endTime: slot.end_time || matchedPeriod?.end_time || '10:25',
      subjectId: String(slot.subject_id),
      paperCategory: slot.paper_category || 'CORE',
      isMix: tIds.length > 1 || Boolean(slot.is_shared),
      teacherIds: tIds,
      primaryTeacherId: slot.primary_teacher_id ? String(slot.primary_teacher_id) : tIds[0] || '',
      room: slot.room || '',
      notes: slot.notes || '',
      replacePeriod: false,
    });
    setModalOpen(true);
  };

  const handleAddExtraPeriod = () => {
    if (!canEdit) return;
    const maxP = periods.reduce((acc, p) => Math.max(acc, Number(p.period_number) || 0), 6);
    const nextNum = maxP + 1;
    const prevP = periods.find((p) => Number(p.period_number) === maxP);
    const defaultStart = prevP?.end_time || '16:15';
    const defaultEnd = addMinutesToHHMM(defaultStart, 50) || '17:05';
    const newPeriodObj = {
      period_number: nextNum,
      name: `Period ${nextNum}`,
      start_time: defaultStart,
      end_time: defaultEnd,
      is_break: false,
      is_extra: true,
    };
    setExtraPeriodsByContext((prev) => {
      const existing = prev[contextKey] || [];
      if (existing.some((x) => Number(x.period_number) === nextNum)) return prev;
      return {
        ...prev,
        [contextKey]: [...existing, newPeriodObj],
      };
    });
    openCreateModal(viewMode === 'DAY' ? activeDay : 'MON', nextNum, {
      timeOverride: newPeriodObj,
    });
  };

  const handleRemoveExtraPeriod = async (periodNumber) => {
    if (!canEdit || Number(periodNumber) <= 6) return;
    const hasSavedSlots = slots.some((s) => Number(s.period_number) === Number(periodNumber));
    if (
      hasSavedSlots &&
      !window.confirm(
        `Remove Period ${periodNumber} and clear all saved slots in Period ${periodNumber}?`
      )
    ) {
      return;
    }

    setExtraPeriodsByContext((prev) => ({
      ...prev,
      [contextKey]: (prev[contextKey] || []).filter(
        (ep) => Number(ep.period_number) !== Number(periodNumber)
      ),
    }));

    if (hasSavedSlots) {
      try {
        setNotice(null);
        const res = await service.deleteTimetableSlot({
          batch: data?.selected_batch || selectedBatch,
          semester: Number(data?.selected_semester || selectedSemester || 1),
          period_number: Number(periodNumber),
        });
        setNotice({
          type: 'success',
          text: res?.detail || `Period ${periodNumber} removed.`,
        });
        refreshTimetable();
      } catch (err) {
        setNotice({
          type: 'error',
          text: err?.response?.data?.detail || `Failed to remove Period ${periodNumber}.`,
        });
      }
    }
  };

  const handleSubjectPick = (subId) => {
    const picked = availableSubjects.find((s) => String(s.subject_id) === String(subId));
    const tIds = Array.isArray(picked?.teacher_ids) ? picked.teacher_ids.map(String) : [];
    const priId = picked?.primary_teacher_id ? String(picked.primary_teacher_id) : tIds[0] || '';
    setSlotForm((prev) => ({
      ...prev,
      subjectId: subId,
      paperCategory: picked?.paper_category || prev.paperCategory,
      isMix: tIds.length > 1 || Boolean(picked?.is_shared),
      teacherIds: tIds,
      primaryTeacherId: priId,
    }));
  };

  const handleToggleMixTeacher = (tid) => {
    const key = String(tid);
    setSlotForm((prev) => {
      const exists = prev.teacherIds.includes(key);
      const nextIds = exists
        ? prev.teacherIds.filter((id) => id !== key)
        : [...prev.teacherIds, key];
      let nextPrimary = prev.primaryTeacherId;
      if (!nextIds.includes(nextPrimary)) {
        nextPrimary = nextIds[0] || '';
      }
      return { ...prev, teacherIds: nextIds, primaryTeacherId: nextPrimary };
    });
  };

  const handleSaveSlot = async (e) => {
    e.preventDefault();
    if (!canEdit) return;
    if (!slotForm.subjectId) {
      setModalError('Select a configured PG subject first.');
      return;
    }

    if (slotForm.startTime && slotForm.endTime && slotForm.startTime >= slotForm.endTime) {
      setModalError('End time must be strictly after start time.');
      return;
    }

    const effTeacherIds = slotForm.teacherIds
      .map((id) => Number(id))
      .filter((n) => Number.isInteger(n) && n > 0);
    const effPrimaryId =
      slotForm.primaryTeacherId && effTeacherIds.includes(Number(slotForm.primaryTeacherId))
        ? Number(slotForm.primaryTeacherId)
        : effTeacherIds[0] || null;

    try {
      setSaving(true);
      setModalError('');
      const res = await service.saveTimetableSlot({
        batch: data?.selected_batch || selectedBatch,
        semester: Number(data?.selected_semester || selectedSemester || 1),
        slot_id: slotForm.slotId || undefined,
        day_of_week: slotForm.dayOfWeek,
        period_number: Number(slotForm.periodNumber),
        start_time: slotForm.startTime || undefined,
        end_time: slotForm.endTime || undefined,
        subject_id: Number(slotForm.subjectId),
        paper_category: slotForm.paperCategory,
        teacher_ids: effTeacherIds,
        primary_teacher_id: effPrimaryId,
        room: slotForm.room.trim(),
        notes: slotForm.notes.trim(),
        replace_period: Boolean(slotForm.replacePeriod),
      });
      setExtraPeriodsByContext((prev) => {
        const list = prev[contextKey] || [];
        if (!list.some((x) => Number(x.period_number) === Number(slotForm.periodNumber))) {
          return prev;
        }
        return {
          ...prev,
          [contextKey]: list.map((x) =>
            Number(x.period_number) === Number(slotForm.periodNumber)
              ? {
                  ...x,
                  start_time: slotForm.startTime || x.start_time,
                  end_time: slotForm.endTime || x.end_time,
                }
              : x
          ),
        };
      });
      setModalOpen(false);
      setNotice({
        type: 'success',
        text: res?.detail || `PG ${normProg} timetable period saved.`,
      });
      refreshTimetable();
    } catch (err) {
      setModalError(
        err?.response?.data?.detail ||
          err?.message ||
          'Failed to save PG timetable period.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSlot = async (slot) => {
    if (!canEdit || !slot?.id) return;
    if (
      !window.confirm(
        `Remove ${slot.subject_code} (${slot.day_of_week} P${slot.period_number}) from the PG ${normProg} timetable?`
      )
    ) {
      return;
    }
    try {
      setNotice(null);
      const res = await service.deleteTimetableSlot({ slot_id: slot.id });
      setNotice({
        type: 'success',
        text: res?.detail || 'Timetable slot removed.',
      });
      refreshTimetable();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err?.response?.data?.detail || 'Failed to remove slot.',
      });
    }
  };

  if (loading && !data) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-14 flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-7 h-7 animate-spin text-[#085447]" />
        <p className="text-xs font-semibold text-slate-500">
          Loading isolated PG {normProg} timetable...
        </p>
      </div>
    );
  }

  const activeSemNum = Number(data?.selected_semester || selectedSemester || 1);
  const canAddParallelElective =
    normProg === 'MBA' && activeSemNum >= 3 && canEdit;

  return (
    <div className="space-y-4 pb-12 max-w-[1440px] mx-auto text-slate-800">
      {/* Emerald Header Banner */}
      <div className="bg-gradient-to-r from-[#085447] via-[#0c695a] to-[#107b70] rounded-2xl p-5 sm:p-6 text-white shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4 print:hidden">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-emerald-100">
            <Calendar className="w-3.5 h-3.5" />
            <span>
              PG {normProg} Isolated Timetable · {data?.department?.code || normProg}
            </span>
            {!canEdit && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/15 text-white text-[10px]">
                <Lock className="w-3 h-3" /> Read-Only
              </span>
            )}
          </div>
          <h1 className="text-xl sm:text-2xl font-black tracking-tight">
            {normProg} Semester {activeSemNum} Timetable
          </h1>
          <p className="text-xs sm:text-sm text-emerald-100/90 max-w-2xl">
            {ROLE_SUBTITLES[normRole] || ROLE_SUBTITLES.STUDENT}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto">
          {canEdit && (
            <button
              type="button"
              onClick={handleAddExtraPeriod}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold shadow-xs cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Period
            </button>
          )}
          <div className="flex items-center bg-white/10 border border-white/15 rounded-xl p-0.5 text-xs font-bold">
            <button
              type="button"
              onClick={() => setViewMode('GRID')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                viewMode === 'GRID'
                  ? 'bg-white text-[#085447] shadow-2xs'
                  : 'text-emerald-100 hover:text-white'
              }`}
            >
              Week Grid
            </button>
            <button
              type="button"
              onClick={() => setViewMode('DAY')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                viewMode === 'DAY'
                  ? 'bg-white text-[#085447] shadow-2xs'
                  : 'text-emerald-100 hover:text-white'
              }`}
            >
              Day View
            </button>
          </div>
          <button
            type="button"
            onClick={refreshTimetable}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold border border-white/15 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white text-[#085447] hover:bg-emerald-50 text-xs font-bold cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
        </div>
      </div>

      {/* Filter Bar (Strictly scoped to PG Batch & Semester 1-4) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              PG {normProg} Batch
            </label>
            <select
              value={String(data?.selected_batch || selectedBatch || '')}
              onChange={(e) => {
                setSelectedBatch(e.target.value);
                setNotice(null);
              }}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 outline-none focus:border-[#085447]"
            >
              {availableBatches.length === 0 ? (
                <option value="">No active PG batch</option>
              ) : (
                availableBatches.map((b) => (
                  <option key={String(b.id)} value={String(b.name)}>
                    {b.name}
                    {b.is_current ? ' (Current)' : ''}
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Semester
            </label>
            <div className="flex flex-wrap items-center gap-1">
              {enabledSemesters.map((sem) => {
                const isActive = Number(sem) === activeSemNum;
                return (
                  <button
                    key={sem}
                    type="button"
                    onClick={() => {
                      setSelectedSemester(String(sem));
                      setNotice(null);
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                      isActive
                        ? 'bg-[#085447] text-white border-[#085447]'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    Sem {sem}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
          <span className="px-2.5 py-1 rounded-lg bg-slate-100 font-bold text-slate-700">
            {slots.length} Scheduled {slots.length === 1 ? 'Slot' : 'Slots'}
          </span>
          {data?.student_filter_applied && (
            <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-[#085447] border border-emerald-200 font-bold">
              {data.selected_track_name
                ? `Track: ${data.selected_track_name} · Registered Electives Only`
                : 'Filtered to Registered Courses'}
            </span>
          )}
          {normProg === 'MCA' && (normRole === 'STUDENT' || normRole === 'PARENT') && (
            <span className="px-2.5 py-1 rounded-lg bg-teal-50 text-[#085447] border border-teal-200 font-bold">
              Full MCA Batch Timetable
            </span>
          )}
        </div>
      </div>

      {/* Status / Error / Notice Banners */}
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </span>
          <button
            type="button"
            onClick={refreshTimetable}
            className="px-3 py-1 rounded-lg bg-rose-600 text-white font-bold cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {notice && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-bold flex items-center justify-between gap-2 ${
            notice.type === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {notice.text}
          </span>
          <button type="button" onClick={() => setNotice(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {normProg === 'MBA' &&
        (normRole === 'STUDENT' || normRole === 'PARENT') &&
        activeSemNum >= 3 &&
        data?.registration_status === 'PENDING' && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-900 flex items-center gap-2">
            <Layers className="w-4 h-4 shrink-0" />
            Specialization Major/Minor registration is pending for Semester {activeSemNum}. Only Common/Core periods are shown until course registration is saved.
          </div>
        )}

      {/* Today's Classes Strip */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <Clock className="w-4 h-4 text-[#085447]" />
            Today&apos;s Classes ({todayLabel})
          </h2>
          <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-[#085447] border border-emerald-200 text-[11px] font-bold">
            {todaySlots.length} {todaySlots.length === 1 ? 'period' : 'periods'}
          </span>
        </div>

        {todaySlots.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
            No PG {normProg} classes scheduled on {todayLabel}.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-3">
            {todaySlots.map((sl) => (
              <div
                key={`today-${sl.id}`}
                className="rounded-2xl border border-emerald-200/80 bg-emerald-50/50 p-3 flex flex-col justify-between gap-2"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${
                        CATEGORY_BADGES[sl.paper_category] || CATEGORY_BADGES.CORE
                      }`}
                    >
                      {sl.paper_category} · {sl.subject_code}
                    </span>
                    <span className="text-[10px] font-mono font-bold text-slate-600">
                      P{sl.period_number} ({sl.time_range})
                    </span>
                  </div>
                  <p className="text-xs font-bold text-slate-900 leading-snug line-clamp-2">
                    {sl.subject_name}
                  </p>
                </div>
                <div className="pt-2 border-t border-emerald-900/10 space-y-1 text-[10.5px] text-slate-700">
                  {sl.teacher_name && (
                    <div className="flex items-center gap-1 truncate">
                      {sl.is_shared ? (
                        <Share2 className="w-3 h-3 text-[#085447] shrink-0" />
                      ) : (
                        <User className="w-3 h-3 text-slate-400 shrink-0" />
                      )}
                      <span className="truncate font-medium">{sl.teacher_name}</span>
                    </div>
                  )}
                  {sl.room && (
                    <div className="flex items-center gap-1 font-mono font-bold text-slate-700">
                      <MapPin className="w-3 h-3 text-[#085447] shrink-0" />
                      <span>{sl.room}</span>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Day View (Mobile-First Cards) OR Weekly Horizontal Matrix Grid */}
      {viewMode === 'DAY' ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {days.map((d) => (
              <button
                key={d.code}
                type="button"
                onClick={() => setActiveDay(d.code)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border transition whitespace-nowrap cursor-pointer ${
                  activeDay === d.code
                    ? 'bg-[#085447] text-white border-[#085447]'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {d.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {periods.map((p) => {
              const cellSlots = activeDaySlots.filter(
                (s) => Number(s.period_number) === Number(p.period_number)
              );
              return (
                <div
                  key={`day-p-${p.period_number}`}
                  className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs font-extrabold text-[#085447]">{p.name}</p>
                      <p className="text-[10.5px] font-mono text-slate-500">
                        {p.start_time} – {p.end_time}
                      </p>
                    </div>
                    {canEdit && (
                      <div className="flex items-center gap-1">
                        {Number(p.period_number) > 6 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveExtraPeriod(p.period_number)}
                            title={`Remove extra Period ${p.period_number}`}
                            className="p-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            openCreateModal(activeDay, p.period_number, {
                              parallelElective: canAddParallelElective && cellSlots.length > 0,
                              timeOverride: p,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#085447] text-white text-[10.5px] font-bold cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          {cellSlots.length > 0 && canAddParallelElective ? 'Parallel' : 'Assign'}
                        </button>
                      </div>
                    )}
                  </div>

                  {cellSlots.length === 0 ? (
                    <p className="text-[11px] text-slate-400 italic py-2">Free period</p>
                  ) : (
                    <div className="space-y-2">
                      {cellSlots.map((sl) => (
                        <SlotCard
                          key={sl.id}
                          slot={sl}
                          canEdit={canEdit}
                          onEdit={() => openEditModal(sl)}
                          onDelete={() => handleDeleteSlot(sl)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-left">
              <thead>
                <tr className="bg-[#085447] text-white">
                  <th className="py-3 px-3.5 text-xs font-extrabold uppercase tracking-wider w-28 border-r border-white/10">
                    Day
                  </th>
                  {periods.map((p) => (
                    <th
                      key={`hdr-p-${p.period_number}`}
                      className="py-2.5 px-3 text-xs font-bold border-r border-white/10 last:border-r-0 min-w-[165px]"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span>{p.name || `Period ${p.period_number}`}</span>
                        {canEdit && Number(p.period_number) > 6 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveExtraPeriod(p.period_number)}
                            title={`Remove Period ${p.period_number}`}
                            className="p-1 rounded-md bg-white/10 hover:bg-rose-500 text-emerald-100 hover:text-white transition cursor-pointer print:hidden"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                      {p.start_time && p.end_time && (
                        <p className="text-[10px] font-mono text-emerald-100/90 font-normal mt-0.5">
                          {p.start_time} – {p.end_time}
                        </p>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {days.map((d) => (
                  <tr key={d.code} className="align-top">
                    <td className="py-3 px-3.5 bg-slate-50/90 border-r border-slate-200 font-extrabold text-xs text-slate-800">
                      <p>{d.label}</p>
                      <p className="text-[10px] font-mono text-slate-400 mt-0.5">{d.code}</p>
                    </td>
                    {periods.map((p) => {
                      const cellKey = `${d.code}::${p.period_number}`;
                      const cellSlots = slotsByCell[cellKey] || [];
                      return (
                        <td
                          key={cellKey}
                          className="p-2 border-r border-slate-200 last:border-r-0 bg-white align-top"
                        >
                          <div className="space-y-1.5 min-h-[82px]">
                            {cellSlots.map((sl) => (
                              <SlotCard
                                key={sl.id}
                                slot={sl}
                                canEdit={canEdit}
                                onEdit={() => openEditModal(sl)}
                                onDelete={() => handleDeleteSlot(sl)}
                              />
                            ))}

                            {canEdit && cellSlots.length === 0 && (
                              <button
                                type="button"
                                onClick={() => openCreateModal(d.code, p.period_number)}
                                className="w-full h-[78px] rounded-xl border border-dashed border-slate-200 hover:border-[#085447] hover:bg-emerald-50/40 text-slate-400 hover:text-[#085447] text-[11px] font-semibold flex items-center justify-center gap-1 transition cursor-pointer print:hidden"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                Assign
                              </button>
                            )}

                            {canAddParallelElective && cellSlots.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  openCreateModal(d.code, p.period_number, {
                                    parallelElective: true,
                                  })
                                }
                                className="w-full py-1 rounded-lg border border-dashed border-teal-200 hover:border-[#085447] text-[10px] font-bold text-[#085447] hover:bg-teal-50/60 flex items-center justify-center gap-1 cursor-pointer print:hidden"
                              >
                                <Plus className="w-3 h-3" />
                                Add Elective Track
                              </button>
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
        </div>
      )}

      {/* HOD Create / Edit PG Timetable Slot Modal */}
      {modalOpen && canEdit && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !saving && setModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#085447] text-white px-5 py-3.5 flex items-center justify-between shrink-0">
              <div>
                <p className="text-[10.5px] uppercase tracking-wider text-emerald-200 font-bold">
                  PG {normProg} · Sem {activeSemNum} · {slotForm.dayOfWeek} Period {slotForm.periodNumber}
                </p>
                <h3 className="text-sm font-extrabold">
                  {slotForm.slotId ? 'Edit Scheduled Period' : 'Schedule PG Period'}
                </h3>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-lg hover:bg-white/15"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSlot} className="p-5 space-y-4 overflow-y-auto text-xs">
              {modalError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-semibold">
                  {modalError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Day</label>
                  <select
                    value={slotForm.dayOfWeek}
                    onChange={(e) =>
                      setSlotForm((prev) => ({ ...prev, dayOfWeek: e.target.value }))
                    }
                    disabled={Boolean(slotForm.slotId)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-semibold text-slate-900 disabled:opacity-60 outline-none focus:border-[#085447]"
                  >
                    {days.map((d) => (
                      <option key={d.code} value={d.code}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Start Time</label>
                  <input
                    type="time"
                    value={slotForm.startTime}
                    onChange={(e) =>
                      setSlotForm((prev) => ({ ...prev, startTime: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-semibold text-slate-900 outline-none focus:border-[#085447]"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">End Time</label>
                  <input
                    type="time"
                    value={slotForm.endTime}
                    onChange={(e) =>
                      setSlotForm((prev) => ({ ...prev, endTime: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-semibold text-slate-900 outline-none focus:border-[#085447]"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Configured Subject ({normProg} Sem {activeSemNum}) *
                </label>
                {availableSubjects.length === 0 ? (
                  <p className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 font-semibold">
                    No subjects configured yet for this PG batch &amp; semester. Configure Department Basket first.
                  </p>
                ) : (
                  <select
                    value={slotForm.subjectId}
                    onChange={(e) => handleSubjectPick(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-semibold text-slate-900 outline-none focus:border-[#085447]"
                  >
                    <option value="">-- Select Subject --</option>
                    {availableSubjects.map((s) => (
                      <option key={String(s.subject_id)} value={String(s.subject_id)}>
                        [{s.paper_category}] {s.code} — {s.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Category</label>
                  <select
                    value={slotForm.paperCategory}
                    onChange={(e) =>
                      setSlotForm((prev) => ({ ...prev, paperCategory: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-semibold text-slate-900 outline-none focus:border-[#085447]"
                  >
                    {CATEGORY_OPTIONS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Room / Hall</label>
                  <input
                    type="text"
                    value={slotForm.room}
                    onChange={(e) => setSlotForm((prev) => ({ ...prev, room: e.target.value }))}
                    placeholder="e.g. PG-201 / Lab 2"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-semibold text-slate-900 outline-none focus:border-[#085447]"
                  />
                </div>
              </div>

              {/* Mix Shared Teaching Toggle + Faculty Picker */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-bold text-slate-800">
                    <Users className="w-4 h-4 text-[#085447]" />
                    <span>Assigned Faculty</span>
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#085447] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(slotForm.isMix)}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setSlotForm((prev) => ({
                          ...prev,
                          isMix: checked,
                          teacherIds: checked
                            ? prev.teacherIds
                            : prev.primaryTeacherId
                            ? [prev.primaryTeacherId]
                            : prev.teacherIds.slice(0, 1),
                        }));
                      }}
                    />
                    Mix (Shared Teachers)
                  </label>
                </div>

                {!slotForm.isMix ? (
                  <select
                    value={slotForm.primaryTeacherId || slotForm.teacherIds[0] || ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSlotForm((prev) => ({
                        ...prev,
                        teacherIds: val ? [val] : [],
                        primaryTeacherId: val,
                      }));
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-semibold text-slate-900 outline-none focus:border-[#085447]"
                  >
                    <option value="">-- Unassigned / Select Faculty --</option>
                    {teachers.map((t) => (
                      <option key={String(t.id)} value={String(t.id)}>
                        {t.name}
                        {t.is_cross_dept && t.department_code ? ` (${t.department_code})` : ''}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                    {teachers.map((t) => {
                      const tid = String(t.id);
                      const checked = slotForm.teacherIds.includes(tid);
                      const isPrimary = slotForm.primaryTeacherId === tid;
                      return (
                        <div
                          key={tid}
                          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border ${
                            checked
                              ? 'bg-emerald-50/70 border-emerald-200'
                              : 'bg-white border-slate-200'
                          }`}
                        >
                          <label className="flex items-center gap-2 font-semibold text-slate-800 cursor-pointer flex-1 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleToggleMixTeacher(tid)}
                            />
                            <span className="truncate">{t.name}</span>
                            {t.is_cross_dept && t.department_code && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                                {t.department_code}
                              </span>
                            )}
                          </label>
                          {checked && (
                            <button
                              type="button"
                              onClick={() =>
                                setSlotForm((prev) => ({ ...prev, primaryTeacherId: tid }))
                              }
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border cursor-pointer ${
                                isPrimary
                                  ? 'bg-[#085447] text-white border-[#085447]'
                                  : 'bg-white text-slate-600 border-slate-300'
                              }`}
                            >
                              <Star className="w-2.5 h-2.5" />
                              {isPrimary ? 'Primary' : 'Make Primary'}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Optional Note</label>
                <input
                  type="text"
                  value={slotForm.notes}
                  onChange={(e) => setSlotForm((prev) => ({ ...prev, notes: e.target.value }))}
                  placeholder="e.g. Finance Major Elective / Batch A Lab"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-900 outline-none focus:border-[#085447]"
                />
              </div>

              {normProg === 'MBA' && activeSemNum >= 3 && !slotForm.slotId && (
                <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(slotForm.replacePeriod)}
                    onChange={(e) =>
                      setSlotForm((prev) => ({ ...prev, replacePeriod: e.target.checked }))
                    }
                  />
                  Replace any existing subject in this period (uncheck to add parallel Major/Minor elective)
                </label>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || availableSubjects.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white font-bold disabled:opacity-50 cursor-pointer"
                >
                  {saving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <BookOpen className="w-3.5 h-3.5" />
                  )}
                  Save Period
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function SlotCard({ slot, canEdit, onEdit, onDelete }) {
  const badgeCls = CATEGORY_BADGES[slot.paper_category] || CATEGORY_BADGES.CORE;
  return (
    <div className="rounded-xl border border-emerald-200/85 bg-emerald-50/45 p-2.5 space-y-1.5 group hover:border-[#085447] transition">
      <div className="flex items-start justify-between gap-1">
        <span className={`px-1.5 py-0.5 rounded border text-[9.5px] font-extrabold ${badgeCls}`}>
          {slot.paper_category} · {slot.subject_code}
        </span>
        {canEdit && (
          <div className="flex items-center gap-1 shrink-0 print:hidden">
            <button
              type="button"
              onClick={onEdit}
              title="Edit slot"
              className="p-1 rounded-md hover:bg-white text-slate-600 hover:text-[#085447] cursor-pointer"
            >
              <Edit3 className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={onDelete}
              title="Delete slot"
              className="p-1 rounded-md hover:bg-white text-slate-500 hover:text-rose-600 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>

      <p className="text-[11.5px] font-bold text-slate-900 leading-snug">
        {slot.subject_name}
      </p>

      {Array.isArray(slot.teachers) && slot.teachers.length > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          {slot.is_shared && (
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-teal-100/80 text-[#085447] text-[9.5px] font-extrabold">
              <Share2 className="w-2.5 h-2.5" /> Mix
            </span>
          )}
          <span className="text-[10.5px] text-slate-700 font-medium leading-tight">
            {slot.teachers.map((t) => (t.is_primary && slot.is_shared ? `${t.name} (Primary)` : t.name)).join(', ')}
          </span>
        </div>
      )}

      {(slot.room || slot.notes) && (
        <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-500 pt-0.5">
          {slot.room && (
            <span className="inline-flex items-center gap-0.5 font-mono font-bold text-slate-600">
              <MapPin className="w-2.5 h-2.5 text-[#085447]" />
              {slot.room}
            </span>
          )}
          {slot.notes && <span className="truncate italic">{slot.notes}</span>}
        </div>
      )}
    </div>
  );
}
