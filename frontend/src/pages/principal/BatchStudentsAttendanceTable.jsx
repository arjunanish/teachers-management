import React, { useMemo, useState } from 'react';
import { UserCheck, Search, ArrowLeft, GraduationCap, Percent } from 'lucide-react';

export default function BatchStudentsAttendanceTable({
  department,
  batch,
  onBackToBatches,
}) {
  const [search, setSearch] = useState('');

  const classTeacherName =
    batch?.class_teacher_name ||
    batch?.class_teacher?.full_name ||
    batch?.class_teacher?.name ||
    batch?.class_teacher?.username ||
    'Not Assigned';

  const classTeacherEmail = batch?.class_teacher?.email || batch?.class_teacher_email || '';

  const students = useMemo(() => {
    const rawList = Array.isArray(batch?.students) ? batch.students : [];
    const q = search.trim().toLowerCase();
    if (!q) return rawList;
    return rawList.filter((st) => {
      const name = st.full_name || st.name || '';
      const roll = st.roll_number || st.register_number || st.admission_number || '';
      return `${name} ${roll}`.toLowerCase().includes(q);
    });
  }, [batch, search]);

  const getPctBadgeStyle = (pct) => {
    if (pct === null || pct === undefined || Number.isNaN(Number(pct))) {
      return 'bg-slate-100 text-slate-500 border-slate-200';
    }
    const val = Number(pct);
    if (val >= 75) return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    if (val >= 65) return 'bg-amber-50 text-amber-800 border-amber-200';
    return 'bg-rose-50 text-rose-700 border-rose-200';
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-5 space-y-5 animate-fadeIn">
      {/* Top Bar: Back + Batch Title + Class Teacher Info */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={onBackToBatches}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#085447] hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to {department?.department_code || 'Department'} Batches</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-black text-slate-900">
              {batch?.batch_label || batch?.name || 'Batch'}
            </h3>
            {batch?.semester_label && (
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-teal-50 text-[#085447] border border-teal-200">
                {batch.semester_label}
              </span>
            )}
            {batch?.as_on_date && (
              <span className="text-[11px] text-slate-500 font-medium">
                As on {batch.as_on_date}
              </span>
            )}
          </div>
        </div>

        {/* Assigned Class Teacher Card */}
        <div className="flex items-center gap-3 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80 shrink-0">
          <div className="w-9 h-9 rounded-xl bg-[#085447] text-white flex items-center justify-center shrink-0">
            <UserCheck className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#0d7363]">
              Class Teacher
            </p>
            <p className="text-xs font-black text-slate-900 truncate">{classTeacherName}</p>
            {classTeacherEmail && (
              <p className="text-[10px] text-slate-500 truncate">{classTeacherEmail}</p>
            )}
          </div>
        </div>
      </div>

      {/* Search & Count */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-700">
          <GraduationCap className="w-4 h-4 text-[#085447]" />
          <span>Students &amp; Cumulative Attendance ({students.length})</span>
          {batch?.average_attendance_percentage !== undefined &&
            batch?.average_attendance_percentage !== null && (
              <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-emerald-50 text-[#085447] border border-emerald-200">
                Batch Avg: {Number(batch.average_attendance_percentage).toFixed(1)}%
              </span>
            )}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search student name or roll no..."
            className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:bg-white focus:border-[#085447]"
          />
        </div>
      </div>

      {/* Students + Attendance Table */}
      {students.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl bg-slate-50/40">
          No students found for this batch.
        </div>
      ) : (
        <div className="overflow-x-auto border border-slate-200/70 rounded-xl">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200/70 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">#</th>
                <th className="py-3 px-4">Roll / Reg No</th>
                <th className="py-3 px-4">Student Name</th>
                <th className="py-3 px-4 text-center">Present / Total</th>
                <th className="py-3 px-4 text-right">
                  <span className="inline-flex items-center gap-1">
                    <Percent className="w-3 h-3 text-[#085447]" />
                    Attendance %
                  </span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {students.map((st, index) => {
                const name = st.full_name || st.name || 'Student';
                const roll = st.roll_number || st.register_number || st.admission_number || '—';
                const presentDays = st.present_days ?? st.attended_sessions ?? null;
                const totalDays = st.total_days ?? st.total_sessions ?? null;
                const pct =
                  st.attendance_percentage !== undefined && st.attendance_percentage !== null
                    ? Number(st.attendance_percentage)
                    : null;

                return (
                  <tr key={st.id || st.enrollment_id || index} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-semibold text-slate-400">{index + 1}</td>
                    <td className="py-3 px-4 font-mono font-bold text-slate-700">{roll}</td>
                    <td className="py-3 px-4 font-bold text-slate-900">{name}</td>
                    <td className="py-3 px-4 text-center font-mono text-slate-600">
                      {presentDays !== null && totalDays !== null
                        ? `${presentDays} / ${totalDays}`
                        : '—'}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center justify-end gap-2.5">
                        {pct !== null && !Number.isNaN(pct) && (
                          <div className="hidden sm:block w-20 h-1.5 rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                pct >= 75
                                  ? 'bg-emerald-500'
                                  : pct >= 65
                                  ? 'bg-amber-500'
                                  : 'bg-rose-500'
                              }`}
                              style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                            />
                          </div>
                        )}
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-black border ${getPctBadgeStyle(
                            pct
                          )}`}
                        >
                          {pct !== null && !Number.isNaN(pct) ? `${pct.toFixed(1)}%` : '—'}
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}