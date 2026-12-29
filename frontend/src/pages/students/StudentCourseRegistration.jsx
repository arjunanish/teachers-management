import React, { useState, useEffect, useMemo, useCallback, Suspense, lazy } from 'react';
import {
  Download,
  Info,
  CheckCircle2,
  Clock,
  SlidersHorizontal,
  X,
  BookOpen,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Languages,
  Sparkles,
  Check,
  Loader2,
  Printer,
  Layers,
  GraduationCap
} from 'lucide-react';
import studentService from '../../api/studentService';
import { useAuth } from '../../context/AuthContext';
import { isMbaPgContext } from '../pg/shared/isMbaPgScope';
import { isMcaPgContext } from '../pg/shared/isMcaPgScope';
import SecondLanguageSelector, {
  buildDynamicLanguageOptions,
  resolveLanguageGroupForPaper,
} from '../../components/common/SecondLanguageSelector';

const MbaStudentSelection = lazy(() => import('../pg/mba/student/MbaStudentSelection'));
const McaCourseRegistration = lazy(() => import('../pg/mca/student/McaCourseRegistration'));

const StudentCourseRegistration = () => {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [regData, setRegData] = useState(null);
  const [selectedSem, setSelectedSem] = useState(null);
  const [showFullHistory, setShowFullHistory] = useState(false);

  // FYUGP Modal State matching Class Teacher Course Registration
  const [showSelectModal, setShowSelectModal] = useState(false);

  // Sem 1 & 2 Specific States
  const [selectedEnglishId, setSelectedEnglishId] = useState('');
  const [selectedLanguageDept, setSelectedLanguageDept] = useState('');
  const [selectedSecondLangId, setSelectedSecondLangId] = useState('');

  // Minor 1 States
  const [selectedMinor1DeptId, setSelectedMinor1DeptId] = useState('');
  const [selectedMinor1Id, setSelectedMinor1Id] = useState('');
  const [minor1Papers, setMinor1Papers] = useState([]);
  const [loadingM1Papers, setLoadingM1Papers] = useState(false);

  // Minor 2 States
  const [selectedMinor2DeptId, setSelectedMinor2DeptId] = useState('');
  const [selectedMinor2Id, setSelectedMinor2Id] = useState('');
  const [minor2Papers, setMinor2Papers] = useState([]);
  const [loadingM2Papers, setLoadingM2Papers] = useState(false);

  // MDC States (Semester 1, 2 & 3)
  const [selectedMdcDeptId, setSelectedMdcDeptId] = useState('');
  const [selectedMdcId, setSelectedMdcId] = useState('');
  const [mdcPapers, setMdcPapers] = useState([]);
  const [loadingMdcPapers, setLoadingMdcPapers] = useState(false);

  // Senior State (Sem 4, 5, 6, 7, 8)
  const [seniorSelectedIds, setSeniorSelectedIds] = useState(new Set());

  const fetchCourseRegistration = useCallback(async (semesterParam = null) => {
    try {
      setLoading(true);
      setError('');
      const data = await studentService.getCourseRegistration(semesterParam);
      setRegData(data);
      if (data?.current_semester) {
        setSelectedSem(data.current_semester);
      }
    } catch (err) {
      setError(err?.response?.data?.detail || 'Unable to load course registration details.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchCourseRegistration();
  }, [fetchCourseRegistration]);

  const currentSem = regData?.current_semester || 1;
  const student = regData?.student || {};
  const summary = regData?.summary || {};
  const semesterTabs = regData?.semester_tabs || [];
  const activeReg = regData?.active_registration || {};
  const pastRegistrations = regData?.past_registrations || [];
  const basketOptions = regData?.available_baskets || {};

  const isMbaPg = useMemo(
    () =>
      isMbaPgContext({
        user,
        contextData: {
          academic_level: student?.academic_level || user?.academic_level,
          department_code: student?.department_code || user?.department_code,
          department_name: student?.department_name || user?.department_name,
        },
      }),
    [user, student]
  );
  const isMcaPg = useMemo(
    () =>
      isMcaPgContext({
        user,
        contextData: {
          academic_level: student?.academic_level || user?.academic_level,
          department_code: student?.department_code || user?.department_code,
          department_name: student?.department_name || user?.department_name,
        },
      }),
    [user, student]
  );

  const isJuniorModal = currentSem <= 3;
  const isSem1or2 = currentSem === 1 || currentSem === 2;
  const isSem3 = currentSem === 3;
  const isSenior = currentSem >= 4;

  // 1. Mandatory Pure Home Department Cores (DSC, CORE, MAJOR, VAC, SEC, PRACTICAL, FOUNDATION)
  // Strictly excludes outward-offered electives (Minor 1, Minor 2, MDC) and Language papers
  const pureCorePapers = useMemo(() => {
    return (basketOptions.core_papers || basketOptions.core_courses || []).filter(p => {
      const type = String(p.paper_type || p.category || p.course_type || '').toUpperCase();
      const isElective = type.includes('MINOR') || type.includes('MDC') || type.includes('MULTI');
      return !isElective && type !== 'AEC' && type !== 'SECOND_LANG' && type !== 'LANGUAGE';
    });
  }, [basketOptions]);

  // English Papers (Sem 1 & 2)
  const englishPapersList = useMemo(() => {
    return basketOptions.english_papers || basketOptions.english_courses || [];
  }, [basketOptions]);

  // Second Language Options (Sem 1 & 2, dynamic across active language departments)
  const secondLanguagePapers = basketOptions.second_language_papers || basketOptions.language_courses || [];
  const languageOptions = useMemo(() => {
    return buildDynamicLanguageOptions(basketOptions.second_language_groups, secondLanguagePapers);
  }, [basketOptions.second_language_groups, secondLanguagePapers]);

  // Semester 3 Language MDC Streams (Communicative English, English Literature, Malayalam, Hindi, Arabic)
  const sem3LanguageMdcStreams = basketOptions.sem3_language_mdc_streams || [];

  // Eligible External Departments for Elective Streams (Strictly excludes student's own & allied departments)
  const allAvailableDepartments = basketOptions.eligible_departments || basketOptions.departments || [];
  const minor1Depts = basketOptions.minor_1_departments || allAvailableDepartments;
  const minor2Depts = basketOptions.minor_2_departments || allAvailableDepartments;
  const mdcDepts = basketOptions.mdc_departments || allAvailableDepartments;

  // Active language papers based on selected language stream in S1/S2
  const activeLanguagePapers = useMemo(() => {
    if (!selectedLanguageDept) return [];
    const opt = languageOptions.find(o => o.id === selectedLanguageDept);
    return opt?.papers || [];
  }, [selectedLanguageDept, languageOptions]);

  // Open modal and pre-fill selections based on registered courses
  const handleOpenModal = () => {
    setError('');
    setSuccessMsg('');
    if (isMbaPg) {
      setShowSelectModal(true);
      return;
    }

    const existingOpted = activeReg.opted_courses || [];
    const registeredIds = (basketOptions.already_registered_ids || []).map(String);

    if (isJuniorModal) {
      // 1. English (S1 & S2)
      if (isSem1or2) {
        const engCourse = existingOpted.find(c => {
          const cat = (c.category || c.course_type || '').toUpperCase();
          const name = (c.name || c.course_name || '').toUpperCase();
          const code = (c.code || c.course_code || '').toUpperCase();
          return cat === 'AEC' || name.includes('ENGLISH') || code.startsWith('ENG');
        });
        if (engCourse) {
          setSelectedEnglishId(String(engCourse.item_id || engCourse.id));
        } else if (englishPapersList.length === 1) {
          setSelectedEnglishId(String(englishPapersList[0].item_id || englishPapersList[0].id));
        } else {
          setSelectedEnglishId('');
        }

        // 2. Second Language (S1 & S2, dynamically matched across all active languages)
        const langCourse = existingOpted.find(c => {
          const cat = (c.category || c.course_type || '').toUpperCase();
          const code = (c.code || c.course_code || '').toUpperCase();
          if (cat === 'SECOND_LANG' || cat === 'LANGUAGE') return true;
          return languageOptions.some(opt =>
            (opt.papers || []).some(p => String(p.item_id || p.id) === String(c.item_id || c.id)) ||
            code.includes(String(opt.id || '').toUpperCase())
          );
        });

        if (langCourse) {
          const itemIdStr = String(langCourse.item_id || langCourse.id);
          const matchedDept = resolveLanguageGroupForPaper(languageOptions, langCourse);
          setSelectedLanguageDept(matchedDept || languageOptions[0]?.id || '');
          setSelectedSecondLangId(itemIdStr);
        } else {
          const langsWithPapers = languageOptions.filter((opt) => (opt.papers || []).length > 0);
          if (langsWithPapers.length === 1) {
            setSelectedLanguageDept(langsWithPapers[0].id);
            if (langsWithPapers[0].papers.length === 1) {
              setSelectedSecondLangId(String(langsWithPapers[0].papers[0].item_id || langsWithPapers[0].papers[0].id));
            } else {
              setSelectedSecondLangId('');
            }
          } else {
            setSelectedLanguageDept('');
            setSelectedSecondLangId('');
          }
        }
      }

      // 3. Minor 1 (Strictly External - Never own department)
      const m1Course = existingOpted.find(c => {
        const cat = (c.category || c.course_type || '').toUpperCase();
        const isM1 = cat.includes('MINOR 1') || cat.includes('MINOR_1') || cat === 'MINOR';
        const offDeptId = c.offering_department_id || c.department_id;
        const isOwn = student.department_id && String(offDeptId) === String(student.department_id);
        return isM1 && !isOwn;
      });
      if (m1Course) {
        const deptId = String(m1Course.offering_department_id || m1Course.department_id || '');
        setSelectedMinor1DeptId(deptId);
        setSelectedMinor1Id(String(m1Course.item_id || m1Course.id));
        if (deptId) {
          studentService.getDepartmentPapers({ department_id: deptId, semester: currentSem, stream: 'MINOR_1' })
            .then(res => setMinor1Papers(res || []))
            .catch(() => {
              const d = minor1Depts.find(x => String(x.department_id || x.id) === deptId);
              setMinor1Papers(d?.papers || []);
            });
        }
      } else {
        setSelectedMinor1DeptId('');
        setSelectedMinor1Id('');
        setMinor1Papers([]);
      }

      // 4. Minor 2 (Strictly External - Never own department)
      const m2Course = existingOpted.find(c => {
        const cat = (c.category || c.course_type || '').toUpperCase();
        const isM2 = cat.includes('MINOR 2') || cat.includes('MINOR_2');
        const offDeptId = c.offering_department_id || c.department_id;
        const isOwn = student.department_id && String(offDeptId) === String(student.department_id);
        return isM2 && !isOwn;
      });
      if (m2Course) {
        const deptId = String(m2Course.offering_department_id || m2Course.department_id || '');
        setSelectedMinor2DeptId(deptId);
        setSelectedMinor2Id(String(m2Course.item_id || m2Course.id));
        if (deptId) {
          studentService.getDepartmentPapers({ department_id: deptId, semester: currentSem, stream: 'MINOR_2' })
            .then(res => setMinor2Papers(res || []))
            .catch(() => {
              const d = minor2Depts.find(x => String(x.department_id || x.id) === deptId);
              setMinor2Papers(d?.papers || []);
            });
        }
      } else {
        setSelectedMinor2DeptId('');
        setSelectedMinor2Id('');
        setMinor2Papers([]);
      }

      // 5. MDC (Strictly External - Never own non-language department)
      const mdcCourse = existingOpted.find(c => {
        const cat = (c.category || c.course_type || '').toUpperCase();
        const isMdc = cat.includes('MDC') || cat.includes('MULTI');
        if (!isMdc) return false;
        const itemIdStr = String(c.item_id || c.id);
        const inMdcStream = sem3LanguageMdcStreams.some(st =>
          (st.papers || []).some(p => String(p.item_id || p.id) === itemIdStr)
        );
        if (inMdcStream) return true;
        const codeUp = (c.code || c.course_code || '').toUpperCase();
        const nameUp = (c.name || c.course_name || '').toUpperCase();
        const isLangMdc = (
          codeUp.startsWith('MAL') || codeUp.startsWith('ML') || nameUp.includes('MALAYALAM') ||
          codeUp.startsWith('HIN') || codeUp.startsWith('HN') || nameUp.includes('HINDI') ||
          codeUp.startsWith('ARB') || codeUp.startsWith('AR') || nameUp.includes('ARABIC') ||
          codeUp.startsWith('ENG') || codeUp.startsWith('LIT') || nameUp.includes('ENGLISH') || nameUp.includes('LITERATURE')
        );
        if (isLangMdc) return true;
        const offDeptId = c.offering_department_id || c.department_id;
        const isOwn = student.department_id && String(offDeptId) === String(student.department_id);
        return !isOwn;
      });
      if (mdcCourse) {
        const itemId = String(mdcCourse.item_id || mdcCourse.id);
        if (isSem3) {
          const matchedStream = sem3LanguageMdcStreams.find(st =>
            st.papers?.some(p => String(p.item_id || p.id) === itemId)
          ) || sem3LanguageMdcStreams.find(st => st.id === mdcCourse.stream_id);
          if (matchedStream) {
            setSelectedMdcDeptId(matchedStream.id);
            setMdcPapers(matchedStream.papers || []);
          } else {
            setSelectedMdcDeptId('');
            setMdcPapers(basketOptions.mdc_papers || []);
          }
        } else {
          const deptId = String(mdcCourse.offering_department_id || mdcCourse.department_id || '');
          setSelectedMdcDeptId(deptId);
          if (deptId) {
            studentService.getDepartmentPapers({ department_id: deptId, semester: currentSem, stream: 'MDC' })
              .then(res => setMdcPapers(res || []))
              .catch(() => {
                const d = mdcDepts.find(x => String(x.department_id || x.id) === deptId);
                setMdcPapers(d?.papers || basketOptions.mdc_papers || []);
              });
          }
        }
        setSelectedMdcId(itemId);
      } else {
        setSelectedMdcDeptId('');
        setSelectedMdcId('');
        setMdcPapers(isSem3 ? [] : (basketOptions.mdc_papers || []));
      }
    } else {
      // Senior Workflow (Sem 4+)
      if (registeredIds.length > 0) {
        setSeniorSelectedIds(new Set(registeredIds));
      } else {
        const allItemIds = (basketOptions.available_papers || basketOptions.core_papers || []).map(p => String(p.item_id || p.id));
        setSeniorSelectedIds(new Set(allItemIds));
      }
    }

    setShowSelectModal(true);
  };

  const handleLanguageStreamChange = (langCode) => {
    setSelectedLanguageDept(langCode);
    const opt = languageOptions.find(o => o.id === langCode);
    if (opt?.papers?.length > 0) {
      setSelectedSecondLangId(String(opt.papers[0].item_id || opt.papers[0].id));
    } else {
      setSelectedSecondLangId('');
    }
  };

  const handleMinor1DeptChange = async (deptId) => {
    setSelectedMinor1DeptId(deptId);
    setSelectedMinor1Id('');
    if (!deptId) {
      setMinor1Papers([]);
      return;
    }
    try {
      setLoadingM1Papers(true);
      const papers = await studentService.getDepartmentPapers({
        department_id: deptId,
        semester: currentSem,
        stream: 'MINOR_1'
      });
      const list = Array.isArray(papers) ? papers : [];
      setMinor1Papers(list);
      if (list.length === 1) {
        const onlyId = String(list[0].item_id || list[0].id);
        if (onlyId !== selectedMinor2Id && onlyId !== selectedMdcId) {
          setSelectedMinor1Id(onlyId);
        }
      }
    } catch (err) {
      console.error('Failed to fetch Minor 1 papers:', err);
      const dept = minor1Depts.find(d => String(d.department_id || d.id) === String(deptId));
      const fallback = dept?.papers || [];
      setMinor1Papers(fallback);
      if (fallback.length === 1) {
        const onlyId = String(fallback[0].item_id || fallback[0].id);
        if (onlyId !== selectedMinor2Id && onlyId !== selectedMdcId) {
          setSelectedMinor1Id(onlyId);
        }
      }
    } finally {
      setLoadingM1Papers(false);
    }
  };

  const handleMinor2DeptChange = async (deptId) => {
    setSelectedMinor2DeptId(deptId);
    setSelectedMinor2Id('');
    if (!deptId) {
      setMinor2Papers([]);
      return;
    }
    try {
      setLoadingM2Papers(true);
      const papers = await studentService.getDepartmentPapers({
        department_id: deptId,
        semester: currentSem,
        stream: 'MINOR_2'
      });
      const list = Array.isArray(papers) ? papers : [];
      setMinor2Papers(list);
      if (list.length === 1) {
        const onlyId = String(list[0].item_id || list[0].id);
        if (onlyId !== selectedMinor1Id && onlyId !== selectedMdcId) {
          setSelectedMinor2Id(onlyId);
        }
      }
    } catch (err) {
      console.error('Failed to fetch Minor 2 papers:', err);
      const dept = minor2Depts.find(d => String(d.department_id || d.id) === String(deptId));
      const fallback = dept?.papers || [];
      setMinor2Papers(fallback);
      if (fallback.length === 1) {
        const onlyId = String(fallback[0].item_id || fallback[0].id);
        if (onlyId !== selectedMinor1Id && onlyId !== selectedMdcId) {
          setSelectedMinor2Id(onlyId);
        }
      }
    } finally {
      setLoadingM2Papers(false);
    }
  };

  const handleMdcDeptChange = async (deptId) => {
    setSelectedMdcDeptId(deptId);
    setSelectedMdcId('');
    if (!deptId) {
      setMdcPapers([]);
      return;
    }

    if (isSem3) {
      const stream = sem3LanguageMdcStreams.find(s => s.id === deptId);
      const papers = stream?.papers || [];
      setMdcPapers(papers);
      if (papers.length === 1) {
        const onlyId = String(papers[0].item_id || papers[0].id);
        if (onlyId !== selectedMinor1Id && onlyId !== selectedMinor2Id) {
          setSelectedMdcId(onlyId);
        }
      }
      return;
    }

    try {
      setLoadingMdcPapers(true);
      const papers = await studentService.getDepartmentPapers({
        department_id: deptId,
        semester: currentSem,
        stream: 'MDC'
      });
      const list = Array.isArray(papers) ? papers : [];
      setMdcPapers(list);
      if (list.length === 1) {
        const onlyId = String(list[0].item_id || list[0].id);
        if (onlyId !== selectedMinor1Id && onlyId !== selectedMinor2Id) {
          setSelectedMdcId(onlyId);
        }
      }
    } catch (err) {
      console.error('Failed to fetch MDC papers:', err);
      const dept = mdcDepts.find(d => String(d.department_id || d.id) === String(deptId));
      const fallback = dept?.papers || basketOptions.mdc_papers || [];
      setMdcPapers(fallback);
      if (fallback.length === 1) {
        const onlyId = String(fallback[0].item_id || fallback[0].id);
        if (onlyId !== selectedMinor1Id && onlyId !== selectedMinor2Id) {
          setSelectedMdcId(onlyId);
        }
      }
    } finally {
      setLoadingMdcPapers(false);
    }
  };

  // Submit Registration Package
  const handleSubmitRegistration = async (e) => {
    if (e && e.preventDefault) e.preventDefault();

    let finalIds = [];

    if (isJuniorModal) {
      // 1. Mandatory Core Papers
      pureCorePapers.forEach(p => finalIds.push(String(p.item_id || p.id)));

      if (isSem1or2) {
        // 2. English AEC Subject (required when offerings exist)
        if (selectedEnglishId) {
          finalIds.push(selectedEnglishId);
        } else if (englishPapersList.length > 0) {
          setError('Please select the General English (AEC) course.');
          return;
        }

        // 3. Second Language Subject (required when offerings exist)
        const hasAnyLangPapers = languageOptions.some((opt) => (opt.papers || []).length > 0);
        if (selectedSecondLangId) {
          finalIds.push(selectedSecondLangId);
        } else if (hasAnyLangPapers) {
          setError('Please select a Second Language subject.');
          return;
        }
      }

      // 4. Minor 1
      if (!selectedMinor1Id) {
        setError('Please select Minor 1 subject.');
        return;
      }
      finalIds.push(selectedMinor1Id);

      // 5. Minor 2
      if (!selectedMinor2Id) {
        setError('Please select Minor 2 subject.');
        return;
      }
      finalIds.push(selectedMinor2Id);

      // 6. MDC Subject (Language MDC in S3)
      if (!selectedMdcId) {
        setError(isSem3 ? 'Please select Language MDC course (Communicative English / Literature / Second Language).' : 'Please select Multidisciplinary Course (MDC) subject.');
        return;
      }
      finalIds.push(selectedMdcId);

      // Prevent exact duplicate subject selections
      const uniqueChecker = new Set(finalIds);
      if (uniqueChecker.size !== finalIds.length) {
        setError('Policy Violation: Two or more selected courses are identical. Each course must be unique.');
        return;
      }
    } else {
      finalIds = Array.from(seniorSelectedIds);
      if (finalIds.length === 0) {
        setError('Please select at least one course for registration.');
        return;
      }
    }

    try {
      setSubmitting(true);
      setError('');
      setSuccessMsg('');

      const cleanItemIds = finalIds.map(id => parseInt(id, 10)).filter(id => !isNaN(id) && id > 0);

      await studentService.submitCourseRegistration({
        semester: currentSem,
        selected_item_ids: cleanItemIds,
        course_ids: cleanItemIds,
      });

      setShowSelectModal(false);
      setSuccessMsg(`Semester ${currentSem} course registration submitted successfully for Class Teacher verification.`);
      await fetchCourseRegistration(currentSem);
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to submit course registration.');
    } finally {
      setSubmitting(false);
    }
  };

  // Displayed semester data based on pill selection
  const viewedSemesterBlock = useMemo(() => {
    if (!selectedSem || selectedSem === currentSem) {
      // Exclude any mistaken own-department Minor/MDC from display
      const filteredCurrentCourses = (activeReg.opted_courses || []).filter(c => {
        if (!isMbaPg && currentSem <= 3) {
          const cat = (c.category || c.course_type || '').toUpperCase();
          const isElective = cat.includes('MINOR') || cat.includes('MDC') || cat.includes('MULTI');
          const codeUp = (c.code || c.course_code || '').toUpperCase();
          const nameUp = (c.name || c.course_name || '').toUpperCase();
          const isSecondLangMdc =
            cat.includes('MDC') &&
            (codeUp.startsWith('MAL') ||
              codeUp.startsWith('HIN') ||
              codeUp.startsWith('ARB') ||
              nameUp.includes('MALAYALAM') ||
              nameUp.includes('HINDI') ||
              nameUp.includes('ARABIC'));
          const offDeptId = c.offering_department_id || c.department_id;
          if (isElective && !isSecondLangMdc && student.department_id && String(offDeptId) === String(student.department_id)) {
            return false;
          }
        }
        return true;
      });

      const totalCreds = filteredCurrentCourses.reduce((acc, c) => acc + (Number(c.credits) || 0), 0);

      return {
        semester: currentSem,
        isCurrent: true,
        status: activeReg.status || 'Pending Verification',
        requestId: activeReg.request_id || `REG-${student.admission_number || 'STU'}-S${currentSem}`,
        totalCredits: totalCreds || activeReg.total_credits || 0,
        courses: filteredCurrentCourses,
      };
    }

    const pastCourses = pastRegistrations.filter((c) => c.semester === selectedSem);
    const credits = pastCourses.reduce((acc, item) => acc + (Number(item.credits) || 0), 0);
    return {
      semester: selectedSem,
      isCurrent: false,
      status: 'Verified',
      requestId: `REG-${student.admission_number || 'STU'}-S${selectedSem}`,
      totalCredits: credits,
      courses: pastCourses,
    };
  }, [selectedSem, currentSem, activeReg, pastRegistrations, student.admission_number, student.department_id, isMbaPg]);

  const renderStatusBadge = (status) => {
    const normalized = (status || '').toLowerCase();
    if (normalized.includes('verified') || normalized.includes('approved')) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
          <CheckCircle2 className="w-3.5 h-3.5" />
          Verified
        </span>
      );
    }
    if (normalized.includes('submitted')) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-teal-50 text-teal-700 border border-teal-200">
          <Check className="w-3.5 h-3.5" />
          Submitted
        </span>
      );
    }
    if (normalized.includes('pending')) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200">
          <Clock className="w-3.5 h-3.5" />
          Pending verification
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-600 border border-slate-200">
        {status || 'Action required'}
      </span>
    );
  };

  if (loading) {
    return (
      <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-4 animate-pulse">
        <div className="h-7 w-52 bg-slate-200 rounded-lg" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-white rounded-xl border border-slate-200 p-4" />
          ))}
        </div>
        <div className="h-64 bg-white rounded-xl border border-slate-200" />
      </div>
    );
  }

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
          mode="STUDENT"
          batch={student?.batch_name || ''}
          initialSemester={selectedSem || currentSem || 1}
        />
      </Suspense>
    );
  }

  const isLocked = Boolean(activeReg.is_locked || (activeReg.status || '').toLowerCase() === 'verified');

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-4 text-slate-800">
      {/* Compact Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">Course registration</h1>
          <p className="text-xs sm:text-sm text-slate-500">
            Opted courses from Semester 1 to Semester {currentSem}
            {student.department_name ? ` · ${student.department_name}` : ''}
            {student.batch_name ? ` (${student.batch_name})` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isLocked && (
            <button
              onClick={handleOpenModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0b5c4d] rounded-xl hover:bg-[#094a3e] transition shadow-xs cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              {activeReg.opted_courses?.length
                ? isMbaPg
                  ? 'Modify'
                  : 'Modify course selection'
                : isMbaPg
                ? 'Register courses'
                : `Register Semester ${currentSem} courses`}
            </button>
          )}
          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0b5c4d] bg-white border border-slate-200 rounded-xl hover:bg-teal-50/60 transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Download slip
          </button>
        </div>
      </div>

      {error && (
        <div className="px-4 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs sm:text-sm text-rose-700 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </div>
          <button onClick={() => setError('')} className="text-rose-500 hover:text-rose-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successMsg && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm text-emerald-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {successMsg}
          </div>
          <button onClick={() => setSuccessMsg('')} className="text-emerald-600 hover:text-emerald-800 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Top 4 Summary Cards - Compact Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-xs">
          <p className="text-[11px] font-medium text-slate-500">Current opted courses</p>
          <p className="text-2xl font-bold text-slate-900 mt-1">
            {String(viewedSemesterBlock.courses.length || summary.current_opted_count || 0).padStart(2, '0')}
          </p>
          <p className="text-[11px] text-slate-400 mt-1">
            Semester {currentSem} · {viewedSemesterBlock.totalCredits || summary.opted_credits || 0} credits
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-xs">
          <p className="text-[11px] font-medium text-slate-500">Completed semesters</p>
          <p className="text-2xl font-bold text-slate-900 mt-1">
            {String(summary.completed_semesters_count ?? 0).padStart(2, '0')}
          </p>
          <p className="text-[11px] text-slate-400 mt-1 truncate">
            {summary.completed_semesters_label || 'Verified academic records'}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-xs">
          <p className="text-[11px] font-medium text-slate-500">Registration status</p>
          <p className="text-2xl font-bold text-slate-900 mt-1">
            {activeReg.status || (activeReg.opted_courses?.length ? 'Submitted' : 'Pending')}
          </p>
          <p className="text-[11px] text-slate-400 mt-1 truncate">
            {activeReg.submitted_date ? `Submitted ${activeReg.submitted_date}` : `Semester ${currentSem} registration`}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-xs">
          <p className="text-[11px] font-medium text-slate-500">Registration window</p>
          <p className="text-2xl font-bold text-slate-900 mt-1">
            {summary.deadline_display || 'Open'}
          </p>
          <p className="text-[11px] text-slate-400 mt-1 truncate">
            FYUGP · {student.batch_name || student.academic_year || 'Academic Year'}
          </p>
        </div>
      </div>

      {/* Toolbar: Semester Pills + Inline Status Note */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 bg-white rounded-xl border border-slate-200/80 px-4 py-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {semesterTabs.map((tab) => {
            const semNum = typeof tab === 'object' && tab !== null ? tab.semester : tab;
            const tabLabel =
              typeof tab === 'object' && tab !== null && tab.label
                ? tab.label
                : `Semester ${semNum}${semNum === currentSem ? ' · Current' : ''}`;
            const isSelected = viewedSemesterBlock.semester === semNum;

            return (
              <button
                key={semNum}
                onClick={() => {
                  const enabledSems = Array.isArray(summary.enabled_semesters)
                    ? summary.enabled_semesters.map(Number)
                    : [];
                  if (enabledSems.includes(Number(semNum)) && Number(semNum) !== Number(currentSem)) {
                    fetchCourseRegistration(Number(semNum));
                  } else {
                    setSelectedSem(semNum);
                  }
                }}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition border cursor-pointer ${
                  isSelected
                    ? 'bg-[#0b5c4d] text-white border-[#0b5c4d]'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {tabLabel}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 text-xs text-teal-900 bg-teal-50/80 border border-teal-200/70 px-3 py-1.5 rounded-lg">
          <Info className="w-3.5 h-3.5 text-[#0b5c4d] shrink-0" />
          <span>
            {isLocked
              ? `Verified by ${student.class_teacher_name || 'Class Teacher'}`
              : activeReg.opted_courses?.length
              ? `Submitted to ${student.class_teacher_name || 'Class Teacher'} for verification`
              : `Select Semester ${currentSem} courses and submit for verification`}
          </span>
        </div>
      </div>

      {/* Main Opted Courses Card for Selected Semester */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              Semester {viewedSemesterBlock.semester} · Opted courses
            </h2>
            <p className="text-xs text-slate-500">
              {viewedSemesterBlock.requestId ? `${viewedSemesterBlock.requestId} · ` : ''}
              {viewedSemesterBlock.totalCredits} credits · {student.department_name || student.course || ''}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {renderStatusBadge(viewedSemesterBlock.status)}
            {viewedSemesterBlock.isCurrent && !isLocked && viewedSemesterBlock.courses.length > 0 && (
              <button
                onClick={handleOpenModal}
                className="px-3 py-1 text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 transition cursor-pointer"
              >
                Modify
              </button>
            )}
          </div>
        </div>

        {viewedSemesterBlock.courses.length === 0 ? (
          <div className="py-8 text-center bg-slate-50/70 rounded-xl border border-dashed border-slate-200 space-y-2.5">
            <BookOpen className="w-7 h-7 text-slate-300 mx-auto" />
            <div>
              <p className="text-sm font-semibold text-slate-700">
                No courses registered yet for Semester {viewedSemesterBlock.semester}
              </p>
              <p className="text-xs text-slate-400 mt-0.5">
                {viewedSemesterBlock.isCurrent
                  ? 'Select your department basket courses to submit for verification.'
                  : 'Verified courses for this semester will appear once synced.'}
              </p>
            </div>
            {viewedSemesterBlock.isCurrent && !isLocked && (
              <button
                onClick={handleOpenModal}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#0b5c4d] rounded-lg hover:bg-[#094a3e] transition cursor-pointer"
              >
                {isMbaPg ? 'Register courses' : `Select Semester ${currentSem} courses`}
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                  <th className="py-2.5 px-3.5">Course Code</th>
                  <th className="py-2.5 px-3.5">Course Name</th>
                  <th className="py-2.5 px-3.5">Category</th>
                  <th className="py-2.5 px-3.5">Credits</th>
                  <th className="py-2.5 px-3.5">Semester</th>
                  <th className="py-2.5 px-3.5">Faculty</th>
                  <th className="py-2.5 px-3.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {viewedSemesterBlock.courses.map((course, idx) => (
                  <tr key={`${course.course_code || course.code}-${idx}`} className="hover:bg-slate-50/70 transition">
                    <td className="py-2.5 px-3.5 font-semibold text-slate-800 whitespace-nowrap">
                      {course.course_code || course.code}
                    </td>
                    <td className="py-2.5 px-3.5 text-slate-700">
                      <span className="font-medium">{course.course_name || course.name}</span>
                      {course.offering_department_name && (
                        <span className="block text-[11px] text-slate-400">
                          Offered by {course.offering_department_name}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3.5 text-slate-600 whitespace-nowrap">
                      <span className="inline-block px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-700">
                        {course.course_type || course.category || 'CORE'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3.5 text-slate-600 font-semibold">{course.credits || 4} Cr</td>
                    <td className="py-2.5 px-3.5 text-slate-600 whitespace-nowrap">
                      Semester {course.semester || viewedSemesterBlock.semester}
                    </td>
                    <td className="py-2.5 px-3.5 text-slate-600 text-xs">
                      {course.faculty_name || 'Faculty Assigned'}
                    </td>
                    <td className="py-2.5 px-3.5 whitespace-nowrap">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                        {course.status || (viewedSemesterBlock.isCurrent ? 'Opted' : 'Verified')}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Compact Footer Checklist inside Main Card */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-700">
              {viewedSemesterBlock.courses.length} courses · {viewedSemesterBlock.totalCredits} credits
            </span>
            <span className="px-2.5 py-0.5 rounded-full font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
              FYUGP Validated
            </span>
          </div>
          <span className="text-slate-500">
            Class Teacher: <strong className="font-medium text-slate-700">{student.class_teacher_name || 'Assigned Faculty'}</strong>
          </span>
        </div>
      </div>

      {/* Collapsible Full Historical Record */}
      {pastRegistrations.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200/80 shadow-xs overflow-hidden">
          <button
            type="button"
            onClick={() => setShowFullHistory((prev) => !prev)}
            className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-slate-50/80 transition cursor-pointer"
          >
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                All previous semester registrations ({pastRegistrations.length} verified courses)
              </h2>
              <p className="text-[11px] text-slate-500">
                Click to {showFullHistory ? 'collapse' : 'expand'} complete locked academic registration history
              </p>
            </div>
            {showFullHistory ? (
              <ChevronUp className="w-4 h-4 text-slate-500" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-500" />
            )}
          </button>

          {showFullHistory && (
            <div className="px-4 pb-4 overflow-x-auto">
              <div className="rounded-xl border border-slate-200 overflow-hidden">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                      <th className="py-2.5 px-3.5">Code</th>
                      <th className="py-2.5 px-3.5">Course Name</th>
                      <th className="py-2.5 px-3.5">Type</th>
                      <th className="py-2.5 px-3.5">Credits</th>
                      <th className="py-2.5 px-3.5">Semester</th>
                      <th className="py-2.5 px-3.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pastRegistrations.map((course, idx) => (
                      <tr key={`past-${course.code || course.course_code}-${idx}`} className="hover:bg-slate-50/70 transition">
                        <td className="py-2.5 px-3.5 font-semibold text-slate-800 whitespace-nowrap">
                          {course.code || course.course_code}
                        </td>
                        <td className="py-2.5 px-3.5 text-slate-700">
                          {course.name || course.course_name}
                        </td>
                        <td className="py-2.5 px-3.5 text-slate-600 whitespace-nowrap">
                          {course.paper_type || course.course_type || course.category || 'CORE'}
                        </td>
                        <td className="py-2.5 px-3.5 text-slate-600 font-semibold">{course.credits} Cr</td>
                        <td className="py-2.5 px-3.5 text-slate-600 whitespace-nowrap">
                          Semester {course.semester}
                        </td>
                        <td className="py-2.5 px-3.5 whitespace-nowrap">
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Verified
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* =========================================================================
          PG MBA COURSE SELECTION MODAL
      ========================================================================= */}
      {showSelectModal && isMbaPg && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="w-full max-w-4xl my-auto">
            <Suspense
              fallback={
                <div className="bg-white rounded-3xl p-12 text-center text-xs font-semibold text-slate-500 shadow-2xl">
                  Loading MBA Course Selection...
                </div>
              }
            >
              <MbaStudentSelection
                batch={student?.batch_name || ''}
                semester={Number(selectedSem || currentSem || 3)}
                onClose={() => setShowSelectModal(false)}
                onSelectionSaved={async () => {
                  const targetSem = Number(selectedSem || currentSem || 3);
                  await fetchCourseRegistration(targetSem);
                  setSuccessMsg(`Semester ${targetSem} MBA course package registered successfully.`);
                }}
              />
            </Suspense>
          </div>
        </div>
      )}

      {/* =========================================================================
          COURSE SELECTION MODAL (EXACT REPLICATION OF CLASS TEACHER ALLOCATION)
      ========================================================================= */}
      {showSelectModal && !isMbaPg && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-4 sm:p-6 shadow-2xl space-y-4 my-auto max-h-[92vh] overflow-y-auto">

            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Course Package Selection · {student.name || 'Student'}
                </h2>
                <p className="text-xs text-slate-500">
                  {student.class_name || student.course || 'Cohort'} · Semester {currentSem}
                  {isSem1or2
                    ? ' · FYUGP Sem 1/2 Foundation Package'
                    : isSem3
                    ? ' · FYUGP Sem 3 Language MDC Package'
                    : ` · Senior Basket (${basketOptions.available_papers?.length || basketOptions.core_papers?.length || 0} Courses)`}
                </p>
              </div>
              <button
                onClick={() => setShowSelectModal(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer p-1.5 rounded-lg hover:bg-slate-100 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {error}
              </div>
            )}

            {/* CONDITIONAL BODY: JUNIOR (S1, S2, S3) vs SENIOR (S4+) */}
            {isJuniorModal ? (
              <div className="space-y-4">
                {/* 1. Compulsory Department Core / Major Papers (Auto-enrolled) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-teal-600"></span>
                      1. Department Core / Major Papers
                    </label>
                    <span className="text-[11px] font-bold text-teal-700 bg-teal-50 px-2 py-0.5 rounded-full border border-teal-200">
                      Auto-Enrolled ({pureCorePapers.length})
                    </span>
                  </div>

                  <div className="space-y-2">
                    {pureCorePapers.map((paper, idx) => (
                      <div
                        key={paper.item_id || paper.id || idx}
                        className="p-3 rounded-xl border border-teal-200 bg-teal-50/50 flex items-center justify-between"
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-5 h-5 rounded-md bg-[#085447] text-white flex items-center justify-center text-xs font-bold">
                            ✓
                          </div>
                          <div>
                            <div className="font-bold text-xs text-slate-900">{paper.name || paper.course_name}</div>
                            <div className="text-[10px] text-slate-500 font-mono">
                              {paper.code || paper.course_code} · Faculty: {paper.faculty_name || 'Faculty Assigned'}
                            </div>
                          </div>
                        </div>
                        <span className="text-[10px] font-bold text-[#085447] bg-teal-100 px-2 py-0.5 rounded">
                          {paper.paper_type || 'CORE'} · {paper.credits || 4} Cr
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 2 & 3: ONLY VISIBLE IN SEMESTERS 1 & 2 (General English & Second Language) */}
                {isSem1or2 && (
                  <>
                    {/* General English / AEC Dropdown */}
                    <div className="p-4 bg-slate-50/90 rounded-2xl border border-slate-200 space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                          <BookOpen className="w-4 h-4 text-teal-700" />
                          2. General English / AEC Course
                        </h4>
                        {selectedEnglishId && (
                          <span className="text-[10px] text-emerald-600 font-bold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                            Selected ✓
                          </span>
                        )}
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                          Choose English Subject
                        </label>
                        {englishPapersList.length === 0 ? (
                          <p className="text-[11px] font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                            No shared English / AEC subjects available for your department in this semester yet.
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
                                {p.code || p.course_code} - {p.name || p.course_name} ({p.credits || 3} Cr{p.faculty_name ? ` · ${p.faculty_name}` : ''})
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </div>

                    {/* Cascading Second Language */}
                    <SecondLanguageSelector
                      languageOptions={languageOptions}
                      selectedLanguageDept={selectedLanguageDept}
                      selectedSecondLangId={selectedSecondLangId}
                      onSelectLanguage={handleLanguageStreamChange}
                      onSelectPaper={setSelectedSecondLangId}
                    />
                  </>
                )}

                {/* Minors & MDC Streams */}
                <div className="space-y-4 pt-3 border-t border-slate-100">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-indigo-600"></span>
                      {isSem1or2 ? '4. External Streams (Minor 1, Minor 2 & MDC)' : '2. External Streams (Minor 1, Minor 2 & Language MDC)'}
                    </label>
                    <span className="text-[11px] font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200">
                      Flexible Stream Selection
                    </span>
                  </div>

                  {/* STREAM 1: MINOR 1 */}
                  <div className="p-4 bg-slate-50/80 rounded-2xl border border-slate-200 space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-indigo-500"></span>
                        Minor 1 Stream
                      </h4>
                      {selectedMinor1Id && (
                        <span className="text-[10px] text-emerald-600 font-bold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                          Selected ✓
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                          Step 1: Offering Department
                        </label>
                        <select
                          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer"
                          value={selectedMinor1DeptId}
                          onChange={(e) => handleMinor1DeptChange(e.target.value)}
                        >
                          <option value="">-- Select Department --</option>
                          {minor1Depts.map((dept) => (
                            <option key={`m1-dept-${dept.department_id || dept.id}`} value={dept.department_id || dept.id}>
                              {dept.department_name || dept.name} ({dept.department_code || dept.code})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                          Step 2: Minor 1 Subject
                        </label>
                        <select
                          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer disabled:bg-slate-100 disabled:cursor-not-allowed"
                          disabled={!selectedMinor1DeptId || loadingM1Papers}
                          value={selectedMinor1Id}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val && (val === selectedMinor2Id || val === selectedMdcId)) {
                              alert('This course is already selected in another stream. Please pick a distinct subject.');
                              return;
                            }
                            setSelectedMinor1Id(val);
                          }}
                        >
                          <option value="">
                            {loadingM1Papers ? 'Loading papers...' : !selectedMinor1DeptId ? '-- Choose Department First --' : '-- Select Minor 1 Subject --'}
                          </option>
                          {minor1Papers.map((p) => (
                            <option key={`m1-sub-${p.item_id || p.id}`} value={p.item_id || p.id}>
                              {p.code || p.course_code} - {p.name || p.course_name} ({p.credits || 3} Cr{p.faculty_name ? ` · ${p.faculty_name}` : ''})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* STREAM 2: MINOR 2 */}
                  <div className="p-4 bg-slate-50/80 rounded-2xl border border-slate-200 space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-violet-500"></span>
                        Minor 2 Stream
                      </h4>
                      {selectedMinor2Id && (
                        <span className="text-[10px] text-emerald-600 font-bold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                          Selected ✓
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                          Step 1: Offering Department
                        </label>
                        <select
                          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer"
                          value={selectedMinor2DeptId}
                          onChange={(e) => handleMinor2DeptChange(e.target.value)}
                        >
                          <option value="">-- Select Department --</option>
                          {minor2Depts.map((dept) => (
                            <option key={`m2-dept-${dept.department_id || dept.id}`} value={dept.department_id || dept.id}>
                              {dept.department_name || dept.name} ({dept.department_code || dept.code})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                          Step 2: Minor 2 Subject
                        </label>
                        <select
                          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer disabled:bg-slate-100 disabled:cursor-not-allowed"
                          disabled={!selectedMinor2DeptId || loadingM2Papers}
                          value={selectedMinor2Id}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val && (val === selectedMinor1Id || val === selectedMdcId)) {
                              alert('This course is already selected in another stream. Please pick a distinct subject.');
                              return;
                            }
                            setSelectedMinor2Id(val);
                          }}
                        >
                          <option value="">
                            {loadingM2Papers ? 'Loading papers...' : !selectedMinor2DeptId ? '-- Choose Department First --' : '-- Select Minor 2 Subject --'}
                          </option>
                          {minor2Papers.map((p) => (
                            <option key={`m2-sub-${p.item_id || p.id}`} value={p.item_id || p.id}>
                              {p.code || p.course_code} - {p.name || p.course_name} ({p.credits || 3} Cr{p.faculty_name ? ` · ${p.faculty_name}` : ''})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* STREAM 3: MDC / SEMESTER 3 LANGUAGE MDC STREAM */}
                  <div className="p-4 bg-slate-50/80 rounded-2xl border border-slate-200 space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        {isSem3 ? (
                          <>
                            <Sparkles className="w-4 h-4 text-purple-600" />
                            Semester 3 Language MDC Stream (Choice of 1)
                          </>
                        ) : (
                          <>
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-500"></span>
                            Multidisciplinary Course (MDC) Stream
                          </>
                        )}
                      </h4>
                      {selectedMdcId && (
                        <span className="text-[10px] text-blue-600 font-bold bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                          Selected ✓
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                          {isSem3 ? 'Step 1: Choose Language MDC Stream' : 'Step 1: Offering Department'}
                        </label>
                        <select
                          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer"
                          value={selectedMdcDeptId}
                          onChange={(e) => handleMdcDeptChange(e.target.value)}
                        >
                          <option value="">{isSem3 ? '-- Select Language Stream --' : '-- Select Department --'}</option>
                          {isSem3
                            ? sem3LanguageMdcStreams.map((st) => (
                                <option key={`mdc-stream-${st.id}`} value={st.id}>
                                  {st.name} ({st.papers?.length || 0} Papers)
                                </option>
                              ))
                            : mdcDepts.map((dept) => (
                                <option key={`mdc-dept-${dept.department_id || dept.id}`} value={dept.department_id || dept.id}>
                                  {dept.department_name || dept.name} ({dept.department_code || dept.code})
                                </option>
                              ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                          {isSem3 ? 'Step 2: Language MDC Paper' : 'Step 2: Course / MDC Subject'}
                        </label>
                        <select
                          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] cursor-pointer disabled:bg-slate-100 disabled:cursor-not-allowed"
                          disabled={!selectedMdcDeptId || loadingMdcPapers}
                          value={selectedMdcId}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val && (val === selectedMinor1Id || val === selectedMinor2Id)) {
                              alert('This course is already selected in another stream. Please pick a distinct subject.');
                              return;
                            }
                            setSelectedMdcId(val);
                          }}
                        >
                          <option value="">
                            {loadingMdcPapers ? 'Loading papers...' : !selectedMdcDeptId ? (isSem3 ? '-- Choose Stream First --' : '-- Choose Department First --') : '-- Select Subject --'}
                          </option>
                          {mdcPapers.map((p) => (
                            <option key={`mdc-sub-${p.item_id || p.id}`} value={p.item_id || p.id}>
                              {p.code || p.course_code} - {p.name || p.course_name} ({p.credits || 3} Cr{p.faculty_name ? ` · ${p.faculty_name}` : ''})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>

                </div>

              </div>
            ) : (
              /* ================= SENIOR WORKFLOW (SEM 4, 5, 6, 7, 8) ================= */
              <div className="space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                  <div>
                    <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                      Allocated Course Basket (Semester {currentSem})
                    </h4>
                    <p className="text-[11px] text-slate-400">
                      Direct cohort allocation · {basketOptions.available_papers?.length || basketOptions.core_papers?.length || 0} active papers assigned by HOD
                    </p>
                  </div>
                  <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                    College Basket
                  </span>
                </div>

                <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                  {(basketOptions.available_papers || basketOptions.core_papers || []).map((paper) => {
                    const idStr = String(paper.item_id || paper.id);
                    const isChecked = seniorSelectedIds.has(idStr);
                    return (
                      <div
                        key={paper.item_id || paper.id}
                        onClick={() => {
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
                          <div className={`w-5 h-5 rounded-md flex items-center justify-center text-xs font-bold ${
                            isChecked ? 'bg-[#085447] text-white' : 'bg-white border border-slate-300'
                          }`}>
                            {isChecked ? '✓' : ''}
                          </div>
                          <div>
                            <div className="font-bold text-xs text-slate-900">{paper.name || paper.course_name}</div>
                            <div className="text-[10px] text-slate-500 font-mono">
                              {paper.code || paper.course_code} · Faculty: {paper.faculty_name || 'Faculty Assigned'}
                            </div>
                          </div>
                        </div>
                        <span className="text-[10px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
                          {paper.paper_type || 'CORE'} · {paper.credits || 4} Cr
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Modal Actions */}
            <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSelectModal(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleSubmitRegistration}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0b5c4d] rounded-xl hover:bg-[#094a3e] disabled:opacity-50 transition cursor-pointer shadow-xs"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Submitting...
                  </>
                ) : (
                  'Submit for Class Teacher verification'
                )}
              </button>
            </div>

          </div>
        </div>
      )}

    </div>
  );
};

export default StudentCourseRegistration;
