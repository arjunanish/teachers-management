import apiClient from './client';

const principalService = {
  // Aggregate Executive Dashboard & Queue Endpoints
  getDashboardSummary: async (params = {}) => {
    const res = await apiClient.get('/principal/dashboard-summary/', { params });
    return res.data;
  },

  getPendingApprovals: async (params = {}) => {
    const res = await apiClient.get('/principal/pending-approvals/', { params });
    return res.data;
  },

  reviewApproval: async (id, action, payload = {}) => {
    const res = await apiClient.post(`/principal/pending-approvals/${id}/${action}/`, payload);
    return res.data;
  },

  getTodayTimetable: async (params = {}) => {
    const res = await apiClient.get('/principal/today-timetable/', { params });
    return res.data;
  },

  getNotices: async (params = {}) => {
    const res = await apiClient.get('/principal/notices/', { params });
    return res.data;
  },

  // HOD Directory (returns { departments, pending_hod_applications, hod_directory, assignable_candidates })
  getHODs: async (params = {}) => {
    const res = await apiClient.get('/principal/hods/', { params });
    if (res.data && !Array.isArray(res.data) && Array.isArray(res.data.departments)) {
      return res.data;
    }
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },

  // Pending HOD registrations
  getPendingHODs: async (params = {}) => {
    const res = await apiClient.get('/principal/pending-hods/', { params });
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },

  // Atomic Approve & Assign HOD
  approveHOD: async (id, departmentId) => {
    const res = await apiClient.post(`/principal/${id}/approve-hod/`, {
      department_id: Number(departmentId),
    });
    return res.data;
  },

  assignAndApproveHOD: async (userId, departmentId) => {
    const res = await apiClient.post('/principal/hods/approve-and-assign/', {
      user_id: userId,
      department_id: Number(departmentId),
    });
    return res.data;
  },

  getLanguageDepartments: async (params = {}) => {
    const res = await apiClient.get('/principal/departments/languages/', { params });
    return res.data;
  },

  // Revoke active HOD appointment
  removeHOD: async (departmentId) => {
    const res = await apiClient.post('/principal/hods/remove/', {
      department_id: Number(departmentId),
    });
    return res.data;
  },

  deleteHOD: async (userId, departmentId = null) => {
    const res = await apiClient.post('/principal/hods/delete/', {
      user_id: userId,
      ...(departmentId ? { department_id: Number(departmentId) } : {}),
    });
    return res.data;
  },
  // Reject HOD
  rejectHOD: async (id, reason) => {
    const res = await apiClient.post(`/principal/${id}/reject-hod/`, {
      rejection_reason: reason || 'Credentials could not be verified by the Principal.',
    });
    return res.data;
  },

  // Department Master APIs
  getDepartments: async (params = {}) => {
    const res = await apiClient.get('/academics/departments/', { params });
    return Array.isArray(res.data) ? res.data : res.data.results || [];
  },

  getActiveDepartments: async (params = {}) => {
    const res = await apiClient.get('/academics/departments/', { params });
    const list = Array.isArray(res.data) ? res.data : res.data.results || [];
    return list.filter((d) => d.is_active !== false);
  },

  getPrincipalDepartments: async (params = {}) => {
    const res = await apiClient.get('/principal/departments/', { params });
    return Array.isArray(res.data) ? res.data : res.data.results || [];
  },

  getDepartmentBatchesOverview: async (departmentId) => {
    const res = await apiClient.get(
      `/principal/departments/${Number(departmentId)}/batches-overview/`
    );
    return res.data;
  },

  getInterDepartmentalIncoming: async (params = {}) => {
    const res = await apiClient.get('/students/inter-departmental/', { params });
    return res.data;
  },

  getInterDepartmentalOutgoing: async (params = {}) => {
    const res = await apiClient.get('/students/external-outgoing/', { params });
    return res.data;
  },

  getFacultyFilterOptions: async (params = {}) => {
    const res = await apiClient.get('/principal/faculty-filter-options/', { params });
    return res.data;
  },

  createDepartment: async (payload) => {
    const res = await apiClient.post('/principal/departments/add/', payload);
    return res.data;
  },

  updateDepartment: async (id, payload) => {
    const res = await apiClient.patch(`/principal/departments/${Number(id)}/`, payload);
    return res.data;
  },

  deleteDepartment: async (id) => {
    const res = await apiClient.delete(`/principal/departments/${Number(id)}/`);
    return res.data;
  },

  // Principal Profile & Password Management
  getPrincipalProfile: async () => {
    const res = await apiClient.get('/principal/profile/');
    return res.data;
  },

  updatePrincipalProfile: async (payload) => {
    const res = await apiClient.patch('/principal/profile/', payload);
    return res.data;
  },

  changePassword: async (payload) => {
    const res = await apiClient.post('/auth/change-password/', payload);
    return res.data;
  },

  // Faculty college-wide overview
  getFacultyList: async (params = {}) => {
    const res = await apiClient.get('/faculty/teachers/', { params });
    return Array.isArray(res.data) ? res.data : res.data.results || [];
  },

  // Students college-wide overview
  getStudentList: async (params = {}) => {
    const res = await apiClient.get('/students/profiles/', { params });
    return Array.isArray(res.data) ? res.data : res.data.results || [];
  },

  // Principal Master Timetable (Semesters 1-3)
  getMasterTimetableConfig: async (params = {}) => {
    const res = await apiClient.get('/timetable/slots/master-config/', { params });
    return res.data;
  },

  getPeriods: async () => {
    const res = await apiClient.get('/timetable/periods/');
    return Array.isArray(res.data) ? res.data : res.data.results || [];
  },

  bulkUpdatePeriodTimings: async (timings, academicYearId = null) => {
    const payload = { timings };
    if (academicYearId) {
      payload.academic_year_id = academicYearId;
    }
    const res = await apiClient.post('/timetable/periods/bulk-update-timings/', payload);
    return res.data;
  },

  bulkMasterAssignSlots: async (payload) => {
    const res = await apiClient.post('/timetable/slots/master-bulk-assign/', payload);
    return res.data;
  },

  getTimetableSlots: async (params = {}) => {
    const res = await apiClient.get('/timetable/slots/', { params });
    return Array.isArray(res.data) ? res.data : res.data.results || [];
  },

  createTimetableSlot: async (payload) => {
    const res = await apiClient.post('/timetable/slots/', payload);
    return res.data;
  },

  updateTimetableSlot: async (id, payload) => {
    const res = await apiClient.patch(`/timetable/slots/${id}/`, payload);
    return res.data;
  },

  deleteTimetableSlot: async (id) => {
    const res = await apiClient.delete(`/timetable/slots/${id}/`);
    return res.data;
  },

  bulkSaveTimetable: async (payload) => {
    const res = await apiClient.post('/timetable/slots/bulk-save/', payload);
    return res.data;
  },

  // Principal <-> Department Faculty / HOD Direct Messaging
  getMessagingDirectory: async (params = {}) => {
    const res = await apiClient.get('/notifications/principal-messages/directory/', { params });
    return res.data;
  },

  getMessagingThread: async (facultyId, params = {}) => {
    const res = await apiClient.get(`/notifications/principal-messages/thread/${facultyId}/`, {
      params,
    });
    return res.data;
  },

  sendFacultyMessage: async (payload = {}) => {
    if (payload.attachment) {
      const fd = new FormData();
      if (payload.faculty_id) fd.append('faculty_id', payload.faculty_id);
      if (payload.academic_level) fd.append('academic_level', String(payload.academic_level));
      if (payload.department_id) fd.append('department_id', String(payload.department_id));
      if (payload.message) fd.append('message', payload.message);
      fd.append('attachment', payload.attachment);
      const res = await apiClient.post('/notifications/principal-messages/send/', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      return res.data;
    }
    const res = await apiClient.post('/notifications/principal-messages/send/', payload);
    return res.data;
  },

  downloadMessageAttachment: async (messageId, filename = 'attachment') => {
    const res = await apiClient.get(`/notifications/principal-messages/attachment/${messageId}/`, {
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

  getFacultyPrincipalConversations: async () => {
    const res = await apiClient.get('/notifications/faculty-principal/conversations/');
    return res.data;
  },

  getFacultyPrincipalMessages: async (conversationId) => {
    const res = await apiClient.get(
      `/notifications/faculty-principal/conversations/${conversationId}/messages/`
    );
    return res.data;
  },

  sendFacultyPrincipalReply: async (conversationId, payload = {}) => {
    if (payload.attachment) {
      const fd = new FormData();
      if (payload.message) fd.append('message', payload.message);
      fd.append('attachment', payload.attachment);
      const res = await apiClient.post(
        `/notifications/faculty-principal/conversations/${conversationId}/messages/`,
        fd,
        { headers: { 'Content-Type': 'multipart/form-data' } }
      );
      return res.data;
    }
    const res = await apiClient.post(
      `/notifications/faculty-principal/conversations/${conversationId}/messages/`,
      payload
    );
    return res.data;
  },
};

// Export BOTH named and default to satisfy any import style
export { principalService };
export default principalService;