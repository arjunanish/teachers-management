import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Layers,
  Loader2,
  Search,
  Users,
  AlertCircle,
} from 'lucide-react';
import mbaBasketService from '../../../../api/pg/mbaBasketService';

/**
 * PG MBA Track & Cross-Track Minor Roster for HOD, Class Teacher, and read-only Principal.
 * Displays Major Track enrollments and who took Minor papers from each track
 * without showing UG External Department sections.
 */
export default function MbaTrackMinorRoster({
  batch = '',
  semester = '',
  isClassTeacher = false,
  onBack = null,
}) {
  const [selectedBatch, setSelectedBatch] = useState(batch || '');
  const [selectedSemester, setSelectedSemester] = useState(
    semester ? Number(semester) : 3
  );
  const [viewTab, setViewTab] = useState('MAJOR'); // 'MAJOR' | 'MINOR'
  const [activeTrackCode, setActiveTrackCode] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const effectiveBatch = selectedBatch || batch || '';

  useEffect(() => {
    let isMounted = true;
    const params = {
      ...(effectiveBatch ? { batch: effectiveBatch } : {}),
      ...(selectedSemester ? { semester: selectedSemester } : {}),
    };
    Promise.resolve()
      .then(() => {
        if (!isMounted) return null;
        setLoading(true);
        setError('');
        return mbaBasketService.getTrackRoster(params);
      })
      .then((res) => {
        if (!isMounted || !res) return;
        setData(res);
        if (!selectedBatch && res?.batch_name) {
          setSelectedBatch(res.batch_name);
        }
        if (!selectedSemester && res?.semester) {
          setSelectedSemester(Number(res.semester));
        }
      })
      .catch((err) => {
        if (!isMounted) return;
        setData(null);
        setError(
          err?.response?.data?.detail ||
            err?.message ||
            'Unable to load MBA track & minor roster.'
        );
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });
    return () => {
      isMounted = false;
    };
  }, [effectiveBatch, selectedSemester, selectedBatch]);

  const tracks = useMemo(
    () => (Array.isArray(data?.tracks) ? data.tracks : []),
    [data]
  );

  const visibleTracks = useMemo(() => {
    if (activeTrackCode === 'ALL') return tracks;
    return tracks.filter((t) => String(t.code) === String(activeTrackCode));
  }, [tracks, activeTrackCode]);

  const q = searchQuery.trim().toLowerCase();
  const matchesQuery = useCallback(
    (stu) => {
      if (!q) return true;
      return (
        String(stu?.full_name || '').toLowerCase().includes(q) ||
        String(stu?.roll_number || '').toLowerCase().includes(q) ||
        String(stu?.admission_number || '').toLowerCase().includes(q) ||
        String(stu?.major_track_name || stu?.home_major_track_name || '')
          .toLowerCase()
          .includes(q)
      );
    },
    [q]
  );

  const batches = Array.isArray(data?.available_batches) ? data.available_batches : [];
  const summary = data?.summary || {
    total_students: 0,
    registered_count: 0,
    pending_count: 0,
    track_count: 0,
  };
  const unregistered = useMemo(
    () =>
      (Array.isArray(data?.unregistered_students) ? data.unregistered_students : []).filter(
        matchesQuery
      ),
    [data, matchesQuery]
  );

  return (
    <div className="w-full max-w-[1500px] mx-auto space-y-4 pb-12 font-sans text-slate-800">
      {onBack && (
        <div>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#085447] hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Students
          </button>
        </div>
      )}

      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-2xs">
        <div className="min-w-0">
          <p className="text-[10.5px] font-bold uppercase tracking-wider text-teal-700">
            PG MBA · {isClassTeacher ? 'Class Track & Minor Audit' : 'Inter-Dept Track & Minor Roster'}
          </p>
          <h1 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight mt-0.5">
            Specialization Tracks &amp; Cross-Track Minors
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            View students enrolled under each Major track and who opted for Minor papers from each specialization.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
          {batches.length > 0 && (
            <select
              value={effectiveBatch}
              onChange={(e) => setSelectedBatch(e.target.value)}
              className="w-full sm:w-auto px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 outline-none cursor-pointer"
            >
              {batches.map((b) => (
                <option key={b.id || b.name} value={b.name}>
                  Batch {b.name}
                </option>
              ))}
            </select>
          )}

          <select
            value={selectedSemester}
            onChange={(e) => {
              setSelectedSemester(Number(e.target.value));
              setActiveTrackCode('ALL');
            }}
            className="w-full sm:w-auto px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 outline-none cursor-pointer"
          >
            <option value={1}>Semester 1 (Common)</option>
            <option value={2}>Semester 2 (Common)</option>
            <option value={3}>Semester 3 (Specializations)</option>
            <option value={4}>Semester 4 (Specializations)</option>
          </select>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 sm:p-4">
          <p className="text-[11px] font-semibold text-slate-500">Cohort Students</p>
          <p className="text-2xl font-black text-slate-900 mt-1">{summary.total_students}</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 sm:p-4">
          <p className="text-[11px] font-semibold text-emerald-700">Track Registered</p>
          <p className="text-2xl font-black text-emerald-700 mt-1">{summary.registered_count}</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 sm:p-4">
          <p className="text-[11px] font-semibold text-amber-700">Pending Selection</p>
          <p className="text-2xl font-black text-amber-700 mt-1">{summary.pending_count}</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 sm:p-4">
          <p className="text-[11px] font-semibold text-[#085447]">Specialization Tracks</p>
          <p className="text-2xl font-black text-[#085447] mt-1">{summary.track_count}</p>
        </div>
      </div>

      {/* Controls: View Mode Toggle + Track Pills + Search */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="inline-flex rounded-xl bg-slate-100 p-1 self-start w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setViewTab('MAJOR')}
              className={`flex-1 sm:flex-none px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition inline-flex items-center justify-center gap-1.5 ${
                viewTab === 'MAJOR'
                  ? 'bg-[#085447] text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>By Major Track</span>
            </button>
            <button
              type="button"
              onClick={() => setViewTab('MINOR')}
              className={`flex-1 sm:flex-none px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition inline-flex items-center justify-center gap-1.5 ${
                viewTab === 'MINOR'
                  ? 'bg-[#085447] text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>By Minor Track</span>
            </button>
          </div>

          <div className="relative w-full md:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search student name, roll, adm no..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs outline-none focus:border-[#085447]"
            />
          </div>
        </div>

        {tracks.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTrackCode('ALL')}
              className={`px-3 py-1 rounded-full text-[11px] font-bold border cursor-pointer ${
                activeTrackCode === 'ALL'
                  ? 'bg-[#085447] text-white border-[#085447]'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              All Tracks ({tracks.length})
            </button>
            {tracks.map((tr) => {
              const count =
                viewTab === 'MAJOR'
                  ? (tr.major_students || []).length
                  : (tr.minor_takers || []).length;
              return (
                <button
                  key={tr.id || tr.code}
                  type="button"
                  onClick={() => setActiveTrackCode(tr.code)}
                  className={`px-3 py-1 rounded-full text-[11px] font-bold border cursor-pointer ${
                    activeTrackCode === tr.code
                      ? 'bg-[#085447] text-white border-[#085447]'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {tr.name} ({count})
                </button>
              );
            })}
          </div>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="py-14 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
          <span>Loading MBA track &amp; minor roster...</span>
        </div>
      ) : data?.is_common_flow ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
          <BookOpen className="w-7 h-7 text-[#085447] mx-auto" />
          <p className="text-sm font-bold text-slate-800">
            Semester {data.semester} follows the MBA Common Subjects Flow
          </p>
          <p className="text-xs text-slate-500">
            Specialization Major/Minor track rosters apply from Semester 3 onwards.
          </p>
        </div>
      ) : tracks.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center space-y-2">
          <Users className="w-7 h-7 text-slate-300 mx-auto" />
          <p className="text-sm font-bold text-slate-700">
            No MBA specialization tracks configured for Semester {selectedSemester}.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {visibleTracks.map((tr) => {
            const list =
              viewTab === 'MAJOR'
                ? (tr.major_students || []).filter(matchesQuery)
                : (tr.minor_takers || []).filter(matchesQuery);

            return (
              <div
                key={tr.id || tr.code}
                className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs"
              >
                <div className="px-4 py-3.5 bg-slate-50/80 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="px-2 py-0.5 rounded-md bg-teal-100 text-[#085447] text-[10px] font-black uppercase">
                      {tr.code}
                    </span>
                    <h2 className="text-sm font-black text-slate-900 truncate">
                      {viewTab === 'MAJOR'
                        ? `${tr.name} Major Students`
                        : `Students Taking ${tr.name} Minor`}
                    </h2>
                  </div>
                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-white border border-slate-200 text-slate-700">
                    {list.length} {list.length === 1 ? 'Student' : 'Students'}
                  </span>
                </div>

                {list.length === 0 ? (
                  <p className="p-5 text-xs text-slate-400">
                    {viewTab === 'MAJOR'
                      ? `No students currently registered under ${tr.name} Major.`
                      : `No students from other tracks have selected ${tr.name} Minor papers yet.`}
                  </p>
                ) : (
                  <>
                    {/* Mobile Cards */}
                    <div className="md:hidden divide-y divide-slate-100">
                      {list.map((stu) => (
                        <div key={stu.student_id} className="p-4 space-y-2 text-xs">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-bold text-slate-900 truncate">{stu.full_name}</p>
                              <p className="text-[11px] text-slate-500">
                                {stu.roll_number ? `Roll #${stu.roll_number} · ` : ''}
                                {stu.admission_number}
                              </p>
                            </div>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 text-[10px] font-bold shrink-0">
                              <CheckCircle2 className="w-3 h-3" />
                              {viewTab === 'MAJOR' ? tr.code : `${stu.home_major_track_code} Major`}
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {(viewTab === 'MAJOR' ? stu.minor_choices : stu.taken_minor_subjects || []).map(
                              (m) => (
                                <span
                                  key={m.subject_id}
                                  className="px-2 py-0.5 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-900 text-[11px] font-semibold"
                                >
                                  {m.code ? `${m.code} · ` : ''}
                                  {m.name}
                                  {viewTab === 'MAJOR' && m.source_track_code
                                    ? ` (${m.source_track_code} Minor)`
                                    : ''}
                                </span>
                              )
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Desktop Table */}
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="text-[10.5px] font-bold uppercase text-slate-400 border-b border-slate-100">
                            <th className="py-2.5 px-4">Roll / Adm No</th>
                            <th className="py-2.5 px-4">Student Name</th>
                            <th className="py-2.5 px-4">
                              {viewTab === 'MAJOR' ? 'Major Track' : 'Home Major Track'}
                            </th>
                            <th className="py-2.5 px-4">
                              {viewTab === 'MAJOR'
                                ? 'Selected Cross-Track Minor(s)'
                                : `${tr.name} Minor Paper(s) Taken`}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {list.map((stu) => (
                            <tr key={stu.student_id} className="hover:bg-slate-50/70">
                              <td className="py-3 px-4 font-semibold text-slate-600 whitespace-nowrap">
                                {stu.roll_number ? `#${stu.roll_number} · ` : ''}
                                {stu.admission_number}
                              </td>
                              <td className="py-3 px-4 font-bold text-slate-900">{stu.full_name}</td>
                              <td className="py-3 px-4">
                                <span className="px-2 py-0.5 rounded-md bg-teal-50 text-[#085447] border border-teal-200 font-bold text-[11px]">
                                  {viewTab === 'MAJOR' ? tr.name : stu.home_major_track_name}
                                </span>
                              </td>
                              <td className="py-3 px-4">
                                <div className="flex flex-wrap gap-1.5">
                                  {(viewTab === 'MAJOR'
                                    ? stu.minor_choices
                                    : stu.taken_minor_subjects || []
                                  ).map((m) => (
                                    <span
                                      key={m.subject_id}
                                      className="px-2 py-0.5 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-900 text-[11px] font-semibold"
                                    >
                                      {m.code ? `${m.code} · ` : ''}
                                      {m.name}
                                      {viewTab === 'MAJOR' && m.source_track_name
                                        ? ` (${m.source_track_name} Minor)`
                                        : ''}
                                    </span>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            );
          })}

          {unregistered.length > 0 && (
            <div className="bg-amber-50/50 rounded-2xl border border-amber-200/80 p-4 space-y-2.5">
              <h3 className="text-xs font-black text-amber-900 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                Pending Specialization Selection ({unregistered.length})
              </h3>
              <div className="flex flex-wrap gap-2">
                {unregistered.map((u) => (
                  <span
                    key={u.student_id}
                    className="px-2.5 py-1 rounded-xl bg-white border border-amber-200 text-xs font-semibold text-amber-950"
                  >
                    {u.roll_number ? `#${u.roll_number} · ` : ''}
                    {u.full_name}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
