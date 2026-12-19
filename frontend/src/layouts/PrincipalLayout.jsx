import React, { useState, useEffect, useCallback } from 'react';
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  Building2,
  UserCheck,
  Users,
  GraduationCap,
  Megaphone,
  Calendar,
  Repeat,
  LogOut,
  Menu,
  X,
  MoreHorizontal,
  Clock,
  ClipboardCheck,
  BookOpen,
  User,
  TrendingUp,
  MessageSquare,
  Bell,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { principalService } from '../api/principalService';
import AdminSemesterPopup from '../components/AdminSemesterPopup';
import chmmLogo from '../img/logos.png';

export default function PrincipalLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(0);

  const fetchPendingApprovalsCount = useCallback(async () => {
    try {
      const data = await principalService.getPendingApprovals().catch(() => null);
      if (!data) return;

      if (typeof data.count === 'number') {
        setPendingApprovalsCount(data.count);
        return;
      }

      if (typeof data.total === 'number') {
        setPendingApprovalsCount(data.total);
        return;
      }

      if (data.counts && typeof data.counts === 'object') {
        const sum = Object.values(data.counts).reduce(
          (acc, val) => acc + (Number(val) || 0),
          0
        );
        setPendingApprovalsCount(sum);
        return;
      }

      const list = Array.isArray(data.results)
        ? data.results
        : Array.isArray(data)
        ? data
        : [];
      setPendingApprovalsCount(list.length);
    } catch (err) {
      console.error('Failed to load principal pending approvals count:', err);
    }
  }, []);

  useEffect(() => {
    fetchPendingApprovalsCount();
  }, [fetchPendingApprovalsCount, location.pathname]);

  useEffect(() => {
    const handleUpdate = () => fetchPendingApprovalsCount();
    window.addEventListener('approvalsUpdated', handleUpdate);
    window.addEventListener('pending-approvals-changed', handleUpdate);
    return () => {
      window.removeEventListener('approvalsUpdated', handleUpdate);
      window.removeEventListener('pending-approvals-changed', handleUpdate);
    };
  }, [fetchPendingApprovalsCount]);

  const handleLogout = () => {
    if (logout) logout();
    navigate('/login', { replace: true });
  };

  const navItems = [
    { name: 'Dashboard', path: '/principal/dashboard', icon: LayoutDashboard },
    { name: 'Departments', path: '/principal/departments', icon: Building2 },
    { name: 'Faculty Management', path: '/principal/faculty', icon: Users },
    { name: 'Students Management', path: '/principal/students', icon: GraduationCap },
    { name: 'Progress Report', path: '/principal/progress-report', icon: TrendingUp },
    { name: 'Leave Management', path: '/principal/leaves', icon: UserCheck },
    { name: 'Substitutions', path: '/principal/substitutions', icon: Repeat },
    { name: 'Log Book', path: '/principal/log-book', icon: BookOpen },
    { name: 'Master Timetable', path: '/principal/timetable', icon: Calendar },
    { name: 'Late & Movement', path: '/principal/late-movement', icon: Clock },
    {
      name: 'Pending Approvals',
      path: '/principal/approvals',
      icon: ClipboardCheck,
      badge: pendingApprovalsCount > 0 ? pendingApprovalsCount : null,
      isNotification: pendingApprovalsCount > 0,
    },
    { name: 'Announcements', path: '/principal/notices', icon: Megaphone },
    { name: 'Messages', path: '/principal/messages', icon: MessageSquare },
    { name: 'My Profile', path: '/principal/profile', icon: User },
  ];

  const getPageTitle = () => {
    const path = location.pathname.toLowerCase();
    if (path.includes('departments')) return 'Department Administration';
    if (path.includes('hods')) return 'Head of Department Management';
    if (path.includes('approvals')) return 'Pending Approvals & Final Review';
    if (path.includes('notices')) return 'Announcements & Notices';
    if (path.includes('messages')) return 'Department & Faculty Messaging';
    if (path.includes('profile')) return 'Principal Profile & Account Security';
    if (path.includes('faculty')) return 'College-Wide Faculty Directory';
    if (path.includes('timetable')) return 'Master Timetable (Semesters 1–3)';
    if (path.includes('log-book')) return 'Institution Digital Log Book';
    if (path.includes('leaves')) return 'Faculty Leave Management';
    if (path.includes('substitutions')) return 'Faculty Substitution Oversight';
    if (path.includes('late-movement')) return 'Late & Movement Tracking';
    if (path.includes('progress-report')) return 'Student Progress Reports';
    if (path.includes('students')) return 'Students Management';
    return 'Executive Overview';
  };

  const displayName = user?.first_name
    ? `Dr. ${user.first_name} ${user.last_name || ''}`.trim()
    : user?.username || 'Principal';

  const initials = user?.first_name
    ? `${user.first_name[0]}${user.last_name ? user.last_name[0] : ''}`.toUpperCase()
    : 'PR';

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
              <p className="text-[10px] text-emerald-200/80 font-medium truncate">
                Principal Portal
              </p>
            </div>
          </div>
          <button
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
                onClick={() => setSidebarOpen(false)}
                className={({ isActive }) =>
                  `flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold tracking-wide transition-all ${
                    isActive
                      ? 'bg-[#158074] text-white shadow-sm'
                      : 'text-emerald-100/75 hover:bg-white/5 hover:text-white'
                  }`
                }
              >
                <div className="flex items-center gap-2.5 truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.name}</span>
                </div>
                {item.badge !== null && item.badge !== undefined && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${
                      item.isNotification
                        ? 'bg-amber-400 text-slate-950 shadow-xs animate-pulse'
                        : 'bg-[#158074] text-white border border-white/20'
                    }`}
                  >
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
                {user?.email || 'principal@college.edu'}
              </div>
              <button
                onClick={() => {
                  setShowUserMenu(false);
                  setSidebarOpen(false);
                  navigate('/principal/profile');
                }}
                className="w-full text-left px-2 py-1.5 text-emerald-200 hover:bg-white/10 rounded-lg flex items-center gap-2 font-medium text-[11px] cursor-pointer"
              >
                <User className="w-3.5 h-3.5" /> My Profile &amp; Password
              </button>
              <button
                onClick={handleLogout}
                className="w-full text-left px-2 py-1.5 text-rose-400 hover:bg-rose-500/10 rounded-lg flex items-center gap-2 font-medium text-[11px] cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" /> Sign Out
              </button>
            </div>
          )}

          <div
            onClick={() => setShowUserMenu(!showUserMenu)}
            className="flex items-center justify-between p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/5 cursor-pointer transition"
          >
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-full bg-[#158074] text-emerald-100 flex items-center justify-center font-bold text-xs shrink-0">
                {initials}
              </div>
              <div className="truncate">
                <p className="text-[11px] font-bold text-white truncate leading-tight">
                  {displayName}
                </p>
                <p className="text-[9px] text-emerald-300/80 font-medium truncate">
                  College Principal
                </p>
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
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg border border-slate-200 transition"
              aria-label="Open sidebar"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div>
              <p className="text-[9px] font-bold tracking-wider text-teal-800 uppercase">
                INSTITUTIONAL ADMINISTRATION
              </p>
              <h2 className="text-sm sm:text-base font-black text-slate-900 tracking-tight leading-none mt-0.5">
                {getPageTitle()}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5">
            <div className="flex items-center gap-1.5 px-3 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700">
              <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>Academic Year 2026-27</span>
            </div>

            <button
              type="button"
              onClick={() => navigate('/principal/approvals')}
              className="p-1.5 text-slate-600 hover:text-slate-900 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 transition relative cursor-pointer"
              aria-label="Pending Approvals"
              title={
                pendingApprovalsCount > 0
                  ? `${pendingApprovalsCount} pending approval(s)`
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
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5 pb-16">
          <Outlet />
        </main>
        <AdminSemesterPopup />
      </div>
    </div>
  );
}