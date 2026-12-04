import React, { useState, useEffect, useMemo } from 'react';
import { Loader2 } from 'lucide-react';
import apiClient from '../../api/client';

const fmt = (val, decimals = 2) => {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) {
    return '—';
  }
  return Number(val).toFixed(decimals);
};

export default function MarksResultSheet({
  studentId = null,
  initialSemester = '',
  initialSubjectId = 'ALL',
  endpoint = '/students/marks/result-sheet/',
  title = 'University Marks (CCA & ESE)',
  allowSubjectFilter = true,
  allowAllSemesters = true,
  restrictToAssignedSubject = false,
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [payload, setPayload] = useState(null);

  const [selectedSemester, setSelectedSemester] = useState(
    initialSemester ? String(initialSemester) : ''
  );
  const [selectedSubject, setSelectedSubject] = useState(
    initialSubjectId && (!restrictToAssignedSubject || String(initialSubjectId).toUpperCase() !== 'ALL')
      ? String(initialSubjectId)
      : restrictToAssignedSubject
      ? ''
      : 'ALL'
  );

  useEffect(() => {
    setSelectedSemester(initialSemester ? String(initialSemester) : '');
  }, [initialSemester]);

  useEffect(() => {
    if (restrictToAssignedSubject) {
      setSelectedSubject(
        initialSubjectId && String(initialSubjectId).toUpperCase() !== 'ALL'
          ? String(initialSubjectId)
          : ''
      );
    } else {
      setSelectedSubject(initialSubjectId ? String(initialSubjectId) : 'ALL');
    }
  }, [initialSubjectId, restrictToAssignedSubject]);

  useEffect(() => {
    let active = true;
    const fetchSheet = async () => {
      try {
        setLoading(true);
        setError('');
        const params = {};
        if (studentId) params.student_id = studentId;
        if (selectedSemester) params.semester = selectedSemester;
        if (restrictToAssignedSubject) params.scope = 'subject_teacher';
        if (
          allowSubjectFilter &&
          selectedSubject &&
          String(selectedSubject).toUpperCase() !== 'ALL'
        ) {
          params.subject_id = selectedSubject;
        }

        const res = await apiClient.get(endpoint, { params });
        if (!active) return;
        const data = res?.data || {};
        setPayload(data);

        if (!selectedSemester && data.selected_semester) {
          setSelectedSemester(String(data.selected_semester));
        }

        if (restrictToAssignedSubject) {
          const opts = Array.isArray(data.subject_options) ? data.subject_options : [];
          if (opts.length > 0) {
            const firstId = String(opts[0].subject_id ?? opts[0].id ?? opts[0].code);
            const hasMatch = opts.some(
              (o) => String(o.subject_id ?? o.id ?? o.code) === String(selectedSubject)
            );
            if (!selectedSubject || String(selectedSubject).toUpperCase() === 'ALL' || !hasMatch) {
              setSelectedSubject(firstId);
            }
          }
        }
      } catch (err) {
        if (!active) return;
        setError(
          err?.userMessage ||
            err?.response?.data?.detail ||
            'Failed to load marks result sheet.'
        );
      } finally {
        if (active) setLoading(false);
      }
    };

    fetchSheet();
    return () => {
      active = false;
    };
  }, [studentId, selectedSemester, selectedSubject, endpoint, allowSubjectFilter, restrictToAssignedSubject]);

  const semestersList = useMemo(() => {
    const raw = Array.isArray(payload?.semesters) ? payload.semesters : [];
    if (allowAllSemesters) return raw;
    return raw.filter((s) => String(s.value ?? s.semester_number ?? s.id) !== 'ALL');
  }, [payload, allowAllSemesters]);

  const subjectsList = useMemo(
    () => (Array.isArray(payload?.subject_options) ? payload.subject_options : []),
    [payload]
  );

  const rows = useMemo(() => {
    const raw = Array.isArray(payload?.subjects)
      ? payload.subjects
      : Array.isArray(payload?.results)
      ? payload.results
      : [];
    if (restrictToAssignedSubject) {
      const targetSubj =
        selectedSubject && String(selectedSubject).toUpperCase() !== 'ALL'
          ? selectedSubject
          : initialSubjectId && String(initialSubjectId).toUpperCase() !== 'ALL'
          ? String(initialSubjectId)
          : subjectsList[0]
          ? String(subjectsList[0].subject_id ?? subjectsList[0].id ?? subjectsList[0].code)
          : '';
      if (!targetSubj) return raw;
      return raw.filter(
        (r) => String(r.subject_id ?? r.id ?? r.code) === String(targetSubj)
      );
    }
    if (!allowSubjectFilter || !selectedSubject || selectedSubject === 'ALL') {
      return raw;
    }
    return raw.filter(
      (r) => String(r.subject_id ?? r.id ?? r.code) === String(selectedSubject)
    );
  }, [payload, allowSubjectFilter, selectedSubject, restrictToAssignedSubject, initialSubjectId, subjectsList]);

  const summary = useMemo(() => {
    if (payload?.summary) return payload.summary;
    const totalMarks = rows.reduce((acc, r) => acc + (Number(r.course_total) || 0), 0);
    const maxMarks = rows.reduce((acc, r) => acc + (Number(r.grand_max) || 0), 0);
    const totalCredits = rows.reduce((acc, r) => acc + (Number(r.credits) || 0), 0);
    const totalCp = rows.reduce((acc, r) => acc + (Number(r.cp) || 0), 0);
    const sgpa = totalCredits > 0 ? (totalCp / totalCredits).toFixed(2) : '—';
    return {
      total_marks: totalMarks,
      max_marks: maxMarks,
      sgpa,
      total_cp: totalCp,
      grade: payload?.grade || '',
    };
  }, [payload, rows]);

  const semesterGroups = useMemo(() => {
    const rawGroups = Array.isArray(payload?.semester_groups) ? payload.semester_groups : [];
    if (!rawGroups.length) return [];
    const targetSubj = restrictToAssignedSubject
      ? selectedSubject && String(selectedSubject).toUpperCase() !== 'ALL'
        ? selectedSubject
        : initialSubjectId && String(initialSubjectId).toUpperCase() !== 'ALL'
        ? String(initialSubjectId)
        : subjectsList[0]
        ? String(subjectsList[0].subject_id ?? subjectsList[0].id ?? subjectsList[0].code)
        : ''
      : selectedSubject;
    return rawGroups
      .map((grp) => {
        const grpRows = Array.isArray(grp.subjects) ? grp.subjects : [];
        const filteredRows =
          !restrictToAssignedSubject && (!allowSubjectFilter || !targetSubj || targetSubj === 'ALL')
            ? grpRows
            : !targetSubj
            ? grpRows
            : grpRows.filter(
                (r) => String(r.subject_id ?? r.id ?? r.code) === String(targetSubj)
              );
        return {
          ...grp,
          subjects: filteredRows,
        };
      })
      .filter((grp) => grp.subjects.length > 0);
  }, [payload, allowSubjectFilter, selectedSubject, restrictToAssignedSubject, initialSubjectId, subjectsList]);

  const isAllSemestersView =
    String(selectedSemester).toUpperCase() === 'ALL' && semesterGroups.length > 0;

  const renderMarksTable = (tableRows, tableSummary, footerLabel = 'Grand Total (Marks Obtained):') => (
    <>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-[11px] min-w-[980px] border-collapse">
          <thead>
            <tr className="bg-[#085447] text-white font-bold">
              <th rowSpan={2} className="py-2.5 px-3 border-r border-white/15">
                Course Code &amp; Title
              </th>
              <th rowSpan={2} className="py-2.5 px-2 text-center border-r border-white/15">
                Credits (C)
              </th>
              <th
                colSpan={5}
                className="py-1.5 px-2 text-center border-r border-white/15 bg-[#0a6354]"
              >
                CCA (Continuous Assessment)
              </th>
              <th
                colSpan={3}
                className="py-1.5 px-2 text-center border-r border-white/15 bg-[#06473c]"
              >
                ESE (End Semester Exam)
              </th>
              <th rowSpan={2} className="py-2.5 px-2 text-center border-r border-white/15">
                Course Total (CCA+ESE)
              </th>
              <th rowSpan={2} className="py-2.5 px-2 text-center border-r border-white/15">
                GP
              </th>
              <th rowSpan={2} className="py-2.5 px-2 text-center border-r border-white/15">
                CP (C*GP)
              </th>
              <th rowSpan={2} className="py-2.5 px-2.5 text-center">
                Grade
              </th>
            </tr>
            <tr className="bg-[#085447]/95 text-white/95 text-[10px] font-bold">
              <th className="py-1.5 px-2 text-center border-r border-white/15">
                FA (Theory)
              </th>
              <th className="py-1.5 px-2 text-center border-r border-white/15">
                SA (Theory)
              </th>
              <th className="py-1.5 px-2 text-center border-r border-white/15">
                FA (Practical)
              </th>
              <th className="py-1.5 px-2 text-center border-r border-white/15">
                SA (Practical)
              </th>
              <th className="py-1.5 px-2 text-center border-r border-white/15">
                CCA Total
              </th>
              <th className="py-1.5 px-2 text-center border-r border-white/15">
                Theory
              </th>
              <th className="py-1.5 px-2 text-center border-r border-white/15">
                Practical
              </th>
              <th className="py-1.5 px-2 text-center border-r border-white/15">
                ESE Total
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100 font-semibold text-slate-800">
            {tableRows.map((r, i) => (
              <tr
                key={`${r.semester_number || 's'}-${r.subject_id ?? r.code ?? i}`}
                className="hover:bg-slate-50/80"
              >
                <td className="py-2.5 px-3 border-r border-slate-100">
                  <div className="font-mono text-[10px] font-bold text-[#085447]">
                    {r.code || ''}
                  </div>
                  <div className="font-extrabold text-slate-900">
                    {r.name || r.subject_name}
                  </div>
                </td>
                <td className="py-2.5 px-2 text-center border-r border-slate-100 font-bold">
                  {r.credits ?? '—'}
                </td>
                <td className="py-2.5 px-2 text-center border-r border-slate-100">
                  {fmt(r.cca_theory_fa)}
                </td>
                <td className="py-2.5 px-2 text-center border-r border-slate-100">
                  {fmt(r.cca_theory_sa)}
                </td>
                <td className="py-2.5 px-2 text-center border-r border-slate-100">
                  {fmt(r.cca_practical_fa)}
                </td>
                <td className="py-2.5 px-2 text-center border-r border-slate-100">
                  {fmt(r.cca_practical_sa)}
                </td>
                <td className="py-2.5 px-2 text-center border-r border-slate-100 font-extrabold text-slate-900">
                  {fmt(r.cca_total)}
                  {r.cca_max ? ` / ${r.cca_max}` : ''}
                </td>
                <td className="py-2.5 px-2 text-center border-r border-slate-100">
                  {fmt(r.ese_theory)}
                </td>
                <td className="py-2.5 px-2 text-center border-r border-slate-100">
                  {fmt(r.ese_practical)}
                </td>
                <td className="py-2.5 px-2 text-center border-r border-slate-100 font-extrabold text-slate-900">
                  {fmt(r.ese_total)}
                  {r.ese_max ? ` / ${r.ese_max}` : ''}
                </td>
                <td className="py-2.5 px-2 text-center border-r border-slate-100 font-black text-slate-900">
                  {fmt(r.course_total)}
                  {r.grand_max ? ` / ${r.grand_max}` : ''}
                </td>
                <td className="py-2.5 px-2 text-center border-r border-slate-100 font-bold">
                  {fmt(r.gp)}
                </td>
                <td className="py-2.5 px-2 text-center border-r border-slate-100 font-bold">
                  {fmt(r.cp)}
                </td>
                <td className="py-2.5 px-2.5 text-center">
                  <span className="inline-block px-2 py-0.5 rounded-md bg-emerald-50 text-[#085447] font-black border border-emerald-200">
                    {r.grade || '—'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Summary Footer */}
      <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs font-extrabold text-slate-800">
        <div>
          {footerLabel}{' '}
          <span className="text-[#085447]">
            {fmt(tableSummary.total_marks)}
            {tableSummary.max_marks ? ` / ${fmt(tableSummary.max_marks)}` : ''}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          {tableSummary.sgpa !== undefined && tableSummary.sgpa !== null && tableSummary.sgpa !== '—' && (
            <span>
              SGPA: <strong className="text-slate-950">{tableSummary.sgpa}</strong>
            </span>
          )}
          <span>
            Total CP: <strong className="text-slate-950">{fmt(tableSummary.total_cp)}</strong>
          </span>
          {tableSummary.grade && (
            <span>
              Grade: <strong className="text-[#085447]">{tableSummary.grade}</strong>
            </span>
          )}
        </div>
      </div>
    </>
  );

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-10 flex items-center justify-center gap-2 text-xs font-semibold text-slate-600">
        <Loader2 className="w-4 h-4 animate-spin text-[#085447]" />
        <span>Loading marks &amp; result sheet...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-white rounded-2xl border border-rose-200 p-6 text-center text-xs font-bold text-rose-700">
        {error}
      </div>
    );
  }

  return (
    <div className="space-y-4 text-slate-800">
      {/* Filter Bar: Semester & Subject */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 grid grid-cols-1 md:grid-cols-2 gap-3 shadow-2xs">
        <div>
          <label className="block text-[11px] font-bold text-slate-500 mb-1">
            Select Semester
          </label>
          <select
            value={selectedSemester}
            onChange={(e) => {
              setSelectedSemester(e.target.value);
              if (!restrictToAssignedSubject) {
                setSelectedSubject('ALL');
              }
            }}
            className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800 focus:outline-none focus:border-[#085447]"
          >
            {semestersList.length === 0 ? (
              <option value="">Current Semester</option>
            ) : (
              semestersList.map((sem) => {
                const val = String(sem.value ?? sem.semester_number ?? sem.id);
                const lbl = sem.label || `Semester ${val}`;
                return (
                  <option key={val} value={val}>
                    {lbl}
                  </option>
                );
              })
            )}
          </select>
        </div>

        {allowSubjectFilter && (
          <div>
            <label className="block text-[11px] font-bold text-slate-500 mb-1">
              Select Subject
            </label>
            <select
              value={selectedSubject}
              onChange={(e) => setSelectedSubject(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800 focus:outline-none focus:border-[#085447]"
            >
              {!restrictToAssignedSubject && <option value="ALL">All Subjects</option>}
              {subjectsList.length === 0 && restrictToAssignedSubject ? (
                <option value="">No assigned subjects</option>
              ) : (
                subjectsList.map((sub) => {
                  const id = String(sub.subject_id ?? sub.id ?? sub.code);
                  return (
                    <option key={id} value={id}>
                      {sub.label || `${sub.code ? `${sub.code} · ` : ''}${sub.name}`}
                    </option>
                  );
                })
              )}
            </select>
          </div>
        )}
      </div>

      {/* Main Result Sheet Card */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
        <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-slate-900">{title}</h3>
            {payload?.student_name && (
              <p className="text-[11px] font-semibold text-slate-500">
                {payload.student_name}{' '}
                {payload.roll_number ? `· ${payload.roll_number}` : ''}{' '}
                {payload.class_label ? `· ${payload.class_label}` : ''}
              </p>
            )}
          </div>
        </div>

        {isAllSemestersView ? (
          <div className="divide-y divide-slate-200">
            {semesterGroups.map((grp) => {
              const semNum = grp.semester_number ?? grp.semester;
              return (
              <div key={`sem-${semNum}`}>
                <div className="px-5 py-2.5 bg-slate-100/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-black text-slate-900">
                    {grp.semester_label || grp.label || `Semester ${semNum}`}
                    {grp.year_label ? ` · ${grp.year_label}` : ''}
                  </div>
                  <div className="text-[11px] font-bold text-slate-500">
                    {grp.subjects.length} Course{grp.subjects.length === 1 ? '' : 's'}
                  </div>
                </div>
                {renderMarksTable(
                  grp.subjects,
                  grp.summary || {},
                  `Semester ${semNum} Total:`
                )}
              </div>
              );
            })}
            <div className="px-5 py-3.5 bg-emerald-50/70 border-t border-emerald-200 flex flex-wrap items-center justify-between gap-3 text-xs font-black text-slate-900">
              <div>
                Cumulative Total Across Selected Semesters:{' '}
                <span className="text-[#085447]">
                  {fmt(summary.total_marks)}
                  {summary.max_marks ? ` / ${fmt(summary.max_marks)}` : ''}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-4">
                {summary.sgpa !== undefined && summary.sgpa !== null && summary.sgpa !== '—' && (
                  <span>
                    Cumulative SGPA / CGPA: <strong className="text-slate-950">{summary.sgpa}</strong>
                  </span>
                )}
                <span>
                  Total CP: <strong className="text-slate-950">{fmt(summary.total_cp)}</strong>
                </span>
                {summary.grade && (
                  <span>
                    Overall Grade: <strong className="text-[#085447]">{summary.grade}</strong>
                  </span>
                )}
              </div>
            </div>
          </div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center text-xs font-semibold text-slate-400">
            No marks records available for the selected filter.
          </div>
        ) : (
          renderMarksTable(rows, summary)
        )}
      </div>
    </div>
  );
}