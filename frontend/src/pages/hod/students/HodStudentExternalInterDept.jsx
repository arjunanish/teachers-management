import React from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import InterDepartmentStudentsExplorer from '../../../components/students/InterDepartmentStudentsExplorer';

export default function HodStudentExternalInterDept() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();

  const initialBatch =
    searchParams.get('batch') || location.state?.batch || '';
  const initialSemester =
    searchParams.get('semester') || location.state?.semester || '';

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
