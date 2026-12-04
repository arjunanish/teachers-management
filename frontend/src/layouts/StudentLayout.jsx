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
  Bell
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import studentService from '../api/studentService';
import NotificationBell from '../components/NotificationBell';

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
    photo: ''
  });

  useEffect(() => {
    let isMounted = true;
    studentService.getDashboard()
      .then(d => {
        if (!isMounted) return;
        if (d) {
          setStudentInfo({
            name: d.student?.name || user?.full_name || user?.username || 'Student',
            admission_number: d.student?.admission_number || '',
            roll_number: d.student?.roll_number || '',
            department: d.student?.department || '',
            class_name: d.class_info?.name || '',
            academic_year: d.class_info?.academic_year || '',
            photo: d.student?.photo || ''
          });
        }
      })
      .catch(() => {
        // Fallback to minimal profile if dashboard is empty
        studentService.getProfile()
          .then(p => {
            if (!isMounted) return;
            if (p) {
              setStudentInfo(prev => ({
                ...prev,
                name: p.user?.full_name || p.user?.username || prev.name,
                admission_number: p.admission_number || prev.admission_number,
                roll_number: p.roll_number || prev.roll_number,
                department: p.department?.name || prev.department
              }));
            }
          })
          .catch(() => {});
      });

    return () => { isMounted = false; };
  }, [user]);

  const navItems = [
    { name: 'Dashboard', path: '/student/dashboard', icon: LayoutDashboard },
    { name: 'Attendance', path: '/student/attendance', icon: CheckSquare },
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
    year: 'numeric'
  });

  const getPageTitle = () => {
    const active = navItems.find(item => location.pathname.startsWith(item.path));
    return active ? active.name : 'Dashboard';
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="flex h-screen overflow-hidden bg-[#F8FAF9]">
      {/* Mobile Backdrop */}
      {sidebarOpen && (
        <div 
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-40 bg-black/50 backdrop-blur-xs lg:hidden"
        />
      )}

      {/* Sidebar Container */}
      <aside className={`
        fixed inset-y-0 left-0 z-50 w-64 bg-[#07382F] text-white flex flex-col justify-between
        transform transition-transform duration-300 ease-in-out lg:static lg:translate-x-0
        ${sidebarOpen ? 'translate-x-0' : '-translate-x-0 -translate-x-full lg:translate-x-0'}
      `}>
        {/* Top Header & Navigation */}
        <div className="flex-1 overflow-y-auto px-4 py-5 space-y-6">
          {/* Brand Logo */}
          <div className="flex items-center justify-between px-2">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center text-white shadow-xs">
                <GraduationCap className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-base font-bold tracking-tight text-white leading-tight">CHMM College</h1>
                <p className="text-[10px] text-emerald-200/80 font-medium">Academic administration</p>
              </div>
            </div>
            <button 
              onClick={() => setSidebarOpen(false)}
              className="lg:hidden text-emerald-200 hover:text-white p-1"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Student Module Context Box */}
          <div className="p-3 bg-black/25 rounded-2xl border border-white/10 space-y-1">
            <span className="block text-[10px] font-extrabold uppercase tracking-wider text-emerald-300">
              STUDENT MODULE
            </span>
            <div className="text-xs font-bold text-white truncate">
              {studentInfo.class_name}
            </div>
            <div className="text-[11px] text-emerald-200/80 font-mono font-medium">
              {[studentInfo.admission_number, studentInfo.academic_year].filter(Boolean).join(' · ')}
            </div>
          </div>

          {/* Navigation Items */}
          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.path}
                  to={item.path}
                  onClick={() => setSidebarOpen(false)}
                  className={({ isActive }) => `
                    flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-medium transition-all
                    ${isActive 
                      ? 'bg-[#126857] text-white shadow-xs font-semibold' 
                      : 'text-emerald-100/75 hover:bg-white/10 hover:text-white'}
                  `}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.name}</span>
                </NavLink>
              );
            })}
          </nav>
        </div>

        {/* Sidebar Footer: Logout & Profile */}
        <div className="p-4 border-t border-white/10 space-y-3">
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold text-emerald-200 hover:text-white hover:bg-white/10 rounded-xl transition"
          >
            <LogOut className="w-4 h-4" />
            <span>Logout</span>
          </button>

          <div className="flex items-center gap-3 p-2 bg-black/20 rounded-xl border border-white/5">
            {studentInfo.photo ? (
              <img 
                src={studentInfo.photo} 
                alt={studentInfo.name} 
                className="w-8 h-8 rounded-full object-cover border border-white/20"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-[#126857] border border-emerald-400/30 flex items-center justify-center text-xs font-bold text-white">
                {studentInfo.name.charAt(0).toUpperCase()}
              </div>
            )}
            <div className="overflow-hidden text-left flex-1">
              <p className="text-xs font-bold text-white truncate leading-tight">
                {studentInfo.name}
              </p>
              <p className="text-[10px] text-emerald-200/75 truncate mt-0.5">
                Student · {studentInfo.admission_number || studentInfo.roll_number}
              </p>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Top Navbar */}
        <header className="h-14 sm:h-16 bg-white border-b border-slate-200/70 px-4 sm:px-8 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-xs sm:text-sm text-slate-500 font-medium">
              Student portal <span className="text-slate-400">›</span> <span className="text-slate-800 font-bold">{getPageTitle()}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 sm:gap-4">
            <span className="hidden md:inline-block text-xs font-medium text-slate-500">
              {currentDateStr}
            </span>

            <div className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-100 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700">
              <Calendar className="w-3.5 h-3.5 text-[#085447]" />
              <span>{studentInfo.academic_year}</span>
            </div>

            <NotificationBell />

            {studentInfo.photo ? (
              <img 
                src={studentInfo.photo} 
                alt={studentInfo.name} 
                className="w-8 h-8 rounded-full object-cover border border-slate-200"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-[#085447] text-white flex items-center justify-center text-xs font-bold shadow-xs">
                {studentInfo.name.charAt(0).toUpperCase()}
              </div>
            )}
          </div>
        </header>

        {/* Dynamic Nested Content */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
