import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Users, Share2, ArrowLeftRight, Lock, GraduationCap, Calendar, BookOpen } from 'lucide-react';
import { useResolvedReadOnly } from '../../../../context/HodStreamContext';

export default function SecondLanguageHodView({
  user,
  department = null,
  faculty = [],
  enabledGovernance = [],
  crossDeptCount = 0,
  studentCount = 0,
  loading = false,
  readOnly = false,
}) {
  const navigate = useNavigate();
  const isReadOnlyMode = useResolvedReadOnly({ readOnly });
  const deptLabel = department?.name || user?.department_name || 'Language Department';

  return (
    <div className="w-full max-w-[1500px] mx-auto space-y-5 pb-10 font-sans text-slate-800">
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[10.5px] font-extrabold text-[#107b70] uppercase tracking-wider">
            SECOND LANGUAGE DEPARTMENT · HOD &amp; SUBJECT TEACHER LINKED
          </p>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            {deptLabel}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Direct HOD &amp; Subject Teacher access for Sem 1–2 Second Language and Semester 3 MDC courses ({crossDeptCount} pending sharing requests).
          </p>
        </div>

        {isReadOnlyMode ? (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 text-slate-600 border border-slate-200 text-xs font-bold self-start sm:self-auto">
            <Lock className="w-3.5 h-3.5" />
            <span>Read-Only View</span>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => {
              sessionStorage.setItem('role_choice_confirmed', 'true');
              sessionStorage.setItem('hod_active_mode', 'FACULTY');
              navigate('/subject-teacher/dashboard');
            }}
            className="px-3.5 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span>Switch to Subject Teacher</span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>Language Faculty</span>
            <Users className="w-4 h-4 text-[#107b70]" />
          </div>
          <p className="text-2xl font-black text-slate-900 mt-1.5">
            {loading ? '—' : faculty.length}
          </p>
          <p className="text-[11px] text-slate-400 mt-1">Assigned to Sem 1–2 &amp; Sem 3 MDC</p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>Total Students</span>
            <GraduationCap className="w-4 h-4 text-[#107b70]" />
          </div>
          <p className="text-2xl font-black text-slate-900 mt-1.5">
            {loading ? '—' : studentCount}
          </p>
          <p className="text-[11px] text-slate-400 mt-1">
            Registered in Sem 1–2 Language &amp; Sem 3 MDC offerings
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>Sharing Subject Allocation</span>
            <Share2 className="w-4 h-4 text-[#107b70]" />
          </div>
          {!isReadOnlyMode && (
            <button
              type="button"
              onClick={() => navigate('/hod/faculty/subject-allocation')}
              className="mt-2 text-xs font-bold text-[#085447] hover:underline cursor-pointer inline-block"
            >
              Open Sharing Allocation &rarr;
            </button>
          )}
          <p className="text-[11px] text-slate-400 mt-1">
            Assign &amp; route shared faculty across cohorts
          </p>
        </div>

        <div className="bg-slate-50 rounded-2xl border border-slate-200/80 p-4 opacity-85">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>Class Teacher Assignment</span>
            <Lock className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <p className="text-sm font-black text-slate-600 mt-1.5">Disabled</p>
          <p className="text-[11px] text-slate-400 mt-1">
            Not applicable for Second Language HODs
          </p>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-[#107b70] uppercase tracking-wider">
            <Calendar className="w-3.5 h-3.5" />
            <span>Admin-Enabled Batches &amp; Semesters (Sem 1–3 Scope)</span>
          </div>
          {loading ? (
            <p className="text-xs text-slate-400">Syncing active semesters...</p>
          ) : enabledGovernance.length === 0 ? (
            <p className="text-xs text-slate-500">
              No active semesters are currently enabled by System Admin for HOD.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {enabledGovernance.map((g) => (
                <span
                  key={g.id || g.name}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-bold text-[#085447]"
                >
                  <span>{g.name}:</span>
                  <span className="text-emerald-800">
                    {(g.enabled_semesters || []).filter((s) => Number(s) <= 3).map((s) => `Sem ${s}`).join(', ') || '—'}
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>

        {!isReadOnlyMode && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/hod/pending-approvals')}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 transition cursor-pointer"
            >
              Pending Approvals ({crossDeptCount})
            </button>
            <button
              type="button"
              onClick={() => navigate('/hod/timetable')}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 transition cursor-pointer"
            >
              Timetable (Sem 1–3)
            </button>
            <button
              type="button"
              onClick={() => navigate('/hod/college-basket')}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 transition cursor-pointer inline-flex items-center gap-1.5"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#107b70]" />
              <span>College Basket</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/hod/course-basket')}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-[#085447] hover:bg-[#064237] text-white transition cursor-pointer"
            >
              Department Basket &rarr;
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
