import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeft,
  Printer,
  Loader2,
  AlertCircle,
  Eye,
  Layers,
  Award,
  CheckCircle2,
  BookOpen,
  User,
  Users,
  Table as TableIcon,
  LayoutGrid,
} from 'lucide-react';
import apiClient from '../../api/client';

const BOX_TONES = [
  'bg-emerald-50/75 border-emerald-200/90 hover:border-[#085447]',
  'bg-teal-50/65 border-teal-200/85 hover:border-[#085447]',
  'bg-slate-50/90 border-slate-200/90 hover:border-[#085447]',
];

const getBoxTone = (subjectCode = '') => {
  const str = String(subjectCode || '');
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) % 997;
  }
  return BOX_TONES[hash % BOX_TONES.length];
};

const fmtScore = (val) => {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) {
    return '—';
  }
  const num = Number(val);
  return Number.isInteger(num) ? String(num) : num.toFixed(1);
};

const fmtFraction = (obt, max) => {
  if (obt === null || obt === undefined || obt === '') {
    return max ? `— / ${fmtScore(max)}` : '—';
  }
  return max ? `${fmtScore(obt)} / ${fmtScore(max)}` : fmtScore(obt);
};

function normalizeLevel(val) {
  const s = String(val || '').trim().toUpperCase();
  if (s === 'PG' || s === 'POSTGRADUATE' || s === 'MASTER') return 'PG';
  if (s === 'UG' || s === 'UNDERGRADUATE' || s === 'FYUGP') return 'UG';
  return null;
}

/**
 * Unified Student Progress Report Component.
 * Supports UG (FYUGP) and PG (PG-150 Marks Scheme) view-only inspection
 * strictly from real PostgreSQL records.
 */
