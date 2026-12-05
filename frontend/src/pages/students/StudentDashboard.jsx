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
import { WEEK_DAYS } from '../../components/timetable/SquareTimetableGrid';

export default function StudentDashboard() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);

  useEffect(() => {
    let isMounted = true;
    studentService
      .getDashboard()
      .then((res) => {
        if (!isMounted) return;
        setData(res);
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
      <div className="h-[60vh] flex flex-col items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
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
  const todayDayLabel =
    WEEK_DAYS.find((d) => d.code === todayTimetable?.day_code)?.label || 'Today';

  const firstName = student.name ? student.name.split(' ')[0] : 'Student';
  const formatStatNumber = (num) => {
    if (num === null || num === undefined) return '—';
    if (typeof num === 'number' && num < 10 && num > 0) return `0${num}`;
    return num;
  };

  return (
    <div className="w-full max-w-[1550px] mx-auto space-y-3 text-slate-800">
      {/* Compact Header + Quick Actions */}
      <div className="bg-white rounded-2xl border border-slate-200/80 px-4 py-3 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight truncate">
            Welcome back, {firstName}
          </h1>
          <p className="text-[11px] text-slate-500 truncate">
            {classInfo.name || 'Student Cohort'}
            {classInfo.academic_year ? ` · ${classInfo.academic_year}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => navigate('/student/timetable')}
            className="px-3 py-1.5 bg-slate-50 hover:bg-emerald-50/70 border border-slate-200 rounded-lg text-[11px] font-bold text-slate-700 hover:text-emerald-900 transition cursor-pointer"
          >
            Timetable
          </button>
          <button
            type="button"
            onClick={() => navigate('/student/attendance')}
            className="px-3 py-1.5 bg-slate-50 hover:bg-emerald-50/70 border border-slate-200 rounded-lg text-[11px] font-bold text-slate-700 hover:text-emerald-900 transition cursor-pointer"
          >
            Attendance
          </button>
          <button
            type="button"
            onClick={() => navigate('/student/course-registration')}
            className="px-3 py-1.5 bg-slate-50 hover:bg-emerald-50/70 border border-slate-200 rounded-lg text-[11px] font-bold text-slate-700 hover:text-emerald-900 transition cursor-pointer"
          >
            Course Registration
          </button>
          <Link
            to="/student/progress-report"
            className="px-3 py-1.5 bg-[#085447] hover:bg-[#064237] text-white rounded-lg text-[11px] font-bold transition"
          >
            Progress Report
          </Link>
        </div>
      </div>

      {/* 4 Compact KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200/80 px-4 py-3 shadow-2xs min-w-0">
          <p className="text-[10.5px] font-semibold text-slate-500 truncate">Current Semester</p>
          <div className="text-2xl font-black text-slate-900 font-mono mt-0.5">
            {formatStatNumber(stats.current_semester)}
          </div>
          <p className="text-[10.5px] text-slate-400 truncate mt-1">
            {[
              classInfo.course_code,
              classInfo.section ? `Sec ${classInfo.section}` : null,
              classInfo.academic_year,
            ]
              .filter(Boolean)
              .join(' · ') || 'Active term'}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 px-4 py-3 shadow-2xs min-w-0">
          <p className="text-[10.5px] font-semibold text-slate-500 truncate">Overall Attendance</p>
          <div className="text-2xl font-black text-emerald-800 font-mono mt-0.5">
            {stats.overall_attendance_pct !== null && stats.overall_attendance_pct !== undefined
              ? `${stats.overall_attendance_pct}%`
              : '—'}
          </div>
          <p className="text-[10.5px] text-slate-400 truncate mt-1">
            {stats.overall_working_days
              ? `${stats.overall_days_present || 0} / ${stats.overall_working_days} days`
              : 'No attendance marked'}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 px-4 py-3 shadow-2xs min-w-0">
          <p className="text-[10.5px] font-semibold text-slate-500 truncate">Cumulative CGPA</p>
          <div className="text-2xl font-black text-slate-900 font-mono mt-0.5">
            {stats.cumulative_cgpa !== null && stats.cumulative_cgpa !== undefined
              ? stats.cumulative_cgpa
              : '—'}
          </div>
          <p className="text-[10.5px] text-slate-400 truncate mt-1">
            {stats.total_credits_earned
              ? `${stats.total_credits_earned} credits earned`
              : 'Awaiting results'}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 px-4 py-3 shadow-2xs min-w-0">
          <p className="text-[10.5px] font-semibold text-slate-500 truncate">Registered Courses</p>
          <div className="text-2xl font-black text-slate-900 font-mono mt-0.5">
            {formatStatNumber(stats.registered_courses_count)}
          </div>
          <p className="text-[10.5px] text-slate-400 truncate mt-1">
            {stats.registered_credits !== undefined
              ? `${stats.registered_credits} credits`
              : 'No courses opted'}
          </p>
        </div>
      </div>

      {/* Middle Compact Grid: Academic Progress, Latest Marks & Status/Notices */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* Academic Progress (4 Cols) */}
        <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-2xs flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <div>
              <h2 className="text-xs font-black text-slate-900 uppercase tracking-wide">
                Academic Progress
              </h2>
              <p className="text-[10.5px] text-slate-400">Semester SGPA &amp; standing</p>
            </div>
            <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200/70 shrink-0">
              {stats.backlogs_count > 0 ? `${stats.backlogs_count} Backlog` : 'Clear'}
            </span>
          </div>

          <div className="flex items-center gap-3.5 my-2.5">
            <div className="w-16 h-16 rounded-full border-4 border-[#085447] flex flex-col items-center justify-center bg-emerald-50/40 shrink-0">
              <span className="text-base font-black text-slate-900 font-mono leading-none">
                {stats.cumulative_cgpa ?? '—'}
              </span>
              <span className="text-[8.5px] text-slate-500 font-bold mt-0.5">CGPA</span>
            </div>

            <div className="flex-1 space-y-1.5 max-h-28 overflow-y-auto pr-1 min-w-0">
              {semesterProgress.length > 0 ? (
                semesterProgress.map((sp) => {
                  const pct = sp.sgpa ? Math.min(100, Math.round((sp.sgpa / 10) * 100)) : 0;
                  return (
                    <div key={sp.semester} className="space-y-0.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-slate-700">Sem {sp.semester}</span>
                        <span className="font-mono font-bold text-slate-800">
                          {sp.published && sp.sgpa ? `${sp.sgpa}` : 'Pending'}
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#085447] rounded-full"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })
              ) : (
                <p className="text-[11px] text-slate-400 py-3">No semester SGPA published yet.</p>
              )}
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[10.5px]">
            <span className="text-slate-400 font-medium">
              {stats.total_credits_earned ? `${stats.total_credits_earned} Credits` : 'Active record'}
            </span>
            <Link
              to="/student/progress-report"
              className="font-bold text-[#085447] hover:underline inline-flex items-center gap-0.5"
            >
              Report <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
        </div>

        {/* Latest Marks (4 Cols) */}
        <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-2xs flex flex-col justify-between min-w-0">
          <div>
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <div>
                <h2 className="text-xs font-black text-slate-900 uppercase tracking-wide">
                  Latest Marks
                </h2>
                <p className="text-[10.5px] text-slate-400">
                  {stats.current_semester ? `Semester ${stats.current_semester}` : 'Internal marks'}
                </p>
              </div>
              <Link
                to="/student/marks"
                className="text-[10.5px] font-bold text-[#085447] hover:underline inline-flex items-center gap-0.5 shrink-0"
              >
                All <ArrowRight className="w-3 h-3" />
              </Link>
            </div>

            <div className="divide-y divide-slate-100 mt-1.5 max-h-36 overflow-y-auto pr-0.5">
              {latestMarks.length > 0 ? (
                latestMarks.slice(0, 5).map((m, idx) => (
                  <div
                    key={idx}
                    className="py-1.5 flex items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="font-semibold text-slate-800 truncate">{m.subject_name}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="font-mono font-bold text-slate-900">
                        {m.internal ?? '—'}
                      </span>
                      <span className="px-1.5 py-0.2 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9.5px] font-bold">
                        {m.status}
                      </span>
                    </div>
                  </div>
                ))
              ) : (
                <p className="py-8 text-center text-[11px] text-slate-400">
                  No internal marks published yet.
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Status & Recent Notices (4 Cols) */}
        <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-2xs flex flex-col justify-between min-w-0">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <div>
                <h2 className="text-xs font-black text-slate-900 uppercase tracking-wide">
                  Updates &amp; Status
                </h2>
                <p className="text-[10.5px] text-slate-400">Notices &amp; clearance</p>
              </div>
              <Link
                to="/student/notices"
                className="text-[10.5px] font-bold text-[#085447] hover:underline inline-flex items-center gap-0.5 shrink-0"
              >
                Notices <ArrowRight className="w-3 h-3" />
              </Link>
            </div>

            {disciplinaryClear ? (
              <div className="px-2.5 py-1.5 bg-emerald-50/70 border border-emerald-200/70 rounded-xl flex items-center gap-2 text-[11px]">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span className="font-bold text-emerald-900 truncate">
                  Disciplinary record clear
                </span>
              </div>
            ) : (
              <div className="px-2.5 py-1.5 bg-rose-50 border border-rose-200 rounded-xl flex items-center gap-2 text-[11px]">
                <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                <span className="font-bold text-rose-900 truncate">Clearance required</span>
              </div>
            )}

            <div className="divide-y divide-slate-100 max-h-24 overflow-y-auto pr-0.5">
              {pendingItems.slice(0, 2).map((item, idx) => (
                <div
                  key={`p-${idx}`}
                  className="py-1 flex items-center justify-between gap-2 text-[11px]"
                >
                  <span className="font-semibold text-slate-700 truncate">{item.title}</span>
                  <span className="text-[9.5px] font-bold text-amber-800 bg-amber-50 px-1.5 py-0.2 rounded shrink-0">
                    {item.status}
                  </span>
                </div>
              ))}
              {recentNotices.slice(0, 3).map((n, idx) => (
                <div
                  key={`n-${n.id || idx}`}
                  className="py-1 flex items-center justify-between gap-2 text-[11px]"
                >
                  <span className="font-semibold text-slate-800 truncate">{n.title}</span>
                  <span className="text-[10px] text-slate-400 shrink-0">{n.date}</span>
                </div>
              ))}
              {pendingItems.length === 0 && recentNotices.length === 0 && (
                <p className="py-3 text-center text-[11px] text-slate-400">No recent updates.</p>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Row: Today's Class Timetable (Light Green Aligned Cards) */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 sm:p-4 shadow-2xs space-y-2.5 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 pb-2 border-b border-slate-100">
          <div className="min-w-0">
            <h2 className="text-xs font-black text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#085447] shrink-0" />
              <span className="truncate">Class Timetable ({todayDayLabel})</span>
            </h2>
            <p className="text-[10.5px] text-slate-400 truncate">
              {classInfo.name || 'Enrolled Class'} · {todaySlots.length} scheduled period(s)
            </p>
          </div>
          <Link
            to="/student/timetable"
            className="text-[11px] font-bold text-[#085447] hover:underline inline-flex items-center gap-1 shrink-0"
          >
            Full Weekly Timetable <ArrowRight className="w-3 h-3" />
          </Link>
        </div>

        {todaySlots.length === 0 ? (
          <p className="py-4 text-center text-[11px] text-slate-400 border border-dashed border-slate-200 rounded-xl">
            No timetable periods scheduled for {todayDayLabel}.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2.5">
            {todaySlots.map((sl) => (
              <div
                key={sl.slot_id}
                className="rounded-xl border border-emerald-200/90 bg-emerald-50/75 p-2.5 flex flex-col justify-between min-h-[112px] min-w-0 overflow-hidden shadow-2xs"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center justify-between gap-1.5 flex-wrap">
                    <span className="px-1.5 py-0.5 rounded border border-emerald-200 bg-emerald-100/80 text-emerald-950 text-[9.5px] font-mono font-bold leading-tight truncate max-w-[105px]">
                      {sl.subject_code || `P${sl.period_number}`}
                    </span>
                    <span className="text-[9.5px] font-mono font-semibold text-emerald-900/85 leading-tight whitespace-nowrap">
                      P{sl.period_number} · {sl.time_range}
                    </span>
                  </div>
                  <p className="text-xs font-bold text-slate-900 leading-snug line-clamp-2 break-words">
                    {sl.subject_name}
                  </p>
                </div>

                <div className="pt-1.5 mt-1.5 border-t border-emerald-200/70 space-y-0.5 text-[10px] text-slate-700 min-w-0">
                  {sl.faculty_name && (
                    <div className="flex items-center gap-1 font-medium truncate">
                      <User className="w-2.5 h-2.5 text-emerald-700 shrink-0" />
                      <span className="truncate">{sl.faculty_name}</span>
                    </div>
                  )}
                  {sl.classroom && (
                    <div className="flex items-center gap-1 font-mono font-bold text-emerald-900 truncate">
                      <MapPin className="w-2.5 h-2.5 text-emerald-700 shrink-0" />
                      <span className="truncate">{sl.classroom}</span>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}