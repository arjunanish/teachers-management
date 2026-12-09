import React, { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import HodTimetable from '../../../pages/hod/HodTimetable';
import HodDashboard from '../../../pages/hod/HodDashboard';
import HodPendingApprovals from '../../../pages/hod/HodPendingApprovals';
import HodCourseBasket from '../../../pages/hod/curriculum/HodCourseBasket';
import HodSubjectAllocation from '../../../pages/hod/HodSubjectAllocation';
import SubstitutionsView from '../../substitutions/SubstitutionsView';
import LeaveManagement from '../../../pages/hod/LeaveManagement';

const TITLE_MAP = {
  TIMETABLE: 'Timetable',
  DEPARTMENT_REPORTS: 'Department Reports',
  PENDING_APPROVALS: 'Pending & Approvals',
  SUBJECTS: 'Subjects & Course Basket',
  SUBSTITUTIONS: 'Substitutions',
  LEAVE_REQUEST: 'Leave Request',
};

export default function DeptHubSectionView({
  sectionKey,
  department,
  onBackToHub,
  onNavigateSection = null,
}) {
  const [subjectsSubTab, setSubjectsSubTab] = useState('BASKET'); // BASKET | ALLOCATION
  const deptId = department?.department_id;

  return (
    <div className="space-y-4 pb-12 animate-fadeIn">
      {/* Top Department Navigation Header */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBackToHub}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#085447] hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to {department?.department_code || 'Department'} Hub</span>
          </button>
          <h2 className="text-lg font-black text-slate-900">
            {department?.department_name} · {TITLE_MAP[sectionKey] || sectionKey}
          </h2>
        </div>

        {sectionKey === 'SUBJECTS' && (
          <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl text-xs font-bold">
            <button
              type="button"
              onClick={() => setSubjectsSubTab('BASKET')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                subjectsSubTab === 'BASKET'
                  ? 'bg-[#085447] text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Course Basket &amp; Subjects
            </button>
            <button
              type="button"
              onClick={() => setSubjectsSubTab('ALLOCATION')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                subjectsSubTab === 'ALLOCATION'
                  ? 'bg-[#085447] text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Faculty Mapping
            </button>
          </div>
        )}
      </div>

      {/* Reused HOD Views Scoped Strictly to Clicked Department ID */}
      {sectionKey === 'TIMETABLE' && (
        <HodTimetable key={`tt-${deptId}`} isPrincipalReadOnly readOnly canEdit={false} />
      )}

      {sectionKey === 'DEPARTMENT_REPORTS' && (
        <HodDashboard
          key={`rep-${deptId}`}
          department={department}
          isPrincipalView
          isPrincipalReadOnly
          readOnly
          canEdit={false}
        />
      )}

      {sectionKey === 'PENDING_APPROVALS' && (
        <HodPendingApprovals
          key={`pa-${deptId}`}
          department={department}
          isPrincipalView
          isPrincipalReadOnly
          readOnly
          canEdit={false}
          onNavigateSection={onNavigateSection}
        />
      )}

      {sectionKey === 'SUBJECTS' &&
        (subjectsSubTab === 'BASKET' ? (
          <HodCourseBasket key={`cb-${deptId}`} isPrincipalReadOnly readOnly canEdit={false} />
        ) : (
          <HodSubjectAllocation key={`sa-${deptId}`} isPrincipalReadOnly readOnly canEdit={false} />
        ))}

      {sectionKey === 'SUBSTITUTIONS' && (
        <SubstitutionsView
          key={`sub-${deptId}`}
          role="HOD"
          isPrincipalReadOnly
          readOnly
          canEdit={false}
          config={{
            showHodActions: false,
            showDepartmentFilter: false,
            showFacultyFilter: true,
          }}
        />
      )}

      {sectionKey === 'LEAVE_REQUEST' && (
        <LeaveManagement
          key={`lv-${deptId}`}
          isPrincipalView
          isPrincipalReadOnly
          readOnly
          canEdit={false}
          onNavigateSection={onNavigateSection}
        />
      )}
    </div>
  );
}
