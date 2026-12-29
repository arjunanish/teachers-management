import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  ArrowLeft,
  Search,
  Save,
  Send,
  Eye,
  Users,
  Clock,
  BarChart3,
  BookOpen,
  FileSpreadsheet,
  ClipboardList,
  Award,
  FileText,
  FolderOpen,
  ChevronLeft,
  ChevronRight,
  Loader2,
  X,
  Trash2,
} from 'lucide-react';
import { subjectTeacherService } from '../../../api/subjectTeacher';
import ConfirmClearMarksModal from '../../../components/marks/ConfirmClearMarksModal';
import InternalMarksDetailSheet from '../../../components/marks/InternalMarksDetailSheet';
import DepartmentFilterTabs, {
  extractRosterDepartments,
  filterAndSortRosterByDepartment,
  getStudentDepartmentInfo,
  StudentDepartmentBadge,
} from '../../../components/subject_teacher/DepartmentFilterTabs';
import { isMbaPgContext } from '../../pg/shared/isMbaPgScope';
import MbaSubjectResultModal from '../../pg/mba/subject-teacher/MbaSubjectResultModal';
import { isMcaPgContext } from '../../pg/shared/isMcaPgScope';
import McaSubjectResultModal from '../../pg/mca/subject-teacher/McaSubjectResultModal';
import McaTeacherAssessments from '../../pg/mca/subject-teacher/McaTeacherAssessments';

const SUB_NAV_TABS = [
  { key: 'STUDENTS', label: 'Students', icon: Users, route: '/subject-teacher/students/class-list' },
  { key: 'INTERNAL_MARKS', label: 'CCA MARKS', icon: FileSpreadsheet, route: '/subject-teacher/students/internal-marks' },
  { key: 'UNIVERSITY_PRACTICAL', label: 'ESE Marks', icon: Award, route: '/subject-teacher/students/university-practical' },
  { key: 'ASSIGNMENTS', label: 'Assignments', icon: ClipboardList, route: '/subject-teacher/students/assignments' },
  { key: 'MODEL_EXAM', label: 'Model Exam', icon: Award, route: '/subject-teacher/students/term-results' },
  { key: 'NOTES', label: 'Notes', icon: FileText, route: '/subject-teacher/students/course-notes' },
];

const ASSESSMENT_TYPES = [
  { value: 'FORMATIVE', label: 'Formative Assessment' },
  // { value: 'SUMMATIVE', label: 'Summative Assessment' },
];

const CRITERIA_OPTIONS = [
  'Observation of practical skills',
  'Viva voce',
  'Quiz',
  'Interview',
  'Oral Presentation',
  'Computerized adaptive testing',
  'In Class Discussions',
  'Reflection Writing Assignments',
  'Home Assignments',
  'Self and Peer Assessments',
  'Practical Assignments',
];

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

