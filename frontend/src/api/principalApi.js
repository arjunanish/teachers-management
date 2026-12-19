import principalService from './principalService';

// Compatibility facade delegating to canonical principalService methods
export const principalApi = {
  getDashboardSummary: (params = {}) => principalService.getDashboardSummary(params),
  getPendingApprovals: (params = {}) => principalService.getPendingApprovals(params),
  reviewApproval: (id, action, payload = {}) =>
    principalService.reviewApproval(id, action, payload),
  getTodayTimetable: (params = {}) => principalService.getTodayTimetable(params),
  getNotices: (params = {}) => principalService.getNotices(params),
};

export default principalApi;