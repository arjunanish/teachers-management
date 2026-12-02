import apiClient from './client';

const normalizeList = (data) => (Array.isArray(data) ? data : data?.results || []);

export const subjectTeacherService = {
  // Subject Teacher Dashboard summary, KPIs, assigned subjects, today's timetable & leaves
  getDashboardData: async () => {
    const res = await apiClient.get('/faculty/teachers/subject-teacher-dashboard/');
    return res.data;
  },

  // Teacher profile & role capabilities (is_class_teacher, assigned_subjects, etc.)
  getMyProfile: async () => {
    const res = await apiClient.get('/faculty/teachers/me/');
    return res.data;
  },

  // Assigned subjects & classes for this teacher
  getMySubjectClasses: async () => {
    const res = await apiClient.get('/faculty/assignments/my-subject-classes/');
    return normalizeList(res.data);
  },

  // Subject workspace (roster + recent sessions)
  getSubjectWorkspace: async (assignmentId) => {
    const res = await apiClient.get(`/faculty/assignments/${assignmentId}/workspace/`);
    return res.data;
  },

  // Cascading Year -> Semester -> Subject options from HOD allocations
  getSubjectOptions: async () => {
    const res = await apiClient.get('/attendance/sessions/subject-options/');
    return res.data;
  },

  // Roster & existing records for a subject assignment / date / session
  getSubjectRoster: async ({ assignmentId, date, sessionId } = {}) => {
    const params = {};
    if (assignmentId) params.assignment_id = assignmentId;
    if (date) params.date = date;
    if (sessionId) params.session_id = sessionId;
    const res = await apiClient.get('/attendance/sessions/subject-roster/', { params });
    return res.data;
  },

  // Create new subject lecture attendance session
  createAttendanceSession: async (payload) => {
    const res = await apiClient.post('/attendance/sessions/', payload);
    return res.data;
  },

  // Update existing attendance session (within 24h or when unlocked by HOD)
  updateAttendanceSession: async (sessionId, payload) => {
    const res = await apiClient.patch(`/attendance/sessions/${sessionId}/`, payload);
    return res.data;
  },

  // HOD / Principal / Admin unlock for 24h-expired or locked session
  unlockAttendanceSession: async (sessionId) => {
    const res = await apiClient.post(`/attendance/sessions/${sessionId}/unlock/`);
    return res.data;
  },

  // Printable attendance sheet data
  getPrintSheet: async (sessionId) => {
    const res = await apiClient.get(`/attendance/sessions/${sessionId}/print-sheet/`);
    return res.data;
  },

  // Attendance sessions history & slot roster
  getAttendanceHistory: async (params = {}) => {
    const res = await apiClient.get('/attendance/sessions/my-history/', { params });
    return normalizeList(res.data);
  },

  getSlotRoster: async (slotId, date) => {
    const res = await apiClient.get('/attendance/sessions/slot-roster/', {
      params: { slot_id: slotId, date },
    });
    return res.data;
  },

  // My Classes Hub: Internal Marks
 // My Classes Hub: Internal Marks
  getInternalMarks: async (assignmentId) => {
    try {
      const res = await apiClient.get('/marks/internal/', {
        params: { assignment_id: assignmentId },
      });
      return res.data;
    } catch (err) {
      if (err?.response?.status === 404) {
        return [];
      }
      throw err;
    }
  },

  saveInternalMarks: async (payload) => {
    const res = await apiClient.post('/marks/internal/bulk-save/', payload);
    return res.data;
  },

  // My Classes Hub: Assignment Management
  getSubjectAssignments: async (assignmentId) => {
    const res = await apiClient.get('/academics/assignments/', {
      params: { assignment_id: assignmentId },
    });
    return normalizeList(res.data);
  },

  createSubjectAssignment: async (payload) => {
    const res = await apiClient.post('/academics/assignments/', payload);
    return res.data;
  },

  // My Classes Hub: Term Exam Results
  getTermResults: async (assignmentId) => {
    const res = await apiClient.get('/marks/term-results/', {
      params: { assignment_id: assignmentId },
    });
    return res.data;
  },

  saveTermResults: async (payload) => {
    const res = await apiClient.post('/marks/term-results/bulk-save/', payload);
    return res.data;
  },

  // My Classes Hub: Course Notes & Materials
  getCourseNotes: async (assignmentId) => {
    const res = await apiClient.get('/academics/course-notes/', {
      params: { assignment_id: assignmentId },
    });
    return normalizeList(res.data);
  },

  uploadCourseNote: async (formData) => {
    const res = await apiClient.post('/academics/course-notes/', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data;
  },

  // Notices / notifications
  getNotices: async (params = {}) => {
    const res = await apiClient.get('/notifications/', { params });
    return normalizeList(res.data);
  },
};

export default subjectTeacherService;