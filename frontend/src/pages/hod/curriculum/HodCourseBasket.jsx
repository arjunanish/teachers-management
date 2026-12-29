import React, { useState, useEffect, useMemo, useCallback, useRef, Suspense, lazy } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Layers,
  Loader2,
  BookOpen,
  Calendar,
  Building,
  X,
  ArrowRight,
  ArrowLeftRight,
  AlertCircle,
  Save,
  Search,
  RefreshCw,
  Sliders,
  Info,
  Check,
  CheckCircle2,
  ShieldAlert,
  Pencil,
  Lock,
} from 'lucide-react';
import { hodService } from '../../../api/hodService';
import apiClient from '../../../api/client';
import CommonSubjectsModal from '../language_hod/CommonSubjectsModal';
import { useAuth } from '../../../context/AuthContext';
import { useHodStream, useResolvedReadOnly } from '../../../context/HodStreamContext';
import DepartmentPendingNotice from '../../../components/hod/DepartmentPendingNotice';
import { isMbaPgContext } from '../../pg/shared/isMbaPgScope';
import { isMcaPgContext } from '../../pg/shared/isMcaPgScope';

const MbaBasketSetup = lazy(() => import('../../pg/mba/hod/MbaBasketSetup'));
const McaBasketSetup = lazy(() => import('../../pg/mca/hod/McaBasketSetup'));

