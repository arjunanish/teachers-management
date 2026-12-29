import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  AlertCircle,
  Loader2,
  RefreshCw,
  Save,
  Search,
  Trash2,
} from 'lucide-react';
import mcaBasketService from '../../../../api/pg/mcaBasketService';

const MCA_PAPER_CATEGORIES = [
  { value: 'CORE', label: 'Core Paper' },
  { value: 'PRACTICAL', label: 'Practical / Lab' },
  { value: 'ELECTIVE', label: 'Elective Paper' },
  { value: 'PROJECT', label: 'Project' },
  { value: 'SEMINAR', label: 'Seminar' },
];

const CATEGORY_BADGE_STYLES = {
  CORE: 'bg-teal-50 text-teal-800 border-teal-200',
  PRACTICAL: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  ELECTIVE: 'bg-amber-50 text-amber-800 border-amber-200',
  PROJECT: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  SEMINAR: 'bg-purple-50 text-purple-800 border-purple-200',
};

/**
 * Isolated PG MCA HOD Department Basket setup (Semesters 1 to 4).
 * Strictly isolates pool subjects & saved configurations by academic_batch + semester_number.
 */
export default function McaBasketSetup({
  batch = '',
  initialSemester = 1,
  readOnly = false,
  onGoToFacultyAllocation = null,
}) {
  const navigate = useNavigate();

  const [selectedBatch, setSelectedBatch] = useState(batch || '');
  const [semester, setSemester] = useState(Math.min(4, Math.max(1, Number(initialSemester) || 1)));
  const [availableBatches, setAvailableBatches] = useState([]);
  const [enabledSemesters, setEnabledSemesters] = useState([1, 2, 3, 4]);
  const [backendSubjects, setBackendSubjects] = useState([]);
  const [scheme, setScheme] = useState(null);

  const [selectedSubjectIds, setSelectedSubjectIds] = useState([]);
  const [paperTypesBySubject, setPaperTypesBySubject] = useState({});
  const [curriculumScheme, setCurriculumScheme] = useState('2024 scheme');
  const [poolSearch, setPoolSearch] = useState('');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);
  const preserveNoticeRef = useRef(false);

  const effectiveBatch = selectedBatch || batch || '';

  const extractSubjectId = useCallback((item) => {
    if (item == null || typeof item === 'boolean') return 0;
    if (typeof item === 'number' || typeof item === 'string') {
      const n = Number(item);
      return Number.isInteger(n) && n > 0 ? n : 0;
    }
    const sid = Number(item.subject_id || item.id || 0);
    return Number.isInteger(sid) && sid > 0 ? sid : 0;
  }, []);

  const applySchemePayload = useCallback(
    (data, options = {}) => {
      if (!options.preserveAvailable) {
        const batchesList = Array.isArray(data?.available_batches) ? data.available_batches : [];
        setAvailableBatches(batchesList);
        if (!effectiveBatch && batchesList.length > 0) {
          setSelectedBatch(batchesList[0].name);
        }
        if (Array.isArray(data?.enabled_semesters) && data.enabled_semesters.length > 0) {
          setEnabledSemesters(data.enabled_semesters.map(Number));
        }
        const dbSubs = Array.isArray(data?.available_subjects) ? data.available_subjects : [];
        setBackendSubjects(dbSubs);
      }

      const active =
        data?.scheme ||
        (Array.isArray(data?.schemes) && data.schemes.length > 0 ? data.schemes[0] : null) ||
        (data?.id && data?.semester != null ? data : null);

      setScheme(active || null);

      const savedIds = Array.isArray(active?.subjects)
        ? Array.from(new Set(active.subjects.map(extractSubjectId).filter(Boolean)))
        : Array.isArray(active?.subject_ids)
        ? Array.from(new Set(active.subject_ids.map(extractSubjectId).filter(Boolean)))
        : [];
      setSelectedSubjectIds(savedIds);

      const ptMap = {};
      if (active?.paper_types && typeof active.paper_types === 'object') {
        Object.entries(active.paper_types).forEach(([k, v]) => {
          ptMap[Number(k)] = String(v || 'CORE').toUpperCase();
        });
      }
      (active?.subjects || []).forEach((s) => {
        const sid = extractSubjectId(s);
        if (sid && s.paper_category && !ptMap[sid]) {
          ptMap[sid] = String(s.paper_category).toUpperCase();
        }
      });
      setPaperTypesBySubject(ptMap);

      if (active?.curriculum_scheme) {
        setCurriculumScheme(active.curriculum_scheme);
      }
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
          // Immediately clear state on batch/semester switch to prevent cross-semester leakage
          setBackendSubjects([]);
          setScheme(null);
          setSelectedSubjectIds([]);
          setPaperTypesBySubject({});
          setPoolSearch('');
        }
        return mcaBasketService.getSchemes(params);
      })
      .then((data) => {
        if (!isMounted || !data) return;
        applySchemePayload(data);
      })
      .catch((err) => {
        if (!isMounted) return;
        setNotice({
          type: 'error',
          message: err?.response?.data?.detail || err?.message || 'Failed to load PG MCA basket.',
        });
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [effectiveBatch, semester, reloadTick, applySchemePayload]);

  const subjectMap = useMemo(() => {
    const map = {};
    backendSubjects.forEach((s) => {
      const sid = extractSubjectId(s);
      if (sid) map[sid] = s;
    });
    (scheme?.subjects || []).forEach((s) => {
      const sid = extractSubjectId(s);
      if (sid && !map[sid]) map[sid] = s;
    });
    return map;
  }, [backendSubjects, scheme, extractSubjectId]);

  const filteredPoolSubjects = useMemo(() => {
    const q = poolSearch.trim().toLowerCase();
    const list = backendSubjects;
    if (!q) return list;
    return list.filter(
      (s) =>
        (s.code || '').toLowerCase().includes(q) ||
        (s.name || '').toLowerCase().includes(q)
    );
  }, [backendSubjects, poolSearch]);

  const totalCredits = useMemo(() => {
    return selectedSubjectIds.reduce((sum, id) => {
      const sub = subjectMap[Number(id)];
      return sum + (Number(sub?.credits) || 3);
    }, 0);
  }, [selectedSubjectIds, subjectMap]);

  const toggleSubject = (subjectId) => {
    if (readOnly) return;
    const sid = Number(subjectId);
    setNotice(null);
    setSelectedSubjectIds((prev) => {
      if (prev.includes(sid)) {
        return prev.filter((x) => x !== sid);
      }
      const sub = subjectMap[sid];
      if (sub && !paperTypesBySubject[sid]) {
        const defaultCat =
          sub.paper_category ||
          (sub.subject_type === 'PRACTICAL'
            ? 'PRACTICAL'
            : sub.subject_type === 'PROJECT'
            ? 'PROJECT'
            : sub.subject_type === 'SEMINAR'
            ? 'SEMINAR'
            : 'CORE');
        setPaperTypesBySubject((ptPrev) => ({ ...ptPrev, [sid]: defaultCat }));
      }
      return [...prev, sid];
    });
  };

  const handleSave = async () => {
    if (readOnly) return;
    const targetBatch = effectiveBatch || availableBatches[0]?.name || '';
    if (!targetBatch) {
      setNotice({ type: 'error', message: 'Select a valid PG batch before saving.' });
      return;
    }

    const cleanIds = Array.from(new Set(selectedSubjectIds.map(Number).filter((n) => n > 0)));
    const ptPayload = {};
    cleanIds.forEach((sid) => {
      const sub = subjectMap[sid];
      ptPayload[sid] =
        paperTypesBySubject[sid] ||
        sub?.paper_category ||
        (sub?.subject_type === 'PRACTICAL' ? 'PRACTICAL' : 'CORE');
    });

    try {
      setSaving(true);
      setNotice(null);
      const saved = await mcaBasketService.saveScheme({
        batch: targetBatch,
        semester,
        curriculum_scheme: curriculumScheme,
        subject_ids: cleanIds,
        paper_types: ptPayload,
      });
      applySchemePayload(saved, { preserveAvailable: true });
      setNotice({
        type: 'success',
        message: `Saved — PG MCA Semester ${semester} basket (${cleanIds.length} subjects) persisted.`,
      });
      preserveNoticeRef.current = true;
      setReloadTick((n) => n + 1);
    } catch (err) {
      const errData = err?.response?.data;
      setNotice({
        type: 'error',
        message: errData?.detail || err?.message || 'Failed to save MCA department basket.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleProceedToAllocation = () => {
    const targetBatch = effectiveBatch || availableBatches[0]?.name || '';
    if (typeof onGoToFacultyAllocation === 'function') {
      onGoToFacultyAllocation({ batch: targetBatch, semester, schemeId: scheme?.id });
      return;
    }
    const qs = new URLSearchParams();
    if (targetBatch) qs.set('batch', targetBatch);
    qs.set('semester', String(semester));
    navigate(`/hod/faculty/subject-allocation?${qs.toString()}`);
  };

  return (
    <div className="space-y-5 text-slate-800 animate-fadeIn">
      {/* Header Controls */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-teal-50 text-[#085447] border border-teal-200 text-[10px] font-black uppercase">
                PG MCA Curriculum
              </span>
              {readOnly && (
                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold">
                  View Only
                </span>
              )}
            </div>
            <h1 className="text-lg sm:text-xl font-black text-slate-900 mt-1">
              MCA Department Basket (Semesters 1–4)
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Select active subjects from the Admin-enabled PG MCA College Basket for the chosen batch and semester.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!readOnly && (
              <button
                type="button"
                disabled={saving || loading}
                onClick={handleSave}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>{saving ? 'Saving...' : 'Save Department Basket'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleProceedToAllocation}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-teal-300 bg-teal-50 hover:bg-teal-100 text-[#085447] text-xs font-bold cursor-pointer"
            >
              <span>Faculty Allocation</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-100">
          <div>
            <label className="block text-[10.5px] font-bold uppercase text-slate-500 mb-1">
              PG MCA Batch
            </label>
            <select
              value={effectiveBatch}
              onChange={(e) => setSelectedBatch(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-900 outline-none focus:border-[#085447]"
            >
              {availableBatches.length === 0 ? (
                <option value="">No PG batches</option>
              ) : (
                availableBatches.map((b) => (
                  <option key={b.id} value={b.name}>
                    {b.name} {b.is_current ? '(Current)' : ''}
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label className="block text-[10.5px] font-bold uppercase text-slate-500 mb-1">
              Semester (1–4)
            </label>
            <select
              value={semester}
              onChange={(e) => setSemester(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-900 outline-none focus:border-[#085447]"
            >
              {[1, 2, 3, 4].map((s) => (
                <option key={s} value={s}>
                  Semester {s} {enabledSemesters.includes(s) ? '· Enabled' : '· Inactive'}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10.5px] font-bold uppercase text-slate-500 mb-1">
              Curriculum Scheme
            </label>
            <input
              type="text"
              disabled={readOnly}
              value={curriculumScheme}
              onChange={(e) => setCurriculumScheme(e.target.value)}
              placeholder="e.g. 2024 scheme"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-900 outline-none focus:border-[#085447] disabled:opacity-60"
            />
          </div>
        </div>
      </div>

      {notice?.message && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-bold flex items-center gap-2 ${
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
        <div className="py-16 flex items-center justify-center gap-2 text-xs text-slate-500 font-semibold">
          <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
          <span>Loading PG MCA Semester {semester} pool...</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          {/* Left Column: Active College Basket Pool for Batch + Semester */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-2xs">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <span className="w-6 h-6 rounded-lg bg-slate-900 text-white text-xs font-black flex items-center justify-center">
                  1
                </span>
                <div>
                  <h2 className="text-sm font-black text-slate-900">
                    College Basket Pool — Sem {semester}
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Tick active PG MCA subjects to include in Semester {semester}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReloadTick((n) => n + 1)}
                className="p-2 rounded-xl text-slate-400 hover:text-[#085447] hover:bg-slate-50 cursor-pointer"
                title="Refresh pool"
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
                placeholder="Search MCA course code or title..."
                className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-[#085447]"
              />
            </div>

            <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
              {filteredPoolSubjects.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-10 border border-dashed border-slate-200 rounded-xl">
                  No active MCA subjects found for Semester {semester} in College Basket yet.
                </p>
              ) : (
                filteredPoolSubjects.map((s) => {
                  const sid = Number(s.id);
                  const checked = selectedSubjectIds.includes(sid);
                  const cat = paperTypesBySubject[sid] || s.paper_category || 'CORE';

                  return (
                    <button
                      key={sid}
                      type="button"
                      disabled={readOnly}
                      onClick={() => toggleSubject(sid)}
                      className={`w-full p-3 rounded-xl border text-left flex items-center justify-between gap-3 transition ${
                        checked
                          ? 'bg-teal-50/75 border-[#085447]'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                      } ${readOnly ? 'cursor-default' : 'cursor-pointer'}`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 ${
                            checked
                              ? 'bg-[#085447] text-white'
                              : 'border border-slate-300 bg-white'
                          }`}
                        >
                          {checked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 truncate">
                            {s.code ? `${s.code} · ` : ''}
                            {s.name}
                          </div>
                          <div className="text-[10.5px] text-slate-500">
                            {s.credits || 3} Credits · {s.subject_type}
                          </div>
                        </div>
                      </div>

                      {checked && (
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[10px] font-black uppercase shrink-0 ${
                            CATEGORY_BADGE_STYLES[cat] || CATEGORY_BADGE_STYLES.CORE
                          }`}
                        >
                          {cat}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Column: Configured Semester Package */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-2xs">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <span className="w-6 h-6 rounded-lg bg-[#085447] text-white text-xs font-black flex items-center justify-center">
                  2
                </span>
                <div>
                  <h2 className="text-sm font-black text-slate-900">
                    Selected MCA Package — Sem {semester}
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    {selectedSubjectIds.length} paper(s) configured for {effectiveBatch || 'current batch'}
                  </p>
                </div>
              </div>

              <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-teal-50 text-[#085447] border border-teal-200 text-xs font-bold shrink-0">
                <BookOpen className="w-3.5 h-3.5" />
                <span>{totalCredits} Credits</span>
              </span>
            </div>

            {selectedSubjectIds.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-12 border border-dashed border-slate-200 rounded-xl">
                Tick subjects on the left to build the Semester {semester} MCA basket.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1">
                {selectedSubjectIds.map((id) => {
                  const s = subjectMap[Number(id)];
                  const cat =
                    paperTypesBySubject[Number(id)] || s?.paper_category || 'CORE';

                  return (
                    <div
                      key={id}
                      className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-slate-900 truncate">
                          {s ? `${s.code ? `${s.code} · ` : ''}${s.name}` : `Subject #${id}`}
                        </p>
                        <p className="text-[10.5px] text-slate-500">
                          {s?.credits || 3} Credits
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <select
                          disabled={readOnly}
                          value={cat}
                          onChange={(e) =>
                            setPaperTypesBySubject((prev) => ({
                              ...prev,
                              [Number(id)]: e.target.value,
                            }))
                          }
                          aria-label={`Paper category for ${s?.name || id}`}
                          className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-bold text-slate-800 outline-none focus:border-[#085447]"
                        >
                          {MCA_PAPER_CATEGORIES.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>

                        {!readOnly && (
                          <button
                            type="button"
                            onClick={() => toggleSubject(id)}
                            className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                            title="Remove subject"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
