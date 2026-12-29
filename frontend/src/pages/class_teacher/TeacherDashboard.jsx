// frontend/src/pages/teacher/TeacherDashboard.jsx
import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Users,
  BookOpen,
  ArrowRight,
  RefreshCw,
  FileText,
  Pin,
  CheckSquare,
  Award,
  Clock,
  MapPin,
  KeyRound,
  Copy,
  Check,
  BookMarked
} from 'lucide-react';
import { teacherService } from '../../api/teacherService';
import apiClient from '../../api/client';
import { useAuth } from '../../context/AuthContext';

const WEEK_DAYS = [
  { code: 'MON', label: 'Monday', short: 'Mon' },
  { code: 'TUE', label: 'Tuesday', short: 'Tue' },
  { code: 'WED', label: 'Wednesday', short: 'Wed' },
  { code: 'THU', label: 'Thursday', short: 'Thu' },
  { code: 'FRI', label: 'Friday', short: 'Fri' }
];

export default function TeacherDashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [approvalsData, setApprovalsData] = useState(null);
  const [timetableSlots, setTimetableSlots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [assignedClassInfo, setAssignedClassInfo] = useState(null);
  const [joinCode, setJoinCode] = useState('');
  const [joinCodeUnavailable, setJoinCodeUnavailable] = useState(false);
  const [copied, setCopied] = useState(false);
  const [regeneratingCode, setRegeneratingCode] = useState(false);
  const assignedClassId = data?.class_summary?.class_id || assignedClassInfo?.classId || null;

  const getInitialDayCode = () => {
    const dayIndex = new Date().getDay();
    const map = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
    const current = map[dayIndex];
    return ['MON', 'TUE', 'WED', 'THU', 'FRI'].includes(current) ? current : 'MON';
  };

  const [selectedDay, setSelectedDay] = useState(getInitialDayCode());

  const handleCopyJoinCode = () => {
    if (!joinCode) return;
    navigator.clipboard.writeText(joinCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleRegenerateJoinCode = async () => {
    if (!assignedClassId && !joinCode) return;
    if (!window.confirm('Are you sure you want to regenerate the Class Join Code? Students must use the new code for self-registration.')) return;
    try {
      setRegeneratingCode(true);
      const res = await teacherService.regenerateClassJoinCode(
        assignedClassId ? { class_id: assignedClassId } : {}
      );
      if (res && res.join_code) {
        setJoinCode(res.join_code);
        setJoinCodeUnavailable(false);
        alert('Class Join Code regenerated successfully: ' + res.join_code);
      } else {
        setJoinCode('');
        setJoinCodeUnavailable(true);
        alert('No active class cohort assigned to your account.');
      }
    } catch (err) {
      console.error('Failed to regenerate code', err);
      alert(err?.response?.data?.detail || 'Could not regenerate join code. Please try again.');
    } finally {
      setRegeneratingCode(false);
    }
  };

  const fetchDashboardData = async () => {
    try {
      setLoading(true);
      setJoinCodeUnavailable(false);

      const [summaryRes, slotsRes, assignRes, appRes] = await Promise.allSettled([
        teacherService.getDashboardSummary(),
        teacherService.getClassTimetable
          ? teacherService.getClassTimetable({ scope: 'class_teacher' })
          : Promise.resolve([]),
        apiClient.get('/faculty/class-teacher-assignments/').catch(() => ({ data: [] })),
        teacherService.getPendingApprovals().catch(() => null)
      ]);

      if (appRes.status === 'fulfilled' && appRes.value) {
        setApprovalsData(appRes.value);
      }

      let resolvedSummaryClassId = null;
      let summaryPayload = null;
      if (summaryRes.status === 'fulfilled') {
        const payload = summaryRes.value?.class_summary !== undefined
          ? summaryRes.value
          : (summaryRes.value?.data || summaryRes.value);
        summaryPayload = payload?.class_summary || null;
        resolvedSummaryClassId = summaryPayload?.class_id || null;
        setData(payload);
      }

      if (slotsRes.status === 'fulfilled') {
        const rawSlots = Array.isArray(slotsRes.value) ? slotsRes.value : slotsRes.value?.results || [];
        setTimetableSlots(rawSlots);
      }

      let resolvedFallbackClassId = null;
      if (summaryPayload && (summaryPayload.active_semester || summaryPayload.semester_number)) {
        const semNum = summaryPayload.active_semester || summaryPayload.semester_number;
        const batchDisp = summaryPayload.admission_batch || summaryPayload.academic_year || '';
        const courseCode = summaryPayload.course_code || 'Cohort';
        setAssignedClassInfo({
          classId: resolvedSummaryClassId,
          className: `${courseCode} S${semNum} ${batchDisp ? `· ${batchDisp}` : ''}`.trim(),
          totalStudents: summaryPayload.total_students ?? 0,
          academicYear: batchDisp,
          semester: semNum,
        });
      } else if (assignRes.status === 'fulfilled') {
        const rawAssignments = assignRes.value?.data?.results || assignRes.value?.data || [];
        if (Array.isArray(rawAssignments) && rawAssignments.length > 0) {
          const targetIds = [
            user?.id,
            user?.user_id,
            user?.teacher_profile?.id,
            user?.profile_id
          ].filter(Boolean).map(id => String(id));

          const currentUsername = (user?.username || '').toLowerCase().trim();
          const currentUserFirstName = (user?.first_name || '').toLowerCase().trim();

          const myAssignments = rawAssignments.filter(a => {
            const facId = String(a.faculty_id || a.faculty || a.teacher_id || a.teacher || '');
            const facName = (a.faculty_name || a.teacher_name || '').toLowerCase();
            const matchesId = targetIds.length > 0 && targetIds.includes(facId);
            const matchesName = (currentUsername && facName.includes(currentUsername)) ||
                                (currentUserFirstName && facName.includes(currentUserFirstName));
            return matchesId || matchesName;
          });

          const enabledPool = myAssignments.filter((a) => a.is_active_semester === true);
          const pool = enabledPool.length > 0 ? enabledPool : myAssignments;
          const myAssignment =
            (resolvedSummaryClassId &&
              pool.find(a => String(a.academic_class) === String(resolvedSummaryClassId))) ||
            pool[0];

          if (myAssignment) {
            resolvedFallbackClassId = myAssignment.academic_class || myAssignment.class_id || null;
            const semNumber =
              myAssignment.effective_semester ||
              myAssignment.semester ||
              myAssignment.semester_number ||
              myAssignment.current_semester ||
              myAssignment.active_semester;
            const semDisplay = semNumber ? `S${semNumber}` : '';
            const batchDisplay = myAssignment.admission_batch || myAssignment.batch || myAssignment.academic_year_name || myAssignment.academic_year || '';
            const courseName = myAssignment.course_code || myAssignment.course_name || myAssignment.course || 'Cohort';

            let finalClassName = myAssignment.class_name || myAssignment.name || myAssignment.academic_class_name;
            if (semDisplay || batchDisplay) {
              finalClassName = `${courseName} ${semDisplay} ${batchDisplay ? `· ${batchDisplay}` : ''}`.trim();
            }

            setAssignedClassInfo({
              classId: resolvedFallbackClassId,
              className: finalClassName,
              totalStudents: myAssignment.student_count ?? myAssignment.total_students ?? myAssignment.students_count,
              academicYear: myAssignment.academic_year_name || myAssignment.academic_year,
              semester: semNumber
            });
          }
        }
      }

      const targetJoinClassId = resolvedSummaryClassId || resolvedFallbackClassId;
      if (targetJoinClassId) {
        const codeData = await teacherService
          .getClassJoinCode({ class_id: targetJoinClassId })
          .catch(() => null);
        if (codeData?.join_code) {
          setJoinCode(codeData.join_code);
          setJoinCodeUnavailable(false);
        } else {
          setJoinCode('');
          setJoinCodeUnavailable(true);
        }
      } else {
        setJoinCode('');
        setJoinCodeUnavailable(true);
      }
    } catch (err) {
      console.error('Failed to load dashboard metrics:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboardData();
  }, [user]);

  const {
    teacher_profile,
    class_summary,
    class_timetable: dashboardTimetable = [],
    pending_approvals = [],
    pinned_notice,
    recent_notices = []
  } = data || {};

  const combinedPendingItems = useMemo(() => {
    if (approvalsData) {
      const regItems = (approvalsData.registered_students || []).map((st) => ({
        id: `reg-${st.id}`,
        applicant_name: st.student_name,
        type: 'New Student Registration',
        date: st.submitted_on || 'Recent',
        category: 'REGISTERED_STUDENTS',
        subtext: st.email || st.application_id
      }));

      const leaveItems = (approvalsData.leave_requests || []).map((lv) => ({
        id: `leave-${lv.id}`,
        applicant_name: lv.student_name,
        type: `Leave (${lv.leave_dates})`,
        date: lv.submitted_on || 'Recent',
        category: 'LEAVE_REQUESTS'
      }));

      const courseItems = (approvalsData.pending_approvals || []).map((ap) => ({
        id: `app-${ap.id}`,
        applicant_name: ap.student_name,
        type: ap.request_type || 'Course Request',
        date: ap.submitted_on || 'Recent',
        category: 'PENDING_APPROVALS'
      }));

      return [...regItems, ...leaveItems, ...courseItems];
    }

    return pending_approvals.map((req) => ({
      ...req,
      category: 'PENDING_APPROVALS'
    }));
  }, [approvalsData, pending_approvals]);

  const totalPendingCount = combinedPendingItems.length;
  const registeredStudentsPendingCount = approvalsData?.counts?.registered_students ?? 0;

  const teacherFirstName = teacher_profile?.first_name || teacher_profile?.name?.split(' ')[0] || user?.first_name || 'Teacher';
  const teacherDisplayName = [
    teacher_profile?.designation,
    teacher_profile?.name || teacher_profile?.first_name || user?.first_name
  ].filter(Boolean).join(' ') || teacherFirstName;

  const assignedClassName =
    class_summary?.class_name ||
    assignedClassInfo?.className ||
    'Assigned Class';

  const totalStudentsCount = class_summary?.total_students ?? assignedClassInfo?.totalStudents ?? 0;
  const departmentName = teacher_profile?.department || teacher_profile?.department_name || user?.department_name || '';
  const academicYear = class_summary?.academic_year || assignedClassInfo?.academicYear || '';

  const monthlyPct = class_summary?.monthly_attendance_percentage ?? 0;
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - ((monthlyPct || 0) / 100) * circumference;

  const parsedSlots = useMemo(() => {
    if (timetableSlots.length > 0) {
      return timetableSlots.map(s => {
        const p = s.period_detail || s.period || {};
        const day = (p.day_of_week || s.day_of_week || '').toUpperCase();
        const periodNum = p.period_number || s.period_number || 1;
        const startTime = (p.start_time || s.start_time || '').slice(0, 5);
        const endTime = (p.end_time || s.end_time || '').slice(0, 5);
        const timeFormatted = startTime && endTime ? `${startTime}–${endTime}` : `Period ${periodNum}`;
        const subName = s.subject_name || s.teacher_assignment_detail?.subject_name || s.subject?.name || 'Subject';
        const subCode = s.subject_code || s.teacher_assignment_detail?.subject_code || s.subject?.code || '';
        const facultyName = s.teacher_name || s.teacher_assignment_detail?.teacher_name || 'Faculty Assigned';
        const roomName = s.classroom_number || s.classroom_detail?.room_number || s.room || '';

        return {
          id: s.id || `${day}-${periodNum}`,
          day,
          periodNum,
          time: timeFormatted,
          subject: subName,
          subject_code: subCode,
          faculty: facultyName,
          room: roomName
        };
      });
    }

    return dashboardTimetable.map((s, idx) => ({
      id: s.slot_id || idx,
      day: (s.day_of_week || getInitialDayCode()).toUpperCase(),
      periodNum: s.period_number || idx + 1,
      time: s.time || '',
      subject: s.subject || 'Subject',
      subject_code: s.subject_code || '',
      faculty: s.faculty || '',
      room: s.room || ''
    }));
  }, [timetableSlots, dashboardTimetable]);

  const activeDaySlots = useMemo(() => {
    return parsedSlots
      .filter(s => s.day === selectedDay)
      .sort((a, b) => a.periodNum - b.periodNum);
  }, [parsedSlots, selectedDay]);

  const activeDayObj = WEEK_DAYS.find(d => d.code === selectedDay) || WEEK_DAYS[0];
  const isTodayActive = getInitialDayCode() === selectedDay;

  if (loading) {
    return (
      <div className="py-24 sm:py-32 text-center text-xs text-slate-400 flex flex-col items-center justify-center gap-3 px-4">
        <RefreshCw className="w-6 h-6 animate-spin text-[#085447]" />
        <span>Loading Class Teacher Overview...</span>
      </div>
    );
  }

  return (
    <div className="w-full max-w-[1550px] mx-auto space-y-4 sm:space-y-5 pb-10 sm:pb-12 px-2 sm:px-4 lg:px-0 font-sans text-slate-800 overflow-x-hidden">

      {/* 1. Header Banner & Class Report */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-2xl font-black text-slate-900 tracking-tight capitalize leading-snug">
            Hello {teacherFirstName}, your class dashboard
          </h1>
          <p className="text-xs text-slate-500 mt-1 leading-relaxed">
            Good morning, <span className="capitalize">{teacherDisplayName}</span>.{' '}
            Here&apos;s what needs your attention in{' '}
            <strong className="text-slate-700 font-bold">{assignedClassName}</strong>.
          </p>
        </div>

        <button
          type="button"
          onClick={() => navigate('/teacher/students')}
          className="w-full sm:w-auto justify-center sm:justify-start flex items-center gap-1.5 px-4 py-2.5 sm:py-2 bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 active:bg-slate-100 text-xs font-semibold rounded-xl shadow-xs transition cursor-pointer shrink-0"
        >
          <FileText className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span>Class Roster & Report</span>
        </button>
      </div>

      {/* 2. Compact Quick Actions Bar (Top of Dashboard) */}
      <div className="bg-white rounded-xl px-3 sm:px-3.5 py-2.5 border border-slate-200/80 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[10.5px] font-extrabold text-teal-800 uppercase tracking-wider">
              Quick Actions
            </span>
            <span className="text-[11px] text-slate-400 font-medium hidden xl:inline">
              · Class Teacher Workflows
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:flex md:flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/teacher/attendance')}
              className="justify-center flex items-center gap-1.5 px-3 py-1.5 bg-teal-700 hover:bg-teal-800 active:bg-teal-900 text-white text-[11.5px] font-bold rounded-lg shadow-2xs transition cursor-pointer"
            >
              <CheckSquare className="w-3.5 h-3.5 shrink-0" />
              <span>Daily Attendance</span>
            </button>

            <button
              type="button"
              onClick={() => navigate('/teacher/students')}
              className="justify-center flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 hover:bg-teal-50/70 border border-slate-200/90 hover:border-teal-200 text-slate-700 hover:text-teal-900 text-[11.5px] font-semibold rounded-lg transition cursor-pointer"
            >
              <Users className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              <span className="truncate">Class Roster / Add Student</span>
            </button>

            <button
              type="button"
              onClick={() => navigate('/teacher/course-registration')}
              className="justify-center flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 hover:bg-teal-50/70 border border-slate-200/90 hover:border-teal-200 text-slate-700 hover:text-teal-900 text-[11.5px] font-semibold rounded-lg transition cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              <span className="truncate">Course Registration Audit</span>
            </button>

            <button
              type="button"
              onClick={() => navigate('/teacher/log-book')}
              className="justify-center flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 hover:bg-teal-50/70 border border-slate-200/90 hover:border-teal-200 text-slate-700 hover:text-teal-900 text-[11.5px] font-semibold rounded-lg transition cursor-pointer"
            >
              <BookMarked className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              <span className="truncate">Class Log Book</span>
            </button>

            <button
              type="button"
              onClick={() =>
                navigate(
                  registeredStudentsPendingCount > 0
                    ? '/teacher/approvals?tab=REGISTERED_STUDENTS'
                    : '/teacher/approvals'
                )
              }
              className="justify-center flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 hover:bg-teal-50/70 border border-slate-200/90 hover:border-teal-200 text-slate-700 hover:text-teal-900 text-[11.5px] font-semibold rounded-lg transition cursor-pointer"
            >
              <Award className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span className="truncate">Leave / Approval Requests</span>
              {totalPendingCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-900 text-[10px] font-extrabold">
                  {totalPendingCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Class Join Code Card */}
      <div className="bg-gradient-to-r from-[#0D5C46] via-[#094A38] to-[#063326] rounded-2xl p-4 sm:p-5 text-white shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4 border border-emerald-900/40">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-white/15 backdrop-blur-md border border-white/20 flex items-center justify-center shrink-0 shadow-inner">
            <KeyRound className="w-5 h-5 sm:w-6 sm:h-6 text-emerald-200" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-200 bg-white/15 px-2 py-0.5 rounded-md backdrop-blur-xs">
                CLASS JOIN CODE
              </span>
              <span className="text-xs text-emerald-100/90 font-medium truncate">
                {assignedClassName} · {academicYear}
              </span>
            </div>
            <div className="flex items-center gap-2.5 sm:gap-3 mt-1.5 flex-wrap">
              <span className="text-xl sm:text-3xl font-black font-mono tracking-wider text-white select-all">
                {joinCode || (loading ? 'Loading...' : joinCodeUnavailable ? 'Not assigned' : '—')}
              </span>
              <button
                type="button"
                onClick={handleCopyJoinCode}
                disabled={!joinCode}
                className="px-3 py-1.5 bg-white/20 hover:bg-white/30 text-white rounded-lg text-xs font-bold transition flex items-center gap-1.5 backdrop-blur-sm cursor-pointer shadow-xs active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
                title="Copy Join Code to Clipboard"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied!' : 'Copy Code'}</span>
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-2.5 w-full md:w-auto">
          <button
            type="button"
            onClick={handleRegenerateJoinCode}
            disabled={regeneratingCode || (!assignedClassId && !joinCode)}
            className="justify-center px-3.5 py-2 bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-semibold rounded-xl transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed active:scale-95 shadow-xs"
            title="Generate a fresh unique join code for your cohort"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${regeneratingCode ? 'animate-spin' : ''}`} />
            <span>Regenerate Code</span>
          </button>
          <button
            type="button"
            onClick={() =>
              navigate(
                registeredStudentsPendingCount > 0
                  ? '/teacher/approvals?tab=REGISTERED_STUDENTS'
                  : '/teacher/approvals'
              )
            }
            className="justify-center px-3.5 py-2 bg-white text-[#0D5C46] hover:bg-emerald-50 text-xs font-bold rounded-xl transition shadow-sm flex items-center gap-2 cursor-pointer active:scale-95"
          >
            <span>Pending Approvals</span>
            <span className="px-1.5 min-w-[20px] h-5 rounded-full bg-[#0D5C46] text-white text-[10px] flex items-center justify-center font-bold">
              {totalPendingCount}
            </span>
          </button>
        </div>
      </div>

      {/* 2. Four Primary Stat Cards */}
      <div className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-xs flex flex-col justify-between min-w-0">
          <div className="text-[11px] font-semibold text-slate-500 truncate">Total Students</div>
          <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-1.5 sm:mt-2">
            {totalStudentsCount}
          </div>
          <div className="text-[10px] sm:text-[11px] text-slate-400 font-medium mt-2.5 sm:mt-3 truncate min-h-[16px]">
            {assignedClassName}
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-xs flex flex-col justify-between min-w-0">
          <div className="text-[11px] font-semibold text-slate-500 truncate">Present Students</div>
          <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-1.5 sm:mt-2">
            {String(class_summary?.present_today ?? 0).padStart(2, '0')}
          </div>
          <div className="text-[10px] sm:text-[11px] text-slate-400 font-medium mt-2.5 sm:mt-3 truncate">
            {class_summary?.attendance_recorded_today ? (
              <span className="text-emerald-700 font-semibold">{class_summary?.today_attendance_percentage}% present today</span>
            ) : (
              <span className="text-slate-400 font-normal">Attendance not marked</span>
            )}
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-xs flex flex-col justify-between min-w-0">
          <div className="text-[11px] font-semibold text-slate-500 truncate">Absent Students</div>
          <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-1.5 sm:mt-2">
            {String(class_summary?.absent_today ?? 0).padStart(2, '0')}
          </div>
          <div className="text-[10px] sm:text-[11px] text-slate-400 font-medium mt-2.5 sm:mt-3 truncate">
            <span>{approvalsData?.counts?.leave_requests ?? class_summary?.leave_requests_today ?? 0} leave requests</span>
          </div>
        </div>

        <div
          onClick={() =>
            navigate(
              registeredStudentsPendingCount > 0
                ? '/teacher/approvals?tab=REGISTERED_STUDENTS'
                : '/teacher/approvals'
            )
          }
          className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-xs flex flex-col justify-between min-w-0 cursor-pointer hover:border-teal-600/40 transition"
        >
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] font-semibold text-slate-500 truncate">Pending Actions</span>
            {registeredStudentsPendingCount > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[9px] font-extrabold shrink-0">
                {registeredStudentsPendingCount} New Student{registeredStudentsPendingCount > 1 ? 's' : ''}
              </span>
            )}
          </div>
          <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-1.5 sm:mt-2">
            {String(totalPendingCount).padStart(2, '0')}
          </div>
          <div className="text-[10px] sm:text-[11px] text-slate-400 font-medium mt-2.5 sm:mt-3 truncate">
            {registeredStudentsPendingCount > 0
              ? `${registeredStudentsPendingCount} registration${registeredStudentsPendingCount > 1 ? 's' : ''} awaiting approval`
              : 'Awaiting your approval'}
          </div>
        </div>
      </div>

      {/* 3. Middle Triple Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">

        {/* Notice Board */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-xs flex flex-col justify-between min-w-0">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 truncate">Notice Board</h3>
                <p className="text-[11px] text-slate-400 truncate">Latest updates for your class</p>
              </div>
              <Pin className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            </div>

            {pinned_notice ? (
              <div className="mt-4 p-3.5 sm:p-4 rounded-xl bg-teal-50/50 border border-teal-100">
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  <span className="text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-teal-100 text-teal-800">
                    Pinned
                  </span>
                  <span className="text-[9px] font-semibold text-teal-700">
                    {pinned_notice.category || 'Academic'}
                  </span>
                </div>
                <h4 className="text-xs font-bold text-slate-800">{pinned_notice.title}</h4>
                <p className="text-[11px] text-slate-600 mt-1 line-clamp-2 leading-relaxed">
                  {pinned_notice.message}
                </p>
                <div className="text-[10px] text-slate-400 font-medium mt-3">
                  Published {pinned_notice.date}
                </div>
              </div>
            ) : (
              <div className="py-10 sm:py-12 text-center text-xs text-slate-400">
                No active announcements for your class cohort.
              </div>
            )}
          </div>

          <div className="pt-4 mt-2">
            <button
              type="button"
              onClick={() => navigate('/teacher/notices')}
              className="text-xs font-bold text-teal-700 hover:text-teal-800 inline-flex items-center gap-1 transition cursor-pointer"
            >
              View notices <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Attendance Overview */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-xs flex flex-col justify-between min-w-0">
          <div>
            <div className="pb-3 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900">Attendance Overview</h3>
              <p className="text-[11px] text-slate-400 truncate">
                {new Date().toLocaleString('en-GB', { month: 'long', year: 'numeric' })} · Class average
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-center sm:items-center gap-4 sm:gap-6 mt-5">
              <div className="relative w-24 h-24 flex items-center justify-center shrink-0">
                <svg className="w-full h-full transform -rotate-90" viewBox="0 0 80 80">
                  <circle
                    cx="40"
                    cy="40"
                    r={radius}
                    stroke="#e2e8f0"
                    strokeWidth="7"
                    fill="transparent"
                  />
                  <circle
                    cx="40"
                    cy="40"
                    r={radius}
                    stroke="#0d8276"
                    strokeWidth="7"
                    strokeDasharray={circumference}
                    strokeDashoffset={strokeDashoffset}
                    strokeLinecap="round"
                    fill="transparent"
                    className="transition-all duration-700"
                  />
                </svg>
                <div className="absolute flex flex-col items-center">
                  <span className="text-sm font-black text-slate-800">{monthlyPct}%</span>
                  <span className="text-[8px] text-slate-400 font-medium uppercase tracking-tight">monthly avg</span>
                </div>
              </div>

              <div className="space-y-1.5 text-xs text-center sm:text-left w-full sm:w-auto">
                <div>
                  <span className="font-bold text-slate-900">Today: </span>
                  <span className="font-semibold text-slate-700">
                    {class_summary?.attendance_recorded_today ? `${class_summary?.today_attendance_percentage}%` : 'Not recorded'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-3 gap-y-1 sm:block sm:space-y-1.5">
                  <div className="text-[11px] text-emerald-700 font-medium">
                    {class_summary?.present_today ?? 0} present
                  </div>
                  {class_summary?.late_today > 0 && (
                    <div className="text-[11px] text-amber-600 font-medium">
                      {class_summary.late_today} late arrival{class_summary.late_today > 1 ? 's' : ''}
                    </div>
                  )}
                  <div className="text-[11px] text-rose-600 font-medium">
                    {class_summary?.absent_today ?? 0} absent
                  </div>
                </div>
                <div className="text-[10px] text-slate-400 pt-0.5">
                  Minimum required: 75%
                </div>
              </div>
            </div>

            <div className="mt-3 pt-3 border-t border-slate-100 space-y-1.5">
              <div className="flex items-center justify-between text-[10px] font-bold text-amber-800 uppercase tracking-wider">
                <span>Today&apos;s Late Arrivals ({(class_summary?.late_comers_today || []).length})</span>
                <button
                  type="button"
                  onClick={() => navigate('/teacher/late-movement')}
                  className="text-[10px] font-bold text-teal-700 hover:underline normal-case cursor-pointer"
                >
                  Late &amp; Movement →
                </button>
              </div>
              {class_summary?.late_comers_today && class_summary.late_comers_today.length > 0 ? (
                <div className="space-y-1 max-h-24 overflow-y-auto">
                  {class_summary.late_comers_today.map(lc => (
                    <div key={lc.id} className="flex items-center justify-between gap-2 text-[11px] text-slate-700 bg-emerald-50/50 border border-emerald-200/80 px-2.5 py-1.5 rounded-lg">
                      <div className="flex flex-col truncate min-w-0">
                        <span className="font-semibold truncate text-slate-800">{lc.student_name}</span>
                        {lc.cohort_display && (
                          <span className="text-[9px] text-slate-400 truncate">{lc.cohort_display}</span>
                        )}
                      </div>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-white text-emerald-800 border border-emerald-300 shadow-2xs shrink-0 whitespace-nowrap">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                        <span>Present</span>
                        <span className="text-amber-700 font-semibold">(Late · {lc.arrival_time})</span>
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[11px] text-slate-400 italic">No students marked late today.</div>
              )}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 mt-4 text-[11px] text-slate-500 font-medium">
            <span>Regular attendance tracking active for this cohort.</span>
          </div>
        </div>

        {/* Pending Approvals */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-xs flex flex-col justify-between md:col-span-2 lg:col-span-1 min-w-0">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-bold text-slate-900 truncate">Pending Approvals</h3>
                  {totalPendingCount > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-extrabold">
                      {totalPendingCount}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-400 truncate">
                  {totalPendingCount} request{totalPendingCount !== 1 ? 's' : ''} awaiting a decision
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  navigate(
                    registeredStudentsPendingCount > 0
                      ? '/teacher/approvals?tab=REGISTERED_STUDENTS'
                      : '/teacher/approvals'
                  )
                }
                className="text-xs font-bold text-teal-700 hover:text-teal-800 transition cursor-pointer shrink-0"
              >
                View all &rarr;
              </button>
            </div>

            <div className="divide-y divide-slate-100 mt-1 max-h-64 overflow-y-auto">
              {combinedPendingItems.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  No pending student requests.
                </div>
              ) : (
                combinedPendingItems.slice(0, 6).map((req) => (
                  <div key={req.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-slate-800 truncate">{req.applicant_name}</span>
                        {req.category === 'REGISTERED_STUDENTS' && (
                          <span className="px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[9px] font-bold shrink-0">
                            New Student
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {req.type} &middot; {req.date}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate(`/teacher/approvals?tab=${req.category || 'HUB'}`)}
                      className="px-3 py-1.5 bg-white hover:bg-teal-50 text-teal-800 border border-slate-200 hover:border-teal-300 text-xs font-semibold rounded-lg shadow-2xs transition cursor-pointer shrink-0"
                    >
                      Review
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="pt-2 text-[10px] text-slate-400">
            Authorizations restricted to assigned class cohort.
          </div>
        </div>

      </div>

      {/* 4. Bottom Grid: Daily Interactive Timetable */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-5">

        {/* Class Timetable */}
        <div className="lg:col-span-2 bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-xs flex flex-col justify-between min-w-0">
          <div className="min-w-0">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-slate-100 gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900">Class Timetable</h3>
                <p className="text-[11px] text-slate-400 truncate">
                  {assignedClassName} &middot; {activeDayObj.label} ({activeDaySlots.length} periods)
                </p>
              </div>

              <div className="grid grid-cols-5 sm:flex items-center gap-1 bg-slate-100 p-1 rounded-xl w-full sm:w-auto shrink-0">
                {WEEK_DAYS.map(day => {
                  const isActive = selectedDay === day.code;
                  return (
                    <button
                      key={day.code}
                      type="button"
                      onClick={() => setSelectedDay(day.code)}
                      className={`px-2.5 sm:px-3 py-1.5 sm:py-1 text-xs font-bold rounded-lg transition-all cursor-pointer relative text-center whitespace-nowrap ${
                        isActive
                          ? 'bg-teal-700 text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                      }`}
                    >
                      {day.short}
                      {getInitialDayCode() === day.code && (
                        <span className={`w-1.5 h-1.5 rounded-full absolute top-1 right-1 ${isActive ? 'bg-amber-300' : 'bg-teal-600'}`} />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {activeDaySlots.length === 0 ? (
              <div className="py-12 sm:py-14 text-center text-xs text-slate-400 space-y-1 px-2">
                <Clock className="w-6 h-6 text-slate-300 mx-auto" />
                <p className="font-bold text-slate-600">No lectures scheduled on {activeDayObj.label}.</p>
                <p className="text-[11px]">Timetable slots configured by HOD will automatically reflect here.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5 gap-2.5 mt-3">
                {activeDaySlots.map((slot) => (
                  <div
                    key={slot.id}
                    className="rounded-xl border border-emerald-200/90 bg-emerald-50/75 p-3 flex flex-col justify-between min-h-[126px] min-w-0 overflow-hidden shadow-2xs"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center justify-between gap-1.5 flex-wrap">
                        <span className="px-1.5 py-0.5 rounded border border-emerald-200 bg-emerald-100/80 text-emerald-950 text-[9.5px] font-mono font-bold leading-tight truncate max-w-[115px]">
                          {slot.subject_code || `P${slot.periodNum}`}
                        </span>
                        <span className="text-[9.5px] font-mono font-semibold text-emerald-900/85 leading-tight whitespace-nowrap">
                          P{slot.periodNum} · {slot.time}
                        </span>
                      </div>
                      <p className="text-xs font-bold text-slate-900 leading-snug line-clamp-2 pt-0.5 break-words">
                        {slot.subject}
                      </p>
                    </div>

                    <div className="pt-2 mt-2 border-t border-emerald-200/70 space-y-0.5 text-[10.5px] text-slate-700 min-w-0">
                      {slot.faculty && (
                        <p className="font-medium truncate">{slot.faculty}</p>
                      )}
                      {slot.room && (
                        <span className="inline-flex items-center gap-1 text-[9.5px] font-mono font-bold text-emerald-900 truncate max-w-full">
                          <MapPin className="w-2.5 h-2.5 text-emerald-700 shrink-0" />
                          <span className="truncate">{slot.room}</span>
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-100 mt-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs">
            <span className="text-[11px] text-slate-400">
              {isTodayActive ? '● Showing live schedule for today' : `Viewing ${activeDayObj.label} schedule`}
            </span>
            <button
              type="button"
              onClick={() => navigate('/teacher/timetable')}
              className="font-bold text-teal-700 hover:text-teal-800 inline-flex items-center gap-1 cursor-pointer"
            >
              Full Weekly Timetable &rarr;
            </button>
          </div>
        </div>

        {/* Recent Notices */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-xs flex flex-col justify-between min-w-0">
          <div>
            <div className="pb-3 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900">Recent Notices</h3>
              <p className="text-[11px] text-slate-400">Published updates · newest first</p>
            </div>

            <div className="divide-y divide-slate-100 mt-2">
              {recent_notices.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  No notices published.
                </div>
              ) : (
                recent_notices.map((n) => (
                  <div key={n.id} className="py-3 flex items-start gap-3">
                    <span className="p-2 rounded-lg bg-teal-50 text-teal-700 mt-0.5 shrink-0">
                      <BookOpen className="w-3.5 h-3.5" />
                    </span>
                    <div className="min-w-0">
                      <h4 className="text-xs font-bold text-slate-800 truncate">{n.title}</h4>
                      <p className="text-[11px] text-slate-400 mt-0.5">{n.date}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

      </div>

      {/* Footer Line */}
      <div className="pt-2 border-t border-slate-200/60 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2 text-[11px] text-slate-400">
        <div className="truncate">
          CHMM College{departmentName ? ` · Department of ${departmentName}` : ''}{assignedClassName ? ` · ${assignedClassName}` : ''}
        </div>
        {academicYear && (
          <div className="shrink-0">
            Academic year {academicYear}
          </div>
        )}
      </div>

    </div>
  );
}