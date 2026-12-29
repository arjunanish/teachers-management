import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Search,
  Download,
  History,
  ArrowUpRight,
  Loader2,
  RefreshCw,
  Layers,
  BookOpen,
  Lock,
  Unlock,
  Clock,
  UserCheck,
  Calendar,
  CheckCircle2,
  AlertCircle,
  Edit3,
  Save,
  X,
} from 'lucide-react';
import { hodService } from '../../../api/hodService';
import { useResolvedReadOnly } from '../../../context/HodStreamContext';
import DepartmentFilterTabs, {
  extractRosterDepartments,
  filterAndSortRosterByDepartment,
  StudentDepartmentBadge,
} from '../../../components/subject_teacher/DepartmentFilterTabs';

export default function HodStudentAttendance({
  isPrincipalView = false,
  isPrincipalReadOnly = false,
  readOnly = false,
  canEdit = true,
  filterContext = null,
  onBackToStudents = null,
  onNavigateStudentModule = null,
}) {
  const isReadOnlyMode = useResolvedReadOnly({
    readOnly,
    isPrincipalReadOnly,
    isPrincipalView,
    canEdit,
  });
  const isEmbeddedReadOnly = Boolean(isReadOnlyMode && filterContext);
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();

  const SUB_NAV_TABS = [
    { name: 'Attendance', path: '/hod/students/attendance' },
    { name: 'Profile', path: '/hod/students/profile' },
    { name: 'Internals', path: '/hod/students/internals' },
    { name: 'Results', path: '/hod/students/results' },
    { name: 'Notes', path: '/hod/students/notes' },
    { name: 'Course Registration', path: '/hod/students/course-registration' },
    { name: 'Disciplinary', path: '/hod/students/disciplinary' },
  ];

  const getLocalDateOffsetISO = (offsetDays = 0) => {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const todayISO = getLocalDateOffsetISO(0);
  const yesterdayISO = getLocalDateOffsetISO(-1);
  const dayBeforeISO = getLocalDateOffsetISO(-2);

  const [activeTab, setActiveTab] = useState('Attendance');
  const [attendanceView, setAttendanceView] = useState('register'); // 'register' | 'subject_wise' | 'period_wise' | 'sessions'
  const [selectedDate, setSelectedDate] = useState(() => getLocalDateOffsetISO(0));
  const [dailyMeta, setDailyMeta] = useState(null);
  const [dailyEditMode, setDailyEditMode] = useState(false);
  const [dailyDrafts, setDailyDrafts] = useState({});
  const [savingDaily, setSavingDaily] = useState(false);
  const [dailyNotice, setDailyNotice] = useState(null);

  // Subject-Wise Attendance State
  const [hodSubjectOptions, setHodSubjectOptions] = useState([]);
  const [selectedSubjectAssignmentId, setSelectedSubjectAssignmentId] = useState('');
  const [subjectDate, setSubjectDate] = useState(() => getLocalDateOffsetISO(0));
  const [subjectPeriodFilter, setSubjectPeriodFilter] = useState('ALL');
  const [selectedSubjectSessionId, setSelectedSubjectSessionId] = useState('');
  const [subjectAttData, setSubjectAttData] = useState(null);
  const [loadingSubjectAtt, setLoadingSubjectAtt] = useState(false);
  const [subjectEditMode, setSubjectEditMode] = useState(false);
  const [subjectPeriod, setSubjectPeriod] = useState(1);
  const [subjectDrafts, setSubjectDrafts] = useState({});
  const [subjectDepartmentFilter, setSubjectDepartmentFilter] = useState('ALL');
  const [subjectSearchQuery, setSubjectSearchQuery] = useState('');
  const [savingSubjectAtt, setSavingSubjectAtt] = useState(false);
  const [subjectNotice, setSubjectNotice] = useState(null);

  // Period-Wise Class Attendance State
  const [periodWiseDate, setPeriodWiseDate] = useState(() => getLocalDateOffsetISO(0));
  const [periodWiseFilter, setPeriodWiseFilter] = useState('ALL');
  const [periodAttData, setPeriodAttData] = useState(null);
  const [loadingPeriodAtt, setLoadingPeriodAtt] = useState(false);
  const [expandedPeriodKey, setExpandedPeriodKey] = useState('');
  const [periodDepartmentFilter, setPeriodDepartmentFilter] = useState('ALL');
  const [periodSearchQuery, setPeriodSearchQuery] = useState('');
  const [periodNotice, setPeriodNotice] = useState(null);

  const [deptSessions, setDeptSessions] = useState([]);
  const [loadingDeptSessions, setLoadingDeptSessions] = useState(false);
  const [sessionFilterDate, setSessionFilterDate] = useState('');
  const [sessionPeriodFilter, setSessionPeriodFilter] = useState('ALL');
  const [sessionLockFilter, setSessionLockFilter] = useState('ALL');
  const [togglingSessionId, setTogglingSessionId] = useState(null);
  const [sessionNotice, setSessionNotice] = useState(null);
  const [cohorts, setCohorts] = useState([]);
  const [selectedBatch, setSelectedBatch] = useState(
    searchParams.get('batch') || location.state?.batch || ''
  );
  const [selectedSemester, setSelectedSemester] = useState(
    searchParams.get('semester') || (location.state?.semester ? String(location.state.semester) : '')
  );

  const [students, setStudents] = useState([]);
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [studentDetailData, setStudentDetailData] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  const selectedDateFormatted = useMemo(() => {
    try {
      const [y, m, d] = String(selectedDate).split('-').map(Number);
      const dt = new Date(y, (m || 1) - 1, d || 1);
      return dt.toLocaleDateString('en-GB', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      });
    } catch {
      return selectedDate;
    }
  }, [selectedDate]);

  const handleDailyDateChange = (nextDate) => {
    if (!nextDate) return;
    if (nextDate > todayISO) {
      setDailyNotice({ type: 'error', message: 'Future dates cannot be selected for attendance.' });
      setSelectedDate(todayISO);
      return;
    }
    setDailyNotice(null);
    setDailyEditMode(false);
    setSelectedDate(nextDate);
  };

  const handleSubjectDateChange = (nextDate) => {
    if (!nextDate) return;
    if (nextDate > todayISO) {
      setSubjectNotice({ type: 'error', message: 'Future dates cannot be selected for attendance.' });
      setSubjectDate(todayISO);
      return;
    }
    setSubjectNotice(null);
    setSubjectEditMode(false);
    setSelectedSubjectSessionId('');
    setSubjectDate(nextDate);
  };

  const handlePeriodWiseDateChange = (nextDate) => {
    if (!nextDate) return;
    if (nextDate > todayISO) {
      setPeriodNotice({ type: 'error', message: 'Future dates cannot be selected for attendance.' });
      setPeriodWiseDate(todayISO);
      return;
    }
    setPeriodNotice(null);
    setExpandedPeriodKey('');
    setPeriodWiseDate(nextDate);
  };

  // 1. Fetch Admin-Enabled Cohorts Only (Single Source of Truth)
  useEffect(() => {
    let isMounted = true;
    const fetchAdminCohorts = async () => {
      try {
        setLoading(true);
        const levelParams = filterContext?.academic_level
          ? { academic_level: filterContext.academic_level }
          : {};
        const [govRes, basketRes, classRes] = await Promise.all([
          hodService.getHodEnabledGovernance(levelParams).catch(() => []),
          hodService.getCourseBaskets({ is_active: true, ...levelParams }).catch(() => []),
          hodService.getClasses(levelParams).catch(() => []),
        ]);

        if (!isMounted) return;

        const govList = Array.isArray(govRes) ? govRes : [];
        const rawBaskets = Array.isArray(basketRes) ? basketRes : basketRes?.results || [];
        const rawClasses = Array.isArray(classRes) ? classRes : classRes?.results || [];

        const allowedPairs = new Set();
        govList.forEach((g) => {
          (g.enabled_semesters || []).forEach((s) => {
            allowedPairs.add(`${g.name}::${Number(s)}`);
          });
        });

        const filteredBaskets = rawBaskets.filter((b) => {
          const bName = b.admission_batch || b.academic_year_name;
          if (!bName || bName === 'College Level') return false;
          if (allowedPairs.size > 0) {
            return allowedPairs.has(`${bName}::${Number(b.semester_number)}`);
          }
          return true;
        });

        const formatted = filteredBaskets.map((b) => {
          const clsId = String(b.academic_class || b.academic_class_id || b.id);
          const matchedClass = rawClasses.find((c) => String(c.id) === clsId);
          const sem = Number(b.semester_number);
          const yr = matchedClass?.year_number || Math.ceil(sem / 2);
          const batchName = b.admission_batch || b.academic_year_name || '';
          const courseCode = matchedClass?.course?.code || b.department_code || 'DEPT';
          return {
            class_id: clsId,
            basket_id: b.id,
            sem_number: sem,
            year_number: yr,
            batch_name: batchName,
            course_code: courseCode,
          };
        });

        // Deduplicate by (batch_name + sem_number)
        const uniqueMap = new Map();
        formatted.forEach((item) => {
          const key = `${item.batch_name}::${item.sem_number}`;
          if (!uniqueMap.has(key)) {
            uniqueMap.set(key, item);
          }
        });
        const deduped = Array.from(uniqueMap.values());
        setCohorts(deduped);

        if (deduped.length > 0) {
          const ctxBatch = filterContext?.academic_year_name;
          const ctxSem = filterContext?.semester ? String(filterContext.semester) : '';
          const validBatch =
            ctxBatch && deduped.some((c) => c.batch_name === ctxBatch)
              ? ctxBatch
              : selectedBatch && deduped.some((c) => c.batch_name === selectedBatch)
              ? selectedBatch
              : deduped[0].batch_name;
          setSelectedBatch(validBatch);

          const semsForBatch = deduped
            .filter((c) => c.batch_name === validBatch)
            .map((c) => String(c.sem_number))
            .sort((a, b) => Number(a) - Number(b));

          if (ctxSem && semsForBatch.includes(ctxSem)) {
            setSelectedSemester(ctxSem);
          } else if (!selectedSemester || !semsForBatch.includes(String(selectedSemester))) {
            setSelectedSemester(semsForBatch[0] || '');
          }
        } else {
          setSelectedBatch('');
          setSelectedSemester('');
          setLoading(false);
        }
      } catch (err) {
        console.error('Failed to load Admin-enabled cohorts:', err);
        if (isMounted) setLoading(false);
      }
    };
    fetchAdminCohorts();
    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    if (!filterContext || cohorts.length === 0) return;
    const ctxBatch = filterContext.academic_year_name;
    if (ctxBatch && cohorts.some((c) => c.batch_name === ctxBatch) && selectedBatch !== ctxBatch) {
      setSelectedBatch(ctxBatch);
    }
    const targetBatch =
      ctxBatch && cohorts.some((c) => c.batch_name === ctxBatch) ? ctxBatch : selectedBatch;
    const ctxSem = filterContext.semester ? String(filterContext.semester) : '';
    const batchSems = cohorts
      .filter((c) => c.batch_name === targetBatch)
      .map((c) => String(c.sem_number));
    if (ctxSem && batchSems.includes(ctxSem) && String(selectedSemester) !== ctxSem) {
      setSelectedSemester(ctxSem);
    }
  }, [cohorts, filterContext?.academic_year_name, filterContext?.semester]);

  // Available Batches for Dropdown 1
  const availableBatches = useMemo(() => {
    return Array.from(new Set(cohorts.map((c) => c.batch_name)));
  }, [cohorts]);

  // Available Enabled Semesters for Dropdown 2 (Filtered by selectedBatch)
  const availableSemesters = useMemo(() => {
    if (!selectedBatch) return [];
    return cohorts
      .filter((c) => c.batch_name === selectedBatch)
      .map((c) => c.sem_number)
      .sort((a, b) => a - b);
  }, [cohorts, selectedBatch]);

  // Keep selectedSemester valid when selectedBatch changes
  useEffect(() => {
    if (availableSemesters.length > 0) {
      if (!selectedSemester || !availableSemesters.includes(Number(selectedSemester))) {
        setSelectedSemester(String(availableSemesters[0]));
      }
    } else {
      setSelectedSemester('');
    }
  }, [availableSemesters, selectedSemester]);

  const activeCohort = useMemo(() => {
    return (
      cohorts.find(
        (c) => c.batch_name === selectedBatch && String(c.sem_number) === String(selectedSemester)
      ) || null
    );
  }, [cohorts, selectedBatch, selectedSemester]);

  const selectedClassId = activeCohort?.class_id || '';

  useEffect(() => {
    if (activeCohort) {
      setSearchParams(
        {
          batch: activeCohort.batch_name,
          semester: String(activeCohort.sem_number),
          classId: String(activeCohort.class_id),
        },
        { replace: true }
      );
    }
  }, [activeCohort, setSearchParams]);

  // 2. Fetch Live Enrolled Students & Date-Specific Daily Attendance Status
  const fetchStudents = useCallback(async () => {
    if (!selectedClassId || !selectedSemester) {
      setStudents([]);
      setDailyMeta(null);
      setLoading(false);
      return;
    }
    try {
      setRefreshing(true);
      const [rosterRes, dailyRes] = await Promise.all([
        hodService
          .getStudentsByClass(selectedClassId, { semester: selectedSemester })
          .catch(() => null),
        hodService
          .getDailyAttendanceSession({
            academic_class_id: selectedClassId,
            semester: selectedSemester,
            date: selectedDate,
          })
          .catch(() => null),
      ]);

      const rosterList = Array.isArray(rosterRes)
        ? rosterRes
        : rosterRes?.results || rosterRes?.students || [];
      const pctByEnrollmentId = new Map();
      rosterList.forEach((st) => {
        if (st.enrollment_id) {
          pctByEnrollmentId.set(Number(st.enrollment_id), st.attendance_percentage ?? 0);
        }
      });

      const list = Array.isArray(dailyRes?.records) && dailyRes.records.length > 0
        ? dailyRes.records
        : rosterList;

      setDailyMeta(dailyRes || null);

      const drafts = {};
      const mapped = list.map((s, index) => {
        const roll =
          s.studentId || s.admission_number || s.roll_number || `STU-${s.id || index + 1}`;
        const name =
          s.name ||
          s.full_name ||
          (s.first_name ? `${s.first_name} ${s.last_name || ''}`.trim() : `Student ${index + 1}`);
        const rawSource = dailyRes?.records
          ? (s.status || 'NOT_MARKED')
          : (s.today_status || s.status || 'NOT_MARKED');
        const rawStatus = String(rawSource || 'NOT_MARKED').toUpperCase();
        let displayStatus = 'Not marked';
        if (rawStatus === 'PRESENT') displayStatus = 'Present';
        else if (rawStatus === 'ABSENT') displayStatus = 'Absent';
        else if (rawStatus === 'LATE') displayStatus = 'Late';
        else if (rawStatus === 'EXCUSED') displayStatus = 'Excused';

        let checkInTime = '—';
        if (displayStatus === 'Late') {
          checkInTime =
            s.time && s.time !== '—' && s.time !== 'Late' ? s.time : s.late_time || 'Late';
        } else if (displayStatus === 'Present') {
          checkInTime = s.time && s.time !== '—' ? s.time : 'Present';
        } else if (displayStatus === 'Excused') {
          checkInTime = 'Excused';
        }

        const enrId = s.enrollment_id || s.id;
        if (enrId) {
          drafts[enrId] = {
            status: ['PRESENT', 'ABSENT', 'LATE', 'EXCUSED'].includes(rawStatus) ? rawStatus : 'PRESENT',
            late_time: s.late_time || '',
            remarks: s.remarks || '',
          };
        }

        return {
          ...s,
          studentId: roll,
          name,
          className: activeCohort
            ? `${activeCohort.course_code} S${selectedSemester}`
            : s.className || 'Class',
          status: displayStatus,
          rawStatus,
          time: checkInTime,
          overall_percentage:
            pctByEnrollmentId.get(Number(enrId)) ?? s.attendance_percentage ?? 0,
        };
      });

      setDailyDrafts(drafts);
      setStudents(mapped);
      setCurrentPage(1);
    } catch (err) {
      console.error('Failed to load students:', err);
      setStudents([]);
      setDailyMeta(null);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [selectedClassId, selectedSemester, selectedDate, activeCohort]);

  useEffect(() => {
    fetchStudents();
    setSelectedStudent(null);
  }, [fetchStudents]);

  const metrics = useMemo(() => {
    const total = students.length;
    const rawPresent = students.filter((s) => s.status === 'Present').length;
    const absent = students.filter((s) => s.status === 'Absent').length;
    const late = students.filter((s) => s.status === 'Late').length;
    const present = rawPresent + late;
    const rate = total > 0 ? ((present / total) * 100).toFixed(2) : '0.00';
    return { total, present, rawPresent, absent, late, rate };
  }, [students]);

  const filteredStudents = useMemo(() => {
    return students.filter((s) => {
      const q = searchQuery.toLowerCase().trim();
      const matchSearch =
        !q ||
        s.name?.toLowerCase().includes(q) ||
        s.studentId?.toLowerCase().includes(q) ||
        s.email?.toLowerCase().includes(q);
      const matchStatus =
        statusFilter === 'ALL' || s.status?.toUpperCase() === statusFilter.toUpperCase();
      return matchSearch && matchStatus;
    });
  }, [students, searchQuery, statusFilter]);

  const totalPages = Math.ceil(filteredStudents.length / pageSize) || 1;
  const paginatedStudents = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredStudents.slice(start, start + pageSize);
  }, [filteredStudents, currentPage, pageSize]);

  const handleOpenStudentDetail = async (student) => {
    setSelectedStudent(student);
    try {
      setDetailLoading(true);
      if (typeof hodService.getStudentAttendanceDetail === 'function') {
        const res = await hodService.getStudentAttendanceDetail(
          student.enrollment_id || student.id,
          { semester: selectedSemester }
        );
        setStudentDetailData(res);
      } else {
        setStudentDetailData(null);
      }
    } catch (err) {
      console.warn('Live student detail load failed:', err);
      setStudentDetailData(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const fetchHodSubjects = useCallback(async () => {
    try {
      const res = await hodService.getHodSubjectOptions();
      const subs = Array.isArray(res?.subjects) ? res.subjects : [];
      setHodSubjectOptions(subs);
    } catch (err) {
      console.error('Failed to load department subjects:', err);
      setHodSubjectOptions([]);
    }
  }, []);

  useEffect(() => {
    if (!filterContext || cohorts.length === 0) return;
    const ctxBatch = filterContext.academic_year_name;
    if (ctxBatch && cohorts.some((c) => c.batch_name === ctxBatch) && selectedBatch !== ctxBatch) {
      setSelectedBatch(ctxBatch);
    }
    const targetBatch =
      ctxBatch && cohorts.some((c) => c.batch_name === ctxBatch) ? ctxBatch : selectedBatch;
    const ctxSem = filterContext.semester ? String(filterContext.semester) : '';
    const batchSems = cohorts
      .filter((c) => c.batch_name === targetBatch)
      .map((c) => String(c.sem_number));
    if (ctxSem && batchSems.includes(ctxSem) && String(selectedSemester) !== ctxSem) {
      setSelectedSemester(ctxSem);
    }
  }, [cohorts, filterContext?.academic_year_name, filterContext?.semester]);

  useEffect(() => {
    if (attendanceView === 'subject_wise') {
      fetchHodSubjects();
    }
  }, [attendanceView, fetchHodSubjects]);

  const filteredHodSubjects = useMemo(() => {
    return hodSubjectOptions.filter((sub) => {
      if (selectedBatch && sub.academic_year && sub.academic_year !== selectedBatch) return false;
      if (selectedSemester && Number(sub.semester_number) !== Number(selectedSemester)) return false;
      return true;
    });
  }, [hodSubjectOptions, selectedBatch, selectedSemester]);

  useEffect(() => {
    if (filteredHodSubjects.length === 0) {
      setSelectedSubjectAssignmentId('');
      setSubjectAttData(null);
      return;
    }
    const stillValid = filteredHodSubjects.some(
      (s) => String(s.assignment_id) === String(selectedSubjectAssignmentId)
    );
    if (!stillValid) {
      setSelectedSubjectAssignmentId(String(filteredHodSubjects[0].assignment_id));
      setSelectedSubjectSessionId('');
    }
  }, [filteredHodSubjects, selectedSubjectAssignmentId]);

  const fetchHodSubjectAttendance = useCallback(async () => {
    if (!selectedSubjectAssignmentId || attendanceView !== 'subject_wise') {
      setSubjectAttData(null);
      return;
    }
    try {
      setLoadingSubjectAtt(true);
      const params = {
        assignment_id: selectedSubjectAssignmentId,
        date: subjectDate,
      };
      if (subjectPeriodFilter && subjectPeriodFilter !== 'ALL') {
        params.period_number = subjectPeriodFilter;
      }
      if (selectedSubjectSessionId) params.session_id = selectedSubjectSessionId;
      const res = await hodService.getHodSubjectAttendance(params);
      setSubjectAttData(res);
      setSubjectDepartmentFilter('ALL');
      if (res?.period_number) setSubjectPeriod(Number(res.period_number));

      const nextDrafts = {};
      (res?.roster || []).forEach((st) => {
        const raw = String(st.status || 'NOT_MARKED').toUpperCase();
        nextDrafts[st.enrollment_id] = {
          status: ['PRESENT', 'ABSENT', 'LATE', 'EXCUSED'].includes(raw) ? raw : 'PRESENT',
          late_time: st.late_time || '',
          remarks: st.remarks || '',
        };
      });
      setSubjectDrafts(nextDrafts);
    } catch (err) {
      console.error('Failed to load subject attendance:', err);
      setSubjectAttData(null);
    } finally {
      setLoadingSubjectAtt(false);
    }
  }, [selectedSubjectAssignmentId, subjectDate, subjectPeriodFilter, selectedSubjectSessionId, attendanceView]);

  useEffect(() => {
    fetchHodSubjectAttendance();
  }, [fetchHodSubjectAttendance]);

  const fetchHodPeriodAttendance = useCallback(async () => {
    if (!selectedClassId || attendanceView !== 'period_wise') {
      setPeriodAttData(null);
      return;
    }
    try {
      setLoadingPeriodAtt(true);
      const params = {
        academic_class_id: selectedClassId,
        semester: selectedSemester || undefined,
        date: periodWiseDate,
      };
      if (periodWiseFilter && periodWiseFilter !== 'ALL') {
        params.period_number = periodWiseFilter;
      }
      const res = await hodService.getHodPeriodAttendance(params);
      setPeriodAttData(res);
      setPeriodDepartmentFilter('ALL');
      const cards = Array.isArray(res?.periods) ? res.periods : [];
      if (cards.length > 0) {
        setExpandedPeriodKey((prev) =>
          prev && cards.some((c) => c.key === prev) ? prev : cards[0].key
        );
      } else {
        setExpandedPeriodKey('');
      }
    } catch (err) {
      console.error('Failed to load period-wise attendance:', err);
      setPeriodAttData(null);
    } finally {
      setLoadingPeriodAtt(false);
    }
  }, [selectedClassId, selectedSemester, periodWiseDate, periodWiseFilter, attendanceView]);

  useEffect(() => {
    fetchHodPeriodAttendance();
  }, [fetchHodPeriodAttendance]);

  const hasMultipleSubjectDepts = useMemo(
    () => extractRosterDepartments(subjectAttData?.roster || []).length > 1,
    [subjectAttData]
  );

  const filteredSubjectRoster = useMemo(() => {
    const raw = subjectAttData?.roster || [];
    const deptScoped = filterAndSortRosterByDepartment(raw, subjectDepartmentFilter);
    const q = subjectSearchQuery.trim().toLowerCase();
    if (!q) return deptScoped;
    return deptScoped.filter(
      (st) =>
        (st.name || '').toLowerCase().includes(q) ||
        String(st.roll_number || '').toLowerCase().includes(q) ||
        String(st.student_id || '').toLowerCase().includes(q)
    );
  }, [subjectAttData, subjectDepartmentFilter, subjectSearchQuery]);

  const handleDailyMarkAllByHod = (statusKey) => {
    const nowStr = new Date().toTimeString().slice(0, 5);
    setDailyDrafts((prev) => {
      const next = { ...prev };
      students.forEach((s) => {
        const enrId = s.enrollment_id || s.id;
        if (!enrId) return;
        const cur = next[enrId] || { status: 'PRESENT', late_time: '', remarks: '' };
        next[enrId] = {
          ...cur,
          status: statusKey,
          late_time: statusKey === 'LATE' ? (cur.late_time || nowStr) : '',
        };
      });
      return next;
    });
  };

  const handleSaveDailyByHod = async () => {
    if (!selectedClassId || students.length === 0) return;
    try {
      setSavingDaily(true);
      setDailyNotice(null);
      const payloadRecords = students
        .filter((s) => s.enrollment_id || s.id)
        .map((s) => {
          const enrId = s.enrollment_id || s.id;
          const dr = dailyDrafts[enrId] || { status: 'PRESENT', late_time: '', remarks: '' };
          return {
            enrollment_id: enrId,
            status: dr.status || 'PRESENT',
            late_time: dr.status === 'LATE' ? (dr.late_time || '09:30') : null,
            remarks: dr.remarks || '',
          };
        });
      const saveRes = await hodService.markDailyAttendanceSession({
        academic_class_id: Number(selectedClassId),
        semester: selectedSemester ? Number(selectedSemester) : undefined,
        date: selectedDate,
        records: payloadRecords,
      });
      if (saveRes?.class_teacher_status) {
        setDailyMeta((prev) => ({ ...(prev || {}), ...saveRes, is_recorded: true }));
      }
      setDailyNotice({
        type: 'success',
        message: saveRes?.class_teacher_status_label
          ? `Daily attendance saved (${saveRes.class_teacher_status_label}).`
          : `Daily attendance saved for ${selectedDate}.`,
      });
      setDailyEditMode(false);
      await fetchStudents();
    } catch (err) {
      setDailyNotice({
        type: 'error',
        message: err?.response?.data?.detail || err.message || 'Failed to save daily attendance.',
      });
    } finally {
      setSavingDaily(false);
    }
  };

  const handleSaveSubjectByHod = async () => {
    if (!selectedSubjectAssignmentId || !subjectAttData?.roster?.length) return;
    try {
      setSavingSubjectAtt(true);
      setSubjectNotice(null);
      const records = subjectAttData.roster.map((st) => {
        const dr = subjectDrafts[st.enrollment_id] || { status: 'PRESENT', late_time: '', remarks: '' };
        return {
          enrollment: st.enrollment_id,
          status: dr.status || 'PRESENT',
          late_time: dr.status === 'LATE' ? (dr.late_time || '09:30') : null,
          remarks: dr.remarks || '',
        };
      });
      if (subjectAttData.active_session_id) {
        await hodService.updateSubjectAttendanceSession(subjectAttData.active_session_id, {
          records,
        });
      } else {
        await hodService.createSubjectAttendanceSession({
          assignment: Number(selectedSubjectAssignmentId),
          session_date: subjectDate,
          period_number: Number(subjectPeriod) || 1,
          records,
        });
      }
      setSubjectNotice({
        type: 'success',
        message: `Subject attendance saved for ${subjectDate} (Period ${subjectPeriod}).`,
      });
      setSubjectEditMode(false);
      await fetchHodSubjectAttendance();
    } catch (err) {
      setSubjectNotice({
        type: 'error',
        message: err?.response?.data?.detail || err.message || 'Failed to save subject attendance.',
      });
    } finally {
      setSavingSubjectAtt(false);
    }
  };

  const fetchDeptSessions = useCallback(async () => {
    try {
      setLoadingDeptSessions(true);
      const params = {};
      if (sessionFilterDate) params.date = sessionFilterDate;
      if (sessionPeriodFilter && sessionPeriodFilter !== 'ALL') params.period_number = sessionPeriodFilter;
      if (sessionLockFilter && sessionLockFilter !== 'ALL') params.lock_status = sessionLockFilter;
      if (selectedClassId) params.academic_class_id = selectedClassId;
      const rows = await hodService.getDepartmentAttendanceSessions(params);
      setDeptSessions(rows);
    } catch (err) {
      console.error('Failed to load department sessions:', err);
      setDeptSessions([]);
    } finally {
      setLoadingDeptSessions(false);
    }
  }, [sessionFilterDate, sessionPeriodFilter, sessionLockFilter, selectedClassId]);

  useEffect(() => {
    if (attendanceView === 'sessions') {
      fetchDeptSessions();
    }
  }, [attendanceView, fetchDeptSessions]);

  const handleToggleSessionLock = async (sess) => {
    try {
      setTogglingSessionId(sess.id);
      setSessionNotice(null);
      if (sess.is_locked) {
        const res = await hodService.unlockAttendanceSession(sess.id);
        setSessionNotice({
          type: 'success',
          message: res?.message || 'Session unlocked for teacher editing (24h window reopened).',
        });
      } else {
        const res = await hodService.lockAttendanceSession(sess.id);
        setSessionNotice({
          type: 'success',
          message: res?.message || 'Attendance session locked.',
        });
      }
      await fetchDeptSessions();
    } catch (err) {
      setSessionNotice({
        type: 'error',
        message: err?.response?.data?.detail || err?.message || 'Failed to update lock status.',
      });
    } finally {
      setTogglingSessionId(null);
    }
  };

  const handleExportCSV = () => {
    if (filteredStudents.length === 0) return;
    const headers = [
      'Student ID',
      'Student Name',
      'Batch',
      'Semester',
      'Today Status',
      'Check-in Time',
      'Overall %',
    ];
    const rows = filteredStudents.map((s) => [
      s.studentId,
      `"${s.name}"`,
      selectedBatch,
      `Semester ${selectedSemester}`,
      s.status,
      s.time,
      `${s.overall_percentage}%`,
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute(
      'download',
      `Attendance_${selectedBatch}_Sem${selectedSemester}_${new Date()
        .toISOString()
        .slice(0, 10)}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const resolveStudyYearLabel = (sem) => {
    const n = Number(sem);
    if (!n) return '';
    if (n <= 2) return '1st Year';
    if (n <= 4) return '2nd Year';
    if (n <= 6) return '3rd Year';
    return '4th Year';
  };

  const navigateWithContext = (targetPath) => {
    if ((isPrincipalView || isReadOnlyMode) && typeof onNavigateStudentModule === 'function') {
      const modKey = targetPath.split('/').pop();
      onNavigateStudentModule(modKey, {
        classId: selectedClassId,
        batch: selectedBatch,
        semester: selectedSemester,
      });
      return;
    }
    const params = new URLSearchParams();
    if (selectedBatch) params.set('batch', selectedBatch);
    if (selectedSemester) params.set('semester', String(selectedSemester));
    if (selectedClassId) params.set('classId', String(selectedClassId));
    const qs = params.toString();
    navigate(qs ? `${targetPath}?${qs}` : targetPath, {
      state: {
        classId: selectedClassId,
        batch: selectedBatch,
        semester: selectedSemester,
      },
    });
  };

  return (
    <div className={`w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col font-sans text-slate-800 ${isEmbeddedReadOnly ? 'gap-3 pb-4 px-0' : 'gap-4 pb-12 px-3 sm:px-0'}`}>
      {(!isEmbeddedReadOnly || selectedStudent) && (
        <div className="flex items-center justify-between">
          {selectedStudent ? (
            <button
              onClick={() => setSelectedStudent(null)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Today&apos;s Attendance
            </button>
          ) : (
            <button
              onClick={() =>
                (isPrincipalView || isReadOnlyMode) && typeof onBackToStudents === 'function'
                  ? onBackToStudents()
                  : navigate('/hod/students')
              }
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Students
            </button>
          )}
        </div>
      )}

      {!isEmbeddedReadOnly && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5">
              STUDENT MANAGEMENT
            </p>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              {selectedStudent
                ? 'Attendance Details'
                : attendanceView === 'subject_wise'
                ? 'Subject-Wise Attendance'
                : attendanceView === 'period_wise'
                ? 'Period-Wise Attendance'
                : selectedDate === todayISO
                ? "Today's Attendance"
                : 'Calendar Daily Attendance'}
            </h1>
            <p className="text-xs text-slate-400 font-medium">
              {selectedStudent
                ? `Individual attendance record · Batch ${selectedBatch} · Semester ${selectedSemester}`
                : `${selectedDateFormatted} · Review and manage class & subject attendance.`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!selectedStudent && (
              <button
                onClick={() => navigate('/hod/students/attendance/history')}
                className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
              >
                <History className="w-3.5 h-3.5 text-slate-500" /> Attendance history
              </button>
            )}

            <button
              onClick={handleExportCSV}
              disabled={filteredStudents.length === 0}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" />{' '}
              {selectedStudent ? 'Export report' : 'Export'}
            </button>

            {!selectedStudent && (
              <button
                onClick={fetchStudents}
                disabled={refreshing}
                className="p-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-slate-600 shadow-2xs transition cursor-pointer"
                title="Refresh register"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Sub-Navigation Tabs */}
      {!isEmbeddedReadOnly && (
        <div className="border-b border-slate-200/80 pt-1">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {SUB_NAV_TABS.map((tab) => {
              const isActive = activeTab === tab.name;
              return (
                <button
                  key={tab.name}
                  onClick={() => {
                    setActiveTab(tab.name);
                    if (tab.name !== 'Attendance') navigateWithContext(tab.path);
                  }}
                  className={`px-4 py-2 text-xs font-bold transition-all whitespace-nowrap cursor-pointer rounded-t-xl ${
                    isActive
                      ? 'bg-teal-50/70 text-teal-800 border-b-2 border-teal-700 font-extrabold'
                      : 'text-slate-500 hover:text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  {tab.name}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {!selectedStudent && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-2xl border border-slate-200/80 p-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setAttendanceView('register')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                attendanceView === 'register'
                  ? 'bg-[#085447] text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Daily Student Register
            </button>
            <button
              type="button"
              onClick={() => setAttendanceView('subject_wise')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                attendanceView === 'subject_wise'
                  ? 'bg-[#085447] text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>Subject-Wise Attendance</span>
            </button>
            <button
              type="button"
              onClick={() => setAttendanceView('period_wise')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                attendanceView === 'period_wise'
                  ? 'bg-[#085447] text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Period-Wise Attendance</span>
            </button>
            <button
              type="button"
              onClick={() => setAttendanceView('sessions')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                attendanceView === 'sessions'
                  ? 'bg-[#085447] text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{isReadOnlyMode ? 'Period Sessions & Lock Status' : 'Period Sessions & 24h Lock Control'}</span>
            </button>
          </div>
          {!isReadOnlyMode && (
            <button
              type="button"
              onClick={() => navigate('/hod/faculty/log-book')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 text-xs font-bold cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Open Department Log Book</span>
            </button>
          )}
        </div>
      )}

      {!selectedStudent && attendanceView === 'sessions' ? (
        <div className="space-y-4 animate-fadeIn">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Department Period Attendance Lock &amp; Unlock Control
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Sessions lock automatically 24 hours after submission. Unlock a session to reopen a 24-hour teacher edit window or lock it immediately.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={sessionFilterDate}
                onChange={(e) => setSessionFilterDate(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800"
              />
              {sessionFilterDate && (
                <button
                  type="button"
                  onClick={() => setSessionFilterDate('')}
                  className="px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  All Dates
                </button>
              )}
              <select
                value={sessionPeriodFilter}
                onChange={(e) => setSessionPeriodFilter(e.target.value)}
                aria-label="Session Lock Period Filter"
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 bg-white"
              >
                <option value="ALL">All Periods</option>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((p) => (
                  <option key={p} value={String(p)}>
                    Period {p}
                  </option>
                ))}
              </select>
              <select
                value={sessionLockFilter}
                onChange={(e) => setSessionLockFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 bg-white"
              >
                <option value="ALL">All Status</option>
                <option value="LOCKED">Locked / 24h Expired</option>
                <option value="UNLOCKED">Editable / Unlocked</option>
              </select>
              <button
                type="button"
                onClick={fetchDeptSessions}
                disabled={loadingDeptSessions}
                className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-600 cursor-pointer"
                title="Refresh sessions"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingDeptSessions ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {sessionNotice && (
            <div
              className={`p-3 rounded-xl border text-xs font-semibold ${
                sessionNotice.type === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              {sessionNotice.message}
            </div>
          )}

          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
            {loadingDeptSessions ? (
              <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin text-[#085447]" />
                <span>Loading department attendance sessions...</span>
              </div>
            ) : deptSessions.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">
                No period attendance sessions match the selected filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[760px]">
                  <thead>
                    <tr className="border-b border-slate-100 text-[10px] font-bold uppercase tracking-wider text-slate-400 bg-slate-50/50">
                      <th className="py-3 pl-4 pr-3">Date &amp; Period</th>
                      <th className="py-3 px-3">Subject &amp; Class</th>
                      <th className="py-3 px-3">Conducted By</th>
                      <th className="py-3 px-3">Counts (P/A/L)</th>
                      <th className="py-3 px-3">Edit Window Status</th>
                      {!isReadOnlyMode && <th className="py-3 pl-3 pr-4 text-right">HOD Control</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {deptSessions.map((sess) => (
                      <tr key={sess.id} className="hover:bg-slate-50/70">
                        <td className="py-3 pl-4 pr-3">
                          <div className="font-bold text-slate-900">{sess.session_date}</div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                            <Clock className="w-3 h-3" />
                            <span>P{sess.period_number} {sess.period_timing ? `· ${sess.period_timing}` : ''}</span>
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-bold text-slate-900">
                            {sess.subject_code} · {sess.subject_name}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {sess.class_name} {sess.semester_number ? `· Sem ${sess.semester_number}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-semibold text-slate-800">{sess.faculty_name}</div>
                          {sess.is_substitution && (
                            <span className="inline-flex items-center gap-1 mt-0.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200">
                              <UserCheck className="w-3 h-3" />
                              Sub for {sess.absent_faculty_name || 'Faculty'} (Leave)
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 font-semibold text-slate-700">
                          <span className="text-emerald-700">{sess.present_count}</span> /{' '}
                          <span className="text-rose-600">{sess.absent_count}</span> /{' '}
                          <span className="text-amber-600">{sess.late_count}</span>
                        </td>
                        <td className="py-3 px-3">
                          {sess.is_locked ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                              <Lock className="w-3 h-3" />
                              <span>{sess.expired_24h ? '24h Auto-Locked' : 'Locked by HOD'}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <Unlock className="w-3 h-3" />
                              <span>{sess.unlocked_at ? 'HOD Unlocked (24h)' : 'Editable (24h)'}</span>
                            </span>
                          )}
                        </td>
                        {!isReadOnlyMode && (
                          <td className="py-3 pl-3 pr-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              disabled={togglingSessionId === sess.id}
                              onClick={() => handleToggleSessionLock(sess)}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-bold transition cursor-pointer disabled:opacity-50 ${
                                sess.is_locked
                                  ? 'bg-[#085447] hover:bg-[#064238] text-white'
                                  : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200'
                              }`}
                            >
                              {togglingSessionId === sess.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : sess.is_locked ? (
                                <Unlock className="w-3.5 h-3.5" />
                              ) : (
                                <Lock className="w-3.5 h-3.5" />
                              )}
                              <span>{sess.is_locked ? 'Unlock' : 'Lock'}</span>
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : selectedStudent ? (
        <div className="space-y-4 animate-fadeIn">
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-full bg-teal-100 text-teal-900 font-black text-sm flex items-center justify-center shrink-0 border border-teal-200">
                {selectedStudent.name.slice(0, 2).toUpperCase()}
              </div>
              <div>
                <h3 className="font-extrabold text-slate-900 text-base leading-snug">
                  {selectedStudent.name}
                </h3>
                <p className="text-xs text-slate-400 font-medium">
                  {selectedStudent.studentId} · Batch ({selectedBatch}) ·{' '}
                  {activeCohort?.course_code || ''} - Semester {selectedSemester} ·{' '}
                  {selectedStudent.className}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 self-start sm:self-auto">
              <div className="flex items-center gap-1.5 bg-slate-50 px-2.5 py-1 rounded-xl border border-teal-300">
                <span className="text-[10px] font-bold text-teal-800">Sem:</span>
                <select
                  value={selectedSemester}
                  onChange={(e) => {
                    const newSem = e.target.value;
                    setSelectedSemester(newSem);
                    if (typeof hodService.getStudentAttendanceDetail === 'function') {
                      setDetailLoading(true);
                      hodService
                        .getStudentAttendanceDetail(
                          selectedStudent.enrollment_id || selectedStudent.id,
                          { semester: newSem }
                        )
                        .then((res) => setStudentDetailData(res))
                        .catch(() => setStudentDetailData(null))
                        .finally(() => setDetailLoading(false));
                    }
                  }}
                  className="bg-transparent text-xs font-bold text-[#0f766e] outline-none cursor-pointer"
                >
                  {availableSemesters.map((sNum) => (
                    <option key={sNum} value={sNum}>
                      Semester {sNum}
                    </option>
                  ))}
                </select>
              </div>

              <span className="px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold border border-emerald-200">
                Active student
              </span>
            </div>
          </div>

          {detailLoading ? (
            <div className="py-16 text-center text-xs text-slate-400">
              <Loader2 className="w-6 h-6 animate-spin text-teal-700 mx-auto mb-1" />
              Loading detailed attendance for Semester {selectedSemester}...
            </div>
          ) : (
            (() => {
              const workingDays =
                studentDetailData?.total_working_days ??
                studentDetailData?.daily_attendance?.total_days ??
                0;
              const presentDays =
                studentDetailData?.present_days ??
                studentDetailData?.daily_attendance?.attended_days ??
                0;
              const absentDays =
                studentDetailData?.absent_days ??
                studentDetailData?.daily_attendance?.absent_days ??
                0;
              const lateDays =
                studentDetailData?.late_days ??
                studentDetailData?.daily_attendance?.late_days ??
                0;
              const overallRate =
                workingDays > 0
                  ? studentDetailData?.attendance_rate ?? selectedStudent.overall_percentage ?? 0
                  : 0;
              const isAboveRequirement = overallRate >= 75.0;
              const diffPct = Math.abs(overallRate - 75.0).toFixed(2);
              const monthlyList = Array.isArray(studentDetailData?.monthly_history)
                ? studentDetailData.monthly_history
                : [];
              const recentList = Array.isArray(studentDetailData?.recent_attendance)
                ? studentDetailData.recent_attendance
                : [];

              return (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
                    <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
                      <span className="text-[11px] font-medium text-slate-400 block">
                        Total Working Days
                      </span>
                      <h3 className="text-3xl font-black text-slate-900 leading-none">
                        {workingDays}
                      </h3>
                      <p className="text-[10px] text-slate-400">
                        Semester {selectedSemester} Session
                      </p>
                    </div>

                    <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
                      <span className="text-[11px] font-medium text-slate-400 block">
                        Present Days
                      </span>
                      <h3 className="text-3xl font-black text-teal-700 leading-none">
                        {presentDays}
                      </h3>
                      <p className="text-[10px] text-slate-400">On-time &amp; duty attendance</p>
                    </div>

                    <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
                      <span className="text-[11px] font-medium text-slate-400 block">
                        Absent Days
                      </span>
                      <h3 className="text-3xl font-black text-rose-600 leading-none">
                        {absentDays}
                      </h3>
                      <p className="text-[10px] text-slate-400">Days not attended</p>
                    </div>

                    <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
                      <span className="text-[11px] font-medium text-slate-400 block">
                        Late Days
                      </span>
                      <h3 className="text-3xl font-black text-amber-600 leading-none">
                        {lateDays}
                      </h3>
                      <p className="text-[10px] text-slate-400">Included in attendance</p>
                    </div>

                    <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1 col-span-2 sm:col-span-1">
                      <span className="text-[11px] font-medium text-slate-400 block">
                        Overall Attendance
                      </span>
                      <h3 className="text-3xl font-black text-teal-700 leading-none">
                        {overallRate}%
                      </h3>
                      <p className="text-[10px] text-slate-400">
                        {workingDays > 0
                          ? `${presentDays} attended / ${workingDays} working days`
                          : 'No attendance recorded yet'}
                      </p>
                    </div>
                  </div>

                  <div
                    className={`border rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      workingDays === 0
                        ? 'bg-slate-50 border-slate-200'
                        : isAboveRequirement
                        ? 'bg-teal-50/70 border-teal-200'
                        : 'bg-rose-50/70 border-rose-200'
                    }`}
                  >
                    <div>
                      <h4
                        className={`text-xs font-black ${
                          workingDays === 0
                            ? 'text-slate-700'
                            : isAboveRequirement
                            ? 'text-teal-950'
                            : 'text-rose-950'
                        }`}
                      >
                        {workingDays === 0
                          ? 'Attendance Tracking Active'
                          : isAboveRequirement
                          ? 'Above the 75% attendance requirement'
                          : 'Below the 75% attendance requirement'}
                      </h4>
                      <p
                        className={`text-[11px] font-medium ${
                          workingDays === 0
                            ? 'text-slate-500'
                            : isAboveRequirement
                            ? 'text-teal-800'
                            : 'text-rose-800'
                        }`}
                      >
                        {workingDays === 0
                          ? `Faculty has not marked attendance records for Semester ${selectedSemester} yet.`
                          : isAboveRequirement
                          ? `${diffPct} percentage points above the minimum. No attendance shortage.`
                          : `${diffPct} percentage points below the minimum. Attendance shortage flag active.`}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 min-w-[200px] sm:min-w-[240px]">
                      <div className="flex-1 bg-white/80 rounded-full h-2.5 overflow-hidden border border-slate-200">
                        <div
                          className={`h-full rounded-full transition-all ${
                            workingDays === 0
                              ? 'bg-slate-300'
                              : isAboveRequirement
                              ? 'bg-teal-700'
                              : 'bg-rose-600'
                          }`}
                          style={{ width: `${Math.min(overallRate, 100)}%` }}
                        />
                      </div>
                      <span className="text-xs font-black text-slate-800 font-mono">
                        {overallRate}%
                      </span>
                    </div>
                  </div>

                  <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">Monthly attendance history</h3>
                      <p className="text-xs text-slate-400">
                        Present + Late counts toward attendance · Semester {selectedSemester}.
                      </p>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs table-auto">
                        <thead>
                          <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                            <th className="pb-2.5 px-3">Month</th>
                            <th className="pb-2.5 px-3">Working Days</th>
                            <th className="pb-2.5 px-3">Present Days</th>
                            <th className="pb-2.5 px-3">Absent Days</th>
                            <th className="pb-2.5 px-3">Late Days</th>
                            <th className="pb-2.5 px-3 text-right">Attendance %</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-medium">
                          {monthlyList.length > 0 ? (
                            <>
                              {monthlyList.map((m, idx) => (
                                <tr key={idx} className="hover:bg-slate-50/50">
                                  <td className="py-2.5 px-3 font-semibold text-slate-800">
                                    {m.month}
                                  </td>
                                  <td className="py-2.5 px-3">{m.working_days}</td>
                                  <td className="py-2.5 px-3">{m.present_days}</td>
                                  <td className="py-2.5 px-3">{m.absent_days}</td>
                                  <td className="py-2.5 px-3">{m.late_days}</td>
                                  <td className="py-2.5 px-3 text-right font-bold text-slate-800">
                                    {m.attendance_rate}%
                                  </td>
                                </tr>
                              ))}
                              <tr className="bg-slate-50 font-bold border-t border-slate-200">
                                <td className="py-3 px-3 text-slate-900">Overall</td>
                                <td className="py-3 px-3 text-slate-900">{workingDays}</td>
                                <td className="py-3 px-3 text-teal-800">{presentDays}</td>
                                <td className="py-3 px-3 text-rose-600">{absentDays}</td>
                                <td className="py-3 px-3 text-amber-600">{lateDays}</td>
                                <td className="py-3 px-3 text-right text-teal-800 text-sm">
                                  {overallRate}%
                                </td>
                              </tr>
                            </>
                          ) : (
                            <tr>
                              <td colSpan={6} className="py-8 text-center text-xs text-slate-400">
                                No monthly attendance statements marked for Semester{' '}
                                {selectedSemester} yet.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">Recent attendance</h3>
                      <p className="text-xs text-slate-400">
                        Recent recorded attendance sessions · Semester {selectedSemester}
                      </p>
                    </div>

                    {recentList.length > 0 ? (
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                        {recentList.slice(0, 5).map((day, idx) => (
                          <div
                            key={idx}
                            className="p-3.5 rounded-xl border border-slate-200/80 bg-slate-50/50 space-y-2"
                          >
                            <span className="block text-xs font-bold text-slate-800">{day.date}</span>
                            <div>
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                                  day.status === 'Present'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : day.status === 'Late'
                                    ? 'bg-amber-100 text-amber-800'
                                    : day.status === 'Excused'
                                    ? 'bg-teal-100 text-teal-800'
                                    : 'bg-rose-100 text-rose-800'
                                }`}
                              >
                                {day.status}
                              </span>
                            </div>
                            <span
                              className="block text-[11px] font-mono text-slate-500 truncate"
                              title={day.session_type}
                            >
                              {day.time !== '—' ? day.time : day.session_type}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="py-8 text-center text-xs text-slate-400 bg-slate-50/50 rounded-xl border border-dashed border-slate-200">
                        No recent attendance entries recorded by faculty yet.
                      </div>
                    )}
                  </div>
                </>
              );
            })()
          )}
        </div>
      ) : attendanceView === 'subject_wise' ? (
        <div className="space-y-4 animate-fadeIn">
          {/* Batch -> Admin-Enabled Semester -> Subject -> Calendar Date -> Period Filter Bar */}
          <div className="bg-white rounded-2xl p-3.5 border border-slate-200/80 shadow-2xs space-y-3">
            <div className={`grid grid-cols-1 sm:grid-cols-2 ${isEmbeddedReadOnly ? 'lg:grid-cols-3' : 'lg:grid-cols-5'} gap-3`}>
              {/* Batch Selector */}
              {!isEmbeddedReadOnly && (
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-teal-700" />
                    <span>Admission Batch</span>
                  </label>
                  <select
                    value={selectedBatch}
                    onChange={(e) => setSelectedBatch(e.target.value)}
                    disabled={loading || availableBatches.length === 0}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-teal-700 cursor-pointer"
                  >
                    {availableBatches.length === 0 ? (
                      <option value="">No Active Batches</option>
                    ) : (
                      availableBatches.map((b) => (
                        <option key={b} value={b}>
                          {b} Batch
                        </option>
                      ))
                    )}
                  </select>
                </div>
              )}

              {/* Admin-Enabled Semester Selector */}
              {!isEmbeddedReadOnly && (
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-teal-700" />
                    <span>Enabled Semester</span>
                  </label>
                  <select
                    value={selectedSemester}
                    onChange={(e) => setSelectedSemester(e.target.value)}
                    disabled={loading || availableSemesters.length === 0}
                    className="w-full px-3 py-2 bg-teal-50/60 border border-teal-300 rounded-xl text-xs font-bold text-teal-900 outline-none focus:border-teal-700 cursor-pointer"
                  >
                    {availableSemesters.length === 0 ? (
                      <option value="">No Semesters Enabled</option>
                    ) : (
                      availableSemesters.map((sem) => (
                        <option key={sem} value={sem}>
                          Semester {sem} ({resolveStudyYearLabel(sem)})
                        </option>
                      ))
                    )}
                  </select>
                </div>
              )}

              {/* Subject Selector */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-teal-700" />
                  <span>Subject &amp; Faculty</span>
                </label>
                <select
                  value={selectedSubjectAssignmentId}
                  onChange={(e) => {
                    setSelectedSubjectAssignmentId(e.target.value);
                    setSelectedSubjectSessionId('');
                    setSubjectPeriodFilter('ALL');
                    setSubjectEditMode(false);
                  }}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-teal-700 cursor-pointer"
                >
                  {filteredHodSubjects.length === 0 ? (
                    <option value="">No subjects allocated in this semester</option>
                  ) : (
                    filteredHodSubjects.map((sub) => (
                      <option key={sub.assignment_id} value={sub.assignment_id}>
                        {sub.subject_code} - {sub.subject_name} · {sub.assigned_teacher_name || 'Faculty'}
                      </option>
                    ))
                  )}
                </select>
              </div>

              {/* Calendar Date Picker */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-teal-700" />
                  <span>Select Date</span>
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="date"
                    max={todayISO}
                    value={subjectDate}
                    onChange={(e) => handleSubjectDateChange(e.target.value)}
                    aria-label="Subject Attendance Date"
                    className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-teal-700 cursor-pointer"
                  />
                </div>
              </div>

              {/* Period Filter */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-teal-700" />
                  <span>Period Filter</span>
                </label>
                <select
                  value={subjectPeriodFilter}
                  onChange={(e) => {
                    setSubjectPeriodFilter(e.target.value);
                    setSelectedSubjectSessionId('');
                    if (e.target.value !== 'ALL') setSubjectPeriod(Number(e.target.value));
                    setSubjectEditMode(false);
                  }}
                  aria-label="Subject Attendance Period Filter"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-teal-700 cursor-pointer"
                >
                  <option value="ALL">All Periods</option>
                  {(subjectAttData?.available_periods?.length > 0
                    ? subjectAttData.available_periods
                    : [1, 2, 3, 4, 5, 6, 7, 8].map((p) => ({ period_number: p, name: `Period ${p}`, timing: '' }))
                  ).map((pObj) => (
                    <option key={pObj.period_number} value={String(pObj.period_number)}>
                      {pObj.name || `Period ${pObj.period_number}`}
                      {pObj.has_session ? ' (Recorded)' : pObj.is_scheduled ? ' (Timetable)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Quick Date Shortcuts + Recent Recorded Session Dates */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10.5px] font-bold text-slate-400 uppercase mr-1">Quick Date:</span>
                {[
                  { label: 'Today', val: todayISO },
                  { label: 'Yesterday', val: yesterdayISO },
                  { label: 'Day Before', val: dayBeforeISO },
                ].map((qd) => (
                  <button
                    key={qd.val}
                    type="button"
                    onClick={() => handleSubjectDateChange(qd.val)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                      subjectDate === qd.val
                        ? 'bg-[#085447] text-white border-[#085447]'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {qd.label}
                  </button>
                ))}
              </div>

              {Array.isArray(subjectAttData?.recent_dates) && subjectAttData.recent_dates.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10.5px] font-bold text-slate-400 uppercase mr-1">Recorded Dates:</span>
                  {subjectAttData.recent_dates.slice(0, 5).map((dt) => (
                    <button
                      key={dt}
                      type="button"
                      onClick={() => handleSubjectDateChange(dt)}
                      className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold border transition cursor-pointer ${
                        subjectDate === dt
                          ? 'bg-teal-50 text-[#085447] border-teal-400'
                          : 'bg-white text-slate-600 border-slate-200 hover:border-teal-300'
                      }`}
                    >
                      {dt}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {subjectNotice && (
            <div
              className={`p-3 rounded-xl border text-xs font-semibold ${
                subjectNotice.type === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              {subjectNotice.message}
            </div>
          )}

          {/* Subject Teacher Marking Status Banner + HOD Entry Toggle */}
          {selectedSubjectAssignmentId && (
            <div
              className={`p-3.5 sm:p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                subjectAttData?.is_recorded
                  ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                  : 'bg-amber-50/80 border-amber-200 text-amber-950'
              }`}
            >
              <div className="flex items-start sm:items-center gap-2.5">
                {subjectAttData?.is_recorded ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5 sm:mt-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
                )}
                <div className="text-xs">
                  <div className="font-bold">
                    {subjectAttData?.marked_status_label || `Checking status for ${subjectDate}...`}
                  </div>
                  {subjectAttData?.assignment && (
                    <div className="text-[11px] opacity-80 mt-0.5">
                      {subjectAttData.assignment.subject_code} · {subjectAttData.assignment.subject_name} ·{' '}
                      Faculty: {subjectAttData.assignment.assigned_teacher_name}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {Array.isArray(subjectAttData?.sessions) && subjectAttData.sessions.length > 1 && (
                  <select
                    value={selectedSubjectSessionId || String(subjectAttData.active_session_id || '')}
                    onChange={(e) => setSelectedSubjectSessionId(e.target.value)}
                    className="px-2.5 py-1.5 rounded-xl border border-emerald-300 bg-white text-xs font-bold text-slate-800 outline-none cursor-pointer"
                  >
                    {subjectAttData.sessions.map((s) => (
                      <option key={s.id} value={s.id}>
                        Period {s.period_number} ({s.present_count}P / {s.absent_count}A)
                      </option>
                    ))}
                  </select>
                )}

                {subjectAttData?.roster?.length > 0 && !isReadOnlyMode && (
                  <button
                    type="button"
                    onClick={() => setSubjectEditMode((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                      subjectEditMode
                        ? 'bg-white border border-slate-300 text-slate-700'
                        : 'bg-[#085447] hover:bg-[#064238] text-white'
                    }`}
                  >
                    {subjectEditMode ? (
                      <>
                        <X className="w-3.5 h-3.5" />
                        <span>Cancel Edit</span>
                      </>
                    ) : (
                      <>
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>{subjectAttData?.is_recorded ? 'Edit Attendance' : 'Record Attendance'}</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Subject Attendance KPI Cards */}
          {subjectAttData?.summary && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
              <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
                <span className="text-[11px] font-medium text-slate-400 block">Enrolled Students</span>
                <h3 className="text-2xl font-black text-slate-900 leading-none">{subjectAttData.summary.total}</h3>
              </div>
              <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
                <span className="text-[11px] font-medium text-slate-400 block">Present</span>
                <h3 className="text-2xl font-black text-teal-700 leading-none">{subjectAttData.summary.present}</h3>
              </div>
              <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
                <span className="text-[11px] font-medium text-slate-400 block">Absent</span>
                <h3 className="text-2xl font-black text-rose-600 leading-none">{subjectAttData.summary.absent}</h3>
              </div>
              <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
                <span className="text-[11px] font-medium text-slate-400 block">Late</span>
                <h3 className="text-2xl font-black text-amber-600 leading-none">{subjectAttData.summary.late}</h3>
              </div>
              <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1 col-span-2 sm:col-span-1">
                <span className="text-[11px] font-medium text-slate-400 block">Session Rate</span>
                <h3 className="text-2xl font-black text-teal-700 leading-none">{subjectAttData.summary.percentage}%</h3>
              </div>
            </div>
          )}

          <DepartmentFilterTabs
            roster={subjectAttData?.roster || []}
            selectedDepartment={subjectDepartmentFilter}
            onSelectDepartment={setSubjectDepartmentFilter}
          />

          {/* Subject-Wise Student List Table */}
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="relative flex-1 max-w-sm">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Search student name or roll number..."
                  value={subjectSearchQuery}
                  onChange={(e) => setSubjectSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-teal-700"
                />
              </div>

              {subjectEditMode && !isReadOnlyMode && (
                <div className="flex flex-wrap items-center gap-2">
                  {!subjectAttData?.active_session_id && (
                    <select
                      value={subjectPeriod}
                      onChange={(e) => setSubjectPeriod(Number(e.target.value))}
                      className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-800"
                    >
                      {[1, 2, 3, 4, 5, 6, 7, 8].map((p) => (
                        <option key={p} value={p}>Period {p}</option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    disabled={savingSubjectAtt}
                    onClick={handleSaveSubjectByHod}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingSubjectAtt ? 'Saving...' : 'Save Subject Attendance'}</span>
                  </button>
                </div>
              )}
            </div>

            {loadingSubjectAtt ? (
              <div className="py-12 text-center text-xs text-slate-400">
                <Loader2 className="w-5 h-5 animate-spin text-teal-700 mx-auto mb-1" />
                Loading subject attendance...
              </div>
            ) : !selectedSubjectAssignmentId ? (
              <div className="py-12 text-center text-xs text-slate-400">
                Select a batch, semester, and subject to view recorded attendance.
              </div>
            ) : filteredSubjectRoster.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">
                No students found for this subject selection.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs min-w-[640px]">
                  <thead>
                    <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                      <th className="py-2.5 px-3">Roll No</th>
                      <th className="py-2.5 px-3">Student Name</th>
                      <th className="py-2.5 px-3">Attendance Status</th>
                      <th className="py-2.5 px-3">Late Time</th>
                      <th className="py-2.5 px-3">Remarks</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredSubjectRoster.map((st) => {
                      const draft = subjectDrafts[st.enrollment_id] || {
                        status: 'PRESENT',
                        late_time: '',
                        remarks: '',
                      };
                      const stUp = String(st.status || 'NOT_MARKED').toUpperCase();
                      return (
                        <tr key={st.enrollment_id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3 font-mono font-bold text-slate-700">
                            {st.roll_number || '—'}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-slate-900">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span>{st.name}</span>
                              <StudentDepartmentBadge student={st} visible={hasMultipleSubjectDepts} />
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            {subjectEditMode ? (
                              <div className="inline-flex p-0.5 bg-slate-100 rounded-lg gap-1">
                                {['PRESENT', 'ABSENT', 'LATE', 'EXCUSED'].map((k) => (
                                  <button
                                    key={k}
                                    type="button"
                                    onClick={() =>
                                      setSubjectDrafts((prev) => ({
                                        ...prev,
                                        [st.enrollment_id]: { ...draft, status: k },
                                      }))
                                    }
                                    className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold cursor-pointer ${
                                      draft.status === k
                                        ? k === 'PRESENT'
                                          ? 'bg-emerald-600 text-white'
                                          : k === 'ABSENT'
                                          ? 'bg-rose-600 text-white'
                                          : k === 'LATE'
                                          ? 'bg-amber-500 text-white'
                                          : 'bg-sky-600 text-white'
                                        : 'text-slate-600 hover:bg-white'
                                    }`}
                                  >
                                    {k.charAt(0) + k.slice(1).toLowerCase()}
                                  </button>
                                ))}
                              </div>
                            ) : stUp === 'PRESENT' ? (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                Present
                              </span>
                            ) : stUp === 'ABSENT' ? (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                Absent
                              </span>
                            ) : stUp === 'LATE' ? (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                                Late {st.late_time ? `· ${st.late_time}` : ''}
                              </span>
                            ) : stUp === 'EXCUSED' ? (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
                                Excused
                              </span>
                            ) : (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-500 border border-slate-200">
                                Not marked
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500">
                            {st.late_time || '—'}
                          </td>
                          <td className="py-2.5 px-3 text-slate-500">{st.remarks || '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : attendanceView === 'period_wise' ? (
        <div className="space-y-4 animate-fadeIn">
          {/* Batch -> Enabled Semester -> Calendar Date -> Period Filter */}
          <div className="bg-white rounded-2xl p-3.5 border border-slate-200/80 shadow-2xs space-y-3">
            <div className={`grid grid-cols-1 sm:grid-cols-2 ${isEmbeddedReadOnly ? 'lg:grid-cols-2' : 'lg:grid-cols-4'} gap-3`}>
              {/* Batch Selector */}
              {!isEmbeddedReadOnly && (
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-teal-700" />
                    <span>Admission Batch</span>
                  </label>
                  <select
                    value={selectedBatch}
                    onChange={(e) => setSelectedBatch(e.target.value)}
                    disabled={loading || availableBatches.length === 0}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-teal-700 cursor-pointer"
                  >
                    {availableBatches.length === 0 ? (
                      <option value="">No Active Batches</option>
                    ) : (
                      availableBatches.map((b) => (
                        <option key={b} value={b}>
                          {b} Batch
                        </option>
                      ))
                    )}
                  </select>
                </div>
              )}

              {/* Admin-Enabled Semester Selector */}
              {!isEmbeddedReadOnly && (
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-teal-700" />
                    <span>Enabled Semester</span>
                  </label>
                  <select
                    value={selectedSemester}
                    onChange={(e) => setSelectedSemester(e.target.value)}
                    disabled={loading || availableSemesters.length === 0}
                    className="w-full px-3 py-2 bg-teal-50/60 border border-teal-300 rounded-xl text-xs font-bold text-teal-900 outline-none focus:border-teal-700 cursor-pointer"
                  >
                    {availableSemesters.length === 0 ? (
                      <option value="">No Semesters Enabled</option>
                    ) : (
                      availableSemesters.map((sem) => (
                        <option key={sem} value={sem}>
                          Semester {sem} ({resolveStudyYearLabel(sem)})
                        </option>
                      ))
                    )}
                  </select>
                </div>
              )}

              {/* Calendar Date Picker */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-teal-700" />
                  <span>Select Date</span>
                </label>
                <input
                  type="date"
                  max={todayISO}
                  value={periodWiseDate}
                  onChange={(e) => handlePeriodWiseDateChange(e.target.value)}
                  aria-label="Period-Wise Attendance Date"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-teal-700 cursor-pointer"
                />
              </div>

              {/* Period Filter */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-teal-700" />
                  <span>Period Filter</span>
                </label>
                <select
                  value={periodWiseFilter}
                  onChange={(e) => setPeriodWiseFilter(e.target.value)}
                  aria-label="HOD Period-Wise Filter"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-teal-700 cursor-pointer"
                >
                  <option value="ALL">All Periods</option>
                  {(periodAttData?.available_periods?.length > 0
                    ? periodAttData.available_periods
                    : [1, 2, 3, 4, 5, 6, 7, 8].map((p) => ({ period_number: p, name: `Period ${p}`, timing: '' }))
                  ).map((pObj) => (
                    <option key={pObj.period_number} value={String(pObj.period_number)}>
                      {pObj.name || `Period ${pObj.period_number}`}
                      {pObj.has_session ? ' (Recorded)' : pObj.is_scheduled ? ' (Scheduled)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Quick Date Shortcuts + Recent Recorded Session Dates */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10.5px] font-bold text-slate-400 uppercase mr-1">Quick Date:</span>
                {[
                  { label: 'Today', val: todayISO },
                  { label: 'Yesterday', val: yesterdayISO },
                  { label: 'Day Before', val: dayBeforeISO },
                ].map((qd) => (
                  <button
                    key={qd.val}
                    type="button"
                    onClick={() => handlePeriodWiseDateChange(qd.val)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                      periodWiseDate === qd.val
                        ? 'bg-[#085447] text-white border-[#085447]'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {qd.label}
                  </button>
                ))}
              </div>

              {Array.isArray(periodAttData?.recent_dates) && periodAttData.recent_dates.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10.5px] font-bold text-slate-400 uppercase mr-1">Recorded Dates:</span>
                  {periodAttData.recent_dates.slice(0, 5).map((dt) => (
                    <button
                      key={dt}
                      type="button"
                      onClick={() => handlePeriodWiseDateChange(dt)}
                      className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold border transition cursor-pointer ${
                        periodWiseDate === dt
                          ? 'bg-teal-50 text-[#085447] border-teal-400'
                          : 'bg-white text-slate-600 border-slate-200 hover:border-teal-300'
                      }`}
                    >
                      {dt}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {periodNotice && (
            <div
              className={`p-3 rounded-xl border text-xs font-semibold ${
                periodNotice.type === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              {periodNotice.message}
            </div>
          )}

          {/* Period-Wise Day Summary Cards */}
          {periodAttData?.summary && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
                <span className="text-[11px] font-medium text-slate-400 block">Recorded Periods ({periodWiseDate})</span>
                <h3 className="text-2xl font-black text-teal-700 leading-none">
                  {periodAttData.summary.recorded_periods_count}
                </h3>
                <p className="text-[10px] text-slate-400">{periodAttData.day_of_week || ''}</p>
              </div>
              <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
                <span className="text-[11px] font-medium text-slate-400 block">Timetable Slots Scheduled</span>
                <h3 className="text-2xl font-black text-slate-900 leading-none">
                  {periodAttData.summary.scheduled_periods_count}
                </h3>
                <p className="text-[10px] text-slate-400">Semester {selectedSemester}</p>
              </div>
              <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
                <span className="text-[11px] font-medium text-slate-400 block">Periods Shown</span>
                <h3 className="text-2xl font-black text-slate-900 leading-none">
                  {periodAttData.summary.total_periods_shown}
                </h3>
                <p className="text-[10px] text-slate-400">
                  {periodWiseFilter === 'ALL' ? 'All periods' : `Period ${periodWiseFilter}`}
                </p>
              </div>
            </div>
          )}

          {/* Period-by-Period Attendance Cards */}
          {loadingPeriodAtt ? (
            <div className="bg-white rounded-2xl border border-slate-100 p-12 text-center text-xs text-slate-400">
              <Loader2 className="w-5 h-5 animate-spin text-teal-700 mx-auto mb-1" />
              Loading period-wise attendance...
            </div>
          ) : !Array.isArray(periodAttData?.periods) || periodAttData.periods.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-100 p-12 text-center text-xs text-slate-400">
              No attendance sessions or scheduled timetable periods found for {periodWiseDate}{' '}
              {periodWiseFilter !== 'ALL' ? `(Period ${periodWiseFilter})` : ''}.
            </div>
          ) : (
            <div className="space-y-3">
              {periodAttData.periods.map((pCard) => {
                const isExpanded = expandedPeriodKey === pCard.key;
                const pRosterRaw = Array.isArray(pCard.roster) ? pCard.roster : [];
                const pHasMultiDept = extractRosterDepartments(pRosterRaw).length > 1;
                const pFilteredRoster = filterAndSortRosterByDepartment(pRosterRaw, periodDepartmentFilter).filter((st) => {
                  const q = periodSearchQuery.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    (st.name || '').toLowerCase().includes(q) ||
                    String(st.roll_number || '').toLowerCase().includes(q) ||
                    String(st.student_id || '').toLowerCase().includes(q)
                  );
                });

                return (
                  <div key={pCard.key} className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
                    <div className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2.5 py-0.5 rounded-lg bg-[#085447] text-white text-[11px] font-bold">
                            Period {pCard.period_number}
                          </span>
                          {pCard.period_timing && (
                            <span className="text-[11px] font-semibold text-slate-500">
                              {pCard.period_timing}
                            </span>
                          )}
                          <span className="text-sm font-extrabold text-slate-900">
                            {pCard.subject_code} · {pCard.subject_name}
                          </span>
                          {pCard.is_substitution && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200">
                              <UserCheck className="w-3 h-3" />
                              Sub for {pCard.absent_faculty_name || 'Faculty'}
                            </span>
                          )}
                          {pCard.is_recorded ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              Recorded
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                              Scheduled · Not Marked Yet
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 flex flex-wrap items-center gap-3">
                          <span>Faculty: <strong className="text-slate-700">{pCard.faculty_name}</strong></span>
                          {pCard.marked_by_name && (
                            <span>
                              Marked by: <strong className="text-slate-700">{pCard.marked_by_name}</strong>
                              {pCard.marked_at_display ? ` (${pCard.marked_at_display})` : ''}
                            </span>
                          )}
                          {pCard.remarks && <span>Topic: <strong className="text-slate-700">{pCard.remarks}</strong></span>}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        <div className="flex items-center gap-2 text-xs font-bold bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200">
                          <span className="text-emerald-700">{pCard.summary?.present ?? 0} P</span>
                          <span className="text-slate-300">/</span>
                          <span className="text-rose-600">{pCard.summary?.absent ?? 0} A</span>
                          <span className="text-slate-300">/</span>
                          <span className="text-amber-600">{pCard.summary?.late ?? 0} L</span>
                          <span className="text-slate-300">/</span>
                          <span className="text-sky-700">{pCard.summary?.excused ?? 0} E</span>
                          <span className="text-slate-400 font-semibold ml-1">({pCard.summary?.percentage ?? 0}%)</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setPeriodDepartmentFilter('ALL');
                            setPeriodSearchQuery('');
                            setExpandedPeriodKey(isExpanded ? '' : pCard.key);
                          }}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                            isExpanded
                              ? 'bg-[#085447] text-white border-[#085447]'
                              : 'bg-white text-teal-800 border-teal-300 hover:bg-teal-50'
                          }`}
                        >
                          {isExpanded ? 'Hide Students' : `View Students (${pRosterRaw.length})`}
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="border-t border-slate-100 p-4 bg-slate-50/40 space-y-3">
                        <DepartmentFilterTabs
                          roster={pRosterRaw}
                          selectedDepartment={periodDepartmentFilter}
                          onSelectDepartment={setPeriodDepartmentFilter}
                        />

                        <div className="relative max-w-sm">
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                          <input
                            type="text"
                            placeholder="Search student in this period..."
                            value={periodSearchQuery}
                            onChange={(e) => setPeriodSearchQuery(e.target.value)}
                            className="w-full pl-9 pr-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-teal-700"
                          />
                        </div>

                        {pFilteredRoster.length === 0 ? (
                          <div className="py-6 text-center text-xs text-slate-400">
                            No students match your search for this period.
                          </div>
                        ) : (
                          <div className="overflow-x-auto bg-white rounded-xl border border-slate-200">
                            <table className="w-full text-left text-xs min-w-[600px]">
                              <thead>
                                <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase bg-slate-50/70">
                                  <th className="py-2.5 px-3">Roll No</th>
                                  <th className="py-2.5 px-3">Student Name</th>
                                  <th className="py-2.5 px-3">Status</th>
                                  <th className="py-2.5 px-3">Arrival Time</th>
                                  <th className="py-2.5 px-3">Remarks</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 font-medium">
                                {pFilteredRoster.map((st) => {
                                  const stUp = String(st.status || 'NOT_MARKED').toUpperCase();
                                  return (
                                    <tr key={st.enrollment_id} className="hover:bg-slate-50/70">
                                      <td className="py-2.5 px-3 font-mono font-bold text-slate-700">
                                        {st.roll_number || '—'}
                                      </td>
                                      <td className="py-2.5 px-3 font-bold text-slate-900">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <span>{st.name}</span>
                                          <StudentDepartmentBadge student={st} visible={pHasMultiDept} />
                                        </div>
                                      </td>
                                      <td className="py-2.5 px-3">
                                        {stUp === 'PRESENT' ? (
                                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                            Present
                                          </span>
                                        ) : stUp === 'ABSENT' ? (
                                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                            Absent
                                          </span>
                                        ) : stUp === 'LATE' ? (
                                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                                            Late {st.late_time ? `· ${st.late_time}` : ''}
                                          </span>
                                        ) : stUp === 'EXCUSED' ? (
                                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
                                            Excused
                                          </span>
                                        ) : (
                                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-500 border border-slate-200">
                                            Not marked
                                          </span>
                                        )}
                                      </td>
                                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500">
                                        {st.late_time || '—'}
                                      </td>
                                      <td className="py-2.5 px-3 text-slate-500">{st.remarks || '—'}</td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Two-Dropdown Cohort Filter Bar (Batch -> Enabled Semester) + Calendar Date Picker */}
          <div className="bg-white rounded-2xl p-3.5 border border-slate-200/80 shadow-2xs flex flex-col gap-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 lg:flex lg:flex-wrap items-center gap-3 w-full lg:w-auto">
                {/* 1. Admission Batch Dropdown */}
                {!isEmbeddedReadOnly && (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1.5">
                    <label className="text-xs font-bold text-slate-600 whitespace-nowrap flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-teal-700" />
                      <span>Admission Batch:</span>
                    </label>
                    <select
                      value={selectedBatch}
                      onChange={(e) => setSelectedBatch(e.target.value)}
                      disabled={loading || availableBatches.length === 0}
                      className="w-full sm:w-40 px-3 py-2 sm:py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-teal-700 cursor-pointer disabled:opacity-60"
                    >
                      {availableBatches.length === 0 ? (
                        <option value="">No Active Batches</option>
                      ) : (
                        availableBatches.map((b) => (
                          <option key={b} value={b}>
                            {b} Batch
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                )}

                {/* 2. Enabled Semester Dropdown */}
                {!isEmbeddedReadOnly && (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1.5">
                    <label className="text-xs font-bold text-slate-600 whitespace-nowrap flex items-center gap-1.5">
                      <BookOpen className="w-3.5 h-3.5 text-teal-700" />
                      <span>Enabled Semester:</span>
                    </label>
                    <select
                      value={selectedSemester}
                      onChange={(e) => setSelectedSemester(e.target.value)}
                      disabled={loading || availableSemesters.length === 0}
                      className="w-full sm:w-48 px-3 py-2 sm:py-1.5 bg-teal-50/60 border border-teal-300 rounded-xl text-xs font-bold text-teal-900 outline-none focus:border-teal-700 cursor-pointer disabled:opacity-60"
                    >
                      {availableSemesters.length === 0 ? (
                        <option value="">No Semesters Enabled</option>
                      ) : (
                        availableSemesters.map((sem) => (
                          <option key={sem} value={sem}>
                            Semester {sem} ({resolveStudyYearLabel(sem)})
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                )}

                {/* 3. Calendar / Date Picker */}
                <div className="flex flex-col sm:flex-row sm:items-center gap-1.5">
                  <label className="text-xs font-bold text-slate-600 whitespace-nowrap flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-teal-700" />
                    <span>Date:</span>
                  </label>
                  <input
                    type="date"
                    max={todayISO}
                    value={selectedDate}
                    onChange={(e) => handleDailyDateChange(e.target.value)}
                    aria-label="HOD Daily Attendance Calendar"
                    className="px-3 py-2 sm:py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-teal-700 cursor-pointer"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { label: 'Today', val: todayISO },
                  { label: 'Yesterday', val: yesterdayISO },
                  { label: 'Day Before', val: dayBeforeISO },
                ].map((qd) => (
                  <button
                    key={qd.val}
                    type="button"
                    onClick={() => handleDailyDateChange(qd.val)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                      selectedDate === qd.val
                        ? 'bg-[#085447] text-white border-[#085447]'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {qd.label}
                  </button>
                ))}
              </div>
            </div>

            {/* API-Driven Class Teacher Marking Status & Leave Alert Indicator */}
            {selectedClassId && (
              <div
                className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                  dailyMeta?.class_teacher_status === 'MARKED'
                    ? 'bg-emerald-50/75 border-emerald-200 text-emerald-950'
                    : dailyMeta?.class_teacher_status === 'MARKED_BY_HOD'
                    ? 'bg-teal-50/80 border-teal-200 text-teal-950'
                    : dailyMeta?.class_teacher_on_leave
                    ? 'bg-rose-50/85 border-rose-300 text-rose-950'
                    : 'bg-amber-50/85 border-amber-200 text-amber-950'
                }`}
              >
                <div className="flex items-start sm:items-center gap-2 text-xs">
                  {dailyMeta?.is_recorded ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5 sm:mt-0" />
                  ) : dailyMeta?.class_teacher_on_leave ? (
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5 sm:mt-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
                  )}
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold">
                        {dailyMeta?.class_teacher_status_label || 'Loading Class Teacher marking status...'}
                      </span>
                      {dailyMeta?.class_teacher_on_leave && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
                          {dailyMeta?.class_teacher_leave?.leave_type_display || 'Approved Leave'}
                          {dailyMeta?.class_teacher_leave?.from_date
                            ? ` · ${dailyMeta.class_teacher_leave.from_date}${
                                dailyMeta.class_teacher_leave.to_date &&
                                dailyMeta.class_teacher_leave.to_date !== dailyMeta.class_teacher_leave.from_date
                                  ? ` to ${dailyMeta.class_teacher_leave.to_date}`
                                  : ''
                              }`
                            : ''}
                        </span>
                      )}
                      {dailyMeta?.class_teacher_on_leave && dailyMeta?.is_recorded && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-900 border border-amber-200">
                          Class Teacher ({dailyMeta?.designated_class_teacher_name || 'Assigned'}) on Leave
                        </span>
                      )}
                    </div>
                    {dailyMeta?.designated_class_teacher_name &&
                      !dailyMeta?.is_recorded &&
                      !dailyMeta?.class_teacher_on_leave && (
                        <span className="block text-[11px] opacity-80">
                          Designated Class Teacher: {dailyMeta.designated_class_teacher_name}
                        </span>
                      )}
                  </div>
                </div>

                {students.length > 0 && !isReadOnlyMode && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {dailyEditMode ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setDailyEditMode(false)}
                          className="px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={savingDaily}
                          onClick={handleSaveDailyByHod}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          <Save className="w-3.5 h-3.5" />
                          <span>{savingDaily ? 'Saving...' : 'Save Daily Attendance'}</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setDailyEditMode(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>
                          {dailyMeta?.is_recorded
                            ? 'Edit Daily Attendance'
                            : dailyMeta?.class_teacher_on_leave
                            ? 'Mark Daily Attendance (HOD)'
                            : 'Record Attendance (HOD)'}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {dailyNotice && (
              <div
                className={`p-2.5 rounded-xl border text-xs font-semibold ${
                  dailyNotice.type === 'error'
                    ? 'bg-rose-50 border-rose-200 text-rose-800'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
              >
                {dailyNotice.message}
              </div>
            )}
          </div>

          {/* 5 Attendance Summary Metrics Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Total Students</span>
              <h3 className="text-3xl font-black text-slate-900 leading-none">{metrics.total}</h3>
              <p className="text-[10px] text-slate-400">
                {selectedBatch ? `${selectedBatch} · active` : 'Active enrollment'}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Present</span>
              <h3 className="text-3xl font-black text-teal-700 leading-none">{metrics.present}</h3>
              <p className="text-[10px] text-slate-400">On time today</p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Absent</span>
              <h3 className="text-3xl font-black text-rose-600 leading-none">{metrics.absent}</h3>
              <p className="text-[10px] text-slate-400">No attendance recorded</p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Late</span>
              <h3 className="text-3xl font-black text-amber-600 leading-none">{metrics.late}</h3>
              <p className="text-[10px] text-slate-400">Included in present</p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1 col-span-2 sm:col-span-1">
              <span className="text-[11px] font-medium text-slate-400 block">
                Attendance Percentage
              </span>
              <h3 className="text-3xl font-black text-teal-700 leading-none">{metrics.rate}%</h3>
              <p className="text-[10px] text-slate-400">Present + Late / Total</p>
            </div>
          </div>

          {/* Student Attendance Register Table */}
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Student attendance</h3>
              <p className="text-xs text-slate-400">
                Daily register · Batch {selectedBatch || '—'} · Semester {selectedSemester || '—'} ·{' '}
                {selectedDateFormatted}
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-2.5">
              <div className="relative flex-1 w-full">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-3" />
                <input
                  type="text"
                  placeholder="Search student name or ID"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="w-full pl-9 pr-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-teal-700 font-medium"
                />
              </div>

              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full sm:w-44 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
              >
                <option value="ALL">Status - All</option>
                <option value="PRESENT">Status - Present</option>
                <option value="ABSENT">Status - Absent</option>
                <option value="LATE">Status - Late</option>
              </select>

              {dailyEditMode && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-bold text-slate-500 mr-1">Quick Mark:</span>
                  <button
                    type="button"
                    onClick={() => handleDailyMarkAllByHod('PRESENT')}
                    className="px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold cursor-pointer"
                  >
                    All Present
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDailyMarkAllByHod('ABSENT')}
                    className="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer"
                  >
                    All Absent
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setStatusFilter('ALL');
                  setCurrentPage(1);
                }}
                className="w-full sm:w-auto px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
              >
                Reset filters
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs table-auto">
                <thead>
                  <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                    <th className="pb-3 px-3">Student ID</th>
                    <th className="pb-3 px-3">Student Name</th>
                    <th className="pb-3 px-3">Class</th>
                    <th className="pb-3 px-3">Status</th>
                    <th className="pb-3 px-3">Time</th>
                    <th className="pb-3 px-3">Remarks</th>
                    <th className="pb-3 px-3 text-right pr-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-400">
                        <Loader2 className="w-6 h-6 animate-spin text-teal-700 mx-auto mb-1" />
                        Loading live student roster...
                      </td>
                    </tr>
                  ) : paginatedStudents.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-400">
                        No students enrolled in Batch {selectedBatch || '—'} Semester{' '}
                        {selectedSemester || '—'} yet. Class Teacher import is pending.
                      </td>
                    </tr>
                  ) : (
                    paginatedStudents.map((s) => (
                      <tr key={s.studentId} className="hover:bg-slate-50/60 transition">
                        <td className="py-3 px-3 font-mono text-[11px] font-bold text-slate-700">
                          {s.studentId}
                        </td>
                        <td className="py-3 px-3 font-bold text-slate-900">{s.name}</td>
                        <td className="py-3 px-3 text-slate-600 font-medium">
                          <div className="flex flex-col">
                            <span className="text-xs font-semibold text-slate-800">
                              {s.className}
                            </span>
                            <span className="text-[10px] text-slate-400 font-normal">
                              {selectedBatch}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          {dailyEditMode ? (
                            (() => {
                              const enrId = s.enrollment_id || s.id;
                              const draft = dailyDrafts[enrId] || { status: 'PRESENT', late_time: '', remarks: '' };
                              return (
                                <div className="space-y-1.5">
                                  <div className="inline-flex p-0.5 bg-slate-100 rounded-lg gap-1">
                                    {['PRESENT', 'ABSENT', 'LATE', 'EXCUSED'].map((k) => (
                                      <button
                                        key={k}
                                        type="button"
                                        onClick={() =>
                                          setDailyDrafts((prev) => ({
                                            ...prev,
                                            [enrId]: {
                                              ...draft,
                                              status: k,
                                              late_time: k === 'LATE' ? (draft.late_time || '09:30') : '',
                                            },
                                          }))
                                        }
                                        className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold cursor-pointer ${
                                          draft.status === k
                                            ? k === 'PRESENT'
                                              ? 'bg-emerald-600 text-white'
                                              : k === 'ABSENT'
                                              ? 'bg-rose-600 text-white'
                                              : k === 'LATE'
                                              ? 'bg-amber-500 text-white'
                                              : 'bg-sky-600 text-white'
                                            : 'text-slate-600 hover:bg-white'
                                        }`}
                                      >
                                        {k.charAt(0) + k.slice(1).toLowerCase()}
                                      </button>
                                    ))}
                                  </div>
                                  {draft.status === 'LATE' && (
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-[10px] font-bold text-amber-800">Arrival:</span>
                                      <input
                                        type="time"
                                        value={draft.late_time || '09:30'}
                                        onChange={(e) =>
                                          setDailyDrafts((prev) => ({
                                            ...prev,
                                            [enrId]: { ...draft, late_time: e.target.value },
                                          }))
                                        }
                                        className="px-2 py-0.5 rounded-md border border-amber-300 bg-amber-50 text-[11px] font-semibold text-amber-950"
                                      />
                                    </div>
                                  )}
                                </div>
                              );
                            })()
                          ) : (
                            <>
                              {s.status === 'Present' && (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  Present
                                </span>
                              )}
                              {s.status === 'Late' && (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300 shadow-2xs whitespace-nowrap">
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                                  <span>Present</span>
                                  <span className="text-amber-700 font-semibold">
                                    (Late · {s.time})
                                  </span>
                                </span>
                              )}
                              {s.status === 'Absent' && (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                  Absent
                                </span>
                              )}
                              {s.status === 'Excused' && (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
                                  Excused
                                </span>
                              )}
                              {(s.status === 'Not marked' || !s.status) && (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-500 border border-slate-200">
                                  Not marked
                                </span>
                              )}
                            </>
                          )}
                        </td>
                        <td className="py-3 px-3 font-mono text-slate-600 text-[11px]">{s.time}</td>
                        <td className="py-3 px-3">
                          {dailyEditMode ? (
                            (() => {
                              const enrId = s.enrollment_id || s.id;
                              const draft = dailyDrafts[enrId] || { status: 'PRESENT', late_time: '', remarks: '' };
                              return (
                                <input
                                  type="text"
                                  placeholder="Optional remark..."
                                  value={draft.remarks || ''}
                                  onChange={(e) =>
                                    setDailyDrafts((prev) => ({
                                      ...prev,
                                      [enrId]: { ...draft, remarks: e.target.value },
                                    }))
                                  }
                                  className="w-full min-w-[140px] px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 text-xs focus:outline-none focus:border-teal-700"
                                />
                              );
                            })()
                          ) : (
                            <span className="text-slate-500">{s.remarks || '—'}</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right pr-3">
                          <button
                            type="button"
                            onClick={() => handleOpenStudentDetail(s)}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-700 hover:underline cursor-pointer"
                          >
                            View details <ArrowUpRight className="w-3 h-3" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-slate-100 text-xs text-slate-500">
              <span>
                Showing {filteredStudents.length > 0 ? (currentPage - 1) * pageSize + 1 : 0}–
                {Math.min(currentPage * pageSize, filteredStudents.length)} of{' '}
                {filteredStudents.length} records
              </span>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
                  disabled={currentPage === 1}
                  className="px-3 py-1.5 border border-slate-200 rounded-lg font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  Previous
                </button>

                <div className="flex items-center gap-1">
                  {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNum) => (
                    <button
                      key={pageNum}
                      type="button"
                      onClick={() => setCurrentPage(pageNum)}
                      className={`w-7 h-7 rounded-lg font-bold flex items-center justify-center transition cursor-pointer ${
                        currentPage === pageNum
                          ? 'bg-teal-50 text-teal-800 border border-teal-300'
                          : 'hover:bg-slate-100 text-slate-600'
                      }`}
                    >
                      {pageNum}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setCurrentPage((prev) => Math.min(prev + 1, totalPages))}
                  disabled={currentPage === totalPages}
                  className="px-3 py-1.5 border border-slate-200 rounded-lg font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}