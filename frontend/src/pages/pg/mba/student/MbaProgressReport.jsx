import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  ArrowLeft,
  Award,
  BookOpen,
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  Printer,
  RefreshCw,
  ShieldCheck,
  Unlock,
  User,
  Users,
  XCircle,
  AlertTriangle,
} from 'lucide-react';
import mbaBasketService from '../../../../api/pg/mbaBasketService';

const EVALUATION_LABELS = {
  STANDARD_100: 'Standard (CA 25 + ESE 75)',
  MOOC_PASS_ONLY: 'MOOC (Pass Only · Non-Credit)',
  INTERNSHIP_100: 'Internship (100 Marks)',
  PROJECT_VIVA: 'Project & Viva',
};

const fmtScore = (val) => {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) {
    return '—';
  }
  const num = Number(val);
  return Number.isInteger(num) ? String(num) : num.toFixed(1);
};

const StatusPill = ({ status, reason = '' }) => {
  const s = String(status || 'PENDING').toUpperCase();
  if (s === 'PASSED') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10.5px] font-bold">
        <CheckCircle2 className="w-3 h-3" />
        <span>Passed</span>
      </span>
    );
  }
  if (s === 'FAILED' || s === 'MOOC_LOCKED') {
    const label = s === 'MOOC_LOCKED' ? 'MOOC Locked' : reason && reason !== 'Pending' ? `Failed (${reason})` : 'Failed';
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-800 border border-rose-200 text-[10.5px] font-bold">
        {s === 'MOOC_LOCKED' ? <Lock className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[10.5px] font-bold">
      <Clock className="w-3 h-3" />
      <span>Pending</span>
    </span>
  );
};

/**
 * Isolated PG MBA Progress Report & Consolidated Mark View.
 * Strictly consumes GET /api/pg/mba/marks-sheet/ as single backend source of truth:
 *   - Student header with Overall CGPA, Completed Sems, Avg Attendance, Total Marks
 *   - Personal/Contact & Parent/Guardian detail cards
 *   - S1-S4 tables + MOOC 1 & MOOC 2 non-credit tracking (excluded from numeric totals)
 *   - MOOC Gate Lock badge on S4 Project & Viva when MOOC prerequisites are not PASSED
 *   - Overall Consolidated Summary
 */
