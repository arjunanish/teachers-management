import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  BookOpen,
  Briefcase,
  Building2,
  Calendar,
  Camera,
  Check,
  Clock,
  Droplets,
  Edit3,
  Eye,
  EyeOff,
  FileBadge2,
  History,
  IdCard,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Phone,
  Search,
  Sparkles,
  Trash2,
  User,
  X,
} from 'lucide-react';
import subjectTeacherService from '../../api/subjectTeacher';
import { useAuth } from '../../context/AuthContext';

const BLOOD_GROUP_OPTIONS = ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

const extractProfileErrorMessage = (err, fallback) => {
  const data = err?.response?.data;
  if (!data) return fallback;
  if (typeof data === 'string') return data;
  const prioritized = data.detail || data.error || data.phone_number || data.employee_id || data.date_of_birth;
  if (prioritized) {
    return Array.isArray(prioritized) ? prioritized.join(' ') : String(prioritized);
  }
  const firstVal = Object.values(data).find((v) => v !== null && v !== undefined && String(v).trim() !== '');
  if (firstVal) {
    return Array.isArray(firstVal) ? firstVal.join(' ') : String(firstVal);
  }
  return fallback;
};

export default function SubjectTeacherProfile() {
  const { updateUser } = useAuth() || {};
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState({ type: '', text: '' });

  // Edit mode state for allowed contact/academic fields (Email & Username remain locked)
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({
    first_name: '',
    last_name: '',
    phone_number: '',
    employee_id: '',
    date_of_birth: '',
    blood_group: '',
    qualification: '',
    specialization: '',
    designation: '',
    office_location: '',
    certificates: '',
    bio: '',
  });

  // Password Change State
  const [pwdForm, setPwdForm] = useState({
    old_password: '',
    new_password: '',
    confirm_password: '',
  });
  const [showPwd, setShowPwd] = useState({ old: false, next: false, confirm: false });
  const [pwdSaving, setPwdSaving] = useState(false);
  const [pwdFeedback, setPwdFeedback] = useState({ type: '', text: '' });

  // Teaching assignment filters
  const [subjectTab, setSubjectTab] = useState('current'); // 'current' | 'historical' | 'all'
  const [filterAcademicYear, setFilterAcademicYear] = useState('ALL');
  const [filterYear, setFilterYear] = useState('ALL');
  const [filterSemester, setFilterSemester] = useState('ALL');
  const [subjectSearch, setSubjectSearch] = useState('');

  const fileInputRef = useRef(null);

  const populateForm = (data) => {
    const u = data?.user || {};
    setForm({
      first_name: data?.first_name ?? u.first_name ?? '',
      last_name: data?.last_name ?? u.last_name ?? '',
      phone_number: data?.phone_number ?? u.phone_number ?? '',
      employee_id: data?.employee_id ?? '',
      date_of_birth: data?.date_of_birth ?? '',
      blood_group: data?.blood_group ?? '',
      qualification: data?.qualification ?? '',
      specialization: data?.specialization ?? '',
      designation: data?.designation ?? '',
      office_location: data?.office_location ?? '',
      certificates: data?.certificates ?? '',
      bio: data?.bio ?? '',
    });
  };

  const loadProfile = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const data = await subjectTeacherService.getMyProfile();
      setProfile(data);
      populateForm(data);
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to load teacher profile.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  const syncSessionProfile = useCallback((updated) => {
    if (!updated) return;
    updateUser?.({
      first_name: updated.first_name ?? '',
      last_name: updated.last_name ?? '',
      full_name: updated.full_name || `${updated.first_name || ''} ${updated.last_name || ''}`.trim(),
      phone_number: updated.phone_number ?? '',
      profile_picture: updated.profile_picture ?? null,
    });
    window.dispatchEvent(new CustomEvent('faculty-profile-updated', { detail: updated }));
  }, [updateUser]);

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    try {
      setSaving(true);
      setFeedback({ type: '', text: '' });
      const payload = {
        ...form,
        first_name: String(form.first_name || '').trim(),
        last_name: String(form.last_name || '').trim(),
      };
      const updated = await subjectTeacherService.updateMyProfile(payload);
      setProfile(updated);
      populateForm(updated);
      syncSessionProfile(updated);
      setEditing(false);
      setFeedback({ type: 'success', text: 'Profile updated successfully.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: extractProfileErrorMessage(err, 'Failed to save profile changes.'),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPwdFeedback({ type: '', text: '' });

    if (!pwdForm.old_password || !pwdForm.new_password) {
      setPwdFeedback({ type: 'error', text: 'Current password and new password are required.' });
      return;
    }
    if (pwdForm.new_password.length < 8) {
      setPwdFeedback({ type: 'error', text: 'New password must be at least 8 characters long.' });
      return;
    }
    if (pwdForm.new_password !== pwdForm.confirm_password) {
      setPwdFeedback({ type: 'error', text: 'New password and confirm password do not match.' });
      return;
    }

    try {
      setPwdSaving(true);
      const res = await subjectTeacherService.changePassword(pwdForm);
      setPwdForm({ old_password: '', new_password: '', confirm_password: '' });
      setPwdFeedback({ type: 'success', text: res?.message || 'Password updated successfully.' });
    } catch (err) {
      const data = err?.response?.data;
      const raw = data?.detail || data?.error || 'Failed to update password.';
      setPwdFeedback({
        type: 'error',
        text: Array.isArray(raw) ? raw.join(' ') : String(raw),
      });
    } finally {
      setPwdSaving(false);
    }
  };

  const handlePhotoUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setSaving(true);
      setFeedback({ type: '', text: '' });
      const fd = new FormData();
      fd.append('profile_picture', file);
      const updated = await subjectTeacherService.updateMyProfile(fd);
      setProfile(updated);
      syncSessionProfile(updated);
      setFeedback({ type: 'success', text: 'Profile photo updated.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err?.response?.data?.detail || 'Failed to upload profile photo.',
      });
    } finally {
      setSaving(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRemovePhoto = async () => {
    try {
      setSaving(true);
      setFeedback({ type: '', text: '' });
      const updated = await subjectTeacherService.updateMyProfile({ profile_picture: null });
      setProfile(updated);
      syncSessionProfile(updated);
      setFeedback({ type: 'success', text: 'Profile photo removed.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err?.response?.data?.detail || 'Failed to remove profile photo.',
      });
    } finally {
      setSaving(false);
    }
  };

  const currentSubjects = useMemo(
    () => (Array.isArray(profile?.current_subjects) ? profile.current_subjects : []),
    [profile]
  );
  const historicalSubjects = useMemo(
    () => (Array.isArray(profile?.historical_subjects) ? profile.historical_subjects : []),
    [profile]
  );
  const allSubjects = useMemo(
    () => (Array.isArray(profile?.assigned_subjects) ? profile.assigned_subjects : []),
    [profile]
  );

  const tabSubjects = useMemo(() => {
    if (subjectTab === 'current') return currentSubjects;
    if (subjectTab === 'historical') return historicalSubjects;
    return allSubjects;
  }, [subjectTab, currentSubjects, historicalSubjects, allSubjects]);

  const filterOptions = useMemo(() => {
    const aySet = new Set();
    const yrSet = new Set();
    const semSet = new Set();
    allSubjects.forEach((s) => {
      if (s.academic_year) aySet.add(s.academic_year);
      if (s.year_number) yrSet.add(Number(s.year_number));
      if (s.semester_number) semSet.add(Number(s.semester_number));
    });
    return {
      academicYears: Array.from(aySet).sort().reverse(),
      years: Array.from(yrSet).sort((a, b) => a - b),
      semesters: Array.from(semSet).sort((a, b) => a - b),
    };
  }, [allSubjects]);

  const filteredSubjects = useMemo(() => {
    const q = subjectSearch.trim().toLowerCase();
    return tabSubjects.filter((s) => {
      if (filterAcademicYear !== 'ALL' && s.academic_year !== filterAcademicYear) return false;
      if (filterYear !== 'ALL' && Number(s.year_number) !== Number(filterYear)) return false;
      if (filterSemester !== 'ALL' && Number(s.semester_number) !== Number(filterSemester)) return false;
      if (q) {
        const hay = `${s.name || ''} ${s.code || ''} ${s.class_name || ''} ${s.course_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tabSubjects, filterAcademicYear, filterYear, filterSemester, subjectSearch]);

  if (loading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
        <span className="text-xs font-semibold">Loading faculty profile...</span>
      </div>
    );
  }

  if (error && !profile) {
    return (
      <div className="bg-white rounded-xl border border-rose-200 p-6 text-center space-y-3 max-w-md mx-auto my-8">
        <p className="text-xs font-bold text-rose-700">{error}</p>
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

  const userObj = profile?.user || {};
  const isHodFacultyMode = (profile?.role || userObj.role) === 'HOD';
  const usernameVal = profile?.username ?? userObj.username ?? '—';
  const fullName =
    profile?.full_name ||
    `${profile?.first_name ?? userObj.first_name ?? ''} ${profile?.last_name ?? userObj.last_name ?? ''}`.trim() ||
    userObj.username ||
    'Faculty Member';
  const email = profile?.email ?? userObj.email ?? '—';
  const phone = profile?.phone_number ?? userObj.phone_number ?? '—';
  const deptName = profile?.department_name || profile?.department?.name || '—';
  const workingHours = profile?.working_hours || {};
  const leaveSummary = profile?.leave_summary || {};
  const ctClasses = Array.isArray(profile?.class_teacher_classes) ? profile.class_teacher_classes : [];
  const initials = fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('') || 'FT';

  return (
    <div className="space-y-4 text-slate-800 max-w-6xl mx-auto">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div className="relative shrink-0">
              {profile?.profile_picture ? (
                <img
                  src={profile.profile_picture}
                  alt={fullName}
                  className="w-20 h-20 rounded-2xl object-cover border-2 border-[#085447]/20"
                />
              ) : (
                <div className="w-20 h-20 rounded-2xl bg-[#085447]/10 border-2 border-[#085447]/20 text-[#085447] flex items-center justify-center text-xl font-bold">
                  {initials}
                </div>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handlePhotoUpload}
                className="hidden"
              />
              <button
                type="button"
                disabled={saving}
                onClick={() => fileInputRef.current?.click()}
                title="Upload profile photo"
                className="absolute -bottom-1.5 -right-1.5 w-7 h-7 rounded-full bg-[#085447] text-white flex items-center justify-center shadow hover:bg-[#064238] cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold text-slate-900 truncate">{fullName}</h1>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#085447]/10 text-[#085447] border border-[#085447]/20">
                  {profile?.designation || (isHodFacultyMode ? 'HOD · Faculty Teaching Mode' : 'Subject Teacher')}
                </span>
                {isHodFacultyMode && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                    HOD Faculty Mode
                  </span>
                )}
                {profile?.is_class_teacher && ctClasses.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                    Class Teacher · {ctClasses.map((c) => c.name).join(', ')}
                  </span>
                )}
              </div>
              <p className="text-xs font-medium text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="inline-flex items-center gap-1">
                  <Building2 className="w-3.5 h-3.5 text-slate-400" />
                  {deptName}
                </span>
                {profile?.employee_id && (
                  <span className="inline-flex items-center gap-1 font-mono text-slate-600">
                    <IdCard className="w-3.5 h-3.5 text-slate-400" />
                    {profile.employee_id}
                  </span>
                )}
                {profile?.academic_year && (
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    AY {profile.academic_year}
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {profile?.profile_picture && (
              <button
                type="button"
                disabled={saving}
                onClick={handleRemovePhoto}
                className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> Remove Photo
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (editing) populateForm(profile);
                setEditing((v) => !v);
              }}
              className="px-3.5 py-1.5 rounded-lg bg-[#085447] hover:bg-[#064238] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              {editing ? (
                <>
                  <X className="w-3.5 h-3.5" /> Cancel
                </>
              ) : (
                <>
                  <Edit3 className="w-3.5 h-3.5" /> Edit Profile
                </>
              )}
            </button>
          </div>
        </div>

        {feedback.text && (
          <div
            className={`mt-3 px-3 py-2 rounded-lg text-xs font-semibold flex items-center justify-between ${
              feedback.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-rose-50 text-rose-800 border border-rose-200'
            }`}
          >
            <span>{feedback.text}</span>
            <button type="button" onClick={() => setFeedback({ type: '', text: '' })} className="cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Summary KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200/90 p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Current Subjects
            </span>
            <BookOpen className="w-4 h-4 text-[#085447]" />
          </div>
          <p className="text-xl font-bold text-slate-900 mt-1">{currentSubjects.length}</p>
          <p className="text-[11px] text-slate-500">Active teaching allocations</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/90 p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Past Assignments
            </span>
            <History className="w-4 h-4 text-slate-500" />
          </div>
          <p className="text-xl font-bold text-slate-900 mt-1">{historicalSubjects.length}</p>
          <p className="text-[11px] text-slate-500">Previous / completed terms</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/90 p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Weekly Workload
            </span>
            <Clock className="w-4 h-4 text-indigo-600" />
          </div>
          <p className="text-xl font-bold text-slate-900 mt-1">
            {workingHours.total_weekly_hours ?? 0} hrs
          </p>
          <p className="text-[11px] text-slate-500">
            {workingHours.total_weekly_periods ?? 0} scheduled periods / week
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/90 p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Leave Summary
            </span>
            <Briefcase className="w-4 h-4 text-amber-600" />
          </div>
          <p className="text-xl font-bold text-slate-900 mt-1">
            {leaveSummary.approved_days ?? leaveSummary.total_days_taken ?? 0} days
          </p>
          <p className="text-[11px] text-slate-500">
            {leaveSummary.pending_count ?? 0} pending leave request(s)
          </p>
        </div>
      </div>

      {/* Contact & Academic Information */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs">
        <h2 className="text-sm font-bold text-slate-900 mb-3 flex items-center gap-2">
          <User className="w-4 h-4 text-[#085447]" />
          Personal & Academic Profile
        </h2>

        {editing ? (
          <form onSubmit={handleSaveProfile} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">First Name</label>
              <input
                type="text"
                value={form.first_name}
                onChange={(e) => setForm((f) => ({ ...f, first_name: e.target.value }))}
                required
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#085447]/30"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Last Name</label>
              <input
                type="text"
                value={form.last_name}
                onChange={(e) => setForm((f) => ({ ...f, last_name: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#085447]/30"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Phone Number</label>
              <input
                type="text"
                value={form.phone_number}
                onChange={(e) => setForm((f) => ({ ...f, phone_number: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#085447]/30"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1 flex items-center gap-1">
                <Lock className="w-3 h-3 text-slate-400" /> Email Address (Locked)
              </label>
              <input
                type="email"
                value={email}
                disabled
                className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-100 text-slate-500 text-xs cursor-not-allowed"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1 flex items-center gap-1">
                <Lock className="w-3 h-3 text-slate-400" /> Username (Locked)
              </label>
              <input
                type="text"
                value={usernameVal}
                disabled
                className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-100 text-slate-500 text-xs cursor-not-allowed"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Employee / Faculty ID</label>
              <input
                type="text"
                value={form.employee_id}
                onChange={(e) => setForm((f) => ({ ...f, employee_id: e.target.value }))}
                placeholder="e.g. FAC-104"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#085447]/30"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Date of Birth</label>
              <input
                type="date"
                value={form.date_of_birth}
                onChange={(e) => setForm((f) => ({ ...f, date_of_birth: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#085447]/30"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Blood Group</label>
              <select
                value={form.blood_group}
                onChange={(e) => setForm((f) => ({ ...f, blood_group: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-[#085447]/30"
              >
                <option value="">Select Blood Group</option>
                {BLOOD_GROUP_OPTIONS.filter(Boolean).map((bg) => (
                  <option key={bg} value={bg}>
                    {bg}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Designation</label>
              <input
                type="text"
                value={form.designation}
                onChange={(e) => setForm((f) => ({ ...f, designation: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#085447]/30"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Qualification</label>
              <input
                type="text"
                value={form.qualification}
                onChange={(e) => setForm((f) => ({ ...f, qualification: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#085447]/30"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Specialization</label>
              <input
                type="text"
                value={form.specialization}
                onChange={(e) => setForm((f) => ({ ...f, specialization: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#085447]/30"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Office / Cabin</label>
              <input
                type="text"
                value={form.office_location}
                onChange={(e) => setForm((f) => ({ ...f, office_location: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#085447]/30"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Certificates &amp; Credentials</label>
              <textarea
                rows={2}
                placeholder="e.g. UGC NET, NPTEL Cloud Computing, PhD Fellowship"
                value={form.certificates}
                onChange={(e) => setForm((f) => ({ ...f, certificates: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#085447]/30"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Bio / Teaching Summary</label>
              <textarea
                rows={2}
                placeholder="Brief academic bio and teaching interests..."
                value={form.bio}
                onChange={(e) => setForm((f) => ({ ...f, bio: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#085447]/30"
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-3 flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  populateForm(profile);
                  setEditing(false);
                }}
                className="px-3.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 rounded-lg bg-[#085447] hover:bg-[#064238] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                Save Changes
              </button>
            </div>
          </form>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-100 flex items-start gap-2.5">
              <Lock className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase text-slate-400">Username (Locked)</p>
                <p className="font-semibold text-slate-800 truncate">{usernameVal}</p>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-100 flex items-start gap-2.5">
              <Mail className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase text-slate-400">Email (Locked)</p>
                <p className="font-semibold text-slate-800 truncate">{email}</p>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-100 flex items-start gap-2.5">
              <Phone className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase text-slate-400">Phone</p>
                <p className="font-semibold text-slate-800">{phone || '—'}</p>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-100 flex items-start gap-2.5">
              <IdCard className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase text-slate-400">Employee / Faculty ID</p>
                <p className="font-semibold text-slate-800 font-mono">{profile?.employee_id || '—'}</p>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-100 flex items-start gap-2.5">
              <Calendar className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase text-slate-400">Date of Birth</p>
                <p className="font-semibold text-slate-800">{profile?.date_of_birth || '—'}</p>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-100 flex items-start gap-2.5">
              <Droplets className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase text-slate-400">Blood Group</p>
                <p className="font-semibold text-slate-800">{profile?.blood_group || '—'}</p>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-100 flex items-start gap-2.5">
              <Award className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase text-slate-400">Qualification</p>
                <p className="font-semibold text-slate-800">{profile?.qualification || '—'}</p>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-100 flex items-start gap-2.5">
              <Sparkles className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase text-slate-400">Specialization</p>
                <p className="font-semibold text-slate-800">{profile?.specialization || '—'}</p>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-100 flex items-start gap-2.5">
              <MapPin className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase text-slate-400">Office Location</p>
                <p className="font-semibold text-slate-800">{profile?.office_location || '—'}</p>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-100 flex items-start gap-2.5">
              <Calendar className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase text-slate-400">Joining Date</p>
                <p className="font-semibold text-slate-800">{profile?.joining_date || '—'}</p>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-100 flex items-start gap-2.5 sm:col-span-2">
              <FileBadge2 className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase text-slate-400">Certificates &amp; Credentials</p>
                <p className="font-semibold text-slate-800 whitespace-pre-line">{profile?.certificates || '—'}</p>
              </div>
            </div>
            {profile?.bio && (
              <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-100 sm:col-span-2 lg:col-span-3">
                <p className="text-[10px] font-bold uppercase text-slate-400 mb-1">Bio</p>
                <p className="font-medium text-slate-700 whitespace-pre-line">{profile.bio}</p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Security & Change Password */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#085447]" />
              Account Security &amp; Password
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Update your login password. Your email and username remain locked for account integrity.
            </p>
          </div>
        </div>

        {pwdFeedback.text && (
          <div
            className={`px-3 py-2 rounded-lg text-xs font-semibold flex items-center justify-between ${
              pwdFeedback.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-rose-50 text-rose-800 border border-rose-200'
            }`}
          >
            <span>{pwdFeedback.text}</span>
            <button type="button" onClick={() => setPwdFeedback({ type: '', text: '' })} className="cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <form onSubmit={handleChangePassword} className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Current Password</label>
            <div className="relative">
              <input
                type={showPwd.old ? 'text' : 'password'}
                required
                value={pwdForm.old_password}
                onChange={(e) => setPwdForm((p) => ({ ...p, old_password: e.target.value }))}
                placeholder="Enter current password"
                className="w-full px-3 py-2 pr-8 rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-[#085447]/30"
              />
              <button
                type="button"
                onClick={() => setShowPwd((s) => ({ ...s, old: !s.old }))}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                {showPwd.old ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">New Password</label>
            <div className="relative">
              <input
                type={showPwd.next ? 'text' : 'password'}
                required
                minLength={8}
                value={pwdForm.new_password}
                onChange={(e) => setPwdForm((p) => ({ ...p, new_password: e.target.value }))}
                placeholder="Minimum 8 characters"
                className="w-full px-3 py-2 pr-8 rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-[#085447]/30"
              />
              <button
                type="button"
                onClick={() => setShowPwd((s) => ({ ...s, next: !s.next }))}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                {showPwd.next ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Confirm New Password</label>
            <div className="relative">
              <input
                type={showPwd.confirm ? 'text' : 'password'}
                required
                minLength={8}
                value={pwdForm.confirm_password}
                onChange={(e) => setPwdForm((p) => ({ ...p, confirm_password: e.target.value }))}
                placeholder="Re-enter new password"
                className="w-full px-3 py-2 pr-8 rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-[#085447]/30"
              />
              <button
                type="button"
                onClick={() => setShowPwd((s) => ({ ...s, confirm: !s.confirm }))}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                {showPwd.confirm ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          <div className="sm:col-span-3 flex justify-end">
            <button
              type="submit"
              disabled={pwdSaving}
              className="px-4 py-2 rounded-lg bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {pwdSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
              <span>Update Password</span>
            </button>
          </div>
        </form>
      </div>

      {/* Subjects Taught (Current Semester vs Historical / Completed Semesters) */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[#085447]" />
              Subjects & Teaching History
            </h2>
            <p className="text-[11px] text-slate-500">
              Current active semester allocations and completed/previous semester records grouped by Year, Semester, and Batch.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setSubjectTab('current')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                subjectTab === 'current'
                  ? 'bg-white text-[#085447] shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Current Semester ({currentSubjects.length})
            </button>
            <button
              type="button"
              onClick={() => setSubjectTab('historical')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                subjectTab === 'historical'
                  ? 'bg-white text-[#085447] shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Previous / Completed ({historicalSubjects.length})
            </button>
            <button
              type="button"
              onClick={() => setSubjectTab('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                subjectTab === 'all'
                  ? 'bg-white text-[#085447] shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All ({allSubjects.length})
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={subjectSearch}
              onChange={(e) => setSubjectSearch(e.target.value)}
              placeholder="Search subject, code, or class..."
              className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-[#085447]/25"
            />
          </div>

          <select
            value={filterAcademicYear}
            onChange={(e) => setFilterAcademicYear(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-medium bg-white"
          >
            <option value="ALL">All Academic Years</option>
            {filterOptions.academicYears.map((ay) => (
              <option key={ay} value={ay}>
                AY {ay}
              </option>
            ))}
          </select>

          <select
            value={filterYear}
            onChange={(e) => setFilterYear(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-medium bg-white"
          >
            <option value="ALL">All Years</option>
            {filterOptions.years.map((yr) => (
              <option key={yr} value={yr}>
                Year {yr}
              </option>
            ))}
          </select>

          <select
            value={filterSemester}
            onChange={(e) => setFilterSemester(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-medium bg-white"
          >
            <option value="ALL">All Semesters</option>
            {filterOptions.semesters.map((sem) => (
              <option key={sem} value={sem}>
                Semester {sem}
              </option>
            ))}
          </select>
        </div>

        {filteredSubjects.length === 0 ? (
          <div className="py-10 text-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60">
            <p className="text-xs font-semibold text-slate-500">
              {subjectTab === 'historical'
                ? 'No previous or completed semester subject assignments found.'
                : 'No subject allocations match the selected filters.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredSubjects.map((sub, idx) => (
              <div
                key={sub.assignment_id || `${sub.id}-${idx}`}
                className={`rounded-xl border p-3.5 flex flex-col justify-between gap-2.5 ${
                  sub.is_current
                    ? 'border-emerald-200/80 bg-emerald-50/20'
                    : 'border-slate-200 bg-slate-50/50'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 font-mono text-[10px] font-bold text-slate-700">
                      {sub.code || 'SUB'}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                        sub.is_current
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                    >
                      {sub.is_current ? 'Current Semester' : 'Completed / Past'}
                    </span>
                  </div>
                  <h3 className="text-xs font-bold text-slate-900 leading-snug">{sub.name}</h3>
                  <p className="text-[11px] font-medium text-slate-600">{sub.class_name || 'Assigned Batch'}</p>
                </div>

                <div className="pt-2 border-t border-slate-200/70 flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
                  {sub.year_display && (
                    <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700">
                      {sub.year_display}
                    </span>
                  )}
                  {sub.semester_number && (
                    <span className="px-2 py-0.5 rounded bg-teal-50 text-teal-800">
                      S{sub.semester_number}
                    </span>
                  )}
                  {sub.academic_year && (
                    <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                      {sub.academic_year}
                    </span>
                  )}
                  <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                    {sub.credits ?? 4} Cr · {sub.paper_type || 'Core'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
