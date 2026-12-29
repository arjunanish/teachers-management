import { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Eye,
  GraduationCap,
  Layers,
  Loader2,
  Search,
  AlertCircle,
} from 'lucide-react';
import mcaBasketService from '../../../../api/pg/mcaBasketService';
import McaProgressReport from '../student/McaProgressReport';

const PAGE_SIZE = 10;

/**
 * Isolated PG MCA Result Sheet / Progress Report Explorer for Principal, HOD, Class Teacher, and Subject Teacher.
 * Strictly consumes /api/pg/mca/progress-students/ and /api/pg/mca/results/<student_id>/<semester>/.
 */
export default function McaProgressReportExplorer({
  role = 'HOD',
  initialBatch = '',
  onBack = null,
  backLabel = 'Back',
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState(null);

  const [selectedBatch, setSelectedBatch] = useState(initialBatch || 'ALL');
  const [selectedYear, setSelectedYear] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedStudent, setSelectedStudent] = useState(null);

  const isSubjectTeacher = String(role || '').toUpperCase() === 'SUBJECT_TEACHER';

  useEffect(() => {
    let active = true;
    const params = {};
    if (isSubjectTeacher) params.scope = 'subject_teacher';

    Promise.resolve()
      .then(() => {
        if (!active) return null;
        setLoading(true);
        setError('');
        return mcaBasketService.getProgressStudents(params);
      })
      .then((res) => {
        if (!active || !res) return;
        setData(res);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err?.response?.data?.detail ||
            err?.message ||
            'Unable to load PG MCA student list.'
        );
        setData(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isSubjectTeacher]);

  const batches = useMemo(() => (Array.isArray(data?.batches) ? data.batches : []), [data]);
  const students = useMemo(() => (Array.isArray(data?.students) ? data.students : []), [data]);

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return students.filter((st) => {
      if (selectedBatch !== 'ALL' && st.batch_name !== selectedBatch) return false;
      if (selectedYear !== 'ALL' && String(st.year_number) !== String(selectedYear)) return false;
      if (!q) return true;
      return (
        (st.full_name || '').toLowerCase().includes(q) ||
        (st.roll_number || '').toLowerCase().includes(q) ||
        (st.admission_number || '').toLowerCase().includes(q) ||
        (st.register_number || '').toLowerCase().includes(q)
      );
    });
  }, [students, selectedBatch, selectedYear, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredStudents.length / PAGE_SIZE));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const paginatedStudents = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredStudents.slice(start, start + PAGE_SIZE);
  }, [filteredStudents, safePage]);

  if (selectedStudent) {
    return (
      <McaProgressReport
        studentId={selectedStudent.student_id}
        initialSemester="ALL"
        scope={isSubjectTeacher ? 'subject_teacher' : ''}
        onBack={() => setSelectedStudent(null)}
        backLabel="Back to MCA Students List"
      />
    );
  }

  return (
    <div className="space-y-4 text-slate-800 animate-fadeIn">
      <div className="bg-white rounded-2xl border border-slate-200/85 p-4 sm:p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {backLabel}
            </button>
          )}
          <div>
            <div className="flex items-center gap-2">
              <GraduationCap className="w-4 h-4 text-[#085447]" />
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
                PG MCA Semester Grade Memoranda
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Select a student to inspect semester SGPA, Dissertation, Viva, and MCA-SE pass status.
            </p>
          </div>
        </div>

        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-[#085447] self-start sm:self-auto">
          <Layers className="w-3.5 h-3.5" />
          {data?.department?.name || 'PG MCA'}
        </span>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/85 p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setCurrentPage(1);
            }}
            placeholder="Search student, roll no, reg no..."
            className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium focus:outline-none focus:border-[#085447]"
          />
        </div>

        <select
          value={selectedBatch}
          onChange={(e) => {
            setSelectedBatch(e.target.value);
            setCurrentPage(1);
          }}
          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800"
        >
          <option value="ALL">All PG MCA Batches</option>
          {batches.map((b) => (
            <option key={b.id} value={b.name}>
              {b.name}
            </option>
          ))}
        </select>

        <select
          value={selectedYear}
          onChange={(e) => {
            setSelectedYear(e.target.value);
            setCurrentPage(1);
          }}
          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800"
        >
          <option value="ALL">All Years (Year 1 &amp; Year 2)</option>
          <option value="1">1st Year (Sem 1–2)</option>
          <option value="2">2nd Year (Sem 3–4)</option>
        </select>
      </div>

      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
          <span>Loading PG MCA students...</span>
        </div>
      ) : error ? (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3 text-xs font-semibold text-rose-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : paginatedStudents.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-xs text-slate-500">
          No active PG MCA students match the selected filter.
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 text-[10.5px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                  <th className="py-2.5 px-4 font-bold">Student</th>
                  <th className="py-2.5 px-4 font-bold">Roll / Adm No</th>
                  <th className="py-2.5 px-4 font-bold">Class / Batch</th>
                  <th className="py-2.5 px-4 font-bold text-center">Current Sem</th>
                  <th className="py-2.5 px-4 font-bold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginatedStudents.map((st) => (
                  <tr key={st.student_id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-bold text-slate-900">{st.full_name}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-600">
                      {st.roll_number || st.register_number || st.admission_number || '—'}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700">{st.class_name || st.batch_name || 'MCA'}</td>
                    <td className="py-2.5 px-4 text-center font-bold text-[#085447]">
                      Sem {st.current_semester || 1}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedStudent(st)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#085447] text-white text-[11px] font-bold hover:bg-[#064238] cursor-pointer transition"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Open Memorandum
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="px-4 py-2.5 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <span>
                Page {safePage} of {totalPages} · {filteredStudents.length} student(s)
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40 hover:bg-slate-50"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40 hover:bg-slate-50"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
