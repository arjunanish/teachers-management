import React, { useState } from 'react';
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
  ShieldCheck,
  MoreHorizontal,
  ExternalLink,
  Clock,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import AdminSemesterPopup from '../components/AdminSemesterPopup';

export default function PrincipalLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);

  const handleLogout = () => {
    if (logout) logout();
    navigate('/login', { replace: true });
  };

  const navItems = [
    { name: 'Dashboard', path: '/principal/dashboard', icon: LayoutDashboard },
    { name: 'Departments & HOD', path: '/principal/departments', icon: Building2 },
    { name: 'HODs & Approvals', path: '/principal/hods', icon: UserCheck },
    { name: 'Faculty Oversight', path: '/principal/faculty', icon: Users },
    { name: 'Master Timetable', path: '/principal/timetable', icon: Calendar },
    { name: 'Substitutions', path: '/principal/substitutions', icon: Repeat },
    { name: 'Student Roster', path: '/principal/students', icon: GraduationCap },
    { name: 'External', path: '/principal/external-students', icon: ExternalLink },
    { name: 'Late & Movement', path: '/principal/late-movement', icon: Clock },
  ];

  const getPageTitle = () => {
    const path = location.pathname.toLowerCase();
    if (path.includes('departments')) return 'Department Administration';
    if (path.includes('hods')) return 'Head of Department Management';
    if (path.includes('faculty')) return 'College-Wide Faculty Directory';
    if (path.includes('timetable')) return 'Master Timetable (Semesters 1–3)';
    if (path.includes('substitutions')) return 'Faculty Substitution Oversight';
    if (path.includes('external-students')) return 'External Outgoing Students';
    if (path.includes('late-movement')) return 'Late & Movement Tracking';
    if (path.includes('students')) return 'Institutional Student Records';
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
      
      {/* Mobile Drawer Overlay */}
      {sidebarOpen && (
        <div 
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 bg-slate-950/60 z-40 lg:hidden backdrop-blur-xs transition-opacity"
        />
      )}

      {/* Sidebar Navigation */}
      <aside 
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-[#062c28] text-white flex flex-col justify-between shrink-0 shadow-2xl transition-transform duration-300 ease-in-out lg:static lg:translate-x-0 select-none ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div>
          {/* Header Brand */}
          <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-teal-500/20 border border-teal-400/30 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-4 h-4 text-emerald-300" />
              </div>
              <div className="min-w-0">
                <h1 className="text-xs font-bold tracking-tight text-white leading-tight truncate">
                  CHMM College
                </h1>
                <p className="text-[10px] text-emerald-200/80 font-medium truncate">
                  Office of the Principal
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

          {/* Navigation Links */}
          <nav className="p-3 space-y-1 overflow-y-auto max-h-[calc(100vh-140px)]">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.name}
                  to={item.path}
                  onClick={() => setSidebarOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold tracking-wide transition-all ${
                      isActive
                        ? 'bg-[#158074] text-white shadow-sm'
                        : 'text-emerald-100/75 hover:bg-white/5 hover:text-white'
                    }`
                  }
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.name}</span>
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
                {user?.email || 'principal@college.edu'}
              </div>
              <button
                onClick={handleLogout}
                className="w-full text-left px-2 py-1.5 text-rose-400 hover:bg-rose-500/10 rounded-lg flex items-center gap-2 font-medium text-[11px]"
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
                <p className="text-[11px] font-bold text-white truncate leading-tight">{displayName}</p>
                <p className="text-[9px] text-emerald-300/80 font-medium truncate">College Principal</p>
              </div>
            </div>
            <MoreHorizontal className="w-3.5 h-3.5 text-emerald-200/60 shrink-0" />
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        {/* Header Bar */}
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

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 px-3 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700">
              <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>Academic Year 2026-27</span>
            </div>
          </div>
        </header>

        {/* View Routed Sub-Component */}
        <main className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5 pb-16">
          <Outlet />
        </main>
        <AdminSemesterPopup />
      </div>

    </div>
  );
}