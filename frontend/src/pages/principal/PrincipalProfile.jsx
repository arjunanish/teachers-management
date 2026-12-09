import React, { useState, useEffect, useCallback } from 'react';
import {
  User,
  Mail,
  Phone,
  Briefcase,
  Award,
  Droplets,
  Calendar,
  MapPin,
  IdCard,
  Clock,
  KeyRound,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  Edit3,
  Save,
  X,
  Loader2,
  ShieldCheck,
  Lock,
} from 'lucide-react';
import { principalService } from '../../api/principalService';
import { useAuth } from '../../context/AuthContext';

const BLOOD_GROUP_OPTIONS = ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

const toFormState = (data) => ({
  first_name: data?.first_name ?? '',
  last_name: data?.last_name ?? '',
  phone_number: data?.phone_number ?? '',
  employee_id: data?.employee_id ?? '',
  designation: data?.designation ?? '',
  qualification: data?.qualification ?? data?.qualifications ?? '',
  specialization: data?.specialization ?? '',
  experience_years:
    data?.experience_years !== null && data?.experience_years !== undefined
      ? String(data.experience_years)
      : '',
  blood_group: data?.blood_group ?? '',
  date_of_birth: data?.date_of_birth ?? '',
  joining_date: data?.joining_date ?? '',
  office_location: data?.office_location ?? '',
  bio: data?.bio ?? '',
});

