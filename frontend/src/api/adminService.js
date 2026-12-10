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
  // ADMISSION BATCH & FYUGP SEMESTER GOVERNANCE
  // =========================================================================
  getBatches: async () => {
    const res = await apiClient.get('/academics/admin-batches/');
    return res.data;
  },

  createBatch: async (payload) => {
    const res = await apiClient.post('/academics/admin-batches/create-batch/', payload);
    return res.data;
  },

  editBatch: async (batchId, payload) => {
    const res = await apiClient.post(`/academics/admin-batches/${batchId}/edit-batch/`, payload);
    return res.data;
  },

  toggleSemester: async (batchId, payload) => {
    const res = await apiClient.post(`/academics/admin-batches/${batchId}/toggle-semester/`, payload);
    return res.data;
  },

  deleteSemesterPool: async (batchId, semesterNumber) => {
    const res = await apiClient.post(`/academics/admin-batches/${batchId}/delete-semester-pool/`, {
      semester_number: semesterNumber,
    });
    return res.data;
  },

  getBatchDeleteImpact: async (batchId) => {
    const res = await apiClient.get(`/academics/admin-batches/${batchId}/delete-impact/`);
    return res.data;
  },

  deleteBatch: async (batchId) => {
    const res = await apiClient.post(`/academics/admin-batches/${batchId}/delete-batch/`, {});
    return res.data;
  },
};