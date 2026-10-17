import apiClient from './client';

export const teacherService = {
  getTimetableSlots: async (params = {}) => {
    const res = await apiClient.get('/timetable/slots/', { params });
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },
  getPeriods: async (params = {}) => {
    const res = await apiClient.get('/timetable/periods/', { params });
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },
  getAcademicYears: async () => {
    const res = await apiClient.get('/academics/academic-years/');
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },
    getSlotRoster: async (slotId, dateStr) => {
    const params = { slot_id: slotId };
    if (dateStr) params.date = dateStr;
    const res = await apiClient.get('/attendance/sessions/slot-roster/', { params });
    return res.data;
  },
  submitAttendance: async (payload) => {
    const res = await apiClient.post('/attendance/sessions/', payload);
    return res.data;
  },
  getMyAssignments: async () => {
    const res = await apiClient.get('/faculty/assignments/my_assignments/');
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },
  // Class Teacher Student Roster & Dossier
  getClassRoster: async () => {
    const res = await apiClient.get('/students/class-roster/');
    return res.data;
  },

  getStudentDossier: async (studentId) => {
    const res = await apiClient.get(`/students/${studentId}/dossier/`);
    return res.data;
  },
  // Attendance History & Edits
  getMyAttendanceHistory: async (params = {}) => {
    const res = await apiClient.get('/attendance/sessions/my-history/', { params });
    return res.data;
  },

  updateAttendanceSession: async (sessionId, payload) => {
    const res = await apiClient.patch(`/attendance/sessions/${sessionId}/`, payload);
    return res.data;
  },
  // Assessments & Marks
  getAssessments: async (params = {}) => {
    const res = await apiClient.get('/grading/assessments/', { params });
    return res.data;
  },

  createAssessment: async (payload) => {
    const res = await apiClient.post('/grading/assessments/', payload);
    return res.data;
  },

  getAssessmentSheet: async (assessmentId) => {
    const res = await apiClient.get('/grading/marks/assessment-sheet/', {
      params: { assessment_id: assessmentId }
    });
    return res.data;
  },

  saveAssessmentMarks: async (payload) => {
    const res = await apiClient.post('/grading/marks/bulk-save/', payload);
    return res.data;
  },
  // Pending Approvals
  getPendingApprovals: async () => {
    const res = await apiClient.get('/faculty/approvals/');
    return res.data;
  },

  actionApprovalRequest: async (requestId, payload) => {
    const res = await apiClient.post(`/faculty/approvals/${requestId}/action/`, payload);
    return res.data;
  },
};
