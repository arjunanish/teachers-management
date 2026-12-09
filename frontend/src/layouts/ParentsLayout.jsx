import React, { useState, useEffect, useCallback } from 'react';
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  UserCheck,
  BookOpen,
  CalendarCheck,
  BarChart3,
  CalendarDays,
  Clock,
  Megaphone,
  MessageSquare,
  Download,
  UserCircle,
  LogOut,
  Menu,
  X,
  ChevronDown,
  GraduationCap,
  Calendar,
  Loader2,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { parentService } from '../api/parentService';
import NotificationBell from '../components/NotificationBell';
import chmmLogo from '../img/logos.png';

const NAV_ITEMS = [
  { name: 'Dashboard', path: '/parent/dashboard', icon: LayoutDashboard, exact: true },
  { name: 'Student Profile', path: '/parent/student-profile', icon: UserCheck },
  { name: 'Course & Subjects', path: '/parent/courses', icon: BookOpen },
  { name: 'Attendance', path: '/parent/attendance', icon: CalendarCheck },
  { name: 'Internal Marks & Results', path: '/parent/marks-results', icon: BarChart3 },
  { name: 'Timetable', path: '/parent/timetable', icon: CalendarDays },
  { name: 'Late & Movement', path: '/parent/late-movement', icon: Clock },
  { name: 'Announcements', path: '/parent/announcements', icon: Megaphone },
  { name: 'Messages', path: '/parent/communication', icon: MessageSquare },
  { name: 'Reports & Downloads', path: '/parent/reports', icon: Download },
  { name: 'My Profile', path: '/parent/profile', icon: UserCircle },
];

