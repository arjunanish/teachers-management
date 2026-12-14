import apiClient from './client';

export const studentService = {
  getDashboard: async () => {
    const res = await apiClient.get('/students/me/dashboard/');
    return res.data;
  },

  getAttendance: async () => {
    const res = await apiClient.get('/students/me/attendance/');
    return res.data;
  },

  getMarks: async () => {
    const res = await apiClient.get('/students/me/marks/');
    return res.data;
  },

  getCourseRegistration: async (semester = null) => {
    const res = await apiClient.get(
      '/students/me/course-registration/',
      semester ? { params: { semester } } : {}
    );
    return res.data;
  },

  submitCourseRegistration: async (payload) => {
    const res = await apiClient.post('/students/me/course-registration/', payload);
    return res.data;
  },

  getDepartmentPapers: async (params = {}) => {
    const res = await apiClient.get('/academics/department-papers/', { params });
    return res.data?.papers || res.data || [];
  },

  getProfile: async () => {
    const res = await apiClient.get('/students/me/profile/');
    return res.data;
  },

  updateProfile: async (payload) => {
    const res = await apiClient.patch('/students/me/profile/', payload);
    return res.data;
  },

  changePassword: async (payload) => {
    const res = await apiClient.post('/auth/change-password/', payload);
    return res.data;
  },

  uploadProfilePhoto: async (formData) => {
    const res = await apiClient.post('/students/me/profile/photo/', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data;
  },

  deleteProfilePhoto: async () => {
    const res = await apiClient.delete('/students/me/profile/photo/');
    return res.data;
  },

  getProgressReport: async () => {
    const res = await apiClient.get('/students/me/progress-report/');
    return res.data;
  },

  getDisciplinaryRecords: async () => {
    const res = await apiClient.get('/students/me/disciplinary/');
    return res.data;
  },

  getLectureNotesOptions: async (params = {}) => {
    const res = await apiClient.get('/faculty/notes/options/', { params });
    return res.data;
  },

  getLectureNotes: async (params = {}) => {
    const res = await apiClient.get('/faculty/notes/', { params });
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },

  getTimetable: async (params = {}) => {
    const res = await apiClient.get('/timetable/slots/', { params });
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },

  getTimetablePeriods: async (params = {}) => {
    const res = await apiClient.get('/timetable/periods/', { params });
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },

  getTimetableClassDetails: async (params = {}) => {
    const res = await apiClient.get('/timetable/slots/class-details/', { params });
    return res.data;
  },

  getNotices: async (params = {}) => {
    const res = await apiClient.get('/notifications/', { params });
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },

  markNoticeRead: async (id) => {
    const res = await apiClient.post(`/notifications/${id}/mark-read/`);
    return res.data;
  },

  markAllNoticesRead: async () => {
    const res = await apiClient.post('/notifications/mark-all-read/');
    return res.data;
  },
};

export default studentService;