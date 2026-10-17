import React, { useState, useEffect } from 'react';
import {
  Calendar,
  Clock,
  CheckCircle,
  XCircle,
  AlertCircle,
  Lock,
  Edit2,
  Search,
  Filter,
  RefreshCw
} from 'lucide-react';
import { teacherService } from '../../api/teacherService';

export default function TeacherAttendanceHistory() {
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedAssignment, setSelectedAssignment] = useState('');
  const [assignments, setAssignments] = useState([]);

  const loadData = async () => {
    try {
      setLoading(true);
      const [historyData, classData] = await Promise.all([
        teacherService.getMyAttendanceHistory(selectedAssignment ? { assignment_id: selectedAssignment } : {}),
        teacherService.getMySubjectAssignments()
      ]);
      setSessions(historyData || []);
      setAssignments(Array.isArray(classData) ? classData : classData?.results || []);
    } catch (err) {
      console.error('Failed to load attendance history:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [selectedAssignment]);

  return (
    <div className="w-full max-w-[1500px] mx-auto space-y-5 animate-fadeIn pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <span className="text-[10px] font-black uppercase tracking-wider text-teal-700 bg-teal-50 px-2.5 py-1 rounded-md border border-teal-200">
            AUDIT LOG & ROLL HISTORY
          </span>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight mt-1.5">
            Attendance History
          </h1>
          <p className="text-xs text-slate-400 font-medium">
            Review submitted roll calls. Sessions remain editable for 24 hours after creation.
          </p>
        </div>

        <button
          onClick={loadData}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition self-start sm:self-auto cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {/* Filter Bar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] flex flex-wrap items-center gap-3">
        <div className="w-full sm:w-64">
          <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
            Filter by Subject
          </label>
          <select
            value={selectedAssignment}
            onChange={(e) => setSelectedAssignment(e.target.value)}
            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-teal-700"
          >
            <option value="">All Subjects & Classes</option>
            {assignments.map((a) => (
              <option key={a.id} value={a.id}>
                {a.subject_code} · {a.academic_class_name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Sessions Table */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.02)] overflow-hidden">
        {loading ? (
          <div className="py-20 text-center text-xs text-slate-400">Loading session history...</div>
        ) : sessions.length === 0 ? (
          <div className="py-20 text-center text-xs text-slate-400">No attendance sessions recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-100 text-[10px] uppercase font-bold text-slate-400">
                <tr>
                  <th className="py-3 px-4">Session Date</th>
                  <th className="py-3 px-4">Period</th>
                  <th className="py-3 px-4">Subject</th>
                  <th className="py-3 px-4">Class</th>
                  <th className="py-3 px-4 text-center">Present / Total</th>
                  <th className="py-3 px-4 text-center">Attendance %</th>
                  <th className="py-3 px-4 text-center">Status</th>
                  <th className="py-3 px-4 text-right">Recorded At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {sessions.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/50 transition">
                    <td className="py-3.5 px-4 font-mono font-bold text-slate-800">
                      {s.session_date}
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="px-2 py-0.5 rounded bg-slate-100 font-bold text-slate-700">
                        Period {s.period_number}
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="font-bold text-slate-900 block">{s.subject_name}</span>
                      <span className="text-[10px] font-mono text-slate-400">{s.subject_code}</span>
                    </td>
                    <td className="py-3.5 px-4 text-slate-600">{s.class_name}</td>
                    <td className="py-3.5 px-4 text-center font-semibold text-slate-700">
                      {s.present_count} / {s.total_students}
                    </td>
                    <td className="py-3.5 px-4 text-center">
                      <span className="font-bold text-teal-800 bg-teal-50 px-2 py-0.5 rounded-full border border-teal-200">
                        {s.attendance_percentage}%
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-center">
                      {s.can_edit ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                          <Edit2 className="w-2.5 h-2.5" /> Editable
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                          <Lock className="w-2.5 h-2.5" /> Locked
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono text-[11px] text-slate-400">
                      {s.created_at}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}