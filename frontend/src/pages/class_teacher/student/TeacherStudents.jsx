import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import StudentDirectory from './StudentDirectory';
import StudentProfileDetail from './StudentProfileDetail';
import CourseRegistration from './CourseRegistration';

import TeacherInternalMarks from './TeacherInternalMarks';
import TeacherResults from './TeacherResults';
import TeacherDisciplinary from './TeacherDisciplinary';
import TeacherNotes from './TeacherNotes';
import TeacherProgressReport from './TeacherProgressReport';
import TeacherFine from '../TeacherFine';
import ImportPreviousSemesterButton from '../../../components/teacher/ImportPreviousSemesterButton';
import { isMbaPgContext } from '../../pg/shared/isMbaPgScope';
import MbaTrackMinorRoster from '../../pg/mba/class-teacher/MbaTrackMinorRoster';
import { isMcaPgContext } from '../../pg/shared/isMcaPgScope';
import {
  Users,
  Search,
  BookOpen,
  FileCheck,
  ShieldAlert,
  Receipt,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  ArrowLeft,
  ArrowLeftRight,
  UserPlus,
  Save,
  X,
  Loader2,
  Eye,
  EyeOff,
  Lock,
  ExternalLink,
  TrendingUp,
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { teacherService } from '../../../api/teacherService';

export default function TeacherStudents() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Admin-Enabled Governance Semesters for this Class Teacher's Batch
  const [enabledSemesters, setEnabledSemesters] = useState([]);
  const [selectedSemester, setSelectedSemester] = useState('');
  const [importedSemesters, setImportedSemesters] = useState(new Set());

  // Modular Navigation Modes
  const [viewMode, setViewMode] = useState('hub');
  const [previousView, setPreviousView] = useState('hub');
  const [selectedStudentId, setSelectedStudentId] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Complete 4-Section Add Student Modal State (Includes Parent Portal Login Credentials)
  const initialAddForm = {
    full_name: '',
    admission_number: '',
    register_number: '',
    roll_number: '',
    apaar_id: '',
    government_id: '',
    date_of_birth: '',
    gender: 'Male',
    email: '',
    password: '',
    confirm_password: '',
    phone: '',
    emergency_contact: '',
    address: '',
    father_name: '',
    mother_name: '',
    guardian_name: '',
    guardian_relationship: 'Father',
    guardian_phone: '',
    guardian_email: '',
    parent_username: '',
    parent_password: '',
    parent_confirm_password: '',
  };

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [addFormData, setAddFormData] = useState(initialAddForm);
  const [isSubmittingAdd, setIsSubmittingAdd] = useState(false);
  const [formErrors, setFormErrors] = useState({});
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [showParentPassword, setShowParentPassword] = useState(false);
  const [showParentConfirmPassword, setShowParentConfirmPassword] = useState(false);
  const [hubBanner, setHubBanner] = useState(null);

  // Computed Age from DOB
  const computedAge = useMemo(() => {
    if (!addFormData.date_of_birth) return null;
    const birth = new Date(addFormData.date_of_birth);
    if (isNaN(birth.getTime())) return null;
    const today = new Date();
    let age = today.getFullYear() - birth.getFullYear();
    const m = today.getMonth() - birth.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) {
      age--;
    }
    return age >= 0 ? age : null;
  }, [addFormData.date_of_birth]);

  const fetchRosterAndGovernance = useCallback(async (semOverride = null) => {
    try {
      setLoading(true);
      setError(null);

      const params = {};
      if (semOverride) {
        params.semester = semOverride;
      }
      const rosterRes = await teacherService.getClassRoster(params);
      setData(rosterRes);

      const rawSems = Array.isArray(rosterRes?.enabled_semesters)
        ? rosterRes.enabled_semesters
        : Array.isArray(rosterRes?.semesters_available)
        ? rosterRes.semesters_available
        : rosterRes?.active_semester
        ? [rosterRes.active_semester]
        : [];
      const activeSems = rawSems.map(Number).filter(Boolean).sort((a, b) => a - b);

      const popSems = Array.isArray(rosterRes?.populated_semesters)
        ? rosterRes.populated_semesters.map(String)
        : [];
      if (popSems.length > 0) {
        setImportedSemesters(new Set(popSems));
      }

      setEnabledSemesters(activeSems);
      setSelectedSemester((prev) => {
        if (semOverride && activeSems.includes(Number(semOverride))) {
          return String(semOverride);
        }
        if (prev && activeSems.includes(Number(prev))) return prev;
        if (rosterRes?.active_semester && activeSems.includes(Number(rosterRes.active_semester))) {
          return String(rosterRes.active_semester);
        }
        return activeSems.length > 0 ? String(activeSems[activeSems.length - 1]) : '';
      });
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to load class roster from server.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRosterAndGovernance();
  }, [fetchRosterAndGovernance]);

  const metrics = useMemo(() => {
    if (!data?.students || data.students.length === 0) {
      return { total: 0, avgAttendance: 0, shortageCount: 0, goodStandingCount: 0 };
    }
    const total = data.students.length;
    const sumAtt = data.students.reduce((acc, s) => acc + (s.attendance_percentage || 0), 0);
    const avgAtt = (sumAtt / total).toFixed(1);
    const shortageCount = data.students.filter((s) => s.has_shortage).length;
    return { total, avgAttendance: avgAtt, shortageCount, goodStandingCount: total - shortageCount };
  }, [data]);

  // Keep all hooks above early returns so hook order is deterministic across renders
  const isMbaPg = useMemo(
    () =>
      isMbaPgContext({
        user,
        contextData: {
          academic_level: data?.academic_level || user?.academic_level,
          department_code: data?.department_code || data?.course_code || user?.department_code,
          department_name: data?.department_name || data?.course_name || user?.department_name,
        },
      }),
    [user, data]
  );
  const isMcaPg = useMemo(
    () =>
      isMcaPgContext({
        user,
        contextData: {
          academic_level: data?.academic_level || user?.academic_level,
          department_code: data?.department_code || data?.course_code || user?.department_code,
          department_name: data?.department_name || data?.course_name || user?.department_name,
        },
      }),
    [user, data]
  );

  const activeSemProp =
    selectedSemester ||
    (data?.active_semester ? String(data.active_semester) : '') ||
    (enabledSemesters.length > 0 ? String(enabledSemesters[enabledSemesters.length - 1]) : '');

  const handleOpenProfile = (studentId, fromView = 'directory') => {
    setSelectedStudentId(studentId);
    setPreviousView(fromView);
    setViewMode('profile');
  };

  const resetAddModalState = () => {
    setIsAddModalOpen(false);
    setAddFormData(initialAddForm);
    setFormErrors({});
    setShowPassword(false);
    setShowConfirmPassword(false);
    setShowParentPassword(false);
    setShowParentConfirmPassword(false);
  };

  const handleAddStudentSubmit = async (e) => {
    e.preventDefault();
    setFormErrors({});

    const clientErrors = {};
    if (!addFormData.password || addFormData.password.length < 6) {
      clientErrors.password = ['Password must be at least 6 characters long.'];
    }
    if (addFormData.password !== addFormData.confirm_password) {
      clientErrors.confirm_password = ['Password and Confirm Password do not match.'];
    }

    const hasAnyParentCredential = Boolean(
      addFormData.parent_username.trim() ||
        addFormData.parent_password ||
        addFormData.parent_confirm_password
    );
    if (hasAnyParentCredential) {
      if (!addFormData.parent_password || addFormData.parent_password.length < 6) {
        clientErrors.parent_password = ['Parent password must be at least 6 characters long.'];
      }
      if (addFormData.parent_password !== addFormData.parent_confirm_password) {
        clientErrors.parent_confirm_password = [
          'Parent password and Confirm Parent Password do not match.',
        ];
      }
    }

    if (Object.keys(clientErrors).length > 0) {
      setFormErrors(clientErrors);
      return;
    }

    const normalizedGuardianEmail = addFormData.guardian_email.trim().toLowerCase();
    const normalizedGuardianPhone = addFormData.guardian_phone.trim();
    const resolvedParentUsername =
      addFormData.parent_username.trim() ||
      normalizedGuardianEmail ||
      normalizedGuardianPhone ||
      null;

    setIsSubmittingAdd(true);
    try {
      const res = await teacherService.addStudent({
        academic_class_id: data?.class_id || data?.id || undefined,
        semester: activeSemProp || undefined,
        full_name: addFormData.full_name.trim(),
        admission_number: addFormData.admission_number.trim(),
        register_number: addFormData.register_number.trim() || null,
        roll_number: addFormData.roll_number.trim(),
        apaar_id: addFormData.apaar_id.trim() || null,
        government_id: addFormData.government_id.trim() || null,
        date_of_birth: addFormData.date_of_birth || null,
        gender: addFormData.gender,
        email: addFormData.email.trim().toLowerCase(),
        password: addFormData.password,
        confirm_password: addFormData.confirm_password,
        phone: addFormData.phone.trim(),
        emergency_contact: addFormData.emergency_contact.trim(),
        address: addFormData.address.trim(),
        father_name: addFormData.father_name.trim(),
        mother_name: addFormData.mother_name.trim(),
        guardian_name: (
          addFormData.guardian_name ||
          addFormData.father_name ||
          addFormData.mother_name
        ).trim(),
        guardian_relationship: addFormData.guardian_relationship,
        guardian_phone: normalizedGuardianPhone,
        guardian_email: normalizedGuardianEmail,
        parent_username: resolvedParentUsername,
        parent_password: addFormData.parent_password || null,
        parent_confirm_password: addFormData.parent_confirm_password || null,
      });

      resetAddModalState();

      const parentLoginInfo =
        resolvedParentUsername && addFormData.parent_password
          ? ` Parent login username: ${resolvedParentUsername}.`
          : '';

      setHubBanner({
        type: 'success',
        text:
          res.message ||
          res.detail ||
          `Student ${res.full_name || ''} registered and activated! Login username is ${addFormData.email
            .trim()
            .toLowerCase()}.${parentLoginInfo}`,
      });
      setTimeout(() => setHubBanner(null), 7000);

      await fetchRosterAndGovernance(activeSemProp);
    } catch (err) {
      console.error('Error adding student:', err);
      if (err.response?.data?.errors) {
        setFormErrors(err.response.data.errors);
      } else {
        setHubBanner({
          type: 'error',
          text:
            err.response?.data?.detail ||
            'Failed to register student. Please check input values.',
        });
      }
    } finally {
      setIsSubmittingAdd(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[420px] space-y-3 font-sans">
        <RefreshCw className="w-8 h-8 text-[#085447] animate-spin" />
        <p className="text-sm font-semibold text-slate-600">Loading students module...</p>
      </div>
    );
  }

  if (error || !data?.is_class_teacher) {
    return (
      <div className="max-w-xl mx-auto mt-12 p-6 bg-white rounded-2xl border border-slate-200 shadow-sm text-center font-sans">
        <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto mb-3" />
        <h3 className="text-base font-bold text-slate-800">
          {error || 'No Active Class Teacher Assignment'}
        </h3>
        <p className="text-xs text-slate-500 mt-1">
          {data?.message ||
            'You are not assigned as a Class Teacher for any active cohort in this academic year.'}
        </p>
        <button
          onClick={fetchRosterAndGovernance}
          className="mt-4 px-4 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-semibold cursor-pointer"
        >
          Retry Connection
        </button>
      </div>
    );
  }

  if (viewMode === 'profile' && selectedStudentId) {
    return (
      <StudentProfileDetail
        studentId={selectedStudentId}
        onBack={() => setViewMode(previousView || 'directory')}
      />
    );
  }

  if (viewMode === 'course-registration') {
    return (
      <CourseRegistration
        classId={data?.class_id || data?.id}
        initialSemester={activeSemProp}
        cohortName={data?.class_name}
        onBack={() => setViewMode('hub')}
        onSelectStudentProfile={(id) => handleOpenProfile(id, 'course-registration')}
      />
    );
  }

  if (viewMode === 'internals') {
    return (
      <TeacherInternalMarks
        classId={data?.class_id || data?.id}
        initialStudents={data?.students || []}
        initialSemester={activeSemProp}
        onBack={() => setViewMode('hub')}
      />
    );
  }

  if (viewMode === 'results') {
    return (
      <TeacherResults
        classId={data?.class_id || data?.id}
        initialStudents={data?.students || []}
        initialSemester={activeSemProp}
        onBack={() => setViewMode('hub')}
      />
    );
  }

  if (viewMode === 'disciplinary') {
    return (
      <TeacherDisciplinary
        classId={data?.class_id || data?.id}
        initialSemester={activeSemProp}
        onBack={() => setViewMode('hub')}
      />
    );
  }

  if (viewMode === 'directory') {
    return (
      <StudentDirectory
        data={data}
        initialSemester={activeSemProp}
        onBack={() => {
          setViewMode('hub');
          fetchRosterAndGovernance(activeSemProp);
        }}
        onSelectStudent={(id) => handleOpenProfile(id, 'directory')}
        onOpenProfile={(id) => handleOpenProfile(id, 'directory')}
      />
    );
  }

  if (viewMode === 'progress-report') {
    return (
      <TeacherProgressReport
        isMbaPg={isMbaPg}
        isMcaPg={isMcaPg}
        batchName={data?.academic_year || data?.batch_name || ''}
        onBack={() => setViewMode('hub')}
      />
    );
  }

  if (viewMode === 'mba-track-roster') {
    return (
      <MbaTrackMinorRoster
        batch={data?.academic_year || data?.batch_name || ''}
        semester={Number(activeSemProp || 3)}
        isClassTeacher
        onBack={() => setViewMode('hub')}
      />
    );
  }

  if (viewMode === 'fine') {
    return (
      <div className="space-y-4">
        <button
          onClick={() => setViewMode('hub')}
          className="px-3.5 py-1.5 border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Students Hub</span>
        </button>
        <TeacherFine />
      </div>
    );
  }

  if (viewMode === 'notes') {
    return (
      <div className="space-y-4">
        <button
          onClick={() => setViewMode('hub')}
          className="px-3.5 py-1.5 border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Students Hub</span>
        </button>
        <TeacherNotes />
      </div>
    );
  }

  const passwordsMatch =
    addFormData.password.length > 0 &&
    addFormData.confirm_password.length > 0 &&
    addFormData.password === addFormData.confirm_password;

  const parentPasswordsMatch =
    addFormData.parent_password.length > 0 &&
    addFormData.parent_confirm_password.length > 0 &&
    addFormData.parent_password === addFormData.parent_confirm_password;

  const hubCards = [
    {
      key: 'directory',
      title: 'Student Profile',
      desc: `Personal and academic details · Semester ${activeSemProp}.`,
      badge: metrics.total,
      icon: Users,
      iconBg: 'bg-blue-50 text-blue-600',
      badgeStyle: 'text-blue-600 bg-blue-50',
      hoverBtn: 'hover:bg-emerald-50 hover:text-emerald-800',
    },
    {
      key: 'course-registration',
      title: 'Course Registration',
      desc: 'Student course enrollment status and basket audit.',
      badge: `Sem ${activeSemProp}`,
      icon: BookOpen,
      iconBg: 'bg-indigo-50 text-indigo-600',
      badgeStyle: 'text-indigo-600 bg-indigo-50',
      hoverBtn: 'hover:bg-indigo-50 hover:text-indigo-800',
    },
    {
      key: 'internals',
      title: 'Internal Marks',
      desc: 'Continuous assessment records and split-up.',
      badge: 'Continuous',
      icon: FileCheck,
      iconBg: 'bg-teal-50 text-teal-600',
      badgeStyle: 'text-teal-700 bg-teal-50',
      hoverBtn: 'hover:bg-teal-50 hover:text-teal-800',
    },
    {
      key: 'progress-report',
      title: 'Progress Report',
      desc: 'Timetable-style square boxes of reached semester internal marks per student.',
      badge: `Sem ${activeSemProp}`,
      icon: TrendingUp,
      iconBg: 'bg-emerald-50 text-[#085447]',
      badgeStyle: 'text-[#085447] bg-emerald-50',
      hoverBtn: 'hover:bg-emerald-50 hover:text-emerald-800',
    },
    {
      key: 'results',
      title: 'Results',
      desc: 'Semester-wise result declarations and SGPA scores.',
      badge: `Sem ${activeSemProp}`,
      icon: CheckCircle2,
      iconBg: 'bg-emerald-50 text-emerald-600',
      badgeStyle: 'text-emerald-700 bg-emerald-50',
      hoverBtn: 'hover:bg-emerald-50 hover:text-emerald-800',
    },
    {
      key: 'disciplinary',
      title: 'Disciplinary Records',
      desc: 'Incident logs, violation reports, and teacher action memos.',
      badge: 'Records',
      icon: ShieldAlert,
      iconBg: 'bg-rose-50 text-rose-600',
      badgeStyle: 'text-rose-600 bg-rose-50',
      hoverBtn: 'hover:bg-rose-50 hover:text-rose-800',
    },
    {
      key: 'notes',
      title: 'Notes',
      desc: 'Subject cards and learning materials.',
      badge: 'Subject Hub',
      icon: BookOpen,
      iconBg: 'bg-amber-50 text-amber-600',
      badgeStyle: 'text-amber-700 bg-amber-50',
      hoverBtn: 'hover:bg-amber-50 hover:text-amber-800',
    },
    {
      key: 'fine',
      title: 'Fine',
      desc: 'Class fine register · Issue fines, track dues, view receipts.',
      badge: 'Register',
      icon: Receipt,
      iconBg: 'bg-emerald-50 text-[#085447]',
      badgeStyle: 'text-[#085447] bg-emerald-50',
      hoverBtn: 'hover:bg-emerald-50 hover:text-emerald-800',
    },
    ...(isMbaPg
      ? [
          {
            key: 'mba-track-roster',
            title: 'Inter-Dept (Tracks & Minors)',
            desc: 'View MBA specialization track student lists and cross-track Minor choices.',
            badge: 'Tracks',
            icon: ArrowLeftRight,
            iconBg: 'bg-teal-50 text-[#085447]',
            badgeStyle: 'text-[#085447] bg-teal-50',
            hoverBtn: 'hover:bg-teal-50 hover:text-teal-800',
          },
        ]
      : isMcaPg
      ? []
      : [
          {
            key: 'external',
            title: 'External',
            desc: 'View class students attending external Language, MDC, Minor 1 & Minor 2 courses.',
            badge: 'Outgoing',
            icon: ExternalLink,
            path: '/teacher/external-students',
            iconBg: 'bg-teal-50 text-[#085447]',
            badgeStyle: 'text-[#085447] bg-teal-50',
            hoverBtn: 'hover:bg-teal-50 hover:text-teal-800',
          },
        ]),
  ];

  const visibleCards = hubCards.filter((c) => {
    const q = searchQuery.toLowerCase().trim();
    return !q || c.title.toLowerCase().includes(q) || c.desc.toLowerCase().includes(q);
  });

  return (
    <div className="w-full max-w-[1500px] mx-auto space-y-6 pb-12 px-3 sm:px-0 font-sans animate-fadeIn">
      {/* Header Row with Import Previous Semester + Add Student right above the cards */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-400 font-medium">
            <span>Class teacher</span>
            <span>&gt;</span>
            <span className="text-slate-700 font-semibold">Students Hub</span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight mt-1">Students</h1>
          <p className="text-xs text-slate-500 font-medium mt-0.5">
            Your assigned class register · {data.class_name} · {metrics.total} enrolled students
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start lg:self-auto">
          <ImportPreviousSemesterButton
            targetClassId={data?.class_id || data?.id}
            targetSemester={activeSemProp}
            pendingSemesters={data?.pending_import_semesters || []}
            onImportSuccess={async (resData) => {
              const importedList = Array.isArray(resData?.imported_semesters)
                ? resData.imported_semesters
                : [activeSemProp].filter(Boolean);
              setImportedSemesters((prev) => new Set([...prev, ...importedList.map(String)]));
              const nextSem = importedList[importedList.length - 1] || activeSemProp;
              if (resData?.message) {
                setHubBanner({ type: 'success', text: resData.message });
                setTimeout(() => setHubBanner(null), 7000);
              }
              await fetchRosterAndGovernance(nextSem);
            }}
            onRequestAddStudent={() => {
              setFormErrors({});
              setIsAddModalOpen(true);
            }}
          />

          <button
            type="button"
            onClick={() => {
              setFormErrors({});
              setIsAddModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold shadow-xs transition cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" /> Add Student
          </button>
        </div>
      </div>

      {/* Action / Success Banner */}
      {hubBanner && (
        <div
          className={`p-4 rounded-2xl flex items-center justify-between text-xs font-semibold transition ${
            hubBanner.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {hubBanner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{hubBanner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setHubBanner(null)}
            className="p-1 hover:bg-black/5 rounded-lg cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Cohort & Enabled Semester Dropdown Filter Bar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Filter student modules..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs outline-none focus:border-[#085447] font-medium shadow-xs"
          />
        </div>

        {/* Admin-Enabled Semester Selector */}
        <div className="flex items-center gap-2 bg-white border border-teal-300 rounded-xl px-3 py-1.5 shadow-xs">
          <span className="text-[11px] font-bold text-teal-800">Active Semester:</span>
          <select
            value={activeSemProp}
            onChange={(e) => {
              const val = e.target.value;
              setSelectedSemester(val);
              fetchRosterAndGovernance(val);
            }}
            className="bg-transparent text-xs font-bold text-[#085447] outline-none cursor-pointer"
          >
            {enabledSemesters.length === 0 ? (
              <option value={activeSemProp}>Semester {activeSemProp}</option>
            ) : (
              enabledSemesters.map((sem) => (
                <option key={sem} value={sem}>
                  Semester {sem} (Year {Math.ceil(sem / 2)})
                </option>
              ))
            )}
          </select>
        </div>

        <div className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 shadow-xs">
          {data.course_name}
        </div>
      </div>

      {/* THE HUB CARDS GRID */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {visibleCards.map((card) => {
          const IconComponent = card.icon;
          return (
            <div
              key={card.key}
              className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs hover:border-[#085447] transition flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between">
                  <div
                    className={`w-10 h-10 rounded-xl ${card.iconBg} flex items-center justify-center`}
                  >
                    <IconComponent className="w-5 h-5" />
                  </div>
                  <span className={`text-xs font-bold ${card.badgeStyle} px-2 py-0.5 rounded-md`}>
                    {card.badge}
                  </span>
                </div>
                <h3 className="text-sm font-bold text-slate-900 mt-4">{card.title}</h3>
                <p className="text-xs text-slate-500 mt-1">{card.desc}</p>
              </div>
              <button
                onClick={() => (card.path ? navigate(card.path) : setViewMode(card.key))}
                className={`mt-5 w-fit px-3.5 py-1.5 bg-slate-50 ${card.hoverBtn} border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 transition cursor-pointer`}
              >
                {card.path ? 'Open External' : 'View Details'}
              </button>
            </div>
          );
        })}
      </div>

      {/* ============================================================== */}
      {/* MODAL: REGISTER / ADD STUDENT (FULL PROFILE + LOGIN PASSWORD)  */}
      {/* ============================================================== */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-2xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden animate-scaleUp">
            <div className="p-5 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <UserPlus className="w-5 h-5 text-teal-800" />
                  Add &amp; Activate New Student
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Directly enrolls student into{' '}
                  <strong className="text-slate-700">{data?.class_name || 'your class'}</strong>{' '}
                  (Semester {activeSemProp}) with full profile and active portal login credentials.
                </p>
              </div>
              <button
                type="button"
                onClick={resetAddModalState}
                className="p-1.5 hover:bg-slate-200 rounded-full text-slate-400 hover:text-slate-700 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleAddStudentSubmit}
              className="p-6 space-y-5 max-h-[80vh] overflow-y-auto"
            >
              {formErrors?.non_field_errors && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                  {formErrors.non_field_errors.join(' ')}
                </div>
              )}

              {/* Section 1: Student Portal Login Credentials */}
              <div className="bg-teal-50/40 p-4 rounded-2xl border border-teal-200/70 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Lock className="w-3.5 h-3.5 text-teal-800" />
                    <h4 className="text-xs font-bold text-teal-900 uppercase tracking-wider">
                      Student Portal Login Credentials
                    </h4>
                  </div>
                  <span className="text-[10px] font-bold text-teal-800 bg-white px-2 py-0.5 rounded-md border border-teal-200">
                    Email = Login Username
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Student Email (Username) <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="email"
                      required
                      placeholder="student@college.edu"
                      value={addFormData.email}
                      onChange={(e) => setAddFormData({ ...addFormData, email: e.target.value })}
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                    {formErrors?.email && (
                      <p className="text-[11px] text-rose-600 font-medium mt-1">
                        {formErrors.email.join(' ')}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Password <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        placeholder="Min 6 characters"
                        value={addFormData.password}
                        onChange={(e) =>
                          setAddFormData({ ...addFormData, password: e.target.value })
                        }
                        className="w-full pl-3 pr-8 py-2 bg-white border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      >
                        {showPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                    {formErrors?.password && (
                      <p className="text-[11px] text-rose-600 font-medium mt-1">
                        {formErrors.password.join(' ')}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Confirm Password <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <input
                        type={showConfirmPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        placeholder="Re-enter password"
                        value={addFormData.confirm_password}
                        onChange={(e) =>
                          setAddFormData({ ...addFormData, confirm_password: e.target.value })
                        }
                        className={`w-full pl-3 pr-8 py-2 bg-white border rounded-xl outline-none font-medium text-slate-900 ${
                          addFormData.confirm_password && !passwordsMatch
                            ? 'border-rose-400 focus:border-rose-500'
                            : passwordsMatch
                            ? 'border-emerald-400 focus:border-emerald-600'
                            : 'border-slate-200 focus:border-teal-700'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      >
                        {showConfirmPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                    {addFormData.confirm_password && !passwordsMatch && (
                      <p className="text-[11px] text-rose-600 font-semibold mt-1">
                        Passwords do not match
                      </p>
                    )}
                    {passwordsMatch && (
                      <p className="text-[11px] text-emerald-700 font-semibold mt-1">
                        Passwords match
                      </p>
                    )}
                    {formErrors?.confirm_password && (
                      <p className="text-[11px] text-rose-600 font-medium mt-1">
                        {formErrors.confirm_password.join(' ')}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Section 2: Academic & Exam Identity */}
              <div>
                <div className="flex items-center gap-2 mb-2 pb-1 border-b border-slate-100">
                  <span className="w-2 h-2 rounded-full bg-teal-800"></span>
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    Official Academic &amp; Exam Identity
                  </h4>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Full Name <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Aditi Sharma"
                      value={addFormData.full_name}
                      onChange={(e) => setAddFormData({ ...addFormData, full_name: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                    {formErrors?.full_name && (
                      <p className="text-[11px] text-rose-600 font-medium mt-1">
                        {formErrors.full_name.join(' ')}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Admission Number <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. ADM-P-BE4095"
                      value={addFormData.admission_number}
                      onChange={(e) =>
                        setAddFormData({
                          ...addFormData,
                          admission_number: e.target.value.toUpperCase(),
                        })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium font-mono text-slate-900"
                    />
                    {formErrors?.admission_number && (
                      <p className="text-[11px] text-rose-600 font-medium mt-1">
                        {formErrors.admission_number.join(' ')}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Roll Number <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. 53"
                      value={addFormData.roll_number}
                      onChange={(e) =>
                        setAddFormData({
                          ...addFormData,
                          roll_number: e.target.value.toUpperCase(),
                        })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium font-mono text-slate-900"
                    />
                    {formErrors?.roll_number && (
                      <p className="text-[11px] text-rose-600 font-medium mt-1">
                        {formErrors.roll_number.join(' ')}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      University Register Number
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. 250021098"
                      value={addFormData.register_number}
                      onChange={(e) =>
                        setAddFormData({
                          ...addFormData,
                          register_number: e.target.value.toUpperCase(),
                        })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-mono text-slate-900 font-medium"
                    />
                    {formErrors?.register_number && (
                      <p className="text-[11px] text-rose-600 font-medium mt-1">
                        {formErrors.register_number.join(' ')}
                      </p>
                    )}
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-slate-700 font-semibold">APAAR ID</label>
                      <span className="text-[10px] text-teal-800 font-bold bg-teal-50 px-1.5 py-0.5 rounded">
                        12 Digits
                      </span>
                    </div>
                    <input
                      type="text"
                      maxLength={20}
                      placeholder="e.g. 123456789012"
                      value={addFormData.apaar_id}
                      onChange={(e) =>
                        setAddFormData({
                          ...addFormData,
                          apaar_id: e.target.value.replace(/\s+/g, ''),
                        })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-mono text-slate-900 font-medium"
                    />
                    {formErrors?.apaar_id && (
                      <p className="text-[11px] text-rose-600 font-medium mt-1">
                        {formErrors.apaar_id.join(' ')}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Government ID (National ID)
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. 12-digit ID"
                      value={addFormData.government_id}
                      onChange={(e) =>
                        setAddFormData({ ...addFormData, government_id: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-mono text-slate-900 font-medium"
                    />
                  </div>
                </div>
              </div>

              {/* Section 3: Personal & Contact Details */}
              <div className="pt-2 border-t border-slate-100">
                <div className="flex items-center gap-2 mb-2 pb-1 border-b border-slate-100">
                  <span className="w-2 h-2 rounded-full bg-teal-800"></span>
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    Personal &amp; Contact Details
                  </h4>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 text-xs">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-slate-700 font-semibold">Date of Birth</label>
                      {computedAge !== null && (
                        <span className="text-[10px] font-bold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">
                          Age: {computedAge} yrs
                        </span>
                      )}
                    </div>
                    <input
                      type="date"
                      value={addFormData.date_of_birth}
                      onChange={(e) =>
                        setAddFormData({ ...addFormData, date_of_birth: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Gender</label>
                    <select
                      value={addFormData.gender}
                      onChange={(e) => setAddFormData({ ...addFormData, gender: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-semibold text-slate-800 cursor-pointer"
                    >
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Student Phone</label>
                    <input
                      type="text"
                      placeholder="10-digit mobile number"
                      value={addFormData.phone}
                      onChange={(e) => setAddFormData({ ...addFormData, phone: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Emergency Contact
                    </label>
                    <input
                      type="text"
                      placeholder="Alternate phone number"
                      value={addFormData.emergency_contact}
                      onChange={(e) =>
                        setAddFormData({ ...addFormData, emergency_contact: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-slate-700 font-semibold mb-1">
                      Permanent Address
                    </label>
                    <input
                      type="text"
                      placeholder="House name, street, city, PIN"
                      value={addFormData.address}
                      onChange={(e) => setAddFormData({ ...addFormData, address: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>
                </div>
              </div>

              {/* Section 4: Parent / Guardian Details & Parent Portal Login */}
              <div className="pt-2 border-t border-slate-100 space-y-3.5">
                <div className="flex items-center justify-between pb-1 border-b border-slate-100">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-teal-800"></span>
                    <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                      Parent / Guardian Details &amp; Portal Login
                    </h4>
                  </div>
                  <span className="text-[10px] font-semibold text-slate-500">
                    Username can be email, phone, or custom ID
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Father&apos;s Name
                    </label>
                    <input
                      type="text"
                      placeholder="Father's full name"
                      value={addFormData.father_name}
                      onChange={(e) =>
                        setAddFormData({ ...addFormData, father_name: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Mother&apos;s Name
                    </label>
                    <input
                      type="text"
                      placeholder="Mother's full name"
                      value={addFormData.mother_name}
                      onChange={(e) =>
                        setAddFormData({ ...addFormData, mother_name: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Primary Guardian Name
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Rajesh Sharma"
                      value={addFormData.guardian_name}
                      onChange={(e) =>
                        setAddFormData({ ...addFormData, guardian_name: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Relationship</label>
                    <select
                      value={addFormData.guardian_relationship}
                      onChange={(e) =>
                        setAddFormData({ ...addFormData, guardian_relationship: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-semibold text-slate-800 cursor-pointer"
                    >
                      <option value="Father">Father</option>
                      <option value="Mother">Mother</option>
                      <option value="Guardian">Guardian</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Guardian Phone
                    </label>
                    <input
                      type="text"
                      placeholder="Guardian mobile number"
                      value={addFormData.guardian_phone}
                      onChange={(e) =>
                        setAddFormData({ ...addFormData, guardian_phone: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                    {formErrors?.guardian_phone && (
                      <p className="text-[11px] text-rose-600 font-medium mt-1">
                        {formErrors.guardian_phone.join(' ')}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">
                      Guardian Email
                    </label>
                    <input
                      type="email"
                      placeholder="guardian@example.com"
                      value={addFormData.guardian_email}
                      onChange={(e) =>
                        setAddFormData({ ...addFormData, guardian_email: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                    />
                    {formErrors?.guardian_email && (
                      <p className="text-[11px] text-rose-600 font-medium mt-1">
                        {formErrors.guardian_email.join(' ')}
                      </p>
                    )}
                  </div>
                </div>

                {/* Parent Login Username, Password & Confirm Password */}
                <div className="bg-emerald-50/50 p-3.5 rounded-2xl border border-emerald-200/70 space-y-3">
                  <div className="flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-[#085447]" />
                    <span className="text-[11px] font-bold text-[#085447] uppercase tracking-wider">
                      Parent Portal Credentials
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div>
                      <label className="block text-slate-700 font-semibold mb-1">
                        Parent Username
                      </label>
                      <input
                        type="text"
                        placeholder="Email, phone, or username"
                        value={addFormData.parent_username}
                        onChange={(e) =>
                          setAddFormData({ ...addFormData, parent_username: e.target.value })
                        }
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                      />
                      {formErrors?.parent_username && (
                        <p className="text-[11px] text-rose-600 font-medium mt-1">
                          {formErrors.parent_username.join(' ')}
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="block text-slate-700 font-semibold mb-1">
                        Parent Password
                      </label>
                      <div className="relative">
                        <input
                          type={showParentPassword ? 'text' : 'password'}
                          minLength={6}
                          placeholder="Min 6 characters"
                          value={addFormData.parent_password}
                          onChange={(e) =>
                            setAddFormData({ ...addFormData, parent_password: e.target.value })
                          }
                          className="w-full pl-3 pr-8 py-2 bg-white border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() => setShowParentPassword((v) => !v)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                        >
                          {showParentPassword ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                      {formErrors?.parent_password && (
                        <p className="text-[11px] text-rose-600 font-medium mt-1">
                          {formErrors.parent_password.join(' ')}
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="block text-slate-700 font-semibold mb-1">
                        Confirm Parent Password
                      </label>
                      <div className="relative">
                        <input
                          type={showParentConfirmPassword ? 'text' : 'password'}
                          minLength={6}
                          placeholder="Re-enter parent password"
                          value={addFormData.parent_confirm_password}
                          onChange={(e) =>
                            setAddFormData({
                              ...addFormData,
                              parent_confirm_password: e.target.value,
                            })
                          }
                          className={`w-full pl-3 pr-8 py-2 bg-white border rounded-xl outline-none font-medium text-slate-900 ${
                            addFormData.parent_confirm_password && !parentPasswordsMatch
                              ? 'border-rose-400 focus:border-rose-500'
                              : parentPasswordsMatch
                              ? 'border-emerald-400 focus:border-emerald-600'
                              : 'border-slate-200 focus:border-teal-700'
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowParentConfirmPassword((v) => !v)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                        >
                          {showParentConfirmPassword ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                      {addFormData.parent_confirm_password && !parentPasswordsMatch && (
                        <p className="text-[11px] text-rose-600 font-semibold mt-1">
                          Passwords do not match
                        </p>
                      )}
                      {parentPasswordsMatch && (
                        <p className="text-[11px] text-emerald-700 font-semibold mt-1">
                          Passwords match
                        </p>
                      )}
                      {formErrors?.parent_confirm_password && (
                        <p className="text-[11px] text-rose-600 font-medium mt-1">
                          {formErrors.parent_confirm_password.join(' ')}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Form Buttons */}
              <div className="p-4 bg-slate-50 -mx-6 -mb-6 mt-4 border-t border-slate-100 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={resetAddModalState}
                  className="px-4 py-2 bg-white border border-slate-200 hover:bg-slate-100 rounded-xl text-xs font-semibold text-slate-700 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    isSubmittingAdd ||
                    (addFormData.confirm_password.length > 0 && !passwordsMatch) ||
                    (addFormData.parent_confirm_password.length > 0 && !parentPasswordsMatch)
                  }
                  className="px-5 py-2 bg-teal-800 hover:bg-teal-900 disabled:opacity-50 text-white rounded-xl text-xs font-semibold shadow-sm transition flex items-center gap-1.5 cursor-pointer"
                >
                  {isSubmittingAdd ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Creating Account &amp; Enrolling...
                    </>
                  ) : (
                    <>
                      <Save className="w-3.5 h-3.5" />
                      Register &amp; Activate Student
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}