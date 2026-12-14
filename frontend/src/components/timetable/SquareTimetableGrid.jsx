import React, { useMemo } from 'react';
import {
  Edit3,
  Trash2,
  Plus,
  Coffee,
} from 'lucide-react';

export const WEEK_DAYS = [
  { code: 'MON', label: 'Monday', short: 'Mon' },
  { code: 'TUE', label: 'Tuesday', short: 'Tue' },
  { code: 'WED', label: 'Wednesday', short: 'Wed' },
  { code: 'THU', label: 'Thursday', short: 'Thu' },
  { code: 'FRI', label: 'Friday', short: 'Fri' },
  { code: 'SAT', label: 'Saturday', short: 'Sat' },
];

export const DAY_NAME_TO_CODE = {
  Monday: 'MON',
  Tuesday: 'TUE',
  Wednesday: 'WED',
  Thursday: 'THU',
  Friday: 'FRI',
  Saturday: 'SAT',
  MON: 'MON',
  TUE: 'TUE',
  WED: 'WED',
  THU: 'THU',
  FRI: 'FRI',
  SAT: 'SAT',
};

const SLOT_STYLES = [
  'bg-emerald-50/70 border-emerald-200/90 hover:border-[#085447]',
  'bg-slate-50/90 border-slate-200/90 hover:border-[#085447]',
  'bg-teal-50/60 border-teal-200/80 hover:border-[#085447]',
];

export const getSlotTone = (subjectCode = '') => {
  const str = String(subjectCode || '');
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) % 997;
  }
  return SLOT_STYLES[hash % SLOT_STYLES.length];
};

const SUBJECT_TYPE_LABELS = {
  CORE: 'Core',
  MAJOR: 'Major',
  MINOR: 'Minor',
  MINOR_1: 'Minor 1',
  MINOR1: 'Minor 1',
  'MINOR 1': 'Minor 1',
  MINOR_2: 'Minor 2',
  MINOR2: 'Minor 2',
  'MINOR 2': 'Minor 2',
  MDC: 'MDC',
  MULTI: 'MDC',
  MULTIDISCIPLINARY: 'MDC',
  'MULTI-DISCIPLINARY': 'MDC',
  ELECTIVE: 'Elective',
  DES: 'DES',
  DSE: 'DSE',
  SEC: 'SEC',
  VAC: 'VAC',
  AEC: 'AEC',
  LANGUAGE: 'Second Language',
  SECOND_LANG: 'Second Language',
  'SECOND LANGUAGE': 'Second Language',
  'SECOND LANGUAGE AEC': 'Second Language',
  'ENGLISH AEC': 'AEC',
  PRACTICAL: 'Practical',
  FOUNDATION: 'Foundation',
};

export const formatSubjectTypeLabel = (rawType) => {
  const key = String(rawType || '').trim().toUpperCase();
  if (!key) return 'Core';
  if (SUBJECT_TYPE_LABELS[key]) return SUBJECT_TYPE_LABELS[key];
  return key
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
};

export const normalizeSlotFields = (slot) => {
  const pd = slot?.period_detail || (typeof slot?.period === 'object' ? slot.period : {}) || {};
  const dayCode = String(pd.day_of_week || slot?.day_of_week || '').toUpperCase().slice(0, 3);
  const periodNumber = Number(pd.period_number || slot?.period_number || 0);
  const startRaw = pd.start_time || slot?.start_time || '';
  const endRaw = pd.end_time || slot?.end_time || '';
  const startTime = typeof startRaw === 'string' ? startRaw.slice(0, 5) : '';
  const endTime = typeof endRaw === 'string' ? endRaw.slice(0, 5) : '';
  const timeRange =
    slot?.time_range ||
    (startTime && endTime ? `${startTime}–${endTime}` : periodNumber ? `P${periodNumber}` : '');
  const subjectCode = slot?.subject_code || slot?.teacher_assignment_detail?.subject_code || '';
  const subjectName =
    slot?.subject_name || slot?.teacher_assignment_detail?.subject_name || slot?.subject || 'Subject';
  const paperType =
    slot?.subject_category_display ||
    slot?.paper_type ||
    slot?.teacher_assignment_detail?.paper_type ||
    slot?.course_category ||
    (slot?.slot_type === 'BASKET_ELECTIVE' ? 'ELECTIVE' : 'CORE');
  const subjectTypeLabel = formatSubjectTypeLabel(paperType);
  const subjectCategoryUpper = slot?.subject_category_display
    ? String(slot.subject_category_display).toUpperCase()
    : subjectTypeLabel.toUpperCase();
  const teacherName = slot?.teacher_name || slot?.faculty_name || slot?.faculty || '';
  const className = slot?.academic_class_name || slot?.class_label || '';
  const classroom = slot?.classroom_number || slot?.room || '';
  const semesterNumber = slot?.semester_number || null;

  return {
    id: slot?.id ?? slot?.slot_id ?? `${dayCode}_${periodNumber}`,
    raw: slot,
    dayCode,
    periodNumber,
    startTime,
    endTime,
    timeRange,
    subjectCode,
    subjectName,
    paperType,
    subjectTypeLabel,
    subjectCategoryUpper,
    teacherName,
    className,
    classroom,
    semesterNumber,
    isCrossDept: Boolean(
      slot?.is_cross_department || slot?.teacher_assignment_detail?.is_cross_department
    ),
    deptCode:
      slot?.teacher_department_code ||
      slot?.teacher_assignment_detail?.teacher_department_code ||
      '',
    targetDeptCode: slot?.target_department_code || '',
    isSubstitute: Boolean(slot?.is_substitute || slot?.substitute_teacher),
    isLocked: Boolean(slot?.is_locked),
    isPendingApproval: Boolean(
      slot?.is_pending_approval ||
      (slot?.is_active === false && slot?.approval_status === 'PENDING')
    ),
  };
};

