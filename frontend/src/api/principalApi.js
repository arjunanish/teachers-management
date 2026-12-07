import apiClient from './client';

export const principalApi = {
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
};

export default principalApi;