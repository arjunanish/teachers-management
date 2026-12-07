import React, { useState, useEffect } from 'react';
import { Outlet, NavLink, useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  BookOpen,
  ClipboardCheck,
  FileSpreadsheet,
  Calendar,
  Bell,
  CalendarOff,
  Repeat,
  UserCircle,
  Settings,
  ArrowLeftRight,
  LogOut,
  Menu,
  X,
  GraduationCap,
  FileText,
  Clock,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { subjectTeacherService } from '../api/subjectTeacher';
import AdminSemesterPopup from '../components/AdminSemesterPopup';

const NAV_ITEMS = [
  { label: 'Dashboard', to: '/subject-teacher/dashboard', icon: LayoutDashboard },
  { label: 'Students', to: '/subject-teacher/students', icon: Users },
  { label: 'My Classes', to: '/subject-teacher/classes', icon: BookOpen },
  { label: 'Attendance', to: '/subject-teacher/attendance', icon: ClipboardCheck },
  { label: 'Late & Movement', to: '/subject-teacher/late-movement', icon: Clock },
  { label: 'Log Book', to: '/subject-teacher/log-book', icon: FileText },
  { label: 'Marks', to: '/subject-teacher/students/internal-marks', icon: FileSpreadsheet },
  { label: 'Timetable', to: '/subject-teacher/timetable', icon: Calendar },
  { label: 'Notices', to: '/subject-teacher/notices', icon: Bell },
  { label: 'Leave Request', to: '/subject-teacher/leave-request', icon: CalendarOff },
  { label: 'Substitutions', to: '/subject-teacher/substitutions', icon: Repeat },
  { label: 'Profile', to: '/subject-teacher/profile', icon: UserCircle },
  { label: 'Settings', to: '/subject-teacher/settings', icon: Settings },
];

export default function SubjectTeacherLayout({ children }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [profile, setProfile] = useState(null);

  useEffect(() => {
    let active = true;
    subjectTeacherService
      .getMyProfile()
      .then((data) => {
        if (active) setProfile(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const isHodUser = user?.role === 'HOD' || profile?.role === 'HOD';

  const fullName =
    profile?.full_name ||
    `${profile?.first_name || ''} ${profile?.last_name || ''}`.trim() ||
    profile?.email ||
    '';

  const initials =
    fullName
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join('') || 'ST';

  const deptText = profile?.department_name || profile?.department_code || '';

  const handleSwitchToClassTeacher = () => {
    sessionStorage.setItem('role_choice_confirmed', 'true');
    localStorage.setItem('teacher_active_mode', 'CLASS_TEACHER');
    navigate('/teacher/dashboard');
  };

  const handleSwitchToHod = () => {
    sessionStorage.setItem('role_choice_confirmed', 'true');
    localStorage.setItem('hod_active_mode', 'HOD');
    navigate('/hod/dashboard');
  };

  const handleLogout = () => {
    sessionStorage.removeItem('role_choice_confirmed');
    localStorage.removeItem('teacher_active_mode');
    localStorage.removeItem('hod_active_mode');
    if (logout) logout();
    navigate('/login', { replace: true });
  };

  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  const currentNav = NAV_ITEMS.find((n) => location.pathname.startsWith(n.to));

  return (
    <div className="h-screen overflow-hidden bg-[#f5f7f8] text-slate-900 flex">
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-40 bg-slate-900/35 lg:hidden"
        />
      )}

      <aside
        className={`fixed lg:static inset-y-0 left-0 z-50 h-screen w-56 bg-[#085447] text-white flex flex-col justify-between transition-transform duration-200 shrink-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="p-3 flex-1 min-h-0 flex flex-col justify-between overflow-hidden">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/10 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
                <GraduationCap className="w-4 h-4 text-emerald-100" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold tracking-tight truncate">Subject Teacher</p>
                {deptText && (
                  <p className="text-[10px] text-emerald-100/75 truncate">{deptText}</p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="lg:hidden p-1 rounded-lg hover:bg-white/10 text-white/80 cursor-pointer"
              aria-label="Close navigation"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <nav className="mt-2 space-y-0.5 flex-1 overflow-y-auto pr-0.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-semibold transition ${
                      isActive
                        ? 'bg-white/15 text-white'
                        : 'text-emerald-50/80 hover:bg-white/10 hover:text-white'
                    }`
                  }
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </NavLink>
              );
            })}
          </nav>
        </div>

        <div className="p-2.5 border-t border-white/10 space-y-1.5 shrink-0">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-emerald-100/90 hover:bg-white/10 hover:text-white transition cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            <span>Logout</span>
          </button>

          {fullName && (
            <div className="flex items-center gap-2 px-2 py-1 rounded-lg bg-white/10">
              <div className="w-6 h-6 rounded-full bg-white text-[#085447] font-bold text-[10px] flex items-center justify-center shrink-0">
                {initials}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-semibold text-white truncate">{fullName}</p>
                <p className="text-[9.5px] text-emerald-100/75 truncate">
                  {profile?.employee_id || (isHodUser ? 'HOD · Faculty' : 'Subject teacher')}
                </p>
              </div>
            </div>
          )}
        </div>
      </aside>

      <div className="flex-1 min-w-0 h-screen flex flex-col overflow-hidden">
        <header className="shrink-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200/80 px-3.5 sm:px-5 h-12 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer shrink-0"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-1.5 text-xs text-slate-500 truncate">
              <span className="hidden sm:inline">Subject teacher</span>
              <span className="hidden sm:inline text-slate-300">&gt;</span>
              <span className="font-semibold text-slate-800 truncate">
                {currentNav?.label || 'Dashboard'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isHodUser && (
              <button
                type="button"
                onClick={handleSwitchToHod}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-50 hover:bg-teal-100 text-[#085447] border border-teal-200 text-xs font-bold whitespace-nowrap shrink-0 transition cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                <span>HOD</span>
              </button>
            )}
            {profile?.is_class_teacher && (
              <button
                type="button"
                onClick={handleSwitchToClassTeacher}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-50 hover:bg-teal-100 text-[#085447] border border-teal-200 text-xs font-bold whitespace-nowrap shrink-0 transition cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                <span>Class Teacher</span>
              </button>
            )}
            <div className="w-8 h-8 rounded-full bg-[#e6f2ef] text-[#085447] font-bold text-xs flex items-center justify-center shrink-0">
              {initials}
            </div>
          </div>
        </header>

        <main className="flex-1 min-h-0 overflow-y-auto p-3.5 sm:p-4 max-w-[1520px] w-full mx-auto">
          {children || <Outlet />}
        </main>
        <AdminSemesterPopup />
      </div>
    </div>
  );
}