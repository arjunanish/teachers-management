import ProgressReportExplorer from '../../../components/progress/ProgressReportExplorer';
import { useAuth } from '../../../context/AuthContext';
import { isMbaPgContext } from '../../pg/shared/isMbaPgScope';
import MbaProgressReportExplorer from '../../pg/mba/class-teacher/MbaProgressReportExplorer';
import { isMcaPgContext } from '../../pg/shared/isMcaPgScope';
import McaProgressReportExplorer from '../../pg/mca/class-teacher/McaProgressReportExplorer';

/**
 * Class Teacher Progress Report view (View-Only).
 * Routes to isolated PG MBA or PG MCA explorer when in respective PG context.
 */
export default function TeacherProgressReport({
  isMbaPg = false,
  isMcaPg = false,
  batchName = '',
  onBack = null,
}) {
  const { user } = useAuth();
  const useMbaView = Boolean(isMbaPg || isMbaPgContext({ user }));
  const useMcaView = Boolean(!useMbaView && (isMcaPg || isMcaPgContext({ user })));

  return (
    <div className="w-full max-w-[1500px] mx-auto pb-12 px-2 sm:px-0">
      {useMbaView ? (
        <MbaProgressReportExplorer
          role="CLASS_TEACHER"
          initialBatch={batchName}
          onBack={onBack}
          backLabel="Back to Students Hub"
        />
      ) : useMcaView ? (
        <McaProgressReportExplorer
          role="CLASS_TEACHER"
          initialBatch={batchName}
          onBack={onBack}
          backLabel="Back to Students Hub"
        />
      ) : (
        <ProgressReportExplorer
          role="CLASS_TEACHER"
          startAtStudents
          onBack={onBack}
          backLabel="Back to Students Hub"
        />
      )}
    </div>
  );
}
