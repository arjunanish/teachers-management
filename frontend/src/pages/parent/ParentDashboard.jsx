import React, { useState, useEffect, useCallback } from 'react';
import { useOutletContext, useNavigate } from 'react-router-dom';
import {
  CalendarCheck,
  TrendingUp,
  BookOpen,
  Bell,
  Download,
  Pin,
  CheckSquare,
  Clock,
  ArrowRight,
  Loader2,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { parentService } from '../../api/parentService';

export default function ParentDashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const outletCtx = useOutletContext() || {};
  const activeChildId = outletCtx?.activeChild?.id || null;
  const academicYear = outletCtx?.academicYear || '';
  const parentInfo = outletCtx?.parentInfo || null;

  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDashboard = useCallback(async () => {
    if (!activeChildId) {
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setError('');
      const params = { student_id: activeChildId };
      if (academicYear) params.academic_year = academicYear;
      const data = await parentService.getDashboard(params);
      setDashboard(data || null);
    } catch (err) {
      setError(
        err?.response?.data?.detail ||
          err?.userMessage ||
          'Unable to load parent dashboard overview.'
      );
      setDashboard(null);
    } finally {
      setLoading(false);
    }
  }, [activeChildId, academicYear]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[380px] gap-2.5 text-xs text-slate-500">
        <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
        <span>Loading parent dashboard...</span>
      </div>
    );
  }

  if (error || !dashboard) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center space-y-3 max-w-xl mx-auto mt-6">
        <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
        <p className="text-sm font-bold text-slate-800">
          {error || 'No linked student dashboard data available.'}
        </p>
        <button
          type="button"
          onClick={loadDashboard}
          className="px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  const student = dashboard.student || {};
  const kpis = dashboard.kpis || {};
  const pinnedNotice = dashboard.pinned_notice || null;
  const upcomingEvents = Array.isArray(dashboard.upcoming_events) ? dashboard.upcoming_events : [];
  const todayTimetable = Array.isArray(dashboard.today_timetable) ? dashboard.today_timetable : [];
  const recentNotices = Array.isArray(dashboard.recent_notices) ? dashboard.recent_notices : [];

  const attendancePct = Number(kpis.overall_attendance_pct ?? 0);
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (Math.min(100, Math.max(0, attendancePct)) / 100) * circumference;

  const greetingName =
    parentInfo?.first_name || user?.first_name || parentInfo?.full_name || user?.username || 'Parent';

  const summaryCards = [
    {
      label: 'Overall attendance',
      value: `${attendancePct}%`,
      sub:
        attendancePct >= 75
          ? 'Above the 75% requirement'
          : (kpis.total_working_days || 0) > 0
          ? 'Below 75% minimum requirement'
          : 'No sessions recorded yet',
      icon: CalendarCheck,
    },
    {
      label: 'Academic average',
      value: kpis.academic_average != null ? `${kpis.academic_average}%` : '—',
      sub:
        kpis.academic_average != null
          ? 'Continuous internal assessment score'
          : 'Awaiting assessment scores',
      icon: TrendingUp,
    },
    {
      label: 'Enrolled subjects',
      value: String(kpis.enrolled_subjects_count ?? 0).padStart(2, '0'),
      sub: student.current_semester
        ? `Semester ${student.current_semester} registered papers`
        : 'Current semester courses',
      icon: BookOpen,
    },
    {
      label: 'Unread alerts',
      value: String(kpis.unread_alerts_count ?? 0).padStart(2, '0'),
      sub: 'Published academic updates',
      icon: Bell,
    },
  ];

  return (
    <div className="space-y-5 pb-8">
      {/* Top Heading + Progress Report CTA */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#085447]">
            PARENT DASHBOARD
          </p>
          <h1 className="text-2xl sm:text-[28px] font-extrabold text-slate-900 tracking-tight mt-0.5">
            {student.first_name || student.name}&apos;s progress, at a glance
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Welcome, {greetingName}. Here is {student.name}&apos;s academic overview in{' '}
            {student.class_label || student.department_name || 'your programme'}.
          </p>
        </div>

        <button
          type="button"
          onClick={() => navigate('/parent/marks-results')}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-bold text-slate-800 shadow-2xs self-start sm:self-auto cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-[#085447]" />
          <span>Progress report</span>
        </button>
      </div>

      {/* 4 Summary Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {summaryCards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="bg-white rounded-2xl border border-slate-200/80 p-4 flex items-start justify-between gap-3"
            >
              <div>
                <p className="text-xs font-medium text-slate-500">{card.label}</p>
                <p className="text-2xl font-extrabold text-slate-900 tracking-tight mt-1.5">
                  {card.value}
                </p>
                <p className="text-[11px] text-slate-400 mt-1">{card.sub}</p>
              </div>
              <div className="w-8 h-8 rounded-lg bg-[#EEF7F4] text-[#085447] flex items-center justify-center shrink-0">
                <Icon className="w-4 h-4" />
              </div>
            </div>
          );
        })}
      </div>

      {/* Middle 3-Column Section: Notice Board | Attendance Overview | Coming Up Next */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Notice Board */}
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Notice board</h2>
                <p className="text-xs text-slate-400 mt-0.5">Important updates for your family</p>
              </div>
              <Pin className="w-4 h-4 text-[#085447] shrink-0" />
            </div>

            {pinnedNotice ? (
              <div className="rounded-xl bg-[#EAF6F2] border border-emerald-200/70 p-4 space-y-2">
                <span className="inline-block px-2 py-0.5 rounded-md bg-white text-[#085447] text-[9.5px] font-extrabold uppercase tracking-wider border border-emerald-200/60">
                  {pinnedNotice.tag || 'NOTICE'}
                </span>
                <h3 className="text-sm font-bold text-slate-900">{pinnedNotice.title}</h3>
                <p className="text-xs text-slate-600 leading-relaxed">{pinnedNotice.message}</p>
                <p className="text-[11px] text-slate-400 pt-1">{pinnedNotice.meta}</p>
              </div>
            ) : (
              <div className="rounded-xl bg-slate-50 border border-dashed border-slate-200 p-4 text-xs text-slate-400 text-center">
                No notices published for this class or department yet.
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <span className="text-[11px] text-slate-400">College &amp; department news</span>
            <button
              type="button"
              onClick={() => navigate('/parent/student-profile')}
              className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer shrink-0"
            >
              Student info
            </button>
          </div>
        </div>

        {/* Attendance Overview */}
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Attendance overview</h2>
                <p className="text-xs text-slate-400 mt-0.5">Live attendance summary</p>
              </div>
              <span
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                  attendancePct >= 75
                    ? 'bg-[#EAF6F2] text-[#085447]'
                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                }`}
              >
                {attendancePct >= 75 ? 'On track' : 'Monitor'}
              </span>
            </div>

            <div className="flex items-center justify-center sm:justify-start gap-6 py-4">
              <div className="relative w-32 h-32 shrink-0 flex items-center justify-center">
                <svg className="w-32 h-32 -rotate-90" viewBox="0 0 120 120">
                  <circle
                    cx="60"
                    cy="60"
                    r={radius}
                    fill="none"
                    stroke="#E6EFEA"
                    strokeWidth="11"
                  />
                  <circle
                    cx="60"
                    cy="60"
                    r={radius}
                    fill="none"
                    stroke="#085447"
                    strokeWidth="11"
                    strokeDasharray={circumference}
                    strokeDashoffset={strokeDashoffset}
                    strokeLinecap="round"
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="text-xl font-extrabold text-slate-900">{attendancePct}%</span>
                  <span className="text-[11px] text-slate-400">overall</span>
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="inline-block px-2.5 py-0.5 rounded-full bg-[#EAF6F2] text-[#085447] text-[10.5px] font-bold">
                  Today · {kpis.today_attendance_status || 'Not marked'}
                </span>
                <p className="text-xl font-extrabold text-slate-900">
                  {kpis.present_days ?? 0} days
                </p>
                <p className="text-xs text-slate-400">present this term</p>
                <p className="text-xs font-semibold text-rose-500 pt-1">
                  {kpis.absent_days ?? 0} days absent
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
            <span className="text-slate-400">Minimum required: 75%</span>
            <button
              type="button"
              onClick={() => navigate('/parent/attendance')}
              className="font-bold text-[#085447] hover:underline cursor-pointer"
            >
              View details &rarr;
            </button>
          </div>
        </div>

        {/* Coming Up Next */}
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3.5">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Coming up next</h2>
              <p className="text-xs text-slate-400 mt-0.5">Scheduled assessments &amp; deadlines</p>
            </div>

            {upcomingEvents.length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">
                No upcoming assessments or dated events scheduled.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {upcomingEvents.map((ev) => (
                  <div key={ev.id || ev.title} className="py-3 first:pt-1 last:pb-1 flex items-center gap-3.5">
                    <div className="w-11 h-12 rounded-xl bg-[#F4F7F6] border border-slate-200/70 flex flex-col items-center justify-center shrink-0">
                      <span className="text-sm font-extrabold text-slate-900 leading-none">
                        {ev.day}
                      </span>
                      <span className="text-[9.5px] font-bold uppercase text-slate-400 mt-0.5">
                        {ev.month}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                        {ev.title}
                      </p>
                      <p className="text-[11px] text-slate-400 truncate mt-0.5">{ev.meta}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Lower Split Section: Today's Timetable & Recent Notices */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Today's Timetable */}
        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Today&apos;s timetable</h2>
              <p className="text-xs text-slate-400 mt-0.5">{dashboard.today_label}</p>
            </div>
            <span className="px-2.5 py-1 rounded-lg bg-[#F4F7F6] text-xs font-semibold text-slate-600">
              {todayTimetable.length} {todayTimetable.length === 1 ? 'class' : 'classes'}
            </span>
          </div>

          {todayTimetable.length === 0 ? (
            <p className="text-xs text-slate-400 py-8 text-center">
              No timetable periods scheduled for today.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    <th className="py-2.5 pr-3">Time</th>
                    <th className="py-2.5 px-3">Subject</th>
                    <th className="py-2.5 px-3">Faculty</th>
                    <th className="py-2.5 pl-3 text-right">Room</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {todayTimetable.map((row) => (
                    <tr key={row.slot_id || row.time} className="hover:bg-slate-50/70">
                      <td className="py-3 pr-3 font-medium text-slate-500 whitespace-nowrap">
                        {row.time}
                      </td>
                      <td className="py-3 px-3 font-bold text-slate-900">{row.subject}</td>
                      <td className="py-3 px-3 text-slate-600">{row.faculty}</td>
                      <td className="py-3 pl-3 text-right font-semibold text-slate-700 whitespace-nowrap">
                        {row.room}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Recent Notices */}
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Recent notices</h2>
            <p className="text-xs text-slate-400 mt-0.5">Published updates · newest first</p>
          </div>

          {recentNotices.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">
              No recent notices published.
            </p>
          ) : (
            <div className="space-y-3.5">
              {recentNotices.map((notice) => (
                <div key={notice.id || notice.title} className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-lg bg-[#EAF6F2] text-[#085447] flex items-center justify-center shrink-0 mt-0.5">
                    <BookOpen className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 leading-snug">{notice.title}</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">{notice.meta}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Quick Actions Strip */}
      <div className="bg-white rounded-2xl border border-slate-200/80 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-xs font-bold text-slate-700 mr-1">Quick actions</span>

          <button
            type="button"
            onClick={() => navigate('/parent/marks-results')}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold cursor-pointer transition"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Marks &amp; results</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('/parent/attendance')}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer transition"
          >
            <CalendarCheck className="w-3.5 h-3.5 text-slate-500" />
            <span>View attendance</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('/parent/late-movement')}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer transition"
          >
            <Clock className="w-3.5 h-3.5 text-slate-500" />
            <span>Late &amp; movement</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('/parent/student-profile')}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer transition"
          >
            <CheckSquare className="w-3.5 h-3.5 text-slate-500" />
            <span>Student profile</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => navigate('/parent/attendance')}
          aria-label="Go to attendance"
          className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
        >
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
