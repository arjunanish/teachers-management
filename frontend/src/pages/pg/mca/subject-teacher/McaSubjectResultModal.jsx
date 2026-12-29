import { useState, useEffect, useMemo } from 'react';
import { Loader2, X } from 'lucide-react';
import mcaBasketService from '../../../../api/pg/mcaBasketService';
import { evaluateMcaPaper } from '../../shared/mcaMarkScheme';

const fmtNum = (val) => {
  if (val === null || val === undefined || val === '') return '—';
  const num = Number(val);
  if (Number.isNaN(num)) return '—';
  return Number.isInteger(num) ? String(num) : num.toFixed(2);
};

/**
 * Compact Subject-Only Modal opened when clicking row "View Marks" in PG MCA Subject Teacher Portal.
 * Renders ONLY the selected subject's marks for the chosen student (never the multi-subject semester memorandum).
 */
export default function McaSubjectResultModal({
  assignmentId = null,
  activeSubject = null,
  initialStudentId = null,
  rosterOverride = null,
  rulesOverride = null,
  onClose,
}) {
  const [loading, setLoading] = useState(!Array.isArray(rosterOverride));
  const [error, setError] = useState('');
  const [fetchedPayload, setFetchedPayload] = useState(null);
  const [selectedStuId, setSelectedStuId] = useState(
    initialStudentId ? String(initialStudentId) : ''
  );

  useEffect(() => {
    if (Array.isArray(rosterOverride) || !assignmentId) return;
    let active = true;
    Promise.resolve()
      .then(() => {
        if (!active) return null;
        setLoading(true);
        setError('');
        return mcaBasketService.getSubjectMarks({ assignment_id: assignmentId });
      })
      .then((res) => {
        if (!active || !res) return;
        setFetchedPayload(res);
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.response?.data?.detail || err?.message || 'Unable to load MCA subject marks.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [assignmentId, rosterOverride]);

  const rows = useMemo(() => {
    if (Array.isArray(rosterOverride)) return rosterOverride;
    return Array.isArray(fetchedPayload?.students) ? fetchedPayload.students : [];
  }, [rosterOverride, fetchedPayload]);

  const activeRow = useMemo(() => {
    if (!rows.length) return null;
    if (selectedStuId) {
      const matched = rows.find(
        (r) =>
          String(r.student_id) === String(selectedStuId) ||
          String(r.enrollment_id) === String(selectedStuId)
      );
      if (matched) return matched;
    }
    return rows[0];
  }, [rows, selectedStuId]);

  const rules = rulesOverride || fetchedPayload?.rules || {};
  const paperMode = activeRow?.paper_mode || fetchedPayload?.paper_mode || 'STANDARD';
  const isSkill = paperMode === 'SKILL_ENHANCEMENT';

  const evalCheck = evaluateMcaPaper({
    paperMode,
    caMarks: activeRow?.ca_marks,
    eseMarks: activeRow?.ese_marks,
    caMax: activeRow?.ca_max ?? rules?.ca_max ?? 50,
    eseMax: activeRow?.ese_max ?? rules?.ese_max ?? 100,
    caMinPct: rules?.ca_min_pct ?? null,
    eseMinPct: rules?.ese_min_pct ?? null,
    isAbsent: Boolean(activeRow?.is_absent),
    isIncomplete: Boolean(activeRow?.is_incomplete),
    skillResult: activeRow?.skill_result || 'PENDING',
  });

  const subjectCode = fetchedPayload?.subject?.code || activeSubject?.subject_code || '';
  const subjectName = fetchedPayload?.subject?.name || activeSubject?.subject_name || 'Subject Marks';
  const semesterNum = fetchedPayload?.semester || activeSubject?.semester_number || '';
  const recordStatus = String(activeRow?.status || 'DRAFT').toUpperCase();

  const resultBadge = (() => {
    if (evalCheck.result === 'P') {
      return { text: 'Pass (P)', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    }
    if (evalCheck.result === 'Ab') {
      return { text: 'Absent (Ab)', cls: 'bg-rose-50 text-rose-700 border-rose-200' };
    }
    if (evalCheck.result === 'CI') {
      return { text: 'Incomplete (CI)', cls: 'bg-amber-50 text-amber-700 border-amber-200' };
    }
    if (evalCheck.result === 'F') {
      return {
        text: evalCheck.reason && evalCheck.reason !== 'Failed' ? `Fail (${evalCheck.reason})` : 'Fail (F)',
        cls: 'bg-rose-50 text-rose-700 border-rose-200',
      };
    }
    return { text: evalCheck.reason || 'Pending', cls: 'bg-slate-100 text-slate-600 border-slate-200' };
  })();

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[#085447] text-white px-5 py-4 flex items-start justify-between gap-3">
          <div>
            <p className="text-[10.5px] font-bold uppercase tracking-wider text-emerald-200">
              PG MCA · Subject Mark Sheet
            </p>
            <h3 className="text-base font-extrabold mt-0.5 leading-snug">
              {subjectCode ? `${subjectCode} — ${subjectName}` : subjectName}
            </h3>
            {semesterNum ? (
              <p className="text-[11px] text-emerald-100 mt-0.5">
                Semester {semesterNum} · Subject-Only Assessment Record
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/15 text-white transition"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {loading ? (
            <div className="flex items-center justify-center py-10 text-sm text-slate-500 gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#085447]" />
              <span>Loading student subject marks...</span>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800">
              {error}
            </div>
          ) : !activeRow ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-6 text-center text-xs text-slate-500">
              No student mark record selected.
            </div>
          ) : (
            <>
              {rows.length > 1 && (
                <div>
                  <label className="block text-[10.5px] font-bold uppercase tracking-wide text-slate-500 mb-1">
                    Student
                  </label>
                  <select
                    value={String(activeRow.student_id)}
                    onChange={(e) => setSelectedStuId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  >
                    {rows.map((r) => (
                      <option key={r.student_id} value={String(r.student_id)}>
                        {r.student_name} {r.roll_number ? `(${r.roll_number})` : r.admission_number ? `(${r.admission_number})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-extrabold text-slate-900">{activeRow.student_name}</p>
                  <p className="text-[11.5px] text-slate-500 mt-0.5 font-mono">
                    {activeRow.register_number || activeRow.admission_number || activeRow.roll_number || activeRow.student_id}
                  </p>
                </div>
                <span
                  className={`inline-flex items-center px-2.5 py-1 rounded-full border text-[11px] font-bold ${
                    recordStatus === 'SUBMITTED'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-amber-50 text-amber-700 border-amber-200'
                  }`}
                >
                  {recordStatus === 'SUBMITTED' ? 'Submitted' : 'Draft'}
                </span>
              </div>

              {isSkill ? (
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-slate-200 p-3.5 text-center">
                    <p className="text-[10.5px] font-bold uppercase text-slate-400">Evaluation Type</p>
                    <p className="text-xs font-bold text-slate-800 mt-1">MCA-SE Pass/Fail (Non-SGPA)</p>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-3.5 text-center">
                    <p className="text-[10.5px] font-bold uppercase text-slate-400">Result Status</p>
                    <div className="mt-1">
                      <span className={`inline-flex px-2.5 py-0.5 rounded-full border text-xs font-bold ${resultBadge.cls}`}>
                        {resultBadge.text}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="rounded-xl border border-slate-200 p-3 text-center">
                      <p className="text-[10.5px] font-bold uppercase text-slate-400">
                        CA ({fmtNum(activeRow.ca_max ?? rules.ca_max ?? 50)})
                      </p>
                      <p className="text-lg font-extrabold text-slate-900 mt-1">
                        {fmtNum(activeRow.ca_marks)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 p-3 text-center">
                      <p className="text-[10.5px] font-bold uppercase text-slate-400">
                        ESA ({fmtNum(activeRow.ese_max ?? rules.ese_max ?? 100)})
                      </p>
                      <p className="text-lg font-extrabold text-slate-900 mt-1">
                        {activeRow.is_absent ? 'Ab' : activeRow.is_incomplete ? 'CI' : fmtNum(activeRow.ese_marks)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 text-center">
                      <p className="text-[10.5px] font-bold uppercase text-[#085447]">
                        Total ({fmtNum(evalCheck.maxMarks)})
                      </p>
                      <p className="text-lg font-extrabold text-[#085447] mt-1">
                        {fmtNum(evalCheck.totalMarks)}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="rounded-xl border border-slate-200 p-3 text-center">
                      <p className="text-[10.5px] font-bold uppercase text-slate-400">Percentage</p>
                      <p className="text-sm font-extrabold text-slate-800 mt-1">
                        {evalCheck.percentage !== null ? `${evalCheck.percentage}%` : '—'}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 p-3 text-center">
                      <p className="text-[10.5px] font-bold uppercase text-slate-400">Grade / GP</p>
                      <p className="text-sm font-extrabold text-slate-800 mt-1">
                        {evalCheck.grade
                          ? `${evalCheck.grade}${evalCheck.gradePoint !== null ? ` (${Number(evalCheck.gradePoint).toFixed(2)})` : ''}`
                          : '—'}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 p-3 text-center">
                      <p className="text-[10.5px] font-bold uppercase text-slate-400">Result</p>
                      <div className="mt-1">
                        <span className={`inline-flex px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${resultBadge.cls}`}>
                          {resultBadge.text}
                        </span>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </div>

        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-white border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-100 transition"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
