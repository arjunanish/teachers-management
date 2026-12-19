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
  FileText,
  Clock,
  MessageSquare,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { subjectTeacherService } from '../api/subjectTeacher';
import AdminSemesterPopup from '../components/AdminSemesterPopup';
import chmmLogo from '../img/logos.png';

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
  { label: 'Messages', to: '/subject-teacher/parent-messages', icon: MessageSquare },
  { label: 'Leave Request', to: '/subject-teacher/leave-request', icon: CalendarOff },
  { label: 'Substitutions', to: '/subject-teacher/substitutions', icon: Repeat },
  { label: 'Profile', to: '/subject-teacher/profile', icon: UserCircle },

];

export default function SubjectTeacherLayout({ children }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [profile, setProfile] = useState(null);

  useEffect(() => {
    let active = true;
    const loadProfile = () => {
      subjectTeacherService
        .getMyProfile()
        .then((data) => {
          if (active) setProfile(data);
        })
        .catch(() => {});
    };
    loadProfile();

    const handleProfileUpdated = (event) => {
      if (!active) return;
      if (event?.detail) {
        setProfile((prev) => ({ ...(prev || {}), ...event.detail }));
      } else {
        loadProfile();
      }
    };
    window.addEventListener('faculty-profile-updated', handleProfileUpdated);
    return () => {
      active = false;
      window.removeEventListener('faculty-profile-updated', handleProfileUpdated);
    };
  }, []);

  const isHodUser = user?.role === 'HOD' || profile?.role === 'HOD';

  useEffect(() => {
    if (isHodUser && location.pathname.startsWith('/subject-teacher')) {
      sessionStorage.setItem('hod_active_mode', 'FACULTY');
    } else if (user?.role === 'TEACHER' && location.pathname.startsWith('/subject-teacher')) {
      sessionStorage.setItem('teacher_active_mode', 'SUBJECT_TEACHER');
    }
  }, [isHodUser, user?.role, location.pathname]);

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
    sessionStorage.setItem('teacher_active_mode', 'CLASS_TEACHER');
    navigate('/teacher/dashboard');
  };

  const handleSwitchToHod = () => {
    sessionStorage.setItem('role_choice_confirmed', 'true');
    sessionStorage.setItem('hod_active_mode', 'HOD');
    navigate('/hod/dashboard');
  };

  const handleLogout = () => {
    sessionStorage.removeItem('role_choice_confirmed');
    sessionStorage.removeItem('teacher_active_mode');
    sessionStorage.removeItem('hod_active_mode');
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
    <div className="h-screen overflow-hidden bg-[#f3f6f5] text-slate-900 flex">
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-40 bg-slate-950/60 lg:hidden backdrop-blur-xs"
        />
      )}

      <aside
        className={`fixed lg:static inset-y-0 left-0 z-50 h-full w-64 bg-[#085447] text-white flex flex-col overflow-hidden transition-transform duration-300 ease-in-out shrink-0 shadow-2xl select-none ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Top Brand Header */}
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
              <p className="text-xs font-bold tracking-tight text-white leading-tight truncate">
                CHMM College
              </p>
              <p className="text-[10px] text-emerald-200/80 font-medium truncate">
                {deptText ? 'Faculty Portal' : 'Subject Teacher'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1 text-emerald-200/60 hover:text-white cursor-pointer"
            aria-label="Close navigation"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Nav Items */}
        <nav className="p-3 space-y-1 flex-1 min-h-0 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold tracking-wide transition-all ${
                    isActive
                      ? 'bg-[#158074] text-white shadow-sm'
                      : 'text-emerald-100/75 hover:bg-white/5 hover:text-white'
                  }`
                }
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        {/* Bottom Profile & Logout (Never stuck or clipped) */}
        <div className="p-3 border-t border-white/10 space-y-1.5 shrink-0 max-h-44 overflow-y-auto">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-emerald-100/85 hover:bg-white/10 hover:text-white transition cursor-pointer"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>Logout</span>
          </button>

          {fullName && (
            <div className="flex items-center gap-2.5 p-2 rounded-xl bg-white/5 border border-white/5">
              <div className="w-8 h-8 rounded-full bg-[#158074] text-emerald-100 font-bold text-xs flex items-center justify-center shrink-0">
                {initials}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-white truncate leading-tight">{fullName}</p>
                <p className="text-[10px] text-emerald-300/80 font-medium truncate">
                  {profile?.employee_id || (isHodUser ? 'HOD · Faculty' : 'Subject teacher')}
                </p>
              </div>
            </div>
          )}
        </div>
      </aside>

      <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
        <header className="shrink-0 z-20 bg-white border-b border-slate-200/80 px-4 sm:px-6 h-14 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer shrink-0"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <p className="text-[9px] font-bold tracking-wider text-teal-800 uppercase">
                SUBJECT TEACHER PORTAL
              </p>
              <h2 className="text-sm sm:text-base font-black text-slate-900 tracking-tight leading-none mt-0.5 truncate">
                {currentNav?.label || 'Dashboard'}
              </h2>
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
            <div className="w-8 h-8 rounded-full bg-[#158074] text-emerald-100 font-bold text-xs flex items-center justify-center shrink-0">
              {initials}
            </div>
          </div>
        </header>

        <main className="flex-1 min-h-0 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5 pb-16 max-w-[1520px] w-full mx-auto">
          {children || <Outlet />}
        </main>
        <AdminSemesterPopup />
      </div>
    </div>
  );
}