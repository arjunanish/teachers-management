import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  AlertTriangle,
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
  Users,
  XCircle,
} from 'lucide-react';
import mcaBasketService from '../../../../api/pg/mcaBasketService';

const fmtScore = (val) => {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) {
    return '—';
  }
  const num = Number(val);
  return Number.isInteger(num) ? String(num) : num.toFixed(2);
};

const CourseResultBadge = ({ result }) => {
  const r = String(result || 'PENDING');
  if (r === 'P') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10.5px] font-bold">
        <CheckCircle2 className="w-3 h-3" />
        <span>P</span>
      </span>
    );
  }
  if (r === 'F' || r === 'Ab' || r === 'CI') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-800 border border-rose-200 text-[10.5px] font-bold">
        <XCircle className="w-3 h-3" />
        <span>{r}</span>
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

const SemesterStatusBadge = ({ status }) => {
  const s = String(status || 'Pending');
  if (s === 'Semester PASSED') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10.5px] font-bold">
        <ShieldCheck className="w-3 h-3" />
        <span>{s}</span>
      </span>
    );
  }
  if (s === 'Semester FAILED') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-800 border border-rose-200 text-[10.5px] font-bold">
        <XCircle className="w-3 h-3" />
        <span>{s}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[10.5px] font-bold">
      <Clock className="w-3 h-3" />
      <span>{s}</span>
    </span>
  );
};

/**
 * Isolated PG MCA Academic Progress Report (#085447 Emerald/Teal Layout).
 * Consumes GET /api/pg/mca/progress-report/ and optional /api/pg/mca/results/<student_id>/<semester>/
 * as the single PostgreSQL source of truth:
 *   - Top cards: Overall CGPA, Completed Sems, Avg Attendance, Total Marks
 *   - Student Identity + Personal/Contact + Parent/Guardian Cards
 *   - Semester tables (S1-S4) with required columns:
 *     Course Code | Course | Credit | Marks Awarded (ESA+CA) | Grade Point | Grade | Exam Type (R/S) | Result (P/F) | Month and Year
 *   - Skill Enhancement Courses section (MCA-SE-*) excluded from SGPA
 *   - Overall Consolidated PG Result Summary (S1-S4)
 */