export default function Assignments() {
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

  const [roster, setRoster] = useState([]);
  const [workspaceData, setWorkspaceData] = useState(null);
  const [loadingData, setLoadingData] = useState(false);

  const [assessmentType, setAssessmentType] = useState('FORMATIVE');
  const [criteria, setCriteria] = useState(CRITERIA_OPTIONS[0]);
  const [maxMarks, setMaxMarks] = useState('');
  const [assignmentTopic, setAssignmentTopic] = useState('');
  const [dueDate, setDueDate] = useState(() => new Date().toISOString().split('T')[0]);

  const [entriesByStudent, setEntriesByStudent] = useState({});
  const [selectedDepartment, setSelectedDepartment] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [savingMode, setSavingMode] = useState(null);
  const [clearing, setClearing] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [statusMessage, setStatusMessage] = useState({ type: '', text: '' });
  const [previewStudent, setPreviewStudent] = useState(null);
  const [internalModalStudent, setInternalModalStudent] = useState(null);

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

  const isMbaPg = Boolean(
    activeSubject && (activeSubject.is_mba_pg || isMbaPgContext({ contextData: activeSubject }))
  );
  const isMcaPg = Boolean(
    activeSubject && (activeSubject.is_mca_pg || isMcaPgContext({ contextData: activeSubject }))
  );

  const canEditMarks = useMemo(() => {
    if (workspaceData && workspaceData.can_edit_marks === false) return false;
    if (activeSubject && activeSubject.is_primary === false) return false;
    return true;
  }, [workspaceData, activeSubject]);

  const handleYearChange = (yr) => {
    const nextYear = yr ?? '';
    setSelectedYear(nextYear);
    setStatusMessage({ type: '', text: '' });
    setCurrentPage(1);
    const matchingSems = semesters.filter((s) => String(s.year_number) === String(nextYear));
    const nextSem = matchingSems[0] ? String(matchingSems[0].semester_number ?? '') : '';
    setSelectedSemester(nextSem);

    const matchingSubs = subjects.filter(
      (sub) => String(sub.year_number) === String(nextYear) && String(sub.semester_number) === nextSem
    );
    setSelectedAssignmentId(matchingSubs[0] ? String(matchingSubs[0].assignment_id ?? '') : '');
  };

  const handleSemesterChange = (sem) => {
    const nextSem = sem ?? '';
    setSelectedSemester(nextSem);
    setStatusMessage({ type: '', text: '' });
    setCurrentPage(1);
    const matchingSubs = subjects.filter((sub) => {
      const yrOk = !selectedYear || String(sub.year_number) === String(selectedYear);
      const semOk = !nextSem || String(sub.semester_number) === String(nextSem);
      return yrOk && semOk;
    });
    setSelectedAssignmentId(matchingSubs[0] ? String(matchingSubs[0].assignment_id ?? '') : '');
  };

  const loadAssignmentsData = useCallback(async (assignmentId) => {
    if (!assignmentId) {
      setRoster([]);
      setWorkspaceData(null);
      setEntriesByStudent({});
      return;
    }

    try {
      setLoadingData(true);
      setStatusMessage({ type: '', text: '' });

      const [rosterRes, wsRes, assignList] = await Promise.all([
        subjectTeacherService.getSubjectRoster({ assignmentId }),
        subjectTeacherService.getSubjectWorkspace(assignmentId).catch(() => null),
        subjectTeacherService.getSubjectAssignments(assignmentId).catch(() => []),
      ]);

      const rawList = Array.isArray(rosterRes?.roster) ? rosterRes.roster : [];
      const seen = new Set();
      const uniqueList = rawList.filter((item) => {
        const key = item.enrollment_id ?? item.student_id ?? item.roll_number;
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      setRoster(uniqueList);
      setSelectedDepartment('ALL');
      setWorkspaceData(wsRes);
      setCurrentPage(1);

      const firstItem = Array.isArray(assignList) && assignList.length > 0 ? assignList[0] : null;
      if (firstItem) {
        setAssessmentType(firstItem.assessment_type || 'FORMATIVE');
        setCriteria(firstItem.criteria || CRITERIA_OPTIONS[0]);
        setMaxMarks(
          firstItem.max_marks !== undefined && firstItem.max_marks !== null
            ? String(firstItem.max_marks)
            : ''
        );
        setAssignmentTopic(firstItem.title || firstItem.topic || '');
        setDueDate(
          firstItem.due_date
            ? String(firstItem.due_date).split('T')[0]
            : new Date().toISOString().split('T')[0]
        );

        const submissions = Array.isArray(firstItem.submissions) ? firstItem.submissions : [];
        const nextMap = {};
        submissions.forEach((sub) => {
          const key = sub.enrollment_id ?? sub.enrollment;
          if (key) {
            nextMap[key] = {
              submissionStatus: sub.submission_status || sub.status || 'Pending',
              marksObtained:
                sub.marks_obtained !== undefined && sub.marks_obtained !== null
                  ? String(sub.marks_obtained)
                  : '',
              remarks: sub.remarks || '',
              submittedAt: sub.submitted_at || '',
            };
          }
        });
        setEntriesByStudent(nextMap);
      } else {
        setAssessmentType('FORMATIVE');
        setCriteria(CRITERIA_OPTIONS[0]);
        setMaxMarks('');
        setAssignmentTopic('');
        setDueDate(new Date().toISOString().split('T')[0]);
        setEntriesByStudent({});
      }
    } catch (err) {
      console.error('Failed to load assignments:', err);
      setRoster([]);
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (selectedAssignmentId && !isMcaPg) {
      loadAssignmentsData(selectedAssignmentId);
    }
  }, [selectedAssignmentId, isMcaPg, loadAssignmentsData]);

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

  const handleMarkChange = (enrollmentId, value) => {
    setEntriesByStudent((prev) => {
      const curr = prev[enrollmentId] || {
        submissionStatus: 'Pending',
        marksObtained: '',
        remarks: '',
      };
      return {
        ...prev,
        [enrollmentId]: {
          ...curr,
          marksObtained: value,
        },
      };
    });
  };

  const handleSaveAssignmentMarks = async (mode) => {
    if (!selectedAssignmentId) return;
    const effectiveMax = maxMarks === '' ? 10 : Number(maxMarks);
    if (!Number.isFinite(effectiveMax) || effectiveMax <= 0) {
      setStatusMessage({ type: 'error', text: 'Max Marks must be greater than zero.' });
      return;
    }

    const validRoster = roster.filter(
      (st) => st.enrollment_id !== null && st.enrollment_id !== undefined
    );
    for (const st of validRoster) {
      const entry = entriesByStudent[st.enrollment_id] || {};
      if (entry.marksObtained !== '' && entry.marksObtained !== null && entry.marksObtained !== undefined) {
        const val = Number(entry.marksObtained);
        if (!Number.isFinite(val) || val < 0) {
          setStatusMessage({
            type: 'error',
            text: `${st.name}: Assignment mark must be a non-negative number.`,
          });
          return;
        }
        if (val > effectiveMax) {
          setStatusMessage({
            type: 'error',
            text: `${st.name}: Assignment mark (${val}) exceeds Max (${effectiveMax}).`,
          });
          return;
        }
      }
    }

    try {
      setSavingMode(mode);
      setStatusMessage({ type: '', text: '' });
      if (maxMarks === '') setMaxMarks('10');

      await subjectTeacherService.createSubjectAssignment({
        assignment_id: Number(selectedAssignmentId),
        assessment_type: assessmentType,
        criteria,
        max_marks: effectiveMax,
        title: assignmentTopic.trim(),
        due_date: dueDate,
        save_mode: mode,
        records: validRoster.map((st) => {
          const entry = entriesByStudent[st.enrollment_id] || {};
          const rawM = entry.marksObtained;
          return {
            enrollment_id: Number(st.enrollment_id),
            marks_obtained:
              rawM === '' || rawM === null || rawM === undefined ? null : Number(rawM),
            remarks: entry.remarks || '',
          };
        }),
      });

      const statusLabel = mode === 'SUBMITTED' ? 'Submitted' : 'Evaluated';
      setEntriesByStudent((prev) => {
        const next = { ...prev };
        validRoster.forEach((st) => {
          const prevEntry = next[st.enrollment_id];
          if (
            prevEntry &&
            prevEntry.marksObtained !== '' &&
            prevEntry.marksObtained !== null &&
            prevEntry.marksObtained !== undefined
          ) {
            next[st.enrollment_id] = {
              ...prevEntry,
              marksObtained: String(prevEntry.marksObtained),
              remarks: prevEntry.remarks ?? '',
              submissionStatus: statusLabel,
            };
          }
        });
        return next;
      });

      setStatusMessage({
        type: 'success',
        text:
          mode === 'SUBMITTED'
            ? 'Assignment marks submitted successfully.'
            : 'Assignment marks saved as draft.',
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: formatApiError(err, 'Unable to save assignment marks.'),
      });
    } finally {
      setSavingMode(null);
    }
  };

  const handleClearAllAssignments = async () => {
    if (!selectedAssignmentId) return;
    try {
      setClearing(true);
      await subjectTeacherService.clearSubjectAssignment(Number(selectedAssignmentId));
      setEntriesByStudent({});
      setShowClearConfirm(false);
      setStatusMessage({ type: 'success', text: 'All assignment marks cleared successfully.' });
    } catch (err) {
      setShowClearConfirm(false);
      setStatusMessage({
        type: 'error',
        text: err?.response?.data?.detail || err?.message || 'Unable to clear assignment marks.',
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
  }, [searchQuery, selectedDepartment]);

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
    if (tab.key === 'ASSIGNMENTS') return;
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
        <span>Loading assignments...</span>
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
    (activeSubject.is_mca_pg || isMcaPgContext({ contextData: activeSubject }))
  ) {
    return (
      <McaTeacherAssessments
        kind="ASSIGNMENT"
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
            value={selectedYear ?? ''}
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
            value={selectedSemester ?? ''}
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
            value={selectedAssignmentId ?? ''}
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

      {/* Slim Sub-Navigation + Stats + Search */}
      <div className="bg-white rounded-xl border border-slate-200/85 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 overflow-x-auto">
          {SUB_NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = tab.key === 'ASSIGNMENTS';
            const tabLabel =
              (isMbaPg || isMcaPg) && tab.key === 'INTERNAL_MARKS'
                ? 'CA Marks'
                : (isMbaPg || isMcaPg) && tab.key === 'UNIVERSITY_PRACTICAL'
                ? 'ESA Marks'
                : tab.label;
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
                <span>{tabLabel}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="hidden sm:flex items-center gap-2.5 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200/70 text-[11px]">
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

          <div className="relative w-44 sm:w-52">
            <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery ?? ''}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search students..."
              className="w-full pl-7 pr-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50/70 focus:bg-white text-[11px] font-medium text-slate-800 focus:outline-none focus:border-[#085447]"
            />
          </div>
        </div>
      </div>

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

      {/* Compact Assignment Controls + Student Table + Pagination */}
      <div className="bg-white rounded-xl border border-slate-200/85 overflow-hidden">
        <div className="px-3.5 py-2.5 border-b border-slate-100 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <ClipboardList className="w-3.5 h-3.5 text-[#085447]" />
              <h2 className="text-xs font-extrabold text-slate-900">
                {isMbaPg
                  ? 'CA Assignment Marks Entry (Max 25)'
                  : isMcaPg
                  ? 'MCA CA Assignment Marks Entry'
                  : 'Assignment Marks Entry'}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={roster.length === 0}
                onClick={() => roster.length > 0 && setInternalModalStudent(roster[0])}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-[11px] font-bold text-[#085447] disabled:opacity-50 cursor-pointer"
              >
                <Eye className="w-3 h-3" />
                <span>{isMbaPg || isMcaPg ? 'View Result Sheet' : 'View Internal Details'}</span>
              </button>

              <button
                type="button"
                disabled={!canEditMarks || Boolean(savingMode) || clearing || roster.length === 0}
                onClick={() => setShowClearConfirm(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-[11px] font-bold text-rose-700 disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span>Clear</span>
              </button>

              <button
                type="button"
                disabled={!canEditMarks || Boolean(savingMode) || roster.length === 0}
                onClick={() => handleSaveAssignmentMarks('DRAFT')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {savingMode === 'DRAFT' ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Save className="w-3 h-3 text-slate-600" />
                )}
                <span>Save Marks Draft</span>
              </button>

              <button
                type="button"
                disabled={!canEditMarks || Boolean(savingMode) || roster.length === 0}
                onClick={() => handleSaveAssignmentMarks('SUBMITTED')}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#137a6b] hover:bg-[#0d5e52] text-white text-[11px] font-bold disabled:opacity-50 cursor-pointer"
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
            <div className="px-3 py-2 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-[11px] font-semibold">
              Read-Only Co-Teacher View: Marks entry is restricted to Primary faculty
              {activeSubject?.primary_teacher_name || workspaceData?.primary_teacher_name
                ? ` (${activeSubject?.primary_teacher_name || workspaceData?.primary_teacher_name})`
                : ''}.
            </div>
          )}

          <DepartmentFilterTabs
            roster={roster}
            selectedDepartment={selectedDepartment}
            onSelectDepartment={setSelectedDepartment}
          />

          <div className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-center">
            <select
              value={assessmentType ?? 'FORMATIVE'}
              onChange={(e) => setAssessmentType(e.target.value)}
              aria-label="Assessment Type"
              className="col-span-2 sm:col-span-3 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 focus:bg-white text-[11px] font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
            >
              {ASSESSMENT_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>

            <select
              value={criteria ?? CRITERIA_OPTIONS[0]}
              onChange={(e) => setCriteria(e.target.value)}
              aria-label="Criteria"
              className="col-span-2 sm:col-span-4 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 focus:bg-white text-[11px] font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
            >
              {CRITERIA_OPTIONS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <input
              type="number"
              min={1}
              value={maxMarks ?? ''}
              onChange={(e) => setMaxMarks(e.target.value)}
              placeholder="Max Marks"
              aria-label="Max Marks"
              className="col-span-1 sm:col-span-1 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-bold text-slate-800 text-center focus:outline-none focus:border-[#085447]"
            />

            <input
              type="text"
              value={assignmentTopic ?? ''}
              onChange={(e) => setAssignmentTopic(e.target.value)}
              placeholder="Topic / title..."
              className="col-span-1 sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
            />

            <input
              type="date"
              value={dueDate ?? ''}
              onChange={(e) => setDueDate(e.target.value)}
              aria-label="Due Date"
              className="col-span-2 sm:col-span-2 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
            />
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
              <table className="w-full text-left text-xs min-w-[680px]">
                <thead>
                  <tr className="border-b border-slate-200 text-[10.5px] font-bold text-slate-600 bg-slate-50">
                    <th className="py-2 px-3.5 w-14">S.No.</th>
                    <th className="py-2 px-3 w-24">Roll No</th>
                    <th className="py-2 px-3">Name</th>
                    <th className="py-2 px-3 w-36">Submission Status</th>
                    <th className="py-2 px-3 w-32">Marks Obtain</th>
                    <th className="py-2 px-3.5 w-36 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedRoster.map((st, idx) => {
                    const sNo = startIdx + idx + 1;
                    const entry = entriesByStudent[st.enrollment_id] || {
                      submissionStatus: 'Pending',
                      marksObtained: '',
                      remarks: '',
                    };
                    const subLabel = entry.submissionStatus || 'Pending';
                    const isSubmitted = subLabel.toLowerCase().includes('submit');

                    return (
                      <tr key={st.enrollment_id || st.student_id || sNo} className="hover:bg-slate-50/80">
                        <td className="py-1.5 px-3.5 font-semibold text-slate-500">{sNo}</td>
                        <td className="py-1.5 px-3 font-bold text-slate-800">
                          {st.roll_number || '—'}
                        </td>
                        <td className="py-1.5 px-3 font-semibold text-slate-900">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>{st.name}</span>
                            <StudentDepartmentBadge student={st} visible={hasMultipleDepartments} />
                          </div>
                        </td>
                        <td className="py-1.5 px-3">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              isSubmitted
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {subLabel}
                          </span>
                        </td>
                        <td className="py-1.5 px-3">
                          <div className="inline-flex items-center gap-1">
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={entry.marksObtained ?? ''}
                              onChange={(e) => handleMarkChange(st.enrollment_id, e.target.value)}
                              placeholder="—"
                              className="w-14 px-1.5 py-0.5 rounded border border-slate-200 bg-white text-center text-[11px] font-bold text-slate-800 focus:outline-none focus:border-[#085447]"
                            />
                            <span className="text-slate-400 text-[11px] font-semibold">
                              / {maxMarks || '—'}
                            </span>
                          </div>
                        </td>
                        <td className="py-1.5 px-3.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setInternalModalStudent(st)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-[10.5px] font-bold text-[#085447] transition cursor-pointer"
                            >
                              <Eye className="w-3 h-3" />
                              <span>Internal</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setPreviewStudent({ student: st, entry })}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-[10.5px] font-semibold text-slate-700 transition cursor-pointer"
                            >
                              <Eye className="w-3 h-3 text-slate-500" />
                              <span>View</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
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
                  value={pageSize ?? 10}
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

      {/* Submission Details Modal */}
      {previewStudent && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {previewStudent.student.name}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Roll No: {previewStudent.student.roll_number || '—'} · {criteria}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewStudent(null)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs space-y-1.5">
              <p>
                <span className="font-semibold text-slate-500">Status:</span>{' '}
                <span className="font-bold text-slate-900">
                  {previewStudent.entry.submissionStatus || 'Pending'}
                </span>
              </p>
              <p>
                <span className="font-semibold text-slate-500">Marks:</span>{' '}
                <span className="font-bold text-slate-900">
                  {previewStudent.entry.marksObtained || '—'} / {maxMarks || '—'}
                </span>
              </p>
              <p>
                <span className="font-semibold text-slate-500">Remarks:</span>{' '}
                <span className="text-slate-700">{previewStudent.entry.remarks || '—'}</span>
              </p>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setPreviewStudent(null)}
                className="px-3.5 py-1.5 rounded-lg bg-[#085447] text-white text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      {internalModalStudent && (
        isMbaPg ? (
          <MbaSubjectResultModal
            assignmentId={selectedAssignmentId}
            activeSubject={activeSubject}
            initialStudentId={
              internalModalStudent.student_uuid ||
              internalModalStudent.student_id ||
              internalModalStudent.enrollment_id
            }
            onClose={() => setInternalModalStudent(null)}
          />
        ) : isMcaPg ? (
          <McaSubjectResultModal
            assignmentId={selectedAssignmentId}
            activeSubject={activeSubject}
            initialStudentId={
              internalModalStudent.student_uuid ||
              internalModalStudent.student_id ||
              internalModalStudent.enrollment_id
            }
            onClose={() => setInternalModalStudent(null)}
          />
        ) : (
          <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6">
            <div className="bg-slate-50 rounded-2xl border border-slate-200 shadow-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
              <div className="px-5 py-3.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    Internal Marks Details — {internalModalStudent.name}
                  </h3>
                  <p className="text-[11px] font-semibold text-slate-500">
                    Roll No: {internalModalStudent.roll_number || '—'} · Assignment + Model Exam
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setInternalModalStudent(null)}
                  className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer"
                  aria-label="Close internal details"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-4 overflow-y-auto">
                <InternalMarksDetailSheet
                  studentId={
                    internalModalStudent.student_uuid ||
                    internalModalStudent.student_id ||
                    internalModalStudent.enrollment_id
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
        )
      )}

      <ConfirmClearMarksModal
        isOpen={showClearConfirm}
        clearing={clearing}
        subtitle="This will clear all entered and saved assignment marks for the selected subject assignment."
        onCancel={() => setShowClearConfirm(false)}
        onConfirm={handleClearAllAssignments}
      />
    </div>
  );
}