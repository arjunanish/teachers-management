import React, { useState, useEffect } from 'react';
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  ClipboardCheck,
  FileSpreadsheet,
  Calendar,
  BookOpen,
  UserCircle,
  TrendingUp,
  ShieldAlert,
  FileText,
  Bell,
  LogOut,
  Menu,
  X,
  Clock,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import studentService from '../api/studentService';
import AdminSemesterPopup from '../components/AdminSemesterPopup';
import chmmLogo from '../img/logos.png';

const NAV_ITEMS = [
  { label: 'Dashboard', to: '/student/dashboard', icon: LayoutDashboard },
  { label: 'Attendance', to: '/student/attendance', icon: ClipboardCheck },
  { label: 'Late & Movement', to: '/student/late-movement', icon: Clock },
  { label: 'Class Log Book', to: '/student/log-book', icon: FileText },
  { label: 'Marks & Results', to: '/student/marks', icon: FileSpreadsheet },
  { label: 'Timetable', to: '/student/timetable', icon: Calendar },
  { label: 'Course Registration', to: '/student/course-registration', icon: BookOpen },
  { label: 'Notes & Materials', to: '/student/notes', icon: FileText },
  { label: 'Progress Report', to: '/student/progress-report', icon: TrendingUp },
  { label: 'Disciplinary', to: '/student/disciplinary', icon: ShieldAlert },
  { label: 'Notices', to: '/student/notices', icon: Bell, showBadge: true },
  { label: 'Profile', to: '/student/profile', icon: UserCircle },
];

export default function StudentLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [profile, setProfile] = useState(null);
  const [unreadNoticesCount, setUnreadNoticesCount] = useState(0);

  useEffect(() => {
    let active = true;
    Promise.all([
      studentService.getProfile().catch(() => null),
      studentService.getNotices({ unread_only: true }).catch(() => []),
    ]).then(([profData, noticesData]) => {
      if (!active) return;
      if (profData) setProfile(profData);
      if (Array.isArray(noticesData)) {
        const unread =
          noticesData.filter((n) => n && n.is_read === false).length || noticesData.length;
        setUnreadNoticesCount(unread);
      }
    });
    return () => {
      active = false;
    };
  }, [location.pathname]);

  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  const handleLogout = () => {
    if (logout) {
      logout();
    } else {
      navigate('/login', { replace: true });
    }
  };

  const fullName =
    profile?.full_name ||
    profile?.name ||
    [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim() ||
    user?.username ||
    'Student';

  const initials =
    fullName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0].toUpperCase())
      .join('') || 'ST';

  const cohortMeta = [
    profile?.class_name || profile?.course || profile?.department_name || '',
    profile?.admission_number || profile?.roll_number || '',
  ]
    .filter(Boolean)
    .join(' · ');

  const currentNav = NAV_ITEMS.find((item) => location.pathname.startsWith(item.to));

  return (
    <div className="h-screen overflow-hidden bg-[#f4f7f6] text-slate-900 flex font-sans">
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/45 backdrop-blur-xs lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Sidebar (Student Portal Teal Theme) */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-50 h-screen w-64 shrink-0 bg-[#085447] text-white flex flex-col justify-between shadow-2xl transition-transform duration-200 ease-out ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="p-4 flex-1 min-h-0 flex flex-col justify-between overflow-hidden">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-white/95 p-1 flex items-center justify-center shrink-0">
                <img
                  src={chmmLogo}
                  alt="CHMM College Logo"
                  className="w-full h-full object-contain"
                />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-black tracking-tight text-white truncate">CHMM College</p>
                <p className="text-[11px] text-emerald-200/80 font-medium truncate">
                  Student Portal
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="lg:hidden p-1.5 rounded-lg hover:bg-white/10 text-emerald-100 cursor-pointer"
              aria-label="Close navigation"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <nav className="mt-3 space-y-1 flex-1 overflow-y-auto pr-0.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={() => setSidebarOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold transition ${
                      isActive
                        ? 'bg-[#137a6b] text-white font-bold shadow-xs'
                        : 'text-emerald-100/80 hover:bg-white/10 hover:text-white'
                    }`
                  }
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0 opacity-90" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.showBadge && unreadNoticesCount > 0 && (
                    <span className="px-2 py-0.5 text-[10px] font-black rounded-full bg-amber-400 text-slate-950 shrink-0">
                      {unreadNoticesCount > 9 ? '9+' : unreadNoticesCount}
                    </span>
                  )}
                </NavLink>
              );
            })}
          </nav>
        </div>

        {/* Student Profile Footer & Logout */}
        <div className="p-3 border-t border-white/10 space-y-2">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-emerald-100/80 hover:text-rose-200 hover:bg-rose-500/15 transition cursor-pointer"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>Logout</span>
          </button>

          <NavLink
            to="/student/profile"
            className="flex items-center gap-2.5 p-2 rounded-xl bg-black/15 border border-white/10 hover:bg-black/25 transition cursor-pointer"
          >
            {profile?.photo_url ? (
              <img
                src={profile.photo_url}
                alt={fullName}
                className="w-8 h-8 rounded-full object-cover shrink-0 border border-white/25"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-emerald-100 text-[#085447] text-xs font-black flex items-center justify-center shrink-0">
                {initials}
              </div>
            )}
            <div className="min-w-0">
              <p className="text-xs font-bold text-white truncate leading-tight">{fullName}</p>
              <p className="text-[10px] text-emerald-200/80 truncate">
                {cohortMeta || 'Student Account'}
              </p>
            </div>
          </NavLink>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 h-screen flex flex-col overflow-hidden">
        <header className="h-14 shrink-0 bg-white/95 backdrop-blur-xs border-b border-slate-200/80 px-4 sm:px-6 flex items-center justify-between gap-3 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer shrink-0"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wider text-teal-700 truncate">
                Student Portal{profile?.batch ? ` · ${profile.batch}` : ''}
              </p>
              <h1 className="text-sm sm:text-base font-black text-slate-900 tracking-tight truncate">
                {currentNav?.label || 'Dashboard'}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/student/notices')}
              className="relative p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 transition cursor-pointer"
              title="Student Notices"
            >
              <Bell className="w-4 h-4" />
              {unreadNoticesCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-amber-500 text-white text-[9px] font-black flex items-center justify-center">
                  {unreadNoticesCount > 9 ? '9+' : unreadNoticesCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => navigate('/student/profile')}
              className="flex items-center gap-2.5 pl-2.5 border-l border-slate-200 cursor-pointer text-left"
              title="Open Student Profile"
            >
              {profile?.photo_url ? (
                <img
                  src={profile.photo_url}
                  alt={fullName}
                  className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0"
                />
              ) : (
                <div className="w-8 h-8 rounded-full bg-[#085447] text-white text-xs font-black flex items-center justify-center shrink-0">
                  {initials}
                </div>
              )}
              <div className="hidden md:block leading-tight">
                <p className="text-xs font-bold text-slate-900 truncate max-w-[160px]">
                  {fullName}
                </p>
                <p className="text-[10px] text-slate-500 truncate max-w-[160px]">
                  {profile?.admission_number || profile?.department_name || 'Student'}
                </p>
              </div>
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="max-w-[1600px] w-full mx-auto">
            <Outlet />
          </div>
        </main>
      </div>

      <AdminSemesterPopup />
    </div>
  );
}