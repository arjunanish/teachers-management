import React, { useState, useEffect, useMemo } from 'react';
import { Loader2 } from 'lucide-react';
import apiClient from '../../api/client';

const fmt = (val, decimals = 2) => {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) {
    return '—';
  }
  const num = Number(val);
  return Number.isInteger(num) ? String(num) : num.toFixed(decimals);
};

export default function InternalMarksDetailSheet({
  studentId = null,
  initialYear = 'ALL',
  initialSemester = '',
  initialSubjectId = 'ALL',
  endpoint = '/students/marks/internal-details/',
  title = 'Internal Marks Breakdown (Assignment + Model Exam)',
  allowSubjectFilter = true,
  allowAllSemesters = true,
  restrictToAssignedSubject = false,
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [payload, setPayload] = useState(null);

  const [selectedYear, setSelectedYear] = useState(initialYear ? String(initialYear) : 'ALL');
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
    setSelectedYear(initialYear ? String(initialYear) : 'ALL');
  }, [initialYear]);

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
    const fetchDetails = async () => {
      try {
        setLoading(true);
        setError('');
        const params = {};
        if (studentId) params.student_id = studentId;
        if (selectedYear && selectedYear !== 'ALL') params.year = selectedYear;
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
            'Failed to load internal marks details.'
        );
      } finally {
        if (active) setLoading(false);
      }
    };

    fetchDetails();
    return () => {
      active = false;
    };
  }, [studentId, selectedYear, selectedSemester, selectedSubject, endpoint, allowSubjectFilter, restrictToAssignedSubject]);

  const yearsList = useMemo(
    () => (Array.isArray(payload?.years) ? payload.years : []),
    [payload]
  );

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
    const raw = Array.isArray(payload?.subjects) ? payload.subjects : [];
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
      return raw.filter((r) => String(r.subject_id ?? r.id ?? r.code) === String(targetSubj));
    }
    if (!allowSubjectFilter || !selectedSubject || selectedSubject === 'ALL') {
      return raw;
    }
    return raw.filter((r) => String(r.subject_id ?? r.id ?? r.code) === String(selectedSubject));
  }, [payload, allowSubjectFilter, selectedSubject, restrictToAssignedSubject, initialSubjectId, subjectsList]);

  const summary = useMemo(() => {
    if (payload?.summary) return payload.summary;
    return {
      assignment_total: 0,
      assignment_max_total: 0,
      model_exam_total: 0,
      model_exam_max_total: 0,
      internal_total: 0,
      internal_max_total: 0,
      percentage: null,
    };
  }, [payload]);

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
            : grpRows.filter((r) => String(r.subject_id ?? r.id ?? r.code) === String(targetSubj));
        return {
          ...grp,
          subjects: filteredRows,
        };
      })
      .filter((grp) => grp.subjects.length > 0);
  }, [payload, allowSubjectFilter, selectedSubject, restrictToAssignedSubject, initialSubjectId, subjectsList]);

  const isAllSemestersView =
    String(selectedSemester).toUpperCase() === 'ALL' && semesterGroups.length > 0;

  const renderInternalTable = (tableRows, tableSummary, footerLabel = 'Combined Internal Total:') => (
    <>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs min-w-[720px] border-collapse">
          <thead>
            <tr className="bg-[#085447] text-white font-bold text-[11px]">
              <th className="py-2.5 px-3 border-r border-white/15">Course Code &amp; Title</th>
              <th className="py-2.5 px-2.5 text-center border-r border-white/15">Credits</th>
              <th className="py-2.5 px-3 text-center border-r border-white/15 bg-[#0a6354]">
                Assignment Marks
              </th>
              <th className="py-2.5 px-3 text-center border-r border-white/15 bg-[#0a6354]">
                Model Exam Marks
              </th>
              <th className="py-2.5 px-3 text-center border-r border-white/15 bg-[#06473c]">
                Total Internal (Assign + Model)
              </th>
              <th className="py-2.5 px-2.5 text-center border-r border-white/15">%</th>
              <th className="py-2.5 px-3 text-center">Grade / Status</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100 font-semibold text-slate-800">
            {tableRows.map((r, i) => (
              <tr
                key={`${r.semester || 's'}-${r.subject_id ?? r.code ?? i}`}
                className="hover:bg-slate-50/80"
              >
                <td className="py-2.5 px-3 border-r border-slate-100">
                  <div className="font-mono text-[10px] font-bold text-[#085447]">{r.code || ''}</div>
                  <div className="font-extrabold text-slate-900">{r.name || r.subject_name}</div>
                </td>
                <td className="py-2.5 px-2.5 text-center border-r border-slate-100 font-bold">
                  {r.credits ?? '—'}
                </td>
                <td className="py-2.5 px-3 text-center border-r border-slate-100 font-mono">
                  {r.assignment_obtained !== null && r.assignment_obtained !== undefined ? (
                    <span>
                      {fmt(r.assignment_obtained)}
                      {r.assignment_max ? ` / ${fmt(r.assignment_max)}` : ''}
                    </span>
                  ) : (
                    <span className="text-slate-400 font-normal">
                      Pending{r.assignment_max ? ` (/${fmt(r.assignment_max)})` : ''}
                    </span>
                  )}
                </td>
                <td className="py-2.5 px-3 text-center border-r border-slate-100 font-mono">
                  {r.model_exam_obtained !== null && r.model_exam_obtained !== undefined ? (
                    <span>
                      {fmt(r.model_exam_obtained)}
                      {r.model_exam_max ? ` / ${fmt(r.model_exam_max)}` : ''}
                      {r.model_exam_absent ? ' (AB)' : ''}
                    </span>
                  ) : (
                    <span className="text-slate-400 font-normal">
                      Pending{r.model_exam_max ? ` (/${fmt(r.model_exam_max)})` : ''}
                    </span>
                  )}
                </td>
                <td className="py-2.5 px-3 text-center border-r border-slate-100 font-mono font-black text-slate-900">
                  {r.internal_total !== null && r.internal_total !== undefined ? (
                    <span>
                      {fmt(r.internal_total)}
                      {r.internal_max ? ` / ${fmt(r.internal_max)}` : ''}
                    </span>
                  ) : (
                    <span className="text-slate-400 font-normal">—</span>
                  )}
                </td>
                <td className="py-2.5 px-2.5 text-center border-r border-slate-100 font-mono font-bold text-slate-700">
                  {r.percentage !== null && r.percentage !== undefined ? `${r.percentage}%` : '—'}
                </td>
                <td className="py-2.5 px-3 text-center">
                  <span
                    className={`inline-block px-2 py-0.5 rounded-md font-black text-[11px] border ${
                      r.grade === 'F'
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : r.grade === 'Pending'
                        ? 'bg-slate-50 text-slate-500 border-slate-200'
                        : 'bg-emerald-50 text-[#085447] border-emerald-200'
                    }`}
                  >
                    {r.grade || 'Pending'}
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
            {fmt(tableSummary.internal_total)}
            {tableSummary.internal_max_total ? ` / ${fmt(tableSummary.internal_max_total)}` : ''}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-[11px]">
          <span>
            Assignment:{' '}
            <strong className="text-slate-950">
              {fmt(tableSummary.assignment_total)}
              {tableSummary.assignment_max_total ? ` / ${fmt(tableSummary.assignment_max_total)}` : ''}
            </strong>
          </span>
          <span>
            Model Exam:{' '}
            <strong className="text-slate-950">
              {fmt(tableSummary.model_exam_total)}
              {tableSummary.model_exam_max_total ? ` / ${fmt(tableSummary.model_exam_max_total)}` : ''}
            </strong>
          </span>
          {tableSummary.percentage !== null && tableSummary.percentage !== undefined && (
            <span>
              Aggregate: <strong className="text-[#085447]">{tableSummary.percentage}%</strong>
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
        <span>Loading internal marks details...</span>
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
      {/* Filter Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 grid grid-cols-1 md:grid-cols-3 gap-3 shadow-2xs">
        {allowAllSemesters && yearsList.length > 0 && (
          <div>
            <label className="block text-[11px] font-bold text-slate-500 mb-1">Select Year</label>
            <select
              value={selectedYear}
              onChange={(e) => {
                setSelectedYear(e.target.value);
                setSelectedSemester('ALL');
                if (!restrictToAssignedSubject) setSelectedSubject('ALL');
              }}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800 focus:outline-none focus:border-[#085447]"
            >
              {yearsList.map((yr) => (
                <option key={yr.value} value={String(yr.value)}>
                  {yr.label}
                </option>
              ))}
            </select>
          </div>
        )}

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

      {/* Main Internal Details Card */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
        <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-slate-900">{title}</h3>
            {payload?.student_name && (
              <p className="text-[11px] font-semibold text-slate-500">
                {payload.student_name} {payload.roll_number ? `· ${payload.roll_number}` : ''}{' '}
                {payload.class_label ? `· ${payload.class_label}` : ''}
              </p>
            )}
          </div>
        </div>

        {isAllSemestersView ? (
          <div className="divide-y divide-slate-200">
            {semesterGroups.map((grp) => (
              <div key={`sem-int-${grp.semester}`}>
                <div className="px-5 py-2.5 bg-slate-100/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-black text-slate-900">
                    {grp.label || `Semester ${grp.semester}`}
                    {grp.year_label ? ` · ${grp.year_label}` : ''}
                  </div>
                  <div className="text-[11px] font-bold text-slate-500">
                    {grp.subjects.length} Course{grp.subjects.length === 1 ? '' : 's'}
                  </div>
                </div>
                {renderInternalTable(
                  grp.subjects,
                  grp.summary || {},
                  `Semester ${grp.semester} Internal Total:`
                )}
              </div>
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center text-xs font-semibold text-slate-400">
            No Assignment or Model Exam marks recorded for the selected filter yet.
          </div>
        ) : (
          renderInternalTable(rows, summary)
        )}
      </div>
    </div>
  );
}
