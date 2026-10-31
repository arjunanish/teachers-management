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
  ArrowRight
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { hodService } from '../../api/hodService';
import { useAuth } from '../../context/AuthContext';

export default function HodTimetable() {
  const { user } = useAuth();
  const [viewMode, setViewMode] = useState('class');

  // Master Academic Datasets (Strictly Filtered by College Basket)
  const [academicYears, setAcademicYears] = useState([]);
  const [courses, setCourses] = useState([]);
  const [classes, setClasses] = useState([]);
  const [allocatedSubjects, setAllocatedSubjects] = useState([]);
  const [periods, setPeriods] = useState([]);
  const [slots, setSlots] = useState([]);
  const [classrooms, setClassrooms] = useState([]);
  const [faculty, setFaculty] = useState([]);

  // Selectors
  const [selectedYearId, setSelectedYearId] = useState('');
  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [selectedClassId, setSelectedClassId] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('5');
  const [selectedTeacherId, setSelectedTeacherId] = useState('');

  // UI State
  const [loading, setLoading] = useState(true);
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
    { code: 'FRI', label: 'Friday' }
  ];

  // 1. Fetch strictly College Basket validated configuration for BCA
  const fetchConfig = async () => {
    try {
      setLoading(true);
      setError(null);

      // Backend hod-config call via hodService (No broken axiosInstance import)
      const data = await hodService.getTimetableConfig();

      setAcademicYears(data.academic_years || []);
      setCourses(data.programmes || []);
      setClasses(data.cohorts || []);
      setAllocatedSubjects(data.allocated_subjects || []);

      if (data.academic_years?.length > 0) {
        setSelectedYearId(String(data.academic_years[0].id));
      }
      if (data.programmes?.length > 0) {
        setSelectedCourseId(String(data.programmes[0].id));
      }
      if (data.selected_class?.id) {
        setSelectedClassId(String(data.selected_class.id));
      } else if (data.cohorts?.length > 0) {
        setSelectedClassId(String(data.cohorts[0].id));
      }

      // Periods, Classrooms & Faculty
      const [periodsRes, roomsRes, facRes] = await Promise.all([
        hodService.getPeriods(),
        hodService.getClassrooms ? hodService.getClassrooms() : Promise.resolve([]),
        hodService.getFacultyProfiles ? hodService.getFacultyProfiles() : Promise.resolve([])
      ]);

      const pList = Array.isArray(periodsRes) ? periodsRes : periodsRes?.results || [];
      const rList = Array.isArray(roomsRes) ? roomsRes : roomsRes?.results || [];
      const fList = Array.isArray(facRes) ? facRes : facRes?.results || [];

      setPeriods(pList);
      setClassrooms(rList);
      setFaculty(fList);
      if (fList.length > 0) setSelectedTeacherId(String(fList[0].id));

    } catch (err) {
      console.error('Failed to load HOD timetable config:', err);
      setError(err?.response?.data?.detail || 'Failed to load BCA College Basket configuration.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchConfig();
  }, []);

  // 2. Fetch Slots whenever class changes
  const fetchSlots = async () => {
    if (!selectedClassId) return;
    try {
      setSlotsLoading(true);
      const res = await hodService.getTimetableSlots({ academic_class: selectedClassId });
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
  }, [selectedClassId]);

  // 3. Extract Period Columns with Clean Timings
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

  // 4. Matrix for Fast Slot Lookup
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

  // Active Selected Class Object
  const activeClass = useMemo(() => {
    return classes.find(c => String(c.id) === String(selectedClassId)) || classes[0];
  }, [classes, selectedClassId]);

  // Modal Handlers
  const handleOpenCreateSlot = (dayCode, periodObj) => {
    setEditingSlot(null);
    setTargetDay(dayCode);
    const matched = periods.find(p => p.day_of_week === dayCode && p.period_number === periodObj.period_number);
    setTargetPeriod(matched || periodObj);
    setSelectedAssignmentId('');
    setSelectedClassroomId('');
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
    setSelectedClassroomId(slot.classroom ? String(slot.classroom?.id || slot.classroom) : '');
    setConflictErrors([]);
    setIsModalOpen(true);
  };

  const handleSubmitSlot = async (e) => {
    e.preventDefault();
    if (!targetPeriod?.id || !selectedAssignmentId || !selectedClassId) return;

    try {
      setFormSubmitting(true);
      setConflictErrors([]);

      const payload = {
        period: targetPeriod.id,
        slot_type: 'CORE',
        academic_class: Number(selectedClassId),
        teacher_assignment: Number(selectedAssignmentId),
        classroom: selectedClassroomId ? Number(selectedClassroomId) : null,
        is_active: true
      };

      if (editingSlot?.id) {
        await hodService.updateTimetableSlot(editingSlot.id, payload);
        setActionMsg({ type: 'success', text: 'Timetable slot updated successfully.' });
      } else {
        await hodService.createTimetableSlot(payload);
        setActionMsg({ type: 'success', text: 'Lecture slot scheduled and synced with Class Teacher.' });
      }

      setIsModalOpen(false);
      await fetchSlots();
      setTimeout(() => setActionMsg(null), 4000);
    } catch (err) {
      const resData = err.response?.data;
      if (resData?.non_field_errors) {
        setConflictErrors(resData.non_field_errors);
      } else if (resData?.details) {
        setConflictErrors(Array.isArray(resData.details) ? resData.details : [resData.details]);
      } else {
        setConflictErrors(['Schedule clash detected for this instructor or room.']);
      }
    } finally {
      setFormSubmitting(false);
    }
  };

  const handleDeleteSlot = async (slotId) => {
    if (!window.confirm('Delete this scheduled lecture slot?')) return;
    try {
      await hodService.deleteTimetableSlot(slotId);
      setActionMsg({ type: 'success', text: 'Lecture slot removed.' });
      await fetchSlots();
      setTimeout(() => setActionMsg(null), 3000);
    } catch (err) {
      alert(err.response?.data?.detail || 'Failed to remove slot.');
    }
  };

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
      {/* 1. Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5">
            ACADEMIC OPERATIONS · DEPARTMENT OF BCA
          </p>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Timetable
          </h1>
          <p className="text-xs text-slate-400 font-medium">
            Schedule approved curriculum papers across academic sessions, batches, and semesters.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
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

          <button
            onClick={fetchSlots}
            disabled={slotsLoading}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${slotsLoading ? 'animate-spin' : ''}`} /> Refresh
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

      {/* 2. Cascading Selectors (Strictly BCA & College Basket Validated) */}
      <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {/* Level 1: Academic Year from College Basket */}
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              1. Academic Year
            </label>
            <select
              value={selectedYearId}
              onChange={(e) => setSelectedYearId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-teal-700 cursor-pointer"
            >
              {academicYears.map(y => (
                <option key={y.id} value={y.id}>
                  {y.name}
                </option>
              ))}
            </select>
          </div>

          {/* Level 2: Programme (Locked to BCA Department Only) */}
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              2. Programme
            </label>
            <select
              value={selectedCourseId}
              onChange={(e) => setSelectedCourseId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-teal-300 rounded-xl text-xs font-bold text-[#0f766e] outline-none cursor-pointer"
            >
              {courses.map(crs => (
                <option key={crs.id} value={crs.id}>
                  {crs.name} ({crs.code})
                </option>
              ))}
            </select>
          </div>

          {/* Level 3: Cohort / Batch */}
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              3. Cohort / Batch
            </label>
            <select
              value={selectedClassId}
              onChange={(e) => setSelectedClassId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-teal-700 cursor-pointer"
            >
              {classes.map(cls => (
                <option key={cls.id} value={cls.id}>
                  {cls.year_display} ({cls.academic_year_name})
                </option>
              ))}
            </select>
          </div>

          {/* Level 4: Semester Term */}
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              4. Semester Term
            </label>
            <select
              value={selectedSemester}
              onChange={(e) => setSelectedSemester(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-teal-700 cursor-pointer"
            >
              <option value="5">Semester 5</option>
            </select>
          </div>
        </div>

        {/* Dynamic Context Header */}
        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between text-xs text-slate-500 gap-2">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-800">
              BCA S5 · {activeClass?.year_display || '3rd Year'} ({activeClass?.academic_year_name || '2024-2027'})
            </span>
            <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 font-bold text-[10px] border border-teal-200">
              Semester 5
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
      </div>

      {/* 3. Timetable Grid View */}
      {viewMode === 'class' && (
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-4">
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

                      if (col.is_break) {
                        return (
                          <td key={col.period_number} className="p-1 text-center bg-slate-50/80">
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
                        const roomName = slot.classroom_number || slot.classroom_detail?.room_number || 'B-203';

                        return (
                          <td key={col.period_number} className="p-1.5 align-top">
                            <div className="p-2.5 rounded-xl border border-teal-200 bg-teal-50/60 text-teal-950 flex flex-col justify-between h-[105px] transition-all group">
                              <div className="space-y-0.5">
                                <div className="flex items-center justify-between">
                                  <span className="font-mono text-[9.5px] font-bold opacity-75">
                                    {subCode}
                                  </span>
                                  <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-white/80 border border-slate-200 text-slate-600 flex items-center gap-0.5">
                                    <MapPin className="w-2.5 h-2.5" /> {roomName}
                                  </span>
                                </div>
                                <p className="font-bold text-[11px] leading-tight line-clamp-2">
                                  {subName}
                                </p>
                              </div>

                              <div>
                                <p className="text-[10px] font-semibold opacity-85 truncate">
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
                        <td key={col.period_number} className="p-1.5 align-middle">
                          <button
                            type="button"
                            onClick={() => handleOpenCreateSlot(day.code, col)}
                            className="w-full h-[105px] rounded-xl border border-dashed border-slate-200 hover:border-teal-400 hover:bg-teal-50/20 transition-all flex flex-col items-center justify-center gap-1 group text-slate-300 hover:text-teal-700 cursor-pointer"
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

      {/* 4. Teacher Schedule View */}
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
                <option key={f.id} value={f.id}>{f.full_name || f.username} ({f.employee_id || 'Faculty'})</option>
              ))}
            </select>
          </div>
          <div className="p-8 text-center text-xs text-slate-400">
            Select faculty above to view their schedule across BCA cohorts.
          </div>
        </div>
      )}

      {/* 5. Slot Scheduling Modal (Strictly Populates the 6 Allocated Subjects) */}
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
                  Select Teaching Assignment (Semester 5) *
                </label>
                {allocatedSubjects.length === 0 ? (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-xs">
                    <p className="font-bold">No Allocated Teachers Found</p>
                    <p className="text-[11px] mt-0.5">
                      Please assign subjects to teachers under Subject Allocation first.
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
                    {allocatedSubjects.map(a => (
                      <option key={a.id} value={a.id}>
                        {a.subject_code} · {a.subject_name} — Faculty: {a.teacher_name}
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
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-teal-700 cursor-pointer"
                >
                  <option value="">Home Classroom (B-203)</option>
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
    </div>
  );
}