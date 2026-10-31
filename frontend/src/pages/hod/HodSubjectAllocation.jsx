import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  Users, 
  BookOpen, 
  Calendar, 
  Building, 
  Check, 
  ArrowRight, 
  ArrowLeft, 
  CheckCircle2, 
  Loader2, 
  Search, 
  Layers, 
  ChevronDown, 
  Eye, 
  FileCheck2, 
  Bell, 
  Pencil, 
  Trash2, 
  Plus, 
  ArrowLeftRight, 
  X,
  Info
} from 'lucide-react';
import { hodService } from '../../api/hodService';

export default function HodSubjectAllocation() {
  const navigate = useNavigate();

  // Workflow Steps: 1: CONTEXT & SELECTION | 2: ASSIGN FACULTY | 3: REVIEW | 4: SUCCESS | 'ALL_ALLOCATIONS'
  const [currentStep, setCurrentStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);

  // Department Context
  const [departmentInfo, setDepartmentInfo] = useState({ name: 'Department of BCA', code: 'BCA' });
  const [savedStructure, setSavedStructure] = useState({
    admission_batches: [],
    years_of_study: [],
    semesters: [],
    curriculum_schemes: []
  });

  // Selectors
  const [selectedBatch, setSelectedBatch] = useState('2024-2027');
  const [selectedSemester, setSelectedSemester] = useState(5);
  const [selectedScheme, setSelectedScheme] = useState('2024 scheme');

  // Loaded Basket Data from Database
  const [activeBasket, setActiveBasket] = useState(null);
  const [allBasketSubjects, setAllBasketSubjects] = useState([]); 
  const [hasExistingAllocation, setHasExistingAllocation] = useState(false);

  // Working Sets
  const [workingSubjectIds, setWorkingSubjectIds] = useState(new Set()); 
  const [facultyAssignments, setFacultyAssignments] = useState({}); // { [basket_item_id]: teacher_id }
  
  // Faculty List & Search Dropdown
  const [facultyList, setFacultyList] = useState([]);
  const [openDropdownId, setOpenDropdownId] = useState(null);
  const [facultySearchQuery, setFacultySearchQuery] = useState('');
  const dropdownRef = useRef(null);

  // Manage Subjects Modal
  const [showSwapModal, setShowSwapModal] = useState(false);

  // Results & History View
  const [savedResultData, setSavedResultData] = useState(null);
  const [allAllocationsList, setAllAllocationsList] = useState([]);
  const [allocationFilterSem, setAllocationFilterSem] = useState('ALL');
  const [subjectSearch, setSubjectSearch] = useState('');

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(event) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setOpenDropdownId(null);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const getInitials = (name) => {
    if (!name) return 'TR';
    const clean = name.replace(/^(Dr\.|Mr\.|Ms\.|Prof\.|Mrs\.)\s+/i, '').trim();
    const parts = clean.split(' ').filter(Boolean);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  };

  // 1. Initial Load: Structure & Eligible Faculty
  const loadInitialData = useCallback(async () => {
    try {
      setLoading(true);
      const [structureRes, teachersRes] = await Promise.all([
        hodService.getSavedStructure(),
        hodService.getFacultyProfiles()
      ]);

      if (structureRes?.department) {
        setDepartmentInfo(structureRes.department);
        setSavedStructure({
          admission_batches: structureRes.admission_batches || [],
          years_of_study: structureRes.years_of_study || [],
          semesters: structureRes.semesters || [],
          curriculum_schemes: structureRes.curriculum_schemes || []
        });

        if (structureRes.admission_batches?.length) {
          setSelectedBatch(prev => structureRes.admission_batches.includes(prev) ? prev : structureRes.admission_batches[0]);
        }
        if (structureRes.curriculum_schemes?.length) {
          setSelectedScheme(prev => structureRes.curriculum_schemes.includes(prev) ? prev : structureRes.curriculum_schemes[0]);
        }
      }

      const rawTeachers = Array.isArray(teachersRes) ? teachersRes : teachersRes?.results || [];
      const formattedTeachers = rawTeachers.map(t => {
        const userObj = t.user || {};
        const isHOD = userObj.role === 'HOD' || userObj.role === 'hod' || t.employee_id?.toUpperCase().includes('HOD');
        const fullName = t.full_name || 
          `${userObj.first_name || ''} ${userObj.last_name || ''}`.trim() || 
          userObj.username || 
          t.name || 
          `Teacher #${t.id}`;

        return {
          id: t.id,
          name: isHOD ? `${fullName} (HOD)` : fullName,
          raw_name: fullName,
          initials: getInitials(fullName),
          designation: isHOD ? 'HOD' : (t.designation || t.specialization || 'Assistant Professor'),
          department: t.department?.name || 'BCA',
          is_hod: isHOD,
          active_subjects_count: t.active_subjects_count || 0
        };
      });

      formattedTeachers.sort((a, b) => {
        if (a.is_hod) return -1;
        if (b.is_hod) return 1;
        return a.raw_name.localeCompare(b.raw_name);
      });

      setFacultyList(formattedTeachers);

    } catch (err) {
      console.error('Failed to load initial data:', err);
      setFeedback({ type: 'error', text: 'Unable to load teacher profiles. Please refresh the page.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  // 2. Fetch Basket Context & Detect Existing Allocation
  const fetchBasketContext = useCallback(async () => {
    try {
      setLoading(true);
      setAllBasketSubjects([]);
      setWorkingSubjectIds(new Set());
      setFacultyAssignments({});

      const res = await hodService.getBasketByContext({
        semester: selectedSemester,
        admission_batch: selectedBatch,
        scheme: selectedScheme
      });

      if (res && res.id && (res.subjects || res.items)?.length > 0) {
        setActiveBasket(res);
        const rawItems = res.subjects || res.items || [];
        const items = rawItems.map(it => ({
          basket_item_id: it.basket_item_id || it.id,
          subject_id: it.subject_id || it.id,
          code: it.code || it.subject_code,
          name: it.name || it.subject_name,
          subject_type: it.paper_type || it.subject_type || 'Core',
          credits: parseInt(it.credits, 10) || 4,
          hours_per_week: it.hours_per_week || it.credits || 4,
          is_allocated: !!it.is_allocated,
          assignment_id: it.assignment_id || null,
          assigned_teacher_id: it.assigned_teacher_id || null,
          assigned_teacher_name: it.assigned_teacher_name || null
        }));

        setAllBasketSubjects(items);

        const allocated = items.filter(i => i.is_allocated);
        const hasExisting = allocated.length > 0;
        setHasExistingAllocation(hasExisting);

        if (hasExisting) {
          const existingAssignments = {};
          const allocatedIds = new Set();

          allocated.forEach(i => {
            allocatedIds.add(i.basket_item_id);
            if (i.assigned_teacher_id) {
              existingAssignments[i.basket_item_id] = i.assigned_teacher_id;
            }
          });

          setWorkingSubjectIds(allocatedIds);
          setFacultyAssignments(existingAssignments);
        } else {
          setWorkingSubjectIds(new Set());
        }
      } else {
        setActiveBasket(null);
        setAllBasketSubjects([]);
        setHasExistingAllocation(false);
      }
    } catch {
      setActiveBasket(null);
      setAllBasketSubjects([]);
      setHasExistingAllocation(false);
    } finally {
      setLoading(false);
    }
  }, [selectedSemester, selectedBatch, selectedScheme]);

  useEffect(() => {
    if (currentStep === 1) {
      fetchBasketContext();
    }
  }, [fetchBasketContext, currentStep]);

  const currentWorkingSubjects = useMemo(() => {
    return allBasketSubjects.filter(s => workingSubjectIds.has(s.basket_item_id));
  }, [allBasketSubjects, workingSubjectIds]);

  const remainingInBasket = useMemo(() => {
    return allBasketSubjects.filter(s => !workingSubjectIds.has(s.basket_item_id));
  }, [allBasketSubjects, workingSubjectIds]);

  const assignedCount = useMemo(() => {
    return currentWorkingSubjects.filter(s => facultyAssignments[s.basket_item_id]).length;
  }, [currentWorkingSubjects, facultyAssignments]);

  const isAllAssigned = currentWorkingSubjects.length > 0 && assignedCount === currentWorkingSubjects.length;

  const handleRemoveFromWorking = (basketItemId) => {
    setWorkingSubjectIds(prev => {
      const updated = new Set(prev);
      updated.delete(basketItemId);
      return updated;
    });
    setFacultyAssignments(prev => {
      const updated = { ...prev };
      delete updated[basketItemId];
      return updated;
    });
  };

  const handleAddToWorking = (basketItemId) => {
    setWorkingSubjectIds(prev => {
      const updated = new Set(prev);
      updated.add(basketItemId);
      return updated;
    });
  };

  const toggleSelectSubject = (itemId) => {
    setWorkingSubjectIds(prev => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  };

  const handleResetEntireAllocation = async () => {
    if (!activeBasket?.academic_class_id) return;
    if (!window.confirm(`Are you sure you want to clear all assignments for Semester ${selectedSemester} (${selectedBatch})?\n\nThis will remove teacher assignments from these subjects, allowing you to set them up freshly.`)) {
      return;
    }

    try {
      setSaving(true);
      await hodService.resetAllocation({
        academic_class_id: activeBasket.academic_class_id,
        semester_number: selectedSemester
      });
      setFeedback({ type: 'success', text: `Assignments for Semester ${selectedSemester} cleared successfully.` });
      await fetchBasketContext();
    } catch {
      setFeedback({ type: 'error', text: 'Could not clear assignments. Please try again.' });
    } finally {
      setSaving(false);
      setTimeout(() => setFeedback(null), 4000);
    }
  };

  const handleFacultySelect = (basketItemId, teacherId) => {
    setFacultyAssignments(prev => ({
      ...prev,
      [basketItemId]: teacherId
    }));
    setOpenDropdownId(null);
    setFacultySearchQuery('');
  };

  const executeSaveAllocation = async () => {
    if (!activeBasket?.academic_class_id) {
      setFeedback({ type: 'error', text: 'Class details are missing. Please re-select the semester.' });
      return;
    }

    const payload = {
      academic_class_id: activeBasket.academic_class_id,
      semester_number: selectedSemester,
      overwrite: true,
      allocations: currentWorkingSubjects.map(s => ({
        course_basket_item_id: s.basket_item_id,
        teacher_id: facultyAssignments[s.basket_item_id]
      }))
    };

    try {
      setSaving(true);
      setFeedback(null);

      const res = await hodService.saveBulkAllocations(payload);

      setSavedResultData({
        department: departmentInfo.name,
        semester: selectedSemester,
        admission_batch: selectedBatch,
        scheme: selectedScheme,
        savedPairs: res.saved_pairs || []
      });

      setCurrentStep(4);
    } catch (err) {
      const errorDetail = err.response?.data?.detail || 'Failed to save subject assignments. Please check your connection.';
      setFeedback({ type: 'error', text: errorDetail });
    } finally {
      setSaving(false);
    }
  };

  const fetchAllAllocations = async () => {
    try {
      setLoading(true);
      const data = await hodService.getAllAllocations();
      setAllAllocationsList(data || []);
      setCurrentStep('ALL_ALLOCATIONS');
    } catch {
      setFeedback({ type: 'error', text: 'Could not load existing assignments history.' });
    } finally {
      setLoading(false);
    }
  };

  const uniqueBatches = useMemo(() => {
    const list = savedStructure.admission_batches?.length > 0 
      ? savedStructure.admission_batches 
      : ['2024-2027'];
    return Array.from(new Set(list));
  }, [savedStructure.admission_batches]);

  const uniqueSchemes = useMemo(() => {
    const list = savedStructure.curriculum_schemes?.length > 0 
      ? savedStructure.curriculum_schemes 
      : ['2024 scheme'];
    return Array.from(new Set(list));
  }, [savedStructure.curriculum_schemes]);

  return (
    <div className="w-full max-w-[1400px] mx-auto space-y-6 pb-20 animate-fadeIn font-sans text-slate-800">
      
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold text-teal-700 uppercase tracking-wider mb-0.5">
            Academics & Faculty
          </p>
          <h2 className="text-2xl font-black text-slate-900 tracking-tight">
            Assign Subjects to Teachers
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Select semester subjects and allocate the respective faculty members in just 3 steps.
          </p>
        </div>

        <div className="flex items-center gap-3">
          {currentStep !== 'ALL_ALLOCATIONS' ? (
            <button
              type="button"
              onClick={fetchAllAllocations}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5 text-teal-700" /> View All Assigned Subjects
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setCurrentStep(1)}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
            >
              + Assign for Another Semester
            </button>
          )}

          <div className="flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <span>Academic Year: 2026–27</span>
          </div>
          <button className="p-2.5 bg-white border border-slate-200 rounded-xl text-slate-400 hover:text-slate-600 shadow-2xs">
            <Bell className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {feedback && (
        <div className={`p-4 rounded-2xl text-xs font-bold transition-all flex items-center gap-2 ${
          feedback.type === 'success' 
            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' 
            : 'bg-rose-50 text-rose-800 border border-rose-200'
        }`}>
          <Info className="w-4 h-4 shrink-0" />
          <span>{feedback.text}</span>
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 1: CONTEXT SELECTION & SUBJECT SELECTION / DISPLAY                    */}
      {/* ========================================================================= */}
      {currentStep === 1 && (
        <div className="space-y-5 animate-fadeIn">
          {/* Selectors Card */}
          <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-teal-100 text-teal-800 text-[11px] font-bold flex items-center justify-center">1</span>
                <h3 className="text-base font-black text-slate-900">Choose Class & Semester</h3>
              </div>
              <p className="text-xs text-slate-400 mt-1 pl-7">
                Pick the student batch and semester you want to assign teachers for.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-50">
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Department</label>
                <div className="flex items-center gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800">
                  <Building className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="truncate">{departmentInfo.name}</span>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Student Batch</label>
                <div className="flex items-center gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800">
                  <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <select
                    value={selectedBatch}
                    onChange={(e) => setSelectedBatch(e.target.value)}
                    className="bg-transparent w-full outline-none cursor-pointer"
                  >
                    {uniqueBatches.map((b, idx) => (
                      <option key={`batch-opt-${b}-${idx}`} value={b}>{b}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Semester</label>
                <div className="flex items-center gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800">
                  <BookOpen className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <select
                    value={selectedSemester}
                    onChange={(e) => setSelectedSemester(parseInt(e.target.value, 10))}
                    className="bg-transparent w-full outline-none cursor-pointer"
                  >
                    {[1, 2, 3, 4, 5, 6, 7, 8].map((s, idx) => (
                      <option key={`sem-unique-opt-${s}-${idx}`} value={s}>Semester {s}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Regulation / Scheme</label>
                <div className="flex items-center justify-between p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800">
                  <select
                    value={selectedScheme}
                    onChange={(e) => setSelectedScheme(e.target.value)}
                    className="bg-transparent w-full outline-none cursor-pointer"
                  >
                    {uniqueSchemes.map((sch, idx) => (
                      <option key={`scheme-opt-${sch}-${idx}`} value={sch}>{sch}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* Existing Allocation Active Banner */}
          {hasExistingAllocation && (
            <div className="bg-emerald-50/80 border border-emerald-200 rounded-3xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-5 h-5 stroke-[2.2]" />
                </div>
                <div>
                  <h4 className="text-sm font-black text-emerald-950">
                    Teachers already assigned for Semester {selectedSemester}
                  </h4>
                  <p className="text-xs text-emerald-700 mt-0.5">
                    {currentWorkingSubjects.length} subjects currently have teachers assigned. You can change teachers, add/remove subjects, or clear and reassign.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap shrink-0">
                <button
                  type="button"
                  onClick={() => setShowSwapModal(true)}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-emerald-300 text-emerald-900 rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5 text-emerald-700" />
                  Add / Remove Subjects
                </button>

                <button
                  type="button"
                  onClick={handleResetEntireAllocation}
                  disabled={saving}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear All Assignments
                </button>

                <button
                  type="button"
                  onClick={() => setCurrentStep(2)}
                  className="flex items-center gap-1.5 px-4 py-2 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" /> Change Teachers ({currentWorkingSubjects.length})
                </button>
              </div>
            </div>
          )}

          {/* Subjects Table */}
          <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
                  <Users className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-base font-black text-slate-900">
                    {hasExistingAllocation 
                      ? `Subjects Taught in Semester ${selectedSemester} (${currentWorkingSubjects.length})` 
                      : `Select Subjects for Semester ${selectedSemester} (${allBasketSubjects.length} available)`
                    }
                  </h4>
                  <p className="text-xs text-slate-400">
                    {hasExistingAllocation 
                      ? `Currently active subjects for ${selectedBatch} · Click 'Add / Remove Subjects' to modify this list.`
                      : `Tick the subjects to be taught this semester, then click 'Proceed to Assign Teachers'.`
                    }
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700">
                  <Search className="w-3.5 h-3.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search subject or code..."
                    value={subjectSearch}
                    onChange={(e) => setSubjectSearch(e.target.value)}
                    className="bg-transparent outline-none w-44 text-xs"
                  />
                </div>

                {hasExistingAllocation && (
                  <button
                    type="button"
                    onClick={() => setShowSwapModal(true)}
                    className="px-3 py-1.5 bg-teal-50 hover:bg-teal-100 text-teal-800 rounded-xl text-xs font-bold border border-teal-200 transition flex items-center gap-1 cursor-pointer"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" /> Add / Remove Subjects
                  </button>
                )}
              </div>
            </div>

            {loading ? (
              <div className="py-16 text-center text-slate-400 flex flex-col items-center gap-2">
                <Loader2 className="w-6 h-6 animate-spin text-teal-700" />
                <span className="text-xs">Loading subjects list...</span>
              </div>
            ) : (hasExistingAllocation ? currentWorkingSubjects : allBasketSubjects).length === 0 ? (
              <div className="py-16 text-center text-slate-400 space-y-2">
                <Layers className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-xs font-bold text-slate-700">No Subjects Selected</p>
                <p className="text-xs text-slate-400 max-w-sm mx-auto">
                  {allBasketSubjects.length > 0 
                    ? 'Click below to pick subjects from your department syllabus.' 
                    : 'No subjects have been configured for this semester in the syllabus yet.'
                  }
                </p>
                {allBasketSubjects.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setShowSwapModal(true)}
                    className="px-4 py-2 bg-teal-800 hover:bg-teal-900 text-white rounded-xl text-xs font-bold mt-2 cursor-pointer"
                  >
                    Select Subjects from Syllabus ({allBasketSubjects.length})
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => navigate('/hod/college-basket')}
                    className="px-4 py-2 bg-teal-800 hover:bg-teal-900 text-white rounded-xl text-xs font-bold mt-2 cursor-pointer"
                  >
                    Go to Syllabus / College Basket
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto w-full">
                <table className="w-full text-left text-xs min-w-[700px]">
                  <thead>
                    <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100">
                      {!hasExistingAllocation && <th className="py-3 px-3 w-10">SELECT</th>}
                      <th className="py-3 px-3">SUBJECT CODE</th>
                      <th className="py-3 px-3">SUBJECT NAME</th>
                      <th className="py-3 px-3">CATEGORY</th>
                      <th className="py-3 px-3">CREDITS</th>
                      <th className="py-3 px-3">CURRENT TEACHER</th>
                      {hasExistingAllocation && <th className="py-3 px-3 text-right">ACTION</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-medium">
                    {(hasExistingAllocation ? currentWorkingSubjects : allBasketSubjects)
                      .filter(s => 
                        !subjectSearch.trim() || 
                        s.name.toLowerCase().includes(subjectSearch.toLowerCase()) || 
                        s.code.toLowerCase().includes(subjectSearch.toLowerCase())
                      )
                      .map((sub, idx) => {
                        const assignedTeacher = facultyList.find(f => f.id === facultyAssignments[sub.basket_item_id]);
                        const isChecked = workingSubjectIds.has(sub.basket_item_id);

                        return (
                          <tr key={`sub-row-${sub.basket_item_id || idx}-${idx}`} className="hover:bg-slate-50 transition">
                            {!hasExistingAllocation && (
                              <td className="py-3.5 px-3">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => toggleSelectSubject(sub.basket_item_id)}
                                  className="w-4 h-4 rounded text-teal-700 accent-[#107b70] cursor-pointer"
                                />
                              </td>
                            )}
                            <td className="py-3.5 px-3 font-mono font-bold text-slate-800">{sub.code}</td>
                            <td className="py-3.5 px-3 font-bold text-slate-900">{sub.name}</td>
                            <td className="py-3.5 px-3">
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-700">
                                {sub.subject_type}
                              </span>
                            </td>
                            <td className="py-3.5 px-3 font-bold text-slate-700">{sub.credits}</td>
                            <td className="py-3.5 px-3">
                              {assignedTeacher ? (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 text-emerald-800 border border-emerald-200/80 rounded-full text-[11px] font-bold">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-600"></span>
                                  {assignedTeacher.name}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-amber-50 text-amber-800 border border-amber-200/80 rounded-full text-[11px] font-semibold">
                                  Not assigned yet
                                </span>
                              )}
                            </td>
                            {hasExistingAllocation && (
                              <td className="py-3.5 px-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveFromWorking(sub.basket_item_id)}
                                  className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition"
                                  title="Remove this subject from Semester"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-slate-100">
              <div className="text-xs font-semibold text-slate-600">
                {currentWorkingSubjects.length} of {allBasketSubjects.length} subjects chosen for this semester
              </div>
              <button
                type="button"
                onClick={() => setCurrentStep(2)}
                disabled={currentWorkingSubjects.length === 0}
                className="flex items-center justify-center gap-2 px-5 py-2.5 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer disabled:opacity-40"
              >
                {hasExistingAllocation ? 'Change Teacher Assignments' : 'Proceed to Assign Teachers'} ({currentWorkingSubjects.length})
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 2: ASSIGN FACULTY                                                    */}
      {/* ========================================================================= */}
      {currentStep === 2 && (
        <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-6 animate-fadeIn">
          
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-teal-100 text-teal-800 text-[11px] font-bold flex items-center justify-center">2</span>
                <h3 className="text-xl font-bold text-slate-900">Choose Teachers for Each Subject</h3>
              </div>
              <p className="text-xs text-slate-400 mt-1 pl-7">
                Select a faculty member for each of the {currentWorkingSubjects.length} subjects below.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSwapModal(true)}
                className="px-3.5 py-1.5 bg-teal-50 hover:bg-teal-100 text-teal-800 rounded-full text-xs font-bold border border-teal-200 transition flex items-center gap-1 cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" /> Add / Remove Subjects
              </button>
              <span className="px-3.5 py-1 bg-teal-50 text-teal-800 rounded-full text-xs font-semibold border border-teal-200/50 flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-teal-600"></span>
                {assignedCount} of {currentWorkingSubjects.length} assigned
              </span>
            </div>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search by subject name or code..."
              value={subjectSearch}
              onChange={(e) => setSubjectSearch(e.target.value)}
              className="w-full pl-11 pr-4 py-3 bg-slate-50/50 border border-slate-200/80 rounded-2xl text-xs font-medium text-slate-700 outline-none focus:border-teal-600 focus:bg-white transition"
            />
          </div>

          <div className="overflow-visible w-full">
            <table className="w-full text-left text-xs min-w-[750px]">
              <thead>
                <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100 pb-2">
                  <th className="py-2.5 px-3 w-10">#</th>
                  <th className="py-2.5 px-3">SUBJECT NAME</th>
                  <th className="py-2.5 px-3">CODE</th>
                  <th className="py-2.5 px-3">CREDITS</th>
                  <th className="py-2.5 px-3 w-80">SELECT TEACHER</th>
                  <th className="py-2.5 px-3 text-right">STATUS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {currentWorkingSubjects
                  .filter(s => !subjectSearch.trim() || s.name.toLowerCase().includes(subjectSearch.toLowerCase()) || s.code.toLowerCase().includes(subjectSearch.toLowerCase()))
                  .map((sub, idx) => {
                    const assignedTeacherId = facultyAssignments[sub.basket_item_id];
                    const assignedTeacher = facultyList.find(f => f.id === assignedTeacherId);
                    const isDropdownOpen = openDropdownId === sub.basket_item_id;

                    return (
                      <tr key={`assign-row-${sub.basket_item_id || idx}-${idx}`} className="hover:bg-slate-50/50 transition">
                        <td className="py-4 px-3 text-slate-400 font-medium">{idx + 1}</td>
                        <td className="py-4 px-3">
                          <p className="font-bold text-slate-900 text-xs">{sub.name}</p>
                          <p className="text-[11px] text-slate-400 font-medium mt-0.5">{sub.subject_type} · {sub.credits} credits</p>
                        </td>
                        <td className="py-4 px-3 font-mono font-medium text-slate-500 text-xs">{sub.code}</td>
                        <td className="py-4 px-3 font-bold text-slate-800 text-xs">{sub.credits}</td>
                        
                        <td className="py-4 px-3 relative">
                          <div
                            onClick={() => {
                              setOpenDropdownId(isDropdownOpen ? null : sub.basket_item_id);
                              setFacultySearchQuery('');
                            }}
                            className={`flex items-center justify-between p-2 pl-2.5 rounded-2xl border text-xs cursor-pointer transition select-none ${
                              assignedTeacher 
                                ? 'border-[#5ec0b5] bg-white text-slate-800' 
                                : 'border-slate-200 bg-white text-slate-400 hover:border-slate-300'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0 pr-2">
                              {assignedTeacher ? (
                                <>
                                  <div className="w-6 h-6 rounded-full bg-[#9de0d8] text-teal-900 font-bold text-[10px] flex items-center justify-center shrink-0">
                                    {assignedTeacher.initials}
                                  </div>
                                  <span className="font-bold text-slate-800 truncate text-xs">
                                    {assignedTeacher.name}
                                  </span>
                                </>
                              ) : (
                                <span className="text-slate-400 text-xs font-normal">Click to pick a teacher...</span>
                              )}
                            </div>
                            <ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform ${assignedTeacher ? 'text-teal-700' : 'text-slate-400'} ${isDropdownOpen ? 'rotate-180' : ''}`} />
                          </div>

                          {isDropdownOpen && (
                            <div 
                              ref={dropdownRef}
                              className="absolute left-3 top-full mt-1.5 w-80 bg-white border border-slate-100 rounded-2xl shadow-xl z-50 p-2 space-y-1 animate-scaleIn"
                            >
                              <div className="p-1.5 border-b border-slate-100 flex items-center gap-1.5 text-xs text-slate-400">
                                <Search className="w-3.5 h-3.5" />
                                <input
                                  type="text"
                                  placeholder="Type teacher name..."
                                  value={facultySearchQuery}
                                  onChange={(e) => setFacultySearchQuery(e.target.value)}
                                  className="w-full bg-transparent outline-none text-xs text-slate-800 placeholder-slate-400"
                                  autoFocus
                                />
                              </div>
                              <div className="max-h-56 overflow-y-auto space-y-0.5 pt-1">
                                {facultyList
                                  .filter(f => !facultySearchQuery.trim() || f.name.toLowerCase().includes(facultySearchQuery.toLowerCase()))
                                  .map((teacher, tIdx) => (
                                    <div
                                      key={`fac-pick-${teacher.id || tIdx}-${tIdx}`}
                                      onClick={() => handleFacultySelect(sub.basket_item_id, teacher.id)}
                                      className="flex items-center gap-2.5 p-2 rounded-xl hover:bg-slate-50 cursor-pointer transition"
                                    >
                                      <div className="w-6 h-6 rounded-full bg-[#9de0d8] text-teal-900 font-bold text-[10px] flex items-center justify-center shrink-0">
                                        {teacher.initials}
                                      </div>
                                      <div className="min-w-0">
                                        <p className="font-bold text-slate-800 text-xs truncate">{teacher.name}</p>
                                        <p className="text-[10px] text-slate-400 leading-tight">
                                          Handling {teacher.active_subjects_count || 0} other subjects · {teacher.designation}
                                        </p>
                                      </div>
                                    </div>
                                  ))}
                              </div>
                            </div>
                          )}
                        </td>

                        <td className="py-4 px-3 text-right">
                          {assignedTeacher ? (
                            <span className="inline-block px-3 py-1 bg-[#e4f7f4] text-[#107b70] rounded-full text-[11px] font-bold">
                              Ready
                            </span>
                          ) : (
                            <span className="inline-block px-3 py-1 bg-amber-50 text-amber-700 rounded-full text-[11px] font-medium">
                              Not set
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setCurrentStep(1)}
              className="flex items-center gap-1.5 px-4 py-2.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Subject Selection
            </button>

            <div className="flex items-center gap-4">
              <span className="text-xs text-slate-500 font-medium">
                {assignedCount} of {currentWorkingSubjects.length} subjects have teachers assigned
              </span>
              <button
                type="button"
                onClick={() => setCurrentStep(3)}
                disabled={!isAllAssigned}
                className="flex items-center gap-1.5 px-5 py-2.5 bg-[#107b70] hover:bg-[#0d685f] disabled:bg-[#a2ded7] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer disabled:cursor-not-allowed"
              >
                Review & Confirm <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 3: REVIEW & SAVE                                                     */}
      {/* ========================================================================= */}
      {currentStep === 3 && (
        <div className="space-y-6 animate-fadeIn">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5">
                Step 3 of 3
              </p>
              <h2 className="text-2xl font-black text-slate-900 tracking-tight">
                Review Before Saving
              </h2>
            </div>

            <div className="flex items-center gap-2 text-xs font-bold">
              <div className="flex items-center gap-1 px-3 py-1 rounded-full bg-teal-50 text-teal-800 border border-teal-200">
                <Check className="w-3 h-3 stroke-[3]" /> Subjects
              </div>
              <span className="text-slate-300">—</span>
              <div className="flex items-center gap-1 px-3 py-1 rounded-full bg-teal-50 text-teal-800 border border-teal-200">
                <Check className="w-3 h-3 stroke-[3]" /> Teachers
              </div>
              <span className="text-slate-300">—</span>
              <div className="flex items-center gap-1 px-3.5 py-1 rounded-full bg-[#107b70] text-white shadow-xs">
                3 Confirm
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)]">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Department</p>
              <h4 className="text-xl font-black text-slate-900 mt-1">{departmentInfo.code}</h4>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)]">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Student Batch</p>
              <h4 className="text-xl font-black text-slate-900 mt-1">{selectedBatch}</h4>
            </div>

            <div className="bg-[#0d8276] rounded-2xl p-5 text-white shadow-md">
              <p className="text-[10px] font-bold text-teal-100 uppercase tracking-wider">Semester</p>
              <h4 className="text-xl font-black text-white mt-1">Semester {selectedSemester}</h4>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-teal-100 bg-teal-50/20 shadow-[0_2px_12px_rgba(0,0,0,0.02)]">
              <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider">Assigned</p>
              <h4 className="text-xl font-black text-teal-900 mt-1">All {currentWorkingSubjects.length} Ready</h4>
            </div>
          </div>

          <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900">Summary of Assignments</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Please verify that each subject has the right teacher before saving. Teachers will immediately be able to take attendance and enter marks for their assigned subjects.
                </p>
              </div>
              <span className="px-3 py-1 bg-emerald-50 text-emerald-800 rounded-full text-xs font-semibold border border-emerald-200/50 flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                Ready to save
              </span>
            </div>

            <div className="overflow-x-auto w-full">
              <table className="w-full text-left text-xs min-w-[700px]">
                <thead>
                  <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100 pb-2">
                    <th className="py-2.5 px-3 w-10">#</th>
                    <th className="py-2.5 px-3">SUBJECT NAME</th>
                    <th className="py-2.5 px-3">CODE</th>
                    <th className="py-2.5 px-3">CREDITS</th>
                    <th className="py-2.5 px-3">ASSIGNED TEACHER</th>
                    <th className="py-2.5 px-3 text-right">STATUS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {currentWorkingSubjects.map((sub, idx) => {
                    const teacher = facultyList.find(f => f.id === facultyAssignments[sub.basket_item_id]);
                    return (
                      <tr key={`review-row-${sub.basket_item_id || idx}-${idx}`} className="hover:bg-slate-50/50 transition">
                        <td className="py-3.5 px-3 text-slate-400 font-medium">{idx + 1}</td>
                        <td className="py-3.5 px-3">
                          <p className="font-bold text-slate-900 text-xs">{sub.name}</p>
                          <p className="text-[10px] text-slate-400 font-medium mt-0.5">{sub.subject_type} · Semester {selectedSemester}</p>
                        </td>
                        <td className="py-3.5 px-3 font-mono font-medium text-slate-500 text-xs">{sub.code}</td>
                        <td className="py-3.5 px-3 font-bold text-slate-800 text-xs">{sub.credits}</td>
                        <td className="py-3.5 px-3">
                          <div className="flex items-center gap-2">
                            <div className="w-6 h-6 rounded-full bg-[#9de0d8] text-teal-900 font-bold text-[10px] flex items-center justify-center shrink-0">
                              {teacher?.initials || 'TR'}
                            </div>
                            <span className="font-bold text-slate-800 text-xs">{teacher?.name || 'Not Assigned'}</span>
                          </div>
                        </td>
                        <td className="py-3.5 px-3 text-right">
                          <span className="inline-block px-3 py-1 bg-[#e4f7f4] text-[#107b70] rounded-full text-[11px] font-bold">
                            Confirmed
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setCurrentStep(2)}
                className="flex items-center gap-1.5 px-4 py-2.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Back to Change Teachers
              </button>

              <div className="flex items-center gap-4">
                <span className="text-xs text-slate-500 font-medium">
                  Ready to apply for {currentWorkingSubjects.length} subjects
                </span>
                <button
                  type="button"
                  onClick={executeSaveAllocation}
                  disabled={saving}
                  className="flex items-center gap-2 px-6 py-2.5 bg-[#0c4a43] hover:bg-[#072f2a] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer disabled:opacity-50"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileCheck2 className="w-4 h-4" />}
                  Confirm & Save All Assignments
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 4: ALLOCATION SAVED SUCCESSFULLY                                     */}
      {/* ========================================================================= */}
      {currentStep === 4 && savedResultData && (
        <div className="bg-white rounded-3xl p-8 sm:p-12 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] max-w-3xl mx-auto text-center space-y-6 animate-fadeIn">
          
          <div className="w-14 h-14 rounded-full bg-[#dcf4f1] text-[#107b70] flex items-center justify-center mx-auto">
            <Check className="w-7 h-7 stroke-[2.8]" />
          </div>

          <div>
            <h3 className="text-2xl font-black text-slate-900 tracking-tight">All Set! Subjects Assigned Successfully</h3>
            <p className="text-xs text-slate-500 mt-1">
              Semester {savedResultData.semester} assignments for batch {savedResultData.admission_batch} ({departmentInfo.code}) are now active.
            </p>
          </div>

          <div className="border border-slate-100 rounded-2xl overflow-hidden bg-white text-left shadow-2xs">
            <div className="px-4 py-2.5 bg-slate-50/70 border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              CONFIRMED TEACHER ASSIGNMENTS
            </div>
            <div className="divide-y divide-slate-100">
              {savedResultData.savedPairs.map((pair, idx) => (
                <div key={`saved-row-${pair.course_basket_item_id || idx}-${idx}`} className="flex items-center justify-between p-3.5 hover:bg-slate-50/50 transition">
                  <div className="flex items-center gap-3">
                    <div className="w-7 h-7 rounded-full bg-[#9de0d8] text-teal-900 font-bold text-xs flex items-center justify-center shrink-0">
                      {getInitials(pair.teacher_name)}
                    </div>
                    <span className="font-bold text-slate-800 text-xs">{pair.subject_name}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-700">{pair.teacher_name}</span>
                    <span className="w-1.5 h-1.5 rounded-full bg-teal-600"></span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-3">
            <button
              type="button"
              onClick={fetchAllAllocations}
              className="w-full sm:w-auto px-6 py-2.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
            >
              View All Assignments
            </button>
            <button
              type="button"
              onClick={() => navigate('/hod/dashboard')}
              className="w-full sm:w-auto px-6 py-2.5 bg-[#149b8e] hover:bg-[#107b70] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
            >
              Go to HOD Dashboard
            </button>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TWO-PANEL ADD / REMOVE SUBJECTS MODAL                                     */}
      {/* ========================================================================= */}
      {showSwapModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-4xl w-full p-6 space-y-4 shadow-2xl animate-scaleIn border border-slate-100">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h1 className="text-base font-black text-slate-900">Add or Remove Subjects for Semester {selectedSemester}</h1>
                <p className="text-xs text-slate-400 mt-0.5">
                  Pick subjects from the syllabus on the left to include them in this semester.
                </p>
              </div>
              <button 
                type="button" 
                onClick={() => setShowSwapModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              
              {/* LEFT PANEL: Available in Syllabus (Not yet in current allocation) */}
              <div className="border border-slate-200 rounded-2xl p-4 bg-slate-50/50 flex flex-col h-96">
                <div className="flex items-center justify-between pb-2 border-b border-slate-200 mb-2">
                  <span className="text-xs font-bold text-slate-700">
                    Available in Syllabus ({remainingInBasket.length})
                  </span>
                  <span className="text-[10px] text-slate-400">Click + to include</span>
                </div>

                <div className="flex-1 overflow-y-auto space-y-2 pr-1">
                  {remainingInBasket.length === 0 ? (
                    <div className="py-16 text-center text-slate-400 text-xs">
                      All syllabus subjects are already included in this semester.
                    </div>
                  ) : (
                    remainingInBasket.map((sub, idx) => (
                      <div 
                        key={`left-sub-${sub.basket_item_id || idx}-${idx}`}
                        className="flex items-center justify-between p-2.5 bg-white border border-slate-200/80 rounded-xl text-xs hover:border-teal-500 transition"
                      >
                        <div className="min-w-0 pr-2">
                          <p className="font-bold text-slate-800 truncate">{sub.name}</p>
                          <p className="text-[10px] text-slate-400">{sub.code} · {sub.subject_type} · {sub.credits} credits</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleAddToWorking(sub.basket_item_id)}
                          className="px-2.5 py-1 bg-teal-50 hover:bg-teal-100 text-teal-800 rounded-lg font-bold text-xs shrink-0 flex items-center gap-1 cursor-pointer"
                        >
                          <Plus className="w-3 h-3 stroke-[3]" /> Add
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* RIGHT PANEL: Included in this semester */}
              <div className="border border-teal-200 rounded-2xl p-4 bg-teal-50/20 flex flex-col h-96">
                <div className="flex items-center justify-between pb-2 border-b border-teal-200 mb-2">
                  <span className="text-xs font-bold text-teal-950">
                    Included in Semester {selectedSemester} ({currentWorkingSubjects.length})
                  </span>
                  <span className="text-[10px] text-teal-700 font-semibold">Click ✕ to remove</span>
                </div>

                <div className="flex-1 overflow-y-auto space-y-2 pr-1">
                  {currentWorkingSubjects.length === 0 ? (
                    <div className="py-16 text-center text-slate-400 text-xs">
                      No subjects selected yet. Click "+ Add" on the left panel.
                    </div>
                  ) : (
                    currentWorkingSubjects.map((sub, idx) => {
                      const assignedTeacher = facultyList.find(f => f.id === facultyAssignments[sub.basket_item_id]);
                      return (
                        <div 
                          key={`right-sub-${sub.basket_item_id || idx}-${idx}`}
                          className="flex items-center justify-between p-2.5 bg-white border border-teal-100 rounded-xl text-xs shadow-2xs"
                        >
                          <div className="min-w-0 pr-2">
                            <p className="font-bold text-slate-900 truncate">{sub.name}</p>
                            <p className="text-[10px] text-slate-500">
                              {sub.code} · {sub.credits} credits · {assignedTeacher ? `Teacher: ${assignedTeacher.name}` : 'No teacher yet'}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveFromWorking(sub.basket_item_id)}
                            className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition shrink-0 cursor-pointer"
                            title="Remove from this semester"
                          >
                            <X className="w-3.5 h-3.5 stroke-[2.5]" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              <span className="text-xs font-semibold text-slate-600">
                {currentWorkingSubjects.length} subjects chosen for Semester {selectedSemester}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowSwapModal(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowSwapModal(false);
                    setCurrentStep(2);
                  }}
                  disabled={currentWorkingSubjects.length === 0}
                  className="px-4 py-2 bg-[#107b70] hover:bg-[#0d685f] disabled:opacity-40 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer flex items-center gap-1.5"
                >
                  Confirm & Pick Teachers <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* SCREEN: ALL SAVED ALLOCATIONS HISTORY VIEW                                */}
      {/* ========================================================================= */}
      {currentStep === 'ALL_ALLOCATIONS' && (
        <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-5 animate-fadeIn">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-lg font-black text-slate-900">All Assigned Subjects Across Semesters</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Overview of which teacher handles each subject in {departmentInfo.name}.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={allocationFilterSem}
                onChange={(e) => setAllocationFilterSem(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
              >
                <option value="ALL">All Semesters</option>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((s, idx) => (
                  <option key={`filter-sem-unique-${s}-${idx}`} value={s}>Semester {s}</option>
                ))}
              </select>
            </div>
          </div>

          {loading ? (
            <div className="py-16 text-center text-slate-400 flex flex-col items-center gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-teal-700" />
              <span className="text-xs">Loading all assignments...</span>
            </div>
          ) : allAllocationsList.length === 0 ? (
            <div className="py-16 text-center text-slate-400 space-y-2">
              <Users className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-xs font-bold text-slate-700">No Assignments Yet</p>
              <p className="text-xs text-slate-400">Complete subject allocation for any semester to see them listed here.</p>
            </div>
          ) : (
            <div className="overflow-x-auto w-full">
              <table className="w-full text-left text-xs min-w-[750px]">
                <thead>
                  <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100 pb-2">
                    <th className="py-2.5 px-3">BATCH</th>
                    <th className="py-2.5 px-3">SEMESTER</th>
                    <th className="py-2.5 px-3">SUBJECT</th>
                    <th className="py-2.5 px-3">CODE</th>
                    <th className="py-2.5 px-3">CREDITS</th>
                    <th className="py-2.5 px-3">ASSIGNED TEACHER</th>
                    <th className="py-2.5 px-3 text-right">STATUS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {allAllocationsList
                    .filter(a => allocationFilterSem === 'ALL' || String(a.semester_number) === String(allocationFilterSem))
                    .map((a, idx) => (
                      <tr key={`all-alloc-row-${a.id || a.assignment_id || idx}-${idx}`} className="hover:bg-slate-50/60 transition">
                        <td className="py-3.5 px-3 font-mono text-slate-700 font-bold">{a.academic_year}</td>
                        <td className="py-3.5 px-3 font-bold text-slate-900">Semester {a.semester_number}</td>
                        <td className="py-3.5 px-3 font-bold text-slate-900">{a.subject_name}</td>
                        <td className="py-3.5 px-3 font-mono text-slate-500">{a.subject_code}</td>
                        <td className="py-3.5 px-3 font-bold text-slate-700">{a.credits}</td>
                        <td className="py-3.5 px-3">
                          <div className="flex items-center gap-2">
                            <div className="w-6 h-6 rounded-full bg-[#9de0d8] text-teal-900 font-bold text-[10px] flex items-center justify-center shrink-0">
                              {getInitials(a.teacher_name)}
                            </div>
                            <span className="font-bold text-teal-800 text-xs">{a.teacher_name}</span>
                          </div>
                        </td>
                        <td className="py-3.5 px-3 text-right">
                          <span className="inline-block px-2.5 py-0.5 bg-emerald-50 text-emerald-700 rounded-md text-[10px] font-bold">
                            Active
                          </span>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">
              Total {allAllocationsList.length} subjects currently assigned in {departmentInfo.name}
            </span>
            <button
              type="button"
              onClick={() => setCurrentStep(1)}
              className="px-4 py-2 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition cursor-pointer"
            >
              + Assign for Another Semester
            </button>
          </div>
        </div>
      )}

    </div>
  );
}