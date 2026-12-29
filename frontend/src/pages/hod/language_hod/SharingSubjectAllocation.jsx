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
  Pencil,
  Plus,
  Star,
  Send,
} from 'lucide-react';
import { hodService } from '../../../api/hodService';
import { useHodStream, useResolvedReadOnly } from '../../../context/HodStreamContext';

export default function SharingSubjectAllocation({
  streamCode = '',
  streamLabel = '',
  courseId = null,
  initialBatch = '',
  initialSemester = '',
  initialScheme = '',
  isPrincipalReadOnly = false,
  readOnly = false,
  canEdit = true,
  onCommonSubjectsUpdated = null,
}) {
  const isReadOnlyMode = useResolvedReadOnly({ readOnly, isPrincipalReadOnly, canEdit });
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { activeStream, activeCourse, streamLabel: ctxStreamLabel } = useHodStream();
  const resolvedStreamCode = streamCode || activeStream || '';
  const resolvedCourseId = courseId || activeCourse?.id || null;
  const resolvedStreamLabel = streamLabel || ctxStreamLabel || '';

  const initialBatchParam = initialBatch || searchParams.get('batch') || '';
  const initialSemParam = initialSemester
    ? Number(initialSemester)
    : searchParams.get('semester')
    ? Number(searchParams.get('semester'))
    : '';
  const initialSchemeParam = initialScheme || searchParams.get('scheme') || '';

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [routingItemId, setRoutingItemId] = useState(null);
  const [isEditing, setIsEditing] = useState(!isReadOnlyMode);
  const [toast, setToast] = useState(null);

  const showToast = useCallback((type, title, message) => {
    setToast({ type, title, message });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  const [departmentInfo, setDepartmentInfo] = useState({ name: '', code: '', id: null });
  const [adminGovernanceBatches, setAdminGovernanceBatches] = useState([]);
  const [allCollegeBaskets, setAllCollegeBaskets] = useState([]);
  const [savedStructure, setSavedStructure] = useState({
    admission_batches: [],
    curriculum_schemes: [],
    active_academic_year: '',
  });

  const [selectedBatch, setSelectedBatch] = useState(initialBatchParam);
  const [selectedSemester, setSelectedSemester] = useState(initialSemParam);
  const [selectedScheme, setSelectedScheme] = useState(initialSchemeParam);

  const [activeBasket, setActiveBasket] = useState(null);
  const [activeCourses, setActiveCourses] = useState([]);

  // Map of basket_item_id -> {
  //   isSharing: boolean,
  //   entries: Array<{ rowKey: string, teacherId: string, targetDeptId: string }>
  // }
  const [sharingAssignments, setSharingAssignments] = useState({});
  const [savedSnapshot, setSavedSnapshot] = useState({});

  const [facultyList, setFacultyList] = useState([]);
  const [crossFacultyList, setCrossFacultyList] = useState([]);
  const [departmentsList, setDepartmentsList] = useState([]);
  const [dropdownTab, setDropdownTab] = useState('OWN_DEPT');
  const [selectedExternalDept, setSelectedExternalDept] = useState('ALL');
  const [openPickerTarget, setOpenPickerTarget] = useState(null); // { basketItemId, rowKey }
  const [dropdownPos, setDropdownPos] = useState(null);
  const [facultySearchQuery, setFacultySearchQuery] = useState('');
  const dropdownRef = useRef(null);
  const triggerRefs = useRef({});

  const [viewMode, setViewMode] = useState('WORKSPACE');
  const [allAllocationsList, setAllAllocationsList] = useState([]);
  const [allocationFilterSem, setAllocationFilterSem] = useState('ALL');
  const [isCommonMode, setIsCommonMode] = useState(false);
  const [selectedCommonIds, setSelectedCommonIds] = useState([]);
  const [savingCommon, setSavingCommon] = useState(false);

  const closePicker = useCallback(() => {
    setOpenPickerTarget(null);
    setDropdownPos(null);
    setFacultySearchQuery('');
  }, []);

  const computePos = useCallback((el) => {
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
    function handleOutside(e) {
      const targetKey = openPickerTarget
        ? `${openPickerTarget.basketItemId}:${openPickerTarget.rowKey}`
        : null;
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target) &&
        !(targetKey && triggerRefs.current[targetKey]?.contains(e.target))
      ) {
        closePicker();
      }
    }
    function handleScrollOrResize(e) {
      if (!openPickerTarget) return;
      if (dropdownRef.current && e?.target && dropdownRef.current.contains(e.target)) {
        return;
      }
      const targetKey = `${openPickerTarget.basketItemId}:${openPickerTarget.rowKey}`;
      const nextPos = computePos(triggerRefs.current[targetKey]);
      if (nextPos) setDropdownPos(nextPos);
    }
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [openPickerTarget, closePicker, computePos]);

  const getInitials = (name) => {
    if (!name) return 'TR';
    const clean = name.replace(/^(Dr\.|Mr\.|Ms\.|Prof\.|Mrs\.)\s+/i, '').trim();
    const parts = clean.split(' ').filter(Boolean);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  };

  const getBadgeStyle = (type) => {
    const t = (type || '').toUpperCase();
    if (t === 'MDC') return 'bg-orange-100 text-orange-800 border-orange-200';
    if (t.includes('MINOR')) return 'bg-blue-100 text-blue-800 border-blue-200';
    if (t === 'AEC' || t === 'LANGUAGE') return 'bg-rose-100 text-rose-800 border-rose-200';
    return 'bg-emerald-100 text-emerald-800 border-emerald-200';
  };

  const loadInitialData = useCallback(async () => {
    try {
      setLoading(true);
      const streamParams = {
        ...(resolvedCourseId ? { course_id: resolvedCourseId } : {}),
        ...(resolvedStreamCode ? { stream: resolvedStreamCode } : {}),
      };
      const [structureRes, govBatches, basketsList, teachersRes, crossTeachersRes, deptsRes] =
        await Promise.all([
          hodService.getSavedStructure(streamParams).catch(() => null),
          hodService.getHodEnabledGovernance().catch(() => []),
          hodService.getCourseBaskets({ is_active: true, ...streamParams }).catch(() => []),
          hodService.getFacultyProfiles().catch(() => []),
          hodService.getCrossDepartmentFaculty().catch(() => []),
          hodService.getDepartmentsList().catch(() => []),
        ]);

      const normGov = Array.isArray(govBatches) ? govBatches : [];
      const normBaskets = Array.isArray(basketsList) ? basketsList : [];

      setAdminGovernanceBatches(normGov);
      setAllCollegeBaskets(normBaskets);
      if (structureRes?.department) setDepartmentInfo(structureRes.department);

      const batchSet = new Set();
      normGov.forEach((g) => g?.name && batchSet.add(g.name));
      (structureRes?.admission_batches || []).forEach((b) => b && batchSet.add(b));
      normBaskets.forEach((b) => {
        const bName = b.admission_batch || b.academic_year_name;
        if (bName && bName !== 'College Level') batchSet.add(bName);
      });

      const batches = Array.from(batchSet);
      const schemes = Array.isArray(structureRes?.curriculum_schemes)
        ? structureRes.curriculum_schemes
        : [];

      setSavedStructure({
        admission_batches: batches,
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
      setFacultyList(
        rawTeachers.map((t) => {
          const u = typeof t.user === 'object' && t.user !== null ? t.user : {};
          const fullName =
            t.full_name ||
            t.name ||
            `${u.first_name || ''} ${u.last_name || ''}`.trim() ||
            u.username ||
            t.username ||
            `Teacher #${t.id}`;
          return {
            id: t.id,
            name: fullName,
            initials: getInitials(fullName),
            designation: t.designation || 'Assistant Professor',
            department: t.department?.name || t.department_name || currentDeptName,
            active_subjects_count: t.active_subjects_count || 0,
          };
        })
      );

      const rawCross = Array.isArray(crossTeachersRes)
        ? crossTeachersRes
        : crossTeachersRes?.results || [];
      setCrossFacultyList(
        rawCross.map((t) => {
          const rawName = t.raw_name || t.name || 'Faculty Member';
          return {
            id: t.id,
            name: rawName,
            initials: getInitials(rawName),
            designation: t.designation || 'Faculty Member',
            department: t.department_name || t.department?.name || '',
            department_id: t.department_id,
            department_code: t.department_code,
            active_subjects_count: t.active_subjects_count || 0,
          };
        })
      );
      setDepartmentsList(Array.isArray(deptsRes) ? deptsRes : []);
    } catch {
      showToast('error', 'Load Error', 'Unable to load faculty directory.');
    } finally {
      setLoading(false);
    }
  }, [showToast, resolvedCourseId, resolvedStreamCode]);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  const availableSemestersForBatch = useMemo(() => {
    const semSet = new Set();
    if (!selectedBatch) {
      adminGovernanceBatches.forEach((g) => {
        if (Array.isArray(g?.enabled_semesters)) {
          g.enabled_semesters.forEach((s) => semSet.add(Number(s)));
        }
      });
      allCollegeBaskets.forEach((b) => b.semester_number && semSet.add(Number(b.semester_number)));
      return Array.from(semSet).sort((a, b) => a - b);
    }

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

  const combinedFacultyPool = useMemo(
    () => [...facultyList, ...crossFacultyList],
    [facultyList, crossFacultyList]
  );

  // Build target options splitting multi-stream departments (e.g., BA Comm. English vs BA Literature)
  const targetOptions = useMemo(() => {
    const opts = [];
    (departmentsList || []).forEach((d) => {
      const streams = Array.isArray(d.streams) ? d.streams : [];
      if (streams.length > 1) {
        streams.forEach((st) => {
          opts.push({
            key: `${d.id}:${st.course_id}`,
            targetDeptId: String(d.id),
            targetCourseId: String(st.course_id),
            label: st.label || st.course_name || st.course_code || d.code || d.name,
          });
        });
      } else {
        opts.push({
          key: `${d.id}:`,
          targetDeptId: String(d.id),
          targetCourseId: '',
          label: d.code || d.name,
        });
      }
    });
    return opts;
  }, [departmentsList]);

  useEffect(() => {
    setIsCommonMode(false);
    setSelectedCommonIds(
      activeCourses
        .filter((c) => Boolean(c.is_common || c.is_common_subject))
        .map((c) => String(c.basket_item_id))
    );
  }, [activeBasket?.id, activeCourses]);

  const fetchCohortCourses = useCallback(async () => {
    if (!selectedBatch || !selectedSemester) {
      setActiveBasket(null);
      setActiveCourses([]);
      setSharingAssignments({});
      setSavedSnapshot({});
      setIsEditing(true);
      return;
    }

    try {
      setLoading(true);
      closePicker();
      setActiveCourses([]);
      setSharingAssignments({});
      setSavedSnapshot({});

      const res = await hodService.getBasketByContext({
        semester: selectedSemester,
        admission_batch: selectedBatch,
        scheme: selectedScheme,
        ...(resolvedCourseId ? { course_id: resolvedCourseId } : {}),
        ...(resolvedStreamCode ? { stream: resolvedStreamCode } : {}),
      });

      const rawItems = Array.isArray(res?.allocated_subjects)
        ? res.allocated_subjects
        : (res?.subjects || res?.items || []).filter((it) => Boolean(it.is_active));

      if (res?.id && rawItems.length > 0) {
        setActiveBasket(res);
        const items = rawItems.map((it) => {
          const assignedTeachers = Array.isArray(it.assigned_teachers)
            ? it.assigned_teachers
            : [];
          return {
            basket_item_id: it.basket_item_id || it.id,
            code: it.code || it.subject_code,
            name: it.name || it.subject_name,
            paper_type: String(it.paper_type || it.subject_type || 'CORE').toUpperCase(),
            credits: parseInt(it.credits, 10) || 4,
            is_common: Boolean(it.is_common || it.is_common_subject),
            assigned_teacher_id: it.assigned_teacher_id || null,
            assigned_teachers: assignedTeachers,
            is_sharing: Boolean(
              it.is_sharing ||
                assignedTeachers.some((t) => Boolean(t.is_sharing || t.target_department_id))
            ),
            approval_status: it.approval_status || null,
          };
        });
        setActiveCourses(items);

        const initialMap = {};
        const basketHasCommon = Boolean(res?.has_common_subjects);
        items.forEach((item, idx) => {
          if (item.assigned_teachers.length > 0) {
            const hasSharing = Boolean(
              item.is_sharing || item.assigned_teachers.some((t) => Boolean(t.target_department_id))
            );
            const isMixMode = Boolean(!hasSharing && (item.is_mix || item.assigned_teachers.length > 1));
            const primaryT = item.assigned_teachers.find((t) => t.is_primary) || item.assigned_teachers[0];
            initialMap[item.basket_item_id] = {
              isSharing: hasSharing,
              isMix: isMixMode,
              primaryTeacherId: isMixMode && primaryT?.teacher_id ? String(primaryT.teacher_id) : '',
              routeForApproval: Boolean(resolvedStreamCode === 'LITERATURE' && item.approval_status === 'PENDING' && !hasSharing),
              entries: item.assigned_teachers.map((t, tIdx) => ({
                rowKey: `${item.basket_item_id}-${tIdx}`,
                teacherId: t.teacher_id ? String(t.teacher_id) : '',
                targetDeptId: t.target_department_id ? String(t.target_department_id) : '',
                targetCourseId: t.target_course_id ? String(t.target_course_id) : '',
                approvalStatus: t.approval_status || 'APPROVED',
              })),
            };
          } else if (item.assigned_teacher_id) {
            initialMap[item.basket_item_id] = {
              isSharing: Boolean(item.is_sharing),
              isMix: false,
              primaryTeacherId: String(item.assigned_teacher_id),
              routeForApproval: Boolean(resolvedStreamCode === 'LITERATURE' && item.approval_status === 'PENDING' && !item.is_sharing),
              entries: [
                {
                  rowKey: `${item.basket_item_id}-0`,
                  teacherId: String(item.assigned_teacher_id),
                  targetDeptId: '',
                  targetCourseId: '',
                  approvalStatus: item.approval_status || 'APPROVED',
                },
              ],
            };
          } else {
            initialMap[item.basket_item_id] = {
              isSharing: Boolean(basketHasCommon && item.is_common),
              isMix: false,
              primaryTeacherId: '',
              routeForApproval: false,
              entries: [
                {
                  rowKey: `${item.basket_item_id}-init-${idx}`,
                  teacherId: '',
                  targetDeptId: '',
                  targetCourseId: '',
                  approvalStatus: null,
                },
              ],
            };
          }
        });
        setSharingAssignments(initialMap);
        setSavedSnapshot(initialMap);

        const allDone =
          items.length > 0 &&
          items.every((c) => {
            const entries = initialMap[c.basket_item_id]?.entries || [];
            return entries.length > 0 && entries.every((e) => Boolean(e.teacherId));
          });
        setIsEditing(isReadOnlyMode ? false : !allDone);
      } else {
        setActiveBasket(res?.id ? res : null);
        setActiveCourses([]);
        setIsEditing(!isReadOnlyMode);
      }
    } finally {
      setLoading(false);
    }
  }, [selectedBatch, selectedSemester, selectedScheme, resolvedStreamCode, resolvedCourseId, closePicker]);

  useEffect(() => {
    fetchCohortCourses();
  }, [fetchCohortCourses]);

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
        ...(resolvedCourseId ? { course_id: resolvedCourseId } : {}),
        ...(resolvedStreamCode ? { stream: resolvedStreamCode } : {}),
      });
      setIsCommonMode(false);
      showToast(
        'success',
        'Common Subjects Updated',
        hasAny
          ? `Sharing enabled for ${selectedCommonIds.length} selected subject(s).`
          : 'Common sharing disabled for all subjects in this semester.'
      );
      await fetchCohortCourses();
      if (typeof onCommonSubjectsUpdated === 'function') {
        await onCommonSubjectsUpdated();
      }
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

  const serializeCourseState = (stateObj) => {
    if (!stateObj) return '';
    const normEntries = (stateObj.entries || [])
      .filter((e) => e.teacherId || e.targetDeptId)
      .map((e) => `${e.teacherId || ''}:${e.targetDeptId || ''}:${e.targetCourseId || ''}`)
      .sort()
      .join(',');
    const modeTag = stateObj.isSharing ? 'SHARE' : stateObj.isMix ? `MIX:${stateObj.primaryTeacherId || ''}` : 'SINGLE';
    return `${modeTag}|${stateObj.routeForApproval ? 'ROUTE' : 'DIRECT'}|${normEntries}`;
  };

  const isCourseStateValid = (stateObj) => {
    const entries = stateObj?.entries || [];
    if (entries.length === 0 || !entries.every((e) => Boolean(e.teacherId))) return false;
    if (stateObj?.isMix && !stateObj?.isSharing) {
      const ids = entries.map((e) => String(e.teacherId));
      const uniqueIds = new Set(ids);
      if (uniqueIds.size < 2 || ids.length < 2) return false;
      if (!stateObj.primaryTeacherId || !uniqueIds.has(String(stateObj.primaryTeacherId))) return false;
    }
    return true;
  };

  const assignedCount = useMemo(
    () => activeCourses.filter((c) => isCourseStateValid(sharingAssignments[c.basket_item_id])).length,
    [activeCourses, sharingAssignments]
  );

  const isAllAssigned = activeCourses.length > 0 && assignedCount === activeCourses.length;

  const hasUnsavedChanges = useMemo(
    () =>
      activeCourses.some(
        (c) =>
          serializeCourseState(sharingAssignments[c.basket_item_id]) !==
          serializeCourseState(savedSnapshot[c.basket_item_id])
      ),
    [activeCourses, sharingAssignments, savedSnapshot]
  );

  const isSaveDisabled = saving || !isAllAssigned || !isEditing || !hasUnsavedChanges;

  const handleOpenPicker = (e, basketItemId, rowKey) => {
    if (!isEditing) return;
    if (
      openPickerTarget?.basketItemId === basketItemId &&
      openPickerTarget?.rowKey === rowKey
    ) {
      closePicker();
      return;
    }
    const key = `${basketItemId}:${rowKey}`;
    const nextPos = computePos(triggerRefs.current[key] || e.currentTarget);
    if (!nextPos) return;
    setDropdownPos(nextPos);
    setOpenPickerTarget({ basketItemId, rowKey });
    setFacultySearchQuery('');
  };

  const handleToggleRouteApproval = (basketItemId) => {
    if (!isEditing) return;
    setSharingAssignments((prev) => {
      const cur = prev[basketItemId] || { isSharing: false, isMix: false, primaryTeacherId: '', routeForApproval: false, entries: [] };
      return {
        ...prev,
        [basketItemId]: { ...cur, routeForApproval: !cur.routeForApproval },
      };
    });
  };

  const handleToggleSharing = (basketItemId, sharingAllowed) => {
    if (!isEditing || !sharingAllowed) return;
    setSharingAssignments((prev) => {
      const cur = prev[basketItemId] || {
        isSharing: false,
        isMix: false,
        primaryTeacherId: '',
        entries: [{ rowKey: `${basketItemId}-0`, teacherId: '', targetDeptId: '' }],
      };
      if (cur.isSharing) {
        const first = cur.entries[0] || {
          rowKey: `${basketItemId}-0`,
          teacherId: '',
          targetDeptId: '',
          targetCourseId: '',
        };
        return {
          ...prev,
          [basketItemId]: {
            ...cur,
            isSharing: false,
            isMix: false,
            primaryTeacherId: first.teacherId || '',
            entries: [{ ...first, targetDeptId: '', targetCourseId: '', rowKey: `${basketItemId}-0` }],
          },
        };
      }
      return {
        ...prev,
        [basketItemId]: {
          ...cur,
          isSharing: true,
          isMix: false,
          primaryTeacherId: '',
          entries: cur.entries.length > 0 ? cur.entries : [{ rowKey: `${basketItemId}-0`, teacherId: '', targetDeptId: '', targetCourseId: '' }],
        },
      };
    });
  };

  const handleToggleMix = (basketItemId) => {
    if (!isEditing) return;
    setSharingAssignments((prev) => {
      const cur = prev[basketItemId] || {
        isSharing: false,
        isMix: false,
        primaryTeacherId: '',
        entries: [{ rowKey: `${basketItemId}-0`, teacherId: '', targetDeptId: '' }],
      };
      if (cur.isMix) {
        const chosenId =
          cur.primaryTeacherId ||
          cur.entries.find((e) => e.teacherId)?.teacherId ||
          '';
        return {
          ...prev,
          [basketItemId]: {
            ...cur,
            isMix: false,
            isSharing: false,
            primaryTeacherId: chosenId,
            entries: [
              {
                rowKey: `${basketItemId}-0`,
                teacherId: chosenId,
                targetDeptId: '',
                targetCourseId: '',
                approvalStatus: cur.entries[0]?.approvalStatus || null,
              },
            ],
          },
        };
      }
      const existing = (cur.entries || []).map((e, i) => ({
        ...e,
        rowKey: e.rowKey || `${basketItemId}-${i}`,
        targetDeptId: '',
        targetCourseId: '',
      }));
      while (existing.length < 2) {
        existing.push({
          rowKey: `${basketItemId}-mix-${Date.now()}-${existing.length}`,
          teacherId: '',
          targetDeptId: '',
          targetCourseId: '',
          approvalStatus: null,
        });
      }
      const firstId = existing.find((e) => e.teacherId)?.teacherId || '';
      return {
        ...prev,
        [basketItemId]: {
          ...cur,
          isMix: true,
          isSharing: false,
          primaryTeacherId: cur.primaryTeacherId || firstId,
          entries: existing,
        },
      };
    });
  };

  const handleSelectMixPrimary = (basketItemId, teacherId) => {
    if (!isEditing) return;
    setSharingAssignments((prev) => {
      const cur = prev[basketItemId];
      if (!cur) return prev;
      return {
        ...prev,
        [basketItemId]: { ...cur, primaryTeacherId: String(teacherId) },
      };
    });
  };

  const handleAddFacultyDepartmentRow = (basketItemId) => {
    if (!isEditing) return;
    setSharingAssignments((prev) => {
      const cur = prev[basketItemId] || { isSharing: false, isMix: false, entries: [] };
      const newKey = `${basketItemId}-${Date.now()}-${cur.entries.length}`;
      return {
        ...prev,
        [basketItemId]: {
          ...cur,
          entries: [...cur.entries, { rowKey: newKey, teacherId: '', targetDeptId: '', targetCourseId: '' }],
        },
      };
    });
  };

  const handleRemoveFacultyDepartmentRow = (basketItemId, rowKey) => {
    if (!isEditing) return;
    setSharingAssignments((prev) => {
      const cur = prev[basketItemId] || { isSharing: true, entries: [] };
      const filtered = cur.entries.filter((r) => r.rowKey !== rowKey);
      return {
        ...prev,
        [basketItemId]: {
          ...cur,
          entries:
            filtered.length > 0
              ? filtered
              : [{ rowKey: `${basketItemId}-0`, teacherId: '', targetDeptId: '' }],
        },
      };
    });
  };

  const handleSelectTeacherForRow = (basketItemId, rowKey, teacherId) => {
    if (!isEditing) return;
    setSharingAssignments((prev) => {
      const cur = prev[basketItemId] || { isSharing: false, isMix: false, entries: [] };
      const nextEntries = cur.entries.map((r) =>
        r.rowKey === rowKey ? { ...r, teacherId: String(teacherId), approvalStatus: null } : r
      );
      const nextPrimary =
        cur.isMix && (!cur.primaryTeacherId || !nextEntries.some((e) => String(e.teacherId) === String(cur.primaryTeacherId)))
          ? String(teacherId)
          : cur.primaryTeacherId;
      return {
        ...prev,
        [basketItemId]: { ...cur, primaryTeacherId: nextPrimary, entries: nextEntries },
      };
    });
    closePicker();
  };

  const handleSelectDeptForRow = (basketItemId, rowKey, targetKey) => {
    if (!isEditing) return;
    const raw = String(targetKey || '');
    const [deptPart, coursePart] = raw.includes(':') ? raw.split(':') : [raw, ''];
    setSharingAssignments((prev) => {
      const cur = prev[basketItemId] || { isSharing: true, entries: [] };
      const nextEntries = cur.entries.map((r) =>
        r.rowKey === rowKey
          ? {
              ...r,
              targetDeptId: deptPart || '',
              targetCourseId: coursePart || '',
              approvalStatus: null,
            }
          : r
      );
      return {
        ...prev,
        [basketItemId]: { ...cur, entries: nextEntries },
      };
    });
  };

  const buildAllocationsPayload = () =>
    activeCourses.map((c) => {
      const state = sharingAssignments[c.basket_item_id];
      const validEntries = (state?.entries || []).filter((e) => Boolean(e.teacherId));
      const teacherIds = validEntries.map((e) => Number(e.teacherId));
      const deptMappings = validEntries.map((e) => ({
        teacher_id: Number(e.teacherId),
        target_department_id: e.targetDeptId ? Number(e.targetDeptId) : null,
        target_course_id: e.targetCourseId ? Number(e.targetCourseId) : null,
      }));
      const isSharingMode = Boolean(state?.isSharing);
      const isMixMode = Boolean(!isSharingMode && (state?.isMix || teacherIds.length > 1));
      const routeApproval = Boolean(
        resolvedStreamCode === 'LITERATURE' && state?.routeForApproval && !isSharingMode
      );

      if (isSharingMode) {
        return {
          course_basket_item_id: c.basket_item_id,
          is_sharing: true,
          is_mix: teacherIds.length > 1,
          ...(resolvedStreamCode === 'LITERATURE' ? { source_stream: 'COMM_ENGLISH' } : {}),
          teacher_id: teacherIds[0],
          teacher_ids: teacherIds,
          department_mappings: deptMappings.map((dm) => ({
            ...dm,
            ...(resolvedStreamCode === 'LITERATURE' ? { source_stream: 'COMM_ENGLISH' } : {}),
          })),
        };
      }

      if (isMixMode) {
        return {
          course_basket_item_id: c.basket_item_id,
          is_sharing: false,
          is_mix: true,
          primary_teacher_id: state?.primaryTeacherId ? Number(state.primaryTeacherId) : teacherIds[0],
          teacher_id: teacherIds[0],
          teacher_ids: teacherIds,
          ...(resolvedStreamCode === 'LITERATURE' ? { source_stream: 'COMM_ENGLISH' } : {}),
          ...(routeApproval ? { route_for_approval: true } : {}),
        };
      }

      return {
        course_basket_item_id: c.basket_item_id,
        is_sharing: false,
        is_mix: false,
        primary_teacher_id: teacherIds[0],
        teacher_id: teacherIds[0],
        teacher_ids: teacherIds,
        ...(resolvedStreamCode === 'LITERATURE' ? { source_stream: 'COMM_ENGLISH' } : {}),
        ...(routeApproval ? { route_for_approval: true } : {}),
      };
    });

  const handleSaveSharingAllocations = async () => {
    if (isSaveDisabled) return;
    if (!activeBasket?.academic_class_id) {
      showToast('error', 'Missing Context', 'Please re-select batch and semester.');
      return;
    }

    const allocationsPayload = buildAllocationsPayload();

    try {
      setSaving(true);
      closePicker();
      await hodService.saveBulkAllocations({
        academic_class_id: activeBasket.academic_class_id,
        semester_number: selectedSemester,
        overwrite: true,
        defer_approval: true,
        ...(resolvedStreamCode ? { stream: resolvedStreamCode } : {}),
        allocations: allocationsPayload,
      });
      setSavedSnapshot({ ...sharingAssignments });
      setIsEditing(false);
      showToast(
        'success',
        'Saved',
        `Faculty allocations saved for Semester ${selectedSemester} (${selectedBatch}). Click "Route Approval" on any cross-department/shared row when ready to send for approval.`
      );
      await fetchCohortCourses();
    } catch (err) {
      const resData = err?.response?.data;
      showToast(
        'error',
        'Save Failed',
        resData?.detail ||
          (Array.isArray(resData?.non_field_errors) ? resData.non_field_errors.join(' ') : '') ||
          'Could not save faculty allocations.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRouteApprovalRow = async (sub) => {
    if (!activeBasket?.academic_class_id || routingItemId) return;
    const state = sharingAssignments[sub.basket_item_id];
    if (!isCourseStateValid(state)) {
      showToast('error', 'Assign Faculty First', `Complete faculty selection for ${sub.code} before routing for approval.`);
      return;
    }

    try {
      setRoutingItemId(sub.basket_item_id);
      if (hasUnsavedChanges && isAllAssigned) {
        await hodService.saveBulkAllocations({
          academic_class_id: activeBasket.academic_class_id,
          semester_number: selectedSemester,
          overwrite: true,
          defer_approval: true,
          ...(resolvedStreamCode ? { stream: resolvedStreamCode } : {}),
          allocations: buildAllocationsPayload(),
        });
      }
      const res = await hodService.routeAllocationApproval({
        academic_class_id: activeBasket.academic_class_id,
        course_basket_item_id: sub.basket_item_id,
      });
      window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
      showToast(
        'success',
        'Approval Routed',
        res?.message || `Approval request for ${sub.code} sent to Pending Approvals.`
      );
      await fetchCohortCourses();
    } catch (err) {
      showToast(
        'error',
        'Route Failed',
        err?.response?.data?.detail || 'Save allocations first before routing for approval.'
      );
    } finally {
      setRoutingItemId(null);
    }
  };

  const openAllAllocations = async () => {
    try {
      closePicker();
      setLoading(true);
      const data = await hodService.getAllAllocations({
        ...(resolvedCourseId ? { course_id: resolvedCourseId } : {}),
        ...(resolvedStreamCode ? { stream: resolvedStreamCode } : {}),
      });
      setAllAllocationsList(Array.isArray(data) ? data : []);
      setViewMode('ALL_ALLOCATIONS');
    } finally {
      setLoading(false);
    }
  };

  const activePickerCourse = useMemo(
    () =>
      openPickerTarget
        ? activeCourses.find((c) => c.basket_item_id === openPickerTarget.basketItemId) || null
        : null,
    [openPickerTarget, activeCourses]
  );

  const activePickerRow = useMemo(() => {
    if (!openPickerTarget || !activePickerCourse) return null;
    const entries = sharingAssignments[activePickerCourse.basket_item_id]?.entries || [];
    return entries.find((e) => e.rowKey === openPickerTarget.rowKey) || null;
  }, [openPickerTarget, activePickerCourse, sharingAssignments]);

  const availableSemestersForHistory = useMemo(() => {
    const s = new Set(allAllocationsList.map((a) => Number(a.semester_number)).filter(Boolean));
    return Array.from(s).sort((a, b) => a - b);
  }, [allAllocationsList]);

  const otherDepartments = useMemo(
    () => departmentsList.filter((d) => String(d.id) !== String(departmentInfo?.id)),
    [departmentsList, departmentInfo?.id]
  );

  return (
    <div className="w-full max-w-[1450px] mx-auto space-y-4 pb-8 font-sans text-slate-800 relative">
      {toast && (
        <div
          className={`fixed top-5 right-5 z-[60] max-w-sm w-full rounded-2xl shadow-2xl border p-4 flex items-start gap-3 ${
            toast.type === 'success'
              ? 'bg-white border-emerald-200 text-slate-900'
              : toast.type === 'warning'
              ? 'bg-amber-50 border-amber-300 text-amber-950'
              : 'bg-rose-50 border-rose-300 text-rose-950'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          )}
          <div className="flex-1 min-w-0">
            <p className="text-xs font-black">{toast.title}</p>
            <p className="text-[11px] text-slate-600 mt-0.5">{toast.message}</p>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Faculty Picker Popover */}
      {openPickerTarget && activePickerCourse && activePickerRow && dropdownPos && (
        <div
          ref={dropdownRef}
          style={{
            position: 'fixed',
            top: `${dropdownPos.top}px`,
            left: `${dropdownPos.left}px`,
            width: `${dropdownPos.width}px`,
          }}
          className="bg-white border border-slate-200 rounded-2xl shadow-2xl z-50 p-2 space-y-1.5"
        >
          <div className="flex border-b border-slate-100 text-[11px] font-bold p-0.5 bg-slate-50 rounded-xl">
            <button
              type="button"
              onClick={() => setDropdownTab('OWN_DEPT')}
              className={`flex-1 py-1 px-2 rounded-lg flex items-center justify-center gap-1 cursor-pointer ${
                dropdownTab === 'OWN_DEPT'
                  ? 'bg-white text-teal-800 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Users className="w-3 h-3 text-teal-600" />
              <span>
                {resolvedStreamCode === 'LITERATURE'
                  ? `BA Comm. English Pool (${facultyList.length})`
                  : `Own Faculty (${facultyList.length})`}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setDropdownTab('CROSS_DEPT')}
              className={`flex-1 py-1 px-2 rounded-lg flex items-center justify-center gap-1 cursor-pointer ${
                dropdownTab === 'CROSS_DEPT'
                  ? 'bg-white text-purple-800 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Globe className="w-3 h-3 text-purple-600" />
              <span>Other Dept</span>
            </button>
          </div>

          {dropdownTab === 'CROSS_DEPT' && (
            <div className="px-1 pt-0.5">
              <select
                value={selectedExternalDept}
                onChange={(e) => setSelectedExternalDept(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl text-[11px] p-1.5 font-medium text-slate-700 outline-none"
              >
                <option value="ALL">All External Departments</option>
                {otherDepartments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="p-1.5 border-b border-slate-100 flex items-center gap-1.5 text-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              type="text"
              placeholder="Search faculty name..."
              value={facultySearchQuery}
              onChange={(e) => setFacultySearchQuery(e.target.value)}
              className="w-full bg-transparent outline-none text-xs text-slate-800"
              autoFocus
            />
          </div>

          <div className="max-h-48 overflow-y-auto overscroll-contain space-y-0.5 pt-1">
            {(dropdownTab === 'OWN_DEPT' ? facultyList : crossFacultyList)
              .filter((f) => {
                if (dropdownTab === 'CROSS_DEPT' && selectedExternalDept !== 'ALL') {
                  if (String(f.department_id) !== String(selectedExternalDept)) return false;
                }
                if (!facultySearchQuery.trim()) return true;
                return f.name.toLowerCase().includes(facultySearchQuery.toLowerCase());
              })
              .map((t) => {
                const isPicked = String(activePickerRow.teacherId) === String(t.id);
                return (
                  <div
                    key={t.id}
                    onClick={() =>
                      handleSelectTeacherForRow(
                        activePickerCourse.basket_item_id,
                        activePickerRow.rowKey,
                        t.id
                      )
                    }
                    className={`flex items-center justify-between gap-2 p-1.5 rounded-xl hover:bg-slate-50 cursor-pointer ${
                      isPicked ? 'bg-teal-50/70' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-6 h-6 rounded-full bg-[#9de0d8] text-teal-900 font-bold text-[10px] flex items-center justify-center shrink-0">
                        {t.initials}
                      </div>
                      <div className="min-w-0">
                        <p className="font-bold text-slate-800 text-xs truncate">{t.name}</p>
                        <p className="text-[10px] text-slate-400 truncate">{t.designation}</p>
                      </div>
                    </div>
                    {isPicked && <Check className="w-3.5 h-3.5 text-[#085447] shrink-0" />}
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/hod/course-basket')}
            className="p-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-slate-600 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <span className="text-[10px] font-bold text-teal-700 uppercase tracking-wider">
              Sharing Subject Allocation{resolvedStreamLabel ? ` · ${resolvedStreamLabel}` : ''}
            </span>
            <h2 className="text-xl font-black text-slate-900 tracking-tight">
              Subject Allocation
            </h2>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {viewMode === 'WORKSPACE' ? (
            <button
              type="button"
              onClick={openAllAllocations}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5 text-teal-700" />
              <span>View All Allocations</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setViewMode('WORKSPACE')}
              className="px-3.5 py-2 bg-[#107b70] text-white rounded-xl text-xs font-bold cursor-pointer"
            >
              &larr; Back to Workspace
            </button>
          )}
        </div>
      </div>

      {/* Cohort Selectors */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div>
          <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
            Department
          </label>
          <div className="mt-1 flex items-center gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold">
            <Building className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="truncate">{resolvedStreamLabel || departmentInfo.name || 'Department'}</span>
          </div>
        </div>

        <div>
          <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
            Student Batch
          </label>
          <div className="mt-1 flex items-center gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold">
            <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <select
              value={selectedBatch}
              onChange={(e) => {
                setSelectedBatch(e.target.value);
                setSelectedSemester('');
              }}
              className="bg-transparent w-full outline-none font-bold cursor-pointer"
            >
              <option value="">Select Batch</option>
              {savedStructure.admission_batches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
            Semester
          </label>
          <div className="mt-1 flex items-center gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold">
            <BookOpen className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <select
              value={selectedSemester}
              onChange={(e) =>
                setSelectedSemester(e.target.value ? Number(e.target.value) : '')
              }
              className="bg-transparent w-full outline-none font-bold cursor-pointer"
            >
              <option value="">Select Semester</option>
              {availableSemestersForBatch.map((s) => (
                <option key={s} value={s}>
                  Semester {s}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
            Scheme
          </label>
          <div className="mt-1 flex items-center px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold">
            <select
              value={selectedScheme}
              onChange={(e) => setSelectedScheme(e.target.value)}
              className="bg-transparent w-full outline-none font-bold cursor-pointer"
            >
              <option value="">Select Scheme</option>
              {savedStructure.curriculum_schemes.map((sch) => (
                <option key={sch} value={sch}>
                  {sch}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {viewMode === 'WORKSPACE' ? (
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-2xs space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-black text-slate-900">
                Active Course Package {selectedSemester ? `(Semester ${selectedSemester})` : ''}
              </h3>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                {assignedCount}/{activeCourses.length} Assigned
              </span>
            </div>

            {!isReadOnlyMode && (
            <div className="flex flex-wrap items-center gap-2">
              {selectedBatch && selectedSemester && !loading && activeBasket?.id && activeCourses.length > 0 && !isCommonMode && (
                <button
                  type="button"
                  onClick={handleOpenCommonMode}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-teal-50 text-teal-800 border border-teal-200 rounded-xl text-xs font-bold cursor-pointer"
                >
                  <Globe className="w-3.5 h-3.5 text-teal-700" />
                  <span>
                    Common{selectedCommonIds.length > 0 ? ` (${selectedCommonIds.length})` : ''}
                  </span>
                </button>
              )}

              {isCommonMode && (
                <>
                  <button
                    type="button"
                    disabled={savingCommon}
                    onClick={() => setIsCommonMode(false)}
                    className="px-3 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={savingCommon}
                    onClick={handleSaveCommonSubjects}
                    className="flex items-center gap-1.5 px-3.5 py-2 bg-[#085447] hover:bg-[#063f35] text-white rounded-xl text-xs font-bold cursor-pointer disabled:opacity-60"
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

              {!isCommonMode && !isEditing && activeCourses.length > 0 && (
                <button
                  type="button"
                  onClick={() => setIsEditing(true)}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5 text-teal-700" />
                  <span>Edit</span>
                </button>
              )}
              {!isCommonMode && (
                <button
                  type="button"
                  disabled={isSaveDisabled}
                  onClick={handleSaveSharingAllocations}
                  className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition ${
                    isSaveDisabled
                      ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                      : 'bg-[#107b70] hover:bg-[#0d685f] text-white cursor-pointer'
                  }`}
                >
                  {saving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>Save Faculty Allocation</span>
                </button>
              )}
            </div>
            )}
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

          <div className="px-3 py-2 rounded-xl bg-emerald-50/70 border border-emerald-200/80 text-[11px] text-emerald-950 flex items-center gap-2">
            <Info className="w-3.5 h-3.5 text-[#085447] shrink-0" />
            <span>
              <strong>Sharing</strong> is enabled only for courses marked in Common Subjects ({activeBasket?.has_common_subjects ? 'Yes' : 'No'}). Use <strong>Mix</strong> with a designated <strong>Primary</strong> teacher for multi-faculty co-teaching on non-common subjects. Cross-department/shared requests route only when you click <strong>Route Approval</strong>.
            </span>
          </div>

          {!selectedBatch || !selectedSemester ? (
            <div className="py-10 text-center text-slate-400 space-y-1.5 border border-dashed border-slate-200 rounded-2xl">
              <Layers className="w-7 h-7 text-slate-300 mx-auto" />
              <p className="text-xs font-bold text-slate-700">Select Batch &amp; Semester</p>
              <p className="text-[11px]">
                Choose a batch and semester above to assign or share faculty for subjects.
              </p>
            </div>
          ) : loading ? (
            <div className="py-12 text-center text-slate-400 text-xs">
              Loading course package...
            </div>
          ) : activeCourses.length === 0 ? (
            <div className="py-10 text-center text-slate-400 text-xs border border-dashed border-slate-200 rounded-2xl">
              No active courses found for this selection.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs min-w-[820px]">
                <thead>
                  <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100">
                    <th className="py-2 px-2.5 w-10">#</th>
                    <th className="py-2 px-3">COURSE DETAILS</th>
                    <th className="py-2 px-2.5">CODE</th>
                    <th className="py-2 px-2.5">CATEGORY</th>
                    <th className="py-2 px-2.5">CREDITS</th>
                    <th className="py-2 px-3 w-96">ASSIGNED / SHARING FACULTY</th>
                    <th className="py-2 px-2.5 text-right">STATUS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeCourses.map((sub, idx) => {
                    const state = sharingAssignments[sub.basket_item_id] || {
                      isSharing: false,
                      isMix: false,
                      primaryTeacherId: '',
                      entries: [{ rowKey: `${sub.basket_item_id}-0`, teacherId: '', targetDeptId: '' }],
                    };
                    const entries = state.entries || [];
                    const firstEntry = entries[0] || {
                      rowKey: `${sub.basket_item_id}-0`,
                      teacherId: '',
                      targetDeptId: '',
                    };
                    const firstTeacher = combinedFacultyPool.find(
                      (f) => String(f.id) === String(firstEntry.teacherId)
                    );
                    const isFirstOpen =
                      openPickerTarget?.basketItemId === sub.basket_item_id &&
                      openPickerTarget?.rowKey === firstEntry.rowKey;
                    const locked = isReadOnlyMode || !isEditing;
                    const sharingAllowed = Boolean(activeBasket?.has_common_subjects && sub.is_common);
                    const isAllRowTeachersSelected = isCourseStateValid(state);
                    const isChanged =
                      serializeCourseState(state) !==
                      serializeCourseState(savedSnapshot[sub.basket_item_id]);
                    const hasDraftOrRejected = entries.some(
                      (e) => e.approvalStatus === 'DRAFT' || e.approvalStatus === 'REJECTED'
                    );
                    const hasPendingApproval = entries.some((e) => e.approvalStatus === 'PENDING');
                    const isCrossDeptRow = entries.some(
                      (e) =>
                        (e.targetDeptId && String(e.targetDeptId) !== String(departmentInfo?.id)) ||
                        crossFacultyList.some((cf) => String(cf.id) === String(e.teacherId))
                    );
                    const canShowRouteBtn =
                      !isChanged &&
                      isAllRowTeachersSelected &&
                      (hasDraftOrRejected || (resolvedStreamCode === 'LITERATURE' && state.routeForApproval)) &&
                      (isCrossDeptRow || state.isSharing || resolvedStreamCode === 'LITERATURE');

                    return (
                      <tr key={sub.basket_item_id} className="hover:bg-slate-50/60 align-top">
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
                              className={`font-bold text-slate-900 ${isCommonMode ? 'cursor-pointer select-none' : ''}`}
                            >
                              {sub.name}
                            </p>
                            {(sub.is_common || state.isSharing) && (
                              <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[9px] font-extrabold uppercase">
                                COMMON · SHARING
                              </span>
                            )}
                            {state.isMix && !state.isSharing && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[9px] font-extrabold uppercase">
                                MIX + PRIMARY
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

                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-1.5">
                            <div
                              ref={(el) => {
                                triggerRefs.current[`${sub.basket_item_id}:${firstEntry.rowKey}`] =
                                  el;
                              }}
                              onClick={() => {
                                if (!locked && !state.isSharing && !state.isMix) {
                                  handleOpenPicker(
                                    { currentTarget: triggerRefs.current[`${sub.basket_item_id}:${firstEntry.rowKey}`] },
                                    sub.basket_item_id,
                                    firstEntry.rowKey
                                  );
                                }
                              }}
                              className={`flex-1 flex items-center justify-between px-3 py-1.5 rounded-xl border text-xs select-none ${
                                locked
                                  ? 'bg-slate-50 border-slate-200 text-slate-600 cursor-not-allowed'
                                  : state.isSharing || state.isMix
                                  ? 'bg-emerald-50/50 border-[#5ec0b5] text-slate-800'
                                  : firstTeacher
                                  ? 'bg-white border-[#5ec0b5] text-slate-800 cursor-pointer'
                                  : 'bg-white border-slate-200 text-slate-400 hover:border-slate-300 cursor-pointer'
                              }`}
                            >
                              <span className="truncate font-semibold text-slate-800">
                                {state.isSharing
                                  ? 'Shared / Sharing Faculty'
                                  : state.isMix
                                  ? `${entries.filter((e) => e.teacherId).length} Faculty (Mix)`
                                  : firstTeacher?.name || 'Select faculty member...'}
                              </span>
                              {locked ? (
                                <Lock className="w-3 h-3 text-slate-400 shrink-0" />
                              ) : !state.isSharing && !state.isMix ? (
                                <ChevronDown
                                  className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                                    isFirstOpen ? 'rotate-180' : ''
                                  }`}
                                />
                              ) : null}
                            </div>

                            <button
                              type="button"
                              disabled={locked}
                              onClick={() => handleToggleMix(sub.basket_item_id)}
                              title="Enable Mix co-teaching with designated Primary teacher"
                              className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold transition shrink-0 ${
                                locked
                                  ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                                  : state.isMix
                                  ? 'bg-indigo-700 text-white border-indigo-700 cursor-pointer'
                                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 cursor-pointer'
                              }`}
                            >
                              Mix
                            </button>

                            <button
                              type="button"
                              disabled={locked || !sharingAllowed}
                              onClick={() => handleToggleSharing(sub.basket_item_id, sharingAllowed)}
                              title={
                                sharingAllowed
                                  ? 'Map multiple departments for this common subject'
                                  : 'Disabled: mark this subject under Common Subjects (Yes) in Department Basket to enable Sharing'
                              }
                              className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold transition shrink-0 ${
                                locked || !sharingAllowed
                                  ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                                  : state.isSharing
                                  ? 'bg-[#085447] text-white border-[#085447] cursor-pointer'
                                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 cursor-pointer'
                              }`}
                            >
                              Sharing
                            </button>
                          </div>

                          {/* Mix Multi-Faculty + Strict Primary Selection Rows */}
                          {state.isMix && !state.isSharing && (
                            <div className="mt-2 space-y-1.5">
                              {entries.map((row) => {
                                const rowTeacher = combinedFacultyPool.find(
                                  (f) => String(f.id) === String(row.teacherId)
                                );
                                const isPrimarySelected =
                                  Boolean(row.teacherId) &&
                                  String(state.primaryTeacherId) === String(row.teacherId);
                                const refKey = `${sub.basket_item_id}:${row.rowKey}`;
                                return (
                                  <div
                                    key={row.rowKey}
                                    className="flex items-center gap-1.5 bg-slate-50 border border-slate-200/90 rounded-xl p-1.5"
                                  >
                                    <button
                                      type="button"
                                      disabled={locked}
                                      ref={(el) => {
                                        triggerRefs.current[refKey] = el;
                                      }}
                                      onClick={(e) =>
                                        handleOpenPicker(e, sub.basket_item_id, row.rowKey)
                                      }
                                      className="flex-1 min-w-0 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-left text-[11px] font-semibold text-slate-800 flex items-center justify-between gap-1 cursor-pointer disabled:opacity-60"
                                    >
                                      <span className="truncate">
                                        {rowTeacher?.name || 'Choose co-teacher...'}
                                      </span>
                                      <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
                                    </button>

                                    <button
                                      type="button"
                                      disabled={locked || !row.teacherId}
                                      onClick={() => handleSelectMixPrimary(sub.basket_item_id, row.teacherId)}
                                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10.5px] font-bold transition shrink-0 ${
                                        isPrimarySelected
                                          ? 'bg-[#085447] text-white border-[#085447]'
                                          : 'bg-white text-slate-600 border-slate-200 hover:bg-emerald-50'
                                      } disabled:opacity-50 cursor-pointer`}
                                      title="Designate as Primary teacher for marks entry"
                                    >
                                      <Star className={`w-3 h-3 ${isPrimarySelected ? 'fill-amber-300 text-amber-300' : ''}`} />
                                      <span>{isPrimarySelected ? 'Primary' : 'Set Primary'}</span>
                                    </button>

                                    {!locked && entries.length > 2 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleRemoveFacultyDepartmentRow(
                                            sub.basket_item_id,
                                            row.rowKey
                                          )
                                        }
                                        className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                        title="Remove co-teacher"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                              {!locked && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleAddFacultyDepartmentRow(sub.basket_item_id)
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-indigo-50 border border-slate-200 text-[11px] font-bold text-slate-700 transition cursor-pointer"
                                >
                                  <Plus className="w-3 h-3 text-indigo-700" />
                                  <span>Add Co-Teacher</span>
                                </button>
                              )}
                            </div>
                          )}

                          {/* Per-Faculty + Department Mapping Rows when Sharing is active */}
                          {state.isSharing && (
                            <div className="mt-2 space-y-1.5">
                              {entries.map((row) => {
                                const rowTeacher = combinedFacultyPool.find(
                                  (f) => String(f.id) === String(row.teacherId)
                                );
                                const refKey = `${sub.basket_item_id}:${row.rowKey}`;
                                const currentTargetKey = row.targetDeptId
                                  ? `${row.targetDeptId}:${row.targetCourseId || ''}`
                                  : '';
                                const usedTargetKeys = new Set(
                                  entries
                                    .filter((other) => other.rowKey !== row.rowKey && other.targetDeptId)
                                    .map((other) => `${other.targetDeptId}:${other.targetCourseId || ''}`)
                                );
                                const availableTargetOptions = targetOptions.filter(
                                  (opt) => opt.key === currentTargetKey || !usedTargetKeys.has(opt.key)
                                );
                                const hasLegacyGenericSelection =
                                  Boolean(row.targetDeptId) &&
                                  !targetOptions.some((opt) => opt.key === currentTargetKey);
                                const legacyDeptObj = hasLegacyGenericSelection
                                  ? departmentsList.find((d) => String(d.id) === String(row.targetDeptId))
                                  : null;
                                return (
                                  <div
                                    key={row.rowKey}
                                    className="flex items-center gap-1.5 bg-slate-50 border border-slate-200/90 rounded-xl p-1.5"
                                  >
                                    <button
                                      type="button"
                                      disabled={locked}
                                      ref={(el) => {
                                        triggerRefs.current[refKey] = el;
                                      }}
                                      onClick={(e) =>
                                        handleOpenPicker(e, sub.basket_item_id, row.rowKey)
                                      }
                                      className="flex-1 min-w-0 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-left text-[11px] font-semibold text-slate-800 flex items-center justify-between gap-1 cursor-pointer disabled:opacity-60"
                                    >
                                      <span className="truncate">
                                        {rowTeacher?.name || 'Choose faculty...'}
                                      </span>
                                      <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
                                    </button>

                                      <select
                                        disabled={locked}
                                        value={currentTargetKey}
                                        onChange={(e) =>
                                          handleSelectDeptForRow(
                                            sub.basket_item_id,
                                            row.rowKey,
                                            e.target.value
                                          )
                                        }
                                        className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-700 outline-none cursor-pointer disabled:opacity-60 max-w-[155px]"
                                      >
                                        <option value="">Target Dept</option>
                                        {hasLegacyGenericSelection && (
                                          <option value={currentTargetKey}>
                                            {legacyDeptObj?.code || legacyDeptObj?.name || 'Selected Dept'}
                                          </option>
                                        )}
                                        {availableTargetOptions.map((opt) => (
                                          <option key={opt.key} value={opt.key}>
                                            {opt.label}
                                          </option>
                                        ))}
                                      </select>

                                      {row.approvalStatus && (
                                        <span
                                          className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold border shrink-0 ${
                                            row.approvalStatus === 'PENDING'
                                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                                              : row.approvalStatus === 'DRAFT'
                                              ? 'bg-slate-100 text-slate-700 border-slate-300'
                                              : row.approvalStatus === 'REJECTED'
                                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                          }`}
                                        >
                                          {row.approvalStatus === 'PENDING'
                                            ? 'Pending Approval'
                                            : row.approvalStatus === 'DRAFT'
                                            ? 'Not Routed'
                                            : row.approvalStatus === 'REJECTED'
                                            ? 'Declined'
                                            : 'Approved'}
                                        </span>
                                      )}

                                    {!locked && entries.length > 1 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleRemoveFacultyDepartmentRow(
                                            sub.basket_item_id,
                                            row.rowKey
                                          )
                                        }
                                        className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                        title="Remove row"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                );
                              })}

                              {!locked && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleAddFacultyDepartmentRow(sub.basket_item_id)
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-emerald-50 border border-slate-200 text-[11px] font-bold text-slate-700 transition cursor-pointer"
                                >
                                  <Plus className="w-3 h-3 text-[#085447]" />
                                  <span>Add Faculty &amp; Department</span>
                                </button>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="py-2.5 px-2.5 text-right space-y-1.5">
                          <div>
                            {isAllRowTeachersSelected ? (
                              isChanged ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-blue-50 text-blue-700 rounded-full text-[10px] font-bold border border-blue-200">
                                  <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
                                  Modified
                                </span>
                              ) : hasPendingApproval ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-amber-50 text-amber-800 rounded-full text-[10px] font-bold border border-amber-200">
                                  Pending Approval
                                </span>
                              ) : hasDraftOrRejected ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-slate-100 text-slate-700 rounded-full text-[10px] font-bold border border-slate-300">
                                  Saved (Not Routed)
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
                          </div>
                          {!isReadOnlyMode && canShowRouteBtn && (
                            <div>
                              <button
                                type="button"
                                disabled={routingItemId === sub.basket_item_id}
                                onClick={() => handleRouteApprovalRow(sub)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[10.5px] font-bold transition cursor-pointer disabled:opacity-50"
                              >
                                {routingItemId === sub.basket_item_id ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Send className="w-3 h-3" />
                                )}
                                <span>Route Approval</span>
                              </button>
                            </div>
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
      ) : (
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs space-y-4">
          <div className="flex items-center justify-between pb-2.5 border-b border-slate-100">
            <h3 className="text-sm font-black text-slate-900">All Allocations</h3>
            <select
              value={allocationFilterSem}
              onChange={(e) => setAllocationFilterSem(e.target.value)}
              className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold"
            >
              <option value="ALL">All Semesters</option>
              {availableSemestersForHistory.map((s) => (
                <option key={s} value={s}>
                  Semester {s}
                </option>
              ))}
            </select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[650px]">
              <thead>
                <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100">
                  <th className="py-2 px-3">Batch</th>
                  <th className="py-2 px-3">Semester</th>
                  <th className="py-2 px-3">Subject</th>
                  <th className="py-2 px-3">Faculty</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {allAllocationsList
                  .filter(
                    (a) =>
                      allocationFilterSem === 'ALL' ||
                      String(a.semester_number) === String(allocationFilterSem)
                  )
                  .map((a, idx) => (
                    <tr key={a.id || idx}>
                      <td className="py-2 px-3 font-mono font-bold">{a.academic_year}</td>
                      <td className="py-2 px-3 font-bold">Semester {a.semester_number}</td>
                      <td className="py-2 px-3 font-bold">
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
                      <td className="py-2 px-3 font-bold text-teal-800">{a.teacher_name}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}