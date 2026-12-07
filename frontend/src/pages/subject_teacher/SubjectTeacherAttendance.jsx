import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search,
  Check,
  X,
  RotateCcw,
  Plus,
  Printer,
  Lock,
  Unlock,
  ArrowLeft,
  Save,
  Loader2,
  AlertCircle,
  Calendar,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  UserCheck,
  FileText,
  Clock,
} from 'lucide-react';
import { subjectTeacherService } from '../../api/subjectTeacher';
import DepartmentFilterTabs, {
  extractRosterDepartments,
  filterAndSortRosterByDepartment,
  getStudentDepartmentInfo,
  StudentDepartmentBadge,
} from '../../components/subject_teacher/DepartmentFilterTabs';

const STATUS_OPTIONS = [
  { key: 'PRESENT', label: 'Present', badge: 'P', activeClass: 'bg-emerald-600 text-white border-emerald-600' },
  { key: 'ABSENT', label: 'Absent', badge: 'A', activeClass: 'bg-rose-600 text-white border-rose-600' },
  { key: 'LATE', label: 'Late', badge: 'L', activeClass: 'bg-amber-500 text-white border-amber-500' },
  { key: 'EXCUSED', label: 'Excused', badge: 'E', activeClass: 'bg-sky-600 text-white border-sky-600' },
];

const getCurrentBadgeStyle = (status) => {
  switch (status) {
    case 'PRESENT':
      return { text: 'P', cls: 'bg-emerald-100 text-emerald-700 border-emerald-200' };
    case 'ABSENT':
      return { text: 'A', cls: 'bg-rose-100 text-rose-700 border-rose-200' };
    case 'LATE':
      return { text: 'L', cls: 'bg-amber-100 text-amber-800 border-amber-200' };
    case 'EXCUSED':
      return { text: 'E', cls: 'bg-sky-100 text-sky-700 border-sky-200' };
    default:
      return { text: '—', cls: 'bg-slate-100 text-slate-500 border-slate-200' };
  }
};

