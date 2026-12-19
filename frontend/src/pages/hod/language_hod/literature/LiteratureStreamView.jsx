import React, { useState, useMemo, useEffect } from 'react';
import { GraduationCap, Building2, CheckCircle2, AlertCircle, Lock } from 'lucide-react';
import { hodService } from '../../../../api/hodService';
import { useResolvedReadOnly } from '../../../../context/HodStreamContext';

export default function LiteratureStreamView({
  activeStream,
  faculty = [],
  literatureBatches = [],
  courses = [],
  onAssigned,
  readOnly = false,
}) {
  const isReadOnlyMode = useResolvedReadOnly({ readOnly });
  // Counterpart English stream under the same HOD (never unrelated college departments)
  const ownedSubStreams = useMemo(() => {
    const commCourse = courses.find((c) => c.stream_key === 'COMM_ENGLISH' || /CE|COMM/i.test(c.code || ''));
    const litCourse = courses.find((c) => c.stream_key === 'LITERATURE' || /LIT/i.test(c.code || ''));
    return [
      {
        id: 'LITERATURE',
        label: `${litCourse?.name || 'BA Literature'} (Direct)`,
        departmentId: litCourse?.department_id || null,
        requiresApproval: false,
      },
      {
        id: 'COMM_ENGLISH',
        label: `Counterpart: ${commCourse?.name || 'BA Communicative English'} (Routes for Approval)`,
        departmentId: commCourse?.department_id || null,
        requiresApproval: true,
      },
    ];
  }, [courses]);

  const [selectedBatchClassId, setSelectedBatchClassId] = useState('');
  const [selectedSourceStream, setSelectedSourceStream] = useState('COMM_ENGLISH');
  const [selectedTeacherId, setSelectedTeacherId] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (literatureBatches.length > 0 && !selectedBatchClassId) {
      setSelectedBatchClassId(String(literatureBatches[0].academic_class_id));
    }
  }, [literatureBatches, selectedBatchClassId]);

  const scopedFaculty = useMemo(() => {
    const selectedOpt = ownedSubStreams.find((s) => s.id === selectedSourceStream);
    if (!selectedOpt?.departmentId) return faculty;
    const matched = faculty.filter(
      (f) => !f.department_id || String(f.department_id) === String(selectedOpt.departmentId)
    );
    return matched.length > 0 ? matched : faculty;
  }, [faculty, ownedSubStreams, selectedSourceStream]);

  if (activeStream !== 'LITERATURE') {
    return null;
  }

  const handleAssignClassTeacher = async (e) => {
    e.preventDefault();
    if (isReadOnlyMode || !selectedBatchClassId || !selectedTeacherId) return;
    try {
      setSaving(true);
      setErrorMsg('');
      const selectedOpt = ownedSubStreams.find((s) => s.id === selectedSourceStream);
      const isCounterpart = Boolean(selectedOpt?.requiresApproval);
      const res = await hodService.assignClassTeacher(Number(selectedBatchClassId), String(selectedTeacherId), {
        source_stream: selectedSourceStream,
        route_for_approval: isCounterpart,
      });
      const streamLabel = selectedOpt?.label || 'English stream';
      setSavedNotice(
        res?.approval_status === 'PENDING'
          ? `Literature Class Teacher request routed for approval from ${streamLabel}.`
          : `Class teacher assigned from ${streamLabel}.`
      );
      window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
      setTimeout(() => setSavedNotice(''), 4500);
      if (onAssigned) await onAssigned();
    } catch (err) {
      setErrorMsg(err?.response?.data?.detail || 'Failed to assign BA Literature class teacher.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-2xs space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div>
          <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#107b70]">
            BA LITERATURE · CLASS TEACHER
          </p>
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
            <GraduationCap className="w-4 h-4 text-[#107b70]" />
            <span>Literature Class Teacher Assignment</span>
          </h3>
          <p className="text-[11px] text-slate-400">
            Select faculty strictly from streams under this HOD account (such as BA Communicative English) rather than unrelated departments
          </p>
        </div>

        <div className="flex items-center gap-2">
          {isReadOnlyMode && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 border border-slate-200 text-[11px] font-bold">
              <Lock className="w-3 h-3" />
              <span>Read-Only</span>
            </span>
          )}
          {savedNotice && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-bold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{savedNotice}</span>
            </span>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {literatureBatches.length === 0 ? (
        <p className="text-xs text-slate-500 py-3">
          No active BA Literature admission cohorts found yet. Enable a semester for Literature in Admin Portal to assign its cohort Class Teacher.
        </p>
      ) : isReadOnlyMode ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          {literatureBatches.map((b) => (
            <div
              key={b.batch_key || b.academic_class_id}
              className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1"
            >
              <p className="font-bold text-slate-900">
                {b.course_code} · Batch {b.academic_year_name}
              </p>
              <p className="text-[11px] text-slate-600">
                Class Teacher:{' '}
                <span className="font-bold text-slate-800">
                  {b.faculty_name || 'Unassigned'}
                </span>
              </p>
            </div>
          ))}
        </div>
      ) : (
        <form
          onSubmit={handleAssignClassTeacher}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end text-xs"
        >
          <div>
            <label className="block font-bold text-slate-700 mb-1">
              BA Literature Batch
            </label>
            <select
              value={selectedBatchClassId}
              onChange={(e) => setSelectedBatchClassId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800 outline-none cursor-pointer"
            >
              {literatureBatches.map((b) => (
                <option key={b.batch_key || b.academic_class_id} value={b.academic_class_id}>
                  {b.course_code} · Batch {b.academic_year_name}
                  {b.faculty_name ? ` (Current: ${b.faculty_name})` : ' (Unassigned)'}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">
              Choose Stream (Under This HOD)
            </label>
            <div className="flex items-center gap-1.5 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800">
              <Building2 className="w-3.5 h-3.5 text-[#107b70] shrink-0" />
              <select
                value={selectedSourceStream}
                onChange={(e) => setSelectedSourceStream(e.target.value)}
                className="bg-transparent w-full outline-none cursor-pointer"
              >
                {ownedSubStreams.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">
              Select Faculty
            </label>
            <select
              value={selectedTeacherId}
              onChange={(e) => setSelectedTeacherId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800 outline-none cursor-pointer"
            >
              <option value="">-- Choose Faculty --</option>
              {scopedFaculty.map((f) => {
                const fId = f.id || f.user_id;
                const fName = f.full_name || f.name || f.username || `Teacher #${fId}`;
                return (
                  <option key={fId} value={fId}>
                    {fName}
                  </option>
                );
              })}
            </select>
          </div>

          <button
            type="submit"
            disabled={saving || !selectedTeacherId || !selectedBatchClassId}
            className="px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] disabled:opacity-50 text-white font-bold transition cursor-pointer"
          >
            {saving ? 'Saving...' : 'Assign Class Teacher'}
          </button>
        </form>
      )}
    </div>
  );
}
