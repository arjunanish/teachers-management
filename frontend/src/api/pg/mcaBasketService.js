import apiClient from '../client';

const getPgMcaBaseUrl = () => {
  const defaultBase = String(apiClient?.defaults?.baseURL || '').replace(/\/+$/, '');
  const apiRoot = defaultBase.replace(/\/api\/v1$/, '');
  return `${apiRoot}/api/pg/mca`;
};

const withPgMcaBase = (config = {}) => ({
  ...config,
  baseURL: getPgMcaBaseUrl(),
});

export const mcaBasketService = {
  /**
   * Fetch PG MCA schemes, active PG batches, enabled semesters, and scoped MCA College Basket subjects.
   */
  getSchemes: async (params = {}) => {
    const res = await apiClient.get('/schemes/', withPgMcaBase({ params }));
    return res.data;
  },

  /**
   * Create or update PG MCA Department Basket for a selected PG batch and semester (Sem 1-4).
   */
  saveScheme: async (payload) => {
    const res = await apiClient.post('/schemes/', payload, withPgMcaBase());
    return res.data;
  },

  /**
   * Fetch grouped PG MCA semester subjects and assigned teachers (including Mix & Primary state).
   */
  getAllocations: async (params = {}) => {
    const res = await apiClient.get('/allocations/', withPgMcaBase({ params }));
    return res.data;
  },

  /**
   * Persist PG MCA Faculty Subject Allocations (single or Mix shared teaching with Primary teacher).
   */
  saveAllocations: async (payload) => {
    const res = await apiClient.post('/allocations/', payload, withPgMcaBase());
    return res.data;
  },

  /**
   * Fetch PG MCA Subject Teacher marks roster (separated CA/ESA + MCA-SE-* modes).
   */
  getSubjectMarks: async (params = {}) => {
    const res = await apiClient.get('/marks/', withPgMcaBase({ params }));
    return res.data;
  },

  /**
   * Save Draft or Submit PG MCA marks for CA, ESA, or MCA-SE-* pass/fail status.
   */
  saveSubjectMarks: async (payload) => {
    const res = await apiClient.post('/marks/', payload, withPgMcaBase());
    return res.data;
  },

  /**
   * Fetch isolated PG MCA Semester Grade Memorandum for a student and semester.
   */
  getSemesterResults: async (studentId = null, semester = null, params = {}) => {
    if (studentId && semester) {
      const encodedId = encodeURIComponent(String(studentId));
      const encodedSem = encodeURIComponent(String(semester));
      const res = await apiClient.get(
        `/results/${encodedId}/${encodedSem}/`,
        withPgMcaBase({ params })
      );
      return res.data;
    }
    const query = { ...params };
    if (studentId) query.student_id = studentId;
    if (semester) query.semester = semester;
    const res = await apiClient.get('/results/', withPgMcaBase({ params: query }));
    return res.data;
  },

  /**
   * Fetch PG MCA student & batch explorer list for Principal, HOD, Class Teacher, and Subject Teacher.
   */
  getProgressStudents: async (params = {}) => {
    const res = await apiClient.get('/progress-students/', withPgMcaBase({ params }));
    return res.data;
  },

  /**
   * Fetch direct PG MCA S1-S4 course registration options & roster (no Major/Minor splits).
   */
  getRegistrationOptions: async (params = {}) => {
    const res = await apiClient.get('/registration-options/', withPgMcaBase({ params }));
    return res.data;
  },

  /**
   * Register/update direct PG MCA semester courses against McaStudentEnrollment.
   */
  registerCourses: async (payload) => {
    const res = await apiClient.post('/register/', payload, withPgMcaBase());
    return res.data;
  },

  /**
   * Fetch single-source-of-truth PG MCA Consolidated S1-S4 Academic Progress Report.
   */
  getProgressReport: async (studentId = null, params = {}) => {
    const path = studentId
      ? `/progress-report/${encodeURIComponent(String(studentId))}/`
      : '/progress-report/';
    const res = await apiClient.get(path, withPgMcaBase({ params }));
    return res.data;
  },

  /**
   * Fetch full enrolled PG MCA student roster for an assigned subject (Primary & Mix).
   */
  getSubjectRoster: async (params = {}) => {
    const res = await apiClient.get('/roster/', withPgMcaBase({ params }));
    return res.data;
  },

  /**
   * Fetch PG MCA Assignment or Model Exam marksheet & enrolled students.
   */
  getAssessments: async (params = {}) => {
    const res = await apiClient.get('/assessments/', withPgMcaBase({ params }));
    return res.data;
  },

  /**
   * Save or submit PG MCA Assignment or Model Exam scores in PostgreSQL.
   */
  saveAssessments: async (payload = {}) => {
    const res = await apiClient.post('/assessments/', payload, withPgMcaBase());
    return res.data;
  },

  /**
   * Clear PG MCA Assignment or Model Exam scores for an assignment/kind.
   */
  clearAssessments: async (params = {}) => {
    const res = await apiClient.delete('/assessments/', withPgMcaBase({ params }));
    return res.data;
  },

  /**
   * Fetch role-scoped PG MCA timetable (HOD, Principal, Class Teacher, Subject Teacher, Student, Parent).
   */
  getTimetable: async (params = {}) => {
    const res = await apiClient.get('/timetable/', withPgMcaBase({ params }));
    return res.data;
  },

  /**
   * Create or update a PG MCA timetable slot (HOD / Admin only).
   */
  saveTimetableSlot: async (payload = {}) => {
    const res = await apiClient.post('/timetable/', payload, withPgMcaBase());
    return res.data;
  },

  /**
   * Remove a PG MCA timetable slot by slot_id (HOD / Admin only).
   */
  deleteTimetableSlot: async (params = {}) => {
    const res = await apiClient.delete('/timetable/', withPgMcaBase({ params }));
    return res.data;
  },
};

export default mcaBasketService;
