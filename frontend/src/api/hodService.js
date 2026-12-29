import apiClient from './client'; // Change to './apiClient' if your file is named apiClient.js
export { apiClient };


export const manualCreateSubject = async (payload) => {
  const formattedPayload = {
    semester: String(payload.semester || '').trim(),
    year_of_study: String(payload.year_of_study || '').trim(),
    admission_batch: String(payload.admission_batch || '').trim(),
    curriculum_scheme: String(payload.curriculum_scheme || '2025 scheme').trim(),
    subject_type: String(payload.subject_type || 'Core').trim(),
    name: String(payload.name || '').trim(),
    code: String(payload.code || '').trim().toUpperCase(),
    credits: parseInt(payload.credits, 10) || 4,
    ...(payload.items && Array.isArray(payload.items) ? { items: payload.items } : {}),
    ...(payload.course_id ? { course_id: payload.course_id } : {}),
    ...(payload.stream ? { stream: payload.stream } : {})
  };
  const res = await apiClient.post('/academics/course-baskets/manual-create-subject/', formattedPayload);
  return res.data;
};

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
  getFacultyProfiles: async (params = {}, options = {}) => {
    const res = await apiClient.get('/faculty/teachers/', {
      params,
      timeout: options.timeout ?? 30000,
    });
    return res.data?.results || res.data || [];
  },

  getCrossDepartmentFaculty: async (params = {}) => {
    const res = await apiClient.get('/faculty/teachers/cross-department/', { params });
    return res.data?.results || res.data || [];
  },

  getDepartmentsList: async () => {
    const res = await apiClient.get('/faculty/teachers/departments-list/');
    return res.data || [];
  },

  getFacultyDetail: async (id) => {
    const res = await apiClient.get(`/faculty/teachers/${id}/`);
    return res.data;
  },

  getFacultyDirectoryStats: async (params = {}, options = {}) => {
    const res = await apiClient.get('/faculty/teachers/directory-stats/', {
      params,
      timeout: options.timeout ?? 30000,
    });
    return res.data;
  },

  updateFacultyProfile: async (id, payload = {}) => {
    const { id: _id, ...rest } = payload || {};
    const cleanPayload = Object.fromEntries(
      Object.entries(rest)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => {
          if (key === 'user' && value && typeof value === 'object') {
            return [
              key,
              Object.fromEntries(
                Object.entries(value).filter(([, nestedVal]) => nestedVal !== undefined)
              ),
            ];
          }
          return [key, value];
        })
    );
    const res = await apiClient.patch(`/faculty/teachers/${id}/`, cleanPayload);
    return res.data;
  },

  deleteFacultyProfile: async (id) => {
    const res = await apiClient.delete(`/faculty/teachers/${id}/`);
    return res.data;
  },

  addFacultyDirect: async (payload) => {
    const res = await apiClient.post('/faculty/hod/teachers/add-faculty/', payload);
    return res.data;
  },

  getFacultyWorkloadDetail: async (teacherId, params = {}) => {
    const res = await apiClient.get(`/faculty/teachers/${teacherId}/workload/`, { params });
    return res.data;
  },

  getHodLeaveWorkloadSummary: async (params = {}) => {
    const res = await apiClient.get('/faculty/leaves/hod-summary/', { params });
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

  assignTeacherClassTeacher: async (teacherId, academicClassId) => {
    const res = await apiClient.post('/faculty/hod/teachers/assign-class-teacher/', {
      teacher_id: teacherId,
      academic_class_id: academicClassId,
    });
    return res.data;
  },

  // ==========================================
  // 4. Academics, Classes & FYUGP Baskets
  // ==========================================
  getDepartments: async () => {
    const res = await apiClient.get('/academics/departments/');
    return res.data?.results || res.data || [];
  },

  getAcademicYears: async () => {
    const res = await apiClient.get('/academics/academic-years/');
    return res.data?.results || res.data || [];
  },

  createAcademicYear: async (payload) => {
    const res = await apiClient.post('/academics/academic-years/', payload);
    return res.data;
  },

  getCourses: async () => {
    const res = await apiClient.get('/academics/courses/');
    return res.data?.results || res.data || [];
  },

  getClasses: async (params = {}) => {
    const res = await apiClient.get('/academics/classes/', { params });
    return res.data?.results || res.data || [];
  },

  createClass: async (payload) => {
    const res = await apiClient.post('/academics/classes/', payload);
    return res.data;
  },

  getSubjects: async (params = {}) => {
    const res = await apiClient.get('/academics/subjects/', { params });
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

  deleteCourseBasketItem: async (id) => {
    const res = await apiClient.delete(`/academics/course-basket-items/${id}/`);
    return res.data;
  },

  getBasketPaperRegistrations: async (itemId) => {
    const res = await apiClient.get(`/academics/course-basket-items/${itemId}/registrations/`);
    return res.data?.results || res.data || [];
  },

  // ==========================================
  // 5. Students & Level 2 Detail Modules (Live API)
  // ==========================================
  getStudents: async (params = {}) => {
    const res = await apiClient.get('/students/class-roster/', { params });
    return res.data?.results || res.data?.students || res.data || [];
  },

  // FIXED: Pointed to live /students/class-roster/ with query param
  getStudentsByClass: async (classId, params = {}) => {
    const res = await apiClient.get('/students/class-roster/', { 
      params: { class_id: classId, ...params } 
    });
    return res.data?.results || res.data?.students || res.data || [];
  },

  getStudentModules: async (studentId) => {
    const res = await apiClient.get(`/students/hod/${studentId}/modules/`);
    return res.data;
  },

  getInterDepartmentalStudents: async (params = {}) => {
    const res = await apiClient.get('/students/inter-departmental/', { params });
    return res.data;
  },

  getExternalOutgoingStudents: async (params = {}) => {
    const res = await apiClient.get('/students/external-outgoing/', { params });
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

  updateStudentProfile: async (studentId, payload) => {
    const res = await apiClient.patch(`/students/profiles/${studentId}/teacher-update/`, payload);
    return res.data;
  },

  // ==========================================
  // 6. Notes & Learning Materials
  // ==========================================
  getSubjectNotesFeed: async (params = {}) => {
    try {
      const res = await apiClient.get('/faculty/notes/', { params });
      return Array.isArray(res.data) ? res.data : res.data?.results || [];
    } catch {
      return [];
    }
  },

  // ==========================================
  // 7. Announcements & Notifications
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
  // 8. Faculty Leaves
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
  // 9. Analytics
  // ==========================================
  getClassAttendanceAnalytics: async (classId) => {
    const res = await apiClient.get(`/analytics/attendance/class/${classId}/`);
    return res.data;
  },

  // ==========================================
  // 10. Timetable Module (Deduplicated & Cleaned)
  // ==========================================
  getTimetableConfig: async (params = {}) => {
    const res = await apiClient.get('/timetable/slots/hod-config/', { params });
    return res.data;
  },

  getPeriods: async (params = {}) => {
    const res = await apiClient.get('/timetable/periods/', { params });
    return res.data?.results || res.data || [];
  },

  getClassrooms: async (params = {}) => {
    const res = await apiClient.get('/timetable/classrooms/', { params });
    return res.data?.results || res.data || [];
  },

  getTimetableSlots: async (params = {}) => {
    const res = await apiClient.get('/timetable/slots/', { params });
    return res.data?.results || res.data || [];
  },

  createTimetableSlot: async (data) => {
    const res = await apiClient.post('/timetable/slots/', data);
    return res.data;
  },

  updateTimetableSlot: async (id, data) => {
    const res = await apiClient.put(`/timetable/slots/${id}/`, data);
    return res.data;
  },

  deleteTimetableSlot: async (id) => {
    const res = await apiClient.delete(`/timetable/slots/${id}/`);
    return res.data;
  },

  checkTimetableConflict: async (data) => {
    const res = await apiClient.post('/timetable/slots/check-conflict/', data);
    return res.data;
  },

  // ==========================================
  // 11. Department Setup
  // ==========================================
  getDepartmentCode: async () => {
    const response = await apiClient.get('/faculty/department-code/');
    return response.data;
  },

  updateDepartmentCode: async (code) => {
    const response = await apiClient.post('/faculty/department-code/', { code });
    return response.data;
  },

  // ==========================================
  // 12. College Basket & Subject Allocation
  // ==========================================
  getSavedStructure: async (params = {}) => {
    const res = await apiClient.get('/academics/course-baskets/saved-structure/', { params });
    return res.data;
  },

  getBasketByContext: async (classIdOrParams, semester = null, scheme = null) => {
    let params = {};
    if (typeof classIdOrParams === 'object' && classIdOrParams !== null) {
      params = classIdOrParams;
    } else {
      params = { academic_class_id: classIdOrParams, semester };
      if (scheme) params.scheme = scheme;
    }
    const res = await apiClient.get('/academics/course-baskets/by-context/', { params });
    return res.data;
  },

  manualCreateSubject,

  createSubject: async (payload) => {
    const res = await apiClient.post('/academics/subjects/', payload);
    return res.data;
  },

  saveCourseBasket: async (payload) => {
    if (payload.id) {
      const res = await apiClient.put(`/academics/course-baskets/${payload.id}/`, payload);
      return res.data;
    }
    const res = await apiClient.post('/academics/course-baskets/', payload);
    return res.data;
  },

  saveBasket: async (payload) => {
    if (payload.id) {
      const res = await apiClient.put(`/academics/course-baskets/${payload.id}/`, payload);
      return res.data;
    }
    const res = await apiClient.post('/academics/course-baskets/', payload);
    return res.data;
  },

  addSubjectToBasket: async (basketId, subjectId, paperType = 'CORE') => {
    const res = await apiClient.post('/academics/course-basket-items/', {
      course_basket: basketId,
      subject: subjectId,
      paper_type: paperType,
      is_active: true
    });
    return res.data;
  },

  checkExistingAllocations: async (academicClassId, basketId = null) => {
    const params = { academic_class_id: academicClassId };
    if (basketId) params.basket_id = basketId;
    const res = await apiClient.get('/academics/subject-allocations/check-existing/', { params });
    return res.data;
  },

  saveBulkAllocations: async (payload) => {
    const res = await apiClient.post('/academics/subject-allocations/bulk-save/', payload);
    return res.data;
  },

  routeAllocationApproval: async (payload) => {
    const res = await apiClient.post('/academics/subject-allocations/route-approval/', payload);
    return res.data;
  },

  getAllAllocations: async (params = {}) => {
    const res = await apiClient.get('/academics/subject-allocations/all-allocations/', { params });
    return res.data || [];
  },

  removeSubjectAssignment: async (payload) => {
    const res = await apiClient.post('/academics/course-baskets/remove-assignment/', payload);
    return res.data;
  },

  resetAllocation: async (payload) => {
    const res = await apiClient.post('/academics/subject-allocations/reset-allocation/', payload);
    return res.data;
  },
  // Fetch Course Basket by Context
  getCourseBasketByContext: async (params) => {
    const res = await apiClient.get('/academics/course-baskets/by-context/', { params });
    return res.data;
  },

  saveCommonSubjects: async (payload) => {
    if (!payload?.course_basket_id) {
      throw new Error('course_basket_id is required to save common subjects.');
    }
    const res = await apiClient.post(
      `/academics/course-baskets/${payload.course_basket_id}/common-subjects/`,
      payload
    );
    return res.data;
  },

  // Update period timings
  updatePeriodTimings: async (timings) => {
    const res = await apiClient.post('/timetable/periods/bulk-update-timings/', { timings });
    return res.data;
  },
  getStudentSemesterResults: async (studentId, semester) => {
    const res = await apiClient.get(`/students/results/${studentId}/`, {
      params: { semester }
    });
    return res.data;
  },
  // Fetch student course registration configuration and subjects for a semester
  getRegistrationConfig: async (params) => {
    const res = await apiClient.get('/students/course-registration/registration-config/', { params });
    return res.data;
  },

  // Atomically save or replace student course registration (HOD)
  saveStudentRegistration: async (payload) => {
    const res = await apiClient.post('/students/course-registration/save-student-registration/', payload);
    return res.data;
  },
  // Scoped Course Notes Options & List (HOD Read-Only)
  getHodNotesOptions: async (params = {}) => {
    const res = await apiClient.get('/faculty/notes/options/', {
      params: { scope: 'hod', ...params },
    });
    return res.data;
  },

  getSubjectNotes: async (params = {}) => {
    const res = await apiClient.get('/faculty/notes/', {
      params: { scope: 'hod', ...params },
    });
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },
  getDisciplinaryRecords: async (params = {}) => {
    const res = await apiClient.get('/students/disciplinary/', { params });
    return res.data;
  },

  createDisciplinaryRecord: async (payload) => {
    const res = await apiClient.post('/students/disciplinary/', payload);
    return res.data;
  },
  // Class Teacher Assignment APIs
  getClassTeacherAssignments: (params = {}) => {
    return apiClient.get('/faculty/class-teacher-assignments/', { params });
  },

  assignClassTeacher: async (academicClassId, facultyId, extraPayload = {}) => {
    const res = await apiClient.post('/faculty/class-teacher-assignments/', {
      academic_class_id: academicClassId,
      faculty_id: facultyId,
      ...(typeof extraPayload === 'object' && extraPayload !== null ? extraPayload : {}),
    });
    return res.data;
  },

  // College Basket Management APIs
  getCollegeCatalogue: async (params = {}) => {
    const res = await apiClient.get('/academics/course-baskets/college-catalogue/', { params });
    return res.data || [];
  },

  deleteSemesterBasket: async (basketId) => {
    const res = await apiClient.delete(`/academics/course-baskets/${basketId}/delete-semester-basket/`);
    return res.data;
  },

  updateCollegeCatalogueItem: async (basketItemId, payload) => {
    if (!basketItemId) {
      throw new Error('Missing basket item ID.');
    }
    const res = await apiClient.patch(
      `/academics/course-basket-items/${basketItemId}/update-subject/`,
      payload
    );
    return res.data;
  },

  removeSubjectFromBasket: async (basketItemId) => {
    if (!basketItemId) {
      throw new Error('Missing basket item ID.');
    }
    try {
      const res = await apiClient.delete(`/academics/course-basket-items/${basketItemId}/`);
      return res.data || { detail: 'Subject removed.' };
    } catch (err) {
      // Treat 404 as already removed so stale UI rows can sync cleanly without retry storms
      if (err?.response?.status === 404) {
        return {
          already_removed: true,
          not_found: true,
          detail: err.response?.data?.detail || 'Course item was already removed.',
        };
      }
      throw err;
    }
  },
  // Cross-Department Faculty Requests
  getCrossDeptFacultyRequests: async () => {
    const res = await apiClient.get('/faculty/approvals/cross-department/');
    return res.data || [];
  },

  actionCrossDeptFacultyRequest: async (assignmentId, action, typeKey = null) => {
    // action: 'APPROVE' or 'REJECT'
    const payload = { action };
    if (typeKey) payload.type_key = typeKey;
    const res = await apiClient.post(`/faculty/approvals/${assignmentId}/action-cross-department/`, payload);
    return res.data;
  },
  // Admin-Enabled Batches & Semesters for HOD Governance
  getHodEnabledGovernance: async (params = {}) => {
    try {
      const res = await apiClient.get('/academics/course-baskets/hod-enabled-governance/', { params });
      return Array.isArray(res.data?.batches) ? res.data.batches : [];
    } catch {
      return [];
    }
  },
  // Student count helper for Class Teacher Assignment via existing class roster endpoint
  getClassTeacherStudentCounts: async (params = {}) => {
    const res = await hodService.getStudents(params);
    return Array.isArray(res) ? res : res?.results || res?.students || [];
  },

  // Period Attendance Sessions & 24h Lock / Unlock Governance
  getDepartmentAttendanceSessions: async (params = {}) => {
    const res = await apiClient.get('/attendance/sessions/department-sessions/', { params });
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },

  unlockAttendanceSession: async (sessionId) => {
    const res = await apiClient.post(`/attendance/sessions/${sessionId}/unlock/`);
    return res.data;
  },

  lockAttendanceSession: async (sessionId) => {
    const res = await apiClient.patch(`/attendance/sessions/${sessionId}/lock/`);
    return res.data;
  },

  // HOD Calendar-Wise Daily Attendance & Class Teacher Marking Status
  getDailyAttendanceSession: async (params = {}) => {
    const res = await apiClient.get('/attendance/daily-session/', { params });
    return res.data;
  },

  markDailyAttendanceSession: async (payload) => {
    const res = await apiClient.post('/attendance/daily-session/mark/', payload);
    return res.data;
  },

  // HOD Semester & Calendar Subject-Wise Attendance
  getHodSubjectOptions: async (params = {}) => {
    const res = await apiClient.get('/attendance/sessions/subject-options/', {
      params: { scope: 'hod_subject', ...params },
    });
    return res.data;
  },

  getHodSubjectAttendance: async (params = {}) => {
    const res = await apiClient.get('/attendance/sessions/hod-subject-attendance/', { params });
    return res.data;
  },

  getHodPeriodAttendance: async (params = {}) => {
    const res = await apiClient.get('/attendance/sessions/hod-period-attendance/', { params });
    return res.data;
  },

  createSubjectAttendanceSession: async (payload) => {
    const res = await apiClient.post('/attendance/sessions/', payload);
    return res.data;
  },

  updateSubjectAttendanceSession: async (sessionId, payload) => {
    const res = await apiClient.patch(`/attendance/sessions/${sessionId}/`, payload);
    return res.data;
  },
  
};

export default hodService;