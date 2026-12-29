import apiClient from './client';

export const teacherService = {
  getDashboardSummary: async () => (await apiClient.get('/faculty/teacher-dashboard/')).data,

  getMyTimetable: async () => {
    const res = await apiClient.get('/timetable/slots/', { params: { mine: true } });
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

  getMyAssignments: async () => {
    const res = await apiClient.get('/faculty/assignments/my_assignments/');
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },

  getMySubjectAssignments: async () => {
    const res = await apiClient.get('/faculty/assignments/my_assignments/');
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },

  getClassSubjectOptions: async (params = {}) => {
    const res = await apiClient.get('/attendance/sessions/subject-options/', {
      params: { scope: 'class_teacher', ...params },
    });
    return res.data;
  },

  getSubjectRoster: async ({ assignmentId, date, sessionId, periodNumber } = {}) => {
    const params = {};
    if (assignmentId) params.assignment_id = assignmentId;
    if (date) params.date = date;
    if (sessionId) params.session_id = sessionId;
    if (periodNumber) params.period_number = periodNumber;
    const res = await apiClient.get('/attendance/sessions/subject-roster/', { params });
    return res.data;
  },

  // Class Teacher Student Roster & Dossier
  getClassRoster: async (params = {}) => {
    const res = await apiClient.get('/students/class-roster/', { params });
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
      remarks: m.remarks || '',
    }));
    const res = await apiClient.post(`/grading/assessments/${assessmentId}/submit-marks/`, { marks });
    if (payload.action === 'SUBMIT') {
      const approvalRes = await apiClient.post(`/grading/assessments/${assessmentId}/submit-for-approval/`);
      return approvalRes.data;
    }
    return res.data;
  },

  // Approvals & Leave Requests
  getPendingApprovals: async () => {
    const res = await apiClient.get('/faculty/approvals/');
    return res.data;
  },

  actionApprovalRequest: async (requestId, payload) => {
    const res = await apiClient.post(`/faculty/approvals/${requestId}/action/`, payload);
    return res.data;
  },

  // Class Teacher Attendance (Register & Legacy Mark)
  getClassAttendanceRegister: async (params = {}) => {
    const res = await apiClient.get('/attendance/sessions/class-register/', { params });
    return res.data;
  },

  saveClassAttendance: async (payload) => {
    const res = await apiClient.post('/attendance/sessions/class-mark/', payload);
    return res.data;
  },

  // Dedicated Daily Class Attendance (Independent of Subjects)
  getDailyAttendanceSession: async (params = {}) => {
    const res = await apiClient.get('/attendance/daily-session/', { params });
    return res.data;
  },

  markDailyAttendanceSession: async (payload) => {
    const res = await apiClient.post('/attendance/daily-session/mark/', payload);
    return res.data;
  },

  // Course Registration Audit for Class Teacher
  getCourseRegistrationAudit: async (params = {}) => {
    const res = await apiClient.get('/students/course-registration/class-audit/', { params });
    return res.data;
  },

  addStudent: async (payload) => {
    const res = await apiClient.post('/students/class-teacher/add-student/', payload);
    return res.data;
  },

  updateStudentProfile: async (studentId, payload) => {
    const res = await apiClient.patch(`/students/profiles/${studentId}/teacher-update/`, payload);
    return res.data;
  },

  manageElectiveAllocation: async (payload) => {
    const res = await apiClient.post('/students/course-registration/teacher-allocate/', payload);
    return res.data;
  },

  withdrawStudentFromClass: async (payload) => {
    const res = await apiClient.post('/students/enrollments/withdraw-student/', payload);
    return res.data;
  },

  deleteStudentPermanently: async (studentId, enrollmentId = null) => {
    const res = await apiClient.delete(`/faculty/students/${studentId}/delete/`, {
      data: { student_id: studentId, enrollment_id: enrollmentId },
    });
    return res.data;
  },

  getRegistrationConfig: async (studentId, enrollmentId, semester, classId) => {
    const params = { student_id: studentId, enrollment_id: enrollmentId };
    if (semester) params.semester = semester;
    if (classId) params.academic_class_id = classId;
    const res = await apiClient.get('/students/course-registration/registration-config/', {
      params,
    });
    return res.data;
  },

  saveCompleteRegistration: async (payload) => {
    const res = await apiClient.post('/students/course-registration/save-student-registration/', payload);
    return res.data;
  },

  getClassTimetable: async (params = {}) => {
    const res = await apiClient.get('/timetable/slots/', { params });
    return res.data?.results || res.data || [];
  },

  getTimetableClassDetails: async (params = {}) => {
    const res = await apiClient.get('/timetable/slots/class-details/', { params });
    return res.data;
  },

  getDepartmentPapers: async (params = {}) => {
    const res = await apiClient.get('/academics/department-papers/', { params });
    return res.data?.papers || res.data || [];
  },

  // Faculty Profile (GET & PATCH)
  getMyProfile: async () => {
    const res = await apiClient.get('/faculty/teachers/me/');
    return res.data;
  },

  updateMyProfile: async (payload, isMultipart = false) => {
    const config = isMultipart
      ? { headers: { 'Content-Type': 'multipart/form-data' } }
      : {};
    const res = await apiClient.patch('/faculty/teachers/me/', payload, config);
    return res.data;
  },

  // Class Teacher Scoped Course Notes (Read-Only)
  getClassNotesOptions: async (params = {}) => {
    const res = await apiClient.get('/faculty/notes/options/', {
      params: { scope: 'class_teacher', ...params },
    });
    return res.data;
  },

  getClassNotes: async (params = {}) => {
    const res = await apiClient.get('/faculty/notes/', {
      params: { scope: 'class_teacher', ...params },
    });
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },
  // Append or include these methods inside teacherService in src/api/teacherService.js:

  getAdminEnabledGovernance: async (params = {}) => {
    const res = await apiClient.get('/academics/course-baskets/hod-enabled-governance/', { params });
    return Array.isArray(res.data?.batches) ? res.data.batches : (Array.isArray(res.data) ? res.data : res.data?.results || []);
  },

  getClassTeacherAssignments: async (params = {}) => {
    const res = await apiClient.get('/faculty/class-teacher-assignments/', { params });
    return Array.isArray(res.data) ? res.data : res.data?.results || [];
  },

  saveClassTeacherAssignment: async (payload) => {
    const res = await apiClient.post('/faculty/class-teacher-assignments/', payload);
    return res.data;
  },

  // Class Join Code & Student Management
  getClassJoinCode: async (params = {}) => {
    try {
      const res = await apiClient.get('/faculty/class/join-code/', { params });
      return res.data;
    } catch (err) {
      if (err?.response?.status === 404) {
        return null;
      }
      throw err;
    }
  },
  regenerateClassJoinCode: async (payload = {}) => {
    try {
      const res = await apiClient.post('/faculty/class/regenerate-join-code/', payload);
      return res.data;
    } catch (err) {
      if (err?.response?.status === 404) {
        return null;
      }
      throw err;
    }
  },
  getStudentOfficialDetails: async (studentId) =>
    (await apiClient.get(`/faculty/students/${studentId}/official-details/`)).data,
  updateStudentOfficialDetails: async (studentId, payload) =>
    (await apiClient.post(`/faculty/students/${studentId}/official-details/`, payload)).data,
  getHistoricalMarks: async (studentId) =>
    (await apiClient.get(`/faculty/students/${studentId}/historical-marks/`)).data,
  saveHistoricalMarks: async (studentId, payload) =>
    (await apiClient.post(`/faculty/students/${studentId}/historical-marks/`, payload)).data,
};