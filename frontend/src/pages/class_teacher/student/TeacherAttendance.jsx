import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Users, CheckCircle2, XCircle, AlertTriangle, Calendar,
  Save, BarChart2, ChevronLeft, ChevronRight,
  Check, X, Ban, Clock, Info,
  BookOpen, CheckSquare, Search, Layers, FileText
} from 'lucide-react';
import { teacherService } from '../../../api/teacherService';
import apiClient from '../../../api/client';
import { useAuth } from '../../../context/AuthContext';
import DepartmentFilterTabs, {
  extractRosterDepartments,
  filterAndSortRosterByDepartment,
  StudentDepartmentBadge,
} from '../../../components/subject_teacher/DepartmentFilterTabs';

export default function TeacherAttendance() {
  const navigate = useNavigate();
  const { user } = useAuth();

  // Top Level Attendance Mode: 'daily' (Class Teacher Roll Call) vs 'lecture' (Subject Period Lecture)
  const [attendanceType, setAttendanceType] = useState('daily');

  // Shared state
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);
  const [showLogBookShortcut, setShowLogBookShortcut] = useState(false);

  const getTodayISO = () => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };
  const todayISO = getTodayISO();

  const [selectedDate, setSelectedDate] = useState(getTodayISO());

  // Admin-Enabled Governance Semesters
  const [enabledSemesters, setEnabledSemesters] = useState([]);
  const [activeCurrentSemester, setActiveCurrentSemester] = useState(null);
  const [selectedSemester, setSelectedSemester] = useState('');

  // -------------------------------------------------------------
  // PART 1: DAILY CLASS ATTENDANCE STATE
  // -------------------------------------------------------------
  const [viewMode, setViewMode] = useState('marking'); // 'register' | 'marking'
  const [activeTab, setActiveTab] = useState('student-wise'); // 'student-wise' | 'date-wise' | 'history'
  const [searchTerm, setSearchTerm] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  const [dailyClassInfo, setDailyClassInfo] = useState(null);
  const [dailySessionData, setDailySessionData] = useState(null);
  const [dailyRecords, setDailyRecords] = useState({});

  const [registerData, setRegisterData] = useState({
    class_info: {},
    kpi: {},
    today_session: {},
    students: [],
    monthly_chart: [],
    date_wise_history: [],
    shortage_alerts: []
  });

  // -------------------------------------------------------------
  // PART 2: SUBJECT LECTURE ATTENDANCE STATE
  // -------------------------------------------------------------
  const [myAssignments, setMyAssignments] = useState([]);
  const [lectureSemesters, setLectureSemesters] = useState([]);
  const [selectedLectureSemester, setSelectedLectureSemester] = useState('');
  const [selectedAssignmentId, setSelectedAssignmentId] = useState('');
  const [lectureDate, setLectureDate] = useState(getTodayISO());
  const [lecturePeriod, setLecturePeriod] = useState(1);
  const lecturePeriodOverrideRef = useRef(null);
  const lectureSemManualRef = useRef(false);
  const [lecturePeriodMeta, setLecturePeriodMeta] = useState({
    autoDetectedPeriod: null,
    periodSource: null,
    autoDetectedReason: '',
    scheduledPeriods: [],
    configuredPeriods: [],
    recordedPeriodsOnDate: [],
    periodTiming: '',
  });
  const [lectureRemarks, setLectureRemarks] = useState('');
  const [lectureStudents, setLectureStudents] = useState([]);
  const [lectureRecords, setLectureRecords] = useState({});
  const [lectureRosterMeta, setLectureRosterMeta] = useState({
    sessionId: null,
    canEdit: true,
    isRecorded: false,
    isLocked: false,
    isOwnAssignment: true,
    isActiveSemester: true,
    isClassTeacherReadonly: false,
    assignedTeacherName: '',
    blockedByLeave: false,
    blockedReason: '',
  });
  const [lectureHistory, setLectureHistory] = useState([]);
  const [loadingLectureHistory, setLoadingLectureHistory] = useState(false);
  const [lectureDepartment, setLectureDepartment] = useState('ALL');
  const [lectureSearch, setLectureSearch] = useState('');
  const [lectureLoading, setLectureLoading] = useState(false);

  // Whether the user is viewing a previous semester (read-only historical mode)
  const isViewingPreviousSemester = useMemo(() => {
    if (dailySessionData?.class_info?.is_active_semester === false) return true;
    if (!selectedSemester || !activeCurrentSemester) return false;
    return Number(selectedSemester) < Number(activeCurrentSemester);
  }, [dailySessionData, selectedSemester, activeCurrentSemester]);

  const combinedLectureSemesters = useMemo(() => {
    const map = new Map();
    enabledSemesters.forEach((s) => {
      const sNum = Number(s);
      const isAct = activeCurrentSemester ? sNum >= Number(activeCurrentSemester) : true;
      map.set(sNum, {
        semester_number: sNum,
        label: `Semester ${sNum}`,
        is_active_semester: isAct,
      });
    });
    (lectureSemesters || []).forEach((item) => {
      const sNum = Number(item.semester_number);
      if (!sNum) return;
      const existing = map.get(sNum);
      map.set(sNum, {
        semester_number: sNum,
        label: item.label || `Semester ${sNum}`,
        is_active_semester:
          item.is_active_semester !== undefined
            ? Boolean(item.is_active_semester)
            : existing
            ? existing.is_active_semester
            : true,
      });
    });
    return Array.from(map.values()).sort((a, b) => a.semester_number - b.semester_number);
  }, [enabledSemesters, activeCurrentSemester, lectureSemesters]);

  const filteredLectureAssignments = useMemo(() => {
    const semFiltered = selectedLectureSemester
      ? myAssignments.filter((a) => Number(a.semester_number) === Number(selectedLectureSemester))
      : myAssignments;
    const seenIds = new Set();
    const deduped = [];
    semFiltered.forEach((a) => {
      const idKey = String(a?.id ?? a?.assignment_id ?? '');
      if (!idKey || seenIds.has(idKey)) return;
      seenIds.add(idKey);
      deduped.push(a);
    });
    return deduped.sort((a, b) => {
      const ownA = a.is_own_assignment !== false ? 0 : 1;
      const ownB = b.is_own_assignment !== false ? 0 : 1;
      if (ownA !== ownB) return ownA - ownB;
      const subCmp = String(a.subject_name || '').localeCompare(String(b.subject_name || ''));
      if (subCmp !== 0) return subCmp;
      const priA = a.is_primary !== false ? 0 : 1;
      const priB = b.is_primary !== false ? 0 : 1;
      if (priA !== priB) return priA - priB;
      return String(a.assigned_teacher_name || a.teacher_name || '').localeCompare(
        String(b.assigned_teacher_name || b.teacher_name || '')
      );
    });
  }, [myAssignments, selectedLectureSemester]);

  const groupedLectureAssignments = useMemo(() => {
    const bySubject = new Map();
    filteredLectureAssignments.forEach((a) => {
      const subKey = `${a.subject_id || a.subject_code || a.id}::${a.semester_number || ''}`;
      if (!bySubject.has(subKey)) bySubject.set(subKey, []);
      bySubject.get(subKey).push(a);
    });
    const entries = [];
    bySubject.forEach((items, subKey) => {
      const first = items[0];
      const isGrouped = items.length > 1 || Boolean(first?.is_co_taught);
      if (!isGrouped) {
        entries.push({ type: 'single', key: String(first.id ?? first.assignment_id), item: first });
      } else {
        const code = first.subject_code || first.subject?.code || '';
        const name = first.subject_name || first.subject?.name || '';
        const cls = first.class_name || first.academic_class_name || 'Class Cohort';
        entries.push({
          type: 'group',
          key: `cotaught-${subKey}`,
          label: `${code} - ${name} • ${cls} (Co-Taught · ${items.length} Faculty)`,
          items,
        });
      }
    });
    return entries;
  }, [filteredLectureAssignments]);

  const selectedLectureAssignment = useMemo(
    () =>
      filteredLectureAssignments.find((a) => String(a.id ?? a.assignment_id) === String(selectedAssignmentId)) ||
      myAssignments.find((a) => String(a.id ?? a.assignment_id) === String(selectedAssignmentId)) ||
      null,
    [filteredLectureAssignments, myAssignments, selectedAssignmentId]
  );

  const isDailyToday = selectedDate === todayISO;
  const isLectureToday = lectureDate === todayISO;

  const canEditLecture = useMemo(() => {
    if (!selectedLectureAssignment) return false;
    if (selectedLectureAssignment.is_own_assignment === false) return false;
    if (selectedLectureAssignment.can_take_attendance === false) return false;
    if (selectedLectureAssignment.is_active_semester === false) return false;
    if (selectedLectureAssignment.is_attendance_enabled === false) return false;
    if (lectureRosterMeta?.isClassTeacherReadonly) return false;
    if (!isLectureToday) return false;
    if (lectureRosterMeta && lectureRosterMeta.canEdit === false) return false;
    return true;
  }, [selectedLectureAssignment, isLectureToday, lectureRosterMeta]);

  // -------------------------------------------------------------
  // DATA FETCHING: GOVERNANCE SEMESTERS + DAILY ATTENDANCE
  // -------------------------------------------------------------
  const fetchDailyAttendance = useCallback(async (dateStr, semOverride = null) => {
    try {
      setLoading(true);
      setError(null);

      const queryParams = { date: dateStr };
      if (semOverride) {
        queryParams.semester = semOverride;
      }

      const rosterParams = semOverride ? { semester: semOverride } : {};

      const [rosterRes, dailyRes, regRes] = await Promise.all([
        apiClient.get('/students/class-roster/', { params: rosterParams }).catch(() => null),
        teacherService.getDailyAttendanceSession(queryParams).catch((err) => {
          console.warn('Daily session error:', err);
          return null;
        }),
        teacherService.getClassAttendanceRegister(queryParams).catch((err) => {
          console.warn('Register error:', err);
          return null;
        })
      ]);

      let resolvedSem = semOverride;
      if (rosterRes?.data) {
        const rData = rosterRes.data;
        const sems = Array.isArray(rData.enabled_semesters)
          ? rData.enabled_semesters.map(Number).sort((a, b) => a - b)
          : rData.active_semester
          ? [Number(rData.active_semester)]
          : [];
        setEnabledSemesters(sems);

        const latestSem = sems.length > 0 ? sems[sems.length - 1] : Number(rData.active_semester || 1);
        setActiveCurrentSemester(latestSem);

        if (!resolvedSem) {
          resolvedSem = String(rData.active_semester || latestSem);
          setSelectedSemester(resolvedSem);
        }
      }

      if (dailyRes) {
        setDailySessionData(dailyRes);
        setDailyClassInfo(dailyRes.class_info || rosterRes?.data || null);
        if (dailyRes.blocked_by_leave) {
          setViewMode('register');
        }

        const initialMap = {};
        (dailyRes.records || []).forEach((r) => {
          initialMap[r.enrollment_id] = {
            status: r.status !== undefined ? r.status : null,
            late_time: r.late_time || '',
            remarks: r.remarks || ''
          };
        });
        setDailyRecords(initialMap);
      } else if (rosterRes?.data?.students) {
        setDailySessionData(null);
        setDailyClassInfo({
          id: rosterRes.data.class_id,
          name: rosterRes.data.class_name,
          total_students: rosterRes.data.total_students
        });
        const fallbackMap = {};
        rosterRes.data.students.forEach((st) => {
          fallbackMap[st.enrollment_id] = {
            status: st.today_status && st.today_status !== 'NOT_MARKED' ? st.today_status : null,
            late_time: st.late_time || '',
            remarks: ''
          };
        });
        setDailyRecords(fallbackMap);
      }

      if (regRes) {
        setRegisterData(regRes);
        if (!dailyRes && regRes.class_info) {
          setDailyClassInfo(regRes.class_info);
        }
      } else if (rosterRes?.data?.students) {
        setRegisterData((prev) => ({
          ...prev,
          class_info: {
            id: rosterRes.data.class_id,
            name: rosterRes.data.class_name,
            total_students: rosterRes.data.total_students
          },
          students: rosterRes.data.students
        }));
      }

      if (!dailyRes && !regRes && !rosterRes?.data?.is_class_teacher) {
        setAttendanceType('lecture');
      }
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to load daily class attendance.');
    } finally {
      setLoading(false);
    }
  }, []);

  // -------------------------------------------------------------
  // DATA FETCHING: SUBJECT LECTURE ASSIGNMENTS & ROSTER
  // -------------------------------------------------------------
  const fetchLectureAssignments = useCallback(async (semOverride = null) => {
    try {
      const reqParams = semOverride ? { semester: semOverride } : {};
      const data = await teacherService.getClassSubjectOptions(reqParams);
      const validAssignments = Array.isArray(data?.subjects)
        ? data.subjects
        : Array.isArray(data)
        ? data
        : [];
      const sems = Array.isArray(data?.semesters) ? data.semesters : [];
      setMyAssignments(validAssignments);
      if (sems.length > 0 || !semOverride) {
        setLectureSemesters(sems);
      }

      if (!semOverride && !lectureSemManualRef.current) {
        const latestActiveSem = [...sems].reverse().find((s) => s.is_active_semester);
        const fallbackSem =
          data?.selected_semester ??
          data?.active_semester ??
          latestActiveSem?.semester_number ??
          sems[sems.length - 1]?.semester_number ??
          validAssignments[0]?.semester_number ??
          null;
        const resolvedDefault = selectedSemester || (fallbackSem ? String(fallbackSem) : '');
        if (resolvedDefault) {
          setSelectedLectureSemester(resolvedDefault);
        }
      }
    } catch (err) {
      console.error('Failed to load assignments:', err);
      setMyAssignments([]);
      if (!semOverride) {
        setLectureSemesters([]);
      }
    }
  }, [selectedSemester]);

  const fetchLectureRoster = useCallback(async (assignmentId, targetDateStr, targetPeriod = null) => {
    if (!assignmentId) {
      setLectureStudents([]);
      setLectureRecords({});
      setLectureHistory([]);
      return;
    }
    const effDate = targetDateStr || getTodayISO();
    if (effDate > getTodayISO()) {
      setError('Future dates cannot be selected for lecture attendance.');
      return;
    }
    try {
      setLectureLoading(true);
      setLoadingLectureHistory(true);
      const rosterReq = {
        assignmentId,
        date: effDate,
      };
      if (targetPeriod) {
        rosterReq.periodNumber = targetPeriod;
      }
      const [rosterData, histRes] = await Promise.all([
        teacherService.getSubjectRoster(rosterReq),
        teacherService.getMyAttendanceHistory({ assignment_id: assignmentId }).catch(() => []),
      ]);

      const resolvedPeriodNum = Number(rosterData?.period_number || targetPeriod || 1);
      setLecturePeriod(resolvedPeriodNum);
      setLecturePeriodMeta({
        autoDetectedPeriod: rosterData?.auto_detected_period ?? null,
        periodSource: rosterData?.period_source ?? null,
        autoDetectedReason: rosterData?.auto_detected_reason || '',
        scheduledPeriods: Array.isArray(rosterData?.scheduled_periods) ? rosterData.scheduled_periods : [],
        configuredPeriods: Array.isArray(rosterData?.configured_periods) ? rosterData.configured_periods : [],
        recordedPeriodsOnDate: Array.isArray(rosterData?.recorded_periods_on_date) ? rosterData.recorded_periods_on_date : [],
        periodTiming: rosterData?.period_timing || '',
      });

      const students = Array.isArray(rosterData?.roster) ? rosterData.roster : [];
      setLectureStudents(students);
      setLectureDepartment('ALL');

      const recorded = Boolean(rosterData?.is_recorded);
      const initLectureMap = {};
      students.forEach((st) => {
        const key = st.enrollment_id || st.id;
        initLectureMap[key] = recorded
          ? {
              status: st.status || null,
              late_time: st.late_time || '',
              remarks: st.remarks || '',
            }
          : {
              status: null,
              late_time: '',
              remarks: '',
            };
      });
      setLectureRecords(initLectureMap);

      setLectureRosterMeta({
        sessionId: rosterData?.session_id || null,
        canEdit: Boolean(rosterData?.can_edit),
        isRecorded: recorded,
        isLocked: Boolean(rosterData?.is_locked),
        isOwnAssignment: rosterData?.is_own_assignment !== false,
        isActiveSemester: rosterData?.is_active_semester !== false,
        isClassTeacherReadonly: Boolean(rosterData?.is_class_teacher_readonly),
        assignedTeacherName: rosterData?.assigned_teacher_name || '',
        blockedByLeave: Boolean(rosterData?.blocked_by_leave),
        blockedReason: rosterData?.blocked_reason || '',
      });

      const histList = Array.isArray(histRes) ? [...histRes] : [];
      histList.sort((a, b) => {
        const dCmp = String(b.session_date || '').localeCompare(String(a.session_date || ''));
        if (dCmp !== 0) return dCmp;
        const pCmp = Number(b.period_number || 0) - Number(a.period_number || 0);
        if (pCmp !== 0) return pCmp;
        return Number(b.id || 0) - Number(a.id || 0);
      });
      setLectureHistory(histList);
    } catch (err) {
      console.error('Failed to load lecture roster:', err);
      setError(err?.response?.data?.detail || 'Failed to load lecture roster.');
    } finally {
      setLectureLoading(false);
      setLoadingLectureHistory(false);
    }
  }, []);

  useEffect(() => {
    fetchDailyAttendance(selectedDate, selectedSemester || null);
  }, [selectedDate, fetchDailyAttendance]);

  useEffect(() => {
    fetchLectureAssignments();
  }, [fetchLectureAssignments]);

  useEffect(() => {
    if (!lectureSemManualRef.current && selectedSemester && String(selectedSemester) !== String(selectedLectureSemester)) {
      setSelectedLectureSemester(String(selectedSemester));
      fetchLectureAssignments(selectedSemester);
    }
  }, [selectedSemester, selectedLectureSemester, fetchLectureAssignments]);

  useEffect(() => {
    if (filteredLectureAssignments.length === 0) {
      setSelectedAssignmentId('');
      setLectureStudents([]);
      setLectureRecords({});
      setLectureHistory([]);
      return;
    }
    const stillValid = filteredLectureAssignments.some(
      (a) => String(a.id ?? a.assignment_id) === String(selectedAssignmentId)
    );
    if (!stillValid) {
      setSelectedAssignmentId(String(filteredLectureAssignments[0].id ?? filteredLectureAssignments[0].assignment_id));
    }
  }, [filteredLectureAssignments, selectedAssignmentId]);

  useEffect(() => {
    if (selectedAssignmentId) {
      const explicitPeriod = lecturePeriodOverrideRef.current;
      lecturePeriodOverrideRef.current = null;
      fetchLectureRoster(selectedAssignmentId, lectureDate, explicitPeriod);
    }
  }, [selectedAssignmentId, lectureDate, fetchLectureRoster]);

  const handleSemesterChange = (newSem) => {
    lectureSemManualRef.current = false;
    setSelectedSemester(newSem);
    setSelectedLectureSemester(newSem);
    lecturePeriodOverrideRef.current = null;
    setCurrentPage(1);
    if (activeCurrentSemester && Number(newSem) < Number(activeCurrentSemester)) {
      setViewMode('register');
    }
    fetchDailyAttendance(selectedDate, newSem);
    fetchLectureAssignments(newSem);
  };

  const handleLectureSemesterChange = (newSem) => {
    lectureSemManualRef.current = true;
    lecturePeriodOverrideRef.current = null;
    setSelectedLectureSemester(newSem);
    setLectureSearch('');
    fetchLectureAssignments(newSem);
  };

  // Helpers
  const handleDailyDateChange = (nextDate) => {
    if (!nextDate) return;
    if (nextDate > todayISO) {
      setError('Future dates cannot be selected for attendance.');
      setSelectedDate(todayISO);
      return;
    }
    setError(null);
    setSelectedDate(nextDate);
    if (nextDate < todayISO) {
      setViewMode('register');
    }
  };

  const handleLectureDateChange = (nextDate) => {
    if (!nextDate) return;
    if (nextDate > todayISO) {
      setError('Future dates cannot be selected for lecture attendance.');
      lecturePeriodOverrideRef.current = null;
      setLectureDate(todayISO);
      return;
    }
    setError(null);
    lecturePeriodOverrideRef.current = null;
    setLectureDate(nextDate);
  };

  const handleManualLecturePeriodChange = (nextPeriodNum) => {
    const pNum = parseInt(nextPeriodNum, 10);
    if (!pNum) return;
    setLecturePeriod(pNum);
    if (selectedAssignmentId) {
      fetchLectureRoster(selectedAssignmentId, lectureDate, pNum);
    }
  };

  const changeDateBy = (days) => {
    const [y, m, d] = selectedDate.split('-').map(Number);
    const curr = new Date(y, (m || 1) - 1, d || 1);
    curr.setDate(curr.getDate() + days);
    const nextISO = `${curr.getFullYear()}-${String(curr.getMonth() + 1).padStart(2, '0')}-${String(curr.getDate()).padStart(2, '0')}`;
    if (nextISO > todayISO) {
      setError('Future dates cannot be selected for attendance.');
      setSelectedDate(todayISO);
      return;
    }
    setError(null);
    setSelectedDate(nextISO);
    if (nextISO < todayISO) {
      setViewMode('register');
    }
  };

  const formatDateDisplay = (isoStr) => {
    try {
      const [y, m, d] = String(isoStr).split('-').map(Number);
      const dt = new Date(y, (m || 1) - 1, d || 1);
      return dt.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
    } catch {
      return isoStr;
    }
  };

  const getInitials = (name) => {
    if (!name) return 'ST';
    return name
      .replace(/^(Prof\.|Dr\.|Mr\.|Ms\.)\s*/i, '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((n) => n[0])
      .join('')
      .toUpperCase() || 'ST';
  };

  // -------------------------------------------------------------
  // DAILY ATTENDANCE ACTIONS
  // -------------------------------------------------------------
  const handleDailyMarkAll = (status) => {
    const nowStr = new Date().toTimeString().slice(0, 5);
    setDailyRecords((prev) => {
      const updated = { ...prev };
      Object.keys(updated).forEach((id) => {
        updated[id] = {
          ...updated[id],
          status,
          late_time: status === 'LATE' ? (updated[id]?.late_time || nowStr) : (status ? '' : updated[id]?.late_time)
        };
      });
      return updated;
    });
  };

  const handleDailyClearAll = () => {
    setDailyRecords((prev) => {
      const updated = { ...prev };
      Object.keys(updated).forEach((id) => {
        updated[id] = { ...updated[id], status: null, late_time: '', remarks: '' };
      });
      return updated;
    });
  };

  const handleDailyStatus = (enrollmentId, status) => {
    const nowStr = new Date().toTimeString().slice(0, 5);
    setDailyRecords((prev) => ({
      ...prev,
      [enrollmentId]: {
        ...prev[enrollmentId],
        status,
        late_time: status === 'LATE' ? (prev[enrollmentId]?.late_time || nowStr) : (prev[enrollmentId]?.late_time || '')
      }
    }));
  };

  const handleDailyLateTime = (enrollmentId, late_time) => {
    setDailyRecords((prev) => ({
      ...prev,
      [enrollmentId]: {
        ...prev[enrollmentId],
        late_time
      }
    }));
  };

  const handleDailyRemark = (enrollmentId, remarks) => {
    setDailyRecords((prev) => ({
      ...prev,
      [enrollmentId]: {
        ...prev[enrollmentId],
        remarks
      }
    }));
  };

  const handleSaveDailyAttendance = async () => {
    try {
      setSaving(true);
      setError(null);

      if (dailySessionData?.blocked_by_leave) {
        throw new Error(
          dailySessionData?.blocked_reason ||
            'You are on approved leave for this date and cannot mark or edit daily attendance.'
        );
      }

      if (selectedDate !== todayISO) {
        throw new Error("Class Teachers can only mark or edit daily attendance for today's date.");
      }

      const targetClassId = dailyClassInfo?.id || registerData.class_info?.id;
      if (!targetClassId) {
        throw new Error('Target academic class not identified.');
      }

      const unmarkedStudents = Object.entries(dailyRecords).filter(([_, rec]) => !rec.status);
      if (unmarkedStudents.length > 0) {
        throw new Error(`Please complete marking for all students before saving. ${unmarkedStudents.length} student(s) remain unmarked.`);
      }

      const missingLate = Object.entries(dailyRecords).filter(([_, rec]) => rec.status === 'LATE' && !rec.late_time);
      if (missingLate.length > 0) {
        throw new Error('Please enter the arrival time for all students marked Late.');
      }

      const recordsPayload = Object.entries(dailyRecords).map(([enrId, rec]) => ({
        enrollment_id: parseInt(enrId, 10),
        status: rec.status,
        late_time: rec.status === 'LATE' ? (rec.late_time || null) : null,
        remarks: rec.remarks || ''
      }));

      await teacherService.markDailyAttendanceSession({
        academic_class_id: targetClassId,
        semester: selectedSemester ? parseInt(selectedSemester, 10) : undefined,
        date: selectedDate,
        records: recordsPayload
      });

      setSuccessMsg('Daily class attendance saved successfully to database!');
      setTimeout(() => setSuccessMsg(null), 4000);
      await fetchDailyAttendance(selectedDate, selectedSemester || null);
    } catch (err) {
      setError(err?.response?.data?.detail || err.message || 'Failed to save daily attendance. 24-hour edit window may be expired.');
    } finally {
      setSaving(false);
    }
  };

  // -------------------------------------------------------------
  // SUBJECT LECTURE ATTENDANCE ACTIONS
  // -------------------------------------------------------------
  const handleLectureMarkAll = (status) => {
    if (!canEditLecture) return;
    const nowStr = new Date().toTimeString().slice(0, 5);
    setLectureRecords((prev) => {
      const updated = { ...prev };
      Object.keys(updated).forEach((id) => {
        updated[id] = {
          ...updated[id],
          status,
          late_time: status === 'LATE' ? (updated[id]?.late_time || nowStr) : (status ? '' : updated[id]?.late_time)
        };
      });
      return updated;
    });
  };

  const handleLectureSingleStatus = (enrollmentId, status) => {
    if (!canEditLecture) return;
    const nowStr = new Date().toTimeString().slice(0, 5);
    setLectureRecords((prev) => ({
      ...prev,
      [enrollmentId]: {
        ...prev[enrollmentId],
        status,
        late_time: status === 'LATE' ? (prev[enrollmentId]?.late_time || nowStr) : (prev[enrollmentId]?.late_time || '')
      }
    }));
  };

  const handleLectureLateTime = (enrollmentId, late_time) => {
    if (!canEditLecture) return;
    setLectureRecords((prev) => ({
      ...prev,
      [enrollmentId]: {
        ...prev[enrollmentId],
        late_time
      }
    }));
  };

  const handleLectureSingleRemark = (enrollmentId, remarks) => {
    if (!canEditLecture) return;
    setLectureRecords((prev) => ({
      ...prev,
      [enrollmentId]: {
        ...prev[enrollmentId],
        remarks
      }
    }));
  };

  const handleSubmitLectureAttendance = async () => {
    try {
      setSaving(true);
      setError(null);

      if (!selectedAssignmentId) {
        throw new Error('Please select a subject assignment.');
      }
      if (!canEditLecture) {
        throw new Error('This subject session is in Read-Only mode and cannot be modified.');
      }
      if (lectureDate !== todayISO) {
        throw new Error("Class Teachers can only mark or edit lecture attendance for today's date.");
      }

      const unmarkedStudents = Object.entries(lectureRecords).filter(([_, rec]) => !rec.status);
      if (unmarkedStudents.length > 0) {
        throw new Error(`Please complete marking for all students before submitting. ${unmarkedStudents.length} student(s) remain unmarked.`);
      }

      const missingLate = Object.entries(lectureRecords).filter(([_, rec]) => rec.status === 'LATE' && !rec.late_time);
      if (missingLate.length > 0) {
        throw new Error('Please enter the arrival time for all students marked Late.');
      }

      const recordsPayload = Object.entries(lectureRecords).map(([enrId, rec]) => ({
        enrollment: parseInt(enrId, 10),
        status: rec.status,
        late_time: rec.status === 'LATE' ? (rec.late_time || null) : null,
        remarks: rec.remarks || ''
      }));

      if (lectureRosterMeta?.sessionId) {
        await teacherService.updateAttendanceSession(lectureRosterMeta.sessionId, {
          remarks: lectureRemarks,
          records: recordsPayload
        });
      } else {
        await teacherService.submitAttendance({
          assignment: parseInt(selectedAssignmentId, 10),
          session_date: lectureDate,
          period_number: parseInt(lecturePeriod, 10),
          remarks: lectureRemarks,
          records: recordsPayload
        });
      }

      setSuccessMsg(`Lecture attendance for Period ${lecturePeriod} recorded and synced to Digital Log Book!`);
      setShowLogBookShortcut(true);
      setTimeout(() => {
        setSuccessMsg(null);
        setShowLogBookShortcut(false);
      }, 8000);
      setLectureRemarks('');
      await fetchLectureRoster(selectedAssignmentId, lectureDate, lecturePeriod);
    } catch (err) {
      setError(err?.response?.data?.detail || err.message || 'Failed to submit lecture attendance.');
    } finally {
      setSaving(false);
    }
  };

  // Filtered lists
  const dailyStudentsList = useMemo(() => {
    const list = (dailySessionData?.records && dailySessionData.records.length > 0)
      ? dailySessionData.records
      : registerData.students || [];

    if (!searchTerm.trim()) return list;
    const q = searchTerm.toLowerCase();
    return list.filter((s) =>
      (s.name && s.name.toLowerCase().includes(q)) ||
      (s.full_name && s.full_name.toLowerCase().includes(q)) ||
      (s.username && s.username.toLowerCase().includes(q)) ||
      (s.email && s.email.toLowerCase().includes(q)) ||
      String(s.roll_number || '').includes(q) ||
      (s.student_id && String(s.student_id).toLowerCase().includes(q))
    );
  }, [dailySessionData, registerData.students, searchTerm]);

  const paginatedDailyStudents = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return dailyStudentsList.slice(start, start + pageSize);
  }, [dailyStudentsList, currentPage, pageSize]);

  const totalDailyPages = Math.ceil(dailyStudentsList.length / pageSize) || 1;

  // Daily Marking Live Summary
  const dailyMarkingSummary = useMemo(() => {
    const values = Object.values(dailyRecords);
    const rawPresent = values.filter((v) => v.status === 'PRESENT').length;
    const absent = values.filter((v) => v.status === 'ABSENT').length;
    const late = values.filter((v) => v.status === 'LATE').length;
    const excused = values.filter((v) => v.status === 'EXCUSED').length;
    const unmarked = values.filter((v) => !v.status).length;
    const total = values.length;
    const present = rawPresent + late;
    const markedTotal = rawPresent + absent + late + excused;
    const rate = total > 0 && markedTotal > 0 ? ((present / total) * 100).toFixed(1) : '0.0';
    return { present, rawPresent, absent, late, excused, unmarked, total, rate };
  }, [dailyRecords]);

  // Lecture Marking Live Summary
  const lectureMarkingSummary = useMemo(() => {
    const values = Object.values(lectureRecords);
    const rawPresent = values.filter((v) => v.status === 'PRESENT').length;
    const absent = values.filter((v) => v.status === 'ABSENT').length;
    const late = values.filter((v) => v.status === 'LATE').length;
    const excused = values.filter((v) => v.status === 'EXCUSED').length;
    const unmarked = values.filter((v) => !v.status).length;
    const total = values.length;
    const present = rawPresent + late;
    const markedTotal = rawPresent + absent + late + excused;
    const rate = total > 0 && markedTotal > 0 ? ((present / total) * 100).toFixed(1) : '0.0';
    return { present, rawPresent, absent, late, excused, unmarked, total, rate };
  }, [lectureRecords]);

  const hasMultipleLectureDepartments = useMemo(
    () => extractRosterDepartments(lectureStudents).length > 1,
    [lectureStudents]
  );

  const filteredLectureStudents = useMemo(() => {
    const deptScoped = filterAndSortRosterByDepartment(lectureStudents, lectureDepartment);
    if (!lectureSearch.trim()) return deptScoped;
    const q = lectureSearch.toLowerCase();
    return deptScoped.filter((s) =>
      (s.name && s.name.toLowerCase().includes(q)) ||
      (s.full_name && s.full_name.toLowerCase().includes(q)) ||
      String(s.roll_number || '').includes(q) ||
      String(s.admission_number || '').toLowerCase().includes(q)
    );
  }, [lectureStudents, lectureDepartment, lectureSearch]);

  const sortedDateWiseHistory = useMemo(() => {
    const list = Array.isArray(registerData?.date_wise_history)
      ? [...registerData.date_wise_history]
      : [];
    return list.sort((a, b) => {
      const dateCmp = String(b.date || '').localeCompare(String(a.date || ''));
      if (dateCmp !== 0) return dateCmp;
      const periodCmp = Number(b.period || 0) - Number(a.period || 0);
      if (periodCmp !== 0) return periodCmp;
      return Number(b.session_id || 0) - Number(a.session_id || 0);
    });
  }, [registerData?.date_wise_history]);

  const kpi = registerData.kpi || {};
  const currentClassInfo = dailyClassInfo || registerData.class_info || {};
  const isDailyBlockedByLeave = Boolean(dailySessionData?.blocked_by_leave);
  const canEditDaily =
    dailySessionData?.can_edit !== false &&
    !isDailyBlockedByLeave &&
    !isViewingPreviousSemester &&
    isDailyToday;
  const isDailyRecorded = Boolean(dailySessionData?.is_recorded);

  return (
    <div className="p-3 sm:p-6 max-w-7xl mx-auto space-y-4 sm:space-y-6 bg-slate-50 min-h-screen overflow-x-hidden">
      {/* Toast Alert Messages */}
      {successMsg && (
        <div className="p-3.5 sm:p-4 bg-emerald-50 border border-emerald-300 text-emerald-800 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs animate-fade-in">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5 sm:mt-0" />
            <span className="font-semibold text-xs sm:text-sm break-words">{successMsg}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
            {showLogBookShortcut && (
              <button
                type="button"
                onClick={() => navigate('/teacher/log-book')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold transition cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Go to Log Book</span>
              </button>
            )}
            <button onClick={() => { setSuccessMsg(null); setShowLogBookShortcut(false); }} className="text-emerald-600 hover:text-emerald-900 font-bold text-lg leading-none cursor-pointer shrink-0">&times;</button>
          </div>
        </div>
      )}

      {error && (
        <div className="p-3.5 sm:p-4 bg-rose-50 border border-rose-300 text-rose-800 rounded-xl flex items-start sm:items-center justify-between gap-3 shadow-xs animate-fade-in">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
            <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5 sm:mt-0" />
            <span className="font-semibold text-xs sm:text-sm break-words">{error}</span>
          </div>
          <button onClick={() => setError(null)} className="text-rose-600 hover:text-rose-900 font-bold text-lg leading-none cursor-pointer shrink-0">&times;</button>
        </div>
      )}

      {/* Primary Top Tab Switcher: Daily Class Attendance vs Subject Lecture Attendance */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 sm:gap-4 border-b border-slate-200 pb-4">
        <div className="min-w-0">
          <div className="text-[11px] sm:text-xs font-semibold text-slate-400 mb-1 truncate">
            Faculty Attendance Portal &gt; <span className="text-teal-700 font-bold">{attendanceType === 'daily' ? 'Daily Roll Call' : 'Subject Lecture'}</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">Attendance Management</h1>
          <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
            Record, verify, and monitor student presence across daily cohorts and teaching periods.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:inline-flex p-1 bg-slate-200/80 rounded-xl shadow-inner w-full sm:w-auto shrink-0">
          <button
            type="button"
            onClick={() => setAttendanceType('daily')}
            className={`flex items-center justify-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 rounded-lg text-[11px] sm:text-xs font-bold transition cursor-pointer ${
              attendanceType === 'daily'
                ? 'bg-white text-teal-800 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <CheckSquare className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-teal-600 shrink-0" />
            <span className="truncate">Daily Attendance</span>
          </button>

          <button
            type="button"
            onClick={() => setAttendanceType('lecture')}
            className={`flex items-center justify-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 rounded-lg text-[11px] sm:text-xs font-bold transition cursor-pointer ${
              attendanceType === 'lecture'
                ? 'bg-white text-teal-800 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-teal-600 shrink-0" />
            <span className="truncate">Subject Lecture</span>
          </button>
        </div>
      </div>

      {/* ============================================================== */}
      {/* MODE 1: DEDICATED CLASS TEACHER DAILY ATTENDANCE               */}
      {/* ============================================================== */}
      {attendanceType === 'daily' && (
        <div className="space-y-4 sm:space-y-6">
          {/* Header Row & Semester + View Mode Toggle */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 sm:gap-4 bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-teal-50 text-teal-700 border border-teal-200 uppercase tracking-wider">
                  Class Teacher Daily Session
                </span>
                {isViewingPreviousSemester && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                    Previous Semester Archive (Read-Only)
                  </span>
                )}
                {dailySessionData?.blocked_by_leave && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-800 border border-rose-200">
                    On Approved Leave (Attendance Locked)
                  </span>
                )}
              </div>
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 truncate">
                {currentClassInfo.name || 'Assigned Class Cohort'} {selectedSemester ? `· Semester ${selectedSemester}` : ''}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {formatDateDisplay(selectedDate)} &bull; {currentClassInfo.total_students ?? dailyStudentsList.length} Enrolled Students
              </p>
            </div>

            <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-3">
              {/* Admin-Enabled Semester Selector */}
              {enabledSemesters.length > 0 && (
                <div className="flex items-center justify-between sm:justify-start gap-2 bg-teal-50/70 border border-teal-200 rounded-xl px-3 py-2 sm:py-1.5">
                  <div className="flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                    <span className="text-[11px] font-bold text-teal-800">Semester:</span>
                  </div>
                  <select
                    value={selectedSemester}
                    onChange={(e) => handleSemesterChange(e.target.value)}
                    className="bg-transparent text-xs font-extrabold text-teal-950 outline-none cursor-pointer"
                  >
                    {enabledSemesters.map((sem) => (
                      <option key={sem} value={sem}>
                        Semester {sem} {Number(sem) === Number(activeCurrentSemester) ? '(Current)' : '(Previous)'}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Date Selector with < and > */}
              <div className="flex items-center justify-between sm:justify-start bg-slate-50 border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
                <button
                  type="button"
                  onClick={() => changeDateBy(-1)}
                  className="p-2.5 sm:p-2 hover:bg-slate-200 text-slate-600 border-r border-slate-200 transition cursor-pointer"
                  title="Previous Day"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <div className="flex items-center justify-center gap-2 px-3 py-1.5 text-xs font-bold text-slate-700">
                  <Calendar className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                  <input
                    type="date"
                    min={viewMode === 'marking' ? todayISO : undefined}
                    max={todayISO}
                    value={selectedDate}
                    onChange={(e) => handleDailyDateChange(e.target.value)}
                    aria-label="Daily Attendance Date"
                    className="bg-transparent text-xs font-bold text-slate-700 focus:outline-none cursor-pointer"
                  />
                </div>
                <button
                  type="button"
                  disabled={selectedDate >= todayISO}
                  onClick={() => changeDateBy(1)}
                  className="p-2.5 sm:p-2 hover:bg-slate-200 text-slate-600 border-l border-slate-200 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                  title={selectedDate >= todayISO ? 'Future dates disabled' : 'Next Day'}
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              {/* View Switch Button */}
              {!isViewingPreviousSemester && (
                isDailyBlockedByLeave ? (
                  <span className="inline-flex items-center gap-2 px-4 py-2.5 sm:py-2 bg-rose-50 text-rose-800 border border-rose-200 rounded-xl text-xs font-bold">
                    <Ban className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>Approved Leave · Marking Disabled</span>
                  </span>
                ) : !isDailyToday ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDate(todayISO);
                      setError(null);
                    }}
                    className="flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-xl text-xs font-bold transition cursor-pointer"
                  >
                    <Clock className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>Read-Only Past Date · Jump to Today</span>
                  </button>
                ) : viewMode === 'marking' ? (
                  <button
                    type="button"
                    onClick={() => setViewMode('register')}
                    className="flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
                  >
                    <BarChart2 className="w-4 h-4 text-teal-700 shrink-0" />
                    <span>View Register &amp; Analytics</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setViewMode('marking')}
                    className="flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Mark Today&apos;s Attendance</span>
                  </button>
                )
              )}
            </div>
          </div>

          {/* VIEW 1A: REGISTER & ANALYTICS VIEW */}
          {viewMode === 'register' && (
            <div className="space-y-4 sm:space-y-6">
              {/* 4 Real KPI Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs min-w-0">
                  <p className="text-[11px] sm:text-xs font-medium text-slate-400 truncate">Present Today</p>
                  <div className="text-2xl sm:text-3xl font-black text-slate-900 mt-1">
                    {kpi.present_today ?? 0}
                  </div>
                  <p className="text-[11px] sm:text-xs text-slate-400 mt-1 truncate">
                    Out of {kpi.total_students ?? currentClassInfo.total_students ?? 0} enrolled
                  </p>
                </div>

                <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs min-w-0">
                  <p className="text-[11px] sm:text-xs font-medium text-slate-400 truncate">Absent Today</p>
                  <div className="text-2xl sm:text-3xl font-black text-rose-600 mt-1">
                    {kpi.absent_today ?? 0}
                  </div>
                  <p className="text-[11px] sm:text-xs text-slate-400 mt-1 truncate">
                    {kpi.shortage_count ?? 0} students under 75%
                  </p>
                </div>

                <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs min-w-0">
                  <p className="text-[11px] sm:text-xs font-medium text-slate-400 truncate">Daily Attendance Rate</p>
                  <div className="text-2xl sm:text-3xl font-black text-teal-700 mt-1">
                    {kpi.today_percentage ?? 0.0}%
                  </div>
                  <p className="text-[11px] sm:text-xs text-slate-400 mt-1 truncate">For {formatDateDisplay(selectedDate)}</p>
                </div>

                <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs min-w-0">
                  <p className="text-[11px] sm:text-xs font-medium text-slate-400 truncate">Semester Average</p>
                  <div className="text-2xl sm:text-3xl font-black text-indigo-700 mt-1">
                    {kpi.monthly_percentage ?? 0.0}%
                  </div>
                  <p className="text-[11px] sm:text-xs text-slate-400 mt-1 truncate">
                    {selectedSemester ? `Semester ${selectedSemester}` : 'Current academic month'}
                  </p>
                </div>
              </div>

              {/* Main 2-Column Register & Analytics Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6">
                {/* Left 8 Columns: Register Table with Tabs */}
                <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden flex flex-col justify-between min-w-0">
                  <div>
                    {/* Navigation Tabs */}
                    <div className="flex items-center gap-5 sm:gap-6 px-4 sm:px-6 pt-4 border-b border-slate-100 text-xs font-bold overflow-x-auto whitespace-nowrap">
                      <button
                        onClick={() => setActiveTab('student-wise')}
                        className={`pb-3 transition relative cursor-pointer ${
                          activeTab === 'student-wise'
                            ? 'text-teal-700 font-extrabold border-b-2 border-teal-700'
                            : 'text-slate-400 hover:text-slate-700'
                        }`}
                      >
                        Student-wise Roster
                      </button>
                      <button
                        onClick={() => setActiveTab('date-wise')}
                        className={`pb-3 transition relative cursor-pointer ${
                          activeTab === 'date-wise'
                            ? 'text-teal-700 font-extrabold border-b-2 border-teal-700'
                            : 'text-slate-400 hover:text-slate-700'
                        }`}
                      >
                        Date-wise Sessions
                      </button>
                      <button
                        onClick={() => setActiveTab('history')}
                        className={`pb-3 transition relative cursor-pointer ${
                          activeTab === 'history'
                            ? 'text-teal-700 font-extrabold border-b-2 border-teal-700'
                            : 'text-slate-400 hover:text-slate-700'
                        }`}
                      >
                        Audit Log
                      </button>
                    </div>

                    {/* Filter and Search Bar */}
                    <div className="p-3.5 sm:p-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 border-b border-slate-100">
                      <div className="relative w-full sm:w-80">
                        <input
                          type="text"
                          placeholder="Search student name, roll, or ID..."
                          value={searchTerm}
                          onChange={(e) => { setSearchTerm(e.target.value); setCurrentPage(1); }}
                          className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white transition"
                        />
                        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                      </div>

                      <div className="flex items-center justify-between sm:justify-start gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 sm:py-1.5">
                        <Calendar className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                        <input
                          type="date"
                          max={todayISO}
                          value={selectedDate}
                          onChange={(e) => handleDailyDateChange(e.target.value)}
                          className="bg-transparent text-xs font-bold text-slate-700 focus:outline-none cursor-pointer w-full sm:w-auto"
                        />
                      </div>
                    </div>

                    {/* TAB 1: Student-wise Roster (Mobile Cards + Desktop Table) */}
                    {activeTab === 'student-wise' && (
                      <>
                        {/* Mobile View */}
                        <div className="md:hidden divide-y divide-slate-100">
                          {paginatedDailyStudents.length === 0 ? (
                            <div className="py-8 text-center text-xs text-slate-400 px-4">
                              No student records found matching search.
                            </div>
                          ) : (
                            paginatedDailyStudents.map((student) => {
                              const studentName = student.name || student.full_name;
                              const stStatus = dailyRecords[student.enrollment_id]?.status || student.today_status || 'NOT_RECORDED';
                              const totalSess = student.total_sessions ?? 0;
                              const pct = student.attendance_percentage ?? 0;
                              const hasShortage = totalSess >= 5 && pct < 75;

                              return (
                                <div key={student.enrollment_id} className="p-3.5 space-y-2">
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      {student.avatar ? (
                                        <img src={student.avatar} alt={studentName} className="w-8 h-8 rounded-full object-cover shrink-0" />
                                      ) : (
                                        <div className="w-8 h-8 rounded-full bg-slate-100 border border-slate-200 text-slate-700 font-bold text-[10px] flex items-center justify-center shrink-0">
                                          {getInitials(studentName)}
                                        </div>
                                      )}
                                      <div className="min-w-0">
                                        <div className="font-bold text-xs text-slate-900 truncate">{studentName}</div>
                                        <div className="text-[10px] text-slate-400 font-mono truncate">
                                          Roll: {student.roll_number} &bull; {student.student_id}
                                          {(student.username || student.email) && ` • ${student.username || student.email}`}
                                        </div>
                                      </div>
                                    </div>
                                    <div className="text-right shrink-0">
                                      <div className={`text-xs font-extrabold ${hasShortage ? 'text-rose-600' : 'text-slate-800'}`}>
                                        {totalSess > 0 ? `${pct}%` : '—'}
                                      </div>
                                      <div className="text-[9px] text-slate-400">Overall</div>
                                    </div>
                                  </div>

                                  <div className="flex items-center justify-between gap-2 pt-1">
                                    <div>
                                      {stStatus === 'PRESENT' && (
                                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                          Present
                                        </span>
                                      )}
                                      {stStatus === 'ABSENT' && (
                                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                          Absent
                                        </span>
                                      )}
                                      {stStatus === 'LATE' && (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300">
                                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                                          <span>Present</span>
                                          <span className="text-amber-700 font-semibold">
                                            (Late · {student.today_late_time || dailyRecords[student.enrollment_id]?.late_time || 'Late'})
                                          </span>
                                        </span>
                                      )}
                                      {stStatus === 'EXCUSED' && (
                                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
                                          Excused
                                        </span>
                                      )}
                                      {(stStatus === 'NOT_RECORDED' || !stStatus || stStatus === 'UNMARKED' || stStatus === 'NOT_MARKED') && (
                                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-500">
                                          Not marked
                                        </span>
                                      )}
                                    </div>

                                    {totalSess === 0 ? (
                                      <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-500 border border-slate-200">
                                        No sessions yet
                                      </span>
                                    ) : hasShortage ? (
                                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-50 text-rose-600 border border-rose-200">
                                        Shortage
                                      </span>
                                    ) : (
                                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                        Regular
                                      </span>
                                    )}
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>

                        {/* Desktop View */}
                        <div className="hidden md:block overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="border-b border-slate-100 bg-slate-50/50 text-slate-400 font-semibold">
                                <th className="py-3 px-6">Roll &amp; Student</th>
                                <th className="py-3 px-4">Student ID</th>
                                <th className="py-3 px-4">Session Status</th>
                                <th className="py-3 px-4">Semester %</th>
                                <th className="py-3 px-6 text-right">Standing</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-50">
                              {paginatedDailyStudents.length === 0 ? (
                                <tr>
                                  <td colSpan={5} className="py-8 text-center text-slate-400">
                                    No student records found matching search.
                                  </td>
                                </tr>
                              ) : (
                                paginatedDailyStudents.map((student) => {
                                  const studentName = student.name || student.full_name;
                                  const stStatus = dailyRecords[student.enrollment_id]?.status || student.today_status || 'NOT_RECORDED';
                                  const totalSess = student.total_sessions ?? 0;
                                  const pct = student.attendance_percentage ?? 0;
                                  const hasShortage = totalSess >= 5 && pct < 75;

                                  return (
                                    <tr key={student.enrollment_id} className="hover:bg-slate-50/80 transition">
                                      <td className="py-3 px-6 font-semibold text-slate-900">
                                        <div className="flex items-center gap-3">
                                          {student.avatar ? (
                                            <img src={student.avatar} alt={studentName} className="w-7 h-7 rounded-full object-cover shrink-0" />
                                          ) : (
                                            <div className="w-7 h-7 rounded-full bg-slate-100 border border-slate-200 text-slate-700 font-bold text-[10px] flex items-center justify-center shrink-0">
                                              {getInitials(studentName)}
                                            </div>
                                          )}
                                          <div>
                                            <div className="font-bold text-slate-900">{studentName}</div>
                                            <div className="text-[10px] text-slate-400 font-mono">
                                              Roll: {student.roll_number}
                                              {(student.username || student.email) && ` • ${student.username || student.email}`}
                                            </div>
                                          </div>
                                        </div>
                                      </td>
                                      <td className="py-3 px-4 font-medium text-slate-500 font-mono">
                                        {student.admission_number || student.student_id}
                                      </td>
                                      <td className="py-3 px-4">
                                        {stStatus === 'PRESENT' && (
                                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                            Present
                                          </span>
                                        )}
                                        {stStatus === 'ABSENT' && (
                                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                            Absent
                                          </span>
                                        )}
                                        {stStatus === 'LATE' && (
                                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300 shadow-2xs whitespace-nowrap">
                                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                                            <span>Present</span>
                                            <span className="text-amber-700 font-semibold">
                                              (Late · {student.today_late_time || (dailyRecords[student.enrollment_id]?.late_time ? dailyRecords[student.enrollment_id].late_time : 'Late')})
                                            </span>
                                          </span>
                                        )}
                                        {stStatus === 'EXCUSED' && (
                                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
                                            Excused
                                          </span>
                                        )}
                                        {(stStatus === 'NOT_RECORDED' || !stStatus || stStatus === 'UNMARKED' || stStatus === 'NOT_MARKED') && (
                                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-500">
                                            Not marked
                                          </span>
                                        )}
                                      </td>
                                      <td className="py-3 px-4 font-bold text-slate-700">
                                        <span className={hasShortage ? 'text-rose-600' : 'text-slate-800'}>
                                          {totalSess > 0 ? `${pct}%` : '—'}
                                        </span>
                                      </td>
                                      <td className="py-3 px-6 text-right">
                                        {totalSess === 0 ? (
                                          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-500 border border-slate-200">
                                            No sessions yet
                                          </span>
                                        ) : hasShortage ? (
                                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-50 text-rose-600 border border-rose-200">
                                            Shortage
                                          </span>
                                        ) : (
                                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                            Regular
                                          </span>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })
                              )}
                            </tbody>
                          </table>
                        </div>
                      </>
                    )}

                    {/* TAB 2: Date-wise Table */}
                    {activeTab === 'date-wise' && (
                      <div className="overflow-x-auto p-3 sm:p-4">
                        <table className="w-full text-left border-collapse text-xs min-w-[460px]">
                          <thead>
                            <tr className="border-b border-slate-200 text-slate-400 font-semibold bg-slate-50/50">
                              <th className="py-3 px-3 sm:px-4">Date</th>
                              <th className="py-3 px-3 sm:px-4">Session Scope</th>
                              <th className="py-3 px-3 sm:px-4 text-center">Present</th>
                              <th className="py-3 px-3 sm:px-4 text-center">Absent</th>
                              <th className="py-3 px-3 sm:px-4 text-right">Rate</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {sortedDateWiseHistory.length === 0 ? (
                              <tr>
                                <td colSpan={5} className="py-8 text-center text-slate-400">
                                  No daily sessions recorded yet for {selectedSemester ? `Semester ${selectedSemester}` : 'this period'}.
                                </td>
                              </tr>
                            ) : (
                              sortedDateWiseHistory.map((sess) => (
                                <tr key={sess.session_id || sess.date} className="hover:bg-slate-50 transition">
                                  <td className="py-3 px-3 sm:px-4 font-bold text-slate-800 whitespace-nowrap">{sess.date}</td>
                                  <td className="py-3 px-3 sm:px-4 text-slate-600">
                                    {sess.subject ? `${sess.subject} (Period ${sess.period})` : 'Daily Class Roll Call'}
                                  </td>
                                  <td className="py-3 px-3 sm:px-4 text-center font-bold text-emerald-600">{sess.present}</td>
                                  <td className="py-3 px-3 sm:px-4 text-center font-bold text-rose-600">{sess.absent}</td>
                                  <td className="py-3 px-3 sm:px-4 text-right font-black text-teal-700">{sess.percentage}%</td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {/* TAB 3: History */}
                    {activeTab === 'history' && (
                      <div className="p-6 sm:p-8 text-center text-slate-400 text-xs space-y-2">
                        <Clock className="w-6 h-6 mx-auto text-slate-300" />
                        <p className="font-semibold text-slate-600">Continuous Academic History</p>
                        <p className="max-w-md mx-auto text-slate-400 leading-relaxed">
                          Daily roll-call and subject lecture logs are immutably archived with DRF audit timestamps and synced directly to HOD and Principal dashboards.
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Table Footer with Pagination */}
                  <div className="p-3.5 sm:p-4 sm:px-6 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-2.5 sm:gap-3 text-xs text-slate-400">
                    <span className="text-center sm:text-left text-[11px] sm:text-xs">
                      Showing {dailyStudentsList.length > 0 ? (currentPage - 1) * pageSize + 1 : 0}-{Math.min(currentPage * pageSize, dailyStudentsList.length)} of {dailyStudentsList.length} students &bull; {kpi.present_today ?? 0} present / {kpi.absent_today ?? 0} absent
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        disabled={currentPage === 1}
                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                        className="px-3 py-1.5 sm:py-1 border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                      >
                        Prev
                      </button>
                      <span className="px-2 font-semibold text-slate-700">
                        {currentPage} / {totalDailyPages}
                      </span>
                      <button
                        disabled={currentPage === totalDailyPages}
                        onClick={() => setCurrentPage((p) => Math.min(totalDailyPages, p + 1))}
                        className="px-3 py-1.5 sm:py-1 border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </div>

                {/* Right 4 Columns: Monthly Summary, Date-wise list, Shortage Alert */}
                <div className="lg:col-span-4 space-y-4 sm:space-y-5 min-w-0">
                  {/* Monthly Summary */}
                  <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs space-y-4 overflow-hidden">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        {selectedSemester ? `Semester ${selectedSemester} Summary` : 'Monthly Attendance Summary'}
                      </h3>
                      <p className="text-xs text-slate-400">
                        {registerData.monthly_chart?.length || 0} recording days tracked
                      </p>
                    </div>

                    <div className="flex items-center justify-between">
                      <div className="text-2xl sm:text-3xl font-black text-slate-900">
                        {kpi.monthly_percentage ?? 0.0}%
                      </div>
                      <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        Cohort Rate
                      </span>
                    </div>

                    {/* Vertical Bar Graph Visual */}
                    <div className="pt-2 border-b border-slate-100 pb-3">
                      {registerData.monthly_chart && registerData.monthly_chart.length > 0 ? (
                        <div className="overflow-x-auto pb-2 scrollbar-thin">
                          <div className="flex items-end gap-2.5 h-32 px-1 min-w-full justify-start">
                            {registerData.monthly_chart.map((bar, idx) => (
                              <div
                                key={idx}
                                className="flex-1 min-w-[36px] max-w-[48px] flex flex-col items-center gap-1.5 h-full justify-end shrink-0 group"
                              >
                                <span className="text-[10px] font-bold text-slate-500 group-hover:text-teal-700 transition">
                                  {bar.percentage}%
                                </span>
                                <div
                                  className="w-full max-w-[28px] bg-teal-700 group-hover:bg-teal-800 rounded-t-md transition-all duration-300"
                                  style={{ height: `${Math.max(12, Math.min(100, bar.percentage))}%` }}
                                  title={`${bar.day_label}: ${bar.percentage}%`}
                                />
                                <span className="text-[10px] text-slate-400 font-medium whitespace-nowrap">
                                  {bar.day_label}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div className="py-8 text-center text-xs text-slate-400">
                          No attendance recorded yet for {selectedSemester ? `Semester ${selectedSemester}` : 'this period'}.
                        </div>
                      )}
                    </div>

                    {registerData.monthly_summary_text && (
                      <p className="text-[11px] text-slate-500 text-center font-medium">
                        {registerData.monthly_summary_text}
                      </p>
                    )}
                  </div>

                  {/* Date-wise Recent Summary */}
                  <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs space-y-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">Recent Class Sessions</h3>
                      <p className="text-xs text-slate-400">Daily presence summary</p>
                    </div>

                    <div className="overflow-x-auto border border-slate-100 rounded-xl">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="bg-slate-50 text-slate-400 font-medium border-b border-slate-100">
                            <th className="py-2 px-3">Date</th>
                            <th className="py-2 px-3 text-center">Present</th>
                            <th className="py-2 px-3 text-center">Absent</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-slate-700 font-medium">
                          {sortedDateWiseHistory.length === 0 ? (
                            <tr>
                              <td colSpan={3} className="py-4 text-center text-slate-400">
                                No recent daily sessions found.
                              </td>
                            </tr>
                          ) : (
                            sortedDateWiseHistory.slice(0, 4).map((row, idx) => (
                              <tr key={idx} className="hover:bg-slate-50">
                                <td className="py-2.5 px-3 text-slate-600">{row.date}</td>
                                <td className="py-2.5 px-3 text-center font-bold text-slate-800">{row.present}</td>
                                <td className="py-2.5 px-3 text-center font-bold text-rose-600">{String(row.absent).padStart(2, '0')}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Below 75% Alert Notice Banner */}
                  <div className="p-4 bg-teal-50/70 border border-teal-200 rounded-2xl flex items-start gap-3">
                    <Info className="w-4 h-4 text-teal-700 mt-0.5 shrink-0" />
                    <div className="text-xs text-teal-950 leading-relaxed font-medium">
                      {registerData.shortage_alerts && registerData.shortage_alerts.length > 0 ? (
                        <span>
                          <strong className="font-bold text-rose-700">Attendance Shortage (&lt;75%):</strong>{' '}
                          {registerData.shortage_alerts.map((s) => `${s.name} (${s.percentage}%)`).join(', ')}. Action required.
                        </span>
                      ) : (
                        <span>
                          No attendance shortage alerts recorded for {selectedSemester ? `Semester ${selectedSemester}` : 'this class'}.
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* VIEW 1B: TODAY'S DAILY ATTENDANCE MARKING SHEET */}
          {viewMode === 'marking' && (
            <div className="space-y-4 sm:space-y-6">
              {!canEditDaily && (
                <div className="p-3.5 sm:p-4 bg-amber-50 border border-amber-300 text-amber-900 rounded-2xl flex items-start sm:items-center gap-3 shadow-xs">
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
                  <div className="text-xs leading-relaxed">
                    <span className="font-bold">
                      {isDailyBlockedByLeave ? 'Blocked by Approved Leave:' : 'Attendance Session Locked:'}
                    </span>{' '}
                    {isDailyBlockedByLeave
                      ? dailySessionData?.blocked_reason ||
                        'You are on approved leave for this date and cannot mark or edit daily attendance.'
                      : 'The 24-hour editing window for this date has expired, or you are viewing a previous semester archive.'}
                  </div>
                </div>
              )}

              {canEditDaily && isDailyRecorded && (
                <div className="p-3 sm:p-3.5 bg-blue-50 border border-blue-200 text-blue-900 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div className="flex items-start sm:items-center gap-2">
                    <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5 sm:mt-0" />
                    <span>Attendance already recorded for this date. You may modify records within the 24-hour window.</span>
                  </div>
                  {dailySessionData?.marked_by && (
                    <span className="text-[11px] font-mono text-blue-700 font-bold shrink-0">
                      Marked by: {dailySessionData.marked_by}
                    </span>
                  )}
                </div>
              )}

              {canEditDaily && (!isDailyRecorded || dailyMarkingSummary.unmarked > 0) && (
                <div className="p-3.5 sm:p-4 bg-teal-50 border border-teal-300 text-teal-950 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs shadow-xs">
                  <div className="flex items-start sm:items-center gap-3">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse shrink-0 mt-1 sm:mt-0"></span>
                    <div>
                      <span className="font-bold text-teal-950 text-xs sm:text-sm block">Take Attendance — Session Unmarked</span>
                      <span className="text-teal-700">Attendance has not been submitted for this session. Mark each student&apos;s status below.</span>
                    </div>
                  </div>
                  {dailyMarkingSummary.unmarked > 0 && (
                    <span className="self-start sm:self-auto px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 rounded-xl font-bold font-mono shrink-0">
                      {dailyMarkingSummary.unmarked} Unmarked
                    </span>
                  )}
                </div>
              )}

              {/* 4 Summary Stat Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                <div className="bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200 shadow-xs flex items-center gap-3 sm:gap-4 min-w-0">
                  <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-cyan-50 border border-cyan-100 flex items-center justify-center text-cyan-600 shrink-0">
                    <Users className="w-5 h-5 sm:w-6 sm:h-6" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] sm:text-xs font-medium text-slate-400 truncate">Total Students</p>
                    <div className="text-xl sm:text-2xl font-black text-slate-900">{dailyMarkingSummary.total}</div>
                    <p className="text-[10px] sm:text-[11px] text-slate-400 truncate">{currentClassInfo.name || 'Class Cohort'}</p>
                  </div>
                </div>

                <div className="bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200 shadow-xs flex items-center gap-3 sm:gap-4 min-w-0">
                  <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600 shrink-0">
                    <CheckCircle2 className="w-5 h-5 sm:w-6 sm:h-6" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] sm:text-xs font-medium text-slate-400 truncate">Present Today</p>
                    <div className="text-xl sm:text-2xl font-black text-slate-900">{dailyMarkingSummary.present}</div>
                    <p className="text-[10px] sm:text-[11px] text-slate-400 truncate">{dailyMarkingSummary.rate}% presence</p>
                  </div>
                </div>

                <div className="bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200 shadow-xs flex items-center gap-3 sm:gap-4 min-w-0">
                  <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-rose-50 border border-rose-100 flex items-center justify-center text-rose-600 shrink-0">
                    <XCircle className="w-5 h-5 sm:w-6 sm:h-6" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] sm:text-xs font-medium text-slate-400 truncate">Absent Today</p>
                    <div className="text-xl sm:text-2xl font-black text-rose-600">{String(dailyMarkingSummary.absent).padStart(2, '0')}</div>
                    <p className="text-[10px] sm:text-[11px] text-slate-400 truncate">
                      {dailyMarkingSummary.total > 0 ? (((dailyMarkingSummary.absent) / dailyMarkingSummary.total) * 100).toFixed(1) : 0}% absence
                    </p>
                  </div>
                </div>

                <div className="bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200 shadow-xs flex items-center gap-3 sm:gap-4 min-w-0">
                  <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-amber-50 border border-amber-100 flex items-center justify-center text-amber-600 shrink-0">
                    <Clock className="w-5 h-5 sm:w-6 sm:h-6" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] sm:text-xs font-medium text-slate-400 truncate">Late / Excused</p>
                    <div className="text-xl sm:text-2xl font-black text-slate-900">{dailyMarkingSummary.late + dailyMarkingSummary.excused}</div>
                    <p className="text-[10px] sm:text-[11px] text-slate-400 truncate">
                      {dailyMarkingSummary.late} late &bull; {dailyMarkingSummary.excused} excused
                    </p>
                  </div>
                </div>
              </div>

              {/* Quick Action Bar */}
              <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 sm:gap-4">
                <div className="relative w-full md:w-96">
                  <input
                    type="text"
                    placeholder="Search by student name, roll number..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white transition"
                  />
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-slate-600 mr-1 hidden sm:inline">Quick Mark:</span>
                  <button
                    type="button"
                    disabled={!canEditDaily}
                    onClick={() => handleDailyMarkAll('PRESENT')}
                    className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 bg-teal-700 hover:bg-teal-800 text-white rounded-xl text-xs font-bold shadow-2xs transition disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  >
                    <Check className="w-3.5 h-3.5" />
                    All Present
                  </button>
                  <button
                    type="button"
                    disabled={!canEditDaily}
                    onClick={() => handleDailyMarkAll('ABSENT')}
                    className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  >
                    <X className="w-3.5 h-3.5" />
                    All Absent
                  </button>
                  <button
                    type="button"
                    disabled={!canEditDaily}
                    onClick={handleDailyClearAll}
                    className="flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 bg-white hover:bg-slate-50 text-slate-600 border border-slate-200 rounded-xl text-xs font-semibold transition disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    Reset
                  </button>
                </div>
              </div>

              {/* Daily Marking Container (Mobile Cards + Desktop Table) */}
              <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
                {/* Mobile Card Marking View (< md) */}
                <div className="md:hidden divide-y divide-slate-100">
                  {dailyStudentsList.length === 0 ? (
                    <div className="py-12 text-center text-xs text-slate-400 font-medium px-4">
                      No students enrolled in this class roster.
                    </div>
                  ) : (
                    dailyStudentsList.map((student, idx) => {
                      const studentName = student.name || student.full_name;
                      const currentRec = dailyRecords[student.enrollment_id] || { status: null, late_time: '', remarks: '' };

                      return (
                        <div key={student.enrollment_id} className="p-3.5 space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="text-[11px] font-bold text-slate-400 w-5 shrink-0">{idx + 1}.</span>
                              {student.avatar ? (
                                <img src={student.avatar} alt={studentName} className="w-8 h-8 rounded-full object-cover shrink-0" />
                              ) : (
                                <div className="w-8 h-8 rounded-full bg-slate-100 border border-slate-200 text-slate-700 font-bold text-xs flex items-center justify-center shrink-0">
                                  {getInitials(studentName)}
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="font-bold text-xs text-slate-900 truncate">{studentName}</div>
                                <div className="text-[10px] text-slate-400 font-mono truncate">
                                  Roll: {student.roll_number} &bull; ID: {student.admission_number || student.student_id}
                                </div>
                              </div>
                            </div>

                            <div className="shrink-0">
                              {!currentRec.status && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-500 border border-slate-200">
                                  Unmarked
                                </span>
                              )}
                              {currentRec.status === 'PRESENT' && (
                                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  P
                                </span>
                              )}
                              {currentRec.status === 'ABSENT' && (
                                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                  A
                                </span>
                              )}
                              {currentRec.status === 'LATE' && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300">
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                                  <span>P</span>
                                  <span className="text-amber-700 font-semibold">(Late)</span>
                                </span>
                              )}
                              {currentRec.status === 'EXCUSED' && (
                                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
                                  E
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-4 p-1 bg-slate-100 rounded-xl gap-1">
                            {['PRESENT', 'ABSENT', 'LATE', 'EXCUSED'].map((stKey) => (
                              <button
                                key={stKey}
                                type="button"
                                disabled={!canEditDaily}
                                onClick={() => handleDailyStatus(student.enrollment_id, stKey)}
                                className={`py-2 rounded-lg font-bold text-[11px] transition cursor-pointer ${
                                  currentRec.status === stKey
                                    ? stKey === 'PRESENT'
                                      ? 'bg-emerald-600 text-white shadow-2xs'
                                      : stKey === 'ABSENT'
                                      ? 'bg-rose-600 text-white shadow-2xs'
                                      : stKey === 'LATE'
                                      ? 'bg-amber-500 text-white shadow-2xs'
                                      : 'bg-sky-600 text-white shadow-2xs'
                                    : 'text-slate-600 hover:bg-white'
                                }`}
                              >
                                {stKey.charAt(0) + stKey.slice(1).toLowerCase()}
                              </button>
                            ))}
                          </div>

                          {currentRec.status === 'LATE' && (
                            <div className="flex items-center justify-between gap-2 bg-amber-50/80 px-2.5 py-1.5 rounded-lg border border-amber-200">
                              <div className="flex items-center gap-1.5">
                                <Clock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                                <span className="text-[11px] font-bold text-amber-800">Arrival Time:</span>
                              </div>
                              <input
                                type="time"
                                disabled={!canEditDaily}
                                value={currentRec.late_time || ''}
                                onChange={(e) => handleDailyLateTime(student.enrollment_id, e.target.value)}
                                className="px-2 py-1 text-xs font-semibold bg-white border border-amber-300 rounded text-amber-900 focus:outline-none focus:ring-1 focus:ring-amber-500"
                                required
                              />
                            </div>
                          )}

                          <input
                            type="text"
                            disabled={!canEditDaily}
                            placeholder="Note (e.g. sick, permission)..."
                            value={currentRec.remarks || ''}
                            onChange={(e) => handleDailyRemark(student.enrollment_id, e.target.value)}
                            className="w-full text-xs px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-teal-600 focus:bg-white transition disabled:opacity-50"
                          />
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Desktop Table Marking View (>= md) */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                        <th className="py-3.5 px-4 w-12 text-center">#</th>
                        <th className="py-3.5 px-4 w-28">Roll No</th>
                        <th className="py-3.5 px-4">Student Name</th>
                        <th className="py-3.5 px-6 w-96">Mark Status</th>
                        <th className="py-3.5 px-4 w-64">Remarks (Optional)</th>
                        <th className="py-3.5 px-4 w-24 text-center">Current</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {dailyStudentsList.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-12 text-center text-slate-400 font-medium">
                            No students enrolled in this class roster.
                          </td>
                        </tr>
                      ) : (
                        dailyStudentsList.map((student, idx) => {
                          const studentName = student.name || student.full_name;
                          const currentRec = dailyRecords[student.enrollment_id] || { status: null, late_time: '', remarks: '' };

                          return (
                            <tr key={student.enrollment_id} className="hover:bg-slate-50 transition">
                              <td className="py-3 px-4 font-semibold text-slate-500 text-center">
                                {idx + 1}
                              </td>
                              <td className="py-3 px-4 font-mono font-bold text-slate-700">
                                {student.roll_number}
                              </td>
                              <td className="py-3 px-4">
                                <div className="flex items-center gap-3">
                                  {student.avatar ? (
                                    <img src={student.avatar} alt={studentName} className="w-8 h-8 rounded-full object-cover shrink-0" />
                                  ) : (
                                    <div className="w-8 h-8 rounded-full bg-slate-100 border border-slate-200 text-slate-700 font-bold text-xs flex items-center justify-center shrink-0">
                                      {getInitials(studentName)}
                                    </div>
                                  )}
                                  <div>
                                    <div className="font-bold text-slate-900">{studentName}</div>
                                    <div className="text-[10px] text-slate-400 font-mono">ID: {student.admission_number || student.student_id}</div>
                                  </div>
                                </div>
                              </td>
                              <td className="py-3 px-6">
                                <div className="inline-flex p-1 bg-slate-100 rounded-xl gap-1">
                                  <button
                                    type="button"
                                    disabled={!canEditDaily}
                                    onClick={() => handleDailyStatus(student.enrollment_id, 'PRESENT')}
                                    className={`px-3 py-1 rounded-lg font-bold text-xs transition cursor-pointer ${
                                      currentRec.status === 'PRESENT'
                                        ? 'bg-emerald-600 text-white shadow-2xs'
                                        : 'text-slate-600 hover:bg-white hover:text-emerald-700'
                                    }`}
                                  >
                                    Present
                                  </button>

                                  <button
                                    type="button"
                                    disabled={!canEditDaily}
                                    onClick={() => handleDailyStatus(student.enrollment_id, 'ABSENT')}
                                    className={`px-3 py-1 rounded-lg font-bold text-xs transition cursor-pointer ${
                                      currentRec.status === 'ABSENT'
                                        ? 'bg-rose-600 text-white shadow-2xs'
                                        : 'text-slate-600 hover:bg-white hover:text-rose-700'
                                    }`}
                                  >
                                    Absent
                                  </button>

                                  <button
                                    type="button"
                                    disabled={!canEditDaily}
                                    onClick={() => handleDailyStatus(student.enrollment_id, 'LATE')}
                                    className={`px-2.5 py-1 rounded-lg font-bold text-xs transition cursor-pointer ${
                                      currentRec.status === 'LATE'
                                        ? 'bg-amber-500 text-white shadow-2xs'
                                        : 'text-slate-600 hover:bg-white hover:text-amber-700'
                                    }`}
                                  >
                                    Late
                                  </button>

                                  <button
                                    type="button"
                                    disabled={!canEditDaily}
                                    onClick={() => handleDailyStatus(student.enrollment_id, 'EXCUSED')}
                                    className={`px-2.5 py-1 rounded-lg font-bold text-xs transition cursor-pointer ${
                                      currentRec.status === 'EXCUSED'
                                        ? 'bg-sky-600 text-white shadow-2xs'
                                        : 'text-slate-600 hover:bg-white hover:text-sky-700'
                                    }`}
                                  >
                                    Excused
                                  </button>
                                </div>

                                {currentRec.status === 'LATE' && (
                                  <div className="flex items-center gap-1.5 mt-2 bg-amber-50/80 px-2 py-1 rounded-lg border border-amber-200">
                                    <Clock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                                    <span className="text-[10px] font-bold text-amber-800 shrink-0">Arrival Time:</span>
                                    <input
                                      type="time"
                                      disabled={!canEditDaily}
                                      value={currentRec.late_time || ''}
                                      onChange={(e) => handleDailyLateTime(student.enrollment_id, e.target.value)}
                                      className="px-2 py-0.5 text-xs font-semibold bg-white border border-amber-300 rounded text-amber-900 focus:outline-none focus:ring-1 focus:ring-amber-500"
                                      required
                                    />
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-4">
                                <input
                                  type="text"
                                  disabled={!canEditDaily}
                                  placeholder="Note (e.g. sick, permission)..."
                                  value={currentRec.remarks || ''}
                                  onChange={(e) => handleDailyRemark(student.enrollment_id, e.target.value)}
                                  className="w-full text-xs px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-teal-600 focus:bg-white transition disabled:opacity-50"
                                />
                              </td>
                              <td className="py-3 px-4 text-center">
                                {!currentRec.status && (
                                  <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-slate-100 text-slate-500 border border-slate-200">
                                    Unmarked
                                  </span>
                                )}
                                {currentRec.status === 'PRESENT' && (
                                  <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                    P
                                  </span>
                                )}
                                {currentRec.status === 'ABSENT' && (
                                  <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                    A
                                  </span>
                                )}
                                {currentRec.status === 'LATE' && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300 shadow-2xs whitespace-nowrap" title={currentRec.late_time ? `Present - Arrived late at ${currentRec.late_time}` : 'Present (Late)'}>
                                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                                    <span>P</span>
                                    <span className="text-amber-700 font-semibold">
                                      (Late{currentRec.late_time ? ` · ${currentRec.late_time}` : ''})
                                    </span>
                                  </span>
                                )}
                                {currentRec.status === 'EXCUSED' && (
                                  <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
                                    E
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Bottom Footer Bar */}
                <div className="p-3.5 sm:p-4 sm:px-6 bg-white border-t border-slate-200 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 sm:gap-4">
                  <div className="text-[11px] sm:text-xs font-bold text-slate-700 text-center sm:text-left">
                    Summary: <span className="text-emerald-700">{dailyMarkingSummary.present} Present</span> &bull;{' '}
                    <span className="text-rose-600">{dailyMarkingSummary.absent} Absent</span> &bull;{' '}
                    <span className="text-amber-600">{dailyMarkingSummary.late} Late</span> &bull;{' '}
                    <span className="text-sky-600">{dailyMarkingSummary.excused} Excused</span>
                    {dailyMarkingSummary.unmarked > 0 && (
                      <span> &bull; <span className="text-amber-700 font-bold">{dailyMarkingSummary.unmarked} Unmarked</span></span>
                    )}
                  </div>

                  <div className="flex items-center gap-2.5 sm:gap-3">
                    <button
                      type="button"
                      onClick={() => setViewMode('register')}
                      className="flex-1 sm:flex-initial px-4 sm:px-5 py-2.5 sm:py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
                    >
                      Cancel
                    </button>

                    <button
                      type="button"
                      disabled={saving || !canEditDaily}
                      onClick={handleSaveDailyAttendance}
                      className={`flex-2 sm:flex-initial flex items-center justify-center gap-2 px-5 sm:px-6 py-2.5 rounded-xl text-xs font-bold text-white shadow-xs transition cursor-pointer ${
                        !canEditDaily
                          ? 'bg-slate-400 cursor-not-allowed'
                          : 'bg-teal-700 hover:bg-teal-800'
                      }`}
                    >
                      <Save className="w-4 h-4 shrink-0" />
                      <span>{saving ? 'Saving...' : 'Save Daily Attendance'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* MODE 2: SUBJECT LECTURE PERIOD ATTENDANCE                      */}
      {/* ============================================================== */}
      {attendanceType === 'lecture' && (
        <div className="space-y-4 sm:space-y-6">
          {/* Lecture Setup Card */}
          <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-teal-700 uppercase tracking-wider">
                <BookOpen className="w-4 h-4 shrink-0" />
                <span>Subject Lecture Period Configuration</span>
                {selectedLectureAssignment && (
                  canEditLecture ? (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 normal-case tracking-normal">
                      Editable · Assigned to You
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 normal-case tracking-normal">
                      Read-Only Mode
                    </span>
                  )
                )}
              </div>

              {/* Admin-Enabled Semester Selector (Matching Daily Attendance) */}
              {combinedLectureSemesters.length > 0 && (
                <div className="flex items-center justify-between sm:justify-start gap-2 bg-teal-50/70 border border-teal-200 rounded-xl px-3 py-2 sm:py-1.5">
                  <div className="flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                    <span className="text-[11px] font-bold text-teal-800">Semester:</span>
                  </div>
                  <select
                    value={selectedLectureSemester ?? ''}
                    onChange={(e) => handleLectureSemesterChange(e.target.value)}
                    aria-label="Subject Lecture Semester"
                    className="bg-transparent text-xs font-extrabold text-teal-950 outline-none cursor-pointer"
                  >
                    {combinedLectureSemesters.map((sem) => (
                      <option key={sem.semester_number} value={sem.semester_number}>
                        Semester {sem.semester_number}{' '}
                        {sem.is_active_semester ? '(Active)' : '(Inactive · View Only)'}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3.5 sm:gap-4">
              {/* Assignment Select (Own subjects + Other class subjects in selected semester) */}
              <div className="sm:col-span-2 space-y-1">
                <label className="text-xs font-bold text-slate-700">Subject &amp; Assigned Faculty</label>
                <select
                  value={selectedAssignmentId ?? ''}
                  onChange={(e) => setSelectedAssignmentId(e.target.value)}
                  className="w-full px-3 py-2.5 sm:py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white transition cursor-pointer"
                >
                  {groupedLectureAssignments.length === 0 ? (
                    <option value="">
                      No subject assignments found{selectedLectureSemester ? ` for Semester ${selectedLectureSemester}` : ''}
                    </option>
                  ) : (
                    groupedLectureAssignments.map((entry) => {
                      if (entry.type === 'group') {
                        return (
                          <optgroup key={entry.key} label={entry.label}>
                            {entry.items.map((a) => {
                              const aId = a.id ?? a.assignment_id;
                              const isOwn = a.is_own_assignment !== false;
                              const facName = a.assigned_teacher_name || a.teacher_name || 'Assigned';
                              const rolePrefix = a.co_teacher_role || 'Faculty';
                              const facLabel = isOwn
                                ? `Your Subject · Co-Taught (${facName})`
                                : `${rolePrefix}: ${facName} · View Only`;
                              const semTag = a.is_active_semester === false ? ' · Inactive Sem' : '';
                              return (
                                <option key={aId} value={aId}>
                                  {a.subject_code || a.subject?.code} - {a.subject_name || a.subject?.name} ({facLabel}
                                  {semTag})
                                </option>
                              );
                            })}
                          </optgroup>
                        );
                      }
                      const a = entry.item;
                      const aId = a.id ?? a.assignment_id;
                      const isOwn = a.is_own_assignment !== false;
                      const facLabel = isOwn
                        ? 'Your Subject'
                        : `Faculty: ${a.assigned_teacher_name || a.teacher_name || 'Assigned'} · View Only`;
                      const semTag = a.is_active_semester === false ? ' · Inactive Sem' : '';
                      return (
                        <option key={aId} value={aId}>
                          {a.subject_code || a.subject?.code} - {a.subject_name || a.subject?.name} •{' '}
                          {a.class_name || a.academic_class_name || 'Class Cohort'} ({facLabel}
                          {semTag})
                        </option>
                      );
                    })
                  )}
                </select>
              </div>

              {/* Date Select */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">Lecture Date</label>
                <input
                  type="date"
                  max={todayISO}
                  value={lectureDate ?? todayISO}
                  onChange={(e) => handleLectureDateChange(e.target.value)}
                  className="w-full px-3 py-2.5 sm:py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white transition cursor-pointer"
                />
              </div>

              {/* Period Select (Auto-detected from Timetable/Substitutions + Manual Override) */}
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-1.5">
                  <label className="text-xs font-bold text-slate-700">Period Slot</label>
                  {(lecturePeriodMeta.periodSource === 'timetable' ||
                    lecturePeriodMeta.periodSource === 'substitution') && (
                    <span
                      className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200 whitespace-nowrap"
                      title={lecturePeriodMeta.autoDetectedReason || 'Auto-detected from timetable'}
                    >
                      {lecturePeriodMeta.periodSource === 'substitution' ? 'Sub · Timetable' : 'Auto · Timetable'}
                    </span>
                  )}
                  {lecturePeriodMeta.periodSource === 'manual' &&
                    lecturePeriodMeta.autoDetectedPeriod &&
                    Number(lecturePeriod) !== Number(lecturePeriodMeta.autoDetectedPeriod) && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">
                        Override (Scheduled: P{lecturePeriodMeta.autoDetectedPeriod})
                      </span>
                    )}
                </div>
                <select
                  value={lecturePeriod ?? 1}
                  onChange={(e) => handleManualLecturePeriodChange(e.target.value)}
                  aria-label="Lecture Period Slot"
                  className="w-full px-3 py-2.5 sm:py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white transition cursor-pointer"
                >
                  {(lecturePeriodMeta.configuredPeriods?.length > 0
                    ? lecturePeriodMeta.configuredPeriods
                    : [1, 2, 3, 4, 5, 6, 7, 8].map((p) => ({ period_number: p, name: `Period ${p}`, timing: '' }))
                  ).map((pObj) => {
                    const pNum = pObj.period_number;
                    const isSched = pObj.is_scheduled || lecturePeriodMeta.scheduledPeriods?.some((sp) => Number(sp.period_number) === Number(pNum));
                    const isRecOnDate = lecturePeriodMeta.recordedPeriodsOnDate?.some((rp) => Number(rp.period_number) === Number(pNum));
                    const tags = [];
                    if (isSched) tags.push(pObj.is_substitution ? 'Substitution' : 'Timetable');
                    if (isRecOnDate) tags.push('Recorded');
                    const timingStr = pObj.timing ? ` · ${pObj.timing}` : '';
                    const tagStr = tags.length > 0 ? ` [${tags.join(' / ')}]` : '';
                    return (
                      <option key={pNum} value={pNum}>
                        {pObj.name || `Period ${pNum}`}{timingStr}{tagStr}
                      </option>
                    );
                  })}
                </select>
                {lecturePeriodMeta.autoDetectedReason && (
                  <p className="text-[10.5px] font-medium text-teal-700 truncate" title={lecturePeriodMeta.autoDetectedReason}>
                    {lecturePeriodMeta.autoDetectedReason}
                  </p>
                )}
              </div>
            </div>

            {/* Lecture Topic / Remarks Input */}
            <div className="space-y-1 pt-1">
              <label className="text-xs font-bold text-slate-700">Topic / Lecture Remarks (Optional)</label>
              <input
                type="text"
                disabled={!canEditLecture}
                placeholder={
                  canEditLecture
                    ? 'e.g. Module 3: Cyber Security Vulnerability Analysis & Buffer Overflows'
                    : 'View-Only mode: topic entry disabled'
                }
                value={lectureRemarks ?? ''}
                onChange={(e) => setLectureRemarks(e.target.value)}
                className="w-full px-3 py-2.5 sm:py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white transition disabled:opacity-60 disabled:cursor-not-allowed"
              />
            </div>
          </div>

          {/* Read-Only Permission Banner */}
          {selectedLectureAssignment && !canEditLecture && (
            <div className="p-3.5 sm:p-4 bg-amber-50 border border-amber-300 text-amber-950 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
              <div className="flex items-start sm:items-center gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
                <div className="text-xs leading-relaxed">
                  <span className="font-bold">Read-Only Mode: </span>
                  {selectedLectureAssignment.is_own_assignment === false
                    ? `This subject is assigned to ${
                        selectedLectureAssignment.assigned_teacher_name ||
                        lectureRosterMeta.assignedTeacherName ||
                        'another faculty member'
                      }. As Class Teacher, you can inspect recorded sessions and student attendance, while marking is restricted to the assigned teacher.`
                    : !isLectureToday
                    ? `Viewing past date (${formatDateDisplay(lectureDate)}). Class Teachers can only mark or edit lecture attendance for today's date (${todayISO}).`
                    : selectedLectureAssignment.is_active_semester === false
                    ? `Semester ${selectedLectureAssignment.semester_number} is currently turned off or archived in Admin settings. You can view recorded attendance, while marking is disabled.`
                    : lectureRosterMeta.blockedByLeave
                    ? lectureRosterMeta.blockedReason || 'You are on approved leave for this period.'
                    : lectureRosterMeta.isLocked
                    ? 'This attendance session is locked (24-hour edit window expired or locked by HOD).'
                    : 'Attendance marking is disabled for this session.'}
                </div>
              </div>
              {!isLectureToday && (
                <button
                  type="button"
                  onClick={() => handleLectureDateChange(todayISO)}
                  className="self-start sm:self-auto px-3 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 text-xs font-bold transition cursor-pointer shrink-0"
                >
                  Jump to Today
                </button>
              )}
            </div>
          )}

          {/* Recorded Lecture Sessions History (Chronological, Newest Date First) */}
          {selectedAssignmentId && (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
              <div className="px-4 sm:px-5 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-teal-700" />
                  <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                    Recorded Lecture Sessions ({lectureHistory.length})
                  </h3>
                </div>
                <span className="text-[11px] font-semibold text-slate-500">
                  {selectedLectureAssignment?.subject_code} · {selectedLectureAssignment?.assigned_teacher_name || 'Faculty'}
                </span>
              </div>
              {loadingLectureHistory ? (
                <div className="py-6 text-center text-xs text-slate-400">Loading recorded lecture sessions...</div>
              ) : lectureHistory.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400">
                  No lecture attendance sessions recorded yet for this subject.
                </div>
              ) : (
                <div className="overflow-x-auto max-h-56">
                  <table className="w-full text-left text-xs min-w-[540px]">
                    <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-100 sticky top-0">
                      <tr>
                        <th className="py-2 px-4">Date</th>
                        <th className="py-2 px-3">Period</th>
                        <th className="py-2 px-3">Present / Total</th>
                        <th className="py-2 px-3">Rate</th>
                        <th className="py-2 px-4 text-right">Inspect</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {lectureHistory.map((sess) => {
                        const isSelectedSess =
                          sess.session_date === lectureDate &&
                          Number(sess.period_number) === Number(lecturePeriod);
                        return (
                          <tr
                            key={sess.id}
                            className={isSelectedSess ? 'bg-teal-50/70' : 'hover:bg-slate-50/70'}
                          >
                            <td className="py-2 px-4 font-bold text-slate-800 whitespace-nowrap">
                              {sess.session_date}
                            </td>
                            <td className="py-2 px-3 font-semibold text-slate-700">
                              Period {sess.period_number}
                            </td>
                            <td className="py-2 px-3 text-slate-700">
                              <span className="font-bold text-emerald-700">
                                {(sess.present_count || 0) + (sess.late_count || 0)}
                              </span>{' '}
                              / {sess.total_students || 0}
                            </td>
                            <td className="py-2 px-3 font-bold text-teal-700">
                              {sess.attendance_percentage ?? 0}%
                            </td>
                            <td className="py-2 px-4 text-right">
                              <button
                                type="button"
                                onClick={() => {
                                  const targetP = sess.period_number ? Number(sess.period_number) : null;
                                  if (sess.session_date === lectureDate && targetP) {
                                    handleManualLecturePeriodChange(targetP);
                                  } else {
                                    lecturePeriodOverrideRef.current = targetP;
                                    if (targetP) setLecturePeriod(targetP);
                                    setError(null);
                                    setLectureDate(sess.session_date);
                                  }
                                }}
                                className="px-2.5 py-1 rounded-lg border border-teal-200 bg-teal-50 hover:bg-teal-100 text-[#085447] text-[11px] font-bold transition cursor-pointer"
                              >
                                {isSelectedSess ? 'Viewing' : 'View Sheet'}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Multi-Department Filter Tabs (when students span multiple departments) */}
          <DepartmentFilterTabs
            roster={lectureStudents}
            selectedDepartment={lectureDepartment}
            onSelectDepartment={setLectureDepartment}
          />

          {/* Quick Action Bar for Lecture */}
          <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 sm:gap-4">
            <div className="relative w-full md:w-96">
              <input
                type="text"
                placeholder="Search enrolled students..."
                value={lectureSearch}
                onChange={(e) => setLectureSearch(e.target.value)}
                className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white transition"
              />
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-600 mr-1 hidden sm:inline">Quick Mark:</span>
              <button
                type="button"
                disabled={!canEditLecture}
                onClick={() => handleLectureMarkAll('PRESENT')}
                className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 bg-teal-700 hover:bg-teal-800 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold shadow-2xs transition cursor-pointer whitespace-nowrap"
              >
                <Check className="w-3.5 h-3.5" />
                All Present
              </button>
              <button
                type="button"
                disabled={!canEditLecture}
                onClick={() => handleLectureMarkAll('ABSENT')}
                className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 bg-rose-50 hover:bg-rose-100 disabled:bg-slate-100 disabled:text-slate-400 disabled:border-slate-200 disabled:cursor-not-allowed text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition cursor-pointer whitespace-nowrap"
              >
                <X className="w-3.5 h-3.5" />
                All Absent
              </button>
            </div>
          </div>

          {/* Lecture Student Marking Container (Mobile Cards + Desktop Table) */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            {/* Mobile Card Marking View (< md) */}
            <div className="md:hidden divide-y divide-slate-100">
              {lectureLoading ? (
                <div className="py-12 text-center text-xs text-slate-400 font-medium px-4">
                  Loading student roster for selected subject...
                </div>
              ) : filteredLectureStudents.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400 font-medium px-4">
                  No students enrolled or found for this subject assignment.
                </div>
              ) : (
                filteredLectureStudents.map((st, idx) => {
                  const enrId = st.enrollment_id || st.id;
                  const currentRec = lectureRecords[enrId] || { status: null, late_time: '', remarks: '' };

                  return (
                    <div key={enrId} className="p-3.5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="text-[11px] font-bold text-slate-400 w-5 shrink-0">{idx + 1}.</span>
                          {st.avatar ? (
                            <img src={st.avatar} alt={st.name || st.full_name} className="w-8 h-8 rounded-full object-cover shrink-0" />
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-slate-100 border border-slate-200 text-slate-700 font-bold text-xs flex items-center justify-center shrink-0">
                              {getInitials(st.name || st.full_name)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <div className="font-bold text-xs text-slate-900 truncate">{st.name || st.full_name}</div>
                              <StudentDepartmentBadge student={st} visible={hasMultipleLectureDepartments} />
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono truncate">
                              Roll: {st.roll_number} &bull; {st.admission_number || st.student_id || st.studentId}
                            </div>
                          </div>
                        </div>

                        <div className="shrink-0">
                          {!currentRec.status && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-500 border border-slate-200">
                              Unmarked
                            </span>
                          )}
                          {currentRec.status === 'PRESENT' && (
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              Present
                            </span>
                          )}
                          {currentRec.status === 'ABSENT' && (
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                              Absent
                            </span>
                          )}
                          {currentRec.status === 'LATE' && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300">
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                              <span>P</span>
                              <span className="text-amber-700 font-semibold">(Late)</span>
                            </span>
                          )}
                          {currentRec.status === 'EXCUSED' && (
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
                              Excused
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-4 p-1 bg-slate-100 rounded-xl gap-1">
                        {['PRESENT', 'ABSENT', 'LATE', 'EXCUSED'].map((stKey) => (
                          <button
                            key={stKey}
                            type="button"
                            disabled={!canEditLecture}
                            onClick={() => handleLectureSingleStatus(enrId, stKey)}
                            className={`py-2 rounded-lg font-bold text-[11px] transition disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer ${
                              currentRec.status === stKey
                                ? stKey === 'PRESENT'
                                  ? 'bg-emerald-600 text-white shadow-2xs'
                                  : stKey === 'ABSENT'
                                  ? 'bg-rose-600 text-white shadow-2xs'
                                  : stKey === 'LATE'
                                  ? 'bg-amber-500 text-white shadow-2xs'
                                  : 'bg-sky-600 text-white shadow-2xs'
                                : 'text-slate-600 hover:bg-white'
                            }`}
                          >
                            {stKey.charAt(0) + stKey.slice(1).toLowerCase()}
                          </button>
                        ))}
                      </div>

                      {currentRec.status === 'LATE' && (
                        <div className="flex items-center justify-between gap-2 bg-amber-50/80 px-2.5 py-1.5 rounded-lg border border-amber-200">
                          <div className="flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                            <span className="text-[11px] font-bold text-amber-800">Arrival Time:</span>
                          </div>
                          <input
                            type="time"
                            disabled={!canEditLecture}
                            value={currentRec.late_time || ''}
                            onChange={(e) => handleLectureLateTime(enrId, e.target.value)}
                            className="px-2 py-1 text-xs font-semibold bg-white border border-amber-300 rounded text-amber-900 focus:outline-none focus:ring-1 focus:ring-amber-500 disabled:opacity-60"
                            required
                          />
                        </div>
                      )}

                      <input
                        type="text"
                        disabled={!canEditLecture}
                        placeholder="Lecture notes..."
                        value={currentRec.remarks || ''}
                        onChange={(e) => handleLectureSingleRemark(enrId, e.target.value)}
                        className="w-full text-xs px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-teal-600 focus:bg-white transition disabled:opacity-60"
                      />
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Table Marking View (>= md) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                    <th className="py-3.5 px-4 w-12 text-center">#</th>
                    <th className="py-3.5 px-4 w-28">Roll No</th>
                    <th className="py-3.5 px-4">Student Name</th>
                    <th className="py-3.5 px-6 w-96">Period Attendance</th>
                    <th className="py-3.5 px-4 w-64">Remarks</th>
                    <th className="py-3.5 px-4 w-24 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lectureLoading ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400 font-medium">
                        Loading student roster for selected subject...
                      </td>
                    </tr>
                  ) : filteredLectureStudents.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400 font-medium">
                        No students enrolled or found for this subject assignment.
                      </td>
                    </tr>
                  ) : (
                    filteredLectureStudents.map((st, idx) => {
                      const enrId = st.enrollment_id || st.id;
                      const currentRec = lectureRecords[enrId] || { status: null, late_time: '', remarks: '' };

                      return (
                        <tr key={enrId} className="hover:bg-slate-50 transition">
                          <td className="py-3 px-4 font-semibold text-slate-500 text-center">
                            {idx + 1}
                          </td>
                          <td className="py-3 px-4 font-mono font-bold text-slate-700">
                            {st.roll_number}
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-3">
                              {st.avatar ? (
                                <img src={st.avatar} alt={st.name || st.full_name} className="w-8 h-8 rounded-full object-cover shrink-0" />
                              ) : (
                                <div className="w-8 h-8 rounded-full bg-slate-100 border border-slate-200 text-slate-700 font-bold text-xs flex items-center justify-center shrink-0">
                                  {getInitials(st.name || st.full_name)}
                                </div>
                              )}
                              <div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <div className="font-bold text-slate-900">{st.name || st.full_name}</div>
                                  <StudentDepartmentBadge student={st} visible={hasMultipleLectureDepartments} />
                                </div>
                                <div className="text-[10px] text-slate-400 font-mono">
                                  Admission: {st.admission_number || st.student_id || st.studentId}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-6">
                            <div className="inline-flex p-1 bg-slate-100 rounded-xl gap-1">
                              <button
                                type="button"
                                disabled={!canEditLecture}
                                onClick={() => handleLectureSingleStatus(enrId, 'PRESENT')}
                                className={`px-3 py-1 rounded-lg font-bold text-xs transition disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer ${
                                  currentRec.status === 'PRESENT'
                                    ? 'bg-emerald-600 text-white shadow-2xs'
                                    : 'text-slate-600 hover:bg-white hover:text-emerald-700'
                                }`}
                              >
                                Present
                              </button>

                              <button
                                type="button"
                                disabled={!canEditLecture}
                                onClick={() => handleLectureSingleStatus(enrId, 'ABSENT')}
                                className={`px-3 py-1 rounded-lg font-bold text-xs transition disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer ${
                                  currentRec.status === 'ABSENT'
                                    ? 'bg-rose-600 text-white shadow-2xs'
                                    : 'text-slate-600 hover:bg-white hover:text-rose-700'
                                }`}
                              >
                                Absent
                              </button>

                              <button
                                type="button"
                                disabled={!canEditLecture}
                                onClick={() => handleLectureSingleStatus(enrId, 'LATE')}
                                className={`px-2.5 py-1 rounded-lg font-bold text-xs transition disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer ${
                                  currentRec.status === 'LATE'
                                    ? 'bg-amber-500 text-white shadow-2xs'
                                    : 'text-slate-600 hover:bg-white hover:text-amber-700'
                                }`}
                              >
                                Late
                              </button>

                              <button
                                type="button"
                                disabled={!canEditLecture}
                                onClick={() => handleLectureSingleStatus(enrId, 'EXCUSED')}
                                className={`px-2.5 py-1 rounded-lg font-bold text-xs transition disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer ${
                                  currentRec.status === 'EXCUSED'
                                    ? 'bg-sky-600 text-white shadow-2xs'
                                    : 'text-slate-600 hover:bg-white hover:text-sky-700'
                                }`}
                              >
                                Excused
                              </button>
                            </div>

                            {currentRec.status === 'LATE' && (
                              <div className="flex items-center gap-1.5 mt-2 bg-amber-50/80 px-2 py-1 rounded-lg border border-amber-200">
                                <Clock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                                <span className="text-[10px] font-bold text-amber-800 shrink-0">Arrival Time:</span>
                                <input
                                  type="time"
                                  disabled={!canEditLecture}
                                  value={currentRec.late_time || ''}
                                  onChange={(e) => handleLectureLateTime(enrId, e.target.value)}
                                  className="px-2 py-0.5 text-xs font-semibold bg-white border border-amber-300 rounded text-amber-900 focus:outline-none focus:ring-1 focus:ring-amber-500 disabled:opacity-60"
                                  required
                                />
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <input
                              type="text"
                              disabled={!canEditLecture}
                              placeholder="Lecture notes..."
                              value={currentRec.remarks || ''}
                              onChange={(e) => handleLectureSingleRemark(enrId, e.target.value)}
                              className="w-full text-xs px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-teal-600 focus:bg-white transition disabled:opacity-60"
                            />
                          </td>
                          <td className="py-3 px-4 text-center">
                            {!currentRec.status && (
                              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-slate-100 text-slate-500 border border-slate-200">
                                Unmarked
                              </span>
                            )}
                            {currentRec.status === 'PRESENT' && (
                              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                Present
                              </span>
                            )}
                            {currentRec.status === 'ABSENT' && (
                              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                Absent
                              </span>
                            )}
                            {currentRec.status === 'LATE' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300 shadow-2xs whitespace-nowrap" title={currentRec.late_time ? `Present - Arrived late at ${currentRec.late_time}` : 'Present (Late)'}>
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                                <span>P</span>
                                <span className="text-amber-700 font-semibold">
                                  (Late{currentRec.late_time ? ` · ${currentRec.late_time}` : ''})
                                </span>
                              </span>
                            )}
                            {currentRec.status === 'EXCUSED' && (
                              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
                                Excused
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Lecture Bottom Bar */}
            <div className="p-3.5 sm:p-4 sm:px-6 bg-white border-t border-slate-200 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 sm:gap-4">
              <div className="text-[11px] sm:text-xs font-bold text-slate-700 text-center sm:text-left">
                Period {lecturePeriod} Roster: <span className="text-emerald-700">{lectureMarkingSummary.present} Present</span> &bull;{' '}
                <span className="text-rose-600">{lectureMarkingSummary.absent} Absent</span> &bull;{' '}
                <span className="text-amber-600">{lectureMarkingSummary.late} Late</span> &bull;{' '}
                <span className="text-slate-500">{lectureMarkingSummary.total} Total</span>
                {lectureMarkingSummary.unmarked > 0 && (
                  <span> &bull; <span className="text-amber-700 font-bold">{lectureMarkingSummary.unmarked} Unmarked</span></span>
                )}
              </div>

              <button
                type="button"
                disabled={saving || !canEditLecture || !selectedAssignmentId || lectureStudents.length === 0}
                onClick={handleSubmitLectureAttendance}
                className="w-full sm:w-auto flex items-center justify-center gap-2 px-6 py-2.5 bg-teal-700 hover:bg-teal-800 disabled:bg-slate-400 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold shadow-xs transition cursor-pointer"
              >
                <Save className="w-4 h-4 shrink-0" />
                <span>
                  {!canEditLecture
                    ? 'View-Only (Marking Disabled)'
                    : saving
                    ? 'Recording Period Attendance...'
                    : lectureRosterMeta?.sessionId
                    ? `Update Period ${lecturePeriod} Attendance`
                    : `Submit Period ${lecturePeriod} Attendance`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}