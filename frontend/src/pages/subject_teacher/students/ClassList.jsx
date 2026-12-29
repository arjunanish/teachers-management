import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  ArrowLeft,
  Search,
  Eye,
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
  X,
} from 'lucide-react';
import { subjectTeacherService } from '../../../api/subjectTeacher';
import DepartmentFilterTabs, {
  extractRosterDepartments,
  filterAndSortRosterByDepartment,
  getStudentDepartmentInfo,
  StudentDepartmentBadge,
} from '../../../components/subject_teacher/DepartmentFilterTabs';
import { isMbaPgContext } from '../../pg/shared/isMbaPgScope';
import MbaProgressReport from '../../pg/mba/student/MbaProgressReport';
import MbaProgressReportExplorer from '../../pg/mba/principal/MbaProgressReportExplorer';
import { isMcaPgContext } from '../../pg/shared/isMcaPgScope';
import McaSemesterMemorandum from '../../pg/mca/student/McaSemesterMemorandum';
import McaProgressReportExplorer from '../../pg/mca/principal/McaProgressReportExplorer';
import mcaBasketService from '../../../api/pg/mcaBasketService';

const SUB_NAV_TABS = [
  { key: 'STUDENTS', label: 'Students', icon: Users, route: '/subject-teacher/students/class-list' },
  { key: 'INTERNAL_MARKS', label: 'CCA MARKS', icon: FileSpreadsheet, route: '/subject-teacher/students/internal-marks' },
  { key: 'UNIVERSITY_PRACTICAL', label: 'ESE Marks', icon: Award, route: '/subject-teacher/students/university-practical' },
  { key: 'ASSIGNMENTS', label: 'Assignments', icon: ClipboardList, route: '/subject-teacher/students/assignments' },
  { key: 'MODEL_EXAM', label: 'Model Exam', icon: Award, route: '/subject-teacher/students/term-results' },
  { key: 'NOTES', label: 'Notes', icon: FileText, route: '/subject-teacher/students/course-notes' },
];

