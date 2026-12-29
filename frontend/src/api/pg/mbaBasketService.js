import apiClient from '../client';

const getPgMbaBaseUrl = () => {
  const defaultBase = String(apiClient?.defaults?.baseURL || '').replace(/\/+$/, '');
  const apiRoot = defaultBase.replace(/\/api\/v1$/, '');
  return `${apiRoot}/api/pg/mba`;
};

const withPgMbaBase = (config = {}) => ({
  ...config,
  baseURL: getPgMbaBaseUrl(),
});

export const mbaBasketService = {
  /**
   * Fetch MBA schemes, available PG batches, and MBA subjects for the requested batch/semester.
   */
  getSchemes: async (params = {}) => {
    const res = await apiClient.get('/schemes/', withPgMbaBase({ params }));
    return res.data;
  },

  /**
   * Create or update a PG MBA semester scheme configuration (common flow & core subjects).
   */
  saveScheme: async (payload) => {
    const res = await apiClient.post('/schemes/', payload, withPgMbaBase());
    return res.data;
  },

  /**
   * Configure specialization tracks and pick counts for an existing non-common MBA scheme.
   */
  updateSchemeTracks: async (schemeId, payload) => {
    const res = await apiClient.put(`/schemes/${schemeId}/tracks/`, payload, withPgMbaBase());
    return res.data;
  },

  /**
   * Fetch MBA course selection options (common subjects or specialization tracks + eligible minor pools).
   */
  getSelectionOptions: async (params = {}) => {
    const res = await apiClient.get('/selection-options/', withPgMbaBase({ params }));
    return res.data;
  },

  /**
   * Submit or update an MBA student's specialization track and minor subject choices.
   */
  submitSelection: async (payload) => {
    const res = await apiClient.post('/selection/', payload, withPgMbaBase());
    return res.data;
  },

  /**
   * Fetch grouped Common Core + Track Major/Minor papers with assigned Subject Teachers for PG MBA.
   */
  getAllocations: async (params = {}) => {
    const res = await apiClient.get('/allocations/', withPgMbaBase({ params }));
    return res.data;
  },

  /**
   * Save PG MBA Subject Teacher allocations (persisted to TeacherAssignment for Subject Teacher portal).
   */
  saveAllocations: async (payload) => {
    const res = await apiClient.post('/allocations/', payload, withPgMbaBase());
    return res.data;
  },

  /**
   * Fetch PG MBA Track-wise Major students and Cross-Track Minor roster for HOD / Class Teacher.
   */
  getTrackRoster: async (params = {}) => {
    const res = await apiClient.get('/track-roster/', withPgMbaBase({ params }));
    return res.data;
  },

  /**
   * Fetch PG MBA Subject Teacher marks roster (CA 25 / ESE 75 / MOOC status) and S4 MOOC lock state.
   */
  getSubjectMarks: async (params = {}) => {
    const res = await apiClient.get('/marks/', withPgMbaBase({ params }));
    return res.data;
  },

  /**
   * Save or submit PG MBA subject marks (numeric CA/ESE or MOOC status).
   */
  saveSubjectMarks: async (payload) => {
    const res = await apiClient.post('/marks/', payload, withPgMbaBase());
    return res.data;
  },

  /**
   * Check Semester 4 Project & Viva MOOC prerequisite clearance status.
   */
  getS4ProjectClearance: async (params = {}) => {
    const res = await apiClient.get('/s4-project-clearance/', withPgMbaBase({ params }));
    return res.data;
  },

  /**
   * Grant/validate Semester 4 Project & Viva clearance (enforces MOOC 1 & 2 PASSED check).
   */
  clearS4Project: async (payload) => {
    const res = await apiClient.post('/s4-project-clearance/', payload, withPgMbaBase());
    return res.data;
  },

  /**
   * Role-scoped PG MBA 4-semester marks sheet (Principal, HOD, Class Teacher, Subject Teacher, Student, Parent).
   */
  getMarksSheet: async (params = {}) => {
    const res = await apiClient.get('/marks-sheet/', withPgMbaBase({ params }));
    return res.data;
  },

  /**
   * Isolated PG MBA students roster for the MBA Progress Report Explorer.
   */
  getProgressStudents: async (params = {}) => {
    const res = await apiClient.get('/progress-students/', withPgMbaBase({ params }));
    return res.data;
  },

  /**
   * Fetch PG MBA Subject Teacher "My Classes" overview with real student counts and CA/ESA status.
   */
  getTeacherClasses: async (params = {}) => {
    const res = await apiClient.get('/teacher-classes/', withPgMbaBase({ params }));
    return res.data;
  },

  /**
   * Fetch role-scoped PG MBA timetable (HOD, Principal, Class Teacher, Subject Teacher, Student, Parent).
   */
  getTimetable: async (params = {}) => {
    const res = await apiClient.get('/timetable/', withPgMbaBase({ params }));
    return res.data;
  },

  /**
   * Create or update a PG MBA timetable slot (HOD / Admin only).
   */
  saveTimetableSlot: async (payload = {}) => {
    const res = await apiClient.post('/timetable/', payload, withPgMbaBase());
    return res.data;
  },

  /**
   * Remove a PG MBA timetable slot by slot_id (HOD / Admin only).
   */
  deleteTimetableSlot: async (params = {}) => {
    const res = await apiClient.delete('/timetable/', withPgMbaBase({ params }));
    return res.data;
  },
};

export default mbaBasketService;
