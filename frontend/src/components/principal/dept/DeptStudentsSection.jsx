import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import HodStudents from '../../../pages/hod/students/HodStudents';
import HodStudentAttendance from '../../../pages/hod/students/HodStudentAttendance';
import HodStudentProfile from '../../../pages/hod/students/HodStudentProfile';
import HodStudentCourseRegistration from '../../../pages/hod/students/HodStudentCourseRegistration';
import HodStudentNotes from '../../../pages/hod/students/HodStudentNotes';
import HodStudentInternals from '../../../pages/hod/students/HodStudentInternals';
import HodStudentResults from '../../../pages/hod/students/HodStudentResults';
import HodStudentDisciplinary from '../../../pages/hod/students/HodStudentDisciplinary';
import HodStudentProgressReport from '../../../pages/hod/students/HodStudentProgressReport';

const MODULE_TABS = [
 
  { id: 'attendance', label: 'Attendance' },
  { id: 'profile', label: 'Profile' },
  { id: 'course-registration', label: 'Course Registration' },
  { id: 'notes', label: 'Notes & Materials' },
  { id: 'internals', label: 'Internals' },
  { id: 'results', label: 'Results' },
   { id: 'progress-report', label: 'Progress Report' },
  { id: 'disciplinary', label: 'Disciplinary' },
];

export default function DeptStudentsSection({ department, onBackToHub }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeModule, setActiveModule] = useState(null);

  const deptId = department?.department_id;

  const handleOpenModule = (moduleId, ctx = {}) => {
    const nextParams = new URLSearchParams(searchParams);
    if (ctx.batch) nextParams.set('batch', String(ctx.batch));
    if (ctx.semester) nextParams.set('semester', String(ctx.semester));
    if (ctx.classId) nextParams.set('classId', String(ctx.classId));
    setSearchParams(nextParams, { replace: true });
    setActiveModule(moduleId);
  };

  return (
    <div className="space-y-4 pb-12 animate-fadeIn">
      {/* Principal Department Students Header Bar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => {
              if (activeModule) {
                setActiveModule(null);
              } else {
                onBackToHub?.();
              }
            }}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#085447] hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>
              {activeModule
                ? `Back to ${department?.department_code || 'Department'} Students Hub`
                : `Back to ${department?.department_code || 'Department'} Hub`}
            </span>
          </button>
          <h2 className="text-lg font-black text-slate-900">
            {department?.department_name} · Students &amp; Attendance
          </h2>
        </div>

        {activeModule && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
            {MODULE_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveModule(t.id)}
                className={`px-3 py-1.5 rounded-xl border transition cursor-pointer ${
                  activeModule === t.id
                    ? 'bg-[#085447] text-white border-[#085447]'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-teal-50'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Reused HOD Students Hub & Detailed Modules */}
      {!activeModule ? (
        <HodStudents
          key={`stu-hub-${deptId}`}
          department={department}
          isPrincipalReadOnly
          readOnly
          canEdit={false}
          onSelectModule={handleOpenModule}
        />
      ) : activeModule === 'progress-report' ? (
        <HodStudentProgressReport
          key={`stu-pr-${deptId}`}
          isPrincipalReadOnly
          readOnly
          canEdit={false}
          externalDepartmentId={deptId}
        />
      ) : activeModule === 'attendance' ? (
        <HodStudentAttendance
          key={`stu-att-${deptId}`}
          isPrincipalView
          isPrincipalReadOnly
          readOnly
          canEdit={false}
          onBackToStudents={() => setActiveModule(null)}
          onNavigateStudentModule={handleOpenModule}
        />
      ) : activeModule === 'profile' ? (
        <HodStudentProfile key={`stu-prof-${deptId}`} isPrincipalReadOnly readOnly canEdit={false} />
      ) : activeModule === 'course-registration' ? (
        <HodStudentCourseRegistration key={`stu-creg-${deptId}`} isPrincipalReadOnly readOnly canEdit={false} />
      ) : activeModule === 'notes' ? (
        <HodStudentNotes key={`stu-notes-${deptId}`} isPrincipalReadOnly readOnly canEdit={false} />
      ) : activeModule === 'internals' ? (
        <HodStudentInternals key={`stu-int-${deptId}`} isPrincipalReadOnly readOnly canEdit={false} />
      ) : activeModule === 'results' ? (
        <HodStudentResults key={`stu-res-${deptId}`} isPrincipalReadOnly readOnly canEdit={false} />
      ) : (
        <HodStudentDisciplinary key={`stu-disc-${deptId}`} isPrincipalReadOnly readOnly canEdit={false} />
      )}
    </div>
  );
}
