import React, { useState, useEffect } from 'react';
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  Award,
  CheckSquare,
  Calendar,
  CheckCheck,
  Megaphone,
  ShieldAlert,
  CalendarX,
  Receipt,
  User,
  Settings,
  LogOut,
  Bell,
  Menu,
  X,
  BookOpen,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { teacherService } from '../api/teacherService';


export default function TeacherLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(0);
  const [leaveCount, setLeaveCount] = useState(0);

  const [meta, setMeta] = useState({
    className: 'BCA S5 · 3rd Year',
    totalStudents: 1,
    academicYear: '2026-27',
    teacherName: 'Prof. Daniya Jijo',
    department: 'BCA'
  });

  useEffect(() => {
    const loadLayoutData = async () => {
      try {
        const [summaryRes, approvalsRes] = await Promise.all([
          teacherService.getDashboardSummary().catch(() => null),
          teacherService.getPendingApprovals().catch(() => null)
        ]);

        if (summaryRes) {
          const profile = summaryRes.teacher_profile;
          const summary = summaryRes.class_summary;
          const fullName = profile?.first_name
            ? `${profile.designation || 'Prof.'} ${profile.first_name} ${profile.last_name || ''}`.trim()
            : user?.first_name
            ? `Prof. ${user.first_name}`
            : user?.username || 'Prof. Faculty';

          setMeta({
            className: summary?.class_name || 'BCA S5 · 3rd Year',
            totalStudents: summary?.total_students ?? 0,
            academicYear: summary?.academic_year || '2026-27',
            teacherName: fullName,
            department: profile?.department_name || user?.department_name || 'BCA'
          });

          setLeaveCount(summary?.pending_leave_requests ?? 0);
        }

        if (approvalsRes?.counts?.pending_reviews !== undefined) {
          setPendingApprovalsCount(approvalsRes.counts.pending_reviews);
        }
      } catch (err) {
        console.error('Layout initialization failed:', err);
      }
    };

    loadLayoutData();
  }, [user]);

  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  const handleLogout = () => {
    if (logout) logout();
    navigate('/login', { replace: true });
  };

  const navItems = [
    { name: 'Dashboard', path: '/teacher/dashboard', icon: LayoutDashboard },
    { name: 'Attendance', path: '/teacher/attendance', icon: CheckSquare },
    { name: 'Students', path: '/teacher/students', icon: Users },
    { name: 'Timetable', path: '/teacher/timetable', icon: Calendar },
    {
      name: 'Pending Approvals',
      path: '/teacher/approvals',
      icon: CheckCheck,
      badge: pendingApprovalsCount > 0 ? pendingApprovalsCount : null
    },
    { name: 'Notices', path: '/teacher/notices', icon: Megaphone },
    { name: 'Profile', path: '/teacher/profile', icon: User },
    { name: 'Settings', path: '/teacher/settings', icon: Settings },
    { name: 'Fine', path: '/teacher/fine', icon: Receipt },
   
  ];

  const initials = meta.teacherName
    .replace('Prof.', '')
    .trim()
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((n) => n[0])
    .join('')
    .toUpperCase() || 'DJ';

  return (
    <div className="flex h-screen w-screen bg-[#f4f7f6] text-slate-800 font-sans overflow-hidden">
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 bg-slate-950/60 z-40 lg:hidden backdrop-blur-xs transition-opacity"
        />
      )}

      {/* Deep Forest Green Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-[#085447] text-white flex flex-col justify-between shrink-0 shadow-2xl transition-transform duration-300 ease-in-out lg:static lg:translate-x-0 select-none ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex flex-col min-h-0">
          <div className="px-5 pt-5 pb-3 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-white/10 border border-white/20 flex items-center justify-center shrink-0">
                <span className="font-black text-emerald-300 text-sm">:::</span>
              </div>
              <div>
                <h1 className="text-sm font-bold tracking-tight text-white leading-tight">CHMM College</h1>
                <p className="text-[10px] text-emerald-200/70 font-medium">Academic administration</p>
              </div>
            </div>

            <button
              onClick={() => setSidebarOpen(false)}
              className="lg:hidden p-1 text-emerald-200/70 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Class Teacher Module Card */}
          <div className="px-4 py-2">
            <div className="p-3 rounded-xl bg-black/15 border border-white/10">
              <div className="text-[9px] font-bold uppercase tracking-wider text-emerald-300/90">
                Class Teacher Module
              </div>
              <div className="text-xs font-bold text-white mt-1 truncate">
                {meta.className}
              </div>
              <div className="text-[10px] text-emerald-100/70 mt-0.5">
                {meta.totalStudents} student{meta.totalStudents !== 1 ? 's' : ''} - {meta.academicYear}
              </div>
            </div>
          </div>

          {/* Nav Items */}
          <nav className="px-3 py-2 space-y-0.5 overflow-y-auto max-h-[calc(100vh-250px)]">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.name}
                  to={item.path}
                  end={item.path === '/teacher/dashboard'}
                  className={({ isActive }) =>
                    `flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-all ${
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
                    <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-[#137a6b] text-white border border-white/20 shrink-0">
                      {item.badge}
                    </span>
                  )}
                </NavLink>
              );
            })}
          </nav>
        </div>

        {/* Profile Pill & Signout */}
        <div className="p-3 border-t border-white/10 space-y-2">
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3 py-1.5 text-xs text-emerald-100/70 hover:text-rose-300 hover:bg-rose-500/10 rounded-xl transition"
          >
            <LogOut className="w-4 h-4" />
            <span>Logout</span>
          </button>

          <NavLink to="/teacher/profile" className="flex items-center gap-2.5 p-2 rounded-xl bg-black/15 border border-white/5 hover:bg-black/25 transition cursor-pointer">
            <div className="w-8 h-8 rounded-full bg-emerald-100 text-[#085447] flex items-center justify-center font-bold text-xs shrink-0">
              {initials}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-white truncate leading-tight">{meta.teacherName}</p>
              <p className="text-[10px] text-emerald-200/70 truncate">Class teacher · {meta.department}</p>
            </div>
          </NavLink>
        </div>
      </aside>

      {/* Main Top Header Bar & Content Outlet */}
      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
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
              <span className="text-slate-400 font-medium">Class teacher</span>
              <span className="text-slate-300">&rsaquo;</span>
              <span className="text-slate-800 font-bold">Dashboard</span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden sm:inline-block text-xs font-semibold text-slate-500 font-mono">
              {new Date().toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}
            </span>

            <div className="flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg text-xs font-bold font-mono">
              <Calendar className="w-3.5 h-3.5 text-emerald-600" />
              <span>{meta.academicYear}</span>
            </div>

            <button
              onClick={() => navigate('/teacher/approvals')}
              className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 transition relative"
              title="Approvals"
            >
              <Bell className="w-4 h-4" />
              {(pendingApprovalsCount > 0 || leaveCount > 0) && (
                <span className="w-2 h-2 rounded-full bg-rose-500 absolute top-1 right-1"></span>
              )}
            </button>

            <div className="w-7 h-7 rounded-full bg-teal-100 text-teal-800 flex items-center justify-center font-bold text-xs shrink-0 border border-teal-200">
              {initials}
            </div>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-5 sm:px-8 py-6 pb-20">
          <Outlet />
        </main>
      </div>
    </div>
  );
}