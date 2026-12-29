import { useState, useEffect, useRef, useCallback } from 'react';
import {
  Camera,
  Trash2,
  Lock,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ShieldCheck,
  Save,
  KeyRound,
  Eye,
  EyeOff,
  FileSpreadsheet,
} from 'lucide-react';
import studentService from '../../api/studentService';
import MarksResultSheet from '../../components/marks/MarksResultSheet';

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

const StudentProfile = () => {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [photoLoading, setPhotoLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [profile, setProfile] = useState(null);
  const [bloodGroup, setBloodGroup] = useState('');
  const fileInputRef = useRef(null);

  // Change Password State
  const [pwdForm, setPwdForm] = useState({
    old_password: '',
    new_password: '',
    confirm_password: '',
  });
  const [showPwd, setShowPwd] = useState({
    old: false,
    new: false,
    confirm: false,
  });
  const [pwdSaving, setPwdSaving] = useState(false);
  const [pwdError, setPwdError] = useState('');
  const [pwdSuccess, setPwdSuccess] = useState('');
  const [showMarksSheet, setShowMarksSheet] = useState(false);

  const fetchProfile = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const data = await studentService.getProfile();
      setProfile(data);
      setBloodGroup(data?.blood_group || '');
    } catch (err) {
      setError(err.response?.data?.detail || 'Unable to load student profile.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    Promise.resolve().then(() => {
      fetchProfile();
    });
  }, [fetchProfile]);

  const handleSaveBloodGroup = async (e) => {
    e.preventDefault();
    try {
      setSaving(true);
      setError('');
      setSuccessMsg('');
      const updated = await studentService.updateProfile({ blood_group: bloodGroup });
      setProfile((prev) => ({ ...prev, ...updated, blood_group: bloodGroup }));
      setSuccessMsg('Blood group updated successfully.');
    } catch (err) {
      setError(err.response?.data?.detail || 'Failed to update blood group.');
    } finally {
      setSaving(false);
    }
  };

  const handlePhotoUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      setError('Profile photo must be smaller than 3 MB.');
      return;
    }

    try {
      setPhotoLoading(true);
      setError('');
      setSuccessMsg('');
      const formData = new FormData();
      formData.append('photo', file);
      const updated = await studentService.uploadProfilePhoto(formData);
      setProfile((prev) => ({ ...prev, photo_url: updated?.photo_url || prev?.photo_url }));
      setSuccessMsg('Profile photo updated.');
    } catch (err) {
      setError(err.response?.data?.detail || 'Failed to upload profile photo.');
    } finally {
      setPhotoLoading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handlePhotoDelete = async () => {
    try {
      setPhotoLoading(true);
      setError('');
      setSuccessMsg('');
      await studentService.deleteProfilePhoto();
      setProfile((prev) => ({ ...prev, photo_url: null }));
      setSuccessMsg('Profile photo removed.');
    } catch (err) {
      setError(err.response?.data?.detail || 'Failed to remove profile photo.');
    } finally {
      setPhotoLoading(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPwdError('');
    setPwdSuccess('');

    if (!pwdForm.old_password) {
      setPwdError('Please enter your current password.');
      return;
    }
    if (!pwdForm.new_password || pwdForm.new_password.length < 6) {
      setPwdError('New password must be at least 6 characters long.');
      return;
    }
    if (pwdForm.old_password === pwdForm.new_password) {
      setPwdError('New password must be different from your current password.');
      return;
    }
    if (pwdForm.new_password !== pwdForm.confirm_password) {
      setPwdError('New password and confirm password do not match.');
      return;
    }

    try {
      setPwdSaving(true);
      const res = await studentService.changePassword({
        old_password: pwdForm.old_password,
        new_password: pwdForm.new_password,
      });
      setPwdSuccess(res?.message || 'Password updated successfully. Use your new password on next login.');
      setPwdForm({ old_password: '', new_password: '', confirm_password: '' });
      setShowPwd({ old: false, new: false, confirm: false });
    } catch (err) {
      const apiErr = err.response?.data?.error || err.response?.data?.detail;
      if (Array.isArray(apiErr)) {
        setPwdError(apiErr.join(' '));
      } else {
        setPwdError(apiErr || 'Current password is incorrect or new password is invalid.');
      }
    } finally {
      setPwdSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-2.5 text-slate-500">
        <Loader2 className="w-7 h-7 animate-spin text-[#085447]" />
        <p className="text-xs font-semibold">Loading student profile...</p>
      </div>
    );
  }

  const p = profile || {};
  const initials = (p.full_name || 'ST')
    .split(' ')
    .map((n) => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const newPasswordsMatch =
    pwdForm.new_password.length > 0 &&
    pwdForm.confirm_password.length > 0 &&
    pwdForm.new_password === pwdForm.confirm_password;

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-5 py-3.5 space-y-3.5 text-slate-800">
      {/* Compact Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">Student profile</h1>
          <p className="text-xs text-slate-500">
            Official college record managed by your Class Teacher · Students can update photo, blood group, and password.
          </p>
        </div>

        <button
          type="button"
          onClick={handleSaveBloodGroup}
          disabled={saving || bloodGroup === (p.blood_group || '')}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#085447] rounded-xl hover:bg-[#064237] disabled:opacity-45 transition self-start sm:self-auto cursor-pointer"
        >
          <Save className="w-3.5 h-3.5" />
          {saving ? 'Saving...' : 'Save changes'}
        </button>
      </div>

      {error && (
        <div className="px-4 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}

      {successMsg && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {successMsg}
        </div>
      )}

      {/* Main 12-Col Bento Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start">
        {/* Left Column: Identity Card + Account Status (4 Cols) */}
        <div className="lg:col-span-4 space-y-3.5">
          <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs space-y-3.5">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Student identity</h2>
              <p className="text-[11px] text-slate-400">Official college register</p>
            </div>

            {/* Avatar + Upload / Delete Actions */}
            <div className="flex flex-col items-center text-center pt-1">
              <div className="relative w-20 h-20 rounded-full overflow-hidden border-2 border-[#085447]/20 bg-teal-50 flex items-center justify-center">
                {p.photo_url ? (
                  <img
                    src={p.photo_url}
                    alt={p.full_name || 'Student'}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-xl font-black text-[#085447]">{initials}</span>
                )}
              </div>

              <h3 className="text-base font-bold text-slate-900 mt-2.5">{p.full_name || '—'}</h3>
              <p className="text-xs text-slate-500">
                {[p.admission_number || p.roll_number, p.current_semester ? `Semester ${p.current_semester}` : null, p.section ? `Section ${p.section}` : null]
                  .filter(Boolean)
                  .join(' · ') || 'Active Student'}
              </p>

              <span className="mt-2 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                <ShieldCheck className="w-3 h-3" />
                {p.academic_status || 'Good standing'}
              </span>

              {/* Photo Upload & Delete Controls */}
              <div className="flex items-center gap-2 mt-3">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handlePhotoUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={photoLoading}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5 text-[#085447]" />
                  {photoLoading ? 'Updating...' : p.photo_url ? 'Change photo' : 'Upload photo'}
                </button>

                {p.photo_url && (
                  <button
                    type="button"
                    disabled={photoLoading}
                    onClick={handlePhotoDelete}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-rose-600 bg-rose-50/70 border border-rose-200 rounded-lg hover:bg-rose-100/70 transition cursor-pointer"
                    title="Remove photo"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove
                  </button>
                )}
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 space-y-2 text-xs">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Programme</p>
                <p className="font-semibold text-slate-800">{p.programme_name || p.department_name || '—'}</p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">University Reg. No</p>
                  <p className="font-mono font-semibold text-slate-800">{p.university_reg_no || 'Pending'}</p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Admission No</p>
                  <p className="font-mono font-semibold text-slate-800">{p.admission_number || '—'}</p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Batch</p>
                  <p className="font-semibold text-slate-800">{p.batch_name || '—'}</p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Class Teacher</p>
                  <p className="font-semibold text-slate-800">{p.class_teacher_name || '—'}</p>
                </div>
              </div>
            </div>
          </div>

          {/* Account Status Card */}
          <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">Account status</h2>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                Active
              </span>
            </div>
            <div className="text-xs space-y-1.5">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Login Username / Email</p>
                <p className="font-medium text-slate-800">{p.email || p.username || '—'}</p>
              </div>
              {p.last_login && (
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Last Login</p>
                  <p className="text-slate-600">{p.last_login}</p>
                </div>
              )}
            </div>
            <p className="text-[11px] text-slate-400 pt-1 border-t border-slate-100 flex items-center gap-1.5">
              <Lock className="w-3 h-3 shrink-0" />
              Identity corrections are managed exclusively by your Class Teacher.
            </p>
          </div>
        </div>

        {/* Right Column: Read-Only Institutional Details + Blood Group Edit + Change Password (8 Cols) */}
        <div className="lg:col-span-8 space-y-3.5">
          {/* Personal Information */}
          <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Personal information</h2>
                <p className="text-[11px] text-slate-400">Verified details held in the student register</p>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                <Lock className="w-3 h-3" /> Read-only fields
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Full name</label>
                <input
                  type="text"
                  readOnly
                  value={p.full_name || '—'}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 text-slate-700 font-medium cursor-not-allowed"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Roll number / Student ID</label>
                <input
                  type="text"
                  readOnly
                  value={p.roll_number || p.admission_number || '—'}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 text-slate-700 font-mono cursor-not-allowed"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Date of birth</label>
                <input
                  type="text"
                  readOnly
                  value={p.date_of_birth || 'Not recorded'}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 text-slate-700 cursor-not-allowed"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Gender</label>
                  <input
                    type="text"
                    readOnly
                    value={p.gender || 'Not recorded'}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 text-slate-700 cursor-not-allowed"
                  />
                </div>

                {/* Editable Blood Group Field */}
                <div>
                  <label className="block text-[11px] font-semibold text-[#085447] mb-1">
                    Blood group (Editable)
                  </label>
                  <select
                    value={bloodGroup}
                    onChange={(e) => setBloodGroup(e.target.value)}
                    className="w-full rounded-lg border border-[#085447]/40 bg-white px-2.5 py-2 text-slate-900 font-semibold focus:outline-none focus:border-[#085447]"
                  >
                    <option value="">Select</option>
                    {BLOOD_GROUPS.map((bg) => (
                      <option key={bg} value={bg}>
                        {bg}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Department</label>
                <input
                  type="text"
                  readOnly
                  value={p.department_name || '—'}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 text-slate-700 cursor-not-allowed"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Current semester</label>
                <input
                  type="text"
                  readOnly
                  value={
                    p.current_semester
                      ? `Semester ${p.current_semester}${p.section ? ` · Section ${p.section}` : ''}`
                      : '—'
                  }
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 text-slate-700 cursor-not-allowed"
                />
              </div>
            </div>
          </div>

          {/* Contact Information (Read-Only - Synced from Class Teacher) */}
          <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs space-y-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Contact information</h2>
              <p className="text-[11px] text-slate-400">Synced with your Class Teacher's student register</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Registered email</label>
                <input
                  type="text"
                  readOnly
                  value={p.email || 'Not recorded'}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 text-slate-700 cursor-not-allowed"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Phone number</label>
                <input
                  type="text"
                  readOnly
                  value={p.phone || 'Not recorded'}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 text-slate-700 cursor-not-allowed"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Residential address</label>
                <input
                  type="text"
                  readOnly
                  value={p.address || 'Not recorded'}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 text-slate-700 cursor-not-allowed"
                />
              </div>
            </div>
          </div>

          {/* Guardian Information (Read-Only - Synced from Class Teacher) */}
          <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs space-y-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Guardian information</h2>
              <p className="text-[11px] text-slate-400">Primary parent / emergency contact verified by Class Teacher</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Guardian full name</label>
                <input
                  type="text"
                  readOnly
                  value={p.guardian_name || 'Not recorded'}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 text-slate-700 cursor-not-allowed"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Relationship</label>
                <input
                  type="text"
                  readOnly
                  value={p.guardian_relationship || 'Parent / Guardian'}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 text-slate-700 cursor-not-allowed"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Guardian phone</label>
                <input
                  type="text"
                  readOnly
                  value={p.guardian_phone || 'Not recorded'}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 text-slate-700 cursor-not-allowed"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Guardian email</label>
                <input
                  type="text"
                  readOnly
                  value={p.guardian_email || 'Not recorded'}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 text-slate-700 cursor-not-allowed"
                />
              </div>
            </div>
          </div>

          {/* Security & Change Password Section */}
          <form
            onSubmit={handleChangePassword}
            className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs space-y-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <KeyRound className="w-4 h-4 text-[#085447]" />
                  Security &amp; Change Password
                </h2>
                <p className="text-[11px] text-slate-400">
                  Verify your current password to set a new portal login password.
                </p>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#085447] bg-teal-50 px-2.5 py-1 rounded-lg border border-teal-200/70 self-start sm:self-auto">
                <ShieldCheck className="w-3.5 h-3.5" /> Current password required
              </span>
            </div>

            {pwdError && (
              <div className="px-3.5 py-2 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{pwdError}</span>
              </div>
            )}

            {pwdSuccess && (
              <div className="px-3.5 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{pwdSuccess}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Current Password <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type={showPwd.old ? 'text' : 'password'}
                    required
                    placeholder="Enter current password"
                    value={pwdForm.old_password}
                    onChange={(e) => setPwdForm({ ...pwdForm, old_password: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 bg-white pl-3 pr-8 py-2 text-slate-900 focus:outline-none focus:border-[#085447]"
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
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  New Password <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type={showPwd.new ? 'text' : 'password'}
                    required
                    minLength={6}
                    disabled={!pwdForm.old_password}
                    placeholder={pwdForm.old_password ? 'Min 6 characters' : 'Enter current password first'}
                    value={pwdForm.new_password}
                    onChange={(e) => setPwdForm({ ...pwdForm, new_password: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 bg-white pl-3 pr-8 py-2 text-slate-900 focus:outline-none focus:border-[#085447] disabled:bg-slate-50 disabled:text-slate-400 disabled:cursor-not-allowed"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd((s) => ({ ...s, new: !s.new }))}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showPwd.new ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Confirm New Password <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type={showPwd.confirm ? 'text' : 'password'}
                    required
                    minLength={6}
                    disabled={!pwdForm.old_password}
                    placeholder={pwdForm.old_password ? 'Re-enter new password' : 'Enter current password first'}
                    value={pwdForm.confirm_password}
                    onChange={(e) => setPwdForm({ ...pwdForm, confirm_password: e.target.value })}
                    className={`w-full rounded-lg border bg-white pl-3 pr-8 py-2 text-slate-900 focus:outline-none disabled:bg-slate-50 disabled:text-slate-400 disabled:cursor-not-allowed ${
                      pwdForm.confirm_password && !newPasswordsMatch
                        ? 'border-rose-400 focus:border-rose-500'
                        : newPasswordsMatch
                        ? 'border-emerald-400 focus:border-emerald-600'
                        : 'border-slate-200 focus:border-[#085447]'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd((s) => ({ ...s, confirm: !s.confirm }))}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showPwd.confirm ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                {pwdForm.confirm_password && !newPasswordsMatch && (
                  <p className="text-[10px] text-rose-600 font-semibold mt-1">Passwords do not match</p>
                )}
                {newPasswordsMatch && (
                  <p className="text-[10px] text-emerald-700 font-semibold mt-1">Passwords match</p>
                )}
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
              <p className="text-[11px] text-slate-400">
                Use at least 6 characters with letters and numbers for stronger security.
              </p>
              <button
                type="submit"
                disabled={pwdSaving || !pwdForm.old_password || !newPasswordsMatch}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#085447] rounded-xl hover:bg-[#064237] disabled:opacity-45 transition cursor-pointer shrink-0"
              >
                {pwdSaving ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Updating...
                  </>
                ) : (
                  <>
                    <KeyRound className="w-3.5 h-3.5" />
                    Update Password
                  </>
                )}
              </button>
            </div>
          </form>

          {/* Academic Marks & Result Sheet Section */}
          <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-[#085447]" />
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Academic Marks &amp; Results</h2>
                  <p className="text-[11px] text-slate-500">
                    View your CCA &amp; ESE marks across semesters and subjects
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowMarksSheet((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold transition cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>{showMarksSheet ? 'Hide Marks' : 'View Marks'}</span>
              </button>
            </div>

            {showMarksSheet && (
              <MarksResultSheet
                initialSemester="ALL"
                initialSubjectId="ALL"
                allowSubjectFilter={true}
                allowAllSemesters={true}
                title="My Marks & Result Sheet"
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default StudentProfile;