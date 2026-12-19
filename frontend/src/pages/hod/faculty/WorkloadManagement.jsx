import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search,
  ArrowLeft,
  Calendar,
  BookOpen,
  Clock,
  Loader2,
  Plus,
  CheckCircle2,
  AlertCircle,
  CalendarDays,
} from 'lucide-react';
import { hodService } from '../../../api/hodService';
import { useAuth } from '../../../context/AuthContext';
import { useHodStream, useResolvedReadOnly } from '../../../context/HodStreamContext';
import SquareTimetableGrid from '../../../components/timetable/SquareTimetableGrid';

export default function WorkloadManagement({
  isPrincipalView = false,
  isPrincipalReadOnly = false,
  readOnly = false,
  canEdit = true,
  filterContext = null,
  onNavigateSection = null,
}) {
  const isReadOnlyMode = useResolvedReadOnly({
    readOnly,
    isPrincipalReadOnly,
    isPrincipalView,
    canEdit,
  });
  const navigate = useNavigate();
  const { user } = useAuth();
  const { isSecondLanguageDept, classTeacherDisabled, isPrincipalScope } = useHodStream();
  const isEmbeddedView = Boolean(isPrincipalView || isPrincipalScope);
  const hideClassTeacherTab = Boolean(
    classTeacherDisabled ||
      isSecondLanguageDept ||
      user?.class_teacher_disabled ||
      user?.is_second_language_department
  );

  // Mode: 'SUMMARY_LIST' | 'DETAILED_VIEW'
  const [viewMode, setViewMode] = useState('SUMMARY_LIST');
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState(null);

  // Faculty Workload List
  const [facultyList, setFacultyList] = useState([]);
  const [hodSummaryRows, setHodSummaryRows] = useState([]);
  const [selectedMonth, setSelectedMonth] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [activeAcademicYear, setActiveAcademicYear] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // Selected Faculty Detailed Workload & Timetable
  const [selectedWorkload, setSelectedWorkload] = useState(null);
  const [fallbackPeriods, setFallbackPeriods] = useState([]);
  const [selectedDay, setSelectedDay] = useState('ALL');

  // Load All Faculty Workloads & Monthly Summary
  const loadWorkloads = async (monthVal = selectedMonth) => {
    try {
      setLoading(true);
      const ctxParams = filterContext && typeof filterContext === 'object' ? { ...filterContext } : {};
      if (ctxParams.department_id) {
        ctxParams.department = ctxParams.department_id;
      }
      const [res, yearsRes, hodLeaveRes] = await Promise.all([
        hodService.getFacultyProfiles(ctxParams),
        hodService.getAcademicYears().catch(() => []),
        hodService.getHodLeaveWorkloadSummary({ month: monthVal, ...ctxParams }).catch(() => null),
      ]);
      setFacultyList(Array.isArray(res) ? res : []);
      setHodSummaryRows(Array.isArray(hodLeaveRes?.faculty_summaries) ? hodLeaveRes.faculty_summaries : []);
      if (Array.isArray(yearsRes) && yearsRes.length > 0) {
        const currentYr =
          yearsRes.find((y) => y.is_current && !y.is_archived) ||
          yearsRes.find((y) => !y.is_archived) ||
          yearsRes[0];
        setActiveAcademicYear(currentYr?.name || '');
      }
    } catch (err) {
      setFeedback({ type: 'error', text: err.response?.data?.detail || 'Failed to load faculty workloads.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadWorkloads(selectedMonth);
  }, [
    selectedMonth,
    filterContext?.department_id,
    filterContext?.academic_year_id,
    filterContext?.year_number,
    filterContext?.semester,
  ]);

  const summaryByFacultyId = useMemo(() => {
    const map = {};
    hodSummaryRows.forEach((row) => {
      if (row.requester_id) {
        map[row.requester_id] = row;
      }
    });
    return map;
  }, [hodSummaryRows]);

  const filteredFaculty = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return facultyList
      .map((f) => {
        const extra = summaryByFacultyId[f.id] || {};
        return {
          ...f,
          working_hours: extra.working_hours || null,
          monthly_workload: extra.monthly_workload || null,
        };
      })
      .filter((f) => {
        if (!q) return true;
        const matchBasic =
          f.full_name?.toLowerCase().includes(q) ||
          f.employee_id?.toLowerCase().includes(q) ||
          f.department_name?.toLowerCase().includes(q) ||
          f.monthly_workload?.substituted_by?.toLowerCase().includes(q);
        const matchSubj =
          Array.isArray(f.assigned_subjects) &&
          f.assigned_subjects.some(
            (s) =>
              s.name?.toLowerCase().includes(q) ||
              s.code?.toLowerCase().includes(q) ||
              s.class_name?.toLowerCase().includes(q)
          );
        return matchBasic || matchSubj;
      });
  }, [facultyList, summaryByFacultyId, searchQuery]);

  // Open Detailed Faculty Workload & Timetable View
  const handleOpenDetailedWorkload = async (facultyId, monthOverride = selectedMonth) => {
    try {
      setLoading(true);
      setFeedback(null);
      setSelectedDay('ALL');
      const ctxParams = filterContext && typeof filterContext === 'object' ? { ...filterContext } : {};
      const [data, periodsRes] = await Promise.all([
        hodService.getFacultyWorkloadDetail(facultyId, { month: monthOverride, ...ctxParams }),
        hodService.getPeriods ? hodService.getPeriods().catch(() => []) : Promise.resolve([]),
      ]);
      setSelectedWorkload(data);
      setFallbackPeriods(Array.isArray(periodsRes) ? periodsRes : periodsRes?.results || []);
      setViewMode('DETAILED_VIEW');
    } catch (err) {
      setFeedback({ type: 'error', text: err.response?.data?.detail || 'Failed to load detailed workload summary.' });
    } finally {
      setLoading(false);
    }
  };

  // Deduplicated Assigned Subjects, Classes & Timetable Slots
  const uniqueAssignedSubjects = useMemo(() => {
    const list = selectedWorkload?.assigned_subjects || [];
    const seen = new Set();
    return list.filter((s) => {
      const key = `${s.assignment_id || ''}-${s.code || ''}-${s.class_name || ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [selectedWorkload]);

  const uniqueAssignedClasses = useMemo(() => {
    const list = selectedWorkload?.assigned_classes || [];
    const seen = new Set();
    return list.filter((c) => {
      const key = c.class_id || c.class_name;
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [selectedWorkload]);

  const uniqueTimetableSlots = useMemo(() => {
    const list = selectedWorkload?.timetable_schedule || [];
    const seen = new Set();
    return list.filter((slot) => {
      const pd = slot.period_detail || {};
      const key = slot.id
        ? String(slot.id)
        : `${pd.day_of_week || ''}-${pd.period_number || ''}-${slot.academic_class_name || ''}-${slot.subject_code || ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [selectedWorkload]);

  const effectivePeriods = useMemo(() => {
    if (Array.isArray(selectedWorkload?.periods) && selectedWorkload.periods.length > 0) {
      return selectedWorkload.periods;
    }
    return fallbackPeriods;
  }, [selectedWorkload, fallbackPeriods]);

  const workingHours = selectedWorkload?.working_hours || {};
  const leaveSummary = selectedWorkload?.leave_summary || {};
  const monthlyWorkload = selectedWorkload?.monthly_workload || {};
  const summary = selectedWorkload?.summary || {};
  const distribution = selectedWorkload?.distribution || {};
  const chartBars = selectedWorkload?.chart_bars || [];

  const getStatusBadgeClasses = (statusLabel) => {
    const upper = String(statusLabel || '').toUpperCase();
    if (upper === 'OPTIMAL') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (upper === 'OVERLOAD') return 'bg-rose-50 text-rose-700 border-rose-200';
    if (upper === 'NORMAL') return 'bg-teal-50 text-teal-800 border-teal-200';
    return 'bg-slate-100 text-slate-600 border-slate-200';
  };

  return (
    <div className="w-full max-w-[1450px] mx-auto space-y-5 pb-16 animate-fadeIn font-sans text-slate-800">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
        <div>
          <p className="text-[11px] font-bold text-teal-700 uppercase tracking-wider mb-0.5">
            Faculty Management
          </p>
          <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Workload &amp; Individual Timetable
          </h2>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs">
            <span className="text-[11px] font-bold text-slate-400">Month:</span>
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => {
                const nextMonth = e.target.value;
                setSelectedMonth(nextMonth);
                if (viewMode === 'DETAILED_VIEW' && selectedWorkload?.faculty?.id) {
                  handleOpenDetailedWorkload(selectedWorkload.faculty.id, nextMonth);
                }
              }}
              className="bg-transparent text-xs font-bold text-slate-800 outline-none cursor-pointer"
            />
          </div>

          {!isReadOnlyMode && (
            <button
              type="button"
              onClick={() => navigate('/hod/faculty/subject-allocation')}
              className="flex items-center gap-1.5 px-4 py-2 bg-[#107b70] hover:bg-[#0d685f] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 stroke-[3]" /> Assign Workload
            </button>
          )}

          {activeAcademicYear && (
            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs">
              <Calendar className="w-3.5 h-3.5 text-teal-700" />
              <span>{activeAcademicYear}</span>
            </div>
          )}
        </div>
      </div>

      {/* Faculty Sub-Navigation Tabs */}
      {!isEmbeddedView && (
      <div className="flex items-center gap-5 sm:gap-6 border-b border-slate-200 text-xs font-bold text-slate-500 overflow-x-auto">
        <button
          type="button"
          onClick={() => navigate('/hod/faculty')}
          className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
        >
          Overview
        </button>
        <button
          type="button"
          onClick={() => navigate('/hod/faculty/profiles')}
          className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
        >
          Teacher Profiles
        </button>
        <button
          type="button"
          onClick={() => navigate('/hod/faculty/workload')}
          className="pb-3 border-b-2 border-[#107b70] text-[#107b70] font-black cursor-pointer whitespace-nowrap"
        >
          Workload
        </button>
        <button
          type="button"
          onClick={() => navigate('/hod/faculty/subject-allocation')}
          className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
        >
          Subject Allocation
        </button>
        {!hideClassTeacherTab && (
          <button
            type="button"
            onClick={() => navigate('/hod/faculty/class-teacher')}
            className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
          >
            Class Teacher Assignment
          </button>
        )}
        <button
          type="button"
          onClick={() => navigate('/hod/faculty/leave')}
          className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
        >
          Leave Management
        </button>
        <button
          type="button"
          onClick={() => navigate('/hod/faculty/substitutions')}
          className="pb-3 hover:text-slate-800 transition cursor-pointer whitespace-nowrap"
        >
          Substitutions
        </button>
      </div>
      )}

      {feedback && (
        <div
          className={`p-3.5 rounded-2xl text-xs font-bold transition-all flex items-center gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 1: WORKLOAD SUMMARY LIST                                            */}
      {/* ========================================================================= */}
      {viewMode === 'SUMMARY_LIST' && (
        <div className="bg-white rounded-3xl p-5 sm:p-7 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-5 animate-fadeIn">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider">Workload Monitoring</p>
              <h3 className="text-lg font-black text-slate-900 tracking-tight">Department Faculty Workload</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Weekly scheduled teaching periods, working hours, leave balance, and individual timetables.
              </p>
            </div>
            <span className="px-3 py-1 bg-slate-100 text-slate-600 rounded-full text-xs font-bold w-fit shrink-0">
              {filteredFaculty.length} faculty
            </span>
          </div>

          {/* Search Bar */}
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search by faculty name, employee ID, subject, or class..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 outline-none focus:border-teal-600 focus:bg-white transition"
            />
          </div>

          {/* Table */}
          <div className="overflow-x-auto w-full">
            <table className="w-full text-left text-xs min-w-[920px]">
              <thead>
                <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100">
                  <th className="py-2.5 px-3">Faculty Name</th>
                  <th className="py-2.5 px-3">Base Assigned / Week</th>
                  <th className="py-2.5 px-3">Current Week (w/ Subs)</th>
                  <th className="py-2.5 px-3">Periods Taught ({selectedMonth})</th>
                  <th className="py-2.5 px-3">Leave Days ({selectedMonth})</th>
                  <th className="py-2.5 px-3">Substituted By</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="py-14 text-center text-slate-400">
                      <Loader2 className="w-6 h-6 animate-spin text-teal-700 mx-auto mb-2" />
                      <span>Calculating workload records...</span>
                    </td>
                  </tr>
                ) : filteredFaculty.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-14 text-center text-slate-400">
                      No faculty workload records found.
                    </td>
                  </tr>
                ) : (
                  filteredFaculty.map((f, idx) => {
                    const wh = f.working_hours || {};
                    const mw = f.monthly_workload || {};
                    const basePeriods = wh.base_weekly_periods ?? f.weekly_teaching_periods ?? 0;
                    const baseHours = wh.base_weekly_hours ?? f.total_workload ?? 0;
                    const weekTotalPeriods = wh.total_weekly_periods ?? f.weekly_teaching_periods ?? 0;
                    const weekSubPeriods = wh.weekly_substituted_periods ?? wh.substituted_periods ?? 0;
                    const weekTotalHours = wh.total_weekly_hours ?? f.total_workload ?? 0;
                    return (
                      <tr key={`workload-row-${f.id || idx}`} className="hover:bg-slate-50/70 transition">
                        <td className="py-3.5 px-3">
                          <p className="font-bold text-slate-900">{f.full_name}</p>
                          <p className="text-[11px] text-slate-400">
                            {f.employee_id || f.email || '—'} · {f.assigned_subjects_count ?? 0} subj
                          </p>
                        </td>
                        <td className="py-3.5 px-3">
                          <p className="font-bold text-slate-800">{basePeriods} periods</p>
                          <p className="text-[11px] text-slate-400">{baseHours} hrs</p>
                        </td>
                        <td className="py-3.5 px-3">
                          <p className="font-bold text-slate-900">
                            {weekTotalPeriods} periods ({weekTotalHours} hrs)
                          </p>
                          {weekSubPeriods > 0 ? (
                            <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[10px] font-bold">
                              +{weekSubPeriods} substitution
                            </span>
                          ) : (
                            <p className="text-[11px] text-slate-400">No subs this week</p>
                          )}
                        </td>
                        <td className="py-3.5 px-3">
                          <p className="font-bold text-slate-900">{mw.periods_taught ?? 0} taught</p>
                          <p className="text-[11px] text-teal-700 font-semibold">
                            {mw.regular_periods_taught ?? 0} reg · {mw.substitution_periods_taught ?? 0} sub
                          </p>
                        </td>
                        <td className="py-3.5 px-3">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-bold ${
                              (mw.leave_days_taken ?? 0) > 0
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : 'text-slate-600'
                            }`}
                          >
                            {mw.leave_days_taken ?? 0} day{(mw.leave_days_taken ?? 0) === 1 ? '' : 's'}
                          </span>
                        </td>
                        <td className="py-3.5 px-3 text-[11px] text-slate-700 max-w-[180px]">
                          {mw.substituted_by ? (
                            <span className="font-semibold text-teal-800">{mw.substituted_by}</span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3.5 px-3">
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded-full text-[10.5px] font-bold border ${getStatusBadgeClasses(
                              f.workload_status
                            )}`}
                          >
                            {f.workload_status || 'Unassigned'}
                          </span>
                        </td>
                        <td className="py-3.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => handleOpenDetailedWorkload(f.id)}
                            className="inline-block px-4 py-1.5 bg-[#e4f7f4] hover:bg-[#d0f2ec] text-[#107b70] rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer"
                          >
                            View
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 2: DETAILED FACULTY WORKLOAD, WORKING HOURS, LEAVE & TIMETABLE       */}
      {/* ========================================================================= */}
      {viewMode === 'DETAILED_VIEW' && selectedWorkload && (
        <div className="space-y-5 animate-fadeIn">
          {/* Header & Back Action */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <button
                type="button"
                onClick={() => setViewMode('SUMMARY_LIST')}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-400 hover:text-teal-700 mb-1.5 cursor-pointer transition"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Back to workload summary
              </button>
              <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider">Individual Faculty Workload</p>
              <h3 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
                {selectedWorkload.faculty?.name}
              </h3>
            </div>

            <span
              className={`px-3 py-1 rounded-full text-xs font-bold border ${getStatusBadgeClasses(
                summary.workload_status
              )}`}
            >
              Status: {summary.workload_status || 'Unassigned'}
            </span>
          </div>

          {/* 4 Identity & Allocation Summary Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)]">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Faculty Name</p>
              <h4 className="text-base sm:text-lg font-black text-slate-900 mt-1 truncate">
                {selectedWorkload.faculty?.name || '—'}
              </h4>
            </div>

            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)]">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Department</p>
              <h4 className="text-base sm:text-lg font-black text-slate-900 mt-1 truncate">
                {selectedWorkload.faculty?.department || '—'}
              </h4>
            </div>

            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)]">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Assigned Subjects</p>
              <h4 className="text-base sm:text-lg font-black text-slate-900 mt-1">
                {summary.assigned_subjects_count ?? 0} subjects
              </h4>
            </div>

            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)]">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Assigned Classes</p>
              <h4 className="text-base sm:text-lg font-black text-slate-900 mt-1">
                {summary.assigned_classes_count ?? 0} classes
              </h4>
            </div>
          </div>

          {/* Working Hours & Leave Summary Row */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-1">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                <Clock className="w-3 h-3 text-teal-700" /> Weekly Working Hours
              </p>
              <p className="text-2xl font-black text-slate-900">
                {workingHours.total_weekly_hours ?? summary.total_workload ?? 0} hrs
              </p>
              <p className="text-[11px] font-semibold text-teal-700">
                {workingHours.base_weekly_hours ?? 0}h regular + {workingHours.substituted_hours ?? 0}h substituted
              </p>
            </div>

            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-1">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Weekly Teaching Periods</p>
              <p className="text-2xl font-black text-slate-900">
                {workingHours.total_weekly_periods ?? summary.weekly_teaching_periods ?? 0}
              </p>
              <p className="text-[11px] font-semibold text-slate-500">
                {workingHours.base_weekly_periods ?? 0} regular + {workingHours.substituted_periods ?? 0} substituted
              </p>
            </div>

            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-1">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Leave Taken</p>
              <p className="text-2xl font-black text-slate-900">
                {leaveSummary.leave_taken ?? 0} days
              </p>
              <p className="text-[11px] font-semibold text-slate-500">
                This month: {leaveSummary.monthly_leave_days ?? 0}d · Approved: {leaveSummary.approved_count ?? 0} · Pending:{' '}
                {leaveSummary.pending_count ?? 0}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-1">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Leave Balance</p>
              <p className="text-2xl font-black text-[#085447]">
                {leaveSummary.remaining_leave !== null && leaveSummary.remaining_leave !== undefined
                  ? `${leaveSummary.remaining_leave} days`
                  : '—'}
              </p>
              <p className="text-[11px] font-semibold text-slate-500">
                {leaveSummary.total_quota !== null && leaveSummary.total_quota !== undefined
                  ? `Quota: ${leaveSummary.total_quota}d (${leaveSummary.total_requests ?? 0} total requests)`
                  : `Quota not configured (${leaveSummary.total_requests ?? 0} requests)`}
              </p>
            </div>
          </div>

          {/* Monthly Workload & Leave Coverage Breakdown */}
          <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  Monthly Workload &amp; Leave Coverage ({monthlyWorkload.month || selectedMonth})
                </h4>
                <p className="text-xs text-slate-400 mt-0.5">
                  Actual recorded periods taught, substitution periods covered, leave days taken, and covering faculty.
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-teal-50 text-teal-800 border border-teal-200 text-[11px] font-bold">
                {monthlyWorkload.month_start || ''} to {monthlyWorkload.month_end || ''}
              </span>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-2xl bg-slate-50 border border-slate-200/70 p-3.5">
                <p className="text-[10px] font-bold uppercase text-slate-400">Periods Taught</p>
                <p className="text-2xl font-black text-slate-900 mt-0.5">
                  {monthlyWorkload.periods_taught ?? 0}
                </p>
                <p className="text-[11px] font-semibold text-slate-500">
                  {monthlyWorkload.regular_periods_taught ?? 0} regular +{' '}
                  {monthlyWorkload.substitution_periods_taught ?? 0} substituted
                </p>
              </div>

              <div className="rounded-2xl bg-teal-50/70 border border-teal-200/70 p-3.5">
                <p className="text-[10px] font-bold uppercase text-teal-700">Substitution Periods Taught</p>
                <p className="text-2xl font-black text-[#085447] mt-0.5">
                  {monthlyWorkload.substitution_periods_taught ?? 0}
                </p>
                <p className="text-[11px] font-semibold text-teal-700">
                  {monthlyWorkload.substitution_periods_assigned ?? 0} assigned in month
                </p>
              </div>

              <div className="rounded-2xl bg-amber-50/70 border border-amber-200/70 p-3.5">
                <p className="text-[10px] font-bold uppercase text-amber-800">Leave Days Taken</p>
                <p className="text-2xl font-black text-amber-900 mt-0.5">
                  {monthlyWorkload.leave_days_taken ?? 0}
                </p>
                <p className="text-[11px] font-semibold text-amber-800">
                  {monthlyWorkload.leave_periods_covered ?? 0} periods covered during leave
                </p>
              </div>

              <div className="rounded-2xl bg-slate-50 border border-slate-200/70 p-3.5">
                <p className="text-[10px] font-bold uppercase text-slate-400">Substituted By</p>
                <p className="text-xs font-bold text-slate-800 mt-1">
                  {monthlyWorkload.substituted_by || 'No leave coverage this month'}
                </p>
              </div>
            </div>
          </div>

          {/* Main 2 Column Layout: Distribution/Subjects/Classes + Chart */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left 7 Columns */}
            <div className="lg:col-span-7 bg-white rounded-3xl p-5 sm:p-7 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-6">
              <div>
                <h4 className="text-sm font-bold text-slate-900">Workload Distribution &amp; Allocations</h4>
                <p className="text-xs text-slate-400 mt-0.5">
                  Scheduled periods breakdown across core vs. elective courses, assigned subjects, and classes.
                </p>
              </div>

              {/* Workload Distribution Progress Bars */}
              <div className="space-y-3">
                <h5 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Core vs Elective Split</h5>
                <div className="space-y-2.5">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                      <span>Core Subjects</span>
                      <span>
                        {distribution.core_percentage ?? 0}% ({distribution.core_periods ?? 0} periods)
                      </span>
                    </div>
                    <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden">
                      <div
                        className="bg-[#107b70] h-full transition-all"
                        style={{ width: `${distribution.core_percentage ?? 0}%` }}
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                      <span>Elective / Basket Subjects</span>
                      <span>
                        {distribution.elective_percentage ?? 0}% ({distribution.elective_periods ?? 0} periods)
                      </span>
                    </div>
                    <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden">
                      <div
                        className="bg-slate-500 h-full transition-all"
                        style={{ width: `${distribution.elective_percentage ?? 0}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Assigned Subjects */}
              <div className="space-y-3 pt-3 border-t border-slate-100">
                <h5 className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-teal-700" /> Assigned Subjects
                </h5>
                {uniqueAssignedSubjects.length === 0 ? (
                  <p className="text-xs text-slate-400 italic py-2">No subjects allocated to this faculty member yet.</p>
                ) : (
                  <div className="space-y-2 text-xs divide-y divide-slate-100">
                    {uniqueAssignedSubjects.map((s, idx) => (
                      <div key={`sub-${s.assignment_id || idx}`} className="pt-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-800 truncate">
                            {s.name || '—'} {s.code ? `(${s.code})` : ''}
                          </p>
                          <p className="text-[11px] text-slate-400 truncate">
                            {s.class_name || '—'} · {s.paper_type || 'CORE'} · {s.credits ?? 0} credits
                          </p>
                        </div>
                        <span className="font-bold text-slate-900 shrink-0 whitespace-nowrap">
                          {s.periods ?? 0} periods
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Assigned Classes */}
              <div className="space-y-3 pt-3 border-t border-slate-100">
                <h5 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Assigned Classes</h5>
                {uniqueAssignedClasses.length === 0 ? (
                  <p className="text-xs text-slate-400 italic py-2">No classes assigned to this faculty member yet.</p>
                ) : (
                  <div className="space-y-2 text-xs divide-y divide-slate-100">
                    {uniqueAssignedClasses.map((c, idx) => (
                      <div key={`cls-${c.class_id || idx}`} className="pt-2.5 flex items-center justify-between gap-3">
                        <span className="font-semibold text-slate-700 truncate">{c.class_name}</span>
                        <span className="font-bold text-slate-900 shrink-0 whitespace-nowrap">
                          {c.periods ?? 0} periods
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Right 5 Columns: Workload Bar Chart & Academic Metadata */}
            <div className="lg:col-span-5 space-y-4">
              <div className="bg-white rounded-3xl p-5 sm:p-7 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-5">
                <div>
                  <h4 className="text-sm font-bold text-slate-900">Workload Chart</h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Weekly scheduled periods per subject (including approved substitutions).
                  </p>
                </div>

                <div className="bg-slate-50/70 border border-slate-100 rounded-2xl p-5">
                  {chartBars.length === 0 ? (
                    <div className="h-44 flex items-center justify-center text-xs text-slate-400 italic text-center px-4">
                      No scheduled weekly periods recorded yet.
                    </div>
                  ) : (
                    <div className="h-44 flex items-end justify-center gap-4 sm:gap-6 px-2 overflow-x-auto">
                      {chartBars.map((bar, idx) => {
                        const colors = ['bg-[#107b70]', 'bg-slate-600', 'bg-[#7cd1c7]', 'bg-[#085447]'];
                        const barColor = colors[idx % colors.length];

                        return (
                          <div
                            key={`chart-bar-${bar.subject_code || idx}`}
                            className="flex flex-col items-center gap-1.5 h-full justify-end group shrink-0"
                          >
                            <span className="text-[10px] font-bold text-slate-700">{bar.periods}</span>
                            <div
                              className={`w-9 ${barColor} rounded-t-xl transition-all duration-500 hover:opacity-80`}
                              style={{ height: `${Math.max(8, bar.height_percentage || 0)}%` }}
                              title={`${bar.subject_name}: ${bar.periods} period(s)`}
                            />
                            <span className="text-[10.5px] font-bold text-slate-600 max-w-[54px] truncate text-center">
                              {bar.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2 mt-5 pt-4 border-t border-slate-200/60 text-center">
                    <div>
                      <p className="text-[9px] font-bold text-slate-400 uppercase">Weekly Periods</p>
                      <p className="text-base font-black text-slate-900 mt-0.5">
                        {summary.weekly_teaching_periods ?? 0}
                      </p>
                    </div>
                    <div>
                      <p className="text-[9px] font-bold text-slate-400 uppercase">Working Hours</p>
                      <p className="text-base font-black text-slate-900 mt-0.5">
                        {summary.total_workload ?? 0} hrs
                      </p>
                    </div>
                    <div>
                      <p className="text-[9px] font-bold text-teal-700 uppercase">Status</p>
                      <p className="text-sm font-black text-teal-800 mt-0.5">
                        {summary.workload_status || 'Unassigned'}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="space-y-3 pt-2 border-t border-slate-100 text-xs">
                  <h5 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Academic Scope</h5>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Academic Year</span>
                      <span className="font-bold text-slate-900 text-right">{summary.academic_year || '—'}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Semester(s)</span>
                      <span className="font-bold text-slate-900 text-right">{summary.semester || '—'}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Substituted Periods</span>
                      <span className="font-bold text-teal-800">
                        {workingHours.substituted_periods ?? 0} ({workingHours.substituted_hours ?? 0} hrs)
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Individual Faculty Weekly Timetable Grid (Regular + Substituted Periods) */}
          <div className="bg-white rounded-3xl p-5 sm:p-7 border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <CalendarDays className="w-4 h-4 text-teal-700" /> Individual Weekly Timetable
                </h4>
                <p className="text-xs text-slate-400 mt-0.5">
                  Active weekly class schedule including assigned substitute periods (tagged SUB).
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-[11px] font-bold">
                  {uniqueTimetableSlots.length} scheduled slot{uniqueTimetableSlots.length === 1 ? '' : 's'}
                </span>
                {(workingHours.substituted_periods ?? 0) > 0 && (
                  <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-bold">
                    +{workingHours.substituted_periods} substituted
                  </span>
                )}
              </div>
            </div>

            {uniqueTimetableSlots.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-400 italic">
                No timetable slots currently scheduled for this faculty member.
              </p>
            ) : (
              <SquareTimetableGrid
                slots={uniqueTimetableSlots}
                periods={effectivePeriods}
                selectedDay={selectedDay}
                onSelectDay={setSelectedDay}
                showTeacher={false}
                showClassLabel={true}
                emptyLabel="Free"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
