import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Building2,
  BookOpen,
  Lock,
  CheckCircle2,
  AlertCircle,
  Loader2,
  RefreshCw,
  X,
  UserCheck,
  ShieldAlert,
} from 'lucide-react';
import { principalService } from '../../api/principalService';
import SquareTimetableGrid, {
  formatSubjectTypeLabel,
} from '../../components/timetable/SquareTimetableGrid';

const DAYS_OF_WEEK = [
  { code: 'MON', label: 'Monday' },
  { code: 'TUE', label: 'Tuesday' },
  { code: 'WED', label: 'Wednesday' },
  { code: 'THU', label: 'Thursday' },
  { code: 'FRI', label: 'Friday' },
];

export default function PrincipalTimetable() {
  const [departments, setDepartments] = useState([]);
  const [academicYears, setAcademicYears] = useState([]);
  const [cohorts, setCohorts] = useState([]);
  const [classrooms, setClassrooms] = useState([]);
  const [periods, setPeriods] = useState([]);
  const [allocatedSubjects, setAllocatedSubjects] = useState([]);
  const [lockedSubjectTeachers, setLockedSubjectTeachers] = useState({});
  const [slots, setSlots] = useState([]);

  const [selectedDeptId, setSelectedDeptId] = useState('ALL');
  const [selectedBatchId, setSelectedBatchId] = useState('ALL');
  const [selectedClassId, setSelectedClassId] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');

  const [loading, setLoading] = useState(true);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [error, setError] = useState(null);
  const [actionMsg, setActionMsg] = useState(null);

  // Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingSlot, setEditingSlot] = useState(null);
  const [targetDay, setTargetDay] = useState('MON');
  const [targetPeriod, setTargetPeriod] = useState(null);
  const [selectedAssignmentId, setSelectedAssignmentId] = useState('');
  const [selectedClassroomId, setSelectedClassroomId] = useState('');
  const [formSubmitting, setFormSubmitting] = useState(false);
  const [conflictErrors, setConflictErrors] = useState([]);
  const [canReplaceConflict, setCanReplaceConflict] = useState(false);

  const loadMasterConfig = async ({ classId = '', semester = '' } = {}) => {
    try {
      const isInitial = cohorts.length === 0;
      if (isInitial) setLoading(true);
      setError(null);

      const params = {};
      if (classId) params.class_id = classId;
      if (semester) params.semester = semester;

      const [configData, periodsRes] = await Promise.all([
        principalService.getMasterTimetableConfig(params),
        periods.length > 0 ? Promise.resolve(periods) : principalService.getPeriods(),
      ]);

      const deptList = configData?.departments || [];
      const batchList = configData?.academic_years || [];
      const cohortList = configData?.cohorts || [];
      const roomList = configData?.classrooms || [];
      const pList = Array.isArray(periodsRes) ? periodsRes : periodsRes?.results || [];

      setDepartments(deptList);
      setAcademicYears(batchList);
      setCohorts(cohortList);
      setClassrooms(roomList);
      setPeriods(pList);
      setAllocatedSubjects(configData?.allocated_subjects || []);
      setLockedSubjectTeachers(configData?.locked_subject_teachers || {});

      if (!classId && cohortList.length > 0) {
        const defaultCohort = configData?.selected_class?.id
          ? cohortList.find((c) => String(c.id) === String(configData.selected_class.id)) || cohortList[0]
          : cohortList[0];
        setSelectedClassId(String(defaultCohort.id));
        const defaultSem =
          configData?.selected_semester ||
          (Array.isArray(defaultCohort.semesters) && defaultCohort.semesters[0]) ||
          '';
        setSelectedSemester(defaultSem ? String(defaultSem) : '');
      }
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to load Master Timetable configuration.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMasterConfig();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filteredCohorts = useMemo(() => {
    return cohorts.filter((c) => {
      if (selectedDeptId !== 'ALL' && String(c.department_id) !== String(selectedDeptId)) return false;
      if (selectedBatchId !== 'ALL' && String(c.academic_year_id) !== String(selectedBatchId)) return false;
      return true;
    });
  }, [cohorts, selectedDeptId, selectedBatchId]);

  useEffect(() => {
    if (filteredCohorts.length === 0) {
      if (selectedClassId) setSelectedClassId('');
      return;
    }
    if (!filteredCohorts.some((c) => String(c.id) === String(selectedClassId))) {
      const next = filteredCohorts[0];
      setSelectedClassId(String(next.id));
      const nextSem = Array.isArray(next.semesters) && next.semesters[0] ? String(next.semesters[0]) : '';
      setSelectedSemester(nextSem);
    }
  }, [filteredCohorts, selectedClassId]);

  const activeCohort = useMemo(
    () => filteredCohorts.find((c) => String(c.id) === String(selectedClassId)) || null,
    [filteredCohorts, selectedClassId]
  );

  const availableSemesters = useMemo(() => {
    if (!activeCohort || !Array.isArray(activeCohort.semesters)) return [];
    return activeCohort.semesters.filter((s) => Number(s) >= 1 && Number(s) <= 3);
  }, [activeCohort]);

  useEffect(() => {
    if (availableSemesters.length === 0) {
      if (selectedSemester) setSelectedSemester('');
      return;
    }
    if (!availableSemesters.some((s) => String(s) === String(selectedSemester))) {
      setSelectedSemester(String(availableSemesters[0]));
    }
  }, [availableSemesters, selectedSemester]);

  const loadSlotsAndConfig = async (classId, semester) => {
    if (!classId || !semester) {
      setSlots([]);
      setAllocatedSubjects([]);
      setLockedSubjectTeachers({});
      return;
    }
    try {
      setSlotsLoading(true);
      const [slotsRes, cfgRes] = await Promise.all([
        principalService.getTimetableSlots({ academic_class: classId, semester }),
        principalService.getMasterTimetableConfig({ class_id: classId, semester }),
      ]);
      const list = Array.isArray(slotsRes) ? slotsRes : slotsRes?.results || [];
      setSlots(list);
      setAllocatedSubjects(cfgRes?.allocated_subjects || []);
      setLockedSubjectTeachers(cfgRes?.locked_subject_teachers || {});
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to load Master Timetable slots.');
    } finally {
      setSlotsLoading(false);
    }
  };

  useEffect(() => {
    if (selectedClassId && selectedSemester) {
      loadSlotsAndConfig(selectedClassId, selectedSemester);
    }
  }, [selectedClassId, selectedSemester]);

  const handleOpenCreateSlot = (dayCode, periodObj) => {
    setEditingSlot(null);
    setTargetDay(dayCode);
    const matched = periods.find(
      (p) => p.day_of_week === dayCode && Number(p.period_number) === Number(periodObj.period_number)
    );
    setTargetPeriod(matched || periodObj);
    setSelectedAssignmentId('');
    setSelectedClassroomId('');
    setConflictErrors([]);
    setCanReplaceConflict(false);
    setIsModalOpen(true);
  };

  const handleOpenEditSlot = (slot) => {
    setEditingSlot(slot);
    const pDetail = slot.period_detail;
    if (pDetail) {
      setTargetDay(pDetail.day_of_week);
      const matched = periods.find((p) => p.id === slot.period);
      setTargetPeriod(matched || pDetail);
    }
    const assignId = slot.teacher_assignment?.id || slot.teacher_assignment;
    setSelectedAssignmentId(String(assignId || ''));
    setSelectedClassroomId(slot.classroom ? String(slot.classroom) : '');
    setConflictErrors([]);
    setCanReplaceConflict(false);
    setIsModalOpen(true);
  };

  const handleSelectAssignment = (assignmentId) => {
    const picked = allocatedSubjects.find((s) => String(s.assignment_id) === String(assignmentId));
    if (picked) {
      const locked = lockedSubjectTeachers?.[String(picked.subject_id)];
      if (locked && Number(locked.assignment_id) !== Number(picked.assignment_id)) {
        const lockedMatch = allocatedSubjects.find(
          (s) => String(s.assignment_id) === String(locked.assignment_id)
        );
        if (lockedMatch) {
          setSelectedAssignmentId(String(lockedMatch.assignment_id));
          return;
        }
      }
    }
    setSelectedAssignmentId(String(assignmentId));
  };

  const submitSlot = async ({ replaceExisting = false } = {}) => {
    if (!targetPeriod?.id || !selectedAssignmentId || !selectedClassId) return;
    const matchedAssigned = allocatedSubjects.find(
      (s) => String(s.assignment_id) === String(selectedAssignmentId)
    );
    const pType = String(matchedAssigned?.paper_type || '').toUpperCase();
    const isBasketElectiveSlot = Boolean(
      matchedAssigned?.course_basket_item_id &&
        (matchedAssigned?.is_sharing ||
          pType.includes('MDC') ||
          pType.includes('MINOR') ||
          pType.includes('SECOND_LANG') ||
          pType.includes('LANGUAGE') ||
          pType.includes('ELECTIVE') ||
          pType.includes('MULTI'))
    );
    const payload = {
      period: Number(targetPeriod.id),
      slot_type: isBasketElectiveSlot ? 'BASKET_ELECTIVE' : 'CORE',
      academic_class: Number(selectedClassId),
      teacher_assignment: Number(selectedAssignmentId),
      course_category: matchedAssigned?.paper_type || 'CORE',
      classroom: selectedClassroomId ? Number(selectedClassroomId) : null,
      replace_existing: replaceExisting,
    };
    if (matchedAssigned?.course_basket_item_id) {
      payload.course_basket_item = Number(matchedAssigned.course_basket_item_id);
    }

    try {
      setFormSubmitting(true);
      setConflictErrors([]);
      if (editingSlot?.id) {
        await principalService.updateTimetableSlot(editingSlot.id, payload);
      } else {
        await principalService.createTimetableSlot(payload);
      }
      setActionMsg({
        type: 'success',
        text: editingSlot?.id || replaceExisting
          ? 'Master Timetable slot updated and teacher locked for the week.'
          : 'Master Timetable slot scheduled and teacher locked for the week.',
      });
      setIsModalOpen(false);
      await loadSlotsAndConfig(selectedClassId, selectedSemester);
      setTimeout(() => setActionMsg(null), 5000);
    } catch (err) {
      const resData = err?.response?.data;
      const parsed = [];
      let allowReplace = Boolean(resData?.can_replace);
      if (Array.isArray(resData?.conflicts) && resData.conflicts.length > 0) {
        resData.conflicts.forEach((c) => {
          if (c?.message) parsed.push(c.message);
          if (c?.can_replace) allowReplace = true;
        });
      } else if (resData?.detail) {
        parsed.push(resData.detail);
      } else if (resData?.teacher_assignment) {
        parsed.push(
          Array.isArray(resData.teacher_assignment)
            ? resData.teacher_assignment.join(', ')
            : String(resData.teacher_assignment)
        );
      } else if (resData?.non_field_errors) {
        parsed.push(...resData.non_field_errors);
      } else if (resData && typeof resData === 'object') {
        Object.entries(resData).forEach(([k, v]) => {
          if (k === 'conflicts' || k === 'can_replace') return;
          parsed.push(`${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`);
        });
      }
      setCanReplaceConflict(allowReplace);
      setConflictErrors(parsed.length > 0 ? parsed : ['Unable to save Master Timetable slot.']);
    } finally {
      setFormSubmitting(false);
    }
  };

  const handleDeleteSlot = async (slotId) => {
    try {
      await principalService.deleteTimetableSlot(slotId);
      setActionMsg({ type: 'success', text: 'Master Timetable slot removed.' });
      await loadSlotsAndConfig(selectedClassId, selectedSemester);
      setTimeout(() => setActionMsg(null), 4000);
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to delete Master Timetable slot.');
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[55vh] gap-3">
        <Loader2 className="w-8 h-8 animate-spin text-[#085447]" />
        <p className="text-sm font-medium text-slate-500">Loading Master Timetable governance...</p>
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-[1400px] mx-auto pb-12">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-[#085447] via-[#0c695a] to-[#107b70] rounded-2xl p-6 text-white shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-emerald-200 text-xs font-semibold uppercase tracking-wider mb-1">
            <Calendar className="w-3.5 h-3.5" />
            Institutional Governance · Semesters 1–3
          </div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
            Principal Master Timetable
          </h1>
          <p className="text-emerald-100/90 text-xs sm:text-sm mt-1 max-w-2xl">
            Schedule Semesters 1 to 3 including shared English and Second Language allocations. Once scheduled on any day, that faculty member locks across the week for that paper; Semesters 4+ remain under Department HOD control.
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadSlotsAndConfig(selectedClassId, selectedSemester)}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold border border-white/15 transition self-start lg:self-auto cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${slotsLoading ? 'animate-spin' : ''}`} />
          Refresh Grid
        </button>
      </div>

      {error && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError(null)} className="text-rose-500 hover:text-rose-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {actionMsg && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            <span>{actionMsg.text}</span>
          </div>
          <button type="button" onClick={() => setActionMsg(null)} className="text-emerald-600 hover:text-emerald-800 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-sm grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
            Department / Stream
          </label>
          <select
            value={selectedDeptId}
            onChange={(e) => setSelectedDeptId(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 bg-slate-50 focus:bg-white focus:border-[#085447] outline-none"
          >
            <option value="ALL">All Standard Departments ({departments.length})</option>
            {departments.map((d) => (
              <option key={d.id} value={String(d.id)}>
                {d.name} ({d.code})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
            Admission Batch
          </label>
          <select
            value={selectedBatchId}
            onChange={(e) => setSelectedBatchId(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 bg-slate-50 focus:bg-white focus:border-[#085447] outline-none"
          >
            <option value="ALL">All Enabled Batches</option>
            {academicYears.map((b) => (
              <option key={b.id} value={String(b.id)}>
                {b.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
            Cohort / Class
          </label>
          <select
            value={selectedClassId}
            onChange={(e) => setSelectedClassId(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 bg-slate-50 focus:bg-white focus:border-[#085447] outline-none"
          >
            {filteredCohorts.length === 0 ? (
              <option value="">No enabled Sem 1–3 cohorts</option>
            ) : (
              filteredCohorts.map((c) => (
                <option key={c.id} value={String(c.id)}>
                  {c.department_code} · {c.name}
                </option>
              ))
            )}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
            Semester (Master Scope 1–3)
          </label>
          <select
            value={selectedSemester}
            onChange={(e) => setSelectedSemester(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 bg-slate-50 focus:bg-white focus:border-[#085447] outline-none"
          >
            {availableSemesters.length === 0 ? (
              <option value="">No active Sem 1–3</option>
            ) : (
              availableSemesters.map((sem) => (
                <option key={sem} value={String(sem)}>
                  Semester {sem} (Principal Master)
                </option>
              ))
            )}
          </select>
        </div>
      </div>

      {/* Approved & Locked Subject Summary Strip */}
      {activeCohort && (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#085447]" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Available Faculty & Shared Mappings for {activeCohort.name} · Sem {selectedSemester}
              </h2>
            </div>
            <span className="text-[11px] font-medium text-slate-500">
              {allocatedSubjects.length} schedulable mapping{allocatedSubjects.length === 1 ? '' : 's'}
            </span>
          </div>

          {allocatedSubjects.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">
              No allocated core or approved shared English/Language faculty found for this cohort and semester yet.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {allocatedSubjects.map((item) => {
                const locked = lockedSubjectTeachers?.[String(item.subject_id)];
                const isLockedToThis =
                  locked && Number(locked.assignment_id) === Number(item.assignment_id);
                const isLockedToOther =
                  locked && Number(locked.assignment_id) !== Number(item.assignment_id);
                return (
                  <div
                    key={item.assignment_id}
                    className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs ${
                      isLockedToOther
                        ? 'bg-slate-50 border-slate-200 text-slate-400 opacity-70'
                        : isLockedToThis
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                        : item.is_sharing
                        ? 'bg-teal-50/70 border-teal-200 text-teal-950'
                        : 'bg-white border-slate-200 text-slate-800'
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5 text-[#085447] shrink-0" />
                    <span className="font-mono font-bold text-[#085447]">
                      {formatSubjectTypeLabel(item.paper_type)}
                    </span>
                    <span className="text-slate-600">{item.subject_code}</span>
                    <span className="font-semibold">{item.teacher_name}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold">
                      {item.teacher_department_code || formatSubjectTypeLabel(item.paper_type)}
                    </span>
                    {item.is_sharing && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-teal-100 text-[#085447] font-bold">
                        SHARED
                      </span>
                    )}
                    {isLockedToThis && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700">
                        <Lock className="w-3 h-3" /> Weekly Lock
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Master Grid */}
      {!activeCohort || availableSemesters.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center">
          <ShieldAlert className="w-8 h-8 text-amber-500 mx-auto mb-2" />
          <p className="text-sm font-bold text-slate-800">No Active Semester 1–3 Cohorts Found</p>
          <p className="text-xs text-slate-500 mt-1">
            Enable Semester 1, 2, or 3 in Institutional Admin first to manage the Principal Master Timetable.
          </p>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-sm">
          {slotsLoading ? (
            <div className="flex items-center justify-center py-16 gap-2 text-xs text-slate-500">
              <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
              Loading Semester {selectedSemester} schedule...
            </div>
          ) : (
            <SquareTimetableGrid
              slots={slots}
              periods={periods}
              editable
              onCreateSlot={handleOpenCreateSlot}
              onEditSlot={handleOpenEditSlot}
              onDeleteSlot={handleDeleteSlot}
              showTeacher
              emptyLabel="Click + to assign"
            />
          )}
        </div>
      )}

      {/* Slot Assignment Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-4 bg-gradient-to-r from-[#085447] to-[#107b70] text-white flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold">
                  {editingSlot ? 'Edit Master Timetable Slot' : 'Assign Master Timetable Slot'}
                </h3>
                <p className="text-[11px] text-emerald-100 mt-0.5">
                  {activeCohort?.name} · Sem {selectedSemester} ·{' '}
                  {DAYS_OF_WEEK.find((d) => d.code === targetDay)?.label || targetDay} · Period{' '}
                  {targetPeriod?.period_number}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {conflictErrors.length > 0 && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs space-y-1">
                  {conflictErrors.map((msg, idx) => (
                    <div key={idx} className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <span>{msg}</span>
                    </div>
                  ))}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Subject & Assigned Faculty (including Approved Shared Language Faculty)
                </label>
                <select
                  value={selectedAssignmentId}
                  onChange={(e) => handleSelectAssignment(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-800 focus:border-[#085447] outline-none"
                >
                  <option value="">Select subject & faculty...</option>
                  {allocatedSubjects.map((s) => {
                    const locked = lockedSubjectTeachers?.[String(s.subject_id)];
                    const isLockedOther =
                      locked && Number(locked.assignment_id) !== Number(s.assignment_id);
                    return (
                      <option
                        key={s.assignment_id}
                        value={String(s.assignment_id)}
                        disabled={isLockedOther}
                      >
                        [{formatSubjectTypeLabel(s.paper_type)}] {s.subject_code} — {s.subject_name} | {s.teacher_name} (
                        {s.teacher_department_code || 'Dept'}
                        {s.is_sharing ? ' · SHARED' : ''})
                        {isLockedOther ? ` [Locked to ${locked.teacher_name}]` : ''}
                      </option>
                    );
                  })}
                </select>
                <p className="mt-1.5 text-[11px] text-slate-500 flex items-center gap-1">
                  <UserCheck className="w-3.5 h-3.5 text-[#085447]" />
                  Scheduling a faculty member for a subject automatically locks that teacher for other days of the week.
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Classroom (Optional)
                </label>
                <select
                  value={selectedClassroomId}
                  onChange={(e) => setSelectedClassroomId(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-800 focus:border-[#085447] outline-none"
                >
                  <option value="">Use cohort default / unassigned</option>
                  {classrooms.map((r) => (
                    <option key={r.id} value={String(r.id)}>
                      {r.room_number} {r.building ? `(${r.building})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              {canReplaceConflict && (
                <button
                  type="button"
                  disabled={formSubmitting}
                  onClick={() => submitSlot({ replaceExisting: true })}
                  className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  Replace Existing Slot
                </button>
              )}
              <button
                type="button"
                disabled={formSubmitting || !selectedAssignmentId}
                onClick={() => submitSlot({ replaceExisting: false })}
                className="px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {formSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {editingSlot ? 'Update Slot' : 'Save & Lock Slot'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
