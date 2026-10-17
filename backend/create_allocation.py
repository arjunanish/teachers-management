from pathlib import Path

target_file = Path(r"D:\teachers_management\students_management\frontend\src\pages\hod\HodSubjectAllocation.jsx")
target_file.parent.mkdir(parents=True, exist_ok=True)

content = """import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  Check, 
  ArrowRight, 
  ArrowLeft, 
  Search, 
  AlertTriangle, 
  CheckCircle2, 
  Loader2, 
  Save, 
  Calendar, 
  ShoppingBag 
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { hodService } from '../../api/hodService';

export default function HodSubjectAllocation() {
  const navigate = useNavigate();
  const { user } = useAuth();

  // Wizard Step: 1 ('SELECT') | 2 ('ASSIGN') | 3 ('REVIEW') | 4 ('SUCCESS')
  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);

  // Overwrite Confirmation Modal State
  const [showOverwriteModal, setShowOverwriteModal] = useState(false);
  const [existingAssignments, setExistingAssignments] = useState([]);

  // Dynamic Academic Context Data
  const [academicYears, setAcademicYears] = useState([]);
  const [courses, setCourses] = useState([]);
  const [classes, setClasses] = useState([]);
  const [facultyList, setFacultyList] = useState([]);

  // Active Selections
  const [selectedYearName, setSelectedYearName] = useState('');
  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [selectedClassId, setSelectedClassId] = useState('');
  const [selectedSemester, setSelectedSemester] = useState(1);

  // Live Basket Data from Database
  const [basketSubjects, setBasketSubjects] = useState([]);
  const [selectedSubjectIds, setSelectedSubjectIds] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('ALL');

  // Faculty Allocations Map: { [subjectId]: teacherId }
  const [facultyAllocations, setFacultyAllocations] = useState({});
  const [savedPairs, setSavedPairs] = useState([]);

  // 1. Initial Load: Academic Master Data & Context
  const loadMasterData = useCallback(async () => {
    try {
      setLoading(true);
      setFeedback(null);

      const [yearsRes, coursesRes, classesRes, teachersRes] = await Promise.all([
        hodService.getAcademicYears ? hodService.getAcademicYears().catch(() => []) : Promise.resolve([]),
        hodService.getCourses ? hodService.getCourses().catch(() => []) : Promise.resolve([]),
        hodService.getClasses ? hodService.getClasses().catch(() => []) : Promise.resolve([]),
        hodService.getFacultyProfiles ? hodService.getFacultyProfiles().catch(() => []) : Promise.resolve([])
      ]);

      const yrList = Array.isArray(yearsRes) ? yearsRes : yearsRes?.results || [];
      const crsList = Array.isArray(coursesRes) ? coursesRes : coursesRes?.results || [];
      const clsList = Array.isArray(classesRes) ? classesRes : classesRes?.results || [];
      const tchList = Array.isArray(teachersRes) ? teachersRes : teachersRes?.results || [];

      setAcademicYears(yrList);
      setCourses(crsList);
      setClasses(clsList);
      setFacultyList(tchList);

      if (yrList.length > 0) {
        const curYear = yrList.find(y => y.is_current) || yrList[0];
        setSelectedYearName(curYear.name);
      }

      if (crsList.length > 0) {
        setSelectedCourseId(String(crsList[0].id));
      }
    } catch (err) {
      console.error('Failed to load master context records:', err);
      setFeedback({ type: 'error', text: 'Unable to load academic master records from backend.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMasterData();
  }, [loadMasterData]);

  // Resolve Department & Course Objects
  const selectedCourse = useMemo(() => {
    return courses.find(c => String(c.id) === String(selectedCourseId)) || courses[0] || null;
  }, [courses, selectedCourseId]);

  const departmentDisplay = useMemo(() => {
    return selectedCourse?.code || user?.department_code || 'DEPT';
  }, [selectedCourse, user]);

  // Filter Classes matching the active Course
  const availableClasses = useMemo(() => {
    if (!selectedCourse) return classes;
    return classes.filter(c => String(c.course) === String(selectedCourse.id));
  }, [classes, selectedCourse]);

  // Synchronize Selected Class ID
  useEffect(() => {
    if (availableClasses.length > 0) {
      if (!availableClasses.some(c => String(c.id) === String(selectedClassId))) {
        setSelectedClassId(String(availableClasses[0].id));
      }
    } else if (classes.length > 0) {
      setSelectedClassId(String(classes[0].id));
    } else {
      setSelectedClassId('');
    }
  }, [availableClasses, classes, selectedClassId]);

  const permissibleSemesters = useMemo(() => {
    const total = selectedCourse?.total_semesters || 6;
    return Array.from({ length: total }, (_, i) => i + 1);
  }, [selectedCourse]);

  // 2. Fetch Live Subjects from Real College Basket
  const fetchBasketSubjects = useCallback(async () => {
    if (!selectedClassId) {
      setBasketSubjects([]);
      return;
    }

    try {
      setLoading(true);
      setFeedback(null);

      if (hodService.getBasketByContext) {
        const data = await hodService.getBasketByContext(selectedClassId, selectedSemester);
        if (data && Array.isArray(data.subjects) && data.subjects.length > 0) {
          setBasketSubjects(data.subjects);
          return;
        }
      }

      if (hodService.getCourseBaskets && hodService.getCourseBasketItems) {
        const basketsRes = await hodService.getCourseBaskets({ 
          academic_class: selectedClassId, 
          semester_number: selectedSemester 
        });
        const bList = Array.isArray(basketsRes) ? basketsRes : basketsRes?.results || [];

        if (bList.length > 0) {
          const foundBasket = bList[0];
          const itemsRes = await hodService.getCourseBasketItems({ course_basket: foundBasket.id });
          const items = Array.isArray(itemsRes) ? itemsRes : itemsRes?.results || [];

          const mappedSubjects = items.map(it => ({
            id: it.subject || it.id,
            basket_item_id: it.id,
            name: it.subject_name || 'Subject',
            code: it.subject_code || 'CODE',
            subject_type: it.paper_type || 'Core',
            credits: it.credits || 4,
            hours_per_week: it.hours_per_week || it.credits || 4
          }));

          setBasketSubjects(mappedSubjects);
          return;
        }
      }

      setBasketSubjects([]);
    } catch (err) {
      console.warn('Could not load basket subjects:', err);
      setBasketSubjects([]);
    } finally {
      setLoading(false);
    }
  }, [selectedClassId, selectedSemester]);

  useEffect(() => {
    fetchBasketSubjects();
    setSelectedSubjectIds([]);
    setFacultyAllocations({});
  }, [fetchBasketSubjects]);

  const filteredSubjects = useMemo(() => {
    return basketSubjects.filter(sub => {
      const matchSearch = 
        (sub.name || '').toLowerCase().includes(searchQuery.toLowerCase()) || 
        (sub.code || '').toLowerCase().includes(searchQuery.toLowerCase());
      const matchType = typeFilter === 'ALL' || (sub.subject_type || '').toUpperCase() === typeFilter.toUpperCase();
      return matchSearch && matchType;
    });
  }, [basketSubjects, searchQuery, typeFilter]);

  const selectedSubjects = useMemo(() => {
    return basketSubjects.filter(s => selectedSubjectIds.includes(s.id));
  }, [basketSubjects, selectedSubjectIds]);

  const handleToggleSubject = (id) => {
    setSelectedSubjectIds(prev => {
      if (prev.includes(id)) {
        return prev.filter(x => x !== id);
      }
      return [...prev, id];
    });
  };

  const handleSelectAll = () => {
    if (selectedSubjectIds.length === filteredSubjects.length) {
      setSelectedSubjectIds([]);
    } else {
      setSelectedSubjectIds(filteredSubjects.map(s => s.id));
    }
  };

  const handleAssignTeacher = (subjectId, teacherId) => {
    setFacultyAllocations(prev => ({
      ...prev,
      [subjectId]: teacherId
    }));
  };

  const assignedCount = useMemo(() => {
    return selectedSubjects.filter(s => Boolean(facultyAllocations[s.id])).length;
  }, [selectedSubjects, facultyAllocations]);

  const executeAllocationSave = async (overwriteFlag = false) => {
    try {
      setSaving(true);
      setShowOverwriteModal(false);

      const allocationsPayload = selectedSubjects.map(sub => ({
        subject_id: sub.id,
        course_basket_item_id: sub.basket_item_id || null,
        teacher_id: parseInt(facultyAllocations[sub.id], 10)
      }));

      const res = await hodService.saveBulkAllocations({
        academic_class_id: parseInt(selectedClassId, 10),
        semester_number: selectedSemester,
        overwrite: overwriteFlag,
        allocations: allocationsPayload
      });

      setSavedPairs(res.saved_pairs || []);
      setStep(4);
    } catch (err) {
      if (err.response?.status === 409) {
        setExistingAssignments(err.response.data?.existing_assignments || []);
        setShowOverwriteModal(true);
      } else {
        const errorDetail = 
          err.response?.data?.detail || 
          err.response?.data?.message || 
          (typeof err.response?.data === 'object' ? Object.values(err.response.data).flat().join(' ') : 'Failed to save subject allocation.');
        setFeedback({ type: 'error', text: errorDetail });
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-5 pb-16 animate-fadeIn">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5">
            Faculty Management
          </p>
          <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Subject Allocation
          </h2>
        </div>

        <div className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs self-start sm:self-auto">
          <Calendar className="w-3.5 h-3.5 text-slate-400" />
          <span>{selectedYearName || 'Current Academic Session'}</span>
        </div>
      </div>

      {feedback && (
        <div className={`p-3.5 rounded-2xl text-xs font-bold transition-all ${
          feedback.type === 'success' 
            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' 
            : 'bg-rose-50 text-rose-800 border border-rose-200'
        }`}>
          {feedback.text}
        </div>
      )}

      {step < 4 && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Subject Allocation</p>
              <h3 className="text-lg font-black text-slate-900">
                {step === 1 && 'Subject Allocation'}
                {step === 2 && 'Assign Faculty'}
                {step === 3 && 'Review & Save'}
              </h3>
            </div>

            <div className="flex items-center gap-2 text-xs font-bold">
              <span className={`px-3 py-1.5 rounded-full flex items-center gap-1.5 transition ${
                step === 1 
                  ? 'bg-[#107b70] text-white shadow-xs' 
                  : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              }`}>
                {step > 1 ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : '1'} Select Subjects
              </span>
              <span className={`px-3 py-1.5 rounded-full flex items-center gap-1.5 transition ${
                step === 2 
                  ? 'bg-[#107b70] text-white shadow-xs' 
                  : (step > 2 ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-slate-100 text-slate-500')
              }`}>
                {step > 2 ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : '2'} Assign Faculty
              </span>
              <span className={`px-3 py-1.5 rounded-full flex items-center gap-1.5 transition ${
                step === 3 
                  ? 'bg-[#107b70] text-white shadow-xs' 
                  : 'bg-slate-100 text-slate-500'
              }`}>
                3 Review & Save
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-[0_1px_6px_rgba(0,0,0,0.02)]">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Department</span>
              <span className="text-base font-black text-slate-900">{departmentDisplay}</span>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-[0_1px_6px_rgba(0,0,0,0.02)]">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Academic Year</span>
              <span className="text-base font-black text-slate-900">{selectedYearName || '2026–27'}</span>
            </div>

            <div className="bg-[#107b70] rounded-2xl p-4 text-white shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold text-teal-200 uppercase tracking-wider block">Semester</span>
                {step === 1 && (
                  <select
                    value={selectedSemester}
                    onChange={e => setSelectedSemester(parseInt(e.target.value, 10))}
                    className="bg-teal-800/80 text-white rounded px-1.5 py-0.5 text-[10px] font-bold outline-none cursor-pointer"
                  >
                    {permissibleSemesters.map(s => (
                      <option key={s} value={s}>Sem {s}</option>
                    ))}
                  </select>
                )}
              </div>
              <span className="text-base font-black text-white">Semester {selectedSemester}</span>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-[0_1px_6px_rgba(0,0,0,0.02)]">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                {step === 2 ? 'Assignment Progress' : (step === 3 ? 'Subjects' : 'Programme')}
              </span>
              <span className="text-base font-black text-slate-900">
                {step === 1 && (selectedCourse?.name || departmentDisplay)}
                {step === 2 && `${assignedCount} of ${selectedSubjects.length} assigned`}
                {step === 3 && `${assignedCount} / ${selectedSubjects.length} assigned`}
              </span>
            </div>
          </div>
        </div>
      )}

      {step === 1 && (
        <div className="bg-white rounded-3xl p-6 sm:p-7 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div>
              <h4 className="text-base font-black text-slate-900">College Basket — Select Subjects</h4>
              <p className="text-xs text-slate-400 mt-0.5">
                Choose subjects for Semester {selectedSemester} allocation from your configured College Basket.
              </p>
            </div>
            <span className="px-3.5 py-1 bg-slate-900 text-white rounded-full text-xs font-black">
              {selectedSubjectIds.length} of {basketSubjects.length} selected
            </span>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-3">
            <div className="relative flex-1 w-full">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
              <input
                type="text"
                placeholder="Search by subject name or code..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full pl-8.5 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-teal-700"
              />
            </div>
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <select
                value={typeFilter}
                onChange={e => setTypeFilter(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none"
              >
                <option value="ALL">All Types</option>
                <option value="CORE">Core</option>
                <option value="ELECTIVE">Elective</option>
                <option value="FOUNDATION">Foundation</option>
                <option value="PRACTICAL">Practical Lab</option>
              </select>
            </div>
          </div>

          {loading ? (
            <div className="py-20 text-center text-slate-400 text-xs flex flex-col items-center justify-center gap-2">
              <Loader2 className="w-6 h-6 animate-spin text-teal-700" />
              <span>Loading subjects from College Basket...</span>
            </div>
          ) : basketSubjects.length === 0 ? (
            <div className="py-16 text-center text-slate-400 space-y-3 bg-slate-50/50 rounded-2xl border border-dashed border-slate-200 p-8">
              <div className="w-12 h-12 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center mx-auto">
                <ShoppingBag className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-800">No Subjects in Basket for Semester {selectedSemester}</p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  You haven't added any curriculum subjects for {departmentDisplay} Semester {selectedSemester} yet. Configure your basket first to enable faculty allocation.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/hod/college-basket')}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
              >
                <ShoppingBag className="w-3.5 h-3.5" /> Go to College Basket
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto w-full">
              <table className="w-full text-left text-xs min-w-[700px]">
                <thead>
                  <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100">
                    <th className="py-2.5 px-2 w-10">
                      <input
                        type="checkbox"
                        checked={selectedSubjectIds.length > 0 && selectedSubjectIds.length === filteredSubjects.length}
                        onChange={handleSelectAll}
                        className="w-4 h-4 rounded text-teal-700 accent-[#107b70] cursor-pointer"
                        title="Select All"
                      />
                    </th>
                    <th className="py-2.5 px-2">Subject Name</th>
                    <th className="py-2.5 px-2">Code</th>
                    <th className="py-2.5 px-2">Type</th>
                    <th className="py-2.5 px-2">Credits</th>
                    <th className="py-2.5 px-2 text-right">Hours/Week</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {filteredSubjects.map(sub => {
                    const isChecked = selectedSubjectIds.includes(sub.id);
                    return (
                      <tr 
                        key={sub.id} 
                        onClick={() => handleToggleSubject(sub.id)}
                        className={`hover:bg-slate-50/70 transition cursor-pointer ${isChecked ? 'bg-teal-50/20' : ''}`}
                      >
                        <td className="py-3 px-2">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => {}}
                            className="w-4 h-4 rounded text-teal-700 accent-[#107b70] cursor-pointer"
                          />
                        </td>
                        <td className="py-3 px-2 font-bold text-slate-900">{sub.name}</td>
                        <td className="py-3 px-2 font-mono text-slate-500 font-semibold">{sub.code}</td>
                        <td className="py-3 px-2">
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-700">
                            {sub.subject_type || 'Core'}
                          </span>
                        </td>
                        <td className="py-3 px-2 font-black text-slate-800">{sub.credits}</td>
                        <td className="py-3 px-2 text-right font-bold text-slate-600">{sub.hours_per_week || sub.credits}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {basketSubjects.length > 0 && (
            <div className="flex items-center justify-between pt-3 border-t border-slate-100">
              <span className="text-xs text-slate-500 font-medium">
                {selectedSubjectIds.length} of {basketSubjects.length} subjects selected
              </span>
              <button
                type="button"
                disabled={selectedSubjectIds.length === 0}
                onClick={() => setStep(2)}
                className="flex items-center gap-1.5 px-5 py-2.5 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-xs disabled:opacity-40 cursor-pointer"
              >
                Continue to Faculty Assignment <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {step === 2 && (
        <div className="bg-white rounded-3xl p-6 sm:p-7 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div>
              <h4 className="text-base font-black text-slate-900">Faculty Assignment</h4>
              <p className="text-xs text-slate-400 mt-0.5">
                Assign a qualified faculty member to each of the {selectedSubjects.length} selected subjects.
              </p>
            </div>
            <span className="px-3.5 py-1 bg-slate-100 text-slate-800 rounded-full text-xs font-bold border border-slate-200">
              ● {assignedCount} of {selectedSubjects.length} subjects assigned
            </span>
          </div>

          <div className="overflow-x-auto w-full">
            <table className="w-full text-left text-xs min-w-[700px]">
              <thead>
                <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100">
                  <th className="py-2.5 px-2 w-8">#</th>
                  <th className="py-2.5 px-2">Subject Name</th>
                  <th className="py-2.5 px-2">Code</th>
                  <th className="py-2.5 px-2">Credits</th>
                  <th className="py-2.5 px-2">Assigned Faculty</th>
                  <th className="py-2.5 px-2 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {selectedSubjects.map((sub, idx) => {
                  const assignedTeacherId = facultyAllocations[sub.id];
                  const isAssigned = !!assignedTeacherId;

                  return (
                    <tr key={sub.id} className="hover:bg-slate-50/50 transition">
                      <td className="py-3 px-2 text-slate-400 font-mono">{idx + 1}</td>
                      <td className="py-3 px-2">
                        <p className="font-bold text-slate-900">{sub.name}</p>
                        <p className="text-[10px] text-slate-400">{sub.subject_type} · {sub.credits} cr</p>
                      </td>
                      <td className="py-3 px-2 font-mono text-slate-600 font-bold">{sub.code}</td>
                      <td className="py-3 px-2 font-black text-slate-900">{sub.credits}</td>
                      <td className="py-3 px-2">
                        <select
                          value={assignedTeacherId || ''}
                          onChange={e => handleAssignTeacher(sub.id, e.target.value)}
                          className="w-full max-w-xs px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-teal-700"
                        >
                          <option value="">Select faculty member...</option>
                          {facultyList.map(t => (
                            <option key={t.id} value={t.id}>
                              {t.user?.first_name 
                                ? `${t.user.first_name} ${t.user.last_name || ''}` 
                                : t.user?.username || t.employee_id} ({t.qualification || 'Faculty'})
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3 px-2 text-right">
                        <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${
                          isAssigned 
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' 
                            : 'bg-slate-100 text-slate-400'
                        }`}>
                          {isAssigned ? 'Assigned' : 'Not Assigned'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="flex items-center gap-1.5 px-4 py-2 border border-slate-200 text-slate-700 rounded-xl text-xs font-semibold hover:bg-slate-50 transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Subject Selection
            </button>
            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-500 font-medium">
                {assignedCount} of {selectedSubjects.length} assigned · Complete all to continue
              </span>
              <button
                type="button"
                disabled={assignedCount < selectedSubjects.length}
                onClick={() => setStep(3)}
                className="flex items-center gap-1.5 px-5 py-2.5 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-xs disabled:opacity-40 cursor-pointer"
              >
                Continue to Review <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="bg-white rounded-3xl p-6 sm:p-7 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div>
              <h4 className="text-base font-black text-slate-900">Allocation Summary</h4>
              <p className="text-xs text-slate-400 mt-0.5">
                Review the {selectedSubjects.length} subject–faculty pairs before saving. All assignments are complete.
              </p>
            </div>
            <span className="px-3.5 py-1 bg-teal-50 text-teal-800 rounded-full text-xs font-bold border border-teal-200/60">
              ● {selectedSubjects.length} of {selectedSubjects.length} complete
            </span>
          </div>

          <div className="overflow-x-auto w-full">
            <table className="w-full text-left text-xs min-w-[700px]">
              <thead>
                <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100">
                  <th className="py-2.5 px-2 w-8">#</th>
                  <th className="py-2.5 px-2">Subject Name</th>
                  <th className="py-2.5 px-2">Code</th>
                  <th className="py-2.5 px-2">Cr.</th>
                  <th className="py-2.5 px-2">Assigned Faculty</th>
                  <th className="py-2.5 px-2 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {selectedSubjects.map((sub, idx) => {
                  const teacherId = facultyAllocations[sub.id];
                  const teacherObj = facultyList.find(t => t.id === parseInt(teacherId, 10));
                  const teacherName = teacherObj?.user?.first_name 
                    ? `${teacherObj.user.first_name} ${teacherObj.user.last_name || ''}`.trim()
                    : teacherObj?.user?.username || 'Faculty Member';

                  return (
                    <tr key={sub.id} className="hover:bg-slate-50/50 transition">
                      <td className="py-3 px-2 text-slate-400 font-mono">{idx + 1}</td>
                      <td className="py-3 px-2">
                        <p className="font-bold text-slate-900">{sub.name}</p>
                        <p className="text-[10px] text-slate-400">{sub.subject_type} · Sem {selectedSemester}</p>
                      </td>
                      <td className="py-3 px-2 font-mono text-slate-600 font-bold">{sub.code}</td>
                      <td className="py-3 px-2 font-black text-slate-900">{sub.credits}</td>
                      <td className="py-3 px-2">
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-full bg-teal-100 text-teal-800 flex items-center justify-center font-bold text-[10px]">
                            {teacherName.slice(0, 2).toUpperCase()}
                          </div>
                          <span className="font-bold text-slate-800">{teacherName}</span>
                        </div>
                      </td>
                      <td className="py-3 px-2 text-right">
                        <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                          Assigned
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="flex items-center gap-1.5 px-4 py-2 border border-slate-200 text-slate-700 rounded-xl text-xs font-semibold hover:bg-slate-50 transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Faculty Assignment
            </button>
            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-500 font-medium">
                All {selectedSubjects.length} assignments complete · Ready to save
              </span>
              <button
                type="button"
                disabled={saving}
                onClick={() => executeAllocationSave(false)}
                className="flex items-center gap-2 px-6 py-2.5 bg-[#093c37] hover:bg-[#072c28] text-white rounded-xl text-xs font-bold transition shadow-sm disabled:opacity-50 cursor-pointer"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                Save Allocation
              </button>
            </div>
          </div>
        </div>
      )}

      {step === 4 && (
        <div className="bg-white rounded-3xl p-8 sm:p-12 border border-slate-100 shadow-[0_4px_24px_rgba(0,0,0,0.02)] max-w-2xl mx-auto text-center space-y-6">
          <div className="w-16 h-16 rounded-3xl bg-teal-50 text-teal-700 flex items-center justify-center mx-auto shadow-xs">
            <CheckCircle2 className="w-8 h-8 stroke-[2.2]" />
          </div>

          <div>
            <h3 className="text-2xl font-black text-slate-900 tracking-tight">Allocation Saved Successfully</h3>
            <p className="text-xs text-slate-400 mt-1 font-medium">
              {departmentDisplay} · Semester {selectedSemester} · Academic Year {selectedYearName || '2026–27'}
            </p>
          </div>

          <div className="bg-slate-50/70 rounded-2xl p-4 border border-slate-100 text-left space-y-3">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
              Saved Subject–Faculty Pairs
            </span>
            <div className="divide-y divide-slate-100">
              {savedPairs.map((pair, idx) => (
                <div key={idx} className="flex items-center justify-between py-2 text-xs">
                  <div className="flex items-center gap-2.5">
                    <div className="w-6 h-6 rounded-full bg-teal-100 text-teal-800 text-[10px] font-bold flex items-center justify-center">
                      {(pair.teacher_name || 'FA').slice(0, 2).toUpperCase()}
                    </div>
                    <span className="font-bold text-slate-800">{pair.subject_name}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-slate-500 font-medium">{pair.teacher_name}</span>
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-center gap-3 pt-2">
            <button
              onClick={() => {
                setStep(1);
                fetchBasketSubjects();
              }}
              className="px-5 py-2.5 border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
            >
              View All Allocations
            </button>
            <button
              onClick={() => navigate('/hod/dashboard')}
              className="px-6 py-2.5 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
            >
              Go to Dashboard
            </button>
          </div>
        </div>
      )}

      {showOverwriteModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 animate-fadeIn border border-slate-100">
            <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6 stroke-[2]" />
            </div>

            <div className="text-center">
              <h3 className="text-base font-black text-slate-900">Existing Allocations Detected</h3>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Active teacher assignments already exist for this cohort. Overwriting will replace them with your new selections while preserving timetable integrity.
              </p>
            </div>

            <div className="p-3 bg-amber-50/50 rounded-xl border border-amber-200/50 text-xs space-y-1.5 max-h-40 overflow-y-auto">
              <span className="text-[10px] font-bold text-amber-800 uppercase tracking-wider block">Affected Records</span>
              {existingAssignments.map((a, i) => (
                <div key={i} className="text-slate-700 flex justify-between text-[11px]">
                  <span>{a.subject_code} - {a.subject_name}</span>
                  <span className="font-semibold text-slate-900">{a.teacher_name}</span>
                </div>
              ))}
            </div>

            <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowOverwriteModal(false)}
                className="flex-1 py-2.5 border border-slate-200 text-slate-600 rounded-xl text-xs font-bold hover:bg-slate-50 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => executeAllocationSave(true)}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
              >
                Confirm Overwrite
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
"""

target_file.write_text(content, encoding="utf-8")
print(f"[SUCCESS] Wrote file successfully to: {target_file}")