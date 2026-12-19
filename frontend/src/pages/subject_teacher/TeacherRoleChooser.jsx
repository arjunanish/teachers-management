import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, ShieldCheck, Loader2 } from 'lucide-react';
import { subjectTeacherService } from '../../api/subjectTeacher';

export default function TeacherRoleChooser() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState(null);

  useEffect(() => {
    let active = true;
    subjectTeacherService
      .getMyProfile()
      .then((data) => {
        if (!active) return;
        if (!data?.is_class_teacher) {
          sessionStorage.setItem('teacher_active_mode', 'SUBJECT_TEACHER');
          navigate('/subject-teacher/dashboard', { replace: true });
          return;
        }
        setProfile(data);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        navigate('/subject-teacher/dashboard', { replace: true });
      });

    return () => {
      active = false;
    };
  }, [navigate]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f4f7f9] flex items-center justify-center text-slate-600 gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
        <span className="text-xs font-bold">Checking role access...</span>
      </div>
    );
  }

  const chooseClassTeacher = () => {
    sessionStorage.setItem('teacher_active_mode', 'CLASS_TEACHER');
    navigate('/teacher/dashboard');
  };

  const chooseSubjectTeacher = () => {
    sessionStorage.setItem('teacher_active_mode', 'SUBJECT_TEACHER');
    navigate('/subject-teacher/dashboard');
  };

  const fullName =
    profile?.full_name ||
    `${profile?.first_name || ''} ${profile?.last_name || ''}`.trim() ||
    '';

  return (
    <div className="min-h-screen bg-[#f4f7f9] flex items-center justify-center p-4">
      <div className="max-w-lg w-full bg-white rounded-3xl border border-slate-200/80 shadow-xl p-6 sm:p-8 space-y-6">
        <div className="text-center space-y-1.5">
          <p className="text-[11px] font-bold uppercase tracking-widest text-teal-700">
            Select Workspace
          </p>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900">
            How would you like to continue?
          </h1>
          {fullName && <p className="text-xs text-slate-500 font-medium">{fullName}</p>}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <button
            type="button"
            onClick={chooseClassTeacher}
            className="p-5 rounded-2xl border-2 border-slate-200 hover:border-[#085447] hover:bg-teal-50/40 text-left transition space-y-2 cursor-pointer"
          >
            <div className="w-10 h-10 rounded-xl bg-teal-50 text-[#085447] flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <p className="text-sm font-black text-slate-900">Class Teacher</p>
            <p className="text-xs text-slate-500">
              Manage assigned class roster, attendance &amp; approvals.
            </p>
          </button>

          <button
            type="button"
            onClick={chooseSubjectTeacher}
            className="p-5 rounded-2xl border-2 border-slate-200 hover:border-[#085447] hover:bg-teal-50/40 text-left transition space-y-2 cursor-pointer"
          >
            <div className="w-10 h-10 rounded-xl bg-teal-50 text-[#085447] flex items-center justify-center">
              <BookOpen className="w-5 h-5" />
            </div>
            <p className="text-sm font-black text-slate-900">Subject Teacher</p>
            <p className="text-xs text-slate-500">
              View allocated subjects, today&apos;s classes &amp; attendance.
            </p>
          </button>
        </div>
      </div>
    </div>
  );
}