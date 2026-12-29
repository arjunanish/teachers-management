import React, { useState, useEffect, useMemo } from 'react';
import { 
  Calendar, 
  Clock, 
  BookOpen, 
  User, 
  Plus, 
  Trash2, 
  Edit3, 
  AlertCircle, 
  CheckCircle2, 
  Loader2, 
  RefreshCw, 
  ShieldAlert, 
  X,
  Sliders,
  GraduationCap,
  AlertTriangle,
  Lock
} from 'lucide-react';
import { hodService } from '../../api/hodService';
import { useAuth } from '../../context/AuthContext';
import { useHodStream, useResolvedReadOnly } from '../../context/HodStreamContext';
import SquareTimetableGrid, {
  formatSubjectTypeLabel,
} from '../../components/timetable/SquareTimetableGrid';
import { isMbaPgContext } from '../pg/shared/isMbaPgScope';
import { isMcaPgContext } from '../pg/shared/isMcaPgScope';
import PgTimetableView from '../pg/shared/PgTimetableView';

export default function HodTimetable({
  isPrincipalReadOnly = false,
  readOnly = false,
  canEdit = true,
}) {
  const isReadOnlyMode = useResolvedReadOnly({ readOnly, isPrincipalReadOnly, canEdit });
  const { user } = useAuth();
  const hodStream = useHodStream();
  const { isEnglishDept, isSecondLanguageDept, activeCourse, activeStream } = hodStream;
  const [viewMode, setViewMode] = useState('class');

  // Master Academic Datasets
  const [departmentInfo, setDepartmentInfo] = useState({ name: '', code: '' });
  const [programmes, setProgrammes] = useState([]);
  const [classes, setClasses] = useState([]);
  const [baskets, setBaskets] = useState([]);
  const [periods, setPeriods] = useState([]);
  const [slots, setSlots] = useState([]);
  const [faculty, setFaculty] = useState([]);
  const [classrooms, setClassrooms] = useState([]);
  const [allocatedSubjects, setAllocatedSubjects] = useState([]);

  // Teacher Schedule Datasets
  const [teacherSlots, setTeacherSlots] = useState([]);
  const [teacherSlotsLoading, setTeacherSlotsLoading] = useState(false);

  // Selectors
  const [selectedYear, setSelectedYear] = useState('ALL');
  const [selectedClassId, setSelectedClassId] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');
  const [selectedTeacherId, setSelectedTeacherId] = useState('');

  // UI State
  const [loading, setLoading] = useState(true);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [subjectsLoading, setSubjectsLoading] = useState(false);
  const [isSemesterEnabled, setIsSemesterEnabled] = useState(true);
  const [disabledReason, setDisabledReason] = useState('');
  const [error, setError] = useState(null);
  const [actionMsg, setActionMsg] = useState(null);

  // Slot Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingSlot, setEditingSlot] = useState(null);
  const [targetPeriod, setTargetPeriod] = useState(null);
  const [targetDay, setTargetDay] = useState('MON');
  const [selectedAssignmentId, setSelectedAssignmentId] = useState('');
  const [selectedClassroomId, setSelectedClassroomId] = useState('');
  const [formSubmitting, setFormSubmitting] = useState(false);
  const [conflictErrors, setConflictErrors] = useState([]);
  const [canReplaceConflict, setCanReplaceConflict] = useState(false);

  // Period Timings Modal State
  const [isTimingModalOpen, setIsTimingModalOpen] = useState(false);
  const [timingFormData, setTimingFormData] = useState([]);
  const [timingSubmitting, setTimingSubmitting] = useState(false);

  const DAYS_OF_WEEK = [
    { code: 'MON', label: 'Monday' },
    { code: 'TUE', label: 'Tuesday' },
    { code: 'WED', label: 'Wednesday' },
    { code: 'THU', label: 'Thursday' },
    { code: 'FRI', label: 'Friday' }
  ];

  // 1. Fetch Configuration & Periods
  const fetchConfig = async () => {
    try {
      setLoading(true);
      setError(null);

      const [configData, basketsRes, periodsRes, facRes, roomsRes] = await Promise.all([
        hodService.getTimetableConfig({
          scope: 'hod',
          ...(isEnglishDept && activeCourse?.id ? { course_id: activeCourse.id } : {}),
          ...(isEnglishDept && activeStream ? { stream: activeStream } : {}),
        }),
        hodService.getCourseBaskets().catch(() => []),
        hodService.getPeriods().catch(() => []),
        hodService.getFacultyProfiles ? hodService.getFacultyProfiles().catch(() => []) : Promise.resolve([]),
        hodService.getClassrooms ? hodService.getClassrooms().catch(() => []) : Promise.resolve([])
      ]);

      if (configData?.department) {
        setDepartmentInfo(configData.department);
      }
      if (configData?.programmes) {
        setProgrammes(configData.programmes);
      }

      const basketList = Array.isArray(basketsRes) ? basketsRes : basketsRes?.results || [];
      const pList = Array.isArray(periodsRes) ? periodsRes : periodsRes?.results || [];
      const fList = Array.isArray(facRes) ? facRes : facRes?.results || [];
      const rList = Array.isArray(roomsRes) ? roomsRes : (configData?.classrooms || []);
      const cohortList = (configData?.cohorts || []).filter(
        (c) => Array.isArray(c.semesters) && c.semesters.length > 0
      );

      setBaskets(basketList);
      setPeriods(pList);
      setFaculty(fList);
      setClassrooms(rList);
      setClasses(cohortList);

      const hasAnyEnabled = cohortList.length > 0;
      setIsSemesterEnabled(Boolean(hasAnyEnabled && (configData?.is_semester_enabled ?? true)));
      setDisabledReason(configData?.disabled_reason || '');

      let defaultClassId = '';
      if (
        configData?.selected_class?.id &&
        cohortList.some((c) => String(c.id) === String(configData.selected_class.id))
      ) {
        defaultClassId = String(configData.selected_class.id);
      } else if (cohortList.length > 0) {
        defaultClassId = String(cohortList[0].id);
      }
      setSelectedClassId(defaultClassId);
      if (!hasAnyEnabled) {
        setSelectedYear('ALL');
        setSelectedSemester('');
      }

      if (fList.length > 0) {
        setSelectedTeacherId(String(fList[0].id));
      }
    } catch (err) {
      console.error('Failed to load timetable config:', err);
      setError(err?.response?.data?.detail || 'Failed to load Timetable configuration.');
    } finally {
      setLoading(false);
    }
  };

  const isMbaPg = useMemo(
    () =>
      isMbaPgContext({
        user,
        stream: hodStream,
        contextData: {
          academic_level: hodStream?.academicLevel || departmentInfo?.academic_level,
          department_code: hodStream?.departmentCode || departmentInfo?.code,
          department_name: hodStream?.departmentName || departmentInfo?.name,
        },
      }),
    [user, hodStream, departmentInfo]
  );

  const isMcaPg = useMemo(
    () =>
      isMcaPgContext({
        user,
        stream: hodStream,
        contextData: {
          academic_level: hodStream?.academicLevel || departmentInfo?.academic_level,
          department_code: hodStream?.departmentCode || departmentInfo?.code,
          department_name: hodStream?.departmentName || departmentInfo?.name,
        },
      }),
    [user, hodStream, departmentInfo]
  );

  useEffect(() => {
    if (!isMbaPg && !isMcaPg) {
      fetchConfig();
    }
  }, [isMbaPg, isMcaPg, isEnglishDept, activeCourse?.id, activeStream]);

  // 2. Year & Cohort Filtering (Strictly Admin-enabled years and cohorts)
  const availableYears = useMemo(() => {
    const map = new Map();
    classes.forEach((c) => {
      const hasEnabledSems = Array.isArray(c.semesters) && c.semesters.length > 0;
      if (c.year_number && hasEnabledSems) {
        map.set(Number(c.year_number), c.year_display || `${c.year_number} Year`);
      }
    });
    return Array.from(map.entries())
      .map(([value, label]) => ({ value: String(value), label }))
      .sort((a, b) => Number(a.value) - Number(b.value));
  }, [classes]);

  useEffect(() => {
    if (
      selectedYear !== 'ALL' &&
      !availableYears.some((y) => String(y.value) === String(selectedYear))
    ) {
      setSelectedYear('ALL');
    }
  }, [availableYears, selectedYear]);

  const filteredClasses = useMemo(() => {
    const enabledOnly = classes.filter(
      (c) => Array.isArray(c.semesters) && c.semesters.length > 0
    );
    if (selectedYear === 'ALL') return enabledOnly;
    return enabledOnly.filter((c) => String(c.year_number) === String(selectedYear));
  }, [classes, selectedYear]);

  useEffect(() => {
    if (filteredClasses.length > 0) {
      if (!filteredClasses.some((c) => String(c.id) === String(selectedClassId))) {
        setSelectedClassId(String(filteredClasses[0].id));
      }
    } else if (selectedClassId) {
      setSelectedClassId('');
    }
  }, [filteredClasses, selectedClassId]);

  const activeClass = useMemo(() => {
    return filteredClasses.find(c => String(c.id) === String(selectedClassId)) || filteredClasses[0] || null;
  }, [filteredClasses, selectedClassId]);

  // 3. Dynamic Semesters for Selected Batch (Strictly Admin-enabled semesters from hod-config)
  const availableSemesters = useMemo(() => {
    if (!selectedClassId || !activeClass) return [];
    if (Array.isArray(activeClass.semesters)) {
      return [...activeClass.semesters]
        .map(Number)
        .filter((n) => !isNaN(n) && n > 0 && (!isSecondLanguageDept || n <= 3))
        .sort((a, b) => a - b);
    }
    return [];
  }, [selectedClassId, activeClass, isSecondLanguageDept]);

  useEffect(() => {
    if (availableSemesters.length > 0) {
      if (!selectedSemester || !availableSemesters.includes(Number(selectedSemester))) {
        setSelectedSemester(String(availableSemesters[0]));
      }
    } else {
      setSelectedSemester('');
    }
  }, [availableSemesters, selectedSemester]);

  // 4. Fetch Mapped Teacher Assignments (Strict Admin-enabled semester & TeacherAssignment lookup)
  useEffect(() => {
    let active = true;
    const fetchAllocatedSubjects = async () => {
      if (!selectedClassId || availableSemesters.length === 0 || !selectedSemester) {
        if (!active) return;
        setAllocatedSubjects([]);
        setIsSemesterEnabled(false);
        setDisabledReason(
          selectedClassId
            ? 'No semester is currently enabled by System Admin for this cohort. Timetable editing is closed.'
            : ''
        );
        return;
      }
      // Wait for selectedSemester to settle within availableSemesters after cohort change
      if (!availableSemesters.includes(Number(selectedSemester))) {
        return;
      }
      try {
        setSubjectsLoading(true);
        let allocList = [];

        const configRes = await hodService.getTimetableConfig({
          academic_class: selectedClassId,
          semester: selectedSemester,
          scope: 'hod',
          ...(isEnglishDept && activeCourse?.id ? { course_id: activeCourse.id } : {}),
          ...(isEnglishDept && activeStream ? { stream: activeStream } : {}),
        });
        if (!active) return;
        const semEnabled = Boolean(configRes?.is_semester_enabled);
        setIsSemesterEnabled(semEnabled);
        setDisabledReason(configRes?.disabled_reason || '');

        if (!semEnabled) {
          setAllocatedSubjects([]);
          return;
        }

        if (Array.isArray(configRes?.allocated_subjects)) {
          allocList = configRes.allocated_subjects.filter(
            (a) => Boolean(a.assignment_id && (a.teacher_id || a.assigned_teacher_id))
          );
        }

        if (allocList.length === 0 && typeof hodService.getCourseBasketByContext === 'function') {
          const res = await hodService.getCourseBasketByContext({
            academic_class_id: selectedClassId,
            semester: selectedSemester
          });
          const rawMapped = res?.mapped_assignments || res?.allocated_subjects || res?.subjects || [];
          allocList = rawMapped.filter(
            (s) => Boolean(s.assignment_id && (s.teacher_id || s.assigned_teacher_id))
          );
        }

        if (active) setAllocatedSubjects(allocList);
      } catch (err) {
        console.warn('Timetable allocation lookup error:', err);
        if (active) setAllocatedSubjects([]);
      } finally {
        if (active) setSubjectsLoading(false);
      }
    };

    fetchAllocatedSubjects();
    return () => {
      active = false;
    };
  }, [selectedClassId, selectedSemester, availableSemesters]);

  // 5. Fetch Class Timetable Slots
  const fetchSlots = async () => {
    if (
      !selectedClassId ||
      selectedClassId === 'ALL' ||
      isNaN(Number(selectedClassId)) ||
      !selectedSemester ||
      isNaN(Number(selectedSemester)) ||
      availableSemesters.length === 0
    ) {
      setSlots([]);
      return;
    }
    try {
      setSlotsLoading(true);
      const slotParams = {
        academic_class: selectedClassId,
        semester: selectedSemester,
        scope: 'hod'
      };
      const res = await hodService.getTimetableSlots(slotParams);
      const list = Array.isArray(res) ? res : res?.results || [];
      setSlots(list);
    } catch (err) {
      console.error('Failed to load slots:', err);
      setSlots([]);
    } finally {
      setSlotsLoading(false);
    }
  };

  useEffect(() => {
    fetchSlots();
  }, [selectedClassId, selectedSemester]);

  // 6. Fetch Teacher Schedule Slots
  const fetchTeacherSlots = async () => {
    if (!selectedTeacherId || selectedTeacherId === 'ALL' || isNaN(Number(selectedTeacherId))) {
      setTeacherSlots([]);
      return;
    }
    try {
      setTeacherSlotsLoading(true);
      const res = await hodService.getTimetableSlots({ teacher_id: selectedTeacherId, scope: 'hod' });
      const list = Array.isArray(res) ? res : res?.results || [];
      setTeacherSlots(list);
    } catch (err) {
      console.error('Failed to load teacher slots:', err);
      setTeacherSlots([]);
    } finally {
      setTeacherSlotsLoading(false);
    }
  };

  useEffect(() => {
    if (viewMode === 'teacher' && selectedTeacherId) {
      fetchTeacherSlots();
    }
  }, [viewMode, selectedTeacherId]);

  // 7. Period Columns with Timings
  const periodColumns = useMemo(() => {
    const map = new Map();
    periods.forEach(p => {
      if (!map.has(p.period_number)) {
        map.set(p.period_number, {
          period_number: p.period_number,
          start_time: p.start_time?.slice(0, 5),
          end_time: p.end_time?.slice(0, 5),
          is_break: p.is_break,
          name: p.name || `Period ${p.period_number}`
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.period_number - b.period_number);
  }, [periods]);

  // 8. Class Slot Matrix (deduplicated per day/period preferring locked/latest slot)
  const slotMatrix = useMemo(() => {
    const matrix = {};
    slots.forEach(s => {
      const pDetail = s.period_detail || s.period;
      const dayCode = pDetail?.day_of_week || s.day_of_week;
      const periodNum = pDetail?.period_number || s.period_number;
      if (dayCode && periodNum) {
        const key = `${dayCode}_${periodNum}`;
        const prev = matrix[key];
        if (!prev || ((s?.is_locked ? 1 : 0) > (prev?.is_locked ? 1 : 0)) || Number(s?.id || 0) > Number(prev?.id || 0)) {
          matrix[key] = s;
        }
      }
    });
    return matrix;
  }, [slots]);

  // 9. Teacher Slot Matrix
  const teacherSlotMatrix = useMemo(() => {
    const matrix = {};
    teacherSlots.forEach(s => {
      const pDetail = s.period_detail || s.period;
      const dayCode = pDetail?.day_of_week || s.day_of_week;
      const periodNum = pDetail?.period_number || s.period_number;
      if (dayCode && periodNum) {
        matrix[`${dayCode}_${periodNum}`] = s;
      }
    });
    return matrix;
  }, [teacherSlots]);

  const activeTeacher = useMemo(() => {
    return faculty.find(f => String(f.id) === String(selectedTeacherId));
  }, [faculty, selectedTeacherId]);

  // Modal Handlers
  const handleOpenCreateSlot = (dayCode, periodObj) => {
    if (Number(selectedSemester) > 0 && Number(selectedSemester) <= 3) return;
    setEditingSlot(null);
    setTargetDay(dayCode);
    const classAyId = activeClass?.academic_year_id ? Number(activeClass.academic_year_id) : null;
    const matched =
      (classAyId &&
        periods.find(
          (p) =>
            Number(p.academic_year) === classAyId &&
            p.day_of_week === dayCode &&
            Number(p.period_number) === Number(periodObj.period_number)
        )) ||
      periods.find(p => p.day_of_week === dayCode && Number(p.period_number) === Number(periodObj.period_number));
    setTargetPeriod(matched || periodObj);
    setSelectedAssignmentId('');
    setSelectedClassroomId('');
    setConflictErrors([]);
    setCanReplaceConflict(false);
    setIsModalOpen(true);
  };

  const handleOpenEditSlot = (slot) => {
    if ((Number(selectedSemester) > 0 && Number(selectedSemester) <= 3) || slot?.is_locked) return;
    setEditingSlot(slot);
    const pDetail = slot.period_detail;
    if (pDetail) {
      setTargetDay(pDetail.day_of_week);
      const matched = periods.find(p => p.id === slot.period);
      setTargetPeriod(matched || pDetail);
    }
    const assignId = slot.teacher_assignment?.id || slot.teacher_assignment;
    setSelectedAssignmentId(String(assignId || ''));
    setSelectedClassroomId(slot.classroom ? String(slot.classroom) : '');
    setConflictErrors([]);
    setCanReplaceConflict(false);
    setIsModalOpen(true);
  };

  const submitSlot = async ({ replaceExisting = false } = {}) => {
    if (!selectedClassId) {
      setConflictErrors(['Please select an academic class before assigning a slot.']);
      return;
    }
    if (!selectedAssignmentId) {
      setConflictErrors(['Please select a subject and teacher before confirming assignment.']);
      return;
    }
    if (!targetPeriod?.id) {
      setConflictErrors([
        'Period definition is missing for this day and period. Click Refresh to reload timetable periods.'
      ]);
      return;
    }

    try {
      setFormSubmitting(true);
      setConflictErrors([]);
      setCanReplaceConflict(false);

      const matchedAssigned = allocatedSubjects.find(
        a => String(a.assignment_id) === String(selectedAssignmentId)
      );

      if (matchedAssigned && matchedAssigned.is_cross_department && matchedAssigned.approval_status === 'REJECTED') {
        setConflictErrors([
          `Cannot schedule ${matchedAssigned.teacher_name}. This cross-department allocation was rejected by ${matchedAssigned.teacher_department || 'Home Department'}.`
        ]);
        setFormSubmitting(false);
        return;
      }

      const pType = String(matchedAssigned?.paper_type || '').toUpperCase();
      const basketItemId = matchedAssigned?.course_basket_item_id || matchedAssigned?.basket_item_id || null;
      const hasBasketItem = Boolean(basketItemId);
      const isBasketElectiveSlot = Boolean(
        hasBasketItem &&
          (matchedAssigned?.is_sharing ||
            pType.includes('MDC') ||
            pType.includes('MINOR') ||
            pType.includes('SECOND_LANG') ||
            pType.includes('LANGUAGE') ||
            pType.includes('ELECTIVE') ||
            pType.includes('DSE') ||
            pType.includes('MULTI'))
      );

      const payload = {
        period: Number(targetPeriod.id),
        slot_type: isBasketElectiveSlot ? 'BASKET_ELECTIVE' : 'CORE',
        academic_class: Number(selectedClassId),
        teacher_assignment: Number(selectedAssignmentId),
        course_basket_item: isBasketElectiveSlot ? basketItemId : null,
        course_category: matchedAssigned?.paper_type || 'CORE',
        classroom: selectedClassroomId ? Number(selectedClassroomId) : null,
        is_active: true,
        replace_existing: Boolean(replaceExisting),
      };

      let savedSlot = null;
      if (editingSlot?.id) {
        savedSlot = await hodService.updateTimetableSlot(editingSlot.id, payload);
      } else {
        savedSlot = await hodService.createTimetableSlot(payload);
      }

      const isPendingCross = Boolean(
        savedSlot?.is_pending_approval ||
        savedSlot?.is_active === false ||
        (matchedAssigned?.is_cross_department && matchedAssigned?.approval_status !== 'APPROVED')
      );
      setActionMsg({
        type: 'success',
        text: isPendingCross
          ? `Slot saved in PENDING state and routed to ${matchedAssigned?.teacher_department || 'target'} HOD for approval.`
          : editingSlot?.id || replaceExisting
          ? 'Timetable slot updated successfully.'
          : 'Lecture slot scheduled successfully.',
      });

      setIsModalOpen(false);
      window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
      if (
        matchedAssigned?.assignment_class_id &&
        String(matchedAssigned.assignment_class_id) !== String(selectedClassId)
      ) {
        setSelectedClassId(String(matchedAssigned.assignment_class_id));
      } else {
        await fetchSlots();
      }
      if (viewMode === 'teacher') await fetchTeacherSlots();
      setTimeout(() => setActionMsg(null), 5000);
    } catch (err) {
      const resData = err.response?.data;
      const parsedErrors = [];
      let allowReplace = Boolean(resData?.can_replace);

      if (Array.isArray(resData?.conflicts) && resData.conflicts.length > 0) {
        resData.conflicts.forEach((c) => {
          if (c?.message) parsedErrors.push(c.message);
          if (c?.can_replace) allowReplace = true;
        });
      } else if (typeof resData === 'string') {
        parsedErrors.push(resData);
      } else if (resData?.detail) {
        parsedErrors.push(resData.detail);
      } else if (resData?.teacher_assignment) {
        parsedErrors.push(Array.isArray(resData.teacher_assignment) ? resData.teacher_assignment.join(', ') : resData.teacher_assignment);
      } else if (resData?.non_field_errors) {
        parsedErrors.push(...resData.non_field_errors);
      } else if (resData && typeof resData === 'object') {
        Object.entries(resData).forEach(([field, msg]) => {
          if (field === 'conflicts' || field === 'can_replace') return;
          const text = Array.isArray(msg) ? msg.join(', ') : String(msg);
          parsedErrors.push(`${field}: ${text}`);
        });
      }
      setCanReplaceConflict(allowReplace);
      setConflictErrors(parsedErrors.length > 0 ? parsedErrors : ['Unable to schedule slot.']);
    } finally {
      setFormSubmitting(false);
    }
  };

  const handleSubmitSlot = async (e) => {
    e.preventDefault();
    await submitSlot({ replaceExisting: false });
  };

  const handleDeleteSlot = async (slotId) => {
    if (!window.confirm('Delete this scheduled lecture slot?')) return;
    try {
      setSlots(prev => prev.filter(s => s.id !== slotId));
      setTeacherSlots(prev => prev.filter(s => s.id !== slotId));
      await hodService.deleteTimetableSlot(slotId);
      setActionMsg({ type: 'success', text: 'Lecture slot removed successfully.' });
      setTimeout(() => setActionMsg(null), 3000);
    } catch (err) {
      fetchSlots();
      alert(err.response?.data?.detail || 'Failed to remove slot.');
    }
  };

  // Timing Modal Handlers
  const handleOpenTimingModal = () => {
    setTimingFormData(
      periodColumns.map(p => ({
        period_number: p.period_number,
        name: p.name,
        start_time: p.start_time || '09:00',
        end_time: p.end_time || '10:00',
        is_break: p.is_break || false
      }))
    );
    setIsTimingModalOpen(true);
  };

  const handleSaveTimings = async (e) => {
    e.preventDefault();
    try {
      setTimingSubmitting(true);
      if (typeof hodService.updatePeriodTimings === 'function') {
        await hodService.updatePeriodTimings(timingFormData);
      }
      setActionMsg({ type: 'success', text: 'College period timings updated successfully!' });
      setIsTimingModalOpen(false);
      const periodsRes = await hodService.getPeriods();
      setPeriods(Array.isArray(periodsRes) ? periodsRes : periodsRes?.results || []);
      setTimeout(() => setActionMsg(null), 4000);
    } catch (err) {
      alert(err?.response?.data?.detail || 'Failed to update period timings.');
    } finally {
      setTimingSubmitting(false);
    }
  };

  if (isMbaPg || isMcaPg) {
    return (
      <PgTimetableView
        key={`hod-pg-tt-${isMbaPg ? 'MBA' : 'MCA'}-${isReadOnlyMode ? 'ro' : 'rw'}`}
        programme={isMbaPg ? 'MBA' : 'MCA'}
        role={isReadOnlyMode ? 'PRINCIPAL' : 'HOD'}
        readOnly={isReadOnlyMode}
      />
    );
  }

  if (loading) {
    return (
      <div className="py-24 flex items-center justify-center space-x-3">
        <Loader2 className="w-8 h-8 text-teal-700 animate-spin" />
        <span className="text-xs font-bold text-slate-600">Loading Department Timetable...</span>
      </div>
    );
  }

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-4 animate-fadeIn pb-12 font-sans text-slate-800">
      
      {/* 1. Dynamic Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5">
            ACADEMIC OPERATIONS · {departmentInfo.name?.toUpperCase() || (departmentInfo.code ? `DEPARTMENT OF ${departmentInfo.code.toUpperCase()}` : 'DEPARTMENT TIMETABLE')}
          </p>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Timetable
          </h1>
          <p className="text-xs text-slate-400 font-medium">
            Schedule approved curriculum papers across academic sessions, batches, and semesters.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
          <div className="inline-flex p-1 bg-slate-100 rounded-xl gap-1">
            <button
              type="button"
              onClick={() => setViewMode('class')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                viewMode === 'class' ? 'bg-[#0f766e] text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Class Timetable
            </button>
            <button
              type="button"
              onClick={() => setViewMode('teacher')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                viewMode === 'teacher' ? 'bg-[#0f766e] text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Teacher Schedule
            </button>
          </div>

          {!isReadOnlyMode && (
            <button
              type="button"
              onClick={handleOpenTimingModal}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-xl text-xs font-bold text-[#0f766e] shadow-2xs transition cursor-pointer"
            >
              <Clock className="w-3.5 h-3.5 text-teal-700" /> Period Timings
            </button>
          )}

          <button
            onClick={async () => {
              await fetchConfig();
              if (viewMode === 'class') await fetchSlots();
              else await fetchTeacherSlots();
            }}
            disabled={loading || slotsLoading || teacherSlotsLoading}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${(slotsLoading || teacherSlotsLoading) ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Global Alerts */}
      {actionMsg && (
        <div className="p-3.5 rounded-xl text-xs font-bold flex items-center gap-2 bg-emerald-50 text-emerald-800 border border-emerald-200">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{actionMsg.text}</span>
        </div>
      )}

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 rounded-2xl text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* 2. Class Selectors with Dynamic Programme */}
      {viewMode === 'class' && (
        <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                1. Academic Year
              </label>
              <select
                value={availableYears.length === 0 ? '' : selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                disabled={availableYears.length === 0}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-teal-700 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {availableYears.length === 0 ? (
                  <option value="">No Enabled Years</option>
                ) : (
                  <>
                    <option value="ALL">All Years</option>
                    {availableYears.map((yr) => (
                      <option key={`yr-${yr.value}`} value={yr.value}>
                        {yr.label}
                      </option>
                    ))}
                  </>
                )}
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                2. Cohort / Academic Batch
              </label>
              <select
                value={selectedClassId}
                onChange={(e) => setSelectedClassId(e.target.value)}
                disabled={filteredClasses.length === 0}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-teal-700 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {filteredClasses.length === 0 ? (
                  <option value="">No Enabled Cohorts</option>
                ) : (
                  filteredClasses.map((cls, idx) => (
                    <option key={`cls-cohort-${cls.id || idx}`} value={cls.id}>
                      {cls.year_display || `${cls.year_number} Year`} ({cls.academic_year_name || 'Active Batch'})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                3. Programme
              </label>
              <div className="w-full px-3 py-2 bg-teal-50/50 border border-teal-200 rounded-xl text-xs font-bold text-[#0f766e] truncate">
                {activeClass?.course_name || (availableYears.length > 0 ? programmes[0]?.name : '') || departmentInfo.name || 'Academic Programme'}
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                4. Semester Term
              </label>
              <select
                value={selectedSemester}
                onChange={(e) => setSelectedSemester(e.target.value)}
                disabled={availableSemesters.length === 0}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-teal-700 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {availableSemesters.length === 0 ? (
                  <option value="">Disabled by Admin</option>
                ) : (
                  availableSemesters.map((semNum, idx) => (
                    <option key={`sem-opt-${selectedClassId}-${semNum}-${idx}`} value={semNum}>
                      Semester {semNum}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between text-xs text-slate-500 gap-2">
            <div className="flex items-center gap-2">
              <span className="font-bold text-slate-800">
                {departmentInfo.code || 'DEPT'} ·{' '}
                {activeClass
                  ? `${activeClass.year_display || `Year ${activeClass.year_number}`} (${activeClass.academic_year_name || ''})`
                  : 'No Enabled Cohort'}
              </span>
              <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 font-bold text-[10px] border border-teal-200">
                {selectedSemester ? `Semester ${selectedSemester}` : 'No Active Semester'}
              </span>
              {activeClass?.class_teacher_name && (
                <span className="text-[11px] text-slate-500 font-medium">
                  · Class Teacher: <strong className="text-slate-700">{activeClass.class_teacher_name}</strong>
                </span>
              )}
            </div>
            <div>
              <span>Curriculum Papers: <strong>{allocatedSubjects.length}</strong></span>
              <span className="mx-2">·</span>
              <span>Allocated Teachers: <strong className="text-teal-800">{allocatedSubjects.length}</strong></span>
            </div>
          </div>

          {(!isSemesterEnabled || availableSemesters.length === 0) && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-xs flex items-center gap-2 font-semibold">
              <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                {disabledReason || 'No active semester is currently enabled by System Admin for this cohort. Timetable editing and slot assignment are closed.'}
              </span>
            </div>
          )}

          {isSemesterEnabled && Number(selectedSemester) > 0 && Number(selectedSemester) <= 3 && (
            <div className="p-3 bg-teal-50 border border-teal-200 rounded-xl text-teal-950 text-xs flex items-center gap-2 font-semibold">
              <Lock className="w-4 h-4 text-[#085447] shrink-0" />
              <span>
                Master Timetable Governance: Semesters 1–3 are scheduled and locked by the Principal Master Timetable (read-only here). Switch to Semester 4+ to manage department timetables.
              </span>
            </div>
          )}

          {isSemesterEnabled && Number(selectedSemester) >= 4 && !subjectsLoading && allocatedSubjects.length === 0 && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-950 text-xs flex items-center gap-2 font-semibold">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                Semester {selectedSemester} is enabled, but no subject-teacher allocations were found for this cohort yet. Add subjects to the Course Basket and assign faculty under Faculty &rarr; Subject Allocation to schedule periods.
              </span>
            </div>
          )}
        </div>
      )}

      {/* 3. Subject-Wise & Assigned Teacher Summary + Class Timetable Square-Box Grid View */}
      {viewMode === 'class' && (
        <div className="space-y-4">
          {allocatedSubjects.length > 0 && (
            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-[#085447]" />
                  <span>Subject-Wise &amp; Assigned Faculty ({selectedSemester ? `Semester ${selectedSemester}` : 'Cohort'})</span>
                </h3>
                <span className="text-[11px] font-semibold text-slate-500">
                  {allocatedSubjects.length} paper{allocatedSubjects.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {allocatedSubjects.map((subj) => {
                  const scheduledCount = slots.filter(
                    (sl) => Number(sl.teacher_assignment) === Number(subj.assignment_id) ||
                      (sl.subject_id && Number(sl.subject_id) === Number(subj.subject_id) && Number(sl.teacher_id) === Number(subj.teacher_id))
                  ).length;
                  return (
                    <div
                      key={`hod-subj-map-${subj.assignment_id}`}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200/80 bg-slate-50/60"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="px-1.5 py-0.5 rounded bg-[#085447]/10 text-[#085447] text-[9.5px] font-extrabold uppercase">
                            {formatSubjectTypeLabel(subj.paper_type)}
                          </span>
                          <span className="text-[10.5px] font-mono font-bold text-slate-500 truncate">
                            {subj.subject_code}
                          </span>
                        </div>
                        <p className="text-xs font-bold text-slate-900 truncate mt-0.5">
                          {subj.subject_name}
                        </p>
                        <p className="text-[11px] font-semibold text-teal-800 truncate">
                          Faculty: {subj.teacher_name}
                        </p>
                      </div>
                      <span className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10.5px] font-bold text-slate-700 shrink-0">
                        {scheduledCount} {scheduledCount === 1 ? 'hr' : 'hrs'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-4">
            <SquareTimetableGrid
              slots={slots}
              periods={periods}
              editable={!isReadOnlyMode && Boolean(isSemesterEnabled && availableSemesters.length > 0 && Number(selectedSemester) >= 4)}
              onCreateSlot={handleOpenCreateSlot}
              onEditSlot={handleOpenEditSlot}
              onDeleteSlot={handleDeleteSlot}
              showTeacher={true}
              showClassLabel={false}
              emptyLabel="Free"
            />
          </div>
        </div>
      )}

      {/* 4. Complete Teacher Weekly Schedule View */}
      {viewMode === 'teacher' && (
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-slate-100 gap-3">
            <div>
              <div className="flex items-center gap-2">
                <User className="w-4 h-4 text-teal-700" />
                <h3 className="text-sm font-bold text-slate-900">
                  {activeTeacher?.full_name || activeTeacher?.username || 'Faculty'} Weekly Timetable
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 font-bold text-[10px] border border-teal-200">
                  {activeTeacher?.employee_id || 'Faculty Assigned'}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Weekly scheduled lectures across all batches and semesters. Total Weekly Hours: <strong>{teacherSlots.length}</strong>
              </p>
            </div>

            <div className="flex items-center gap-2">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Select Faculty:</label>
              <select
                value={selectedTeacherId}
                onChange={(e) => setSelectedTeacherId(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 border border-teal-300 rounded-xl text-xs font-bold text-[#0f766e] outline-none cursor-pointer focus:ring-1 focus:ring-teal-500 min-w-[200px]"
              >
                {faculty.map((f, idx) => (
                  <option key={`fac-opt-${f.id || idx}`} value={f.id}>
                    {f.full_name || f.username} ({f.employee_id || 'Faculty'})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {teacherSlotsLoading ? (
            <div className="py-20 flex items-center justify-center space-x-2 text-slate-500 text-xs">
              <Loader2 className="w-5 h-5 animate-spin text-teal-700" />
              <span>Loading weekly schedule for {activeTeacher?.full_name || 'Faculty'}...</span>
            </div>
          ) : (
            <SquareTimetableGrid
              slots={teacherSlots}
              periods={periods}
              editable={false}
              showTeacher={false}
              showClassLabel={true}
              emptyLabel="Free"
            />
          )}
        </div>
      )}

      {/* 5. Slot Scheduling Modal with Cross-Department Guard */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 animate-fadeIn border border-slate-100">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {editingSlot ? 'Modify Lecture Slot' : 'Schedule Lecture Slot'}
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {DAYS_OF_WEEK.find(d => d.code === targetDay)?.label || targetDay} · {targetPeriod?.name || `Period ${targetPeriod?.period_number}`} ({targetPeriod?.start_time?.slice(0, 5)}–{targetPeriod?.end_time?.slice(0, 5)})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {conflictErrors.length > 0 && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs space-y-2">
                <div className="flex items-center gap-1.5 font-bold">
                  <ShieldAlert className="w-4 h-4 text-rose-600" />
                  <span>Scheduling Conflict / Restriction:</span>
                </div>
                <ul className="list-disc pl-5 text-[11px] space-y-0.5 font-medium">
                  {conflictErrors.map((err, idx) => (
                    <li key={`conflict-item-${idx}`}>{err}</li>
                  ))}
                </ul>
                {canReplaceConflict && (
                  <div className="pt-1 flex justify-end">
                    <button
                      type="button"
                      disabled={formSubmitting}
                      onClick={() => submitSlot({ replaceExisting: true })}
                      className="px-3 py-1.5 bg-rose-700 hover:bg-rose-800 text-white rounded-lg text-[11px] font-bold transition cursor-pointer disabled:opacity-50"
                    >
                      Replace Existing Slot
                    </button>
                  </div>
                )}
              </div>
            )}

            <form onSubmit={handleSubmitSlot} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  Select Teaching Assignment (Semester {selectedSemester}) *
                </label>
                {subjectsLoading ? (
                  <div className="py-3 flex items-center gap-2 text-slate-400">
                    <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
                    <span>Loading Semester {selectedSemester} faculty assignments...</span>
                  </div>
                ) : allocatedSubjects.length === 0 ? (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-xs">
                    <p className="font-bold">No Allocated Teachers Found for Semester {selectedSemester}</p>
                    <p className="text-[11px] mt-0.5">
                      Please assign subjects to teachers under <strong>Subject Allocation</strong> for this semester first.
                    </p>
                  </div>
                ) : (
                  <select
                    required
                    value={selectedAssignmentId}
                    onChange={(e) => setSelectedAssignmentId(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-teal-700 cursor-pointer"
                  >
                    <option value="">Choose subject and instructor...</option>
                    {allocatedSubjects.map((a, idx) => {
                      const assignId = a.assignment_id;
                      const code = a.subject_code || a.code;
                      const name = a.subject_name || a.name;
                      const teacher = a.teacher_name || a.assigned_teacher_name;
                      const isPending = a.is_cross_department && a.approval_status === 'PENDING';
                      const isRejected = a.is_cross_department && a.approval_status === 'REJECTED';

                      return (
                        <option
                          key={`assign-opt-${assignId || idx}`}
                          value={assignId}
                          disabled={isRejected}
                          className={isRejected ? 'text-rose-400 bg-slate-100' : 'text-slate-800 font-bold'}
                        >
                          [{formatSubjectTypeLabel(a.paper_type)}] {code} · {name} — Faculty: {teacher}
                          {isPending ? ` [Pending ${a.teacher_department || 'External'} HOD Approval]` : ''}
                          {isRejected ? ` [Rejected]` : ''}
                        </option>
                      );
                    })}
                  </select>
                )}
                {(() => {
                  const chosen = allocatedSubjects.find(
                    (a) => String(a.assignment_id) === String(selectedAssignmentId)
                  );
                  if (chosen && chosen.is_cross_department && chosen.approval_status !== 'APPROVED') {
                    return (
                      <div className="mt-2 p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 font-medium">
                        Cross-department faculty selected ({chosen.teacher_department || 'External Department'}). This slot will stay in <strong>PENDING</strong> state until approved by their department HOD.
                      </div>
                    );
                  }
                  return null;
                })()}
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  Classroom (Optional)
                </label>
                <select
                  value={selectedClassroomId}
                  onChange={(e) => setSelectedClassroomId(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-teal-700 cursor-pointer"
                >
                  <option value="">No Classroom Assigned</option>
                  {classrooms.map((room) => (
                    <option key={room.id} value={room.id}>
                      {room.room_number}{room.building ? ` · ${room.building}` : ''} (Cap: {room.capacity})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={formSubmitting || allocatedSubjects.length === 0}
                  className="px-4 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold disabled:opacity-50 transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                >
                  {formSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {editingSlot ? 'Update Slot' : 'Confirm Assignment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 6. Period Timings Modal */}
      {isTimingModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 animate-fadeIn border border-slate-100">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-teal-700" />
                  Configure Daily Period Timings
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Adjust schedule timings across all days for teachers and students.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsTimingModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveTimings} className="space-y-3 text-xs">
              <div className="max-h-[350px] overflow-y-auto space-y-2.5 pr-1">
                {timingFormData.map((p, idx) => (
                  <div key={`period-timing-${p.period_number}-${idx}`} className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 flex items-center justify-between gap-3">
                    <div className="w-28 font-bold text-slate-800">
                      <span>Period {p.period_number}</span>
                    </div>

                    <div className="flex items-center gap-2">
                      <div>
                        <label className="block text-[9.5px] font-bold text-slate-400 uppercase">Start</label>
                        <input
                          type="time"
                          required
                          value={p.start_time}
                          onChange={(e) => {
                            const val = e.target.value;
                            setTimingFormData(prev => prev.map((item, i) => i === idx ? { ...item, start_time: val } : item));
                          }}
                          className="px-2 py-1 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 outline-none focus:border-teal-700"
                        />
                      </div>
                      <span className="text-slate-400 mt-3">–</span>
                      <div>
                        <label className="block text-[9.5px] font-bold text-slate-400 uppercase">End</label>
                        <input
                          type="time"
                          required
                          value={p.end_time}
                          onChange={(e) => {
                            const val = e.target.value;
                            setTimingFormData(prev => prev.map((item, i) => i === idx ? { ...item, end_time: val } : item));
                          }}
                          className="px-2 py-1 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 outline-none focus:border-teal-700"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsTimingModalOpen(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={timingSubmitting}
                  className="px-4 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold disabled:opacity-50 transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                >
                  {timingSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save Period Timings
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}