import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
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
  Lock,
  Check,
  CheckCircle2,
  AlertTriangle,
  X,
} from 'lucide-react';
import { hodService } from '../../api/hodService';

export default function HodSubjectAllocation() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const initialBatchParam = searchParams.get('batch') || '';
  const initialSemParam = searchParams.get('semester') ? Number(searchParams.get('semester')) : '';
  const initialSchemeParam = searchParams.get('scheme') || '';

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [toast, setToast] = useState(null);

  const showToast = useCallback((type, title, message) => {
    setToast({ type, title, message });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  const [departmentInfo, setDepartmentInfo] = useState({ name: '', code: '', id: null });
  const [adminGovernanceBatches, setAdminGovernanceBatches] = useState([]);
  const [allCollegeBaskets, setAllCollegeBaskets] = useState([]);
  const [savedStructure, setSavedStructure] = useState({
    admission_batches: [],
    years_of_study: [],
    semesters: [],
    curriculum_schemes: [],
    active_academic_year: '',
  });

  // Cohort Selectors (initialized from URL params when navigating from Department Basket)
  const [selectedBatch, setSelectedBatch] = useState(initialBatchParam);
  const [selectedSemester, setSelectedSemester] = useState(initialSemParam);
  const [selectedScheme, setSelectedScheme] = useState(initialSchemeParam);

  // Loaded Active Cohort Basket Items & Snapshot
  const [activeBasket, setActiveBasket] = useState(null);
  const [activeCourses, setActiveCourses] = useState([]);
  const [facultyAssignments, setFacultyAssignments] = useState({});
  const [savedSnapshot, setSavedSnapshot] = useState({});

  // Faculty Directory & Dropdown State
  const [facultyList, setFacultyList] = useState([]);
  const [crossFacultyList, setCrossFacultyList] = useState([]);
  const [departmentsList, setDepartmentsList] = useState([]);
  const [dropdownTab, setDropdownTab] = useState('OWN_DEPT');
  const [selectedExternalDept, setSelectedExternalDept] = useState('ALL');
  const [openDropdownId, setOpenDropdownId] = useState(null);
  const [facultySearchQuery, setFacultySearchQuery] = useState('');
  const dropdownRef = useRef(null);

  // View Toggle & Confirmation Modal
  const [viewMode, setViewMode] = useState('WORKSPACE');
  const [successModalData, setSuccessModalData] = useState(null);
  const [allAllocationsList, setAllAllocationsList] = useState([]);
  const [allocationFilterSem, setAllocationFilterSem] = useState('ALL');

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

  const getAvatarTint = (index) => {
    const tints = [
      'bg-[#d8f3ef] text-[#0d685f]',
      'bg-[#e0e7ff] text-[#3730a3]',
      'bg-[#f3e8ff] text-[#6b21a8]',
      'bg-[#fef3c7] text-[#92400e]',
      'bg-[#fce7f3] text-[#9d174d]',
    ];
    return tints[index % tints.length];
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

  const isLanguageHod = useMemo(() => {
    const code = (departmentInfo?.code || '').toUpperCase().trim();
    const name = (departmentInfo?.name || '').toUpperCase().trim();
    return (
      code === 'LANG' ||
      code === 'LANGUAGE' ||
      code === 'ENG' ||
      name.includes('LANGUAGE') ||
      name.includes('ENGLISH')
    );
  }, [departmentInfo]);

  const isLanguagePaper = useCallback((sub) => {
    const pType = (sub.paper_type || '').toUpperCase().trim();
    const name = (sub.name || '').toUpperCase().trim();
    const code = (sub.code || '').toUpperCase().trim();

    return (
      pType === 'AEC' ||
      pType === 'LANGUAGE' ||
      ['ENGLISH', 'MALAYALAM', 'HINDI', 'ARABIC'].some(
        (lang) => name.includes(lang) || code.includes(lang)
      )
    );
  }, []);

  // 1. Load Academic Structure, Admin Governance, Configured Baskets & Faculty Directory
  const loadInitialData = useCallback(async () => {
    try {
      setLoading(true);
      const [structureRes, govBatches, basketsList, teachersRes, crossTeachersRes, deptsRes] =
        await Promise.all([
          hodService.getSavedStructure().catch(() => null),
          hodService.getHodEnabledGovernance().catch(() => []),
          hodService.getCourseBaskets({ is_active: true }).catch(() => []),
          hodService.getFacultyProfiles(),
          hodService.getCrossDepartmentFaculty().catch(() => []),
          hodService.getDepartmentsList().catch(() => []),
        ]);

      const normalizedGov = Array.isArray(govBatches) ? govBatches : [];
      const normalizedBaskets = Array.isArray(basketsList) ? basketsList : [];

      setAdminGovernanceBatches(normalizedGov);
      setAllCollegeBaskets(normalizedBaskets);

      if (structureRes?.department) {
        setDepartmentInfo(structureRes.department);
      }

      const batchSet = new Set();
      normalizedGov.forEach((g) => {
        if (g?.name) batchSet.add(g.name);
      });
      (structureRes?.admission_batches || []).forEach((b) => {
        if (b) batchSet.add(b);
      });
      normalizedBaskets.forEach((b) => {
        const bName = b.admission_batch || b.academic_year_name;
        if (bName && bName !== 'College Level') batchSet.add(bName);
      });

      const batches = Array.from(batchSet);
      const schemes = structureRes?.curriculum_schemes?.length
        ? structureRes.curriculum_schemes
        : ['2024 scheme', '2025 scheme'];

      setSavedStructure({
        admission_batches: batches,
        years_of_study: structureRes?.years_of_study || [],
        semesters: structureRes?.semesters || [],
        curriculum_schemes: schemes,
        active_academic_year:
          structureRes?.active_academic_year ||
          structureRes?.academic_year ||
          (batches.length > 0 ? batches[0] : ''),
      });

      if (batches.length > 0) {
        setSelectedBatch((prev) => (prev && batches.includes(prev) ? prev : batches[0]));
      }
      if (schemes.length > 0) {
        setSelectedScheme((prev) => (prev && schemes.includes(prev) ? prev : schemes[0]));
      }

      const rawTeachers = Array.isArray(teachersRes) ? teachersRes : teachersRes?.results || [];
      const currentDeptName = structureRes?.department?.name || '';

      const formattedTeachers = rawTeachers.map((t) => {
        const userObj = typeof t.user === 'object' && t.user !== null ? t.user : {};
        const isHOD = Boolean(
          (userObj.role && userObj.role.toUpperCase() === 'HOD') ||
            (t.role && t.role.toUpperCase() === 'HOD') ||
            (t.designation && t.designation.toUpperCase() === 'HOD') ||
            t.employee_id?.toUpperCase().includes('HOD')
        );
        const fullName =
          t.full_name ||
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
          designation: isHOD ? 'HOD' : t.designation || t.specialization || 'Assistant Professor',
          department: t.department?.name || t.department_name || currentDeptName,
          is_hod: isHOD,
          active_subjects_count: t.active_subjects_count || 0,
          is_cross_department: false,
        };
      });

      formattedTeachers.sort((a, b) => {
        if (a.is_hod && !b.is_hod) return -1;
        if (!a.is_hod && b.is_hod) return 1;
        return a.raw_name.localeCompare(b.raw_name);
      });

      setFacultyList(formattedTeachers);

      const rawCrossTeachers = Array.isArray(crossTeachersRes)
        ? crossTeachersRes
        : crossTeachersRes?.results || [];
      const formattedCrossTeachers = rawCrossTeachers.map((t) => {
        const rawName = t.raw_name || t.name || 'Faculty Member';
        return {
          id: t.id,
          name: t.name || rawName,
          raw_name: rawName,
          initials: getInitials(rawName),
          designation: t.designation || 'Faculty Member',
          department: t.department_name || t.department?.name || '',
          department_id: t.department_id,
          department_code: t.department_code,
          is_hod: Boolean(t.is_hod),
          is_cross_department: true,
          active_subjects_count: t.active_subjects_count || 0,
        };
      });
      setCrossFacultyList(formattedCrossTeachers);
      setDepartmentsList(Array.isArray(deptsRes) ? deptsRes : []);
    } catch (err) {
      console.error('Failed to load initial data:', err);
      showToast('error', 'Load Error', 'Unable to load department faculty directory.');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  // Combine Admin Governance semesters + active CourseBaskets semesters
  const availableSemestersForBatch = useMemo(() => {
    if (!selectedBatch) return [];

    const semSet = new Set();
    const govEntry = adminGovernanceBatches.find((g) => g.name === selectedBatch);
    if (govEntry && Array.isArray(govEntry.enabled_semesters)) {
      govEntry.enabled_semesters.forEach((s) => semSet.add(Number(s)));
    }

    allCollegeBaskets.forEach((b) => {
      const bBatch = b.admission_batch || b.academic_year_name;
      if (bBatch === selectedBatch && b.semester_number) {
        semSet.add(Number(b.semester_number));
      }
    });

    return Array.from(semSet).sort((a, b) => a - b);
  }, [selectedBatch, adminGovernanceBatches, allCollegeBaskets]);

  useEffect(() => {
    if (availableSemestersForBatch.length > 0) {
      if (!selectedSemester || !availableSemestersForBatch.includes(Number(selectedSemester))) {
        setSelectedSemester(availableSemestersForBatch[0]);
      }
    } else {
      setSelectedSemester('');
    }
  }, [availableSemestersForBatch, selectedSemester]);

  const combinedFacultyPool = useMemo(() => {
    return [...facultyList, ...crossFacultyList];
  }, [facultyList, crossFacultyList]);

  // 2. Fetch Active Department Basket Courses (ONLY the subjects HOD selected & saved in Department Basket!)
  const fetchActiveCohortCourses = useCallback(async () => {
    if (!selectedBatch || !selectedSemester) {
      setActiveBasket(null);
      setActiveCourses([]);
      setFacultyAssignments({});
      setSavedSnapshot({});
      return;
    }

    try {
      setLoading(true);
      setActiveCourses([]);
      setFacultyAssignments({});
      setSavedSnapshot({});

      const res = await hodService.getBasketByContext({
        semester: selectedSemester,
        admission_batch: selectedBatch,
        scheme: selectedScheme,
      });

      const rawItems = Array.isArray(res?.allocated_subjects)
        ? res.allocated_subjects
        : (res?.subjects || res?.items || []).filter((it) => Boolean(it.is_active));

      if (res && res.id && rawItems.length > 0) {
        setActiveBasket(res);

        const activeItems = rawItems.map((it) => ({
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
          teacher_department: it.teacher_department || null,
        }));

        setActiveCourses(activeItems);

        const currentAllocations = {};
        activeItems.forEach((item) => {
          if (item.assigned_teacher_id) {
            currentAllocations[item.basket_item_id] = item.assigned_teacher_id;
          }
        });
        setFacultyAssignments(currentAllocations);
        setSavedSnapshot(currentAllocations);
      } else {
        setActiveBasket(res?.id ? res : null);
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

  const assignableCourses = useMemo(() => {
    return activeCourses.filter((sub) => isLanguageHod || !isLanguagePaper(sub));
  }, [activeCourses, isLanguageHod, isLanguagePaper]);

  const assignedCount = useMemo(() => {
    return assignableCourses.filter((s) => facultyAssignments[s.basket_item_id]).length;
  }, [assignableCourses, facultyAssignments]);

  const isAllAssigned = assignableCourses.length > 0 && assignedCount === assignableCourses.length;

  const hasUnsavedChanges = useMemo(() => {
    if (assignableCourses.length === 0) return false;
    return assignableCourses.some((course) => {
      const currentVal = String(facultyAssignments[course.basket_item_id] || '');
      const savedVal = String(savedSnapshot[course.basket_item_id] || '');
      return currentVal !== savedVal;
    });
  }, [assignableCourses, facultyAssignments, savedSnapshot]);

  const handleFacultySelect = (basketItemId, teacherId) => {
    setFacultyAssignments((prev) => ({
      ...prev,
      [basketItemId]: teacherId,
    }));
    setOpenDropdownId(null);
    setFacultySearchQuery('');
  };

  const handleSaveAllocations = async () => {
    if (!activeBasket?.academic_class_id) {
      showToast('error', 'Missing Class Context', 'Please re-select the semester context.');
      return;
    }

    if (!isAllAssigned) {
      showToast(
        'warning',
        'Incomplete Allocation',
        `Assign faculty to all ${assignableCourses.length} courses (${assignedCount}/${assignableCourses.length} completed).`
      );
      return;
    }

    if (!hasUnsavedChanges) {
      showToast(
        'warning',
        'Allocation Already Exists',
        `These exact faculty assignments are already saved for Semester ${selectedSemester} (${selectedBatch}). Change at least one teacher to update.`
      );
      return;
    }

    const eligibleAllocations = assignableCourses
      .filter((s) => Boolean(facultyAssignments[s.basket_item_id]))
      .map((s) => ({
        course_basket_item_id: s.basket_item_id,
        teacher_id: facultyAssignments[s.basket_item_id],
      }));

    const payload = {
      academic_class_id: activeBasket.academic_class_id,
      semester_number: selectedSemester,
      overwrite: true,
      allocations: eligibleAllocations,
    };

    try {
      setSaving(true);

      const saveRes = await hodService.saveBulkAllocations(payload);

      const resolvedPairs =
        Array.isArray(saveRes?.saved_pairs) && saveRes.saved_pairs.length > 0
          ? saveRes.saved_pairs.map((p) => {
              const teacherObj = combinedFacultyPool.find(
                (f) => String(f.id) === String(p.teacher_id)
              );
              const tName = p.teacher_name || teacherObj?.raw_name || teacherObj?.name || '';
              return {
                subject_name: p.subject_name,
                subject_code: p.subject_code,
                teacher_name: tName,
                initials: getInitials(tName),
                is_cross_department: Boolean(p.is_cross_department),
                approval_status: p.approval_status || 'APPROVED',
              };
            })
          : assignableCourses.map((c) => {
              const tId = facultyAssignments[c.basket_item_id];
              const teacherObj = combinedFacultyPool.find((f) => String(f.id) === String(tId));
              const tName =
                teacherObj?.raw_name || teacherObj?.name || c.assigned_teacher_name || '';
              const isCross = Boolean(
                teacherObj?.is_cross_department ||
                  (teacherObj?.department &&
                    departmentInfo?.name &&
                    teacherObj.department !== departmentInfo.name)
              );
              return {
                subject_name: c.name,
                subject_code: c.code,
                teacher_name: tName,
                initials: getInitials(tName),
                is_cross_department: isCross,
                approval_status: isCross ? 'PENDING' : 'APPROVED',
              };
            });

      const hasPendingCrossDept = resolvedPairs.some(
        (p) => p.is_cross_department && p.approval_status === 'PENDING'
      );

      setSavedSnapshot({ ...facultyAssignments });

      showToast(
        'success',
        'Saved Successfully',
        hasPendingCrossDept
          ? `Allocations saved for Semester ${selectedSemester}. Cross-department requests routed for HOD approval.`
          : `Faculty allocations saved for ${departmentInfo.code || departmentInfo.name} · Semester ${selectedSemester}.`
      );

      setSuccessModalData({
        department_code: departmentInfo.code || departmentInfo.name,
        semester_number: selectedSemester,
        academic_year:
          saveRes?.academic_year ||
          activeBasket?.academic_year_name ||
          selectedBatch ||
          savedStructure.active_academic_year,
        pairs: resolvedPairs,
        has_pending_cross_dept: hasPendingCrossDept,
      });

      window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
      await fetchActiveCohortCourses();
    } catch (err) {
      console.error('Failed to save allocations:', err);
      const errorDetail =
        err.response?.data?.detail ||
        err.response?.data?.subject ||
        'Failed to save faculty allocations. Please verify departmental permissions.';
      showToast('error', 'Save Failed', errorDetail);
    } finally {
      setSaving(false);
    }
  };

  const fetchAllAllocations = async () => {
    try {
      setSuccessModalData(null);
      setLoading(true);
      const data = await hodService.getAllAllocations();
      setAllAllocationsList(Array.isArray(data) ? data : []);
      setViewMode('ALL_ALLOCATIONS');
    } catch {
      showToast('error', 'Load Error', 'Could not load department allocation history.');
    } finally {
      setLoading(false);
    }
  };

  const handleBackToDepartmentBasket = () => {
    const params = new URLSearchParams();
    if (selectedBatch) params.set('batch', selectedBatch);
    if (selectedSemester) params.set('semester', String(selectedSemester));
    if (selectedScheme) params.set('scheme', selectedScheme);
    const qs = params.toString();
    navigate(qs ? `/hod/course-basket?${qs}` : '/hod/course-basket');
  };

  const uniqueBatches = useMemo(() => {
    const list = savedStructure.admission_batches?.length > 0 ? savedStructure.admission_batches : [];
    return Array.from(new Set(list));
  }, [savedStructure.admission_batches]);

  const uniqueSchemes = useMemo(() => {
    const list =
      savedStructure.curriculum_schemes?.length > 0 ? savedStructure.curriculum_schemes : [];
    return Array.from(new Set(list));
  }, [savedStructure.curriculum_schemes]);

  const availableAllocationSemesters = useMemo(() => {
    const sems = new Set(allAllocationsList.map((a) => Number(a.semester_number)).filter(Boolean));
    return Array.from(sems).sort((a, b) => a - b);
  }, [allAllocationsList]);

  const displayAcademicYear =
    activeBasket?.academic_year_name || selectedBatch || savedStructure.active_academic_year;

  return (
    <div className="w-full max-w-[1450px] mx-auto space-y-4 pb-8 animate-fadeIn font-sans text-slate-800 relative">
      {/* Floating Toast Alert */}
      {toast && (
        <div
          className={`fixed top-5 right-5 z-[60] max-w-sm w-full rounded-2xl shadow-2xl border p-4 flex items-start gap-3 animate-slideInRight backdrop-blur-md ${
            toast.type === 'success'
              ? 'bg-white/95 border-emerald-200 text-slate-900'
              : toast.type === 'warning'
              ? 'bg-amber-50/95 border-amber-300 text-amber-950'
              : 'bg-rose-50/95 border-rose-300 text-rose-950'
          }`}
        >
          <div
            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
              toast.type === 'success'
                ? 'bg-emerald-100 text-emerald-700'
                : toast.type === 'warning'
                ? 'bg-amber-200/70 text-amber-800'
                : 'bg-rose-200/70 text-rose-700'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : (
              <AlertTriangle className="w-4 h-4" />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-black tracking-tight">{toast.title}</p>
            <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">{toast.message}</p>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-slate-400 hover:text-slate-700 p-0.5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Confirmation Modal */}
      {successModalData && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-2xl rounded-3xl shadow-2xl border border-slate-200 p-5 sm:p-6 space-y-4 animate-scaleUp">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3.5">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-[#e8f6f4] border border-[#bde6df] flex items-center justify-center text-[#107b70] shrink-0">
                  <Check className="w-5 h-5 stroke-[2.5]" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-black text-slate-900 leading-tight">
                    Allocation Saved Successfully
                  </h3>
                  <p className="text-xs text-slate-500 font-medium mt-0.5">
                    {successModalData.department_code} &middot; Semester{' '}
                    {successModalData.semester_number}
                    {successModalData.academic_year
                      ? ` · Academic Year ${successModalData.academic_year}`
                      : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSuccessModalData(null)}
                className="w-8 h-8 rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-400 hover:text-slate-700 transition cursor-pointer"
                title="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {successModalData.has_pending_cross_dept && (
              <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-medium flex items-center gap-2">
                <Info className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>
                  Cross-department faculty assignments are marked Pending until approved by their respective HODs.
                </span>
              </div>
            )}

            <div className="rounded-2xl border border-slate-200/90 overflow-hidden bg-slate-50/40">
              <div className="px-4 py-2 bg-slate-100/80 border-b border-slate-200/80 flex items-center justify-between">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                  SAVED SUBJECT-FACULTY PAIRS
                </span>
                <span className="text-[10px] font-bold text-[#107b70]">
                  {successModalData.pairs.length} Assigned
                </span>
              </div>

              <div className="p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[45vh] overflow-y-auto">
                {successModalData.pairs.map((pair, idx) => {
                  const isPending =
                    pair.is_cross_department && pair.approval_status === 'PENDING';
                  return (
                    <div
                      key={`modal-pair-${pair.subject_code || idx}`}
                      className="bg-white px-3 py-2.5 rounded-xl border border-slate-200/80 flex items-center justify-between gap-2 shadow-2xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className={`w-7 h-7 rounded-full font-bold text-[10px] flex items-center justify-center shrink-0 ${getAvatarTint(
                            idx
                          )}`}
                        >
                          {pair.initials}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-800 truncate">
                            {pair.subject_name}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">{pair.teacher_name}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {isPending && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                            Pending
                          </span>
                        )}
                        <span
                          className={`w-2 h-2 rounded-full ${
                            isPending ? 'bg-amber-500' : 'bg-[#107b70]'
                          }`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setSuccessModalData(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
              >
                Continue Editing
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={fetchAllAllocations}
                  className="px-4 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer"
                >
                  View All Allocations
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/hod/dashboard')}
                  className="px-5 py-2 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
                >
                  Go to Dashboard
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleBackToDepartmentBasket}
            className="p-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-slate-600 hover:text-slate-900 transition shadow-2xs cursor-pointer shrink-0"
            title="Back to Department Basket"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-bold text-teal-700 uppercase tracking-wider">
                Faculty Management
              </span>
              {departmentInfo.name && (
                <span className="text-[10px] font-semibold text-slate-400">
                  &middot; {departmentInfo.name}
                </span>
              )}
            </div>
            <h2 className="text-xl font-black text-slate-900 tracking-tight leading-tight">
              Subject Allocation
            </h2>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {viewMode === 'WORKSPACE' ? (
            <button
              type="button"
              onClick={fetchAllAllocations}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5 text-teal-700" />
              <span>View All Allocations</span>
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

          {displayAcademicYear && (
            <div className="flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <span>{displayAcademicYear}</span>
            </div>
          )}
        </div>
      </div>

      {/* Cohort Context Bar */}
      <div className="bg-white rounded-2xl p-4 sm:px-5 sm:py-4 border border-slate-200/80 shadow-2xs space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-center">
          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              Department
            </label>
            <div className="flex items-center gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800">
              <Building className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate">
                {departmentInfo.name
                  ? `${departmentInfo.name}${departmentInfo.code ? ` (${departmentInfo.code})` : ''}`
                  : 'Loading...'}
              </span>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              Student Batch
            </label>
            <div className="flex items-center gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800">
              <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                value={selectedBatch}
                onChange={(e) => setSelectedBatch(e.target.value)}
                className="bg-transparent w-full outline-none cursor-pointer font-bold"
              >
                {uniqueBatches.length > 0 ? (
                  uniqueBatches.map((b) => (
                    <option key={`batch-opt-${b}`} value={b}>
                      {b}
                    </option>
                  ))
                ) : (
                  <option value="">No Batches Configured</option>
                )}
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              Configured Semester
            </label>
            <div className="flex items-center gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800">
              <BookOpen className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                value={selectedSemester}
                onChange={(e) =>
                  setSelectedSemester(e.target.value ? parseInt(e.target.value, 10) : '')
                }
                className="bg-transparent w-full outline-none cursor-pointer font-bold"
              >
                {availableSemestersForBatch.length > 0 ? (
                  availableSemestersForBatch.map((s) => (
                    <option key={`sem-opt-${s}`} value={s}>
                      Semester {s}
                    </option>
                  ))
                ) : (
                  <option value="">No Baskets in this Batch</option>
                )}
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              Regulation / Scheme
            </label>
            <div className="flex items-center justify-between px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800">
              <select
                value={selectedScheme}
                onChange={(e) => setSelectedScheme(e.target.value)}
                className="bg-transparent w-full outline-none cursor-pointer font-bold"
              >
                {uniqueSchemes.length > 0 ? (
                  uniqueSchemes.map((sch) => (
                    <option key={`scheme-opt-${sch}`} value={sch}>
                      {sch}
                    </option>
                  ))
                ) : (
                  <option value="">No Schemes Configured</option>
                )}
              </select>
            </div>
          </div>
        </div>

        {!isLanguageHod && selectedSemester && Number(selectedSemester) <= 3 && (
          <div className="px-3 py-2 bg-amber-50/70 border border-amber-200 rounded-xl flex items-center gap-2 text-[11px] text-amber-900">
            <Lock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            <span>
              <strong className="font-bold">Central Language Allocation:</strong> General English &amp; Second Language papers are assigned by the Department of Languages HOD.
            </span>
          </div>
        )}
      </div>

      {/* Main Workspace Table */}
      {viewMode === 'WORKSPACE' && (
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-2xs space-y-3.5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2.5">
              <h3 className="text-base font-black text-slate-900">
                Active Course Package {selectedSemester ? `(Semester ${selectedSemester})` : ''}
              </h3>
              <button
                type="button"
                onClick={handleBackToDepartmentBasket}
                className="text-[11px] font-bold text-teal-700 hover:underline cursor-pointer"
              >
                Edit Basket &rarr;
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className={`px-3 py-1 rounded-full text-[11px] font-bold border flex items-center gap-1.5 ${
                  isAllAssigned
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isAllAssigned ? 'bg-emerald-600' : 'bg-amber-500'
                  }`}
                />
                {assignedCount}/{assignableCourses.length} Assigned
              </span>

              <button
                type="button"
                onClick={handleSaveAllocations}
                disabled={saving || !isAllAssigned}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer ${
                  !isAllAssigned
                    ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                    : !hasUnsavedChanges
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-300 hover:bg-emerald-100'
                    : 'bg-[#107b70] hover:bg-[#0d685f] text-white'
                }`}
              >
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : !hasUnsavedChanges && isAllAssigned ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>
                  {!hasUnsavedChanges && isAllAssigned
                    ? 'Saved (No Changes)'
                    : 'Save Faculty Allocation'}
                </span>
              </button>
            </div>
          </div>

          {loading ? (
            <div className="py-12 text-center text-slate-400 flex flex-col items-center gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-teal-700" />
              <span className="text-xs font-semibold">Loading active course package...</span>
            </div>
          ) : !selectedSemester ? (
            <div className="py-10 text-center text-slate-400 space-y-2.5 border border-dashed border-slate-200 rounded-2xl px-4">
              <Layers className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-xs font-bold text-slate-700">
                No Configured Semesters in {selectedBatch || 'Selected Batch'}
              </p>
              <button
                type="button"
                onClick={() => navigate('/hod/college-basket')}
                className="px-4 py-2 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5"
              >
                Go to College Basket &rarr;
              </button>
            </div>
          ) : activeCourses.length === 0 ? (
            <div className="py-10 text-center text-slate-400 space-y-2.5 border border-dashed border-slate-200 rounded-2xl px-4">
              <Layers className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-xs font-bold text-slate-700">
                No Active Department Basket Package Found for Semester {selectedSemester}
              </p>
              <p className="text-[11px] text-slate-500 max-w-md mx-auto">
                Select and save your offered subjects in Department Basket first, then assign faculty members here.
              </p>
              <button
                type="button"
                onClick={handleBackToDepartmentBasket}
                className="px-4 py-2 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5"
              >
                Go to Department Basket &rarr;
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto lg:overflow-visible w-full">
              <table className="w-full text-left text-xs min-w-[800px]">
                <thead>
                  <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100">
                    <th className="py-2 px-2.5 w-10">#</th>
                    <th className="py-2 px-3">COURSE DETAILS</th>
                    <th className="py-2 px-2.5">CODE</th>
                    <th className="py-2 px-2.5">CATEGORY</th>
                    <th className="py-2 px-2.5">CREDITS</th>
                    <th className="py-2 px-3 w-88">ASSIGNED FACULTY</th>
                    <th className="py-2 px-2.5 text-right">STATUS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeCourses.map((sub, idx) => {
                    const assignedTeacherId = facultyAssignments[sub.basket_item_id];
                    const assignedTeacher = combinedFacultyPool.find(
                      (f) => String(f.id) === String(assignedTeacherId)
                    );
                    const isDropdownOpen = openDropdownId === sub.basket_item_id;

                    const isLanguage = isLanguagePaper(sub);
                    const isLocked = isLanguage && !isLanguageHod;

                    const isCrossDept = Boolean(
                      assignedTeacher?.is_cross_department ||
                        (assignedTeacher?.department &&
                          departmentInfo?.name &&
                          assignedTeacher.department !== departmentInfo.name)
                    );
                    const isTeacherChanged =
                      String(assignedTeacherId || '') !== String(sub.assigned_teacher_id || '');

                    return (
                      <tr
                        key={`alloc-row-${sub.basket_item_id}`}
                        className={`hover:bg-slate-50/60 transition ${
                          isLocked ? 'bg-slate-50/40' : ''
                        }`}
                      >
                        <td className="py-2.5 px-2.5 font-bold text-slate-400">{idx + 1}</td>
                        <td className="py-2.5 px-3">
                          <p className="font-bold text-slate-900 text-xs">{sub.name}</p>
                        </td>
                        <td className="py-2.5 px-2.5 font-mono font-bold text-slate-600">
                          {sub.code}
                        </td>
                        <td className="py-2.5 px-2.5">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${getBadgeStyle(
                              sub.paper_type
                            )}`}
                          >
                            {sub.paper_type}
                          </span>
                        </td>
                        <td className="py-2.5 px-2.5 font-bold text-slate-800">{sub.credits}</td>

                        {/* Faculty Dropdown */}
                        <td className="py-2.5 px-3 relative">
                          {isLocked ? (
                            <div className="flex items-center justify-between px-3 py-1.5 rounded-xl border border-amber-200 bg-amber-50/60 text-xs select-none">
                              <div className="flex items-center gap-2 min-w-0 pr-2">
                                <Lock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                                <span className="font-bold text-slate-800 truncate text-xs">
                                  {assignedTeacher ? assignedTeacher.name : 'Centrally Allocated'}
                                </span>
                              </div>
                              <span className="shrink-0 px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-100 text-amber-800">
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
                                className={`flex items-center justify-between px-3 py-1.5 rounded-xl border text-xs cursor-pointer transition select-none ${
                                  assignedTeacher
                                    ? 'border-[#5ec0b5] bg-white text-slate-800 shadow-2xs'
                                    : 'border-slate-200 bg-white text-slate-400 hover:border-slate-300'
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0 pr-2">
                                  {assignedTeacher ? (
                                    <>
                                      <div
                                        className={`w-5 h-5 rounded-full font-bold text-[9px] flex items-center justify-center shrink-0 ${
                                          isCrossDept
                                            ? 'bg-purple-100 text-purple-900'
                                            : 'bg-[#9de0d8] text-teal-900'
                                        }`}
                                      >
                                        {assignedTeacher.initials}
                                      </div>
                                      <span className="font-bold text-slate-800 truncate text-xs">
                                        {assignedTeacher.name}
                                      </span>
                                      {isCrossDept && (
                                        <span className="shrink-0 px-1.5 py-0.2 rounded text-[8.5px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                                          {assignedTeacher.department_code ||
                                            assignedTeacher.department?.replace(
                                              /^Department of\s+/i,
                                              ''
                                            )}
                                        </span>
                                      )}
                                    </>
                                  ) : (
                                    <span className="text-slate-400 text-xs font-normal">
                                      Select faculty member...
                                    </span>
                                  )}
                                </div>
                                <ChevronDown
                                  className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                                    assignedTeacher ? 'text-teal-700' : 'text-slate-400'
                                  } ${isDropdownOpen ? 'rotate-180' : ''}`}
                                />
                              </div>

                              {isDropdownOpen && (
                                <div
                                  ref={dropdownRef}
                                  className="absolute left-3 top-full mt-1 w-80 sm:w-92 bg-white border border-slate-200 rounded-2xl shadow-xl z-50 p-2 space-y-1.5 animate-scaleIn"
                                >
                                  <div className="flex border-b border-slate-100 text-[11px] font-bold p-0.5 bg-slate-50 rounded-xl">
                                    <button
                                      type="button"
                                      onClick={() => setDropdownTab('OWN_DEPT')}
                                      className={`flex-1 py-1 px-2 rounded-lg text-center transition flex items-center justify-center gap-1.5 cursor-pointer ${
                                        dropdownTab === 'OWN_DEPT'
                                          ? 'bg-white text-teal-800 shadow-2xs'
                                          : 'text-slate-500 hover:text-slate-800'
                                      }`}
                                    >
                                      <Users className="w-3 h-3 text-teal-600" />
                                      <span>
                                        {departmentInfo?.code || 'My'} Faculty ({facultyList.length})
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setDropdownTab('CROSS_DEPT')}
                                      className={`flex-1 py-1 px-2 rounded-lg text-center transition flex items-center justify-center gap-1.5 cursor-pointer ${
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
                                        <option value="ALL">
                                          All External Departments ({crossFacultyList.length} faculty)
                                        </option>
                                        {departmentsList
                                          .filter(
                                            (d) => String(d.id) !== String(departmentInfo?.id)
                                          )
                                          .map((d) => (
                                            <option key={d.id} value={d.id}>
                                              {d.name} ({d.faculty_count} faculty)
                                            </option>
                                          ))}
                                      </select>
                                    </div>
                                  )}

                                  <div className="p-1.5 border-b border-slate-100 flex items-center gap-1.5 text-xs text-slate-400">
                                    <Search className="w-3.5 h-3.5 text-slate-400" />
                                    <input
                                      type="text"
                                      placeholder={
                                        dropdownTab === 'OWN_DEPT'
                                          ? 'Type faculty name...'
                                          : 'Search external faculty name...'
                                      }
                                      value={facultySearchQuery}
                                      onChange={(e) => setFacultySearchQuery(e.target.value)}
                                      className="w-full bg-transparent outline-none text-xs text-slate-800 placeholder-slate-400"
                                      autoFocus
                                    />
                                  </div>

                                  <div className="max-h-48 overflow-y-auto space-y-0.5 pt-1">
                                    {(dropdownTab === 'OWN_DEPT' ? facultyList : crossFacultyList)
                                      .filter((f) => {
                                        if (
                                          dropdownTab === 'CROSS_DEPT' &&
                                          selectedExternalDept !== 'ALL'
                                        ) {
                                          if (
                                            String(f.department_id) !==
                                            String(selectedExternalDept)
                                          )
                                            return false;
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
                                          onClick={() =>
                                            handleFacultySelect(sub.basket_item_id, teacher.id)
                                          }
                                          className="flex items-center gap-2.5 p-1.5 rounded-xl hover:bg-slate-50 cursor-pointer transition"
                                        >
                                          <div
                                            className={`w-6 h-6 rounded-full font-bold text-[10px] flex items-center justify-center shrink-0 ${
                                              dropdownTab === 'CROSS_DEPT'
                                                ? 'bg-purple-100 text-purple-900'
                                                : 'bg-[#9de0d8] text-teal-900'
                                            }`}
                                          >
                                            {teacher.initials}
                                          </div>
                                          <div className="min-w-0">
                                            <p className="font-bold text-slate-800 text-xs truncate">
                                              {teacher.name}
                                            </p>
                                            <p className="text-[10px] text-slate-400 leading-tight">
                                              {teacher.active_subjects_count || 0} subjects ·{' '}
                                              {teacher.designation}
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
                        <td className="py-2.5 px-2.5 text-right">
                          {isLocked ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-50 text-amber-800 rounded-full text-[10px] font-bold border border-amber-200">
                              <Lock className="w-2.5 h-2.5 text-amber-600" />
                              Language HOD
                            </span>
                          ) : assignedTeacher ? (
                            isCrossDept ? (
                              isTeacherChanged ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-50 text-amber-900 rounded-full text-[10px] font-bold border border-amber-300">
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                                  Save to Request
                                </span>
                              ) : sub.approval_status === 'APPROVED' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-emerald-50 text-emerald-800 rounded-full text-[10px] font-bold border border-emerald-200">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                  Approved
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-50 text-amber-800 rounded-full text-[10px] font-bold border border-amber-200">
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                                  Pending Approval
                                </span>
                              )
                            ) : isTeacherChanged ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-blue-50 text-blue-700 rounded-full text-[10px] font-bold border border-blue-200">
                                <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
                                Modified (Unsaved)
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-emerald-50 text-emerald-800 rounded-full text-[10px] font-bold border border-emerald-200">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                Saved
                              </span>
                            )
                          ) : (
                            <span className="inline-block px-2.5 py-0.5 bg-amber-50 text-amber-700 rounded-full text-[10px] font-medium border border-amber-200">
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
        </div>
      )}

      {/* Summary of All Allocations */}
      {viewMode === 'ALL_ALLOCATIONS' && (
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs space-y-4 animate-fadeIn">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-base font-black text-slate-900">
                All Assigned Subjects {departmentInfo.name ? `in ${departmentInfo.name}` : ''}
              </h3>
              <p className="text-xs text-slate-400">
                Overview of faculty allocations across all semesters.
              </p>
            </div>

            <select
              value={allocationFilterSem}
              onChange={(e) => setAllocationFilterSem(e.target.value)}
              className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer self-start sm:self-auto"
            >
              <option value="ALL">All Semesters</option>
              {availableAllocationSemesters.map((s) => (
                <option key={`filter-sem-${s}`} value={s}>
                  Semester {s}
                </option>
              ))}
            </select>
          </div>

          {loading ? (
            <div className="py-12 text-center text-slate-400 flex flex-col items-center gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-teal-700" />
              <span className="text-xs">Loading allocations...</span>
            </div>
          ) : allAllocationsList.length === 0 ? (
            <div className="py-12 text-center text-slate-400 space-y-1.5">
              <Users className="w-7 h-7 text-slate-300 mx-auto" />
              <p className="text-xs font-bold text-slate-700">No Allocations Recorded</p>
            </div>
          ) : (
            <div className="overflow-x-auto w-full">
              <table className="w-full text-left text-xs min-w-[750px]">
                <thead>
                  <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100">
                    <th className="py-2 px-3">BATCH</th>
                    <th className="py-2 px-3">SEMESTER</th>
                    <th className="py-2 px-3">SUBJECT</th>
                    <th className="py-2 px-3">CODE</th>
                    <th className="py-2 px-3">CREDITS</th>
                    <th className="py-2 px-3">ASSIGNED FACULTY</th>
                    <th className="py-2 px-3 text-right">STATUS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {allAllocationsList
                    .filter(
                      (a) =>
                        allocationFilterSem === 'ALL' ||
                        String(a.semester_number) === String(allocationFilterSem)
                    )
                    .map((a, idx) => (
                      <tr
                        key={`all-alloc-row-${a.id || idx}`}
                        className="hover:bg-slate-50/60 transition"
                      >
                        <td className="py-2.5 px-3 font-mono text-slate-700 font-bold">
                          {a.academic_year}
                        </td>
                        <td className="py-2.5 px-3 font-bold text-slate-900">
                          Semester {a.semester_number}
                        </td>
                        <td className="py-2.5 px-3 font-bold text-slate-900">{a.subject_name}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-500">{a.subject_code}</td>
                        <td className="py-2.5 px-3 font-bold text-slate-700">{a.credits}</td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2">
                            <div className="w-5 h-5 rounded-full bg-[#9de0d8] text-teal-900 font-bold text-[9px] flex items-center justify-center shrink-0">
                              {getInitials(a.teacher_name)}
                            </div>
                            <span className="font-bold text-teal-800 text-xs">
                              {a.teacher_name}
                            </span>
                            {a.is_cross_department && (
                              <span className="text-[9px] font-bold text-purple-700">
                                ({a.teacher_department})
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {a.is_cross_department ? (
                            a.approval_status === 'APPROVED' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-md text-[10px] font-bold">
                                Approved
                              </span>
                            ) : a.approval_status === 'REJECTED' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-rose-50 text-rose-700 border border-rose-200 rounded-md text-[10px] font-bold">
                                Declined
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-50 text-amber-800 border border-amber-200 rounded-md text-[10px] font-bold">
                                Pending Approval
                              </span>
                            )
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-emerald-50 text-emerald-700 rounded-md text-[10px] font-bold">
                              Active
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}