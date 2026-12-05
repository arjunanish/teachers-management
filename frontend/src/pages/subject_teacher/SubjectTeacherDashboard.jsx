import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Users,
  BookOpen,
  Percent,
  Clock,
  Calendar,
  Bell,
  FileText,
  RefreshCw,
  Loader2,
  MapPin,
  ArrowRight,
  GraduationCap,
} from 'lucide-react';
import { subjectTeacherService } from '../../api/subjectTeacher';
import { WEEK_DAYS, getSlotTone } from '../../components/timetable/SquareTimetableGrid';

export default function SubjectTeacherDashboard() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [dashboard, setDashboard] = useState(null);
  const [selectedScheduleDay, setSelectedScheduleDay] = useState('');

  const loadDashboard = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const data = await subjectTeacherService.getDashboardData();
      setDashboard(data);
    } catch (err) {
      console.error('Failed to load subject teacher dashboard:', err);
      setError(
        err?.response?.data?.detail ||
          err?.message ||
          'Unable to load subject teacher dashboard.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  if (loading && !dashboard) {
    return (
      <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-600">
        <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
        <span className="text-xs font-semibold">Loading Dashboard...</span>
      </div>
    );
  }

  if (error && !dashboard) {
    return (
      <div className="bg-white rounded-xl border border-rose-200 p-5 text-center space-y-2.5 max-w-md mx-auto my-8">
        <p className="text-xs font-bold text-rose-700">{error}</p>
        <button
          type="button"
          onClick={loadDashboard}
          className="px-3.5 py-1.5 rounded-lg bg-[#085447] text-white text-xs font-semibold cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const teacher = dashboard?.teacher || {};
  const kpis = dashboard?.kpis || {};
  const mySubjectsClasses = Array.isArray(dashboard?.my_subjects_classes)
    ? dashboard.my_subjects_classes
    : [];
  const upcomingClasses = Array.isArray(dashboard?.upcoming_classes)
    ? dashboard.upcoming_classes
    : [];
  const performance = Array.isArray(dashboard?.performance)
    ? dashboard.performance
    : [];
  const recentActivity = Array.isArray(dashboard?.recent_activity)
    ? dashboard.recent_activity
    : [];
  const pendingApprovals = Array.isArray(dashboard?.pending_approvals)
    ? dashboard.pending_approvals
    : [];
  const leaveRequests = Array.isArray(dashboard?.student_leave_requests)
    ? dashboard.student_leave_requests
    : [];
  const notices = Array.isArray(dashboard?.notices) ? dashboard.notices : [];
  const workingHours = dashboard?.working_hours || {};
  const activeLeaves = Array.isArray(dashboard?.active_leaves)
    ? dashboard.active_leaves
    : [];
  const substitutionAlerts = Array.isArray(dashboard?.substitution_alerts)
    ? dashboard.substitution_alerts
    : [];
  const todayTimetable = dashboard?.today_timetable || {};
  const weeklyTimetable = Array.isArray(dashboard?.weekly_timetable) ? dashboard.weekly_timetable : [];
  const todaySlots = Array.isArray(todayTimetable?.slots) ? todayTimetable.slots : [];
  const activeScheduleDay = selectedScheduleDay || todayTimetable?.day_code || 'MON';
  const displayedDaySlots = (
    weeklyTimetable.length > 0
      ? weeklyTimetable.filter((sl) => String(sl.day_of_week).toUpperCase() === String(activeScheduleDay).toUpperCase())
      : todaySlots
  ).sort((a, b) => (a.period_number || 0) - (b.period_number || 0));

  return (
    <div className="space-y-3 text-slate-800">
      {/* Top Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          {teacher.department_name && (
            <p className="text-[11px] font-semibold text-slate-500">
              {teacher.department_name}
            </p>
          )}
          <h1 className="text-lg font-bold text-slate-900 leading-tight">Dashboard</h1>
        </div>

        <div className="flex items-center gap-2">
          {teacher.name && (
            <span className="px-2.5 py-1 rounded-md bg-white border border-slate-200 text-xs font-semibold text-slate-800">
              {teacher.name}
            </span>
          )}
          {teacher.academic_year && (
            <span className="px-2.5 py-1 rounded-md bg-white border border-slate-200 text-xs font-semibold text-slate-700">
              {teacher.academic_year}
            </span>
          )}
          <button
            type="button"
            onClick={loadDashboard}
            className="p-1.5 rounded-md bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
            title="Refresh"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Row 1: 4 Compact KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200/90 p-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-2">
            <span className="w-7 h-7 rounded-lg bg-teal-50 text-[#085447] flex items-center justify-center">
              <Users className="w-3.5 h-3.5" />
            </span>
            <span className="text-[11px] font-semibold text-slate-500">Total Students</span>
          </div>
          <p className="text-2xl font-bold text-slate-900 leading-none">
            {kpis.total_students ?? 0}
          </p>
          <p className="text-[11px] font-medium text-slate-500 mt-1">
            Total students across assigned subjects
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/90 p-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-2">
            <span className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
              <BookOpen className="w-3.5 h-3.5" />
            </span>
            <span className="text-[11px] font-semibold text-slate-500">My Subjects</span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl font-bold text-slate-900 leading-none">
              {kpis.assigned_subjects_count ?? mySubjectsClasses.length}
            </span>
            <span className="text-[11px] font-semibold text-slate-600">Assigned Subjects</span>
          </div>
          <div className="text-[11px] font-medium text-slate-700 mt-1 space-y-0.5 max-h-10 overflow-y-auto">
            {mySubjectsClasses.length > 0 ? (
              mySubjectsClasses.map((s) => (
                <p key={s.assignment_id} className="truncate">
                  {s.subject_name}
                </p>
              ))
            ) : (
              <p className="text-slate-400">No subjects assigned</p>
            )}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/90 p-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-2">
            <span className="w-7 h-7 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center">
              <Percent className="w-3.5 h-3.5" />
            </span>
            <span className="text-[11px] font-semibold text-slate-500">Avg. Attendance</span>
          </div>
          <p className="text-2xl font-bold text-slate-900 leading-none">
            {kpis.avg_attendance ?? 0}%
          </p>
          <p className="text-[11px] font-medium text-slate-500 mt-1">My overall average</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/90 p-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-2">
            <span className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
              <Clock className="w-3.5 h-3.5" />
            </span>
            <span className="text-[11px] font-semibold text-slate-500">Working Hours</span>
          </div>
          <p className="text-2xl font-bold text-slate-900 leading-none">
            {workingHours.total_weekly_hours ?? kpis.weekly_working_hours ?? 0} hrs
          </p>
          <p className="text-[11px] font-medium text-slate-500 mt-1">
            {workingHours.base_weekly_periods ?? 0} regular + {workingHours.substituted_periods ?? 0} substitute period(s)
          </p>
        </div>
      </div>

      {activeLeaves.length > 0 && (
        <div className="bg-amber-50/90 border border-amber-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
          <div className="font-semibold">
            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-bold text-[10px] mr-2">
              Leave Active Today
            </span>
            Approved {activeLeaves[0].leave_type_label} ({activeLeaves[0].from_date} to{' '}
            {activeLeaves[0].to_date}) — Attendance marking is locked for your classes today.
          </div>
        </div>
      )}

      {substitutionAlerts.length > 0 && (
        <div className="bg-amber-50/80 border border-amber-200 rounded-xl p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold text-amber-900 flex items-center gap-1.5">
              <Bell className="w-3.5 h-3.5 text-amber-700" />
              Assigned Substitute Duty ({substitutionAlerts.length})
            </span>
            <button
              type="button"
              onClick={() => navigate('/subject-teacher/timetable')}
              className="text-[11px] font-bold text-[#085447] hover:underline cursor-pointer"
            >
              Open Timetable &rarr;
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {substitutionAlerts.map((sa) => (
              <div
                key={sa.id}
                className="px-3 py-1.5 rounded-lg bg-white border border-amber-200/90 text-[11px] font-semibold text-slate-800"
              >
                <span className="font-mono font-bold text-amber-900">{sa.date} · P{sa.period}</span>
                {sa.class_name ? ` · ${sa.class_name}` : ''}
                {sa.subject_name ? ` (${sa.subject_name})` : ''}
                {sa.original_teacher_name ? ` · For ${sa.original_teacher_name}` : ''}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Row 2: 3 Columns — My Subjects & Classes | Upcoming Classes (Today) | My Performance */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="bg-white rounded-xl border border-slate-200/90 p-3.5">
          <div className="flex items-center justify-between mb-2.5">
            <h2 className="text-sm font-bold text-slate-900">My Subjects &amp; Classes</h2>
            <span className="text-[11px] font-bold text-[#085447]">
              {mySubjectsClasses.length}
            </span>
          </div>

          {mySubjectsClasses.length === 0 ? (
            <p className="text-xs font-medium text-slate-400 py-6 text-center">
              No subject allocations.
            </p>
          ) : (
            <div className="space-y-2 max-h-[145px] overflow-y-auto pr-0.5">
              {mySubjectsClasses.map((item) => (
                <div
                  key={item.assignment_id}
                  onClick={() =>
                    navigate(`/subject-teacher/students?assignment=${item.assignment_id}`)
                  }
                  className="flex items-center justify-between gap-2 py-1 border-b border-slate-100 last:border-b-0 hover:bg-slate-50 px-1 rounded cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 truncate">
                      {item.class_label} | {item.subject_name}
                    </p>
                    <p className="text-[11px] font-medium text-slate-500">
                      {item.enrolled_students} students
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white rounded-xl border border-slate-200/90 p-3.5">
          <div className="flex items-center justify-between mb-2.5">
            <h2 className="text-sm font-bold text-slate-900">Upcoming Classes (Today)</h2>
            <Calendar className="w-3.5 h-3.5 text-slate-500" />
          </div>

          {upcomingClasses.length === 0 ? (
            <p className="text-xs font-medium text-slate-400 py-6 text-center">
              No classes scheduled today.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-[145px] overflow-y-auto pr-0.5">
              {upcomingClasses.map((cls, idx) => (
                <p
                  key={cls.slot_id || idx}
                  className="text-xs font-medium text-slate-800 truncate py-1 border-b border-slate-100 last:border-b-0"
                >
                  <span className="font-bold text-slate-900">{idx + 1}.</span> {cls.time_range} ·{' '}
                  {cls.class_label} |{' '}
                  <span className="font-bold text-slate-900">{cls.subject_name}</span>
                  {cls.room ? ` (${cls.room})` : ''}
                </p>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white rounded-xl border border-slate-200/90 p-3.5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2.5">
              <h2 className="text-sm font-bold text-slate-900">My Performance (Avg. Att.)</h2>
            </div>

            {performance.length === 0 ? (
              <p className="text-xs font-medium text-slate-400 py-6 text-center">
                No attendance records yet.
              </p>
            ) : (
              <div className="space-y-2 max-h-[115px] overflow-y-auto pr-0.5">
                {performance.map((perf) => (
                  <div key={perf.assignment_id} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-800 truncate pr-2">
                        {perf.subject_name}
                      </span>
                      <span className="font-bold text-slate-900 shrink-0">
                        {perf.attendance_percentage}%
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full bg-[#137a6b] rounded-full"
                        style={{
                          width: `${Math.min(100, Math.max(0, perf.attendance_percentage || 0))}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <p className="text-[11px] font-semibold text-slate-600 mt-2 pt-1.5 border-t border-slate-100">
            My overall average is{' '}
            <span className="font-bold text-slate-900">{kpis.avg_attendance ?? 0}%</span>
          </p>
        </div>
      </div>

      {/* Row 3: 3 Columns — Recent activity | Pending Approvals | Student Leave Requests */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="bg-white rounded-xl border border-slate-200/90 p-3.5">
          <div className="flex items-center justify-between mb-2.5">
            <h2 className="text-sm font-bold text-slate-900">Recent activity</h2>
            <Bell className="w-3.5 h-3.5 text-slate-500" />
          </div>

          {recentActivity.length === 0 ? (
            <p className="text-xs font-medium text-slate-400 py-5 text-center">
              No recent activity.
            </p>
          ) : (
            <div className="space-y-2 max-h-[135px] overflow-y-auto pr-0.5">
              {recentActivity.map((act) => (
                <div key={act.id} className="flex items-start gap-2">
                  <span className="w-6 h-6 rounded-md bg-slate-100 text-slate-700 flex items-center justify-center shrink-0 mt-0.5">
                    <FileText className="w-3 h-3" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 truncate">{act.title}</p>
                    <p className="text-[11px] font-medium text-slate-500 truncate">
                      {act.subtitle}
                      {act.date ? ` · ${act.date}` : ''}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white rounded-xl border border-slate-200/90 p-3.5">
          <div className="flex items-center justify-between mb-2.5">
            <h2 className="text-sm font-bold text-slate-900">
              {pendingApprovals.length > 0
                ? 'Pending Approvals - My Actions'
                : 'No Pending Approvals - My Actions'}
            </h2>
            <button
              type="button"
              onClick={() => navigate('/subject-teacher/attendance')}
              className="text-[11px] font-bold text-[#085447] hover:underline cursor-pointer"
            >
              View all &rarr;
            </button>
          </div>

          {pendingApprovals.length === 0 ? (
            <p className="text-xs font-medium text-slate-400 py-5 text-center">
              No pending approvals.
            </p>
          ) : (
            <div className="overflow-x-auto max-h-[135px] overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[10px] font-bold uppercase text-slate-500">
                    <th className="py-1 pr-2">ITEM</th>
                    <th className="py-1 px-2">STUDENT</th>
                    <th className="py-1 pl-2 text-right">STATUS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pendingApprovals.map((item) => (
                    <tr key={item.id}>
                      <td className="py-1.5 pr-2 font-medium text-slate-700">
                        {item.leave_type || 'Leave'}
                      </td>
                      <td className="py-1.5 px-2 font-bold text-slate-900 truncate max-w-[100px]">
                        {item.student_name}
                      </td>
                      <td className="py-1.5 pl-2 text-right">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                          {item.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="bg-white rounded-xl border border-slate-200/90 p-3.5">
          <div className="flex items-center justify-between mb-2.5">
            <h2 className="text-sm font-bold text-slate-900">Student Leave Requests</h2>
          </div>

          {leaveRequests.length === 0 ? (
            <p className="text-xs font-medium text-slate-400 py-5 text-center">
              No leave requests.
            </p>
          ) : (
            <div className="overflow-x-auto max-h-[135px] overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[10px] font-bold uppercase text-slate-500">
                    <th className="py-1 pr-2">STUDENT</th>
                    <th className="py-1 px-2">CLASS</th>
                    <th className="py-1 pl-2 text-right">STATUS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {leaveRequests.map((lr) => (
                    <tr key={lr.id}>
                      <td className="py-1.5 pr-2 font-bold text-slate-900 truncate max-w-[100px]">
                        {lr.student_name}
                      </td>
                      <td className="py-1.5 px-2 font-semibold text-slate-600">{lr.class_label}</td>
                      <td className="py-1.5 pl-2 text-right">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            lr.status === 'APPROVED'
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : lr.status === 'REJECTED'
                              ? 'bg-rose-50 text-rose-800 border border-rose-200'
                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {lr.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Official & Department Notices Panel */}
      <div className="bg-white rounded-xl border border-slate-200/90 p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Official & Department Notices</h2>
            <p className="text-[11px] text-slate-500">
              Principal circulars, HOD updates, and announcements sent to you
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/subject-teacher/notices')}
            className="text-[11px] font-bold text-[#085447] hover:underline cursor-pointer"
          >
            Notices & Announce &rarr;
          </button>
        </div>

        {notices.length === 0 ? (
          <p className="text-xs font-medium text-slate-400 py-4 text-center">
            No active notices or announcements.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {notices.slice(0, 6).map((n) => (
              <div
                key={n.id}
                onClick={() => navigate('/subject-teacher/notices')}
                className="p-3 rounded-lg border border-slate-200/80 bg-slate-50/70 hover:bg-slate-50 transition cursor-pointer space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="px-1.5 py-0.5 rounded bg-teal-50 text-[#085447] text-[10px] font-bold">
                    {n.target_audience === 'COLLEGE_ALL' ? 'Principal / Official' : n.sender_name || 'Notice'}
                  </span>
                  <span className="text-[10px] font-medium text-slate-500 shrink-0">
                    {n.created_at_formatted || n.date}
                  </span>
                </div>
                <p className="text-xs font-bold text-slate-900 truncate">{n.title}</p>
                {n.message && (
                  <p className="text-[11px] text-slate-600 line-clamp-2">{n.message}</p>
                )}
                {n.due_date && (
                  <p className="text-[10px] font-semibold text-amber-700">
                    Due: {String(n.due_date).replace('T', ' ').slice(0, 16)}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Row 4: Live Square-Box Timetable (Strictly My Assigned Periods) */}
      <div className="bg-white rounded-xl border border-slate-200/90 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">My Teaching Schedule</h2>
            <p className="text-[11px] text-slate-500">
              Showing only periods assigned to you
              {activeScheduleDay ? ` · ${WEEK_DAYS.find((d) => d.code === activeScheduleDay)?.label || activeScheduleDay}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
              {WEEK_DAYS.slice(0, 5).map((d) => {
                const isSelected = activeScheduleDay === d.code;
                return (
                  <button
                    key={d.code}
                    type="button"
                    onClick={() => setSelectedScheduleDay(d.code)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition cursor-pointer ${
                      isSelected
                        ? 'bg-[#085447] text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
                    }`}
                  >
                    {d.short}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => navigate('/subject-teacher/timetable')}
              className="text-[11px] font-bold text-[#085447] hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              Full Weekly Timetable <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        </div>

        {displayedDaySlots.length === 0 ? (
          <p className="text-xs font-medium text-slate-400 py-6 text-center border border-dashed border-slate-200 rounded-xl">
            No classes assigned to you for {WEEK_DAYS.find((d) => d.code === activeScheduleDay)?.label || activeScheduleDay}.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-2.5">
            {displayedDaySlots.map((sl, idx) => {
              const tone = getSlotTone(sl.subject_code || sl.subject_name);
              return (
                <div
                  key={sl.slot_id || `${activeScheduleDay}-${idx}`}
                  className={`rounded-xl border ${tone.border} ${tone.bg} p-3 flex flex-col justify-between min-h-[118px]`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className={`px-1.5 py-0.5 rounded border text-[9.5px] font-mono font-bold ${tone.codeBg}`}>
                        {sl.subject_code || sl.period_label || `P${sl.period_number}`}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {sl.is_substitute && (
                          <span className="px-1 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-200 text-[8.5px] font-bold">
                            SUB
                          </span>
                        )}
                        <span className="text-[9.5px] font-mono font-bold text-slate-600">
                          {sl.period_label || `P${sl.period_number}`} · {sl.time_range}
                        </span>
                      </div>
                    </div>
                    <p className="text-xs font-bold text-slate-900 leading-snug line-clamp-2">
                      {sl.subject_name}
                    </p>
                  </div>

                  <div className="pt-1.5 border-t border-black/5 space-y-0.5 text-[10.5px] text-slate-700">
                    {(sl.academic_class_name || sl.class_label) && (
                      <div className="flex items-center gap-1 font-semibold truncate">
                        <GraduationCap className="w-3 h-3 text-[#085447] shrink-0" />
                        <span className="truncate">{sl.academic_class_name || sl.class_label}</span>
                      </div>
                    )}
                    {sl.room && (
                      <div className="flex items-center gap-1 font-mono font-bold text-slate-700 truncate">
                        <MapPin className="w-3 h-3 text-[#085447] shrink-0" />
                        <span>{sl.room}</span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}