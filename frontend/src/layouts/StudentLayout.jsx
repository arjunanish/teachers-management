import React from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { GraduationCap, PieChart, LogOut, User } from 'lucide-react';
import NotificationBell from '../components/NotificationBell';

export default function StudentLayout({ children }) {
  const { user, logout } = useAuth();

  return (
    <div className="min-h-screen flex bg-slate-50">
      <aside className="w-64 bg-slate-900 border-r border-slate-800 text-white flex flex-col justify-between">
        <div>
          <div className="h-16 flex items-center gap-3 px-6 border-b border-slate-800">
            <div className="p-2 bg-indigo-600 rounded-xl">
              <GraduationCap className="w-5 h-5 text-white" />
            </div>
            <span className="font-bold tracking-tight text-slate-100">Student Space</span>
          </div>

          <nav className="p-4 space-y-1.5">
            <NavLink
              to="/student/dashboard"
              className={({ isActive }) =>
                `flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition ${
                  isActive
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                }`
              }
            >
              <PieChart className="w-4 h-4" />
              Academic Progress
            </NavLink>
          </nav>
        </div>

        <div className="p-4 border-t border-slate-800">
          <div className="flex items-center gap-3 px-3 py-2 bg-slate-800/60 rounded-xl mb-3">
            <User className="w-5 h-5 text-indigo-400" />
            <div className="text-left overflow-hidden">
              <div className="text-xs font-semibold text-slate-200 truncate">{user?.username}</div>
              <div className="text-[10px] text-indigo-400 uppercase font-bold tracking-wider">{user?.role}</div>
            </div>
          </div>
          <button
            onClick={logout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-rose-400 hover:bg-rose-500/10 rounded-xl transition"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto">
        <header className="h-16 bg-white border-b border-slate-200 flex items-center justify-between px-8">
  <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">Student Academic Record</h2>
  <div className="flex items-center gap-4">
    <NotificationBell />
    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
      Enrolled
    </span>
  </div>
</header>
        
        <div className="p-8">
          {children}
        </div>
      </main>
    </div>
  );
}