import React, { useState, useEffect } from 'react';
import { Printer, AlertCircle, Loader2, ShieldCheck } from 'lucide-react';
import studentService from '../../api/studentService';

const StudentProgressReport = () => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [report, setReport] = useState(null);

  useEffect(() => {
    let isMounted = true;
    const fetchReport = async () => {
      try {
        setLoading(true);
        setError('');
        const data = await studentService.getProgressReport();
        if (!isMounted) return;
        setReport(data);
      } catch (err) {
        if (!isMounted) return;
        setError(err.response?.data?.detail || 'Unable to load consolidated progress report.');
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchReport();
    return () => {
      isMounted = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-2.5 text-slate-500">
        <Loader2 className="w-7 h-7 animate-spin text-[#085447]" />
        <p className="text-xs font-semibold">Generating consolidated progress report...</p>
      </div>
    );
  }

  const student = report?.student || {};
  const attendanceRows = report?.attendance_statement || [];
  const academicRows = report?.academic_performance || [];
  const registeredCourses = report?.registered_courses || [];
  const disciplinary = report?.disciplinary_summary || {};
  const statusSummary = report?.overall_status || {};

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-5 py-3.5 space-y-3.5 text-slate-800">
      {/* Compact Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
            Overall progress report
          </h1>
          <p className="text-xs text-slate-500">
            Consolidated academic record · {report?.semester_range_label || 'Active semesters'}
            {report?.generated_date ? ` · Generated ${report.generated_date}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#085447] rounded-xl hover:bg-[#064237] transition self-start sm:self-auto cursor-pointer"
        >
          <Printer className="w-3.5 h-3.5" />
          Print / Save PDF
        </button>
      </div>

      {error && (
        <div className="px-4 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}

      {/* Student Identity Summary Banner */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-full bg-teal-50 border border-teal-200 flex items-center justify-center font-bold text-sm text-[#085447] overflow-hidden shrink-0">
              {student.photo_url ? (
                <img src={student.photo_url} alt={student.full_name} className="w-full h-full object-cover" />
              ) : (
                (student.full_name || 'ST').slice(0, 2).toUpperCase()
              )}
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">{student.full_name || '—'}</h2>
              <p className="text-xs text-slate-500">
                {[
                  student.admission_number || student.roll_number,
                  student.department_name,
                  student.current_semester ? `Semester ${student.current_semester}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 self-start sm:self-auto">
            <ShieldCheck className="w-3.5 h-3.5" />
            {statusSummary.badge || 'Good standing'}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2.5 border-t border-slate-100 text-xs">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">University Reg. No</p>
            <p className="font-mono font-semibold text-slate-800 mt-0.5">{student.university_reg_no || 'Pending'}</p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Batch</p>
            <p className="font-semibold text-slate-800 mt-0.5">{student.batch_name || '—'}</p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Class Teacher</p>
            <p className="font-semibold text-slate-800 mt-0.5">{student.class_teacher_name || '—'}</p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Guardian Contact</p>
            <p className="font-semibold text-slate-800 mt-0.5 truncate">
              {student.guardian_name ? `${student.guardian_name}${student.guardian_phone ? ` · ${student.guardian_phone}` : ''}` : '—'}
            </p>
          </div>
        </div>
      </div>

      {/* Attendance Statement */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs space-y-2.5">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Attendance statement</h2>
          <p className="text-[11px] text-slate-500">Semester-wise working days and attendance percentage</p>
        </div>

        {attendanceRows.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400 bg-slate-50/70 rounded-lg border border-dashed border-slate-200">
            No attendance records recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                  <th className="py-2 px-3">Semester</th>
                  <th className="py-2 px-3">Status</th>
                  <th className="py-2 px-3">Working Days</th>
                  <th className="py-2 px-3">Present Days</th>
                  <th className="py-2 px-3">Absent Days</th>
                  <th className="py-2 px-3 text-right">Attendance %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {attendanceRows.map((row, idx) => (
                  <tr
                    key={idx}
                    className={row.is_summary ? 'bg-slate-50/90 font-bold text-slate-900' : 'hover:bg-slate-50/70'}
                  >
                    <td className="py-2 px-3">{row.label}</td>
                    <td className="py-2 px-3 text-slate-600">{row.status}</td>
                    <td className="py-2 px-3 font-mono">{row.working_days ?? 0}</td>
                    <td className="py-2 px-3 font-mono">{row.present_days ?? 0}</td>
                    <td className="py-2 px-3 font-mono">{row.absent_days ?? 0}</td>
                    <td className="py-2 px-3 text-right font-mono font-bold text-[#085447]">
                      {row.attendance_pct !== null && row.attendance_pct !== undefined ? `${row.attendance_pct}%` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Academic Performance */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs space-y-2.5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Academic performance</h2>
            <p className="text-[11px] text-slate-500">Completed semester results and ongoing internal assessments</p>
          </div>
          {report?.cumulative_cgpa !== null && report?.cumulative_cgpa !== undefined && (
            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-teal-50 text-[#085447] border border-teal-200">
              CGPA {Number(report.cumulative_cgpa).toFixed(2)} / 10
            </span>
          )}
        </div>

        {academicRows.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400 bg-slate-50/70 rounded-lg border border-dashed border-slate-200">
            No semester examination or internal mark statements published yet.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                  <th className="py-2 px-3">Semester</th>
                  <th className="py-2 px-3">Internal</th>
                  <th className="py-2 px-3">ESE</th>
                  <th className="py-2 px-3">Total</th>
                  <th className="py-2 px-3">Credits</th>
                  <th className="py-2 px-3">SGPA</th>
                  <th className="py-2 px-3">CGPA</th>
                  <th className="py-2 px-3">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {academicRows.map((row) => (
                  <tr key={row.semester} className="hover:bg-slate-50/70">
                    <td className="py-2 px-3 font-semibold text-slate-800">Semester {row.semester}</td>
                    <td className="py-2 px-3 font-mono">{row.internal ?? '—'}</td>
                    <td className="py-2 px-3 text-slate-600">{row.ese ?? 'Awaiting'}</td>
                    <td className="py-2 px-3 font-medium">{row.total ?? 'Not final'}</td>
                    <td className="py-2 px-3 font-mono">{row.credits ?? '—'}</td>
                    <td className="py-2 px-3 font-mono font-semibold">{row.sgpa ?? '—'}</td>
                    <td className="py-2 px-3 font-mono font-semibold">{row.cgpa ?? '—'}</td>
                    <td className="py-2 px-3 text-slate-600">{row.result}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Registered Courses + Bottom 2 Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs space-y-2.5">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Registered courses</h2>
            <p className="text-[11px] text-slate-500">Current and verified FYUGP course registrations</p>
          </div>

          {registeredCourses.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400 bg-slate-50/70 rounded-lg border border-dashed border-slate-200">
              No registered courses recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200 max-h-56 overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-50">
                  <tr className="text-[10px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                    <th className="py-2 px-3">Code</th>
                    <th className="py-2 px-3">Course Name</th>
                    <th className="py-2 px-3">Type</th>
                    <th className="py-2 px-3">Credits</th>
                    <th className="py-2 px-3">Sem</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {registeredCourses.map((c, idx) => (
                    <tr key={`${c.course_code}-${idx}`} className="hover:bg-slate-50/70">
                      <td className="py-2 px-3 font-mono font-semibold text-slate-800">{c.course_code}</td>
                      <td className="py-2 px-3 text-slate-700">{c.course_name}</td>
                      <td className="py-2 px-3 text-slate-500">{c.course_type}</td>
                      <td className="py-2 px-3 font-mono">{c.credits}</td>
                      <td className="py-2 px-3">S{c.semester}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 space-y-3.5">
          <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs space-y-2">
            <h2 className="text-sm font-bold text-slate-900">Disciplinary & fine statement</h2>
            <div className="grid grid-cols-3 gap-2 pt-1 text-xs bg-slate-50 p-3 rounded-lg border border-slate-200/70">
              <div>
                <p className="text-[10px] font-semibold uppercase text-slate-400">Actions</p>
                <p className="font-bold text-slate-800 mt-0.5">{disciplinary.total_actions ?? 0}</p>
              </div>
              <div>
                <p className="text-[10px] font-semibold uppercase text-slate-400">Open Cases</p>
                <p className="font-bold text-slate-800 mt-0.5">{disciplinary.open_cases ?? 0}</p>
              </div>
              <div>
                <p className="text-[10px] font-semibold uppercase text-slate-400">Fine Status</p>
                <p className="font-bold text-emerald-700 mt-0.5">
                  {disciplinary.outstanding_fine > 0 ? `₹${disciplinary.outstanding_fine} Due` : 'Clear · ₹0'}
                </p>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs space-y-1.5">
            <h2 className="text-sm font-bold text-slate-900">Overall academic status</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              {statusSummary.note || 'Academic standing and attendance compliance are actively tracked for your current semester.'}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default StudentProgressReport;