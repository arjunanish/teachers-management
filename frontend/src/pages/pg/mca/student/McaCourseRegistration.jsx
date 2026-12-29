import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  Edit2,
  Layers,
  Loader2,
  Printer,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import mcaBasketService from '../../../../api/pg/mcaBasketService';

/**
 * Direct S1-S4 PG MCA Course Registration Modal.
 * Zero Major/Minor pickers: directly binds to subjects configured by MCA HOD in Department Basket.
 */
export function McaCourseRegistrationModal({
  studentId = null,
  studentName = '',
  batch = '',
  semester = 1,
  onClose,
  onSaved,
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState(null);
  const [selectedIds, setSelectedIds] = useState(new Set());

  useEffect(() => {
    let active = true;
    const params = { semester };
    if (batch) params.batch = batch;
    if (studentId) params.student_id = studentId;

    Promise.resolve()
      .then(() => {
        if (!active) return null;
        setLoading(true);
        setError('');
        return mcaBasketService.getRegistrationOptions(params);
      })
      .then((res) => {
        if (!active || !res) return;
        setData(res);
        const courses = res?.scheme?.courses || [];
        const savedIds = res?.enrollment?.selected_subject_ids;
        if (Array.isArray(savedIds) && savedIds.length > 0) {
          setSelectedIds(new Set(savedIds.map(Number)));
        } else {
          setSelectedIds(new Set(courses.map((c) => Number(c.subject_id))));
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err?.response?.data?.detail ||
            err?.message ||
            'Unable to load PG MCA semester basket courses.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [studentId, batch, semester]);

  const courses = useMemo(() => data?.scheme?.courses || [], [data]);

  const toggleCourse = (subjectId) => {
    const idNum = Number(subjectId);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(idNum)) next.delete(idNum);
      else next.add(idNum);
      return next;
    });
  };

  const handleSave = async () => {
    if (selectedIds.size === 0) {
      setError('Please keep at least one course selected from the PG MCA semester basket.');
      return;
    }
    try {
      setSaving(true);
      setError('');
      await mcaBasketService.registerCourses({
        ...(studentId ? { student_id: studentId } : {}),
        semester: Number(data?.semester || semester),
        batch: data?.batch_name || batch || undefined,
        selected_subject_ids: Array.from(selectedIds),
      });
      if (onSaved) await onSaved();
      if (onClose) onClose();
    } catch (err) {
      setError(
        err?.response?.data?.detail ||
          err?.response?.data?.selected_subject_ids ||
          err?.message ||
          'Failed to register PG MCA courses.'
      );
    } finally {
      setSaving(false);
    }
  };

  const displayName =
    data?.student?.full_name || studentName || 'PG MCA Student';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[#085447] text-white px-5 py-4 flex items-start justify-between gap-3 shrink-0">
          <div>
            <p className="text-[10.5px] font-bold uppercase tracking-wider text-emerald-200">
              PG MCA · Direct Course Registration
            </p>
            <h2 className="text-base font-extrabold mt-0.5">{displayName}</h2>
            <p className="text-xs text-emerald-100 mt-0.5">
              {data?.class_name || data?.student?.class_name || 'MCA PG'} · Semester{' '}
              {data?.semester || semester}
              {data?.batch_name ? ` · Batch ${data.batch_name}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/15 text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500 font-semibold">
              <Loader2 className="w-4 h-4 animate-spin text-[#085447]" />
              <span>Loading HOD Department Basket courses...</span>
            </div>
          ) : courses.length === 0 ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-5 text-center space-y-1">
              <p className="text-xs font-bold text-amber-900">
                No courses configured in MCA Department Basket for Semester {semester}.
              </p>
              <p className="text-[11px] text-amber-700">
                Ask the MCA HOD to save active subjects in Department Basket for this batch &amp; semester first.
              </p>
            </div>
          ) : (
            <>
              <div className="rounded-xl bg-emerald-50/60 border border-emerald-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#085447]">
                  Courses selected directly from MCA Department Basket (No Major/Minor splits).
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds(new Set(courses.map((c) => Number(c.subject_id))))
                  }
                  className="text-[11px] font-bold underline text-[#085447] cursor-pointer"
                >
                  Select All ({courses.length})
                </button>
              </div>

              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden">
                {courses.map((c) => {
                  const sid = Number(c.subject_id);
                  const checked = selectedIds.has(sid);
                  return (
                    <label
                      key={sid}
                      className={`flex items-center justify-between gap-3 px-4 py-3 text-xs cursor-pointer transition ${
                        checked ? 'bg-emerald-50/35' : 'bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCourse(sid)}
                          className="w-4 h-4 rounded accent-[#085447] shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-bold text-slate-700">{c.code}</span>
                            <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold uppercase">
                              {c.category}
                            </span>
                          </div>
                          <p className="font-bold text-slate-900 mt-0.5 truncate">{c.name}</p>
                          <p className="text-[11px] text-slate-500">Faculty: {c.faculty_name}</p>
                        </div>
                      </div>
                      <span className="font-bold text-slate-700 whitespace-nowrap">
                        {c.credits} Cr
                      </span>
                    </label>
                  );
                })}
              </div>
            </>
          )}
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <span className="text-xs font-semibold text-slate-600">
            Selected: <strong className="text-slate-900">{selectedIds.size}</strong> / {courses.length} courses
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving || loading || courses.length === 0 || selectedIds.size === 0}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              <span>{data?.enrollment ? 'Update Registration' : 'Confirm Registration'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Direct PG MCA S1-S4 Course Registration Page.
 * Supports modes: 'STUDENT', 'CLASS_TEACHER', and read-only 'HOD' / 'PRINCIPAL'.
 */
export default function McaCourseRegistration({
  mode = 'STUDENT',
  batch = '',
  initialSemester = null,
  departmentId = '',
  readOnly = false,
  onBack = null,
}) {
  const normMode = String(mode || 'STUDENT').toUpperCase();
  const isStudentMode = normMode === 'STUDENT';
  const isReadOnly = Boolean(readOnly || normMode === 'HOD' || normMode === 'PRINCIPAL');

  const [semester, setSemester] = useState(
    initialSemester ? Number(initialSemester) : null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [data, setData] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [modalTargetStudent, setModalTargetStudent] = useState(null);
  const [studentModalOpen, setStudentModalOpen] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const reload = useCallback(() => setReloadTick((n) => n + 1), []);

  useEffect(() => {
    if (initialSemester) {
      Promise.resolve().then(() => setSemester(Number(initialSemester)));
    }
  }, [initialSemester]);

  useEffect(() => {
    let active = true;
    const params = {};
    if (semester) params.semester = semester;
    if (batch) params.batch = batch;
    if (departmentId) params.department_id = departmentId;

    Promise.resolve()
      .then(() => {
        if (!active) return null;
        setLoading(true);
        setError('');
        return mcaBasketService.getRegistrationOptions(params);
      })
      .then((res) => {
        if (!active || !res) return;
        setData(res);
        if (!semester && res?.semester) {
          setSemester(Number(res.semester));
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err?.response?.data?.detail ||
            err?.message ||
            'Unable to load PG MCA course registration.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [semester, batch, departmentId, reloadTick]);

  const activeSem = Number(semester || data?.semester || 1);
  const availableSemesters = useMemo(
    () => (Array.isArray(data?.available_semesters) && data.available_semesters.length ? data.available_semesters : [1, 2, 3, 4]),
    [data]
  );
  const roster = useMemo(() => (Array.isArray(data?.roster) ? data.roster : []), [data]);
  const schemeCourses = useMemo(() => data?.scheme?.courses || [], [data]);

  const filteredRoster = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return roster.filter((r) => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (r.full_name || '').toLowerCase().includes(q) ||
        (r.roll_number || '').toLowerCase().includes(q) ||
        (r.admission_number || '').toLowerCase().includes(q)
      );
    });
  }, [roster, searchQuery, statusFilter]);

  // Student mode helpers
  const stuSemMap = data?.semester_registrations || {};
  const stuSemData = stuSemMap[String(activeSem)] || {
    semester: activeSem,
    is_registered: false,
    courses: [],
    credits: 0,
  };
  const registeredStuCourses = stuSemData.courses || [];

  return (
    <div className="space-y-4 text-slate-800 max-w-[1550px] mx-auto pb-12">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:hidden">
        <div>
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="text-xs font-bold text-[#085447] hover:underline mb-1.5 cursor-pointer"
            >
              &larr; Back
            </button>
          )}
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[#085447] text-[10.5px] font-extrabold uppercase">
              PG MCA · Direct S1–S4
            </span>
            {data?.batch_name && (
              <span className="text-xs font-semibold text-slate-500">
                Batch {data.batch_name}
              </span>
            )}
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-1">
            {isStudentMode ? 'Course Registration' : 'MCA Course Registration'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Synced directly with MCA HOD Department Basket (No Major/Minor splits)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
            {availableSemesters.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSemester(Number(s))}
                className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition ${
                  activeSem === Number(s)
                    ? 'bg-[#085447] text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Sem {s}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={reload}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>

          {isStudentMode && (
            <>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-[#085447] hover:bg-emerald-50 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Download Slip
              </button>
              <button
                type="button"
                onClick={() => setStudentModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                {stuSemData.is_registered ? 'Modify Registration' : `Register Sem ${activeSem}`}
              </button>
            </>
          )}
        </div>
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-800 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" />
            {notice}
          </span>
          <button type="button" onClick={() => setNotice('')}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-12 flex items-center justify-center gap-2 text-xs font-semibold text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
          <span>Loading PG MCA courses...</span>
        </div>
      ) : isStudentMode ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="text-[10.5px] font-bold uppercase text-slate-400">Semester Status</p>
              <p className="text-base font-extrabold text-slate-900 mt-1">
                {stuSemData.is_registered ? 'Registered' : 'Pending'}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {data?.student?.class_name || 'MCA PG'} · Semester {activeSem}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="text-[10.5px] font-bold uppercase text-slate-400">Opted Courses</p>
              <p className="text-base font-extrabold text-[#085447] mt-1">
                {registeredStuCourses.length} / {schemeCourses.length}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                From MCA HOD Department Basket
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="text-[10.5px] font-bold uppercase text-slate-400">Registered Credits</p>
              <p className="text-base font-extrabold text-slate-900 mt-1">
                {stuSemData.credits || 0} Cr
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">Direct curriculum registration</p>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#085447]" />
                <h2 className="text-sm font-extrabold text-slate-900">
                  Semester {activeSem} Registered Courses
                </h2>
              </div>
              <span className="text-xs font-semibold text-slate-500">
                {stuSemData.is_registered ? 'Synced with Class Teacher' : 'Not yet registered'}
              </span>
            </div>

            {registeredStuCourses.length === 0 ? (
              <div className="p-10 text-center space-y-2.5">
                <Layers className="w-7 h-7 text-slate-300 mx-auto" />
                <p className="text-sm font-bold text-slate-700">
                  No courses registered yet for Semester {activeSem}
                </p>
                <p className="text-xs text-slate-500">
                  {schemeCourses.length > 0
                    ? `${schemeCourses.length} Department Basket course(s) are ready to register.`
                    : 'Awaiting MCA HOD Department Basket setup for this semester.'}
                </p>
                {schemeCourses.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setStudentModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#085447] text-white text-xs font-bold hover:bg-[#064237] cursor-pointer"
                  >
                    Register Semester {activeSem} Courses
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-[10.5px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                      <th className="py-2.5 px-4 font-bold">Code</th>
                      <th className="py-2.5 px-4 font-bold">Course Title</th>
                      <th className="py-2.5 px-3 font-bold">Category</th>
                      <th className="py-2.5 px-3 font-bold text-center">Credits</th>
                      <th className="py-2.5 px-4 font-bold">Faculty</th>
                      <th className="py-2.5 px-4 font-bold text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {registeredStuCourses.map((c) => (
                      <tr key={c.subject_id}>
                        <td className="py-2.5 px-4 font-mono font-bold text-slate-700">{c.code}</td>
                        <td className="py-2.5 px-4 font-bold text-slate-900">{c.name}</td>
                        <td className="py-2.5 px-3">
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold uppercase">
                            {c.category}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-center font-bold text-slate-700">{c.credits}</td>
                        <td className="py-2.5 px-4 text-slate-600">{c.faculty_name}</td>
                        <td className="py-2.5 px-4 text-center">
                          <span className="inline-flex px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10.5px] font-bold">
                            Registered
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Class Teacher / HOD / Principal Roster View */
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="px-3 py-1.5 rounded-xl bg-slate-100 font-bold text-slate-800">
                Total Students: {roster.length}
              </span>
              <span className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 font-bold text-emerald-800">
                Registered: {roster.filter((r) => r.status === 'Registered').length}
              </span>
              <span className="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 font-bold text-amber-800">
                Pending: {roster.filter((r) => r.status === 'Pending').length}
              </span>
              <span className="px-3 py-1.5 rounded-xl bg-teal-50 border border-teal-200 font-bold text-[#085447]">
                Department Basket Courses: {schemeCourses.length}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search student or roll no..."
                  className="pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700"
              >
                <option value="ALL">All Statuses</option>
                <option value="Registered">Registered</option>
                <option value="Pending">Pending</option>
              </select>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 text-[10.5px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                    <th className="py-2.5 px-4 font-bold">Student</th>
                    <th className="py-2.5 px-4 font-bold">Roll / Adm No</th>
                    <th className="py-2.5 px-4 font-bold">Registered Courses (Sem {activeSem})</th>
                    <th className="py-2.5 px-3 font-bold text-center">Status</th>
                    {!isReadOnly && <th className="py-2.5 px-4 font-bold text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRoster.length === 0 ? (
                    <tr>
                      <td colSpan={isReadOnly ? 4 : 5} className="py-8 text-center text-xs text-slate-500">
                        No MCA students found for Semester {activeSem}.
                      </td>
                    </tr>
                  ) : (
                    filteredRoster.map((r) => (
                      <tr key={r.student_id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-bold text-slate-900">{r.full_name}</td>
                        <td className="py-2.5 px-4 font-mono text-slate-600">
                          {r.roll_number || r.admission_number || '—'}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">
                          {r.registered_package?.length
                            ? `${r.registered_package.length} course(s): ${r.registered_package.slice(0, 3).join(', ')}${
                                r.registered_package.length > 3 ? '…' : ''
                              }`
                            : 'Not registered yet'}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <span
                            className={`inline-flex px-2.5 py-0.5 rounded-full border text-[10.5px] font-bold ${
                              r.status === 'Registered'
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                : 'bg-amber-50 border-amber-200 text-amber-800'
                            }`}
                          >
                            {r.status}
                          </span>
                        </td>
                        {!isReadOnly && (
                          <td className="py-2.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => setModalTargetStudent(r)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-[11px] font-bold cursor-pointer"
                            >
                              <Edit2 className="w-3 h-3" />
                              <span>{r.status === 'Registered' ? 'Edit Courses' : 'Register'}</span>
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {studentModalOpen && (
        <McaCourseRegistrationModal
          batch={data?.batch_name || batch}
          semester={activeSem}
          onClose={() => setStudentModalOpen(false)}
          onSaved={() => {
            setNotice(`Semester ${activeSem} MCA courses registered successfully.`);
            reload();
          }}
        />
      )}

      {modalTargetStudent && (
        <McaCourseRegistrationModal
          studentId={modalTargetStudent.student_id}
          studentName={modalTargetStudent.full_name}
          batch={data?.batch_name || batch}
          semester={activeSem}
          onClose={() => setModalTargetStudent(null)}
          onSaved={() => {
            setNotice(
              `Saved Semester ${activeSem} MCA courses for ${modalTargetStudent.full_name}.`
            );
            reload();
          }}
        />
      )}
    </div>
  );
}
