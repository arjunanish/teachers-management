import { useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import ProgressReportExplorer from '../../../components/progress/ProgressReportExplorer';
import { useAuth } from '../../../context/AuthContext';
import { useHodStream, useResolvedReadOnly } from '../../../context/HodStreamContext';
import { isMbaPgContext } from '../../pg/shared/isMbaPgScope';
import MbaProgressReportExplorer from '../../pg/mba/principal/MbaProgressReportExplorer';
import { isMcaPgContext } from '../../pg/shared/isMcaPgScope';
import McaProgressReportExplorer from '../../pg/mca/principal/McaProgressReportExplorer';

/**
 * HOD Portal Progress Report Console (View-Only).
 * Uses isolated PG MBA Progress Report Explorer when in PG MBA scope.
 */
export default function HodStudentProgressReport({
  isPrincipalReadOnly = false,
  readOnly = false,
  filterContext = null,
  externalDepartmentId = null,
}) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const hodStream = useHodStream();
  const isReadOnlyMode = useResolvedReadOnly({ readOnly, isPrincipalReadOnly });
  const isEmbeddedReadOnly = Boolean(
    isReadOnlyMode && (filterContext || externalDepartmentId)
  );
  const resolvedDeptId = externalDepartmentId || filterContext?.departmentId || filterContext?.department_id || null;
  const resolvedLevel = filterContext?.academic_level || null;

  const isMbaPg = isMbaPgContext({
    user,
    stream: hodStream,
    contextData: filterContext,
  });
  const isMcaPg = isMcaPgContext({
    user,
    stream: hodStream,
    contextData: filterContext,
  });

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

      {isMbaPg ? (
        <MbaProgressReportExplorer
          role={isPrincipalReadOnly ? 'PRINCIPAL' : 'HOD'}
        />
      ) : isMcaPg ? (
        <McaProgressReportExplorer
          role={isPrincipalReadOnly ? 'PRINCIPAL' : 'HOD'}
        />
      ) : (
        <ProgressReportExplorer
          role={isPrincipalReadOnly ? 'PRINCIPAL' : 'HOD'}
          externalDepartmentId={resolvedDeptId}
          academicLevel={resolvedLevel}
        />
      )}
    </div>
  );
}