export default function StudentProgressReportBoxes({
  studentId = null,
  academicLevel = null,
  report: externalReport = null,
  readOnly = true,
  onBack = null,
  backLabel = 'Back to Students List',
}) {
  const [loading, setLoading] = useState(!externalReport);
  const [error, setError] = useState('');
  const [report, setReport] = useState(externalReport);
  const [selectedSemFilter, setSelectedSemFilter] = useState('ALL');
  const [layoutMode, setLayoutMode] = useState('TABLE'); // 'TABLE' | 'BOXES'

  const normalizedPropLevel = normalizeLevel(academicLevel);

  useEffect(() => {
    if (externalReport) {
      setReport(externalReport);
      setLoading(false);
      setError('');
      setSelectedSemFilter('ALL');
      return;
    }

    let isMounted = true;
    const fetchReport = async () => {
      try {
        setLoading(true);
        setError('');
        const params = {};
        if (studentId) params.student_id = studentId;
        if (normalizedPropLevel) params.academic_level = normalizedPropLevel;
        const res = await apiClient.get('/students/progress-report/', { params });
        if (!isMounted) return;
        setReport(res.data || null);
        setSelectedSemFilter('ALL');
      } catch (err) {
        if (!isMounted) return;
        setError(err?.response?.data?.detail || 'Failed to load student progress report.');
        setReport(null);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchReport();
    return () => {
      isMounted = false;
    };
  }, [studentId, normalizedPropLevel, externalReport]);

  const student = report?.student || {};
  const summary = report?.summary || {};
  const cgpaVal = student.overall_cgpa ?? summary.cumulative_cgpa ?? null;

  const resolvedLevel =
    normalizedPropLevel ||
    normalizeLevel(report?.academic_level || student?.academic_level || student?.level) ||
    null;

  const semestersBoxes = useMemo(() => {
    const raw = Array.isArray(report?.semesters_boxes) ? report.semesters_boxes : [];
    return raw.filter((s) => Number.isInteger(Number(s.semester)) && Number(s.semester) >= 1);
  }, [report]);

  const visibleSemesters = useMemo(() => {
    if (selectedSemFilter === 'ALL') return semestersBoxes;
    return semestersBoxes.filter((s) => String(s.semester) === String(selectedSemFilter));
  }, [semestersBoxes, selectedSemFilter]);

  if (loading) {
    return (
      <div className="min-h-[340px] bg-white rounded-2xl border border-slate-200/80 flex flex-col items-center justify-center gap-2.5 text-slate-500 p-8">
        <Loader2 className="w-7 h-7 animate-spin text-[#085447]" />
        <p className="text-xs font-bold">Loading academic progress report...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-white rounded-2xl border border-rose-200 p-6 space-y-3">
        <div className="flex items-center gap-2 text-rose-700 text-xs font-bold">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{backLabel}</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4 text-slate-800 animate-fadeIn">
      {/* Top Action & Breadcrumb Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 print:hidden">
        <div className="flex items-center gap-2.5 flex-wrap">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 shadow-2xs transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{backLabel}</span>
            </button>
          )}
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
                Academic Progress Report
              </h2>
              {resolvedLevel && (
                <span className="px-2 py-0.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[10px] font-extrabold text-[#085447]">
                  {resolvedLevel === 'PG' ? 'PG · 150 Marks Scheme' : 'UG · FYUGP'}
                </span>
              )}
              {readOnly && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-600">
                  <Eye className="w-3 h-3 text-[#085447]" />
                  View Only
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 font-medium">
              Consolidated academic record across reached semesters
              {resolvedLevel === 'PG' ? ' · 80 Internal + 100 Written · 6 Periods/Day' : ''}
              {report?.generated_date ? ` · Generated ${report.generated_date}` : ''}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold shadow-xs transition self-start sm:self-auto cursor-pointer"
        >
          <Printer className="w-3.5 h-3.5" />
          <span>Print / Save PDF</span>
        </button>
      </div>

      {/* 1. Student Profile & Personal / Parent Information Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
        {/* Emerald Top Identity Header */}
        <div className="bg-gradient-to-r from-[#085447] to-[#0B6D5C] px-5 py-4 text-white flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-14 h-14 rounded-2xl bg-white/95 border-2 border-emerald-200/60 flex items-center justify-center font-black text-lg text-[#085447] overflow-hidden shrink-0">
              {student.photo_url ? (
                <img
                  src={student.photo_url}
                  alt={student.full_name}
                  className="w-full h-full object-cover"
                />
              ) : (
                (student.full_name || 'ST').slice(0, 2).toUpperCase()
              )}
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base sm:text-lg font-black text-white truncate">
                  {student.full_name || '—'}
                </h3>
                {student.current_semester && (
                  <span className="px-2.5 py-0.5 rounded-full bg-white/15 border border-white/25 text-[10.5px] font-extrabold text-white shrink-0">
                    Semester {student.current_semester}
                    {resolvedLevel ? ` · ${resolvedLevel}` : ''}
                  </span>
                )}
              </div>
              <p className="text-xs text-emerald-100/90 font-medium mt-0.5 truncate">
                {[student.course_name || student.programme_name, student.department_name]
                  .filter(Boolean)
                  .join(' · ') || '—'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="px-3.5 py-2 rounded-xl bg-white/10 border border-white/15 text-center min-w-[84px]">
              <p className="text-[9.5px] font-bold uppercase tracking-wider text-emerald-100/80">
                Overall CGPA
              </p>
              <p className="text-base font-black text-white font-mono">
                {cgpaVal !== null && cgpaVal !== undefined
                  ? Number(cgpaVal).toFixed(2)
                  : '—'}
              </p>
            </div>
            <div className="px-3.5 py-2 rounded-xl bg-white/10 border border-white/15 text-center min-w-[84px]">
              <p className="text-[9.5px] font-bold uppercase tracking-wider text-emerald-100/80">
                Reached Sems
              </p>
              <p className="text-base font-black text-white font-mono">
                {semestersBoxes.length}
              </p>
            </div>
            <div className="px-3.5 py-2 rounded-xl bg-white/10 border border-white/15 text-center min-w-[84px]">
              <p className="text-[9.5px] font-bold uppercase tracking-wider text-emerald-100/80">
                Internal Avg
              </p>
              <p className="text-base font-black text-white font-mono">
                {summary.overall_internal_pct !== null &&
                summary.overall_internal_pct !== undefined
                  ? `${summary.overall_internal_pct}%`
                  : '—'}
              </p>
            </div>
          </div>
        </div>

        {/* Enrollment Metadata Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 px-5 py-3.5 bg-[#F8FAF9] border-b border-slate-200/70 text-xs">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Roll No
            </p>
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
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Batch
            </p>
            <p className="font-bold text-slate-900 mt-0.5">
              {student.batch_name || '—'}
            </p>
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
              Internal Score
            </p>
            <p className="font-mono font-bold text-[#085447] mt-0.5">
              {summary.internal_obtained_total !== null &&
              summary.internal_obtained_total !== undefined
                ? `${fmtScore(summary.internal_obtained_total)} / ${fmtScore(
                    summary.internal_max_total
                  )}`
                : '—'}
            </p>
          </div>
        </div>

        {/* Personal & Contact Details + Parent / Guardian Details */}
        <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/70">
          <div className="p-5 space-y-3">
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[#085447]">
              <User className="w-3.5 h-3.5" />
              <span>Personal &amp; Contact Details</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div>
                <p className="text-[10.5px] text-slate-400">Email</p>
                <p className="font-semibold text-slate-800 break-all">
                  {student.email || '—'}
                </p>
              </div>
              <div>
                <p className="text-[10.5px] text-slate-400">Phone</p>
                <p className="font-semibold text-slate-800">
                  {student.phone || '—'}
                </p>
              </div>
              <div>
                <p className="text-[10.5px] text-slate-400">Date of Birth / Gender</p>
                <p className="font-semibold text-slate-800">
                  {[student.date_of_birth, student.gender].filter(Boolean).join(' · ') || '—'}
                </p>
              </div>
              <div>
                <p className="text-[10.5px] text-slate-400">Blood Group</p>
                <p className="font-semibold text-slate-800">
                  {student.blood_group || '—'}
                </p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-[10.5px] text-slate-400">Address</p>
                <p className="font-semibold text-slate-800">
                  {student.address || '—'}
                </p>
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
                <p className="font-semibold text-slate-800">
                  {student.father_name || '—'}
                </p>
              </div>
              <div>
                <p className="text-[10.5px] text-slate-400">Mother&apos;s Name</p>
                <p className="font-semibold text-slate-800">
                  {student.mother_name || '—'}
                </p>
              </div>
              <div>
                <p className="text-[10.5px] text-slate-400">Primary Guardian</p>
                <p className="font-semibold text-slate-800">
                  {student.guardian_name || '—'}
                  {student.guardian_relationship
                    ? ` (${student.guardian_relationship})`
                    : ''}
                </p>
              </div>
              <div>
                <p className="text-[10.5px] text-slate-400">Guardian Phone</p>
                <p className="font-semibold text-slate-800">
                  {student.guardian_phone || '—'}
                </p>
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

      {/* 2. Academic Details Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-2xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400 mr-1">
              Academic Details:
            </span>
            <button
              type="button"
              onClick={() => setSelectedSemFilter('ALL')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                selectedSemFilter === 'ALL'
                  ? 'bg-[#085447] text-white shadow-2xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              All Reached ({semestersBoxes.length})
            </button>
            {semestersBoxes.map((sem) => (
              <button
                key={sem.semester}
                type="button"
                onClick={() => setSelectedSemFilter(String(sem.semester))}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                  String(selectedSemFilter) === String(sem.semester)
                    ? 'bg-[#085447] text-white shadow-2xs'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                Semester {sem.semester}
                {sem.is_current ? ' (Current)' : ''}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200 text-xs font-bold self-start sm:self-auto print:hidden">
            <button
              type="button"
              onClick={() => setLayoutMode('TABLE')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg transition cursor-pointer ${
                layoutMode === 'TABLE'
                  ? 'bg-[#085447] text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <TableIcon className="w-3.5 h-3.5" />
              <span>Table</span>
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('BOXES')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg transition cursor-pointer ${
                layoutMode === 'BOXES'
                  ? 'bg-[#085447] text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Boxes</span>
            </button>
          </div>
        </div>

        {visibleSemesters.length === 0 ? (
          <div className="py-10 text-center space-y-1.5">
            <Layers className="w-7 h-7 text-slate-300 mx-auto" />
            <p className="text-sm font-bold text-slate-700">No reached semesters found</p>
            <p className="text-xs text-slate-400">
              Semester academic records will appear once enabled for this cohort.
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            {visibleSemesters.map((semBox) => (
              <div
                key={`sem-block-${semBox.semester}`}
                className="rounded-2xl border border-slate-200/80 p-4 space-y-3 bg-[#FCFEFD]"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`px-2.5 py-1 rounded-lg text-xs font-black tracking-tight ${
                        semBox.is_current
                          ? 'bg-[#085447] text-white'
                          : 'bg-slate-800 text-white'
                      }`}
                    >
                      {semBox.label}
                    </span>
                    <span className="text-xs font-bold text-slate-500">
                      {semBox.year_label}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                        semBox.is_current
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-slate-50 text-slate-600 border-slate-200'
                      }`}
                    >
                      {semBox.is_current ? 'Current Semester' : semBox.status}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-slate-600">
                    <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200">
                      Subjects: <strong className="text-slate-900">{semBox.subject_count}</strong>
                    </span>
                    {semBox.internal_obtained_total !== null &&
                      semBox.internal_obtained_total !== undefined && (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono">
                          Internal:{' '}
                          <strong>
                            {fmtScore(semBox.internal_obtained_total)} /{' '}
                            {fmtScore(semBox.internal_max_total)}
                          </strong>
                          {semBox.internal_pct !== null ? ` (${semBox.internal_pct}%)` : ''}
                        </span>
                      )}
                    {semBox.attendance_pct !== null && semBox.attendance_pct !== undefined && (
                      <span className="px-2 py-0.5 rounded-md bg-teal-50 border border-teal-200 text-[#085447] font-mono">
                        Att: <strong>{semBox.attendance_pct}%</strong>
                      </span>
                    )}
                    {semBox.sgpa !== null && semBox.sgpa !== undefined && (
                      <span className="px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-800 font-mono">
                        SGPA: <strong>{Number(semBox.sgpa).toFixed(2)}</strong>
                      </span>
                    )}
                  </div>
                </div>

                {!semBox.subjects || semBox.subjects.length === 0 ? (
                  <div className="py-7 px-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/60 text-center space-y-1">
                    <BookOpen className="w-5 h-5 text-slate-300 mx-auto" />
                    <p className="text-xs font-semibold text-slate-500">
                      No registered subjects or marks recorded yet for {semBox.label}.
                    </p>
                  </div>
                ) : layoutMode === 'TABLE' ? (
                  <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                    <table className="w-full min-w-[820px] text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-[#EAF6F2]/70 border-b border-slate-200 text-[10.5px] font-extrabold uppercase tracking-wider text-[#085447]">
                          <th className="py-2.5 px-3">Course Code</th>
                          <th className="py-2.5 px-3">Subject Name</th>
                          <th className="py-2.5 px-2.5">Category</th>
                          <th className="py-2.5 px-2 text-center">Credits</th>
                          <th className="py-2.5 px-2.5 text-right">FA</th>
                          <th className="py-2.5 px-2.5 text-right">SA</th>
                          <th className="py-2.5 px-2.5 text-right">Internal / CCA</th>
                          <th className="py-2.5 px-2.5 text-right">Univ. ESE</th>
                          <th className="py-2.5 px-2.5 text-right">Total</th>
                          <th className="py-2.5 px-2 text-center">Grade</th>
                          <th className="py-2.5 px-3 text-center">Result</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {semBox.subjects.map((subj, idx) => {
                          const resText = String(subj.result_status || 'Pending');
                          const isPass =
                            resText.toUpperCase() === 'PASS' ||
                            resText.toUpperCase() === 'PASSED';
                          const isFail =
                            resText.toUpperCase() === 'FAIL' ||
                            resText.toUpperCase() === 'FAILED';
                          return (
                            <tr
                              key={`${semBox.semester}-${subj.subject_code || idx}`}
                              className="hover:bg-slate-50/80 transition"
                            >
                              <td className="py-2.5 px-3 font-mono font-bold text-[#085447] whitespace-nowrap">
                                {subj.subject_code || '—'}
                              </td>
                              <td className="py-2.5 px-3 font-bold text-slate-900">
                                {subj.subject_name}
                              </td>
                              <td className="py-2.5 px-2.5">
                                <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold text-slate-600 uppercase whitespace-nowrap">
                                  {subj.paper_type}
                                </span>
                              </td>
                              <td className="py-2.5 px-2 text-center font-mono font-semibold text-slate-700">
                                {subj.credits ?? '—'}
                              </td>
                              <td className="py-2.5 px-2.5 text-right font-mono text-slate-700 whitespace-nowrap">
                                {fmtFraction(subj.fa_obtained, subj.fa_max)}
                              </td>
                              <td className="py-2.5 px-2.5 text-right font-mono text-slate-700 whitespace-nowrap">
                                {fmtFraction(subj.sa_obtained, subj.sa_max)}
                              </td>
                              <td className="py-2.5 px-2.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                                {fmtFraction(subj.internal_obtained, subj.internal_max)}
                              </td>
                              <td className="py-2.5 px-2.5 text-right font-mono text-slate-700 whitespace-nowrap">
                                {fmtFraction(subj.ese_obtained, subj.ese_max)}
                              </td>
                              <td className="py-2.5 px-2.5 text-right font-mono font-extrabold text-slate-900 whitespace-nowrap">
                                {fmtFraction(subj.course_total, subj.grand_max)}
                              </td>
                              <td className="py-2.5 px-2 text-center font-bold text-[#085447]">
                                {subj.grade || '—'}
                              </td>
                              <td className="py-2.5 px-3 text-center">
                                <span
                                  className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                    isPass
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : isFail
                                      ? 'bg-rose-100 text-rose-800'
                                      : 'bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  {resText}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-2.5">
                    {semBox.subjects.map((subj, idx) => {
                      const hasScore =
                        subj.internal_obtained !== null &&
                        subj.internal_obtained !== undefined;
                      const tone = getBoxTone(subj.subject_code || subj.subject_name);
                      return (
                        <div
                          key={`${semBox.semester}-${subj.subject_code || idx}`}
                          className={`rounded-xl border p-3 transition flex flex-col justify-between min-h-[168px] ${tone}`}
                        >
                          <div className="space-y-1.5">
                            <div className="flex items-start justify-between gap-1.5">
                              <span className="font-mono text-[10.5px] font-black text-[#085447] leading-tight break-all">
                                {subj.subject_code || 'SUB'}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-extrabold shrink-0 border ${
                                  hasScore
                                    ? 'bg-white text-[#085447] border-emerald-200'
                                    : 'bg-white/80 text-slate-500 border-slate-200'
                                }`}
                              >
                                {hasScore
                                  ? `${fmtScore(subj.internal_obtained)}/${fmtScore(
                                      subj.internal_max
                                    )}`
                                  : 'Pending'}
                              </span>
                            </div>

                            <h4
                              className="text-xs font-bold text-slate-900 leading-snug line-clamp-2"
                              title={subj.subject_name}
                            >
                              {subj.subject_name}
                            </h4>

                            <div className="flex items-center gap-1 flex-wrap">
                              <span className="px-1.5 py-0.5 rounded bg-white/80 border border-slate-200/80 text-[9px] font-bold uppercase text-slate-600">
                                {subj.paper_type}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-white/80 border border-slate-200/80 text-[9px] font-bold text-slate-500">
                                {subj.credits} Cr
                              </span>
                            </div>
                          </div>

                          {Array.isArray(subj.components) && subj.components.length > 0 && (
                            <div className="my-2 pt-1.5 border-t border-black/5 space-y-0.5">
                              {subj.components.slice(0, 4).map((comp) => (
                                <div
                                  key={comp.label}
                                  className="flex items-center justify-between text-[10px] leading-tight"
                                >
                                  <span className="text-slate-600 font-medium truncate pr-1">
                                    {comp.label}
                                  </span>
                                  <span className="font-mono font-bold text-slate-800 shrink-0">
                                    {comp.obtained !== null && comp.obtained !== undefined
                                      ? `${fmtScore(comp.obtained)}/${fmtScore(comp.max)}`
                                      : `—/${fmtScore(comp.max)}`}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}

                          <div className="pt-1.5 border-t border-black/5 flex items-center justify-between gap-1 text-[10px]">
                            <span className="inline-flex items-center gap-1 font-bold text-slate-600 truncate">
                              {hasScore ? (
                                <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                              ) : (
                                <Award className="w-3 h-3 text-slate-400 shrink-0" />
                              )}
                              <span>{subj.result_status || subj.status_badge}</span>
                            </span>
                            <span className="font-mono font-black text-[#085447] shrink-0">
                              {subj.internal_pct !== null && subj.internal_pct !== undefined
                                ? `${subj.internal_pct}%`
                                : subj.grade && subj.grade !== 'Pending'
                                ? subj.grade
                                : '—'}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}