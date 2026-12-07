import React, { useState, useEffect, useCallback } from 'react';
import {
  Layers,
  UserCheck,
  Users,
  Loader2,
  X,
  ChevronRight,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import principalService from '../../api/principalService';
import BatchStudentsAttendanceTable from '../../pages/principal/BatchStudentsAttendanceTable';

const getBatchKey = (batch, idx) =>
  String(batch?.id ?? batch?.batch_id ?? batch?.batch_code ?? `batch-${idx}`);

export default function DepartmentBatchesView({ department, onClose }) {
  const [departmentSummary, setDepartmentSummary] = useState(null);
  const [batches, setBatches] = useState([]);
  const [selectedBatchKey, setSelectedBatchKey] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDepartmentBatches = useCallback(
    async (isCancelled = () => false) => {
      if (!department?.department_id) return;
      try {
        setLoading(true);
        setError('');
        setSelectedBatchKey(null);

        const data = await principalService.getDepartmentBatchesOverview(
          department.department_id
        );
        if (isCancelled()) return;

        setDepartmentSummary(data?.department || null);
        const rawList = Array.isArray(data?.batches)
          ? data.batches
          : Array.isArray(data)
          ? data
          : [];

        setBatches(rawList);
      } catch (err) {
        if (isCancelled()) return;
        console.error('Failed to load department batches:', err);
        setError(
          err?.response?.data?.detail ||
            'Failed to load active batches for this department.'
        );
        setBatches([]);
      } finally {
        if (!isCancelled()) {
          setLoading(false);
        }
      }
    },
    [department?.department_id]
  );

  useEffect(() => {
    let cancelled = false;
    loadDepartmentBatches(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [loadDepartmentBatches]);

  if (!department) return null;

  const selectedBatch =
    batches.find((b, idx) => getBatchKey(b, idx) === selectedBatchKey) || null;

  return (
    <div className="space-y-5 pt-2">
      <div className="bg-white rounded-2xl border border-teal-200/90 shadow-2xs p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[#085447] text-white flex items-center justify-center shrink-0">
            <Layers className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#0d7363]">
              Active Batches · {departmentSummary?.code || department.department_code}
              {(departmentSummary?.total_students ?? department.total_students) !== null &&
              (departmentSummary?.total_students ?? department.total_students) !== undefined
                ? ` · ${departmentSummary?.total_students ?? department.total_students} Students`
                : ''}
            </p>
            <h3 className="text-base font-black text-slate-900 truncate">
              {departmentSummary?.name || department.department_name}
            </h3>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
          <button
            type="button"
            onClick={() => loadDepartmentBatches(() => false)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-[#085447] ${loading ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            <span>Close</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200/80 py-10 flex items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-[#085447]" />
          <span>Loading active batches...</span>
        </div>
      ) : batches.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200/80 py-10 text-center text-xs text-slate-400">
          No active batches enabled for this department.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {batches.map((b, idx) => {
              const key = getBatchKey(b, idx);
              const isSelected = selectedBatchKey === key;
              const teacherName =
                b.class_teacher_name ||
                b.class_teacher?.full_name ||
                b.class_teacher?.name ||
                b.class_teacher?.username ||
                'Not Assigned';
              const studentCount = Array.isArray(b.students)
                ? b.students.length
                : Number(b.total_students ?? b.student_count ?? 0);

              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSelectedBatchKey(key)}
                  className={`text-left rounded-2xl p-4 border transition flex flex-col justify-between gap-3 cursor-pointer ${
                    isSelected
                      ? 'bg-[#085447] text-white border-[#085447] shadow-sm'
                      : 'bg-white text-slate-900 border-slate-200/80 hover:border-teal-400 shadow-2xs'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                          isSelected
                            ? 'bg-white/15 text-emerald-100'
                            : 'bg-teal-50 text-[#085447] border border-teal-200'
                        }`}
                      >
                        {b.year_label || b.semester_label || `Batch ${idx + 1}`}
                      </span>
                      <ChevronRight
                        className={`w-4 h-4 shrink-0 ${
                          isSelected ? 'text-white' : 'text-slate-400'
                        }`}
                      />
                    </div>

                    <h4 className="text-sm font-black leading-snug">
                      {b.batch_label || b.name || `Batch ${idx + 1}`}
                    </h4>
                  </div>

                  <div
                    className={`pt-2.5 border-t flex items-center justify-between gap-2 text-[11px] font-semibold ${
                      isSelected
                        ? 'border-white/15 text-emerald-100'
                        : 'border-slate-100 text-slate-600'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1 truncate">
                      <UserCheck className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{teacherName}</span>
                    </span>
                    <span className="inline-flex items-center gap-1 shrink-0 font-bold">
                      <Users className="w-3.5 h-3.5" />
                      {studentCount}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {selectedBatch ? (
            <BatchStudentsAttendanceTable
              department={department}
              batch={selectedBatch}
              onBackToBatches={() => setSelectedBatchKey(null)}
            />
          ) : (
            <div className="bg-slate-50/70 rounded-2xl border border-dashed border-slate-200 py-6 text-center text-xs font-medium text-slate-500">
              Select a batch card above to inspect its assigned Class Teacher and cumulative student attendance.
            </div>
          )}
        </>
      )}
    </div>
  );
}