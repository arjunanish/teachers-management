import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Mail,
  Phone,
  MapPin,
  Loader2,
  AlertCircle,
  BookOpen,
  Lock,
  Calendar,
  Droplets,
  Award,
  Sparkles,
  FileBadge2,
  User,
  ArrowLeftRight,
} from 'lucide-react';
import { subjectTeacherService } from '../../api/subjectTeacher';

export default function TeacherProfile() {
  const navigate = useNavigate();
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  const loadProfile = async () => {
    try {
      setLoading(true);
      setErrorMsg('');
      const data = await subjectTeacherService.getMyProfile();
      setProfile(data || null);
    } catch (err) {
      console.error('Failed to load profile:', err);
      setErrorMsg(err?.response?.data?.detail || 'Failed to load profile details.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProfile();
  }, []);

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-20 flex flex-col items-center justify-center space-y-3">
        <Loader2 className="w-8 h-8 text-teal-800 animate-spin" />
        <span className="text-xs font-bold text-slate-500">Loading faculty profile &amp; assignments...</span>
      </div>
    );
  }

  if (errorMsg && !profile) {
    return (
      <div className="bg-white rounded-2xl border border-rose-200 p-8 text-center space-y-3 max-w-md mx-auto my-8">
        <AlertCircle className="w-6 h-6 text-rose-600 mx-auto" />
        <p className="text-xs font-bold text-rose-700">{errorMsg}</p>
        <button
          type="button"
          onClick={loadProfile}
          className="px-4 py-1.5 rounded-lg bg-[#085447] text-white text-xs font-bold cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const fullName =
    profile?.full_name ||
    `${profile?.first_name || ''} ${profile?.last_name || ''}`.trim() ||
    profile?.username ||
    'Faculty Member';
  const currentPhoto = profile?.profile_picture || profile?.avatar || profile?.photo || null;
  const isClassTeacher = Boolean(profile?.is_class_teacher);
  const ctClasses = profile?.class_teacher_classes || [];
  const primaryCtClass = ctClasses[0] || null;
  const assignedSubjects = profile?.assigned_subjects || [];

  const getInitials = (name) => {
    if (!name) return 'FA';
    return name
      .split(' ')
      .filter(Boolean)
      .map((n) => n[0])
      .join('')
      .substring(0, 2)
      .toUpperCase();
  };

  const handleOpenSubjectTeacherProfile = () => {
    sessionStorage.setItem('teacher_active_mode', 'SUBJECT_TEACHER');
    navigate('/subject-teacher/profile');
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16 font-sans">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-black text-slate-900 tracking-tight">Profile</h1>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
              <Lock className="w-2.5 h-2.5" /> Read-Only in Class Teacher View
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Official profile details and teaching assignments
            {profile?.academic_year ? ` · Academic year ${profile.academic_year}` : ''}
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenSubjectTeacherProfile}
          className="px-3.5 py-2 bg-teal-50 hover:bg-teal-100 text-[#085447] border border-teal-200 rounded-xl text-xs font-bold transition flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
        >
          <ArrowLeftRight className="w-3.5 h-3.5" />
          <span>Edit in Subject Teacher Profile</span>
        </button>
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Avatar & Employment Details */}
        <div className="lg:col-span-4 space-y-5">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center shadow-sm space-y-4">
            <div className="w-28 h-28 mx-auto rounded-full bg-teal-50 border-2 border-teal-200 overflow-hidden flex items-center justify-center text-teal-900 text-3xl font-black shadow-inner">
              {currentPhoto ? (
                <img src={currentPhoto} alt={fullName} className="w-full h-full object-cover" />
              ) : (
                <span>{getInitials(fullName)}</span>
              )}
            </div>

            <div>
              <h2 className="text-base font-black text-slate-900">{fullName}</h2>
              {profile?.designation && <p className="text-xs text-slate-500 mt-0.5">{profile.designation}</p>}

              <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5">
                {isClassTeacher ? (
                  ctClasses.map((c) => (
                    <span
                      key={c.id}
                      className="inline-block px-3 py-1 rounded-full text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200"
                    >
                      Class Teacher · {c.name}
                    </span>
                  ))
                ) : (
                  <span className="inline-block px-3 py-1 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                    Subject Faculty{profile?.department_code ? ` · ${profile.department_code}` : ''}
                  </span>
                )}
              </div>

              {profile?.department_name && (
                <p className="text-[11px] text-slate-400 mt-2.5 font-medium">
                  Department of {profile.department_name}
                </p>
              )}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
            <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider">Employment details</h3>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-400 font-medium">Employee ID</span>
                <span className="font-mono font-bold text-slate-800">{profile?.employee_id || '—'}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-400 font-medium">Joined date</span>
                <span className="font-bold text-slate-800">{profile?.joining_date || '—'}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-400 font-medium">Account status</span>
                <span className="font-bold text-emerald-700 flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  {profile?.is_active === false ? 'Inactive' : 'Active'}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-400 font-medium">Primary role</span>
                <span className="font-bold text-slate-800">
                  {isClassTeacher ? 'Class Teacher & Faculty' : 'Subject Faculty'}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Read-Only Profile Details & Teaching Assignments */}
        <div className="lg:col-span-8 space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
            <div>
              <h2 className="text-sm font-black text-slate-900">Personal &amp; contact information</h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Profile editing and password changes are available in Subject Teacher mode.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-start gap-2.5">
                <User className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase text-slate-400">Full Name</p>
                  <p className="font-semibold text-slate-800">{fullName}</p>
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-start gap-2.5">
                <User className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase text-slate-400">Username</p>
                  <p className="font-semibold text-slate-800 truncate">{profile?.username || '—'}</p>
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-start gap-2.5">
                <Mail className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase text-slate-400">College Email</p>
                  <p className="font-semibold text-slate-800 truncate">{profile?.email || '—'}</p>
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-start gap-2.5">
                <Phone className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase text-slate-400">Mobile Number</p>
                  <p className="font-semibold text-slate-800">{profile?.phone_number || '—'}</p>
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-start gap-2.5">
                <Calendar className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase text-slate-400">Date of Birth</p>
                  <p className="font-semibold text-slate-800">{profile?.date_of_birth || '—'}</p>
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-start gap-2.5">
                <Droplets className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase text-slate-400">Blood Group</p>
                  <p className="font-semibold text-slate-800">{profile?.blood_group || '—'}</p>
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-start gap-2.5">
                <Award className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase text-slate-400">Qualification</p>
                  <p className="font-semibold text-slate-800">{profile?.qualification || '—'}</p>
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-start gap-2.5">
                <Sparkles className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase text-slate-400">Specialization</p>
                  <p className="font-semibold text-slate-800">{profile?.specialization || '—'}</p>
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-start gap-2.5 sm:col-span-2">
                <MapPin className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase text-slate-400">Office / Staff Room Location</p>
                  <p className="font-semibold text-slate-800">{profile?.office_location || '—'}</p>
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-start gap-2.5 sm:col-span-2">
                <FileBadge2 className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase text-slate-400">Certificates &amp; Credentials</p>
                  <p className="font-semibold text-slate-800 whitespace-pre-line">{profile?.certificates || '—'}</p>
                </div>
              </div>
              {profile?.bio && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 sm:col-span-2">
                  <p className="text-[10px] font-bold uppercase text-slate-400 mb-1">Bio</p>
                  <p className="font-medium text-slate-700 whitespace-pre-line">{profile.bio}</p>
                </div>
              )}
            </div>
          </div>

          {/* Teaching Assignments */}
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-black text-slate-900">Teaching assignments</h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Assigned by Head of Department · Active semester
                </p>
              </div>

              {isClassTeacher && primaryCtClass ? (
                <span className="text-xs font-bold text-teal-800 bg-teal-50 px-3 py-1 rounded-xl border border-teal-200 self-start sm:self-auto">
                  Class Teacher: {primaryCtClass.name}
                  {primaryCtClass.academic_year ? ` (${primaryCtClass.academic_year})` : ''}
                </span>
              ) : (
                <span className="text-xs font-bold text-slate-700 bg-slate-100 px-3 py-1 rounded-xl border border-slate-200 self-start sm:self-auto inline-flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-teal-700" />
                  <span>{assignedSubjects.length} Assigned Course{assignedSubjects.length === 1 ? '' : 's'}</span>
                </span>
              )}
            </div>

            <div className="border border-slate-200 rounded-xl overflow-x-auto text-xs">
              <table className="w-full text-left min-w-[540px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  <tr>
                    <th className="py-2.5 px-3">Subject</th>
                    <th className="py-2.5 px-3">Course code</th>
                    <th className="py-2.5 px-3">Type</th>
                    <th className="py-2.5 px-3">Target class</th>
                    <th className="py-2.5 px-3">Credits / Periods</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {assignedSubjects.length === 0 ? (
                    <tr>
                      <td colSpan="5" className="py-6 text-center text-slate-400 font-medium">
                        No active subject assignments found.
                      </td>
                    </tr>
                  ) : (
                    assignedSubjects.map((sub, idx) => (
                      <tr key={sub.id || idx} className="hover:bg-slate-50/50">
                        <td className="py-2.5 px-3 font-bold text-slate-800">{sub.name}</td>
                        <td className="py-2.5 px-3 font-mono text-teal-900 font-semibold">{sub.code}</td>
                        <td className="py-2.5 px-3">
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                            {sub.paper_type || 'Core'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">{sub.class_name || '—'}</td>
                        <td className="py-2.5 px-3 font-bold text-slate-700">{sub.periods} periods</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
