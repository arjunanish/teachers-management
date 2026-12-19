import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckSquare,
  Share2,
  ArrowLeftRight,
  RefreshCw,
  Clock,
  MapPin,
  Check,
  X,
  GraduationCap,
  AlertCircle,
  BookOpen,
  Calendar,
} from 'lucide-react';
import { hodService } from '../../../api/hodService';
import { teacherService } from '../../../api/teacherService';
import { useAuth } from '../../../context/AuthContext';
import { useHodStream, useResolvedReadOnly } from '../../../context/HodStreamContext';
import LiteratureStreamView from './literature/LiteratureStreamView';
import SecondLanguageHodView from './common/SecondLanguageHodView';

const WEEK_DAYS = [
  { code: 'MON', label: 'Monday', short: 'Mon' },
  { code: 'TUE', label: 'Tuesday', short: 'Tue' },
  { code: 'WED', label: 'Wednesday', short: 'Wed' },
  { code: 'THU', label: 'Thursday', short: 'Thu' },
  { code: 'FRI', label: 'Friday', short: 'Fri' },
];

export default function LanguageHodDashboard({
  initialDashboard = null,
  initialGovernance = [],
  isPrincipalView = false,
  isPrincipalReadOnly = false,
  readOnly = false,
  canEdit = true,
}) {
  const isReadOnlyMode = useResolvedReadOnly({
    readOnly,
    isPrincipalReadOnly,
    isPrincipalView,
    canEdit,
  });
  const navigate = useNavigate();
  const { user } = useAuth();
  const { activeStream } = useHodStream();

  const [loading, setLoading] = useState(true);
  const [selectedDay, setSelectedDay] = useState('MON');
  const [deptMeta, setDeptMeta] = useState(initialDashboard?.department || null);
  const [courses, setCourses] = useState(initialDashboard?.courses || []);
  const [streamStudents, setStreamStudents] = useState(initialDashboard?.stream_students || []);
  const [totalStudentCount, setTotalStudentCount] = useState(
    initialDashboard?.counts?.students ?? (initialDashboard?.stream_students?.length || 0)
  );
  const [enabledGovernance, setEnabledGovernance] = useState(
    Array.isArray(initialGovernance) ? initialGovernance : []
  );
  const [faculty, setFaculty] = useState([]);
  const [batchCohorts, setBatchCohorts] = useState([]);
  const [pendingTeachers, setPendingTeachers] = useState([]);
  const [crossDeptRequests, setCrossDeptRequests] = useState([]);
  const [timetableSlots, setTimetableSlots] = useState([]);
  const [actionBusyId, setActionBusyId] = useState(null);
  const [actionFeedback, setActionFeedback] = useState(null);

  const loadWorkspaceData = useCallback(async () => {
    try {
      setLoading(true);
      const [sumRes, govRes, facRes, batchesRes, pendRes, crossRes, slotRes] = await Promise.all([
        hodService.getDashboardSummary().catch(() => null),
        hodService.getHodEnabledGovernance().catch(() => null),
        hodService.getFacultyProfiles().catch(() => []),
        teacherService
          .getClassTeacherAssignments({ view: 'batches', archived: 'false' })
          .catch(() => []),
        hodService.getPendingTeachers().catch(() => []),
        hodService.getCrossDeptFacultyRequests().catch(() => []),
        hodService.getTimetableSlots().catch(() => []),
      ]);

      if (sumRes) {
        if (sumRes.department) setDeptMeta(sumRes.department);
        if (Array.isArray(sumRes.courses)) setCourses(sumRes.courses);
        if (Array.isArray(sumRes.stream_students)) setStreamStudents(sumRes.stream_students);
        if (sumRes.counts?.students !== undefined) {
          setTotalStudentCount(sumRes.counts.students);
        } else if (Array.isArray(sumRes.stream_students)) {
          setTotalStudentCount(new Set(sumRes.stream_students.map((s) => s.id)).size);
        }
      }
      if (Array.isArray(govRes)) {
        setEnabledGovernance(govRes);
      }
      setFaculty(Array.isArray(facRes) ? facRes : facRes?.results || []);
      setBatchCohorts(Array.isArray(batchesRes) ? batchesRes : batchesRes?.results || []);
      setPendingTeachers(Array.isArray(pendRes) ? pendRes : pendRes?.results || []);
      setCrossDeptRequests(Array.isArray(crossRes) ? crossRes : []);
      setTimetableSlots(Array.isArray(slotRes) ? slotRes : slotRes?.results || []);
    } finally {
      setLoading(false);
    }
  }, [activeStream]);

  useEffect(() => {
    loadWorkspaceData();
  }, [loadWorkspaceData]);

  const deptText = `${deptMeta?.name || user?.department_name || ''} ${
    deptMeta?.code || user?.department_code || ''
  }`.toLowerCase();

  const isSecondLanguageHod = Boolean(
    deptMeta?.is_second_language_department ||
      user?.is_second_language_department ||
      ((deptMeta?.is_language_department || user?.is_language_department) && !deptMeta?.is_english_department && !user?.is_english_department) ||
      (!deptMeta?.is_english_department &&
        (deptText.includes('hindi') ||
          deptText.includes('malayalam') ||
          deptText.includes('arabic')))
  );

  const handleApproveTeacher = async (teacherId) => {
    try {
      setActionBusyId(`teacher-${teacherId}`);
      setActionFeedback(null);
      await hodService.approveTeacher(teacherId);
      window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
      await loadWorkspaceData();
    } catch (err) {
      setActionFeedback({
        type: 'error',
        message: err?.response?.data?.detail || 'Failed to approve faculty application.',
      });
    } finally {
      setActionBusyId(null);
    }
  };

  const handleRejectTeacher = async (teacherId) => {
    try {
      setActionBusyId(`teacher-${teacherId}`);
      setActionFeedback(null);
      await hodService.rejectTeacher(teacherId, 'Declined by HOD');
      window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
      await loadWorkspaceData();
    } catch (err) {
      setActionFeedback({
        type: 'error',
        message: err?.response?.data?.detail || 'Failed to reject faculty application.',
      });
    } finally {
      setActionBusyId(null);
    }
  };

  const handleCrossDeptAction = async (assignmentId, action) => {
    try {
      setActionBusyId(`cross-${assignmentId}`);
      setActionFeedback(null);
      const res = await hodService.actionCrossDeptFacultyRequest(assignmentId, action);
      const conflicts = Array.isArray(res?.slot_conflicts) ? res.slot_conflicts : [];
      if (conflicts.length > 0) {
        setActionFeedback({
          type: 'error',
          message: `Approved, but conflicted slots stayed inactive: ${conflicts.join('; ')}`,
        });
      }
      window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
      await loadWorkspaceData();
    } catch (err) {
      setActionFeedback({
        type: 'error',
        message: err?.response?.data?.detail || 'Failed to process cross-department request.',
      });
    } finally {
      setActionBusyId(null);
    }
  };

  const filteredStudentsForStream = useMemo(() => {
    return streamStudents.filter((st) => {
      if (st.stream_key) {
        return st.stream_key === activeStream;
      }
      const blob = `${st.course_code || ''} ${st.course_name || ''} ${st.subject_name || ''}`.toLowerCase();
      if (activeStream === 'LITERATURE') {
        return blob.includes('lit');
      }
      return !blob.includes('lit');
    });
  }, [streamStudents, activeStream]);

  const literatureBatches = useMemo(() => {
    return batchCohorts.filter((b) => {
      const blob = `${b.course_code || ''} ${b.course_name || ''} ${b.class_name || ''}`.toLowerCase();
      return blob.includes('lit');
    });
  }, [batchCohorts]);

  const parsedSlots = useMemo(() => {
    return timetableSlots.map((s, idx) => {
      const p = s.period_detail || s.period || {};
      const day = (p.day_of_week || s.day_of_week || 'MON').toUpperCase();
      const periodNum = p.period_number || s.period_number || idx + 1;
      const startTime = (p.start_time || s.start_time || '').slice(0, 5);
      const endTime = (p.end_time || s.end_time || '').slice(0, 5);
      const timeRange = startTime && endTime ? `${startTime}–${endTime}` : `P${periodNum}`;
      const textBlob = `${s.subject_name || ''} ${s.subject_code || ''} ${s.course_name || ''} ${
        s.class_name || ''
      }`.toLowerCase();
      const streamTag = textBlob.includes('lit') ? 'LITERATURE' : 'COMM_ENGLISH';

      return {
        id: s.id || `${day}-${periodNum}-${idx}`,
        day,
        periodNum,
        timeRange,
        subject: s.subject_name || s.subject?.name || 'English Paper',
        code: s.subject_code || s.subject?.code || '',
        teacher: s.teacher_name || s.teacher_assignment_detail?.teacher_name || 'Faculty',
        room: s.classroom_number || s.classroom_detail?.room_number || s.room || '',
        streamTag,
      };
    });
  }, [timetableSlots]);

  const primaryDaySlots = useMemo(() => {
    return parsedSlots
      .filter((s) => s.day === selectedDay && s.streamTag === activeStream)
      .sort((a, b) => a.periodNum - b.periodNum);
  }, [parsedSlots, selectedDay, activeStream]);

  const counterpartStream = activeStream === 'COMM_ENGLISH' ? 'LITERATURE' : 'COMM_ENGLISH';
  const counterpartLabel =
    counterpartStream === 'LITERATURE' ? 'BA Literature' : 'BA Comm. English';

  const counterpartDaySlots = useMemo(() => {
    return parsedSlots
      .filter((s) => s.day === selectedDay && s.streamTag === counterpartStream)
      .sort((a, b) => a.periodNum - b.periodNum);
  }, [parsedSlots, selectedDay, counterpartStream]);

  if (isSecondLanguageHod) {
    return (
      <SecondLanguageHodView
        user={user}
        department={deptMeta}
        faculty={faculty}
        enabledGovernance={enabledGovernance}
        crossDeptCount={crossDeptRequests.length}
        studentCount={totalStudentCount}
        loading={loading}
        readOnly={isReadOnlyMode}
      />
    );
  }

  if (loading) {
    return (
      <div className="py-24 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
        <RefreshCw className="w-5 h-5 animate-spin text-[#085447]" />
        <span>Loading Department of English HOD workspace...</span>
      </div>
    );
  }

  const streamLabel = activeStream === 'LITERATURE' ? 'BA Literature' : 'BA Comm. English';

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-5 pb-10 font-sans text-slate-800">
      {/* Top Header & Stream / Mode Switcher */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-2xs flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div>
          <p className="text-[10.5px] font-extrabold text-[#107b70] uppercase tracking-wider">
            DEPARTMENT OF ENGLISH · HOD WORKSPACE ({deptMeta?.code || 'ENG'})
          </p>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            {streamLabel}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Sem 1–2 common English &amp; Sem 3+ streams ({courses.map((c) => c.code).join(' / ') || 'BA_CE / BA_LIT'}), unified approvals, and Minor student tracking.
          </p>
        </div>

        {isReadOnlyMode ? (
          <span className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 text-slate-600 border border-slate-200 self-start xl:self-auto">
            Read-Only View
          </span>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/hod/faculty/subject-allocation')}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-[#107b70] hover:bg-[#0d685f] text-white transition cursor-pointer inline-flex items-center gap-1.5"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Sharing Allocation</span>
            </button>

            <button
              type="button"
              onClick={() => {
                sessionStorage.setItem('role_choice_confirmed', 'true');
                sessionStorage.setItem('hod_active_mode', 'FACULTY');
                navigate('/subject-teacher/dashboard');
              }}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-50 hover:bg-emerald-100 text-[#085447] border border-emerald-200 transition cursor-pointer inline-flex items-center gap-1.5"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>My Teaching</span>
            </button>
          </div>
        )}
      </div>

      {actionFeedback && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{actionFeedback.message}</span>
        </div>
      )}

      {/* Admin-Enabled Semesters & Curriculum Baskets */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-[#107b70] uppercase tracking-wider">
            <Calendar className="w-3.5 h-3.5" />
            <span>Admin-Enabled Batches &amp; Semesters</span>
          </div>
          {enabledGovernance.length === 0 ? (
            <p className="text-xs text-slate-500">
              No active semesters are currently enabled by System Admin for HOD.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {enabledGovernance.map((g) => (
                <span
                  key={g.id || g.name}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-bold text-[#085447]"
                >
                  <span>{g.name}:</span>
                  <span className="text-emerald-800">
                    {(g.enabled_semesters || []).map((s) => `Sem ${s}`).join(', ') || '—'}
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>

        {!isReadOnlyMode && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/hod/college-basket')}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 transition cursor-pointer inline-flex items-center gap-1.5"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#107b70]" />
              <span>College Basket</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/hod/course-basket')}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-[#085447] hover:bg-[#064237] text-white transition cursor-pointer"
            >
              Department Basket &rarr;
            </button>
          </div>
        )}
      </div>

      {/* KPI Summary Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs">
          <p className="text-[11px] font-semibold text-slate-500">Department Faculty</p>
          <p className="text-2xl font-black text-slate-900 mt-1">{faculty.length}</p>
          <p className="text-[10.5px] text-slate-400 mt-1">Shared across English streams</p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs">
          <p className="text-[11px] font-semibold text-slate-500">Students ({streamLabel})</p>
          <p className="text-2xl font-black text-slate-900 mt-1">
            {filteredStudentsForStream.length}
          </p>
          {!isReadOnlyMode && (
            <button
              type="button"
              onClick={() => navigate('/hod/students')}
              className="text-[10.5px] font-bold text-[#107b70] hover:underline mt-1 inline-block cursor-pointer"
            >
              View students &amp; attendance &rarr;
            </button>
          )}
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs">
          <p className="text-[11px] font-semibold text-slate-500">Pending Approvals</p>
          <p className="text-2xl font-black text-slate-900 mt-1">
            {pendingTeachers.length + crossDeptRequests.length}
          </p>
          <p className="text-[10.5px] text-slate-400 mt-1">Synced across streams</p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs">
          <p className="text-[11px] font-semibold text-slate-500">Minor &amp; Cross-Dept</p>
          <p className="text-lg font-black text-[#085447] mt-1.5">Active</p>
          {!isReadOnlyMode && (
            <button
              type="button"
              onClick={() => navigate('/hod/inter-dept-students')}
              className="text-[10.5px] font-bold text-[#107b70] hover:underline mt-1 inline-block cursor-pointer"
            >
              Minor / cohort attendance &rarr;
            </button>
          )}
        </div>
      </div>

      {/* Shared Pending Approvals + Cross-Dept Timetable Approvals */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-2xs space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
            <div>
              <h2 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
                <CheckSquare className="w-4 h-4 text-[#107b70]" />
                <span>Shared Pending Approvals</span>
              </h2>
              <p className="text-[11px] text-slate-400">
                Faculty registrations appear across BA Comm. English &amp; BA Literature under one account
              </p>
            </div>
            {!isReadOnlyMode && (
              <button
                type="button"
                onClick={() => navigate('/hod/pending-approvals')}
                className="text-xs font-bold text-[#107b70] hover:underline cursor-pointer"
              >
                All approvals &rarr;
              </button>
            )}
          </div>

          {pendingTeachers.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-400">
              No pending faculty approvals.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {pendingTeachers.slice(0, 5).map((t) => {
                const name =
                  t.full_name ||
                  t.name ||
                  `${t.first_name || ''} ${t.last_name || ''}`.trim() ||
                  t.username ||
                  `Faculty #${t.id}`;
                const busy = actionBusyId === `teacher-${t.id}`;
                return (
                  <div
                    key={t.id}
                    className="py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">{name}</p>
                      <p className="text-[11px] text-slate-400 truncate">
                        {t.designation || 'Faculty'} · {t.email || 'Department of English'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isReadOnlyMode ? (
                        <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-bold text-[10.5px]">
                          Pending HOD Review
                        </span>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleApproveTeacher(t.id)}
                            className="px-2.5 py-1 rounded-lg bg-[#085447] hover:bg-[#064237] text-white font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <Check className="w-3 h-3" />
                            <span>Approve</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleRejectTeacher(t.id)}
                            className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-rose-50 text-slate-600 hover:text-rose-700 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-2xs space-y-3">
          <div className="border-b border-slate-100 pb-2.5">
            <h2 className="text-sm font-black text-slate-900">
              Department Sharing Approvals
            </h2>
            <p className="text-[11px] text-slate-400">
              Approve or decline shared English faculty requested by other departments
            </p>
          </div>

          {crossDeptRequests.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-400">
              No pending cross-department sharing requests.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {crossDeptRequests.slice(0, 5).map((req) => {
                const busy = actionBusyId === `cross-${req.id}`;
                return (
                  <div
                    key={req.id}
                    className="py-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">
                        {req.teacher_name || 'Faculty'}
                      </p>
                      <p className="text-[10.5px] text-slate-500 truncate">
                        {req.requesting_department || req.requesting_department_name || 'Department'} ·{' '}
                        {req.subject_code ? `${req.subject_code} - ` : ''}{req.subject_name || 'English'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isReadOnlyMode ? (
                        <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-bold text-[10.5px]">
                          Pending HOD Review
                        </span>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleCrossDeptAction(req.id, 'APPROVE')}
                            className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-[#085447] border border-emerald-200 font-bold text-[11px] cursor-pointer disabled:opacity-50"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleCrossDeptAction(req.id, 'REJECT')}
                            className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-rose-50 text-slate-600 hover:text-rose-700 font-bold text-[11px] cursor-pointer disabled:opacity-50"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Stream Timetable + Counterpart Verification Box */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-2xs space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-2.5 border-b border-slate-100">
            <div>
              <h2 className="text-sm font-black text-slate-900">{streamLabel} Timetable</h2>
              <p className="text-[11px] text-slate-400">
                {WEEK_DAYS.find((d) => d.code === selectedDay)?.label} schedule
              </p>
            </div>

            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
              {WEEK_DAYS.map((d) => (
                <button
                  key={d.code}
                  type="button"
                  onClick={() => setSelectedDay(d.code)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    selectedDay === d.code
                      ? 'bg-[#085447] text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {d.short}
                </button>
              ))}
            </div>
          </div>

          {primaryDaySlots.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              <Clock className="w-5 h-5 text-slate-300 mx-auto mb-1" />
              No {streamLabel} slots scheduled on this day.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
              {primaryDaySlots.map((slot) => (
                <div
                  key={slot.id}
                  className="rounded-xl border border-emerald-200/90 bg-emerald-50/75 p-3 flex flex-col justify-between min-h-[108px]"
                >
                  <div className="flex items-center justify-between gap-1.5 flex-wrap">
                    <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-950 text-[9.5px] font-mono font-bold">
                      {slot.code || `P${slot.periodNum}`}
                    </span>
                    <span className="text-[9.5px] font-mono font-semibold text-emerald-900">
                      P{slot.periodNum} · {slot.timeRange}
                    </span>
                  </div>
                  <p className="text-xs font-bold text-slate-900 mt-1 line-clamp-2">
                    {slot.subject}
                  </p>
                  <div className="pt-1.5 mt-1.5 border-t border-emerald-200/70 flex items-center justify-between text-[10.5px] text-slate-700">
                    <span className="truncate font-medium">{slot.teacher}</span>
                    {slot.room && (
                      <span className="inline-flex items-center gap-0.5 font-mono font-bold text-emerald-900 shrink-0">
                        <MapPin className="w-2.5 h-2.5" />
                        {slot.room}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-2xs space-y-2.5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <div>
              <span className="text-[9.5px] font-extrabold uppercase tracking-wider text-[#107b70]">
                TIMETABLE CHECK BOX
              </span>
              <h3 className="text-xs font-black text-slate-900">
                {counterpartLabel} Timetable
              </h3>
            </div>
          </div>

          {counterpartDaySlots.length === 0 ? (
            <p className="py-6 text-center text-[11px] text-slate-400">
              No {counterpartLabel} periods on {selectedDay}.
            </p>
          ) : (
            <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
              {counterpartDaySlots.map((cSlot) => (
                <div
                  key={`verify-${cSlot.id}`}
                  className="p-2.5 rounded-xl bg-emerald-50/50 border border-emerald-200/70 text-[11px]"
                >
                  <div className="flex items-center justify-between font-mono text-[10px] font-bold text-emerald-900">
                    <span>
                      P{cSlot.periodNum} · {cSlot.timeRange}
                    </span>
                    <span>{cSlot.code}</span>
                  </div>
                  <p className="font-bold text-slate-800 truncate mt-0.5">{cSlot.subject}</p>
                  <p className="text-[10.5px] text-slate-600 truncate">{cSlot.teacher}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Students & Minor List Preview for Active Stream */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-2xs space-y-3">
        <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
          <div>
            <h2 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
              <GraduationCap className="w-4 h-4 text-[#107b70]" />
              <span>Students &amp; Minor Cohort ({streamLabel})</span>
            </h2>
            <p className="text-[11px] text-slate-400">
              Includes degree cohort students and students enrolled in {streamLabel} Minor / MDC / AEC papers with attendance
            </p>
          </div>
          {!isReadOnlyMode && (
            <button
              type="button"
              onClick={() => navigate('/hod/inter-dept-students')}
              className="text-xs font-bold text-[#107b70] hover:underline cursor-pointer"
            >
              Minor &amp; MDC Roster &rarr;
            </button>
          )}
        </div>

        {filteredStudentsForStream.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-400">
            No students enrolled for {streamLabel} or its Minor papers yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[640px]">
              <thead>
                <tr className="text-[10px] uppercase font-bold text-slate-400 border-b border-slate-100">
                  <th className="py-2 px-3">Student</th>
                  <th className="py-2 px-3">Class / Cohort</th>
                  <th className="py-2 px-3">Paper / Stream</th>
                  <th className="py-2 px-3">Attendance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredStudentsForStream.slice(0, 8).map((st, i) => (
                  <tr key={`${st.id}-${st.subject_code || i}`} className="hover:bg-slate-50/60">
                    <td className="py-2 px-3 font-bold text-slate-900">
                      {st.full_name || st.name || st.username || `Student #${i + 1}`}
                      {st.roll_number && (
                        <span className="ml-1.5 text-[10px] font-mono text-slate-400">
                          ({st.roll_number})
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-slate-600">
                      {st.class_name || st.className || st.course_name || '—'}
                    </td>
                    <td className="py-2 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          st.is_minor_or_elective
                            ? 'bg-teal-50 text-teal-800 border-teal-200'
                            : 'bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        {st.paper_type} · {st.subject_name || st.course_code}
                      </span>
                    </td>
                    <td className="py-2 px-3 font-mono font-bold text-emerald-800">
                      {st.attendance_percentage != null ? `${st.attendance_percentage}%` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Literature Stream Class Teacher Assignment (Scoped to Owned Streams Only) */}
      <LiteratureStreamView
        activeStream={activeStream}
        faculty={faculty}
        literatureBatches={literatureBatches}
        courses={courses}
        onAssigned={loadWorkspaceData}
        readOnly={isReadOnlyMode}
      />
    </div>
  );
}
