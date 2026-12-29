import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  ShoppingBag,
  Layers,
  GraduationCap,
  Users,
  CheckSquare,
  Megaphone,
  Bell,
  Calendar,
  MoreHorizontal,
  LogOut,
  Menu,
  X,
  ArrowLeftRight,
  UserCircle,
  BookOpenCheck,
  Repeat,
  ExternalLink,
  Clock,
  MessageSquare,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { HodStreamContext, resolveCourseForStream } from '../context/HodStreamContext';
import { isMbaPgContext } from '../pages/pg/shared/isMbaPgScope';
import { isMcaPgContext } from '../pages/pg/shared/isMcaPgScope';
import PgProgrammeSwitcher from '../pages/pg/shared/PgProgrammeSwitcher';
import { hodService } from '../api/hodService';
import { subjectTeacherService } from '../api/subjectTeacher';
import AdminSemesterPopup from '../components/AdminSemesterPopup';
import chmmLogo from '../img/logos.png';

export default function HodLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [pendingCount, setPendingCount] = useState(0);
  const [academicYears, setAcademicYears] = useState([]);
  const [selectedYear, setSelectedYear] = useState('2026-27');
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [hasTeachingSubjects, setHasTeachingSubjects] = useState(false);
  const [summaryLoaded, setSummaryLoaded] = useState(false);
  const [hasUnassignedDept, setHasUnassignedDept] = useState(false);
  const [managedDepartments, setManagedDepartments] = useState(() =>
    Array.isArray(user?.managed_departments) ? user.managed_departments : []
  );
  const [selectedPgDeptId, setSelectedPgDeptId] = useState(() => {
    const saved = sessionStorage.getItem('hod_pg_department_id');
    return saved ? String(saved) : '';
  });

  const pgProgrammes = useMemo(() => {
    const rawList =
      Array.isArray(managedDepartments) && managedDepartments.length > 0
        ? managedDepartments
        : Array.isArray(user?.managed_departments)
        ? user.managed_departments
        : [];
    const list = [];
    rawList.forEach((d) => {
      if (isMbaPgContext({ contextData: d })) {
        list.push({ ...d, programmeKey: 'MBA' });
      } else if (isMcaPgContext({ contextData: d })) {
        list.push({ ...d, programmeKey: 'MCA' });
      }
    });
    return list.sort((a, b) => a.programmeKey.localeCompare(b.programmeKey));
  }, [managedDepartments, user]);

  const activePgProg = useMemo(() => {
    if (pgProgrammes.length === 0) return null;
    return (
      pgProgrammes.find((p) => String(p.id) === String(selectedPgDeptId)) ||
      pgProgrammes[0]
    );
  }, [pgProgrammes, selectedPgDeptId]);

  if (typeof window !== 'undefined') {
    if (activePgProg?.id) {
      sessionStorage.setItem('hod_pg_department_id', String(activePgProg.id));
      sessionStorage.setItem('hod_pg_programme', activePgProg.programmeKey);
    } else {
      sessionStorage.removeItem('hod_pg_department_id');
      sessionStorage.removeItem('hod_pg_programme');
    }
  }

  const [activeStream, setActiveStreamState] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const urlStream = String(params.get('stream') || '').toUpperCase();
    if (urlStream === 'LITERATURE' || urlStream === 'BA_LIT') return 'LITERATURE';
    if (urlStream === 'COMM_ENGLISH' || urlStream === 'BA_CE') return 'COMM_ENGLISH';
    const saved = sessionStorage.getItem('hod_english_stream');
    return saved === 'LITERATURE' ? 'LITERATURE' : 'COMM_ENGLISH';
  });

  const [deptInfo, setDeptInfo] = useState(() => ({
    id: activePgProg?.id || user?.department_id || null,
    name: activePgProg?.name || user?.department_name || '',
    code: activePgProg?.code || user?.department_code || '',
    academicLevel: activePgProg?.academic_level || user?.academic_level || '',
    courses: Array.isArray(user?.courses) ? user.courses : [],
    isLanguageDept: Boolean(user?.is_language_department),
    isEnglishDept: Boolean(user?.is_english_department),
    isSecondLanguageDept: Boolean(user?.is_second_language_department),
    classTeacherDisabled: Boolean(user?.class_teacher_disabled),
  }));

  const handleSwitchPgProgramme = useCallback((prog) => {
    if (!prog?.id) return;
    const nextId = String(prog.id);
    sessionStorage.setItem('hod_pg_department_id', nextId);
    sessionStorage.setItem('hod_pg_programme', prog.programmeKey);
    setSelectedPgDeptId(nextId);
    setDeptInfo((prev) => ({
      ...prev,
      id: prog.id,
      name: prog.name || prev.name,
      code: prog.code || prev.code,
      academicLevel: prog.academic_level || 'PG',
    }));
  }, []);

  const setActiveStream = useCallback(
    (nextStream) => {
      const normalized = nextStream === 'LITERATURE' ? 'LITERATURE' : 'COMM_ENGLISH';
      setActiveStreamState(normalized);
      sessionStorage.setItem('hod_english_stream', normalized);
      const params = new URLSearchParams(location.search);
      if (params.get('stream') !== normalized) {
        params.set('stream', normalized);
        navigate(`${location.pathname}?${params.toString()}`, { replace: true });
      }
      window.dispatchEvent(new CustomEvent('hod-stream-changed', { detail: { stream: normalized } }));
    },
    [location.pathname, location.search, navigate]
  );

  useEffect(() => {
    let active = true;

    const loadLayoutData = async () => {
      try {
        const levelParam = activePgProg?.academic_level || user?.academic_level || undefined;
        const [teachers, years, summary, subjectOpts] = await Promise.all([
          hodService.getPendingTeachers({ academic_level: levelParam }).catch(() => []),
          hodService.getAcademicYears().catch(() => []),
          hodService
            .getDashboardSummary({ academic_year: selectedYear, academic_level: levelParam })
            .catch(() => null),
          subjectTeacherService.getSubjectOptions().catch(() => null),
        ]);

        if (!active) return;

        const subs = Array.isArray(subjectOpts?.subjects) ? subjectOpts.subjects : [];
        setHasTeachingSubjects(
          subs.length > 0 ||
            Boolean(user?.is_subject_teacher) ||
            Boolean(user?.has_subject_teacher_access) ||
            Boolean(user?.has_assigned_subjects) ||
            Boolean(user?.is_second_language_department) ||
            Boolean(summary?.department?.is_second_language_department)
        );

        if (summary?.counts?.pending_approvals !== undefined) {
          setPendingCount(Number(summary.counts.pending_approvals) || 0);
        } else {
          const crossReqs = await hodService
            .getCrossDeptFacultyRequests({ academic_level: levelParam })
            .catch(() => []);
          if (!active) return;
          const total =
            (Array.isArray(teachers) ? teachers.length : 0) +
            (Array.isArray(crossReqs) ? crossReqs.length : 0);
          setPendingCount(total);
        }

        if (Array.isArray(years)) {
          setAcademicYears(years);
          const current = years.find((y) => y.is_current);
          if (current && selectedYear === '2026-27') setSelectedYear(current.name);
        }

        if (summary) {
          setHasUnassignedDept(false);
          if (Array.isArray(summary.managed_departments) && summary.managed_departments.length > 0) {
            setManagedDepartments(summary.managed_departments);
          }
          const resolvedName =
            summary.department?.name || summary.department_name || user?.department_name || '';
          const resolvedCode =
            summary.department?.code || summary.department_code || user?.department_code || '';
          const isEng = Boolean(summary.department?.is_english_department);

          if (!isEng) {
            sessionStorage.removeItem('hod_english_stream');
          } else if (!sessionStorage.getItem('hod_english_stream')) {
            sessionStorage.setItem('hod_english_stream', activeStream);
          }

          setDeptInfo({
            id: summary.department?.id ?? user?.department_id ?? null,
            name: resolvedName,
            code: resolvedCode,
            academicLevel:
              summary.department?.academic_level ||
              summary.academic_level ||
              user?.academic_level ||
              '',
            courses: Array.isArray(summary.courses) ? summary.courses : [],
            isLanguageDept: Boolean(summary.department?.is_language_department),
            isEnglishDept: isEng,
            isSecondLanguageDept: Boolean(summary.department?.is_second_language_department),
            classTeacherDisabled: Boolean(summary.department?.class_teacher_disabled),
          });
        } else {
          const noDept = !user?.department_id;
          setHasUnassignedDept(noDept);
          if (noDept) {
            setDeptInfo((prev) => ({
              ...prev,
              id: null,
              name: '',
              code: '',
              courses: [],
              isLanguageDept: false,
              isEnglishDept: false,
              isSecondLanguageDept: false,
              classTeacherDisabled: false,
            }));
          }
        }
      } catch (err) {
        console.error('Layout initialization error:', err);
      } finally {
        if (active) setSummaryLoaded(true);
      }
    };

    loadLayoutData();

    const handleApprovalsChanged = () => {
      loadLayoutData();
    };

    window.addEventListener('pending-approvals-changed', handleApprovalsChanged);
    return () => {
      active = false;
      window.removeEventListener('pending-approvals-changed', handleApprovalsChanged);
    };
  }, [user, selectedYear, activeStream, selectedPgDeptId, activePgProg?.academic_level]);

  const activeCourse = useMemo(
    () => (deptInfo.isEnglishDept ? resolveCourseForStream(deptInfo.courses, activeStream) : null),
    [deptInfo.isEnglishDept, deptInfo.courses, activeStream]
  );

  const hodStreamValue = useMemo(
    () => ({
      departmentId: deptInfo.id,
      departmentCode: deptInfo.code || '',
      departmentName: deptInfo.name || '',
      academicLevel: deptInfo.academicLevel || '',
      activePgProgramme: activePgProg?.programmeKey || '',
      pgProgrammes,
      setActivePgProgramme: handleSwitchPgProgramme,
      academicYear: selectedYear,
      isLanguageDept: Boolean(deptInfo.isLanguageDept),
      isEnglishDept: Boolean(deptInfo.isEnglishDept),
      isSecondLanguageDept: Boolean(deptInfo.isSecondLanguageDept),
      classTeacherDisabled: Boolean(deptInfo.classTeacherDisabled),
      hasAssignedDepartment:
        !hasUnassignedDept && Boolean(deptInfo.id || deptInfo.code || deptInfo.name || user?.department_id),
      deptAssignmentChecked: summaryLoaded,
      isPrincipalScope: false,
      courses: deptInfo.courses || [],
      activeStream,
      setActiveStream,
      activeCourse,
      streamCode: deptInfo.isEnglishDept ? activeStream : '',
      streamLabel: deptInfo.isEnglishDept
        ? activeStream === 'LITERATURE'
          ? 'BA Literature'
          : 'BA Comm. English'
        : '',
    }),
    [
      deptInfo,
      activePgProg?.programmeKey,
      pgProgrammes,
      handleSwitchPgProgramme,
      selectedYear,
      activeStream,
      setActiveStream,
      activeCourse,
      hasUnassignedDept,
      user?.department_id,
      summaryLoaded,
    ]
  );

  useEffect(() => {
    setSidebarOpen(false);
    if (location.pathname.startsWith('/hod') && !location.pathname.startsWith('/hod/role-chooser')) {
      sessionStorage.setItem('hod_active_mode', 'HOD');
    }
  }, [location.pathname]);

  const handleLogout = () => {
    sessionStorage.removeItem('role_choice_confirmed');
    sessionStorage.removeItem('hod_active_mode');
    sessionStorage.removeItem('teacher_active_mode');
    sessionStorage.removeItem('hod_english_stream');
    sessionStorage.removeItem('hod_pg_department_id');
    sessionStorage.removeItem('hod_pg_programme');
    sessionStorage.removeItem('hod_academic_level');
    localStorage.removeItem('hod_active_mode');
    localStorage.removeItem('teacher_active_mode');
    if (logout) logout();
    navigate('/login', { replace: true });
  };

  const handleSwitchToFaculty = () => {
    sessionStorage.setItem('role_choice_confirmed', 'true');
    sessionStorage.setItem('hod_active_mode', 'FACULTY');
    navigate('/subject-teacher/dashboard');
  };

  const isMbaPgHod = useMemo(
    () =>
      isMbaPgContext({
        user,
        contextData: {
          academic_level: deptInfo.academicLevel,
          department_code: deptInfo.code,
          department_name: deptInfo.name,
        },
      }),
    [user, deptInfo]
  );

  const isMcaPgHod = useMemo(
    () =>
      isMcaPgContext({
        user,
        contextData: {
          academic_level: deptInfo.academicLevel,
          department_code: deptInfo.code,
          department_name: deptInfo.name,
        },
      }),
    [user, deptInfo]
  );

  const navItems = useMemo(() => {
    const items = [
      { name: 'Dashboard', path: '/hod/dashboard', icon: LayoutDashboard },
      { name: 'College Basket', path: '/hod/college-basket', icon: ShoppingBag },
      { name: 'Department Basket', path: '/hod/course-basket', icon: Layers },
      ...(deptInfo.isSecondLanguageDept
        ? []
        : [
            {
              name: 'Students',
              path: '/hod/students',
              icon: GraduationCap,
              exactMatch: true,
            },
            ...(isMcaPgHod
              ? []
              : [
                  {
                    name: 'Inter-Dept. Students',
                    path: '/hod/inter-dept-students',
                    icon: ArrowLeftRight,
                  },
                ]),
            ...(isMbaPgHod || isMcaPgHod
              ? []
              : [
                  {
                    name: 'External Course Monitor',
                    path: '/hod/external-students',
                    icon: ExternalLink,
                  },
                ]),
            { name: 'Late & Movement', path: '/hod/late-movement', icon: Clock },
          ]),
      { name: 'Faculty', path: '/hod/faculty', icon: Users, exactMatch: true },
      { name: 'Substitutions', path: '/hod/faculty/substitutions', icon: Repeat },
      { name: 'Log Book', path: '/hod/faculty/log-book', icon: BookOpenCheck },
      { name: 'Timetable', path: '/hod/timetable', icon: Calendar },
      {
        name: 'Pending Approvals',
        path: '/hod/pending-approvals',
        icon: CheckSquare,
        badge: pendingCount > 0 ? pendingCount : null,
      },
      { name: 'Announcements', path: '/hod/announcements', icon: Megaphone },
      { name: 'Messages', path: '/hod/parent-messages', icon: MessageSquare },
    ];
    return items;
  }, [deptInfo.isSecondLanguageDept, isMbaPgHod, isMcaPgHod, pendingCount]);

  const getHeaderTitle = () => {
    const path = location.pathname.toLowerCase();
    if (path.includes('/hod/inter-dept-students')) return 'Inter-Departmental Students';
    if (path.includes('/hod/external-students')) return 'External Outgoing Students';
    if (path.includes('/hod/late-movement')) return 'Late & Movement Tracking';
    if (path.includes('/hod/profile')) return 'My Profile';
    if (path.includes('/hod/announcements')) return 'Announcements';
    if (path.includes('/hod/parent-messages')) return 'Messages';
    if (path.includes('/hod/faculty/log-book') || path.includes('/hod/log-book')) {
      return 'Digital Log Book';
    }
    if (path.includes('/hod/faculty/substitutions') || path.includes('/hod/substitutions')) {
      return 'Substitutions';
    }
    if (path.includes('/hod/faculty/subject-allocation')) return 'Subject Allocation';
    if (path.includes('/hod/faculty')) return 'Faculty';
    if (path.includes('/hod/students/progress-report')) return 'Progress Report';
    if (path.includes('/hod/students')) return 'Students';
    if (path.includes('/hod/timetable')) return 'Timetable';
    if (path.includes('/hod/pending-approvals')) return 'Pending Approvals';
    if (path.includes('/hod/course-basket')) return 'Course Basket';
    if (path.includes('/hod/college-basket')) return 'College Basket';
    return 'Dashboard';
  };

  const userGreetingName = user?.first_name
    ? (user.first_name.toLowerCase().startsWith('dr')
        ? user.first_name
        : `DR. ${user.first_name}`
      ).toUpperCase()
    : user?.username
    ? user.username.toUpperCase()
    : 'HOD';

  const displayName = user?.first_name
    ? `${user.first_name} ${user.last_name || ''}`.trim()
    : user?.username || 'Department HOD';

  const initials = user?.first_name
    ? `${user.first_name[0]}${user.last_name ? user.last_name[0] : ''}`.toUpperCase()
    : user?.username
    ? user.username.slice(0, 2).toUpperCase()
    : 'HD';

  const departmentDisplay = deptInfo.code
    ? `Department of ${deptInfo.name} (${deptInfo.code})`
    : deptInfo.name
    ? `Department of ${deptInfo.name}`
    : 'Department Portal';

  const badgeDisplay = [
    'HOD',
    deptInfo.code,
    deptInfo.academicLevel ? deptInfo.academicLevel.toUpperCase() : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="flex h-screen w-screen bg-[#f3f6f5] text-slate-800 font-sans overflow-hidden">
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 bg-slate-950/60 z-40 lg:hidden backdrop-blur-xs transition-opacity"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 h-full bg-[#085447] text-white flex flex-col overflow-hidden shrink-0 shadow-2xl transition-transform duration-300 ease-in-out lg:static lg:translate-x-0 select-none ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-white/95 p-1 flex items-center justify-center shrink-0">
              <img
                src={chmmLogo}
                alt="CHMM College Logo"
                className="w-full h-full object-contain"
              />
            </div>
            <div className="min-w-0">
              <h1 className="text-xs font-bold tracking-tight text-white leading-tight truncate">
                CHMM College
              </h1>
              <p
                className="text-[10px] text-emerald-200/80 font-medium truncate"
                title={departmentDisplay}
              >
                {departmentDisplay}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1 text-emerald-200/60 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="p-3 space-y-1 flex-1 min-h-0 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.name}
                to={item.path}
                end={Boolean(item.exactMatch)}
                className={({ isActive }) =>
                  `flex items-center justify-between px-3 py-2 rounded-xl text-[11px] font-semibold tracking-wide transition-all ${
                    isActive
                      ? 'bg-[#158074] text-white shadow-sm shadow-[#062c28]'
                      : 'text-emerald-100/75 hover:bg-white/5 hover:text-white'
                  }`
                }
              >
                <div className="flex items-center gap-2.5 truncate">
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{item.name}</span>
                </div>
                {item.badge !== null && item.badge !== undefined && (
                  <span className="bg-rose-600 text-white text-[10px] font-black rounded-full px-1.5 py-0.5 min-w-[18px] text-center shadow-sm shrink-0">
                    {item.badge}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        <div className="p-3 border-t border-white/10 relative shrink-0 max-h-44 overflow-y-auto">
          {showUserMenu && (
            <div className="mb-2 bg-slate-900 text-white rounded-xl shadow-2xl border border-white/10 p-1.5 space-y-1 text-xs z-50">
              <div className="px-2 py-1 text-slate-400 border-b border-white/10 text-[10px] truncate">
                {user?.email || 'hod@chmm.edu'}
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowUserMenu(false);
                  navigate('/hod/profile');
                }}
                className="w-full text-left px-2 py-1.5 text-emerald-200 hover:bg-white/10 rounded-lg flex items-center gap-2 font-medium text-[11px] cursor-pointer"
              >
                <UserCircle className="w-3 h-3" /> View Profile
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="w-full text-left px-2 py-1.5 text-rose-400 hover:bg-rose-500/10 rounded-lg flex items-center gap-2 font-medium text-[11px] cursor-pointer"
              >
                <LogOut className="w-3 h-3" /> Sign Out
              </button>
            </div>
          )}

          <div
            onClick={() => setShowUserMenu(!showUserMenu)}
            className="flex items-center justify-between p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/5 cursor-pointer transition"
          >
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-full bg-[#158074] text-emerald-100 flex items-center justify-center font-bold text-[10px] shrink-0">
                {initials}
              </div>
              <div className="truncate">
                <p className="text-[11px] font-bold text-white truncate leading-tight">
                  {displayName}
                </p>
                <p className="text-[9px] text-emerald-300/80 font-medium truncate">{badgeDisplay}</p>
              </div>
            </div>
            <MoreHorizontal className="w-3.5 h-3.5 text-emerald-200/60 shrink-0" />
          </div>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        <header className="h-14 px-4 sm:px-6 bg-white border-b border-slate-200/80 flex items-center justify-between shrink-0 z-20">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg border border-slate-200 transition"
              aria-label="Open sidebar"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div>
              <p className="text-[8.5px] sm:text-[9px] font-bold tracking-wider text-emerald-700 uppercase">
                GOOD MORNING, {userGreetingName}
              </p>
              <h2 className="text-sm sm:text-base font-black text-slate-900 tracking-tight leading-none mt-0.5">
                {getHeaderTitle()}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap justify-end">
            <PgProgrammeSwitcher
              programmes={pgProgrammes}
              activeDepartmentId={activePgProg?.id || deptInfo.id}
              onSelectProgramme={handleSwitchPgProgramme}
            />

            {deptInfo.isEnglishDept && (
              <div
                className="flex items-center bg-slate-100 border border-slate-200 rounded-lg p-0.5 text-[11px] font-bold shrink-0"
                role="group"
                aria-label="English stream switcher"
              >
                <button
                  type="button"
                  onClick={() => setActiveStream('COMM_ENGLISH')}
                  className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                    activeStream === 'COMM_ENGLISH'
                      ? 'bg-[#085447] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  BA Comm. English
                </button>
                <button
                  type="button"
                  onClick={() => setActiveStream('LITERATURE')}
                  className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                    activeStream === 'LITERATURE'
                      ? 'bg-[#085447] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  BA Literature
                </button>
              </div>
            )}

            {hasTeachingSubjects && (
              <button
                type="button"
                onClick={handleSwitchToFaculty}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 text-[#093c37] border border-teal-200 text-[11px] font-semibold transition cursor-pointer shrink-0"
              >
                <ArrowLeftRight className="w-3 h-3 shrink-0" />
                <span>Faculty</span>
              </button>
            )}

            <div className="flex items-center gap-1 sm:gap-1.5 px-2.5 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 shadow-sm">
              <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                className="bg-transparent text-[11px] font-semibold outline-none cursor-pointer"
              >
                {academicYears.length > 0 ? (
                  academicYears.map((y) => (
                    <option key={y.id} value={y.name}>
                      {y.name}
                    </option>
                  ))
                ) : (
                  <option value="2026-27">2026-27</option>
                )}
              </select>
            </div>

            <button
              type="button"
              onClick={() => navigate('/hod/pending-approvals')}
              className="p-1.5 text-slate-600 hover:text-slate-900 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 transition relative shrink-0"
              aria-label="Pending Approvals"
              title={pendingCount > 0 ? `${pendingCount} pending approvals` : 'Pending Approvals'}
            >
              <Bell className="w-4 h-4" />
              {pendingCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 bg-rose-600 text-white text-[10px] font-black rounded-full px-1.5 py-0.5 min-w-[18px] text-center shadow-sm">
                  {pendingCount}
                </span>
              )}
            </button>
          </div>
        </header>

        <main className="flex-1 min-h-0 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5 pb-16">
          {summaryLoaded && hasUnassignedDept && !deptInfo.code && (
            <div className="mb-4 p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold">
              Your HOD account has been approved by the Principal. Waiting for your Department
              assignment inside Principal Departments to unlock full HOD portal &amp; College Basket
              access.
            </div>
          )}
          <HodStreamContext.Provider value={hodStreamValue}>
            <Outlet key={`${deptInfo.id || 'none'}-${deptInfo.isEnglishDept ? activeStream : 'default'}-${deptInfo.academicLevel || 'all'}`} />
          </HodStreamContext.Provider>
        </main>
        <AdminSemesterPopup />
      </div>
    </div>
  );
}
