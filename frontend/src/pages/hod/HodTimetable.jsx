import React, { useState, useEffect, useMemo } from 'react';
import { 
  Calendar, 
  Clock, 
  BookOpen, 
  User, 
  MapPin, 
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
  Layers,
  ArrowRight
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { hodService } from '../../api/hodService';
import { useAuth } from '../../context/AuthContext';

export default function HodTimetable() {
  const { user } = useAuth();

  // Primary View Controller: 'class' (Classroom Grid) | 'teacher' (Faculty Schedule)
  const [viewMode, setViewMode] = useState('class');

  // Master Academic Datasets
  const [academicYears, setAcademicYears] = useState([]);
  const [courses, setCourses] = useState([]);
  const [classes, setClasses] = useState([]);
  const [allSubjects, setAllSubjects] = useState([]);
  const [periods, setPeriods] = useState([]);
  const [slots, setSlots] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [classrooms, setClassrooms] = useState([]);
  const [faculty, setFaculty] = useState([]);

  // Hierarchical Cascading Selectors
  const [selectedYearId, setSelectedYearId] = useState('');
  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [selectedClassId, setSelectedClassId] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');
  const [selectedTeacherId, setSelectedTeacherId] = useState('');

  // UI State
  const [loading, setLoading] = useState(false);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [error, setError] = useState(null);
  const [actionMsg, setActionMsg] = useState(null);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingSlot, setEditingSlot] = useState(null);
  const [targetPeriod, setTargetPeriod] = useState(null);
  const [targetDay, setTargetDay] = useState('MON');

  // Form State
  const [selectedAssignmentId, setSelectedAssignmentId] = useState('');
  const [selectedClassroomId, setSelectedClassroomId] = useState('');
  const [formSubmitting, setFormSubmitting] = useState(false);
  const [conflictErrors, setConflictErrors] = useState([]);

  const DAYS_OF_WEEK = [
    { code: 'MON', label: 'Monday' },
    { code: 'TUE', label: 'Tuesday' },
    { code: 'WED', label: 'Wednesday' },
    { code: 'THU', label: 'Thursday' },
    { code: 'FRI', label: 'Friday' },
    { code: 'SAT', label: 'Saturday' }
  ];

  // 1. Initial Load of Master Data
  useEffect(() => {
    let isMounted = true;
    const fetchPrerequisites = async () => {
      try {
        setLoading(true);
        setError(null);

        const [yearsRes, coursesRes, classesRes, subjectsRes, assignRes, roomsRes, facRes] = await Promise.all([
          hodService.getAcademicYears ? hodService.getAcademicYears() : Promise.resolve([]),
          hodService.getCourses ? hodService.getCourses() : Promise.resolve([]),
          hodService.getClasses(),
          hodService.getSubjects(),
          hodService.getFacultyAssignments(),
          hodService.getClassrooms ? hodService.getClassrooms() : Promise.resolve([]),
          hodService.getFacultyProfiles ? hodService.getFacultyProfiles() : Promise.resolve([])
        ]);

        if (!isMounted) return;

        const yearsList = Array.isArray(yearsRes) ? yearsRes : yearsRes?.results || [];
        const courseList = Array.isArray(coursesRes) ? coursesRes : coursesRes?.results || [];
        const classList = Array.isArray(classesRes) ? classesRes : classesRes?.results || [];
        const subjectList = Array.isArray(subjectsRes) ? subjectsRes : subjectsRes?.results || [];
        const assignList = Array.isArray(assignRes) ? assignRes : assignRes?.results || [];
        const roomsList = Array.isArray(roomsRes) ? roomsRes : roomsRes?.results || [];
        const facList = Array.isArray(facRes) ? facRes : facRes?.results || [];

        setAcademicYears(yearsList);
        setCourses(courseList);
        setClasses(classList);
        setAllSubjects(subjectList);
        setAssignments(assignList);
        setClassrooms(roomsList);
        setFaculty(facList);

        // Auto-select initial cascade
        if (yearsList.length > 0) {
          const currentYr = yearsList.find(y => y.is_current) || yearsList[0];
          setSelectedYearId(String(currentYr.id));
        }

        if (courseList.length > 0) {
          setSelectedCourseId(String(courseList[0].id));
        }

        if (facList.length > 0) {
          setSelectedTeacherId(String(facList[0].id));
        }
      } catch (err) {
        if (isMounted) {
          console.error('Failed to load academic prerequisites:', err);
          setError(err.response?.data?.detail || 'Unable to connect to academic master data.');
        }
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchPrerequisites();
    return () => { isMounted = false; };
  }, []);

  // 2. Cascade: Filter Classes by Selected Academic Year and Programme (Course)
  const availableClasses = useMemo(() => {
    if (!selectedYearId || !selectedCourseId) return [];
    return classes.filter(
      c => String(c.academic_year) === String(selectedYearId) && String(c.course) === String(selectedCourseId)
    );
  }, [classes, selectedYearId, selectedCourseId]);

  // Keep selectedClassId synchronized with availableClasses
  useEffect(() => {
    if (availableClasses.length > 0) {
      if (!availableClasses.some(c => String(c.id) === String(selectedClassId))) {
        setSelectedClassId(String(availableClasses[0].id));
      }
    } else {
      setSelectedClassId('');
    }
  }, [availableClasses, selectedClassId]);

  const activeClassObject = useMemo(() => {
    return classes.find(c => String(c.id) === String(selectedClassId)) || null;
  }, [classes, selectedClassId]);

  // 3. Cascade: Calculate Permissible Semesters for Selected Class Cohort
  const availableSemesters = useMemo(() => {
    if (!activeClassObject) return [];
    const yearLevel = activeClassObject.year_number; // 1, 2, 3, 4
    const oddSem = yearLevel * 2 - 1;
    const evenSem = yearLevel * 2;
    
    const activeCourse = courses.find(crs => String(crs.id) === String(selectedCourseId));
    const maxSem = activeCourse?.total_semesters || 8;

    const list = [];
    if (oddSem <= maxSem) list.push(oddSem);
    if (evenSem <= maxSem) list.push(evenSem);
    return list;
  }, [activeClassObject, courses, selectedCourseId]);

  // Keep selectedSemester synchronized with permissible semesters
  useEffect(() => {
    if (availableSemesters.length > 0) {
      if (!availableSemesters.includes(Number(selectedSemester))) {
        setSelectedSemester(String(availableSemesters[0]));
      }
    } else {
      setSelectedSemester('');
    }
  }, [availableSemesters, selectedSemester]);

  // 4. Calculate Admission Batch Display
  const admissionBatchYear = useMemo(() => {
    if (!activeClassObject) return null;
    const yearObj = academicYears.find(y => String(y.id) === String(selectedYearId));
    if (!yearObj?.start_date) return null;
    const sessionStartYear = new Date(yearObj.start_date).getFullYear();
    const batchYear = sessionStartYear - (activeClassObject.year_number - 1);
    return batchYear;
  }, [activeClassObject, academicYears, selectedYearId]);

  // 5. Fetch Period Definitions for Selected Academic Year
  useEffect(() => {
    if (!selectedYearId) return;
    let isMounted = true;

    const fetchPeriods = async () => {
      try {
        const res = await hodService.getPeriods({ academic_year: selectedYearId });
        const list = Array.isArray(res) ? res : res?.results || [];
        if (isMounted) setPeriods(list);
      } catch (err) {
        if (isMounted) {
          console.error('Failed to load period definitions:', err);
          setPeriods([]);
        }
      }
    };

    fetchPeriods();
    return () => { isMounted = false; };
  }, [selectedYearId]);

  // 6. Fetch Timetable Slots for Selected Cohort
  const fetchSlots = async () => {
    if (!selectedClassId) {
      setSlots([]);
      return;
    }
    try {
      setSlotsLoading(true);
      const res = await hodService.getTimetableSlots({ academic_class: selectedClassId });
      const list = Array.isArray(res) ? res : res?.results || [];
      setSlots(list);
    } catch (err) {
      console.error('Failed to load timetable slots:', err);
      setSlots([]);
    } finally {
      setSlotsLoading(false);
    }
  };

  useEffect(() => {
    fetchSlots();
  }, [selectedClassId]);

  // 7. Extract Period Columns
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

  // 8. Filter Slots for Current Semester and Build Fast Lookup Matrix
  const filteredSlots = useMemo(() => {
    if (!selectedSemester) return slots;
    return slots.filter(s => {
      const semNum = s.teacher_assignment_detail?.subject_semester || s.subject_semester;
      if (semNum !== undefined && semNum !== null) {
        return Number(semNum) === Number(selectedSemester);
      }
      return true;
    });
  }, [slots, selectedSemester]);

  const slotMatrix = useMemo(() => {
    const matrix = {};
    filteredSlots.forEach(s => {
      const pDetail = s.period_detail;
      if (pDetail) {
        const key = `${pDetail.day_of_week}_${pDetail.period_number}`;
        matrix[key] = s;
      }
    });
    return matrix;
  }, [filteredSlots]);

  // 9. Approved Curriculum Subjects for this Programme and Semester
  const approvedCurriculumSubjects = useMemo(() => {
    if (!selectedCourseId || !selectedSemester) return [];
    return allSubjects.filter(
      s => String(s.course) === String(selectedCourseId) && Number(s.semester_number) === Number(selectedSemester)
    );
  }, [allSubjects, selectedCourseId, selectedSemester]);

  // 10. Valid Teaching Assignments for this Class and Semester
  const eligibleAssignments = useMemo(() => {
    if (!selectedClassId || !selectedSemester) return [];
    return assignments.filter(a => {
      if (String(a.academic_class) !== String(selectedClassId) || a.is_active === false) {
        return false;
      }
      const subjectObj = allSubjects.find(s => s.id === a.subject);
      return subjectObj && Number(subjectObj.semester_number) === Number(selectedSemester);
    });
  }, [assignments, selectedClassId, selectedSemester, allSubjects]);

  // Missing Allocation Check
  const unallocatedSubjects = useMemo(() => {
    const allocatedSubjectIds = new Set(eligibleAssignments.map(a => a.subject));
    return approvedCurriculumSubjects.filter(s => !allocatedSubjectIds.has(s.id));
  }, [approvedCurriculumSubjects, eligibleAssignments]);

  // Open Modal: Create Slot
  const handleOpenCreateSlot = (dayCode, periodObj) => {
    setEditingSlot(null);
    setTargetDay(dayCode);

    const matchedPeriodDef = periods.find(
      p => p.day_of_week === dayCode && p.period_number === periodObj.period_number
    );
    setTargetPeriod(matchedPeriodDef || null);

    setSelectedAssignmentId('');
    setSelectedClassroomId('');
    setConflictErrors([]);
    setIsModalOpen(true);
  };

  // Open Modal: Edit Slot
  const handleOpenEditSlot = (slot) => {
    setEditingSlot(slot);
    const pDetail = slot.period_detail;
    if (pDetail) {
      setTargetDay(pDetail.day_of_week);
      const matchedPeriodDef = periods.find(p => p.id === slot.period);
      setTargetPeriod(matchedPeriodDef || pDetail);
    }
    setSelectedAssignmentId(String(slot.teacher_assignment));
    setSelectedClassroomId(slot.classroom ? String(slot.classroom) : '');
    setConflictErrors([]);
    setIsModalOpen(true);
  };

  // Submit Slot with Multi-Dimensional Conflict Handling
  const handleSubmitSlot = async (e) => {
    e.preventDefault();
    if (!targetPeriod?.id || !selectedAssignmentId || !selectedClassId) return;

    try {
      setFormSubmitting(true);
      setConflictErrors([]);

      const selectedAssignObj = eligibleAssignments.find(a => String(a.id) === String(selectedAssignmentId));
      const isBasketElective = Boolean(selectedAssignObj?.course_basket_item);

      const payload = {
        period: targetPeriod.id,
        slot_type: isBasketElective ? 'BASKET_ELECTIVE' : 'CORE',
        academic_class: Number(selectedClassId),
        teacher_assignment: Number(selectedAssignmentId),
        classroom: selectedClassroomId ? Number(selectedClassroomId) : null,
        is_active: true,
        ...(isBasketElective ? { course_basket_item: selectedAssignObj.course_basket_item } : {})
      };

      if (editingSlot?.id) {
        await hodService.updateTimetableSlot(editingSlot.id, payload);
        setActionMsg({ type: 'success', text: 'Timetable slot updated successfully.' });
      } else {
        await hodService.createTimetableSlot(payload);
        setActionMsg({ type: 'success', text: 'Timetable lecture period scheduled.' });
      }

      setIsModalOpen(false);
      await fetchSlots();
      setTimeout(() => setActionMsg(null), 4000);
    } catch (err) {
      console.error('Timetable Submission Error:', err);
      const resData = err.response?.data;
      if (resData?.non_field_errors) {
        setConflictErrors(resData.non_field_errors);
      } else if (resData?.details && Array.isArray(resData.details)) {
        setConflictErrors(resData.details.map(d => d.message || d));
      } else if (typeof resData === 'object' && resData !== null) {
        const errList = Object.entries(resData).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(' ') : v}`);
        setConflictErrors(errList);
      } else {
        setConflictErrors(['Scheduling conflict detected. Please verify instructor or room availability.']);
      }
    } finally {
      setFormSubmitting(false);
    }
  };

  // Delete Slot
  const handleDeleteSlot = async (slotId) => {
    if (!window.confirm('Are you sure you want to delete this scheduled lecture slot?')) return;
    try {
      await hodService.deleteTimetableSlot(slotId);
      setActionMsg({ type: 'success', text: 'Lecture slot removed from timetable.' });
      await fetchSlots();
      setTimeout(() => setActionMsg(null), 3000);
    } catch (err) {
      setActionMsg({ type: 'error', text: err.response?.data?.detail || 'Failed to remove slot.' });
    }
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-4 animate-fadeIn pb-12">
      {/* 1. Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5">
            ACADEMIC OPERATIONS
          </p>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Curriculum Timetable & Scheduling
          </h1>
          <p className="text-xs text-slate-400 font-medium">
            Schedule approved curriculum papers across academic sessions, batches, and semesters.
          </p>
        </div>

        {/* View Toggle */}
        <div className="flex items-center gap-2 self-start sm:self-auto">
          <div className="inline-flex p-1 bg-slate-100 rounded-xl gap-1">
            <button
              type="button"
              onClick={() => setViewMode('class')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                viewMode === 'class' ? 'bg-[#0f766e] text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Class Timetable
            </button>
            <button
              type="button"
              onClick={() => setViewMode('teacher')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                viewMode === 'teacher' ? 'bg-[#0f766e] text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Teacher Schedule
            </button>
          </div>

          <button
            onClick={fetchSlots}
            disabled={slotsLoading}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${slotsLoading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Global Alerts */}
      {actionMsg && (
        <div className={`p-3.5 rounded-xl text-xs font-bold flex items-center gap-2 ${
          actionMsg.type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'
        }`}>
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{actionMsg.text}</span>
        </div>
      )}

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 rounded-2xl text-xs font-semibold flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{error}</span>
          </div>
        </div>
      )}

      {/* 2. University Academic Cascading Selector Bar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {/* Level 1: Academic Year */}
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              1. Academic Year
            </label>
            <select
              value={selectedYearId}
              onChange={(e) => setSelectedYearId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-teal-700"
            >
              {academicYears.map(y => (
                <option key={y.id} value={y.id}>
                  {y.name} {y.is_current ? '● Active' : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Level 2: Programme / Course */}
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              2. Programme
            </label>
            <select
              value={selectedCourseId}
              onChange={(e) => setSelectedCourseId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-teal-700"
            >
              {courses.map(crs => (
                <option key={crs.id} value={crs.id}>
                  {crs.name} ({crs.code})
                </option>
              ))}
            </select>
          </div>

          {/* Level 3: Class Cohort / Batch */}
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              3. Cohort / Batch
            </label>
            <select
              value={selectedClassId}
              onChange={(e) => setSelectedClassId(e.target.value)}
              disabled={availableClasses.length === 0}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-teal-700 disabled:opacity-50"
            >
              {availableClasses.length === 0 ? (
                <option value="">No classes configured</option>
              ) : (
                availableClasses.map(cls => (
                  <option key={cls.id} value={cls.id}>
                    {cls.year_display || `Year ${cls.year_number}`} 
                    {admissionBatchYear ? ` (${admissionBatchYear} Batch)` : ''}
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Level 4: Academic Semester */}
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              4. Semester Term
            </label>
            <select
              value={selectedSemester}
              onChange={(e) => setSelectedSemester(e.target.value)}
              disabled={availableSemesters.length === 0}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-teal-700 disabled:opacity-50"
            >
              {availableSemesters.length === 0 ? (
                <option value="">Select Cohort First</option>
              ) : (
                availableSemesters.map(semNum => (
                  <option key={semNum} value={semNum}>
                    Semester {semNum}
                  </option>
                ))
              )}
            </select>
          </div>
        </div>

        {/* Dynamic Context Header */}
        {activeClassObject && selectedSemester && (
          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between text-xs text-slate-500 gap-2">
            <div className="flex items-center gap-2">
              <span className="font-bold text-slate-800">
                {courses.find(c => String(c.id) === selectedCourseId)?.code} · {activeClassObject.year_display}
                {admissionBatchYear ? ` (${admissionBatchYear} Admissions)` : ''}
              </span>
              <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 font-bold text-[10px] border border-teal-200">
                Semester {selectedSemester}
              </span>
            </div>
            <div>
              <span>Curriculum Papers: <strong>{approvedCurriculumSubjects.length}</strong></span>
              <span className="mx-2">·</span>
              <span>Allocated Teachers: <strong className="text-teal-800">{eligibleAssignments.length}</strong></span>
            </div>
          </div>
        )}
      </div>

      {/* 3. Missing Subject Allocation Warning Banner */}
      {unallocatedSubjects.length > 0 && (
        <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              <strong>{unallocatedSubjects.length} Approved Subject(s)</strong> in Semester {selectedSemester} require teacher allocation before scheduling: 
              {' '}{unallocatedSubjects.map(s => `${s.code} (${s.name})`).join(', ')}.
            </span>
          </div>
          <Link
            to="/hod/faculty"
            className="flex items-center gap-1 font-bold text-amber-800 hover:underline shrink-0"
          >
            Allocate in Faculty Portal <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}

      {/* 4. Weekly Grid View */}
      {viewMode === 'class' && (
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-4">
          {periods.length === 0 ? (
            <div className="py-20 text-center space-y-2">
              <Clock className="w-8 h-8 text-slate-300 mx-auto" />
              <h3 className="text-sm font-bold text-slate-700">No Period Definitions Configured</h3>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                No daily lecture period slots have been initialized for the selected academic year.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto w-full">
              <table className="w-full text-left text-xs table-fixed min-w-[900px] border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[10px] uppercase font-bold text-slate-400">
                    <th className="py-2.5 px-3 w-28 bg-slate-50/70 rounded-l-xl">Day</th>
                    {periodColumns.map((col) => (
                      <th key={col.period_number} className="py-2.5 px-2.5 text-center">
                        <span className="block text-slate-800 font-bold">{col.name}</span>
                        <span className="block text-[9.5px] text-slate-400 font-mono mt-0.5">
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

                      {periodColumns.map((col) => {
                        const cellKey = `${day.code}_${col.period_number}`;
                        const slot = slotMatrix[cellKey];
                        const isBreak = col.is_break;

                        if (isBreak) {
                          return (
                            <td key={col.period_number} className="p-1 text-center bg-slate-50/80">
                              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                                Break
                              </span>
                            </td>
                          );
                        }

                        if (slot) {
                          const isBasket = slot.slot_type === 'BASKET_ELECTIVE';
                          return (
                            <td key={col.period_number} className="p-1.5 align-top">
                              <div className={`p-2.5 rounded-xl border flex flex-col justify-between h-[105px] transition-all group ${
                                isBasket 
                                  ? 'bg-indigo-50/60 border-indigo-200 text-indigo-900' 
                                  : 'bg-teal-50/60 border-teal-200 text-teal-950'
                              }`}>
                                <div className="space-y-0.5">
                                  <div className="flex items-center justify-between">
                                    <span className="font-mono text-[9.5px] font-bold opacity-75">
                                      {slot.subject_code}
                                    </span>
                                    {slot.classroom_number && (
                                      <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-white/80 border border-slate-200 text-slate-600 flex items-center gap-0.5">
                                        <MapPin className="w-2.5 h-2.5" /> {slot.classroom_number}
                                      </span>
                                    )}
                                  </div>
                                  <p className="font-bold text-[11px] leading-tight line-clamp-2">
                                    {slot.subject_name}
                                  </p>
                                </div>

                                <div>
                                  <p className="text-[10px] font-semibold opacity-85 truncate">
                                    {slot.teacher_name || 'Faculty'}
                                  </p>
                                  <div className="flex items-center justify-end gap-1.5 pt-1 mt-1 border-t border-black/5 opacity-0 group-hover:opacity-100 transition-opacity">
                                    <button
                                      type="button"
                                      onClick={() => handleOpenEditSlot(slot)}
                                      className="p-1 rounded bg-white text-slate-600 hover:text-teal-700 shadow-2xs"
                                      title="Edit slot"
                                    >
                                      <Edit3 className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteSlot(slot.id)}
                                      className="p-1 rounded bg-white text-slate-600 hover:text-rose-600 shadow-2xs"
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
                          <td key={col.period_number} className="p-1.5 align-middle">
                            <button
                              type="button"
                              onClick={() => handleOpenCreateSlot(day.code, col)}
                              className="w-full h-[105px] rounded-xl border border-dashed border-slate-200 hover:border-teal-400 hover:bg-teal-50/20 transition-all flex flex-col items-center justify-center gap-1 group text-slate-300 hover:text-teal-700"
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
          )}
        </div>
      )}

      {/* 5. Teacher Schedule View */}
      {viewMode === 'teacher' && (
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Faculty Weekly Timetable</h3>
              <p className="text-xs text-slate-400">View lectures across cohorts for any instructor.</p>
            </div>
            <select
              value={selectedTeacherId}
              onChange={(e) => setSelectedTeacherId(e.target.value)}
              className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none"
            >
              {faculty.map(f => (
                <option key={f.id} value={f.id}>{f.full_name || f.username} ({f.employee_id})</option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl border border-slate-100 bg-slate-50/50 space-y-2">
              <h4 className="text-xs font-bold text-slate-800">Allocated Teaching Papers</h4>
              {assignments.filter(a => String(a.teacher) === String(selectedTeacherId)).map(a => (
                <div key={a.id} className="p-2.5 bg-white rounded-xl border border-slate-200/70 text-xs flex justify-between">
                  <div>
                    <span className="font-bold text-slate-900 block">{a.subject_name}</span>
                    <span className="text-[10px] font-mono text-slate-400">{a.subject_code}</span>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                    {a.academic_class_name}
                  </span>
                </div>
              ))}
            </div>

            <div className="p-4 rounded-xl border border-slate-100 bg-slate-50/50 space-y-2">
              <h4 className="text-xs font-bold text-slate-800">Scheduled Weekly Lectures</h4>
              {slots.filter(s => {
                const a = assignments.find(item => item.id === s.teacher_assignment);
                return a && String(a.teacher) === String(selectedTeacherId);
              }).map(s => (
                <div key={s.id} className="p-2.5 bg-white rounded-xl border border-slate-200/70 text-xs flex justify-between">
                  <div>
                    <span className="font-bold text-slate-900 block">{s.subject_name}</span>
                    <span className="text-[10px] text-teal-700 font-semibold">
                      {s.period_detail?.day_name} · Period {s.period_detail?.period_number}
                    </span>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-teal-50 text-teal-800">
                    {s.academic_class_name}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 6. Slot Scheduling Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 animate-fadeIn border border-slate-100">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {editingSlot ? 'Modify Lecture Slot' : 'Schedule Lecture Slot'}
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {targetDay} · {targetPeriod?.name || `Period ${targetPeriod?.period_number}`} ({targetPeriod?.start_time?.slice(0, 5)} - {targetPeriod?.end_time?.slice(0, 5)})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {conflictErrors.length > 0 && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs space-y-1">
                <div className="flex items-center gap-1.5 font-bold">
                  <ShieldAlert className="w-4 h-4 text-rose-600" />
                  <span>Timetable Clash Detected:</span>
                </div>
                <ul className="list-disc pl-5 text-[11px] space-y-0.5 font-medium">
                  {conflictErrors.map((err, idx) => (
                    <li key={idx}>{err}</li>
                  ))}
                </ul>
              </div>
            )}

            <form onSubmit={handleSubmitSlot} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  Select Teaching Assignment (Semester {selectedSemester}) *
                </label>
                {eligibleAssignments.length === 0 ? (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-xs">
                    <p className="font-bold">No Allocated Teachers Found</p>
                    <p className="text-[11px] mt-0.5">
                      No approved Semester {selectedSemester} subjects have been allocated to teachers for this cohort.
                    </p>
                  </div>
                ) : (
                  <select
                    required
                    value={selectedAssignmentId}
                    onChange={(e) => setSelectedAssignmentId(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-teal-700"
                  >
                    <option value="">Choose subject and instructor...</option>
                    {eligibleAssignments.map(a => (
                      <option key={a.id} value={a.id}>
                        {a.subject_code} · {a.subject_name} — Instructor: {a.teacher_name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  Classroom / Laboratory (Optional)
                </label>
                <select
                  value={selectedClassroomId}
                  onChange={(e) => setSelectedClassroomId(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-teal-700"
                >
                  <option value="">Home Classroom (Default)</option>
                  {classrooms.map(r => (
                    <option key={r.id} value={r.id}>
                      Room {r.room_number} {r.capacity ? `(Cap: ${r.capacity})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs font-semibold hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={formSubmitting || eligibleAssignments.length === 0}
                  className="px-4 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold disabled:opacity-50 transition shadow-xs flex items-center gap-1.5"
                >
                  {formSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {editingSlot ? 'Update Slot' : 'Confirm Assignment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}