import React, { useState, useEffect } from 'react';
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom';
import { 
  LayoutDashboard, 
  ShoppingBag, 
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
  Shield
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { hodService } from '../api/hodService';

export default function HodLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [pendingCount, setPendingCount] = useState(0);
  const [academicYears, setAcademicYears] = useState([]);
  const [selectedYear, setSelectedYear] = useState('2026-27');
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    const loadPendingBadge = async () => {
      try {
        const teachers = await hodService.getPendingTeachers();
        if (Array.isArray(teachers)) setPendingCount(teachers.length);
      } catch (err) {
        console.error('Badge count error', err);
      }
    };

    const loadYears = async () => {
      try {
        const years = await hodService.getAcademicYears();
        if (Array.isArray(years)) {
          setAcademicYears(years);
          const current = years.find((y) => y.is_current);
          if (current) setSelectedYear(current.name);
        }
      } catch (err) {
        console.error('Years error', err);
      }
    };

    loadPendingBadge();
    loadYears();
  }, []);

  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  const handleLogout = () => {
    if (logout) logout();
    navigate('/login', { replace: true });
  };

  const navItems = [
    { name: 'Dashboard', path: '/hod/dashboard', icon: LayoutDashboard },
    { name: 'College Basket', path: '/hod/college-basket', icon: ShoppingBag },
    { name: 'Students', path: '/hod/students', icon: GraduationCap },
    { name: 'Faculty', path: '/hod/faculty', icon: Users },
    { 
      name: 'Pending Approvals', 
      path: '/hod/pending-approvals', 
      icon: CheckSquare, 
      badge: pendingCount > 0 ? pendingCount : null 
    },
    { name: 'Announcements', path: '/hod/announcements', icon: Megaphone },
  ];

  // Dynamic Page Title Resolution based on route
  const getHeaderTitle = () => {
    const path = location.pathname.toLowerCase();
    if (path.includes('/hod/announcements')) return 'Announcements';
    if (path.includes('/hod/faculty')) return 'Faculty';
    if (path.includes('/hod/students')) return 'Students';
    if (path.includes('/hod/pending-approvals')) return 'Pending Approvals';
    if (path.includes('/hod/college-basket')) return 'College Basket';
    return 'Dashboard';
  };

  // Dynamic user details with safe fallbacks
  const greetingName = user?.first_name 
    ? user.first_name.toUpperCase() 
    : (user?.username || 'ADMIN').toUpperCase();

  const userFullName = user?.first_name 
    ? `${user.first_name} ${user.last_name || ''}`.trim() 
    : (user?.username || 'Administrator');

  const roleOrDept = user?.role === 'ADMIN' 
    ? 'Institutional Admin' 
    : `HOD - ${user?.department_code || user?.teacher_profile?.department?.code || 'BCA'}`;

  const initials = user?.first_name 
    ? `${user.first_name[0]}${user.last_name ? user.last_name[0] : ''}`.toUpperCase()
    : (user?.username ? user.username.slice(0, 2).toUpperCase() : 'AD');

  return (
    <div className="flex h-screen w-screen bg-[#f3f6f5] text-slate-800 font-sans overflow-hidden">
      
      {/* Mobile Drawer Overlay Backdrop */}
      {sidebarOpen && (
        <div 
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 bg-slate-950/60 z-40 lg:hidden backdrop-blur-xs transition-opacity"
        />
      )}

      {/* Sidebar Navigation */}
      <aside 
        className={`fixed inset-y-0 left-0 z-50 w-60 bg-[#093c37] text-white flex flex-col justify-between shrink-0 shadow-2xl transition-transform duration-300 ease-in-out lg:static lg:translate-x-0 select-none ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div>
          <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-white/10 border border-white/20 flex items-center justify-center shrink-0">
                <GraduationCap className="w-4 h-4 text-emerald-300" />
              </div>
              <div className="min-w-0">
                <h1 className="text-xs font-bold tracking-tight text-white leading-tight truncate">
                  CHMM College
                </h1>
                <p className="text-[10px] text-emerald-200/80 font-medium truncate">
                  {user?.role === 'ADMIN' ? 'Executive Administration' : 'Department of BCA'}
                </p>
              </div>
            </div>

            <button 
              onClick={() => setSidebarOpen(false)}
              className="lg:hidden p-1 text-emerald-200/60 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <nav className="p-3 space-y-1 overflow-y-auto max-h-[calc(100vh-140px)]">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.name}
                  to={item.path}
                  end={item.path === '/hod/dashboard'}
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
                  {item.badge && (
                    <span className="px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-[#f59e0b] text-slate-900 shadow-sm shrink-0">
                      {item.badge}
                    </span>
                  )}
                </NavLink>
              );
            })}
          </nav>
        </div>

        {/* Profile Pill */}
        <div className="p-3 border-t border-white/10 relative">
          {showUserMenu && (
            <div className="absolute bottom-16 left-3 right-3 bg-slate-900 text-white rounded-xl shadow-2xl border border-white/10 p-1.5 space-y-1 text-xs z-50">
              <div className="px-2 py-1 text-slate-400 border-b border-white/10 text-[10px] truncate">
                {user?.email || 'admin@college.edu'}
              </div>
              {user?.role === 'ADMIN' && (
                <button
                  onClick={() => {
                    setShowUserMenu(false);
                    navigate('/admin/portal');
                  }}
                  className="w-full text-left px-2 py-1.5 text-teal-300 hover:bg-teal-500/10 rounded-lg flex items-center gap-2 font-medium text-[11px]"
                >
                  <Shield className="w-3 h-3" /> Admin Portal
                </button>
              )}
              <button
                onClick={handleLogout}
                className="w-full text-left px-2 py-1.5 text-rose-400 hover:bg-rose-500/10 rounded-lg flex items-center gap-2 font-medium text-[11px]"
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
                <p className="text-[11px] font-bold text-white truncate leading-tight">{userFullName}</p>
                <p className="text-[9px] text-emerald-300/80 font-medium truncate">{roleOrDept}</p>
              </div>
            </div>
            <MoreHorizontal className="w-3.5 h-3.5 text-emerald-200/60 shrink-0" />
          </div>
        </div>
      </aside>

      {/* Main Container */}
      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        {/* Top Header Bar */}
        <header className="h-14 px-4 sm:px-6 bg-white border-b border-slate-200/80 flex items-center justify-between shrink-0 z-20">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg border border-slate-200 transition"
              aria-label="Open sidebar"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div>
              <p className="text-[8.5px] sm:text-[9px] font-bold tracking-wider text-emerald-700 uppercase">
                HELLO, {greetingName}
              </p>
              <h2 className="text-sm sm:text-base font-black text-slate-900 tracking-tight leading-none mt-0.5">
                {getHeaderTitle()}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5">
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
              onClick={() => navigate('/hod/announcements')}
              className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 transition relative shrink-0"
              aria-label="Notifications"
            >
              <Bell className="w-3.5 h-3.5" />
              <span className="w-1.5 h-1.5 rounded-full bg-rose-500 absolute top-1 right-1"></span>
            </button>
          </div>
        </header>

        {/* Scrollable View Container */}
        <main className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5 pb-16">
          <Outlet />
        </main>
      </div>

    </div>
  );
}