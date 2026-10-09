import apiClient from './client';

export const adminService = {
  // GET /api/v1/auth/admin/approvals/principals/
  getPendingPrincipals: async () => {
    const res = await apiClient.get('/auth/admin/approvals/principals/');
    return Array.isArray(res.data) ? res.data : res.data.results || [];
  },

  // POST /api/v1/auth/admin/approvals/principals/<pk>/approve/
  approvePrincipal: async (pk) => {
    const res = await apiClient.post(`/auth/admin/approvals/principals/${pk}/approve/`);
    return res.data;
  },

  // POST /api/v1/auth/admin/approvals/principals/<pk>/reject/
  rejectPrincipal: async (pk, rejectionReason = 'Application rejected by Institutional Admin.') => {
    const res = await apiClient.post(`/auth/admin/approvals/principals/${pk}/reject/`, {
      rejection_reason: rejectionReason,
    });
    return res.data;
  },
};