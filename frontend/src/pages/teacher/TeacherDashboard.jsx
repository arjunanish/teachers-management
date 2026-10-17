// frontend/src/pages/teacher/TeacherDashboard.jsx
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Users,
  CheckCircle,
  XCircle,
  AlertTriangle,
  Clock,
  Calendar,
  BookOpen,
  ArrowRight,
  ShieldCheck,
  CheckSquare,
  Bell,
  Layers,
  RefreshCw
} from 'lucide-react';
import { teacherService } from '../../api/teacherService';

export default function TeacherDashboard() {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const fetchDashboardData = async () => {
    try {
      setLoading(true);
      const res = await teacherService.getDashboardSummary();
      setData(res);
    } catch (err) {
      console.error('Failed to load dashboard metrics:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboardData();
  }, []);

  if (loading) {
    return (
      <div className="py-24 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
        <RefreshCw className="w-4 h-4 animate-spin text-teal-600" /> Loading dashboard overview...
      </div>
    );
  }

  const { is_class_teacher, class_summary, timetable_today, my_subject_classes, notices } = data || {};

  return (
    <div className="w-full max-w-[1500px] mx-auto space-y-6 animate-fadeIn pb-12">
      {/* 1. Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <span className="text-[10px] font-black uppercase tracking-widest text-teal-700 bg-teal-50 px-2.5 py-1 rounded-md border border-teal-200">
            {is_class_teacher ? `Class Teacher · ${class_summary?.class_name}` : 'Subject Faculty Dashboard'}
          </span>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight mt-1.5">
            Welcome back, {data?.teacher_name}
          </h1>
          <p className="text-xs text-slate-400 font-medium">
            {data?.department} · Academic Operations Portal
          </p>
        </div>

        <button
          onClick={fetchDashboardData}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition self-start sm:self-auto cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5 text-slate-500" /> Refresh
        </button>
      </div>

      {/* 2. Top Metric Cards (Class Teacher Context vs Subject Context) */}
      {is_class_teacher ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-2">
            <div className="flex items-center justify-between text-slate-400">
              <span className="text-xs font-bold uppercase tracking-wider">Cohort Enrolled</span>
              <Users className="w-4 h-4 text-teal-600" />
            </div>
            <div className="text-2xl font-black text-slate-900">{class_summary?.total_students}</div>
            <p className="text-[11px] text-slate-400">Total registered cohort students</p>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-2">
            <div className="flex items-center justify-between text-slate-400">
              <span className="text-xs font-bold uppercase tracking-wider">Present Today</span>
              <CheckCircle className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="text-2xl font-black text-emerald-700">{class_summary?.present_today}</div>
            <p className="text-[11px] text-slate-400">Marked present across morning lectures</p>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-2">
            <div className="flex items-center justify-between text-slate-400">
              <span className="text-xs font-bold uppercase tracking-wider">Class Attendance</span>
              <ShieldCheck className="w-4 h-4 text-teal-600" />
            </div>
            <div className="text-2xl font-black text-slate-900">{class_summary?.attendance_percentage}%</div>
            <p className="text-[11px] text-slate-400">Cumulative semester attendance rate</p>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-2">
            <div className="flex items-center justify-between text-slate-400">
              <span className="text-xs font-bold uppercase tracking-wider">Shortage Alerts</span>
              <AlertTriangle className="w-4 h-4 text-amber-500" />
            </div>
            <div className="text-2xl font-black text-amber-600">{class_summary?.low_attendance_students}</div>
            <p className="text-[11px] text-slate-400">Students below 75% attendance</p>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-2">
            <div className="flex items-center justify-between text-slate-400">
              <span className="text-xs font-bold uppercase tracking-wider">Assigned Papers</span>
              <BookOpen className="w-4 h-4 text-teal-600" />
            </div>
            <div className="text-2xl font-black text-slate-900">{my_subject_classes?.length || 0}</div>
            <p className="text-[11px] text-slate-400">Active semester teaching assignments</p>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-2">
            <div className="flex items-center justify-between text-slate-400">
              <span className="text-xs font-bold uppercase tracking-wider">Lectures Today</span>
              <Clock className="w-4 h-4 text-teal-600" />
            </div>
            <div className="text-2xl font-black text-slate-900">{timetable_today?.length || 0}</div>
            <p className="text-[11px] text-slate-400">Scheduled classroom & lab periods</p>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-2">
            <div className="flex items-center justify-between text-slate-400">
              <span className="text-xs font-bold uppercase tracking-wider">Pending Rolls</span>
              <AlertTriangle className="w-4 h-4 text-amber-500" />
            </div>
            <div className="text-2xl font-black text-amber-600">
              {timetable_today?.filter(t => !t.already_recorded).length || 0}
            </div>
            <p className="text-[11px] text-slate-400">Unrecorded attendance sessions today</p>
          </div>
        </div>
      )}

      {/* 3. Main Workspace Grid: Timetable Roll Call & Active Subject Papers */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Today's Timetable Column */}
        <div className="lg:col-span-2 bg-white rounded-2xl p-5 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Today's Teaching Schedule</h3>
              <p className="text-xs text-slate-400">Instant one-click attendance launch for scheduled lectures.</p>
            </div>
            <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
              {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' })}
            </span>
          </div>

          {timetable_today?.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              No teaching periods scheduled for today.
            </div>
          ) : (
            <div className="space-y-3">
              {timetable_today?.map((slot) => (
                <div
                  key={slot.slot_id}
                  className="p-4 rounded-xl border border-slate-200/80 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50 transition"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-teal-800 bg-teal-50 px-2 py-0.5 rounded border border-teal-200">
                        Period {slot.period_number}
                      </span>
                      <span className="text-xs font-bold text-slate-900">
                        {slot.subject_code} · {slot.subject_name}
                      </span>
                      {slot.is_substitute && (
                        <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200">
                          Substitute
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 flex items-center gap-2">
                      <span>{slot.class_name}</span>
                      <span>·</span>
                      <span>{slot.classroom}</span>
                      <span>·</span>
                      <span className="font-mono">{slot.start_time}–{slot.end_time}</span>
                    </div>
                  </div>

                  <div>
                    {slot.already_recorded ? (
                      <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded-xl border border-emerald-200">
                        <CheckCircle className="w-3.5 h-3.5" /> Recorded
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => navigate('/teacher/attendance', { state: { slotId: slot.slot_id } })}
                        className="flex items-center gap-1.5 px-3.5 py-1.5 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
                      >
                        <CheckSquare className="w-3.5 h-3.5" /> Mark Attendance
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Notice Board & Quick Actions Column */}
        <div className="space-y-6">
          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Bell className="w-4 h-4 text-teal-700" /> Recent Notices
              </h3>
            </div>
            {notices?.length === 0 ? (
              <p className="text-xs text-slate-400 py-4 text-center">No active announcements.</p>
            ) : (
              <div className="space-y-2.5">
                {notices?.map((n) => (
                  <div key={n.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-100 space-y-1">
                    <h5 className="font-bold text-xs text-slate-800 line-clamp-1">{n.title}</h5>
                    <p className="text-[11px] text-slate-500 line-clamp-2">{n.content}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] space-y-2">
            <h3 className="text-sm font-bold text-slate-900 pb-2 border-b border-slate-100">Quick Actions</h3>
            <button
              onClick={() => navigate('/teacher/subject-classes')}
              className="w-full py-2 px-3 bg-slate-50 hover:bg-slate-100 rounded-xl text-xs font-bold text-slate-700 flex items-center justify-between transition cursor-pointer"
            >
              <span>Manage Subject Papers</span>
              <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
            </button>
            <button
              onClick={() => navigate('/teacher/timetable')}
              className="w-full py-2 px-3 bg-slate-50 hover:bg-slate-100 rounded-xl text-xs font-bold text-slate-700 flex items-center justify-between transition cursor-pointer"
            >
              <span>Weekly Timetable Grid</span>
              <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}