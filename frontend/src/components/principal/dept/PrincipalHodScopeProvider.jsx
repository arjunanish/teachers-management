import React, { useState, useEffect, useMemo } from 'react';
import {
  HodStreamContext,
  resolveCourseForStream,
} from '../../../context/HodStreamContext';
import {
  setPrincipalScopedDepartment,
  clearPrincipalScopedDepartment,
} from '../../../api/client';

export default function PrincipalHodScopeProvider({ department, readOnly = true, children }) {
  const deptId = department?.department_id ?? department?.id ?? null;
  const isEnglishDept = Boolean(department?.is_english_department);
  const isSecondLanguageDept = Boolean(department?.is_second_language_department);
  const isLanguageDept = Boolean(
    department?.is_language_department || isEnglishDept || isSecondLanguageDept
  );
  const courses = useMemo(
    () => (Array.isArray(department?.courses) ? department.courses : []),
    [department?.courses]
  );

  const [activeStream, setActiveStream] = useState('COMM_ENGLISH');

  // Synchronously register X-Department-Id before child components trigger API calls
  useMemo(() => {
    if (deptId) {
      setPrincipalScopedDepartment(deptId, isEnglishDept ? activeStream : '');
    } else {
      clearPrincipalScopedDepartment();
    }
  }, [deptId, isEnglishDept, activeStream]);

  useEffect(() => {
    if (deptId) {
      setPrincipalScopedDepartment(deptId, isEnglishDept ? activeStream : '');
    } else {
      clearPrincipalScopedDepartment();
    }
    return () => {
      clearPrincipalScopedDepartment();
    };
  }, [deptId, isEnglishDept, activeStream]);

  const activeCourse = useMemo(
    () => (isEnglishDept ? resolveCourseForStream(courses, activeStream) : courses[0] || null),
    [isEnglishDept, courses, activeStream]
  );

  const contextValue = useMemo(
    () => ({
      isLanguageDept,
      isEnglishDept,
      isSecondLanguageDept,
      classTeacherDisabled: Boolean(department?.class_teacher_disabled || isSecondLanguageDept),
      courses,
      activeStream,
      setActiveStream,
      activeCourse,
      streamCode: isEnglishDept
        ? activeStream === 'LITERATURE'
          ? 'BA_LIT'
          : 'BA_CE'
        : '',
      streamLabel: isEnglishDept
        ? activeStream === 'LITERATURE'
          ? 'BA Literature'
          : 'BA Communicative English'
        : department?.department_name || '',
      scopedDepartmentId: deptId,
      hasAssignedDepartment: Boolean(deptId),
      deptAssignmentChecked: true,
      isPrincipalScope: true,
      isReadOnly: Boolean(readOnly),
    }),
    [
      isLanguageDept,
      isEnglishDept,
      isSecondLanguageDept,
      department?.class_teacher_disabled,
      department?.department_name,
      courses,
      activeStream,
      activeCourse,
      deptId,
      readOnly,
    ]
  );

  return (
    <HodStreamContext.Provider value={contextValue}>
      {isEnglishDept && (
        <div className="mb-4 bg-white rounded-2xl border border-emerald-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#085447]">
            English Department Stream View
          </span>
          <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl text-xs font-bold">
            {[
              { key: 'COMM_ENGLISH', label: 'BA Communicative English' },
              { key: 'LITERATURE', label: 'BA English Literature' },
            ].map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => setActiveStream(s.key)}
                className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                  activeStream === s.key
                    ? 'bg-[#085447] text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {children}
    </HodStreamContext.Provider>
  );
}
