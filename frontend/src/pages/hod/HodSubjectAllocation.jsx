import React, { useState, useEffect, useMemo, useCallback, useRef, Suspense, lazy } from 'react';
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
  Star,
  Pencil,
} from 'lucide-react';
import { hodService } from '../../api/hodService';
import { useAuth } from '../../context/AuthContext';
import { useHodStream, useResolvedReadOnly } from '../../context/HodStreamContext';
import SharingSubjectAllocation from './language_hod/SharingSubjectAllocation';
import DepartmentPendingNotice from '../../components/hod/DepartmentPendingNotice';
import { isMbaPgContext } from '../pg/shared/isMbaPgScope';
import { isMcaPgContext } from '../pg/shared/isMcaPgScope';

const MbaSubjectAllocation = lazy(() => import('../pg/mba/hod/MbaSubjectAllocation'));
const McaSubjectAllocation = lazy(() => import('../pg/mca/hod/McaSubjectAllocation'));

export default function HodSubjectAllocation({
  isPrincipalReadOnly = false,
  readOnly = false,
  canEdit = true,
}) {
  const isReadOnlyMode = useResolvedReadOnly({ readOnly, isPrincipalReadOnly, canEdit });
  const { user } = useAuth();
  const hodStream = useHodStream();
  const [forceClassicMbaView, setForceClassicMbaView] = useState(false);
  const [forceClassicMcaView, setForceClassicMcaView] = useState(false);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const {
    isLanguageDept,
    isEnglishDept,
    isSecondLanguageDept,
    activeCourse,
    activeStream,
    streamLabel,
    hasAssignedDepartment,
    deptAssignmentChecked,
    isPrincipalScope,
  } = hodStream;

  const initialBatchParam = searchParams.get('batch') || '';
  const initialSemParam = searchParams.get('semester') ? Number(searchParams.get('semester')) : '';
  const initialSchemeParam = searchParams.get('scheme') || '';

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [isEditing, setIsEditing] = useState(!isReadOnlyMode);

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

  // Start unselected unless explicitly passed via URL query params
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
  const [dropdownPos, setDropdownPos] = useState(null);
  const [facultySearchQuery, setFacultySearchQuery] = useState('');
  const dropdownRef = useRef(null);
  const triggerRefs = useRef({});

  // View Toggle & Confirmation Modal
  const [viewMode, setViewMode] = useState('WORKSPACE');
  const [successModalData, setSuccessModalData] = useState(null);
  const [allAllocationsList, setAllAllocationsList] = useState([]);
  const [allocationFilterSem, setAllocationFilterSem] = useState('ALL');
  const [isCommonMode, setIsCommonMode] = useState(false);
  const [selectedCommonIds, setSelectedCommonIds] = useState([]);
  const [savingCommon, setSavingCommon] = useState(false);

  const closeFacultyDropdown = useCallback(() => {
    setOpenDropdownId(null);
    setDropdownPos(null);
    setFacultySearchQuery('');
  }, []);

  const computeDropdownPosition = useCallback((el) => {
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const menuWidth = Math.min(368, window.innerWidth - 24);
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - menuWidth - 12));
    const menuHeight = 320;
    const spaceBelow = window.innerHeight - rect.bottom;
    const top =
      spaceBelow < menuHeight && rect.top > menuHeight
        ? Math.max(12, rect.top - menuHeight - 6)
        : Math.min(rect.bottom + 6, window.innerHeight - menuHeight - 12);
    return { top, left, width: menuWidth };
  }, []);

  useEffect(() => {
    function handleClickOutside(event) {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target) &&
        !(openDropdownId !== null && triggerRefs.current[openDropdownId]?.contains(event.target))
      ) {
        closeFacultyDropdown();
      }
    }
    function handleScrollOrResize(event) {
      if (openDropdownId === null) return;
      if (dropdownRef.current && event?.target && dropdownRef.current.contains(event.target)) {
        return;
      }
      const nextPos = computeDropdownPosition(triggerRefs.current[openDropdownId]);
      if (nextPos) {
        setDropdownPos(nextPos);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [openDropdownId, closeFacultyDropdown, computeDropdownPosition]);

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
      const schemes = Array.isArray(structureRes?.curriculum_schemes)
        ? structureRes.curriculum_schemes
        : [];

      setSavedStructure({
        admission_batches: batches,
        years_of_study: structureRes?.years_of_study || [],
        semesters: structureRes?.semesters || [],
        curriculum_schemes: schemes,
        active_academic_year:
          structureRes?.active_academic_year || structureRes?.academic_year || '',
      });

      setSelectedBatch((prev) => (prev && batches.includes(prev) ? prev : ''));
      setSelectedScheme((prev) => {
        if (prev && schemes.includes(prev)) return prev;
        return schemes.length === 1 ? schemes[0] : '';
      });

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

  const allAvailableSemesters = useMemo(() => {
    const semSet = new Set();
    adminGovernanceBatches.forEach((g) => {
      if (Array.isArray(g?.enabled_semesters)) {
        g.enabled_semesters.forEach((s) => semSet.add(Number(s)));
      }
    });
    allCollegeBaskets.forEach((b) => {
      if (b.semester_number) {
        semSet.add(Number(b.semester_number));
      }
    });
    return Array.from(semSet).sort((a, b) => a - b);
  }, [adminGovernanceBatches, allCollegeBaskets]);

  // Semesters for the selected batch, or all configured semesters before a batch is chosen
  const availableSemestersForBatch = useMemo(() => {
    if (!selectedBatch) return allAvailableSemesters;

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
  }, [selectedBatch, adminGovernanceBatches, allCollegeBaskets, allAvailableSemesters]);

  const handleBatchChange = (nextBatch) => {
    setSelectedBatch(nextBatch);
    if (!nextBatch) {
      setSelectedSemester('');
      return;
    }
    const govEntry = adminGovernanceBatches.find((g) => g.name === nextBatch);
    const batchSems = [];
    if (govEntry && Array.isArray(govEntry.enabled_semesters)) {
      govEntry.enabled_semesters.forEach((s) => batchSems.push(Number(s)));
    }
    allCollegeBaskets.forEach((b) => {
      const bBatch = b.admission_batch || b.academic_year_name;
      if (bBatch === nextBatch && b.semester_number && !batchSems.includes(Number(b.semester_number))) {
        batchSems.push(Number(b.semester_number));
      }
    });
    if (selectedSemester && !batchSems.includes(Number(selectedSemester))) {
      setSelectedSemester('');
    }
  };

  const combinedFacultyPool = useMemo(() => {
    return [...facultyList, ...crossFacultyList];
  }, [facultyList, crossFacultyList]);

  // 2. Fetch Active Department Basket Courses only after Batch & Semester are chosen
  const fetchActiveCohortCourses = useCallback(async () => {
    if (!selectedBatch || !selectedSemester) {
      setActiveBasket(null);
      setActiveCourses([]);
      setFacultyAssignments({});
      setSavedSnapshot({});
      setIsEditing(true);
      return;
    }

    try {
      setLoading(true);
      closeFacultyDropdown();
      setActiveCourses([]);
      setFacultyAssignments({});
      setSavedSnapshot({});

      const res = await hodService.getBasketByContext({
        semester: selectedSemester,
        admission_batch: selectedBatch,
        scheme: selectedScheme,
        ...(isEnglishDept && activeCourse?.id ? { course_id: activeCourse.id } : {}),
        ...(isEnglishDept && activeStream ? { stream: activeStream } : {}),
      });

      const rawItems = Array.isArray(res?.allocated_subjects)
        ? res.allocated_subjects
        : (res?.subjects || res?.items || []).filter((it) => Boolean(it.is_active));

      if (res && res.id && rawItems.length > 0) {
        setActiveBasket(res);

        const activeItems = rawItems.map((it) => {
          const assignedTeachers = Array.isArray(it.assigned_teachers) ? it.assigned_teachers : [];
          return {
            basket_item_id: it.basket_item_id || it.id,
            subject_id: it.subject_id || it.id,
            code: it.code || it.subject_code,
            name: it.name || it.subject_name,
            paper_type: String(it.paper_type || it.subject_type || 'CORE').toUpperCase(),
            credits: parseInt(it.credits, 10) || 4,
            hours_per_week: it.hours_per_week || it.credits || 4,
            is_common: Boolean(it.is_common || it.is_common_subject),
            is_sharing: Boolean(it.is_sharing || it.is_common || it.is_common_subject),
            is_allocated: Boolean(it.is_allocated),
            is_mix: Boolean(it.is_mix || assignedTeachers.length > 1),
            primary_teacher_id: it.primary_teacher_id || it.assigned_teacher_id || null,
            assigned_teacher_id: it.assigned_teacher_id || null,
            assigned_teacher_name: it.assigned_teacher_name || null,
            assigned_teachers: assignedTeachers,
            approval_status: it.approval_status || (it.assigned_teacher_id ? 'APPROVED' : null),
            is_cross_department: Boolean(it.is_cross_department),
            teacher_department: it.teacher_department || null,
          };
        });

        setActiveCourses(activeItems);

        const currentAllocations = {};
        activeItems.forEach((item) => {
          const ids =
            item.assigned_teachers.length > 0
              ? item.assigned_teachers.map((t) => String(t.teacher_id))
              : item.assigned_teacher_id
              ? [String(item.assigned_teacher_id)]
              : [];
          if (ids.length > 0) {
            currentAllocations[item.basket_item_id] = {
              isMix: Boolean(item.is_mix || ids.length > 1),
              teacherIds: ids,
              primaryTeacherId: String(item.primary_teacher_id || ids[0]),
            };
          }
        });
        setFacultyAssignments(currentAllocations);
        setSavedSnapshot(currentAllocations);

        const allSaved =
          activeItems.length > 0 &&
          activeItems.every((sub) => {
            const entry = currentAllocations[sub.basket_item_id];
            return entry && Array.isArray(entry.teacherIds) && entry.teacherIds.length > 0;
          });
        setIsEditing(isReadOnlyMode ? false : !allSaved);
      } else {
        setActiveBasket(res?.id ? res : null);
        setActiveCourses([]);
        setIsEditing(!isReadOnlyMode);
      }
    } catch (err) {
      console.error('Failed to fetch cohort package:', err);
      setActiveBasket(null);
      setActiveCourses([]);
      setIsEditing(!isReadOnlyMode);
    } finally {
      setLoading(false);
    }
  }, [selectedSemester, selectedBatch, selectedScheme, isEnglishDept, activeCourse?.id, activeStream, closeFacultyDropdown]);

  useEffect(() => {
    fetchActiveCohortCourses();
  }, [fetchActiveCohortCourses]);

  const assignableCourses = activeCourses;

  const assignedCount = useMemo(() => {
    return assignableCourses.filter((s) => {
      const entry = facultyAssignments[s.basket_item_id];
      return entry && Array.isArray(entry.teacherIds) && entry.teacherIds.length > 0;
    }).length;
  }, [assignableCourses, facultyAssignments]);

  const isAllAssigned = assignableCourses.length > 0 && assignedCount === assignableCourses.length;

  const serializeAllocEntry = (entry) => {
    if (!entry || !Array.isArray(entry.teacherIds) || entry.teacherIds.length === 0) return '';
    const sortedIds = [...entry.teacherIds].map(String).sort().join(',');
    return `${entry.isMix ? 'MIX' : 'SINGLE'}|${entry.primaryTeacherId || ''}|${sortedIds}`;
  };

  const hasUnsavedChanges = useMemo(() => {
    if (assignableCourses.length === 0) return false;
    return assignableCourses.some((course) => {
      const currentVal = serializeAllocEntry(facultyAssignments[course.basket_item_id]);
      const savedVal = serializeAllocEntry(savedSnapshot[course.basket_item_id]);
      return currentVal !== savedVal;
    });
  }, [assignableCourses, facultyAssignments, savedSnapshot]);

  const isSaveDisabled = saving || !isAllAssigned || !isEditing || !hasUnsavedChanges;

  useEffect(() => {
    setIsCommonMode(false);
    setSelectedCommonIds(
      activeCourses
        .filter((c) => Boolean(c.is_common || c.is_common_subject))
        .map((c) => String(c.basket_item_id))
    );
  }, [activeBasket?.id, activeCourses]);

  const toggleCommonItem = (basketItemId) => {
    const idStr = String(basketItemId);
    setSelectedCommonIds((prev) =>
      prev.includes(idStr) ? prev.filter((x) => x !== idStr) : [...prev, idStr]
    );
  };

  const handleOpenCommonMode = () => {
    setSelectedCommonIds(
      activeCourses
        .filter((c) => Boolean(c.is_common || c.is_common_subject))
        .map((c) => String(c.basket_item_id))
    );
    setIsCommonMode(true);
  };

  const handleSaveCommonSubjects = async () => {
    if (!activeBasket?.id || savingCommon) return;
    try {
      setSavingCommon(true);
      const hasAny = selectedCommonIds.length > 0;
      await hodService.saveCommonSubjects({
        course_basket_id: activeBasket.id,
        has_common_subjects: hasAny,
        common_subject_ids: selectedCommonIds,
        ...(isEnglishDept && activeCourse?.id ? { course_id: activeCourse.id } : {}),
        ...(isEnglishDept && activeStream ? { stream: activeStream } : {}),
      });
      setIsCommonMode(false);
      showToast(
        'success',
        'Common Subjects Updated',
        hasAny
          ? `Sharing enabled for ${selectedCommonIds.length} selected subject(s).`
          : 'Common sharing disabled for all subjects in this semester.'
      );
      await fetchActiveCohortCourses();
    } catch (err) {
      showToast(
        'error',
        'Update Failed',
        err?.response?.data?.detail || 'Could not update Common subjects setting.'
      );
    } finally {
      setSavingCommon(false);
    }
  };

  const handleEnableEditMode = () => {
    setIsEditing(true);
    closeFacultyDropdown();
  };

  const handleToggleDropdown = (e, basketItemId) => {
    if (!isEditing) return;
    if (openDropdownId === basketItemId) {
      closeFacultyDropdown();
      return;
    }
    const nextPos = computeDropdownPosition(e.currentTarget);
    if (!nextPos) return;

    setDropdownPos(nextPos);
    setOpenDropdownId(basketItemId);
    setFacultySearchQuery('');
  };

  const handleToggleMixMode = (basketItemId) => {
    if (!isEditing) return;
    setFacultyAssignments((prev) => {
      const current = prev[basketItemId] || { isMix: false, teacherIds: [], primaryTeacherId: '' };
      if (current.isMix) {
        const keepId = current.primaryTeacherId || current.teacherIds[0] || '';
        return {
          ...prev,
          [basketItemId]: {
            isMix: false,
            teacherIds: keepId ? [String(keepId)] : [],
            primaryTeacherId: keepId ? String(keepId) : '',
          },
        };
      }
      return {
        ...prev,
        [basketItemId]: {
          isMix: true,
          teacherIds: [...(current.teacherIds || [])],
          primaryTeacherId: '',
        },
      };
    });
  };

  const handleSetPrimaryTeacher = (basketItemId, teacherId) => {
    if (!isEditing) return;
    const tidStr = String(teacherId);
    setFacultyAssignments((prev) => {
      const current = prev[basketItemId] || { isMix: true, teacherIds: [], primaryTeacherId: '' };
      if (!current.teacherIds.includes(tidStr)) return prev;
      return {
        ...prev,
        [basketItemId]: {
          ...current,
          primaryTeacherId: tidStr,
        },
      };
    });
  };

  const handleFacultySelect = (basketItemId, teacherId) => {
    if (!isEditing) return;
    const tidStr = String(teacherId);
    const currentEntry = facultyAssignments[basketItemId] || {
      isMix: false,
      teacherIds: [],
      primaryTeacherId: '',
    };
    if (currentEntry.isMix) {
      setFacultyAssignments((prev) => {
        const cur = prev[basketItemId] || { isMix: true, teacherIds: [], primaryTeacherId: '' };
        const exists = cur.teacherIds.includes(tidStr);
        const nextIds = exists
          ? cur.teacherIds.filter((id) => id !== tidStr)
          : [...cur.teacherIds, tidStr];
        const nextPrimary = nextIds.includes(cur.primaryTeacherId) ? cur.primaryTeacherId : '';
        return {
          ...prev,
          [basketItemId]: {
            isMix: true,
            teacherIds: nextIds,
            primaryTeacherId: nextPrimary,
          },
        };
      });
      return;
    }

    setFacultyAssignments((prev) => ({
      ...prev,
      [basketItemId]: {
        isMix: false,
        teacherIds: [tidStr],
        primaryTeacherId: tidStr,
      },
    }));
    closeFacultyDropdown();
  };

  const handleClearSingleTeacher = async (basketItemId) => {
    if (!isEditing) return;
    const wasSaved = Boolean(savedSnapshot[basketItemId]?.teacherIds?.length);
    setFacultyAssignments((prev) => {
      const next = { ...prev };
      delete next[basketItemId];
      return next;
    });
    closeFacultyDropdown();
    if (wasSaved) {
      try {
        await hodService.removeSubjectAssignment({ course_basket_item_id: basketItemId });
        showToast('success', 'Teacher Removed', 'Previous faculty assignment removed cleanly.');
        await fetchActiveCohortCourses();
      } catch (err) {
        showToast(
          'error',
          'Remove Failed',
          err?.response?.data?.detail || 'Could not remove saved teacher assignment.'
        );
      }
    }
  };

  const handleSaveAllocations = async () => {
    if (isSaveDisabled) return;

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

    for (const course of assignableCourses) {
      const entry = facultyAssignments[course.basket_item_id];
      if (entry?.isMix) {
        if (!entry.teacherIds || entry.teacherIds.length < 2) {
          showToast(
            'warning',
            'Mix Requires Multiple Faculty',
            `Select at least 2 faculty members for ${course.code} (${course.name}) or turn off Mix.`
          );
          return;
        }
        if (!entry.primaryTeacherId || !entry.teacherIds.includes(String(entry.primaryTeacherId))) {
          showToast(
            'warning',
            'Primary Faculty Required',
            `Designate strictly one Primary faculty member for ${course.code} (${course.name}) before saving.`
          );
          return;
        }
      }
    }

    if (!hasUnsavedChanges) {
      showToast(
        'warning',
        'Allocation Already Saved',
        `Faculty allocations for Semester ${selectedSemester} (${selectedBatch}) are already saved. Click Edit to modify.`
      );
      return;
    }

    const eligibleAllocations = assignableCourses
      .filter((s) => {
        const entry = facultyAssignments[s.basket_item_id];
        return entry && entry.teacherIds && entry.teacherIds.length > 0;
      })
      .map((s) => {
        const entry = facultyAssignments[s.basket_item_id];
        if (entry.isMix) {
          return {
            course_basket_item_id: s.basket_item_id,
            is_mix: true,
            teacher_ids: entry.teacherIds.map((id) => Number(id)),
            primary_teacher_id: Number(entry.primaryTeacherId),
          };
        }
        return {
          course_basket_item_id: s.basket_item_id,
          is_mix: false,
          teacher_id: Number(entry.primaryTeacherId || entry.teacherIds[0]),
        };
      });

    const payload = {
      academic_class_id: activeBasket.academic_class_id,
      semester_number: selectedSemester,
      overwrite: true,
      allocations: eligibleAllocations,
    };

    try {
      setSaving(true);
      closeFacultyDropdown();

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
                teacher_id: p.teacher_id,
                teacher_name: tName,
                initials: getInitials(tName),
                is_primary: p.is_primary !== false,
                is_mix: Boolean(p.is_mix),
                is_cross_department: Boolean(p.is_cross_department),
                approval_status: p.approval_status || 'APPROVED',
              };
            })
          : assignableCourses.flatMap((c) => {
              const entry = facultyAssignments[c.basket_item_id];
              const tids = entry?.teacherIds || [];
              return tids.map((tId) => {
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
                  teacher_id: tId,
                  teacher_name: tName,
                  initials: getInitials(tName),
                  is_primary: String(entry?.primaryTeacherId) === String(tId),
                  is_mix: Boolean(entry?.isMix),
                  is_cross_department: isCross,
                  approval_status: isCross ? 'PENDING' : 'APPROVED',
                };
              });
            });

      const hasPendingCrossDept = resolvedPairs.some(
        (p) => p.is_cross_department && p.approval_status === 'PENDING'
      );

      setSavedSnapshot({ ...facultyAssignments });
      setIsEditing(false);
      window.dispatchEvent(new CustomEvent('pending-approvals-changed'));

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
        academic_year: saveRes?.academic_year || activeBasket?.academic_year_name || selectedBatch,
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
      closeFacultyDropdown();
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

  const displayAcademicYear = activeBasket?.academic_year_name || selectedBatch || '';
  const hasBatchAndSem = Boolean(selectedBatch && selectedSemester);

  const activeDropdownCourse = useMemo(() => {
    if (openDropdownId === null) return null;
    return activeCourses.find((c) => c.basket_item_id === openDropdownId) || null;
  }, [openDropdownId, activeCourses]);

  const activeDropdownEntry = activeDropdownCourse
    ? facultyAssignments[activeDropdownCourse.basket_item_id] || {
        isMix: false,
        teacherIds: [],
        primaryTeacherId: '',
      }
    : null;

  const isMbaPg = useMemo(
    () =>
      isMbaPgContext({
        user,
        stream: hodStream,
        contextData: {
          academic_level: departmentInfo?.academic_level,
          department_code: departmentInfo?.code,
          department_name: departmentInfo?.name,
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
          academic_level: departmentInfo?.academic_level,
          department_code: departmentInfo?.code,
          department_name: departmentInfo?.name,
        },
      }),
    [user, hodStream, departmentInfo]
  );

  if (!isReadOnlyMode && deptAssignmentChecked && !hasAssignedDepartment && !isPrincipalScope) {
    return <DepartmentPendingNotice moduleName="Subject Allocation" />;
  }

  // Isolate PG MBA Subject Teacher Allocation without altering UG, MCA, MSW, or MCom flows
  if (isMbaPg && !forceClassicMbaView) {
    return (
      <div className="space-y-3">
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setForceClassicMbaView(true)}
            className="text-[11px] font-bold text-slate-600 hover:text-slate-900 underline cursor-pointer"
          >
            Open Classic Allocation View
          </button>
        </div>
        <Suspense
          fallback={
            <div className="py-12 text-center text-xs font-semibold text-slate-500">
              Loading MBA Subject Allocation...
            </div>
          }
        >
          <MbaSubjectAllocation
            initialBatch={selectedBatch}
            initialSemester={selectedSemester || 3}
            facultyList={facultyList}
            crossFacultyList={crossFacultyList}
            readOnly={isReadOnlyMode}
          />
        </Suspense>
      </div>
    );
  }

  // Isolate PG MCA Subject Teacher Allocation without altering UG, MBA, MSW, or MCom flows
  if (isMcaPg && !forceClassicMcaView) {
    return (
      <div className="space-y-3">
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setForceClassicMcaView(true)}
            className="text-[11px] font-bold text-slate-600 hover:text-slate-900 underline cursor-pointer"
          >
            Open Classic Allocation View
          </button>
        </div>
        <Suspense
          fallback={
            <div className="py-12 text-center text-xs font-semibold text-slate-500">
              Loading MCA Subject Allocation...
            </div>
          }
        >
          <McaSubjectAllocation
            initialBatch={selectedBatch}
            initialSemester={selectedSemester || 1}
            facultyList={facultyList}
            crossFacultyList={crossFacultyList}
            readOnly={isReadOnlyMode}
          />
        </Suspense>
      </div>
    );
  }

  if (
    departmentInfo?.is_language_department ||
    isLanguageDept ||
    isSecondLanguageDept ||
    Boolean(activeBasket?.has_common_subjects) ||
    activeCourses.some((c) => Boolean(c.is_common || c.is_sharing))
  ) {
    return (
      <SharingSubjectAllocation
        streamCode={isEnglishDept ? activeStream : ''}
        streamLabel={isEnglishDept ? streamLabel : departmentInfo.name}
        courseId={activeCourse?.id || null}
        initialBatch={selectedBatch}
        initialSemester={selectedSemester}
        initialScheme={selectedScheme}
        readOnly={isReadOnlyMode}
        onCommonSubjectsUpdated={fetchActiveCohortCourses}
      />
    );
  }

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
                      key={`modal-pair-${pair.subject_code}-${pair.teacher_id || idx}`}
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
                          <p className="text-[11px] text-slate-500 truncate">
                            {pair.teacher_name}
                            {pair.is_mix && (
                              <span
                                className={`ml-1.5 px-1.5 py-0.2 rounded text-[9px] font-bold ${
                                  pair.is_primary
                                    ? 'bg-teal-50 text-teal-800 border border-teal-200'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {pair.is_primary ? 'Primary' : 'Co-Teacher'}
                              </span>
                            )}
                          </p>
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
                onClick={() => {
                  setSuccessModalData(null);
                  setIsEditing(true);
                }}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
              >
                Edit Allocations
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

      {/* Fixed-Position Faculty Picker Popover */}
      {openDropdownId !== null && activeDropdownCourse && activeDropdownEntry && dropdownPos && (
        <div
          ref={dropdownRef}
          style={{
            position: 'fixed',
            top: `${dropdownPos.top}px`,
            left: `${dropdownPos.left}px`,
            width: `${dropdownPos.width}px`,
          }}
          className="bg-white border border-slate-200 rounded-2xl shadow-2xl z-50 p-2 space-y-1.5 animate-scaleIn"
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
                  .filter((d) => String(d.id) !== String(departmentInfo?.id))
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.faculty_count} faculty)
                    </option>
                  ))}
              </select>
            </div>
          )}

          <div className="p-1.5 border-b border-slate-100 flex items-center gap-1.5 text-xs text-slate-400">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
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

          <div className="max-h-48 overflow-y-auto overscroll-contain space-y-0.5 pt-1 pr-0.5">
            {(dropdownTab === 'OWN_DEPT' ? facultyList : crossFacultyList)
              .filter((f) => {
                if (dropdownTab === 'CROSS_DEPT') {
                  if (departmentInfo?.id && String(f.department_id) === String(departmentInfo.id)) return false;
                  if (selectedExternalDept !== 'ALL' && String(f.department_id) !== String(selectedExternalDept)) return false;
                }
                if (!facultySearchQuery.trim()) return true;
                const q = facultySearchQuery.toLowerCase();
                return (
                  f.name?.toLowerCase().includes(q) ||
                  f.raw_name?.toLowerCase().includes(q) ||
                  f.department?.toLowerCase().includes(q)
                );
              })
              .map((teacher) => {
                const isSelectedOpt = (activeDropdownEntry.teacherIds || []).includes(
                  String(teacher.id)
                );
                return (
                  <div
                    key={`fac-opt-${teacher.id}`}
                    onClick={() => handleFacultySelect(activeDropdownCourse.basket_item_id, teacher.id)}
                    className={`flex items-center justify-between gap-2.5 p-1.5 rounded-xl hover:bg-slate-50 cursor-pointer transition ${
                      isSelectedOpt ? 'bg-teal-50/70' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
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
                        <p className="font-bold text-slate-800 text-xs truncate">{teacher.name}</p>
                        <p className="text-[10px] text-slate-400 leading-tight">
                          {teacher.active_subjects_count || 0} subjects · {teacher.designation}
                        </p>
                      </div>
                    </div>
                    {isSelectedOpt && <Check className="w-3.5 h-3.5 text-[#085447] shrink-0" />}
                  </div>
                );
              })}
          </div>

          {activeDropdownEntry.isMix && (
            <div className="pt-1 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={closeFacultyDropdown}
                className="px-3 py-1 rounded-lg bg-[#085447] text-white text-[11px] font-bold cursor-pointer"
              >
                Done
              </button>
            </div>
          )}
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
                onChange={(e) => handleBatchChange(e.target.value)}
                className="bg-transparent w-full outline-none cursor-pointer font-bold"
              >
                <option value="">Select Batch &amp; Semester</option>
                {uniqueBatches.map((b) => (
                  <option key={`batch-opt-${b}`} value={b}>
                    {b}
                  </option>
                ))}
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
                <option value="">Select Batch &amp; Semester</option>
                {availableSemestersForBatch.map((s) => (
                  <option key={`sem-opt-${s}`} value={s}>
                    Semester {s}
                  </option>
                ))}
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
                <option value="">Select Scheme</option>
                {uniqueSchemes.map((sch) => (
                  <option key={`scheme-opt-${sch}`} value={sch}>
                    {sch}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* Main Workspace Table */}
      {viewMode === 'WORKSPACE' && (
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-2xs space-y-3.5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2.5 flex-wrap">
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
              {!isEditing && isAllAssigned && (
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                  Locked (Click Edit to modify)
                </span>
              )}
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

              {!isReadOnlyMode && hasBatchAndSem && !loading && activeBasket?.id && activeCourses.length > 0 && !isCommonMode && (
                <button
                  type="button"
                  onClick={handleOpenCommonMode}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-teal-50 text-teal-800 border border-teal-200 rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer"
                >
                  <Globe className="w-3.5 h-3.5 text-teal-700" />
                  <span>
                    Common{selectedCommonIds.length > 0 ? ` (${selectedCommonIds.length})` : ''}
                  </span>
                </button>
              )}

              {!isReadOnlyMode && isCommonMode && (
                <>
                  <button
                    type="button"
                    disabled={savingCommon}
                    onClick={() => setIsCommonMode(false)}
                    className="px-3 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold transition cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={savingCommon}
                    onClick={handleSaveCommonSubjects}
                    className="flex items-center gap-1.5 px-3.5 py-2 bg-[#085447] hover:bg-[#063f35] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer disabled:opacity-60"
                  >
                    {savingCommon ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    <span>Save Common ({selectedCommonIds.length})</span>
                  </button>
                </>
              )}

              {!isReadOnlyMode && !isCommonMode && !isEditing && assignableCourses.length > 0 && (
                <button
                  type="button"
                  onClick={handleEnableEditMode}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5 text-teal-700" />
                  <span>Edit</span>
                </button>
              )}

              {!isReadOnlyMode && !isCommonMode && (
              <button
                type="button"
                onClick={handleSaveAllocations}
                disabled={isSaveDisabled}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition shadow-xs ${
                  isSaveDisabled
                    ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                    : 'bg-[#107b70] hover:bg-[#0d685f] text-white cursor-pointer'
                }`}
              >
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : !isEditing && !hasUnsavedChanges && isAllAssigned ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>
                  {!isEditing && !hasUnsavedChanges && isAllAssigned
                    ? 'Saved'
                    : 'Save Faculty Allocation'}
                </span>
              </button>
              )}
            </div>
          </div>

          {!isReadOnlyMode && isCommonMode && (
            <div className="px-3.5 py-2.5 rounded-xl bg-teal-50 border border-teal-200 text-xs text-teal-950 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-[#085447] shrink-0" />
                <span className="font-semibold">
                  Tick the subject checkbox(es) below to enable Common / Sharing for those subjects only, then click <strong>Save Common</strong>.
                </span>
              </div>
              <div className="flex items-center gap-2 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setSelectedCommonIds(activeCourses.map((c) => String(c.basket_item_id)))}
                  className="text-[#085447] hover:underline cursor-pointer"
                >
                  Select All
                </button>
                <span className="text-slate-300">|</span>
                <button
                  type="button"
                  onClick={() => setSelectedCommonIds([])}
                  className="text-slate-600 hover:underline cursor-pointer"
                >
                  Clear All
                </button>
              </div>
            </div>
          )}

          {!hasBatchAndSem ? (
            <div className="py-10 text-center text-slate-400 space-y-2 border border-dashed border-slate-200 rounded-2xl px-4">
              <Layers className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-xs font-bold text-slate-700">Select Batch &amp; Semester</p>
              <p className="text-[11px] text-slate-500 max-w-md mx-auto">
                Choose a Student Batch and Configured Semester from the dropdowns above to load subjects for faculty allocation.
              </p>
            </div>
          ) : loading ? (
            <div className="py-12 text-center text-slate-400 flex flex-col items-center gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-teal-700" />
              <span className="text-xs font-semibold">Loading active course package...</span>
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
            <div className="overflow-x-auto w-full">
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
                    const allocEntry = facultyAssignments[sub.basket_item_id] || {
                      isMix: false,
                      teacherIds: [],
                      primaryTeacherId: '',
                    };
                    const assignedTeacherIds = allocEntry.teacherIds || [];
                    const selectedTeacherObjs = assignedTeacherIds
                      .map((tid) => combinedFacultyPool.find((f) => String(f.id) === String(tid)))
                      .filter(Boolean);
                    const primaryTeacherObj = combinedFacultyPool.find(
                      (f) => String(f.id) === String(allocEntry.primaryTeacherId)
                    );
                    const assignedTeacher = primaryTeacherObj || selectedTeacherObjs[0] || null;
                    const isDropdownOpen = openDropdownId === sub.basket_item_id;

                    const isLocked = isReadOnlyMode || !isEditing;

                    const isCrossDept = selectedTeacherObjs.some(
                      (tObj) =>
                        tObj?.is_cross_department ||
                        (tObj?.department &&
                          departmentInfo?.name &&
                          tObj.department !== departmentInfo.name)
                    );
                    const isTeacherChanged =
                      serializeAllocEntry(allocEntry) !==
                      serializeAllocEntry(savedSnapshot[sub.basket_item_id]);

                    return (
                      <tr
                        key={`alloc-row-${sub.basket_item_id}`}
                        className="hover:bg-slate-50/60 transition"
                      >
                        <td className="py-2.5 px-2.5 font-bold text-slate-400">{idx + 1}</td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2 flex-wrap">
                            {isCommonMode && (
                              <input
                                type="checkbox"
                                checked={selectedCommonIds.includes(String(sub.basket_item_id))}
                                onChange={() => toggleCommonItem(sub.basket_item_id)}
                                className="w-4 h-4 rounded border-teal-400 text-[#085447] focus:ring-[#085447] cursor-pointer"
                              />
                            )}
                            <p
                              onClick={() => {
                                if (isCommonMode) toggleCommonItem(sub.basket_item_id);
                              }}
                              className={`font-bold text-slate-900 text-xs ${isCommonMode ? 'cursor-pointer select-none' : ''}`}
                            >
                              {sub.name}
                            </p>
                            {(sub.is_common || sub.is_sharing) && (
                              <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[9px] font-extrabold uppercase">
                                COMMON · SHARING
                              </span>
                            )}
                          </div>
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

                        {/* Faculty Picker Trigger */}
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2">
                            <div
                              ref={(el) => {
                                triggerRefs.current[sub.basket_item_id] = el;
                              }}
                              onClick={(e) => {
                                if (!isLocked) handleToggleDropdown(e, sub.basket_item_id);
                              }}
                              className={`flex-1 flex items-center justify-between px-3 py-1.5 rounded-xl border text-xs transition select-none ${
                                isLocked
                                  ? 'border-slate-200 bg-slate-50/90 text-slate-700 cursor-not-allowed'
                                  : selectedTeacherObjs.length > 0
                                  ? 'border-[#5ec0b5] bg-white text-slate-800 shadow-2xs cursor-pointer'
                                  : 'border-slate-200 bg-white text-slate-400 hover:border-slate-300 cursor-pointer'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0 pr-2">
                                {allocEntry.isMix ? (
                                  selectedTeacherObjs.length > 0 ? (
                                    <span className="font-bold text-slate-800 truncate text-xs">
                                      {selectedTeacherObjs.length} Faculty (Mix)
                                      {primaryTeacherObj
                                        ? ` · Primary: ${primaryTeacherObj.name}`
                                        : ' · Select Primary'}
                                    </span>
                                  ) : (
                                    <span className="text-slate-400 text-xs font-normal">
                                      Select multiple faculty...
                                    </span>
                                  )
                                ) : assignedTeacher ? (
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
                              {!isLocked && !allocEntry.isMix && assignedTeacher && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleClearSingleTeacher(sub.basket_item_id);
                                  }}
                                  title="Remove assigned teacher"
                                  className="p-0.5 mr-1 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {isLocked ? (
                                <Lock className="w-3 h-3 text-slate-400 shrink-0" />
                              ) : (
                                <ChevronDown
                                  className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                                    selectedTeacherObjs.length > 0
                                      ? 'text-teal-700'
                                      : 'text-slate-400'
                                  } ${isDropdownOpen ? 'rotate-180' : ''}`}
                                />
                              )}
                            </div>

                            <button
                              type="button"
                              disabled={isLocked}
                              onClick={() => handleToggleMixMode(sub.basket_item_id)}
                              title={
                                isLocked
                                  ? 'Click Edit to modify Mix mode'
                                  : 'Toggle Mix mode to assign multiple faculty members with one Primary'
                              }
                              className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold transition shrink-0 ${
                                isLocked
                                  ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                                  : allocEntry.isMix
                                  ? 'bg-[#085447] text-white border-[#085447] cursor-pointer'
                                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 cursor-pointer'
                              }`}
                            >
                              Mix
                            </button>
                          </div>

                          {allocEntry.isMix && selectedTeacherObjs.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {selectedTeacherObjs.map((tObj) => {
                                const isPrim =
                                  String(allocEntry.primaryTeacherId) === String(tObj.id);
                                return (
                                  <div
                                    key={`chip-${sub.basket_item_id}-${tObj.id}`}
                                    className={`inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-lg border text-[10.5px] font-semibold ${
                                      isPrim
                                        ? 'bg-teal-50 border-teal-300 text-teal-900'
                                        : 'bg-slate-50 border-slate-200 text-slate-700'
                                    }`}
                                  >
                                    <span>{tObj.name}</span>
                                    <button
                                      type="button"
                                      disabled={isLocked}
                                      onClick={() =>
                                        handleSetPrimaryTeacher(sub.basket_item_id, tObj.id)
                                      }
                                      className={`inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[9.5px] font-bold ${
                                        isPrim
                                          ? 'bg-[#085447] text-white'
                                          : 'bg-white border border-slate-200 text-slate-600'
                                      } ${
                                        isLocked
                                          ? 'opacity-70 cursor-not-allowed'
                                          : 'hover:border-teal-400 cursor-pointer'
                                      }`}
                                      title="Designate as Primary (Marks Entry)"
                                    >
                                      <Star className="w-2.5 h-2.5" />
                                      <span>{isPrim ? 'Primary' : 'Set Primary'}</span>
                                    </button>
                                    {!isLocked && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleFacultySelect(sub.basket_item_id, tObj.id)
                                        }
                                        className="p-0.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                                        title="Remove teacher"
                                      >
                                        <X className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </td>

                        {/* Status Column */}
                        <td className="py-2.5 px-2.5 text-right">
                          {assignedTeacher ? (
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
                        <td className="py-2.5 px-3 font-bold text-slate-900">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span>{a.subject_name}</span>
                            {(a.is_sharing || a.is_common || a.target_department_name) && (
                              <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[9px] font-extrabold uppercase">
                                Sharing
                                {a.target_department_name ? ` → ${a.target_department_name}` : ''}
                              </span>
                            )}
                          </div>
                        </td>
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
                            {a.is_mix && (
                              <span
                                className={`px-1.5 py-0.2 rounded text-[9px] font-bold ${
                                  a.is_primary
                                    ? 'bg-teal-50 text-teal-800 border border-teal-200'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {a.is_primary ? 'Primary' : 'Co-Teacher'}
                              </span>
                            )}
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