import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  Users, 
  Globe, 
  BookOpen, 
  Calendar, 
  Building, 
  ArrowLeft, 
  Loader2, 
  Search, 
  Layers, 
  ChevronDown, 
  Eye, 
  Save,
  Info,
  Lock
} from 'lucide-react';
import { hodService } from '../../api/hodService';

export default function HodSubjectAllocation() {
  const navigate = useNavigate();

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);

  // Department, Structure & College Baskets Context
  const [departmentInfo, setDepartmentInfo] = useState({ name: 'Department of BCA', code: 'BCA' });
  const [allCollegeBaskets, setAllCollegeBaskets] = useState([]);
  const [savedStructure, setSavedStructure] = useState({
    admission_batches: [],
    years_of_study: [],
    semesters: [],
    curriculum_schemes: []
  });

  // Cohort Selectors (Dynamically synced with configured baskets)
  const [selectedBatch, setSelectedBatch] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');
  const [selectedScheme, setSelectedScheme] = useState('');

  // Loaded Active Cohort Basket Items
  const [activeBasket, setActiveBasket] = useState(null);
  const [activeCourses, setActiveCourses] = useState([]);
  const [facultyAssignments, setFacultyAssignments] = useState({}); // { [basket_item_id]: teacher_id }

  // Faculty Directory & Dropdown State
  const [facultyList, setFacultyList] = useState([]);
  const [crossFacultyList, setCrossFacultyList] = useState([]);
  const [departmentsList, setDepartmentsList] = useState([]);
  const [dropdownTab, setDropdownTab] = useState('OWN_DEPT'); // 'OWN_DEPT' | 'CROSS_DEPT'
  const [selectedExternalDept, setSelectedExternalDept] = useState('ALL');
  const [openDropdownId, setOpenDropdownId] = useState(null);
  const [facultySearchQuery, setFacultySearchQuery] = useState('');
  const dropdownRef = useRef(null);

  // View Toggle: Allocation Workspace vs Summary History
  const [viewMode, setViewMode] = useState('WORKSPACE'); // 'WORKSPACE' | 'ALL_ALLOCATIONS'
  const [allAllocationsList, setAllAllocationsList] = useState([]);
  const [allocationFilterSem, setAllocationFilterSem] = useState('ALL');

  // Close custom dropdown on outside click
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

  const getBadgeStyle = (type) => {
    const t = (type || '').toUpperCase();
    if (t === 'DSE') return 'bg-cyan-100 text-cyan-800 border-cyan-200';
    if (t === 'SEC') return 'bg-purple-100 text-purple-800 border-purple-200';
    if (t === 'VAC') return 'bg-pink-100 text-pink-800 border-pink-200';
    if (t === 'ELECTIVE') return 'bg-amber-100 text-amber-800 border-amber-200';
    if (t === 'MDC') return 'bg-orange-100 text-orange-800 border-orange-200';
    if (t.includes('MINOR')) return 'bg-blue-100 text-blue-800 border-blue-200';
    if (t === 'AEC' || t === 'LANGUAGE') return 'bg-rose-100 text-rose-800 border-rose-200';
    return 'bg-emerald-100 text-emerald-800 border-emerald-200';
  };

  // Determine whether current HOD is from Department of Languages
  const isLanguageHod = useMemo(() => {
    const code = (departmentInfo?.code || '').toUpperCase().trim();
    const name = (departmentInfo?.name || '').toUpperCase().trim();
    return code === 'LANG' || code === 'LANGUAGE' || code === 'ENG' || name.includes('LANGUAGE') || name.includes('ENGLISH');
  }, [departmentInfo]);

  // Determine if a subject is a General English or Second Language paper
  const isLanguagePaper = useCallback((sub) => {
    const pType = (sub.paper_type || '').toUpperCase().trim();
    const name = (sub.name || '').toUpperCase().trim();
    const code = (sub.code || '').toUpperCase().trim();
    
    return (
      pType === 'AEC' ||
      pType === 'LANGUAGE' ||
      ['ENGLISH', 'MALAYALAM', 'HINDI', 'ARABIC'].some(lang => name.includes(lang) || code.includes(lang))
    );
  }, []);

  // 1. Load Academic Structure, Configured Baskets & Department Faculty List
  const loadInitialData = useCallback(async () => {
    try {
      setLoading(true);
      const [structureRes, basketsList, teachersRes, crossTeachersRes, deptsRes] = await Promise.all([
        hodService.getSavedStructure(),
        hodService.getCourseBaskets().catch(() => []),
        hodService.getFacultyProfiles(),
        hodService.getCrossDepartmentFaculty().catch(() => []),
        hodService.getDepartmentsList().catch(() => [])
      ]);

      setAllCollegeBaskets(Array.isArray(basketsList) ? basketsList : []);

      if (structureRes?.department) {
        setDepartmentInfo(structureRes.department);
        const batches = structureRes.admission_batches || [];
        const schemes = structureRes.curriculum_schemes || [];

        setSavedStructure({
          admission_batches: batches,
          years_of_study: structureRes.years_of_study || [],
          semesters: structureRes.semesters || [],
          curriculum_schemes: schemes
        });

        if (batches.length > 0) {
          setSelectedBatch(prev => (prev && batches.includes(prev) ? prev : batches[0]));
        }
        if (schemes.length > 0) {
          setSelectedScheme(prev => (prev && schemes.includes(prev) ? prev : schemes[0]));
        }
      }

      const rawTeachers = Array.isArray(teachersRes) ? teachersRes : teachersRes?.results || [];
      const currentDeptName = structureRes?.department?.name || 'Department';
      
      const formattedTeachers = rawTeachers.map(t => {
        const userObj = typeof t.user === 'object' && t.user !== null ? t.user : {};
        const isHOD = Boolean(
          (userObj.role && userObj.role.toUpperCase() === 'HOD') ||
          (t.role && t.role.toUpperCase() === 'HOD') ||
          (t.designation && t.designation.toUpperCase() === 'HOD') ||
          t.employee_id?.toUpperCase().includes('HOD')
        );
        const fullName = t.full_name || 
          t.name || 
          `${userObj.first_name || ''} ${userObj.last_name || ''}`.trim() || 
          userObj.username || 
          t.username || 
          `Teacher #${t.id}`;

        return {
          id: t.id,
          name: isHOD ? `${fullName} (HOD)` : fullName,
          raw_name: fullName,
          initials: getInitials(fullName),
          designation: isHOD ? 'HOD' : (t.designation || t.specialization || 'Assistant Professor'),
          department: t.department?.name || t.department_name || currentDeptName,
          is_hod: isHOD,
          active_subjects_count: t.active_subjects_count || 0,
          is_cross_department: false
        };
      });

      formattedTeachers.sort((a, b) => {
        if (a.is_hod && !b.is_hod) return -1;
        if (!a.is_hod && b.is_hod) return 1;
        return a.raw_name.localeCompare(b.raw_name);
      });

      setFacultyList(formattedTeachers);

      const rawCrossTeachers = Array.isArray(crossTeachersRes) ? crossTeachersRes : crossTeachersRes?.results || [];
      const formattedCrossTeachers = rawCrossTeachers.map(t => {
        const rawName = t.raw_name || t.name || 'Faculty Member';
        return {
          id: t.id,
          name: t.name || rawName,
          raw_name: rawName,
          initials: getInitials(rawName),
          designation: t.designation || 'Faculty Member',
          department: t.department_name || t.department?.name || 'Department',
          department_id: t.department_id,
          department_code: t.department_code,
          is_hod: Boolean(t.is_hod),
          is_cross_department: true,
          active_subjects_count: t.active_subjects_count || 0
        };
      });
      setCrossFacultyList(formattedCrossTeachers);
      setDepartmentsList(Array.isArray(deptsRes) ? deptsRes : []);
    } catch (err) {
      console.error('Failed to load initial data:', err);
      setFeedback({ type: 'error', text: 'Unable to load department teachers. Please refresh the page.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  // Dynamically derive ONLY the semesters configured in College Basket for the selected batch
  const availableSemestersForBatch = useMemo(() => {
    if (!selectedBatch || allCollegeBaskets.length === 0) return [];

    const semSet = new Set();
    allCollegeBaskets.forEach(b => {
      const bBatch = b.admission_batch || b.academic_year_name;
      if (bBatch === selectedBatch && b.semester_number) {
        semSet.add(Number(b.semester_number));
      }
    });

    return Array.from(semSet).sort((a, b) => a - b);
  }, [selectedBatch, allCollegeBaskets]);

  // Auto-select the first valid semester whenever the batch or available semesters change
  useEffect(() => {
    if (availableSemestersForBatch.length > 0) {
      if (!selectedSemester || !availableSemestersForBatch.includes(Number(selectedSemester))) {
        setSelectedSemester(availableSemestersForBatch[0]);
      }
    } else {
      setSelectedSemester('');
    }
  }, [availableSemestersForBatch, selectedSemester]);

  // Combined pool of all reachable faculty
  const combinedFacultyPool = useMemo(() => {
    return [...facultyList, ...crossFacultyList];
  }, [facultyList, crossFacultyList]);

  // 2. Fetch Active Cohort Basket Courses
  const fetchActiveCohortCourses = useCallback(async () => {
    if (!selectedBatch || !selectedSemester) {
      setActiveBasket(null);
      setActiveCourses([]);
      setFacultyAssignments({});
      return;
    }

    try {
      setLoading(true);
      setActiveCourses([]);
      setFacultyAssignments({});

      const res = await hodService.getBasketByContext({
        semester: selectedSemester,
        admission_batch: selectedBatch,
        scheme: selectedScheme
      });

      if (res && res.id && (res.subjects || res.items)?.length > 0) {
        setActiveBasket(res);
        const rawItems = res.subjects || res.items || [];
        
        const activeItems = rawItems
          .filter(it => Boolean(it.is_active))
          .map(it => ({
            basket_item_id: it.basket_item_id || it.id,
            subject_id: it.subject_id || it.id,
            code: it.code || it.subject_code,
            name: it.name || it.subject_name,
            paper_type: String(it.paper_type || it.subject_type || 'CORE').toUpperCase(),
            credits: parseInt(it.credits, 10) || 4,
            hours_per_week: it.hours_per_week || it.credits || 4,
            is_allocated: Boolean(it.is_allocated),
            assigned_teacher_id: it.assigned_teacher_id || null,
            assigned_teacher_name: it.assigned_teacher_name || null,
            approval_status: it.approval_status || (it.assigned_teacher_id ? 'APPROVED' : null),
            is_cross_department: Boolean(it.is_cross_department),
            teacher_department: it.teacher_department || null
          }));

        setActiveCourses(activeItems);

        const currentAllocations = {};
        activeItems.forEach(item => {
          if (item.assigned_teacher_id) {
            currentAllocations[item.basket_item_id] = item.assigned_teacher_id;
          }
        });
        setFacultyAssignments(currentAllocations);
      } else {
        setActiveBasket(null);
        setActiveCourses([]);
      }
    } catch (err) {
      console.error('Failed to fetch cohort package:', err);
      setActiveBasket(null);
      setActiveCourses([]);
    } finally {
      setLoading(false);
    }
  }, [selectedSemester, selectedBatch, selectedScheme]);

  useEffect(() => {
    fetchActiveCohortCourses();
  }, [fetchActiveCohortCourses]);

  // Filter courses that this specific HOD is allowed to assign
  const assignableCourses = useMemo(() => {
    return activeCourses.filter(sub => isLanguageHod || !isLanguagePaper(sub));
  }, [activeCourses, isLanguageHod, isLanguagePaper]);

  const assignedCount = useMemo(() => {
    return assignableCourses.filter(s => facultyAssignments[s.basket_item_id]).length;
  }, [assignableCourses, facultyAssignments]);

  const isAllAssigned = assignableCourses.length > 0 && assignedCount === assignableCourses.length;

  const handleFacultySelect = (basketItemId, teacherId) => {
    setFacultyAssignments(prev => ({
      ...prev,
      [basketItemId]: teacherId
    }));
    setOpenDropdownId(null);
    setFacultySearchQuery('');
  };

  const handleSaveAllocations = async () => {
    if (!activeBasket?.academic_class_id) {
      setFeedback({ type: 'error', text: 'Class reference is missing. Please re-select the semester context.' });
      return;
    }

    if (!isAllAssigned) {
      alert(`Please assign faculty members to all ${assignableCourses.length} department courses. Currently assigned: ${assignedCount} of ${assignableCourses.length}.`);
      return;
    }

    // Filter strictly to courses the user has permission to save
    const eligibleAllocations = assignableCourses
      .filter(s => Boolean(facultyAssignments[s.basket_item_id]))
      .map(s => ({
        course_basket_item_id: s.basket_item_id,
        teacher_id: facultyAssignments[s.basket_item_id]
      }));

    const payload = {
      academic_class_id: activeBasket.academic_class_id,
      semester_number: selectedSemester,
      overwrite: true,
      allocations: eligibleAllocations
    };

    try {
      setSaving(true);
      setFeedback(null);

      const saveRes = await hodService.saveBulkAllocations(payload);

      const hasPendingCrossDept = saveRes?.saved_pairs?.some(p => p.is_cross_department && p.approval_status === 'PENDING');

      setFeedback({
        type: 'success',
        text: hasPendingCrossDept
          ? `Faculty allocations saved. Cross-department requests have been marked as PENDING and routed to external department HODs for approval.`
          : `Faculty allocations successfully saved for Semester ${selectedSemester} (${selectedBatch}).`
      });

      // Dispatch event to update layout pending approval counter
      window.dispatchEvent(new CustomEvent('pending-approvals-changed'));

      await fetchActiveCohortCourses();
    } catch (err) {
      console.error('Failed to save allocations:', err);
      const errorDetail = err.response?.data?.detail || err.response?.data?.subject || 'Failed to save faculty allocations. Please verify departmental permissions.';
      setFeedback({ type: 'error', text: errorDetail });
    } finally {
      setSaving(false);
      setTimeout(() => setFeedback(null), 6000);
    }
  };

  const fetchAllAllocations = async () => {
    try {
      setLoading(true);
      const data = await hodService.getAllAllocations();
      setAllAllocationsList(data || []);
      setViewMode('ALL_ALLOCATIONS');
    } catch {
      setFeedback({ type: 'error', text: 'Could not load department allocation history.' });
    } finally {
      setLoading(false);
    }
  };

  const uniqueBatches = useMemo(() => {
    const list = savedStructure.admission_batches?.length > 0 
      ? savedStructure.admission_batches 
      : [];
    return Array.from(new Set(list));
  }, [savedStructure.admission_batches]);

  const uniqueSchemes = useMemo(() => {
    const list = savedStructure.curriculum_schemes?.length > 0 
      ? savedStructure.curriculum_schemes 
      : [];
    return Array.from(new Set(list));
  }, [savedStructure.curriculum_schemes]);

  const availableAllocationSemesters = useMemo(() => {
    const sems = new Set(allAllocationsList.map(a => Number(a.semester_number)).filter(Boolean));
    return Array.from(sems).sort((a, b) => a - b);
  }, [allAllocationsList]);

  return (
    <div className="w-full max-w-[1450px] mx-auto space-y-6 pb-20 animate-fadeIn font-sans text-slate-800">
      
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/hod/course-basket')}
            className="p-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-slate-600 hover:text-slate-900 transition shadow-2xs cursor-pointer"
            title="Back to Course Basket"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <p className="text-[11px] font-bold text-teal-700 uppercase tracking-wider mb-0.5">
              Curriculum Planning · Tier 3
            </p>
            <h2 className="text-2xl font-black text-slate-900 tracking-tight">
              Faculty Allocation (Active Cohort Package)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Assign teachers to the active courses designated in Course Basket for {departmentInfo.name}.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {viewMode === 'WORKSPACE' ? (
            <button
              type="button"
              onClick={fetchAllAllocations}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5 text-teal-700" /> View All Department Allocations
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setViewMode('WORKSPACE')}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
            >
              &larr; Back to Allocation Workspace
            </button>
          )}

          <div className="flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <span>Academic Year: 2026–27</span>
          </div>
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

      {/* Cohort Context Bar */}
      <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-sm font-bold text-slate-900 uppercase">Selected Cohort Context</h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Subject package configured in Course Basket for this cohort.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/hod/course-basket')}
              className="px-3.5 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold transition cursor-pointer"
            >
              Modify Active Package in Course Basket &rarr;
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-50 items-center">
          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Department</label>
            <div className="flex items-center gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800">
              <Building className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate">{departmentInfo.name} ({departmentInfo.code})</span>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Student Batch</label>
            <div className="flex items-center gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800">
              <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                value={selectedBatch}
                onChange={(e) => setSelectedBatch(e.target.value)}
                className="bg-transparent w-full outline-none cursor-pointer font-bold"
              >
                {uniqueBatches.length > 0 ? (
                  uniqueBatches.map(b => (
                    <option key={`batch-opt-${b}`} value={b}>{b}</option>
                  ))
                ) : (
                  <option value="">No Batches Configured</option>
                )}
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Configured Semester</label>
            <div className="flex items-center gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800">
              <BookOpen className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                value={selectedSemester}
                onChange={(e) => setSelectedSemester(e.target.value ? parseInt(e.target.value, 10) : '')}
                className="bg-transparent w-full outline-none cursor-pointer font-bold"
              >
                {availableSemestersForBatch.length > 0 ? (
                  availableSemestersForBatch.map(s => (
                    <option key={`sem-opt-${s}`} value={s}>Semester {s}</option>
                  ))
                ) : (
                  <option value="">No Baskets in this Batch</option>
                )}
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Regulation / Scheme</label>
            <div className="flex items-center justify-between p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800">
              <select
                value={selectedScheme}
                onChange={(e) => setSelectedScheme(e.target.value)}
                className="bg-transparent w-full outline-none cursor-pointer font-bold"
              >
                {uniqueSchemes.map(sch => (
                  <option key={`scheme-opt-${sch}`} value={sch}>{sch}</option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Informative Guidance Banner for Language Allocation */}
        {!isLanguageHod && selectedSemester && Number(selectedSemester) <= 3 && (
          <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-2xl flex items-start gap-2.5 text-xs text-amber-900">
            <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold">Central Language Allocation Notice: </span>
              General English and Second Language (Malayalam, Hindi, Arabic) faculty are designated exclusively by the Department of Languages HOD. Your department allocation focuses on Core, Minors, and MDC papers.
            </div>
          </div>
        )}
      </div>

      {/* Main Workspace View */}
      {viewMode === 'WORKSPACE' && (
        <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-lg font-black text-slate-900">
                Active Course Package {selectedSemester ? `(Semester ${selectedSemester})` : ''}
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Designate teacher assignments for department courses.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <span className={`px-3.5 py-1.5 rounded-full text-xs font-bold border flex items-center gap-1.5 ${
                isAllAssigned 
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200' 
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}>
                <span className={`w-2 h-2 rounded-full ${isAllAssigned ? 'bg-emerald-600' : 'bg-amber-500'}`}></span>
                {assignedCount} of {assignableCourses.length} Department Teachers Assigned {isAllAssigned ? '✓' : ''}
              </span>

              <button
                type="button"
                onClick={handleSaveAllocations}
                disabled={saving || !isAllAssigned}
                className="flex items-center gap-2 px-5 py-2.5 bg-[#107b70] hover:bg-[#0d685f] disabled:bg-slate-200 disabled:text-slate-400 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer disabled:cursor-not-allowed"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                <span>Save Faculty Allocation</span>
              </button>
            </div>
          </div>

          {loading ? (
            <div className="py-20 text-center text-slate-400 flex flex-col items-center gap-2">
              <Loader2 className="w-6 h-6 animate-spin text-teal-700" />
              <span className="text-xs font-semibold">Loading active course package...</span>
            </div>
          ) : !selectedSemester ? (
            <div className="py-16 text-center text-slate-400 space-y-3 border border-dashed border-slate-200 rounded-3xl">
              <Layers className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="text-sm font-bold text-slate-700">No Configured Semesters in {selectedBatch}</p>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                No semester baskets have been created for batch {selectedBatch} yet. Configure subjects in College Basket first.
              </p>
              <button
                type="button"
                onClick={() => navigate('/hod/college-basket')}
                className="px-5 py-2.5 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer inline-flex items-center gap-2"
              >
                Go to College Basket &rarr;
              </button>
            </div>
          ) : activeCourses.length === 0 ? (
            <div className="py-16 text-center text-slate-400 space-y-3 border border-dashed border-slate-200 rounded-3xl">
              <Layers className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="text-sm font-bold text-slate-700">No Active Course Package Found</p>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                No active course package has been locked and saved for Semester {selectedSemester} ({selectedBatch}) yet.
              </p>
              <button
                type="button"
                onClick={() => navigate('/hod/course-basket')}
                className="px-5 py-2.5 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer inline-flex items-center gap-2"
              >
                Go to Course Basket to Configure Subjects &rarr;
              </button>
            </div>
          ) : (
            <div className="overflow-visible w-full">
              <table className="w-full text-left text-xs min-w-[800px]">
                <thead>
                  <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100 pb-3">
                    <th className="py-3 px-3 w-12">#</th>
                    <th className="py-3 px-4">COURSE DETAILS</th>
                    <th className="py-3 px-3">CODE</th>
                    <th className="py-3 px-3">CATEGORY</th>
                    <th className="py-3 px-3">CREDITS</th>
                    <th className="py-3 px-4 w-88">ASSIGNED FACULTY</th>
                    <th className="py-3 px-3 text-right">STATUS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeCourses.map((sub, idx) => {
                    const assignedTeacherId = facultyAssignments[sub.basket_item_id];
                    const assignedTeacher = combinedFacultyPool.find(f => f.id === assignedTeacherId);
                    const isDropdownOpen = openDropdownId === sub.basket_item_id;

                    const isLanguage = isLanguagePaper(sub);
                    const isLocked = isLanguage && !isLanguageHod;

                    const isCrossDept = Boolean(
                      assignedTeacher?.is_cross_department || 
                      (assignedTeacher?.department && assignedTeacher.department !== departmentInfo?.name)
                    );
                    const isTeacherChanged = String(assignedTeacherId || '') !== String(sub.assigned_teacher_id || '');

                    return (
                      <tr key={`alloc-row-${sub.basket_item_id}`} className={`hover:bg-slate-50/60 transition ${isLocked ? 'bg-slate-50/40' : ''}`}>
                        <td className="py-4 px-3 font-bold text-slate-400">{idx + 1}</td>
                        <td className="py-4 px-4">
                          <p className="font-bold text-slate-900 text-xs">{sub.name}</p>
                          <p className="text-[10px] text-slate-400 font-medium mt-0.5">Semester {selectedSemester} · {departmentInfo.code}</p>
                        </td>
                        <td className="py-4 px-3 font-mono font-bold text-slate-600">{sub.code}</td>
                        <td className="py-4 px-3">
                          <span className={`px-2.5 py-0.5 rounded-md text-[10px] font-bold border ${getBadgeStyle(sub.paper_type)}`}>
                            {sub.paper_type}
                          </span>
                        </td>
                        <td className="py-4 px-3 font-bold text-slate-800">{sub.credits}</td>
                        
                        {/* Faculty Search & Selection Dropdown OR Locked Badge */}
                        <td className="py-4 px-4 relative">
                          {isLocked ? (
                            <div className="flex items-center justify-between p-2.5 pl-3 rounded-2xl border border-amber-200 bg-amber-50/60 text-xs select-none">
                              <div className="flex items-center gap-2.5 min-w-0 pr-2">
                                <div className="w-6 h-6 rounded-full bg-amber-100 text-amber-800 font-bold text-[10px] flex items-center justify-center shrink-0">
                                  <Lock className="w-3.5 h-3.5 text-amber-700" />
                                </div>
                                <div className="min-w-0">
                                  {assignedTeacher ? (
                                    <>
                                      <p className="font-bold text-slate-800 truncate text-xs">{assignedTeacher.name}</p>
                                      <p className="text-[10px] text-amber-800 font-medium">Assigned by Language HOD</p>
                                    </>
                                  ) : (
                                    <>
                                      <p className="font-bold text-amber-900 text-xs">Centrally Allocated</p>
                                      <p className="text-[10px] text-amber-700">Awaiting Language HOD</p>
                                    </>
                                  )}
                                </div>
                              </div>
                              <span className="shrink-0 px-2 py-0.5 rounded-md text-[9px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                                Language Dept
                              </span>
                            </div>
                          ) : (
                            <>
                              <div
                                onClick={() => {
                                  setOpenDropdownId(isDropdownOpen ? null : sub.basket_item_id);
                                  setFacultySearchQuery('');
                                }}
                                className={`flex items-center justify-between p-2.5 pl-3 rounded-2xl border text-xs cursor-pointer transition select-none ${
                                  assignedTeacher 
                                    ? 'border-[#5ec0b5] bg-white text-slate-800 shadow-2xs' 
                                    : 'border-slate-200 bg-white text-slate-400 hover:border-slate-300'
                                }`}
                              >
                                <div className="flex items-center gap-2.5 min-w-0 pr-2">
                                  {assignedTeacher ? (
                                    <>
                                      <div className={`w-6 h-6 rounded-full font-bold text-[10px] flex items-center justify-center shrink-0 ${
                                        isCrossDept ? 'bg-purple-100 text-purple-900' : 'bg-[#9de0d8] text-teal-900'
                                      }`}>
                                        {assignedTeacher.initials}
                                      </div>
                                      <span className="font-bold text-slate-800 truncate text-xs">
                                        {assignedTeacher.name}
                                      </span>
                                      {isCrossDept && (
                                        <span className="shrink-0 px-1.5 py-0.5 rounded text-[8.5px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                                          External ({assignedTeacher.department_code || assignedTeacher.department?.replace(/^Department of\s+/i, '')})
                                        </span>
                                      )}
                                      {isCrossDept && isTeacherChanged && (
                                        <span className="shrink-0 px-1.5 py-0.5 rounded text-[8.5px] font-bold bg-amber-50 text-amber-800 border border-amber-200 animate-pulse">
                                          Approval Required
                                        </span>
                                      )}
                                      {!isTeacherChanged && sub.is_allocated && (sub.approval_status === 'PENDING' || (isCrossDept && sub.approval_status !== 'APPROVED')) && (
                                        <span className="shrink-0 px-1.5 py-0.5 rounded text-[8.5px] font-bold bg-amber-50 text-amber-800 border border-amber-200 animate-pulse">
                                          Pending Approval
                                        </span>
                                      )}
                                    </>
                                  ) : (
                                    <span className="text-slate-400 text-xs font-normal">Select faculty member...</span>
                                  )}
                                </div>
                                <ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform ${assignedTeacher ? 'text-teal-700' : 'text-slate-400'} ${isDropdownOpen ? 'rotate-180' : ''}`} />
                              </div>

                              {isDropdownOpen && (
                                <div 
                                  ref={dropdownRef}
                                  className="absolute left-4 top-full mt-1.5 w-92 bg-white border border-slate-100 rounded-2xl shadow-xl z-50 p-2 space-y-1.5 animate-scaleIn"
                                >
                                  {/* Scope Switcher */}
                                  <div className="flex border-b border-slate-100 text-[11px] font-bold p-0.5 bg-slate-50 rounded-xl">
                                    <button
                                      type="button"
                                      onClick={() => setDropdownTab('OWN_DEPT')}
                                      className={`flex-1 py-1.5 px-2 rounded-lg text-center transition flex items-center justify-center gap-1.5 cursor-pointer ${
                                        dropdownTab === 'OWN_DEPT' 
                                          ? 'bg-white text-teal-800 shadow-2xs' 
                                          : 'text-slate-500 hover:text-slate-800'
                                      }`}
                                    >
                                      <Users className="w-3 h-3 text-teal-600" />
                                      <span>{departmentInfo?.code || 'My'} Faculty ({facultyList.length})</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setDropdownTab('CROSS_DEPT')}
                                      className={`flex-1 py-1.5 px-2 rounded-lg text-center transition flex items-center justify-center gap-1.5 cursor-pointer ${
                                        dropdownTab === 'CROSS_DEPT' 
                                          ? 'bg-white text-purple-800 shadow-2xs' 
                                          : 'text-slate-500 hover:text-slate-800'
                                      }`}
                                    >
                                      <Globe className="w-3 h-3 text-purple-600" />
                                      <span>Choose Other Dept</span>
                                    </button>
                                  </div>

                                  {dropdownTab === 'CROSS_DEPT' && (
                                    <div className="px-1 pt-0.5">
                                      <select
                                        value={selectedExternalDept}
                                        onChange={(e) => setSelectedExternalDept(e.target.value)}
                                        className="w-full bg-slate-50 border border-slate-200 rounded-xl text-[11px] p-1.5 font-medium text-slate-700 outline-none"
                                      >
                                        <option value="ALL">All External Departments ({crossFacultyList.length} faculty)</option>
                                        {departmentsList
                                          .filter(d => String(d.id) !== String(departmentInfo?.id))
                                          .map(d => (
                                            <option key={d.id} value={d.id}>{d.name} ({d.faculty_count} faculty)</option>
                                          ))}
                                      </select>
                                    </div>
                                  )}

                                  <div className="p-1.5 border-b border-slate-100 flex items-center gap-1.5 text-xs text-slate-400">
                                    <Search className="w-3.5 h-3.5 text-slate-400" />
                                    <input
                                      type="text"
                                      placeholder={dropdownTab === 'OWN_DEPT' ? "Type faculty name..." : "Search external faculty name..."}
                                      value={facultySearchQuery}
                                      onChange={(e) => setFacultySearchQuery(e.target.value)}
                                      className="w-full bg-transparent outline-none text-xs text-slate-800 placeholder-slate-400"
                                      autoFocus
                                    />
                                  </div>

                                  <div className="max-h-56 overflow-y-auto space-y-0.5 pt-1">
                                    {(dropdownTab === 'OWN_DEPT' ? facultyList : crossFacultyList)
                                      .filter(f => {
                                        if (dropdownTab === 'CROSS_DEPT' && selectedExternalDept !== 'ALL') {
                                          if (String(f.department_id) !== String(selectedExternalDept)) return false;
                                        }
                                        if (!facultySearchQuery.trim()) return true;
                                        const q = facultySearchQuery.toLowerCase();
                                        return (
                                          f.name?.toLowerCase().includes(q) ||
                                          f.raw_name?.toLowerCase().includes(q) ||
                                          f.department?.toLowerCase().includes(q)
                                        );
                                      })
                                      .map((teacher) => (
                                        <div
                                          key={`fac-opt-${teacher.id}`}
                                          onClick={() => handleFacultySelect(sub.basket_item_id, teacher.id)}
                                          className="flex items-center gap-2.5 p-2 rounded-xl hover:bg-slate-50 cursor-pointer transition"
                                        >
                                          <div className={`w-6 h-6 rounded-full font-bold text-[10px] flex items-center justify-center shrink-0 ${
                                            dropdownTab === 'CROSS_DEPT' 
                                              ? 'bg-purple-100 text-purple-900' 
                                              : 'bg-[#9de0d8] text-teal-900'
                                          }`}>
                                            {teacher.initials}
                                          </div>
                                          <div className="min-w-0">
                                            <p className="font-bold text-slate-800 text-xs truncate flex items-center gap-1.5">
                                              <span>{teacher.name}</span>
                                              {dropdownTab === 'CROSS_DEPT' && (
                                                <span className="px-1.5 py-0.2 rounded text-[8.5px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                                                  {teacher.department_code || teacher.department?.replace(/^Department of\s+/i, '')}
                                                </span>
                                              )}
                                            </p>
                                            <p className="text-[10px] text-slate-400 leading-tight">
                                              Handling {teacher.active_subjects_count || 0} subjects · {teacher.designation}
                                            </p>
                                          </div>
                                        </div>
                                      ))}
                                  </div>
                                </div>
                              )}
                            </>
                          )}
                        </td>

                        {/* Status Column */}
                        <td className="py-4 px-3 text-right">
                          {isLocked ? (
                            assignedTeacher ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-50 text-amber-800 rounded-full text-[10px] font-bold border border-amber-200">
                                <Lock className="w-3 h-3 text-amber-600" />
                                Central ({assignedTeacher.raw_name || assignedTeacher.name})
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 text-slate-600 rounded-full text-[10px] font-medium border border-slate-200">
                                <Lock className="w-3 h-3 text-slate-400" />
                                Language HOD
                              </span>
                            )
                          ) : assignedTeacher ? (
                            isCrossDept ? (
                              isTeacherChanged ? (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-amber-50 text-amber-900 rounded-full text-[10px] font-bold border border-amber-300 shadow-2xs">
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse"></span>
                                  Approval Required (Save to Request)
                                </span>
                              ) : sub.approval_status === 'APPROVED' ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-50 text-emerald-800 rounded-full text-[10px] font-bold border border-emerald-200">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                                  Approved ({assignedTeacher.department_code || assignedTeacher.department?.replace(/^Department of\s+/i, '')})
                                </span>
                              ) : sub.approval_status === 'REJECTED' ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-rose-50 text-rose-700 rounded-full text-[10px] font-bold border border-rose-200">
                                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500"></span>
                                  Declined
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-50 text-amber-800 rounded-full text-[10px] font-bold border border-amber-200">
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse"></span>
                                  Pending Approval ({assignedTeacher.department_code || assignedTeacher.department?.replace(/^Department of\s+/i, '')})
                                </span>
                              )
                            ) : isTeacherChanged ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-50 text-blue-700 rounded-full text-[10px] font-bold border border-blue-200">
                                <span className="w-1.5 h-1.5 rounded-full bg-blue-500"></span>
                                Assigned (Unsaved)
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-3 py-1 bg-emerald-50 text-emerald-800 rounded-full text-[11px] font-bold border border-emerald-200">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                                Assigned
                              </span>
                            )
                          ) : isTeacherChanged ? (
                            <span className="inline-block px-3 py-1 bg-amber-50 text-amber-700 rounded-full text-[11px] font-medium border border-amber-200">
                              Unassigned (Unsaved)
                            </span>
                          ) : (
                            <span className="inline-block px-3 py-1 bg-amber-50 text-amber-700 rounded-full text-[11px] font-medium border border-amber-200">
                              Unassigned
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-slate-100">
            <span className="text-xs text-slate-500 font-medium">
              {selectedSemester
                ? `${assignedCount} of ${assignableCourses.length} department faculty assigned for Semester ${selectedSemester}`
                : 'Select a configured semester to assign faculty'}
            </span>
            <button
              type="button"
              onClick={handleSaveAllocations}
              disabled={saving || !isAllAssigned}
              className="flex items-center gap-2 px-6 py-2.5 bg-[#107b70] hover:bg-[#0d685f] disabled:bg-slate-200 disabled:text-slate-400 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer disabled:cursor-not-allowed"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>Save Faculty Allocation</span>
            </button>
          </div>
        </div>
      )}

      {/* Summary of All Department Allocations */}
      {viewMode === 'ALL_ALLOCATIONS' && (
        <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-5 animate-fadeIn">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-lg font-black text-slate-900">All Assigned Subjects in {departmentInfo.name}</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Overview of faculty allocations across all semesters.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={allocationFilterSem}
                onChange={(e) => setAllocationFilterSem(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
              >
                <option value="ALL">All Semesters</option>
                {availableAllocationSemesters.map(s => (
                  <option key={`filter-sem-${s}`} value={s}>Semester {s}</option>
                ))}
              </select>
            </div>
          </div>

          {loading ? (
            <div className="py-16 text-center text-slate-400 flex flex-col items-center gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-teal-700" />
              <span className="text-xs">Loading allocations...</span>
            </div>
          ) : allAllocationsList.length === 0 ? (
            <div className="py-16 text-center text-slate-400 space-y-2">
              <Users className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-xs font-bold text-slate-700">No Allocations Recorded</p>
              <p className="text-xs text-slate-400">Save allocations in the workspace to view them here.</p>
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
                    <th className="py-2.5 px-3">ASSIGNED FACULTY</th>
                    <th className="py-2.5 px-3 text-right">STATUS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {allAllocationsList
                    .filter(a => allocationFilterSem === 'ALL' || String(a.semester_number) === String(allocationFilterSem))
                    .map((a, idx) => (
                      <tr key={`all-alloc-row-${a.id || idx}`} className="hover:bg-slate-50/60 transition">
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
                            <div className="flex flex-col">
                              <span className="font-bold text-teal-800 text-xs">{a.teacher_name}</span>
                              {a.is_cross_department && (
                                <span className="inline-block text-[9px] font-bold text-purple-700">
                                  External ({a.teacher_department})
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-3 text-right">
                          <div className="flex flex-col items-end gap-1">
                            {a.is_cross_department ? (
                              a.approval_status === 'APPROVED' ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-md text-[10px] font-bold">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                                  Approved ({a.teacher_department})
                                </span>
                              ) : a.approval_status === 'REJECTED' ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-rose-50 text-rose-700 border border-rose-200 rounded-md text-[10px] font-bold">
                                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500"></span>
                                  Declined by HOD
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-amber-50 text-amber-800 border border-amber-200 rounded-md text-[10px] font-bold">
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse"></span>
                                  Pending Approval ({a.teacher_department})
                                </span>
                              )
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-emerald-50 text-emerald-700 rounded-md text-[10px] font-bold">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                                Active
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">
              Total {allAllocationsList.length} subjects assigned in {departmentInfo.name}
            </span>
            <button
              type="button"
              onClick={() => setViewMode('WORKSPACE')}
              className="px-4 py-2 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition cursor-pointer"
            >
              &larr; Back to Allocation Workspace
            </button>
          </div>
        </div>
      )}

    </div>
  );
}