import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  BookOpen,
  Layers,
  Save,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Users,
  UserCheck,
  Building2,
  X,
  Plus,
  Star,
  Share2,
} from 'lucide-react';
import mbaBasketService from '../../../../api/pg/mbaBasketService';

/**
 * Isolated PG MBA Subject Teacher Allocation workspace.
 * Normal mode assigns a single faculty; clicking "Mix" enables shared teaching
 * (multiple faculty) and Primary (marks-entry) selection.
 */
export default function MbaSubjectAllocation({
  initialBatch = '',
  initialSemester = 3,
  facultyList = [],
  crossFacultyList = [],
  readOnly = false,
}) {
  const [selectedBatch, setSelectedBatch] = useState(initialBatch || '');
  const [semester, setSemester] = useState(Number(initialSemester) || 3);
  const [allocData, setAllocData] = useState(null);

  // { [subjectId]: { isMix: boolean, teacherIds: string[], primaryTeacherId: string } }
  const [assignmentsBySubject, setAssignmentsBySubject] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null);

  // Cross-department picker modal state
  const [crossModalSubject, setCrossModalSubject] = useState(null);
  const [crossLevel, setCrossLevel] = useState(''); // 'UG' | 'PG'
  const [crossDeptKey, setCrossDeptKey] = useState('');
  const [pickedCrossTeachers, setPickedCrossTeachers] = useState({});

  const effectiveBatch = selectedBatch || initialBatch || '';

  const facultyById = useMemo(() => {
    const map = new Map();
    [...facultyList, ...crossFacultyList].forEach((f) => {
      if (f?.id) map.set(String(f.id), f);
    });
    return map;
  }, [facultyList, crossFacultyList]);

  const ownFacultyIdSet = useMemo(
    () => new Set(facultyList.map((f) => String(f.id))),
    [facultyList]
  );

  const getFacultyLevel = (f) => {
    const raw = String(
      f?.academic_level || f?.department_academic_level || f?.level || ''
    )
      .trim()
      .toUpperCase();
    if (raw === 'PG' || raw.startsWith('PG')) return 'PG';
    if (raw === 'UG' || raw.startsWith('UG')) return 'UG';
    const code = String(f?.department_code || f?.department_name || '').toUpperCase();
    if (/(MBA|MCA|MSW|MCOM|M\.COM|MSC|M\.SC|MA\b|M\.A\b)/.test(code)) return 'PG';
    return 'UG';
  };

  const getDeptKey = (f) =>
    String(f?.department_id || f?.department_code || f?.department_name || 'OTHER');

  const getDeptLabel = (f) => {
    const name = f?.department_name || f?.department_code || 'Other Department';
    const code = f?.department_code ? ` (${f.department_code})` : '';
    return f?.department_name && f?.department_code ? `${name}${code}` : name;
  };

  const crossDepartmentsByLevel = useMemo(() => {
    const levels = { UG: new Map(), PG: new Map() };
    crossFacultyList.forEach((f) => {
      if (!f?.id) return;
      const lvl = getFacultyLevel(f);
      const dKey = getDeptKey(f);
      if (!levels[lvl].has(dKey)) {
        levels[lvl].set(dKey, {
          key: dKey,
          label: getDeptLabel(f),
          faculty: [],
        });
      }
      levels[lvl].get(dKey).faculty.push(f);
    });
    return {
      UG: Array.from(levels.UG.values()),
      PG: Array.from(levels.PG.values()),
    };
  }, [crossFacultyList]);

  const activeCrossDeptList = crossLevel ? crossDepartmentsByLevel[crossLevel] || [] : [];
  const activeCrossDept = activeCrossDeptList.find((d) => d.key === crossDeptKey) || null;

  useEffect(() => {
    setPickedCrossTeachers({});
  }, [effectiveBatch, semester]);

  const applyAllocationsPayload = useCallback(
    (data) => {
      setAllocData(data);

      const batches = Array.isArray(data?.available_batches) ? data.available_batches : [];
      if (!effectiveBatch && batches.length > 0) {
        setSelectedBatch(batches[0].name);
      }

      const nextMap = {};
      const hydratePaper = (p) => {
        if (!p?.id) return;
        const sid = String(p.id);
        const idsFromApi = Array.isArray(p.assigned_teacher_ids)
          ? p.assigned_teacher_ids.map(String).filter(Boolean)
          : p.assigned_teacher_id
          ? [String(p.assigned_teacher_id)]
          : [];
        const uniqueIds = Array.from(new Set(idsFromApi));
        const primaryId = p.primary_teacher_id
          ? String(p.primary_teacher_id)
          : uniqueIds[0] || '';
        const isMix = Boolean(p.is_shared || p.is_mix || uniqueIds.length > 1);
        nextMap[sid] = {
          isMix,
          teacherIds: isMix ? uniqueIds : primaryId ? [primaryId] : uniqueIds,
          primaryTeacherId: primaryId,
        };
      };

      (data?.common_core || []).forEach(hydratePaper);
      (data?.tracks || []).forEach((t) => {
        (t.major_papers || []).forEach(hydratePaper);
        (t.minor_papers || []).forEach(hydratePaper);
      });
      setAssignmentsBySubject(nextMap);
    },
    [effectiveBatch]
  );

  useEffect(() => {
    let isMounted = true;
    const params = {
      ...(effectiveBatch ? { batch: effectiveBatch } : {}),
      semester,
    };
    Promise.resolve()
      .then(() => {
        if (!isMounted) return null;
        setLoading(true);
        setNotice(null);
        return mbaBasketService.getAllocations(params);
      })
      .then((data) => {
        if (!isMounted || !data) return;
        applyAllocationsPayload(data);
      })
      .catch((err) => {
        if (!isMounted) return;
        setNotice({
          type: 'error',
          message: err?.response?.data?.detail || err?.message || 'Unable to load MBA allocations.',
        });
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });
    return () => {
      isMounted = false;
    };
  }, [effectiveBatch, semester, applyAllocationsPayload]);

  const toggleMixMode = (subjectId) => {
    const sid = String(subjectId);
    setAssignmentsBySubject((prev) => {
      const current = prev[sid] || { isMix: false, teacherIds: [], primaryTeacherId: '' };
      if (current.isMix) {
        const keepId = current.primaryTeacherId || current.teacherIds[0] || '';
        return {
          ...prev,
          [sid]: {
            isMix: false,
            teacherIds: keepId ? [keepId] : [],
            primaryTeacherId: keepId,
          },
        };
      }
      return {
        ...prev,
        [sid]: {
          ...current,
          isMix: true,
        },
      };
    });
  };

  const setDirectTeacher = (subjectId, teacherId) => {
    const sid = String(subjectId);
    const tid = String(teacherId || '');
    setAssignmentsBySubject((prev) => ({
      ...prev,
      [sid]: {
        isMix: false,
        teacherIds: tid ? [tid] : [],
        primaryTeacherId: tid,
      },
    }));
  };

  const addTeacherToMix = (subjectId, teacherId) => {
    if (!teacherId) return;
    const sid = String(subjectId);
    const tid = String(teacherId);
    setAssignmentsBySubject((prev) => {
      const current = prev[sid] || { isMix: true, teacherIds: [], primaryTeacherId: '' };
      if (current.teacherIds.includes(tid)) return prev;
      const nextIds = [...current.teacherIds, tid];
      return {
        ...prev,
        [sid]: {
          isMix: true,
          teacherIds: nextIds,
          primaryTeacherId: current.primaryTeacherId || tid,
        },
      };
    });
  };

  const removeTeacherFromMix = (subjectId, teacherId) => {
    const sid = String(subjectId);
    const tid = String(teacherId);
    setAssignmentsBySubject((prev) => {
      const current = prev[sid] || { isMix: true, teacherIds: [], primaryTeacherId: '' };
      const nextIds = current.teacherIds.filter((id) => id !== tid);
      const nextPrimary =
        current.primaryTeacherId === tid ? nextIds[0] || '' : current.primaryTeacherId;
      return {
        ...prev,
        [sid]: {
          ...current,
          teacherIds: nextIds,
          primaryTeacherId: nextPrimary,
        },
      };
    });
  };

  const setPrimaryTeacher = (subjectId, teacherId) => {
    const sid = String(subjectId);
    const tid = String(teacherId);
    setAssignmentsBySubject((prev) => {
      const current = prev[sid] || { isMix: true, teacherIds: [], primaryTeacherId: '' };
      const nextIds = current.teacherIds.includes(tid)
        ? current.teacherIds
        : [...current.teacherIds, tid];
      return {
        ...prev,
        [sid]: {
          ...current,
          teacherIds: nextIds,
          primaryTeacherId: tid,
        },
      };
    });
  };

  const openCrossDeptModal = (paper) => {
    setCrossModalSubject(paper);
    setCrossLevel('');
    setCrossDeptKey('');
  };

  const handlePickCrossFaculty = (teacher) => {
    if (!crossModalSubject || !teacher?.id) return;
    const tid = String(teacher.id);
    setPickedCrossTeachers((prev) => ({ ...prev, [tid]: teacher }));
    const entry = assignmentsBySubject[String(crossModalSubject.id)];
    if (entry?.isMix) {
      addTeacherToMix(crossModalSubject.id, tid);
    } else {
      setDirectTeacher(crossModalSubject.id, tid);
    }
    setCrossModalSubject(null);
  };

  const uniqueSchemePapers = useMemo(() => {
    const map = new Map();
    (allocData?.common_core || []).forEach((p) => {
      if (p?.id) map.set(String(p.id), { subject_id: p.id, paper_type: 'CORE', ...p });
    });
    (allocData?.tracks || []).forEach((t) => {
      (t.major_papers || []).forEach((p) => {
        if (p?.id && !map.has(String(p.id))) {
          map.set(String(p.id), { subject_id: p.id, paper_type: 'MAJOR', ...p });
        }
      });
      (t.minor_papers || []).forEach((p) => {
        if (p?.id && !map.has(String(p.id))) {
          map.set(String(p.id), { subject_id: p.id, paper_type: 'MINOR', ...p });
        }
      });
    });
    return Array.from(map.values());
  }, [allocData]);

  const assignedCount = useMemo(
    () =>
      uniqueSchemePapers.filter((p) => {
        const entry = assignmentsBySubject[String(p.id)];
        return Boolean(entry?.primaryTeacherId || (entry?.teacherIds || []).length > 0);
      }).length,
    [uniqueSchemePapers, assignmentsBySubject]
  );

  const handleSave = async () => {
    if (readOnly || allocData?.read_only || !allocData?.scheme_id) return;
    try {
      setSaving(true);
      setNotice(null);

      const allocations = uniqueSchemePapers.map((p) => {
        const entry = assignmentsBySubject[String(p.id)] || {
          isMix: false,
          teacherIds: [],
          primaryTeacherId: '',
        };
        const ids = entry.isMix
          ? entry.teacherIds.map(Number).filter(Boolean)
          : entry.primaryTeacherId
          ? [Number(entry.primaryTeacherId)]
          : [];
        const primaryId = entry.primaryTeacherId
          ? Number(entry.primaryTeacherId)
          : ids[0] || null;
        return {
          subject_id: Number(p.id),
          paper_type: p.paper_type,
          is_shared: Boolean(entry.isMix && ids.length > 1),
          teacher_ids: ids,
          ...(primaryId ? { primary_teacher_id: primaryId } : {}),
        };
      });

      const res = await mbaBasketService.saveAllocations({
        scheme_id: allocData.scheme_id,
        allocations,
      });
      setAllocData(res);
      setNotice({
        type: 'success',
        message: res?.message || `MBA Semester ${semester} faculty allocations saved.`,
      });
      window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
    } catch (err) {
      setNotice({
        type: 'error',
        message:
          err?.response?.data?.detail || err?.message || 'Failed to save MBA faculty allocations.',
      });
    } finally {
      setSaving(false);
    }
  };

  const getTeacherLabel = (tid, paper) => {
    const f = pickedCrossTeachers[tid] || facultyById.get(tid);
    if (f) {
      const name = f.name || f.raw_name || `Faculty #${tid}`;
      const isExt = !ownFacultyIdSet.has(tid);
      return isExt && f.department_code ? `${name} (${f.department_code})` : name;
    }
    if (paper?.assigned_teacher_id && String(paper.assigned_teacher_id) === tid) {
      return paper.assigned_teacher_name || `Faculty #${tid}`;
    }
    return `Faculty #${tid}`;
  };

  const renderPaperRow = (paper, badgeLabel, badgeTone = 'bg-slate-100 text-slate-700') => {
    const entry = assignmentsBySubject[String(paper.id)] || {
      isMix: false,
      teacherIds: [],
      primaryTeacherId: '',
    };
    const isPending = paper.approval_status === 'PENDING';
    const isDisabled = readOnly || Boolean(allocData?.read_only);
    const directVal = entry.primaryTeacherId || entry.teacherIds[0] || '';
    const isDirectExternal = directVal && !ownFacultyIdSet.has(directVal);
    const directExtObj = isDirectExternal
      ? pickedCrossTeachers[directVal] || facultyById.get(directVal)
      : null;

    return (
      <div
        key={`${badgeLabel}-${paper.id}`}
        className="p-3.5 rounded-xl bg-slate-50/70 border border-slate-200/80 space-y-2.5"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${badgeTone}`}>
                {badgeLabel}
              </span>
              {entry.isMix && (
                <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase bg-amber-100 text-amber-900">
                  Mix
                </span>
              )}
              <span className="text-xs font-black text-slate-900 truncate">
                {paper.code ? `${paper.code} · ` : ''}
                {paper.name}
              </span>
              {paper.credits ? (
                <span className="text-[10px] font-bold text-slate-400">{paper.credits} Cr</span>
              ) : null}
            </div>
            {isPending && (
              <p className="text-[10px] font-semibold text-amber-700 mt-0.5">
                Pending cross-department HOD approval ({paper.assigned_teacher_name})
              </p>
            )}
          </div>

          {!isDisabled && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!entry.isMix ? (
                <select
                  value={directVal}
                  onChange={(e) => setDirectTeacher(paper.id, e.target.value)}
                  className="w-full sm:w-56 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 outline-none focus:border-[#085447]"
                >
                  <option value="">-- Select MBA Faculty --</option>
                  {facultyList.map((f) => (
                    <option key={`own-${f.id}`} value={String(f.id)}>
                      {f.name || f.raw_name}
                    </option>
                  ))}
                  {isDirectExternal && (
                    <option value={directVal}>
                      {directExtObj?.name ||
                        directExtObj?.raw_name ||
                        paper.assigned_teacher_name ||
                        `Faculty #${directVal}`}
                      {directExtObj?.department_code ? ` (${directExtObj.department_code})` : ' (Other Dept)'}
                    </option>
                  )}
                </select>
              ) : (
                <select
                  value=""
                  onChange={(e) => addTeacherToMix(paper.id, e.target.value)}
                  className="w-full sm:w-52 px-3 py-2 rounded-xl border border-amber-300 bg-white text-xs font-semibold text-slate-800 outline-none focus:border-[#085447]"
                >
                  <option value="">+ Add Faculty to Mix...</option>
                  {facultyList.map((f) => (
                    <option
                      key={`mix-own-${f.id}`}
                      value={String(f.id)}
                      disabled={entry.teacherIds.includes(String(f.id))}
                    >
                      {f.name || f.raw_name}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => openCrossDeptModal(paper)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-teal-50 border border-slate-200 hover:border-[#085447] text-[11px] font-bold text-slate-700 hover:text-[#085447] cursor-pointer whitespace-nowrap transition"
              >
                <Building2 className="w-3.5 h-3.5 shrink-0" />
                <span>Choose Another Dept</span>
              </button>

              <button
                type="button"
                onClick={() => toggleMixMode(paper.id)}
                className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border text-[11px] font-bold cursor-pointer whitespace-nowrap transition ${
                  entry.isMix
                    ? 'bg-amber-500 text-white border-amber-600'
                    : 'bg-white hover:bg-amber-50 text-slate-700 border-slate-200 hover:border-amber-300'
                }`}
                title="Toggle Mix (Shared) teaching and choose Primary faculty"
              >
                <Share2 className="w-3.5 h-3.5 shrink-0" />
                <span>Mix</span>
              </button>
            </div>
          )}
        </div>

        {/* When Mix is active, show teachers and let HOD pick who is Primary (Marks) */}
        {entry.isMix && entry.teacherIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {entry.teacherIds.map((tid) => {
              const isPrimary = entry.primaryTeacherId === tid;
              return (
                <div
                  key={tid}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-xs font-semibold ${
                    isPrimary
                      ? 'bg-amber-50 border-amber-300 text-amber-950'
                      : 'bg-white border-slate-200 text-slate-700'
                  }`}
                >
                  <span>{getTeacherLabel(tid, paper)}</span>

                  {!isDisabled && (
                    <button
                      type="button"
                      onClick={() => setPrimaryTeacher(paper.id, tid)}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-black cursor-pointer ${
                        isPrimary
                          ? 'bg-amber-500 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-amber-100 hover:text-amber-900'
                      }`}
                      title="Primary faculty enters marks"
                    >
                      <Star className="w-2.5 h-2.5" />
                      <span>{isPrimary ? 'Primary' : 'Set Primary'}</span>
                    </button>
                  )}

                  {!isDisabled && (
                    <button
                      type="button"
                      onClick={() => removeTeacherFromMix(paper.id, tid)}
                      className="text-slate-400 hover:text-rose-600 cursor-pointer"
                      title="Remove teacher"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const batches = Array.isArray(allocData?.available_batches) ? allocData.available_batches : [];
  const effectiveReadOnly = readOnly || Boolean(allocData?.read_only);

  return (
    <div className="w-full max-w-[1400px] mx-auto space-y-5 pb-12 font-sans text-slate-800">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-2xs">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-teal-700">
            PG · MBA Faculty Allocation
          </p>
          <h1 className="text-xl font-black text-slate-900">MBA Subject Teacher Allocation</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Assign MBA faculty normally, or click Mix to share a subject and choose who is Primary.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {batches.length > 0 && (
            <select
              value={selectedBatch}
              onChange={(e) => setSelectedBatch(e.target.value)}
              className="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 outline-none cursor-pointer"
            >
              {batches.map((b) => (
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
            <option value={4}>Semester 4</option>
          </select>

          {!effectiveReadOnly && (
            <button
              type="button"
              disabled={saving || loading || !allocData?.scheme_id}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold cursor-pointer disabled:opacity-50 shadow-xs"
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>
                {saving
                  ? 'Saving...'
                  : `Save Allocations (${assignedCount}/${uniqueSchemePapers.length})`}
              </span>
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div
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

      {loading ? (
        <div className="py-16 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
          <span>Loading MBA course structure &amp; faculty directory...</span>
        </div>
      ) : !allocData?.scheme_id ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center space-y-2">
          <BookOpen className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-bold text-slate-700">
            No MBA scheme saved yet for Semester {semester}{' '}
            {selectedBatch ? `(${selectedBatch})` : ''}.
          </p>
          <p className="text-xs text-slate-500">
            Configure the MBA Course Basket for this batch &amp; semester first, then return here to
            assign teachers.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Common Core Papers */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-2xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#085447]" />
                <h2 className="text-sm font-black text-slate-900">
                  {allocData.is_common_flow
                    ? `Semester ${semester} Common Papers`
                    : 'Common Core Papers'}
                </h2>
              </div>
              <span className="text-[11px] font-bold text-slate-500">
                {(allocData.common_core || []).length} papers
              </span>
            </div>

            {(allocData.common_core || []).length === 0 ? (
              <p className="text-xs text-slate-400 py-3">
                No common core papers configured in this scheme.
              </p>
            ) : (
              <div className="space-y-2.5">
                {allocData.common_core.map((p) =>
                  renderPaperRow(p, 'Core', 'bg-teal-100 text-[#085447]')
                )}
              </div>
            )}
          </div>

          {/* Per-Track Major & Minor Papers */}
          {!allocData.is_common_flow &&
            (allocData.tracks || []).map((track) => (
              <div
                key={track.id || track.code}
                className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-2xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2">
                    <Layers className="w-4 h-4 text-[#085447]" />
                    <span className="px-2 py-0.5 rounded-md bg-teal-100 text-[#085447] text-[10px] font-black">
                      {track.code}
                    </span>
                    <h2 className="text-sm font-black text-slate-900">{track.name}</h2>
                  </div>
                  <span className="text-[11px] font-semibold text-slate-500">
                    {(track.major_papers || []).length} Major · {(track.minor_papers || []).length}{' '}
                    Minor papers
                  </span>
                </div>

                <div className="space-y-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5 text-[#085447]" /> Major Papers
                  </h3>
                  {(track.major_papers || []).length === 0 ? (
                    <p className="text-xs text-slate-400 pl-1">
                      No major papers placed in this track.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {track.major_papers.map((p) =>
                        renderPaperRow(p, `${track.code} Major`, 'bg-emerald-100 text-emerald-800')
                      )}
                    </div>
                  )}
                </div>

                <div className="space-y-2 pt-1">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-indigo-600" /> Minor Pool Papers
                  </h3>
                  {(track.minor_papers || []).length === 0 ? (
                    <p className="text-xs text-slate-400 pl-1">
                      No minor papers placed in this track.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {track.minor_papers.map((p) =>
                        renderPaperRow(p, `${track.code} Minor`, 'bg-indigo-100 text-indigo-800')
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
        </div>
      )}

      {/* Cross-Department Faculty Picker Modal: Step 1 UG/PG -> Step 2 Dept -> Step 3 Faculty */}
      {crossModalSubject && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-black text-slate-900">Choose Another Department</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {crossModalSubject.code ? `${crossModalSubject.code} · ` : ''}
                  {crossModalSubject.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCrossModalSubject(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                1. Select Level (UG or PG)
              </label>
              <div className="grid grid-cols-2 gap-2">
                {['UG', 'PG'].map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => {
                      setCrossLevel(lvl);
                      setCrossDeptKey('');
                    }}
                    className={`py-2.5 rounded-xl border text-xs font-black cursor-pointer transition ${
                      crossLevel === lvl
                        ? 'bg-[#085447] text-white border-[#085447]'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {lvl} ({crossDepartmentsByLevel[lvl].length} Depts)
                  </button>
                ))}
              </div>
            </div>

            {crossLevel && (
              <div className="space-y-1.5">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                  2. Select {crossLevel} Department
                </label>
                {activeCrossDeptList.length === 0 ? (
                  <p className="text-xs text-slate-400 py-2">
                    No {crossLevel} departments with faculty available.
                  </p>
                ) : (
                  <select
                    value={crossDeptKey}
                    onChange={(e) => setCrossDeptKey(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 outline-none focus:border-[#085447]"
                  >
                    <option value="">-- Select {crossLevel} Department --</option>
                    {activeCrossDeptList.map((dept) => (
                      <option key={dept.key} value={dept.key}>
                        {dept.label} ({dept.faculty.length})
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            {activeCrossDept && (
              <div className="space-y-1.5">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                  3. Select Faculty from {activeCrossDept.label}
                </label>
                <div className="max-h-52 overflow-y-auto space-y-1.5 pr-1">
                  {activeCrossDept.faculty.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => handlePickCrossFaculty(f)}
                      className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-teal-50 hover:border-[#085447] text-left text-xs font-bold text-slate-800 cursor-pointer transition"
                    >
                      <span>{f.name || f.raw_name}</span>
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-teal-700">
                        <Plus className="w-3 h-3" /> Add
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}