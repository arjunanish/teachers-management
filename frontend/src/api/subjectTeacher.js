import apiClient from "./client";

const normalizeList = (data) => (Array.isArray(data) ? data : data?.results || []);

export const subjectTeacherService = {
  // Subject Teacher Dashboard summary, KPIs, assigned subjects, today's timetable & leaves
  getDashboardData: async () => {
    const res = await apiClient.get('/faculty/teachers/subject-teacher-dashboard/');
    return res.data;
  },

  // Teacher profile & role capabilities (is_class_teacher, assigned_subjects, etc.)
  getMyProfile: async () => {
    const res = await apiClient.get('/faculty/teachers/me/');
    return res.data;
  },

  updateMyProfile: async (payload) => {
    const isFormData = payload instanceof FormData;
    const headers = { 'X-Portal-Mode': 'FACULTY' };
    if (isFormData) {
      headers['Content-Type'] = 'multipart/form-data';
    }
    const res = await apiClient.patch('/faculty/teachers/me/', payload, { headers });
    return res.data;
  },

  changePassword: async (payload) => {
    const res = await apiClient.post('/auth/change-password/', payload);
    return res.data;
  },

  // Assigned subjects & classes for this teacher
  getMySubjectClasses: async () => {
    const res = await apiClient.get('/faculty/assignments/my-subject-classes/');
    return normalizeList(res.data);
  },

  // Subject workspace (roster + recent sessions)
  getSubjectWorkspace: async (assignmentId) => {
    const res = await apiClient.get(`/faculty/assignments/${assignmentId}/workspace/`);
    return res.data;
  },

  // Cascading Year -> Semester -> Subject options from HOD allocations
  getSubjectOptions: async (params = {}) => {
    const res = await apiClient.get('/attendance/sessions/subject-options/', {
      params: { scope: 'subject_teacher', ...params },
    });
    return res.data;
  },

  // Roster & existing records for a subject assignment / date / session / substitution
  getSubjectRoster: async ({ assignmentId, date, sessionId, periodNumber, substitutionId } = {}) => {
    const params = {};
    if (assignmentId) params.assignment_id = assignmentId;
    if (date) params.date = date;
    if (sessionId) params.session_id = sessionId;
    if (periodNumber) params.period_number = periodNumber;
    if (substitutionId) params.substitution_id = substitutionId;
    const res = await apiClient.get('/attendance/sessions/subject-roster/', { params });
    return res.data;
  },

  // Create new subject lecture attendance session
  createAttendanceSession: async (payload) => {
    const res = await apiClient.post('/attendance/sessions/', payload);
    return res.data;
  },

  // Update existing attendance session (within 24h or when unlocked by HOD)
  updateAttendanceSession: async (sessionId, payload) => {
    const res = await apiClient.patch(`/attendance/sessions/${sessionId}/`, payload);
    return res.data;
  },

  // HOD / Principal / Admin unlock for 24h-expired or locked session
  unlockAttendanceSession: async (sessionId) => {
    const res = await apiClient.post(`/attendance/sessions/${sessionId}/unlock/`);
    return res.data;
  },

  // Printable attendance sheet data
  getPrintSheet: async (sessionId) => {
    const res = await apiClient.get(`/attendance/sessions/${sessionId}/print-sheet/`);
    return res.data;
  },

  // Attendance sessions history & slot roster
  getAttendanceHistory: async (params = {}) => {
    const res = await apiClient.get('/attendance/sessions/my-history/', { params });
    return normalizeList(res.data);
  },

  getSlotRoster: async (slotId, date) => {
    const res = await apiClient.get('/attendance/sessions/slot-roster/', {
      params: { slot_id: slotId, date },
    });
    return res.data;
  },

  // My Classes Hub: Internal Marks
  getInternalMarks: async (assignmentId) => {
    try {
      const res = await apiClient.get('/marks/internal/', {
        params: { assignment_id: assignmentId },
      });
      return res.data;
    } catch (err) {
      if (err?.response?.status === 404) {
        return [];
      }
      throw err;
    }
  },

  saveInternalMarks: async (payload) => {
    const res = await apiClient.post('/marks/internal/bulk-save/', payload);
    return res.data;
  },

  clearInternalMarks: async (assignmentId) => {
    const res = await apiClient.post('/marks/internal/clear-all/', {
      assignment_id: assignmentId,
    });
    return res.data;
  },

  // My Classes Hub: Assignment Management
  getSubjectAssignments: async (assignmentId) => {
    const res = await apiClient.get('/academics/assignments/', {
      params: { assignment_id: assignmentId },
    });
    return normalizeList(res.data);
  },

  createSubjectAssignment: async (payload) => {
    const res = await apiClient.post('/academics/assignments/', payload);
    return res.data;
  },

  clearSubjectAssignment: async (assignmentId) => {
    const res = await apiClient.post('/academics/assignments/clear-all/', {
      assignment_id: assignmentId,
    });
    return res.data;
  },

  // My Classes Hub: Term Exam Results & University Practical (ESE)
  getTermResults: async (assignmentId) => {
    const res = await apiClient.get('/marks/term-results/', {
      params: { assignment_id: assignmentId },
    });
    return res.data;
  },

  saveTermResults: async (payload) => {
    const res = await apiClient.post('/marks/term-results/bulk-save/', payload);
    return res.data;
  },

  clearTermResults: async (payload) => {
    const res = await apiClient.post('/marks/term-results/clear-all/', payload);
    return res.data;
  },

  // My Classes Hub: Course Notes & Materials
  getCourseNotesOptions: async (params = {}) => {
    const res = await apiClient.get('/faculty/notes/options/', { params });
    return res.data;
  },

  getCourseNotes: async (assignmentId) => {
    const res = await apiClient.get('/faculty/notes/', {
      params: { assignment_id: assignmentId, scope: 'subject_teacher' },
    });
    return normalizeList(res.data);
  },

  uploadCourseNote: async (formData) => {
    const res = await apiClient.post('/faculty/notes/', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data;
  },

  deleteCourseNote: async (noteId) => {
    const res = await apiClient.delete(`/faculty/notes/${noteId}/`);
    return res.data;
  },

  // Leave Management & Substitution Arrangement (Faculty)
  getLeaveBalance: async () => {
    try {
      const res = await apiClient.get('/faculty/leaves/my-balance/');
      return res.data;
    } catch (err) {
      if (err?.response?.status === 404) return null;
      throw err;
    }
  },

  getLeaveHistory: async (params = {}) => {
    try {
      const res = await apiClient.get('/faculty/leaves/my-requests/', { params });
      return normalizeList(res.data);
    } catch (err) {
      if (err?.response?.status === 404) return [];
      throw err;
    }
  },

  getLeavePeriodsForRange: async ({
    from_date,
    to_date,
    duration_type = 'FULL_DAY',
    half_day_session = '',
    start_time = '',
    end_time = '',
  }) => {
    try {
      const params = { from_date, to_date, duration_type };
      if (duration_type === 'HALF_DAY') {
        if (half_day_session) params.half_day_session = half_day_session;
        if (start_time) params.start_time = start_time;
        if (end_time) params.end_time = end_time;
      }
      const res = await apiClient.get('/faculty/leaves/affected-periods/', { params });
      return res.data;
    } catch (err) {
      if (err?.response?.status === 404) return { periods: [], other_departments: [] };
      throw err;
    }
  },

  getCrossDepartmentFreeTeachers: async ({ date, period, department_id, leave_request_id }) => {
    const params = { date, period };
    if (department_id) params.department_id = department_id;
    if (leave_request_id) params.leave_request_id = leave_request_id;
    const res = await apiClient.get('/faculty/leaves/cross-department-teachers/', { params });
    return res.data;
  },

  submitLeaveRequest: async (payload) => {
    const res = await apiClient.post('/faculty/leaves/', payload);
    return res.data;
  },

  // Leave Approvals (HOD & Principal)
  getHodLeaveRequests: async (filterOrStatus = '') => {
    const params =
      typeof filterOrStatus === 'string'
        ? filterOrStatus
          ? { status: filterOrStatus }
          : {}
        : { ...(filterOrStatus || {}) };
    const res = await apiClient.get('/faculty/leaves/hod-requests/', { params });
    return normalizeList(res.data);
  },

  getHodLeaveSummary: async (params = {}) => {
    const res = await apiClient.get('/faculty/leaves/hod-summary/', { params });
    return res.data;
  },

  getLeaveQuotas: async () => {
    const res = await apiClient.get('/faculty/leaves/quotas/');
    return normalizeList(res.data);
  },

  saveLeaveQuotas: async (quotas) => {
    const res = await apiClient.post('/faculty/leaves/quotas/', { quotas });
    return res.data;
  },

  hodReviewLeave: async (leaveId, decision) => {
    const res = await apiClient.post(`/faculty/leaves/${leaveId}/hod-approve/`, {
      decision,
    });
    return res.data;
  },

  updateLeaveSubstitutions: async (leaveId, substitutions) => {
    const res = await apiClient.post(`/faculty/leaves/${leaveId}/substitutions/`, {
      substitutions,
    });
    return res.data;
  },

  getSubstitutions: async (params = {}) => {
    const res = await apiClient.get('/faculty/substitutions/', { params });
    return res.data;
  },

  getPrincipalLeaveRequests: async (statusOrParams = '') => {
    const params =
      statusOrParams && typeof statusOrParams === 'object'
        ? { ...statusOrParams }
        : statusOrParams
        ? { status: statusOrParams }
        : {};
    const res = await apiClient.get('/faculty/leaves/principal-requests/', { params });
    return normalizeList(res.data);
  },

  principalReviewLeave: async (leaveId, decision) => {
    const res = await apiClient.post(`/faculty/leaves/${leaveId}/principal-approve/`, {
      decision,
    });
    return res.data;
  },

  // Timetable (Strictly scoped to logged-in teacher)
  getMyTimetable: async (params = {}) => {
    const res = await apiClient.get('/timetable/slots/', {
      params: { mine: true, scope: 'subject_teacher', ...params },
    });
    return normalizeList(res.data);
  },

  getTimetablePeriods: async (params = {}) => {
    const res = await apiClient.get('/timetable/periods/', { params });
    return normalizeList(res.data);
  },

  getTimetableClassDetails: async (params = {}) => {
    const res = await apiClient.get('/timetable/slots/class-details/', {
      params: { scope: 'subject_teacher', ...params },
    });
    return res.data;
  },

  // Notices / Announcements
  getNotices: async (params = {}) => {
    const res = await apiClient.get('/notifications/', { params });
    return normalizeList(res.data);
  },

  getNoticeTargetingOptions: async () => {
    const res = await apiClient.get('/notifications/targeting-options/');
    return res.data;
  },

  getNoticeClassStudents: async (classId, semesterNumber = '') => {
    const params = { class_id: classId };
    if (semesterNumber) params.semester_number = semesterNumber;
    const res = await apiClient.get('/notifications/class-students/', { params });
    return res.data;
  },

  createNotice: async (payload) => {
    const res = await apiClient.post('/notifications/create-notice/', payload);
    return res.data;
  },

  updateNotice: async (id, payload) => {
    const res = await apiClient.patch(`/notifications/${id}/`, payload);
    return res.data;
  },

  deleteNotice: async (id) => {
    const res = await apiClient.delete(`/notifications/${id}/`);
    return res.data;
  },

  togglePinNotice: async (id) => {
    const res = await apiClient.patch(`/notifications/${id}/toggle-pin/`);
    return res.data;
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

export default subjectTeacherService;