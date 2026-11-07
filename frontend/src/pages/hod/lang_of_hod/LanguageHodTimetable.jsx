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
  GraduationCap,
  Languages
} from 'lucide-react';
// ലൈൻ 3 & 4 ഇപ്രകാരം മാറ്റുക:
import { hodService } from "../../../api/hodService";
import { useAuth } from "../../../context/AuthContext";

export default function LanguageHodTimetable() {
  const { user } = useAuth();
  const [viewMode, setViewMode] = useState('class');

  // Master Academic Datasets
  const [departmentInfo, setDepartmentInfo] = useState({ name: '', code: '' });
  const [programmes, setProgrammes] = useState([]);
  const [classes, setClasses] = useState([]);
  const [baskets, setBaskets] = useState([]);
  const [periods, setPeriods] = useState([]);
  const [slots, setSlots] = useState([]);
  const [faculty, setFaculty] = useState([]);
  const [allocatedSubjects, setAllocatedSubjects] = useState([]);

  // Teacher Schedule Datasets
  const [teacherSlots, setTeacherSlots] = useState([]);
  const [teacherSlotsLoading, setTeacherSlotsLoading] = useState(false);

  // Dual-Programme Selectors
  const [selectedProgrammeId, setSelectedProgrammeId] = useState('');
  const [selectedClassId, setSelectedClassId] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('1');
  const [selectedTeacherId, setSelectedTeacherId] = useState('');

  // UI State
  const [loading, setLoading] = useState(true);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [subjectsLoading, setSubjectsLoading] = useState(false);
  const [error, setError] = useState(null);
  const [actionMsg, setActionMsg] = useState(null);

  // Slot Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingSlot, setEditingSlot] = useState(null);
  const [targetPeriod, setTargetPeriod] = useState(null);
  const [targetDay, setTargetDay] = useState('MON');
  const [selectedAssignmentId, setSelectedAssignmentId] = useState('');
  const [formSubmitting, setFormSubmitting] = useState(false);
  const [conflictErrors, setConflictErrors] = useState([]);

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

  // 1. Fetch Configuration & Datasets
  const fetchConfig = async () => {
    try {
      setLoading(true);
      setError(null);

      const [configData, basketsRes, periodsRes, facRes] = await Promise.all([
        hodService.getTimetableConfig(),
        hodService.getCourseBaskets(),
        hodService.getPeriods(),
        hodService.getFacultyProfiles ? hodService.getFacultyProfiles() : Promise.resolve([])
      ]);

      if (configData?.department) {
        setDepartmentInfo(configData.department);
      }
      
      const progList = configData?.programmes || [];
      setProgrammes(progList);
      if (progList.length > 0) {
        setSelectedProgrammeId(String(progList[0].id));
      }

      const basketList = Array.isArray(basketsRes) ? basketsRes : basketsRes?.results || [];
      const pList = Array.isArray(periodsRes) ? periodsRes : periodsRes?.results || [];
      const fList = Array.isArray(facRes) ? facRes : facRes?.results || [];
      const cohortList = configData?.cohorts || [];

      setBaskets(basketList);
      setPeriods(pList);
      setFaculty(fList);
      setClasses(cohortList);

      if (fList.length > 0) {
        setSelectedTeacherId(String(fList[0].id));
      }
    } catch (err) {
      console.error('Failed to load language timetable config:', err);
      setError(err?.response?.data?.detail || 'Failed to load Timetable configuration.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchConfig();
  }, []);

  // 2. Filter Cohorts for Selected Programme (BA Comm. English vs BA Literature)
  const filteredCohorts = useMemo(() => {
    if (!selectedProgrammeId) return classes;
    return classes.filter(cls => {
      const progId = cls.course_id || cls.course?.id || cls.course;
      return String(progId) === String(selectedProgrammeId);
    });
  }, [classes, selectedProgrammeId]);

  // Sync cohort selection on programme switch
  useEffect(() => {
    if (filteredCohorts.length > 0) {
      const isCurrentValid = filteredCohorts.some(c => String(c.id) === String(selectedClassId));
      if (!isCurrentValid) {
        setSelectedClassId(String(filteredCohorts[0].id));
      }
    } else {
      setSelectedClassId('');
    }
  }, [filteredCohorts, selectedClassId]);

  // 3. Active Selected Class Object
  const activeClass = useMemo(() => {
    return filteredCohorts.find(c => String(c.id) === String(selectedClassId)) || filteredCohorts[0] || null;
  }, [filteredCohorts, selectedClassId]);

  // 4. Dynamic Semesters for Selected Batch (Strict Integer Parsing & Deduplication)
  const availableSemesters = useMemo(() => {
    if (!selectedClassId) return [1];
    const matchingBaskets = baskets.filter(b => 
      String(b.academic_class || b.academic_class_id) === String(selectedClassId)
    );
    const parsedSems = matchingBaskets
      .map(b => parseInt(b.semester_number, 10))
      .filter(num => !isNaN(num) && num > 0);

    const uniqueSems = Array.from(new Set(parsedSems)).sort((a, b) => a - b);
    if (uniqueSems.length === 0 && activeClass?.year_number) {
      const parsedYear = parseInt(activeClass.year_number, 10);
      const defaultSem = !isNaN(parsedYear) ? parsedYear * 2 - 1 : 1;
      return [defaultSem];
    }
    return uniqueSems.length > 0 ? uniqueSems : [1];
  }, [baskets, selectedClassId, activeClass]);

  useEffect(() => {
    if (availableSemesters.length > 0) {
      if (!selectedSemester || !availableSemesters.includes(Number(selectedSemester))) {
        setSelectedSemester(String(availableSemesters[0]));
      }
    }
  }, [availableSemesters, selectedSemester]);

  // 5. Fetch Allocated Subjects
  useEffect(() => {
    const fetchAllocatedSubjects = async () => {
      if (!selectedClassId) {
        setAllocatedSubjects([]);
        return;
      }
      try {
        setSubjectsLoading(true);
        let allocList = [];

        if (typeof hodService.getCourseBasketByContext === 'function') {
          const res = await hodService.getCourseBasketByContext({
            academic_class_id: selectedClassId,
            semester: selectedSemester || '1'
          });
          allocList = res?.allocated_subjects || res?.subjects?.filter(s => s.is_allocated) || [];
        }

        if (allocList.length === 0) {
          const configRes = await hodService.getTimetableConfig({
            academic_class: selectedClassId,
            semester: selectedSemester || '1'
          });
          allocList = configRes?.allocated_subjects || [];
        }

        setAllocatedSubjects(allocList);
      } catch (err) {
        console.warn('Fallback triggered for allocated subjects lookup:', err);
        setAllocatedSubjects([]);
      } finally {
        setSubjectsLoading(false);
      }
    };

    fetchAllocatedSubjects();
  }, [selectedClassId, selectedSemester]);

  // 6. Fetch Class Timetable Slots
  const fetchSlots = async () => {
    if (!selectedClassId) return;
    try {
      setSlotsLoading(true);
      const res = await hodService.getTimetableSlots({ 
        academic_class: selectedClassId,
        semester: selectedSemester 
      });
      const list = Array.isArray(res) ? res : res?.results || [];
      setSlots(list);
    } catch (err) {
      console.error('Failed to load slots:', err);
    } finally {
      setSlotsLoading(false);
    }
  };

  useEffect(() => {
    fetchSlots();
  }, [selectedClassId, selectedSemester]);

  // 7. Fetch Teacher Schedule Slots
  const fetchTeacherSlots = async () => {
    if (!selectedTeacherId) return;
    try {
      setTeacherSlotsLoading(true);
      const res = await hodService.getTimetableSlots({ teacher_id: selectedTeacherId });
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

  // 8. Period Columns with Timings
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

  // 9. Slot Matrix Mapping
  const slotMatrix = useMemo(() => {
    const matrix = {};
    slots.forEach(s => {
      const pDetail = s.period_detail || s.period;
      const dayCode = pDetail?.day_of_week || s.day_of_week;
      const periodNum = pDetail?.period_number || s.period_number;
      if (dayCode && periodNum) {
        matrix[`${dayCode}_${periodNum}`] = s;
      }
    });
    return matrix;
  }, [slots]);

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
    setEditingSlot(null);
    setTargetDay(dayCode);
    const matched = periods.find(p => p.day_of_week === dayCode && p.period_number === periodObj.period_number);
    setTargetPeriod(matched || periodObj);
    setSelectedAssignmentId('');
    setConflictErrors([]);
    setIsModalOpen(true);
  };

  const handleOpenEditSlot = (slot) => {
    setEditingSlot(slot);
    const pDetail = slot.period_detail;
    if (pDetail) {
      setTargetDay(pDetail.day_of_week);
      const matched = periods.find(p => p.id === slot.period);
      setTargetPeriod(matched || pDetail);
    }
    const assignId = slot.teacher_assignment?.id || slot.teacher_assignment;
    setSelectedAssignmentId(String(assignId || ''));
    setConflictErrors([]);
    setIsModalOpen(true);
  };

  const handleSubmitSlot = async (e) => {
    e.preventDefault();
    if (!targetPeriod?.id || !selectedAssignmentId || !selectedClassId) return;

    try {
      setFormSubmitting(true);
      setConflictErrors([]);

      const matchedAssigned = allocatedSubjects.find(
        a => String(a.assignment_id || a.id) === String(selectedAssignmentId)
      );

      if (matchedAssigned && matchedAssigned.is_schedulable === false) {
        setConflictErrors([
          `Cannot schedule ${matchedAssigned.teacher_name}. Allocation status is currently '${matchedAssigned.approval_status}'.`
        ]);
        setFormSubmitting(false);
        return;
      }

      const payload = {
        period: Number(targetPeriod.id),
        slot_type: 'CORE',
        academic_class: Number(selectedClassId),
        teacher_assignment: Number(selectedAssignmentId),
        course_basket_item: matchedAssigned?.course_basket_item_id || matchedAssigned?.basket_item_id || null,
        classroom: null,
        is_active: true
      };

      if (editingSlot?.id) {
        await hodService.updateTimetableSlot(editingSlot.id, payload);
        setActionMsg({ type: 'success', text: 'Timetable slot updated successfully.' });
      } else {
        await hodService.createTimetableSlot(payload);
        setActionMsg({ type: 'success', text: 'Lecture slot scheduled successfully.' });
      }

      setIsModalOpen(false);
      await fetchSlots();
      if (viewMode === 'teacher') await fetchTeacherSlots();
      setTimeout(() => setActionMsg(null), 4000);
    } catch (err) {
      const resData = err.response?.data;
      const parsedErrors = [];
      if (typeof resData === 'string') parsedErrors.push(resData);
      else if (resData?.detail) parsedErrors.push(resData.detail);
      else if (resData?.teacher_assignment) {
        parsedErrors.push(Array.isArray(resData.teacher_assignment) ? resData.teacher_assignment.join(', ') : resData.teacher_assignment);
      }
      else if (resData?.non_field_errors) parsedErrors.push(...resData.non_field_errors);
      else if (resData && typeof resData === 'object') {
        Object.entries(resData).forEach(([field, msg]) => {
          const text = Array.isArray(msg) ? msg.join(', ') : String(msg);
          parsedErrors.push(`${field}: ${text}`);
        });
      }
      setConflictErrors(parsedErrors.length > 0 ? parsedErrors : ['Unable to schedule slot.']);
    } finally {
      setFormSubmitting(false);
    }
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
      setActionMsg({ type: 'success', text: 'Period timings updated successfully.' });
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

  if (loading) {
    return (
      <div className="py-24 flex items-center justify-center space-x-3">
        <Loader2 className="w-8 h-8 text-teal-700 animate-spin" />
        <span className="text-xs font-bold text-slate-600">Loading Department of Languages Timetable...</span>
      </div>
    );
  }

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-4 animate-fadeIn pb-12 font-sans text-slate-800">
      
      {/* 1. Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-1.5 mb-0.5">
            <Languages className="w-4 h-4 text-teal-700" />
            <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider">
              LANGUAGE OPERATIONS · {departmentInfo.name?.toUpperCase() || 'DEPARTMENT OF LANGUAGES'}
            </p>
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Language Timetable Management
          </h1>
          <p className="text-xs text-slate-400 font-medium">
            Manage degree programmes (BA Communicative English & Literature) and allocate language cohorts.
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
              Faculty Schedule
            </button>
          </div>

          <button
            type="button"
            onClick={handleOpenTimingModal}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-xl text-xs font-bold text-[#0f766e] shadow-2xs transition cursor-pointer"
          >
            <Clock className="w-3.5 h-3.5 text-teal-700" /> Period Timings
          </button>

          <button
            onClick={() => {
              if (viewMode === 'class') fetchSlots();
              else fetchTeacherSlots();
            }}
            disabled={slotsLoading || teacherSlotsLoading}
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

      {/* 2. Dual-Programme Switcher & Cohort Selector */}
      {viewMode === 'class' && (
        <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            
            {/* Programme Switcher */}
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                1. Degree Programme
              </label>
              {programmes.length > 1 ? (
                <select
                  value={selectedProgrammeId}
                  onChange={(e) => setSelectedProgrammeId(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-teal-300 rounded-xl text-xs font-bold text-[#0f766e] outline-none cursor-pointer focus:ring-1 focus:ring-teal-500"
                >
                  {programmes.map((p, idx) => (
                    <option key={`lang-prog-${p.id || idx}`} value={p.id}>
                      {p.name} ({p.code})
                    </option>
                  ))}
                </select>
              ) : (
                <div className="w-full px-3 py-2 bg-teal-50/50 border border-teal-200 rounded-xl text-xs font-bold text-[#0f766e] truncate">
                  {programmes[0]?.name || activeClass?.course_name || 'BA Communicative English'}
                </div>
              )}
            </div>

            {/* Cohort Selector */}
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                2. Cohort / Batch
              </label>
              <select
                value={selectedClassId}
                onChange={(e) => setSelectedClassId(e.target.value)}
                disabled={filteredCohorts.length === 0}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-teal-700 cursor-pointer disabled:opacity-50"
              >
                {filteredCohorts.length === 0 ? (
                  <option value="">No cohorts configured</option>
                ) : (
                  filteredCohorts.map((cls, idx) => (
                    <option key={`lang-cohort-${cls.id || idx}`} value={cls.id}>
                      {cls.year_display || `${cls.year_number} Year`} ({cls.academic_year_name || 'Active Batch'})
                    </option>
                  ))
                )}
              </select>
            </div>

            {/* Semester Selector */}
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                3. Semester Term
              </label>
              <select
                value={selectedSemester}
                onChange={(e) => setSelectedSemester(e.target.value)}
                disabled={!selectedClassId}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-teal-700 cursor-pointer disabled:opacity-50"
              >
                {availableSemesters.map((semNum, idx) => (
                  <option key={`lang-sem-${selectedClassId}-${semNum}-${idx}`} value={semNum}>
                    Semester {semNum}
                  </option>
                ))}
              </select>
            </div>

          </div>

          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between text-xs text-slate-500 gap-2">
            <div className="flex items-center gap-2">
              <span className="font-bold text-slate-800">
                {departmentInfo.code || 'LANG'} · {activeClass?.year_display || 'Cohort'} ({activeClass?.academic_year_name || ''})
              </span>
              <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 font-bold text-[10px] border border-teal-200">
                Semester {selectedSemester}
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
              <span>Allocated Faculty: <strong className="text-teal-800">{allocatedSubjects.length}</strong></span>
            </div>
          </div>
        </div>
      )}

      {/* 3. Timetable Grid */}
      {viewMode === 'class' && (
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-4">
          <div className="overflow-x-auto w-full">
            <table className="w-full text-left text-xs table-fixed min-w-[900px] border-collapse">
              <thead>
                <tr className="border-b border-slate-100 text-[10px] uppercase font-bold text-slate-400">
                  <th className="py-2.5 px-3 w-28 bg-slate-50/70 rounded-l-xl">Day</th>
                  {periodColumns.map((col, idx) => (
                    <th key={`lang-col-${col.period_number}-${idx}`} className="py-2.5 px-2.5 text-center">
                      <span className="block text-slate-800 font-bold">{col.name}</span>
                      <span className="block text-[9.5px] text-teal-700 font-mono mt-0.5 font-bold">
                        {col.start_time}–{col.end_time}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {DAYS_OF_WEEK.map((day) => (
                  <tr key={day.code} className="hover:bg-slate-50/30 transition-colors">
                    <td className="py-3 px-3 font-bold text-slate-800 bg-slate-50/50">
                      {day.label}
                    </td>

                    {periodColumns.map((col, pIdx) => {
                      const cellKey = `${day.code}_${col.period_number}`;
                      const slot = slotMatrix[cellKey];

                      if (col.is_break) {
                        return (
                          <td key={`lang-break-${day.code}-${col.period_number}-${pIdx}`} className="p-1 text-center bg-slate-50/80">
                            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                              Break
                            </span>
                          </td>
                        );
                      }

                      if (slot) {
                        const subCode = slot.subject_code || slot.teacher_assignment_detail?.subject_code || '';
                        const subName = slot.subject_name || slot.teacher_assignment_detail?.subject_name || 'Subject';
                        const teacherName = slot.teacher_name || slot.teacher_assignment_detail?.teacher_name || 'Faculty Assigned';
                        const isExternal = Boolean(slot.is_cross_department || slot.teacher_assignment_detail?.is_cross_department);
                        const extDept = slot.teacher_department_code || slot.teacher_assignment_detail?.teacher_department_code;

                        return (
                          <td key={`lang-slot-${slot.id || cellKey}-${pIdx}`} className="p-1.5 align-top">
                            <div className="p-2.5 rounded-xl border border-teal-200 bg-teal-50/60 text-teal-950 flex flex-col justify-between h-[95px] transition-all group">
                              <div className="space-y-0.5">
                                <div className="flex items-center justify-between">
                                  <span className="font-mono text-[9.5px] font-bold text-teal-800">
                                    {subCode}
                                  </span>
                                  {isExternal && (
                                    <span className="text-[8px] font-bold px-1 rounded bg-purple-100 text-purple-800 border border-purple-200">
                                      {extDept || 'EXT'}
                                    </span>
                                  )}
                                </div>
                                <p className="font-bold text-[11px] leading-tight line-clamp-2">
                                  {subName}
                                </p>
                              </div>

                              <div>
                                <p className="text-[10px] font-semibold text-slate-700 truncate">
                                  {teacherName}
                                </p>
                                <div className="flex items-center justify-end gap-1.5 pt-1 mt-1 border-t border-black/5 opacity-0 group-hover:opacity-100 transition-opacity">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenEditSlot(slot)}
                                    className="p-1 rounded bg-white text-slate-600 hover:text-teal-700 shadow-2xs cursor-pointer"
                                    title="Edit slot"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteSlot(slot.id)}
                                    className="p-1 rounded bg-white text-slate-600 hover:text-rose-600 shadow-2xs cursor-pointer"
                                    title="Remove slot"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          </td>
                        );
                      }

                      return (
                        <td key={`lang-free-${day.code}-${col.period_number}-${pIdx}`} className="p-1.5 align-middle">
                          <button
                            type="button"
                            onClick={() => handleOpenCreateSlot(day.code, col)}
                            className="w-full h-[95px] rounded-xl border border-dashed border-slate-200 hover:border-teal-400 hover:bg-teal-50/20 transition-all flex flex-col items-center justify-center gap-1 group text-slate-300 hover:text-teal-700 cursor-pointer"
                          >
                            <Plus className="w-4 h-4 group-hover:scale-110 transition-transform" />
                            <span className="text-[10px] font-bold opacity-0 group-hover:opacity-100 transition-opacity">
                              Assign
                            </span>
                          </button>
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

      {/* 4. Faculty Weekly Schedule View */}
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
                  {activeTeacher?.employee_id || 'Language Faculty'}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Weekly scheduled lectures across all language degree programmes. Total Weekly Hours: <strong>{teacherSlots.length}</strong>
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
                  <option key={`lang-fac-${f.id || idx}`} value={f.id}>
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
            <div className="overflow-x-auto w-full">
              <table className="w-full text-left text-xs table-fixed min-w-[900px] border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[10px] uppercase font-bold text-slate-400">
                    <th className="py-2.5 px-3 w-28 bg-slate-50/70 rounded-l-xl">Day</th>
                    {periodColumns.map((col, idx) => (
                      <th key={`lang-fac-col-${col.period_number}-${idx}`} className="py-2.5 px-2.5 text-center">
                        <span className="block text-slate-800 font-bold">{col.name}</span>
                        <span className="block text-[9.5px] text-teal-700 font-mono mt-0.5 font-bold">
                          {col.start_time}–{col.end_time}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {DAYS_OF_WEEK.map((day) => (
                    <tr key={`lang-fac-day-${day.code}`} className="hover:bg-slate-50/30 transition-colors">
                      <td className="py-3 px-3 font-bold text-slate-800 bg-slate-50/50">
                        {day.label}
                      </td>

                      {periodColumns.map((col, pIdx) => {
                        const cellKey = `${day.code}_${col.period_number}`;
                        const slot = teacherSlotMatrix[cellKey];

                        if (col.is_break) {
                          return (
                            <td key={`lang-fac-break-${day.code}-${col.period_number}-${pIdx}`} className="p-1 text-center bg-slate-50/80">
                              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                                Break
                              </span>
                            </td>
                          );
                        }

                        if (slot) {
                          const subCode = slot.subject_code || slot.teacher_assignment_detail?.subject_code || '';
                          const subName = slot.subject_name || slot.teacher_assignment_detail?.subject_name || 'Subject';
                          const className = slot.academic_class_name || 'Class Batch';

                          return (
                            <td key={`lang-fac-slot-${slot.id || cellKey}-${pIdx}`} className="p-1.5 align-top">
                              <div className="p-2.5 rounded-xl border border-teal-300 bg-teal-50/80 text-teal-950 flex flex-col justify-between h-[95px] shadow-2xs">
                                <div className="space-y-0.5">
                                  <div className="flex items-center justify-between">
                                    <span className="font-mono text-[9.5px] font-black text-teal-800">
                                      {subCode}
                                    </span>
                                    <span className="text-[8.5px] font-bold px-1.5 py-0.2 rounded bg-white/90 border border-teal-200 text-teal-800">
                                      Lecture
                                    </span>
                                  </div>
                                  <p className="font-bold text-[11px] leading-tight line-clamp-2">
                                    {subName}
                                  </p>
                                </div>

                                <div className="pt-1 border-t border-teal-100 flex items-center justify-between">
                                  <span className="text-[9.5px] font-semibold text-slate-600 truncate flex items-center gap-1">
                                    <GraduationCap className="w-3 h-3 text-teal-700" />
                                    {className}
                                  </span>
                                </div>
                              </div>
                            </td>
                          );
                        }

                        return (
                          <td key={`lang-fac-free-${day.code}-${col.period_number}-${pIdx}`} className="p-1.5 align-middle">
                            <div className="w-full h-[95px] rounded-xl border border-dashed border-slate-100 bg-slate-50/30 flex items-center justify-center">
                              <span className="text-[10px] font-semibold text-slate-300">
                                Free
                              </span>
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 5. Slot Scheduling Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 animate-fadeIn border border-slate-100">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {editingSlot ? 'Modify Language Lecture Slot' : 'Schedule Language Lecture Slot'}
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
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs space-y-1">
                <div className="flex items-center gap-1.5 font-bold">
                  <ShieldAlert className="w-4 h-4 text-rose-600" />
                  <span>Scheduling Conflict / Restriction:</span>
                </div>
                <ul className="list-disc pl-5 text-[11px] space-y-0.5 font-medium">
                  {conflictErrors.map((err, idx) => (
                    <li key={`lang-conflict-${idx}`}>{err}</li>
                  ))}
                </ul>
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
                      const assignId = a.assignment_id || a.id;
                      const code = a.subject_code || a.code;
                      const name = a.subject_name || a.name;
                      const teacher = a.teacher_name || a.assigned_teacher_name;
                      const isPending = a.is_cross_department && a.approval_status !== 'APPROVED';
                      const isBlocked = a.is_schedulable === false || isPending;

                      return (
                        <option 
                          key={`lang-assign-${assignId || idx}`} 
                          value={assignId} 
                          disabled={isBlocked}
                          className={isBlocked ? 'text-slate-400 bg-slate-100' : 'text-slate-800 font-bold'}
                        >
                          {code} · {name} — Faculty: {teacher}
                          {isPending ? ` [Approval Pending - ${a.teacher_department || 'External'}]` : ''}
                        </option>
                      );
                    })}
                  </select>
                )}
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
                  <div key={`lang-timing-${p.period_number}-${idx}`} className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 flex items-center justify-between gap-3">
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