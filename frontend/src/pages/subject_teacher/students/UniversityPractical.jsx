import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  ArrowLeft,
  Search,
  Save,
  Send,
  Users,
  Clock,
  BarChart3,
  BookOpen,
  FileSpreadsheet,
  ClipboardList,
  Award,
  FileText,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Eye,
  X,
  Trash2,
} from 'lucide-react';
import { subjectTeacherService } from '../../../api/subjectTeacher';
import MarksResultSheet from '../../../components/marks/MarksResultSheet';
import ConfirmClearMarksModal from '../../../components/marks/ConfirmClearMarksModal';
import { isMbaPgContext } from '../../pg/shared/isMbaPgScope';
import MbaTeacherMarksEntry from '../../pg/mba/subject-teacher/MbaTeacherMarksEntry';
import { isMcaPgContext } from '../../pg/shared/isMcaPgScope';
import McaTeacherMarksEntry from '../../pg/mca/subject-teacher/McaTeacherMarksEntry';
import DepartmentFilterTabs, {
  extractRosterDepartments,
  filterAndSortRosterByDepartment,
  getStudentDepartmentInfo,
  StudentDepartmentBadge,
} from '../../../components/subject_teacher/DepartmentFilterTabs';

const SUB_NAV_TABS = [
  { key: 'STUDENTS', label: 'Students', icon: Users, route: '/subject-teacher/students/class-list' },
  { key: 'INTERNAL_MARKS', label: 'CCA MARKS', icon: FileSpreadsheet, route: '/subject-teacher/students/internal-marks' },
  { key: 'UNIVERSITY_PRACTICAL', label: 'ESE Marks', icon: Award, route: '/subject-teacher/students/university-practical' },
  { key: 'ASSIGNMENTS', label: 'Assignments', icon: ClipboardList, route: '/subject-teacher/students/assignments' },
  { key: 'MODEL_EXAM', label: 'Model Exam', icon: Award, route: '/subject-teacher/students/term-results' },
  { key: 'NOTES', label: 'Notes', icon: FileText, route: '/subject-teacher/students/course-notes' },
];

const ESE_MODE_TABS = [
  { key: 'THEORY', label: 'ESE Theory' },
  { key: 'PRACTICAL', label: 'ESE Practical' },
];

const splitTheoryPracticalAutomatically = (total, subjectType = 'THEORY') => {
  const n = Math.max(1, Number(total) || 4);
  if (String(subjectType || '').toUpperCase() === 'PRACTICAL') {
    return { theory: 0, practical: n };
  }
  return { theory: n, practical: 0 };
};

const computeEseDefaults = (theoryCredits, practicalCredits) => {
  const t = Math.max(0, Number(theoryCredits) || 0);
  const p = Math.max(0, Number(practicalCredits) || 0);
  return {
    theoryMax: String(t * 14),
    practicalBreakdown: {
      program: String(p * 4),
      output: String(p * 3),
      viva: String(p * 3),
      record: String(p * 2),
    },
  };
};

const parseScore = (val) => {
  if (val === '' || val === null || val === undefined) return null;
  const num = Number(val);
  return Number.isFinite(num) && num >= 0 ? num : null;
};

const formatApiError = (err, fallback) => {
  const data = err?.response?.data;
  if (!data) return err?.message || fallback;
  if (typeof data === 'string') return data;
  if (typeof data.detail === 'string') return data.detail;
  const fieldErrors = Object.entries(data)
    .map(([field, msgs]) => `${field}: ${Array.isArray(msgs) ? msgs.join(', ') : String(msgs)}`)
    .join(' | ');
  return fieldErrors || fallback;
};