export default function McaProgressReport({
  studentId = null,
  initialSemester = 'ALL',
  scope = '',
  onBack = null,
  backLabel = 'Back to Students List',
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [payload, setPayload] = useState(null);
  const [selectedSem, setSelectedSem] = useState(
    initialSemester ? String(initialSemester).toUpperCase() : 'ALL'
  );
  const [semesterOverride, setSemesterOverride] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);

  const loadReport = useCallback(() => {
    setReloadTick((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    const params = {};
    if (scope) params.scope = scope;

    Promise.resolve()
      .then(() => {
        if (!active) return null;
        setLoading(true);
        setError('');
        return mcaBasketService.getProgressReport(studentId, params);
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
            'Unable to load PG MCA Progress Report.'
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

  // Also fetch live semester results endpoint when inspecting a single semester tab
  useEffect(() => {
    if (selectedSem === 'ALL') return;
    let active = true;
    const targetId = studentId || payload?.student?.id;
    if (!targetId) return;
    const params = scope ? { scope } : {};

    mcaBasketService
      .getSemesterResults(targetId, selectedSem, params)
      .then((res) => {
        if (!active || !res) return;
        setSemesterOverride({ sem: String(selectedSem), data: res });
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [selectedSem, studentId, payload?.student?.id, scope, reloadTick]);

  const student = useMemo(() => payload?.student || {}, [payload]);
  const consolidated = useMemo(() => payload?.consolidated || {}, [payload]);
  const semesters = useMemo(
    () => (Array.isArray(payload?.semesters) ? payload.semesters : []),
    [payload]
  );

  const visibleSemesters = useMemo(() => {
    if (selectedSem === 'ALL') return semesters;
    return semesters
      .filter((s) => String(s.semester) === String(selectedSem))
      .map((s) => {
        if (semesterOverride && semesterOverride.sem === String(s.semester) && semesterOverride.data) {
          const ov = semesterOverride.data;
          return {
            ...s,
            graded_courses: Array.isArray(ov.graded_courses) ? ov.graded_courses : s.graded_courses,
            skill_enhancement_courses: Array.isArray(ov.skill_enhancement_courses)
              ? ov.skill_enhancement_courses
              : s.skill_enhancement_courses,
            total_credits: ov.total_credits ?? s.total_credits,
            sgpa: ov.sgpa ?? s.sgpa,
            semester_status: s.is_completed ? (ov.semester_status ?? s.semester_status) : s.semester_status,
          };
        }
        return s;
      });
  }, [semesters, selectedSem, semesterOverride]);

  const initials = useMemo(() => {
    const parts = String(student.full_name || 'MC')
      .trim()
      .split(/\s+/);
    return (
      parts
        .slice(0, 2)
        .map((p) => p[0] || '')
        .join('')
        .toUpperCase() || 'MC'
    );
  }, [student.full_name]);

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-12 flex flex-col items-center justify-center gap-2.5 text-slate-500 text-xs font-semibold">
        <Loader2 className="w-7 h-7 animate-spin text-[#085447]" />
        <span>Loading PG MCA Academic Progress Report...</span>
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

      {/* 1. CHMM #085447 Student Header & 4 Summary KPI Boxes */}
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
                  {student.full_name || 'PG MCA Student'}
                </h1>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-400/20 border border-emerald-200/30 text-[10.5px] font-bold text-emerald-50">
                  Semester {student.current_semester || 1}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-white/15 border border-white/20 text-[10px] font-extrabold uppercase tracking-wider">
                  PG MCA Progress Report
                </span>
              </div>
              <p className="text-xs text-emerald-100/90 font-medium mt-0.5 truncate">
                {[student.course_name || 'Master of Computer Applications', student.department_name]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
          </div>

          {/* 4 Header KPI Boxes */}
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
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 px-5 py-3.5 bg-[#F8FAF9] border-b border-slate-200/70 text-xs">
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
              { key: '1', label: 'Semester 1' },
              { key: '2', label: 'Semester 2' },
              { key: '3', label: 'Semester 3' },
              { key: '4', label: 'Semester 4' },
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
            const graded = Array.isArray(block.graded_courses) ? block.graded_courses : [];
            const seCourses = Array.isArray(block.skill_enhancement_courses)
              ? block.skill_enhancement_courses
              : [];

            return (
              <div
                key={block.semester}
                className="rounded-2xl border border-slate-200/90 overflow-hidden"
              >
                <div className="px-4 py-3 bg-[#F8FAF9] border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-black text-slate-900">{block.title}</h3>
                      <SemesterStatusBadge status={block.semester_status} />
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">{block.subtitle}</p>
                  </div>

                  <div className="flex items-center gap-4 self-start sm:self-auto text-right">
                    <div>
                      <p className="text-[10px] font-bold uppercase text-slate-400">SGPA</p>
                      <p className="text-sm font-black font-mono text-[#085447]">
                        {block.sgpa !== null && block.sgpa !== undefined
                          ? Number(block.sgpa).toFixed(2)
                          : '—'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase text-slate-400">Credits</p>
                      <p className="text-sm font-black font-mono text-slate-900">
                        {block.total_credits ?? 0}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase text-slate-400">Total Marks</p>
                      <p className="text-sm font-black font-mono text-slate-900">
                        {block.obtained_total !== null && block.obtained_total !== undefined
                          ? fmtScore(block.obtained_total)
                          : '—'}{' '}
                        / {block.max_total ?? 0}
                      </p>
                    </div>
                  </div>
                </div>

                {graded.length === 0 && seCourses.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-400">
                    No courses configured for Semester {block.semester} yet.
                  </p>
                ) : (
                  <>
                    {graded.length > 0 && (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse min-w-[780px]">
                          <thead>
                            <tr className="bg-slate-50 border-b border-slate-200 text-[10.5px] font-bold uppercase text-slate-500">
                              <th className="py-2.5 px-4">Course Code</th>
                              <th className="py-2.5 px-3">Course</th>
                              <th className="py-2.5 px-3 text-center">Credit</th>
                              <th className="py-2.5 px-3 text-right">Marks Awarded (ESA+CA)</th>
                              <th className="py-2.5 px-3 text-center">Grade Point</th>
                              <th className="py-2.5 px-3 text-center">Grade</th>
                              <th className="py-2.5 px-3 text-center">Exam Type (R/S)</th>
                              <th className="py-2.5 px-3 text-center">Result (P/F)</th>
                              <th className="py-2.5 px-4 text-right">Month and Year</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {graded.map((c) => {
                              const esaStr = c.is_absent
                                ? 'Ab'
                                : c.is_incomplete
                                ? 'CI'
                                : Number(c.ese_max) > 0
                                ? fmtScore(c.ese_marks)
                                : '—';
                              const caStr = Number(c.ca_max) > 0 ? fmtScore(c.ca_marks) : null;
                              const marksDetail =
                                Number(c.ca_max) > 0 && Number(c.ese_max) > 0
                                  ? `${esaStr} + ${caStr}`
                                  : Number(c.ese_max) > 0
                                  ? `${esaStr}`
                                  : caStr || '—';

                              return (
                                <tr key={c.subject_id} className="hover:bg-slate-50/70">
                                  <td className="py-2.5 px-4 font-mono font-bold text-slate-700 whitespace-nowrap">
                                    {c.course_code}
                                  </td>
                                  <td className="py-2.5 px-3">
                                    <div className="font-bold text-slate-900">{c.course_name}</div>
                                    <div className="text-[10.5px] text-slate-500">
                                      {c.paper_mode === 'DISSERTATION'
                                        ? 'Dissertation Work (CA 50 + ESA 150 · Dual >= 50%)'
                                        : c.paper_mode === 'VIVA'
                                        ? 'Comprehensive Course Viva (Max 50)'
                                        : c.category}
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-700">
                                    {c.credits}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono">
                                    <div className="font-black text-slate-900">
                                      {c.marks_awarded !== null && c.marks_awarded !== undefined
                                        ? `${fmtScore(c.marks_awarded)} / ${fmtScore(c.max_marks)}`
                                        : '—'}
                                    </div>
                                    <div className="text-[10px] text-slate-500">({marksDetail})</div>
                                  </td>
                                  <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-700">
                                    {c.grade_point !== null && c.grade_point !== undefined
                                      ? Number(c.grade_point).toFixed(2)
                                      : '—'}
                                  </td>
                                  <td className="py-2.5 px-3 text-center font-extrabold text-[#085447]">
                                    {c.grade || '—'}
                                  </td>
                                  <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-700">
                                    {c.exam_type || 'R'}
                                  </td>
                                  <td className="py-2.5 px-3 text-center">
                                    <CourseResultBadge result={c.result} />
                                  </td>
                                  <td className="py-2.5 px-4 text-right text-slate-600 whitespace-nowrap">
                                    {c.exam_month_year || '—'}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                          <tfoot>
                            <tr className="bg-slate-50/80 border-t border-slate-200 text-xs font-bold text-slate-800">
                              <td colSpan={2} className="py-2.5 px-4">
                                Semester {block.semester} Graded Summary
                              </td>
                              <td className="py-2.5 px-3 text-center font-mono">
                                {block.total_credits ?? 0}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono">
                                {block.obtained_total !== null && block.obtained_total !== undefined
                                  ? `${fmtScore(block.obtained_total)} / ${block.max_total ?? 0}`
                                  : '—'}
                              </td>
                              <td className="py-2.5 px-3 text-center font-mono text-[#085447]">
                                SGPA:{' '}
                                {block.sgpa !== null && block.sgpa !== undefined
                                  ? Number(block.sgpa).toFixed(2)
                                  : '—'}
                              </td>
                              <td colSpan={4} className="py-2.5 px-4 text-right">
                                <SemesterStatusBadge status={block.semester_status} />
                              </td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    )}

                    {seCourses.length > 0 && (
                      <div className="border-t border-slate-200 bg-teal-50/40 px-4 py-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-[#085447]">
                          <span className="inline-flex items-center gap-1.5">
                            <BookOpen className="w-3.5 h-3.5" />
                            Skill Enhancement Courses (MCA-SE)
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10px]">
                            Excluded from SGPA &amp; graded credits · P required for Semester PASSED
                          </span>
                        </div>
                        <div className="overflow-x-auto rounded-xl border border-teal-200/80 bg-white">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead>
                              <tr className="bg-slate-50 text-[10px] uppercase text-slate-500 border-b border-slate-200">
                                <th className="py-2 px-3">Course Code</th>
                                <th className="py-2 px-3">Course</th>
                                <th className="py-2 px-3 text-center">Exam Type</th>
                                <th className="py-2 px-3 text-center">Result (P/F)</th>
                                <th className="py-2 px-3 text-right">Month and Year</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {seCourses.map((se) => (
                                <tr key={se.subject_id}>
                                  <td className="py-2 px-3 font-mono font-bold text-slate-700">
                                    {se.course_code}
                                  </td>
                                  <td className="py-2 px-3 font-bold text-slate-900">
                                    {se.course_name}
                                  </td>
                                  <td className="py-2 px-3 text-center font-mono text-slate-600">
                                    {se.exam_type || 'R'}
                                  </td>
                                  <td className="py-2 px-3 text-center">
                                    <CourseResultBadge result={se.result} />
                                  </td>
                                  <td className="py-2 px-3 text-right text-slate-600">
                                    {se.exam_month_year || '—'}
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
          })}
        </div>
      </div>

      {/* 3. Overall Consolidated PG Result Summary (S1-S4) */}
      <div className="bg-white rounded-2xl border border-slate-200/85 p-5 shadow-2xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-teal-50 text-[#085447] flex items-center justify-center">
              <Award className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-black text-slate-900">
                Overall Consolidated PG Result Summary (S1–S4)
              </h2>
              <p className="text-[11px] text-slate-500">
                SGPA / CGPA computed strictly from graded courses (MCA-SE courses excluded from SGPA)
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-black self-start sm:self-auto ${
              consolidated.overall_status === 'PASSED'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : consolidated.overall_status === 'FAILED'
                ? 'bg-rose-50 text-rose-800 border-rose-200'
                : 'bg-slate-100 text-slate-700 border-slate-200'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Overall Status: {consolidated.overall_status || 'IN PROGRESS'}</span>
          </span>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-left text-xs border-collapse min-w-[540px]">
            <thead>
              <tr className="bg-slate-50 text-[10.5px] uppercase font-bold text-slate-500 border-b border-slate-200">
                <th className="py-2.5 px-4">Semester</th>
                <th className="py-2.5 px-3 text-center">Graded Credits</th>
                <th className="py-2.5 px-3 text-right">Marks Awarded</th>
                <th className="py-2.5 px-3 text-center">Percentage</th>
                <th className="py-2.5 px-3 text-center">SGPA</th>
                <th className="py-2.5 px-4 text-center">Semester Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {semesters.map((s) => (
                <tr key={`cons-${s.semester}`}>
                  <td className="py-2.5 px-4 font-extrabold text-[#085447]">
                    Semester {s.semester}
                  </td>
                  <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-700">
                    {s.total_credits ?? 0}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">
                    {s.obtained_total !== null && s.obtained_total !== undefined
                      ? `${fmtScore(s.obtained_total)} / ${s.max_total ?? 0}`
                      : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-center font-mono text-slate-700">
                    {s.percentage !== null && s.percentage !== undefined ? `${s.percentage}%` : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-center font-mono font-black text-[#085447]">
                    {s.sgpa !== null && s.sgpa !== undefined ? Number(s.sgpa).toFixed(2) : '—'}
                  </td>
                  <td className="py-2.5 px-4 text-center">
                    <SemesterStatusBadge status={s.semester_status} />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-[#085447]/5 border-t border-[#085447]/20 font-black text-slate-900">
                <td className="py-3 px-4">Consolidated PG MCA Total (S1–S4)</td>
                <td className="py-3 px-3 text-center font-mono">
                  {consolidated.total_credits ?? 0}
                </td>
                <td className="py-3 px-3 text-right font-mono">
                  {consolidated.obtained_total !== null && consolidated.obtained_total !== undefined
                    ? `${fmtScore(consolidated.obtained_total)} / ${consolidated.max_total ?? 0}`
                    : '—'}
                </td>
                <td className="py-3 px-3 text-center font-mono text-slate-600">
                  {consolidated.completed_semesters_count ?? 0} / 4 Sems
                </td>
                <td className="py-3 px-3 text-center font-mono text-[#085447]">
                  CGPA:{' '}
                  {consolidated.cgpa !== null && consolidated.cgpa !== undefined
                    ? Number(consolidated.cgpa).toFixed(2)
                    : '—'}
                </td>
                <td className="py-3 px-4 text-center">
                  {consolidated.overall_status || 'IN PROGRESS'}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}
