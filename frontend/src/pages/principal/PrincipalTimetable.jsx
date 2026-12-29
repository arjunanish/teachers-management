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
  Clock,
  Plus,
  Layers,
  Trash2,
  Check,
} from 'lucide-react';
import { principalService } from '../../api/principalService';
import SquareTimetableGrid, {
  formatSubjectTypeLabel,
} from '../../components/timetable/SquareTimetableGrid';
import PgTimetableView from '../pg/shared/PgTimetableView';

const DAYS_OF_WEEK = [
  { code: 'MON', label: 'Monday' },
  { code: 'TUE', label: 'Tuesday' },
  { code: 'WED', label: 'Wednesday' },
  { code: 'THU', label: 'Thursday' },
  { code: 'FRI', label: 'Friday' },
];

const MASTER_TT_SELECTION_KEY = 'principal_master_tt_selection';

const readSavedSelection = () => {
  try {
    const raw = localStorage.getItem(MASTER_TT_SELECTION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

export default function PrincipalTimetable() {
  const initialSaved = readSavedSelection();
  const [timetableScopeTab, setTimetableScopeTab] = useState('UG'); // 'UG' | 'MBA' | 'MCA'
  const [departments, setDepartments] = useState([]);
  const [academicYears, setAcademicYears] = useState([]);
  const [cohorts, setCohorts] = useState([]);
  const [classrooms, setClassrooms] = useState([]);
  const [periods, setPeriods] = useState([]);
  const [allocatedSubjects, setAllocatedSubjects] = useState([]);
  const [lockedSubjectTeachers, setLockedSubjectTeachers] = useState({});
  const [slots, setSlots] = useState([]);

  const [selectedDeptId, setSelectedDeptId] = useState(initialSaved?.deptId || 'ALL');
  const [selectedBatchId, setSelectedBatchId] = useState(initialSaved?.batchId || 'ALL');
  const [selectedClassId, setSelectedClassId] = useState(initialSaved?.classId || '');
  const [selectedSemester, setSelectedSemester] = useState(initialSaved?.semester || '');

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

  // Period Timings modal state
  const [isTimingsModalOpen, setIsTimingsModalOpen] = useState(false);
  const [draftTimings, setDraftTimings] = useState([]);
  const [timingsSaving, setTimingsSaving] = useState(false);
  const [timingsError, setTimingsError] = useState(null);

  // Bulk Multi-Department/Class Assignment modal state
  const [isBulkModalOpen, setIsBulkModalOpen] = useState(false);
  const [bulkSemester, setBulkSemester] = useState('1');
  const [bulkDay, setBulkDay] = useState('MON');
  const [bulkPeriodNumber, setBulkPeriodNumber] = useState('');
  const [bulkCategory, setBulkCategory] = useState('CORE');
  const [bulkSelectedClassIds, setBulkSelectedClassIds] = useState([]);
  const [bulkReplaceExisting, setBulkReplaceExisting] = useState(true);
  const [bulkSubmitting, setBulkSubmitting] = useState(false);
  const [bulkError, setBulkError] = useState(null);
  const [bulkResult, setBulkResult] = useState(null);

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

      if (cohortList.length > 0) {
        const saved = readSavedSelection();
        const validDept =
          saved?.deptId && (saved.deptId === 'ALL' || deptList.some((d) => String(d.id) === String(saved.deptId)))
            ? String(saved.deptId)
            : selectedDeptId;
        const validBatch =
          saved?.batchId && (saved.batchId === 'ALL' || batchList.some((b) => String(b.id) === String(saved.batchId)))
            ? String(saved.batchId)
            : selectedBatchId;

        if (validDept !== selectedDeptId) setSelectedDeptId(validDept);
        if (validBatch !== selectedBatchId) setSelectedBatchId(validBatch);

        const targetClassId = classId || saved?.classId || selectedClassId;
        const matchedCohort = targetClassId
          ? cohortList.find((c) => String(c.id) === String(targetClassId))
          : null;
        const fallbackCohort =
          cohortList.find(
            (c) =>
              (validDept === 'ALL' || String(c.department_id) === String(validDept)) &&
              (validBatch === 'ALL' || String(c.academic_year_id) === String(validBatch))
          ) ||
          (configData?.selected_class?.id
            ? cohortList.find((c) => String(c.id) === String(configData.selected_class.id))
            : null) ||
          cohortList[0];

        const activeCls = matchedCohort || fallbackCohort;
        if (activeCls) {
          setSelectedClassId(String(activeCls.id));
          const semPool = Array.isArray(activeCls.semesters) ? activeCls.semesters.map(String) : [];
          const candidateSem = semester || saved?.semester || selectedSemester || configData?.selected_semester || '';
          const resolvedSem = semPool.includes(String(candidateSem))
            ? String(candidateSem)
            : (semPool[0] || '');
          setSelectedSemester(resolvedSem);
        }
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
    return [...activeCohort.semesters].map(Number).filter((s) => !isNaN(s) && s >= 1).sort((a, b) => a - b);
  }, [activeCohort]);

  const isSelectedSemesterEditable = Boolean(selectedSemester && Number(selectedSemester) <= 3);

  const uniquePeriodTimings = useMemo(() => {
    const map = new Map();
    periods.forEach((p) => {
      const pNum = Number(p.period_number);
      if (!pNum || map.has(pNum)) return;
      map.set(pNum, {
        period_number: pNum,
        name: p.name || (p.is_break ? 'Break' : `Period ${pNum}`),
        start_time: p.start_time ? String(p.start_time).slice(0, 5) : '',
        end_time: p.end_time ? String(p.end_time).slice(0, 5) : '',
        is_break: Boolean(p.is_break),
      });
    });
    return Array.from(map.values()).sort((a, b) => a.period_number - b.period_number);
  }, [periods]);

  const bulkEligibleCohorts = useMemo(() => {
    const semNum = Number(bulkSemester);
    return cohorts.filter(
      (c) => Array.isArray(c.editable_semesters) && c.editable_semesters.map(Number).includes(semNum)
    );
  }, [cohorts, bulkSemester]);

  const bulkSubjectCategories = useMemo(() => {
    const base = [
      'CORE',
      'SECOND LANGUAGE',
      'AEC',
      'MINOR 1',
      'MINOR 2',
      'MDC',
      'ELECTIVE',
      'SEC',
      'VAC',
    ];
    allocatedSubjects.forEach((s) => {
      const cat = String(s.subject_category_display || '').trim().toUpperCase();
      if (cat && !base.includes(cat)) base.push(cat);
    });
    return base;
  }, [allocatedSubjects]);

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
      // Deduplicate slots by (academic_class, day_of_week, period_number) to keep cells free of duplicate Core entries
      const seenCells = new Map();
      list.forEach((slot) => {
        const pd = slot?.period_detail || (typeof slot?.period === 'object' ? slot.period : {}) || {};
        const day = String(pd.day_of_week || slot?.day_of_week || '').toUpperCase().slice(0, 3);
        const pNum = Number(pd.period_number || slot?.period_number || 0);
        const clsKey = String(slot?.academic_class || classId);
        const key = `${clsKey}_${day}_${pNum}`;
        const prev = seenCells.get(key);
        if (!prev || ((slot?.is_locked ? 1 : 0) > (prev?.is_locked ? 1 : 0)) || Number(slot?.id || 0) > Number(prev?.id || 0)) {
          seenCells.set(key, slot);
        }
      });
      setSlots(Array.from(seenCells.values()));
      setAllocatedSubjects(cfgRes?.allocated_subjects || []);
      setLockedSubjectTeachers(cfgRes?.locked_subject_teachers || {});
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to load Master Timetable slots.');
    } finally {
      setSlotsLoading(false);
    }
  };

  const getLockedTeacherForItem = (item) => {
    if (!item) return null;
    if (item.target_department_id) {
      return lockedSubjectTeachers?.[`${item.subject_id}__${item.target_department_id}`] || null;
    }
    return lockedSubjectTeachers?.[String(item.subject_id)] || null;
  };

  useEffect(() => {
    if (selectedClassId && selectedSemester) {
      try {
        localStorage.setItem(
          MASTER_TT_SELECTION_KEY,
          JSON.stringify({
            deptId: selectedDeptId,
            batchId: selectedBatchId,
            classId: selectedClassId,
            semester: selectedSemester,
          })
        );
      } catch {
        // Ignore storage errors cleanly
      }
      loadSlotsAndConfig(selectedClassId, selectedSemester);
    }
  }, [selectedDeptId, selectedBatchId, selectedClassId, selectedSemester]);

  const handleOpenCreateSlot = (dayCode, periodObj) => {
    setEditingSlot(null);
    setTargetDay(dayCode);
    const cohortAyId = activeCohort?.academic_year_id ? Number(activeCohort.academic_year_id) : null;
    const matched =
      (cohortAyId &&
        periods.find(
          (p) =>
            Number(p.academic_year) === cohortAyId &&
            p.day_of_week === dayCode &&
            Number(p.period_number) === Number(periodObj.period_number)
        )) ||
      periods.find(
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
    const matchedById = allocatedSubjects.find((s) => String(s.assignment_id) === String(assignId));
    const slotCat = String(slot.subject_category_display || slot.paper_type || slot.course_category || '').toUpperCase();
    const matchedByCat = !matchedById && slotCat
      ? allocatedSubjects.find(
          (s) => String(s.subject_category_display || s.paper_type || '').toUpperCase() === slotCat
        )
      : null;
    setSelectedAssignmentId(String((matchedById || matchedByCat)?.assignment_id || assignId || ''));
    setSelectedClassroomId(slot.classroom ? String(slot.classroom) : '');
    setConflictErrors([]);
    setCanReplaceConflict(false);
    setIsModalOpen(true);
  };

  const handleSelectAssignment = (assignmentId) => {
    const picked = allocatedSubjects.find((s) => String(s.assignment_id) === String(assignmentId));
    if (picked) {
      const locked = getLockedTeacherForItem(picked);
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
    const pType = String(matchedAssigned?.subject_category_display || matchedAssigned?.paper_type || '').toUpperCase();
    const isBasketElectiveSlot = Boolean(
      matchedAssigned?.course_basket_item_id &&
        (matchedAssigned?.is_sharing ||
          pType.includes('MDC') ||
          pType.includes('MINOR') ||
          pType.includes('SECOND_LANG') ||
          pType.includes('LANGUAGE') ||
          pType.includes('ENGLISH') ||
          pType.includes('AEC') ||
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
          if (typeof c === 'string') {
            parsed.push({ message: c });
          } else if (c && typeof c === 'object') {
            parsed.push({
              type: c.type ? String(c.type) : '',
              message: c.message ? String(c.message) : 'Schedule conflict detected.',
              allocation: c.allocation && typeof c.allocation === 'object' ? c.allocation : null,
              affected_students_count:
                c.affected_students_count !== undefined ? Number(c.affected_students_count) : null,
              affected_students: Array.isArray(c.affected_students) ? c.affected_students : [],
            });
          }
          if (c?.can_replace) allowReplace = true;
        });
      } else if (resData?.detail) {
        parsed.push({ message: String(resData.detail) });
      } else if (resData?.teacher_assignment) {
        parsed.push({
          message: Array.isArray(resData.teacher_assignment)
            ? resData.teacher_assignment.join(', ')
            : String(resData.teacher_assignment),
        });
      } else if (resData?.non_field_errors) {
        resData.non_field_errors.forEach((m) => parsed.push({ message: String(m) }));
      } else if (resData && typeof resData === 'object') {
        Object.entries(resData).forEach(([k, v]) => {
          if (k === 'conflicts' || k === 'can_replace') return;
          parsed.push({ message: `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}` });
        });
      }
      setCanReplaceConflict(allowReplace);
      setConflictErrors(
        parsed.length > 0 ? parsed : [{ message: 'Unable to save Master Timetable slot.' }]
      );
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

  const handleOpenTimingsModal = () => {
    setTimingsError(null);
    if (uniquePeriodTimings.length > 0) {
      setDraftTimings(uniquePeriodTimings.map((p) => ({ ...p, isNew: false })));
    } else {
      setDraftTimings([
        { period_number: 1, name: 'Period 1', start_time: '09:30', end_time: '10:25', is_break: false, isNew: true },
      ]);
    }
    setIsTimingsModalOpen(true);
  };

  const handleAddDraftPeriod = () => {
    const maxNum = draftTimings.reduce((acc, p) => Math.max(acc, Number(p.period_number || 0)), 0);
    const nextNum = maxNum + 1;
    setDraftTimings((prev) => [
      ...prev,
      {
        period_number: nextNum,
        name: `Period ${nextNum}`,
        start_time: '',
        end_time: '',
        is_break: false,
        isNew: true,
      },
    ]);
  };

  const handleUpdateDraftPeriod = (idx, field, value) => {
    setDraftTimings((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: value } : row))
    );
  };

  const handleRemoveDraftPeriod = (idx) => {
    setDraftTimings((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSaveTimings = async () => {
    setTimingsError(null);
    if (draftTimings.length === 0) {
      setTimingsError('Add at least one period timing before saving.');
      return;
    }
    for (let i = 0; i < draftTimings.length; i += 1) {
      const row = draftTimings[i];
      if (!row.period_number || Number(row.period_number) < 1) {
        setTimingsError(`Row ${i + 1}: Valid period number is required.`);
        return;
      }
      if (!row.start_time || !row.end_time) {
        setTimingsError(`Period ${row.period_number}: Both start and end time are required.`);
        return;
      }
      if (row.start_time >= row.end_time) {
        setTimingsError(`Period ${row.period_number}: End time must be strictly after start time.`);
        return;
      }
    }

    try {
      setTimingsSaving(true);
      const res = await principalService.bulkUpdatePeriodTimings(
        draftTimings.map((row) => ({
          period_number: Number(row.period_number),
          name: String(row.name || '').trim() || (row.is_break ? 'Break' : `Period ${row.period_number}`),
          start_time: row.start_time,
          end_time: row.end_time,
          is_break: Boolean(row.is_break),
        }))
      );
      if (Array.isArray(res?.periods)) {
        setPeriods(res.periods);
      } else {
        const refreshed = await principalService.getPeriods();
        setPeriods(refreshed);
      }
      setIsTimingsModalOpen(false);
      setActionMsg({
        type: 'success',
        text: res?.detail || 'Period timings saved across all schedules.',
      });
      setTimeout(() => setActionMsg(null), 5000);
    } catch (err) {
      setTimingsError(err?.response?.data?.detail || 'Failed to save period timings.');
    } finally {
      setTimingsSaving(false);
    }
  };

  const handleOpenBulkModal = () => {
    const defaultSem = selectedSemester && Number(selectedSemester) <= 3 ? String(selectedSemester) : '1';
    setBulkSemester(defaultSem);
    setBulkDay('MON');
    const nonBreakPeriods = uniquePeriodTimings.filter((p) => !p.is_break);
    setBulkPeriodNumber(nonBreakPeriods[0] ? String(nonBreakPeriods[0].period_number) : '');
    setBulkCategory('CORE');
    setBulkReplaceExisting(true);
    setBulkError(null);
    setBulkResult(null);
    if (selectedClassId && Number(defaultSem) <= 3) {
      setBulkSelectedClassIds([String(selectedClassId)]);
    } else {
      setBulkSelectedClassIds([]);
    }
    setIsBulkModalOpen(true);
  };

  const handleToggleBulkDept = (deptId) => {
    const deptClassIds = bulkEligibleCohorts
      .filter((c) => String(c.department_id) === String(deptId))
      .map((c) => String(c.id));
    if (deptClassIds.length === 0) return;
    const allSelected = deptClassIds.every((id) => bulkSelectedClassIds.includes(id));
    if (allSelected) {
      setBulkSelectedClassIds((prev) => prev.filter((id) => !deptClassIds.includes(id)));
    } else {
      setBulkSelectedClassIds((prev) => Array.from(new Set([...prev, ...deptClassIds])));
    }
  };

  const handleToggleBulkClass = (classId) => {
    const idStr = String(classId);
    setBulkSelectedClassIds((prev) =>
      prev.includes(idStr) ? prev.filter((x) => x !== idStr) : [...prev, idStr]
    );
  };

  const handleSubmitBulkAssign = async () => {
    setBulkError(null);
    setBulkResult(null);
    if (bulkSelectedClassIds.length === 0) {
      setBulkError('Select at least one department or class to assign.');
      return;
    }
    if (!bulkPeriodNumber) {
      setBulkError('Select a period slot.');
      return;
    }
    try {
      setBulkSubmitting(true);
      const res = await principalService.bulkMasterAssignSlots({
        academic_class_ids: bulkSelectedClassIds.map(Number),
        semester: Number(bulkSemester),
        day_of_week: bulkDay,
        period_number: Number(bulkPeriodNumber),
        subject_category: bulkCategory,
        replace_existing: bulkReplaceExisting,
      });
      setBulkResult(res);
      setActionMsg({
        type: 'success',
        text: res?.detail || 'Bulk Master Timetable assignment saved.',
      });
      if (selectedClassId && selectedSemester) {
        await loadSlotsAndConfig(selectedClassId, selectedSemester);
      }
      setTimeout(() => setActionMsg(null), 5000);
    } catch (err) {
      const errData = err?.response?.data;
      if (errData && (errData.skipped || errData.detail)) {
        setBulkError(errData.detail || 'Unable to assign selected classes.');
        if (errData.skipped) setBulkResult(errData);
      } else {
        setBulkError('Failed to execute bulk Master Timetable assignment.');
      }
    } finally {
      setBulkSubmitting(false);
    }
  };

  if (timetableScopeTab === 'MBA' || timetableScopeTab === 'MCA') {
    return (
      <div className="space-y-4 max-w-[1440px] mx-auto pb-12">
        <div className="bg-white rounded-2xl border border-slate-200 p-2 flex flex-wrap items-center gap-1.5 shadow-2xs">
          {[
            { key: 'UG', label: 'UG Master Timetable (FYUGP)' },
            { key: 'MBA', label: 'PG MBA Timetable' },
            { key: 'MCA', label: 'PG MCA Timetable' },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setTimetableScopeTab(tab.key)}
              className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer ${
                timetableScopeTab === tab.key
                  ? 'bg-[#085447] text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <PgTimetableView
          key={`principal-pg-tt-${timetableScopeTab}`}
          programme={timetableScopeTab}
          role="PRINCIPAL"
          readOnly
        />
      </div>
    );
  }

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
      <div className="bg-white rounded-2xl border border-slate-200 p-2 flex flex-wrap items-center gap-1.5 shadow-2xs">
        {[
          { key: 'UG', label: 'UG Master Timetable (FYUGP)' },
          { key: 'MBA', label: 'PG MBA Timetable' },
          { key: 'MCA', label: 'PG MCA Timetable' },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setTimetableScopeTab(tab.key)}
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer ${
              timetableScopeTab === tab.key
                ? 'bg-[#085447] text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Header Banner */}
      <div className="bg-gradient-to-r from-[#085447] via-[#0c695a] to-[#107b70] rounded-2xl p-6 text-white shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-emerald-200 text-xs font-semibold uppercase tracking-wider mb-1">
            <Calendar className="w-3.5 h-3.5" />
            Institutional Governance · All Enabled Semesters (Master Sem 1–3)
          </div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
            Principal Master Timetable
          </h1>
          <p className="text-emerald-100/90 text-xs sm:text-sm mt-1 max-w-2xl">
            College-wide Master Timetable showing Subject Type / Category slots cleanly (Core, Elective, Minor 1/2, English AEC, Second Language AEC, MDC, VAC, SEC). Semesters 1–3 are scheduled here; Semesters 4+ are view-only under HOD governance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto">
          <button
            type="button"
            onClick={handleOpenTimingsModal}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold border border-white/15 transition cursor-pointer"
          >
            <Clock className="w-3.5 h-3.5" />
            Period Timings
          </button>
          <button
            type="button"
            onClick={handleOpenBulkModal}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white text-[#085447] hover:bg-emerald-50 text-xs font-bold shadow-xs transition cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5" />
            Bulk Assign
          </button>
          <button
            type="button"
            onClick={async () => {
              const pList = await principalService.getPeriods();
              setPeriods(Array.isArray(pList) ? pList : []);
              loadSlotsAndConfig(selectedClassId, selectedSemester);
            }}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold border border-white/15 transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${slotsLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Period Timings Strip */}
      <div className="bg-white rounded-2xl border border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5 mr-1">
            <Clock className="w-3.5 h-3.5 text-[#085447]" />
            Period Timings:
          </span>
          {uniquePeriodTimings.length === 0 ? (
            <span className="text-xs text-slate-400">No period timings configured yet.</span>
          ) : (
            uniquePeriodTimings.map((p) => (
              <span
                key={`strip-p-${p.period_number}`}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                  p.is_break
                    ? 'bg-amber-50 border-amber-200 text-amber-800'
                    : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}
              >
                <span className="font-bold text-[#085447]">{p.name}</span>
                <span className="font-mono text-[10.5px] text-slate-500">
                  {p.start_time}–{p.end_time}
                </span>
              </span>
            ))
          )}
        </div>
        <button
          type="button"
          onClick={handleOpenTimingsModal}
          className="text-xs font-semibold text-[#085447] hover:underline inline-flex items-center gap-1 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Edit / Add Period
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
              <option value="">No enabled cohorts</option>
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
            Semester
          </label>
          <select
            value={selectedSemester}
            onChange={(e) => setSelectedSemester(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 bg-slate-50 focus:bg-white focus:border-[#085447] outline-none"
          >
            {availableSemesters.length === 0 ? (
              <option value="">No active semesters</option>
            ) : (
              availableSemesters.map((sem) => (
                <option key={sem} value={String(sem)}>
                  Semester {sem} {Number(sem) <= 3 ? '(Principal Master)' : '(HOD · View-Only)'}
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
                  Available Subject Types for {activeCohort.name} · Sem {selectedSemester}
                </h2>
              </div>
              <span className="text-[11px] font-medium text-slate-500">
                {allocatedSubjects.length} subject type{allocatedSubjects.length === 1 ? '' : 's'}
              </span>
            </div>

            {allocatedSubjects.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                No Subject Type mappings found for this cohort and semester yet.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {allocatedSubjects.map((item) => {
                  const locked = getLockedTeacherForItem(item);
                  const isLockedToThis =
                    locked && Number(locked.assignment_id) === Number(item.assignment_id);
                  const categoryLabel =
                    item.subject_category_display || formatSubjectTypeLabel(item.paper_type).toUpperCase();
                  return (
                    <div
                      key={item.assignment_id}
                      className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs ${
                        isLockedToThis
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                          : 'bg-white border-slate-200 text-slate-800'
                      }`}
                    >
                      <BookOpen className="w-3.5 h-3.5 text-[#085447] shrink-0" />
                      <span className="font-mono font-bold text-[#085447] uppercase">
                        {categoryLabel}
                      </span>
                      {isLockedToThis && (
                        <Lock className="w-3 h-3 text-emerald-700" />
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
          <p className="text-sm font-bold text-slate-800">No Active Enabled Cohorts Found</p>
          <p className="text-xs text-slate-500 mt-1">
            Enable at least one semester in Institutional Admin first to view the Principal Master Timetable.
          </p>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-sm space-y-3">
          {!isSelectedSemesterEditable && (
            <div className="px-3.5 py-2.5 rounded-xl bg-teal-50 border border-teal-200 text-teal-950 text-xs font-semibold flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#085447] shrink-0" />
              <span>
                Semester {selectedSemester} is managed by the Department HOD (displayed here in View-Only Subject Type mode).
              </span>
            </div>
          )}
          {slotsLoading ? (
            <div className="flex items-center justify-center py-16 gap-2 text-xs text-slate-500">
              <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
              Loading Semester {selectedSemester} schedule...
            </div>
          ) : (
            <SquareTimetableGrid
              slots={slots}
              periods={periods}
              editable={isSelectedSemesterEditable}
              categoryOnly
              onCreateSlot={handleOpenCreateSlot}
              onEditSlot={handleOpenEditSlot}
              onDeleteSlot={handleDeleteSlot}
              showTeacher={false}
              showClassLabel={false}
              emptyLabel={isSelectedSemesterEditable ? 'Click + to assign' : 'Free'}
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
                <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs space-y-2.5 max-h-60 overflow-y-auto">
                  {conflictErrors.map((errItem, idx) => {
                    const msgText = typeof errItem === 'string' ? errItem : errItem?.message;
                    const alloc = typeof errItem === 'object' ? errItem?.allocation : null;
                    const affectedStudents =
                      typeof errItem === 'object' && Array.isArray(errItem?.affected_students)
                        ? errItem.affected_students
                        : [];
                    const affectedCount =
                      typeof errItem === 'object' && errItem?.affected_students_count != null
                        ? Number(errItem.affected_students_count)
                        : affectedStudents.length;
                    const hasAllocDetails = Boolean(
                      alloc &&
                        (alloc.class_name ||
                          alloc.department_name ||
                          alloc.day_label ||
                          alloc.subject_code ||
                          alloc.classroom)
                    );

                    return (
                      <div
                        key={idx}
                        className={idx > 0 ? 'pt-2 border-t border-rose-200/80 space-y-1.5' : 'space-y-1.5'}
                      >
                        <div className="flex items-start gap-2 font-semibold text-rose-800">
                          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                          <span>{msgText}</span>
                        </div>

                        {hasAllocDetails && (
                          <div className="ml-6 p-2.5 rounded-lg bg-white/85 border border-rose-200/80 space-y-1 text-[11px] text-slate-700">
                            <p className="font-bold text-rose-900 uppercase tracking-wide text-[10px]">
                              Where Conflicting Slot Is Allocated
                            </p>
                            {(alloc.day_label || alloc.period_number || alloc.time_range) && (
                              <p>
                                <span className="font-semibold text-slate-600">Schedule:</span>{' '}
                                <span className="font-semibold text-slate-900">
                                  {alloc.day_label || alloc.day_code || ''}
                                  {alloc.period_number ? ` · Period ${alloc.period_number}` : ''}
                                  {alloc.time_range ? ` (${alloc.time_range})` : ''}
                                </span>
                              </p>
                            )}
                            {(alloc.class_name || alloc.department_name || alloc.batch_name) && (
                              <p>
                                <span className="font-semibold text-slate-600">Allocated Class / Dept:</span>{' '}
                                <span className="font-semibold text-slate-900">
                                  {alloc.class_name || 'N/A'}
                                  {alloc.department_name ? ` · ${alloc.department_name}` : ''}
                                  {alloc.semester ? ` · Sem ${alloc.semester}` : ''}
                                </span>
                              </p>
                            )}
                            {(alloc.subject_code || alloc.subject_name) && (
                              <p>
                                <span className="font-semibold text-slate-600">Conflicting Course:</span>{' '}
                                <span className="font-mono font-bold text-rose-800">
                                  {alloc.subject_code}
                                </span>
                                {alloc.subject_name ? ` — ${alloc.subject_name}` : ''}
                                {alloc.subject_category ? ` (${alloc.subject_category})` : ''}
                              </p>
                            )}
                            {alloc.classroom && (
                              <p>
                                <span className="font-semibold text-slate-600">Classroom:</span>{' '}
                                <span className="font-semibold text-slate-900">{alloc.classroom}</span>
                              </p>
                            )}
                            {affectedStudents.length > 0 && (
                              <p className="pt-0.5">
                                <span className="font-semibold text-slate-600">
                                  Affected Student{affectedCount === 1 ? '' : 's'} ({affectedCount}):
                                </span>{' '}
                                <span className="font-semibold text-slate-900">
                                  {affectedStudents
                                    .slice(0, 5)
                                    .map((st) =>
                                      st.name
                                        ? `${st.name}${st.admission_number ? ` (${st.admission_number})` : ''}`
                                        : st.admission_number
                                    )
                                    .join(', ')}
                                  {affectedStudents.length > 5
                                    ? ` +${affectedStudents.length - 5} more`
                                    : ''}
                                </span>
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Subject Type / Category
                </label>
                <select
                  value={selectedAssignmentId}
                  onChange={(e) => handleSelectAssignment(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-800 focus:border-[#085447] outline-none"
                >
                  <option value="">Select Subject Type...</option>
                  {allocatedSubjects.map((s) => {
                    const categoryLabel =
                      s.subject_category_display || formatSubjectTypeLabel(s.paper_type).toUpperCase();
                    return (
                      <option key={s.assignment_id} value={String(s.assignment_id)}>
                        {categoryLabel}
                      </option>
                    );
                  })}
                </select>
                <p className="mt-1.5 text-[11px] text-slate-500 flex items-center gap-1">
                  <UserCheck className="w-3.5 h-3.5 text-[#085447]" />
                  Slots are scheduled strictly by Subject Type across semesters without exposing subject titles or faculty names.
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

      {/* Period Timings Modal */}
      {isTimingsModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-5 py-4 bg-gradient-to-r from-[#085447] to-[#107b70] text-white flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <Clock className="w-4 h-4" />
                  Manage College Period Timings
                </h3>
                <p className="text-[11px] text-emerald-100 mt-0.5">
                  Adjust period start/end times or add new periods across all college timetable schedules.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsTimingsModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3">
              {timingsError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{timingsError}</span>
                </div>
              )}

              <div className="space-y-2">
                {draftTimings.map((row, idx) => (
                  <div
                    key={`timing-row-${idx}`}
                    className="grid grid-cols-12 gap-2 items-center p-2.5 rounded-xl bg-slate-50 border border-slate-200"
                  >
                    <div className="col-span-2">
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">Period #</label>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={row.period_number}
                        onChange={(e) => handleUpdateDraftPeriod(idx, 'period_number', Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-800 outline-none focus:border-[#085447]"
                      />
                    </div>
                    <div className="col-span-3">
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">Label</label>
                      <input
                        type="text"
                        value={row.name}
                        onChange={(e) => handleUpdateDraftPeriod(idx, 'name', e.target.value)}
                        placeholder={`Period ${row.period_number}`}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 outline-none focus:border-[#085447]"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">Start</label>
                      <input
                        type="time"
                        value={row.start_time}
                        onChange={(e) => handleUpdateDraftPeriod(idx, 'start_time', e.target.value)}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-800 outline-none focus:border-[#085447]"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">End</label>
                      <input
                        type="time"
                        value={row.end_time}
                        onChange={(e) => handleUpdateDraftPeriod(idx, 'end_time', e.target.value)}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-800 outline-none focus:border-[#085447]"
                      />
                    </div>
                    <div className="col-span-2 flex items-center gap-1.5 pt-4">
                      <input
                        id={`break-toggle-${idx}`}
                        type="checkbox"
                        checked={Boolean(row.is_break)}
                        onChange={(e) => handleUpdateDraftPeriod(idx, 'is_break', e.target.checked)}
                        className="rounded border-slate-300 text-[#085447] focus:ring-[#085447]"
                      />
                      <label htmlFor={`break-toggle-${idx}`} className="text-[11px] font-semibold text-slate-700 cursor-pointer">
                        Break
                      </label>
                    </div>
                    <div className="col-span-1 flex justify-end pt-4">
                      {row.isNew && (
                        <button
                          type="button"
                          onClick={() => handleRemoveDraftPeriod(idx)}
                          title="Remove unsaved period"
                          className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={handleAddDraftPeriod}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-dashed border-[#085447]/40 bg-emerald-50/40 hover:bg-emerald-50 text-[#085447] text-xs font-bold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add New Period
              </button>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setIsTimingsModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={timingsSaving}
                onClick={handleSaveTimings}
                className="px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {timingsSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Save Period Timings
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Multi-Department / Class Assignment Modal */}
      {isBulkModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-5 py-4 bg-gradient-to-r from-[#085447] to-[#107b70] text-white flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <Layers className="w-4 h-4" />
                  Bulk Assign Subject Type Across Departments &amp; Classes
                </h3>
                <p className="text-[11px] text-emerald-100 mt-0.5">
                  Tick multiple departments or batches to assign a Subject Type for a shared day and period in Semesters 1–3.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsBulkModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {bulkError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{bulkError}</span>
                </div>
              )}

              {bulkResult && (
                <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200 text-xs space-y-2">
                  <div className="font-bold text-emerald-900">
                    {bulkResult.detail}
                  </div>
                  {Array.isArray(bulkResult.skipped) && bulkResult.skipped.length > 0 && (
                    <div className="max-h-28 overflow-y-auto space-y-1 pt-1 border-t border-emerald-200/70">
                      {bulkResult.skipped.map((item, idx) => (
                        <div key={`skip-${idx}`} className="text-[11px] text-amber-800">
                          <span className="font-semibold">{item.academic_class_name}:</span> {item.reason}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Semester (1–3)</label>
                  <select
                    value={bulkSemester}
                    onChange={(e) => {
                      setBulkSemester(e.target.value);
                      setBulkSelectedClassIds([]);
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 focus:border-[#085447] outline-none"
                  >
                    {[1, 2, 3].map((s) => (
                      <option key={`bsem-${s}`} value={String(s)}>
                        Semester {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Day</label>
                  <select
                    value={bulkDay}
                    onChange={(e) => setBulkDay(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 focus:border-[#085447] outline-none"
                  >
                    {DAYS_OF_WEEK.map((d) => (
                      <option key={`bday-${d.code}`} value={d.code}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Period</label>
                  <select
                    value={bulkPeriodNumber}
                    onChange={(e) => setBulkPeriodNumber(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 focus:border-[#085447] outline-none"
                  >
                    <option value="">Select Period...</option>
                    {uniquePeriodTimings
                      .filter((p) => !p.is_break)
                      .map((p) => (
                        <option key={`bp-${p.period_number}`} value={String(p.period_number)}>
                          {p.name} ({p.start_time}–{p.end_time})
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Subject Type</label>
                  <select
                    value={bulkCategory}
                    onChange={(e) => setBulkCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 focus:border-[#085447] outline-none"
                  >
                    {bulkSubjectCategories.map((cat) => (
                      <option key={`bcat-${cat}`} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Department Quick Select */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">Quick Toggle by Department</span>
                  <div className="flex items-center gap-3 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => setBulkSelectedClassIds(bulkEligibleCohorts.map((c) => String(c.id)))}
                      className="text-[#085447] hover:underline cursor-pointer"
                    >
                      Select All ({bulkEligibleCohorts.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setBulkSelectedClassIds([])}
                      className="text-slate-500 hover:underline cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {departments.map((d) => {
                    const deptClasses = bulkEligibleCohorts.filter(
                      (c) => String(c.department_id) === String(d.id)
                    );
                    if (deptClasses.length === 0) return null;
                    const allChecked = deptClasses.every((c) =>
                      bulkSelectedClassIds.includes(String(c.id))
                    );
                    const someChecked =
                      !allChecked &&
                      deptClasses.some((c) => bulkSelectedClassIds.includes(String(c.id)));
                    return (
                      <button
                        key={`bdept-${d.id}`}
                        type="button"
                        onClick={() => handleToggleBulkDept(d.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition cursor-pointer ${
                          allChecked
                            ? 'bg-[#085447] text-white border-[#085447]'
                            : someChecked
                            ? 'bg-emerald-50 text-[#085447] border-emerald-300'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-[#085447]/40'
                        }`}
                      >
                        <span
                          className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                            allChecked
                              ? 'bg-white text-[#085447] border-white'
                              : 'border-slate-300 bg-white'
                          }`}
                        >
                          {allChecked && <Check className="w-2.5 h-2.5" />}
                        </span>
                        {d.name} ({d.code})
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Individual Class Selection */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">
                    Eligible Classes for Semester {bulkSemester} ({bulkSelectedClassIds.length} selected)
                  </span>
                </div>
                {bulkEligibleCohorts.length === 0 ? (
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500 text-center">
                    No active batches have Semester {bulkSemester} enabled right now.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
                    {bulkEligibleCohorts.map((c) => {
                      const checked = bulkSelectedClassIds.includes(String(c.id));
                      return (
                        <label
                          key={`bcls-${c.id}`}
                          className={`flex items-center gap-2.5 p-2.5 rounded-xl border cursor-pointer transition ${
                            checked
                              ? 'bg-emerald-50/70 border-[#085447] text-slate-900'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => handleToggleBulkClass(c.id)}
                            className="rounded border-slate-300 text-[#085447] focus:ring-[#085447]"
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-bold truncate">{c.name}</div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {c.department_name} ({c.department_code}) · {c.academic_year_name}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={bulkReplaceExisting}
                  onChange={(e) => setBulkReplaceExisting(e.target.checked)}
                  className="rounded border-slate-300 text-[#085447] focus:ring-[#085447]"
                />
                Replace existing slots if any selected class already has a slot during this period
              </label>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setIsBulkModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                disabled={bulkSubmitting || bulkSelectedClassIds.length === 0}
                onClick={handleSubmitBulkAssign}
                className="px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {bulkSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Assign Across {bulkSelectedClassIds.length} Class{bulkSelectedClassIds.length === 1 ? '' : 'es'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
