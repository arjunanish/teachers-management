import React, { useState, useEffect } from 'react';
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  CheckSquare,
  FileText,
  BookOpen,
  User,
  TrendingUp,
  ShieldCheck,
  BookMarked,
  LogOut,
  Menu,
  X,
  Calendar,
  GraduationCap,
  Bell,
  NotebookPen,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import studentService from '../api/studentService';
import NotificationBell from '../components/NotificationBell';
import AdminSemesterPopup from '../components/AdminSemesterPopup';

export default function StudentLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [studentInfo, setStudentInfo] = useState({
    name: user?.full_name || user?.username || 'Student',
    admission_number: '',
    roll_number: '',
    department: '',
    class_name: '',
    academic_year: '',
    photo: '',
  });

  useEffect(() => {
    let isMounted = true;
    studentService
      .getDashboard()
      .then((d) => {
        if (!isMounted) return;
        if (d) {
          setStudentInfo({
            name: d.student?.name || user?.full_name || user?.username || 'Student',
            admission_number: d.student?.admission_number || '',
            roll_number: d.student?.roll_number || '',
            department: d.student?.department || '',
            class_name: d.class_info?.name || '',
            academic_year: d.class_info?.academic_year || '',
            photo: d.student?.photo || '',
          });
        }
      })
      .catch(() => {
        studentService
          .getProfile()
          .then((p) => {
            if (!isMounted) return;
            if (p) {
              setStudentInfo((prev) => ({
                ...prev,
                name: p.user?.full_name || p.user?.username || prev.name,
                admission_number: p.admission_number || prev.admission_number,
                roll_number: p.roll_number || prev.roll_number,
                department: p.department?.name || prev.department,
              }));
            }
          })
          .catch(() => {});
      });

    return () => {
      isMounted = false;
    };
  }, [user]);

  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  const navItems = [
    { name: 'Dashboard', path: '/student/dashboard', icon: LayoutDashboard },
    { name: 'Attendance', path: '/student/attendance', icon: CheckSquare },
    { name: 'Topics Covered', path: '/student/log-book', icon: NotebookPen },
    { name: 'Marks', path: '/student/marks', icon: FileText },
    { name: 'Timetable', path: '/student/timetable', icon: Calendar },
    { name: 'Course Registration', path: '/student/course-registration', icon: BookOpen },
    { name: 'Profile', path: '/student/profile', icon: User },
    { name: 'Progress Report', path: '/student/progress-report', icon: TrendingUp },
    { name: 'Disciplinary Records', path: '/student/disciplinary', icon: ShieldCheck },
    { name: 'Lecture Notes', path: '/student/notes', icon: BookMarked },
    { name: 'Notices', path: '/student/notices', icon: Bell },
  ];

  const currentDateStr = new Date().toLocaleDateString('en-GB', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  const getPageTitle = () => {
    const active = navItems.find((item) => location.pathname.startsWith(item.path));
    return active ? active.name : 'Dashboard';
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="flex h-screen w-screen bg-[#f3f6f5] text-slate-800 font-sans overflow-hidden">
      {/* Mobile Backdrop */}
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 bg-slate-950/60 z-40 lg:hidden backdrop-blur-xs transition-opacity"
        />
      )}

      {/* Fixed Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-60 bg-[#07382F] text-white flex flex-col justify-between shrink-0 shadow-2xl transition-transform duration-300 ease-in-out lg:static lg:translate-x-0 select-none ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex flex-col min-h-0">
          {/* Brand Header */}
          <div className="px-4 py-3.5 border-b border-white/10 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-white/10 border border-white/20 flex items-center justify-center text-emerald-300 shrink-0">
                <GraduationCap className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h1 className="text-xs font-bold tracking-tight text-white leading-tight truncate">
                  CHMM College
                </h1>
                <p className="text-[10px] text-emerald-200/80 font-medium truncate">
                  Student Portal
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="lg:hidden text-emerald-200 hover:text-white p-1"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Student Context Strip */}
          {(studentInfo.class_name || studentInfo.admission_number) && (
            <div className="mx-3 mt-3 px-3 py-2 bg-black/20 rounded-xl border border-white/10 shrink-0">
              <span className="block text-[9px] font-extrabold uppercase tracking-wider text-emerald-300">
                STUDENT MODULE
              </span>
              <div className="text-[11px] font-bold text-white truncate mt-0.5">
                {studentInfo.class_name}
              </div>
              {studentInfo.admission_number && (
                <div className="text-[10px] text-emerald-200/80 font-mono truncate">
                  {studentInfo.admission_number}
                </div>
              )}
            </div>
          )}

          {/* Navigation Items */}
          <nav className="p-3 space-y-0.5 shrink-0">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.path}
                  to={item.path}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 px-3 py-2 rounded-xl text-[11px] font-semibold tracking-wide transition-all ${
                      isActive
                        ? 'bg-[#126857] text-white shadow-xs'
                        : 'text-emerald-100/75 hover:bg-white/5 hover:text-white'
                    }`
                  }
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{item.name}</span>
                </NavLink>
              );
            })}
          </nav>
        </div>

        {/* Footer: Logout & Student Pill */}
        <div className="p-3 border-t border-white/10 space-y-2 shrink-0">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-[11px] font-semibold text-emerald-200 hover:text-white hover:bg-white/10 rounded-xl transition cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            <span>Logout</span>
          </button>

          <div
            onClick={() => navigate('/student/profile')}
            className="flex items-center gap-2.5 p-2 bg-black/20 hover:bg-white/10 rounded-xl border border-white/5 cursor-pointer transition"
          >
            {studentInfo.photo ? (
              <img
                src={studentInfo.photo}
                alt={studentInfo.name}
                className="w-7 h-7 rounded-full object-cover border border-white/20 shrink-0"
              />
            ) : (
              <div className="w-7 h-7 rounded-full bg-[#126857] text-emerald-100 flex items-center justify-center text-[10px] font-bold shrink-0">
                {studentInfo.name.charAt(0).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-bold text-white truncate leading-tight">
                {studentInfo.name}
              </p>
              <p className="text-[9px] text-emerald-200/75 truncate">
                {studentInfo.admission_number || studentInfo.roll_number || 'Student'}
              </p>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Container */}
      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        <header className="h-14 px-4 sm:px-6 bg-white border-b border-slate-200/80 flex items-center justify-between shrink-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg border border-slate-200 transition shrink-0"
              aria-label="Open sidebar"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="min-w-0">
              <p className="text-[9px] font-bold tracking-wider text-emerald-700 uppercase">
                STUDENT PORTAL · {currentDateStr}
              </p>
              <h2 className="text-sm sm:text-base font-black text-slate-900 tracking-tight leading-none mt-0.5 truncate">
                {getPageTitle()}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {studentInfo.academic_year && (
              <div className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-50 border border-slate-200 rounded-lg text-[11px] font-semibold text-slate-700">
                <Calendar className="w-3 h-3 text-[#085447] shrink-0" />
                <span>{studentInfo.academic_year}</span>
              </div>
            )}

            <NotificationBell />

            {studentInfo.photo ? (
              <img
                src={studentInfo.photo}
                alt={studentInfo.name}
                className="w-7 h-7 rounded-full object-cover border border-slate-200 shrink-0"
              />
            ) : (
              <div className="w-7 h-7 rounded-full bg-[#085447] text-white flex items-center justify-center text-[10px] font-bold shrink-0">
                {studentInfo.name.charAt(0).toUpperCase()}
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-3.5 py-3.5 sm:px-6 sm:py-4 pb-10 min-w-0">
          <Outlet />
        </main>
        <AdminSemesterPopup />
      </div>
    </div>
  );
}