const deduplicateStudents = (list) => {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  return list.filter((item) => {
    const key = String(item.enrollment_id ?? item.student_id ?? item.roll_number ?? '').trim();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

export default function UniversityPractical() {
  const navigate = useNavigate();
  const location = useLocation();
  const navState = location.state || {};

  const [loadingOptions, setLoadingOptions] = useState(true);
  const [optionsError, setOptionsError] = useState('');

  const [years, setYears] = useState([]);
  const [semesters, setSemesters] = useState([]);
  const [subjects, setSubjects] = useState([]);

  const [selectedYear, setSelectedYear] = useState(
    navState.yearNumber ? String(navState.yearNumber) : ''
  );
  const [selectedSemester, setSelectedSemester] = useState(
    navState.semesterNumber ? String(navState.semesterNumber) : ''
  );
  const [selectedAssignmentId, setSelectedAssignmentId] = useState(
    navState.assignmentId ? String(navState.assignmentId) : ''
  );

  // Switch between ESE Theory and ESE Practical
  const [eseMode, setEseMode] = useState(
    navState.eseMode === 'PRACTICAL' ? 'PRACTICAL' : 'THEORY'
  );

  // Theory vs Practical Credit Split state
  const [totalCredits, setTotalCredits] = useState(4);
  const [theoryCredits, setTheoryCredits] = useState(4);
  const [practicalCredits, setPracticalCredits] = useState(0);
  const [resultSheetStudent, setResultSheetStudent] = useState(null);

  const [roster, setRoster] = useState([]);
  const [workspaceData, setWorkspaceData] = useState(null);
  const [loadingData, setLoadingData] = useState(false);

  // ESE Theory state
  const [theoryMaxMark, setTheoryMaxMark] = useState('');
  const [theoryByStudent, setTheoryByStudent] = useState({});

  // ESE Practical state
  const [maxBreakdown, setMaxBreakdown] = useState({
    program: '',
    output: '',
    viva: '',
    record: '',
  });
  const [practicalByStudent, setPracticalByStudent] = useState({});

  const [selectedDepartment, setSelectedDepartment] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [savingMode, setSavingMode] = useState(null);
  const [clearing, setClearing] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [statusMessage, setStatusMessage] = useState({ type: '', text: '' });

  const loadSubjectOptions = useCallback(async () => {
    try {
      setLoadingOptions(true);
      setOptionsError('');
      const data = await subjectTeacherService.getSubjectOptions();
      const yrs = Array.isArray(data?.years) ? data.years : [];
      const sems = Array.isArray(data?.semesters) ? data.semesters : [];
      const subs = Array.isArray(data?.subjects) ? data.subjects : [];

      setYears(yrs);
      setSemesters(sems);
      setSubjects(subs);

      if (subs.length > 0) {
        const matched =
          subs.find((s) => String(s.assignment_id) === String(selectedAssignmentId)) || subs[0];
        setSelectedYear((prev) => prev || String(matched.year_number ?? ''));
        setSelectedSemester((prev) => prev || String(matched.semester_number ?? ''));
        setSelectedAssignmentId((prev) => prev || String(matched.assignment_id ?? ''));
      }
    } catch (err) {
      console.error('Failed to load subject options:', err);
      setOptionsError(
        err?.response?.data?.detail || err?.message || 'Unable to load subject options.'
      );
    } finally {
      setLoadingOptions(false);
    }
  }, [selectedAssignmentId]);

  useEffect(() => {
    loadSubjectOptions();
  }, [loadSubjectOptions]);

  const availableSemesters = useMemo(() => {
    if (!selectedYear) return semesters;
    return semesters.filter((s) => String(s.year_number) === String(selectedYear));
  }, [semesters, selectedYear]);

  const availableSubjects = useMemo(() => {
    return subjects.filter((sub) => {
      const yrOk = !selectedYear || String(sub.year_number) === String(selectedYear);
      const semOk = !selectedSemester || String(sub.semester_number) === String(selectedSemester);
      return yrOk && semOk;
    });
  }, [subjects, selectedYear, selectedSemester]);

  const activeSubject = useMemo(
    () =>
      subjects.find((s) => String(s.assignment_id) === String(selectedAssignmentId)) ||
      navState.subject ||
      null,
    [subjects, selectedAssignmentId, navState.subject]
  );

  const canEditMarks = useMemo(() => {
    if (workspaceData && workspaceData.can_edit_marks === false) return false;
    if (activeSubject && activeSubject.is_primary === false) return false;
    return true;
  }, [workspaceData, activeSubject]);

  const handleYearChange = (yr) => {
    setSelectedYear(yr);
    setStatusMessage({ type: '', text: '' });
    setCurrentPage(1);
    const matchingSems = semesters.filter((s) => String(s.year_number) === String(yr));
    const nextSem = matchingSems[0] ? String(matchingSems[0].semester_number) : '';
    setSelectedSemester(nextSem);

    const matchingSubs = subjects.filter(
      (sub) => String(sub.year_number) === String(yr) && String(sub.semester_number) === nextSem
    );
    setSelectedAssignmentId(matchingSubs[0] ? String(matchingSubs[0].assignment_id) : '');
  };

  const handleSemesterChange = (sem) => {
    setSelectedSemester(sem);
    setStatusMessage({ type: '', text: '' });
    setCurrentPage(1);
    const matchingSubs = subjects.filter((sub) => {
      const yrOk = !selectedYear || String(sub.year_number) === String(selectedYear);
      const semOk = !sem || String(sub.semester_number) === String(sem);
      return yrOk && semOk;
    });
    setSelectedAssignmentId(matchingSubs[0] ? String(matchingSubs[0].assignment_id) : '');
  };

  const applyEseDefaults = (nextTheory, nextPractical) => {
    const defaults = computeEseDefaults(nextTheory, nextPractical);
    setTheoryMaxMark(defaults.theoryMax);
    setMaxBreakdown(defaults.practicalBreakdown);
  };

  const handleTotalCreditsChange = (val) => {
    const num = Math.max(1, Number(val) || 4);
    setTotalCredits(num);
    const split = splitTheoryPracticalAutomatically(num, activeSubject?.subject_type);
    setTheoryCredits(split.theory);
    setPracticalCredits(split.practical);
    applyEseDefaults(split.theory, split.practical);
  };

  const handleTheoryCreditsChange = (val) => {
    const t = Math.min(totalCredits, Math.max(0, Number(val) || 0));
    const p = Math.max(0, totalCredits - t);
    setTheoryCredits(t);
    setPracticalCredits(p);
    applyEseDefaults(t, p);
  };

  const handlePracticalCreditsChange = (val) => {
    const p = Math.min(totalCredits, Math.max(0, Number(val) || 0));
    const t = Math.max(0, totalCredits - p);
    setPracticalCredits(p);
    setTheoryCredits(t);
    applyEseDefaults(t, p);
  };

  const loadEseData = useCallback(async (assignmentId) => {
    if (!assignmentId) {
      setRoster([]);
      setWorkspaceData(null);
      setTheoryByStudent({});
      setPracticalByStudent({});
      setTheoryMaxMark('');
      setMaxBreakdown({ program: '', output: '', viva: '', record: '' });
      return;
    }

    try {
      setLoadingData(true);
      setStatusMessage('');

      const [rosterRes, wsRes, practicalRes, theoryRes] = await Promise.all([
        subjectTeacherService.getSubjectRoster({ assignmentId }),
        subjectTeacherService.getSubjectWorkspace(assignmentId).catch(() => null),
        subjectTeacherService.getTermResults(assignmentId).catch(() => null),
        typeof subjectTeacherService.getEseTheoryResults === 'function'
          ? subjectTeacherService.getEseTheoryResults(assignmentId).catch(() => null)
          : Promise.resolve(null),
      ]);

      const uniqueList = deduplicateStudents(rosterRes?.roster);
      setRoster(uniqueList);
      setSelectedDepartment('ALL');
      setWorkspaceData(wsRes);
      setCurrentPage(1);

      const baseTotal = Number(wsRes?.total_credits ?? practicalRes?.total_credits ?? 4) || 4;
      const autoSplit = splitTheoryPracticalAutomatically(
        baseTotal,
        practicalRes?.subject_type ?? wsRes?.subject_type
      );
      const tC = Number(
        wsRes?.theory_credits ??
          wsRes?.lecture_credits ??
          practicalRes?.theory_credits ??
          practicalRes?.lecture_credits ??
          autoSplit.theory
      );
      const pC = Number(
        wsRes?.practical_credits ??
          practicalRes?.practical_credits ??
          autoSplit.practical
      );
      const defaults = computeEseDefaults(tC, pC);

      setTotalCredits(baseTotal);
      setTheoryCredits(tC);
      setPracticalCredits(pC);

      const pm = practicalRes?.practical_max;
      const hasSavedPracticalMax =
        pm &&
        ['program', 'output', 'viva', 'record'].some(
          (k) => pm[k] !== null && pm[k] !== undefined && pm[k] !== ''
        );
      if (hasSavedPracticalMax) {
        setMaxBreakdown({
          program: pm.program ?? defaults.practicalBreakdown.program,
          output: pm.output ?? defaults.practicalBreakdown.output,
          viva: pm.viva ?? defaults.practicalBreakdown.viva,
          record: pm.record ?? defaults.practicalBreakdown.record,
        });
      } else {
        setMaxBreakdown(defaults.practicalBreakdown);
      }

      const pracRows = Array.isArray(practicalRes)
        ? practicalRes
        : practicalRes?.results || practicalRes?.practical_marks || [];
      const nextPracMap = {};
      pracRows.forEach((row) => {
        const key = row.enrollment_id ?? row.enrollment;
        if (key) {
          nextPracMap[key] = {
            program: row.program ?? '',
            output: row.output ?? '',
            viva: row.viva ?? '',
            record: row.record ?? '',
            total: row.total ?? '',
            status: row.status === 'SUBMITTED' ? 'Submitted' : 'Draft',
          };
        }
      });
      setPracticalByStudent(nextPracMap);

      const theorySource = theoryRes || practicalRes;
      if (
        theorySource?.theory_max !== undefined &&
        theorySource?.theory_max !== null &&
        theorySource?.theory_max !== ''
      ) {
        setTheoryMaxMark(String(theorySource.theory_max));
      } else {
        setTheoryMaxMark(defaults.theoryMax);
      }

      const theoryRows = Array.isArray(theorySource?.theory_results)
        ? theorySource.theory_results
        : Array.isArray(theorySource?.ese_theory_marks)
        ? theorySource.ese_theory_marks
        : [];
      const nextTheoryMap = {};
      theoryRows.forEach((row) => {
        const key = row.enrollment_id ?? row.enrollment;
        if (key) {
          nextTheoryMap[key] = {
            marks: row.marks ?? row.theory_marks ?? '',
            status: row.status === 'SUBMITTED' ? 'Submitted' : 'Draft',
          };
        }
      });
      setTheoryByStudent(nextTheoryMap);
    } catch (err) {
      console.error('Failed to load ESE marks:', err);
      setRoster([]);
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (selectedAssignmentId) {
      loadEseData(selectedAssignmentId);
    }
  }, [selectedAssignmentId, loadEseData]);

  const weeklyHoursText = useMemo(() => {
    const rawHours =
      workspaceData?.weekly_hours ??
      workspaceData?.class_hours_per_week ??
      workspaceData?.hours_per_week ??
      activeSubject?.weekly_hours ??
      activeSubject?.hours_per_week;
    if (rawHours === undefined || rawHours === null || rawHours === '') return '—';
    return `${rawHours} hrs/Week`;
  }, [workspaceData, activeSubject]);

  const overallAttendanceText = useMemo(() => {
    const directPct =
      workspaceData?.average_attendance ??
      workspaceData?.attendance_percentage ??
      activeSubject?.attendance_percentage;
    if (typeof directPct === 'number' && !Number.isNaN(directPct)) {
      return `${Math.round(directPct)}%`;
    }
    const pcts = roster
      .map((st) => st.attendance_percentage ?? st.attendance_pct)
      .filter((v) => typeof v === 'number' && !Number.isNaN(v));
    if (pcts.length === 0) return '—';
    const avg = pcts.reduce((acc, n) => acc + n, 0) / pcts.length;
    return `${Math.round(avg)}%`;
  }, [workspaceData, activeSubject, roster]);

  const totalMaxPractical = useMemo(() => {
    const vals = [maxBreakdown.program, maxBreakdown.output, maxBreakdown.viva, maxBreakdown.record]
      .map(parseScore)
      .filter((v) => v !== null);
    if (vals.length === 0) return null;
    return vals.reduce((a, b) => a + b, 0);
  }, [maxBreakdown]);

  const parsedTheoryMax = useMemo(() => parseScore(theoryMaxMark), [theoryMaxMark]);

  const handleTheoryMarkChange = (enrollmentId, value) => {
    setTheoryByStudent((prev) => {
      const curr = prev[enrollmentId] || { marks: '', status: 'Draft' };
      return {
        ...prev,
        [enrollmentId]: {
          ...curr,
          marks: value,
        },
      };
    });
  };

  const handlePracticalFieldChange = (enrollmentId, field, value) => {
    setPracticalByStudent((prev) => {
      const curr = prev[enrollmentId] || {
        program: '',
        output: '',
        viva: '',
        record: '',
        status: 'Draft',
      };
      return {
        ...prev,
        [enrollmentId]: {
          ...curr,
          [field]: value,
        },
      };
    });
  };

  const computeStudentPracticalTotal = (entry) => {
    const nums = [entry?.program, entry?.output, entry?.viva, entry?.record]
      .map(parseScore)
      .filter((v) => v !== null);
    if (nums.length > 0) {
      return nums.reduce((a, b) => a + b, 0);
    }
    return parseScore(entry?.total);
  };

  const handleSaveMarks = async (mode) => {
    if (!selectedAssignmentId || roster.length === 0) return;

    const defaults = computeEseDefaults(theoryCredits, practicalCredits);
    const validRoster = roster.filter(
      (st) => st.enrollment_id !== null && st.enrollment_id !== undefined
    );

    if (eseMode === 'THEORY') {
      const effMax = parsedTheoryMax !== null ? parsedTheoryMax : Number(defaults.theoryMax);
      for (const st of validRoster) {
        const entry = theoryByStudent[st.enrollment_id] || {};
        if (entry.marks !== '' && entry.marks !== null && entry.marks !== undefined) {
          const val = Number(entry.marks);
          if (!Number.isFinite(val) || val < 0) {
            setStatusMessage({
              type: 'error',
              text: `${st.name} (${st.roll_number || '—'}): Invalid ESE Theory mark.`,
            });
            return;
          }
          if (val > effMax) {
            setStatusMessage({
              type: 'error',
              text: `${st.name} (${st.roll_number || '—'}): ESE Theory (${val}) exceeds Max (${effMax}).`,
            });
            return;
          }
        }
      }
    } else {
      const pMax = parseScore(maxBreakdown.program) ?? Number(defaults.practicalBreakdown.program);
      const oMax = parseScore(maxBreakdown.output) ?? Number(defaults.practicalBreakdown.output);
      const vMax = parseScore(maxBreakdown.viva) ?? Number(defaults.practicalBreakdown.viva);
      const rMax = parseScore(maxBreakdown.record) ?? Number(defaults.practicalBreakdown.record);
      for (const st of validRoster) {
        const entry = practicalByStudent[st.enrollment_id] || {};
        const checks = [
          { label: 'Program', raw: entry.program, max: pMax },
          { label: 'Output', raw: entry.output, max: oMax },
          { label: 'Viva', raw: entry.viva, max: vMax },
          { label: 'Record', raw: entry.record, max: rMax },
        ];
        for (const c of checks) {
          if (c.raw !== '' && c.raw !== null && c.raw !== undefined) {
            const val = Number(c.raw);
            if (!Number.isFinite(val) || val < 0) {
              setStatusMessage({
                type: 'error',
                text: `${st.name} (${st.roll_number || '—'}): Invalid ${c.label} mark.`,
              });
              return;
            }
            if (val > c.max) {
              setStatusMessage({
                type: 'error',
                text: `${st.name} (${st.roll_number || '—'}): ${c.label} (${val}) exceeds Max (${c.max}).`,
              });
              return;
            }
          }
        }
      }
    }

    try {
      setSavingMode(mode);
      setStatusMessage({ type: '', text: '' });
      const nextStatusLabel = mode === 'SUBMITTED' ? 'Submitted' : 'Draft';

      const creditSplitPayload = {
        total_credits: Number(totalCredits) || 4,
        theory_credits: Number(theoryCredits) || 0,
        practical_credits: Number(practicalCredits) || 0,
      };

      if (eseMode === 'THEORY') {
        const updatedMap = { ...theoryByStudent };
        validRoster.forEach((st) => {
          const entry = updatedMap[st.enrollment_id] || { marks: '' };
          updatedMap[st.enrollment_id] = {
            ...entry,
            status: nextStatusLabel,
          };
        });
        setTheoryByStudent(updatedMap);

        const effTheoryMax = parsedTheoryMax !== null ? parsedTheoryMax : Number(defaults.theoryMax);
        const payload = {
          assignment_id: Number(selectedAssignmentId),
          exam_type: 'UNIVERSITY_THEORY_ESE',
          status: mode,
          theory_max: effTheoryMax,
          credit_split: creditSplitPayload,
          marks: validRoster.map((st) => {
            const entry = updatedMap[st.enrollment_id] || {};
            return {
              enrollment_id: Number(st.enrollment_id),
              marks: parseScore(entry.marks),
              status: mode,
            };
          }),
        };

        if (typeof subjectTeacherService.saveEseTheoryResults === 'function') {
          await subjectTeacherService.saveEseTheoryResults(payload);
        } else {
          await subjectTeacherService.saveTermResults(payload);
        }

        setStatusMessage({
          type: 'success',
          text:
            mode === 'SUBMITTED'
              ? 'ESE Theory marks submitted.'
              : 'ESE Theory marks saved as draft.',
        });
      } else {
        const updatedMap = { ...practicalByStudent };
        validRoster.forEach((st) => {
          const entry = updatedMap[st.enrollment_id] || {
            program: '',
            output: '',
            viva: '',
            record: '',
          };
          updatedMap[st.enrollment_id] = {
            ...entry,
            status: nextStatusLabel,
          };
        });
        setPracticalByStudent(updatedMap);

        await subjectTeacherService.saveTermResults({
          assignment_id: Number(selectedAssignmentId),
          exam_type: 'UNIVERSITY_PRACTICAL_ESE',
          status: mode,
          credit_split: creditSplitPayload,
          practical_max: {
            program: parseScore(maxBreakdown.program) ?? Number(defaults.practicalBreakdown.program),
            output: parseScore(maxBreakdown.output) ?? Number(defaults.practicalBreakdown.output),
            viva: parseScore(maxBreakdown.viva) ?? Number(defaults.practicalBreakdown.viva),
            record: parseScore(maxBreakdown.record) ?? Number(defaults.practicalBreakdown.record),
          },
          marks: validRoster.map((st) => {
            const entry = updatedMap[st.enrollment_id] || {};
            return {
              enrollment_id: Number(st.enrollment_id),
              program: parseScore(entry.program),
              output: parseScore(entry.output),
              viva: parseScore(entry.viva),
              record: parseScore(entry.record),
              total: computeStudentPracticalTotal(entry),
              status: mode,
            };
          }),
        });

        setStatusMessage({
          type: 'success',
          text:
            mode === 'SUBMITTED'
              ? 'ESE Practical marks submitted.'
              : 'ESE Practical marks saved as draft.',
        });
      }
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: formatApiError(err, 'Unable to save ESE marks.'),
      });
    } finally {
      setSavingMode(null);
    }
  };

  const handleClearAllMarks = async () => {
    if (!selectedAssignmentId) return;
    const targetExamType =
      eseMode === 'THEORY' ? 'UNIVERSITY_THEORY_ESE' : 'UNIVERSITY_PRACTICAL_ESE';
    try {
      setClearing(true);
      await subjectTeacherService.clearTermResults({
        assignment_id: Number(selectedAssignmentId),
        exam_type: targetExamType,
      });
      if (eseMode === 'THEORY') {
        setTheoryByStudent({});
      } else {
        setPracticalByStudent({});
      }
      setShowClearConfirm(false);
      setStatusMessage({
        type: 'success',
        text:
          eseMode === 'THEORY'
            ? 'All ESE Theory marks cleared successfully.'
            : 'All ESE Practical marks cleared successfully.',
      });
    } catch (err) {
      setShowClearConfirm(false);
      setStatusMessage({
        type: 'error',
        text: formatApiError(err, 'Unable to clear ESE marks.'),
      });
    } finally {
      setClearing(false);
    }
  };

  const hasMultipleDepartments = useMemo(
    () => extractRosterDepartments(roster).length > 1,
    [roster]
  );

  const filteredRoster = useMemo(() => {
    const deptScoped = filterAndSortRosterByDepartment(roster, selectedDepartment);
    const q = searchQuery.trim().toLowerCase();
    if (!q) return deptScoped;
    return deptScoped.filter(
      (st) =>
        (st.name || '').toLowerCase().includes(q) ||
        String(st.roll_number || '').toLowerCase().includes(q) ||
        String(st.student_id || '').toLowerCase().includes(q) ||
        getStudentDepartmentInfo(st).label.toLowerCase().includes(q)
    );
  }, [roster, selectedDepartment, searchQuery]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, eseMode, selectedDepartment]);

  const totalPages = Math.max(1, Math.ceil(filteredRoster.length / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const paginatedRoster = filteredRoster.slice(startIdx, startIdx + pageSize);

  const pageNumbers = useMemo(() => {
    if (totalPages <= 5) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    const set = new Set([1, totalPages, safePage, safePage - 1, safePage + 1]);
    return Array.from(set)
      .filter((p) => p >= 1 && p <= totalPages)
      .sort((a, b) => a - b);
  }, [totalPages, safePage]);

  const handleTabClick = (tab) => {
    if (tab.key === 'UNIVERSITY_PRACTICAL') return;
    navigate(tab.route, {
      state: {
        section: tab.key,
        yearNumber: selectedYear,
        semesterNumber: selectedSemester,
        assignmentId: activeSubject?.assignment_id || selectedAssignmentId,
        subject: activeSubject,
      },
    });
  };

  if (loadingOptions) {
    return (
      <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-600 text-xs font-semibold">
        <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
        <span>Loading ESE marks...</span>
      </div>
    );
  }

  if (optionsError) {
    return (
      <div className="bg-white rounded-xl border border-rose-200 p-4 text-center space-y-2 max-w-md mx-auto my-6">
        <p className="text-xs font-bold text-rose-700">{optionsError}</p>
        <button
          type="button"
          onClick={loadSubjectOptions}
          className="px-3.5 py-1.5 rounded-lg bg-[#085447] text-white text-xs font-semibold cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  if (
    activeSubject &&
    (activeSubject.is_mba_pg || isMbaPgContext({ contextData: activeSubject }))
  ) {
    return (
      <MbaTeacherMarksEntry
        mode="ESA"
        years={years}
        semesters={semesters}
        subjects={subjects}
        selectedYear={selectedYear}
        selectedSemester={selectedSemester}
        selectedAssignmentId={selectedAssignmentId}
        activeSubject={activeSubject}
        onYearChange={handleYearChange}
        onSemesterChange={handleSemesterChange}
        onSubjectChange={(id) => {
          setSelectedAssignmentId(id);
          setStatusMessage({ type: '', text: '' });
        }}
      />
    );
  }

  if (
    activeSubject &&
    (activeSubject.is_mca_pg || isMcaPgContext({ contextData: activeSubject }))
  ) {
    return (
      <McaTeacherMarksEntry
        mode="ESA"
        years={years}
        semesters={semesters}
        subjects={subjects}
        selectedYear={selectedYear}
        selectedSemester={selectedSemester}
        selectedAssignmentId={selectedAssignmentId}
        activeSubject={activeSubject}
        onYearChange={handleYearChange}
        onSemesterChange={handleSemesterChange}
        onSubjectChange={(id) => {
          setSelectedAssignmentId(id);
          setStatusMessage({ type: '', text: '' });
        }}
      />
    );
  }

  return (
    <div className="bg-[#eef1f5] -m-3.5 sm:-m-4 p-2.5 sm:p-3.5 space-y-2.5 text-slate-800">
      {/* Compact Single-Row Filter + Subject Header */}
      <div className="bg-white rounded-xl border border-slate-200/85 px-3 py-2 flex flex-col lg:flex-row lg:items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => navigate('/subject-teacher/classes')}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-[11px] font-bold text-slate-700 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>

          <div className="flex items-center gap-2 min-w-0">
            <BookOpen className="w-4 h-4 text-[#085447] shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 truncate">
                <span className="text-xs sm:text-sm font-extrabold text-slate-900 truncate">
                  {activeSubject?.subject_name || 'Select Subject'}
                </span>
                {activeSubject?.subject_code && (
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                    {activeSubject.subject_code}
                  </span>
                )}
              </div>
              <p className="text-[10px] text-slate-500 truncate">
                {activeSubject
                  ? `${activeSubject.class_name || ''} · ${activeSubject.semester_label || ''}`
                  : 'Year, Semester & Subject'}
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 lg:w-[460px] shrink-0">
          <select
            value={selectedYear}
            onChange={(e) => handleYearChange(e.target.value)}
            aria-label="Select Year"
            className="px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 focus:bg-white text-[11px] font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
          >
            <option value="">Year</option>
            {years.map((y) => (
              <option key={y.year_number} value={String(y.year_number)}>
                {y.label || `Year ${y.year_number}`}
              </option>
            ))}
          </select>

          <select
            value={selectedSemester}
            disabled={!selectedYear}
            onChange={(e) => handleSemesterChange(e.target.value)}
            aria-label="Select Semester"
            className="px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 focus:bg-white text-[11px] font-semibold text-slate-800 disabled:opacity-50 focus:outline-none focus:border-[#085447]"
          >
            <option value="">Semester</option>
            {availableSemesters.map((sem) => (
              <option key={sem.semester_number} value={String(sem.semester_number)}>
                {sem.label || `Sem ${sem.semester_number}`}
              </option>
            ))}
          </select>

          <select
            value={selectedAssignmentId}
            disabled={!selectedSemester}
            onChange={(e) => setSelectedAssignmentId(e.target.value)}
            aria-label="Select Subject"
            className="px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 focus:bg-white text-[11px] font-semibold text-slate-800 disabled:opacity-50 focus:outline-none focus:border-[#085447]"
          >
            <option value="">Subject</option>
            {availableSubjects.map((sub) => (
              <option key={sub.assignment_id} value={String(sub.assignment_id)}>
                {sub.subject_name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Slim Sub-Navigation + Stats + Search + Draft/Submit Toolbar */}
      <div className="bg-white rounded-xl border border-slate-200/85 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 overflow-x-auto">
          {SUB_NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = tab.key === 'UNIVERSITY_PRACTICAL';
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => handleTabClick(tab)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap transition cursor-pointer ${
                  isActive
                    ? 'bg-[#085447] text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3 h-3 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="hidden xl:flex items-center gap-2 px-2 py-1 rounded-lg bg-slate-50 border border-slate-200/70 text-[11px]">
            <span className="inline-flex items-center gap-1 text-slate-600">
              <Users className="w-3 h-3 text-slate-400" />
              <strong className="text-slate-900">{roster.length}</strong>
            </span>
            <span className="text-slate-300">|</span>
            <span className="inline-flex items-center gap-1 text-slate-600">
              <Clock className="w-3 h-3 text-slate-400" />
              <strong className="text-slate-900">{weeklyHoursText}</strong>
            </span>
            <span className="text-slate-300">|</span>
            <span className="inline-flex items-center gap-1 text-slate-600">
              <BarChart3 className="w-3 h-3 text-slate-400" />
              <strong className="text-slate-900">{overallAttendanceText}</strong>
            </span>
          </div>

          <div className="relative w-40 sm:w-48">
            <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search student..."
              className="w-full pl-7 pr-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50/70 focus:bg-white text-[11px] font-medium text-slate-800 focus:outline-none focus:border-[#085447]"
            />
          </div>

          <button
            type="button"
            disabled={roster.length === 0}
            onClick={() => roster.length > 0 && setResultSheetStudent(roster[0])}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-[11px] font-bold text-[#085447] disabled:opacity-50 cursor-pointer"
          >
            <Eye className="w-3 h-3" />
            <span>View Result Sheet</span>
          </button>

          <button
            type="button"
            disabled={!canEditMarks || Boolean(savingMode) || clearing || roster.length === 0}
            onClick={() => setShowClearConfirm(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-[11px] font-bold text-rose-700 disabled:opacity-50 cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
            <span>Clear</span>
          </button>

          <button
            type="button"
            disabled={!canEditMarks || Boolean(savingMode) || roster.length === 0}
            onClick={() => handleSaveMarks('DRAFT')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-800 disabled:opacity-50 cursor-pointer"
          >
            {savingMode === 'DRAFT' ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Save className="w-3 h-3 text-slate-600" />
            )}
            <span>Save Draft</span>
          </button>

          <button
            type="button"
            disabled={!canEditMarks || Boolean(savingMode) || roster.length === 0}
            onClick={() => handleSaveMarks('SUBMITTED')}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#085447] hover:bg-[#064238] text-white text-[11px] font-bold disabled:opacity-50 cursor-pointer"
          >
            {savingMode === 'SUBMITTED' ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Send className="w-3 h-3" />
            )}
            <span>Submit Marks</span>
          </button>
        </div>
      </div>

      {!canEditMarks && (
        <div className="px-3.5 py-2.5 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-xs font-semibold">
          Read-Only Co-Teacher View: Marks entry is restricted to the designated Primary faculty member
          {activeSubject?.primary_teacher_name || workspaceData?.primary_teacher_name
            ? ` (${activeSubject?.primary_teacher_name || workspaceData?.primary_teacher_name})`
            : ''}.
        </div>
      )}

      {statusMessage?.text && (
        <div
          className={`px-3 py-2 rounded-xl border text-[11px] font-bold ${
            statusMessage.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-700'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          {statusMessage.text}
        </div>
      )}

      {/* Multi-Department Filter Tabs (auto-shown when students come from multiple departments) */}
      <DepartmentFilterTabs
        roster={roster}
        selectedDepartment={selectedDepartment}
        onSelectDepartment={setSelectedDepartment}
      />

      {/* ESE Theory / ESE Practical Switcher Bar + CCA/ESE Credit Split + Table */}
      <div className="bg-white rounded-xl border border-slate-200/85 overflow-hidden">
        <div className="px-3.5 py-2 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xs font-extrabold text-slate-900">
              {eseMode === 'THEORY'
                ? `ESE Theory – Marks Entry${parsedTheoryMax !== null ? ` (Max: ${parsedTheoryMax})` : ''}`
                : `ESE Practical – Marks Entry${totalMaxPractical !== null ? ` (Max: ${totalMaxPractical})` : ''}`}
            </h2>

            <div
              role="tablist"
              aria-label="ESE Mode Switcher"
              className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 border border-slate-200"
            >
              {ESE_MODE_TABS.map((mTab) => {
                const active = eseMode === mTab.key;
                return (
                  <button
                    key={mTab.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setEseMode(mTab.key);
                      setStatusMessage({ type: '', text: '' });
                    }}
                    className={`px-2.5 py-1 rounded-md text-[10.5px] font-bold transition cursor-pointer ${
                      active
                        ? 'bg-[#085447] text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {mTab.label}
                  </button>
                );
              })}
            </div>
          </div>

          <span className="text-[10px] font-bold text-slate-500">
            {filteredRoster.length} {filteredRoster.length === 1 ? 'student' : 'students'}
          </span>
        </div>

        {/* Credit Split Bar: Total Credits | CCA Credits + ESE Credits */}
        <div className="px-3.5 py-2 bg-slate-50/80 border-b border-slate-200/75 flex flex-wrap items-center justify-between gap-3 text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-slate-700">Total Credits</span>
            <select
              value={totalCredits}
              onChange={(e) => handleTotalCreditsChange(e.target.value)}
              aria-label="Total Credits"
              className="px-2 py-1 rounded-md border border-slate-300 bg-white font-bold text-slate-900 focus:outline-none focus:border-[#085447]"
            >
              {[1, 2, 3, 4, 5, 6].map((c) => (
                <option key={c} value={c}>
                  {c} {c === 1 ? 'Credit' : 'Credits'}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-slate-700">Theory</span>
            <select
              value={theoryCredits}
              onChange={(e) => handleTheoryCreditsChange(e.target.value)}
              aria-label="Theory Credits"
              className="px-2 py-1 rounded-md border border-slate-300 bg-white font-bold text-slate-900 focus:outline-none focus:border-[#085447]"
            >
              {Array.from({ length: totalCredits + 1 }, (_, i) => i).map((c) => (
                <option key={c} value={c}>
                  {c} {c === 1 ? 'Credit' : 'Credits'}
                </option>
              ))}
            </select>

            <span className="font-bold text-slate-400">+</span>

            <span className="font-bold text-slate-700">Practical</span>
            <select
              value={practicalCredits}
              onChange={(e) => handlePracticalCreditsChange(e.target.value)}
              aria-label="Practical Credits"
              className="px-2 py-1 rounded-md border border-slate-300 bg-white font-bold text-slate-900 focus:outline-none focus:border-[#085447]"
            >
              {Array.from({ length: totalCredits + 1 }, (_, i) => i).map((c) => (
                <option key={c} value={c}>
                  {c} {c === 1 ? 'Credit' : 'Credits'}
                </option>
              ))}
            </select>
          </div>

          <div className="text-[10.5px] font-bold text-slate-600">
            Split: <span className="text-slate-900">Theory {theoryCredits}</span> ·{' '}
            <span className="text-[#085447]">Practical {practicalCredits}</span>
          </div>
        </div>

        {loadingData ? (
          <div className="py-10 flex items-center justify-center gap-2 text-slate-500 text-xs font-semibold">
            <Loader2 className="w-4 h-4 animate-spin text-[#085447]" />
            <span>Loading students...</span>
          </div>
        ) : paginatedRoster.length === 0 ? (
          <p className="py-8 px-4 text-center text-xs font-medium text-slate-400">
            No students found for this subject selection.
          </p>
        ) : (
          <>
            <div className="overflow-x-auto">
              {eseMode === 'THEORY' ? (
                <table className="w-full text-left text-xs min-w-[740px] border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-[10.5px] font-bold text-slate-600 bg-slate-50">
                      <th rowSpan={2} className="py-1.5 px-3 w-12 border-r border-slate-200/70">
                        S.No.
                      </th>
                      <th rowSpan={2} className="py-1.5 px-2.5 w-24 border-r border-slate-200/70">
                        Roll No.
                      </th>
                      <th rowSpan={2} className="py-1.5 px-2.5 border-r border-slate-200/70">
                        Name
                      </th>
                      <th className="py-1 px-2 text-center text-white bg-blue-600 border-r border-white/20">
                        ESE Theory Marks ({theoryCredits} {theoryCredits === 1 ? 'Credit' : 'Credits'})
                      </th>
                      <th
                        colSpan={2}
                        className="py-1 px-2 text-center text-white bg-slate-700 border-r border-white/20"
                      >
                        Total (Separate)
                      </th>
                      <th rowSpan={2} className="py-1.5 px-2.5 w-24 text-center border-r border-slate-200/70">
                        Status
                      </th>
                      <th rowSpan={2} className="py-1.5 px-2.5 w-24 text-center">
                        Action
                      </th>
                    </tr>
                    <tr className="border-b border-slate-200 text-[10px] font-bold text-slate-700 bg-slate-50/90">
                      <th className="py-1 px-2 text-center border-r border-slate-200/70">
                        <div className="flex items-center justify-center gap-1.5">
                          <span>Theory Mark</span>
                          <span className="text-slate-400">Max:</span>
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={theoryMaxMark}
                            onChange={(e) => setTheoryMaxMark(e.target.value)}
                            aria-label="ESE Theory Max Marks"
                            placeholder="—"
                            className="w-14 px-1 py-0.5 rounded border border-slate-300 bg-white text-slate-800 text-center text-[10px]"
                          />
                        </div>
                      </th>
                      <th className="py-1 px-2 text-center border-r border-slate-200/70">Theory</th>
                      <th className="py-1 px-2 text-center border-r border-slate-200/70">Practical</th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-100">
                    {paginatedRoster.map((st, idx) => {
                      const sNo = startIdx + idx + 1;
                      const entry = theoryByStudent[st.enrollment_id] || {
                        marks: '',
                        status: 'Draft',
                      };
                      const pracEntry = practicalByStudent[st.enrollment_id] || {};
                      const theoryVal = parseScore(entry.marks);
                      const pracVal = computeStudentPracticalTotal(pracEntry);
                      const isSubmitted = entry.status === 'Submitted';

                      return (
                        <tr
                          key={st.enrollment_id || st.student_id || sNo}
                          className="hover:bg-slate-50/80"
                        >
                          <td className="py-1.5 px-3 font-semibold text-slate-500 border-r border-slate-100">
                            {sNo}
                          </td>
                          <td className="py-1.5 px-2.5 font-bold text-slate-800 border-r border-slate-100">
                            {st.roll_number || '—'}
                          </td>
                          <td className="py-1.5 px-2.5 font-semibold text-slate-900 border-r border-slate-100">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span>{st.name}</span>
                              <StudentDepartmentBadge student={st} visible={hasMultipleDepartments} />
                            </div>
                          </td>
                          <td className="py-1 px-2 text-center border-r border-slate-100">
                            <input
                              type="number"
                              min={0}
                              max={parsedTheoryMax ?? undefined}
                              step="any"
                              value={entry.marks}
                              onChange={(e) =>
                                handleTheoryMarkChange(st.enrollment_id, e.target.value)
                              }
                              aria-label={`ESE Theory mark for ${st.name}`}
                              className="w-24 px-2 py-0.5 rounded border border-slate-200 bg-white text-center text-[11px] font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
                            />
                          </td>
                          <td className="py-1.5 px-2 text-center font-extrabold text-blue-700 border-r border-slate-100">
                            {theoryVal !== null ? theoryVal : '—'}
                          </td>
                          <td className="py-1.5 px-2 text-center font-extrabold text-[#137a6b] border-r border-slate-100">
                            {pracVal !== null ? pracVal : '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-center border-r border-slate-100">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                isSubmitted
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                            >
                              {entry.status}
                            </span>
                          </td>
                          <td className="py-1.5 px-2 text-center">
                            <button
                              type="button"
                              onClick={() => setResultSheetStudent(st)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white hover:bg-emerald-50 hover:border-emerald-300 text-[10px] font-bold text-[#085447] cursor-pointer"
                            >
                              <Eye className="w-3 h-3" />
                              <span>View Marks</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : (
                <table className="w-full text-left text-xs min-w-[860px] border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-[10.5px] font-bold text-slate-600 bg-slate-50">
                      <th rowSpan={2} className="py-1.5 px-3 w-12 border-r border-slate-200/70">
                        S.No.
                      </th>
                      <th rowSpan={2} className="py-1.5 px-2.5 w-24 border-r border-slate-200/70">
                        Roll No.
                      </th>
                      <th rowSpan={2} className="py-1.5 px-2.5 border-r border-slate-200/70">
                        Name
                      </th>
                      <th
                        colSpan={4}
                        className="py-1 px-2 text-center text-white bg-blue-600 border-r border-white/20"
                      >
                        ESE Practical ({practicalCredits} {practicalCredits === 1 ? 'Credit' : 'Credits'})
                        {totalMaxPractical !== null ? ` · Max: ${totalMaxPractical}` : ''}
                      </th>
                      <th
                        colSpan={2}
                        className="py-1 px-2 text-center text-white bg-slate-700 border-r border-white/20"
                      >
                        Total (Separate)
                      </th>
                      <th rowSpan={2} className="py-1.5 px-2.5 w-24 text-center border-r border-slate-200/70">
                        Status
                      </th>
                      <th rowSpan={2} className="py-1.5 px-2.5 w-24 text-center">
                        Action
                      </th>
                    </tr>
                    <tr className="border-b border-slate-200 text-[10px] font-bold text-slate-700 bg-slate-50/90">
                      <th className="py-1 px-2 text-center border-r border-slate-200/70">
                        <div className="flex items-center justify-center gap-1">
                          <span>Program</span>
                          <span className="text-slate-400">Max:</span>
                          <input
                            type="number"
                            min={0}
                            value={maxBreakdown.program}
                            onChange={(e) =>
                              setMaxBreakdown((prev) => ({ ...prev, program: e.target.value }))
                            }
                            aria-label="Program Max Marks"
                            className="w-10 px-1 py-0.5 rounded border border-slate-300 bg-white text-slate-800 text-center text-[10px]"
                          />
                        </div>
                      </th>
                      <th className="py-1 px-2 text-center border-r border-slate-200/70">
                        <div className="flex items-center justify-center gap-1">
                          <span>Output</span>
                          <span className="text-slate-400">Max:</span>
                          <input
                            type="number"
                            min={0}
                            value={maxBreakdown.output}
                            onChange={(e) =>
                              setMaxBreakdown((prev) => ({ ...prev, output: e.target.value }))
                            }
                            aria-label="Output Max Marks"
                            className="w-10 px-1 py-0.5 rounded border border-slate-300 bg-white text-slate-800 text-center text-[10px]"
                          />
                        </div>
                      </th>
                      <th className="py-1 px-2 text-center border-r border-slate-200/70">
                        <div className="flex items-center justify-center gap-1">
                          <span>Viva</span>
                          <span className="text-slate-400">Max:</span>
                          <input
                            type="number"
                            min={0}
                            value={maxBreakdown.viva}
                            onChange={(e) =>
                              setMaxBreakdown((prev) => ({ ...prev, viva: e.target.value }))
                            }
                            aria-label="Viva Max Marks"
                            className="w-10 px-1 py-0.5 rounded border border-slate-300 bg-white text-slate-800 text-center text-[10px]"
                          />
                        </div>
                      </th>
                      <th className="py-1 px-2 text-center border-r border-slate-200/70">
                        <div className="flex items-center justify-center gap-1">
                          <span>Record</span>
                          <span className="text-slate-400">Max:</span>
                          <input
                            type="number"
                            min={0}
                            value={maxBreakdown.record}
                            onChange={(e) =>
                              setMaxBreakdown((prev) => ({ ...prev, record: e.target.value }))
                            }
                            aria-label="Record Max Marks"
                            className="w-10 px-1 py-0.5 rounded border border-slate-300 bg-white text-slate-800 text-center text-[10px]"
                          />
                        </div>
                      </th>
                      <th className="py-1 px-2 text-center border-r border-slate-200/70">Theory</th>
                      <th className="py-1 px-2 text-center border-r border-slate-200/70">Practical</th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-100">
                    {paginatedRoster.map((st, idx) => {
                      const sNo = startIdx + idx + 1;
                      const entry = practicalByStudent[st.enrollment_id] || {
                        program: '',
                        output: '',
                        viva: '',
                        record: '',
                        status: 'Draft',
                      };
                      const theoryEntry = theoryByStudent[st.enrollment_id] || {};
                      const theoryVal = parseScore(theoryEntry.marks);
                      const pracTotal = computeStudentPracticalTotal(entry);
                      const isSubmitted = entry.status === 'Submitted';

                      return (
                        <tr
                          key={st.enrollment_id || st.student_id || sNo}
                          className="hover:bg-slate-50/80"
                        >
                          <td className="py-1.5 px-3 font-semibold text-slate-500 border-r border-slate-100">
                            {sNo}
                          </td>
                          <td className="py-1.5 px-2.5 font-bold text-slate-800 border-r border-slate-100">
                            {st.roll_number || '—'}
                          </td>
                          <td className="py-1.5 px-2.5 font-semibold text-slate-900 border-r border-slate-100">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span>{st.name}</span>
                              <StudentDepartmentBadge student={st} visible={hasMultipleDepartments} />
                            </div>
                          </td>
                          <td className="py-1 px-2 text-center border-r border-slate-100">
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={entry.program}
                              onChange={(e) =>
                                handlePracticalFieldChange(st.enrollment_id, 'program', e.target.value)
                              }
                              className="w-16 px-1.5 py-0.5 rounded border border-slate-200 bg-white text-center text-[11px] font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
                            />
                          </td>
                          <td className="py-1 px-2 text-center border-r border-slate-100">
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={entry.output}
                              onChange={(e) =>
                                handlePracticalFieldChange(st.enrollment_id, 'output', e.target.value)
                              }
                              className="w-16 px-1.5 py-0.5 rounded border border-slate-200 bg-white text-center text-[11px] font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
                            />
                          </td>
                          <td className="py-1 px-2 text-center border-r border-slate-100">
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={entry.viva}
                              onChange={(e) =>
                                handlePracticalFieldChange(st.enrollment_id, 'viva', e.target.value)
                              }
                              className="w-16 px-1.5 py-0.5 rounded border border-slate-200 bg-white text-center text-[11px] font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
                            />
                          </td>
                          <td className="py-1 px-2 text-center border-r border-slate-100">
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={entry.record}
                              onChange={(e) =>
                                handlePracticalFieldChange(st.enrollment_id, 'record', e.target.value)
                              }
                              className="w-16 px-1.5 py-0.5 rounded border border-slate-200 bg-white text-center text-[11px] font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
                            />
                          </td>
                          <td className="py-1.5 px-2 text-center font-extrabold text-blue-700 border-r border-slate-100">
                            {theoryVal !== null ? theoryVal : '—'}
                          </td>
                          <td className="py-1.5 px-2 text-center font-extrabold text-[#137a6b] border-r border-slate-100">
                            {pracTotal !== null
                              ? `${pracTotal}${totalMaxPractical !== null ? ` / ${totalMaxPractical}` : ''}`
                              : '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-center border-r border-slate-100">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                isSubmitted
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                            >
                              {entry.status}
                            </span>
                          </td>
                          <td className="py-1.5 px-2 text-center">
                            <button
                              type="button"
                              onClick={() => setResultSheetStudent(st)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white hover:bg-emerald-50 hover:border-emerald-300 text-[10px] font-bold text-[#085447] cursor-pointer"
                            >
                              <Eye className="w-3 h-3" />
                              <span>View Marks</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Compact Pagination Footer */}
            <div className="px-3.5 py-2 border-t border-slate-100 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-2 text-slate-500">
                <span>
                  Showing <strong className="text-slate-800">{startIdx + 1}</strong>–
                  <strong className="text-slate-800">
                    {Math.min(startIdx + pageSize, filteredRoster.length)}
                  </strong>{' '}
                  of <strong className="text-slate-800">{filteredRoster.length}</strong> students
                </span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                  aria-label="Rows per page"
                  className="px-1.5 py-0.5 rounded border border-slate-200 bg-white text-[10.5px] font-semibold text-slate-700 focus:outline-none focus:border-[#085447]"
                >
                  {[10, 15, 25, 40].map((sz) => (
                    <option key={sz} value={sz}>
                      {sz} / page
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-1 self-end sm:self-auto">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center justify-center w-6 h-6 rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  aria-label="Previous page"
                >
                  <ChevronLeft className="w-3 h-3" />
                </button>

                {pageNumbers.map((pg, idx) => {
                  const prev = pageNumbers[idx - 1];
                  const showDots = prev && pg - prev > 1;
                  return (
                    <React.Fragment key={pg}>
                      {showDots && <span className="px-1 text-slate-400">…</span>}
                      <button
                        type="button"
                        onClick={() => setCurrentPage(pg)}
                        className={`min-w-[24px] h-6 px-1.5 rounded text-[11px] font-bold transition cursor-pointer ${
                          pg === safePage
                            ? 'bg-[#085447] text-white'
                            : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {pg}
                      </button>
                    </React.Fragment>
                  );
                })}

                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center justify-center w-6 h-6 rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  aria-label="Next page"
                >
                  <ChevronRight className="w-3 h-3" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {resultSheetStudent && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6">
          <div className="bg-slate-50 rounded-2xl border border-slate-200 shadow-2xl w-full max-w-6xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3">
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    Student Result Sheet — {resultSheetStudent.name}
                  </h3>
                  <p className="text-[11px] font-semibold text-slate-500">
                    Roll No: {resultSheetStudent.roll_number || '—'} · Subject Scope Enforced
                  </p>
                </div>
                {roster.length > 1 && (
                  <select
                    value={String(resultSheetStudent.enrollment_id ?? '')}
                    onChange={(e) => {
                      const found = roster.find(
                        (r) => String(r.enrollment_id) === String(e.target.value)
                      );
                      if (found) setResultSheetStudent(found);
                    }}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800"
                  >
                    {roster.map((r) => (
                      <option key={r.enrollment_id} value={String(r.enrollment_id)}>
                        {r.roll_number ? `${r.roll_number} · ` : ''}
                        {r.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <button
                type="button"
                onClick={() => setResultSheetStudent(null)}
                className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer"
                aria-label="Close result sheet"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto">
              <MarksResultSheet
                studentId={
                  resultSheetStudent.student_uuid ||
                  resultSheetStudent.student_id ||
                  resultSheetStudent.enrollment_id
                }
                initialSemester={selectedSemester || ''}
                initialSubjectId={
                  activeSubject?.subject_id || activeSubject?.id
                    ? String(activeSubject.subject_id ?? activeSubject.id)
                    : ''
                }
                allowSubjectFilter={true}
                allowAllSemesters={false}
                restrictToAssignedSubject={true}
              />
            </div>
          </div>
        </div>
      )}
      <ConfirmClearMarksModal
        isOpen={showClearConfirm}
        clearing={clearing}
        subtitle={`This will clear all entered and saved ${
          eseMode === 'THEORY' ? 'ESE Theory' : 'ESE Practical'
        } marks for the selected subject assignment.`}
        onCancel={() => setShowClearConfirm(false)}
        onConfirm={handleClearAllMarks}
      />
    </div>
  );
}