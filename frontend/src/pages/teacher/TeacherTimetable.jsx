import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Calendar,
  Clock,
  BookOpen,
  MapPin,
  AlertCircle,
  CheckSquare,
  RefreshCw,
  UserCheck
} from 'lucide-react';
import { teacherService } from '../../api/teacherService';

export default function TeacherTimetable() {
  const navigate = useNavigate();

  const DAYS = [
    { code: 'MON', label: 'Monday' },
    { code: 'TUE', label: 'Tuesday' },
    { code: 'WED', label: 'Wednesday' },
    { code: 'THU', label: 'Thursday' },
    { code: 'FRI', label: 'Friday' },
    { code: 'SAT', label: 'Saturday' }
  ];

  const getTodayCode = () => {
    const day = new Date().getDay();
    const map = { 1: 'MON', 2: 'TUE', 3: 'WED', 4: 'THU', 5: 'FRI', 6: 'SAT' };
    return map[day] || 'MON';
  };

  const [activeDay, setActiveDay] = useState(getTodayCode());
  const [slots, setSlots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const fetchTimetable = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await teacherService.getMyTimetable();
      const list = Array.isArray(res) ? res : res?.results || [];
      setSlots(list);
    } catch (err) {
      console.error('Failed to load teacher timetable:', err);
      setError(err.response?.data?.detail || 'Unable to load your schedule.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTimetable();
  }, []);

  const daySlots = useMemo(() => {
    return slots
      .filter((s) => s.period_detail?.day_of_week === activeDay)
      .sort((a, b) => (a.period_detail?.period_number || 0) - (b.period_detail?.period_number || 0));
  }, [slots, activeDay]);

  return (
    <div className="w-full max-w-[1400px] mx-auto space-y-4 animate-fadeIn pb-12">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5">
            MY LECTURE SCHEDULE
          </p>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Weekly Timetable
          </h1>
          <p className="text-xs text-slate-400 font-medium">
            View allocated periods and launch daily attendance roll call.
          </p>
        </div>

        <button
          onClick={fetchTimetable}
          disabled={loading}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition self-start sm:self-auto cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${loading ? 'animate-spin' : ''}`} />
          Refresh Schedule
        </button>
      </div>

      {/* Global Error Banner */}
      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 rounded-2xl text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Day Selector Pills */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {DAYS.map((d) => {
          const isToday = d.code === getTodayCode();
          const isSelected = d.code === activeDay;
          return (
            <button
              key={d.code}
              type="button"
              onClick={() => setActiveDay(d.code)}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shrink-0 cursor-pointer ${
                isSelected
                  ? 'bg-[#0f766e] text-white shadow-xs'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              <span>{d.label}</span>
              {isToday && (
                <span
                  className={`text-[9px] px-1.5 py-0.2 rounded-full font-extrabold ${
                    isSelected ? 'bg-white/20 text-white' : 'bg-teal-100 text-teal-800'
                  }`}
                >
                  Today
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Lectures Grid */}
      <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)]">
        {loading ? (
          <div className="py-20 text-center text-xs text-slate-400">Loading scheduled periods...</div>
        ) : daySlots.length === 0 ? (
          <div className="py-20 text-center space-y-2">
            <Clock className="w-8 h-8 text-slate-300 mx-auto" />
            <h3 className="text-sm font-bold text-slate-700">No Lectures Scheduled</h3>
            <p className="text-xs text-slate-400 max-w-sm mx-auto">
              You have no teaching periods or substitute assignments on this day.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {daySlots.map((slot) => {
              const isBasket = slot.slot_type === 'BASKET_ELECTIVE';
              const isSubstitute = Boolean(slot.is_substitute_for_current_user);

              return (
                <div
                  key={slot.id}
                  className={`p-4 rounded-2xl border flex flex-col justify-between space-y-3 transition ${
                    isBasket
                      ? 'bg-indigo-50/40 border-indigo-200 text-indigo-950'
                      : 'bg-teal-50/40 border-teal-200 text-teal-950'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold text-slate-600">
                        Period {slot.period_detail?.period_number || '—'}
                      </span>
                      <span className="text-[10px] font-mono text-slate-500 font-semibold flex items-center gap-1">
                        <Clock className="w-3 h-3 text-slate-400" />
                        {slot.period_detail?.start_time?.slice(0, 5)}–{slot.period_detail?.end_time?.slice(0, 5)}
                      </span>
                    </div>

                    <h4 className="font-bold text-sm text-slate-900 leading-snug">
                      {slot.subject_name || slot.teacher_assignment_detail?.subject_name}
                    </h4>

                    <div className="flex items-center gap-2 text-[11px] text-slate-500 font-medium">
                      <span>{slot.academic_class_name || slot.academic_class_detail?.name}</span>
                      {slot.classroom_number && (
                        <>
                          <span>·</span>
                          <span className="flex items-center gap-0.5 font-semibold text-slate-700">
                            <MapPin className="w-3 h-3 text-slate-400" /> Room {slot.classroom_number}
                          </span>
                        </>
                      )}
                    </div>

                    {isSubstitute && (
                      <span className="inline-flex items-center gap-1 text-[9.5px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-200">
                        <UserCheck className="w-3 h-3" /> Substitute Duty
                      </span>
                    )}
                  </div>

                  {/* Take Attendance Action */}
                  {activeDay === getTodayCode() && (
                    <button
                      type="button"
                      onClick={() => navigate('/teacher/dashboard', { state: { fromSlot: slot } })}
                      className="w-full py-2 px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <CheckSquare className="w-3.5 h-3.5" /> Take Attendance
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}