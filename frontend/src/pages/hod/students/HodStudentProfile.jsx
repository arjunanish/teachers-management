import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Search,
  Edit3,
  ArrowUpRight,
  Loader2,
  RefreshCw,
  Download,
  Printer,
  ShieldCheck,
  CheckCircle2,
  X,
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { hodService } from '../../../api/hodService';
import MarksResultSheet from '../../../components/marks/MarksResultSheet';
import { useResolvedReadOnly } from '../../../context/HodStreamContext';

export default function HodStudentProfile({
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

  const SUB_NAV_TABS = [
    { label: 'Attendance', path: '/hod/students/attendance' },
    { label: 'Profile', path: '/hod/students/profile', active: true },
    { label: 'Internals', path: '/hod/students/internals' },
    { label: 'Results', path: '/hod/students/results' },
    { label: 'Notes', path: '/hod/students/notes' },
    { label: 'Course Registration', path: '/hod/students/course-registration' },
    { label: 'Disciplinary', path: '/hod/students/disciplinary' },
  ];

  const [cohorts, setCohorts] = useState([]);
  const [selectedClassId, setSelectedClassId] = useState(
    searchParams.get('classId') || location.state?.classId || ''
  );
  const [students, setStudents] = useState([]);
  const [selectedStudent, setSelectedStudent] = useState(location.state?.student || null);
  const [studentDossier, setStudentDossier] = useState(null);

  const [loading, setLoading] = useState(true);
  const [dossierLoading, setDossierLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editFormData, setEditFormData] = useState({});
  const [savingEdit, setSavingEdit] = useState(false);
  const [actionMsg, setActionMsg] = useState(null);

  const deptCode = user?.department_code || user?.department?.code || 'BCA';
  const deptName = user?.department_name || user?.department?.name || 'Department';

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

        const formatted = filteredBaskets
          .map((b) => {
            const clsId = String(b.academic_class || b.academic_class_id || b.id);
            const matchedClass = rawClasses.find((c) => String(c.id) === clsId);
            const sem = Number(b.semester_number);
            const yr = matchedClass?.year_number || Math.ceil(sem / 2);
            const batchName = b.admission_batch || b.academic_year_name || '';
            const courseCode = matchedClass?.course?.code || deptCode;
            return {
              id: clsId,
              sem_number: sem,
              year_number: yr,
              batch_name: batchName,
              course_code: courseCode,
              course_name: matchedClass?.course?.name || '',
              class_teacher_name: matchedClass?.class_teacher_name || '',
              display_label: `Batch · ${batchName} (Semester ${sem})`,
            };
          })
          .sort((a, b) => b.sem_number - a.sem_number);

        const uniqueMap = new Map();
        formatted.forEach((item) => {
          const uniqueKey = `${item.id}::${item.sem_number}`;
          if (!uniqueMap.has(uniqueKey)) {
            uniqueMap.set(uniqueKey, item);
          }
        });
        const deduped = Array.from(uniqueMap.values());

        setCohorts(deduped);

        const paramBatch =
          filterContext?.academic_year_name || searchParams.get('batch') || location.state?.batch;
        const paramSem =
          filterContext?.semester || searchParams.get('semester') || location.state?.semester;
        const paramYear = filterContext?.year_number;

        if (deduped.length > 0) {
          const ctxMatch = filterContext
            ? deduped.find(
                (c) =>
                  (!paramBatch || c.batch_name === paramBatch) &&
                  (!paramSem || String(c.sem_number) === String(paramSem))
              ) ||
              deduped.find((c) => paramBatch && c.batch_name === paramBatch) ||
              deduped.find((c) => paramYear && String(c.year_number) === String(paramYear))
            : null;
          const exactMatch =
            ctxMatch ||
            deduped.find((c) => String(c.id) === String(selectedClassId)) ||
            (paramBatch && paramSem
              ? deduped.find(
                  (c) => c.batch_name === paramBatch && String(c.sem_number) === String(paramSem)
                )
              : null);

          setSelectedClassId(exactMatch ? String(exactMatch.id) : String(deduped[0].id));
        } else {
          setSelectedClassId('');
          setLoading(false);
        }
      } catch (err) {
        console.error('Failed to load cohorts:', err);
        if (isMounted) setLoading(false);
      }
    };
    fetchAdminCohorts();
    return () => {
      isMounted = false;
    };
  }, [deptCode]);

  useEffect(() => {
    if (!filterContext || cohorts.length === 0) return;
    const match =
      cohorts.find(
        (c) =>
          (!filterContext.academic_year_name ||
            c.batch_name === filterContext.academic_year_name) &&
          (!filterContext.semester || String(c.sem_number) === String(filterContext.semester))
      ) ||
      cohorts.find(
        (c) =>
          filterContext.academic_year_name && c.batch_name === filterContext.academic_year_name
      ) ||
      cohorts.find(
        (c) => filterContext.year_number && String(c.year_number) === String(filterContext.year_number)
      );
    if (match && String(match.id) !== String(selectedClassId)) {
      setSelectedClassId(String(match.id));
      setSelectedStudent(null);
    }
  }, [
    cohorts,
    filterContext?.academic_year_name,
    filterContext?.year_number,
    filterContext?.semester,
  ]);

  const activeCohort = useMemo(() => {
    return cohorts.find((c) => String(c.id) === String(selectedClassId)) || cohorts[0] || null;
  }, [cohorts, selectedClassId]);

  useEffect(() => {
    if (activeCohort) {
      setSearchParams(
        {
          batch: activeCohort.batch_name,
          semester: String(activeCohort.sem_number),
          classId: String(activeCohort.id),
        },
        { replace: true }
      );
    }
  }, [activeCohort, setSearchParams]);

  const fetchStudents = useCallback(async () => {
    if (!selectedClassId) {
      setStudents([]);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const res = await hodService.getStudentsByClass(selectedClassId);
      const list = Array.isArray(res) ? res : res?.results || res?.students || [];

      const mapped = list.map((s, index) => {
        const roll =
          s.admission_number ||
          s.register_number ||
          s.studentId ||
          s.roll_number ||
          `STU-${s.id || index + 1}`;
        const userObj = typeof s.user === 'object' && s.user !== null ? s.user : {};
        const fullName =
          s.full_name ||
          s.name ||
          `${userObj.first_name || s.first_name || ''} ${
            userObj.last_name || s.last_name || ''
          }`.trim() ||
          userObj.username ||
          `Student ${index + 1}`;
        const className = activeCohort
          ? `${activeCohort.course_code} Sem ${activeCohort.sem_number}`
          : 'Class';
        const studentUuid = s.student_id || s.uuid || s.studentMasterId || null;

        return {
          ...s,
          id: s.id || index + 1,
          student_id: studentUuid,
          uuid: studentUuid,
          studentId: roll,
          name: fullName,
          className,
          status: s.academic_status || s.status || 'Active',
          email: s.email || userObj.email || '—',
          phone: s.phone || s.emergency_contact || userObj.phone_number || '—',
          dob: s.date_of_birth || s.dob || '—',
          gender: s.gender || userObj.gender || '—',
          apaar_id: s.apaar_id || '—',
          home_city: s.home_city || s.city || s.address || '—',
          guardian_name: s.guardian_name || s.guardian?.name || s.father_name || '—',
          guardian_mobile: s.guardian_mobile || s.guardian_phone || s.guardian?.phone || '—',
          guardian_email: s.guardian_email || s.guardian?.email || '—',
          relationship:
            s.relationship || s.guardian_relationship || s.guardian?.relationship || 'Guardian',
          faculty_advisor:
            s.faculty_advisor || activeCohort?.class_teacher_name || 'Class Teacher',
          mentor_name: s.mentor_name || activeCohort?.class_teacher_name || 'Class Mentor',
        };
      });

      setStudents(mapped);
      setCurrentPage(1);

      if (selectedStudent) {
        const matched = mapped.find(
          (st) =>
            (st.student_id &&
              selectedStudent.student_id &&
              String(st.student_id) === String(selectedStudent.student_id)) ||
            String(st.id) === String(selectedStudent.id) ||
            st.studentId === selectedStudent.studentId
        );
        if (matched) setSelectedStudent(matched);
      }
    } catch (err) {
      console.error('Failed to load students:', err);
      setStudents([]);
    } finally {
      setLoading(false);
    }
  }, [selectedClassId, activeCohort]);

  useEffect(() => {
    fetchStudents();
  }, [fetchStudents]);

  const selectedStudentTargetId =
    selectedStudent?.student_id ||
    selectedStudent?.uuid ||
    selectedStudent?.id ||
    selectedStudent?.studentId;

  useEffect(() => {
    if (!selectedStudentTargetId) {
      setStudentDossier(null);
      return;
    }
    let isMounted = true;
    const fetchDossier = async () => {
      try {
        setDossierLoading(true);
        if (typeof hodService.getStudentModules === 'function') {
          const data = await hodService.getStudentModules(selectedStudentTargetId);
          if (!isMounted) return;
          setStudentDossier(data);

          if (data?.profile) {
            const p = data.profile;
            setSelectedStudent((prev) =>
              prev
                ? {
                    ...prev,
                    phone: p.phone && p.phone !== '—' ? p.phone : prev.phone,
                    email: p.email || prev.email,
                    guardian_name:
                      p.guardian_name && p.guardian_name !== '—'
                        ? p.guardian_name
                        : p.father_name || prev.guardian_name,
                    guardian_mobile:
                      p.guardian_mobile && p.guardian_mobile !== '—'
                        ? p.guardian_mobile
                        : p.guardian_phone || prev.guardian_mobile,
                    guardian_email:
                      p.guardian_email && p.guardian_email !== '—'
                        ? p.guardian_email
                        : prev.guardian_email,
                    relationship: p.guardian_relationship || prev.relationship,
                    home_city: p.address || p.home_city || prev.home_city,
                  }
                : prev
            );
          }
        }
      } catch (err) {
        console.warn('Student dossier lookup fallback:', err);
      } finally {
        if (isMounted) setDossierLoading(false);
      }
    };
    fetchDossier();
    return () => {
      isMounted = false;
    };
  }, [selectedStudentTargetId]);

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

  const currentIndex = useMemo(() => {
    if (!selectedStudent) return -1;
    return students.findIndex((s) => String(s.studentId) === String(selectedStudent.studentId));
  }, [students, selectedStudent]);

  const nextStudent = useMemo(() => {
    if (currentIndex >= 0 && currentIndex < students.length - 1) {
      return students[currentIndex + 1];
    }
    return null;
  }, [students, currentIndex]);

  const handleOpenEdit = () => {
    if (!selectedStudent) return;
    setEditFormData({
      name: selectedStudent.name,
      phone: selectedStudent.phone === '—' ? '' : selectedStudent.phone,
      email: selectedStudent.email === '—' ? '' : selectedStudent.email,
      dob: selectedStudent.dob === '—' ? '' : selectedStudent.dob,
      gender: selectedStudent.gender === '—' ? '' : selectedStudent.gender,
      guardian_name: selectedStudent.guardian_name === '—' ? '' : selectedStudent.guardian_name,
      guardian_mobile:
        selectedStudent.guardian_mobile === '—' ? '' : selectedStudent.guardian_mobile,
      guardian_email: selectedStudent.guardian_email === '—' ? '' : selectedStudent.guardian_email,
      relationship: selectedStudent.relationship === '—' ? '' : selectedStudent.relationship,
    });
    setIsEditModalOpen(true);
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    try {
      setSavingEdit(true);
      const targetId = selectedStudent.student_id || selectedStudent.uuid || selectedStudent.id;
      const payload = {
        name: editFormData.name,
        full_name: editFormData.name,
        phone: editFormData.phone,
        email: editFormData.email,
        date_of_birth: editFormData.dob || null,
        gender: editFormData.gender,
        father_name: editFormData.guardian_name,
        guardian_name: editFormData.guardian_name,
        guardian_mobile: editFormData.guardian_mobile,
        guardian_phone: editFormData.guardian_mobile,
        guardian_email: editFormData.guardian_email,
        guardian_relationship: editFormData.relationship,
        emergency_contact: editFormData.phone,
      };

      if (typeof hodService.updateStudentProfile === 'function') {
        await hodService.updateStudentProfile(targetId, payload);
      }

      setIsEditModalOpen(false);
      setActionMsg({ type: 'success', text: 'Student profile updated successfully.' });
      setTimeout(() => setActionMsg(null), 3500);
      await fetchStudents();
    } catch (err) {
      alert(err?.response?.data?.detail || 'Failed to update student profile.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleExportCSV = () => {
    if (filteredStudents.length === 0) return;
    const headers = [
      'Student ID',
      'Student Name',
      'Class',
      'Status',
      'Email',
      'Phone',
      'Guardian',
      'Guardian Mobile',
    ];
    const rows = filteredStudents.map((s) => [
      s.studentId,
      `"${s.name}"`,
      s.className,
      s.status,
      s.email,
      s.phone,
      `"${s.guardian_name}"`,
      s.guardian_mobile,
    ]);
    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute(
      'download',
      `Student_Profiles_Sem${activeCohort?.sem_number || ''}_${new Date()
        .toISOString()
        .slice(0, 10)}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const navigateWithContext = (targetPath) => {
    const params = new URLSearchParams();
    if (activeCohort?.batch_name) params.set('batch', activeCohort.batch_name);
    if (activeCohort?.sem_number) params.set('semester', String(activeCohort.sem_number));
    if (selectedClassId) params.set('classId', String(selectedClassId));
    const qs = params.toString();
    navigate(qs ? `${targetPath}?${qs}` : targetPath, {
      state: {
        classId: selectedClassId,
        batch: activeCohort?.batch_name,
        semester: activeCohort?.sem_number,
        student: selectedStudent,
      },
    });
  };

  const dossierAttendance = studentDossier?.attendance || {};
  const dailyAtt = studentDossier?.daily_attendance || dossierAttendance?.daily_attendance;
  const lectureAtt = studentDossier?.lecture_attendance || dossierAttendance?.lecture_attendance;
  const subjectBreakdown =
    studentDossier?.subject_attendance || dossierAttendance?.subject_breakdown || [];

  const overallAttPct = dossierAttendance?.overall_percentage ?? dossierAttendance?.percentage ?? 0;
  const totalLecturesCount =
    lectureAtt?.total_lectures ?? dossierAttendance?.total_sessions ?? 0;
  const attendedLecturesCount =
    lectureAtt?.attended_lectures ?? dossierAttendance?.attended_sessions ?? 0;
  const absentLecturesCount =
    lectureAtt?.absent_lectures ?? totalLecturesCount - attendedLecturesCount;
  const totalDailyDays = dailyAtt?.total_days ?? 0;
  const attendedDailyDays = dailyAtt?.attended_days ?? 0;

  const internalsList = Array.isArray(studentDossier?.internals) ? studentDossier.internals : [];
  const registeredCoursesList = Array.isArray(studentDossier?.course_registration)
    ? studentDossier.course_registration
    : Array.isArray(studentDossier?.courses)
    ? studentDossier.courses
    : [];
  const totalEarnedCredits = registeredCoursesList.reduce(
    (acc, c) => acc + (parseInt(c.credits, 10) || 4),
    0
  );
  const notesList = Array.isArray(studentDossier?.notes) ? studentDossier.notes : [];
  const disciplinaryList = Array.isArray(studentDossier?.disciplinary)
    ? studentDossier.disciplinary
    : [];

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
              {selectedStudent ? 'Profile' : 'Student Profile'}
            </h1>
            <p className="text-xs text-slate-400 font-medium">
              {selectedStudent
                ? 'Personal details, guardian contacts and academic enrollment.'
                : 'Review academic rosters, student dossiers and contact records.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selectedStudent ? (
              <>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5 text-slate-500" /> Print
                </button>
                {!isReadOnlyMode && (
                  <button
                    type="button"
                    onClick={handleOpenEdit}
                    className="flex items-center gap-1.5 px-4 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" /> Edit profile
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleExportCSV}
                  disabled={filteredStudents.length === 0}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" /> Export
                </button>
                <button
                  type="button"
                  onClick={fetchStudents}
                  className="p-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-slate-600 shadow-2xs transition cursor-pointer"
                  title="Refresh Roster"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Sub-Navigation Tabs */}
      {!isEmbeddedReadOnly && (
        <div className="border-b border-slate-200/80 pt-1">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {SUB_NAV_TABS.map((tab) => {
              const isActive = tab.label === 'Profile';
              return (
                <button
                  key={tab.label}
                  onClick={() => {
                    if (tab.label !== 'Profile') navigateWithContext(tab.path);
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

      {actionMsg && (
        <div className="p-3.5 rounded-xl text-xs font-bold flex items-center gap-2 bg-emerald-50 text-emerald-800 border border-emerald-200">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{actionMsg.text}</span>
        </div>
      )}

      {/* Quick Jumper Bar */}
      <div className="bg-white rounded-2xl p-3 border border-slate-100 shadow-2xs space-y-2">
        <div className={`grid grid-cols-1 ${isEmbeddedReadOnly ? 'sm:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-4'} gap-2.5`}>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search student name or ID"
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
              <select
                value={selectedClassId}
                onChange={(e) => {
                  setSelectedClassId(e.target.value);
                  setSelectedStudent(null);
                }}
                className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
              >
                {cohorts.length === 0 ? (
                  <option value="">No Admin-enabled batches</option>
                ) : (
                  cohorts.map((cls) => (
                    <option key={`${cls.id}-${cls.sem_number}`} value={cls.id}>
                      {cls.display_label}
                    </option>
                  ))
                )}
              </select>
            </div>
          )}

          {!isEmbeddedReadOnly && (
            <div>
              <div className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 truncate">
                Class · {activeCohort?.course_code || deptCode} S{activeCohort?.sem_number || '—'}
              </div>
            </div>
          )}

          <div>
            <select
              value={selectedStudent?.studentId || ''}
              onChange={(e) => {
                const target = students.find((s) => s.studentId === e.target.value);
                if (target) setSelectedStudent(target);
              }}
              className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-teal-800 outline-none cursor-pointer"
            >
              <option value="">Choose student record...</option>
              {students.map((s) => (
                <option key={s.studentId} value={s.studentId}>
                  {s.name} - {s.studentId}
                </option>
              ))}
            </select>
          </div>
        </div>

        {selectedStudent && (
          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
            <span>
              Student {currentIndex + 1} of {students.length} in {activeCohort?.batch_name}
            </span>
            {nextStudent && (
              <button
                type="button"
                onClick={() => setSelectedStudent(nextStudent)}
                className="font-bold text-teal-700 hover:underline flex items-center gap-1 cursor-pointer"
              >
                Next: {nextStudent.name} →
              </button>
            )}
          </div>
        )}
      </div>

      {selectedStudent ? (
        <div className="space-y-4 animate-fadeIn">
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-full bg-teal-900 text-white font-black text-lg flex items-center justify-center shrink-0 border-2 border-teal-500 shadow-xs">
                {selectedStudent.name.slice(0, 2).toUpperCase()}
              </div>

              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-black text-slate-900 leading-tight">
                    {selectedStudent.name}
                  </h2>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    {selectedStudent.status}
                  </span>
                </div>
                <p className="text-xs text-slate-400 font-medium mt-0.5">
                  {activeCohort?.course_code || deptCode} · {activeCohort?.batch_name || ''} ·
                  Semester {activeCohort?.sem_number || ''} · Student ID:{' '}
                  {selectedStudent.studentId}
                </p>
                <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-slate-500 font-medium mt-1">
                  <span>{selectedStudent.email}</span>
                  <span>·</span>
                  <span>{selectedStudent.phone}</span>
                  <span>·</span>
                  <span>
                    Mentor: <strong className="text-slate-700">{selectedStudent.mentor_name}</strong>
                  </span>
                </div>
              </div>
            </div>

            {!isReadOnlyMode && (
              <div className="flex items-center gap-2 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={handleOpenEdit}
                  className="px-3.5 py-1.5 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
                >
                  <Edit3 className="w-3.5 h-3.5" /> Edit profile
                </button>
              </div>
            )}
          </div>

          {dossierLoading && (
            <div className="py-6 text-center text-xs text-slate-400">
              <Loader2 className="w-5 h-5 animate-spin text-teal-700 mx-auto mb-1" />
              Syncing live academic dossier...
            </div>
          )}

          {/* Personal & Guardian Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Personal information</h3>
                <p className="text-[11px] text-slate-400">
                  Student identity and demographic details.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs pt-1">
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Full name</span>
                  <span className="font-bold text-slate-800">{selectedStudent.name}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Student ID</span>
                  <span className="font-bold text-slate-800 font-mono">
                    {selectedStudent.studentId}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Date of birth</span>
                  <span className="font-bold text-slate-800">{selectedStudent.dob}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Gender</span>
                  <span className="font-bold text-slate-800">{selectedStudent.gender}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">APAAR / ABC ID</span>
                  <span className="font-bold text-slate-800 font-mono text-teal-800">
                    {selectedStudent.apaar_id || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Home city</span>
                  <span className="font-bold text-slate-800">
                    {selectedStudent.home_city || '—'}
                  </span>
                </div>
              </div>
            </div>

            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Contact &amp; guardian</h3>
                <p className="text-[11px] text-slate-400">
                  Primary communication and emergency contact.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs pt-1">
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Student email</span>
                  <span className="font-bold text-slate-800 truncate block">
                    {selectedStudent.email}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Mobile</span>
                  <span className="font-bold text-slate-800">{selectedStudent.phone}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Guardian name</span>
                  <span className="font-bold text-slate-800">{selectedStudent.guardian_name}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">Relationship</span>
                  <span className="font-bold text-slate-800">{selectedStudent.relationship}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">
                    Guardian mobile
                  </span>
                  <span className="font-bold text-slate-800">
                    {selectedStudent.guardian_mobile}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-medium">
                    Guardian email
                  </span>
                  <span className="font-bold text-slate-800 truncate block">
                    {selectedStudent.guardian_email}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Academic Enrollment */}
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Academic enrollment</h3>
                <p className="text-[11px] text-slate-400">
                  Current cohort · {activeCohort?.batch_name || ''}
                </p>
              </div>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                Enrollment verified
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs pt-1">
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">Programme</span>
                <span className="font-bold text-slate-800">
                  {activeCohort?.course_name || activeCohort?.course_code || '—'}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">Department</span>
                <span className="font-bold text-slate-800">{deptName}</span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">Batch</span>
                <span className="font-bold text-slate-800">{activeCohort?.batch_name || '—'}</span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">
                  Semester / Class
                </span>
                <span className="font-bold text-slate-800">
                  Semester {activeCohort?.sem_number || '—'} · {selectedStudent.className}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">Admission date</span>
                <span className="font-bold text-slate-800">
                  {selectedStudent.admission_date ||
                    selectedStudent.created_at?.slice(0, 10) ||
                    '—'}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">
                  Admission reference
                </span>
                <span className="font-bold text-slate-800 font-mono">
                  {selectedStudent.admission_number || selectedStudent.studentId || '—'}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">
                  Faculty advisor
                </span>
                <span className="font-bold text-slate-800">{selectedStudent.faculty_advisor}</span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-medium">
                  Registration status
                </span>
                <span className="font-bold text-teal-800">
                  {totalEarnedCredits} credits ·{' '}
                  {registeredCoursesList.length > 0 ? 'Registered' : 'Pending'}
                </span>
              </div>
            </div>
          </div>

          {/* Academic Summary Stats */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1.5">
              <span className="text-[11px] font-medium text-slate-400 block">Attendance</span>
              <div className="flex items-center justify-between">
                <h3 className="text-3xl font-black text-slate-900 leading-none">
                  {totalLecturesCount > 0 || totalDailyDays > 0 ? `${overallAttPct}%` : '—'}
                </h3>
                <span
                  className={`px-2 py-0.5 rounded-full text-[9.5px] font-bold border ${
                    totalLecturesCount === 0 && totalDailyDays === 0
                      ? 'bg-slate-50 text-slate-600 border-slate-200'
                      : overallAttPct >= 75
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {totalLecturesCount === 0 && totalDailyDays === 0
                    ? 'No sessions yet'
                    : overallAttPct >= 75
                    ? 'Good Standing'
                    : 'Needs attention'}
                </span>
              </div>
              <p className="text-[10.5px] text-slate-400 pt-1">
                {totalLecturesCount > 0
                  ? `${attendedLecturesCount} attended · ${absentLecturesCount} absent · ${totalLecturesCount} total lectures`
                  : totalDailyDays > 0
                  ? `${attendedDailyDays} attended · ${
                      totalDailyDays - attendedDailyDays
                    } absent · ${totalDailyDays} daily roll calls`
                  : 'No attendance records logged for current term.'}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1.5">
              <span className="text-[11px] font-medium text-slate-400 block">
                Results &amp; Credits
              </span>
              <div className="flex items-center justify-between">
                <div className="flex items-baseline gap-2">
                  <h3 className="text-3xl font-black text-slate-900 leading-none">
                    {studentDossier?.results?.gpa && studentDossier.results.gpa !== 'N/A'
                      ? studentDossier.results.gpa
                      : '—'}
                  </h3>
                  <span className="text-xs text-slate-400 font-bold">GPA</span>
                </div>
                <div className="text-right">
                  <span className="text-xs font-black text-slate-800">{totalEarnedCredits}</span>
                  <span className="block text-[9.5px] text-slate-400">Enrolled Credits</span>
                </div>
              </div>
              <div className="pt-1 flex items-center justify-between">
                <span className="px-2 py-0.5 rounded-md text-[9.5px] font-bold bg-slate-50 text-slate-700 border border-slate-200">
                  {registeredCoursesList.length} Courses Registered
                </span>
                <span className="text-[10px] text-slate-400 font-medium">
                  {studentDossier?.results?.status || 'In Progress'}
                </span>
              </div>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-2xs space-y-1.5">
              <span className="text-[11px] font-medium text-slate-400 block">
                Current Curriculum
              </span>
              <div className="flex items-center justify-between">
                <h3 className="text-3xl font-black text-slate-900 leading-none">
                  {registeredCoursesList.length}
                </h3>
                <span className="px-2 py-0.5 rounded-full text-[9.5px] font-bold bg-teal-50 text-teal-800 border border-teal-200">
                  {totalEarnedCredits} Credits
                </span>
              </div>
              <p className="text-[10.5px] text-slate-400 truncate pt-1">
                {registeredCoursesList
                  .map((c) => c.name || c.subject_name)
                  .slice(0, 2)
                  .join(', ') || 'No active course package'}
              </p>
            </div>
          </div>

          {/* Internal Marks Table */}
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Internal Marks</h3>
              <p className="text-[11px] text-slate-400">Current semester continuous assessments</p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs table-auto">
                <thead>
                  <tr className="text-[10px] font-bold text-slate-400 border-b border-slate-100 uppercase">
                    <th className="pb-2.5 px-3">Subject</th>
                    <th className="pb-2.5 px-3">Assessment</th>
                    <th className="pb-2.5 px-3">Marks Obtained</th>
                    <th className="pb-2.5 px-3 text-right">Percentage / Grade</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {internalsList.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-xs text-slate-400">
                        No continuous assessment marks recorded for this student yet.
                      </td>
                    </tr>
                  ) : (
                    internalsList.map((m, idx) => {
                      const maxM = m.maximum || 20;
                      const obtM = m.obtained || 0;
                      const pct = maxM > 0 ? (obtM / maxM) * 100 : 0;
                      const grade =
                        pct >= 90
                          ? 'A+'
                          : pct >= 80
                          ? 'A'
                          : pct >= 70
                          ? 'B+'
                          : pct >= 60
                          ? 'B'
                          : pct >= 50
                          ? 'C'
                          : 'F';
                      return (
                        <tr key={m.id || idx} className="hover:bg-slate-50/60">
                          <td className="py-2.5 px-3 font-bold text-slate-800">{m.subject}</td>
                          <td className="py-2.5 px-3 text-slate-600 font-mono">
                            {m.assessment_name || 'Assessment'}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 font-mono">
                            {obtM} / {maxM}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <span
                              className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                                grade === 'F'
                                  ? 'bg-rose-50 text-rose-700'
                                  : 'bg-emerald-50 text-emerald-700'
                              }`}
                            >
                              {grade} ({Math.round(pct)}%)
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* FYUGP Official Result Sheet (CCA & ESE) */}
          <MarksResultSheet
            studentId={selectedStudentTargetId}
            initialSemester={activeCohort?.sem_number ? String(activeCohort.sem_number) : 'ALL'}
            initialSubjectId="ALL"
            allowSubjectFilter={true}
            allowAllSemesters={true}
            title="FYUGP Marks & Result Sheet (CCA & ESE)"
          />

          {/* 3 Columns: Lectures, Notes & Disciplinary */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Lectures</h3>
                <p className="text-[11px] text-slate-400">Subject-wise attendance breakdown</p>
              </div>

              <div className="space-y-3 pt-1 text-xs font-semibold">
                {subjectBreakdown.length === 0 ? (
                  <p className="text-xs text-slate-400 py-3 text-center">
                    No subject lecture sessions conducted yet.
                  </p>
                ) : (
                  subjectBreakdown.map((sub, idx) => (
                    <div
                      key={sub.subject_id || idx}
                      className="flex items-center justify-between pb-2 border-b border-slate-100 last:border-0 last:pb-0"
                    >
                      <div>
                        <span className="block text-slate-800 font-bold">
                          {sub.subject_name || sub.subject}
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono">
                          {sub.attended_lectures ?? sub.attended_sessions ?? 0} /{' '}
                          {sub.total_lectures ?? sub.total_sessions ?? 0} lectures
                        </span>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                          (sub.percentage ?? 100) >= 75
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {sub.percentage ?? 100}%
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Notes &amp; Materials</h3>
                <p className="text-[11px] text-slate-400">Class notes and observations</p>
              </div>

              <div className="space-y-2 pt-1">
                {notesList.length === 0 ? (
                  <p className="text-xs text-slate-400 py-3 text-center">
                    No observation notes logged.
                  </p>
                ) : (
                  notesList.map((n, idx) => (
                    <div
                      key={n.id || idx}
                      className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 text-slate-800 space-y-1 text-xs"
                    >
                      <p className="font-bold text-[11.5px]">
                        {n.title}{' '}
                        {n.module && (
                          <span className="font-normal text-slate-500">({n.module})</span>
                        )}
                      </p>
                      {n.description && (
                        <p className="font-normal text-[11px] text-slate-600 leading-relaxed">
                          {n.description}
                        </p>
                      )}
                      <span className="block text-[9.5px] text-slate-400 font-medium">
                        {n.author} {n.date && `· ${n.date}`}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Disciplinary Records</h3>
                <p className="text-[11px] text-slate-400">Conduct and compliance</p>
              </div>

              <div className="pt-2">
                {disciplinaryList.length === 0 ? (
                  <div className="p-5 rounded-2xl bg-emerald-50/60 border border-emerald-200 text-center space-y-1.5">
                    <ShieldCheck className="w-8 h-8 text-emerald-600 mx-auto" />
                    <h4 className="text-xs font-bold text-emerald-950">No active records</h4>
                    <p className="text-[10px] text-emerald-800 font-medium">
                      No warnings or disciplinary actions recorded this academic year.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {disciplinaryList.map((d, idx) => (
                      <div
                        key={d.id || idx}
                        className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold">{d.type || d.category}</span>
                          <span className="text-[10px] font-mono font-bold">{d.status}</span>
                        </div>
                        <p className="text-[11px] text-amber-800">
                          {d.reason || d.description || 'Record logged'}
                        </p>
                        <span className="text-[9.5px] text-amber-700 block">{d.date}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-2xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Students List</h3>
              <p className="text-xs text-slate-400">
                {activeCohort
                  ? `${activeCohort.batch_name} · Semester ${activeCohort.sem_number} Active Enrollment`
                  : 'Select an Admin-enabled cohort'}
              </p>
            </div>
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
              <option value="ACTIVE">Status - Active</option>
              <option value="SUSPENDED">Status - Suspended</option>
            </select>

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
                  <th className="pb-3 px-3 text-right pr-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {loading ? (
                  <tr>
                    <td colSpan={4} className="py-12 text-center text-slate-400">
                      <Loader2 className="w-6 h-6 animate-spin text-teal-700 mx-auto mb-1" />
                      Loading student roster...
                    </td>
                  </tr>
                ) : paginatedStudents.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-12 text-center text-slate-400">
                      No students enrolled in Semester {activeCohort?.sem_number || '—'} (
                      {activeCohort?.batch_name || ''}) yet.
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
                        {s.studentId}
                      </td>
                      <td className="py-3 px-3 font-bold text-slate-900">{s.name}</td>
                      <td className="py-3 px-3 text-slate-600 font-medium">{s.className}</td>
                      <td className="py-3 px-3 text-right pr-3">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedStudent(s);
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-700 hover:underline cursor-pointer"
                        >
                          View profile <ArrowUpRight className="w-3 h-3" />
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
      )}

      {/* Edit Profile Modal */}
      {isEditModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-xl w-full p-5 sm:p-6 shadow-2xl space-y-4 animate-fadeIn border border-slate-100">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Edit3 className="w-4 h-4 text-teal-700" />
                  Edit Student Profile · {selectedStudent?.name}
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Update contact numbers and guardian information.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsEditModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[420px] overflow-y-auto pr-1">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={editFormData.name || ''}
                    onChange={(e) => setEditFormData({ ...editFormData, name: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-teal-700"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">Student Phone</label>
                  <input
                    type="text"
                    value={editFormData.phone || ''}
                    onChange={(e) => setEditFormData({ ...editFormData, phone: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-teal-700"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">Student Email</label>
                  <input
                    type="email"
                    value={editFormData.email || ''}
                    onChange={(e) => setEditFormData({ ...editFormData, email: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-teal-700"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">Date of Birth</label>
                  <input
                    type="date"
                    value={editFormData.dob || ''}
                    onChange={(e) => setEditFormData({ ...editFormData, dob: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-teal-700"
                  />
                </div>

                <div className="sm:col-span-2 pt-2 border-t border-slate-100">
                  <span className="block text-[11px] font-bold text-teal-800 uppercase tracking-wider mb-2">
                    Guardian Details
                  </span>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">Guardian Name</label>
                  <input
                    type="text"
                    value={editFormData.guardian_name || ''}
                    onChange={(e) =>
                      setEditFormData({ ...editFormData, guardian_name: e.target.value })
                    }
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-teal-700"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">Relationship</label>
                  <input
                    type="text"
                    value={editFormData.relationship || ''}
                    onChange={(e) =>
                      setEditFormData({ ...editFormData, relationship: e.target.value })
                    }
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-teal-700"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">Guardian Mobile</label>
                  <input
                    type="text"
                    value={editFormData.guardian_mobile || ''}
                    onChange={(e) =>
                      setEditFormData({ ...editFormData, guardian_mobile: e.target.value })
                    }
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-teal-700"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">Guardian Email</label>
                  <input
                    type="email"
                    value={editFormData.guardian_email || ''}
                    onChange={(e) =>
                      setEditFormData({ ...editFormData, guardian_email: e.target.value })
                    }
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-teal-700"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold disabled:opacity-50 transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                >
                  {savingEdit && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}