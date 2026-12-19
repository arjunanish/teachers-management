import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck, BookOpen, Loader2 } from 'lucide-react';
import { subjectTeacherService } from '../../api/subjectTeacher';
import { useAuth } from '../../context/AuthContext';

export default function HodRoleChooser() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [hasSubjects, setHasSubjects] = useState(true);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let active = true;
    const hasFlagAccess = Boolean(
      user?.is_subject_teacher ||
        user?.has_subject_teacher_access ||
        user?.is_second_language_department ||
        (Number(user?.assigned_subjects_count) || 0) > 0
    );
    subjectTeacherService
      .getSubjectOptions()
      .then((data) => {
        if (!active) return;
        const subs = Array.isArray(data?.subjects) ? data.subjects : [];
        if (subs.length === 0 && !hasFlagAccess) {
          sessionStorage.setItem('role_choice_confirmed', 'true');
          navigate('/hod/dashboard', { replace: true });
        } else {
          setHasSubjects(true);
          setChecking(false);
        }
      })
      .catch(() => {
        if (active) {
          if (!hasFlagAccess) {
            sessionStorage.setItem('role_choice_confirmed', 'true');
            navigate('/hod/dashboard', { replace: true });
          } else {
            setHasSubjects(true);
            setChecking(false);
          }
        }
      });
    return () => {
      active = false;
    };
  }, [navigate, user]);

  const enterAsHod = () => {
    sessionStorage.setItem('role_choice_confirmed', 'true');
    sessionStorage.setItem('hod_active_mode', 'HOD');
    navigate('/hod/dashboard', { replace: true });
  };

  const enterAsFaculty = () => {
    sessionStorage.setItem('role_choice_confirmed', 'true');
    sessionStorage.setItem('hod_active_mode', 'FACULTY');
    navigate('/subject-teacher/dashboard', { replace: true });
  };

  if (checking || !hasSubjects) {
    return (
      <div className="min-h-screen bg-[#eef1f5] flex items-center justify-center gap-2 text-slate-600 text-xs font-semibold">
        <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
        <span>Checking HOD assignments...</span>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#eef1f5] flex items-center justify-center p-4">
      <div className="max-w-xl w-full bg-white rounded-2xl border border-slate-200/90 shadow-xs p-6 space-y-5">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Department Head &amp; Faculty
          </p>
          <h1 className="text-lg font-bold text-slate-900 mt-0.5">
            Continue as HOD or Faculty?
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            You have active teaching assignments. Select how you want to enter.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <button
            type="button"
            onClick={enterAsHod}
            className="text-left p-4 rounded-2xl border border-slate-200 hover:border-[#085447] hover:bg-teal-50/30 transition space-y-2.5 cursor-pointer"
          >
            <div className="w-9 h-9 rounded-xl bg-teal-50 text-[#085447] flex items-center justify-center">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900">HOD Portal</p>
              <p className="text-xs text-slate-500 mt-0.5">
                Department management, approvals, faculty &amp; reports.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={enterAsFaculty}
            className="text-left p-4 rounded-2xl border border-slate-200 hover:border-[#085447] hover:bg-teal-50/30 transition space-y-2.5 cursor-pointer"
          >
            <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center">
              <BookOpen className="w-4 h-4" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900">Faculty (Subject Teacher)</p>
              <p className="text-xs text-slate-500 mt-0.5">
                Mark subject attendance &amp; view your teaching subjects.
              </p>
            </div>
          </button>
        </div>
      </div>
    </div>
  );
}