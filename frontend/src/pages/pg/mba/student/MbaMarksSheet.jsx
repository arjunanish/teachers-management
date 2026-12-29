import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Award,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  Loader2,
  Printer,
  RefreshCw,
  ShieldCheck,
  Unlock,
  XCircle,
  BookOpen,
} from 'lucide-react';
import mbaBasketService from '../../../../api/pg/mbaBasketService';
import { evaluateMbaPaper, canClearS4ProjectViva } from '../../shared/mbaMarkScheme';

const EVALUATION_LABELS = {
  STANDARD_100: 'Standard (CA 25 + ESE 75)',
  MOOC_PASS_ONLY: 'MOOC (Pass Only)',
  INTERNSHIP_100: 'Internship (100 Marks)',
  PROJECT_VIVA: 'Project & Viva',
};

const fmtScore = (val) => {
  if (val === null || val === undefined || val === '') return '—';
  const num = Number(val);
  if (Number.isNaN(num)) return '—';
  return Number.isInteger(num) ? String(num) : num.toFixed(1);
};

const StatusPill = ({ status, reason }) => {
  const s = String(status || 'PENDING').toUpperCase();
  if (s === 'PASSED') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10.5px] font-bold">
        <CheckCircle2 className="w-3 h-3" />
        <span>Passed</span>
      </span>
    );
  }
  if (s === 'FAILED') {
    return (
      <span
        title={reason || ''}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 text-rose-800 border border-rose-200 text-[10.5px] font-bold"
      >
        <XCircle className="w-3 h-3" />
        <span>{reason && reason !== 'Pending' ? `Failed (${reason})` : 'Failed'}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[10.5px] font-bold">
      <Clock className="w-3 h-3" />
      <span>Pending</span>
    </span>
  );
};

/**
 * Reusable PG MBA 4-Semester Marks Sheet matching Kerala MBA Scheme:
 *   - S1: 700 Marks
 *   - S2: 800 Marks + MOOC 1
 *   - S3: 3 Core + 5 Electives + Internship + MOOC 2
 *   - S4: 3 Electives + Project & Viva (with MOOC Lock badge)
 * Works strictly from PostgreSQL /api/pg/mba/marks-sheet/ across all 6 roles.
 */
