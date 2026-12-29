import { useState, useEffect, useMemo } from 'react';
import { Loader2, Lock, X } from 'lucide-react';
import mbaBasketService from '../../../../api/pg/mbaBasketService';
import { evaluateMbaPaper } from '../../shared/mbaMarkScheme';

const fmtNum = (val) => {
  if (val === null || val === undefined || val === '') return '—';
  const num = Number(val);
  if (Number.isNaN(num)) return '—';
  return Number.isInteger(num) ? String(num) : num.toFixed(1);
};

/**
 * Compact Subject-Only View Result Sheet modal for PG MBA Subject Teacher views.
 * Shows ONLY the selected subject's marks for the chosen student:
 * Student name/reg no, Subject code & title, CA (25), ESA (75), Total (100), Pass/Fail, Status.
 * Does NOT render multi-semester Progress Report or personal/parent profile sections.
 */
export default function MbaSubjectResultModal({
  assignmentId = null,
  activeSubject = null,
  initialStudentId = null,
  rosterOverride = null,
  onClose,
}) {
  const [loading, setLoading] = useState(!Array.isArray(rosterOverride));
  const [error, setError] = useState('');
  const [fetchedPayload, setFetchedPayload] = useState(null);
  const [selectedStuId, setSelectedStuId] = useState(
    initialStudentId ? String(initialStudentId) : ''
  );

  useEffect(() => {
    if (Array.isArray(rosterOverride)) return;
    if (!assignmentId) return;

    let active = true;
    Promise.resolve()
      .then(() => {
        if (!active) return null;
        setLoading(true);
        setError('');
        return mbaBasketService.getSubjectMarks({ assignment_id: assignmentId });
      })
      .then((res) => {
        if (!active || !res) return;
        setFetchedPayload(res);
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.response?.data?.detail || err?.message || 'Unable to load MBA subject marks.');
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
    return Array.isArray(fetchedPayload?.roster) ? fetchedPayload.roster : [];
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

  const evalType =
    activeRow?.evaluation_type ||
    fetchedPayload?.evaluation_type ||
    activeSubject?.evaluation_type ||
    'STANDARD_100';
  const isMooc = evalType === 'MOOC_PASS_ONLY';
  const isProject = evalType === 'PROJECT_VIVA';

  const caVal =
    activeRow?.ca_marks === '' || activeRow?.ca_marks === null || activeRow?.ca_marks === undefined
      ? null
      : Number(activeRow.ca_marks);
  const eseVal =
    activeRow?.is_absent ||
    activeRow?.ese_marks === '' ||
    activeRow?.ese_marks === null ||
    activeRow?.ese_marks === undefined
      ? null
      : Number(activeRow.ese_marks);

  const evalCheck = evaluateMbaPaper({
    evaluationType: evalType,
    caMarks: caVal ?? 0,
    eseMarks: activeRow?.is_absent ? 0 : eseVal ?? 0,
    moocStatus: activeRow?.mooc_status || 'PENDING',
  });

  const hasTotal = !isMooc && (caVal !== null || eseVal !== null || Boolean(activeRow?.is_absent));
  const hasResultReady = isMooc
    ? activeRow?.mooc_status === 'PASSED' || activeRow?.mooc_status === 'FAILED'
    : Boolean(activeRow?.is_absent) || eseVal !== null;
  const passLabel = isMooc
    ? activeRow?.mooc_status === 'PASSED'
      ? 'Passed'
      : activeRow?.mooc_status === 'FAILED'
      ? 'Failed'
      : 'Pending'
    : !hasResultReady
    ? 'Pending'
    : activeRow?.is_absent
    ? 'Failed (Absent)'
    : evalCheck.passed
    ? 'Passed'
    : `Failed (${evalCheck.reason})`;

  const statusText = activeRow?.status === 'SUBMITTED' ? 'Published' : 'Draft';
  const subjectCode = activeSubject?.subject_code || fetchedPayload?.subject?.code || '';
  const subjectName = activeSubject?.subject_name || fetchedPayload?.subject?.name || 'MBA Subject';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg overflow-hidden">
        <div className="bg-[#085447] px-5 py-3.5 text-white flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-100">
              Subject Result Sheet (PG MBA)
            </p>
            <h3 className="text-sm font-black truncate">
              {subjectCode ? `${subjectCode} · ` : ''}
              {subjectName}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
            aria-label="Close result sheet"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {loading ? (
            <div className="py-8 flex items-center justify-center gap-2 text-slate-500 font-semibold">
              <Loader2 className="w-4 h-4 animate-spin text-[#085447]" />
              <span>Loading subject marks...</span>
            </div>
          ) : error ? (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-rose-800 font-bold">
              {error}
            </div>
          ) : !activeRow ? (
            <p className="py-6 text-center text-slate-500">No student marks available.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div>
                  <p className="text-sm font-black text-slate-900">
                    {activeRow.student_name || activeRow.name}
                  </p>
                  <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                    Roll/Reg: {activeRow.roll_number || activeRow.admission_number || '—'}
                    {activeRow.admission_number && activeRow.roll_number
                      ? ` · Adm: ${activeRow.admission_number}`
                      : ''}
                  </p>
                </div>

                {rows.length > 1 && (
                  <select
                    value={String(activeRow.student_id)}
                    onChange={(e) => setSelectedStuId(e.target.value)}
                    aria-label="Select student in result sheet"
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-700 outline-none focus:border-[#085447]"
                  >
                    {rows.map((st) => (
                      <option key={st.student_id} value={String(st.student_id)}>
                        {st.roll_number ? `${st.roll_number} · ` : ''}
                        {st.student_name || st.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {isMooc ? (
                <div className="grid grid-cols-3 gap-3 bg-slate-50 rounded-xl border border-slate-200/80 p-3.5 text-center">
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-400">MOOC Status</p>
                    <p className="text-sm font-black text-slate-900 mt-1">
                      {activeRow.mooc_status || 'PENDING'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-400">Pass / Fail</p>
                    <p
                      className={`text-sm font-black mt-1 ${
                        activeRow.mooc_status === 'PASSED'
                          ? 'text-emerald-700'
                          : activeRow.mooc_status === 'FAILED'
                          ? 'text-rose-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {passLabel}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-400">Status</p>
                    <p className="text-sm font-black text-slate-800 mt-1">{statusText}</p>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-3 bg-slate-50 rounded-xl border border-slate-200/80 p-3.5 text-center">
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-400">CA (Max 25)</p>
                    <p className="text-lg font-black font-mono text-slate-900 mt-0.5">
                      {fmtNum(caVal)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-400">ESA (Max 75)</p>
                    <p className="text-lg font-black font-mono text-slate-900 mt-0.5">
                      {activeRow.is_absent ? 'AB' : fmtNum(eseVal)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-400">Total (100)</p>
                    <p className="text-lg font-black font-mono text-[#085447] mt-0.5">
                      {hasTotal ? evalCheck.total : '—'}
                    </p>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-bold text-slate-500">Pass / Fail:</span>
                  <span
                    className={`px-2.5 py-0.5 rounded-full border text-[11px] font-black ${
                      passLabel === 'Passed'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : passLabel === 'Pending'
                        ? 'bg-slate-100 text-slate-600 border-slate-200'
                        : 'bg-rose-50 text-rose-800 border-rose-200'
                    }`}
                  >
                    {passLabel}
                  </span>
                </div>

                <span
                  className={`px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${
                    statusText === 'Published'
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {statusText}
                </span>
              </div>

              {isProject && activeRow.mooc_clearance?.mooc_locked && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-[11px] font-semibold text-rose-800 flex items-center gap-2">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>{activeRow.mooc_clearance.lock_reason}</span>
                </div>
              )}
            </>
          )}

          <div className="flex justify-end pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
