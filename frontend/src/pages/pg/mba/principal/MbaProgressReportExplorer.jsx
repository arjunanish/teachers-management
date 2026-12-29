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
import mbaBasketService from '../../../../api/pg/mbaBasketService';
import MbaProgressReport from '../student/MbaProgressReport';

const PAGE_SIZE = 10;

/**
 * Isolated PG MBA Progress Report Explorer for Principal, HOD, Class Teacher, and Subject Teacher.
 * Uses only /api/pg/mba/progress-students/ and /api/pg/mba/marks-sheet/ (strictly separate from UG/MCA/MSW/MCom).
 */
export default function MbaProgressReportExplorer({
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
        return mbaBasketService.getProgressStudents(params);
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
            'Unable to load PG MBA student list.'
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
      <MbaProgressReport
        studentId={selectedStudent.student_id}
        scope={isSubjectTeacher ? 'subject_teacher' : ''}
        onBack={() => setSelectedStudent(null)}
        backLabel="Back to MBA Students List"
      />
    );
  }

  return (
    <div className="space-y-4 text-slate-800 animate-fadeIn">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200/85 p-4 sm:p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{backLabel}</span>
            </button>
          )}
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-md bg-teal-50 text-[#085447] border border-teal-200 text-[10px] font-black uppercase">
                PG MBA Scheme
              </span>
              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-bold uppercase">
                View Only
              </span>
            </div>
            <h2 className="text-base sm:text-lg font-black text-slate-900 mt-1">
              MBA Student Progress Report
            </h2>
            <p className="text-xs text-slate-500">
              Select a PG MBA student to inspect S1–S4 CA/ESE marks, MOOC prerequisite gate, and consolidated totals.
            </p>
          </div>
        </div>

        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-50 border border-teal-200 text-xs font-bold text-[#085447] self-start sm:self-auto">
          <GraduationCap className="w-4 h-4" />
          <span>{filteredStudents.length} MBA Students</span>
        </span>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Filters */}
      <div className="bg-white rounded-2xl border border-slate-200/85 p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-2.5 shadow-2xs">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setCurrentPage(1);
            }}
            placeholder="Search name, roll no, or admission no..."
            className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs outline-none focus:border-[#085447]"
          />
        </div>

        <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs">
          <Layers className="w-3.5 h-3.5 text-[#085447] shrink-0" />
          <select
            value={selectedBatch}
            onChange={(e) => {
              setSelectedBatch(e.target.value);
              setCurrentPage(1);
            }}
            className="bg-transparent w-full font-bold text-slate-800 outline-none cursor-pointer"
          >
            <option value="ALL">All PG MBA Batches</option>
            {batches.map((b) => (
              <option key={b.id} value={b.name}>
                Batch {b.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs">
          <GraduationCap className="w-3.5 h-3.5 text-[#085447] shrink-0" />
          <select
            value={selectedYear}
            onChange={(e) => {
              setSelectedYear(e.target.value);
              setCurrentPage(1);
            }}
            className="bg-transparent w-full font-bold text-slate-800 outline-none cursor-pointer"
          >
            <option value="ALL">All MBA Years</option>
            <option value="1">1st Year (Sem 1–2)</option>
            <option value="2">2nd Year (Sem 3–4)</option>
          </select>
        </div>
      </div>

      {/* Students Table */}
      <div className="bg-white rounded-2xl border border-slate-200/85 overflow-hidden shadow-2xs">
        {loading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500 font-semibold">
            <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
            <span>Loading PG MBA students...</span>
          </div>
        ) : paginatedStudents.length === 0 ? (
          <p className="py-10 text-center text-xs text-slate-400 font-medium">
            No PG MBA students found matching your filter.
          </p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[10.5px] font-bold uppercase text-slate-500">
                    <th className="py-3 px-4">Roll No</th>
                    <th className="py-3 px-3">Student Name</th>
                    <th className="py-3 px-3">Admission No</th>
                    <th className="py-3 px-3">Cohort / Batch</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedStudents.map((st) => (
                    <tr
                      key={st.student_id}
                      onClick={() => setSelectedStudent(st)}
                      className="hover:bg-slate-50/80 cursor-pointer transition"
                    >
                      <td className="py-3 px-4 font-mono font-bold text-slate-700">
                        {st.roll_number || '—'}
                      </td>
                      <td className="py-3 px-3 font-bold text-slate-900">{st.full_name}</td>
                      <td className="py-3 px-3 font-mono text-slate-600">
                        {st.admission_number || '—'}
                      </td>
                      <td className="py-3 px-3 text-slate-600">
                        Batch {st.batch_name} · Year {st.year_number} · Sem {st.current_semester}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedStudent(st);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-50 hover:bg-[#085447] text-[#085447] hover:text-white border border-teal-200 text-[11px] font-bold transition cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Open Progress Report</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span>
                  Page {safePage} of {totalPages}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
