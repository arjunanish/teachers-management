import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  Loader2,
  Clock,
  MapPin,
  User,
} from 'lucide-react';
import studentService from '../../api/studentService';
import { WEEK_DAYS, getSlotTone } from '../../components/timetable/SquareTimetableGrid';

export default function StudentDashboard() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);

  useEffect(() => {
    let isMounted = true;
    studentService
      .getDashboard()
      .then((data) => {
        if (!isMounted) return;
        setData(data);
      })
      .catch((err) => {
        console.error('Failed to load student dashboard:', err);
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-2.5 text-slate-500">
        <Loader2 className="w-7 h-7 animate-spin text-[#085447]" />
        <p className="text-xs font-semibold">Loading student dashboard...</p>
      </div>
    );
  }

  const student = data?.student || {};
  const classInfo = data?.class_info || {};
  const stats = data?.stats || {};
  const semesterProgress = data?.semester_progress || [];
  const latestMarks = data?.latest_marks || [];
  const pendingItems = data?.pending_items || [];
  const recentNotices = data?.recent_notices || [];
  const disciplinaryClear = data?.disciplinary_clear ?? true;
  const todayTimetable = data?.today_timetable || {};
  const todaySlots = Array.isArray(todayTimetable?.slots) ? todayTimetable.slots : [];
  const todayDayLabel = WEEK_DAYS.find((d) => d.code === todayTimetable?.day_code)?.label || 'Today';

  const firstName = student.name ? student.name.split(' ')[0] : 'Student';
  const formatStatNumber = (num) => {
    if (num === null || num === undefined) return '—';
    if (typeof num === 'number' && num < 10 && num > 0) return `0${num}`;
    return num;
  };

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-5 py-3.5 space-y-3.5 text-slate-800">
      {/* Compact Top Header + Quick Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
            Your semester, at a glance
          </h1>
          <p className="text-xs text-slate-500">
            Welcome back, {firstName}
            {classInfo.name ? ` · ${classInfo.name}` : ''}
            {classInfo.academic_year ? ` (${classInfo.academic_year})` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => navigate('/student/timetable')}
            className="px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 transition cursor-pointer"
          >
            Timetable
          </button>
          <button
            onClick={() => navigate('/student/attendance')}
            className="px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 transition cursor-pointer"
          >
            Attendance
          </button>
          <button
            onClick={() => navigate('/student/course-registration')}
            className="px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 transition cursor-pointer"
          >
            Course registration
          </button>
          <Link
            to="/student/progress-report"
            className="px-3 py-1.5 bg-[#085447] hover:bg-[#064237] text-white rounded-lg text-xs font-semibold transition"
          >
            Progress report
          </Link>
        </div>
      </div>

      {/* Row 1: 4 Compact KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200/80 p-3.5 shadow-2xs">
          <p className="text-[11px] font-semibold text-slate-500">Current semester</p>
          <div className="text-2xl font-black text-slate-900 tracking-tight font-mono mt-1">
            {formatStatNumber(stats.current_semester)}
          </div>
          <p className="text-[11px] text-slate-400 truncate mt-1">
            {[classInfo.course_code, classInfo.section ? `Section ${classInfo.section}` : null, classInfo.academic_year]
              .filter(Boolean)
              .join(' · ') || 'Active academic term'}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-3.5 shadow-2xs">
          <p className="text-[11px] font-semibold text-slate-500">Overall attendance</p>
          <div className="text-2xl font-black text-slate-900 tracking-tight font-mono mt-1">
            {stats.overall_attendance_pct !== null && stats.overall_attendance_pct !== undefined
              ? `${stats.overall_attendance_pct}%`
              : '—'}
          </div>
          <p className="text-[11px] text-slate-400 truncate mt-1">
            {stats.overall_working_days
              ? `${stats.overall_days_present || 0} / ${stats.overall_working_days} days`
              : 'No attendance marked yet'}
            {stats.current_semester && stats.current_semester_attendance_pct !== undefined
              ? ` · S${stats.current_semester}: ${stats.current_semester_attendance_pct}%`
              : ''}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-3.5 shadow-2xs">
          <p className="text-[11px] font-semibold text-slate-500">Cumulative CGPA</p>
          <div className="text-2xl font-black text-slate-900 tracking-tight font-mono mt-1">
            {stats.cumulative_cgpa !== null && stats.cumulative_cgpa !== undefined
              ? stats.cumulative_cgpa
              : '—'}
          </div>
          <p className="text-[11px] text-slate-400 truncate mt-1">
            {stats.total_credits_earned
              ? `${stats.total_credits_earned} credits earned`
              : 'Awaiting published results'}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-3.5 shadow-2xs">
          <p className="text-[11px] font-semibold text-slate-500">Registered courses</p>
          <div className="text-2xl font-black text-slate-900 tracking-tight font-mono mt-1">
            {formatStatNumber(stats.registered_courses_count)}
          </div>
          <p className="text-[11px] text-slate-400 truncate mt-1">
            {stats.registered_credits !== undefined
              ? `${stats.registered_credits} credits`
              : 'No courses opted'}
            {stats.current_semester ? ` · Semester ${stats.current_semester}` : ''}
          </p>
        </div>
      </div>

      {/* Row 2: Academic Progress & Pending Items */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        {/* Academic Progress (7 Cols) */}
        <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs flex flex-col justify-between space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Academic progress</h2>
              <p className="text-[11px] text-slate-500">Completed results and current semester</p>
            </div>
            <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200/70">
              {stats.backlogs_count > 0 ? `${stats.backlogs_count} active backlog(s)` : 'No active backlogs'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
            {/* Circular Gauge */}
            <div className="sm:col-span-4 flex flex-col items-center justify-center text-center space-y-1.5">
              <div className="w-24 h-24 rounded-full border-4 border-[#085447] flex flex-col items-center justify-center bg-emerald-50/30">
                <span className="text-xl font-black text-slate-900 font-mono leading-none">
                  {stats.cumulative_cgpa ?? '—'}
                </span>
                <span className="text-[10px] text-slate-500 font-semibold mt-0.5">CGPA / 10</span>
              </div>
              <span className="px-2.5 py-0.5 bg-emerald-50 text-emerald-800 border border-emerald-200/70 rounded-full text-[10px] font-bold">
                {stats.cumulative_cgpa && stats.cumulative_cgpa >= 6.0 ? 'Good standing' : 'Record active'}
              </span>
            </div>

            {/* Semester Bars */}
            <div className="sm:col-span-8 space-y-2.5 max-h-40 overflow-y-auto pr-1">
              {semesterProgress.length > 0 ? (
                semesterProgress.map((sp) => {
                  const pct = sp.sgpa ? Math.min(100, Math.round((sp.sgpa / 10) * 100)) : 0;
                  return (
                    <div key={sp.semester} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-700">Semester {sp.semester}</span>
                        {sp.published && sp.sgpa ? (
                          <span className="font-mono font-bold text-slate-900">{sp.sgpa} SGPA</span>
                        ) : (
                          <span className="text-[11px] text-slate-400">Results pending</span>
                        )}
                      </div>
                      <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#085447] rounded-full transition-all duration-500"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="text-xs text-slate-400 py-4 text-center bg-slate-50/70 rounded-lg border border-dashed border-slate-200">
                  No semester results published yet.
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Pending Items & Disciplinary Status (5 Cols) */}
        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs flex flex-col justify-between space-y-2.5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Pending items</h2>
              <p className="text-[11px] text-slate-500">Tasks and verification status</p>
            </div>
            <span className="text-[11px] font-semibold text-slate-400">
              {pendingItems.length} {pendingItems.length === 1 ? 'item' : 'items'}
            </span>
          </div>

          <div className="space-y-2 max-h-40 overflow-y-auto pr-0.5">
            {pendingItems.length > 0 ? (
              pendingItems.map((item, idx) => (
                <div
                  key={idx}
                  className="px-3 py-2 bg-slate-50/80 rounded-lg border border-slate-200/60 flex items-center justify-between gap-2.5"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-800 truncate">{item.title}</p>
                    <p className="text-[11px] text-slate-500 truncate">{item.detail}</p>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                      item.status === 'Verified' || item.status === 'Approved'
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-amber-50 text-amber-700 border border-amber-200'
                    }`}
                  >
                    {item.status}
                  </span>
                </div>
              ))
            ) : (
              <div className="px-3 py-2 bg-slate-50 rounded-lg text-xs text-slate-500 text-center">
                All academic verifications up to date.
              </div>
            )}

            {disciplinaryClear ? (
              <div className="px-3 py-2 bg-emerald-50/70 border border-emerald-200/70 rounded-lg text-xs flex items-center gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <div>
                  <p className="font-bold text-emerald-900 text-[11px]">Disciplinary record clear</p>
                  <p className="text-[10px] text-emerald-800/80">No pending actions or fines.</p>
                </div>
              </div>
            ) : (
              <div className="px-3 py-2 bg-rose-50 border border-rose-200 rounded-lg text-xs flex items-center gap-2.5">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <div>
                  <p className="font-bold text-rose-900 text-[11px]">Clearance required</p>
                  <p className="text-[10px] text-rose-800/80">Check disciplinary records tab.</p>
                </div>
              </div>
            )}
          </div>

          <div className="text-right">
            <Link
              to="/student/course-registration"
              className="text-[11px] font-bold text-[#085447] hover:underline inline-flex items-center gap-1"
            >
              Manage course registration <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
        </div>
      </div>

      {/* Row 3: Latest Marks & Recent Notices */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        {/* Latest Marks Table (7 Cols) */}
        <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs space-y-2.5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Latest marks</h2>
              <p className="text-[11px] text-slate-500">
                {stats.current_semester ? `Semester ${stats.current_semester} · ` : ''}Internal assessments
              </p>
            </div>
            <Link
              to="/student/marks"
              className="text-[11px] font-bold text-[#085447] hover:underline inline-flex items-center gap-1"
            >
              View all marks <ArrowRight className="w-3 h-3" />
            </Link>
          </div>

          <div className="overflow-x-auto max-h-48 overflow-y-auto rounded-lg border border-slate-100">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50">
                <tr className="border-b border-slate-200/70 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-2 px-3">Course</th>
                  <th className="py-2 px-3 text-center">Internal</th>
                  <th className="py-2 px-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {latestMarks.length > 0 ? (
                  latestMarks.map((m, idx) => (
                    <tr key={idx} className="hover:bg-slate-50/60 transition">
                      <td className="py-2 px-3 font-semibold text-slate-900">
                        {m.subject_name}
                        {m.subject_code && (
                          <span className="ml-1.5 text-[10px] font-mono text-slate-400 font-normal">
                            ({m.subject_code})
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-center font-mono font-bold text-slate-800">
                        {m.internal ?? '—'}
                      </td>
                      <td className="py-2 px-3 text-right">
                        <span className="inline-block px-2 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full text-[10px] font-bold">
                          {m.status}
                        </span>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-slate-400 text-xs">
                      No internal marks entered by faculty yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Recent Notices (5 Cols) */}
        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs space-y-2.5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Recent notices</h2>
              <p className="text-[11px] text-slate-500">Official circulars & class announcements</p>
            </div>
            <Link
              to="/student/notices"
              className="text-[11px] font-bold text-[#085447] hover:underline inline-flex items-center gap-1"
            >
              View all notices <ArrowRight className="w-3 h-3" />
            </Link>
          </div>

          <div className="space-y-2.5 max-h-48 overflow-y-auto pr-1">
            {recentNotices.length > 0 ? (
              recentNotices.map((n, idx) => (
                <div key={n.id || idx} className="pb-2 border-b border-slate-100 last:border-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-slate-900 truncate">{n.title}</p>
                    <span className="text-[10px] text-[#085447] font-semibold shrink-0">{n.date}</span>
                  </div>
                  <p className="text-[11px] text-slate-600 line-clamp-2 mt-0.5">{n.detail}</p>
                  {(n.source || n.due_date) && (
                    <div className="flex flex-wrap items-center gap-2 mt-1 text-[10px] text-slate-500">
                      {n.source && <span className="font-semibold text-teal-800">{n.source}</span>}
                      {n.due_date && (
                        <span className="font-semibold text-amber-700">
                          Due: {String(n.due_date).replace('T', ' ').slice(0, 16)}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              ))
            ) : (
              <div className="py-6 text-center text-slate-400 text-xs">
                No new official or class notices.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Row 4: Today's Class Timetable (Square-Box Cards) */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-[#085447]" />
              Class Timetable ({todayDayLabel})
            </h2>
            <p className="text-[11px] text-slate-500">
              {classInfo.name || 'Enrolled Class'} · Scheduled lectures for {todayDayLabel}
            </p>
          </div>
          <Link
            to="/student/timetable"
            className="text-[11px] font-bold text-[#085447] hover:underline inline-flex items-center gap-1"
          >
            Full Weekly Timetable <ArrowRight className="w-3 h-3" />
          </Link>
        </div>

        {todaySlots.length === 0 ? (
          <p className="py-5 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
            No timetable periods scheduled for {todayDayLabel}.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-2.5">
            {todaySlots.map((sl) => {
              const tone = getSlotTone(sl.subject_code || sl.subject_name);
              return (
                <div
                  key={sl.slot_id}
                  className={`rounded-xl border ${tone.border} ${tone.bg} p-3 flex flex-col justify-between min-h-[116px]`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className={`px-1.5 py-0.5 rounded border text-[9.5px] font-mono font-bold ${tone.codeBg}`}>
                        {sl.subject_code || `P${sl.period_number}`}
                      </span>
                      <span className="text-[9.5px] font-mono font-bold text-slate-600">
                        P{sl.period_number} · {sl.time_range}
                      </span>
                    </div>
                    <p className="text-xs font-bold text-slate-900 leading-snug line-clamp-2">
                      {sl.subject_name}
                    </p>
                  </div>

                  <div className="pt-1.5 border-t border-black/5 space-y-0.5 text-[10.5px] text-slate-700">
                    {sl.faculty_name && (
                      <div className="flex items-center gap-1 font-medium truncate">
                        <User className="w-3 h-3 text-slate-400 shrink-0" />
                        <span className="truncate">{sl.faculty_name}</span>
                      </div>
                    )}
                    {sl.classroom && (
                      <div className="flex items-center gap-1 font-mono font-bold text-slate-700 truncate">
                        <MapPin className="w-2.5 h-2.5 text-[#085447] shrink-0" />
                        <span>{sl.classroom}</span>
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