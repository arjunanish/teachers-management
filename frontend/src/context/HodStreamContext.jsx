import React, { createContext, useContext } from 'react';

const DEFAULT_HOD_STREAM_CONTEXT = {
  isLanguageDept: false,
  isEnglishDept: false,
  isSecondLanguageDept: false,
  classTeacherDisabled: false,
  hasAssignedDepartment: true,
  deptAssignmentChecked: false,
  isPrincipalScope: false,
  isReadOnly: false,
  courses: [],
  activeStream: 'COMM_ENGLISH',
  setActiveStream: () => {},
  activeCourse: null,
  streamCode: '',
  streamLabel: '',
};

export const HodStreamContext = createContext(DEFAULT_HOD_STREAM_CONTEXT);

export function useHodStream() {
  return useContext(HodStreamContext) || DEFAULT_HOD_STREAM_CONTEXT;
}

export function useResolvedReadOnly({
  readOnly = false,
  isPrincipalReadOnly = false,
  isPrincipalView = false,
  canEdit = true,
} = {}) {
  const ctx = useHodStream();
  return Boolean(
    readOnly ||
      isPrincipalReadOnly ||
      isPrincipalView ||
      canEdit === false ||
      ctx?.isReadOnly ||
      ctx?.isPrincipalScope
  );
}

export function resolveCourseForStream(courses = [], activeStream = 'COMM_ENGLISH') {
  if (!Array.isArray(courses) || courses.length === 0) return null;
  if (activeStream === 'LITERATURE') {
    return (
      courses.find(
        (c) =>
          String(c.code || '').toUpperCase() === 'BA_LIT' ||
          /LIT/i.test(`${c.code || ''} ${c.name || ''}`)
      ) || null
    );
  }
  return (
    courses.find(
      (c) =>
        String(c.code || '').toUpperCase() === 'BA_CE' ||
        /COMM|CE/i.test(`${c.code || ''} ${c.name || ''}`)
    ) || courses[0]
  );
}
