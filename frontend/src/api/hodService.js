import apiClient from './client';

export const hodService = {
  // ==========================================
  // 1. Dashboard Overview & Aggregates
  // ==========================================
  getDashboardSummary: async () => {
    try {
      const res = await apiClient.get('/faculty/dashboard-summary/');
      return res.data;
    } catch (err) {
      console.error('Failed to fetch dashboard summary:', err);
      return null;
    }
  },

  getTodayLateComers: async (date) => {
    try {
      const params = date ? { date } : {};
      const res = await apiClient.get('/attendance/sessions/late-comers/', { params });
      return Array.isArray(res.data) ? res.data : res.data?.results || [];
    } catch {
      return [];
    }
  },

  // ==========================================
  // 2. Approvals & Pending Registrations
  // ==========================================
  getPendingTeachers: async () => {
    const res = await apiClient.get('/faculty/pending/');
    return res.data?.results || res.data || [];
  },

  approveTeacher: async (id) => {
    const res = await apiClient.post(`/faculty/pending/${id}/approve/`);
    return res.data;
  },

  rejectTeacher: async (id, reason) => {
    const res = await apiClient.post(`/faculty/pending/${id}/reject/`, {
      rejection_reason: reason,
    });
    return res.data;
  },

  // ==========================================
  // 3. Faculty & Workload Management
  // ==========================================
  getFacultyProfiles: async (params = {}) => {
    const res = await apiClient.get('/faculty/teachers/', { params });
    return res.data?.results || res.data || [];
  },

  getFacultyDetail: async (id) => {
    const res = await apiClient.get(`/faculty/teachers/${id}/`);
    return res.data;
  },

  getFacultyAssignments: async (params = {}) => {
    const res = await apiClient.get('/faculty/assignments/', { params });
    return res.data?.results || res.data || [];
  },

  createAssignment: async (payload) => {
    const res = await apiClient.post('/faculty/assignments/', payload);
    return res.data;
  },

  updateAssignment: async (id, payload) => {
    const res = await apiClient.patch(`/faculty/assignments/${id}/`, payload);
    return res.data;
  },

  deactivateAssignment: async (id) => {
    const res = await apiClient.delete(`/faculty/assignments/${id}/`);
    return res.data;
  },

  assignClassTeacher: async (teacherId, academicClassId) => {
    const res = await apiClient.post('/faculty/hod/teachers/assign-class-teacher/', {
      teacher_id: teacherId,
      academic_class_id: academicClassId,
    });
    return res.data;
  },

  // ==========================================
  // 4. Academics, Classes & FYUGP Baskets
  // ==========================================
  getAcademicYears: async () => {
    const res = await apiClient.get('/academics/academic-years/');
    return res.data?.results || res.data || [];
  },

  getCourses: async () => {
    const res = await apiClient.get('/academics/courses/');
    return res.data?.results || res.data || [];
  },

  getClasses: async () => {
    const res = await apiClient.get('/academics/classes/');
    return res.data?.results || res.data || [];
  },

  getSubjects: async () => {
    const res = await apiClient.get('/academics/subjects/');
    return res.data?.results || res.data || [];
  },

  getCourseBaskets: async (params = {}) => {
    const res = await apiClient.get('/academics/course-baskets/', { params });
    return res.data?.results || res.data || [];
  },

  createCourseBasket: async (payload) => {
    const res = await apiClient.post('/academics/course-baskets/', payload);
    return res.data;
  },

  updateCourseBasket: async (id, payload) => {
    const res = await apiClient.patch(`/academics/course-baskets/${id}/`, payload);
    return res.data;
  },

  deactivateCourseBasket: async (id) => {
    const res = await apiClient.delete(`/academics/course-baskets/${id}/`);
    return res.data;
  },

  getCourseBasketItems: async (params = {}) => {
    const res = await apiClient.get('/academics/course-basket-items/', { params });
    return res.data?.results || res.data || [];
  },

  createCourseBasketItem: async (payload) => {
    const res = await apiClient.post('/academics/course-basket-items/', payload);
    return res.data;
  },

  updateCourseBasketItem: async (id, payload) => {
    const res = await apiClient.patch(`/academics/course-basket-items/${id}/`, payload);
    return res.data;
  },

  deactivateCourseBasketItem: async (id) => {
    const res = await apiClient.delete(`/academics/course-basket-items/${id}/`);
    return res.data;
  },

  getBasketPaperRegistrations: async (itemId) => {
    const res = await apiClient.get(`/academics/course-basket-items/${itemId}/registrations/`);
    return res.data?.results || res.data || [];
  },

  // ==========================================
  // 5. Students & Level 2 Detail Modules
  // ==========================================
  getStudents: async (params = {}) => {
    const res = await apiClient.get('/students/profiles/', { params });
    return res.data?.results || res.data || [];
  },

  getStudentsByClass: async (classId, params = {}) => {
    const res = await apiClient.get(`/students/enrollments/by-class/${classId}/`, { params });
    return res.data?.results || res.data || [];
  },

  getStudentModules: async (studentId) => {
    const res = await apiClient.get(`/students/hod/${studentId}/modules/`);
    return res.data;
  },

  getStudentAttendanceDetail: async (enrollmentId, params = {}) => {
    try {
      const res = await apiClient.get(`/attendance/student/${enrollmentId}/`, { params });
      return res.data;
    } catch {
      const res = await apiClient.get(`/students/enrollments/${enrollmentId}/`);
      return res.data;
    }
  },

  // ==========================================
  // 6. Announcements & Notifications
  // ==========================================
  getAnnouncements: async (params = {}) => {
    const res = await apiClient.get('/notifications/', { params });
    return res.data?.results || res.data || [];
  },

  createAnnouncement: async (payload) => {
    const res = await apiClient.post('/notifications/', payload);
    return res.data;
  },

  // ==========================================
  // 7. Faculty Leaves
  // ==========================================
  getFacultyLeaves: async (params = {}) => {
    try {
      const res = await apiClient.get('/faculty/leaves/', { params });
      return Array.isArray(res.data) ? res.data : res.data?.results || [];
    } catch {
      return [];
    }
  },

  // ==========================================
  // 8. Analytics
  // ==========================================
  getClassAttendanceAnalytics: async (classId) => {
    const res = await apiClient.get(`/analytics/attendance/class/${classId}/`);
    return res.data;
  },
};