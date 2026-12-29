import React, { useState, useEffect, useMemo, useCallback, useRef, Suspense, lazy } from 'react';
import {
  ArrowLeft,
  Search,
  CheckCircle2,
  Edit2,
  X,
  Loader2,
  Save,
  BookOpen,
  Check,
  AlertCircle,
  Download,
  ChevronRight,
  Clock,
  Layers,
  Sparkles,
} from 'lucide-react';
import { teacherService } from '../../../api/teacherService';
import apiClient from '../../../api/client';
import { useAuth } from '../../../context/AuthContext';
import { isMbaPgContext } from '../../pg/shared/isMbaPgScope';
import { isMcaPgContext } from '../../pg/shared/isMcaPgScope';
import SecondLanguageSelector, {
  buildDynamicLanguageOptions,
  resolveLanguageGroupForPaper,
} from '../../../components/common/SecondLanguageSelector';

const MbaStudentSelection = lazy(() => import('../../pg/mba/class-teacher/MbaStudentSelection'));
const McaCourseRegistration = lazy(() => import('../../pg/mca/class-teacher/McaCourseRegistration'));

function CourseRegistrationContent({
  onBack,
  onSelectStudentProfile,
  classId,
  initialSemester,
  cohortName,
}) {
  const { user } = useAuth();
  const [viewMode, setViewMode] = useState('list'); // 'list' | 'detail'

  // Master Data
  const [auditData, setAuditData] = useState(null);
  const [basketSubjects, setBasketSubjects] = useState([]);
  const [availableSemesters, setAvailableSemesters] = useState([]);
  const [selectedSemester, setSelectedSemester] = useState(initialSemester ? String(initialSemester) : '');
  const [loading, setLoading] = useState(true);

  // List View Filter State
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSubjectFilter, setSelectedSubjectFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Pagination (8 records per page)
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;

  // Selected Student for Bottom Preview Card
  const [selectedRowStudentId, setSelectedRowStudentId] = useState(null);

  // Detail View State
  const [activeStudent, setActiveStudent] = useState(null);
  const [dossierData, setDossierData] = useState(null);
  const [dossierLoading, setDossierLoading] = useState(false);

  // Modal State for Package Allocation
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalStudent, setModalStudent] = useState(null);
  const [modalConfig, setModalConfig] = useState(null);
  const [modalLoading, setModalLoading] = useState(false);

  // Sem 1 & 2 States
  const [selectedEnglishId, setSelectedEnglishId] = useState('');
  const [selectedLanguageDept, setSelectedLanguageDept] = useState('');
  const [selectedSecondLangId, setSelectedSecondLangId] = useState('');

  // Minors
  const [selectedMinor1DeptId, setSelectedMinor1DeptId] = useState('');
  const [selectedMinor1Id, setSelectedMinor1Id] = useState('');
  const [minor1Papers, setMinor1Papers] = useState([]);
  const [loadingM1Papers, setLoadingM1Papers] = useState(false);

  const [selectedMinor2DeptId, setSelectedMinor2DeptId] = useState('');
  const [selectedMinor2Id, setSelectedMinor2Id] = useState('');
  const [minor2Papers, setMinor2Papers] = useState([]);
  const [loadingM2Papers, setLoadingM2Papers] = useState(false);

  // MDC State (General MDC for S1/S2, Language MDC for S3)
  const [selectedMdcDeptId, setSelectedMdcDeptId] = useState('');
  const [selectedMdcId, setSelectedMdcId] = useState('');
  const [mdcPapers, setMdcPapers] = useState([]);
  const [loadingMdcPapers, setLoadingMdcPapers] = useState(false);

  // Senior Direct Selection State (Sem 4+)
  const [seniorSelectedIds, setSeniorSelectedIds] = useState(new Set());
  const [isSaving, setIsSaving] = useState(false);
  const assignModalReqRef = useRef(0);

  // 1. Fetch initial audit & class data
  const loadInitialData = useCallback(async (targetSem, targetClassId) => {
    try {
      setLoading(true);
      const semToFetch = targetSem !== undefined ? targetSem : selectedSemester || initialSemester;
      const classToFetch = targetClassId || classId;

      const params = {};
      if (classToFetch) params.class_id = classToFetch;
      if (semToFetch) params.semester = semToFetch;

      const auditRes = await teacherService.getCourseRegistrationAudit(params);
      setAuditData(auditRes);

      let semList = [];
      if (Array.isArray(auditRes?.enabled_semesters) && auditRes.enabled_semesters.length > 0) {
        semList = auditRes.enabled_semesters.map(Number).filter(Boolean);
      } else if (Array.isArray(auditRes?.semesters_available) && auditRes.semesters_available.length > 0) {
        semList = auditRes.semesters_available.map(Number).filter(Boolean);
      } else if (Array.isArray(auditRes?.baskets) && auditRes.baskets.length > 0) {
        semList = auditRes.baskets.map((b) => Number(b.semester_number)).filter(Boolean);
      }
      const uniqueSems = Array.from(new Set(semList)).sort((a, b) => a - b);

      const activeSem = auditRes?.active_semester
        ? String(auditRes.active_semester)
        : semToFetch
        ? String(semToFetch)
        : uniqueSems.length > 0
        ? String(uniqueSems[0])
        : initialSemester
        ? String(initialSemester)
        : '';

      setAvailableSemesters(uniqueSems.length > 0 ? uniqueSems : activeSem ? [Number(activeSem)] : []);
      setSelectedSemester(activeSem);

      if (auditRes?.students?.length > 0) {
        setSelectedRowStudentId(auditRes.students[0].student_id || auditRes.students[0].id);
      }
    } catch (err) {
      console.error('Failed to load initial audit:', err);
    } finally {
      setLoading(false);
    }
  }, [classId, initialSemester, selectedSemester]);

  useEffect(() => {
    loadInitialData(initialSemester, classId);
  }, [classId, initialSemester, loadInitialData]);

  // 2. Fetch live basket subjects for selected semester
  useEffect(() => {
    if (!selectedSemester) return;

    const matchedBasket = auditData?.baskets?.find(
      (b) => String(b.semester_number) === String(selectedSemester)
    );

    if (matchedBasket?.available_papers && matchedBasket.available_papers.length > 0) {
      setBasketSubjects(matchedBasket.available_papers);
    } else {
      apiClient
        .get('/academics/course-baskets/by-context/', {
          params: {
            semester: selectedSemester,
            academic_class_id: auditData?.academic_class_id || classId,
          },
        })
        .then((res) => {
          const subs = res.data?.subjects || res.data?.allocated_subjects || [];
          setBasketSubjects(
            subs.map((s) => ({
              item_id: s.basket_item_id || s.id,
              subject_code: s.code || s.subject_code,
              subject_name: s.name || s.subject_name,
              paper_type: s.paper_type || 'CORE',
              credits: s.credits || 4,
            }))
          );
        })
        .catch(() => {
          setBasketSubjects([]);
        });
    }
  }, [selectedSemester, auditData, classId]);

  const isMbaPg = useMemo(
    () =>
      isMbaPgContext({
        user,
        contextData: {
          academic_level: auditData?.academic_level || auditData?.program_level,
          department_code: auditData?.department_code || auditData?.program_code,
          department_name: auditData?.department_name || auditData?.class_name || cohortName,
        },
      }),
    [user, auditData, cohortName]
  );
  const isMcaPg = useMemo(
    () =>
      isMcaPgContext({
        user,
        contextData: {
          academic_level: auditData?.academic_level || auditData?.program_level,
          department_code: auditData?.department_code || auditData?.program_code,
          department_name: auditData?.department_name || auditData?.class_name || cohortName,
        },
      }),
    [user, auditData, cohortName]
  );

  const loadStudentDossier = async (student) => {
    if (!student) return;
    try {
      setActiveStudent(student);
      setViewMode('detail');
      setDossierLoading(true);

      const studentId = student.student_id || student.id;
      const res = await apiClient.get(`/students/${studentId}/dossier/`);
      setDossierData(res.data);
    } catch (err) {
      console.error('Failed to load student dossier:', err);
      setDossierData(null);
    } finally {
      setDossierLoading(false);
    }
  };

  const filteredStudents = useMemo(() => {
    return (auditData?.students || [])
      .map((s) => {
        const hasRegisteredSubjects =
          Array.isArray(s.registered_package) && s.registered_package.length > 0;
        const actualStatus = hasRegisteredSubjects ? 'Registered' : 'Pending';
        return { ...s, calculatedStatus: actualStatus };
      })
      .filter((s) => {
        const q = searchQuery.toLowerCase().trim();
        const matchSearch =
          !q ||
          s.full_name?.toLowerCase().includes(q) ||
          s.student_name?.toLowerCase().includes(q) ||
          s.username?.toLowerCase().includes(q) ||
          s.email?.toLowerCase().includes(q) ||
          String(s.admission_number || '').toLowerCase().includes(q) ||
          String(s.roll_number || '').toLowerCase().includes(q);

        const matchStatus = statusFilter === 'ALL' || s.calculatedStatus === statusFilter;

        let matchSubject = true;
        if (selectedSubjectFilter !== 'ALL') {
          const regPack = (s.registered_package || []).map((p) => p.toLowerCase());
          const targetSub = basketSubjects.find(
            (b) =>
              String(b.item_id) === String(selectedSubjectFilter) ||
              b.subject_code === selectedSubjectFilter
          );
          const subName = targetSub?.subject_name?.toLowerCase() || '';
          const subCode = targetSub?.subject_code?.toLowerCase() || '';
          matchSubject = regPack.some((p) => p.includes(subName) || p.includes(subCode));
        }

        return matchSearch && matchStatus && matchSubject;
      });
  }, [auditData?.students, searchQuery, statusFilter, selectedSubjectFilter, basketSubjects]);

  const totalPages = Math.ceil(filteredStudents.length / pageSize) || 1;
  const paginatedStudents = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredStudents.slice(start, start + pageSize);
  }, [filteredStudents, currentPage, pageSize]);

  const selectedRowStudent = useMemo(() => {
    if (!selectedRowStudentId) return filteredStudents[0] || null;
    return (
      filteredStudents.find((s) => String(s.student_id || s.id) === String(selectedRowStudentId)) ||
      filteredStudents[0] ||
      null
    );
  }, [selectedRowStudentId, filteredStudents]);

  const activeStudentIndex = useMemo(() => {
    if (!activeStudent) return -1;
    return filteredStudents.findIndex(
      (s) => String(s.student_id || s.id) === String(activeStudent.student_id || activeStudent.id)
    );
  }, [filteredStudents, activeStudent]);

  const handleNavigateStudent = (direction) => {
    if (filteredStudents.length === 0) return;
    let nextIdx = activeStudentIndex + direction;
    if (nextIdx < 0) nextIdx = filteredStudents.length - 1;
    if (nextIdx >= filteredStudents.length) nextIdx = 0;
    loadStudentDossier(filteredStudents[nextIdx]);
  };

  const allAvailableDepartments = useMemo(() => {
    return (
      modalConfig?.eligible_departments ||
      modalConfig?.minor_1_departments ||
      modalConfig?.minor_2_departments ||
      modalConfig?.mdc_departments ||
      []
    );
  }, [modalConfig]);
  const minor1Depts = useMemo(
    () => modalConfig?.minor_1_departments || allAvailableDepartments,
    [modalConfig, allAvailableDepartments]
  );
  const minor2Depts = useMemo(
    () => modalConfig?.minor_2_departments || allAvailableDepartments,
    [modalConfig, allAvailableDepartments]
  );
  const mdcDepts = useMemo(
    () => modalConfig?.mdc_departments || allAvailableDepartments,
    [modalConfig, allAvailableDepartments]
  );

  const currentModalSem = Number(modalConfig?.semester || selectedSemester || 1);
  const isSem1or2 = currentModalSem <= 2;
  const isSem3 = currentModalSem === 3;
  const isJuniorModal = currentModalSem <= 3;

  const pureCorePapers = useMemo(() => {
    return (modalConfig?.core_papers || []).filter((p) => {
      const type = String(p.paper_type || '').toUpperCase();
      return type !== 'AEC' && type !== 'SECOND_LANG' && type !== 'LANGUAGE';
    });
  }, [modalConfig]);

  const englishPapersList = useMemo(() => {
    const seen = new Set();
    const merged = [];
    const pushUnique = (p) => {
      const idKey = String(p?.item_id || p?.id || '');
      if (!idKey || seen.has(idKey)) return;
      seen.add(idKey);
      merged.push(p);
    };
    (modalConfig?.english_papers || []).forEach(pushUnique);
    (modalConfig?.core_papers || []).forEach((p) => {
      if (String(p.paper_type || '').toUpperCase() === 'AEC') pushUnique(p);
    });
    return merged;
  }, [modalConfig]);

  const languageOptions = useMemo(() => {
    return buildDynamicLanguageOptions(
      modalConfig?.second_language_groups,
      modalConfig?.second_language_papers || []
    );
  }, [modalConfig]);

  const deriveSem3Streams = (cfg) => {
    if (Array.isArray(cfg?.sem3_language_mdc_streams) && cfg.sem3_language_mdc_streams.length > 0) {
      return cfg.sem3_language_mdc_streams;
    }
    const combined = [...(cfg?.mdc_papers || [])];
    const matchStream = (p, streamKey) => {
      if (p.stream_id && p.stream_id === streamKey) return true;
      const code = (p.code || '').toUpperCase();
      const name = (p.name || '').toUpperCase();
      if (streamKey === 'COMM_ENG') return code.startsWith('CE') || code.startsWith('ENG') || name.includes('COMMUNICATIVE');
      if (streamKey === 'LIT_ENG') return code.startsWith('LIT') || name.includes('LITERATURE');
      if (streamKey === 'MAL_MDC') return code.startsWith('MAL') || code.startsWith('ML') || name.includes('MALAYALAM');
      if (streamKey === 'HIN_MDC') return code.startsWith('HIN') || code.startsWith('HN') || name.includes('HINDI');
      if (streamKey === 'ARB_MDC') return code.startsWith('ARB') || code.startsWith('AR') || name.includes('ARABIC');
      return false;
    };

    return [
      { id: 'COMM_ENG', name: 'Communicative English MDC', department_code: 'BA_CE', papers: combined.filter((p) => matchStream(p, 'COMM_ENG')) },
      { id: 'LIT_ENG', name: 'English Literature MDC', department_code: 'BA_LIT', papers: combined.filter((p) => matchStream(p, 'LIT_ENG')) },
      { id: 'MAL_MDC', name: 'Malayalam MDC', department_code: 'MAL', papers: combined.filter((p) => matchStream(p, 'MAL_MDC')) },
      { id: 'HIN_MDC', name: 'Hindi MDC', department_code: 'HIN', papers: combined.filter((p) => matchStream(p, 'HIN_MDC')) },
      { id: 'ARB_MDC', name: 'Arabic MDC', department_code: 'ARB', papers: combined.filter((p) => matchStream(p, 'ARB_MDC')) },
    ].filter((s) => (s.papers || []).length > 0);
  };

  const sem3LanguageMdcStreams = useMemo(() => {
    if (!isSem3) return [];
    return deriveSem3Streams(modalConfig);
  }, [isSem3, modalConfig]);

  const handleOpenAssignModal = async (student) => {
    const reqId = ++assignModalReqRef.current;
    if (isMbaPg) {
      setModalStudent(student);
      setModalConfig(null);
      setIsModalOpen(true);
      return;
    }
    try {
      setModalStudent(student);
      setModalConfig(null);
      setSelectedEnglishId('');
      setSelectedLanguageDept('');
      setSelectedSecondLangId('');
      setSelectedMinor1DeptId('');
      setSelectedMinor1Id('');
      setMinor1Papers([]);
      setSelectedMinor2DeptId('');
      setSelectedMinor2Id('');
      setMinor2Papers([]);
      setSelectedMdcDeptId('');
      setSelectedMdcId('');
      setMdcPapers([]);
      setSeniorSelectedIds(new Set());
      setIsModalOpen(true);
      setModalLoading(true);

      const studentId = student.student_id || student.id;
      const enrollmentId = student.enrollment_id;

      const cfg = await teacherService.getRegistrationConfig(
        studentId,
        enrollmentId,
        selectedSemester,
        auditData?.academic_class_id || classId
      );
      if (assignModalReqRef.current !== reqId) return;
      setModalConfig(cfg);

      const registeredIds = (cfg?.already_registered_ids || []).map(String);
      const isJunior = cfg?.is_junior_basket || Number(cfg?.semester) <= 3;
      const sem = Number(cfg?.semester || selectedSemester);

      if (isJunior) {
        if (sem <= 2) {
          const engSeen = new Set();
          const engList = [];
          const addEng = (p) => {
            const k = String(p?.item_id || p?.id || '');
            if (!k || engSeen.has(k)) return;
            engSeen.add(k);
            engList.push(p);
          };
          (cfg?.english_papers || []).forEach(addEng);
          (cfg?.core_papers || []).forEach((p) => {
            if (String(p.paper_type || '').toUpperCase() === 'AEC') addEng(p);
          });
          const hitEng = engList.find((p) => registeredIds.includes(String(p.item_id || p.id)));
          setSelectedEnglishId(hitEng ? String(hitEng.item_id || hitEng.id) : engList.length === 1 ? String(engList[0].item_id || engList[0].id) : '');

          const dynLangGroups = buildDynamicLanguageOptions(cfg?.second_language_groups, cfg?.second_language_papers || []);
          const secLangs = [...(cfg?.second_language_papers || []), ...dynLangGroups.flatMap((g) => g.papers || [])];
          const existingLang = secLangs.find((l) => registeredIds.includes(String(l.item_id || l.id)));
          if (existingLang) {
            setSelectedLanguageDept(resolveLanguageGroupForPaper(dynLangGroups, existingLang));
            setSelectedSecondLangId(String(existingLang.item_id || existingLang.id));
          } else {
            const groupsWithPapers = dynLangGroups.filter((g) => (g.papers || []).length > 0);
            if (groupsWithPapers.length === 1) {
              setSelectedLanguageDept(groupsWithPapers[0].id);
              setSelectedSecondLangId(
                groupsWithPapers[0].papers.length === 1
                  ? String(groupsWithPapers[0].papers[0].item_id || groupsWithPapers[0].papers[0].id)
                  : ''
              );
            }
          }
        }

        const m1Depts = cfg?.minor_1_departments || cfg?.eligible_departments || [];
        const m2Depts = cfg?.minor_2_departments || cfg?.eligible_departments || [];
        const mdcDepts = cfg?.mdc_departments || cfg?.eligible_departments || [];

        let m1Dept = '', m1Val = '', m1InitialPapers = [];
        let m2Dept = '', m2Val = '', m2InitialPapers = [];
        let mdcDept = '', mdcVal = '', mdcInitialPapers = [];

        if (registeredIds.length > 0) {
          for (const d of m1Depts) {
            const hit = (d.papers || []).find((p) => registeredIds.includes(String(p.item_id || p.id)));
            if (hit) {
              m1Dept = String(d.department_id);
              m1Val = String(hit.item_id || hit.id);
              m1InitialPapers = d.papers || [];
              break;
            }
          }
          for (const d of m2Depts) {
            const hit = (d.papers || []).find(
              (p) => registeredIds.includes(String(p.item_id || p.id)) && String(p.item_id || p.id) !== m1Val
            );
            if (hit) {
              m2Dept = String(d.department_id);
              m2Val = String(hit.item_id || hit.id);
              m2InitialPapers = d.papers || [];
              break;
            }
          }
          if (sem === 3) {
            const freshSem3Streams = deriveSem3Streams(cfg);
            const matchedStream = freshSem3Streams.find((st) =>
              (st.papers || []).some((p) => registeredIds.includes(String(p.item_id || p.id)))
            );
            if (matchedStream) {
              const hitPaper = (matchedStream.papers || []).find((p) =>
                registeredIds.includes(String(p.item_id || p.id))
              );
              mdcDept = matchedStream.id;
              mdcVal = hitPaper ? String(hitPaper.item_id || hitPaper.id) : '';
              mdcInitialPapers = matchedStream.papers || [];
            }
          } else {
            for (const d of mdcDepts) {
              const hit = (d.papers || []).find((p) => registeredIds.includes(String(p.item_id || p.id)));
              if (hit) {
                mdcDept = String(d.department_id);
                mdcVal = String(hit.item_id || hit.id);
                mdcInitialPapers = d.papers || [];
                break;
              }
            }
          }
        }

        setSelectedMinor1DeptId(m1Dept);
        setSelectedMinor1Id(m1Val);
        setMinor1Papers(m1InitialPapers);
        setSelectedMinor2DeptId(m2Dept);
        setSelectedMinor2Id(m2Val);
        setMinor2Papers(m2InitialPapers);
        setSelectedMdcDeptId(mdcDept);
        setSelectedMdcId(mdcVal);
        setMdcPapers(sem === 3 ? mdcInitialPapers : mdcInitialPapers.length > 0 ? mdcInitialPapers : cfg?.mdc_papers || []);
      } else {
        setSeniorSelectedIds(
          new Set(
            registeredIds.length > 0
              ? registeredIds
              : (cfg?.available_papers || []).map((p) => String(p.item_id))
          )
        );
      }
    } catch (err) {
      if (assignModalReqRef.current !== reqId) return;
      console.error('Failed to fetch registration config:', err);
    } finally {
      if (assignModalReqRef.current === reqId) setModalLoading(false);
    }
  };

  const handleLanguageStreamChange = (langCode) => {
    setSelectedLanguageDept(langCode);
    const opt = languageOptions.find((o) => o.id === langCode);
    setSelectedSecondLangId(opt?.papers?.length > 0 ? String(opt.papers[0].item_id) : '');
  };

  const handleMinor1DeptChange = async (deptId) => {
    setSelectedMinor1DeptId(deptId);
    setSelectedMinor1Id('');
    if (!deptId) return setMinor1Papers([]);
    try {
      setLoadingM1Papers(true);
      const res = await teacherService.getDepartmentPapers({ department_id: deptId, semester: currentModalSem, stream: 'MINOR_1' });
      const list = Array.isArray(res) ? res : res?.papers || [];
      setMinor1Papers(list);
      if (list.length === 1) {
        const onlyId = String(list[0].item_id || list[0].id);
        if (onlyId !== selectedMinor2Id && onlyId !== selectedMdcId) setSelectedMinor1Id(onlyId);
      }
    } catch {
      const fallback = minor1Depts.find((d) => String(d.department_id) === String(deptId))?.papers || [];
      setMinor1Papers(fallback);
    } finally {
      setLoadingM1Papers(false);
    }
  };

  const handleMinor2DeptChange = async (deptId) => {
    setSelectedMinor2DeptId(deptId);
    setSelectedMinor2Id('');
    if (!deptId) return setMinor2Papers([]);
    try {
      setLoadingM2Papers(true);
      const res = await teacherService.getDepartmentPapers({ department_id: deptId, semester: currentModalSem, stream: 'MINOR_2' });
      const list = Array.isArray(res) ? res : res?.papers || [];
      setMinor2Papers(list);
      if (list.length === 1) {
        const onlyId = String(list[0].item_id || list[0].id);
        if (onlyId !== selectedMinor1Id && onlyId !== selectedMdcId) setSelectedMinor2Id(onlyId);
      }
    } catch {
      const fallback = minor2Depts.find((d) => String(d.department_id) === String(deptId))?.papers || [];
      setMinor2Papers(fallback);
    } finally {
      setLoadingM2Papers(false);
    }
  };

  const handleMdcDeptChange = async (deptId) => {
    setSelectedMdcDeptId(deptId);
    setSelectedMdcId('');
    if (!deptId) return setMdcPapers([]);
    if (isSem3) {
      const papers = sem3LanguageMdcStreams.find((s) => s.id === deptId)?.papers || [];
      setMdcPapers(papers);
      if (papers.length === 1) setSelectedMdcId(String(papers[0].item_id || papers[0].id));
      return;
    }
    try {
      setLoadingMdcPapers(true);
      const res = await teacherService.getDepartmentPapers({ department_id: deptId, semester: currentModalSem, stream: 'MDC' });
      const list = Array.isArray(res) ? res : res?.papers || [];
      setMdcPapers(list);
      if (list.length === 1) {
        const onlyId = String(list[0].item_id || list[0].id);
        if (onlyId !== selectedMinor1Id && onlyId !== selectedMinor2Id) setSelectedMdcId(onlyId);
      }
    } catch {
      const fallback = mdcDepts.find((d) => String(d.department_id) === String(deptId))?.papers || modalConfig?.mdc_papers || [];
      setMdcPapers(fallback);
    } finally {
      setLoadingMdcPapers(false);
    }
  };

  const handleSaveModalRegistration = async () => {
    if (!modalStudent || !modalConfig) return;
    let finalIds = [];

    if (isJuniorModal) {
      pureCorePapers.forEach((p) => finalIds.push(String(p.item_id)));
      if (isSem1or2) {
        if (selectedEnglishId) finalIds.push(selectedEnglishId);
        else if (englishPapersList.length > 0) return alert('Please select the General English (AEC) course.');

        const hasAnyLangPapers = languageOptions.some((opt) => (opt.papers || []).length > 0);
        if (selectedSecondLangId) finalIds.push(selectedSecondLangId);
        else if (hasAnyLangPapers) return alert('Please select a Second Language paper.');
      }
      if (!selectedMinor1Id) return alert('Please select Minor 1 subject.');
      finalIds.push(selectedMinor1Id);
      if (!selectedMinor2Id) return alert('Please select Minor 2 subject.');
      finalIds.push(selectedMinor2Id);
      if (!selectedMdcId) {
        return alert(
          isSem3
            ? 'Please select Language MDC course (Communicative English / Literature / Second Language).'
            : 'Please select Multidisciplinary Course (MDC) subject.'
        );
      }
      finalIds.push(selectedMdcId);

      if (new Set(finalIds).size !== finalIds.length) {
        return alert('Policy Violation: Two or more selected courses are identical. Each course must be unique.');
      }
    } else {
      finalIds = Array.from(seniorSelectedIds);
      if (finalIds.length === 0) return alert('Please select courses to allocate for this student.');
    }

    try {
      setIsSaving(true);
      await teacherService.saveCompleteRegistration({
        enrollment_id: modalStudent.enrollment_id,
        student_id: modalStudent.student_id || modalStudent.id,
        semester: currentModalSem,
        selected_item_ids: finalIds.map((id) => parseInt(id, 10)),
      });

      setIsModalOpen(false);
      await loadInitialData(selectedSemester, auditData?.academic_class_id || classId);
      if (viewMode === 'detail' && activeStudent) await loadStudentDossier(activeStudent);
    } catch (err) {
      alert('Failed to save registration: ' + (err?.response?.data?.detail || err?.response?.data?.course_basket_item_id || err.message));
    } finally {
      setIsSaving(false);
    }
  };

  const handleExportCSV = () => {
    if (filteredStudents.length === 0) return;
    const headers = ['Student Name', 'Admission No', 'Roll No', 'Semester', 'Registered Courses', 'Status'];
    const rows = filteredStudents.map((s) => [
      `"${s.full_name || s.student_name}"`,
      s.admission_number || s.student_id,
      s.roll_number || '—',
      `Semester ${selectedSemester}`,
      `"${(s.registered_package || []).join(', ')}"`,
      s.calculatedStatus,
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', `Course_Registration_Sem_${selectedSemester}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const registeredCount = filteredStudents.filter((s) => s.calculatedStatus === 'Registered').length;
  const pendingCount = filteredStudents.filter((s) => s.calculatedStatus === 'Pending').length;

  const juniorSelectedCount =
    (pureCorePapers.length || 0) +
    (isSem1or2 && selectedEnglishId ? 1 : 0) +
    (isSem1or2 && selectedSecondLangId ? 1 : 0) +
    (selectedMinor1Id ? 1 : 0) +
    (selectedMinor2Id ? 1 : 0) +
    (selectedMdcId ? 1 : 0);

  const targetCount = isSem1or2
    ? 6
    : isSem3
    ? pureCorePapers.length + 3
    : modalConfig?.available_papers?.length || 6;

  const isFormComplete = isJuniorModal ? juniorSelectedCount === targetCount : seniorSelectedIds.size > 0;

  if (isMcaPg) {
    return (
      <Suspense
        fallback={
          <div className="p-10 text-center text-xs font-semibold text-slate-500">
            Loading PG MCA Direct Course Registration...
          </div>
        }
      >
        <McaCourseRegistration
          mode="CLASS_TEACHER"
          batch={auditData?.academic_year || auditData?.batch_name || cohortName || ''}
          initialSemester={selectedSemester || initialSemester || 1}
          onBack={onBack}
        />
      </Suspense>
    );
  }

  return (
    <div className="space-y-5 max-w-[1600px] mx-auto pb-16 font-sans text-slate-800 animate-fadeIn">

      {/* DETAIL VIEW */}
      {viewMode === 'detail' && activeStudent ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between text-xs text-slate-400 font-medium">
            <div className="flex items-center gap-1.5">
              <span className="hover:text-slate-600 cursor-pointer" onClick={() => setViewMode('list')}>Course Registration</span>
              <span>&gt;</span>
              <span>Semester {selectedSemester}</span>
              <span>&gt;</span>
              <span className="font-bold text-slate-700">{activeStudent.full_name || activeStudent.student_name}</span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-black text-slate-900 tracking-tight">Course registration</h1>
              <p className="text-xs text-slate-500 mt-0.5">
                View registered courses and academic history for the selected student
              </p>
            </div>
            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" /> Download registration slip
            </button>
          </div>

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#085447] hover:text-[#064237] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to batch students
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleNavigateStudent(-1)}
                className="px-3 py-1 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
              >
                &larr; Previous student
              </button>
              <button
                type="button"
                onClick={() => handleNavigateStudent(1)}
                className="px-3 py-1 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
              >
                Next student &rarr;
              </button>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-full bg-teal-100 text-teal-900 font-black text-base flex items-center justify-center shrink-0 border border-teal-200">
                {(activeStudent.full_name || activeStudent.student_name || 'ST').slice(0, 2).toUpperCase()}
              </div>
              <div>
                <h2 className="text-lg font-black text-slate-900 leading-snug">
                  {activeStudent.full_name || activeStudent.student_name}
                </h2>
                <p className="text-xs text-slate-400 font-medium mt-0.5">
                  {activeStudent.admission_number || activeStudent.student_id} | Semester {selectedSemester}
                </p>
              </div>
            </div>
            <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-xl flex items-center gap-2.5">
              <Clock className="w-4 h-4 text-amber-600 shrink-0" />
              <div>
                <span className="block text-xs font-black text-amber-900">Semester {selectedSemester} Status</span>
                <span className="block text-[10.5px] text-amber-800 font-medium">
                  {activeStudent.calculatedStatus === 'Registered' ? 'Registration completed · Verified' : 'Pending course registration'}
                </span>
              </div>
            </div>
          </div>

          {dossierLoading ? (
            <div className="py-20 flex flex-col items-center justify-center space-y-2">
              <Loader2 className="w-7 h-7 text-[#085447] animate-spin" />
              <span className="text-xs font-bold text-slate-500">Loading student registration history...</span>
            </div>
          ) : (
            <div className="space-y-4">
              {(
                dossierData?.progression_history || [
                  {
                    sem_number: selectedSemester,
                    is_current: true,
                    courses: basketSubjects.map((b) => ({
                      code: b.subject_code,
                      name: b.subject_name,
                      type: b.paper_type || 'Core',
                      credits: b.credits || 4,
                      status: activeStudent.calculatedStatus === 'Registered' ? 'Verified' : 'Pending',
                    })),
                  },
                ]
              ).map((semProg, idx) => {
                const semNum = semProg.sem_number || idx + 1;
                const semCourses = semProg.courses || [];
                const totalCreds = semCourses.reduce((sum, c) => sum + (c.credits || 4), 0);
                return (
                  <div key={idx} className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
                    <div className="p-4 border-b border-slate-100 flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <h3 className="text-sm font-black text-slate-900">Semester {semNum}</h3>
                        {activeStudent.calculatedStatus === 'Registered' ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 flex items-center gap-1">
                            <Check className="w-3 h-3 text-emerald-600" /> Verified
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 flex items-center gap-1">
                            <Clock className="w-3 h-3 text-amber-600" /> Pending registration
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-slate-400 font-medium">
                        {semCourses.length} courses registered | {totalCreds} credits
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50/70 border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                          <tr>
                            <th className="py-2.5 px-4">Course Code</th>
                            <th className="py-2.5 px-4">Course Name</th>
                            <th className="py-2.5 px-4">Type</th>
                            <th className="py-2.5 px-4 text-center">Credits</th>
                            <th className="py-2.5 px-4 text-right pr-4">Registration Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-medium">
                          {semCourses.map((c, cIdx) => (
                            <tr key={cIdx} className="hover:bg-slate-50/50">
                              <td className="py-2.5 px-4 font-mono font-bold text-slate-800">{c.code || c.subject_code}</td>
                              <td className="py-2.5 px-4 font-bold text-slate-900">{c.name || c.subject_name}</td>
                              <td className="py-2.5 px-4 text-slate-600">{c.type || c.paper_type || 'Core'}</td>
                              <td className="py-2.5 px-4 text-center font-mono text-slate-700">{c.credits || 4}</td>
                              <td className="py-2.5 px-4 text-right pr-4">
                                <span
                                  className={`text-[11px] font-bold ${
                                    c.status === 'Verified' ? 'text-emerald-700' : 'text-amber-700'
                                  }`}
                                >
                                  {c.status || (activeStudent.calculatedStatus === 'Registered' ? 'Verified' : 'Pending')}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* LIST VIEW */
        <div className="space-y-4">
          <div className="flex items-center justify-between text-xs text-slate-400 font-medium">
            <div className="flex items-center gap-1.5">
              <span>Class teacher</span>
              <span>&gt;</span>
              {onBack ? (
                <button
                  type="button"
                  onClick={onBack}
                  className="hover:text-slate-800 font-semibold cursor-pointer underline-offset-2 hover:underline"
                >
                  Students
                </button>
              ) : (
                <span>Students</span>
              )}
              <span>&gt;</span>
              <span className="font-bold text-slate-700">Course Registration</span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              {onBack && (
                <button
                  type="button"
                  onClick={onBack}
                  className="p-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-slate-600 hover:text-slate-900 transition shadow-2xs cursor-pointer"
                  title="Back to Students Directory"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
              )}
              <div>
                <h1 className="text-2xl font-black text-slate-900 tracking-tight">Course Registration</h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  Student course enrollments · {auditData?.class_name || cohortName || ''} · Semester {selectedSemester} · Academic year {auditData?.academic_year || auditData?.batch_name || ''}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleExportCSV}
              className="flex items-center gap-1.5 px-4 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export enrollments
            </button>
          </div>

          {/* Metric Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Students registered</span>
              <span className="text-3xl font-black text-slate-900 leading-none block">
                {registeredCount} / {filteredStudents.length}
              </span>
              <p className="text-[10px] text-slate-400">Total verified registrations</p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Semester credit load</span>
              <span className="text-3xl font-black text-slate-900 leading-none block">
                {basketSubjects.reduce((sum, b) => sum + (b.credits || 4), 0)}
              </span>
              <p className="text-[10px] text-slate-400">{basketSubjects.length} courses configured in basket</p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Outstanding registrations</span>
              <span className="text-3xl font-black text-amber-600 leading-none block">
                {String(pendingCount).padStart(2, '0')}
              </span>
              <p className="text-[10px] text-slate-400">Awaiting course package assignment</p>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white rounded-2xl border border-slate-200 p-3 shadow-xs">
            <div className="flex flex-wrap items-center gap-2.5 flex-1">
              <div className="relative min-w-[240px] max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search student name or admission no."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-[#085447] font-medium"
                />
              </div>

              <select
                value={selectedSemester}
                onChange={(e) => {
                  const newSem = e.target.value;
                  setSelectedSemester(newSem);
                  setCurrentPage(1);
                  loadInitialData(newSem, auditData?.academic_class_id || classId);
                }}
                className="px-3 py-1.5 bg-slate-50 border border-teal-300 rounded-xl text-xs font-bold text-[#085447] outline-none cursor-pointer"
              >
                {availableSemesters.map((sNum) => (
                  <option key={sNum} value={sNum}>
                    Semester {sNum}
                  </option>
                ))}
              </select>

              <select
                value={selectedSubjectFilter}
                onChange={(e) => {
                  setSelectedSubjectFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer max-w-[220px]"
              >
                <option value="ALL">All Courses ({basketSubjects.length})</option>
                {basketSubjects.map((b) => (
                  <option key={b.item_id} value={b.item_id}>
                    {b.subject_code} · {b.subject_name}
                  </option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
              >
                <option value="ALL">All Status</option>
                <option value="Registered">Registered</option>
                <option value="Pending">Pending</option>
              </select>
            </div>

            <span className="text-xs text-slate-400 font-bold px-2">{filteredStudents.length} students</span>
          </div>

          {/* Roster Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/70 border-b border-slate-200 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  <tr>
                    <th className="py-3 px-4">Student / Admission no.</th>
                    <th className="py-3 px-4 text-center">Roll no.</th>
                    <th className="py-3 px-4">Semester</th>
                    <th className="py-3 px-4">Selected courses</th>
                    <th className="py-3 px-4 text-center">Status</th>
                    <th className="py-3 px-4 text-center">Course Allocation</th>
                    <th className="py-3 px-4 text-right pr-4">History</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-400">
                        <Loader2 className="w-6 h-6 animate-spin text-[#085447] mx-auto mb-1" />
                        Loading course registration register...
                      </td>
                    </tr>
                  ) : paginatedStudents.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-400">
                        No students found matching your criteria.
                      </td>
                    </tr>
                  ) : (
                    paginatedStudents.map((s, idx) => {
                      const isSelectedRow = String(s.student_id || s.id) === String(selectedRowStudentId);
                      const isRegistered = s.calculatedStatus === 'Registered';
                      const regCoursesText = (s.registered_package || []).join(', ');
                      return (
                        <tr
                          key={s.student_id || s.enrollment_id}
                          onClick={() => setSelectedRowStudentId(s.student_id || s.id)}
                          className={`cursor-pointer transition ${
                            isSelectedRow ? 'bg-teal-50/40' : 'hover:bg-slate-50/60'
                          }`}
                        >
                          <td className="py-3 px-4">
                            <div className="font-bold text-slate-900">{s.full_name || s.student_name}</div>
                            <div className="text-[10px] font-mono text-slate-400 flex items-center gap-1.5 mt-0.5">
                              <span>{s.admission_number || s.student_id}</span>
                              {(s.username || s.email) && (
                                <span className="text-slate-500 font-medium">· {s.username || s.email}</span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-center font-mono font-bold text-slate-700">
                            {s.roll_number || String(idx + 1).padStart(2, '0')}
                          </td>
                          <td className="py-3 px-4 text-slate-600 font-bold">Semester {selectedSemester}</td>
                          <td className="py-3 px-4 max-w-xs">
                            <div className="font-bold text-slate-800 text-[11px] truncate">
                              {regCoursesText || 'No courses registered'}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {s.registered_package?.length || 0} papers registered
                            </div>
                          </td>
                          <td className="py-3 px-4 text-center">
                            <span
                              className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                                isRegistered
                                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                  : 'bg-amber-50 text-amber-800 border border-amber-200'
                              }`}
                            >
                              {s.calculatedStatus}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-center" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() => handleOpenAssignModal(s)}
                              className={`px-3 py-1 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer inline-flex items-center gap-1.5 ${
                                isRegistered
                                  ? 'bg-white border border-slate-200 hover:bg-slate-50 text-slate-700'
                                  : 'bg-[#085447] hover:bg-[#064237] text-white'
                              }`}
                            >
                              {isRegistered ? (
                                <>
                                  <Edit2 className="w-3 h-3 text-slate-500" />
                                  <span>Edit Package</span>
                                </>
                              ) : (
                                <span>{isMbaPg ? 'Register' : 'Assign Package'}</span>
                              )}
                            </button>
                          </td>
                          <td className="py-3 px-4 text-right pr-4">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                loadStudentDossier(s);
                              }}
                              className="p-1 rounded text-slate-400 hover:text-[#085447] cursor-pointer"
                              title="View student academic history"
                            >
                              <ChevronRight className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-4 border-t border-slate-200 text-xs text-slate-500">
              <span>
                Showing {filteredStudents.length > 0 ? (currentPage - 1) * pageSize + 1 : 0}–
                {Math.min(currentPage * pageSize, filteredStudents.length)} of {filteredStudents.length} students
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
                  disabled={currentPage === 1}
                  className="px-3 py-1.5 border border-slate-200 rounded-lg font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  Previous
                </button>
                <div className="flex items-center gap-1">
                  {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNum) => (
                    <button
                      key={pageNum}
                      type="button"
                      onClick={() => setCurrentPage(pageNum)}
                      className={`w-7 h-7 rounded-lg font-bold flex items-center justify-center transition cursor-pointer ${
                        currentPage === pageNum
                          ? 'bg-[#085447] text-white shadow-xs'
                          : 'hover:bg-slate-100 text-slate-600'
                      }`}
                    >
                      {pageNum}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setCurrentPage((prev) => Math.min(prev + 1, totalPages))}
                  disabled={currentPage === totalPages}
                  className="px-3 py-1.5 border border-slate-200 rounded-lg font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          </div>

          {/* BOTTOM PREVIEW CARD */}
          {selectedRowStudent && (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4 animate-fadeIn">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-slate-100 gap-2">
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    {selectedRowStudent.full_name || selectedRowStudent.student_name} · Enrolled Courses
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Semester {selectedSemester} · {selectedRowStudent.admission_number || selectedRowStudent.student_id} · Roll {selectedRowStudent.roll_number || '—'}
                  </p>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                    (selectedRowStudent.registered_package || []).length > 0
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {(selectedRowStudent.registered_package || []).length > 0
                    ? `${selectedRowStudent.registered_package.length} Courses Allocated`
                    : 'Registration Pending'}
                </span>
              </div>
              {!selectedRowStudent.registered_package || selectedRowStudent.registered_package.length === 0 ? (
                <div className="py-8 px-4 rounded-xl border border-dashed border-amber-200 bg-amber-50/40 text-center space-y-2">
                  <AlertCircle className="w-6 h-6 text-amber-600 mx-auto" />
                  <p className="text-xs font-bold text-slate-700">No courses allocated for this student yet.</p>
                  <p className="text-[11px] text-slate-400">
                    Click the &quot;Assign Package&quot; button in the table above to choose and allocate courses for Semester {selectedSemester}.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {selectedRowStudent.registered_package.map((pkgName, cIdx) => (
                    <div key={cIdx} className="p-3.5 rounded-xl border border-emerald-100 bg-emerald-50/30 flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <div className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
                          <Check className="w-4 h-4 text-emerald-700" />
                        </div>
                        <div>
                          <h4 className="font-bold text-xs text-slate-900">{pkgName}</h4>
                          <p className="text-[10px] text-slate-400">Allocated &amp; Active</p>
                        </div>
                      </div>
                      <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100/70 px-2 py-0.5 rounded-md">
                        Verified
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* PG MBA MODAL */}
      {isModalOpen && isMbaPg && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="w-full max-w-4xl my-auto">
            <Suspense
              fallback={
                <div className="bg-white rounded-3xl p-12 text-center text-xs font-semibold text-slate-500 shadow-2xl">
                  Loading MBA Course Package Allocation...
                </div>
              }
            >
              <MbaStudentSelection
                batch={auditData?.academic_year || auditData?.batch_name || cohortName || ''}
                semester={Number(selectedSemester || initialSemester || 3)}
                studentId={modalStudent?.student_id || modalStudent?.id || null}
                students={auditData?.students || []}
                isClassTeacher={true}
                onClose={() => setIsModalOpen(false)}
                onSelectionSaved={async () => {
                  await loadInitialData(selectedSemester, auditData?.academic_class_id || classId);
                }}
              />
            </Suspense>
          </div>
        </div>
      )}

      {/* ALLOCATION MODAL (UG / Non-MBA) */}
      {isModalOpen && !isMbaPg && modalConfig && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-black text-slate-900">
                  Course Package Allocation · {modalStudent?.full_name || modalStudent?.student_name}
                </h2>
                <p className="text-xs text-slate-500">
                  {modalConfig.class_name} · Semester {modalConfig.semester}
                  {isSem1or2
                    ? ' · FYUGP Sem 1/2 Foundation Package'
                    : isSem3
                    ? ' · FYUGP Sem 3 Language MDC Package'
                    : ` · College Basket (${modalConfig.available_papers?.length || 0} Courses)`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer p-1 rounded-lg hover:bg-slate-100 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {isJuniorModal ? (
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-teal-600" />
                      1. Department Core / Major Papers
                    </label>
                    <span className="text-[11px] font-bold text-teal-700 bg-teal-50 px-2 py-0.5 rounded-full border border-teal-200">
                      Auto-Enrolled ({pureCorePapers.length})
                    </span>
                  </div>
                  <div className="space-y-2">
                    {pureCorePapers.map((paper) => (
                      <div
                        key={paper.item_id}
                        className="p-3 rounded-xl border border-teal-200 bg-teal-50/50 flex items-center justify-between"
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-5 h-5 rounded-md bg-[#085447] text-white flex items-center justify-center text-xs">
                            ✓
                          </div>
                          <div>
                            <div className="font-bold text-xs text-slate-900">{paper.name}</div>
                            <div className="text-[10px] text-slate-500 font-mono">
                              {paper.code} · Faculty: {paper.faculty_name}
                            </div>
                          </div>
                        </div>
                        <span className="text-[10px] font-bold text-[#085447] bg-teal-100 px-2 py-0.5 rounded">
                          {paper.paper_type || 'CORE'} · {paper.credits} Cr
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {isSem1or2 && (
                  <>
                    <div className="p-4 bg-slate-50/90 rounded-2xl border border-slate-200 space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                          <BookOpen className="w-4 h-4 text-teal-700" />
                          2. General English / AEC Course
                        </h4>
                        {selectedEnglishId && (
                          <span className="text-[10px] text-emerald-600 font-bold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                            Selected ✓
                          </span>
                        )}
                      </div>
                      {englishPapersList.length === 0 ? (
                        <p className="text-[11px] font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                          No shared English / AEC subjects available for this department in this semester yet.
                        </p>
                      ) : (
                        <select
                          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer"
                          value={selectedEnglishId}
                          onChange={(e) => setSelectedEnglishId(e.target.value)}
                        >
                          <option value="">-- Select English Subject --</option>
                          {englishPapersList.map((p) => (
                            <option key={`eng-${p.item_id || p.id}`} value={p.item_id || p.id}>
                              {p.code} - {p.name} ({p.credits || 3} Cr{p.faculty_name ? ` · ${p.faculty_name}` : ''})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <SecondLanguageSelector
                      languageOptions={languageOptions}
                      selectedLanguageDept={selectedLanguageDept}
                      selectedSecondLangId={selectedSecondLangId}
                      onSelectLanguage={handleLanguageStreamChange}
                      onSelectPaper={setSelectedSecondLangId}
                    />
                  </>
                )}

                <div className="space-y-4 pt-3 border-t border-slate-100">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-indigo-600" />
                      {isSem1or2 ? '4. External Streams (Minor 1, Minor 2 & MDC)' : '2. External Streams (Minor 1, Minor 2 & Language MDC)'}
                    </label>
                    <span className="text-[11px] font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200">
                      Flexible Stream Selection
                    </span>
                  </div>

                  {/* Minor 1 */}
                  <div className="p-4 bg-slate-50/80 rounded-2xl border border-slate-200 space-y-3">
                    <h4 className="text-xs font-black text-slate-800">Minor 1 Stream</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <select
                        className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer"
                        value={selectedMinor1DeptId}
                        onChange={(e) => handleMinor1DeptChange(e.target.value)}
                      >
                        <option value="">-- Select Department --</option>
                        {minor1Depts.map((dept) => (
                          <option key={`m1-dept-${dept.department_id}`} value={dept.department_id}>
                            {dept.department_name} ({dept.department_code})
                          </option>
                        ))}
                      </select>
                      <select
                        className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer disabled:bg-slate-100"
                        disabled={!selectedMinor1DeptId || loadingM1Papers}
                        value={selectedMinor1Id}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val && (val === selectedMinor2Id || val === selectedMdcId)) {
                            return alert('This course is already selected in another stream. Please pick a distinct subject.');
                          }
                          setSelectedMinor1Id(val);
                        }}
                      >
                        <option value="">
                          {loadingM1Papers ? 'Loading papers...' : !selectedMinor1DeptId ? '-- Choose Department First --' : '-- Select Minor 1 Subject --'}
                        </option>
                        {minor1Papers.map((p) => (
                          <option key={`m1-sub-${p.item_id || p.id}`} value={p.item_id || p.id}>
                            {p.code} - {p.name} ({p.credits} Cr)
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Minor 2 */}
                  <div className="p-4 bg-slate-50/80 rounded-2xl border border-slate-200 space-y-3">
                    <h4 className="text-xs font-black text-slate-800">Minor 2 Stream</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <select
                        className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer"
                        value={selectedMinor2DeptId}
                        onChange={(e) => handleMinor2DeptChange(e.target.value)}
                      >
                        <option value="">-- Select Department --</option>
                        {minor2Depts.map((dept) => (
                          <option key={`m2-dept-${dept.department_id}`} value={dept.department_id}>
                            {dept.department_name} ({dept.department_code})
                          </option>
                        ))}
                      </select>
                      <select
                        className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer disabled:bg-slate-100"
                        disabled={!selectedMinor2DeptId || loadingM2Papers}
                        value={selectedMinor2Id}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val && (val === selectedMinor1Id || val === selectedMdcId)) {
                            return alert('This course is already selected in another stream. Please pick a distinct subject.');
                          }
                          setSelectedMinor2Id(val);
                        }}
                      >
                        <option value="">
                          {loadingM2Papers ? 'Loading papers...' : !selectedMinor2DeptId ? '-- Choose Department First --' : '-- Select Minor 2 Subject --'}
                        </option>
                        {minor2Papers.map((p) => (
                          <option key={`m2-sub-${p.item_id || p.id}`} value={p.item_id || p.id}>
                            {p.code} - {p.name} ({p.credits} Cr)
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* MDC */}
                  <div className="p-4 bg-slate-50/80 rounded-2xl border border-slate-200 space-y-3">
                    <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                      {isSem3 ? (
                        <>
                          <Sparkles className="w-4 h-4 text-purple-600" />
                          Semester 3 Language MDC Stream (Choice of 1)
                        </>
                      ) : (
                        'Multidisciplinary Course (MDC) Stream'
                      )}
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <select
                        className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer"
                        value={selectedMdcDeptId}
                        onChange={(e) => handleMdcDeptChange(e.target.value)}
                      >
                        <option value="">{isSem3 ? '-- Select Language Stream --' : '-- Select Department --'}</option>
                        {isSem3
                          ? sem3LanguageMdcStreams.map((st) => (
                              <option key={`mdc-stream-${st.id}`} value={st.id}>
                                {st.name} ({st.papers.length} Papers)
                              </option>
                            ))
                          : mdcDepts.map((dept) => (
                              <option key={`mdc-dept-${dept.department_id}`} value={dept.department_id}>
                                {dept.department_name} ({dept.department_code})
                              </option>
                            ))}
                      </select>
                      <select
                        className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer disabled:bg-slate-100"
                        disabled={!selectedMdcDeptId || loadingMdcPapers}
                        value={selectedMdcId}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val && (val === selectedMinor1Id || val === selectedMinor2Id)) {
                            return alert('This course is already selected in another stream. Please pick a distinct subject.');
                          }
                          setSelectedMdcId(val);
                        }}
                      >
                        <option value="">
                          {loadingMdcPapers ? 'Loading papers...' : !selectedMdcDeptId ? '-- Choose Stream First --' : '-- Select Subject --'}
                        </option>
                        {mdcPapers.map((p) => (
                          <option key={`mdc-sub-${p.item_id || p.id}`} value={p.item_id || p.id}>
                            {p.code} - {p.name} ({p.credits} Cr)
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                  <div>
                    <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                      Allocated Course Basket (Semester {modalConfig.semester})
                    </h4>
                    <p className="text-[11px] text-slate-400">
                      Direct cohort allocation · {modalConfig.available_papers?.length || 0} active papers assigned by HOD
                    </p>
                  </div>
                  <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                    College Basket
                  </span>
                </div>
                <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                  {(modalConfig.available_papers || []).map((paper) => {
                    const isChecked = seniorSelectedIds.has(String(paper.item_id));
                    return (
                      <div
                        key={paper.item_id}
                        onClick={() => {
                          const idStr = String(paper.item_id);
                          const next = new Set(seniorSelectedIds);
                          if (next.has(idStr)) next.delete(idStr);
                          else next.add(idStr);
                          setSeniorSelectedIds(next);
                        }}
                        className={`p-3 rounded-xl border transition cursor-pointer flex items-center justify-between ${
                          isChecked ? 'bg-teal-50/50 border-[#085447]' : 'bg-white border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <div
                            className={`w-5 h-5 rounded-md flex items-center justify-center text-xs font-bold ${
                              isChecked ? 'bg-[#085447] text-white' : 'bg-white border border-slate-300'
                            }`}
                          >
                            {isChecked ? '✓' : ''}
                          </div>
                          <div>
                            <div className="font-bold text-xs text-slate-900">{paper.name}</div>
                            <div className="text-[10px] text-slate-500 font-mono">
                              {paper.code} · Faculty: {paper.faculty_name}
                            </div>
                          </div>
                        </div>
                        <span className="text-[10px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
                          {paper.paper_type} · {paper.credits} Cr
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-4 border-t border-slate-100">
              <span className={`text-xs font-bold ${isFormComplete ? 'text-emerald-600' : 'text-amber-600'}`}>
                {isJuniorModal
                  ? `Selected: ${juniorSelectedCount} of ${targetCount} Required Subjects ${isFormComplete ? '✓ (Ready)' : ''}`
                  : `Selected: ${seniorSelectedIds.size} of ${modalConfig.available_papers?.length || 0} Subjects`}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 border border-slate-200 rounded-xl text-slate-600 font-bold hover:bg-slate-50 cursor-pointer text-xs"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveModalRegistration}
                  disabled={isSaving || !isFormComplete}
                  className={`px-5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                    isFormComplete
                      ? 'bg-[#085447] hover:bg-[#064237] text-white shadow-xs'
                      : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                  }`}
                >
                  {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  <span>Save Package</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function CourseRegistration(props) {
  return <CourseRegistrationContent {...props} />;
}