// Mutually exclusive discipline clusters (canonical course codes)
export const ALLIED_DISCIPLINE_CLUSTERS = [
  ['BCA', 'BSC_CS'],
  ['BA_CE', 'BA_LIT'],
  ['BBA', 'BBA1122', 'BCOM'],
];

/**
 * Checks whether a candidate paper is restricted for a student's enrolled programme.
 * 
 * @param {string} studentCourseCode - Student's major programme code (e.g. 'BCA', 'BA_CE')
 * @param {string} candidateCourseCode - Discipline code offering the minor/MDC
 * @param {string} paperType - Category of paper (e.g. 'MINOR 1', 'MINOR 2', 'MDC', 'CORE')
 * @returns {{ isRestricted: boolean, reason: string | null }}
 */
export function checkMinorRestriction(studentCourseCode, candidateCourseCode, paperType) {
  const pType = (paperType || '').toUpperCase().trim();
  const sCode = (studentCourseCode || '').toUpperCase().trim();
  const cCode = (candidateCourseCode || '').toUpperCase().trim();

  // Restrictions apply strictly to Minor and MDC offerings
  const isMinorOrMdc = pType.includes('MINOR') || pType === 'MDC';
  if (!isMinorOrMdc || !sCode || !cCode) {
    return { isRestricted: false, reason: null };
  }

  // Rule 1: No self-discipline minor
  if (sCode === cCode) {
    return {
      isRestricted: true,
      reason: `Students enrolled in ${sCode} cannot choose a minor from their own programme.`
    };
  }

  // Rule 2: No allied discipline minor
  for (const cluster of ALLIED_DISCIPLINE_CLUSTERS) {
    if (cluster.includes(sCode) && cluster.includes(cCode)) {
      return {
        isRestricted: true,
        reason: `${sCode} and ${cCode} belong to an allied discipline cluster. Selection of this minor is prohibited.`
      };
    }
  }

  return { isRestricted: false, reason: null };
}