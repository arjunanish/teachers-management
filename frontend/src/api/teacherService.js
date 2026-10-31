import apiClient from './client';

export const teacherService = {
  getDashboardSummary: async () => (await apiClient.get('/faculty/teacher-dashboard/')).data,
  getMyTimetable: async () => {
    const res = await apiClient.get("/timetable/slots/", { params: { mine: true } });
    return res.data;
  },
  getTimetableSlots: async (params = {}) => {
    const res = await apiClient.get('/timetable/slots/', { params });
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },
  getPeriods: async (params = {}) => {
    const res = await apiClient.get('/timetable/periods/', { params });
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },
  getAcademicYears: async () => {
    const res = await apiClient.get('/academics/academic-years/');
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },
    getSlotRoster: async (slotId, dateStr) => {
    const params = { slot_id: slotId };
    if (dateStr) params.date = dateStr;
    const res = await apiClient.get('/attendance/sessions/slot-roster/', { params });
    return res.data;
  },
  submitAttendance: async (payload) => {
    const res = await apiClient.post('/attendance/sessions/', payload);
    return res.data;
  },
  getMySubjectAssignments: async (...args) => {
    return teacherService.getMyAssignments(...args);
  },
  getMyAssignments: async () => {
    const res = await apiClient.get('/faculty/assignments/my_assignments/');
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },
  // Class Teacher Student Roster & Dossier
  getClassRoster: async () => {
    const res = await apiClient.get('/students/class-roster/');
    return res.data;
  },

  getStudentDossier: async (studentId) => {
    const res = await apiClient.get(`/students/${studentId}/dossier/`);
    return res.data;
  },
  // Attendance History & Edits
  getMyAttendanceHistory: async (params = {}) => {
    const res = await apiClient.get('/attendance/sessions/my-history/', { params });
    return res.data;
  },

  updateAttendanceSession: async (sessionId, payload) => {
    const res = await apiClient.patch(`/attendance/sessions/${sessionId}/`, payload);
    return res.data;
  },
  // Assessments & Marks
  getAssessments: async (params = {}) => {
    const res = await apiClient.get('/grading/assessments/', { params });
    return res.data;
  },

  createAssessment: async (payload) => {
    const res = await apiClient.post('/grading/assessments/', payload);
    return res.data;
  },

  getAssessmentSheet: async (assessmentId) => {
    const res = await apiClient.get(`/grading/assessments/${assessmentId}/marksheet/`);
    return res.data;
  },

  saveAssessmentMarks: async (payload) => {
    const assessmentId = payload.assessment_id;
    const marks = (payload.marks || []).map((m) => ({
      enrollment: m.enrollment ?? m.enrollment_id,
      marks_obtained: m.marks_obtained,
      is_absent: m.is_absent,
      remarks: m.remarks || ""
    }));
    const res = await apiClient.post(`/grading/assessments/${assessmentId}/submit-marks/`, { marks });
    if (payload.action === "SUBMIT") {
      const approvalRes = await apiClient.post(`/grading/assessments/${assessmentId}/submit-for-approval/`);
      return approvalRes.data;
    }
    return res.data;
  },

  getPendingApprovals: async () => {
    const res = await apiClient.get('/faculty/approvals/');
    return res.data;
  },

  actionApprovalRequest: async (requestId, payload) => {
    const res = await apiClient.post(`/faculty/approvals/${requestId}/action/`, payload);
    return res.data;
  },
  // Class Teacher Attendance
  getClassAttendanceRegister: async (params = {}) => {
    const res = await apiClient.get('/attendance/sessions/class-register/', { params });
    return res.data;
  },
  saveClassAttendance: async (payload) => {
    const res = await apiClient.post('/attendance/sessions/class-mark/', payload);
    return res.data;
  },
  // Course Registration Audit for Class Teacher (Image 4 & 5)
  getCourseRegistrationAudit: async () => {
    const res = await apiClient.get('/students/course-registration/class-audit/');
    return res.data;
  },
  // 1. Update Student Profile & Guardian Details
  updateStudentProfile: async (studentId, payload) => {
    const res = await apiClient.patch(`/students/profiles/${studentId}/teacher-update/`, payload);
    return res.data;
  },

  // 2. Class Teacher Elective Subject Allocation / Withdraw
  manageElectiveAllocation: async (payload) => {
    const res = await apiClient.post('/students/course-registration/teacher-allocate/', payload);
    return res.data;
  },

  // 3. Drop / Withdraw Student from Class Roster (Soft delete)
  withdrawStudentFromClass: async (payload) => {
    const res = await apiClient.post('/students/enrollments/withdraw-student/', payload);
    return res.data;
  },
  // Fetch registration options (Core/Electives from own dept, Minor/MDC from external depts)
  getRegistrationConfig: async (studentId, enrollmentId) => {
    const res = await apiClient.get('/students/course-registration/registration-config/', {
      params: { student_id: studentId, enrollment_id: enrollmentId }
    });
    return res.data;
  },

  // Save complete package (Core + Elective + Minors + MDC)
  saveCompleteRegistration: async (payload) => {
    const res = await apiClient.post('/students/course-registration/save-student-registration/', payload);
    return res.data;
  },
  // Fetch subject allocations assigned to the logged-in teacher
  getMySubjectAssignments: async () => {
    const res = await apiClient.get('/faculty/assignments/my-assignments/');
    return res.data;
  },
  getMySubjectAssignments: async (...args) => {
    return teacherService.getMyAssignments(...args);
  },
  getClassTimetable: async (params = {}) => {
    const res = await apiClient.get('/timetable/slots/', { params });
    return res.data?.results || res.data || [];
  },
  };