export default function ParentsLayout({ children }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [childDropdownOpen, setChildDropdownOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [parentInfo, setParentInfo] = useState(null);
  const [linkedChildren, setLinkedChildren] = useState([]);
  const [selectedChildId, setSelectedChildId] = useState('');
  const [academicYears, setAcademicYears] = useState([]);
  const [academicYear, setAcademicYear] = useState('');

  const loadLinkedChildren = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const data = await parentService.getLinkedChildren();
      const childrenList = Array.isArray(data?.children) ? data.children : [];
      const yearsList = Array.isArray(data?.academic_years) ? data.academic_years : [];

      setParentInfo(data?.parent || null);
      setLinkedChildren(childrenList);
      setAcademicYears(yearsList);

      setSelectedChildId((prev) => {
        if (prev && childrenList.some((c) => String(c.id) === String(prev))) {
          return prev;
        }
        return childrenList[0]?.id ? String(childrenList[0].id) : '';
      });

      setAcademicYear((prev) => {
        if (prev && yearsList.some((y) => y.name === prev)) return prev;
        return data?.current_academic_year || yearsList[0]?.name || childrenList[0]?.academic_year || '';
      });
    } catch (err) {
      setError(
        err?.response?.data?.detail ||
          err?.message ||
          'Unable to load linked student records for this parent account.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLinkedChildren();
  }, [loadLinkedChildren]);

  useEffect(() => {
    setSidebarOpen(false);
    setChildDropdownOpen(false);
  }, [location.pathname]);

  const activeChild =
    linkedChildren.find((c) => String(c.id) === String(selectedChildId)) ||
    linkedChildren[0] ||
    null;

  const parentName =
    parentInfo?.full_name ||
    (user?.first_name
      ? `${user.first_name} ${user.last_name || ''}`.trim()
      : user?.username || 'Parent / Guardian');

  const parentInitials =
    parentName
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0].toUpperCase())
      .join('') || 'PG';

  const currentPageLabel =
    NAV_ITEMS.find((item) => location.pathname.startsWith(item.path))?.name || 'Dashboard';

  const formattedDate = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date());

  const handleLogout = () => {
    if (logout) logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#F4F7F6] text-slate-800 font-sans">
      {/* Mobile Drawer Backdrop */}
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-40 bg-slate-950/55 lg:hidden backdrop-blur-xs"
        />
      )}

      {/* Left Sidebar */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-50 w-64 bg-[#085447] text-white flex flex-col justify-between shrink-0 transition-transform duration-200 ease-in-out select-none ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Brand Header */}
          <div className="px-4 py-3.5 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-white/95 p-1 flex items-center justify-center shrink-0">
                <img
                  src={chmmLogo}
                  alt="CHMM College Logo"
                  className="w-full h-full object-contain"
                />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold tracking-tight text-white truncate">
                  CHMM College
                </p>
                <p className="text-[10px] text-emerald-200/80 truncate">
                  Parent Oversight Portal
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="lg:hidden p-1 rounded-lg text-emerald-100/80 hover:bg-white/10 cursor-pointer"
              aria-label="Close sidebar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Linked Student Switcher Box */}
          <div className="px-3 pt-3 pb-2 shrink-0 relative">
            <p className="px-1 text-[9.5px] font-bold uppercase tracking-wider text-emerald-200/75 mb-1.5">
              PARENT PORTAL
            </p>
            <button
              type="button"
              disabled={linkedChildren.length <= 1}
              onClick={() => setChildDropdownOpen((prev) => !prev)}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-[#0D6B5B] border border-white/10 text-left transition ${
                linkedChildren.length > 1 ? 'hover:bg-[#107866] cursor-pointer' : 'cursor-default'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-full bg-emerald-200/20 border border-emerald-200/30 flex items-center justify-center text-emerald-100 shrink-0">
                  <GraduationCap className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white truncate leading-tight">
                    {activeChild?.name || (loading ? 'Loading...' : 'No linked student')}
                  </p>
                  <p className="text-[10px] text-emerald-100/85 truncate leading-tight mt-0.5">
                    {activeChild?.class_label || '—'}
                  </p>
                  {activeChild?.linked_text && (
                    <p className="text-[9.5px] text-emerald-200/75 truncate leading-tight mt-0.5">
                      {activeChild.linked_text}
                    </p>
                  )}
                </div>
              </div>
              {linkedChildren.length > 1 && (
                <ChevronDown className="w-3.5 h-3.5 text-emerald-100/80 shrink-0" />
              )}
            </button>

            {childDropdownOpen && linkedChildren.length > 1 && (
              <div className="mt-1 rounded-xl bg-[#063E34] border border-white/15 p-1 space-y-0.5 shadow-lg z-20">
                {linkedChildren.map((child) => (
                  <button
                    key={child.id}
                    type="button"
                    onClick={() => {
                      setSelectedChildId(String(child.id));
                      setChildDropdownOpen(false);
                    }}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[11px] transition cursor-pointer ${
                      String(child.id) === String(activeChild?.id)
                        ? 'bg-[#158074] text-white font-bold'
                        : 'text-emerald-100/85 hover:bg-white/10'
                    }`}
                  >
                    <div className="truncate">{child.name}</div>
                    <div className="text-[9.5px] text-emerald-200/75 truncate">
                      {child.class_label}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Sidebar Navigation */}
          <nav className="px-3 py-1.5 space-y-0.5 flex-1 overflow-y-auto">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.name}
                  to={item.path}
                  end={Boolean(item.exact)}
                  className={({ isActive }) =>
                    `flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-semibold transition ${
                      isActive
                        ? 'bg-[#158074] text-white shadow-xs'
                        : 'text-emerald-100/80 hover:bg-white/5 hover:text-white'
                    }`
                  }
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.name}</span>
                  </span>
                </NavLink>
              );
            })}
          </nav>
        </div>

        {/* Sidebar Footer: Logout & Parent Profile */}
        <div className="p-3 border-t border-white/10 space-y-1.5 shrink-0">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-emerald-100/85 hover:bg-white/10 hover:text-white transition cursor-pointer"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>Logout</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('/parent/profile')}
            className="w-full flex items-center gap-2.5 p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/5 text-left transition cursor-pointer"
          >
            <div className="w-8 h-8 rounded-full bg-[#158074] text-emerald-100 font-bold text-xs flex items-center justify-center shrink-0">
              {parentInitials}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-white truncate leading-tight">{parentName}</p>
              <p className="text-[10px] text-emerald-200/75 truncate leading-tight mt-0.5">
                {activeChild?.relationship || 'Parent / Guardian'}
              </p>
            </div>
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 h-screen flex flex-col overflow-hidden">
        {/* Top Header */}
        <header className="h-14 px-4 sm:px-6 bg-white border-b border-slate-200/80 flex items-center justify-between gap-3 shrink-0 z-20">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer shrink-0"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1.5 text-xs sm:text-sm truncate">
              <span className="text-slate-400 font-medium truncate">Parent Portal</span>
              <span className="text-slate-300">&gt;</span>
              <span className="font-bold text-slate-800 truncate">{currentPageLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <span className="hidden md:inline text-xs font-medium text-slate-400">
              {formattedDate}
            </span>

            {academicYears.length > 0 && (
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#E9F5F1] border border-emerald-200/80 text-xs font-bold text-[#085447]">
                <Calendar className="w-3.5 h-3.5 shrink-0" />
                <select
                  value={academicYear}
                  onChange={(e) => setAcademicYear(e.target.value)}
                  aria-label="Academic Year"
                  className="bg-transparent text-xs font-bold text-[#085447] outline-none cursor-pointer"
                >
                  {academicYears.map((yr) => (
                    <option key={yr.id} value={yr.name}>
                      {yr.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <NotificationBell />

            <button
              type="button"
              onClick={() => navigate('/parent/student-profile')}
              className="hidden sm:flex items-center gap-2 pl-1 text-left cursor-pointer"
            >
              <div className="w-8 h-8 rounded-full bg-[#E6F2EF] text-[#085447] font-bold text-xs flex items-center justify-center shrink-0">
                {parentInitials}
              </div>
              <div className="leading-tight">
                <p className="text-xs font-bold text-slate-800">{parentName}</p>
                <p className="text-[10px] text-slate-400">Parent</p>
              </div>
            </button>
          </div>
        </header>

        {/* Routed Content Area */}
        <main className="flex-1 min-h-0 overflow-y-auto px-4 py-5 sm:px-6 lg:px-8">
          <div className="max-w-7xl mx-auto">
            {loading ? (
              <div className="flex flex-col items-center justify-center min-h-[380px] gap-2.5 text-xs text-slate-500">
                <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
                <span>Loading linked student records...</span>
              </div>
            ) : error ? (
              <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center space-y-3 max-w-xl mx-auto mt-6">
                <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
                <p className="text-sm font-bold text-slate-800">{error}</p>
                <button
                  type="button"
                  onClick={loadLinkedChildren}
                  className="px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retry</span>
                </button>
              </div>
            ) : (
              children || (
                <Outlet
                  context={{
                    activeChild,
                    linkedChildren,
                    academicYear,
                    parentInfo,
                    refreshLinkedChildren: loadLinkedChildren,
                  }}
                />
              )
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
