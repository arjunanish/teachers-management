import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Award,
  BookOpen,
  Building2,
  Calendar,
  Droplets,
  FileBadge2,
  IdCard,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Phone,
  Sparkles,
  User,
  ArrowLeftRight,
} from 'lucide-react';
import { subjectTeacherService } from '../../api/subjectTeacher';

export default function HodProfile() {
  const navigate = useNavigate();
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadProfile = async () => {
    try {
      setLoading(true);
      setError('');
      const data = await subjectTeacherService.getMyProfile();
      setProfile(data);
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to load HOD profile.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProfile();
  }, []);

  if (loading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
        <span className="text-xs font-semibold">Loading HOD profile...</span>
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="bg-white rounded-2xl border border-rose-200 p-6 text-center space-y-3 max-w-md mx-auto my-8">
        <p className="text-xs font-bold text-rose-700">{error || 'Profile unavailable.'}</p>
        <button
          type="button"
          onClick={loadProfile}
          className="px-4 py-1.5 rounded-lg bg-[#085447] text-white text-xs font-semibold cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const fullName =
    profile.full_name ||
    `${profile.first_name || ''} ${profile.last_name || ''}`.trim() ||
    profile.username ||
    'Head of Department';
  const initials =
    fullName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('') || 'HD';
  const assignedSubjects = Array.isArray(profile.assigned_subjects) ? profile.assigned_subjects : [];

  const handleSwitchToFacultyProfile = () => {
    sessionStorage.setItem('role_choice_confirmed', 'true');
    sessionStorage.setItem('hod_active_mode', 'FACULTY');
    navigate('/subject-teacher/profile');
  };

  return (
    <div className="space-y-5 max-w-5xl mx-auto pb-12 text-slate-800">
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          {profile.profile_picture ? (
            <img
              src={profile.profile_picture}
              alt={fullName}
              className="w-16 h-16 rounded-2xl object-cover border-2 border-[#085447]/20 shrink-0"
            />
          ) : (
            <div className="w-16 h-16 rounded-2xl bg-[#085447]/10 border-2 border-[#085447]/20 text-[#085447] flex items-center justify-center text-lg font-black shrink-0">
              {initials}
            </div>
          )}

          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-black text-slate-900 truncate">{fullName}</h1>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#085447]/10 text-[#085447] border border-[#085447]/20">
                Head of Department
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                <Lock className="w-2.5 h-2.5" /> Read-Only in HOD Mode
              </span>
            </div>
            <p className="text-xs text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1">
                <Building2 className="w-3.5 h-3.5 text-slate-400" />
                {profile.department_name || 'Department'}
                {profile.department_code ? ` (${profile.department_code})` : ''}
              </span>
              {profile.employee_id && (
                <span className="inline-flex items-center gap-1 font-mono text-slate-700">
                  <IdCard className="w-3.5 h-3.5 text-slate-400" />
                  {profile.employee_id}
                </span>
              )}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleSwitchToFacultyProfile}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-teal-50 hover:bg-teal-100 text-[#085447] border border-teal-200 text-xs font-bold transition cursor-pointer shrink-0 self-start sm:self-auto"
        >
          <ArrowLeftRight className="w-3.5 h-3.5" />
          <span>Edit in Faculty Mode</span>
        </button>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <User className="w-4 h-4 text-[#085447]" />
            Personal &amp; Academic Details
          </h2>
          <span className="text-[11px] text-slate-400 font-medium">
            Switch to Faculty Mode to edit details or change password
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-start gap-2.5">
            <User className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase text-slate-400">Username</p>
              <p className="font-semibold text-slate-800 truncate">{profile.username || '—'}</p>
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-start gap-2.5">
            <Mail className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase text-slate-400">Email</p>
              <p className="font-semibold text-slate-800 truncate">{profile.email || '—'}</p>
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-start gap-2.5">
            <Phone className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase text-slate-400">Phone Number</p>
              <p className="font-semibold text-slate-800">{profile.phone_number || '—'}</p>
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-start gap-2.5">
            <IdCard className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase text-slate-400">Employee / Faculty ID</p>
              <p className="font-semibold text-slate-800 font-mono">{profile.employee_id || '—'}</p>
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-start gap-2.5">
            <Calendar className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase text-slate-400">Date of Birth</p>
              <p className="font-semibold text-slate-800">{profile.date_of_birth || '—'}</p>
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-start gap-2.5">
            <Droplets className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase text-slate-400">Blood Group</p>
              <p className="font-semibold text-slate-800">{profile.blood_group || '—'}</p>
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-start gap-2.5">
            <Award className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase text-slate-400">Qualification</p>
              <p className="font-semibold text-slate-800">{profile.qualification || '—'}</p>
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-start gap-2.5">
            <Sparkles className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase text-slate-400">Specialization</p>
              <p className="font-semibold text-slate-800">{profile.specialization || '—'}</p>
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-start gap-2.5">
            <MapPin className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase text-slate-400">Office Location</p>
              <p className="font-semibold text-slate-800">{profile.office_location || '—'}</p>
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-start gap-2.5 sm:col-span-2 lg:col-span-3">
            <FileBadge2 className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase text-slate-400">Certificates &amp; Credentials</p>
              <p className="font-semibold text-slate-800 whitespace-pre-line">{profile.certificates || '—'}</p>
            </div>
          </div>
          {profile.bio && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 sm:col-span-2 lg:col-span-3">
              <p className="text-[10px] font-bold uppercase text-slate-400 mb-1">Faculty Bio</p>
              <p className="font-medium text-slate-700 whitespace-pre-line">{profile.bio}</p>
            </div>
          )}
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-3">
        <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-[#085447]" />
          Assigned Teaching Subjects ({assignedSubjects.length})
        </h2>
        {assignedSubjects.length === 0 ? (
          <p className="text-xs text-slate-500">No teaching subjects assigned currently.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {assignedSubjects.map((sub, idx) => (
              <div key={sub.assignment_id || idx} className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold text-[#085447]">{sub.code}</span>
                  <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-bold text-slate-600">
                    {sub.paper_type || 'CORE'}
                  </span>
                </div>
                <p className="font-bold text-slate-900">{sub.name}</p>
                <p className="text-[11px] text-slate-500">{sub.class_name}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
