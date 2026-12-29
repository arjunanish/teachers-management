import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  AlertCircle,
  BookOpen,
  Building2,
  CheckCircle2,
  Loader2,
  Plus,
  Save,
  Share2,
  Star,
  UserCheck,
  X,
} from 'lucide-react';
import mcaBasketService from '../../../../api/pg/mcaBasketService';

const GROUP_SECTIONS = [
  { key: 'CORE', title: 'Core Theory Papers' },
  { key: 'PRACTICAL', title: 'Practical & Lab Courses' },
  { key: 'ELECTIVE', title: 'Department Electives' },
  { key: 'PROJECT', title: 'Project & Seminar' },
];

/**
 * Isolated PG MCA Faculty Subject Allocation workspace:
 *   - Groups/lists configured MCA papers for selected Batch & Semester (Sem 1-4).
 *   - Default dropdown shows MCA department faculty.
 *   - "Choose Another Dept" opens UG/PG -> Department -> Faculty picker modal.
 *   - Supports "Mix" (shared teaching with multiple faculty & one designated Primary for marks entry,
 *     while all assigned active teachers can take attendance under PG MCA rules).
 */
export default function McaSubjectAllocation({
  initialBatch = '',
  initialSemester = 1,
  facultyList = [],
  crossFacultyList = [],
  readOnly = false,
}) {
  const [selectedBatch, setSelectedBatch] = useState(initialBatch || '');
  const [semester, setSemester] = useState(Math.min(4, Math.max(1, Number(initialSemester) || 1)));
  const [allocData, setAllocData] = useState(null);

  // { [subjectId]: { isMix: boolean, teacherIds: string[], primaryTeacherId: string } }
  const [assignmentsBySubject, setAssignmentsBySubject] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null);

  // Cross-department UG/PG -> Department -> Faculty picker modal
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

  const applyAllocationsPayload = useCallback(
    (data) => {
      setAllocData(data);
      const batches = Array.isArray(data?.available_batches) ? data.available_batches : [];
      if (!effectiveBatch && batches.length > 0) {
        setSelectedBatch(batches[0].name);
      }

      const nextMap = {};
      const allPapers = Array.isArray(data?.subjects) ? data.subjects : [];
      allPapers.forEach((p) => {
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
        setPickedCrossTeachers({});
        return mcaBasketService.getAllocations(params);
      })
      .then((data) => {
        if (!isMounted || !data) return;
        applyAllocationsPayload(data);
      })
      .catch((err) => {
        if (!isMounted) return;
        setNotice({
          type: 'error',
          message: err?.response?.data?.detail || err?.message || 'Unable to load MCA allocations.',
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
    if (readOnly) return;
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
    if (readOnly) return;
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
    if (readOnly || !teacherId) return;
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
    if (readOnly) return;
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
    if (readOnly) return;
    const sid = String(subjectId);
    const tid = String(teacherId);
    setAssignmentsBySubject((prev) => {
      const current = prev[sid] || { isMix: true, teacherIds: [], primaryTeacherId: '' };
      return {
        ...prev,
        [sid]: {
          ...current,
          teacherIds: current.teacherIds.includes(tid)
            ? current.teacherIds
            : [...current.teacherIds, tid],
          primaryTeacherId: tid,
        },
      };
    });
  };

  const openCrossModal = (paper) => {
    if (readOnly) return;
    setCrossModalSubject(paper);
    setCrossLevel('');
    setCrossDeptKey('');
  };

  const pickCrossTeacher = (teacher) => {
    if (!crossModalSubject || !teacher?.id) return;
    const sid = String(crossModalSubject.id);
    const tid = String(teacher.id);

    setPickedCrossTeachers((prev) => ({
      ...prev,
      [tid]: teacher,
    }));

    const current = assignmentsBySubject[sid] || {
      isMix: false,
      teacherIds: [],
      primaryTeacherId: '',
    };
    if (current.isMix) {
      addTeacherToMix(sid, tid);
    } else {
      setDirectTeacher(sid, tid);
    }
    setCrossModalSubject(null);
  };

  const handleSaveAllocations = async () => {
    if (readOnly || !allocData?.scheme_id) return;
    try {
      setSaving(true);
      setNotice(null);

      const allPapers = Array.isArray(allocData?.subjects) ? allocData.subjects : [];
      const payloadRows = allPapers.map((p) => {
        const st = assignmentsBySubject[String(p.id)] || {
          isMix: false,
          teacherIds: [],
          primaryTeacherId: '',
        };
        const cleanIds = Array.from(
          new Set((st.teacherIds || []).map((x) => Number(x)).filter((n) => n > 0))
        );
        const primaryNum = Number(st.primaryTeacherId || cleanIds[0] || 0);
        if (st.isMix) {
          return {
            subject_id: Number(p.id),
            is_shared: cleanIds.length > 1,
            teacher_ids: cleanIds,
            primary_teacher_id:
              primaryNum > 0 && cleanIds.includes(primaryNum) ? primaryNum : cleanIds[0] || null,
          };
        }
        const singleTid = primaryNum > 0 ? primaryNum : cleanIds[0] || null;
        return {
          subject_id: Number(p.id),
          is_shared: false,
          teacher_ids: singleTid ? [singleTid] : [],
          primary_teacher_id: singleTid,
        };
      });

      const res = await mcaBasketService.saveAllocations({
        scheme_id: allocData.scheme_id,
        batch: allocData.batch_name || effectiveBatch,
        semester: allocData.semester || semester,
        allocations: payloadRows,
      });

      applyAllocationsPayload(res);
      setNotice({
        type: 'success',
        message:
          res?.message ||
          `Saved PG MCA Semester ${allocData.semester || semester} faculty allocations.`,
      });
    } catch (err) {
      setNotice({
        type: 'error',
        message:
          err?.response?.data?.detail || err?.message || 'Failed to save MCA allocations.',
      });
    } finally {
      setSaving(false);
    }
  };

  const renderPaperRow = (paper) => {
    const sid = String(paper.id);
    const st = assignmentsBySubject[sid] || {
      isMix: false,
      teacherIds: [],
      primaryTeacherId: '',
    };
    const primaryFaculty =
      facultyById.get(st.primaryTeacherId) || pickedCrossTeachers[st.primaryTeacherId];
    const primaryIsCross =
      Boolean(st.primaryTeacherId) && !ownFacultyIdSet.has(st.primaryTeacherId);

    return (
      <div
        key={sid}
        className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-2.5"
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[11px] font-black text-[#085447]">
                {paper.code}
              </span>
              <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-bold text-slate-600 uppercase">
                {paper.paper_category || 'CORE'}
              </span>
              <span className="text-[10.5px] text-slate-400">
                {paper.credits || 3} Credits
              </span>
            </div>
            <h4 className="text-xs sm:text-sm font-bold text-slate-900 mt-0.5">
              {paper.name}
            </h4>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!st.isMix && (
              <select
                disabled={readOnly}
                value={st.primaryTeacherId || ''}
                onChange={(e) => setDirectTeacher(sid, e.target.value)}
                aria-label={`Assign MCA faculty for ${paper.name}`}
                className="min-w-[210px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 outline-none focus:border-[#085447] disabled:bg-slate-100"
              >
                <option value="">-- Select MCA Faculty --</option>
                {facultyList.map((f) => (
                  <option key={f.id} value={String(f.id)}>
                    {f.full_name || f.name || f.username}
                  </option>
                ))}
                {primaryIsCross && primaryFaculty && (
                  <option value={String(primaryFaculty.id)}>
                    {primaryFaculty.full_name || primaryFaculty.name} (
                    {primaryFaculty.department_code || 'Cross Dept'})
                  </option>
                )}
              </select>
            )}

            {!readOnly && (
              <>
                <button
                  type="button"
                  onClick={() => openCrossModal(paper)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 cursor-pointer"
                >
                  <Building2 className="w-3.5 h-3.5 text-[#085447]" />
                  <span>Choose Another Dept</span>
                </button>

                <button
                  type="button"
                  onClick={() => toggleMixMode(sid)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-[11px] font-bold cursor-pointer transition ${
                    st.isMix
                      ? 'bg-[#085447] text-white border-[#085447]'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>Mix</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Mix (Shared Multi-Faculty + One Designated Primary for Marks Entry) */}
        {st.isMix && (
          <div className="pt-2.5 border-t border-slate-200/80 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="font-bold text-[#085447]">
                Mix Mode: Both assigned faculty can take attendance (PG MCA); mark one ★ Primary for marks entry.
              </span>
              {!readOnly && (
                <select
                  value=""
                  onChange={(e) => {
                    if (e.target.value) addTeacherToMix(sid, e.target.value);
                  }}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-bold text-slate-700 outline-none focus:border-[#085447]"
                >
                  <option value="">+ Add MCA Faculty to Mix</option>
                  {facultyList
                    .filter((f) => !st.teacherIds.includes(String(f.id)))
                    .map((f) => (
                      <option key={f.id} value={String(f.id)}>
                        {f.full_name || f.name || f.username}
                      </option>
                    ))}
                </select>
              )}
            </div>

            {st.teacherIds.length === 0 ? (
              <p className="text-[11px] text-slate-400 italic">
                No faculty selected yet. Pick from MCA dropdown or Choose Another Dept.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {st.teacherIds.map((tid) => {
                  const fac = facultyById.get(tid) || pickedCrossTeachers[tid];
                  const isPrim = st.primaryTeacherId === tid;
                  const label = fac
                    ? `${fac.full_name || fac.name || fac.username}${
                        !ownFacultyIdSet.has(tid) && fac.department_code
                          ? ` (${fac.department_code})`
                          : ''
                      }`
                    : `Faculty #${tid}`;

                  return (
                    <div
                      key={tid}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-[11px] font-bold ${
                        isPrim
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                          : 'bg-white border-slate-200 text-slate-700'
                      }`}
                    >
                      <UserCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>{label}</span>
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => setPrimaryTeacher(sid, tid)}
                          title="Mark as Primary faculty (marks entry)"
                          className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-black cursor-pointer ${
                            isPrim
                              ? 'bg-[#085447] text-white'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          <Star className="w-2.5 h-2.5" />
                          <span>{isPrim ? 'Primary' : 'Set Primary'}</span>
                        </button>
                      )}
                      {readOnly && isPrim && (
                        <span className="px-1.5 py-0.5 rounded bg-[#085447] text-white text-[10px] font-black">
                          Primary
                        </span>
                      )}
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => removeTeacherFromMix(sid, tid)}
                          className="text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="Remove faculty"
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
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5 text-slate-800 animate-fadeIn">
      {/* Header Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-teal-50 text-[#085447] border border-teal-200 text-[10px] font-black uppercase">
                PG MCA Allocation
              </span>
              {readOnly && (
                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold">
                  View Only
                </span>
              )}
            </div>
            <h1 className="text-lg sm:text-xl font-black text-slate-900 mt-1">
              MCA Subject Teacher Allocation
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Assign MCA or cross-department faculty per subject, with optional Mix sharing and Primary marks authority.
            </p>
          </div>

          {!readOnly && (
            <button
              type="button"
              disabled={saving || loading || !allocData?.scheme_id}
              onClick={handleSaveAllocations}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold shadow-xs disabled:opacity-50 cursor-pointer self-start md:self-auto"
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>{saving ? 'Saving...' : 'Save MCA Allocations'}</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-slate-100">
          <div>
            <label className="block text-[10.5px] font-bold uppercase text-slate-500 mb-1">
              PG MCA Batch
            </label>
            <select
              value={effectiveBatch}
              onChange={(e) => setSelectedBatch(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-900 outline-none focus:border-[#085447]"
            >
              {(allocData?.available_batches || []).length === 0 ? (
                <option value="">No PG batches</option>
              ) : (
                (allocData?.available_batches || []).map((b) => (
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
                  Semester {s}
                </option>
              ))}
            </select>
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
          <span>Loading MCA subjects &amp; allocations...</span>
        </div>
      ) : !allocData?.scheme_id ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center space-y-2">
          <BookOpen className="w-7 h-7 text-slate-300 mx-auto" />
          <p className="text-sm font-bold text-slate-700">
            No saved MCA Department Basket for Semester {semester}
          </p>
          <p className="text-xs text-slate-500">
            Save the MCA Department Basket for this batch and semester first before assigning teachers.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {GROUP_SECTIONS.map((grp) => {
            const list = allocData?.grouped_subjects?.[grp.key] || [];
            if (list.length === 0) return null;
            return (
              <div
                key={grp.key}
                className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-2xs"
              >
                <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                  <h2 className="text-sm font-black text-slate-900">{grp.title}</h2>
                  <span className="text-[11px] font-bold text-slate-500">
                    {list.length} subject(s)
                  </span>
                </div>
                <div className="space-y-2.5">{list.map(renderPaperRow)}</div>
              </div>
            );
          })}
        </div>
      )}

      {/* Cross-Department UG/PG -> Department -> Faculty Picker Modal */}
      {crossModalSubject && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-3.5 bg-[#085447] text-white flex items-center justify-between">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-100">
                  Choose Another Department Faculty
                </p>
                <h3 className="text-sm font-black truncate">
                  {crossModalSubject.code} · {crossModalSubject.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCrossModalSubject(null)}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div>
                <label className="block text-[10.5px] font-bold uppercase text-slate-500 mb-1.5">
                  1. Select Level (UG / PG)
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
                      className={`py-2 rounded-xl border font-bold cursor-pointer ${
                        crossLevel === lvl
                          ? 'bg-[#085447] text-white border-[#085447]'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {lvl} Departments ({(crossDepartmentsByLevel[lvl] || []).length})
                    </button>
                  ))}
                </div>
              </div>

              {crossLevel && (
                <div>
                  <label className="block text-[10.5px] font-bold uppercase text-slate-500 mb-1.5">
                    2. Select Department
                  </label>
                  <select
                    value={crossDeptKey}
                    onChange={(e) => setCrossDeptKey(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold text-slate-800 outline-none focus:border-[#085447]"
                  >
                    <option value="">-- Choose Department --</option>
                    {activeCrossDeptList.map((d) => (
                      <option key={d.key} value={d.key}>
                        {d.label} ({d.faculty.length})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {activeCrossDept && (
                <div>
                  <label className="block text-[10.5px] font-bold uppercase text-slate-500 mb-1.5">
                    3. Select Faculty
                  </label>
                  <div className="max-h-52 overflow-y-auto space-y-1.5 pr-1">
                    {activeCrossDept.faculty.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => pickCrossTeacher(f)}
                        className="w-full p-2.5 rounded-xl border border-slate-200 hover:border-[#085447] hover:bg-teal-50/50 text-left flex items-center justify-between cursor-pointer"
                      >
                        <span className="font-bold text-slate-900">
                          {f.full_name || f.name || f.username}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#085447]">
                          <Plus className="w-3.5 h-3.5" />
                          <span>Select</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex justify-end pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setCrossModalSubject(null)}
                  className="px-4 py-1.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
