import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import { useHodStream } from '../../../context/HodStreamContext';
import InterDepartmentStudentsExplorer from '../../../components/students/InterDepartmentStudentsExplorer';
import { isMbaPgContext } from '../../pg/shared/isMbaPgScope';
import MbaTrackMinorRoster from '../../pg/mba/hod/MbaTrackMinorRoster';

export default function HodStudentExternalInterDept() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const hodStream = useHodStream();

  const initialBatch =
    searchParams.get('batch') || location.state?.batch || '';
  const initialSemester =
    searchParams.get('semester') || location.state?.semester || '';

  if (isMbaPgContext({ user, stream: hodStream })) {
    return (
      <MbaTrackMinorRoster
        batch={initialBatch}
        semester={initialSemester}
        onBack={() => navigate('/hod/students')}
      />
    );
  }

  return (
    <InterDepartmentStudentsExplorer
      role="HOD"
      readOnly
      departmentId={user?.department_id || user?.department?.id || ''}
      departmentName={user?.department_name || user?.department?.name || ''}
      batch={initialBatch}
      semester={initialSemester}
      showBatchSemesterFilters
      onBack={() => navigate('/hod/students')}
    />
  );
}