export default function MbaMarksSheet({
  studentId = null,
  initialSemester = 'ALL',
  scope = '',
  title = 'PG MBA Official 4-Semester Mark Sheet',
  compact = false,
}) {
  const [semFilterOverride, setSemFilterOverride] = useState(null);
  const selectedSem =
    semFilterOverride !== null
      ? semFilterOverride
      : initialSemester
      ? String(initialSemester).toUpperCase()
      : 'ALL';
  const [prevInitSem, setPrevInitSem] = useState(initialSemester);
  if (initialSemester !== prevInitSem) {
    setPrevInitSem(initialSemester);
    setSemFilterOverride(null);
  }
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchSheet = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const params = {
        semester: selectedSem || 'ALL',
      };
      if (studentId) params.student_id = studentId;
      if (scope) params.scope = scope;

      const res = await mbaBasketService.getMarksSheet(params);
      setData(res || null);
    } catch (err) {
      setError(
        err?.response?.data?.detail ||
          err?.message ||
          'Unable to load PG MBA marks sheet.'
      );
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [studentId, selectedSem, scope]);

  useEffect(() => {
    let active = true;
    const params = {
      semester: selectedSem || 'ALL',
    };
    if (studentId) params.student_id = studentId;
    if (scope) params.scope = scope;

    Promise.resolve()
      .then(() => {
        if (!active) return null;
        setLoading(true);
        setError('');
        return mbaBasketService.getMarksSheet(params);
      })
      .then((res) => {
        if (!active || !res) return;
        setData(res || null);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err?.response?.data?.detail ||
            err?.message ||
            'Unable to load PG MBA marks sheet.'
        );
        setData(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [studentId, selectedSem, scope]);

  const student = useMemo(() => data?.student || {}, [data]);
  const consolidated = useMemo(() => data?.consolidated || {}, [data]);
  const moocClearance = useMemo(() => data?.mooc_clearance || {}, [data]);
  const semesters = useMemo(
    () => (Array.isArray(data?.semesters) ? data.semesters : []),
    [data]
  );

  const s4ClearanceState = useMemo(() => {
    const s4Block = semesters.find((s) => Number(s.semester) === 4);
    const s4Project = (s4Block?.numeric_papers || []).find(
      (p) => p.evaluation_type === 'PROJECT_VIVA'
    );
    return canClearS4ProjectViva({
      mooc1Status: moocClearance.mooc1_status || 'PENDING',
      mooc2Status: moocClearance.mooc2_status || 'PENDING',
      projectPassed: Boolean(
        moocClearance.project_passed ?? s4Project?.passed
      ),
    });
  }, [semesters, moocClearance]);

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 flex flex-col items-center justify-center gap-2 text-slate-500 text-xs font-semibold">
        <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
        <span>Loading PG MBA 4-Semester Marks Sheet...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-white rounded-2xl border border-rose-200 p-6 text-center space-y-3">
        <AlertTriangle className="w-7 h-7 text-rose-500 mx-auto" />
        <p className="text-xs font-bold text-rose-800">{error}</p>
        <button
          type="button"
          onClick={fetchSheet}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#085447] text-white text-xs font-bold cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  return (
    <div className={`space-y-4 text-slate-800 ${compact ? '' : 'animate-fadeIn'}`}>
      {/* Header & Student Context */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-teal-50 text-[#085447] border border-teal-200 text-[10px] font-black uppercase tracking-wider">
                PG MBA Scheme
              </span>
              {data?.is_subject_teacher_scoped && (
                <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-bold">
                  Assigned Subjects Only
                </span>
              )}
              {data?.read_only && (
                <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold">
                  View Only
                </span>
              )}
            </div>
            <h2 className="text-base sm:text-lg font-black text-slate-900 mt-1.5">
              {title}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {student.full_name || 'Student'}
              {student.admission_number ? ` · Adm: ${student.admission_number}` : ''}
              {student.roll_number ? ` · Roll: ${student.roll_number}` : ''}
              {student.batch_name ? ` · Batch ${student.batch_name}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <button
              type="button"
              onClick={fetchSheet}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Sheet</span>
            </button>
          </div>
        </div>

        {/* Semester Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 print:hidden">
          {[
            { key: 'ALL', label: 'All 4 Semesters' },
            { key: '1', label: 'S1 · 700' },
            { key: '2', label: 'S2 · 800 + MOOC 1' },
            { key: '3', label: 'S3 · 3 Core + 5 Elec + Intern + MOOC 2' },
            { key: '4', label: 'S4 · 3 Elec + Project/Viva' },
          ].map((pill) => {
            const active = String(selectedSem) === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                onClick={() => setSemFilterOverride(pill.key)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  active
                    ? 'bg-[#085447] text-white border-[#085447]'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {pill.label}
              </button>
            );
          })}
        </div>

        {/* Consolidated KPI Strip (MOOC strictly excluded from marks totals) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          <div className="rounded-xl bg-slate-50/90 border border-slate-200/80 p-3">
            <p className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
              Consolidated Marks
            </p>
            <p className="text-xl font-black text-slate-900 font-mono mt-1">
              {consolidated.obtained_total !== null && consolidated.obtained_total !== undefined
                ? fmtScore(consolidated.obtained_total)
                : '—'}{' '}
              <span className="text-xs font-bold text-slate-400">
                / {consolidated.max_total ?? 0}
              </span>
            </p>
            <p className="text-[10.5px] text-slate-500 mt-0.5">
              MOOC excluded from totals
            </p>
          </div>

          <div className="rounded-xl bg-slate-50/90 border border-slate-200/80 p-3">
            <p className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
              Percentage
            </p>
            <p className="text-xl font-black text-[#085447] font-mono mt-1">
              {consolidated.percentage !== null && consolidated.percentage !== undefined
                ? `${consolidated.percentage}%`
                : '—'}
            </p>
            <p className="text-[10.5px] text-slate-500 mt-0.5">
              Pass: ≥50 Total &amp; ≥38 ESE
            </p>
          </div>

          <div className="rounded-xl bg-slate-50/90 border border-slate-200/80 p-3">
            <p className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
              MOOC 1 &amp; MOOC 2
            </p>
            <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-[11px] font-bold">
              <span
                className={`px-2 py-0.5 rounded-md border ${
                  moocClearance.mooc1_status === 'PASSED'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : moocClearance.mooc1_status === 'FAILED'
                    ? 'bg-rose-50 text-rose-800 border-rose-200'
                    : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}
              >
                M1: {moocClearance.mooc1_status || 'PENDING'}
              </span>
              <span
                className={`px-2 py-0.5 rounded-md border ${
                  moocClearance.mooc2_status === 'PASSED'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : moocClearance.mooc2_status === 'FAILED'
                    ? 'bg-rose-50 text-rose-800 border-rose-200'
                    : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}
              >
                M2: {moocClearance.mooc2_status || 'PENDING'}
              </span>
            </div>
            <p className="text-[10.5px] text-slate-500 mt-1">Pass-only prerequisites</p>
          </div>

          <div
            className={`rounded-xl border p-3 ${
              moocClearance.mooc_locked
                ? 'bg-rose-50/70 border-rose-200'
                : 'bg-emerald-50/70 border-emerald-200'
            }`}
          >
            <p className="text-[10.5px] font-bold uppercase tracking-wider text-slate-600">
              S4 Project &amp; Viva Lock
            </p>
            <div className="flex items-center gap-1.5 mt-1.5">
              {moocClearance.mooc_locked ? (
                <span className="inline-flex items-center gap-1 text-xs font-black text-rose-800">
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>MOOC Locked</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-black text-emerald-800">
                  <Unlock className="w-4 h-4 shrink-0" />
                  <span>
                    {moocClearance.s4_project_cleared ? 'Cleared' : 'Unlocked'}
                  </span>
                </span>
              )}
            </div>
            <p className="text-[10.5px] text-slate-600 mt-1 line-clamp-2">
              {moocClearance.mooc_locked
                ? s4ClearanceState.lockReason
                : 'MOOC 1 & MOOC 2 verified PASSED'}
            </p>
          </div>
        </div>
      </div>

      {/* Semester Blocks */}
      {semesters.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs text-slate-500">
          No configured MBA curriculum papers found for the selected scope.
        </div>
      ) : (
        semesters.map((block) => {
          const isS4 = Number(block.semester) === 4;
          const numPapers = Array.isArray(block.numeric_papers) ? block.numeric_papers : [];
          const moocPapers = Array.isArray(block.mooc_papers) ? block.mooc_papers : [];

          return (
            <div
              key={block.semester}
              className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden shadow-2xs"
            >
              {/* Block Header */}
              <div className="px-4 sm:px-5 py-3.5 bg-slate-50/80 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-black text-slate-900">{block.title}</h3>
                    {block.major_track && (
                      <span className="px-2 py-0.5 rounded-md bg-teal-50 text-[#085447] border border-teal-200 text-[10px] font-bold">
                        Major: {block.major_track.name} ({block.major_track.code})
                      </span>
                    )}
                    {isS4 && (
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[10.5px] font-black ${
                          moocClearance.mooc_locked
                            ? 'bg-rose-50 text-rose-800 border-rose-200'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        }`}
                      >
                        {moocClearance.mooc_locked ? (
                          <>
                            <Lock className="w-3 h-3" />
                            <span>MOOC Lock Active</span>
                          </>
                        ) : (
                          <>
                            <ShieldCheck className="w-3 h-3" />
                            <span>MOOC Cleared</span>
                          </>
                        )}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">{block.subtitle}</p>
                </div>

                <div className="flex items-center gap-3 self-start sm:self-auto">
                  <div className="text-right">
                    <p className="text-[10px] font-bold uppercase text-slate-400">
                      Semester Total
                    </p>
                    <p className="text-sm font-black font-mono text-slate-900">
                      {block.obtained_total !== null && block.obtained_total !== undefined
                        ? fmtScore(block.obtained_total)
                        : '—'}{' '}
                      / {block.max_total || block.expected_numeric_max || 0}
                    </p>
                  </div>
                  <StatusPill
                    status={
                      block.status === 'MOOC_LOCKED' ? 'FAILED' : block.status
                    }
                    reason={block.status === 'MOOC_LOCKED' ? 'MOOC Lock' : ''}
                  />
                </div>
              </div>

              {/* S4 MOOC Lock Warning Banner */}
              {isS4 && moocClearance.mooc_locked && (
                <div className="px-4 sm:px-5 py-2.5 bg-rose-50 border-b border-rose-200 text-rose-800 text-xs flex items-start gap-2">
                  <Lock className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <div>
                    <span className="font-bold">Semester 4 Project &amp; Viva Clearance Locked: </span>
                    <span>{moocClearance.warning}</span>
                  </div>
                </div>
              )}

              {/* Numeric Papers Table (Desktop) + Cards (Mobile) */}
              {numPapers.length === 0 && moocPapers.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">
                  No papers configured for Semester {block.semester} yet.
                </div>
              ) : (
                <>
                  {numPapers.length > 0 && (
                    <>
                      <div className="hidden md:block overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead>
                            <tr className="bg-slate-50 border-b border-slate-200 text-[10.5px] font-bold uppercase text-slate-500">
                              <th className="py-2.5 px-4">Code</th>
                              <th className="py-2.5 px-3">Subject</th>
                              <th className="py-2.5 px-3">Category</th>
                              <th className="py-2.5 px-3 text-right">CA (25)</th>
                              <th className="py-2.5 px-3 text-right">ESE (75)</th>
                              <th className="py-2.5 px-3 text-right">Total (100)</th>
                              <th className="py-2.5 px-4 text-center">Result</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {numPapers.map((paper) => {
                              const evalCheck = evaluateMbaPaper({
                                evaluationType: paper.evaluation_type,
                                caMarks: paper.ca_marks ?? 0,
                                eseMarks: paper.ese_marks ?? 0,
                              });
                              const hasAnyMark =
                                paper.ca_marks !== null ||
                                paper.ese_marks !== null ||
                                paper.is_absent;
                              const rowStatus = !hasAnyMark
                                ? 'PENDING'
                                : paper.passed && evalCheck.passed
                                ? 'PASSED'
                                : 'FAILED';
                              const isProj = paper.evaluation_type === 'PROJECT_VIVA';

                              return (
                                <tr key={paper.subject_id} className="hover:bg-slate-50/70">
                                  <td className="py-2.5 px-4 font-mono font-bold text-slate-700 whitespace-nowrap">
                                    {paper.code}
                                  </td>
                                  <td className="py-2.5 px-3">
                                    <div className="font-bold text-slate-900">{paper.name}</div>
                                    <div className="text-[10.5px] text-slate-500">
                                      {EVALUATION_LABELS[paper.evaluation_type] || paper.evaluation_type} · {paper.credits} Cr
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3">
                                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-black uppercase">
                                      {paper.paper_category}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono font-semibold">
                                    {fmtScore(paper.ca_marks)}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono font-semibold">
                                    {paper.is_absent ? 'AB' : fmtScore(paper.ese_marks)}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono font-black text-slate-900">
                                    {hasAnyMark ? fmtScore(paper.total_marks) : '—'}
                                  </td>
                                  <td className="py-2.5 px-4 text-center">
                                    <div className="inline-flex flex-col items-center gap-1">
                                      <StatusPill status={rowStatus} reason={paper.reason} />
                                      {isProj && (
                                        <span
                                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold border ${
                                            paper.mooc_locked
                                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                          }`}
                                        >
                                          {paper.mooc_locked ? (
                                            <>
                                              <Lock className="w-2.5 h-2.5" />
                                              <span>MOOC Lock</span>
                                            </>
                                          ) : paper.s4_project_cleared ? (
                                            <span>Cleared</span>
                                          ) : (
                                            <span>MOOC OK</span>
                                          )}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {/* Mobile Cards */}
                      <div className="md:hidden divide-y divide-slate-100">
                        {numPapers.map((paper) => {
                          const hasAnyMark =
                            paper.ca_marks !== null ||
                            paper.ese_marks !== null ||
                            paper.is_absent;
                          const rowStatus = !hasAnyMark
                            ? 'PENDING'
                            : paper.passed
                            ? 'PASSED'
                            : 'FAILED';
                          return (
                            <div key={paper.subject_id} className="p-3.5 space-y-2 text-xs">
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <span className="font-mono text-[10.5px] font-bold text-[#085447]">
                                    {paper.code} · {paper.paper_category}
                                  </span>
                                  <p className="font-bold text-slate-900">{paper.name}</p>
                                </div>
                                <StatusPill status={rowStatus} reason={paper.reason} />
                              </div>
                              <div className="grid grid-cols-3 gap-2 bg-slate-50 rounded-xl p-2 text-center font-mono">
                                <div>
                                  <p className="text-[10px] font-sans text-slate-500">CA (25)</p>
                                  <p className="font-bold">{fmtScore(paper.ca_marks)}</p>
                                </div>
                                <div>
                                  <p className="text-[10px] font-sans text-slate-500">ESE (75)</p>
                                  <p className="font-bold">
                                    {paper.is_absent ? 'AB' : fmtScore(paper.ese_marks)}
                                  </p>
                                </div>
                                <div>
                                  <p className="text-[10px] font-sans text-slate-500">Total (100)</p>
                                  <p className="font-black text-slate-900">
                                    {hasAnyMark ? fmtScore(paper.total_marks) : '—'}
                                  </p>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {/* MOOC Pass-Only Section (Strictly excluded from numeric total) */}
                  {moocPapers.length > 0 && (
                    <div className="border-t border-slate-200 bg-teal-50/40 px-4 sm:px-5 py-3 space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-bold text-[#085447]">
                        <span className="inline-flex items-center gap-1.5">
                          <BookOpen className="w-3.5 h-3.5" />
                          <span>MOOC Requirement (Pass-Only · Excluded from Marks Totals)</span>
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {moocPapers.map((mp) => (
                          <div
                            key={mp.subject_id}
                            className="bg-white rounded-xl border border-teal-200/80 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <span className="font-mono text-[10.5px] font-bold text-slate-600">
                                {mp.code}
                              </span>
                              <p className="font-bold text-slate-900 truncate">{mp.name}</p>
                            </div>
                            <span
                              className={`px-2.5 py-0.5 rounded-full border text-[10.5px] font-black shrink-0 ${
                                mp.mooc_status === 'PASSED'
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : mp.mooc_status === 'FAILED'
                                  ? 'bg-rose-50 text-rose-800 border-rose-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                            >
                              {mp.mooc_status === 'FAILED' ? 'NOT PASSED' : mp.mooc_status || 'PENDING'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })
      )}

      {/* Scheme Reference Footer */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5">
          <Award className="w-3.5 h-3.5 text-[#085447]" />
          <span>
            Kerala PG MBA Evaluation: CA Max 25 + ESE Max 75 = 100 · Pass requires Total ≥ 50 &amp; ESE ≥ 38 (Project/Viva Total ≥ 50)
          </span>
        </span>
        <span className="font-semibold text-slate-600">
          MOOC 1 (S2) &amp; MOOC 2 (S3) must be PASSED to clear S4 Project &amp; Viva.
        </span>
      </div>
    </div>
  );
}
