import React, { useState, useEffect, useMemo, useCallback, Suspense, lazy } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Search,
  Download,
  ArrowUpRight,
  Check,
  AlertCircle,
  Loader2,
  Calendar,
  ArrowUpDown,
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { hodService } from '../../../api/hodService';
import { useHodStream, useResolvedReadOnly } from '../../../context/HodStreamContext';
import { isMbaPgContext } from '../../pg/shared/isMbaPgScope';
import { isMcaPgContext } from '../../pg/shared/isMcaPgScope';

const McaCourseRegistration = lazy(() => import('../../pg/mca/student/McaCourseRegistration'));
const MbaTrackMinorRoster = lazy(() => import('../../pg/mba/hod/MbaTrackMinorRoster'));

export default function HodStudentCourseRegistration({
  isPrincipalReadOnly = false,
  readOnly = false,
  canEdit = true,
  filterContext = null,
}) {
  const isReadOnlyMode = useResolvedReadOnly({ readOnly, isPrincipalReadOnly, canEdit });
  const isEmbeddedReadOnly = Boolean(isReadOnlyMode && filterContext);
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const hodStream = useHodStream();
  const isMcaPg = useMemo(
    () =>
      isMcaPgContext({
        user,
        stream: hodStream,
        contextData: filterContext,
      }),
    [user, hodStream, filterContext]
  );
  const isMbaPg = useMemo(
    () =>
      isMbaPgContext({
        user,
        stream: hodStream,
        contextData: filterContext,
      }),
    [user, hodStream, filterContext]
  );

  const SUB_NAV_TABS = [
    { label: 'Attendance', path: '/hod/students/attendance' },
    { label: 'Profile', path: '/hod/students/profile' },
    { label: 'Internals', path: '/hod/students/internals' },
    { label: 'Results', path: '/hod/students/results' },
    { label: 'Notes', path: '/hod/students/notes' },
    { label: 'Course Registration', path: '/hod/students/course-registration', active: true },
    { label: 'Disciplinary', path: '/hod/students/disciplinary' },
  ];

  const [cohorts, setCohorts] = useState([]);
  const [selectedBatch, setSelectedBatch] = useState(
    searchParams.get('batch') || location.state?.batch || ''
  );
  const [selectedSemester, setSelectedSemester] = useState(
    searchParams.get('semester') || (location.state?.semester ? String(location.state.semester) : '')
  );

  const [students, setStudents] = useState([]);
  const [selectedStudent, setSelectedStudent] = useState(location.state?.student || null);
  const [registrationConfigData, setRegistrationConfigData] = useState(null);
  const [papersLoading, setPapersLoading] = useState(false);

  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState('ROLL_ASC');
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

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
          return {
            class_id: clsId,
            batch_name: b.admission_batch || b.academic_year_name || '',
            sem_number: Number(b.semester_number),
            year_number: matchedClass?.year_number || Math.ceil(Number(b.semester_number) / 2),
          };
        });

        setCohorts(formatted);

        if (formatted.length > 0) {
          const ctxBatch = filterContext?.academic_year_name;
          const ctxSem = filterContext?.semester ? String(filterContext.semester) : '';
          const validBatch =
            ctxBatch && formatted.some((c) => c.batch_name === ctxBatch)
              ? ctxBatch
              : selectedBatch && formatted.some((c) => c.batch_name === selectedBatch)
              ? selectedBatch
              : formatted[0].batch_name;
          setSelectedBatch(validBatch);

          const semsForBatch = formatted
            .filter((c) => c.batch_name === validBatch)
            .map((c) => String(c.sem_number));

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

  const availableBatches = useMemo(() => {
    return Array.from(new Set(cohorts.map((c) => c.batch_name)));
  }, [cohorts]);

  const availableSemesters = useMemo(() => {
    if (!selectedBatch) return [];
    return cohorts
      .filter((c) => c.batch_name === selectedBatch)
      .map((c) => c.sem_number)
      .sort((a, b) => a - b);
  }, [cohorts, selectedBatch]);

  useEffect(() => {
    if (availableSemesters.length > 0) {
      if (!selectedSemester || !availableSemesters.includes(Number(selectedSemester))) {
        setSelectedSemester(String(availableSemesters[0]));
      }
    } else {
      setSelectedSemester('');
    }
  }, [availableSemesters, selectedSemester]);

  const currentCohort = useMemo(() => {
    return (
      cohorts.find(
        (c) => c.batch_name === selectedBatch && String(c.sem_number) === String(selectedSemester)
      ) || null
    );
  }, [cohorts, selectedBatch, selectedSemester]);

  useEffect(() => {
    if (currentCohort) {
      setSearchParams(
        {
          batch: currentCohort.batch_name,
          semester: String(currentCohort.sem_number),
          classId: String(currentCohort.class_id),
        },
        { replace: true }
      );
    }
  }, [currentCohort, setSearchParams]);

  const fetchStudents = useCallback(async () => {
    if (!currentCohort?.class_id) {
      setStudents([]);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const res = await hodService.getStudentsByClass(currentCohort.class_id);
      const list = Array.isArray(res) ? res : res?.results || res?.students || [];

      const mapped = list.map((s, index) => {
        const roll =
          s.roll_number ||
          s.admission_number ||
          s.studentId ||
          String(index + 1).padStart(2, '0');
        const fullName =
          s.full_name ||
          s.name ||
          (s.first_name ? `${s.first_name} ${s.last_name || ''}`.trim() : `Student ${index + 1}`);
        const isRegistered =
          s.course_registration_status === 'REGISTERED' ||
          (Array.isArray(s.registered_package) && s.registered_package.length > 0);

        return {
          ...s,
          id: s.id || s.enrollment_id || s.student_id || index + 1,
          enrollment_id: s.enrollment_id || s.id,
          student_id: s.student_id || s.id,
          studentId: s.admission_number || roll,
          roll_number: roll,
          name: fullName,
          status: isRegistered ? 'Registered' : 'Pending',
          is_registered: isRegistered,
          registered_papers_count: s.registered_papers_count || 0,
        };
      });

      setStudents(mapped);
      setCurrentPage(1);

      setSelectedStudent((prev) => {
        if (!prev) return null;
        return (
          mapped.find(
            (st) => String(st.id) === String(prev.id) || st.studentId === prev.studentId
          ) || null
        );
      });
    } catch (err) {
      console.error('Failed to load students:', err);
      setStudents([]);
    } finally {
      setLoading(false);
    }
  }, [currentCohort?.class_id]);

  useEffect(() => {
    fetchStudents();
  }, [fetchStudents]);

  const selectedStudentId =
    selectedStudent?.student_id || selectedStudent?.id || selectedStudent?.studentId;
  const selectedEnrollmentId = selectedStudent?.enrollment_id;
  const selectedStudentIsRegistered = selectedStudent?.is_registered;

  const fetchStudentRegistrationDetails = useCallback(async () => {
    if (!selectedStudentId || !currentCohort?.class_id) {
      setRegistrationConfigData(null);
      return;
    }

    try {
      setPapersLoading(true);
      let data = null;

      if (typeof hodService.getRegistrationConfig === 'function') {
        data = await hodService.getRegistrationConfig({
          student_id: selectedStudentId,
          enrollment_id: selectedEnrollmentId,
          semester: selectedSemester,
          academic_class_id: currentCohort.class_id,
        });
      }

      if (!data || !data.available_papers) {
        const basketData = await hodService.getCourseBasketByContext({
          academic_class_id: currentCohort.class_id,
          semester: selectedSemester,
        });

        const subjects = basketData?.subjects || [];

        data = {
          available_papers: subjects.map((sub, idx) => ({
            item_id: String(sub.basket_item_id || sub.id || idx),
            code: sub.code || sub.subject_code,
            name: sub.name || sub.subject_name,
            credits: Number(sub.credits) || 4,
            paper_type: sub.paper_type || 'CORE',
            faculty_name:
              sub.teacher_name || sub.assigned_teacher_name || 'Not assigned yet',
          })),
          already_registered_ids: selectedStudentIsRegistered
            ? subjects.map((s, idx) => String(s.basket_item_id || s.id || idx))
            : [],
          required_count: subjects.length || 0,
        };
      }

      setRegistrationConfigData(data);
    } catch (err) {
      console.error('Failed to load student registration details:', err);
      setRegistrationConfigData(null);
    } finally {
      setPapersLoading(false);
    }
  }, [
    selectedStudentId,
    selectedEnrollmentId,
    selectedStudentIsRegistered,
    selectedSemester,
    currentCohort?.class_id,
  ]);

  useEffect(() => {
    fetchStudentRegistrationDetails();
  }, [fetchStudentRegistrationDetails]);

  const registeredCoursesList = useMemo(() => {
    if (!registrationConfigData?.available_papers) return [];

    const regIds = new Set((registrationConfigData.already_registered_ids || []).map(String));

    return registrationConfigData.available_papers.map((p) => {
      const isRegistered = regIds.has(String(p.item_id));
      return {
        item_id: p.item_id,
        category: p.paper_type || 'Core',
        name: p.name,
        code: p.code,
        credits: p.credits || 4,
        status: isRegistered ? 'Registered' : 'Pending',
        is_registered: isRegistered,
        faculty: p.faculty_name || 'Not assigned yet',
      };
    });
  }, [registrationConfigData]);

  const stats = useMemo(() => {
    const totalPossibleCredits = registeredCoursesList.reduce((sum, p) => sum + p.credits, 0);
    const registeredOnly = registeredCoursesList.filter((p) => p.is_registered);
    const registeredCredits = registeredOnly.reduce((sum, p) => sum + p.credits, 0);
    const registeredCount = registeredOnly.length;
    const requiredCount =
      registrationConfigData?.required_count || registeredCoursesList.length || 0;
    const isComplete = registeredCount >= requiredCount && requiredCount > 0;

    return {
      registeredCount,
      requiredCount,
      registeredCredits,
      totalPossibleCredits,
      isComplete,
    };
  }, [registeredCoursesList, registrationConfigData]);

  const filteredStudents = useMemo(() => {
    const result = students.filter((s) => {
      const q = searchQuery.toLowerCase().trim();
      const matchSearch =
        !q ||
        s.name?.toLowerCase().includes(q) ||
        s.studentId?.toLowerCase().includes(q) ||
        s.roll_number?.toLowerCase().includes(q);

      const matchStatus =
        statusFilter === 'ALL' || s.status.toUpperCase() === statusFilter.toUpperCase();
      return matchSearch && matchStatus;
    });

    result.sort((a, b) => {
      if (sortBy === 'ROLL_ASC') {
        return String(a.roll_number).localeCompare(String(b.roll_number), undefined, {
          numeric: true,
        });
      }
      if (sortBy === 'NAME_ASC') {
        return (a.name || '').localeCompare(b.name || '');
      }
      if (sortBy === 'STATUS') {
        return (a.status === 'Registered' ? -1 : 1) - (b.status === 'Registered' ? -1 : 1);
      }
      return 0;
    });

    return result;
  }, [students, searchQuery, statusFilter, sortBy]);

  const totalPages = Math.ceil(filteredStudents.length / pageSize) || 1;
  const paginatedStudents = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredStudents.slice(start, start + pageSize);
  }, [filteredStudents, currentPage, pageSize]);

  const navigateWithContext = (targetPath) => {
    const params = new URLSearchParams();
    if (selectedBatch) params.set('batch', selectedBatch);
    if (selectedSemester) params.set('semester', String(selectedSemester));
    if (currentCohort?.class_id) params.set('classId', String(currentCohort.class_id));
    const qs = params.toString();
    navigate(qs ? `${targetPath}?${qs}` : targetPath, {
      state: {
        classId: currentCohort?.class_id,
        batch: selectedBatch,
        semester: selectedSemester,
        student: selectedStudent,
      },
    });
  };

  if (isMcaPg) {
    return (
      <Suspense
        fallback={
          <div className="p-10 text-center text-xs font-semibold text-slate-500">
            Loading PG MCA Direct Course Registration...
          </div>
        }
      >
        <McaCourseRegistration
          mode={isPrincipalReadOnly || isReadOnlyMode ? 'PRINCIPAL' : 'HOD'}
          batch={filterContext?.academic_year_name || selectedBatch || ''}
          initialSemester={filterContext?.semester || selectedSemester || 1}
          departmentId={filterContext?.department_id || ''}
          readOnly={true}
        />
      </Suspense>
    );
  }

  if (isMbaPg) {
    return (
      <Suspense
        fallback={
          <div className="p-10 text-center text-xs font-semibold text-slate-500">
            Loading PG MBA Track &amp; Minor Registration Roster...
          </div>
        }
      >
        <MbaTrackMinorRoster
          batch={filterContext?.academic_year_name || selectedBatch || ''}
          semester={Number(filterContext?.semester || selectedSemester || 3)}
        />
      </Suspense>
    );
  }

  return (
    <div className={`w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col font-sans text-slate-800 ${isEmbeddedReadOnly ? 'gap-3 pb-4 px-0' : 'gap-4 pb-12 px-3 sm:px-0'}`}>
      {(!isEmbeddedReadOnly || selectedStudent) && (
        <div className="flex items-center justify-between">
          {selectedStudent ? (
            <button
              onClick={() => setSelectedStudent(null)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Students Roster
            </button>
          ) : (
            <button
              onClick={() => navigate('/hod/students')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Students Directory
            </button>
          )}
        </div>
      )}

      {!isEmbeddedReadOnly && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold text-teal-700 uppercase tracking-wider mb-0.5">
              ACADEMIC AUDIT &amp; VERIFICATION
            </p>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              Student Course Registrations
            </h1>
            <p className="text-xs text-slate-400 font-medium">
              Audit course enrollments, minor streams, and MDC choices across Admin-enabled batches.
            </p>
          </div>

          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer self-start sm:self-auto"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" /> Download Registration Slip
          </button>
        </div>
      )}

      {/* Sub-Navigation Tabs */}
      {!isEmbeddedReadOnly && (
        <div className="border-b border-slate-200/80 pt-1">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {SUB_NAV_TABS.map((tab) => {
              const isActive = tab.label === 'Course Registration';
              return (
                <button
                  key={tab.label}
                  onClick={() => {
                    if (tab.label !== 'Course Registration') navigateWithContext(tab.path);
                  }}
                  className={`px-4 py-2 text-xs font-bold transition-all whitespace-nowrap cursor-pointer rounded-t-xl ${
                    isActive
                      ? 'bg-teal-50/70 text-teal-800 border-b-2 border-teal-700 font-extrabold'
                      : 'text-slate-500 hover:text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {selectedStudent ? (
        <div className="space-y-4 animate-fadeIn">
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-full bg-teal-100 text-teal-900 font-black text-sm flex items-center justify-center shrink-0 border border-teal-200">
                {selectedStudent.name.slice(0, 2).toUpperCase()}
              </div>

              <div>
                <h2 className="text-lg font-black text-slate-900 leading-snug">
                  {selectedStudent.name}
                </h2>
                <p className="text-xs text-slate-400 font-medium mt-0.5">
                  Admission No: <strong className="text-slate-700">{selectedStudent.studentId}</strong>{' '}
                  · Roll: <strong className="text-slate-700">{selectedStudent.roll_number}</strong> ·
                  Batch: <strong className="text-slate-700">{selectedBatch}</strong> · Semester{' '}
                  {selectedSemester}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 self-start sm:self-auto">
              <span
                className={`px-3 py-1 rounded-full text-xs font-bold border ${
                  stats.isComplete
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}
              >
                {stats.isComplete ? 'Registration Confirmed' : 'Registration Pending'}
              </span>

              <div className="flex items-center gap-1.5 bg-slate-50 p-1 rounded-xl border border-teal-300">
                <span className="text-[10px] font-bold text-teal-800 px-1">Sem:</span>
                <select
                  value={selectedSemester}
                  onChange={(e) => setSelectedSemester(e.target.value)}
                  className="bg-transparent text-xs font-bold text-[#0f766e] outline-none cursor-pointer pr-1"
                >
                  {availableSemesters.map((sNum) => (
                    <option key={sNum} value={sNum}>
                      S{sNum}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">
                Registered courses
              </span>
              <h3 className="text-3xl font-black text-slate-900 leading-none">
                {stats.registeredCount} / {stats.requiredCount}
              </h3>
              <p className="text-[10px] text-slate-400">
                {stats.isComplete ? 'All categories allocated' : 'Pending course allocation'}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Semester credits</span>
              <h3 className="text-3xl font-black text-teal-700 leading-none">
                {stats.registeredCredits} / {stats.totalPossibleCredits}
              </h3>
              <p className="text-[10px] text-slate-400">Total earned credits</p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">Admission Batch</span>
              <h3 className="text-2xl font-black text-slate-800 leading-none truncate">
                {selectedBatch}
              </h3>
              <p className="text-[10px] text-slate-400">
                Year {Math.ceil(Number(selectedSemester) / 2) || 1} Cohort
              </p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-medium text-slate-400 block">
                Curriculum Scheme
              </span>
              <h3 className="text-2xl font-black text-slate-700 leading-none">FYUGP</h3>
              <p className="text-[10px] text-slate-400">Admin-governed active term</p>
            </div>
          </div>

          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Enrolled Course Package</h3>
                <p className="text-[11px] text-slate-400">
                  Semester {selectedSemester} · Verified curriculum subjects for{' '}
                  {selectedStudent.name}
                </p>
              </div>

              <span
                className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border self-start sm:self-auto ${
                  stats.isComplete
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-amber-50 text-amber-700 border-amber-200'
                }`}
              >
                {stats.registeredCount} of {stats.requiredCount} courses active
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs table-auto">
                <thead>
                  <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                    <th className="pb-2.5 px-3">Category</th>
                    <th className="pb-2.5 px-3">Course / Code</th>
                    <th className="pb-2.5 px-3">Credits</th>
                    <th className="pb-2.5 px-3">Status</th>
                    <th className="pb-2.5 px-3">Assigned Faculty</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {papersLoading ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-400">
                        <Loader2 className="w-5 h-5 animate-spin text-teal-700 mx-auto mb-1" />
                        Loading enrolled courses...
                      </td>
                    </tr>
                  ) : registeredCoursesList.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-400">
                        No courses configured or registered for Semester {selectedSemester}.
                      </td>
                    </tr>
                  ) : (
                    registeredCoursesList.map((paper, idx) => (
                      <tr key={idx} className="hover:bg-slate-50/60 transition">
                        <td className="py-3 px-3 font-semibold text-slate-700">
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold">
                            {paper.category}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <p className="font-bold text-slate-800">{paper.name}</p>
                          <p className="font-mono text-[10.5px] text-slate-400 font-bold">
                            {paper.code}
                          </p>
                        </td>
                        <td className="py-3 px-3 text-slate-700 font-semibold">{paper.credits}</td>
                        <td className="py-3 px-3">
                          <span
                            className={`text-[11px] font-bold ${
                              paper.is_registered ? 'text-emerald-600' : 'text-amber-600'
                            }`}
                          >
                            {paper.status}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-slate-600">{paper.faculty}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl p-3.5 border border-slate-100 shadow-2xs space-y-2.5">
            <div className={`grid grid-cols-1 ${isEmbeddedReadOnly ? 'sm:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-4'} gap-3 items-center`}>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Search name, admission no."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-teal-700 font-medium"
                />
              </div>

              {!isEmbeddedReadOnly && (
                <div>
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-0.5">
                    Admission Batch
                  </label>
                  <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1">
                    <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <select
                      value={selectedBatch}
                      onChange={(e) => {
                        setSelectedBatch(e.target.value);
                        setCurrentPage(1);
                      }}
                      className="w-full bg-transparent text-xs font-bold text-slate-800 outline-none cursor-pointer"
                    >
                      {availableBatches.length === 0 ? (
                        <option value="">No Active Batches</option>
                      ) : (
                        availableBatches.map((b) => (
                          <option key={b} value={b}>
                            {b}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                </div>
              )}

              {!isEmbeddedReadOnly && (
                <div>
                  <label className="text-[10px] font-bold text-teal-700 uppercase tracking-wider block mb-0.5">
                    Enabled Semester
                  </label>
                  <select
                    value={selectedSemester}
                    onChange={(e) => {
                      setSelectedSemester(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="w-full px-3 py-1.5 bg-teal-50/60 border border-teal-300 rounded-xl text-xs font-bold text-teal-800 outline-none cursor-pointer"
                  >
                    {availableSemesters.length === 0 ? (
                      <option value="">No Semesters Enabled</option>
                    ) : (
                      availableSemesters.map((sNum) => (
                        <option key={sNum} value={sNum}>
                          Semester {sNum}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              )}

              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-0.5">
                  Sort Records
                </label>
                <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1">
                  <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value)}
                    className="w-full bg-transparent text-xs font-semibold text-slate-700 outline-none cursor-pointer"
                  >
                    <option value="ROLL_ASC">Sort by Roll No</option>
                    <option value="NAME_ASC">Sort by Name</option>
                    <option value="STATUS">Sort by Status</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between text-xs text-slate-500 gap-2">
              <span className="font-semibold text-slate-700 flex items-center gap-2">
                <span className="px-2 py-0.5 bg-slate-100 rounded text-[10px] font-mono text-slate-700">
                  Batch: {selectedBatch || '—'}
                </span>
                <span className="text-teal-800 font-bold">
                  Semester {selectedSemester || '—'}
                </span>
              </span>
              <span>
                Matching Students: <strong>{filteredStudents.length}</strong>
              </span>
            </div>
          </div>

          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-4">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs table-auto">
                <thead>
                  <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                    <th className="pb-3 px-3 w-16">Roll</th>
                    <th className="pb-3 px-3">Student Name</th>
                    <th className="pb-3 px-3">Admission No.</th>
                    <th className="pb-3 px-3">Batch</th>
                    <th className="pb-3 px-3">Registration Status</th>
                    <th className="pb-3 px-3 text-right pr-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400">
                        <Loader2 className="w-6 h-6 animate-spin text-teal-700 mx-auto mb-1" />
                        Loading student records for {selectedBatch}...
                      </td>
                    </tr>
                  ) : paginatedStudents.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400">
                        No students enrolled in Batch {selectedBatch || '—'} Semester{' '}
                        {selectedSemester || '—'} yet.
                      </td>
                    </tr>
                  ) : (
                    paginatedStudents.map((s) => (
                      <tr
                        key={s.studentId}
                        onClick={() => setSelectedStudent(s)}
                        className="hover:bg-slate-50/60 cursor-pointer transition"
                      >
                        <td className="py-3 px-3 font-mono text-[11px] font-bold text-slate-700">
                          {s.roll_number}
                        </td>
                        <td className="py-3 px-3 font-bold text-slate-900">{s.name}</td>
                        <td className="py-3 px-3 font-mono text-slate-500 font-semibold">
                          {s.studentId}
                        </td>
                        <td className="py-3 px-3 text-slate-600 font-medium">{selectedBatch}</td>
                        <td className="py-3 px-3">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                              s.is_registered
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                : 'bg-amber-50 text-amber-800 border border-amber-200'
                            }`}
                          >
                            {s.is_registered ? (
                              <Check className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <AlertCircle className="w-3 h-3 text-amber-600" />
                            )}
                            {s.is_registered ? 'Registered' : 'Pending'}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right pr-3">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedStudent(s);
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-700 hover:underline cursor-pointer"
                          >
                            View course package <ArrowUpRight className="w-3 h-3" />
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
        </div>
      )}
    </div>
  );
}