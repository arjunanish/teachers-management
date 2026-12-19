import React, { useState, useEffect, useCallback } from 'react';
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  CheckSquare,
  Calendar,
  Repeat,
  CheckCheck,
  Megaphone,
  Receipt,
  User,
  Settings,
  LogOut,
  Bell,
  Menu,
  X,
  ArrowLeftRight,
  FileText,
  ExternalLink,
  Clock,
  TrendingUp,
  MessageSquare,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { teacherService } from '../api/teacherService';
import apiClient from '../api/client';
import AdminSemesterPopup from '../components/AdminSemesterPopup';
import chmmLogo from '../img/logos.png';

export default function TeacherLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(0);
  const [registeredStudentsCount, setRegisteredStudentsCount] = useState(0);
  const [leaveCount, setLeaveCount] = useState(0);

  const [meta, setMeta] = useState({
    isClassTeacher: false,
    className: '',
    totalStudents: 0,
    academicYear: '',
    teacherName: '',
    department: '',
    designation: 'Faculty Member',
  });

  const refreshApprovalCounts = useCallback(async () => {
    try {
      const approvalsRes = await teacherService.getPendingApprovals().catch(() => null);
      if (approvalsRes?.counts) {
        const regCount = Number(approvalsRes.counts.registered_students || 0);
        const lvCount = Number(approvalsRes.counts.leave_requests || 0);
        const courseCount = Number(approvalsRes.counts.pending_approvals || 0);
        setRegisteredStudentsCount(regCount);
        setLeaveCount(lvCount);
        setPendingApprovalsCount(regCount + lvCount + courseCount);
      }
    } catch (err) {
      console.error('Failed to refresh approval counts:', err);
    }
  }, []);

  useEffect(() => {
    const loadLayoutData = async () => {
      try {
        const [summaryRes, approvalsRes, assignmentRes] = await Promise.all([
          teacherService.getDashboardSummary().catch(() => null),
          teacherService.getPendingApprovals().catch(() => null),
          apiClient.get('/faculty/class-teacher-assignments/').catch(() => null),
        ]);

        const rawAssignments = assignmentRes?.data?.results || assignmentRes?.data || [];

        const targetIds = [
          user?.id,
          user?.user_id,
          user?.teacher_profile?.id,
          user?.profile_id,
        ]
          .filter(Boolean)
          .map((id) => String(id));

        const currentUsername = (user?.username || '').toLowerCase().trim();
        const currentFirstName = (user?.first_name || '').toLowerCase().trim();

        const myAssignments = rawAssignments.filter((a) => {
          const facId = String(a.faculty_id || a.faculty || a.teacher_id || a.teacher || '');
          const facName = (a.faculty_name || a.teacher_name || '').toLowerCase();

          const idMatch = targetIds.length > 0 && targetIds.includes(facId);
          const nameMatch =
            (currentUsername && facName.includes(currentUsername)) ||
            (currentFirstName && facName.includes(currentFirstName));
          return idMatch || nameMatch;
        });

        const summaryClass = summaryRes?.class_summary || null;
        const summaryClassId = summaryClass?.class_id ? String(summaryClass.class_id) : null;

        let selectedAssignment = null;
        if (myAssignments.length > 0) {
          const activeAssignments = myAssignments.filter(
            (a) =>
              a.is_active_semester === true ||
              (Array.isArray(a.enabled_semesters) && a.enabled_semesters.length > 0)
          );
          const pool = activeAssignments.length > 0 ? activeAssignments : myAssignments;

          if (summaryClassId) {
            selectedAssignment =
              pool.find((a) => String(a.academic_class) === summaryClassId) || null;
          }
          if (!selectedAssignment) {
            selectedAssignment = pool.reduce((prev, current) => {
              const extractSem = (obj) => {
                if (obj.effective_semester) return parseInt(obj.effective_semester, 10);
                if (obj.semester) return parseInt(obj.semester, 10);
                if (obj.semester_number) return parseInt(obj.semester_number, 10);
                if (obj.current_semester) return parseInt(obj.current_semester, 10);
                if (obj.active_semester) return parseInt(obj.active_semester, 10);
                return 0;
              };

              const prevSem = extractSem(prev);
              const currentSem = extractSem(current);
              return currentSem >= prevSem ? current : prev;
            }, pool[0]);
          }
        }

        const profile = summaryRes?.teacher_profile || {};
        const realDepartment =
          profile.department_name ||
          profile.department?.name ||
          user?.department_name ||
          user?.department?.name ||
          (typeof user?.department === 'string' ? user.department : '') ||
          'Faculty';

        let isClassTeacher = false;
        let resolvedClassName = 'No Class Assigned';
        let resolvedYear = '';
        let resolvedStudentCount = 0;

        if (summaryClass && (summaryClass.active_semester || summaryClass.semester_number)) {
          isClassTeacher = true;
          const course =
            summaryClass.course_code ||
            selectedAssignment?.course_code ||
            selectedAssignment?.course_name ||
            realDepartment;
          const semNum = summaryClass.active_semester || summaryClass.semester_number;
          const batch =
            summaryClass.admission_batch ||
            summaryClass.academic_year ||
            selectedAssignment?.academic_year_name ||
            '';
          const semDisplay = semNum ? `S${semNum}` : '';

          resolvedClassName = `${course} ${semDisplay} ${batch ? `· ${batch}` : ''}`.trim();
          resolvedYear = batch;
          resolvedStudentCount =
            summaryClass.total_students ?? selectedAssignment?.students_count ?? 0;
        } else if (selectedAssignment) {
          isClassTeacher = true;
          const course =
            selectedAssignment.course_code ||
            selectedAssignment.course_name ||
            selectedAssignment.course?.code ||
            realDepartment;

          const enabledList = Array.isArray(selectedAssignment.enabled_semesters)
            ? selectedAssignment.enabled_semesters
            : [];
          const semNum =
            selectedAssignment.effective_semester ||
            (enabledList.length > 0 ? enabledList[enabledList.length - 1] : null) ||
            selectedAssignment.semester ||
            selectedAssignment.semester_number ||
            selectedAssignment.current_semester ||
            selectedAssignment.active_semester ||
            '';

          const batch =
            selectedAssignment.admission_batch ||
            selectedAssignment.batch ||
            selectedAssignment.academic_year_name ||
            selectedAssignment.academic_year ||
            '';
          const semDisplay = semNum ? `S${semNum}` : '';

          resolvedClassName = `${course} ${semDisplay} ${batch ? `· ${batch}` : ''}`.trim();
          resolvedYear = selectedAssignment.academic_year_name || selectedAssignment.academic_year || '';
          resolvedStudentCount =
            summaryRes?.class_summary?.total_students ??
            selectedAssignment.students_count ??
            selectedAssignment.student_count ??
            selectedAssignment.total_students ??
            0;
        } else if (summaryRes?.is_class_teacher || summaryRes?.class_summary?.class_name) {
          isClassTeacher = true;
          resolvedClassName = summaryRes.class_summary?.class_name || 'Assigned Class';
          resolvedYear = summaryRes.class_summary?.academic_year || '';
          resolvedStudentCount = summaryRes.class_summary?.total_students || 0;
        }

        const savedMode = sessionStorage.getItem('teacher_active_mode');
        if (!isClassTeacher) {
          sessionStorage.setItem('teacher_active_mode', 'SUBJECT_TEACHER');
          navigate('/subject-teacher/dashboard', { replace: true });
          return;
        } else if (!savedMode && location.pathname === '/teacher/dashboard') {
          navigate('/teacher/role-chooser', { replace: true });
          return;
        } else if (!savedMode) {
          sessionStorage.setItem('teacher_active_mode', 'CLASS_TEACHER');
        }

        const fullName =
          profile.name ||
          user?.full_name ||
          (profile.first_name
            ? `${profile.first_name} ${profile.last_name || ''}`.trim()
            : null) ||
          (user?.first_name
            ? `${user.first_name} ${user.last_name || ''}`.trim()
            : null) ||
          user?.username ||
          'Faculty Member';

        const resolvedDesignation = profile.designation || user?.designation || 'Faculty Member';

        setMeta({
          isClassTeacher,
          className: resolvedClassName,
          totalStudents: resolvedStudentCount,
          academicYear: resolvedYear,
          teacherName: fullName,
          department: realDepartment,
          designation: resolvedDesignation,
        });

        const summary = summaryRes?.class_summary || {};
        if (approvalsRes?.counts) {
          const regCount = Number(approvalsRes.counts.registered_students || 0);
          const lvCount = Number(approvalsRes.counts.leave_requests || 0);
          const courseCount = Number(approvalsRes.counts.pending_approvals || 0);
          setRegisteredStudentsCount(regCount);
          setLeaveCount(lvCount);
          setPendingApprovalsCount(regCount + lvCount + courseCount);
        } else {
          setLeaveCount(summary.pending_leave_requests ?? 0);
          setPendingApprovalsCount(summary.pending_leave_requests ?? 0);
        }
      } catch (err) {
        console.error('Layout initialization failed:', err);
      }
    };

    loadLayoutData();
  }, [user, navigate, location.pathname]);

  useEffect(() => {
    const handler = () => refreshApprovalCounts();
    window.addEventListener('approvalsUpdated', handler);
    return () => window.removeEventListener('approvalsUpdated', handler);
  }, [refreshApprovalCounts]);

  useEffect(() => {
    setSidebarOpen(false);
    refreshApprovalCounts();
  }, [location.pathname, refreshApprovalCounts]);

  const handleSwitchToSubjectTeacher = () => {
    sessionStorage.setItem('teacher_active_mode', 'SUBJECT_TEACHER');
    navigate('/subject-teacher/dashboard');
  };

  const handleLogout = () => {
    sessionStorage.removeItem('teacher_active_mode');
    localStorage.removeItem('teacher_active_mode');
    if (logout) logout();
    navigate('/login', { replace: true });
  };

  const navItems = [
    { name: 'Dashboard', path: '/teacher/dashboard', icon: LayoutDashboard },
    { name: 'Attendance', path: '/teacher/attendance', icon: CheckSquare },
    {
      name: 'Students',
      path: '/teacher/students',
      icon: Users,
      badge: meta.isClassTeacher && meta.totalStudents > 0 ? meta.totalStudents : null,
    },
    { name: 'Timetable', path: '/teacher/timetable', icon: Calendar },
     { name: 'Substitutions', path: '/teacher/substitutions', icon: Repeat },
    { name: 'Progress Report', path: '/teacher/progress-report', icon: TrendingUp },
    { name: 'Late & Movement', path: '/teacher/late-movement', icon: Clock },
    { name: 'Class Log Book', path: '/teacher/log-book', icon: FileText },
    
    
  
   
   
    {
      name: 'Pending Approvals',
      path: '/teacher/approvals',
      icon: CheckCheck,
      badge: pendingApprovalsCount > 0 ? pendingApprovalsCount : null,
      isNotification: pendingApprovalsCount > 0,
    },
    { name: 'Notices', path: '/teacher/notices', icon: Megaphone },
    { name: 'Messages', path: '/teacher/parent-messages', icon: MessageSquare },
    { name: 'Profile', path: '/teacher/profile', icon: User },
    { name: 'Fine', path: '/teacher/fine', icon: Receipt },
    { name: 'Settings', path: '/teacher/settings', icon: Settings },
  
  ];

  const avatarUrl = user?.avatar || user?.avatar_url || user?.profile_picture || null;

  const initials =
    (meta.teacherName || '')
      .replace(/^(Prof\.|Dr\.|Mr\.|Ms\.)\s*/i, '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((n) => n[0])
      .join('')
      .toUpperCase() || 'TR';

  return (
    <div className="flex h-screen w-full bg-[#f4f7f6] text-slate-800 font-sans overflow-hidden">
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
        <div className="px-4 pt-4 pb-2.5 flex items-center justify-between gap-2 shrink-0 border-b border-white/10">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-white/95 p-1 flex items-center justify-center shrink-0">
              <img
                src={chmmLogo}
                alt="CHMM College Logo"
                className="w-full h-full object-contain"
              />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-bold tracking-tight text-white leading-tight truncate">
                CHMM College
              </h1>
              <p className="text-[10px] text-emerald-200/70 font-medium truncate">
                Department of {meta.department}
              </p>
            </div>
          </div>

          <button
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1 text-emerald-200/70 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-2 shrink-0">
          <div className="p-2.5 rounded-xl bg-black/15 border border-white/10">
            <div className="text-[9px] font-bold uppercase tracking-wider text-emerald-300/90">
              {meta.isClassTeacher ? 'Class Teacher Module' : 'Faculty Module'}
            </div>
            <div className="text-xs font-bold text-white mt-0.5 truncate" title={meta.className}>
              {meta.className}
            </div>
            <div className="text-[10px] text-emerald-100/70 mt-0.5 truncate">
              {meta.isClassTeacher
                ? `${meta.totalStudents} student${meta.totalStudents !== 1 ? 's' : ''}${
                    meta.academicYear ? ` · ${meta.academicYear}` : ''
                  }`
                : `Department of ${meta.department}`}
            </div>
          </div>
        </div>

        <nav className="px-3 py-1 space-y-0.5 flex-1 min-h-0 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.name}
                to={item.path}
                end={item.path === '/teacher/dashboard'}
                className={({ isActive }) =>
                  `flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-medium transition-all ${
                    isActive
                      ? 'bg-[#137a6b] text-white font-semibold shadow-xs'
                      : 'text-emerald-100/75 hover:bg-white/5 hover:text-white'
                  }`
                }
              >
                <div className="flex items-center gap-2.5 truncate">
                  <Icon className="w-4 h-4 shrink-0 text-emerald-200/80" />
                  <span className="truncate">{item.name}</span>
                </div>
                {item.badge !== null && item.badge !== undefined && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${
                      item.isNotification
                        ? 'bg-amber-400 text-slate-950 shadow-xs animate-pulse'
                        : 'bg-[#137a6b] text-white border border-white/20'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        <div className="p-2.5 border-t border-white/10 space-y-1.5 shrink-0 max-h-44 overflow-y-auto">
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3 py-1.5 text-xs text-emerald-100/70 hover:text-rose-300 hover:bg-rose-500/10 rounded-xl transition cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Logout</span>
          </button>

          <NavLink
            to="/teacher/profile"
            className="flex items-center gap-2.5 p-1.5 rounded-xl bg-black/15 border border-white/5 hover:bg-black/25 transition cursor-pointer"
          >
            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt={meta.teacherName}
                className="w-7 h-7 rounded-full object-cover shrink-0 border border-white/20"
              />
            ) : (
              <div className="w-7 h-7 rounded-full bg-emerald-100 text-[#085447] flex items-center justify-center font-bold text-xs shrink-0">
                {initials}
              </div>
            )}
            <div className="min-w-0">
              <p className="text-xs font-bold text-white truncate leading-tight">
                {meta.teacherName}
              </p>
              <p className="text-[10px] text-emerald-200/70 truncate">
                {meta.isClassTeacher
                  ? `Class Teacher · ${meta.className}`
                  : meta.designation || `Faculty · ${meta.department}`}
              </p>
            </div>
          </NavLink>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        <header className="h-14 px-5 sm:px-8 bg-white border-b border-slate-200/80 flex items-center justify-between shrink-0 z-20">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg border border-slate-200 transition"
              aria-label="Open sidebar"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-slate-400 font-medium">
                {meta.isClassTeacher ? 'Class teacher' : 'Faculty'}
              </span>
              <span className="text-slate-300">&rsaquo;</span>
              <span className="text-slate-800 font-bold">{meta.department}</span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleSwitchToSubjectTeacher}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-[#085447] border border-teal-200 text-xs font-bold transition cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
              <span>Switch to Subject Teacher</span>
            </button>

            <span className="hidden sm:inline-block text-xs font-semibold text-slate-500 font-mono">
              {new Date().toLocaleDateString('en-GB', {
                weekday: 'short',
                day: '2-digit',
                month: 'short',
                year: 'numeric',
              })}
            </span>

            {meta.academicYear && (
              <div className="flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg text-xs font-bold font-mono">
                <Calendar className="w-3.5 h-3.5 text-emerald-600" />
                <span>{meta.academicYear}</span>
              </div>
            )}

            <button
              onClick={() => navigate('/teacher/approvals')}
              className="p-1.5 text-slate-500 hover:text-slate-700 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 transition relative cursor-pointer"
              title={
                pendingApprovalsCount > 0
                  ? `${registeredStudentsCount} New Student(s), ${leaveCount} Leave(s) awaiting approval`
                  : 'Pending Approvals'
              }
            >
              <Bell className="w-4 h-4" />
              {pendingApprovalsCount > 0 && (
                <span className="min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[9px] font-black flex items-center justify-center absolute -top-1.5 -right-1.5 shadow-xs">
                  {pendingApprovalsCount}
                </span>
              )}
            </button>

            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt={meta.teacherName}
                className="w-7 h-7 rounded-full object-cover shrink-0 border border-teal-200"
              />
            ) : (
              <div className="w-7 h-7 rounded-full bg-teal-100 text-teal-800 flex items-center justify-center font-bold text-xs shrink-0 border border-teal-200">
                {initials}
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-8 py-6 pb-20">
          <Outlet />
        </main>
        <AdminSemesterPopup />
      </div>
    </div>
  );
}