export const matchesSemesterFilter = (slot, selectedSemester) => {
  if (!selectedSemester || selectedSemester === 'ALL' || !slot?.semester_number) {
    return true;
  }
  const targetSem = Number(selectedSemester);
  const slotSem = Number(slot.semester_number);
  if (slotSem === targetSem) return true;
  if ((targetSem === 1 || targetSem === 2) && Number(slot.year_number) === 1 && slotSem <= 2) {
    const cat = String(
      slot?.subject_category_display || slot?.paper_type || slot?.course_category || ''
    ).toUpperCase();
    if (cat.includes('LANGUAGE') || cat === 'SECOND_LANG') {
      return true;
    }
  }
  return false;
};

export default function SquareTimetableGrid({
  slots = [],
  periods = [],
  selectedDay = 'ALL',
  onSelectDay,
  editable = false,
  onCreateSlot,
  onEditSlot,
  onDeleteSlot,
  showTeacher = true,
  showClassLabel = true,
  categoryOnly = false,
  emptyLabel = 'Free',
}) {
  // Build ordered period columns from DB PeriodDefinitions and slot data
  const periodColumns = useMemo(() => {
    const map = new Map();
    periods.forEach((p) => {
      const num = Number(p.period_number);
      if (!num || map.has(num)) return;
      map.set(num, {
        period_number: num,
        start_time: p.start_time ? String(p.start_time).slice(0, 5) : '',
        end_time: p.end_time ? String(p.end_time).slice(0, 5) : '',
        is_break: Boolean(p.is_break),
        name: p.name || `P${num}`,
      });
    });
    slots.forEach((s) => {
      const n = normalizeSlotFields(s);
      if (n.periodNumber && !map.has(n.periodNumber)) {
        map.set(n.periodNumber, {
          period_number: n.periodNumber,
          start_time: n.startTime,
          end_time: n.endTime,
          is_break: false,
          name: `P${n.periodNumber}`,
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.period_number - b.period_number);
  }, [periods, slots]);

  // Include Saturday only when Saturday periods or slots exist
  const visibleDays = useMemo(() => {
    const hasSat =
      periods.some((p) => String(p.day_of_week).toUpperCase() === 'SAT') ||
      slots.some((s) => normalizeSlotFields(s).dayCode === 'SAT');
    const base = hasSat ? WEEK_DAYS : WEEK_DAYS.slice(0, 5);
    if (selectedDay && selectedDay !== 'ALL') {
      const targetCode =
        DAY_NAME_TO_CODE[selectedDay] || String(selectedDay).toUpperCase().slice(0, 3);
      return base.filter((d) => d.code === targetCode);
    }
    return base;
  }, [periods, slots, selectedDay]);

  // Index normalized slots by day and period number while preventing duplicate cell entries
  const slotMatrix = useMemo(() => {
    const matrix = {};
    slots.forEach((s) => {
      const n = normalizeSlotFields(s);
      if (!n.dayCode || !n.periodNumber) return;
      const key = `${n.dayCode}_${n.periodNumber}`;
      if (!matrix[key]) matrix[key] = [];
      const duplicateIdx = matrix[key].findIndex(
        (existing) =>
          String(existing.id) === String(n.id) ||
          (existing.subjectCode &&
            existing.subjectCode === n.subjectCode &&
            existing.teacherName === n.teacherName &&
            existing.className === n.className)
      );
      if (duplicateIdx >= 0) {
        const existing = matrix[key][duplicateIdx];
        if ((n.isLocked && !existing.isLocked) || Number(n.raw?.id || 0) > Number(existing.raw?.id || 0)) {
          matrix[key][duplicateIdx] = n;
        }
        return;
      }
      matrix[key].push(n);
    });
    Object.keys(matrix).forEach((key) => {
      matrix[key].sort((a, b) => (b.isLocked ? 1 : 0) - (a.isLocked ? 1 : 0));
    });
    return matrix;
  }, [slots]);

  if (periodColumns.length === 0) {
    return (
      <div className="py-10 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
        No timetable periods configured yet.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Compact Single-Screen Weekly Grid */}
      <div className="hidden md:block overflow-x-auto">
        <div
          className="grid gap-1.5 min-w-[760px]"
          style={{
            gridTemplateColumns: `92px repeat(${periodColumns.length}, minmax(118px, 1fr))`,
          }}
        >
          <div className="px-2.5 py-1.5 rounded-lg bg-slate-100 border border-slate-200/80 flex items-center justify-center text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
            Day
          </div>

          {periodColumns.map((col) => (
            <div
              key={`head-${col.period_number}`}
              className="px-2 py-1.5 rounded-lg bg-slate-50 border border-slate-200/80 text-center leading-tight"
            >
              <div className="text-[10.5px] font-extrabold text-slate-800">{col.name}</div>
              {(col.start_time || col.end_time) && (
                <div className="text-[9.5px] font-mono font-semibold text-[#085447]">
                  {col.start_time}–{col.end_time}
                </div>
              )}
            </div>
          ))}

          {visibleDays.map((day) => (
            <React.Fragment key={`row-${day.code}`}>
              <button
                type="button"
                onClick={() => onSelectDay && onSelectDay(day.code)}
                className={`px-2.5 py-2 rounded-xl border text-left flex flex-col justify-center transition cursor-pointer ${
                  selectedDay === day.code
                    ? 'bg-[#085447] text-white border-[#085447]'
                    : 'bg-slate-50/80 hover:bg-emerald-50/50 text-slate-800 border-slate-200/80'
                }`}
              >
                <span className="text-[11.5px] font-extrabold leading-none">{day.short}</span>
                <span
                  className={`text-[9.5px] font-medium mt-1 leading-none ${
                    selectedDay === day.code ? 'text-emerald-200' : 'text-slate-400'
                  }`}
                >
                  {day.label}
                </span>
              </button>

              {periodColumns.map((col) => {
                const cellKey = `${day.code}_${col.period_number}`;
                const cellSlots = slotMatrix[cellKey] || [];

                if (col.is_break) {
                  return (
                    <div
                      key={`break-${cellKey}`}
                      className="min-h-[96px] rounded-xl border border-dashed border-slate-200 bg-slate-50/70 flex flex-col items-center justify-center gap-0.5 text-slate-400"
                    >
                      <Coffee className="w-3.5 h-3.5" />
                      <span className="text-[9.5px] font-bold uppercase tracking-wider">Break</span>
                    </div>
                  );
                }

                if (cellSlots.length === 0) {
                  if (editable && onCreateSlot) {
                    return (
                      <button
                        key={`empty-${cellKey}`}
                        type="button"
                        onClick={() => onCreateSlot(day.code, col)}
                        className="min-h-[96px] rounded-xl border border-dashed border-slate-200 hover:border-[#085447] hover:bg-emerald-50/30 transition flex flex-col items-center justify-center gap-0.5 text-slate-300 hover:text-[#085447] cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span className="text-[9.5px] font-bold">Assign</span>
                      </button>
                    );
                  }
                  return (
                    <div
                      key={`free-${cellKey}`}
                      className="min-h-[96px] rounded-xl border border-dashed border-slate-200/70 bg-slate-50/30 flex items-center justify-center text-[10px] font-medium text-slate-300"
                    >
                      {emptyLabel}
                    </div>
                  );
                }

                const primary = cellSlots[0];
                const toneClass = primary.isPendingApproval
                  ? 'bg-amber-50/70 border-dashed border-amber-300 hover:border-amber-500'
                  : getSlotTone(primary.subjectCode || primary.subjectName);

                return (
                  <div
                    key={`card-${cellKey}`}
                    className={`min-h-[96px] rounded-xl border ${toneClass} p-2 flex flex-col justify-between transition group relative overflow-hidden`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center justify-between gap-1">
                        {categoryOnly ? (
                          <span className="inline-block px-2 py-0.5 rounded-md bg-white/95 border border-slate-200/90 text-[10.5px] font-black uppercase tracking-wider text-[#085447] truncate">
                            {primary.subjectCategoryUpper}
                          </span>
                        ) : (
                          <h4 className="text-[12px] font-black text-[#085447] leading-tight truncate">
                            {primary.subjectTypeLabel}
                          </h4>
                        )}
                        <div className="flex items-center gap-0.5 shrink-0">
                          {primary.isPendingApproval && (
                            <span
                              className="text-[8px] font-bold px-1 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-300"
                              title="Awaiting target department HOD approval"
                            >
                              PENDING
                            </span>
                          )}
                          {!categoryOnly && primary.isLocked && (
                            <span
                              className="text-[8px] font-bold px-1 py-0.2 rounded bg-teal-100 text-[#085447] border border-teal-200"
                              title="Scheduled & locked by Principal Master Timetable"
                            >
                              MASTER
                            </span>
                          )}
                          {!categoryOnly && primary.isSubstitute && (
                            <span className="text-[8.5px] font-bold px-1 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-200">
                              SUB
                            </span>
                          )}
                          {primary.classroom && (
                            <span className="text-[9px] font-mono font-bold px-1 py-0.2 rounded bg-white/90 text-slate-600 border border-slate-200/80">
                              {primary.classroom}
                            </span>
                          )}
                          {editable && (
                            <div className="hidden group-hover:flex items-center gap-0.5 ml-0.5">
                              {onEditSlot && (
                                <button
                                  type="button"
                                  onClick={() => onEditSlot(primary.raw)}
                                  className="p-0.5 rounded bg-white text-slate-600 hover:text-[#085447] border border-slate-200 cursor-pointer"
                                  title="Edit slot"
                                >
                                  <Edit3 className="w-2.5 h-2.5" />
                                </button>
                              )}
                              {onDeleteSlot && (
                                <button
                                  type="button"
                                  onClick={() => onDeleteSlot(primary.raw.id)}
                                  className="p-0.5 rounded bg-white text-slate-600 hover:text-rose-600 border border-slate-200 cursor-pointer"
                                  title="Remove slot"
                                >
                                  <Trash2 className="w-2.5 h-2.5" />
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {!categoryOnly && (
                        <p className="text-[11px] font-bold text-slate-900 leading-tight truncate mt-1">
                          {primary.subjectCode ? `${primary.subjectCode} · ` : ''}
                          {primary.subjectName}
                        </p>
                      )}
                    </div>

                    {categoryOnly ? (
                      <div className="pt-1 flex items-center justify-between gap-1 min-w-0">
                        {primary.isLocked && (
                          <span className="text-[8.5px] font-bold uppercase tracking-wider text-teal-800/80">
                            MASTER
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-0.5 pt-1 border-t border-slate-200/60 min-w-0">
                        {showTeacher && primary.teacherName && (
                          <p className="text-[10.5px] font-semibold text-slate-700 leading-tight truncate">
                            {primary.teacherName}
                          </p>
                        )}
                        {showClassLabel && primary.className ? (
                          <p className="text-[10px] font-medium text-slate-500 leading-tight truncate">
                            {primary.className}
                            {primary.targetDeptCode ? ` → ${primary.targetDeptCode}` : ''}
                          </p>
                        ) : (!showTeacher || !primary.teacherName) && primary.timeRange ? (
                          <p className="text-[10px] text-slate-500 leading-tight truncate">
                            {primary.timeRange}
                          </p>
                        ) : null}
                      </div>
                    )}
                  </div>
                );
              })}
            </React.Fragment>
          ))}
        </div>
      </div>

      {/* Compact Mobile Card Grid */}
      <div className="md:hidden space-y-3">
        {visibleDays.map((day) => (
          <div key={`mob-${day.code}`} className="space-y-1.5">
            <div className="flex items-center justify-between px-0.5">
              <span className="text-xs font-extrabold text-slate-900">{day.label}</span>
              <span className="text-[10px] font-mono font-bold text-slate-400">{day.code}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {periodColumns.map((col) => {
                const cellKey = `${day.code}_${col.period_number}`;
                const cellSlots = slotMatrix[cellKey] || [];
                if (col.is_break) {
                  return (
                    <div
                      key={`mob-brk-${cellKey}`}
                      className="min-h-[88px] rounded-xl border border-dashed border-slate-200 bg-slate-50/70 flex flex-col items-center justify-center gap-0.5 text-slate-400"
                    >
                      <Coffee className="w-3.5 h-3.5" />
                      <span className="text-[9px] font-bold uppercase">Break</span>
                    </div>
                  );
                }
                if (cellSlots.length === 0) {
                  return editable && onCreateSlot ? (
                    <button
                      key={`mob-add-${cellKey}`}
                      type="button"
                      onClick={() => onCreateSlot(day.code, col)}
                      className="min-h-[88px] rounded-xl border border-dashed border-slate-200 hover:border-[#085447] flex flex-col items-center justify-center gap-0.5 text-slate-400 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span className="text-[9.5px] font-bold">P{col.period_number}</span>
                    </button>
                  ) : (
                    <div
                      key={`mob-free-${cellKey}`}
                      className="min-h-[88px] rounded-xl border border-dashed border-slate-200/70 bg-slate-50/30 flex items-center justify-center text-[10px] text-slate-300"
                    >
                      {emptyLabel}
                    </div>
                  );
                }
                const primary = cellSlots[0];
                const toneClass = primary.isPendingApproval
                  ? 'bg-amber-50/70 border-dashed border-amber-300'
                  : getSlotTone(primary.subjectCode || primary.subjectName);
                return (
                  <div
                    key={`mob-card-${cellKey}`}
                    className={`min-h-[88px] rounded-xl border ${toneClass} p-2 flex flex-col justify-between overflow-hidden`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center justify-between gap-1">
                        {categoryOnly ? (
                          <span className="inline-block px-1.5 py-0.5 rounded bg-white/95 border border-slate-200/90 text-[10px] font-black uppercase tracking-wider text-[#085447] truncate">
                            {primary.subjectCategoryUpper}
                          </span>
                        ) : (
                          <h4 className="text-[11.5px] font-black text-[#085447] leading-tight truncate">
                            {primary.subjectTypeLabel}
                          </h4>
                        )}
                        <div className="flex items-center gap-1 shrink-0">
                          {primary.isPendingApproval && (
                            <span className="text-[8px] font-bold px-1 rounded bg-amber-100 text-amber-900 border border-amber-300">
                              PENDING
                            </span>
                          )}
                          {!categoryOnly && primary.isLocked && (
                            <span
                              className="text-[8px] font-bold px-1 py-0.2 rounded bg-teal-100 text-[#085447] border border-teal-200"
                              title="Scheduled & locked by Principal Master Timetable"
                            >
                              MASTER
                            </span>
                          )}
                          {!categoryOnly && primary.isSubstitute && (
                            <span className="text-[8px] font-bold px-1 rounded bg-amber-100 text-amber-900 border border-amber-200">
                              SUB
                            </span>
                          )}
                          <span className="text-[9px] font-mono text-slate-400">
                            {col.start_time || `P${col.period_number}`}
                          </span>
                        </div>
                      </div>
                      {!categoryOnly && (
                        <p className="text-[10.5px] font-bold text-slate-900 leading-tight truncate mt-0.5">
                          {primary.subjectCode ? `${primary.subjectCode} · ` : ''}
                          {primary.subjectName}
                        </p>
                      )}
                    </div>
                    {categoryOnly ? (
                      <div className="pt-0.5 flex items-center justify-between gap-1 min-w-0">
                        {primary.isLocked && (
                          <span className="text-[8px] font-bold uppercase tracking-wider text-teal-800/80">
                            MASTER
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-0.5 border-t border-slate-200/60 pt-0.5 min-w-0">
                        {showTeacher && primary.teacherName && (
                          <p className="text-[9.5px] font-semibold text-slate-700 leading-tight truncate">
                            {primary.teacherName}
                          </p>
                        )}
                      {showClassLabel && primary.className ? (
                        <p className="text-[9.5px] text-slate-500 leading-tight truncate">
                          {primary.className}
                        </p>
                      ) : (!showTeacher || !primary.teacherName) && primary.classroom ? (
                        <p className="text-[9.5px] text-slate-500 leading-tight truncate">
                          {primary.classroom}
                        </p>
                      ) : null}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}