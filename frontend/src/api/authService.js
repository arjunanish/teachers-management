import apiClient from './client';

export const authService = {
  // Public Registration Endpoints
  registerHOD: async (payload) => {
    const res = await apiClient.post('/auth/register/hod/', payload);
    return res.data;
  },

  registerTeacher: async (payload) => {
    const res = await apiClient.post('/auth/register/teacher/', payload);
    return res.data;
  },

  registerStudent: async (payload) => {
    const res = await apiClient.post('/auth/register/student/', payload);
    return res.data;
  },

  registerPrincipal: async (payload) => {
    const res = await apiClient.post('/auth/register/principal/', payload);
    return res.data;
  },

  // Auxiliary data for dropdowns during registration
  getDepartments: async () => {
    const res = await apiClient.get('/academics/subjects/'); // fallback lookup if public depts isn't standalone
    return res.data.results || res.data || [];
  },

  getClasses: async () => {
    const res = await apiClient.get('/academics/classes/');
    return res.data.results || res.data || [];
  },
};