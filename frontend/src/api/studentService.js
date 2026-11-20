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

  getCourseRegistration: async () => {
    const res = await apiClient.get('/students/me/course-registration/');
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

  getLectureNotes: async (params = {}) => {
    const res = await apiClient.get('/faculty/notes/', { params });
    return res.data;
  },
};

export default studentService;