function HodCourseBasketContent({
  isPrincipalReadOnly = false,
  readOnly = false,
  canEdit = true,
}) {
  const isReadOnlyMode = useResolvedReadOnly({ readOnly, isPrincipalReadOnly, canEdit });
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const hodStream = useHodStream();
  const {
    isEnglishDept,
    activeCourse,
    activeStream,
    streamLabel,
    hasAssignedDepartment,
    deptAssignmentChecked,
    isPrincipalScope,
  } = hodStream;
  const [deptPendingReason, setDeptPendingReason] = useState('');

  const initialBatchParam = searchParams.get('batch') || '';
  const initialSemParam = searchParams.get('semester') ? Number(searchParams.get('semester')) : '';
  const initialSchemeParam = searchParams.get('scheme') || '';

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savingCommon, setSavingCommon] = useState(false);
  const [isEditing, setIsEditing] = useState(!isReadOnlyMode);
  const [forceClassicMbaView, setForceClassicMbaView] = useState(false);
  const [forceClassicMcaView, setForceClassicMcaView] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const feedbackTimerRef = useRef(null);
  const saveLockRef = useRef(false);

  // State for Common Subjects Modal triggered before saving Department Basket
  const [commonModalOpen, setCommonModalOpen] = useState(false);
  const [commonModalCourses, setCommonModalCourses] = useState([]);
  const [savedCommonSubjectIds, setSavedCommonSubjectIds] = useState([]);
  const [basketHasCommon, setBasketHasCommon] = useState(false);

  const showFeedback = useCallback((type, title, text, duration = 5000) => {
    if (feedbackTimerRef.current) {
      clearTimeout(feedbackTimerRef.current);
    }
    setFeedback({ type, title, text });
    if (duration > 0) {
      feedbackTimerRef.current = setTimeout(() => {
        setFeedback(null);
      }, duration);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) {
        clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  const [departmentInfo, setDepartmentInfo] = useState({ name: '', code: '', academic_level: '' });
  const [adminGovernanceBatches, setAdminGovernanceBatches] = useState([]);
  const [allActiveBaskets, setAllActiveBaskets] = useState([]);
  const [savedStructure, setSavedStructure] = useState({
    admission_batches: [],
    years_of_study: [],
    semesters: [],
    curriculum_schemes: [],
  });

  const [selectedBatch, setSelectedBatch] = useState(initialBatchParam);
  const [selectedSemester, setSelectedSemester] = useState(initialSemParam);
  const [selectedScheme, setSelectedScheme] = useState(initialSchemeParam);
  const [currentBasketId, setCurrentBasketId] = useState(null);

  const [targetOfferCount, setTargetOfferCount] = useState(4);

  const [poolSubjects, setPoolSubjects] = useState([]);
  const [selectedCourseMap, setSelectedCourseMap] = useState({});
  const [savedSnapshot, setSavedSnapshot] = useState('');
  const [swapTargetId, setSwapTargetId] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');

  const PAPER_TYPES = [
    { value: 'CORE', label: 'Core / Major (Own Dept)' },
    { value: 'MINOR 1', label: 'Minor 1 (Dept Offering)' },
    { value: 'MINOR 2', label: 'Minor 2 (Dept Offering)' },
    { value: 'MDC', label: 'MDC (Multidisciplinary)' },
    { value: 'ELECTIVE', label: 'Department Elective' },
    { value: 'DSE', label: 'DSE (Discipline Specific)' },
    { value: 'SEC', label: 'SEC (Skill Enhancement)' },
    { value: 'VAC', label: 'VAC (Value Added)' },
    { value: 'AEC', label: 'AEC / English' },
    { value: 'LANGUAGE', label: 'Language / Second Language' },
    { value: 'PRACTICAL', label: 'Practical / Lab' },
  ];

  const matchCanonicalType = (val) => {
    if (!val) return '';
    const s = String(val).trim().toUpperCase();
    if (!s || s === 'SELECT SUBJECT TYPE' || s === 'SELECT') return '';
    if (s.includes('DSE')) return 'DSE';
    if (s.includes('SEC')) return 'SEC';
    if (s.includes('VAC')) return 'VAC';
    if (s.includes('MDC')) return 'MDC';
    if (s.includes('AEC')) return 'AEC';
    if (s.includes('LANG')) return 'LANGUAGE';
    if (s.includes('MINOR 1') || s === 'M1') return 'MINOR 1';
    if (s.includes('MINOR 2') || s === 'M2') return 'MINOR 2';
    if (s.includes('ELEC')) return 'ELECTIVE';
    if (s.includes('PRAC') || s.includes('LAB')) return 'PRACTICAL';
    if (s === 'CORE' || s.includes('MAJOR')) return 'CORE';
    return '';
  };

  useEffect(() => {
    const semNum = Number(selectedSemester);
    if (semNum) {
      setTargetOfferCount(semNum >= 4 ? 6 : 4);
    }
  }, [selectedSemester]);

  const loadStructure = useCallback(async () => {
    if (!isReadOnlyMode && deptAssignmentChecked && !hasAssignedDepartment && !isPrincipalScope) {
      setAdminGovernanceBatches([]);
      setAllActiveBaskets([]);
      setSavedStructure({
        admission_batches: [],
        years_of_study: [],
        semesters: [],
        curriculum_schemes: [],
      });
      setDeptPendingReason(
        'Your HOD account has been approved by the Principal, but no department has been assigned yet. Wait for the Principal to assign your department.'
      );
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setDeptPendingReason('');
      const streamParams = {
        ...(isEnglishDept && activeCourse?.id ? { course_id: activeCourse.id } : {}),
        ...(isEnglishDept && activeStream ? { stream: activeStream } : {}),
      };
      let structForbiddenMsg = '';
      const [structRes, govBatches, basketsRes] = await Promise.all([
        hodService.getSavedStructure(streamParams).catch((err) => {
          if (err?.response?.status === 403) {
            structForbiddenMsg =
              err.response?.data?.detail ||
              'No department has been assigned to your account yet.';
          }
          return null;
        }),
        hodService.getHodEnabledGovernance().catch(() => []),
        hodService.getCourseBaskets({ is_active: true, ...streamParams }).catch(() => []),
      ]);

      if (structForbiddenMsg) {
        setDeptPendingReason(structForbiddenMsg);
        setAdminGovernanceBatches([]);
        setAllActiveBaskets([]);
        setSavedStructure({
          admission_batches: [],
          years_of_study: [],
          semesters: [],
          curriculum_schemes: [],
        });
        return;
      }

      const normalizedGov = Array.isArray(govBatches) ? govBatches : [];
      const normalizedBaskets = Array.isArray(basketsRes)
        ? basketsRes
        : Array.isArray(basketsRes?.results)
        ? basketsRes.results
        : [];

      setAdminGovernanceBatches(normalizedGov);
      setAllActiveBaskets(normalizedBaskets);

      if (structRes && structRes.department) {
        setDepartmentInfo(structRes.department);
      }

      const batchSet = new Set();
      normalizedGov.forEach((g) => {
        if (g?.name) batchSet.add(g.name);
      });
      normalizedBaskets.forEach((b) => {
        const bName = b.admission_batch || b.academic_year_name;
        if (bName && bName !== 'College Level') {
          batchSet.add(bName);
        }
      });

      const mergedBatchNames = Array.from(batchSet);
      const schemes = Array.isArray(structRes?.curriculum_schemes)
        ? structRes.curriculum_schemes
        : [];

      setSavedStructure({
        admission_batches: mergedBatchNames,
        years_of_study: structRes?.years_of_study || [],
        semesters: structRes?.semesters || [],
        curriculum_schemes: schemes,
      });

      setSelectedBatch((prev) => {
        if (prev && mergedBatchNames.includes(prev)) return prev;
        return mergedBatchNames[0] || '';
      });

      setSelectedScheme((prev) => {
        if (prev) return prev;
        return schemes[0] || '';
      });
    } catch (err) {
      console.error('Failed to load academic structure:', err);
    } finally {
      setLoading(false);
    }
  }, [
    isEnglishDept,
    activeCourse?.id,
    activeStream,
    isReadOnlyMode,
    deptAssignmentChecked,
    hasAssignedDepartment,
    isPrincipalScope,
  ]);

  useEffect(() => {
    setPoolSubjects([]);
    setSelectedCourseMap({});
    setSavedSnapshot('');
    setCurrentBasketId(null);
    setSavedCommonSubjectIds([]);
    setBasketHasCommon(false);
    setFeedback(null);
    setIsEditing(true);
    loadStructure();
  }, [loadStructure, isEnglishDept, activeCourse?.id, activeStream]);

  const availableSemestersForBatch = useMemo(() => {
    if (!selectedBatch) return [];

    const govEntry = adminGovernanceBatches.find((g) => g.name === selectedBatch);
    if (govEntry && Array.isArray(govEntry.enabled_semesters) && govEntry.enabled_semesters.length > 0) {
      return [...govEntry.enabled_semesters].map(Number).sort((a, b) => a - b);
    }

    const semSet = new Set();
    allActiveBaskets.forEach((b) => {
      const bBatch = b.admission_batch || b.academic_year_name;
      if (bBatch === selectedBatch && b.semester_number) {
        semSet.add(Number(b.semester_number));
      }
    });

    return Array.from(semSet).sort((a, b) => a - b);
  }, [selectedBatch, adminGovernanceBatches, allActiveBaskets]);

  useEffect(() => {
    if (availableSemestersForBatch.length > 0) {
      if (!selectedSemester || !availableSemestersForBatch.includes(Number(selectedSemester))) {
        setSelectedSemester(availableSemestersForBatch[0]);
      }
    } else {
      setSelectedSemester('');
    }
  }, [availableSemestersForBatch, selectedSemester]);

  const fetchPoolSubjects = useCallback(
    async ({ clearExistingFeedback = true } = {}) => {
      if (!selectedBatch || !selectedSemester) {
        setPoolSubjects([]);
        setSelectedCourseMap({});
        setSavedSnapshot('');
        setCurrentBasketId(null);
        setSavedCommonSubjectIds([]);
        setIsEditing(true);
        return;
      }

      try {
        setLoading(true);
        // Clear previous semester/batch pool immediately to prevent cross-semester leakage
        setPoolSubjects([]);
        setSelectedCourseMap({});
        setSavedSnapshot('');
        setCurrentBasketId(null);
        setSavedCommonSubjectIds([]);
        setBasketHasCommon(false);
        if (clearExistingFeedback) {
          setFeedback(null);
        }
        setSwapTargetId(null);

        const res = await hodService.getBasketByContext({
          semester: selectedSemester,
          admission_batch: selectedBatch,
          scheme: selectedScheme,
          ...(isEnglishDept && activeCourse?.id ? { course_id: activeCourse.id } : {}),
          ...(isEnglishDept && activeStream ? { stream: activeStream } : {}),
        });

        if (res && (res.subjects || res.items)) {
          setCurrentBasketId(res.id || null);
          setBasketHasCommon(Boolean(res.has_common_subjects));

          const rawItems = res.subjects || res.items || [];
          const semNum = Number(selectedSemester);
          const reqCount = Number(res.required_courses_count);
          const isLang = Boolean(departmentInfo?.is_language_department || isEnglishDept);
          if (semNum <= 3) {
            setTargetOfferCount(
              reqCount > 0 && reqCount <= 5
                ? reqCount
                : rawItems.length > 0
                ? Math.min(4, rawItems.length)
                : 4
            );
          } else if (isLang) {
            setTargetOfferCount(
              reqCount > 0 && reqCount <= Math.max(1, rawItems.length)
                ? reqCount
                : rawItems.length > 0
                ? Math.min(6, rawItems.length)
                : 6
            );
          } else if (reqCount > 0) {
            setTargetOfferCount(reqCount);
          }

          const mapped = rawItems.map((it) => {
            const isActive = Boolean(it.is_active);
            const canonical = isActive
              ? matchCanonicalType(it.paper_type || it.subject_type)
              : '';
            const isCommon = Boolean(it.is_common || it.is_common_subject);
            return {
              id: it.id,
              subject_id: it.subject_id || it.subject?.id || null,
              basket_item_id: String(it.basket_item_id || it.id),
              code: it.code || it.subject_code,
              name: it.name || it.subject_name,
              credits: it.credits || 4,
              paper_type: canonical,
              is_active: isActive,
              is_common: isCommon,
            };
          });

          setPoolSubjects(mapped);

          const activeItems = mapped.filter((item) => item.is_active);
          const restoredSelection = {};
          const initialCommonIds = [];

          activeItems.forEach((s) => {
            restoredSelection[s.basket_item_id] = {
              paper_type: s.paper_type,
              subject_id: s.id,
              code: s.code,
              name: s.name,
              credits: s.credits,
              is_common: Boolean(s.is_common),
            };
            if (s.is_common) {
              initialCommonIds.push(String(s.basket_item_id));
            }
          });

          setSelectedCourseMap(restoredSelection);
          setSavedSnapshot(JSON.stringify(restoredSelection));
          setSavedCommonSubjectIds(initialCommonIds);

          const expectedTarget =
            semNum <= 3
              ? reqCount > 0 && reqCount <= 5
                ? reqCount
                : 4
              : reqCount > 0
              ? reqCount
              : 6;
          const alreadyCompleteAndTyped =
            activeItems.length === expectedTarget &&
            activeItems.every((item) => Boolean(item.paper_type));
          setIsEditing(isReadOnlyMode ? false : !alreadyCompleteAndTyped);
        } else {
          setPoolSubjects([]);
          setSelectedCourseMap({});
          setSavedSnapshot('');
          setCurrentBasketId(null);
          setSavedCommonSubjectIds([]);
          setIsEditing(!isReadOnlyMode);
        }
      } catch (err) {
        console.error('Failed to fetch subjects pool:', err);
        setPoolSubjects([]);
        setSelectedCourseMap({});
        setSavedSnapshot('');
        setCurrentBasketId(null);
        setSavedCommonSubjectIds([]);
        setIsEditing(!isReadOnlyMode);
      } finally {
        setLoading(false);
      }
    },
    [
      selectedBatch,
      selectedSemester,
      selectedScheme,
      isEnglishDept,
      activeCourse?.id,
      activeStream,
      departmentInfo?.is_language_department,
      isReadOnlyMode,
    ]
  );

  useEffect(() => {
    fetchPoolSubjects({ clearExistingFeedback: true });
  }, [fetchPoolSubjects]);

  useEffect(() => {
    const handleCatalogueSync = () => {
      loadStructure();
      fetchPoolSubjects({ clearExistingFeedback: false });
    };
    window.addEventListener('basket-catalogue-changed', handleCatalogueSync);
    return () => window.removeEventListener('basket-catalogue-changed', handleCatalogueSync);
  }, [loadStructure, fetchPoolSubjects]);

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

  const mbaAvailableSubjects = useMemo(() => {
    const bySubId = new Map();
    const semTarget = Number(selectedSemester || 0);
    poolSubjects.forEach((s) => {
      const sid = Number(s.subject_id || 0);
      if (!Number.isInteger(sid) || sid <= 0 || bySubId.has(sid)) return;
      if (semTarget > 0 && s.semester_number != null && Number(s.semester_number) !== semTarget) {
        return;
      }
      bySubId.set(sid, {
        id: sid,
        subject_id: sid,
        code: s.code,
        name: s.name,
        credits: s.credits,
        semester_number: s.semester_number ?? (semTarget || null),
      });
    });
    return Array.from(bySubId.values());
  }, [poolSubjects, selectedSemester]);

  const selectedEntries = useMemo(() => Object.entries(selectedCourseMap), [selectedCourseMap]);
  const selectedCount = selectedEntries.length;
  const isFull = selectedCount === targetOfferCount;

  const missingPaperTypeItems = useMemo(() => {
    return selectedEntries
      .filter(([, meta]) => !meta?.paper_type)
      .map(([, meta]) => meta?.code || meta?.name || 'Selected Course');
  }, [selectedEntries]);

  const allSelectedHaveType = selectedCount > 0 && missingPaperTypeItems.length === 0;

  const hasUnsavedChanges = useMemo(() => {
    return JSON.stringify(selectedCourseMap) !== savedSnapshot;
  }, [selectedCourseMap, savedSnapshot]);

  const handleEnableEdit = () => {
    setIsEditing(true);
    setSwapTargetId(null);
    showFeedback(
      'success',
      'Edit Mode Enabled',
      'You can now modify courses or subject types and save again without creating duplicates.',
      3500
    );
  };

  const handleInitiateSwap = (targetBasketItemId) => {
    if (!isEditing) return;
    setSwapTargetId(targetBasketItemId);
  };

  const handleCompleteSwap = (candidateCourse) => {
    if (!isEditing || !swapTargetId) return;

    setSelectedCourseMap((prev) => {
      const next = { ...prev };
      delete next[swapTargetId];

      next[String(candidateCourse.basket_item_id)] = {
        paper_type: '',
        subject_id: candidateCourse.id,
        code: candidateCourse.code,
        name: candidateCourse.name,
        credits: candidateCourse.credits,
      };
      return next;
    });

    setSwapTargetId(null);
    showFeedback(
      'success',
      'Course Swapped',
      `Swapped with ${candidateCourse.code} · ${candidateCourse.name}. Select its Subject Type, then click "Save Course Package".`,
      4000
    );
  };

  const handleToggleSelectCourse = (course) => {
    if (!isEditing) return;
    const id = String(course.basket_item_id);

    if (swapTargetId) {
      handleCompleteSwap(course);
      return;
    }

    setSelectedCourseMap((prev) => {
      const next = { ...prev };
      if (next[id]) {
        delete next[id];
      } else {
        if (Object.keys(next).length >= targetOfferCount) {
          showFeedback(
            'error',
            'Target Limit Reached',
            `You have set this basket target to ${targetOfferCount} subjects. Change the 'Target Subject Offer' dropdown or use 'Swap'.`
          );
          return prev;
        }

        next[id] = {
          paper_type: '',
          subject_id: course.id,
          code: course.code,
          name: course.name,
          credits: course.credits,
          is_common: Boolean(course.is_common),
        };
      }
      return next;
    });
  };

  const handlePaperTypeChange = (basketItemId, newType) => {
    if (!isEditing) return;
    const cleanType = matchCanonicalType(newType);

    setSelectedCourseMap((prev) => {
      if (!prev[basketItemId]) return prev;
      return {
        ...prev,
        [basketItemId]: {
          ...prev[basketItemId],
          paper_type: cleanType,
        },
      };
    });

    setPoolSubjects((prev) =>
      prev.map((p) => (p.basket_item_id === basketItemId ? { ...p, paper_type: cleanType } : p))
    );
  };

  const filteredPool = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return poolSubjects;
    return poolSubjects.filter(
      (s) => s.code?.toLowerCase().includes(q) || s.name?.toLowerCase().includes(q)
    );
  }, [poolSubjects, searchQuery]);

  const selectedTotalCredits = useMemo(() => {
    return Object.keys(selectedCourseMap).reduce((sum, id) => {
      const c = poolSubjects.find((s) => s.basket_item_id === id);
      return sum + (parseInt(c?.credits, 10) || 4);
    }, 0);
  }, [selectedCourseMap, poolSubjects]);

  const isSaveActionDisabled =
    saving || !isEditing || (!hasUnsavedChanges && isFull && allSelectedHaveType);

  const handleOpenCommonSubjectsBeforeSave = () => {
    if (saveLockRef.current || isSaveActionDisabled) return;

    if (!navigator.onLine) {
      showFeedback(
        'error',
        'No Internet Connection',
        'Your network connection was lost. Changes were NOT saved to the database.'
      );
      return;
    }

    if (selectedCount === 0) {
      showFeedback(
        'error',
        'No Courses Selected',
        'Please select at least one course for this cohort package.'
      );
      return;
    }

    if (selectedCount !== targetOfferCount) {
      showFeedback(
        'error',
        'Incomplete Selection',
        `Please select exactly ${targetOfferCount} subjects as per your configured target limit. Currently selected: ${selectedCount}`
      );
      return;
    }

    if (!allSelectedHaveType) {
      showFeedback(
        'error',
        'Subject Type Required',
        `Please select a Subject Type from the dropdown for all selected courses (${missingPaperTypeItems.join(', ')}) before saving.`
      );
      return;
    }

    const packageListForModal = selectedEntries.map(([basketItemId, meta]) => ({
      id: basketItemId,
      basket_item_id: basketItemId,
      subject_id: meta.subject_id,
      code: meta.code,
      name: meta.name,
      credits: meta.credits,
      paper_type: meta.paper_type,
    }));

    setCommonModalCourses(packageListForModal);
    setCommonModalOpen(true);
  };

  const handleConfirmAndSaveBasket = async ({ hasCommonSubjects, commonCourseIds }) => {
    if (saveLockRef.current || saving || savingCommon) return;

    saveLockRef.current = true;
    try {
      setSaving(true);
      setSavingCommon(true);

      const allocations = selectedEntries.map(([basketItemId, meta]) => ({
        basket_item_id: parseInt(basketItemId, 10),
        paper_type: meta.paper_type,
      }));

      let saved = false;

      if (currentBasketId) {
        await apiClient.post(`/academics/course-baskets/${currentBasketId}/save-cohort-package/`, {
          allocations,
          required_courses_count: targetOfferCount,
          ...(isEnglishDept && activeCourse?.id ? { course_id: activeCourse.id } : {}),
          ...(isEnglishDept && activeStream ? { stream: activeStream } : {}),
        });
        saved = true;
      }

      if (!saved) {
        for (const item of allocations) {
          await apiClient.patch(`/academics/course-basket-items/${item.basket_item_id}/`, {
            paper_type: item.paper_type,
            is_active: true,
          });
        }
      }

      const commonPayload = {
        course_basket_id: currentBasketId,
        semester_number: selectedSemester,
        admission_batch: selectedBatch,
        scheme: selectedScheme,
        has_common_subjects: Boolean(hasCommonSubjects),
        common_subject_ids: hasCommonSubjects ? commonCourseIds : [],
        ...(isEnglishDept && activeCourse?.id ? { course_id: activeCourse.id } : {}),
        ...(isEnglishDept && activeStream ? { stream: activeStream } : {}),
      };

      if (typeof hodService.saveCommonSubjects === 'function') {
        await hodService.saveCommonSubjects(commonPayload);
      } else if (currentBasketId) {
        await apiClient.post(
          `/academics/course-baskets/${currentBasketId}/common-subjects/`,
          commonPayload
        );
      }

      setSavedCommonSubjectIds(hasCommonSubjects ? commonCourseIds : []);
      setBasketHasCommon(Boolean(hasCommonSubjects && commonCourseIds.length > 0));
      setCommonModalOpen(false);
      setIsEditing(false);

      await fetchPoolSubjects({ clearExistingFeedback: false });

      showFeedback(
        'success',
        'Saved & Synced!',
        hasCommonSubjects
          ? `Course basket saved for Semester ${selectedSemester} (${selectedBatch}) with ${commonCourseIds.length} common subject(s). Click Edit anytime to modify.`
          : `Course basket saved for Semester ${selectedSemester} (${selectedBatch}). Click Edit anytime to modify.`,
        6000
      );
    } catch (err) {
      console.error('Failed to save course basket package:', err);
      const detail =
        err.userMessage || err.response?.data?.detail || err.response?.data?.paper_type || err.message;
      showFeedback(
        'error',
        'Failed to Save Package',
        typeof detail === 'object' ? JSON.stringify(detail) : detail,
        6000
      );
    } finally {
      saveLockRef.current = false;
      setSaving(false);
      setSavingCommon(false);
    }
  };

  const handleProceedToFacultyAllocation = () => {
    const params = new URLSearchParams();
    if (selectedBatch) params.set('batch', selectedBatch);
    if (selectedSemester) params.set('semester', String(selectedSemester));
    if (selectedScheme) params.set('scheme', selectedScheme);
    const qs = params.toString();
    navigate(qs ? `/hod/faculty/subject-allocation?${qs}` : '/hod/faculty/subject-allocation');
  };

  const getBadgeStyle = (type) => {
    const t = (type || '').toUpperCase();
    if (!t) return 'bg-amber-50 text-amber-800 border-amber-300';
    if (t === 'DSE') return 'bg-cyan-50 text-cyan-700 border-cyan-200';
    if (t === 'SEC') return 'bg-purple-50 text-purple-700 border-purple-200';
    if (t === 'VAC') return 'bg-pink-50 text-pink-700 border-pink-200';
    if (t === 'ELECTIVE') return 'bg-amber-50 text-amber-700 border-amber-200';
    if (t === 'MDC') return 'bg-orange-50 text-orange-700 border-orange-200';
    if (t.includes('MINOR')) return 'bg-blue-50 text-blue-700 border-blue-200';
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  };

  if (!isReadOnlyMode && (deptPendingReason || (deptAssignmentChecked && !hasAssignedDepartment && !isPrincipalScope))) {
    return (
      <DepartmentPendingNotice
        moduleName="Department Basket"
        message={deptPendingReason || undefined}
      />
    );
  }

  // Isolate PG MBA basket configuration without touching UG, MCA, MSW, or MCom flows
  if (isMbaPg && !forceClassicMbaView) {
    return (
      <div className="space-y-3">
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setForceClassicMbaView(true)}
            className="text-[11px] font-bold text-slate-600 hover:text-slate-900 underline cursor-pointer"
          >
            Open Classic Basket View
          </button>
        </div>
        <Suspense
          fallback={
            <div className="py-12 text-center text-xs font-semibold text-slate-500">
              Loading MBA Course Basket Setup...
            </div>
          }
        >
          <MbaBasketSetup
            batch={selectedBatch}
            initialSemester={selectedSemester || 3}
            availableSubjects={mbaAvailableSubjects}
          />
        </Suspense>
      </div>
    );
  }

  // Isolate PG MCA basket configuration without touching UG, MBA, MSW, or MCom flows
  if (isMcaPg && !forceClassicMcaView) {
    return (
      <div className="space-y-3">
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setForceClassicMcaView(true)}
            className="text-[11px] font-bold text-slate-600 hover:text-slate-900 underline cursor-pointer"
          >
            Open Classic Basket View
          </button>
        </div>
        <Suspense
          fallback={
            <div className="py-12 text-center text-xs font-semibold text-slate-500">
              Loading MCA Course Basket Setup...
            </div>
          }
        >
          <McaBasketSetup
            batch={selectedBatch}
            initialSemester={selectedSemester || 1}
            readOnly={isReadOnlyMode}
          />
        </Suspense>
      </div>
    );
  }

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-4 sm:space-y-6 pb-12 sm:pb-16 px-3 sm:px-0 animate-fadeIn font-sans overflow-x-hidden">
      <CommonSubjectsModal
        isOpen={commonModalOpen}
        departmentName={departmentInfo.name}
        departmentCode={departmentInfo.code}
        courses={commonModalCourses}
        initialHasCommon={basketHasCommon || savedCommonSubjectIds.length > 0}
        initialCommonIds={savedCommonSubjectIds}
        saving={savingCommon}
        onClose={() => setCommonModalOpen(false)}
        onConfirm={handleConfirmAndSaveBasket}
      />

      {feedback && (
        <div
          role="alert"
          className={`fixed top-5 right-5 z-50 max-w-md w-[calc(100%-2.5rem)] p-4 rounded-2xl shadow-xl border flex items-start gap-3 transition-all animate-fadeIn ${
            feedback.type === 'success'
              ? 'bg-emerald-600 text-white border-emerald-500'
              : 'bg-rose-600 text-white border-rose-500'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-100 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-5 h-5 text-rose-100 shrink-0 mt-0.5" />
          )}
          <div className="flex-1 min-w-0">
            <h4 className="text-sm font-black tracking-tight">
              {feedback.title || (feedback.type === 'success' ? 'Saved Successfully!' : 'Action Required')}
            </h4>
            <p className="text-xs text-white/90 mt-0.5 leading-relaxed break-words">
              {feedback.text}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-1 rounded-lg hover:bg-white/20 text-white/80 hover:text-white transition cursor-pointer shrink-0"
            aria-label="Close notification"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-bold text-teal-700 uppercase tracking-widest mb-0.5">
            Curriculum Planning · Tier 2
          </p>
          <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight truncate">
            Department Basket
          </h2>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          {isMbaPg && forceClassicMbaView && (
            <button
              type="button"
              onClick={() => setForceClassicMbaView(false)}
              className="px-3 py-2 bg-teal-50 border border-teal-200 rounded-xl text-xs font-bold text-teal-900 cursor-pointer"
            >
              Back to MBA Setup
            </button>
          )}
          <button
            type="button"
            onClick={() => navigate('/hod/college-basket')}
            className="w-full sm:w-auto flex items-center justify-center sm:justify-start gap-1.5 px-3.5 py-2.5 sm:py-2 bg-white border border-slate-200/80 hover:bg-slate-50 hover:border-slate-300 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
          >
            <span>&larr; Back to College Basket</span>
          </button>
        </div>
      </div>

      {!loading && savedStructure.admission_batches.length === 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3 text-xs text-amber-900">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-extrabold">No Admin-Enabled Batches Available</p>
            <p className="mt-0.5 text-amber-800">
              System Admin has not enabled any semester for the HOD Portal yet. Once Admin switches ON a semester, it will appear here automatically.
            </p>
          </div>
        </div>
      )}

      {/* Cohort & Context Header */}
      <div className="bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 border border-slate-200/70 shadow-[0_4px_20px_-4px_rgba(15,23,42,0.03)] space-y-4 sm:space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-sm font-extrabold text-slate-900 uppercase tracking-wide">
                Department Basket Configuration
              </h1>
              {!isEditing && isFull && allSelectedHaveType && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                  <Lock className="w-3 h-3" />
                  Saved (Click Edit to modify)
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Select an Admin-enabled Batch &amp; Semester, pick your offered subjects, choose a Subject Type for each one, and confirm in the Common Subjects dialog to save.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3 w-full lg:w-auto shrink-0">
            <span
              className={`text-xs font-bold px-3.5 py-2 sm:py-1.5 rounded-xl border transition-colors text-center ${
                isFull && allSelectedHaveType
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              Selected: {selectedCount} / {targetOfferCount}{' '}
              {isFull && allSelectedHaveType ? '✓ Ready' : ''}
            </span>

            {!isReadOnlyMode && !isEditing && poolSubjects.length > 0 && (
              <button
                type="button"
                onClick={handleEnableEdit}
                className="flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5 text-[#085447] shrink-0" />
                <span>Edit</span>
              </button>
            )}

            {!isReadOnlyMode && (
              <button
                type="button"
                onClick={handleOpenCommonSubjectsBeforeSave}
                disabled={isSaveActionDisabled}
                className={`flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 rounded-xl text-xs font-bold transition shadow-xs ${
                  !isSaveActionDisabled
                    ? 'bg-[#085447] hover:bg-[#064237] text-white cursor-pointer'
                    : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                }`}
              >
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <Save className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>
                  {saving
                    ? 'Saving...'
                    : !isEditing && isFull && allSelectedHaveType && !hasUnsavedChanges
                    ? 'Saved ✓'
                    : 'Save Course Package'}
                </span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-3.5 pt-3 border-t border-slate-100 items-stretch">
          <div className="space-y-1.5 min-w-0">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
              Department
            </label>
            <div className="flex items-center gap-2 p-2.5 bg-slate-50/80 border border-slate-200/80 rounded-xl text-xs font-semibold text-slate-800 min-w-0">
              <Building className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate">
                {streamLabel || `${departmentInfo.name || 'Department'} (${departmentInfo.code || 'BCA'})`}
              </span>
            </div>
          </div>

          <div className="space-y-1.5 min-w-0">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
              Admission Batch
            </label>
            <div className="flex items-center gap-2 p-2.5 bg-slate-50/80 border border-slate-200/80 hover:border-slate-300 rounded-xl text-xs font-semibold text-slate-800 transition min-w-0">
              <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                value={selectedBatch}
                onChange={(e) => setSelectedBatch(e.target.value)}
                className="bg-transparent w-full outline-none cursor-pointer font-bold truncate"
              >
                {savedStructure.admission_batches.length === 0 ? (
                  <option value="">No Active Batch</option>
                ) : (
                  savedStructure.admission_batches.map((b) => (
                    <option key={`batch-opt-${b}`} value={b}>
                      {b}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          <div className="space-y-1.5 min-w-0">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
              Enabled Semester
            </label>
            <div className="flex items-center gap-2 p-2.5 bg-slate-50/80 border border-slate-200/80 hover:border-slate-300 rounded-xl text-xs font-semibold text-slate-800 transition min-w-0">
              <BookOpen className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                value={selectedSemester}
                onChange={(e) => setSelectedSemester(e.target.value ? Number(e.target.value) : '')}
                className="bg-transparent w-full outline-none cursor-pointer font-bold truncate"
              >
                {availableSemestersForBatch.length > 0 ? (
                  availableSemestersForBatch.map((s) => (
                    <option key={`sem-opt-${s}`} value={s}>
                      Semester {s}
                    </option>
                  ))
                ) : (
                  <option value="">No Semesters Enabled</option>
                )}
              </select>
            </div>
          </div>

          <div className="space-y-1.5 min-w-0">
            <label className="text-[10px] font-bold text-teal-800 uppercase tracking-wider flex items-center gap-1">
              <Sliders className="w-3 h-3 shrink-0" />{' '}
              <span className="truncate">Target Subject Offer</span>
            </label>
            <div className="flex items-center gap-2 p-2.5 bg-teal-50/50 border border-teal-200/90 hover:border-teal-300 rounded-xl text-xs font-bold text-teal-900 transition min-w-0">
              <select
                disabled={!isEditing}
                value={targetOfferCount}
                onChange={(e) => setTargetOfferCount(Number(e.target.value))}
                className="bg-transparent w-full outline-none cursor-pointer font-bold truncate disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                  <option key={`target-count-${n}`} value={n}>
                    {n} Subjects {n === 4 ? '(Sem 1–3 Standard)' : n === 6 ? '(Sem 4+ Standard)' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1.5 sm:col-span-2 lg:col-span-1 min-w-0">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
              Curriculum Scheme
            </label>
            <div className="flex items-center justify-between p-2.5 bg-slate-50/80 border border-slate-200/80 hover:border-slate-300 rounded-xl text-xs font-semibold text-slate-800 transition min-w-0">
              <select
                value={selectedScheme}
                onChange={(e) => setSelectedScheme(e.target.value)}
                className="bg-transparent w-full outline-none cursor-pointer font-bold truncate"
              >
                {savedStructure.curriculum_schemes.map((sch) => (
                  <option key={`scheme-opt-${sch}`} value={sch}>
                    {sch}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div className="p-3.5 bg-slate-50/90 border border-slate-200/80 rounded-2xl flex items-start gap-2.5 text-xs text-slate-600">
          <Info className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
          <div className="space-y-0.5 leading-relaxed">
            <span className="font-bold text-slate-900">FYUGP Curriculum Rule: </span>
            {Number(selectedSemester) <= 3 ? (
              <span>
                Departments configure their offered semester package (standard FYUGP offers{' '}
                <strong>4 subjects</strong> for Semesters 1–3 or custom target count per programme).
              </span>
            ) : (
              <span>
                Departments configure the full{' '}
                <strong>6 subjects</strong> package internally for Semester 4 onwards.
              </span>
            )}
          </div>
        </div>
      </div>

      {selectedCount > 0 && !allSelectedHaveType && isEditing && (
        <div className="p-3.5 sm:p-4 bg-amber-50 border border-amber-200 rounded-2xl flex items-start gap-2.5 text-xs text-amber-950 shadow-2xs">
          <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div className="leading-relaxed">
            <span className="font-black">Select Subject Type Before Saving: </span>
            Choose a subject type (such as <strong>Core / Major</strong>, <strong>Minor 1</strong>, <strong>MDC</strong>, etc.) for{' '}
            <strong>{missingPaperTypeItems.join(', ')}</strong> in the Active Offer Package.
          </div>
        </div>
      )}

      {swapTargetId && isEditing && (
        <div className="p-3.5 sm:p-4 bg-indigo-50 border border-indigo-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 animate-fadeIn shadow-2xs">
          <div className="flex items-start sm:items-center gap-2.5">
            <ArrowLeftRight className="w-4 h-4 text-indigo-700 animate-pulse shrink-0 mt-0.5 sm:mt-0" />
            <p className="text-xs font-bold text-indigo-900 leading-relaxed">
              Swap Mode Active: Click any course from the Master Syllabus Pool to substitute for this selection.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSwapTargetId(null)}
            className="self-end sm:self-auto text-xs font-bold text-indigo-700 hover:text-indigo-950 underline cursor-pointer shrink-0"
          >
            Cancel Swap
          </button>
        </div>
      )}

      {/* Main Two-Column Balanced 50/50 Workflow */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 items-stretch">
        <div className="bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 border border-slate-200/70 shadow-[0_4px_20px_-4px_rgba(15,23,42,0.03)] flex flex-col justify-between space-y-4 min-w-0">
          <div className="space-y-4">
            <div className="flex items-center justify-between pb-3.5 border-b border-slate-100 gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-6 h-6 rounded-lg bg-slate-900 text-white text-xs font-black flex items-center justify-center shrink-0">
                  1
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-black text-slate-900 truncate">
                    Master Syllabus Pool
                  </h3>
                  <p className="text-[11px] sm:text-xs text-slate-500 truncate">
                    Tick courses from College Basket ({poolSubjects.length} available)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => fetchPoolSubjects({ clearExistingFeedback: true })}
                className="p-2 text-slate-400 hover:text-teal-700 rounded-xl hover:bg-slate-50 border border-transparent hover:border-slate-200 transition cursor-pointer shrink-0"
                title="Refresh pool"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search course code or title..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-10 pr-4 py-2.5 bg-slate-50/80 border border-slate-200/80 rounded-xl text-xs outline-none focus:bg-white focus:border-[#085447] focus:ring-2 focus:ring-teal-500/10 font-medium transition"
              />
            </div>

            <div className="space-y-2.5 max-h-[420px] sm:max-h-[520px] overflow-y-auto pr-1">
              {loading ? (
                <div className="py-12 sm:py-16 text-center text-slate-400 flex flex-col items-center gap-2.5">
                  <Loader2 className="w-6 h-6 animate-spin text-teal-700" />
                  <span className="text-xs font-medium">Loading syllabus pool...</span>
                </div>
              ) : filteredPool.length === 0 ? (
                <div className="py-12 sm:py-16 px-4 text-center text-slate-400 space-y-2.5 border border-dashed border-slate-200 rounded-2xl bg-slate-50/40">
                  <AlertCircle className="w-7 h-7 text-slate-300 mx-auto" />
                  <p className="text-xs font-bold text-slate-700">
                    No subjects entered in College Basket yet
                  </p>
                  <p className="text-[11px] text-slate-400 max-w-xs mx-auto leading-relaxed">
                    Add your syllabus courses for Semester {selectedSemester || ''} ({selectedBatch || ''}) in College Basket first, then select your offered package here.
                  </p>
                  <button
                    type="button"
                    onClick={() => navigate('/hod/college-basket')}
                    className="text-xs font-bold text-teal-800 hover:text-teal-950 underline cursor-pointer pt-1"
                  >
                    Go to College Basket &rarr;
                  </button>
                </div>
              ) : (
                filteredPool.map((course) => {
                  const isSelected = Boolean(selectedCourseMap[course.basket_item_id]);
                  const activePaperType = selectedCourseMap[course.basket_item_id]?.paper_type || '';
                  const canSelect =
                    !isReadOnlyMode && isEditing && (isSelected || Boolean(swapTargetId) || !isFull);

                  return (
                    <div
                      key={course.basket_item_id}
                      onClick={() => {
                        if (canSelect) {
                          handleToggleSelectCourse(course);
                        }
                      }}
                      className={`p-3 sm:p-3.5 rounded-2xl border transition-all flex items-center justify-between gap-2.5 sm:gap-3 ${
                        !isEditing
                          ? isSelected
                            ? 'bg-teal-50/50 border-slate-200 opacity-85 cursor-not-allowed'
                            : 'bg-slate-50/50 border-slate-200/70 opacity-60 cursor-not-allowed'
                          : isSelected
                          ? 'bg-teal-50/70 border-[#085447]/60 shadow-2xs cursor-pointer'
                          : swapTargetId
                          ? 'bg-white border-indigo-200 hover:border-indigo-400 hover:bg-indigo-50/30 cursor-pointer'
                          : isFull
                          ? 'bg-slate-50/60 border-slate-200/70 opacity-50 cursor-not-allowed'
                          : 'bg-white border-slate-200/80 hover:border-slate-300 hover:shadow-2xs cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                        <div
                          className={`w-5 h-5 rounded-md flex items-center justify-center transition-colors shrink-0 ${
                            isSelected
                              ? 'bg-[#085447] text-white shadow-2xs'
                              : 'bg-white border border-slate-300 text-transparent'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5 stroke-[3]" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <h5 className="text-xs font-bold text-slate-900 truncate">{course.name}</h5>
                            {course.is_common && (
                              <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[9px] font-extrabold uppercase shrink-0">
                                Sharing
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 font-mono mt-0.5 truncate">
                            {course.code} · {course.credits} Credits
                          </p>
                        </div>
                      </div>

                      <div className="shrink-0 flex items-center gap-1.5">
                        {isSelected ? (
                          <span
                            className={`text-[10px] font-bold px-2 sm:px-2.5 py-1 rounded-lg border whitespace-nowrap ${getBadgeStyle(
                              activePaperType
                            )}`}
                          >
                            {activePaperType || 'TYPE PENDING'}
                          </span>
                        ) : swapTargetId ? (
                          <span className="text-[10px] font-bold text-indigo-700 bg-indigo-100 px-2 sm:px-2.5 py-1 rounded-lg whitespace-nowrap">
                            Click to Swap
                          </span>
                        ) : (
                          <span className="text-[10px] font-semibold text-slate-500 bg-slate-100/80 px-2 sm:px-2.5 py-1 rounded-lg whitespace-nowrap">
                            Available
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] text-slate-500">
            <span className="truncate">
              Showing {filteredPool.length} of {poolSubjects.length} subjects
            </span>
            <span className="font-semibold text-slate-700 shrink-0">
              {isFull ? 'Target limit reached' : `${targetOfferCount - selectedCount} slot(s) open`}
            </span>
          </div>
        </div>

        <div className="bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 border border-slate-200/70 shadow-[0_4px_20px_-4px_rgba(15,23,42,0.03)] flex flex-col justify-between space-y-4 sm:space-y-5 min-w-0">
          <div className="space-y-4">
            <div className="flex items-center justify-between pb-3.5 border-b border-slate-100 gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-6 h-6 rounded-lg bg-[#085447] text-white text-xs font-black flex items-center justify-center shrink-0">
                  2
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-black text-slate-900 truncate">
                    Active Offer Package ({selectedCount} / {targetOfferCount})
                  </h3>
                  <p className="text-[11px] sm:text-xs text-slate-500 truncate">
                    Choose Subject Type for each course &amp; save for Semester {selectedSemester || '-'}
                  </p>
                </div>
              </div>
              <span className="text-[11px] sm:text-xs font-bold text-teal-800 bg-teal-50 px-2.5 sm:px-3 py-1 rounded-full border border-teal-200/80 whitespace-nowrap shrink-0">
                {selectedTotalCredits} Credits
              </span>
            </div>

            {selectedCount === 0 ? (
              <div className="py-14 sm:py-20 px-4 text-center text-slate-400 space-y-2.5 border border-dashed border-slate-200 rounded-2xl bg-slate-50/40">
                <Layers className="w-9 h-9 text-slate-300 mx-auto" />
                <p className="text-xs font-bold text-slate-700">No courses selected yet</p>
                <p className="text-[11px] text-slate-400 max-w-xs mx-auto leading-relaxed">
                  Tick {targetOfferCount} subjects from the Master Syllabus Pool to build this semester&apos;s package.
                </p>
              </div>
            ) : (
              <div className="space-y-3 max-h-[420px] sm:max-h-[520px] overflow-y-auto pr-1">
                {selectedEntries.map(([basketItemId, meta], idx) => {
                  const isSwapTarget = swapTargetId === basketItemId;
                  const needsType = !meta.paper_type;

                  return (
                    <div
                      key={basketItemId}
                      className={`p-3 sm:p-3.5 rounded-2xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 ${
                        isSwapTarget
                          ? 'bg-indigo-50/80 border-indigo-400 shadow-xs'
                          : needsType && isEditing
                          ? 'bg-amber-50/40 border-amber-300'
                          : 'bg-slate-50/70 border-slate-200/80 hover:border-slate-300 hover:bg-white'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
                        <div className="w-6 h-6 rounded-lg bg-[#085447] text-white flex items-center justify-center text-xs font-black shrink-0">
                          {idx + 1}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <h4 className="text-xs font-bold text-slate-900 truncate">{meta.name}</h4>
                            {(meta.is_common || savedCommonSubjectIds.includes(String(basketItemId))) && (
                              <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[9px] font-extrabold uppercase shrink-0">
                                Sharing
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 font-mono mt-0.5 truncate">
                            {meta.code} · {meta.credits} Credits
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 sm:gap-2 w-full sm:w-auto shrink-0">
                        <select
                          disabled={!isEditing}
                          value={meta.paper_type || ''}
                          onChange={(e) => handlePaperTypeChange(basketItemId, e.target.value)}
                          className={`flex-1 sm:flex-initial min-w-0 px-2.5 py-2 sm:py-1.5 bg-white border rounded-xl text-xs font-bold outline-none shadow-2xs truncate ${
                            !isEditing
                              ? 'border-slate-200 text-slate-600 bg-slate-50 cursor-not-allowed'
                              : needsType
                              ? 'border-amber-400 text-amber-800 focus:border-amber-600 cursor-pointer'
                              : 'border-slate-200 text-[#085447] focus:border-[#085447] cursor-pointer'
                          }`}
                        >
                          <option value="">Select Subject Type</option>
                          {PAPER_TYPES.map((t) => (
                            <option key={t.value} value={t.value}>
                              {t.label}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          disabled={!isEditing}
                          onClick={() => handleInitiateSwap(basketItemId)}
                          className={`p-2 sm:p-1.5 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1 shrink-0 ${
                            !isEditing
                              ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                              : isSwapTarget
                              ? 'bg-indigo-600 text-white border-indigo-600 cursor-pointer'
                              : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer'
                          }`}
                          title={isEditing ? 'Swap with another course' : 'Click Edit to swap'}
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          disabled={!isEditing}
                          onClick={() => handleToggleSelectCourse({ basket_item_id: basketItemId })}
                          className={`p-2 sm:p-1.5 rounded-xl transition shrink-0 ${
                            !isEditing
                              ? 'text-slate-300 cursor-not-allowed'
                              : 'text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer'
                          }`}
                          title={isEditing ? 'Remove course from active package' : 'Click Edit to remove'}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-3">
            <span
              className={`text-xs font-bold text-center sm:text-left ${
                isFull && allSelectedHaveType ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {!isFull
                ? `Select ${targetOfferCount - selectedCount} more subject(s)`
                : !allSelectedHaveType
                ? `Choose Subject Type for ${missingPaperTypeItems.length} course(s)`
                : !isEditing && !hasUnsavedChanges
                ? `Saved & Locked (${targetOfferCount} of ${targetOfferCount}) — Click Edit to modify`
                : `Ready to Save (${targetOfferCount} of ${targetOfferCount})`}
            </span>
            <div className="flex items-center gap-2 w-full sm:w-auto">
              {!isReadOnlyMode && !isEditing && poolSubjects.length > 0 && (
                <button
                  type="button"
                  onClick={handleEnableEdit}
                  className="flex-1 sm:flex-initial px-4 py-2.5 bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5 text-[#085447]" />
                  <span>Edit</span>
                </button>
              )}
              {!isReadOnlyMode && (
                <button
                  type="button"
                  onClick={handleOpenCommonSubjectsBeforeSave}
                  disabled={isSaveActionDisabled}
                  className={`flex-1 sm:flex-initial px-5 py-2.5 rounded-xl text-xs font-bold transition shadow-xs flex items-center justify-center gap-1.5 ${
                    !isSaveActionDisabled
                      ? 'bg-[#085447] hover:bg-[#064237] text-white cursor-pointer'
                      : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                  }`}
                >
                  {saving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <Save className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>
                    {saving
                      ? 'Saving...'
                      : !isEditing && isFull && allSelectedHaveType && !hasUnsavedChanges
                      ? 'Saved ✓'
                      : 'Save Course Package'}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Footer Navigation */}
      <div className="p-4 sm:p-6 bg-white rounded-2xl sm:rounded-3xl border border-slate-200/70 shadow-[0_4px_20px_-4px_rgba(15,23,42,0.03)] flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <h4 className="text-sm font-black text-slate-900">Next Step: Faculty Subject Allocation</h4>
          <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
            Proceed to assign faculty members to each of the {selectedCount} active courses in this package.
          </p>
        </div>
        <button
          type="button"
          onClick={handleProceedToFacultyAllocation}
          className="w-full sm:w-auto px-5 py-2.5 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 shrink-0 cursor-pointer shadow-xs"
        >
          <span>Continue to Faculty Allocation</span>
          <ArrowRight className="w-4 h-4 shrink-0" />
        </button>
      </div>
    </div>
  );
}

export default function HodCourseBasket(props) {
  return <HodCourseBasketContent {...props} />;
}