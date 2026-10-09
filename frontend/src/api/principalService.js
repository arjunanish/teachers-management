import apiClient from './client';

const principalService = {
  // Aggregate Stats
  getDashboardSummary: async () => {
    const res = await apiClient.get('/principal/dashboard/');
    return res.data;
  },

  // HOD Directory
  getHODs: async () => {
    const res = await apiClient.get('/principal/hods/');
    return Array.isArray(res.data) ? res.data : res.data.results || [];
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

  assignAndApproveHOD: async (id, departmentId) => {
    try {
      const res = await apiClient.post(`/principal/${id}/approve-hod/`, {
        department_id: Number(departmentId),
      });
      return res.data;
    } catch {
      const res = await apiClient.post(`/principal-portal/approvals/hods/${id}/assign-and-approve/`, {
        department_id: Number(departmentId),
      });
      return res.data;
    }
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

  createDepartment: async (payload) => {
    const res = await apiClient.post('/academics/departments/', payload);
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
};

// Export BOTH named and default to satisfy any import style
export { principalService };
export default principalService;