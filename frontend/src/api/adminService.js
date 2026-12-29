import apiClient from './client';

export const adminService = {
  // =========================================================================
  // PRINCIPAL ACCOUNTS & APPROVALS
  // =========================================================================
  getPrincipals: async () => {
    const res = await apiClient.get('/auth/admin/principals/');
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },

  createPrincipal: async (payload) => {
    const res = await apiClient.post('/auth/admin/principals/', payload);
    return res.data;
  },

  getPendingPrincipals: async () => {
    const res = await apiClient.get('/auth/admin/approvals/principals/');
    return Array.isArray(res.data) ? res.data : res.data.results || [];
  },

  approvePrincipal: async (pk) => {
    const res = await apiClient.post(`/auth/admin/approvals/principals/${pk}/approve/`);
    return res.data;
  },

  rejectPrincipal: async (pk, rejectionReason = 'Application rejected by Institutional Admin.') => {
    const res = await apiClient.post(`/auth/admin/approvals/principals/${pk}/reject/`, {
      rejection_reason: rejectionReason,
    });
    return res.data;
  },

  // =========================================================================
  // ADMISSION BATCH & UG/PG SEMESTER GOVERNANCE
  // =========================================================================
  getBatches: async (params = {}) => {
    const queryParams = {};
    if (params?.level) queryParams.level = String(params.level).toUpperCase();
    if (params?.academic_level) queryParams.academic_level = String(params.academic_level).toUpperCase();
    const res = await apiClient.get('/academics/admin-batches/', { params: queryParams });
    return res.data;
  },

  getBatch: async (batchId, params = {}) => {
    const res = await apiClient.get(`/academics/admin-batches/${batchId}/`, { params });
    return res.data;
  },

  createBatch: async (payload = {}) => {
    const level = String(payload.level || payload.academic_level || 'UG').toUpperCase() === 'PG' ? 'PG' : 'UG';
    const semesterCount = Number(payload.semester_count) || (level === 'PG' ? 4 : 8);
    const res = await apiClient.post('/academics/admin-batches/create-batch/', {
      ...payload,
      level,
      academic_level: level,
      semester_count: semesterCount,
    });
    return res.data;
  },

  editBatch: async (batchId, payload = {}) => {
    const nextPayload = { ...payload };
    if (payload.level || payload.academic_level) {
      const level = String(payload.level || payload.academic_level).toUpperCase() === 'PG' ? 'PG' : 'UG';
      nextPayload.level = level;
      nextPayload.academic_level = level;
      if (!nextPayload.semester_count) {
        nextPayload.semester_count = level === 'PG' ? 4 : 8;
      }
    }
    const res = await apiClient.post(`/academics/admin-batches/${batchId}/edit-batch/`, nextPayload);
    return res.data;
  },

  toggleSemester: async (batchId, payload = {}) => {
    const nextPayload = { ...payload };
    if (payload.level || payload.academic_level) {
      const level = String(payload.level || payload.academic_level).toUpperCase() === 'PG' ? 'PG' : 'UG';
      nextPayload.level = level;
      nextPayload.academic_level = level;
    }
    const res = await apiClient.post(`/academics/admin-batches/${batchId}/toggle-semester/`, nextPayload);
    return res.data;
  },

  deleteSemesterPool: async (batchId, semesterNumber, params = {}) => {
    const nextPayload = {
      semester_number: semesterNumber,
    };
    if (params?.level || params?.academic_level) {
      const level = String(params.level || params.academic_level).toUpperCase() === 'PG' ? 'PG' : 'UG';
      nextPayload.level = level;
      nextPayload.academic_level = level;
    }
    const res = await apiClient.post(`/academics/admin-batches/${batchId}/delete-semester-pool/`, nextPayload);
    return res.data;
  },

  getBatchDeleteImpact: async (batchId, params = {}) => {
    const res = await apiClient.get(`/academics/admin-batches/${batchId}/delete-impact/`, { params });
    return res.data;
  },

  deleteBatch: async (batchId, payload = {}) => {
    const res = await apiClient.post(`/academics/admin-batches/${batchId}/delete-batch/`, payload);
    return res.data;
  },
};