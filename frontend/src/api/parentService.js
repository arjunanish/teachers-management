import apiClient from './client';

export const parentService = {
  getLinkedChildren: async () => {
    const res = await apiClient.get('/parent/linked-children/');
    return res.data;
  },

  getDashboard: async (params = {}) => {
    const res = await apiClient.get('/parent/dashboard/', { params });
    return res.data;
  },

  getStudentProfile: async (params = {}) => {
    const res = await apiClient.get('/parent/student-profile/', { params });
    return res.data;
  },

  getCourseSubjects: async (params = {}) => {
    const res = await apiClient.get('/parent/course-subjects/', { params });
    return res.data;
  },

  getAttendance: async (params = {}) => {
    const res = await apiClient.get('/parent/attendance/', { params });
    return res.data;
  },

  getLeaveRequests: async (params = {}) => {
    const res = await apiClient.get('/parent/leave-requests/', { params });
    return res.data?.results || res.data || [];
  },

  submitLeaveRequest: async (payload) => {
    const res = await apiClient.post('/parent/leave-requests/', payload);
    return res.data;
  },

  getMarksResults: async (params = {}) => {
    const res = await apiClient.get('/parent/marks-results/', { params });
    return res.data;
  },

  getSemesterResults: async (params = {}) => {
    const res = await apiClient.get('/parent/marks-results/', { params });
    return res.data?.semester_results || [];
  },

  getInternalMarks: async (params = {}) => {
    const res = await apiClient.get('/parent/marks-results/', { params });
    return res.data;
  },

  getInternalDetails: async (params = {}) => {
    const res = await apiClient.get('/students/marks/internal-details/', { params });
    return res.data;
  },

  getMarksResultSheet: async (params = {}) => {
    const res = await apiClient.get('/students/marks/result-sheet/', { params });
    return res.data;
  },

  getProgressReport: async (params = {}) => {
    const res = await apiClient.get('/students/progress-report/', { params });
    return res.data;
  },

  getLateMovement: async (params = {}) => {
    const res = await apiClient.get('/parent/late-movement/', { params });
    return res.data;
  },

  getTimetable: async (params = {}) => {
    const res = await apiClient.get('/parent/timetable/', { params });
    return res.data;
  },

  getAnnouncements: async (params = {}) => {
    const res = await apiClient.get('/parent/announcements/', { params });
    return res.data;
  },

  markAnnouncementRead: async (id, payload = {}) => {
    const res = await apiClient.post(`/parent/announcements/${id}/mark-read/`, payload);
    return res.data;
  },

  markAllAnnouncementsRead: async (payload = {}) => {
    const res = await apiClient.post('/parent/announcements/mark-all-read/', payload);
    return res.data;
  },

  getReportsMeta: async (params = {}) => {
    const res = await apiClient.get('/parent/reports/meta/', { params });
    return res.data;
  },

  downloadReport: async (params = {}) => {
    const res = await apiClient.get('/parent/reports/download/', {
      params,
      responseType: 'blob',
    });
    return res.data;
  },

  getParentProfile: async () => {
    const res = await apiClient.get('/parent/profile/');
    return res.data;
  },

  updateParentProfile: async (payload) => {
    const res = await apiClient.patch('/parent/profile/', payload);
    return res.data;
  },

  changePassword: async (payload) => {
    const res = await apiClient.post('/parent/change-password/', payload);
    return res.data;
  },

  getCommunicationTeachers: async (params = {}) => {
    const res = await apiClient.get('/parent/communication/teachers/', { params });
    return res.data;
  },

  getConversationMessages: async (teacherId, params = {}) => {
    const res = await apiClient.get(`/parent/communication/messages/${teacherId}/`, { params });
    return res.data;
  },

  sendTeacherMessage: async (payload = {}) => {
    if (payload.attachment) {
      const fd = new FormData();
      if (payload.teacher_id) fd.append('teacher_id', payload.teacher_id);
      if (payload.student_id) fd.append('student_id', payload.student_id);
      if (payload.academic_year) fd.append('academic_year', String(payload.academic_year));
      if (payload.semester) fd.append('semester', String(payload.semester));
      if (payload.message) fd.append('message', payload.message);
      fd.append('attachment', payload.attachment);
      const res = await apiClient.post('/parent/communication/messages/', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      return res.data;
    }
    const res = await apiClient.post('/parent/communication/messages/', payload);
    return res.data;
  },

  downloadCommunicationAttachment: async (messageId, filename = 'attachment') => {
    const res = await apiClient.get(`/parent/communication/attachment/${messageId}/`, {
      responseType: 'blob',
    });
    if (res.data instanceof Blob) {
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || 'attachment';
      a.click();
      URL.revokeObjectURL(url);
    }
    return res.data;
  },

  // Faculty / HOD Parent Messaging Endpoints
  getFacultyConversations: async () => {
    const res = await apiClient.get('/parent/faculty/conversations/');
    return res.data;
  },

  getFacultyConversationMessages: async (conversationId) => {
    const res = await apiClient.get(`/parent/faculty/conversations/${conversationId}/messages/`);
    return res.data;
  },

  sendFacultyReply: async (conversationId, payload = {}) => {
    if (payload.attachment) {
      const fd = new FormData();
      if (payload.message) fd.append('message', payload.message);
      fd.append('attachment', payload.attachment);
      const res = await apiClient.post(
        `/parent/faculty/conversations/${conversationId}/messages/`,
        fd,
        { headers: { 'Content-Type': 'multipart/form-data' } }
      );
      return res.data;
    }
    const res = await apiClient.post(
      `/parent/faculty/conversations/${conversationId}/messages/`,
      payload
    );
    return res.data;
  },
};

export default parentService;
