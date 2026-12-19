import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Calendar,
  Plus,
  CheckCircle2,
  RefreshCw,
  Layers,
  AlertCircle,
  AlertTriangle,
  X,
  Pencil,
  Trash2,
  Users,
  Loader2,
  History,
  Lock,
  Settings2,
  ChevronDown,
  ChevronUp,
  CheckCircle,
} from 'lucide-react';
import { adminService } from '../../api/adminService';

const ROLE_OPTIONS = [
  { id: 'HOD', label: 'HOD' },
  { id: 'CLASS_TEACHER', label: 'Class Teacher' },
  { id: 'SUBJECT_TEACHER', label: 'Subject Teacher' },
  { id: 'PRINCIPAL', label: 'Principal' },
  { id: 'STUDENT', label: 'Students' },
  { id: 'PARENT', label: 'Parents' },
];

const ALL_ROLE_IDS = ROLE_OPTIONS.map((r) => r.id);

const SYNC_PORTALS = [
  { key: 'hod', label: 'HOD Portal' },
  { key: 'faculty', label: 'Faculty Portal' },
  { key: 'parent', label: 'Parent Portal' },
  { key: 'principal', label: 'Principal Dashboard' },
  { key: 'student', label: 'Student Portal' },
];

function formatRange(start, end) {
  if (!start && !end) return '';
  const sYear = start ? String(start).slice(0, 4) : '';
  const eYear = end ? String(end).slice(0, 4) : '';
  return sYear && eYear ? `${sYear}–${eYear}` : `${start || ''} – ${end || ''}`;
}

function summarizeSemesters(semesters = [], maxSem = 8) {
  const sorted = [...semesters]
    .filter((s) => s.semester_number <= maxSem)
    .sort((a, b) => a.semester_number - b.semester_number);

  const enabledList = sorted.filter((s) => s.enabled);
  const currentActive = enabledList.length ? enabledList[enabledList.length - 1] : null;

  const completedNums = sorted
    .filter(
      (s) =>
        s.completed ||
        (currentActive && s.semester_number < currentActive.semester_number)
    )
    .map((s) => s.semester_number);

  const nextScheduled =
    sorted.find(
      (s) =>
        !s.enabled &&
        (!currentActive || s.semester_number > currentActive.semester_number)
    ) ||
    sorted.find((s) => !s.enabled) ||
    null;

  const lockedNums = sorted
    .filter(
      (s) =>
        !s.enabled &&
        (!nextScheduled || s.semester_number > nextScheduled.semester_number)
    )
    .map((s) => s.semester_number);

  const compactRanges = (nums) => {
    if (!nums.length) return null;
    const ranges = [];
    let start = nums[0];
    let prev = nums[0];
    for (let i = 1; i <= nums.length; i++) {
      if (nums[i] === prev + 1) {
        prev = nums[i];
      } else {
        ranges.push(start === prev ? `${start}` : `${start}–${prev}`);
        start = nums[i];
        prev = nums[i];
      }
    }
    return ranges.join(', ');
  };

  return {
    sortedSemesters: sorted,
    completedLabel: compactRanges(completedNums),
    currentActive,
    nextScheduled,
    lockedLabel: compactRanges(lockedNums),
    maxSem,
  };
}

