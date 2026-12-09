import React, { useState, useEffect, useCallback } from 'react';
import { useOutletContext, useNavigate } from 'react-router-dom';
import {
  Save,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  ShieldCheck,
  X,
  Lock,
} from 'lucide-react';
import { parentService } from '../../api/parentService';

export default function ParentProfile() {
  const navigate = useNavigate();
  const outletCtx = useOutletContext() || {};
  const activeChildId = outletCtx?.activeChild?.id || null;

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [banner, setBanner] = useState(null);

  const [formData, setFormData] = useState({
    full_name: '',
    relationship: '',
    email: '',
    phone: '',
    address: '',
    member_since_label: '',
    last_sign_in_label: '',
    password_updated_label: '',
    email_notifications: true,
    attendance_alerts: true,
    event_reminders: true,
    linked_children: [],
  });

  // Change Password Modal State
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');

  const fetchParentProfile = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const data = await parentService.getParentProfile();
      setFormData({
        full_name: data?.full_name || '',
        relationship: data?.relationship || '',
        email: data?.email || '',
        phone: data?.phone || '',
        address: data?.address || '',
        member_since_label: data?.member_since_label || '',
        last_sign_in_label: data?.last_sign_in_label || '',
        password_updated_label: data?.password_updated_label || '',
        email_notifications: Boolean(data?.email_notifications),
        attendance_alerts: Boolean(data?.attendance_alerts),
        event_reminders: Boolean(data?.event_reminders),
        linked_children: Array.isArray(data?.linked_children) ? data.linked_children : [],
      });
    } catch (err) {
      setError(
        err?.response?.data?.detail || err?.message || 'Unable to load parent profile.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchParentProfile();
  }, [fetchParentProfile]);

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    try {
      setSaving(true);
      setBanner(null);

      await parentService.updateParentProfile({
        full_name: formData.full_name.trim(),
        relationship: formData.relationship.trim(),
        email: formData.email.trim(),
        phone: formData.phone.trim(),
        address: formData.address.trim(),
        email_notifications: formData.email_notifications,
        attendance_alerts: formData.attendance_alerts,
        event_reminders: formData.event_reminders,
      });

      setBanner({ type: 'success', text: 'Parent profile settings saved.' });
      await fetchParentProfile();
      if (outletCtx?.refreshLinkedChildren) {
        await outletCtx.refreshLinkedChildren();
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: err?.response?.data?.detail || err?.message || 'Failed to save changes.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPasswordError('');
    if (!currentPassword || !newPassword) {
      setPasswordError('Current password and new password are required.');
      return;
    }
    if (newPassword.length < 6) {
      setPasswordError('New password must be at least 6 characters long.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordError('New password and confirm password do not match.');
      return;
    }

    try {
      setChangingPassword(true);
      await parentService.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
        confirm_password: confirmNewPassword,
      });
      setPasswordModalOpen(false);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setPasswordError('');
      setBanner({ type: 'success', text: 'Password updated successfully.' });
      await fetchParentProfile();
    } catch (err) {
      setPasswordError(err?.response?.data?.detail || err?.message || 'Failed to change password.');
    } finally {
      setChangingPassword(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[380px] gap-2.5 text-xs text-slate-500">
        <RefreshCw className="w-6 h-6 animate-spin text-[#085447]" />
        <span>Loading parent profile...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center space-y-3 max-w-xl mx-auto mt-6">
        <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
        <p className="text-sm font-bold text-slate-800">{error}</p>
        <button
          type="button"
          onClick={fetchParentProfile}
          className="px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  const initials = (formData.full_name || 'P')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');

  return (
    <form onSubmit={handleSaveProfile} className="space-y-5 pb-10">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#085447]">
            PARENT ACCOUNT
          </p>
          <h1 className="text-2xl sm:text-[28px] font-extrabold text-slate-900 tracking-tight mt-0.5">
            My profile
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Manage your contact details, linked children, and notification preferences.
          </p>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#085447] hover:bg-[#064238] disabled:opacity-50 text-white text-xs font-bold cursor-pointer self-start sm:self-auto"
        >
          <Save className="w-3.5 h-3.5" />
          <span>{saving ? 'Saving...' : 'Save changes'}</span>
        </button>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 ${
            banner.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <span className="flex items-center gap-2">
            {banner.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            {banner.text}
          </span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="p-1 rounded hover:bg-black/5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Parent Summary Banner */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-16 h-16 rounded-full bg-[#E6F2EF] text-[#085447] font-extrabold text-xl flex items-center justify-center shrink-0">
            {initials || 'PR'}
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-extrabold text-slate-900">
              {formData.full_name || 'Parent'}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {[
                formData.relationship ? `Parent · ${formData.relationship}` : 'Parent / guardian',
                formData.member_since_label,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
        </div>

        <span className="px-3 py-1 rounded-lg bg-[#EAF6F2] text-[#085447] text-xs font-bold self-start sm:self-auto">
          Verified account
        </span>
      </div>

      {/* Middle Split: Personal Information (Left) & Security & Sign-in (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 space-y-4">
          <h3 className="text-base font-bold text-slate-900">Personal information</h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Full name</label>
              <input
                type="text"
                value={formData.full_name}
                onChange={(e) => setFormData({ ...formData, full_name: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white font-medium text-slate-900 outline-none focus:border-[#085447]"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Relationship</label>
              <input
                type="text"
                value={formData.relationship}
                onChange={(e) => setFormData({ ...formData, relationship: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white font-medium text-slate-900 outline-none focus:border-[#085447]"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Email address</label>
              <input
                type="email"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white font-medium text-slate-900 outline-none focus:border-[#085447]"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Phone number</label>
              <input
                type="text"
                value={formData.phone}
                onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white font-medium text-slate-900 outline-none focus:border-[#085447]"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">Address</label>
              <input
                type="text"
                value={formData.address}
                onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white font-medium text-slate-900 outline-none focus:border-[#085447]"
              />
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <h3 className="text-base font-bold text-slate-900">Security &amp; sign-in</h3>

            <div className="rounded-xl bg-[#EAF6F2] border border-emerald-200/60 p-3.5 flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#085447] shrink-0 mt-0.5" />
              <div className="text-xs">
                <p className="font-bold text-[#085447]">Your account is protected</p>
                {formData.last_sign_in_label && (
                  <p className="text-[11px] text-[#085447]/80 mt-0.5">
                    {formData.last_sign_in_label}
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-2 text-xs">
              <p className="font-bold text-slate-800">Password</p>
              {formData.password_updated_label && (
                <p className="text-[11px] text-slate-400">
                  {formData.password_updated_label}
                </p>
              )}
              <button
                type="button"
                onClick={() => setPasswordModalOpen(true)}
                className="px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-bold text-slate-800 cursor-pointer"
              >
                Change password
              </button>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => navigate('/parent/communication')}
              className="text-xs font-semibold text-[#085447] hover:underline cursor-pointer"
            >
              Need help? Contact the college office &rarr;
            </button>
          </div>
        </div>
      </div>

      {/* Bottom Split: Linked Children (Left) & Notification Preferences (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900">Your linked children</h3>
            <span className="px-2.5 py-0.5 rounded-md bg-[#F4F7F6] text-[11px] font-semibold text-slate-500">
              {formData.linked_children.length} students
            </span>
          </div>

          {formData.linked_children.length === 0 ? (
            <p className="text-xs text-slate-400">No linked students found.</p>
          ) : (
            <div className="space-y-2.5">
              {formData.linked_children.map((child) => {
                const isActiveChild = String(child.id) === String(activeChildId);
                return (
                  <div
                    key={child.id}
                    className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 ${
                      isActiveChild
                        ? 'bg-[#EAF6F2] border-emerald-200/70'
                        : 'bg-[#F8FAF9] border-slate-200/70'
                    }`}
                  >
                    <div>
                      <p className="text-xs sm:text-sm font-bold text-slate-900">
                        {child.name}
                      </p>
                      {child.class_label && (
                        <p className="text-[11px] text-slate-500">{child.class_label}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-3">
                      {child.register_number && (
                        <span className="hidden sm:inline text-xs font-mono text-slate-400">
                          {child.register_number}
                        </span>
                      )}
                      <span
                        className={`px-3 py-1 rounded-lg text-[11px] font-bold ${
                          isActiveChild
                            ? 'bg-[#085447] text-white'
                            : 'bg-white text-slate-700 border border-slate-200'
                        }`}
                      >
                        {isActiveChild ? 'Active child' : 'Linked'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 space-y-4">
          <h3 className="text-base font-bold text-slate-900">Notification preferences</h3>

          <div className="space-y-4 text-xs">
            {[
              {
                key: 'email_notifications',
                title: 'Email notifications',
                subtitle: 'Academic updates and reports',
              },
              {
                key: 'attendance_alerts',
                title: 'Attendance alerts',
                subtitle: 'Absences and shortage warnings',
              },
              {
                key: 'event_reminders',
                title: 'Event reminders',
                subtitle: 'PTM and college events',
              },
            ].map((pref) => {
              const enabled = Boolean(formData[pref.key]);
              return (
                <div key={pref.key} className="flex items-center justify-between gap-3">
                  <div>
                    <p className="font-bold text-slate-900">{pref.title}</p>
                    <p className="text-[11px] text-slate-400">{pref.subtitle}</p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    onClick={() =>
                      setFormData((prev) => ({ ...prev, [pref.key]: !prev[pref.key] }))
                    }
                    className={`w-10 h-6 rounded-full transition p-0.5 cursor-pointer shrink-0 ${
                      enabled ? 'bg-[#085447]' : 'bg-slate-200'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white shadow-2xs transition-transform ${
                        enabled ? 'translate-x-4' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Change Password Modal */}
      {passwordModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-[#085447]" />
                <h3 className="text-sm font-extrabold text-slate-900">Change password</h3>
              </div>
              <button
                type="button"
                onClick={() => setPasswordModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs">
              {passwordError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold">
                  {passwordError}
                </div>
              )}
              <div>
                <label className="block font-bold text-slate-700 mb-1">Current password</label>
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 outline-none focus:border-[#085447]"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">New password</label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 outline-none focus:border-[#085447]"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Confirm new password</label>
                <input
                  type="password"
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 outline-none focus:border-[#085447]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPasswordModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={changingPassword}
                  onClick={handleChangePassword}
                  className="px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] disabled:opacity-50 text-white font-bold cursor-pointer"
                >
                  {changingPassword ? 'Updating...' : 'Update password'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </form>
  );
}