export default function MbaProgressReport({
  studentId = null,
  scope = '',
  onBack = null,
  backLabel = 'Back to Students List',
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [payload, setPayload] = useState(null);
  const [selectedSem, setSelectedSem] = useState('ALL');
  const [reloadTick, setReloadTick] = useState(0);

  const loadReport = useCallback(() => {
    setReloadTick((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    const params = { semester: 'ALL' };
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
        setPayload(res);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err?.response?.data?.detail ||
            err?.message ||
            'Unable to load PG MBA Progress Report.'
        );
        setPayload(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [studentId, scope, reloadTick]);

  const student = useMemo(() => payload?.student || {}, [payload]);
  const consolidated = useMemo(() => payload?.consolidated || {}, [payload]);
  const moocClearance = useMemo(() => payload?.mooc_clearance || {}, [payload]);
  const semesters = useMemo(
    () => (Array.isArray(payload?.semesters) ? payload.semesters : []),
    [payload]
  );

  const visibleSemesters = useMemo(() => {
    if (selectedSem === 'ALL') return semesters;
    return semesters.filter((s) => String(s.semester) === String(selectedSem));
  }, [semesters, selectedSem]);

  const initials = useMemo(() => {
    const parts = String(student.full_name || 'M')
      .trim()
      .split(/\s+/);
    return (
      parts
        .slice(0, 2)
        .map((p) => p[0] || '')
        .join('')
        .toUpperCase() || 'MB'
    );
  }, [student.full_name]);

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-12 flex flex-col items-center justify-center gap-2.5 text-slate-500 text-xs font-semibold">
        <Loader2 className="w-7 h-7 animate-spin text-[#085447]" />
        <span>Loading PG MBA Progress Report...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-white rounded-2xl border border-rose-200 p-6 text-center space-y-3">
        <AlertTriangle className="w-7 h-7 text-rose-500 mx-auto" />
        <p className="text-xs font-bold text-rose-800">{error}</p>
        <div className="flex items-center justify-center gap-2">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 cursor-pointer"
            >
              {backLabel}
            </button>
          )}
          <button
            type="button"
            onClick={loadReport}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#085447] text-white text-xs font-bold cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 text-slate-800 animate-fadeIn">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <div className="flex items-center gap-2">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-[#085447] shadow-2xs cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{backLabel}</span>
            </button>
          )}
          {payload?.is_subject_teacher_scoped && (
            <span className="px-2.5 py-1 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-800 text-[11px] font-bold">
              Subject Teacher Scope (Assigned Subjects Only)
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadReport}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold shadow-xs cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print / Save PDF</span>
          </button>
        </div>
      </div>

      {/* 1. CHMM #085447 Student Header & Personal / Parent Cards */}
      <div className="bg-white rounded-2xl border border-slate-200/85 overflow-hidden shadow-2xs">
        <div className="bg-[#085447] px-5 py-5 text-white flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            {student.photo ? (
              <img
                src={student.photo}
                alt={student.full_name}
                className="w-14 h-14 rounded-2xl object-cover border-2 border-white/25 shrink-0 bg-white/10"
              />
            ) : (
              <div className="w-14 h-14 rounded-2xl bg-white/15 border border-white/20 flex items-center justify-center text-lg font-black text-white shrink-0">
                {initials}
              </div>
            )}

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-xl font-black tracking-tight truncate">
                  {student.full_name || 'PG MBA Student'}
                </h1>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-400/20 border border-emerald-200/30 text-[10.5px] font-bold text-emerald-50">
                  Semester {student.current_semester || 1}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-white/15 border border-white/20 text-[10px] font-extrabold uppercase tracking-wider">
                  PG MBA Progress Report
                </span>
              </div>
              <p className="text-xs text-emerald-100/90 font-medium mt-0.5 truncate">
                {[student.course_name || 'Master of Business Administration', student.department_name]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
          </div>

          {/* 4 Header KPI Boxes: Overall CGPA, Completed Sems, Avg Attendance, Total Marks */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 shrink-0">
            <div className="px-3.5 py-2 rounded-xl bg-white/10 border border-white/15 text-center min-w-[92px]">
              <p className="text-[9.5px] font-bold uppercase tracking-wider text-emerald-100/80">
                Overall CGPA
              </p>
              <p className="text-base font-black text-white font-mono mt-0.5">
                {consolidated.cgpa !== null && consolidated.cgpa !== undefined
                  ? Number(consolidated.cgpa).toFixed(2)
                  : '—'}
              </p>
            </div>

            <div className="px-3.5 py-2 rounded-xl bg-white/10 border border-white/15 text-center min-w-[92px]">
              <p className="text-[9.5px] font-bold uppercase tracking-wider text-emerald-100/80">
                Completed Sems
              </p>
              <p className="text-base font-black text-white font-mono mt-0.5">
                {consolidated.completed_semesters_count ?? 0} / 4
              </p>
            </div>

            <div className="px-3.5 py-2 rounded-xl bg-white/10 border border-white/15 text-center min-w-[92px]">
              <p className="text-[9.5px] font-bold uppercase tracking-wider text-emerald-100/80">
                Avg Attendance
              </p>
              <p className="text-base font-black text-white font-mono mt-0.5">
                {consolidated.avg_attendance_pct !== null &&
                consolidated.avg_attendance_pct !== undefined
                  ? `${consolidated.avg_attendance_pct}%`
                  : '—'}
              </p>
            </div>

            <div className="px-3.5 py-2 rounded-xl bg-white/10 border border-white/15 text-center min-w-[106px]">
              <p className="text-[9.5px] font-bold uppercase tracking-wider text-emerald-100/80">
                Total Marks
              </p>
              <p className="text-base font-black text-white font-mono mt-0.5">
                {consolidated.obtained_total !== null && consolidated.obtained_total !== undefined
                  ? fmtScore(consolidated.obtained_total)
                  : '—'}
                <span className="text-[11px] font-semibold text-emerald-100/80">
                  {' '}
                  / {consolidated.max_total ?? 0}
                </span>
              </p>
            </div>
          </div>
        </div>

        {/* Enrollment Metadata Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 px-5 py-3.5 bg-[#F8FAF9] border-b border-slate-200/70 text-xs">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Roll No</p>
            <p className="font-mono font-bold text-slate-900 mt-0.5">
              {student.roll_number || '—'}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Admission No
            </p>
            <p className="font-mono font-bold text-slate-900 mt-0.5">
              {student.admission_number || '—'}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Univ. Reg No
            </p>
            <p className="font-mono font-bold text-slate-900 mt-0.5">
              {student.university_reg_no || student.register_number || '—'}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Batch</p>
            <p className="font-bold text-slate-900 mt-0.5">{student.batch_name || '—'}</p>
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Class Teacher
            </p>
            <p className="font-bold text-slate-900 mt-0.5 truncate">
              {student.class_teacher_name || '—'}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              MOOC Gate
            </p>
            <p className="mt-0.5">
              {moocClearance.mooc_locked ? (
                <span className="inline-flex items-center gap-1 font-bold text-rose-700">
                  <Lock className="w-3 h-3" />
                  <span>Locked</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 font-bold text-[#085447]">
                  <Unlock className="w-3 h-3" />
                  <span>Cleared</span>
                </span>
              )}
            </p>
          </div>
        </div>

        {/* Personal & Contact + Parent / Guardian Cards */}
        <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/70">
          <div className="p-5 space-y-3">
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[#085447]">
              <User className="w-3.5 h-3.5" />
              <span>Personal &amp; Contact Details</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div>
                <p className="text-[10.5px] text-slate-400">Email</p>
                <p className="font-semibold text-slate-800 break-all">{student.email || '—'}</p>
              </div>
              <div>
                <p className="text-[10.5px] text-slate-400">Phone</p>
                <p className="font-semibold text-slate-800">{student.phone || '—'}</p>
              </div>
              <div>
                <p className="text-[10.5px] text-slate-400">Date of Birth / Gender</p>
                <p className="font-semibold text-slate-800">
                  {[student.date_of_birth, student.gender].filter(Boolean).join(' · ') || '—'}
                </p>
              </div>
              <div>
                <p className="text-[10.5px] text-slate-400">Blood Group</p>
                <p className="font-semibold text-slate-800">{student.blood_group || '—'}</p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-[10.5px] text-slate-400">Address</p>
                <p className="font-semibold text-slate-800">{student.address || '—'}</p>
              </div>
            </div>
          </div>

          <div className="p-5 space-y-3">
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[#085447]">
              <Users className="w-3.5 h-3.5" />
              <span>Parent / Guardian Details</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div>
                <p className="text-[10.5px] text-slate-400">Father&apos;s Name</p>
                <p className="font-semibold text-slate-800">{student.father_name || '—'}</p>
              </div>
              <div>
                <p className="text-[10.5px] text-slate-400">Mother&apos;s Name</p>
                <p className="font-semibold text-slate-800">{student.mother_name || '—'}</p>
              </div>
              <div>
                <p className="text-[10.5px] text-slate-400">Primary Guardian</p>
                <p className="font-semibold text-slate-800">
                  {student.guardian_name || '—'}
                  {student.guardian_relationship ? ` (${student.guardian_relationship})` : ''}
                </p>
              </div>
              <div>
                <p className="text-[10.5px] text-slate-400">Guardian Phone</p>
                <p className="font-semibold text-slate-800">{student.guardian_phone || '—'}</p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-[10.5px] text-slate-400">Guardian Email</p>
                <p className="font-semibold text-slate-800 break-all">
                  {student.guardian_email || '—'}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 2. Semester Filter & S1-S4 Tables */}
      <div className="bg-white rounded-2xl border border-slate-200/85 p-4 sm:p-5 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 print:hidden">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400 mr-1">
              Semester Breakdown:
            </span>
            {[
              { key: 'ALL', label: 'All Semesters (S1–S4)' },
              { key: '1', label: 'Semester 1 (700)' },
              { key: '2', label: 'Semester 2 (800 + MOOC 1)' },
              { key: '3', label: 'Semester 3 (Core + Elec + Intern + MOOC 2)' },
              { key: '4', label: 'Semester 4 (Elec + Project/Viva)' },
            ].map((pill) => {
              const active = String(selectedSem) === pill.key;
              return (
                <button
                  key={pill.key}
                  type="button"
                  onClick={() => setSelectedSem(pill.key)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                    active
                      ? 'bg-[#085447] text-white shadow-2xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-4">
          {visibleSemesters.map((block) => {
            const isS4 = Number(block.semester) === 4;
            const numPapers = Array.isArray(block.numeric_papers) ? block.numeric_papers : [];
            const moocPapers = Array.isArray(block.mooc_papers) ? block.mooc_papers : [];

            return (
              <div
                key={block.semester}
                className="rounded-2xl border border-slate-200/90 overflow-hidden"
              >
                <div className="px-4 py-3 bg-[#F8FAF9] border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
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
                              <span>MOOC Gate Locked</span>
                            </>
                          ) : (
                            <>
                              <ShieldCheck className="w-3 h-3" />
                              <span>MOOC Gate Cleared</span>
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
                    <StatusPill status={block.status} />
                  </div>
                </div>

                {isS4 && moocClearance.mooc_locked && (
                  <div className="px-4 py-2.5 bg-rose-50 border-b border-rose-200 text-rose-800 text-xs flex items-start gap-2">
                    <Lock className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                    <div>
                      <span className="font-bold">MOOC Prerequisite Gate Locked: </span>
                      <span>{moocClearance.warning}</span>
                    </div>
                  </div>
                )}

                {numPapers.length === 0 && moocPapers.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-400">
                    No papers configured for Semester {block.semester} yet.
                  </p>
                ) : (
                  <>
                    {numPapers.length > 0 && (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse min-w-[680px]">
                          <thead>
                            <tr className="bg-slate-50 border-b border-slate-200 text-[10.5px] font-bold uppercase text-slate-500">
                              <th className="py-2.5 px-4">Code</th>
                              <th className="py-2.5 px-3">Subject</th>
                              <th className="py-2.5 px-3">Category</th>
                              <th className="py-2.5 px-3 text-right">CA (25)</th>
                              <th className="py-2.5 px-3 text-right">ESE (75)</th>
                              <th className="py-2.5 px-3 text-right">Total (100)</th>
                              <th className="py-2.5 px-4 text-center">Status / Gate</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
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
                              const isProj = paper.evaluation_type === 'PROJECT_VIVA';

                              return (
                                <tr key={paper.subject_id} className="hover:bg-slate-50/70">
                                  <td className="py-2.5 px-4 font-mono font-bold text-slate-700 whitespace-nowrap">
                                    {paper.code}
                                  </td>
                                  <td className="py-2.5 px-3">
                                    <div className="font-bold text-slate-900">{paper.name}</div>
                                    <div className="text-[10.5px] text-slate-500">
                                      {EVALUATION_LABELS[paper.evaluation_type] || paper.evaluation_type}{' '}
                                      · {paper.credits} Cr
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
                                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-black ${
                                            paper.mooc_locked
                                              ? 'bg-rose-50 text-rose-800 border-rose-200'
                                              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                          }`}
                                        >
                                          {paper.mooc_locked ? (
                                            <>
                                              <Lock className="w-2.5 h-2.5" />
                                              <span>MOOC Gate Locked</span>
                                            </>
                                          ) : paper.s4_project_cleared ? (
                                            <span>Project Cleared</span>
                                          ) : (
                                            <span>MOOC Gate Unlocked</span>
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
                    )}

                    {moocPapers.length > 0 && (
                      <div className="border-t border-slate-200 bg-teal-50/40 px-4 py-3 space-y-2">
                        <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#085447]">
                          <BookOpen className="w-3.5 h-3.5" />
                          <span>Non-Credit MOOC Requirement (Excluded from Numeric Totals)</span>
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
                              <StatusPill status={mp.mooc_status} />
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 3. Overall Consolidated Summary (Single Backend Source of Truth) */}
      <div className="bg-white rounded-2xl border border-slate-200/85 p-5 shadow-2xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-teal-50 text-[#085447] flex items-center justify-center">
              <Award className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-black text-slate-900">
                Overall Consolidated Summary (S1–S4)
              </h2>
              <p className="text-[11px] text-slate-500">
                Numeric totals strictly exclude non-credit MOOC 1 &amp; MOOC 2 prerequisites
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-black self-start sm:self-auto ${
              moocClearance.mooc_locked
                ? 'bg-rose-50 text-rose-800 border-rose-200'
                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
            }`}
          >
            {moocClearance.mooc_locked ? (
              <>
                <Lock className="w-3.5 h-3.5" />
                <span>S4 Project/Viva: MOOC Locked</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>
                  {moocClearance.s4_project_cleared
                    ? 'S4 Project/Viva Cleared'
                    : 'MOOC Prerequisite Cleared'}
                </span>
              </>
            )}
          </span>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {semesters.map((s) => (
            <div
              key={`sum-${s.semester}`}
              className="rounded-xl border border-slate-200/80 bg-slate-50/75 p-3 space-y-1"
            >
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-black text-[#085447]">Semester {s.semester}</span>
                <StatusPill status={s.status} />
              </div>
              <p className="text-base font-black font-mono text-slate-900">
                {s.obtained_total !== null && s.obtained_total !== undefined
                  ? fmtScore(s.obtained_total)
                  : '—'}{' '}
                <span className="text-xs font-semibold text-slate-400">
                  / {s.max_total || s.expected_numeric_max || 0}
                </span>
              </p>
              <p className="text-[10.5px] text-slate-500">
                {s.percentage !== null && s.percentage !== undefined
                  ? `${s.percentage}%`
                  : 'Awaiting marks'}
                {Number(s.semester) === 2 ? ` · MOOC 1: ${moocClearance.mooc1_status || 'PENDING'}` : ''}
                {Number(s.semester) === 3 ? ` · MOOC 2: ${moocClearance.mooc2_status || 'PENDING'}` : ''}
              </p>
            </div>
          ))}
        </div>

        <div className="rounded-2xl bg-[#085447]/5 border border-[#085447]/20 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="text-xs font-black text-[#085447] uppercase tracking-wider">
              Consolidated MBA Numeric Grand Total
            </p>
            <p className="text-[11px] text-slate-600">
              MOOC 1 ({moocClearance.mooc1_status || 'PENDING'}) &amp; MOOC 2 (
              {moocClearance.mooc2_status || 'PENDING'}) are non-credit pass-only prerequisites and excluded from marks.
            </p>
          </div>
          <div className="flex items-center gap-5 shrink-0">
            <div className="text-right">
              <p className="text-[10px] font-bold uppercase text-slate-500">Grand Total</p>
              <p className="text-xl font-black font-mono text-slate-900">
                {consolidated.obtained_total !== null && consolidated.obtained_total !== undefined
                  ? fmtScore(consolidated.obtained_total)
                  : '—'}{' '}
                / {consolidated.max_total ?? 0}
              </p>
            </div>
            <div className="text-right">
              <p className="text-[10px] font-bold uppercase text-slate-500">CGPA</p>
              <p className="text-xl font-black font-mono text-[#085447]">
                {consolidated.cgpa !== null && consolidated.cgpa !== undefined
                  ? Number(consolidated.cgpa).toFixed(2)
                  : '—'}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