export default function SemesterBatchManagement({ academicLevel = 'UG' }) {
  const [level, setLevel] = useState(academicLevel === 'PG' ? 'PG' : 'UG');
  const [batches, setBatches] = useState([]);
  const [selectedYearFilter, setSelectedYearFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState(null);

  // Per-card UI states
  const [expandedConfig, setExpandedConfig] = useState({});
  const [nextStartDates, setNextStartDates] = useState({});

  const maxSemesters = level === 'PG' ? 4 : 8;

  // Create / Edit Batch Modal State
  const [batchModal, setBatchModal] = useState({
    open: false,
    mode: 'create',
    id: null,
    name: '',
    start_date: '',
    end_date: '',
    initial_semester: 1,
    roles: [...ALL_ROLE_IDS],
  });

  // Delete Confirmation Modal State
  const [deleteModal, setDeleteModal] = useState({
    open: false,
    loadingImpact: false,
    batch: null,
    students_count: 0,
    classes_count: 0,
    baskets_count: 0,
  });

  const actionLockRef = useRef(false);

  useEffect(() => {
    setLevel(academicLevel === 'PG' ? 'PG' : 'UG');
    setSelectedYearFilter('ALL');
  }, [academicLevel]);

  const showMessage = (type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 5000);
  };

  const extractError = (err, fallback) => {
    if (err?.userMessage) return err.userMessage;
    return err?.response?.data?.detail || err?.response?.data?.message || fallback;
  };

  const fetchBatches = useCallback(async () => {
    if (!sessionStorage.getItem('access_token')) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      let data;
      try {
        data = await adminService.getBatches({ level });
      } catch (err) {
        if (err?.response?.status === 400 || err?.response?.status === 404) {
          data = await adminService.getBatches();
        } else {
          throw err;
        }
      }
      const rawList = Array.isArray(data?.batches) ? data.batches : [];
      const filtered = rawList.filter((b) =>
        b.level ? String(b.level).toUpperCase() === level : level === 'UG'
      );
      setBatches(filtered);
    } catch (err) {
      if (err?.response?.status !== 401) {
        showMessage('error', extractError(err, 'Failed to load admission batches.'));
      }
    } finally {
      setLoading(false);
    }
  }, [level]);

  useEffect(() => {
    fetchBatches();
  }, [fetchBatches]);

  const handleSaveBatch = async (e) => {
    e.preventDefault();
    if (actionLockRef.current || submitting) return;

    const trimmedName = batchModal.name.trim();
    if (!trimmedName) return;

    actionLockRef.current = true;
    setSubmitting(true);
    try {
      if (batchModal.mode === 'create') {
        const res = await adminService.createBatch({
          name: trimmedName,
          level,
          semester_count: maxSemesters,
          start_date: batchModal.start_date,
          end_date: batchModal.end_date,
          initial_semester: Number(batchModal.initial_semester),
          roles: batchModal.roles,
        });
        showMessage('success', res?.message || `Batch '${trimmedName}' created.`);
      } else {
        const res = await adminService.editBatch(batchModal.id, {
          name: trimmedName,
          level,
          start_date: batchModal.start_date,
          end_date: batchModal.end_date,
        });
        showMessage('success', res?.message || `Batch '${trimmedName}' updated.`);
      }
      setBatchModal((prev) => ({ ...prev, open: false }));
      await fetchBatches();
    } catch (err) {
      showMessage('error', extractError(err, 'Could not save admission batch.'));
    } finally {
      actionLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleOpenDeleteModal = async (batch) => {
    setDeleteModal({
      open: true,
      loadingImpact: true,
      batch,
      students_count: 0,
      classes_count: 0,
      baskets_count: 0,
    });

    try {
      const data = await adminService.getBatchDeleteImpact(batch.id);
      setDeleteModal((prev) => ({
        ...prev,
        loadingImpact: false,
        students_count: data?.students_count || 0,
        classes_count: data?.classes_count || 0,
        baskets_count: data?.baskets_count || 0,
      }));
    } catch {
      setDeleteModal((prev) => ({ ...prev, loadingImpact: false }));
    }
  };

  const handleConfirmDeleteBatch = async () => {
    if (actionLockRef.current || submitting || !deleteModal.batch) return;

    actionLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await adminService.deleteBatch(deleteModal.batch.id);
      showMessage('success', res?.message || `Batch '${deleteModal.batch.name}' deleted.`);
      setDeleteModal({ ...deleteModal, open: false, batch: null });
      await fetchBatches();
    } catch (err) {
      showMessage('error', extractError(err, 'Failed to delete admission batch.'));
    } finally {
      actionLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleActivateScheduledSemester = async (batch, semItem) => {
    if (!semItem || actionLockRef.current || submitting) return;
    const dateKey = `${batch.id}-${semItem.semester_number}`;
    const chosenDate =
      nextStartDates[dateKey] ||
      semItem.start_date ||
      new Date().toISOString().split('T')[0];

    actionLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await adminService.toggleSemester(batch.id, {
        semester_number: semItem.semester_number,
        enabled: true,
        roles: semItem.roles?.length ? semItem.roles : [...ALL_ROLE_IDS],
        start_date: chosenDate,
        level,
      });
      showMessage(
        'success',
        res?.message || `Semester ${semItem.semester_number} activated for ${batch.name}.`
      );
      await fetchBatches();
    } catch (err) {
      showMessage('error', extractError(err, 'Failed to activate semester.'));
    } finally {
      actionLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleToggleSwitch = async (batch, semItem) => {
    if (actionLockRef.current || submitting) return;

    const nextEnabled = !semItem.enabled;
    const defaultRoles =
      semItem.roles && semItem.roles.length > 0 ? semItem.roles : [...ALL_ROLE_IDS];

    setBatches((prev) =>
      prev.map((b) =>
        b.id === batch.id
          ? {
              ...b,
              semesters: b.semesters.map((s) =>
                s.semester_number === semItem.semester_number
                  ? { ...s, enabled: nextEnabled, roles: nextEnabled ? defaultRoles : [] }
                  : s
              ),
            }
          : b
      )
    );

    actionLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await adminService.toggleSemester(batch.id, {
        semester_number: semItem.semester_number,
        enabled: nextEnabled,
        roles: nextEnabled ? defaultRoles : [],
        start_date: semItem.start_date || new Date().toISOString().split('T')[0],
        level,
      });
      showMessage('success', res?.message);
      await fetchBatches();
    } catch (err) {
      showMessage('error', extractError(err, 'Failed to toggle semester switch.'));
      await fetchBatches();
    } finally {
      actionLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleToggleRoleForSemester = async (batch, semItem, roleId) => {
    if (actionLockRef.current || submitting || !semItem.enabled) return;

    let updatedRoles = [];
    if (roleId === 'ALL') {
      updatedRoles =
        semItem.roles.length === ALL_ROLE_IDS.length ? ['HOD'] : [...ALL_ROLE_IDS];
    } else {
      const exists = semItem.roles.includes(roleId);
      updatedRoles = exists
        ? semItem.roles.filter((r) => r !== roleId)
        : [...semItem.roles, roleId];
      if (updatedRoles.length === 0) updatedRoles = ['HOD'];
    }

    setBatches((prev) =>
      prev.map((b) =>
        b.id === batch.id
          ? {
              ...b,
              semesters: b.semesters.map((s) =>
                s.semester_number === semItem.semester_number
                  ? { ...s, roles: updatedRoles }
                  : s
              ),
            }
          : b
      )
    );

    actionLockRef.current = true;
    setSubmitting(true);
    try {
      await adminService.toggleSemester(batch.id, {
        semester_number: semItem.semester_number,
        enabled: true,
        roles: updatedRoles,
        start_date: semItem.start_date || new Date().toISOString().split('T')[0],
        level,
      });
      showMessage(
        'success',
        `Updated portal access for Semester ${semItem.semester_number} (${batch.name}).`
      );
    } catch (err) {
      showMessage('error', extractError(err, 'Failed to update role visibility.'));
      await fetchBatches();
    } finally {
      actionLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleDeleteSemesterPool = async (batch, semItem) => {
    if (actionLockRef.current || submitting) return;
    if (
      !window.confirm(
        `Delete the Semester ${semItem.semester_number} pool for ${batch.name}? Confirmed student registrations will block deletion.`
      )
    ) {
      return;
    }
    actionLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await adminService.deleteSemesterPool(batch.id, semItem.semester_number);
      showMessage('success', res?.message || `Semester ${semItem.semester_number} pool deleted.`);
      await fetchBatches();
    } catch (err) {
      showMessage('error', extractError(err, 'Failed to delete semester pool.'));
    } finally {
      actionLockRef.current = false;
      setSubmitting(false);
    }
  };

  const visibleBatches =
    selectedYearFilter === 'ALL'
      ? batches
      : batches.filter((b) => String(b.id) === String(selectedYearFilter));

  const trackTitle =
    level === 'PG'
      ? 'PG Batches & Semesters (2-Year Master Track)'
      : 'UG Batches & Semesters (FYUGP · 4-Year)';

  const trackSubtitle =
    level === 'PG'
      ? 'Toggle and activate PG semesters for each batch. Control portal access for HOD, Class Teacher, Subject Teacher, Students, and Parents.'
      : 'Toggle and activate UG semesters for each batch. Control portal access for HOD, Class Teacher, Subject Teacher, Students, and Parents.';

  return (
    <div className="p-6 max-w-[1440px] mx-auto space-y-6">
      {/* Top Track Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-bold tracking-wider uppercase text-slate-400">
            Institutional Administration ·{' '}
            {level === 'PG' ? 'Postgraduate Track' : 'Undergraduate Track'}
          </p>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight mt-0.5">
            {trackTitle}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">{trackSubtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* UG / PG Switcher */}
          <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200">
            {['UG', 'PG'].map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setLevel(lvl)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  level === lvl
                    ? 'bg-[#0d5c54] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {lvl} Track
              </button>
            ))}
          </div>

          <div className="flex items-center bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700">
            <Calendar className="w-3.5 h-3.5 text-slate-500 mr-2" />
            <select
              value={selectedYearFilter}
              onChange={(e) => setSelectedYearFilter(e.target.value)}
              className="bg-transparent outline-none cursor-pointer pr-1"
            >
              <option value="ALL">2026–27 (All)</option>
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() =>
              setBatchModal({
                open: true,
                mode: 'create',
                id: null,
                name: '',
                start_date: '',
                end_date: '',
                initial_semester: 1,
                roles: ['HOD', 'CLASS_TEACHER', 'SUBJECT_TEACHER'],
              })
            }
            disabled={submitting}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-[#0d5c54] hover:bg-[#094740] text-white text-xs font-bold rounded-xl transition cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            New Academic Year
          </button>
        </div>
      </div>

      {/* Toast Banner */}
      {toast && (
        <div
          className={`flex items-center justify-between p-3.5 rounded-xl border text-xs font-semibold ${
            toast.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{toast.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="p-1 hover:bg-black/5 rounded-lg"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Batch Cards Grid */}
      {loading ? (
        <div className="flex items-center justify-center py-20 bg-white rounded-2xl border border-slate-200/80 text-xs font-semibold text-slate-500 gap-2">
          <RefreshCw className="w-5 h-5 animate-spin text-[#0d5c54]" />
          Loading {level} admission batches...
        </div>
      ) : visibleBatches.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-14 text-center space-y-3">
          <Layers className="w-10 h-10 text-slate-400 mx-auto" />
          <h3 className="text-base font-bold text-slate-800">
            No {level} Academic Batches Added Yet
          </h3>
          <p className="text-xs text-slate-500">
            Click <strong>&quot;+ New Academic Year&quot;</strong> to create a {level} batch.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {visibleBatches.map((batch) => {
            const summary = summarizeSemesters(batch.semesters, maxSemesters);
            const isConfigOpen = !!expandedConfig[batch.id];
            const nextSem = summary.nextScheduled;
            const dateKey = nextSem ? `${batch.id}-${nextSem.semester_number}` : '';

            return (
              <div
                key={batch.id}
                className="bg-white rounded-2xl border border-slate-200/90 shadow-[0_2px_10px_rgba(0,0,0,0.03)] p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-4">
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="text-base font-extrabold text-slate-900">
                        {formatRange(batch.start_date, batch.end_date) || batch.name} Batch{' '}
                        <span className="font-semibold text-slate-500">
                          ({level === 'PG' ? '2-Year PG' : '4-Year UG'})
                        </span>
                      </h2>
                      <p className="text-[11px] text-slate-400 font-medium mt-0.5">
                        {batch.name} ·{' '}
                        <span className="text-[#0d5c54] font-bold">
                          {batch.active_semesters?.length || 0} Active
                        </span>
                      </p>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setBatchModal({
                            open: true,
                            mode: 'edit',
                            id: batch.id,
                            name: batch.name,
                            start_date: batch.start_date,
                            end_date: batch.end_date,
                            initial_semester: 1,
                            roles: ALL_ROLE_IDS,
                          })
                        }
                        title="Edit Batch Year / Dates"
                        className="p-1.5 text-slate-400 hover:text-[#0d5c54] hover:bg-teal-50 rounded-lg transition cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenDeleteModal(batch)}
                        title="Delete Batch"
                        className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Completed Semesters (Active History) */}
                  {summary.completedLabel && (
                    <div className="flex items-center justify-between text-xs text-slate-600 bg-slate-50/80 rounded-xl px-3 py-2 border border-slate-100">
                      <div>
                        <p className="font-bold text-slate-800">
                          Semesters {summary.completedLabel}: Completed
                        </p>
                        <p className="text-[11px] text-slate-400">(Active History)</p>
                      </div>
                      <History className="w-4 h-4 text-slate-400 shrink-0" />
                    </div>
                  )}

                  {/* Active Semester Row */}
                  {summary.currentActive ? (
                    <div className="flex items-center justify-between py-1">
                      <span className="text-sm font-bold text-slate-900">
                        Semester {summary.currentActive.semester_number}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        Active
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between py-1">
                      <span className="text-sm font-semibold text-slate-500">
                        No Active Semester
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-500">
                        Standby
                      </span>
                    </div>
                  )}

                  {/* Next Scheduled + University Start Date + Activate */}
                  {nextSem && (
                    <div className="space-y-2 pt-1 border-t border-slate-100">
                      <p className="text-xs font-bold text-slate-700">
                        Semester {nextSem.semester_number}: Next Scheduled
                      </p>
                      <input
                        type="date"
                        aria-label="University Start Date"
                        value={nextStartDates[dateKey] || nextSem.start_date || ''}
                        onChange={(e) =>
                          setNextStartDates((prev) => ({
                            ...prev,
                            [dateKey]: e.target.value,
                          }))
                        }
                        className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl outline-none focus:border-[#0d5c54]"
                      />
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => handleActivateScheduledSemester(batch, nextSem)}
                        className="w-full py-2.5 px-4 bg-[#0d5c54] hover:bg-[#094740] text-white text-xs font-bold rounded-xl transition cursor-pointer disabled:opacity-50"
                      >
                        + Activate Semester {nextSem.semester_number}
                      </button>
                    </div>
                  )}

                  {/* Locked / Inactive Summary */}
                  {summary.lockedLabel && (
                    <div className="flex items-center justify-between text-xs text-slate-400 pt-1">
                      <div>
                        <p className="font-semibold">Semesters {summary.lockedLabel}:</p>
                        <p className="text-[11px]">Inactive (Locked)</p>
                      </div>
                      <div className="flex items-center gap-1">
                        <Lock className="w-3.5 h-3.5" />
                        <Lock className="w-3.5 h-3.5" />
                      </div>
                    </div>
                  )}
                </div>

                {/* Expandable Configure Semesters & Portal Access */}
                <div className="pt-2 border-t border-slate-100 space-y-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedConfig((prev) => ({
                        ...prev,
                        [batch.id]: !prev[batch.id],
                      }))
                    }
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Settings2 className="w-3.5 h-3.5 text-slate-500" />
                      Configure Semesters &amp; Portal Access
                    </span>
                    {isConfigOpen ? (
                      <ChevronUp className="w-4 h-4 text-slate-400" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400" />
                    )}
                  </button>

                  {isConfigOpen && (
                    <div className="max-h-[300px] overflow-y-auto divide-y divide-slate-100 border border-slate-100 rounded-xl p-3 bg-slate-50/50 space-y-2.5">
                      {summary.sortedSemesters.map((sem) => {
                        const isAllSelected = sem.roles?.length === ALL_ROLE_IDS.length;
                        return (
                          <div key={sem.semester_number} className="pt-2 first:pt-0 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`w-2 h-2 rounded-full ${
                                    sem.enabled ? 'bg-[#147a6f]' : 'bg-slate-300'
                                  }`}
                                />
                                <span className="text-xs font-extrabold text-slate-800">
                                  Semester {sem.semester_number}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    sem.enabled
                                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                      : 'bg-slate-100 text-slate-500'
                                  }`}
                                >
                                  {sem.enabled ? 'ON' : 'OFF'}
                                </span>
                              </div>

                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={submitting}
                                  onClick={() => handleDeleteSemesterPool(batch, sem)}
                                  title={`Delete Semester ${sem.semester_number} Pool`}
                                  className="p-1 text-slate-400 hover:text-rose-600 rounded-md cursor-pointer disabled:opacity-40"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={sem.enabled}
                                  disabled={submitting}
                                  onClick={() => handleToggleSwitch(batch, sem)}
                                  className={`relative inline-flex h-5 w-10 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                                    sem.enabled ? 'bg-[#0d5c54]' : 'bg-slate-300'
                                  }`}
                                >
                                  <span
                                    className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition ${
                                      sem.enabled ? 'translate-x-5' : 'translate-x-0'
                                    }`}
                                  />
                                </button>
                              </div>
                            </div>

                            {sem.enabled && (
                              <div className="pl-3 space-y-1.5">
                                <div className="flex items-center gap-1 text-[10px] font-bold text-slate-400 uppercase">
                                  <Users className="w-3 h-3" />
                                  <span>Open For Portals:</span>
                                </div>
                                <div className="flex flex-wrap gap-1">
                                  <button
                                    type="button"
                                    disabled={submitting}
                                    onClick={() =>
                                      handleToggleRoleForSemester(batch, sem, 'ALL')
                                    }
                                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold border cursor-pointer ${
                                      isAllSelected
                                        ? 'bg-[#0d5c54] text-white border-[#0d5c54]'
                                        : 'bg-white text-slate-600 border-slate-200'
                                    }`}
                                  >
                                    All
                                  </button>
                                  {ROLE_OPTIONS.map((role) => {
                                    const activeRole = sem.roles?.includes(role.id);
                                    return (
                                      <button
                                        key={role.id}
                                        type="button"
                                        disabled={submitting}
                                        onClick={() =>
                                          handleToggleRoleForSemester(batch, sem, role.id)
                                        }
                                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold border cursor-pointer ${
                                          activeRole
                                            ? 'bg-teal-50 text-[#0d5c54] border-teal-400'
                                            : 'bg-white text-slate-400 border-slate-200'
                                        }`}
                                      >
                                        {role.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Cross-Portal Auto-Sync Status Strip */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-4 space-y-3">
        <p className="text-xs font-extrabold text-slate-800">Cross-Portal Auto-Sync Status</p>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {SYNC_PORTALS.map((portal) => (
            <div
              key={portal.key}
              className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-slate-50/80 border border-slate-100 text-xs font-semibold text-slate-700"
            >
              <span className="inline-flex items-center gap-2">
                <CheckCircle className="w-3.5 h-3.5 text-[#0d5c54]" />
                {portal.label}
              </span>
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
            </div>
          ))}
        </div>
      </div>

      {/* Create / Edit Batch Modal */}
      {batchModal.open && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-900">
                {batchModal.mode === 'create'
                  ? `Add New ${level} Academic Year / Batch`
                  : `Edit ${level} Academic Batch`}
              </h3>
              <button
                type="button"
                onClick={() => setBatchModal((prev) => ({ ...prev, open: false }))}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-full"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveBatch} className="space-y-4 mt-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Batch Year Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder={level === 'PG' ? '2026-2028' : '2026-2030'}
                  value={batchModal.name}
                  onChange={(e) =>
                    setBatchModal((prev) => ({ ...prev, name: e.target.value }))
                  }
                  className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#0d5c54] font-semibold"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Start Date</label>
                  <input
                    type="date"
                    required
                    value={batchModal.start_date}
                    onChange={(e) =>
                      setBatchModal((prev) => ({ ...prev, start_date: e.target.value }))
                    }
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#0d5c54]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">End Date</label>
                  <input
                    type="date"
                    required
                    value={batchModal.end_date}
                    onChange={(e) =>
                      setBatchModal((prev) => ({ ...prev, end_date: e.target.value }))
                    }
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#0d5c54]"
                  />
                </div>
              </div>

              {batchModal.mode === 'create' && (
                <>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Initial Semester to Switch ON
                    </label>
                    <select
                      value={batchModal.initial_semester}
                      onChange={(e) =>
                        setBatchModal((prev) => ({
                          ...prev,
                          initial_semester: Number(e.target.value),
                        }))
                      }
                      className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#0d5c54] font-semibold"
                    >
                      {Array.from({ length: maxSemesters }, (_, i) => i + 1).map((s) => (
                        <option key={s} value={s}>
                          Semester {s}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1.5">
                      Open Initially For
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {ROLE_OPTIONS.map((r) => {
                        const checked = batchModal.roles.includes(r.id);
                        return (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() =>
                              setBatchModal((prev) => ({
                                ...prev,
                                roles: checked
                                  ? prev.roles.filter((x) => x !== r.id)
                                  : [...prev.roles, r.id],
                              }))
                            }
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                              checked
                                ? 'bg-[#0d5c54] text-white border-[#0d5c54]'
                                : 'bg-slate-50 text-slate-600 border-slate-200'
                            }`}
                          >
                            {r.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setBatchModal((prev) => ({ ...prev, open: false }))}
                  className="px-4 py-2 font-semibold text-slate-600 hover:bg-slate-100 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 font-bold bg-[#0d5c54] hover:bg-[#094740] text-white rounded-xl disabled:opacity-50"
                >
                  {submitting
                    ? 'Saving...'
                    : batchModal.mode === 'create'
                    ? 'Create Batch'
                    : 'Update Batch'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Batch Confirmation Modal */}
      {deleteModal.open && deleteModal.batch && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 text-center space-y-4">
            <div className="w-12 h-12 rounded-full bg-rose-100 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>

            <div>
              <h3 className="text-base font-extrabold text-slate-900">
                Delete {deleteModal.batch.name} Batch?
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                Are you sure you want to delete this admission batch?
              </p>
            </div>

            {deleteModal.loadingImpact ? (
              <div className="py-4 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin text-rose-600" />
                Checking linked students and course baskets...
              </div>
            ) : (
              <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl text-left text-xs text-rose-800 space-y-1.5">
                <p className="font-bold">
                  {deleteModal.students_count > 0
                    ? `Warning: ${deleteModal.students_count} student(s) are currently enrolled in this batch!`
                    : 'No students are enrolled in this batch yet.'}
                </p>
                <p className="text-[11px] leading-relaxed">
                  Confirming delete will permanently remove{' '}
                  <strong>{deleteModal.classes_count} class cohort(s)</strong>,{' '}
                  <strong>{deleteModal.baskets_count} course basket(s)</strong>, and{' '}
                  <strong>{deleteModal.students_count} student enrollment record(s)</strong>{' '}
                  belonging to <strong>{deleteModal.batch.name}</strong>.
                </p>
              </div>
            )}

            <div className="flex items-center justify-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setDeleteModal({ ...deleteModal, open: false, batch: null })}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting || deleteModal.loadingImpact}
                onClick={handleConfirmDeleteBatch}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold shadow-xs disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Yes, Delete Everything
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
