import { useState, useEffect, useCallback } from 'react';
import {
  ArrowLeft,
  Award,
  BookOpen,
  CheckCircle2,
  Clock,
  Loader2,
  Printer,
  RefreshCw,
  ShieldCheck,
  User,
  X,
  XCircle,
} from 'lucide-react';
import mcaBasketService from '../../../../api/pg/mcaBasketService';

const fmtNum = (val) => {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) {
    return '—';
  }
  const num = Number(val);
  return Number.isInteger(num) ? String(num) : num.toFixed(2);
};

const MODE_LABELS = {
  STANDARD: 'Theory / Lab',
  DISSERTATION: 'Dissertation (CA ≥50% & ESA ≥50%)',
  VIVA: 'Comprehensive Viva (≥50%)',
  SKILL_ENHANCEMENT: 'Skill / Audit / MOOC (Non-SGPA)',
};

const ResultBadge = ({ result }) => {
  const r = String(result || 'PENDING');
  if (r === 'P') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10.5px] font-bold">
        <CheckCircle2 className="w-3 h-3" />
        P
      </span>
    );
  }
  if (r === 'F' || r === 'Ab' || r === 'CI') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-800 border border-rose-200 text-[10.5px] font-bold">
        <XCircle className="w-3 h-3" />
        {r}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[10.5px] font-bold">
      <Clock className="w-3 h-3" />
      Pending
    </span>
  );
};

/**
 * PG MCA Semester Grade Memorandum.
 * Strictly consumes /api/pg/mca/results/<student_id>/<semester>/ as single backend source of truth:
 *   - student_info card (#085447 CHMM Emerald styling)
 *   - graded_courses table (with S4 Dissertation dual-50% indicator & S4 Viva)
 *   - skill_enhancement_courses table (MCA-SE-* excluded from SGPA/credits)
 *   - total_credits, sgpa, and semester_status ('Semester PASSED' | 'Semester FAILED')
 */
