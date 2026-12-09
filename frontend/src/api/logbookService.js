import apiClient from './client';

export const logbookService = {
  getLogBookEntries: async (params = {}) => {
    const res = await apiClient.get('/attendance/logbook/', { params });
    return res.data;
  },

  updateLogBookEntry: async (entryId, payload, params = {}) => {
    const res = await apiClient.patch(`/attendance/logbook/${entryId}/`, payload, { params });
    return res.data;
  },
};

export default logbookService;
