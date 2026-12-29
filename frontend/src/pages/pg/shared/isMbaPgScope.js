export function isMbaPgContext({ user, stream, contextData } = {}) {
  const level = String(
    contextData?.academic_level ??
      stream?.academicLevel ??
      stream?.academic_level ??
      user?.academic_level ??
      user?.department_academic_level ??
      ''
  ).toUpperCase();

  const deptCode = String(
    contextData?.department_code ??
      stream?.departmentCode ??
      stream?.department_code ??
      user?.department_code ??
      user?.dept_code ??
      ''
  )
    .trim()
    .toUpperCase();

  const deptName = String(
    contextData?.department_name ??
      stream?.departmentName ??
      stream?.department_name ??
      user?.department_name ??
      ''
  )
    .trim()
    .toUpperCase();

  const isPg = level === 'PG' || level.startsWith('PG');
  const isMba =
    deptCode === 'MBA' ||
    deptCode.startsWith('MBA') ||
    deptName === 'MBA' ||
    /\bMBA\b/.test(deptName) ||
    deptName.includes('MASTER OF BUSINESS ADMINISTRATION');

  return isPg && isMba;
}