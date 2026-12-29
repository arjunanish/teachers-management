import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  CheckCircle2,
  AlertCircle,
  Loader2,
  Users,
  Clock,
  Check,
  Save,
  X,
} from 'lucide-react';
import mbaBasketService from '../../../../api/pg/mbaBasketService';
import {
  getEligibleMinorSubjects,
  validateMbaSelection,
  calculateExpectedTotalPapers,
} from '../../shared/mbaRules';

export default function MbaStudentSelection({
  batch = '',
  semester = 3,
  studentId = null,
  students = [],
  isClassTeacher = false,
  onClose = null,
  onSelectionSaved = null,
}) {
  const [activeSemester, setActiveSemester] = useState(Number(semester) || 3);
  const [activeStudentId, setActiveStudentId] = useState(studentId ? String(studentId) : '');
  const [options, setOptions] = useState(null);
  const [majorTrackId, setMajorTrackId] = useState('');
  const [selectedMinorIds, setSelectedMinorIds] = useState([]);
  const [minorSlotTracks, setMinorSlotTracks] = useState({}); // { [slotIdx]: trackId }
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);

  const cleanBatch = useMemo(
    () => String(batch || '').replace(/\s*\((?:PG|UG|Current|Archived)\)/gi, '').trim(),
    [batch]
  );

  useEffect(() => {
    Promise.resolve().then(() => {
      if (semester) setActiveSemester(Number(semester));
    });
  }, [semester]);

  useEffect(() => {
    Promise.resolve().then(() => {
      if (studentId) setActiveStudentId(String(studentId));
    });
  }, [studentId]);

  const effectiveStudentId =
    activeStudentId ||
    (studentId ? String(studentId) : '') ||
    (isClassTeacher && Array.isArray(students) && students.length > 0
      ? String(students[0].student_id || students[0].id || '')
      : '');

  const applyOptionsPayload = useCallback(
    (data) => {
      setOptions(data);

      const rosterList = Array.isArray(data?.roster) ? data.roster : [];
      if (isClassTeacher && !effectiveStudentId && rosterList.length > 0) {
        setActiveStudentId(String(rosterList[0].student_id));
      }

      const cur = data?.current_selection;
      const tracksList = Array.isArray(data?.tracks) ? data.tracks : [];
      if (cur) {
        const curMajorId = cur.major_track_id ? String(cur.major_track_id) : '';
        setMajorTrackId(curMajorId);
        const curMinors = Array.isArray(cur.selected_minor_subject_ids)
          ? cur.selected_minor_subject_ids.map(Number)
          : [];
        setSelectedMinorIds(curMinors);

        // Hydrate per-slot minor track dropdowns from saved minor IDs
        const slotMap = {};
        curMinors.forEach((sid, idx) => {
          const foundTrack = tracksList.find((t) =>
            (t.minor_pool_subjects || []).some((p) => Number(p.id) === Number(sid))
          );
          if (foundTrack) {
            slotMap[idx] = String(foundTrack.id ?? foundTrack.code);
          }
        });
        setMinorSlotTracks(slotMap);
      } else {
        const defaultMajor = tracksList[0] ? String(tracksList[0].id ?? tracksList[0].code) : '';
        setMajorTrackId(defaultMajor);
        setSelectedMinorIds([]);
        setMinorSlotTracks({});
      }
    },
    [effectiveStudentId, isClassTeacher]
  );

  useEffect(() => {
    let isMounted = true;
    const params = {
      ...(cleanBatch ? { batch: cleanBatch } : {}),
      semester: activeSemester,
      ...(effectiveStudentId ? { student_id: effectiveStudentId } : {}),
    };
    Promise.resolve()
      .then(() => {
        if (!isMounted) return null;
        setLoading(true);
        setNotice(null);
        return mbaBasketService.getSelectionOptions(params);
      })
      .then((data) => {
        if (!isMounted || !data) return;
        applyOptionsPayload(data);
      })
      .catch((err) => {
        if (!isMounted) return;
        setOptions(null);
        const errData = err?.response?.data;
        setNotice({
          type: 'error',
          message: errData?.detail || err?.message || 'Unable to load course options.',
        });
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });
    return () => {
      isMounted = false;
    };
  }, [cleanBatch, activeSemester, effectiveStudentId, reloadTick, applyOptionsPayload]);

  const roster = useMemo(() => {
    if (Array.isArray(options?.roster) && options.roster.length > 0) return options.roster;
    return Array.isArray(students) ? students : [];
  }, [options, students]);

  const tracks = useMemo(() => (Array.isArray(options?.tracks) ? options.tracks : []), [options]);
  const coreSubjects = useMemo(
    () => (Array.isArray(options?.core_subjects) ? options.core_subjects : []),
    [options]
  );

  const activeMajorTrack = useMemo(
    () =>
      tracks.find((t) => String(t.id ?? t.code) === String(majorTrackId)) ||
      tracks[0] ||
      null,
    [tracks, majorTrackId]
  );

  const requiredMinorCount = Number(activeMajorTrack?.minor_required_count ?? 0);
  const majorPapers = useMemo(
    () =>
      Array.isArray(activeMajorTrack?.major_pool_subjects)
        ? activeMajorTrack.major_pool_subjects
        : [],
    [activeMajorTrack]
  );

  // Eligible tracks for Minor dropdowns (excluding self-minor if enabled)
  const eligibleMinorTracks = useMemo(() => {
    if (!activeMajorTrack) return [];
    const majorKey = String(activeMajorTrack.id ?? activeMajorTrack.code);
    const disallowSelf = activeMajorTrack.disallow_self_minor !== false;
    return tracks.filter((t) => {
      const tKey = String(t.id ?? t.code);
      if (disallowSelf && tKey === majorKey) return false;
      return Array.isArray(t.minor_pool_subjects) && t.minor_pool_subjects.length > 0;
    });
  }, [tracks, activeMajorTrack]);

  const eligibleMinorSubjects = useMemo(() => {
    if (Array.isArray(activeMajorTrack?.eligible_minor_subjects)) {
      return activeMajorTrack.eligible_minor_subjects;
    }
    return getEligibleMinorSubjects(tracks, activeMajorTrack);
  }, [tracks, activeMajorTrack]);

  // Mandatory Internship & MOOC papers (auto-included from scheme/track)
  const mandatoryInternshipSubjects = useMemo(() => {
    const map = new Map();
    const list = [
      ...(Array.isArray(options?.internship_subjects) ? options.internship_subjects : []),
      ...(Array.isArray(activeMajorTrack?.internship_pool_subjects)
        ? activeMajorTrack.internship_pool_subjects
        : []),
    ];
    list.forEach((s) => {
      if (s?.id && !map.has(Number(s.id))) {
        map.set(Number(s.id), s);
      }
    });
    return Array.from(map.values());
  }, [options, activeMajorTrack]);

  const currentSelection = options?.current_selection || null;
  const isRegistered = Boolean(currentSelection);
  const activeStudentObj = useMemo(
    () => roster.find((r) => String(r.student_id || r.id) === String(effectiveStudentId)) || null,
    [roster, effectiveStudentId]
  );
  const studentLabel =
    activeStudentObj?.full_name ||
    activeStudentObj?.student_name ||
    options?.student_name ||
    'Student';

  const handleMajorTrackChange = (nextTrackId) => {
    setMajorTrackId(String(nextTrackId));
    if (String(currentSelection?.major_track_id) === String(nextTrackId)) {
      setSelectedMinorIds((currentSelection?.selected_minor_subject_ids || []).map(Number));
    } else {
      setSelectedMinorIds([]);
      setMinorSlotTracks({});
    }
    setNotice(null);
  };

  const handleSlotTrackChange = (slotIdx, nextTrackKey) => {
    setMinorSlotTracks((prev) => ({ ...prev, [slotIdx]: nextTrackKey }));
    setSelectedMinorIds((prev) => {
      const next = [...prev];
      next[slotIdx] = null;
      return next.filter((v) => v != null);
    });
  };

  const handleSlotSubjectChange = (slotIdx, nextSubjectId) => {
    const sid = Number(nextSubjectId);
    setSelectedMinorIds((prev) => {
      const next = [...prev];
      if (!sid) {
        next.splice(slotIdx, 1);
        return next;
      }
      if (prev.some((existing, idx) => idx !== slotIdx && Number(existing) === sid)) {
        setNotice({ type: 'error', message: 'Same minor subject cannot be picked twice.' });
        return prev;
      }
      setNotice(null);
      next[slotIdx] = sid;
      return next.slice(0, requiredMinorCount || next.length);
    });
  };

  const handleSavePackage = async () => {
    if (isClassTeacher && !effectiveStudentId) {
      setNotice({ type: 'error', message: 'Select a student from the roster first.' });
      return;
    }
    const cleanMinors = selectedMinorIds.map(Number).filter(Boolean);
    const check = validateMbaSelection({
      isCommonFlow: Boolean(options?.is_common_flow),
      majorTrack: activeMajorTrack,
      selectedMinorIds: cleanMinors,
      eligibleMinorSubjects,
    });
    if (!check.valid) {
      setNotice({ type: 'error', message: check.message });
      return;
    }

    try {
      setSubmitting(true);
      setNotice(null);
      const submitBatch = options?.scheme?.batch_name || cleanBatch;
      await mbaBasketService.submitSelection({
        scheme_id: options?.scheme?.id || options?.scheme_id,
        ...(submitBatch ? { batch: submitBatch } : {}),
        semester: activeSemester,
        ...(effectiveStudentId ? { student_id: effectiveStudentId } : {}),
        major_track_id: Number(activeMajorTrack.id),
        selected_minor_subject_ids: cleanMinors,
      });
      setReloadTick((n) => n + 1);
      if (typeof onSelectionSaved === 'function') {
        await onSelectionSaved();
      }
      if (typeof onClose === 'function') {
        onClose();
        return;
      }
      setNotice({
        type: 'success',
        message: 'Course package saved and registered.',
      });
    } catch (err) {
      const errData = err?.response?.data;
      const detail =
        errData?.detail ||
        (errData?.field && Array.isArray(errData?.errors?.[errData.field])
          ? errData.errors[errData.field][0]
          : null) ||
        err?.message ||
        'Failed to save package.';
      setNotice({
        type: 'error',
        message: errData?.field ? `${detail} (${errData.field})` : detail,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const expectedTotal = calculateExpectedTotalPapers(coreSubjects.length, activeMajorTrack);

  return (
    <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl overflow-hidden text-slate-800 max-w-4xl mx-auto">
      {/* Top Modal Header */}
      <div className="px-6 py-4 bg-white border-b border-slate-100 flex items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg sm:text-xl font-black text-slate-900">
              Course Package Allocation · {studentLabel}
            </h1>
            {!loading && options && !options.is_common_flow && (
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                  isRegistered
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {isRegistered ? (
                  <>
                    <CheckCircle2 className="w-3 h-3" /> Registered
                  </>
                ) : (
                  <>
                    <Clock className="w-3 h-3" /> Pending
                  </>
                )}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {options?.course_code || 'MBA121'} · {cleanBatch ? `Batch ${cleanBatch} · ` : ''}Semester{' '}
            {activeSemester} · MBA Core &amp; Specialization Electives Package
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <select
            value={activeSemester}
            onChange={(e) => setActiveSemester(Number(e.target.value))}
            className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 outline-none cursor-pointer"
          >
            <option value={1}>Sem 1</option>
            <option value={2}>Sem 2</option>
            <option value={3}>Sem 3</option>
            <option value={4}>Sem 4</option>
          </select>

          {typeof onClose === 'function' && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {/* Optional Class Teacher Roster Bar */}
      {isClassTeacher && roster.length > 0 && (
        <div className="px-6 py-3 bg-slate-50/80 border-b border-slate-100 flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold text-slate-600 inline-flex items-center gap-1">
            <Users className="w-3.5 h-3.5 text-[#085447]" /> Student:
          </span>
          <select
            value={effectiveStudentId}
            onChange={(e) => setActiveStudentId(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-800 outline-none cursor-pointer"
          >
            {roster.map((st) => {
              const sid = String(st.student_id || st.id);
              const reg = st.status === 'Registered' || Boolean(st.is_registered);
              return (
                <option key={sid} value={sid}>
                  {st.roll_number ? `#${st.roll_number} · ` : ''}
                  {st.full_name || st.student_name} ({reg ? 'Registered' : 'Pending'})
                </option>
              );
            })}
          </select>
        </div>
      )}

      {/* Body */}
      <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
        {notice && (
          <div
            className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
              notice.type === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-800'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
            }`}
          >
            {notice.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span>{notice.message}</span>
          </div>
        )}

        {loading ? (
          <div className="py-14 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
            <span>Loading course package...</span>
          </div>
        ) : (
          <>
            {/* 1. COMMON CORE PAPERS */}
            <div className="rounded-2xl border border-slate-200/90 p-4 space-y-3 bg-white">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-black uppercase tracking-wider text-teal-800 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-teal-600" />
                  1. Common Core Papers
                </h2>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold">
                  Auto-Enrolled ({coreSubjects.length})
                </span>
              </div>

              <div className="space-y-2">
                {coreSubjects.map((s) => (
                  <div
                    key={s.id}
                    className="p-3 rounded-xl border border-teal-200/80 bg-teal-50/40 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-5 h-5 rounded bg-[#085447] text-white flex items-center justify-center shrink-0">
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">
                          {s.code ? `${s.code} · ` : ''}
                          {s.name}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {s.faculty_name ? `Faculty: ${s.faculty_name} · ` : ''}
                          {s.credits || 3} Cr
                        </div>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[10px] font-bold text-slate-700 shrink-0">
                      CORE · {s.credits || 3} Cr
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {!options?.is_common_flow && activeMajorTrack && (
              <>
                {/* 2. MAJOR TRACK & ELECTIVES */}
                <div className="rounded-2xl border border-slate-200/90 p-4 space-y-3 bg-white">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs font-black uppercase tracking-wider text-slate-800">
                      2. Major Track &amp; Electives
                    </h2>
                    <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold">
                      Selected ✓
                    </span>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                      Step 1: Choose Major Track
                    </label>
                    <select
                      value={String(activeMajorTrack.id ?? activeMajorTrack.code)}
                      onChange={(e) => handleMajorTrackChange(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-900 outline-none focus:border-[#085447]"
                    >
                      {tracks.map((t) => (
                        <option key={t.id ?? t.code} value={String(t.id ?? t.code)}>
                          {t.name} ({t.code}) — {t.major_required_count} Major +{' '}
                          {t.minor_required_count} Minor
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-2 pt-1">
                    <p className="text-[11px] font-bold text-slate-700">
                      {activeMajorTrack.code} Major Electives ({majorPapers.length} Papers
                      Auto-Loaded from Basket):
                    </p>
                    {majorPapers.map((p) => (
                      <div
                        key={p.id}
                        className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="flex items-center gap-2.5 font-semibold text-slate-900 truncate">
                          <span className="w-5 h-5 rounded bg-[#085447] text-white flex items-center justify-center shrink-0">
                            <Check className="w-3.5 h-3.5 stroke-[3]" />
                          </span>
                          <span className="truncate">
                            {p.code ? `${p.code} - ` : ''}
                            {p.name}
                          </span>
                        </span>
                        <span className="text-[10px] font-bold text-slate-500 shrink-0">
                          ({p.credits || 3} Cr · {activeMajorTrack.code} Major)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 3. MINOR ELECTIVES */}
                <div className="rounded-2xl border border-slate-200/90 p-4 space-y-3 bg-white">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs font-black uppercase tracking-wider text-indigo-800 flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-indigo-600" />
                      3. Minor Electives ({requiredMinorCount} Required)
                    </h2>
                    <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-bold">
                      Flexible Track Selection
                    </span>
                  </div>

                  <div className="space-y-3">
                    {Array.from({ length: requiredMinorCount }).map((_, slotIdx) => {
                      const chosenSubId = selectedMinorIds[slotIdx] || '';
                      const chosenSubObj = eligibleMinorSubjects.find(
                        (s) => Number(s.id) === Number(chosenSubId)
                      );
                      const slotTrackKey =
                        minorSlotTracks[slotIdx] ||
                        chosenSubObj?.source_track_code ||
                        (eligibleMinorTracks[0]
                          ? String(eligibleMinorTracks[0].id ?? eligibleMinorTracks[0].code)
                          : '');

                      const slotTrackObj = eligibleMinorTracks.find(
                        (t) => String(t.id ?? t.code) === String(slotTrackKey)
                      );
                      const slotSubjects = Array.isArray(slotTrackObj?.minor_pool_subjects)
                        ? slotTrackObj.minor_pool_subjects
                        : eligibleMinorSubjects.filter(
                            (s) =>
                              String(s.source_track_code || s.source_track_id) ===
                              String(slotTrackKey)
                          );

                      return (
                        <div key={slotIdx} className="space-y-1.5">
                          <label className="block text-[11px] font-bold text-slate-700">
                            Minor {slotIdx + 1} Selection
                          </label>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <select
                              value={slotTrackKey}
                              onChange={(e) => handleSlotTrackChange(slotIdx, e.target.value)}
                              className="px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 outline-none focus:border-[#085447]"
                            >
                              {eligibleMinorTracks.map((t) => (
                                <option key={t.id ?? t.code} value={String(t.id ?? t.code)}>
                                  {t.name} ({t.code})
                                </option>
                              ))}
                            </select>

                            <select
                              value={chosenSubId ? String(chosenSubId) : ''}
                              onChange={(e) => handleSlotSubjectChange(slotIdx, e.target.value)}
                              className="px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 outline-none focus:border-[#085447]"
                            >
                              <option value="">-- Select Minor Paper --</option>
                              {slotSubjects.map((s) => (
                                <option key={s.id} value={String(s.id)}>
                                  {s.code ? `${s.code} - ` : ''}
                                  {s.name} ({s.credits || 3} Cr
                                  {s.faculty_name ? ` · ${s.faculty_name}` : ''})
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* 4. INTERNSHIP & MOOC (Mandatory Auto-Included) */}
                {mandatoryInternshipSubjects.length > 0 && (
                  <div className="rounded-2xl border border-slate-200/90 p-4 space-y-3 bg-white">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-xs font-black uppercase tracking-wider text-amber-800 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-amber-500" />
                        4. Internship &amp; MOOC
                      </h2>
                      <span className="px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                        Mandatory Credits
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {mandatoryInternshipSubjects.map((s) => (
                        <div
                          key={s.id}
                          className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5"
                        >
                          <div className="text-xs font-black text-slate-900">
                            {s.name} {s.code ? `(${s.code})` : ''}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {s.evaluation_note || `${s.credits || 4} Credits · Compulsory`}
                          </div>
                          <span className="inline-block px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold">
                            Required · Auto-Included
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>

      {/* Footer Bar */}
      <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="text-xs font-bold text-teal-800">
          Selected: {coreSubjects.length + majorPapers.length + selectedMinorIds.length} /{' '}
          {expectedTotal || coreSubjects.length + majorPapers.length + requiredMinorCount} Papers
          {mandatoryInternshipSubjects.length > 0
            ? ` + ${mandatoryInternshipSubjects.length} Compulsory ✓`
            : ''}
        </div>

        <div className="flex items-center gap-2.5 self-end sm:self-auto">
          {typeof onClose === 'function' && (
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
            >
              Cancel
            </button>
          )}

          {!options?.is_common_flow && (
            <button
              type="button"
              disabled={submitting || loading}
              onClick={handleSavePackage}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold cursor-pointer disabled:opacity-50 shadow-xs"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>{submitting ? 'Saving...' : 'Save Package'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}