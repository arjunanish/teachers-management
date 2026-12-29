import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Plus,
  Trash2,
  Save,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Search,
  Check,
  RefreshCw,
  ArrowRight,
  Layers,
  Briefcase,
  Users,
  Award,
  BookOpen,
  X,
} from 'lucide-react';
import mbaBasketService from '../../../../api/pg/mbaBasketService';
import { isCommonFlowSemester } from '../../shared/mbaRules';

const TRACK_PAPER_TYPES = [
  { value: 'CORE', label: 'Core Paper' },
  { value: 'MAJOR', label: 'Major Elective' },
  { value: 'MINOR', label: 'Minor Elective' },
  { value: 'INTERNSHIP', label: 'Internship / MOOC' },
];

const EVALUATION_TYPE_OPTIONS = [
  { value: 'STANDARD_100', label: 'CA 25 + ESE 75' },
  { value: 'MOOC_PASS_ONLY', label: 'MOOC (Pass Only)' },
  { value: 'INTERNSHIP_100', label: 'Internship (100)' },
  { value: 'PROJECT_VIVA', label: 'Project & Viva' },
];

export default function MbaBasketSetup({
  batch = '',
  initialSemester = 3,
  availableSubjects = [],
  onGoToFacultyAllocation,
}) {
  const navigate = useNavigate();
  const [selectedBatch, setSelectedBatch] = useState(batch || '');
  const [availableBatches, setAvailableBatches] = useState([]);
  const [semester, setSemester] = useState(Number(initialSemester) || 3);
  const [scheme, setScheme] = useState(null);
  const [backendSubjects, setBackendSubjects] = useState([]);
  const [coreSubjectIds, setCoreSubjectIds] = useState([]);

  // Track builder inputs (Major count + Minor papers allowed per student)
  const [newTrackCode, setNewTrackCode] = useState('');
  const [newTrackName, setNewTrackName] = useState('');
  const [newMajorCount, setNewMajorCount] = useState(4);
  const [newMinorCount, setNewMinorCount] = useState(1);

  const [tracks, setTracks] = useState([]);
  const [activeTrackIdx, setActiveTrackIdx] = useState(0);
  const [evalTypeBySubject, setEvalTypeBySubject] = useState({});

  // Common Core inline picker state
  const [showCorePicker, setShowCorePicker] = useState(true);
  const [coreSearch, setCoreSearch] = useState('');

  const [poolSearch, setPoolSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [loadedContextKey, setLoadedContextKey] = useState('');
  const preserveNoticeRef = useRef(false);

  const effectiveBatch = selectedBatch || batch || '';
  const currentContextKey = `${effectiveBatch}::${semester}`;
  const isCommon = isCommonFlowSemester(semester);

  const extractSubjectId = useCallback((item) => {
    if (item == null || typeof item === 'boolean') return 0;
    if (typeof item === 'number' || typeof item === 'string') {
      const n = Number(item);
      return Number.isInteger(n) && n > 0 ? n : 0;
    }
    if (item.subject_id != null && item.subject_id !== '') {
      const n = Number(item.subject_id);
      return Number.isInteger(n) && n > 0 ? n : 0;
    }
    if (item.basket_item_id != null) return 0;
    const fallback = Number(item.id || 0);
    return Number.isInteger(fallback) && fallback > 0 ? fallback : 0;
  }, []);

  const mergedAvailableSubjects = useMemo(() => {
    const byId = new Map();
    const upsert = (s) => {
      if (!s) return;
      const sid = extractSubjectId(s);
      if (!sid) return;
      if (!byId.has(sid)) {
        byId.set(sid, {
          id: sid,
          subject_id: sid,
          code: s.code || '',
          name: s.name || '',
          credits: s.credits ?? 3,
          paper_type: s.paper_type || '',
          evaluation_type: s.evaluation_type || 'STANDARD_100',
          semester_number: s.semester_number,
        });
      }
    };

    backendSubjects.forEach(upsert);
    (scheme?.core_subjects || []).forEach(upsert);
    (scheme?.tracks || []).forEach((t) => {
      (t.major_pool_subjects || []).forEach(upsert);
      (t.minor_pool_subjects || []).forEach(upsert);
      (t.internship_pool_subjects || []).forEach(upsert);
    });
    // Never fall back to prop subjects from another semester once the active batch+semester scheme has loaded
    if (loadedContextKey !== currentContextKey && backendSubjects.length === 0) {
      availableSubjects
        .filter((s) => s?.semester_number == null || Number(s.semester_number) === Number(semester))
        .forEach(upsert);
    }
    return Array.from(byId.values()).filter(
      (s) => s.semester_number == null || Number(s.semester_number) === Number(semester)
    );
  }, [backendSubjects, scheme, availableSubjects, extractSubjectId, loadedContextKey, currentContextKey, semester]);

  const subjectMap = useMemo(() => {
    const map = {};
    mergedAvailableSubjects.forEach((s) => {
      map[Number(s.id)] = s;
    });
    return map;
  }, [mergedAvailableSubjects]);

  const validSubjectIdSet = useMemo(() => {
    const source = backendSubjects.length > 0 ? backendSubjects : mergedAvailableSubjects;
    return new Set(source.map(extractSubjectId).filter((id) => Number.isInteger(id) && id > 0));
  }, [backendSubjects, mergedAvailableSubjects, extractSubjectId]);

  const sanitizeSubjectIds = useCallback(
    (ids = []) => {
      const seen = new Set();
      const cleaned = [];
      (Array.isArray(ids) ? ids : []).forEach((raw) => {
        const id = extractSubjectId(raw);
        if (!Number.isInteger(id) || id <= 0) return;
        if (validSubjectIdSet.size > 0 && !validSubjectIdSet.has(id)) return;
        if (!seen.has(id)) {
          seen.add(id);
          cleaned.push(id);
        }
      });
      return cleaned;
    },
    [extractSubjectId, validSubjectIdSet]
  );

  const applySchemePayload = useCallback(
    (data, options = {}) => {
      if (!options.preserveAvailable) {
        const batchesList = Array.isArray(data?.available_batches) ? data.available_batches : [];
        setAvailableBatches(batchesList);
        if (!effectiveBatch && batchesList.length > 0) {
          setSelectedBatch(batchesList[0].name);
        }
        const dbSubjects = Array.isArray(data?.available_subjects) ? data.available_subjects : [];
        setBackendSubjects(dbSubjects);
      }

      const active =
        data?.scheme ||
        (Array.isArray(data?.schemes) && data.schemes.length > 0 ? data.schemes[0] : null) ||
        (data?.id && data?.semester != null ? data : null) ||
        (Array.isArray(data) ? data[0] : data?.results?.[0] || null);

      setScheme(active || null);
      setCoreSubjectIds(
        Array.isArray(active?.core_subjects)
          ? Array.from(new Set(active.core_subjects.map(extractSubjectId).filter(Boolean)))
          : []
      );

      const nextEvalMap = {};
      const recordEval = (list) => {
        (Array.isArray(list) ? list : []).forEach((s) => {
          const sid = extractSubjectId(s);
          if (sid && s?.evaluation_type) {
            nextEvalMap[sid] = s.evaluation_type;
          }
        });
      };
      recordEval(data?.available_subjects);
      recordEval(active?.core_subjects);
      (active?.tracks || []).forEach((t) => {
        recordEval(t.major_pool_subjects);
        recordEval(t.minor_pool_subjects);
        recordEval(t.internship_pool_subjects);
      });
      setEvalTypeBySubject((prev) => ({ ...prev, ...nextEvalMap }));

      const mappedTracks = Array.isArray(active?.tracks)
        ? active.tracks.map((t) => {
            const majorIds = Array.from(
              new Set((t.major_pool_subjects || []).map(extractSubjectId).filter(Boolean))
            );
            const minorIds = Array.from(
              new Set((t.minor_pool_subjects || []).map(extractSubjectId).filter(Boolean))
            );
            const internshipIds = Array.from(
              new Set((t.internship_pool_subjects || []).map(extractSubjectId).filter(Boolean))
            );
            const typeMap = {};
            majorIds.forEach((id) => {
              typeMap[id] = 'MAJOR';
            });
            minorIds.forEach((id) => {
              typeMap[id] = 'MINOR';
            });
            internshipIds.forEach((id) => {
              typeMap[id] = 'INTERNSHIP';
            });

            return {
              id: t.id,
              code: String(t.code || '').toUpperCase(),
              name: String(t.name || ''),
              major_required_count: Number(t.major_required_count ?? 4),
              minor_required_count: Number(t.minor_required_count ?? 1),
              disallow_self_minor: t.disallow_self_minor !== false,
              major_pool_subject_ids: majorIds,
              minor_pool_subject_ids: minorIds,
              internship_pool_subject_ids: internshipIds,
              paperTypesBySubject: typeMap,
            };
          })
        : [];

      setTracks(mappedTracks);
      setActiveTrackIdx((prev) =>
        mappedTracks.length === 0 ? 0 : Math.min(prev, mappedTracks.length - 1)
      );
    },
    [effectiveBatch, extractSubjectId]
  );

  useEffect(() => {
    let isMounted = true;
    const preserveNotice = preserveNoticeRef.current;
    preserveNoticeRef.current = false;
    const params = {
      ...(effectiveBatch ? { batch: effectiveBatch } : {}),
      semester,
    };

    Promise.resolve()
      .then(() => {
        if (!isMounted) return null;
        if (!preserveNotice) {
          setLoading(true);
          setNotice(null);
          // Clear previous semester/batch state immediately so Sem 3 items never flash under Sem 1
          setBackendSubjects([]);
          setScheme(null);
          setCoreSubjectIds([]);
          setTracks([]);
          setActiveTrackIdx(0);
          setPoolSearch('');
          setCoreSearch('');
          setLoadedContextKey('');
        }
        return mbaBasketService.getSchemes(params);
      })
      .then((data) => {
        if (!isMounted || !data) return;
        applySchemePayload(data);
        setLoadedContextKey(currentContextKey);
      })
      .catch((err) => {
        if (!isMounted) return;
        const errData = err?.response?.data;
        setNotice({
          type: 'error',
          message: errData?.detail || err?.message || 'Failed to load MBA scheme.',
        });
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [effectiveBatch, semester, reloadTick, applySchemePayload, currentContextKey]);

  const activeTrack = tracks[activeTrackIdx] || null;

  const toggleCoreSubject = (subjectId) => {
    const sid = Number(subjectId);
    setCoreSubjectIds((prev) =>
      prev.includes(sid) ? prev.filter((x) => x !== sid) : [...prev, sid]
    );
  };

  const handleAddTrack = (e) => {
    e.preventDefault();
    const code = newTrackCode.trim().toUpperCase();
    const name = newTrackName.trim();
    if (!code || !name) {
      setNotice({ type: 'error', message: 'Enter both Track Code and Specialization Name.' });
      return;
    }
    if (tracks.some((t) => t.code === code || t.name.toLowerCase() === name.toLowerCase())) {
      setNotice({ type: 'error', message: 'This specialization track is already added.' });
      return;
    }

    const nextTrack = {
      code,
      name,
      major_required_count: Number(newMajorCount),
      minor_required_count: Number(newMinorCount),
      disallow_self_minor: true,
      major_pool_subject_ids: [],
      minor_pool_subject_ids: [],
      internship_pool_subject_ids: [],
      paperTypesBySubject: {},
    };

    setTracks((prev) => {
      const next = [...prev, nextTrack];
      setActiveTrackIdx(next.length - 1);
      return next;
    });
    setNewTrackCode('');
    setNewTrackName('');
    setNotice(null);
  };

  const updateTrack = (idx, patch) => {
    setTracks((prev) => prev.map((t, i) => (i === idx ? { ...t, ...patch } : t)));
  };

  const removeTrack = (idx) => {
    setTracks((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      setActiveTrackIdx((cur) => (next.length === 0 ? 0 : Math.min(cur, next.length - 1)));
      return next;
    });
  };

  const handleToggleSubjectInPool = (subjectId) => {
    const sid = Number(subjectId);
    if (isCommon) {
      toggleCoreSubject(sid);
      return;
    }

    if (!activeTrack) {
      setNotice({ type: 'error', message: 'Add or select a Specialization Track first.' });
      return;
    }

    setTracks((prev) =>
      prev.map((t, idx) => {
        if (idx !== activeTrackIdx) return t;
        const inMajor = t.major_pool_subject_ids.includes(sid);
        const inMinor = t.minor_pool_subject_ids.includes(sid);
        const inIntern = t.internship_pool_subject_ids.includes(sid);
        const nextTypes = { ...(t.paperTypesBySubject || {}) };

        if (inMajor || inMinor || inIntern) {
          delete nextTypes[sid];
          return {
            ...t,
            major_pool_subject_ids: t.major_pool_subject_ids.filter((x) => x !== sid),
            minor_pool_subject_ids: t.minor_pool_subject_ids.filter((x) => x !== sid),
            internship_pool_subject_ids: t.internship_pool_subject_ids.filter((x) => x !== sid),
            paperTypesBySubject: nextTypes,
          };
        }

        const defaultType =
          t.major_pool_subject_ids.length < Number(t.major_required_count) ? 'MAJOR' : 'MINOR';
        nextTypes[sid] = defaultType;
        return {
          ...t,
          major_pool_subject_ids:
            defaultType === 'MAJOR' ? [...t.major_pool_subject_ids, sid] : t.major_pool_subject_ids,
          minor_pool_subject_ids:
            defaultType === 'MINOR' ? [...t.minor_pool_subject_ids, sid] : t.minor_pool_subject_ids,
          paperTypesBySubject: nextTypes,
        };
      })
    );
  };

  const handleChangeTrackPaperType = (subjectId, newType) => {
    if (!activeTrack) return;
    const sid = Number(subjectId);
    setTracks((prev) =>
      prev.map((t, idx) => {
        if (idx !== activeTrackIdx) return t;
        const major = t.major_pool_subject_ids.filter((x) => x !== sid);
        const minor = t.minor_pool_subject_ids.filter((x) => x !== sid);
        const intern = t.internship_pool_subject_ids.filter((x) => x !== sid);
        const nextTypes = { ...(t.paperTypesBySubject || {}), [sid]: newType };

        if (newType === 'MAJOR') major.push(sid);
        else if (newType === 'MINOR') minor.push(sid);
        else if (newType === 'INTERNSHIP') intern.push(sid);

        return {
          ...t,
          major_pool_subject_ids: major,
          minor_pool_subject_ids: minor,
          internship_pool_subject_ids: intern,
          paperTypesBySubject: nextTypes,
        };
      })
    );
  };

  const activeTrackPaperTypeMap = useMemo(() => {
    if (!activeTrack) return {};
    const map = { ...(activeTrack.paperTypesBySubject || {}) };
    coreSubjectIds.forEach((id) => {
      if (!map[id]) map[id] = 'CORE';
    });
    (activeTrack.major_pool_subject_ids || []).forEach((id) => {
      map[id] = 'MAJOR';
    });
    (activeTrack.minor_pool_subject_ids || []).forEach((id) => {
      map[id] = 'MINOR';
    });
    (activeTrack.internship_pool_subject_ids || []).forEach((id) => {
      map[id] = 'INTERNSHIP';
    });
    return map;
  }, [activeTrack, coreSubjectIds]);

  const activeTrackSelectedIds = useMemo(() => {
    if (!activeTrack) return new Set();
    return new Set([
      ...coreSubjectIds,
      ...(activeTrack.major_pool_subject_ids || []),
      ...(activeTrack.minor_pool_subject_ids || []),
      ...(activeTrack.internship_pool_subject_ids || []),
    ]);
  }, [activeTrack, coreSubjectIds]);

  const filteredPoolSubjects = useMemo(() => {
    const q = poolSearch.trim().toLowerCase();
    if (!q) return mergedAvailableSubjects;
    return mergedAvailableSubjects.filter(
      (s) => s.code?.toLowerCase().includes(q) || s.name?.toLowerCase().includes(q)
    );
  }, [mergedAvailableSubjects, poolSearch]);

  const filteredCoreSubjects = useMemo(() => {
    const q = coreSearch.trim().toLowerCase();
    if (!q) return mergedAvailableSubjects;
    return mergedAvailableSubjects.filter(
      (s) => s.code?.toLowerCase().includes(q) || s.name?.toLowerCase().includes(q)
    );
  }, [mergedAvailableSubjects, coreSearch]);

  const activeTrackCredits = useMemo(() => {
    const ids = isCommon ? coreSubjectIds : Array.from(activeTrackSelectedIds);
    return ids.reduce((sum, id) => sum + (Number(subjectMap[Number(id)]?.credits) || 3), 0);
  }, [isCommon, coreSubjectIds, activeTrackSelectedIds, subjectMap]);

  const handleSave = async () => {
    const targetBatch = effectiveBatch || availableBatches[0]?.name || '';
    if (!targetBatch) {
      setNotice({ type: 'error', message: 'Select a valid PG batch before saving the scheme.' });
      return;
    }

    const cleanCoreIds = sanitizeSubjectIds(coreSubjectIds);

    try {
      setSaving(true);
      setNotice(null);

      const relevantEvalIds = new Set(cleanCoreIds);
      tracks.forEach((t) => {
        sanitizeSubjectIds(t.major_pool_subject_ids).forEach((id) => relevantEvalIds.add(id));
        sanitizeSubjectIds(t.minor_pool_subject_ids).forEach((id) => relevantEvalIds.add(id));
        sanitizeSubjectIds(t.internship_pool_subject_ids).forEach((id) => relevantEvalIds.add(id));
      });
      const subjectEvaluationTypes = {};
      relevantEvalIds.forEach((id) => {
        const ev = evalTypeBySubject[id] || subjectMap[Number(id)]?.evaluation_type;
        if (ev) subjectEvaluationTypes[id] = ev;
      });

      const savedScheme = await mbaBasketService.saveScheme({
        batch: targetBatch,
        semester,
        is_common_flow: isCommon,
        core_subject_ids: cleanCoreIds,
        subject_evaluation_types: subjectEvaluationTypes,
      });
      const schemeId = savedScheme?.id || savedScheme?.scheme_id || scheme?.id;
      let latestScheme = savedScheme;

      if (!isCommon && schemeId) {
        latestScheme = await mbaBasketService.updateSchemeTracks(schemeId, {
          core_subject_ids: cleanCoreIds,
          subject_evaluation_types: subjectEvaluationTypes,
          tracks: tracks.map((t) => ({
            ...(t.id ? { id: t.id } : {}),
            code: String(t.code || '').trim().toUpperCase(),
            name: String(t.name || '').trim(),
            major_required_count: Number(t.major_required_count),
            minor_required_count: Number(t.minor_required_count),
            disallow_self_minor: t.disallow_self_minor !== false,
            major_pool_subject_ids: sanitizeSubjectIds(t.major_pool_subject_ids),
            minor_pool_subject_ids: sanitizeSubjectIds(t.minor_pool_subject_ids),
            internship_pool_subject_ids: sanitizeSubjectIds(t.internship_pool_subject_ids),
          })),
        });
      }

      if (latestScheme) {
        applySchemePayload(latestScheme, { preserveAvailable: true });
      }
      setNotice({
        type: 'success',
        message: `Saved — MBA Semester ${semester} course package saved.`,
      });
      preserveNoticeRef.current = true;
      setReloadTick((n) => n + 1);
    } catch (err) {
      const errData = err?.response?.data;
      setNotice({
        type: 'error',
        message: errData?.detail || err?.message || 'Failed to save MBA basket.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleGoToFacultyAllocation = () => {
    const payload = {
      batch: effectiveBatch || availableBatches[0]?.name || '',
      semester,
      schemeId: scheme?.id || scheme?.scheme_id || null,
    };
    if (typeof onGoToFacultyAllocation === 'function') {
      onGoToFacultyAllocation(payload);
      return;
    }
    const qs = new URLSearchParams();
    if (payload.batch) qs.set('batch', payload.batch);
    if (payload.semester) qs.set('semester', String(payload.semester));
    const query = qs.toString();
    navigate(query ? `/hod/faculty/subject-allocation?${query}` : '/hod/faculty/subject-allocation');
  };

  const renderBadge = (type) => {
    const t = String(type || '').toUpperCase();
    if (t === 'CORE') return 'bg-teal-50 text-teal-800 border-teal-200';
    if (t === 'MAJOR') return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    if (t === 'MINOR') return 'bg-indigo-50 text-indigo-800 border-indigo-200';
    if (t === 'INTERNSHIP') return 'bg-amber-50 text-amber-800 border-amber-200';
    return 'bg-slate-100 text-slate-600 border-slate-200';
  };

  return (
    <div className="w-full max-w-[1560px] mx-auto space-y-5 pb-14 font-sans text-slate-800">
      {/* Top Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-2xs">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-widest text-teal-700">
            Curriculum Planning · PG MBA
          </p>
          <h1 className="text-xl font-black text-slate-900">Department Basket</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {effectiveBatch ? `Batch ${effectiveBatch} · ` : ''}
            Choose Common Core papers first, then set up Specialization Tracks and Major/Minor rules.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {availableBatches.length > 0 && (
            <select
              value={effectiveBatch}
              onChange={(e) => setSelectedBatch(e.target.value)}
              className="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 outline-none cursor-pointer"
            >
              {availableBatches.map((b) => (
                <option key={b.id} value={b.name}>
                  Batch {b.name}
                </option>
              ))}
            </select>
          )}

          <select
            value={semester}
            onChange={(e) => setSemester(Number(e.target.value))}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 outline-none cursor-pointer"
          >
            <option value={1}>Semester 1 (Common)</option>
            <option value={2}>Semester 2 (Common)</option>
            <option value={3}>Semester 3 (Specializations)</option>
            <option value={4}>Semester 4 (Specializations)</option>
          </select>

          <button
            type="button"
            disabled={saving || loading}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold cursor-pointer disabled:opacity-50 shadow-xs"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            <span>{saving ? 'Saving...' : 'Save Course Package'}</span>
          </button>

          <button
            type="button"
            onClick={handleGoToFacultyAllocation}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-teal-50 text-[#085447] border border-[#085447]/30 text-xs font-bold cursor-pointer shadow-2xs"
          >
            <span>Go to Faculty Allocation</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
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

      {/* Top Section: Choose Your Common Core Papers */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3.5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-teal-50 border border-teal-200 text-[#085447] flex items-center justify-center">
              <BookOpen className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-black text-slate-900">
                Choose Your Common Core Papers ({coreSubjectIds.length} Selected)
              </h2>
              <p className="text-[11px] text-slate-500">
                Tick common core papers (e.g., 3 papers). Marked automatically as Core for all MBA students.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowCorePicker((prev) => !prev)}
            className="px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
          >
            {showCorePicker ? 'Hide Core Picker' : 'Choose Common Core'}
          </button>
        </div>

        {coreSubjectIds.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {coreSubjectIds.map((id) => {
              const s = subjectMap[Number(id)];
              return (
                <span
                  key={id}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-50 border border-teal-200 text-xs font-bold text-teal-950"
                >
                  <span className="px-1.5 py-0.5 rounded bg-[#085447] text-white text-[9px] uppercase">
                    Core
                  </span>
                  <span>{s ? `${s.code ? `${s.code} · ` : ''}${s.name}` : `Subject #${id}`}</span>
                  <button
                    type="button"
                    onClick={() => toggleCoreSubject(id)}
                    className="text-teal-700 hover:text-rose-600 cursor-pointer"
                    title="Remove common core subject"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </span>
              );
            })}
          </div>
        )}

        {showCorePicker && (
          <div className="pt-2 border-t border-slate-100 space-y-2.5">
            <div className="relative max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={coreSearch}
                onChange={(e) => setCoreSearch(e.target.value)}
                placeholder="Search common core paper..."
                className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-[#085447]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-52 overflow-y-auto pr-1">
              {filteredCoreSubjects.map((s) => {
                const sid = Number(s.id);
                const selected = coreSubjectIds.includes(sid);
                return (
                  <button
                    key={sid}
                    type="button"
                    onClick={() => toggleCoreSubject(sid)}
                    className={`p-2.5 rounded-xl border text-left text-xs flex items-center justify-between gap-2 cursor-pointer transition ${
                      selected
                        ? 'bg-teal-50 border-[#085447] text-teal-950 font-bold'
                        : 'bg-slate-50/70 border-slate-200 hover:bg-slate-100 text-slate-700'
                    }`}
                  >
                    <span className="truncate">
                      {s.code ? `${s.code} · ` : ''}
                      {s.name}
                    </span>
                    <span
                      className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 ${
                        selected ? 'bg-[#085447] text-white' : 'border border-slate-300 bg-white'
                      }`}
                    >
                      {selected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Specialization Tracks Bar + Cards (Sem 3 / 4) */}
      {!isCommon && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-black text-slate-900">Specialization Tracks</h2>
            <span className="text-[11px] font-semibold text-slate-500">
              {tracks.length} track(s) · Set how many Major &amp; Minor papers students in that track can take
            </span>
          </div>

          <form
            onSubmit={handleAddTrack}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 p-3 bg-slate-50 rounded-xl border border-slate-200"
          >
            <input
              type="text"
              value={newTrackCode}
              onChange={(e) => setNewTrackCode(e.target.value)}
              placeholder="CODE (e.g. FIN)"
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold uppercase outline-none focus:border-[#085447]"
            />
            <input
              type="text"
              value={newTrackName}
              onChange={(e) => setNewTrackName(e.target.value)}
              placeholder="Track Name (type manually)"
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-[#085447]"
            />
            <select
              value={newMajorCount}
              onChange={(e) => setNewMajorCount(Number(e.target.value))}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold outline-none"
            >
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  {n} Major Papers
                </option>
              ))}
            </select>
            <select
              value={newMinorCount}
              onChange={(e) => setNewMinorCount(Number(e.target.value))}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold outline-none"
            >
              {[0, 1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n} Minor Allowed
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add Track
            </button>
          </form>

          {tracks.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              {tracks.map((track, idx) => {
                const isSelected = idx === activeTrackIdx;
                return (
                  <div
                    key={`${track.id || track.code}-${idx}`}
                    onClick={() => setActiveTrackIdx(idx)}
                    className={`rounded-2xl border p-4 cursor-pointer transition space-y-2.5 ${
                      isSelected
                        ? 'bg-[#085447] text-white border-[#085447] shadow-sm'
                        : 'bg-white text-slate-900 border-slate-200 hover:border-[#085447]/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${
                            isSelected ? 'bg-white/15 text-white' : 'bg-teal-50 text-[#085447]'
                          }`}
                        >
                          {track.code}
                        </span>
                        <h3 className="text-sm font-black mt-1">{track.name}</h3>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeTrack(idx);
                        }}
                        className={`p-1.5 rounded-lg cursor-pointer ${
                          isSelected ? 'text-white/80 hover:bg-white/15' : 'text-rose-600 hover:bg-rose-50'
                        }`}
                        title="Remove track"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                      <span
                        className={`px-2 py-0.5 rounded-md ${
                          isSelected ? 'bg-emerald-400/20 text-emerald-100' : 'bg-emerald-50 text-emerald-800'
                        }`}
                      >
                        {track.major_required_count} Major
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md ${
                          isSelected ? 'bg-indigo-400/20 text-indigo-100' : 'bg-indigo-50 text-indigo-800'
                        }`}
                      >
                        {track.minor_required_count} Minor Allowed
                      </span>
                    </div>

                    <div
                      className={`pt-2 border-t flex flex-wrap items-center gap-2 text-[11px] ${
                        isSelected ? 'border-white/15 text-white/90' : 'border-slate-100 text-slate-600'
                      }`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <select
                        value={track.major_required_count}
                        onChange={(e) =>
                          updateTrack(idx, { major_required_count: Number(e.target.value) })
                        }
                        className="px-2 py-1 rounded-lg bg-white text-slate-800 font-bold text-[11px]"
                      >
                        {[1, 2, 3, 4, 5, 6].map((n) => (
                          <option key={n} value={n}>
                            {n} Major
                          </option>
                        ))}
                      </select>

                      <select
                        value={track.minor_required_count}
                        onChange={(e) =>
                          updateTrack(idx, { minor_required_count: Number(e.target.value) })
                        }
                        className="px-2 py-1 rounded-lg bg-white text-slate-800 font-bold text-[11px]"
                      >
                        {[0, 1, 2, 3, 4].map((n) => (
                          <option key={n} value={n}>
                            {n} Minor Allowed
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Two-Column Master Syllabus Pool + Active Offer Package */}
      {loading ? (
        <div className="py-16 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
          <span>Loading MBA subjects...</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          {/* Left: Master Syllabus Pool */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-2xs">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <span className="w-6 h-6 rounded-lg bg-slate-900 text-white text-xs font-black flex items-center justify-center">
                  1
                </span>
                <div>
                  <h3 className="text-sm font-black text-slate-900">Master Syllabus Pool</h3>
                  <p className="text-[11px] text-slate-500">
                    {isCommon
                      ? 'Tick common subjects for this semester'
                      : `Tick subjects from College Basket for ${activeTrack?.name || 'track'}`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReloadTick((n) => n + 1)}
                className="p-2 rounded-xl text-slate-400 hover:text-[#085447] hover:bg-slate-50 cursor-pointer"
                title="Refresh subjects"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={poolSearch}
                onChange={(e) => setPoolSearch(e.target.value)}
                placeholder="Search course code or title..."
                className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-[#085447]"
              />
            </div>

            <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
              {filteredPoolSubjects.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-10 border border-dashed border-slate-200 rounded-xl">
                  No active PG MBA subjects available.
                </p>
              ) : (
                filteredPoolSubjects.map((s) => {
                  const sid = Number(s.id);
                  const isChecked = isCommon
                    ? coreSubjectIds.includes(sid)
                    : activeTrackSelectedIds.has(sid);
                  const badgeType = isCommon ? 'CORE' : activeTrackPaperTypeMap[sid] || '';

                  return (
                    <button
                      key={sid}
                      type="button"
                      onClick={() => handleToggleSubjectInPool(sid)}
                      className={`w-full p-3 rounded-xl border text-left flex items-center justify-between gap-3 cursor-pointer transition ${
                        isChecked
                          ? 'bg-teal-50/70 border-[#085447]'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 ${
                            isChecked ? 'bg-[#085447] text-white' : 'border border-slate-300 bg-white'
                          }`}
                        >
                          {isChecked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 truncate">
                            {s.code ? `${s.code} · ` : ''}
                            {s.name}
                          </div>
                          <div className="text-[10px] text-slate-500">{s.credits || 3} Credits</div>
                        </div>
                      </div>

                      {isChecked && badgeType && (
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[10px] font-black uppercase shrink-0 ${renderBadge(
                            badgeType
                          )}`}
                        >
                          {badgeType}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: Active Offer Package */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-2xs">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <span className="w-6 h-6 rounded-lg bg-[#085447] text-white text-xs font-black flex items-center justify-center">
                  2
                </span>
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    {isCommon
                      ? `Active Offer Package — Semester ${semester} Common`
                      : `Active Offer Package — ${activeTrack?.name || 'Select Track'}`}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {isCommon
                      ? `${coreSubjectIds.length} common subjects`
                      : activeTrack
                      ? `Major: ${activeTrack.major_pool_subject_ids.length}/${activeTrack.major_required_count} · Minor Allowed: ${activeTrack.minor_required_count}`
                      : 'Add a track above to assign papers'}
                  </p>
                </div>
              </div>

              <span className="px-3 py-1 rounded-full bg-teal-50 text-[#085447] border border-teal-200 text-xs font-bold shrink-0">
                {activeTrackCredits} Credits
              </span>
            </div>

            {isCommon ? (
              <div className="space-y-2">
                {coreSubjectIds.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-10 border border-dashed border-slate-200 rounded-xl">
                    No common subjects selected yet.
                  </p>
                ) : (
                  coreSubjectIds.map((id) => {
                    const s = subjectMap[Number(id)];
                    const ev = evalTypeBySubject[Number(id)] || s?.evaluation_type || 'STANDARD_100';
                    return (
                      <div
                        key={id}
                        className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <span className="font-bold text-slate-900">
                          {s ? `${s.code ? `${s.code} · ` : ''}${s.name}` : `Subject #${id}`}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <select
                            value={ev}
                            onChange={(e) =>
                              setEvalTypeBySubject((prev) => ({
                                ...prev,
                                [Number(id)]: e.target.value,
                              }))
                            }
                            aria-label={`Evaluation type for ${s?.name || id}`}
                            className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-bold text-slate-700"
                          >
                            {EVALUATION_TYPE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                          <span className="px-2 py-0.5 rounded-md border bg-teal-50 text-teal-800 border-teal-200 text-[10px] font-black">
                            CORE
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            ) : !activeTrack ? (
              <p className="text-xs text-slate-400 text-center py-12 border border-dashed border-slate-200 rounded-xl">
                Create a Specialization Track above to view and categorize its package.
              </p>
            ) : (
              <div className="space-y-4 max-h-[540px] overflow-y-auto pr-1">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-black text-slate-700">
                    <span className="inline-flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-[#085447]" />
                      Common Core ({coreSubjectIds.length} Auto-loaded)
                    </span>
                  </div>
                  {coreSubjectIds.map((id) => {
                    const s = subjectMap[Number(id)];
                    const ev = evalTypeBySubject[Number(id)] || s?.evaluation_type || 'STANDARD_100';
                    return (
                      <div
                        key={`core-${id}`}
                        className="p-2.5 rounded-xl border border-teal-200/80 bg-teal-50/40 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <span className="font-semibold text-slate-900 truncate">
                          {s ? `${s.code ? `${s.code} · ` : ''}${s.name}` : `Subject #${id}`}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <select
                            value={ev}
                            onChange={(e) =>
                              setEvalTypeBySubject((prev) => ({
                                ...prev,
                                [Number(id)]: e.target.value,
                              }))
                            }
                            aria-label={`Evaluation type for ${s?.name || id}`}
                            className="px-2 py-1 rounded-lg border border-teal-200 bg-white text-[11px] font-bold text-slate-700"
                          >
                            {EVALUATION_TYPE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                          <span className="px-2 py-0.5 rounded bg-teal-100 text-[#085447] text-[10px] font-black">
                            Core Paper
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-black text-slate-700">
                    <span className="inline-flex items-center gap-1.5">
                      <Briefcase className="w-3.5 h-3.5 text-emerald-700" />
                      {activeTrack.name} Major Electives ({activeTrack.major_pool_subject_ids.length} /{' '}
                      {activeTrack.major_required_count})
                    </span>
                  </div>
                  {activeTrack.major_pool_subject_ids.map((id) => {
                    const s = subjectMap[Number(id)];
                    return (
                      <div
                        key={`maj-${id}`}
                        className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/60 flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="font-semibold text-slate-900 truncate">
                          {s ? `${s.code ? `${s.code} · ` : ''}${s.name}` : `Subject #${id}`}
                        </span>
                        <select
                          value="MAJOR"
                          onChange={(e) => handleChangeTrackPaperType(id, e.target.value)}
                          className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-bold"
                        >
                          {TRACK_PAPER_TYPES.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-black text-slate-700">
                    <span className="inline-flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-indigo-700" />
                      Minor Pool Options ({activeTrack.minor_pool_subject_ids.length} in pool · Students pick{' '}
                      {activeTrack.minor_required_count})
                    </span>
                  </div>
                  {activeTrack.minor_pool_subject_ids.map((id) => {
                    const s = subjectMap[Number(id)];
                    return (
                      <div
                        key={`min-${id}`}
                        className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/60 flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="font-semibold text-slate-900 truncate">
                          {s ? `${s.code ? `${s.code} · ` : ''}${s.name}` : `Subject #${id}`}
                        </span>
                        <select
                          value="MINOR"
                          onChange={(e) => handleChangeTrackPaperType(id, e.target.value)}
                          className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-bold"
                        >
                          {TRACK_PAPER_TYPES.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-black text-slate-700">
                    <span className="inline-flex items-center gap-1.5">
                      <Award className="w-3.5 h-3.5 text-amber-700" />
                      Internship &amp; MOOC ({activeTrack.internship_pool_subject_ids.length})
                    </span>
                  </div>
                  {activeTrack.internship_pool_subject_ids.map((id) => {
                    const s = subjectMap[Number(id)];
                    const ev = evalTypeBySubject[Number(id)] || s?.evaluation_type || 'INTERNSHIP_100';
                    return (
                      <div
                        key={`int-${id}`}
                        className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/60 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <span className="font-semibold text-slate-900 truncate">
                          {s ? `${s.code ? `${s.code} · ` : ''}${s.name}` : `Subject #${id}`}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <select
                            value={ev}
                            onChange={(e) =>
                              setEvalTypeBySubject((prev) => ({
                                ...prev,
                                [Number(id)]: e.target.value,
                              }))
                            }
                            aria-label={`Evaluation type for ${s?.name || id}`}
                            className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-bold text-slate-700"
                          >
                            {EVALUATION_TYPE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                          <select
                            value="INTERNSHIP"
                            onChange={(e) => handleChangeTrackPaperType(id, e.target.value)}
                            className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-bold"
                          >
                            {TRACK_PAPER_TYPES.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}