export default function PrincipalProfile() {
  const { updateUser } = useAuth();

  const [profile, setProfile] = useState(null);
  const [form, setForm] = useState(toFormState(null));
  const [editing, setEditing] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState({ type: '', text: '' });

  // Change Password Form
  const [pwdForm, setPwdForm] = useState({
    old_password: '',
    new_password: '',
    confirm_password: '',
  });
  const [showPwd, setShowPwd] = useState({ old: false, next: false, confirm: false });
  const [pwdSaving, setPwdSaving] = useState(false);
  const [pwdFeedback, setPwdFeedback] = useState({ type: '', text: '' });

  const loadProfile = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const data = await principalService.getPrincipalProfile();
      setProfile(data);
      setForm(toFormState(data));
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to load Principal profile from PostgreSQL.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setFeedback({ type: '', text: '' });
    try {
      setSaving(true);
      const payload = {
        first_name: form.first_name.trim(),
        last_name: form.last_name.trim(),
        phone_number: form.phone_number.trim(),
        employee_id: form.employee_id.trim(),
        designation: form.designation.trim(),
        qualification: form.qualification.trim(),
        qualifications: form.qualification.trim(),
        specialization: form.specialization.trim(),
        experience_years: form.experience_years === '' ? null : Number(form.experience_years),
        blood_group: form.blood_group,
        date_of_birth: form.date_of_birth || null,
        joining_date: form.joining_date || null,
        office_location: form.office_location.trim(),
        bio: form.bio.trim(),
      };
      const updated = await principalService.updatePrincipalProfile(payload);
      setProfile(updated);
      setForm(toFormState(updated));
      setEditing(false);
      if (typeof updateUser === 'function') {
        updateUser({
          first_name: updated.first_name,
          last_name: updated.last_name,
          phone_number: updated.phone_number,
        });
      }
      setFeedback({ type: 'success', text: 'Profile updated cleanly in PostgreSQL.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err?.response?.data?.detail || 'Failed to save profile changes.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPwdFeedback({ type: '', text: '' });

    if (!pwdForm.old_password || !pwdForm.new_password || !pwdForm.confirm_password) {
      setPwdFeedback({ type: 'error', text: 'All password fields are required.' });
      return;
    }
    if (pwdForm.new_password !== pwdForm.confirm_password) {
      setPwdFeedback({ type: 'error', text: 'New password and confirm password do not match.' });
      return;
    }

    try {
      setPwdSaving(true);
      const res = await principalService.changePassword({
        old_password: pwdForm.old_password,
        new_password: pwdForm.new_password,
        confirm_password: pwdForm.confirm_password,
      });
      setPwdForm({ old_password: '', new_password: '', confirm_password: '' });
      setPwdFeedback({
        type: 'success',
        text: res?.message || 'Password updated successfully.',
      });
    } catch (err) {
      const errDetail =
        err?.response?.data?.detail ||
        (Array.isArray(err?.response?.data?.error)
          ? err.response.data.error[0]
          : err?.response?.data?.error) ||
        'Failed to update password.';
      setPwdFeedback({ type: 'error', text: errDetail });
    } finally {
      setPwdSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto bg-white rounded-2xl border border-slate-200 p-12 flex items-center justify-center gap-2.5 text-xs font-semibold text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
        <span>Loading Principal profile...</span>
      </div>
    );
  }

  const initials = profile?.first_name
    ? `${profile.first_name[0]}${profile.last_name ? profile.last_name[0] : ''}`.toUpperCase()
    : (profile?.username || 'PR').slice(0, 2).toUpperCase();

  return (
    <div className="max-w-5xl mx-auto space-y-4 pb-10 animate-fadeIn">
      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Top Identity Summary Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-16 h-16 rounded-2xl bg-[#085447] text-white font-black text-xl flex items-center justify-center shrink-0 shadow-xs">
            {initials}
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-black text-slate-900 truncate">
                {profile?.full_name || profile?.username}
              </h1>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-teal-50 text-[#085447] border border-teal-200 text-[10.5px] font-bold uppercase tracking-wider">
                <ShieldCheck className="w-3 h-3" />
                <span>College Principal</span>
              </span>
              {profile?.blood_group && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[10.5px] font-bold">
                  <Droplets className="w-3 h-3" />
                  <span>{profile.blood_group}</span>
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 font-medium truncate">
              {profile?.designation || 'Principal'}
              {profile?.qualification ? ` · ${profile.qualification}` : ''}
            </p>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <Mail className="w-3.5 h-3.5 text-slate-400" />
                <span>{profile?.email}</span>
              </span>
              {profile?.phone_number && (
                <span className="inline-flex items-center gap-1">
                  <Phone className="w-3.5 h-3.5 text-slate-400" />
                  <span>{profile.phone_number}</span>
                </span>
              )}
            </div>
          </div>
        </div>

        {!editing ? (
          <button
            type="button"
            onClick={() => {
              setForm(toFormState(profile));
              setFeedback({ type: '', text: '' });
              setEditing(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold shadow-2xs transition cursor-pointer self-start sm:self-center shrink-0"
          >
            <Edit3 className="w-3.5 h-3.5" />
            <span>Edit Profile</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setForm(toFormState(profile));
              setEditing(false);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer self-start sm:self-center shrink-0"
          >
            <X className="w-3.5 h-3.5" />
            <span>Cancel Editing</span>
          </button>
        )}
      </div>

      {feedback.text && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-bold flex items-center justify-between ${
            feedback.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{feedback.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setFeedback({ type: '', text: '' })}
            className="p-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Profile Details Form (2 columns wide) */}
        <form
          onSubmit={handleSaveProfile}
          className="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-5 space-y-4 text-xs"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-black text-slate-900">
                Personal, Contact &amp; Academic Profile
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Institutional email and username are locked for audit integrity.
              </p>
            </div>
            {editing && (
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold shadow-xs cursor-pointer disabled:opacity-60"
              >
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>Save Changes</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="flex items-center gap-1.5 font-bold text-slate-600 mb-1">
                <User className="w-3.5 h-3.5 text-slate-400" />
                <span>First Name</span>
              </label>
              <input
                type="text"
                disabled={!editing}
                value={form.first_name}
                onChange={(e) => setForm((p) => ({ ...p, first_name: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 disabled:text-slate-700 font-semibold outline-none focus:bg-white focus:border-[#085447]"
              />
            </div>

            <div>
              <label className="flex items-center gap-1.5 font-bold text-slate-600 mb-1">
                <User className="w-3.5 h-3.5 text-slate-400" />
                <span>Last Name</span>
              </label>
              <input
                type="text"
                disabled={!editing}
                value={form.last_name}
                onChange={(e) => setForm((p) => ({ ...p, last_name: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 disabled:text-slate-700 font-semibold outline-none focus:bg-white focus:border-[#085447]"
              />
            </div>

            <div>
              <label className="flex items-center gap-1.5 font-bold text-slate-600 mb-1">
                <Lock className="w-3.5 h-3.5 text-slate-400" />
                <span>Institutional Email</span>
              </label>
              <input
                type="email"
                disabled
                value={profile?.email || ''}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-100 text-slate-500 font-medium cursor-not-allowed"
              />
            </div>

            <div>
              <label className="flex items-center gap-1.5 font-bold text-slate-600 mb-1">
                <Phone className="w-3.5 h-3.5 text-slate-400" />
                <span>Phone Number</span>
              </label>
              <input
                type="text"
                disabled={!editing}
                value={form.phone_number}
                placeholder="Enter contact phone"
                onChange={(e) => setForm((p) => ({ ...p, phone_number: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 disabled:text-slate-700 font-semibold outline-none focus:bg-white focus:border-[#085447]"
              />
            </div>

            <div>
              <label className="flex items-center gap-1.5 font-bold text-slate-600 mb-1">
                <Droplets className="w-3.5 h-3.5 text-rose-500" />
                <span>Blood Group</span>
              </label>
              <select
                disabled={!editing}
                value={form.blood_group}
                onChange={(e) => setForm((p) => ({ ...p, blood_group: e.target.value }))}
                aria-label="Blood Group"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 disabled:text-slate-700 font-bold outline-none focus:bg-white focus:border-[#085447]"
              >
                <option value="">Not specified</option>
                {BLOOD_GROUP_OPTIONS.filter(Boolean).map((bg) => (
                  <option key={bg} value={bg}>
                    {bg}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="flex items-center gap-1.5 font-bold text-slate-600 mb-1">
                <Award className="w-3.5 h-3.5 text-[#085447]" />
                <span>Qualifications</span>
              </label>
              <input
                type="text"
                disabled={!editing}
                value={form.qualification}
                placeholder="e.g. Ph.D., M.Phil., MCA"
                onChange={(e) => setForm((p) => ({ ...p, qualification: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 disabled:text-slate-700 font-semibold outline-none focus:bg-white focus:border-[#085447]"
              />
            </div>

            <div>
              <label className="flex items-center gap-1.5 font-bold text-slate-600 mb-1">
                <Briefcase className="w-3.5 h-3.5 text-slate-400" />
                <span>Designation</span>
              </label>
              <input
                type="text"
                disabled={!editing}
                value={form.designation}
                placeholder="e.g. Principal & Professor"
                onChange={(e) => setForm((p) => ({ ...p, designation: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 disabled:text-slate-700 font-semibold outline-none focus:bg-white focus:border-[#085447]"
              />
            </div>

            <div>
              <label className="flex items-center gap-1.5 font-bold text-slate-600 mb-1">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                <span>Experience (Years)</span>
              </label>
              <input
                type="number"
                min="0"
                max="80"
                disabled={!editing}
                value={form.experience_years}
                placeholder="Years of experience"
                onChange={(e) => setForm((p) => ({ ...p, experience_years: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 disabled:text-slate-700 font-semibold outline-none focus:bg-white focus:border-[#085447]"
              />
            </div>

            <div>
              <label className="flex items-center gap-1.5 font-bold text-slate-600 mb-1">
                <IdCard className="w-3.5 h-3.5 text-slate-400" />
                <span>Employee ID</span>
              </label>
              <input
                type="text"
                disabled={!editing}
                value={form.employee_id}
                placeholder="Employee code"
                onChange={(e) => setForm((p) => ({ ...p, employee_id: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 disabled:text-slate-700 font-semibold outline-none focus:bg-white focus:border-[#085447]"
              />
            </div>

            <div>
              <label className="flex items-center gap-1.5 font-bold text-slate-600 mb-1">
                <Briefcase className="w-3.5 h-3.5 text-slate-400" />
                <span>Specialization</span>
              </label>
              <input
                type="text"
                disabled={!editing}
                value={form.specialization}
                placeholder="Academic specialization"
                onChange={(e) => setForm((p) => ({ ...p, specialization: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 disabled:text-slate-700 font-semibold outline-none focus:bg-white focus:border-[#085447]"
              />
            </div>

            <div>
              <label className="flex items-center gap-1.5 font-bold text-slate-600 mb-1">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                <span>Date of Birth</span>
              </label>
              <input
                type="date"
                disabled={!editing}
                value={form.date_of_birth}
                onChange={(e) => setForm((p) => ({ ...p, date_of_birth: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 disabled:text-slate-700 font-semibold outline-none focus:bg-white focus:border-[#085447]"
              />
            </div>

            <div>
              <label className="flex items-center gap-1.5 font-bold text-slate-600 mb-1">
                <MapPin className="w-3.5 h-3.5 text-slate-400" />
                <span>Office Location</span>
              </label>
              <input
                type="text"
                disabled={!editing}
                value={form.office_location}
                placeholder="e.g. Principal Chamber, Main Block"
                onChange={(e) => setForm((p) => ({ ...p, office_location: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 disabled:text-slate-700 font-semibold outline-none focus:bg-white focus:border-[#085447]"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block font-bold text-slate-600 mb-1">Bio / Notes</label>
              <textarea
                rows={3}
                disabled={!editing}
                value={form.bio}
                placeholder="Brief institutional biography or notes..."
                onChange={(e) => setForm((p) => ({ ...p, bio: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 disabled:text-slate-700 font-medium outline-none focus:bg-white focus:border-[#085447]"
              />
            </div>
          </div>
        </form>

        {/* Change Password Card */}
        <form
          onSubmit={handleChangePassword}
          className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-5 space-y-4 text-xs self-start"
        >
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#085447]" />
              <span>Change Password</span>
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Update your Principal account password securely.
            </p>
          </div>

          {pwdFeedback.text && (
            <div
              className={`p-3 rounded-xl border text-[11px] font-bold flex items-start gap-2 ${
                pwdFeedback.type === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              {pwdFeedback.type === 'error' ? (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{pwdFeedback.text}</span>
            </div>
          )}

          <div>
            <label className="block font-bold text-slate-700 mb-1">Current Password *</label>
            <div className="relative">
              <input
                type={showPwd.old ? 'text' : 'password'}
                required
                value={pwdForm.old_password}
                onChange={(e) => setPwdForm((p) => ({ ...p, old_password: e.target.value }))}
                placeholder="Enter current password"
                className="w-full pl-3 pr-9 py-2 rounded-xl border border-slate-200 bg-slate-50 font-semibold outline-none focus:bg-white focus:border-[#085447]"
              />
              <button
                type="button"
                onClick={() => setShowPwd((p) => ({ ...p, old: !p.old }))}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                {showPwd.old ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">New Password *</label>
            <div className="relative">
              <input
                type={showPwd.next ? 'text' : 'password'}
                required
                value={pwdForm.new_password}
                onChange={(e) => setPwdForm((p) => ({ ...p, new_password: e.target.value }))}
                placeholder="Enter new password"
                className="w-full pl-3 pr-9 py-2 rounded-xl border border-slate-200 bg-slate-50 font-semibold outline-none focus:bg-white focus:border-[#085447]"
              />
              <button
                type="button"
                onClick={() => setShowPwd((p) => ({ ...p, next: !p.next }))}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                {showPwd.next ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">Confirm New Password *</label>
            <div className="relative">
              <input
                type={showPwd.confirm ? 'text' : 'password'}
                required
                value={pwdForm.confirm_password}
                onChange={(e) => setPwdForm((p) => ({ ...p, confirm_password: e.target.value }))}
                placeholder="Re-enter new password"
                className="w-full pl-3 pr-9 py-2 rounded-xl border border-slate-200 bg-slate-50 font-semibold outline-none focus:bg-white focus:border-[#085447]"
              />
              <button
                type="button"
                onClick={() => setShowPwd((p) => ({ ...p, confirm: !p.confirm }))}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                {showPwd.confirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={pwdSaving}
            className="w-full py-2.5 rounded-xl bg-[#085447] hover:bg-[#064237] text-white font-bold text-xs shadow-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {pwdSaving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <KeyRound className="w-3.5 h-3.5" />
            )}
            <span>{pwdSaving ? 'Updating...' : 'Update Password'}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