export default function ClassList() {
  const navigate = useNavigate();
  const location = useLocation();
  const navState = location.state || {};

  const [loadingOptions, setLoadingOptions] = useState(true);
  const [optionsError, setOptionsError] = useState('');

  const [years, setYears] = useState([]);
  const [semesters, setSemesters] = useState([]);
  const [subjects, setSubjects] = useState([]);

  const [selectedYear, setSelectedYear] = useState(navState.yearNumber ? String(navState.yearNumber) : '');
  const [selectedSemester, setSelectedSemester] = useState(
    navState.semesterNumber ? String(navState.semesterNumber) : ''
  );
  const [selectedAssignmentId, setSelectedAssignmentId] = useState(
    navState.assignmentId ? String(navState.assignmentId) : ''
  );

  const [roster, setRoster] = useState([]);
  const [workspaceData, setWorkspaceData] = useState(null);
  const [loadingRoster, setLoadingRoster] = useState(false);

  const [selectedDepartment, setSelectedDepartment] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [mbaReportStudentId, setMbaReportStudentId] = useState(null);
  const [mcaReportStudentId, setMcaReportStudentId] = useState(null);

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

  const handleYearChange = (yr) => {
    setSelectedYear(yr);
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
    setCurrentPage(1);
    const matchingSubs = subjects.filter((sub) => {
      const yrOk = !selectedYear || String(sub.year_number) === String(selectedYear);
      const semOk = !sem || String(sub.semester_number) === String(sem);
      return yrOk && semOk;
    });
    setSelectedAssignmentId(matchingSubs[0] ? String(matchingSubs[0].assignment_id) : '');
  };

  const loadClassOverviewData = useCallback(async (assignmentId, useMca = false) => {
    if (!assignmentId) {
      setRoster([]);
      setWorkspaceData(null);
      return;
    }
    try {
      setLoadingRoster(true);
      let rosterRes = null;
      let wsRes = null;

      if (useMca) {
        // Isolated PG MCA roster endpoint supporting full cohort & Mix co-teachers
        rosterRes = await mcaBasketService.getSubjectRoster({ assignment_id: assignmentId });
        wsRes = {
          average_attendance: rosterRes?.average_attendance ?? null,
          can_edit_marks: rosterRes?.can_edit_marks,
          is_primary: rosterRes?.is_primary,
          is_shared_subject: rosterRes?.is_shared_subject,
        };
      } else {
        const [legacyRosterRes, legacyWsRes] = await Promise.all([
          subjectTeacherService.getSubjectRoster({ assignmentId }),
          subjectTeacherService.getSubjectWorkspace(assignmentId).catch(() => null),
        ]);
        rosterRes = legacyRosterRes;
        wsRes = legacyWsRes;
      }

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
    } catch (err) {
      console.error('Failed to load class list:', err);
      setRoster([]);
      setWorkspaceData(null);
    } finally {
      setLoadingRoster(false);
    }
  }, []);

  useEffect(() => {
    if (selectedAssignmentId) {
      loadClassOverviewData(selectedAssignmentId, isMcaPg);
    }
  }, [selectedAssignmentId, isMcaPg, loadClassOverviewData]);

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
    if (tab.key === 'STUDENTS') return;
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
        <span>Loading class overview...</span>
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

  if (isMbaPg && navState.mbaProgressReport) {
    return (
      <MbaProgressReportExplorer
        role="SUBJECT_TEACHER"
        onBack={() => navigate('/subject-teacher/classes')}
        backLabel="Back to My Classes"
      />
    );
  }

  if (isMbaPg && mbaReportStudentId) {
    return (
      <MbaProgressReport
        studentId={mbaReportStudentId}
        scope="subject_teacher"
        onBack={() => setMbaReportStudentId(null)}
        backLabel="Back to Students"
      />
    );
  }

  if (isMcaPg && navState.mcaProgressReport) {
    return (
      <McaProgressReportExplorer
        role="SUBJECT_TEACHER"
        onBack={() => navigate('/subject-teacher/classes')}
        backLabel="Back to My Classes"
      />
    );
  }

  if (isMcaPg && mcaReportStudentId) {
    return (
      <McaSemesterMemorandum
        studentId={mcaReportStudentId}
        initialSemester={activeSubject?.semester_number || selectedSemester || 1}
        scope="subject_teacher"
        onBack={() => setMcaReportStudentId(null)}
        backLabel="Back to Students"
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
              <div className="flex items-center gap-2 truncate">
                <span className="text-base sm:text-lg font-extrabold text-slate-900 truncate">
                  {activeSubject?.subject_name || 'Select Subject'}
                </span>
                {activeSubject?.subject_code && (
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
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

      {/* Slim Sub-Navigation + Inline Stats + Search */}
      <div className="bg-white rounded-xl border border-slate-200/85 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 overflow-x-auto">
          {SUB_NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = tab.key === 'STUDENTS';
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

          <div className="relative w-44 sm:w-56">
            <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search students..."
              className="w-full pl-7 pr-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50/70 focus:bg-white text-[11px] font-medium text-slate-800 focus:outline-none focus:border-[#085447]"
            />
          </div>
        </div>
      </div>

      {/* Multi-Department Filter Tabs */}
      <DepartmentFilterTabs
        roster={roster}
        selectedDepartment={selectedDepartment}
        onSelectDepartment={setSelectedDepartment}
      />

      {/* Compact Student List Table + Pagination */}
      <div className="bg-white rounded-xl border border-slate-200/85 overflow-hidden">
        <div className="px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#085447]" />
            <h2 className="text-sm sm:text-base font-extrabold text-slate-900">
              Student List ({filteredRoster.length}{' '}
              {filteredRoster.length === 1 ? 'Student' : 'Students'})
            </h2>
          </div>
          <span className="text-[10px] font-semibold text-slate-500 sm:hidden">
            {weeklyHoursText} · Att: {overallAttendanceText}
          </span>
        </div>

        {loadingRoster ? (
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
              <table className="w-full text-left text-xs min-w-[620px]">
                <thead>
                  <tr className="border-b border-slate-200 text-[10.5px] font-bold text-slate-600 bg-slate-50">
                    <th className="py-2 px-3.5 w-14">S.No.</th>
                    <th className="py-2 px-3 w-28">Roll No</th>
                    <th className="py-2 px-3">Name</th>
                    <th className="py-2 px-3 w-32">Attendance</th>
                    <th className="py-2 px-3.5 w-24 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedRoster.map((st, idx) => {
                    const sNo = startIdx + idx + 1;
                    const rawPct = st.attendance_percentage ?? st.attendance_pct;
                    const hasPct = typeof rawPct === 'number' && !Number.isNaN(rawPct);
                    const pctVal = hasPct ? Math.round(rawPct) : null;
                    const isLowAtt = pctVal !== null && pctVal < 75;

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
                          {pctVal !== null ? (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${
                                isLowAtt
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  isLowAtt ? 'bg-amber-500' : 'bg-emerald-600'
                                }`}
                              />
                              <span>{pctVal}%</span>
                            </span>
                          ) : (
                            <span className="text-slate-400 font-medium">—</span>
                          )}
                        </td>
                        <td className="py-1.5 px-3.5 text-right">
                          <button
                            type="button"
                            onClick={() => setSelectedStudent(st)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 text-[10.5px] font-semibold text-slate-700 transition cursor-pointer"
                          >
                            <Eye className="w-3 h-3 text-slate-500" />
                            <span>View</span>
                          </button>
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

      {/* Student Quick Details Modal */}
      {selectedStudent && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900">{selectedStudent.name}</h3>
                <p className="text-[11px] text-slate-500">
                  Roll No: {selectedStudent.roll_number || '—'} · ID:{' '}
                  {selectedStudent.student_id || '—'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedStudent(null)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/70">
                <p className="text-[10px] font-semibold text-slate-500">Subject</p>
                <p className="text-sm font-extrabold text-slate-900 mt-0.5">
                  {activeSubject?.subject_name || '—'}
                </p>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/70">
                <p className="text-[10px] font-semibold text-slate-500">Attendance</p>
                <p className="font-bold text-slate-900 mt-0.5">
                  {typeof (selectedStudent.attendance_percentage ?? selectedStudent.attendance_pct) ===
                  'number'
                    ? `${Math.round(
                        selectedStudent.attendance_percentage ?? selectedStudent.attendance_pct
                      )}%`
                    : '—'}
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              {isMbaPg && selectedStudent?.student_id && (
                <button
                  type="button"
                  onClick={() => {
                    const sid = selectedStudent.student_id;
                    setSelectedStudent(null);
                    setMbaReportStudentId(sid);
                  }}
                  className="px-3.5 py-1.5 rounded-lg border border-[#085447] text-[#085447] hover:bg-teal-50 text-xs font-bold cursor-pointer"
                >
                  Open MBA Progress Report
                </button>
              )}
              {isMcaPg && selectedStudent?.student_id && (
                <button
                  type="button"
                  onClick={() => {
                    const sid = selectedStudent.student_id;
                    setSelectedStudent(null);
                    setMcaReportStudentId(sid);
                  }}
                  className="px-3.5 py-1.5 rounded-lg border border-[#085447] text-[#085447] hover:bg-teal-50 text-xs font-bold cursor-pointer"
                >
                  Open MCA Result Sheet
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedStudent(null)}
                className="px-3.5 py-1.5 rounded-lg bg-[#085447] text-white text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}