import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import ProgressReportExplorer from '../../../components/progress/ProgressReportExplorer';
import { useResolvedReadOnly } from '../../../context/HodStreamContext';

/**
 * HOD Portal Progress Report Console (View-Only).
 * Shows department batches -> Students list -> Student Square-Box Progress Report.
 */
export default function HodStudentProgressReport({
  isPrincipalReadOnly = false,
  readOnly = false,
  filterContext = null,
  externalDepartmentId = null,
}) {
  const navigate = useNavigate();
  const isReadOnlyMode = useResolvedReadOnly({ readOnly, isPrincipalReadOnly });
  const isEmbeddedReadOnly = Boolean(
    isReadOnlyMode && (filterContext || externalDepartmentId)
  );
  const resolvedDeptId = externalDepartmentId || filterContext?.departmentId || null;

  return (
    <div className="w-full max-w-[1550px] mx-auto space-y-4 pb-12 px-2 sm:px-0">
      {!isEmbeddedReadOnly && !isReadOnlyMode && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => navigate('/hod/students')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 shadow-2xs transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Students Hub</span>
          </button>
        </div>
      )}

      <ProgressReportExplorer
        role={isPrincipalReadOnly ? 'PRINCIPAL' : 'HOD'}
        externalDepartmentId={resolvedDeptId}
      />
    </div>
  );
}
