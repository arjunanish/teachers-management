import React, { useState, useEffect } from 'react';
import { 
  Download, 
  CalendarCheck, 
  AlertCircle, 
  CheckCircle2, 
  Info, 
  Loader2,
  Calendar
} from 'lucide-react';
import studentService from '../../api/studentService';

export default function StudentAttendance() {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);
  const [selectedSemester, setSelectedSemester] = useState(null);

  useEffect(() => {
    let isMounted = true;
    studentService.getAttendance()
      .then(data => {
        if (!isMounted) return;
        setData(data);
        if (data?.current_semester) {
          setSelectedSemester(String(data.current_semester));
        } else if (data?.all_semesters?.length > 0) {
          setSelectedSemester(String(data.all_semesters[data.all_semesters.length - 1].semester));
        }
      })
      .catch(err => {
        console.error('Failed to load student attendance:', err);
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => { isMounted = false; };
  }, []);

  if (loading) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3 text-slate-500">
        <Loader2 className="w-8 h-8 animate-spin text-[#085447]" />
        <p className="text-xs font-semibold">Loading attendance statement...</p>
      </div>
    );
  }

  const summary = data?.summary_stats || {};
  const allSemesters = data?.all_semesters || [];
  const bySemester = data?.by_semester || {};
  const classTeacher = data?.class_teacher_name || 'Class Teacher';
  const updatedDate = data?.updated_through || new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

  const activeSemData = selectedSemester && bySemester[selectedSemester] 
    ? bySemester[selectedSemester] 
    : (allSemesters[allSemesters.length - 1] || {});

  const monthlyList = activeSemData.monthly_breakdown || [];
  const semWorking = activeSemData.total_working_days ?? activeSemData.working_days ?? 0;
  const semPresent = activeSemData.present_days ?? 0;
  const semAbsent = activeSemData.absent_days ?? 0;
  const semPct = activeSemData.attendance_pct ?? 0;
  const isMet = semPct >= 75;

  const handleDownload = () => {
    window.print();
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-8">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
            Student attendance
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Your semester-wise attendance statement · Updated through {updatedDate}
          </p>
        </div>
        <button
          onClick={handleDownload}
          className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-slate-200 hover:border-slate-300 rounded-xl text-xs font-bold text-slate-700 shadow-2xs transition cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-slate-500" />
          <span>Download statement</span>
        </button>
      </div>

      {/* 4 Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* All-semester attendance */}
        <div className="bg-white rounded-2xl border border-slate-200/70 p-5 shadow-2xs space-y-2">
          <p className="text-xs font-semibold text-slate-500">All-semester attendance</p>
          <div className="text-3xl font-black text-slate-900 tracking-tight font-mono">
            {summary.overall_pct !== undefined ? `${summary.overall_pct}%` : '—'}
          </div>
          <p className="text-[11px] text-slate-500 truncate">
            {summary.total_present || 0} present / {summary.total_working_days || 0} working days
          </p>
        </div>

        {/* Total present days */}
        <div className="bg-white rounded-2xl border border-slate-200/70 p-5 shadow-2xs space-y-2">
          <p className="text-xs font-semibold text-slate-500">Total present days</p>
          <div className="text-3xl font-black text-slate-900 tracking-tight font-mono">
            {summary.total_present !== undefined ? summary.total_present : '0'}
          </div>
          <p className="text-[11px] text-slate-500 truncate">
            Across recorded academic sessions
          </p>
        </div>

        {/* Total absent days */}
        <div className="bg-white rounded-2xl border border-slate-200/70 p-5 shadow-2xs space-y-2">
          <p className="text-xs font-semibold text-slate-500">Total absent days</p>
          <div className="text-3xl font-black text-slate-900 tracking-tight font-mono">
            {summary.total_absent !== undefined && summary.total_absent < 10 && summary.total_absent > 0
              ? `0${summary.total_absent}` 
              : (summary.total_absent || '0')}
          </div>
          <p className="text-[11px] text-slate-500 truncate">
            Recorded leaves and absences
          </p>
        </div>

        {/* Minimum requirement */}
        <div className="bg-white rounded-2xl border border-slate-200/70 p-5 shadow-2xs space-y-2">
          <p className="text-xs font-semibold text-slate-500">Minimum requirement</p>
          <div className="text-3xl font-black text-slate-900 tracking-tight font-mono">
            75%
          </div>
          <p className={`text-[11px] font-semibold truncate ${
            summary.threshold_met ? 'text-emerald-700' : 'text-amber-700'
          }`}>
            {summary.threshold_met ? 'Current attendance is above threshold' : 'Attention: below 75% requirement'}
          </p>
        </div>
      </div>

      {/* All-Semester Summary Table Card */}
      <div className="bg-white rounded-2xl border border-slate-200/70 p-6 shadow-2xs space-y-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">All-semester attendance</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Day-based totals · Present days + absent days = working days
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200/70 text-[11px] font-bold uppercase tracking-wider text-slate-500 bg-slate-50/50">
                <th className="py-2.5 px-3">Semester</th>
                <th className="py-2.5 px-3">Period Status</th>
                <th className="py-2.5 px-3 text-center">Working Days</th>
                <th className="py-2.5 px-3 text-center">Present Days</th>
                <th className="py-2.5 px-3 text-center">Absent Days</th>
                <th className="py-2.5 px-3 text-right">Attendance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {allSemesters.length > 0 ? (
                <>
                  {allSemesters.map((sem) => (
                    <tr 
                      key={sem.semester} 
                      onClick={() => setSelectedSemester(String(sem.semester))}
                      className={`hover:bg-slate-50/80 transition cursor-pointer ${
                        String(sem.semester) === selectedSemester ? 'bg-emerald-50/40 font-semibold' : ''
                      }`}
                    >
                      <td className="py-3 px-3 text-slate-900">
                        Semester {sem.semester}
                      </td>
                      <td className="py-3 px-3 text-slate-500">
                        <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          sem.status === 'Completed' ? 'bg-slate-100 text-slate-700' : 'bg-emerald-50 text-emerald-800'
                        }`}>
                          {sem.period_status || sem.status}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-center font-mono font-medium text-slate-800">
                        {sem.working_days}
                      </td>
                      <td className="py-3 px-3 text-center font-mono font-medium text-slate-800">
                        {sem.present_days}
                      </td>
                      <td className="py-3 px-3 text-center font-mono font-medium text-slate-800">
                        {sem.absent_days}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <span className={`inline-block px-2.5 py-0.5 rounded-full font-mono font-bold text-[11px] ${
                          sem.attendance_pct >= 75
                            ? 'bg-emerald-50 text-emerald-800'
                            : 'bg-rose-50 text-rose-800'
                        }`}>
                          {sem.attendance_pct}%
                        </span>
                      </td>
                    </tr>
                  ))}
                  {/* Totals Row */}
                  <tr className="bg-slate-50 font-bold border-t border-slate-200">
                    <td className="py-3 px-3 text-slate-900">All semesters</td>
                    <td className="py-3 px-3 text-slate-500 text-[11px]">To {updatedDate}</td>
                    <td className="py-3 px-3 text-center font-mono text-slate-900">{summary.total_working_days || 0}</td>
                    <td className="py-3 px-3 text-center font-mono text-slate-900">{summary.total_present || 0}</td>
                    <td className="py-3 px-3 text-center font-mono text-slate-900">{summary.total_absent || 0}</td>
                    <td className="py-3 px-3 text-right">
                      <span className="inline-block px-2.5 py-0.5 rounded-full font-mono font-bold text-[11px] bg-[#085447] text-white">
                        {summary.overall_pct || 0}%
                      </span>
                    </td>
                  </tr>
                </>
              ) : (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400 text-xs">
                    No attendance records logged by faculty for your class yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Semester Selector Pills */}
      {allSemesters.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {allSemesters.map((sem) => {
            const isSelected = String(sem.semester) === selectedSemester;
            return (
              <button
                key={sem.semester}
                onClick={() => setSelectedSemester(String(sem.semester))}
                className={`px-4 py-1.5 rounded-full text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                  isSelected
                    ? 'bg-[#085447] text-white shadow-2xs'
                    : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                Semester {sem.semester} {sem.is_current ? '· Current' : ''}
              </button>
            );
          })}
        </div>
      )}

      {/* Selected Semester Detail & Monthly Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Card: Semester Gauge */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/70 p-6 shadow-2xs flex flex-col justify-between space-y-6">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Semester {selectedSemester || 3} {activeSemData.is_current ? '· Current' : ''}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {semWorking} working days to date
            </p>
          </div>

          <div className="space-y-4">
            <div className="text-4xl sm:text-5xl font-black text-slate-900 font-mono tracking-tight">
              {semPct}%
            </div>

            {/* Progress Bar */}
            <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
              <div 
                className="h-full bg-[#085447] rounded-full transition-all duration-500"
                style={{ width: `${Math.min(100, semPct)}%` }}
              />
            </div>

            <div className="flex items-center justify-between text-xs text-slate-600 font-semibold">
              <span>{semPresent} present</span>
              <span>{semAbsent} absent</span>
            </div>

            <span className={`inline-block px-3 py-1 rounded-full text-[11px] font-bold ${
              isMet 
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' 
                : 'bg-rose-50 text-rose-800 border border-rose-200'
            }`}>
              {isMet ? 'Attendance requirement met' : 'Below 75% attendance threshold'}
            </span>

            <p className="text-[11px] text-slate-400 leading-relaxed pt-2">
              Semester attendance is calculated strictly using actual class working days, not an average of monthly percentages.
            </p>
          </div>

          <div className="text-[11px] text-slate-400">
            Recorded through digital faculty marking
          </div>
        </div>

        {/* Right Card: Monthly Breakdown */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/70 p-6 shadow-2xs space-y-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">Monthly breakdown</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Semester {selectedSemester || 3} · Reconciles to {semPresent} / {semWorking} days
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200/70 text-[11px] font-bold uppercase tracking-wider text-slate-500 bg-slate-50/50">
                  <th className="py-2.5 px-3">Month</th>
                  <th className="py-2.5 px-3 text-center">Working</th>
                  <th className="py-2.5 px-3 text-center">Present</th>
                  <th className="py-2.5 px-3 text-center">Absent</th>
                  <th className="py-2.5 px-3 text-right">Attendance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {monthlyList.length > 0 ? (
                  <>
                    {monthlyList.map((m, idx) => (
                      <tr key={idx} className="hover:bg-slate-50/60 transition">
                        <td className="py-3 px-3 font-semibold text-slate-800">
                          {m.month}
                        </td>
                        <td className="py-3 px-3 text-center font-mono text-slate-700">
                          {m.working}
                        </td>
                        <td className="py-3 px-3 text-center font-mono text-slate-700">
                          {m.present}
                        </td>
                        <td className="py-3 px-3 text-center font-mono text-slate-700">
                          {m.absent}
                        </td>
                        <td className="py-3 px-3 text-right">
                          <span className={`inline-block px-2 py-0.5 rounded-full font-mono font-bold text-[11px] ${
                            m.attendance_pct >= 75
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-rose-50 text-rose-800'
                          }`}>
                            {m.attendance_pct}%
                          </span>
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-slate-50 font-bold border-t border-slate-200">
                      <td className="py-2.5 px-3 text-slate-900">Semester total</td>
                      <td className="py-2.5 px-3 text-center font-mono">{semWorking}</td>
                      <td className="py-2.5 px-3 text-center font-mono">{semPresent}</td>
                      <td className="py-2.5 px-3 text-center font-mono">{semAbsent}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-[#085447]">{semPct}%</td>
                    </tr>
                  </>
                ) : (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-400 text-xs">
                      No monthly breakdown available for Semester {selectedSemester || ''}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <p className="text-[11px] text-slate-400">
            Holidays and institutional non-working days are excluded.
          </p>
        </div>
      </div>

      {/* Need an Attendance Correction? Box */}
      <div className="p-4 bg-white rounded-2xl border border-slate-200/70 shadow-2xs flex items-start gap-3">
        <Info className="w-5 h-5 text-[#085447] shrink-0 mt-0.5" />
        <div className="text-xs space-y-0.5">
          <p className="font-bold text-slate-900">Need an attendance correction?</p>
          <p className="text-slate-500 leading-relaxed">
            If a recorded day is incorrect, contact Prof. <span className="font-semibold text-slate-700">{classTeacher}</span> with the date and supporting evidence within 7 working days. Approved leave remains an absent day in this statement.
          </p>
        </div>
      </div>

      {/* Institutional Metadata Footer */}
      <div className="pt-3 border-t border-slate-200/60 flex flex-col sm:flex-row items-center justify-between text-[11px] text-slate-400 gap-1">
        <span>CHMM College {data?.student_info?.department ? `· Department of ${data.student_info.department}` : ''} · Attendance Statement</span>
        {data?.student_info?.academic_year && <span>Academic year {data.student_info.academic_year}</span>}
      </div>
    </div>
  );
}
