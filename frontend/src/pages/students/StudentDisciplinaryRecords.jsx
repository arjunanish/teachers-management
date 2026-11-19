import React, { useState, useEffect, useMemo } from 'react';
import {
  Download,
  ShieldCheck,
  AlertTriangle,
  AlertCircle,
  Loader2,
  Mail,
  UserCheck,
} from 'lucide-react';
import studentService from '../../api/studentService';

const StudentDisciplinaryRecords = () => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState(null);
  const [selectedSem, setSelectedSem] = useState('ALL');

  useEffect(() => {
    let isMounted = true;
    const fetchRecords = async () => {
      try {
        setLoading(true);
        setError('');
        const res = await studentService.getDisciplinaryRecords();
        if (!isMounted) return;
        setData(res);
      } catch (err) {
        if (!isMounted) return;
        setError(err.response?.data?.detail || 'Unable to load disciplinary records.');
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchRecords();
    return () => {
      isMounted = false;
    };
  }, []);

  const student = data?.student || {};
  const summary = data?.summary || {};
  const records = data?.records || [];
  const semesterTabs = data?.semester_tabs || [];

  const filteredRecords = useMemo(() => {
    if (selectedSem === 'ALL') return records;
    return records.filter((r) => String(r.semester) === String(selectedSem));
  }, [records, selectedSem]);

  if (loading) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-2.5 text-slate-500">
        <Loader2 className="w-7 h-7 animate-spin text-[#085447]" />
        <p className="text-xs font-semibold">Loading conduct & disciplinary records...</p>
      </div>
    );
  }

  const isClear = (summary.open_cases ?? 0) === 0 && (summary.outstanding_fines ?? 0) === 0 && records.length === 0;

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-5 py-3.5 space-y-3.5 text-slate-800">
      {/* Compact Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
            Disciplinary records
          </h1>
          <p className="text-xs text-slate-500">
            Official conduct record, administrative actions, and fine clearance status
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#085447] bg-white border border-slate-200 rounded-xl hover:bg-teal-50/60 transition self-start sm:self-auto cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          Download conduct statement
        </button>
      </div>

      {error && (
        <div className="px-4 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}

      {/* Top 4 Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200/80 p-3.5 shadow-2xs">
          <p className="text-[11px] font-semibold text-slate-500">Disciplinary status</p>
          <p className={`text-2xl font-black mt-1 ${isClear ? 'text-slate-900' : 'text-amber-700'}`}>
            {summary.status_label || (isClear ? 'Clear' : 'Action Recorded')}
          </p>
          <p className="text-[11px] text-slate-400 mt-1">
            {records.length === 0 ? 'No actions recorded' : `${records.length} total entry(s)`}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-3.5 shadow-2xs">
          <p className="text-[11px] font-semibold text-slate-500">Open cases</p>
          <p className="text-2xl font-black text-slate-900 font-mono mt-1">
            {String(summary.open_cases ?? 0).padStart(2, '0')}
          </p>
          <p className="text-[11px] text-slate-400 mt-1">
            {(summary.open_cases ?? 0) === 0 ? 'No follow-up required' : 'Pending resolution'}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-3.5 shadow-2xs">
          <p className="text-[11px] font-semibold text-slate-500">Resolved cases</p>
          <p className="text-2xl font-black text-slate-900 font-mono mt-1">
            {String(summary.resolved_cases ?? 0).padStart(2, '0')}
          </p>
          <p className="text-[11px] text-slate-400 mt-1">Closed records</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-3.5 shadow-2xs">
          <p className="text-[11px] font-semibold text-slate-500">Outstanding fines</p>
          <p className="text-2xl font-black text-slate-900 font-mono mt-1">
            ₹{summary.outstanding_fines ?? 0}
          </p>
          <p className="text-[11px] text-slate-400 mt-1">
            {(summary.outstanding_fines ?? 0) === 0 ? 'Fine status: Clear' : 'Payment pending'}
          </p>
        </div>
      </div>

      {/* Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setSelectedSem('ALL')}
          className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition border cursor-pointer ${
            selectedSem === 'ALL'
              ? 'bg-[#085447] text-white border-[#085447]'
              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
          }`}
        >
          All semesters
        </button>
        {semesterTabs.map((sem) => (
          <button
            key={sem}
            type="button"
            onClick={() => setSelectedSem(sem)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition border cursor-pointer ${
              String(selectedSem) === String(sem)
                ? 'bg-[#085447] text-white border-[#085447]'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            Semester {sem}
          </button>
        ))}
      </div>

      {/* Main Disciplinary Action Register */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs space-y-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Disciplinary action register</h2>
          <p className="text-[11px] text-slate-500">
            {[student.full_name, student.admission_number || student.roll_number]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>

        {filteredRecords.length === 0 ? (
          <div className="py-10 text-center bg-slate-50/70 rounded-xl border border-dashed border-slate-200 space-y-2">
            <div className="w-10 h-10 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center mx-auto">
              <ShieldCheck className="w-5 h-5 text-[#085447]" />
            </div>
            <p className="text-sm font-bold text-slate-800">No disciplinary actions recorded</p>
            <p className="text-xs text-slate-500">
              Your conduct record is clear. No warnings, sanctions, or pending fines are logged.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-3">Semester</th>
                  <th className="py-2.5 px-3">Reason / Incident</th>
                  <th className="py-2.5 px-3">Action / Fine</th>
                  <th className="py-2.5 px-3">Current Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRecords.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 whitespace-nowrap font-medium text-slate-700">{rec.date}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap">Semester {rec.semester}</td>
                    <td className="py-2.5 px-3 text-slate-800 font-medium">{rec.reason}</td>
                    <td className="py-2.5 px-3 text-slate-600">
                      {rec.action_taken}
                      {rec.fine_amount > 0 ? ` (Fine: ₹${rec.fine_amount})` : ''}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          (rec.status || '').toLowerCase() === 'resolved' || (rec.status || '').toLowerCase() === 'paid'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-amber-50 text-amber-700 border border-amber-200'
                        }`}
                      >
                        <AlertTriangle className="w-3 h-3" />
                        {rec.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Bottom 2 Informational Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs space-y-2 text-xs">
          <h2 className="text-sm font-bold text-slate-900">Understanding your conduct record</h2>
          <p className="text-slate-600 leading-relaxed">
            Official warnings, disciplinary actions, and fine records logged by your Class Teacher or Department Office appear here automatically. Only authorized faculty can update or close a record.
          </p>
        </div>

        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs space-y-2 text-xs">
          <h2 className="text-sm font-bold text-slate-900">Need clarification?</h2>
          <div className="space-y-1.5 text-slate-600">
            <p className="flex items-center gap-2 font-semibold text-slate-800">
              <UserCheck className="w-3.5 h-3.5 text-[#085447]" />
              {student.class_teacher_name || 'Assigned Class Teacher'}
              {student.department_name ? ` · ${student.department_name}` : ''}
            </p>
            {student.class_teacher_email && (
              <p className="flex items-center gap-2">
                <Mail className="w-3.5 h-3.5 text-slate-400" />
                {student.class_teacher_email}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default StudentDisciplinaryRecords;