export default function McaSemesterMemorandum({
  studentId = null,
  initialSemester = null,
  scope = '',
  onBack = null,
  onClose = null,
  backLabel = 'Back to Students List',
}) {
  const [selectedSem, setSelectedSem] = useState(
    initialSemester ? Number(initialSemester) : null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [payload, setPayload] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);

  const reload = useCallback(() => setReloadTick((n) => n + 1), []);

  useEffect(() => {
    let active = true;
    const params = {};
    if (scope) params.scope = scope;

    Promise.resolve()
      .then(() => {
        if (!active) return null;
        setLoading(true);
        setError('');
        return mcaBasketService.getSemesterResults(studentId, selectedSem, params);
      })
      .then((res) => {
        if (!active || !res) return;
        setPayload(res);
        if (!selectedSem && res?.semester) {
          setSelectedSem(Number(res.semester));
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err?.response?.data?.detail ||
            err?.message ||
            'Unable to load PG MCA Semester Grade Memorandum.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [studentId, selectedSem, scope, reloadTick]);

  const studentInfo = payload?.student_info || {};
  const gradedCourses = Array.isArray(payload?.graded_courses) ? payload.graded_courses : [];
  const skillCourses = Array.isArray(payload?.skill_enhancement_courses)
    ? payload.skill_enhancement_courses
    : [];
  const availableSemesters = Array.isArray(payload?.available_semesters)
    ? payload.available_semesters
    : [1, 2, 3, 4];
  const activeSem = Number(payload?.semester || selectedSem || 1);
  const isSemPassed = payload?.semester_status === 'Semester PASSED';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <div className="flex items-center gap-2">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {backLabel}
            </button>
          )}
          <div className="inline-flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
            {availableSemesters.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSelectedSem(s)}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                  activeSem === s
                    ? 'bg-[#085447] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Sem {s}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={reload}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#085447] text-white text-xs font-bold hover:bg-[#064238] transition"
          >
            <Printer className="w-3.5 h-3.5" />
            Print / Save PDF
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 transition"
            >
              <X className="w-3.5 h-3.5" />
              Close
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
          <span>Loading PG MCA Semester Grade Memorandum...</span>
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-xs font-semibold text-rose-800">
          {error}
        </div>
      ) : (
        <>
          {/* Student Profile & Memorandum Summary Header */}
          <div className="rounded-2xl overflow-hidden border border-slate-200 bg-white shadow-xs">
            <div className="bg-[#085447] text-white px-5 py-4 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-white/15 border border-white/20 flex items-center justify-center text-lg font-extrabold">
                  {(studentInfo.name || 'S').charAt(0).toUpperCase()}
                </div>
                <div>
                  <p className="text-[10.5px] uppercase tracking-wider font-bold text-emerald-200">
                    PG MCA · Semester {activeSem} Grade Memorandum
                  </p>
                  <h2 className="text-lg font-extrabold leading-tight">
                    {studentInfo.name || 'MCA Student'}
                  </h2>
                  <p className="text-xs text-emerald-100 mt-0.5">
                    {studentInfo.programme || 'Master of Computer Applications'}
                    {studentInfo.batch ? ` · ${studentInfo.batch}` : ''}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="rounded-xl bg-white/10 border border-white/15 px-3.5 py-2 text-center">
                  <p className="text-[10px] uppercase font-bold text-emerald-200">Graded Credits</p>
                  <p className="text-base font-extrabold">{payload?.total_credits ?? 0}</p>
                </div>
                <div className="rounded-xl bg-white/10 border border-white/15 px-3.5 py-2 text-center min-w-[78px]">
                  <p className="text-[10px] uppercase font-bold text-emerald-200">SGPA</p>
                  <p className="text-base font-extrabold">
                    {payload?.sgpa !== null && payload?.sgpa !== undefined
                      ? Number(payload.sgpa).toFixed(2)
                      : '—'}
                  </p>
                </div>
                <div
                  className={`rounded-xl px-3.5 py-2 border text-xs font-extrabold flex items-center gap-1.5 ${
                    isSemPassed
                      ? 'bg-emerald-500/20 border-emerald-300/40 text-white'
                      : 'bg-rose-500/25 border-rose-300/40 text-white'
                  }`}
                >
                  {isSemPassed ? (
                    <ShieldCheck className="w-4 h-4" />
                  ) : (
                    <XCircle className="w-4 h-4" />
                  )}
                  <span>{payload?.semester_status || 'Semester FAILED'}</span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 px-5 py-3.5 bg-slate-50/70 border-b border-slate-200 text-xs">
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                  <User className="w-3 h-3" /> Register / Univ. No
                </p>
                <p className="font-bold text-slate-800 mt-0.5 font-mono">
                  {studentInfo.register_number || studentInfo.admission_number || '—'}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">Roll No / Admission</p>
                <p className="font-bold text-slate-800 mt-0.5">
                  {studentInfo.roll_number || studentInfo.admission_number || '—'}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">Cohort / Class</p>
                <p className="font-bold text-slate-800 mt-0.5">{studentInfo.class_name || 'MCA PG'}</p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">Scope</p>
                <p className="font-bold text-slate-800 mt-0.5">
                  {payload?.is_partial_subject_teacher_view
                    ? 'Assigned Subjects Only'
                    : 'Full Semester Record'}
                </p>
              </div>
            </div>
          </div>

          {/* Graded Courses Table */}
          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Award className="w-4 h-4 text-[#085447]" />
                <h3 className="text-sm font-extrabold text-slate-900">
                  Semester {activeSem} Graded Courses
                </h3>
              </div>
              <span className="text-[11px] font-semibold text-slate-500">
                Total SGPA Credits: <strong className="text-slate-900">{payload?.total_credits ?? 0}</strong>
              </span>
            </div>

            {gradedCourses.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No graded courses recorded for Semester {activeSem} yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-[10.5px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                      <th className="py-2.5 px-4 font-bold">Code</th>
                      <th className="py-2.5 px-4 font-bold">Course Title</th>
                      <th className="py-2.5 px-3 font-bold text-center">Credits</th>
                      <th className="py-2.5 px-3 font-bold text-center">CA</th>
                      <th className="py-2.5 px-3 font-bold text-center">ESA</th>
                      <th className="py-2.5 px-3 font-bold text-center">Marks</th>
                      <th className="py-2.5 px-3 font-bold text-center">%</th>
                      <th className="py-2.5 px-3 font-bold text-center">Grade</th>
                      <th className="py-2.5 px-3 font-bold text-center">GP</th>
                      <th className="py-2.5 px-4 font-bold text-center">Result</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {gradedCourses.map((c) => (
                      <tr key={c.subject_id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-mono font-bold text-slate-700 whitespace-nowrap">
                          {c.course_code}
                        </td>
                        <td className="py-2.5 px-4">
                          <p className="font-bold text-slate-900">{c.course_name}</p>
                          <p className="text-[10.5px] text-slate-500">
                            {MODE_LABELS[c.paper_mode] || c.category}
                          </p>
                        </td>
                        <td className="py-2.5 px-3 text-center font-bold text-slate-700">
                          {c.credits}
                        </td>
                        <td className="py-2.5 px-3 text-center text-slate-700">
                          {Number(c.ca_max) > 0 ? `${fmtNum(c.ca_marks)} / ${fmtNum(c.ca_max)}` : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-center text-slate-700">
                          {c.is_absent
                            ? 'Ab'
                            : c.is_incomplete
                            ? 'CI'
                            : Number(c.ese_max) > 0
                            ? `${fmtNum(c.ese_marks)} / ${fmtNum(c.ese_max)}`
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-center font-bold text-slate-900 whitespace-nowrap">
                          {c.marks_awarded !== null && c.marks_awarded !== undefined
                            ? `${fmtNum(c.marks_awarded)} / ${fmtNum(c.max_marks)}`
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-center text-slate-700">
                          {c.percentage !== null && c.percentage !== undefined ? `${c.percentage}%` : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-center font-extrabold text-[#085447]">
                          {c.grade || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-center font-bold text-slate-700">
                          {c.grade_point !== null && c.grade_point !== undefined
                            ? Number(c.grade_point).toFixed(2)
                            : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-center">
                          <ResultBadge result={c.result} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Skill Enhancement / Audit / MOOC (MCA-SE-*) Section */}
          {skillCourses.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
                <div className="flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-[#085447]" />
                  <h3 className="text-sm font-extrabold text-slate-900">
                    Skill Enhancement / Audit / MOOC (MCA-SE)
                  </h3>
                </div>
                <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-full">
                  Excluded from SGPA & graded credits · Required for Semester Pass
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-[10.5px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                      <th className="py-2.5 px-4 font-bold">Code</th>
                      <th className="py-2.5 px-4 font-bold">Course Title</th>
                      <th className="py-2.5 px-4 font-bold text-center">Evaluation</th>
                      <th className="py-2.5 px-4 font-bold text-center">Result</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {skillCourses.map((c) => (
                      <tr key={c.subject_id}>
                        <td className="py-2.5 px-4 font-mono font-bold text-slate-700">
                          {c.course_code}
                        </td>
                        <td className="py-2.5 px-4 font-bold text-slate-900">
                          {c.course_name}
                        </td>
                        <td className="py-2.5 px-4 text-center text-slate-500">
                          Pass / Fail Only
                        </td>
                        <td className="py-2.5 px-4 text-center">
                          <ResultBadge result={c.result} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
