import apiClient from './client';

const principalService = {
  // Aggregate Stats
  getDashboardSummary: async () => {
    const res = await apiClient.get('/principal/dashboard/');
    return res.data;
  },

  // HOD Directory (returns { departments, pending_hod_applications } cleanly)
  getHODs: async () => {
    const res = await apiClient.get('/principal/hods/');
    if (res.data && !Array.isArray(res.data) && Array.isArray(res.data.departments)) {
      return res.data;
    }
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },

  // Pending HOD registrations
  getPendingHODs: async () => {
    try {
      const res = await apiClient.get('/principal/pending-hods/');
      return Array.isArray(res.data) ? res.data : res.data.results || [];
    } catch {
      const res = await apiClient.get('/principal-portal/approvals/hods/');
      return Array.isArray(res.data) ? res.data : res.data.results || [];
    }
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

  getLanguageDepartments: async () => {
    const res = await apiClient.get('/principal/departments/languages/');
    return res.data;
  },

  // Revoke active HOD appointment
  removeHOD: async (departmentId) => {
    const res = await apiClient.post('/principal/hods/remove/', {
      department_id: Number(departmentId),
    });
    return res.data;
  },
  // Reject HOD
  rejectHOD: async (id, reason) => {
    try {
      const res = await apiClient.post(`/principal/${id}/reject-hod/`, {
        rejection_reason: reason || 'Credentials could not be verified by the Principal.',
      });
      return res.data;
    } catch {
      const res = await apiClient.post(`/principal-portal/approvals/hods/${id}/reject/`, {
        rejection_reason: reason || 'Credentials could not be verified by the Principal.',
      });
      return res.data;
    }
  },

  // Department Master APIs
  getDepartments: async () => {
    const res = await apiClient.get('/academics/departments/');
    return Array.isArray(res.data) ? res.data : res.data.results || [];
  },

  getActiveDepartments: async () => {
    const res = await apiClient.get('/academics/departments/');
    const list = Array.isArray(res.data) ? res.data : res.data.results || [];
    return list.filter((d) => d.is_active !== false);
  },

  getPrincipalDepartments: async () => {
    const res = await apiClient.get('/principal/departments/');
    return Array.isArray(res.data) ? res.data : res.data.results || [];
  },

  getDepartmentBatchesOverview: async (departmentId) => {
    const res = await apiClient.get(
      `/principal/departments/${Number(departmentId)}/batches-overview/`
    );
    return res.data;
  },

  createDepartment: async (payload) => {
    const res = await apiClient.post('/principal/departments/add/', payload);
    return res.data;
  },

  updateDepartment: async (id, payload) => {
    const res = await apiClient.patch(`/academics/departments/${id}/`, payload);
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
};

// Export BOTH named and default to satisfy any import style
export { principalService };
export default principalService;