function PaginationBar({ currentPage, totalItems, pageSize, onPageChange, onPageSizeChange, itemLabel = 'items' }) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIdx = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endIdx = Math.min(safePage * pageSize, totalItems);

  const visiblePages = useMemo(() => {
    if (totalPages <= 5) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    const pages = new Set([1, totalPages, safePage, safePage - 1, safePage + 1]);
    return Array.from(pages)
      .filter((p) => p >= 1 && p <= totalPages)
      .sort((a, b) => a - b);
  }, [totalPages, safePage]);

  if (totalItems === 0) return null;

  return (
    <div className="px-4 py-3 border-t border-slate-100 bg-slate-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
      <div className="flex flex-wrap items-center gap-2 text-slate-500">
        <span>
          Showing <span className="font-semibold text-slate-800">{startIdx}</span>–
          <span className="font-semibold text-slate-800">{endIdx}</span> of{' '}
          <span className="font-semibold text-slate-800">{totalItems}</span> {itemLabel}
        </span>
        {onPageSizeChange && (
          <select
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            aria-label="Rows per page"
            className="ml-1 px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 focus:outline-none focus:border-[#085447]"
          >
            {[10, 15, 25, 50].map((size) => (
              <option key={size} value={size}>
                {size} / page
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="flex items-center gap-1 self-end sm:self-auto">
        <button
          type="button"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span className="hidden xs:inline">Prev</span>
        </button>

        {visiblePages.map((pg, i) => {
          const prevPg = visiblePages[i - 1];
          const showEllipsis = prevPg && pg - prevPg > 1;
          return (
            <React.Fragment key={pg}>
              {showEllipsis && <span className="px-1.5 text-slate-400">…</span>}
              <button
                type="button"
                onClick={() => onPageChange(pg)}
                className={`min-w-[30px] h-7 px-2 rounded-lg font-semibold transition cursor-pointer ${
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
          onClick={() => onPageChange(safePage + 1)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
        >
          <span className="hidden xs:inline">Next</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

export default function SubjectTeacherAttendance() {
  const navigate = useNavigate();
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [optionsError, setOptionsError] = useState('');

  const [years, setYears] = useState([]);
  const [semesters, setSemesters] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [substitutions, setSubstitutions] = useState([]);
  const [activeLeaves, setActiveLeaves] = useState([]);

  const [selectedYear, setSelectedYear] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');
  const [selectedAssignmentId, setSelectedAssignmentId] = useState('');

  const [history, setHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState(10);

  const getLocalTodayISO = () => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };
  const todayISO = getLocalTodayISO();

  // 'HISTORY' | 'MARKING'
  const [viewMode, setViewMode] = useState('HISTORY');
  const [sessionDate, setSessionDate] = useState(() => getLocalTodayISO());
  const [periodNumber, setPeriodNumber] = useState(1);
  const [activeSessionId, setActiveSessionId] = useState(null);
  const [activeSubstitutionId, setActiveSubstitutionId] = useState(null);
  const [activeMarkingAssignmentId, setActiveMarkingAssignmentId] = useState(null);
  const [activeMarkingSubjectInfo, setActiveMarkingSubjectInfo] = useState(null);
  const [rosterMeta, setRosterMeta] = useState({
    isLocked: false,
    expired24h: false,
    canEdit: true,
    isAttendanceEnabled: true,
    blockedByLeave: false,
    blockedReason: '',
    isSubstitution: false,
    substituteTeacherName: null,
    absentTeacherName: null,
    periodTiming: '',
    logEntryId: null,
    autoDetectedPeriod: null,
    periodSource: null,
    autoDetectedReason: '',
    scheduledPeriods: [],
    configuredPeriods: [],
    recordedPeriodsOnDate: [],
  });
  const [roster, setRoster] = useState([]);
  const [loadingRoster, setLoadingRoster] = useState(false);
  const [selectedDepartment, setSelectedDepartment] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [rosterPage, setRosterPage] = useState(1);
  const [rosterPageSize, setRosterPageSize] = useState(15);

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [printData, setPrintData] = useState(null);

  const loadSubjectOptions = useCallback(async () => {
    try {
      setLoadingOptions(true);
      setOptionsError('');
      const data = await subjectTeacherService.getSubjectOptions();
      const yrs = Array.isArray(data?.years) ? data.years : [];
      const sems = Array.isArray(data?.semesters) ? data.semesters : [];
      const subs = Array.isArray(data?.subjects) ? data.subjects : [];
      const subDuties = Array.isArray(data?.substitutions) ? data.substitutions : [];
      const leavesNow = Array.isArray(data?.active_leaves) ? data.active_leaves : [];

      setYears(yrs);
      setSemesters(sems);
      setSubjects(subs);
      setSubstitutions(subDuties);
      setActiveLeaves(leavesNow);

      if (subs.length > 0 && !selectedAssignmentId) {
        const firstSub = subs[0];
        const yrVal = String(firstSub.year_number);
        const semVal = String(firstSub.semester_number);
        setSelectedYear(yrVal);
        setSelectedSemester(semVal);
        setSelectedAssignmentId(String(firstSub.assignment_id));
      }
    } catch (err) {
      console.error('Failed to load subject options:', err);
      setOptionsError(
        err?.response?.data?.detail || err?.message || 'Unable to load assigned subjects.'
      );
    } finally {
      setLoadingOptions(false);
    }
  }, [selectedAssignmentId]);

  useEffect(() => {
    loadSubjectOptions();
  }, [loadSubjectOptions]);

  const availableSemesters = useMemo(() => {
    if (!selectedYear) return [];
    return semesters.filter((s) => String(s.year_number) === String(selectedYear));
  }, [semesters, selectedYear]);

  const availableSubjects = useMemo(() => {
    if (!selectedYear || !selectedSemester) return [];
    return subjects.filter(
      (sub) =>
        String(sub.year_number) === String(selectedYear) &&
        String(sub.semester_number) === String(selectedSemester)
    );
  }, [subjects, selectedYear, selectedSemester]);

  const activeSubjectObj = useMemo(
    () => subjects.find((s) => String(s.assignment_id) === String(selectedAssignmentId)) || null,
    [subjects, selectedAssignmentId]
  );

  const handleYearChange = (yr) => {
    setSelectedYear(yr);
    setViewMode('HISTORY');
    setActiveSessionId(null);
    setHistoryPage(1);
    setFeedback(null);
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
    setViewMode('HISTORY');
    setActiveSessionId(null);
    setHistoryPage(1);
    setFeedback(null);
    const matchingSubs = subjects.filter(
      (sub) =>
        String(sub.year_number) === String(selectedYear) &&
        String(sub.semester_number) === String(sem)
    );
    setSelectedAssignmentId(matchingSubs[0] ? String(matchingSubs[0].assignment_id) : '');
  };

  const loadHistory = useCallback(async (assignmentId) => {
    if (!assignmentId) {
      setHistory([]);
      return;
    }
    try {
      setLoadingHistory(true);
      const rows = await subjectTeacherService.getAttendanceHistory({
        assignment_id: assignmentId,
      });
      setHistory(rows);
      setHistoryPage(1);
    } catch (err) {
      console.error('Failed to load attendance history:', err);
      setHistory([]);
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    if (selectedAssignmentId) {
      loadHistory(selectedAssignmentId);
    }
  }, [selectedAssignmentId, loadHistory]);

  const openAttendanceEditor = useCallback(
    async ({
      sessionId = null,
      targetDate = null,
      assignmentIdOverride = null,
      periodNumOverride = null,
      substitutionId = null,
    } = {}) => {
      const targetAssignmentId = assignmentIdOverride || selectedAssignmentId;
      if (!targetAssignmentId && !sessionId && !substitutionId) return;
      try {
        setLoadingRoster(true);
        setFeedback(null);
        const effDate = targetDate || getLocalTodayISO();
        if (effDate > getLocalTodayISO()) {
          setFeedback({
            type: 'error',
            message: 'Future dates cannot be selected for attendance.',
          });
          setLoadingRoster(false);
          return;
        }
        const data = await subjectTeacherService.getSubjectRoster({
          assignmentId: substitutionId || sessionId ? undefined : targetAssignmentId,
          date: substitutionId || sessionId ? undefined : effDate,
          sessionId,
          periodNumber: periodNumOverride || undefined,
          substitutionId,
        });

        setActiveSessionId(data?.session_id || null);
        setActiveSubstitutionId(data?.substitution_id || substitutionId || null);
        setActiveMarkingAssignmentId(data?.assignment?.id ? String(data.assignment.id) : targetAssignmentId);
        setActiveMarkingSubjectInfo(data?.assignment || null);
        setSessionDate(data?.session_date || effDate);
        setPeriodNumber(data?.period_number || periodNumOverride || 1);
        setRosterMeta({
          isLocked: Boolean(data?.is_locked),
          expired24h: Boolean(data?.expired_24h),
          canEdit: Boolean(data?.can_edit),
          isAttendanceEnabled: Boolean(data?.is_attendance_enabled ?? true),
          blockedByLeave: Boolean(data?.blocked_by_leave),
          blockedReason: data?.blocked_reason || '',
          isSubstitution: Boolean(data?.is_substitution),
          substituteTeacherName: data?.substitute_teacher_name || null,
          absentTeacherName: data?.absent_teacher_name || null,
          periodTiming: data?.period_timing || '',
          logEntryId: data?.log_entry_id || null,
          autoDetectedPeriod: data?.auto_detected_period ?? null,
          periodSource: data?.period_source ?? null,
          autoDetectedReason: data?.auto_detected_reason || '',
          scheduledPeriods: Array.isArray(data?.scheduled_periods) ? data.scheduled_periods : [],
          configuredPeriods: Array.isArray(data?.configured_periods) ? data.configured_periods : [],
          recordedPeriodsOnDate: Array.isArray(data?.recorded_periods_on_date) ? data.recorded_periods_on_date : [],
        });
        setRoster(Array.isArray(data?.roster) ? data.roster : []);
        setSelectedDepartment('ALL');
        setSearchQuery('');
        setRosterPage(1);
        setViewMode('MARKING');
      } catch (err) {
        console.error('Failed to load subject roster:', err);
        setFeedback({
          type: 'error',
          message:
            err?.response?.data?.detail ||
            err?.message ||
            'Unable to open attendance sheet.',
        });
      } finally {
        setLoadingRoster(false);
      }
    },
    [selectedAssignmentId]
  );

  const handleStatusChange = (enrollmentId, nextStatus) => {
    if (!rosterMeta.canEdit) return;
    setRoster((prev) =>
      prev.map((st) =>
        st.enrollment_id === enrollmentId ? { ...st, status: nextStatus } : st
      )
    );
  };

  const handleRemarksChange = (enrollmentId, remarks) => {
    if (!rosterMeta.canEdit) return;
    setRoster((prev) =>
      prev.map((st) =>
        st.enrollment_id === enrollmentId ? { ...st, remarks } : st
      )
    );
  };

  const handleQuickMark = (bulkStatus) => {
    if (!rosterMeta.canEdit) return;
    const visibleIds = new Set(filteredRoster.map((st) => st.enrollment_id));
    setRoster((prev) =>
      prev.map((st) =>
        visibleIds.has(st.enrollment_id)
          ? {
              ...st,
              status: bulkStatus === 'RESET' ? 'PRESENT' : bulkStatus,
              remarks: bulkStatus === 'RESET' ? '' : st.remarks,
            }
          : st
      )
    );
  };

  const handleSaveAttendance = async () => {
    const saveAssignmentId = activeMarkingAssignmentId || selectedAssignmentId;
    if (!saveAssignmentId || !rosterMeta.canEdit || rosterMeta.blockedByLeave) return;
    try {
      setSaving(true);
      setFeedback(null);

      const recordsPayload = roster.map((st) => ({
        enrollment: st.enrollment_id,
        status: st.status || 'PRESENT',
        late_time: st.status === 'LATE' ? (st.late_time || null) : null,
        remarks: st.remarks || '',
      }));

      let savedResp = null;
      if (activeSessionId) {
        savedResp = await subjectTeacherService.updateAttendanceSession(activeSessionId, {
          session_date: sessionDate,
          period_number: Number(periodNumber) || 1,
          substitution_id: activeSubstitutionId || undefined,
          records: recordsPayload,
        });
      } else {
        savedResp = await subjectTeacherService.createAttendanceSession({
          assignment: Number(saveAssignmentId),
          session_date: sessionDate,
          period_number: Number(periodNumber) || 1,
          substitution_id: activeSubstitutionId || undefined,
          session_type: 'SUBJECT_LECTURE',
          records: recordsPayload,
        });
        if (savedResp?.id) {
          setActiveSessionId(savedResp.id);
        }
      }

      setFeedback({
        type: 'success',
        message: 'Attendance saved and Digital Log Book entry prepared.',
        goToLogBook: true,
        logEntryId: savedResp?.log_entry_id || null,
      });
      await Promise.all([
        selectedAssignmentId ? loadHistory(selectedAssignmentId) : Promise.resolve(),
        loadSubjectOptions(),
      ]);
      setActiveSubstitutionId(null);
      setViewMode('HISTORY');
    } catch (err) {
      console.error('Failed to save attendance:', err);
      setFeedback({
        type: 'error',
        message:
          err?.response?.data?.detail ||
          err?.response?.data?.non_field_errors?.[0] ||
          err?.message ||
          'Failed to save attendance.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handlePrintSession = async (sessionId) => {
    try {
      setFeedback(null);
      const sheet = await subjectTeacherService.getPrintSheet(sessionId);
      setPrintData(sheet);
      setTimeout(() => {
        window.print();
      }, 150);
    } catch (err) {
      console.error('Failed to load print sheet:', err);
      setFeedback({
        type: 'error',
        message:
          err?.response?.data?.detail ||
          err?.message ||
          'Unable to generate print view.',
      });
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

  // Reset roster pagination on filter or search change
  useEffect(() => {
    setRosterPage(1);
  }, [searchQuery, selectedDepartment]);

  const paginatedRoster = useMemo(() => {
    const start = (rosterPage - 1) * rosterPageSize;
    return filteredRoster.slice(start, start + rosterPageSize);
  }, [filteredRoster, rosterPage, rosterPageSize]);

  const paginatedHistory = useMemo(() => {
    const start = (historyPage - 1) * historyPageSize;
    return history.slice(start, start + historyPageSize);
  }, [history, historyPage, historyPageSize]);

  if (loadingOptions) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
        <span className="text-xs font-semibold">Loading assigned subjects...</span>
      </div>
    );
  }

  if (optionsError) {
    return (
      <div className="bg-white rounded-2xl border border-rose-200 p-6 text-center space-y-3 max-w-md mx-auto my-8">
        <p className="text-xs font-bold text-rose-700">{optionsError}</p>
        <button
          type="button"
          onClick={loadSubjectOptions}
          className="px-4 py-2 rounded-xl bg-[#085447] text-white text-xs font-semibold cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const attendanceDisabledByAdmin =
    activeSubjectObj && activeSubjectObj.is_attendance_enabled === false;
  const onLeaveToday = activeLeaves.length > 0;

  return (
    <div className="space-y-4 text-slate-800">
      {/* Top Header & Cascading Year -> Semester -> Subject Selector */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900">Subject Attendance</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Select Year, Semester, and Subject allocated to you by HOD
            </p>
          </div>

          {viewMode === 'HISTORY' && selectedAssignmentId && (
            <button
              type="button"
              disabled={attendanceDisabledByAdmin || onLeaveToday}
              onClick={() => openAttendanceEditor({ sessionId: null })}
              className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold transition w-full sm:w-auto ${
                attendanceDisabledByAdmin || onLeaveToday
                  ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                  : 'bg-[#085447] hover:bg-[#064238] text-white cursor-pointer'
              }`}
            >
              <Plus className="w-4 h-4" />
              <span>{onLeaveToday ? 'On Leave Today (Locked)' : 'Take Your Attendance'}</span>
            </button>
          )}
        </div>

        {/* Cascading Filters: Year -> Semester -> Subject */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              1. Year
            </label>
            <select
              value={selectedYear}
              onChange={(e) => handleYearChange(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
            >
              <option value="">Select Year</option>
              {years.map((y) => (
                <option key={y.year_number} value={String(y.year_number)}>
                  {y.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              2. Semester
            </label>
            <select
              value={selectedSemester}
              disabled={!selectedYear}
              onChange={(e) => handleSemesterChange(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 disabled:bg-slate-50 disabled:text-slate-400 focus:outline-none focus:border-[#085447]"
            >
              <option value="">Select Semester</option>
              {availableSemesters.map((s) => (
                <option key={s.semester_number} value={String(s.semester_number)}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              3. Assigned Subject
            </label>
            <select
              value={selectedAssignmentId}
              disabled={!selectedSemester}
              onChange={(e) => {
                setSelectedAssignmentId(e.target.value);
                setViewMode('HISTORY');
                setActiveSessionId(null);
                setHistoryPage(1);
                setFeedback(null);
              }}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 disabled:bg-slate-50 disabled:text-slate-400 focus:outline-none focus:border-[#085447]"
            >
              <option value="">Select Subject</option>
              {availableSubjects.map((sub) => (
                <option key={sub.assignment_id} value={String(sub.assignment_id)}>
                  {sub.subject_name} ({sub.class_name})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Active Approved Leave Lock Banner (auto-clears after leave end date) */}
        {onLeaveToday && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              You are on HOD-approved leave today ({activeLeaves[0].leave_type_label}:{' '}
              {activeLeaves[0].from_date} to {activeLeaves[0].to_date}). Attendance marking is locked for your regular periods while your assigned substitute covers them.
            </span>
          </div>
        )}

        {/* Admin / Semester Closed Banner */}
        {attendanceDisabledByAdmin && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              Attendance marking is currently disabled by administration for this subject/semester. View-only access is enabled.
            </span>
          </div>
        )}
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-semibold flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
            feedback.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <span>{feedback.message}</span>
          <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
            {feedback.goToLogBook && (
              <button
                type="button"
                onClick={() => navigate('/subject-teacher/log-book')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#085447] hover:bg-[#064238] text-white text-[11px] font-bold transition cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Go to Log Book</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-current opacity-70 hover:opacity-100 cursor-pointer p-1"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Substituted Periods Assigned to You */}
      {viewMode === 'HISTORY' && substitutions.length > 0 && (
        <div className="bg-white rounded-2xl border border-teal-200/80 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-[#085447]" />
              <h2 className="text-sm font-bold text-slate-900">
                Substituted Periods Assigned to You
              </h2>
            </div>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-teal-50 text-teal-800 border border-teal-200">
              {substitutions.length} {substitutions.length === 1 ? 'period' : 'periods'}
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {substitutions.map((sub) => (
              <div
                key={sub.substitution_id}
                className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 flex flex-col justify-between gap-2.5"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-slate-900 truncate">
                      {sub.subject_code ? `${sub.subject_code} · ` : ''}
                      {sub.subject_name}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-100 text-teal-800 shrink-0">
                      P{sub.period_number}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 font-medium">
                    {sub.class_name} · {sub.year_label} {sub.semester_label}
                  </p>
                  <p className="text-[11px] text-slate-500 flex items-center gap-1">
                    <Calendar className="w-3 h-3 shrink-0" />
                    <span>{sub.date}</span>
                    {sub.period_timing && <span>· {sub.period_timing}</span>}
                  </p>
                  <p className="text-[11px] text-amber-800 font-semibold">
                    Covering for {sub.absent_teacher_name} (Leave)
                  </p>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/60">
                  {sub.is_recorded ? (
                    <span className="text-[10px] font-bold text-emerald-700">
                      {sub.is_locked ? 'Recorded (Locked)' : 'Recorded (Editable 24h)'}
                    </span>
                  ) : (
                    <span className="text-[10px] font-bold text-slate-500">Attendance Pending</span>
                  )}
                  <button
                    type="button"
                    disabled={!sub.is_attendance_enabled}
                    onClick={() => openAttendanceEditor({ substitutionId: sub.substitution_id })}
                    className="px-3 py-1.5 rounded-lg bg-[#085447] hover:bg-[#064238] text-white text-[11px] font-bold transition disabled:opacity-50 cursor-pointer"
                  >
                    {sub.is_recorded ? (sub.can_edit ? 'Edit Attendance' : 'View Sheet') : 'Mark Attendance'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* VIEW MODE 1: PREVIOUSLY RECORDED ATTENDANCE SESSIONS HISTORY */}
      {viewMode === 'HISTORY' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
          <div className="p-4 sm:px-5 sm:pt-5 sm:pb-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[#085447]" />
              <h2 className="text-sm font-bold text-slate-900">
                Recorded Attendance Sessions
              </h2>
            </div>
            {activeSubjectObj && (
              <span className="text-xs font-semibold text-slate-500">
                {activeSubjectObj.subject_name} · {activeSubjectObj.class_name}
              </span>
            )}
          </div>

          {!selectedAssignmentId ? (
            <p className="text-xs text-slate-400 py-8 px-4 text-center">
              Select Year, Semester, and Subject to view recorded attendance sessions.
            </p>
          ) : loadingHistory ? (
            <div className="py-10 flex items-center justify-center gap-2 text-slate-500 text-xs">
              <Loader2 className="w-4 h-4 animate-spin text-[#085447]" />
              <span>Loading session history...</span>
            </div>
          ) : history.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-2">
              <p className="text-xs font-medium text-slate-500">
                No attendance sessions recorded yet for this subject.
              </p>
              {!attendanceDisabledByAdmin && (
                <button
                  type="button"
                  onClick={() => openAttendanceEditor({ sessionId: null })}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#085447] text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Take Your Attendance</span>
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs min-w-[680px]">
                  <thead>
                    <tr className="border-y border-slate-100 text-[10px] font-bold uppercase text-slate-400 bg-slate-50/40">
                      <th className="py-2.5 pl-4 sm:pl-5 pr-3">DATE</th>
                      <th className="py-2.5 px-3">PERIOD</th>
                      <th className="py-2.5 px-3">PRESENT</th>
                      <th className="py-2.5 px-3">ABSENT</th>
                      <th className="py-2.5 px-3">LATE</th>
                      <th className="py-2.5 px-3">ATTENDANCE %</th>
                      <th className="py-2.5 px-3">STATUS</th>
                      <th className="py-2.5 pl-3 pr-4 sm:pr-5 text-right">ACTIONS</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {paginatedHistory.map((sess) => {
                      const sessionEditable =
                        Boolean(sess.can_edit) && !attendanceDisabledByAdmin;
                      return (
                        <tr key={sess.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 pl-4 sm:pl-5 pr-3 font-bold text-slate-900">
                            {sess.session_date}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-slate-700">
                            <div>P{sess.period_number || '—'}</div>
                            {sess.is_substitution && (
                              <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[9px] font-bold">
                                {sess.leave_status === 'Leave'
                                  ? `Leave · Sub: ${sess.substitute_teacher_name || 'Faculty'}`
                                  : `Sub · ${sess.absent_teacher_name || 'Faculty'}`}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-emerald-700">
                            {sess.present_count ?? 0}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-rose-600">
                            {sess.absent_count ?? 0}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-amber-700">
                            {sess.late_count ?? 0}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-slate-900">
                            {sess.attendance_percentage ?? 0}%
                          </td>
                          <td className="py-2.5 px-3">
                            {sess.blocked_by_leave ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                                <span>Leave (Read-only)</span>
                              </span>
                            ) : sess.is_locked ? (
                              <span
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200"
                                title="Locked after 24 hours. Contact HOD to unlock."
                              >
                                <Lock className="w-3 h-3" />
                                <span>{sess.expired_24h ? '24h Locked' : 'Locked'}</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                <Unlock className="w-3 h-3" />
                                <span>Editable</span>
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 pl-3 pr-4 sm:pr-5 text-right space-x-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openAttendanceEditor({ sessionId: sess.id })}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 cursor-pointer"
                            >
                              {sessionEditable && !sess.blocked_by_leave ? 'Edit' : 'View'}
                            </button>

                            {sess.log_entry_id && (
                              <button
                                type="button"
                                onClick={() => navigate('/subject-teacher/log-book')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 border border-teal-200 text-[11px] font-semibold text-teal-800 cursor-pointer"
                                title="Open Digital Log Book"
                              >
                                <FileText className="w-3 h-3" />
                                <span>Log Book</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => handlePrintSession(sess.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-700 cursor-pointer"
                              title="Print Attendance Sheet"
                            >
                              <Printer className="w-3 h-3" />
                              <span>Print</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <PaginationBar
                currentPage={historyPage}
                totalItems={history.length}
                pageSize={historyPageSize}
                onPageChange={setHistoryPage}
                onPageSizeChange={(newSize) => {
                  setHistoryPageSize(newSize);
                  setHistoryPage(1);
                }}
                itemLabel="sessions"
              />
            </>
          )}
        </div>
      )}

      {/* VIEW MODE 2: "TAKE YOUR ATTENDANCE" SHEET */}
      {viewMode === 'MARKING' && (
        <div className="space-y-3.5">
          {/* Session Meta Bar */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setViewMode('HISTORY');
                  setFeedback(null);
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to History</span>
              </button>
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-slate-900 truncate">
                  {activeMarkingSubjectInfo?.subject_name || activeSubjectObj?.subject_name || 'Subject Attendance'}
                </h2>
                <p className="text-[11px] text-slate-500 truncate">
                  {activeMarkingSubjectInfo?.class_name || activeSubjectObj?.class_name} ·{' '}
                  {activeMarkingSubjectInfo?.semester_number
                    ? `Semester ${activeMarkingSubjectInfo.semester_number}`
                    : activeSubjectObj?.semester_label}
                  {rosterMeta.periodTiming ? ` · ${rosterMeta.periodTiming}` : ''}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                <input
                  type="date"
                  max={todayISO}
                  value={sessionDate}
                  disabled={Boolean(activeSessionId) || Boolean(activeSubstitutionId) || !rosterMeta.canEdit}
                  onChange={(e) => {
                    const nextDate = e.target.value;
                    if (!nextDate) return;
                    if (nextDate > todayISO) {
                      setFeedback({
                        type: 'error',
                        message: 'Future dates cannot be selected for attendance.',
                      });
                      setSessionDate(todayISO);
                      return;
                    }
                    setSessionDate(nextDate);
                    if (!activeSessionId && !activeSubstitutionId) {
                      openAttendanceEditor({
                        sessionId: null,
                        targetDate: nextDate,
                        periodNumOverride: null,
                      });
                    }
                  }}
                  className="px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 disabled:bg-slate-50"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold text-slate-500">Period:</span>
                <select
                  value={periodNumber}
                  disabled={Boolean(activeSessionId) || Boolean(activeSubstitutionId)}
                  onChange={(e) => {
                    const nextPeriod = Number(e.target.value);
                    setPeriodNumber(nextPeriod);
                    if (!activeSessionId && !activeSubstitutionId && nextPeriod) {
                      openAttendanceEditor({
                        sessionId: null,
                        targetDate: sessionDate,
                        periodNumOverride: nextPeriod,
                      });
                    }
                  }}
                  aria-label="Subject Period"
                  className="px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-800 bg-white disabled:bg-slate-50 cursor-pointer"
                >
                  {(rosterMeta.configuredPeriods?.length > 0
                    ? rosterMeta.configuredPeriods
                    : [1, 2, 3, 4, 5, 6, 7, 8].map((p) => ({ period_number: p, name: `Period ${p}`, timing: '' }))
                  ).map((pObj) => {
                    const pNum = pObj.period_number;
                    const isSched = pObj.is_scheduled || rosterMeta.scheduledPeriods?.some((sp) => Number(sp.period_number) === Number(pNum));
                    const isRecOnDate = rosterMeta.recordedPeriodsOnDate?.some((rp) => Number(rp.period_number) === Number(pNum));
                    const tags = [];
                    if (isSched) tags.push(pObj.is_substitution ? 'Substitution' : 'Timetable');
                    if (isRecOnDate) tags.push('Recorded');
                    const timingStr = pObj.timing ? ` · ${pObj.timing}` : '';
                    const tagStr = tags.length > 0 ? ` [${tags.join(' / ')}]` : '';
                    return (
                      <option key={pNum} value={pNum}>
                        {pObj.name || `Period ${pNum}`}{timingStr}{tagStr}
                      </option>
                    );
                  })}
                </select>
                {(rosterMeta.periodSource === 'timetable' || rosterMeta.periodSource === 'substitution') && (
                  <span
                    className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200 whitespace-nowrap"
                    title={rosterMeta.autoDetectedReason || 'Matched from timetable'}
                  >
                    {rosterMeta.periodSource === 'substitution' ? 'Sub · Timetable' : 'Auto · Timetable'}
                  </span>
                )}
                {rosterMeta.periodSource === 'manual' &&
                  rosterMeta.autoDetectedPeriod &&
                  Number(periodNumber) !== Number(rosterMeta.autoDetectedPeriod) && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">
                      Override (Scheduled: P{rosterMeta.autoDetectedPeriod})
                    </span>
                  )}
              </div>

              {rosterMeta.isLocked && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                  <Lock className="w-3 h-3" />
                  <span>{rosterMeta.expired24h ? 'Locked (24h Expired · HOD Unlock Required)' : 'Locked by HOD'}</span>
                </span>
              )}

              {rosterMeta.canEdit && !rosterMeta.blockedByLeave && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveAttendance}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-semibold transition cursor-pointer"
                >
                  {saving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>{saving ? 'Saving...' : 'Save Attendance'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Substitution or Leave Block Banners */}
          {rosterMeta.blockedByLeave && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>{rosterMeta.blockedReason || 'You are on approved leave for this period. Attendance marking is disabled.'}</span>
            </div>
          )}

          {!rosterMeta.blockedByLeave && rosterMeta.isSubstitution && (
            <div className="p-3 rounded-xl bg-teal-50 border border-teal-200 text-teal-900 text-xs font-semibold flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-[#085447] shrink-0" />
                <span>
                  Substitution Duty: Covering for{' '}
                  <strong>{rosterMeta.absentTeacherName || 'Faculty'}</strong> (On Leave).
                  Recording attendance logs this class in your workload & Digital Log Book.
                </span>
              </div>
              {rosterMeta.periodTiming && (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-800">
                  <Clock className="w-3.5 h-3.5" />
                  {rosterMeta.periodTiming}
                </span>
              )}
            </div>
          )}

          {/* Multi-Department Filter Tabs (auto-shown when students come from multiple departments) */}
          <DepartmentFilterTabs
            roster={roster}
            selectedDepartment={selectedDepartment}
            onSelectDepartment={setSelectedDepartment}
          />

          {/* Search & Quick Mark Toolbar */}
          <div className="bg-white rounded-2xl border border-slate-200/80 px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by student name, roll number..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-800 focus:outline-none focus:border-[#085447]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-500 mr-1">Quick Mark:</span>
              <button
                type="button"
                disabled={!rosterMeta.canEdit}
                onClick={() => handleQuickMark('PRESENT')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>All Present</span>
              </button>
              <button
                type="button"
                disabled={!rosterMeta.canEdit}
                onClick={() => handleQuickMark('ABSENT')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>All Absent</span>
              </button>
              <button
                type="button"
                disabled={!rosterMeta.canEdit}
                onClick={() => handleQuickMark('RESET')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            </div>
          </div>

          {/* Student Attendance Marking Table with Pagination */}
          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
            {loadingRoster ? (
              <div className="py-14 flex items-center justify-center gap-2 text-slate-500 text-xs">
                <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
                <span>Loading student roster...</span>
              </div>
            ) : filteredRoster.length === 0 ? (
              <p className="py-10 text-center text-xs font-medium text-slate-400">
                No students found for this selection.
              </p>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs min-w-[760px]">
                    <thead>
                      <tr className="border-b border-slate-100 text-[11px] font-semibold text-slate-500 bg-slate-50/40">
                        <th className="py-3 px-4 w-12">#</th>
                        <th className="py-3 px-3 w-20">Roll No</th>
                        <th className="py-3 px-3">Student Name</th>
                        <th className="py-3 px-3">Mark Status</th>
                        <th className="py-3 px-3 w-56">Remarks (Optional)</th>
                        <th className="py-3 px-4 w-20 text-right">Current</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {paginatedRoster.map((st, idx) => {
                        const globalIndex = (rosterPage - 1) * rosterPageSize + idx + 1;
                        const initials =
                          (st.name || 'ST')
                            .split(' ')
                            .filter(Boolean)
                            .slice(0, 2)
                            .map((w) => w[0].toUpperCase())
                            .join('') || 'ST';
                        const badge = getCurrentBadgeStyle(st.status);

                        return (
                          <tr key={st.enrollment_id} className="hover:bg-slate-50/60">
                            <td className="py-3 px-4 text-slate-400 font-medium">{globalIndex}</td>
                            <td className="py-3 px-3 font-bold text-slate-800">
                              {String(st.roll_number || '').padStart(2, '0')}
                            </td>
                            <td className="py-3 px-3">
                              <div className="flex items-center gap-2.5">
                                <div className="w-8 h-8 rounded-full bg-slate-100 text-slate-700 font-bold text-[11px] flex items-center justify-center shrink-0">
                                  {initials}
                                </div>
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <p className="font-bold text-slate-900 truncate">{st.name}</p>
                                    <StudentDepartmentBadge student={st} visible={hasMultipleDepartments} />
                                  </div>
                                  {st.student_id && (
                                    <p className="text-[10px] text-slate-400">ID: {st.student_id}</p>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="py-3 px-3">
                              <div className="inline-flex items-center gap-1.5">
                                {STATUS_OPTIONS.map((opt) => {
                                  const isSelected = st.status === opt.key;
                                  return (
                                    <button
                                      key={opt.key}
                                      type="button"
                                      disabled={!rosterMeta.canEdit}
                                      onClick={() => handleStatusChange(st.enrollment_id, opt.key)}
                                      className={`px-3 py-1 rounded-lg border text-xs font-semibold transition ${
                                        isSelected
                                          ? opt.activeClass
                                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                      } ${!rosterMeta.canEdit ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                                    >
                                      {opt.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </td>
                            <td className="py-3 px-3">
                              <input
                                type="text"
                                value={st.remarks || ''}
                                disabled={!rosterMeta.canEdit}
                                onChange={(e) => handleRemarksChange(st.enrollment_id, e.target.value)}
                                placeholder="Note (e.g. sick, permission)..."
                                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-700 placeholder:text-slate-400 disabled:bg-slate-50 focus:outline-none focus:border-[#085447]"
                              />
                            </td>
                            <td className="py-3 px-4 text-right">
                              <span
                                className={`inline-flex items-center justify-center w-6 h-6 rounded-full border text-[11px] font-bold ${badge.cls}`}
                              >
                                {badge.text}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <PaginationBar
                  currentPage={rosterPage}
                  totalItems={filteredRoster.length}
                  pageSize={rosterPageSize}
                  onPageChange={setRosterPage}
                  onPageSizeChange={(newSize) => {
                    setRosterPageSize(newSize);
                    setRosterPage(1);
                  }}
                  itemLabel="students"
                />
              </>
            )}
          </div>
        </div>
      )}

      {/* PRINTABLE ATTENDANCE REGISTER VIEW (Shown during window.print()) */}
      {printData && (
        <div className="hidden print:block bg-white p-6 text-slate-900 space-y-4">
          <div className="border-b pb-3 flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold">
                {printData.subject_name} ({printData.subject_code})
              </h2>
              <p className="text-xs text-slate-600">
                Class: {printData.class_name} · Date: {printData.session_date} · Period:{' '}
                {printData.period_number || '—'}
              </p>
            </div>
            <div className="text-right text-xs">
              <p className="font-semibold">
                Present: {printData.summary?.present ?? 0} | Absent:{' '}
                {printData.summary?.absent ?? 0} | Late: {printData.summary?.late ?? 0}
              </p>
              <p className="text-slate-600">
                Attendance: {printData.summary?.attendance_percentage ?? 0}%
              </p>
            </div>
          </div>

          <table className="w-full text-left text-xs border-collapse border border-slate-300">
            <thead>
              <tr className="bg-slate-100">
                <th className="border border-slate-300 p-2">#</th>
                <th className="border border-slate-300 p-2">Roll No</th>
                <th className="border border-slate-300 p-2">Student Name</th>
                <th className="border border-slate-300 p-2">Status</th>
                <th className="border border-slate-300 p-2">Remarks</th>
              </tr>
            </thead>
            <tbody>
              {(printData.rows || []).map((r) => (
                <tr key={`${r.index}-${r.roll_number}`}>
                  <td className="border border-slate-300 p-2">{r.index}</td>
                  <td className="border border-slate-300 p-2">{r.roll_number}</td>
                  <td className="border border-slate-300 p-2">{r.student_name}</td>
                  <td className="border border-slate-300 p-2">{r.status}</td>
                  <td className="border border-slate-300 p-2">{r.remarks || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}