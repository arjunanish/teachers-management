import React, { useState } from 'react';
import {
  Lock,
  Key,
  Mail,
  Clock,
  Shield,
  Save,
  Check,
  X,
  Loader2
} from 'lucide-react';
import apiClient from '../../api/client';
import { useAuth } from '../../context/AuthContext';

export default function TeacherSettings() {
  const { user } = useAuth();
  const [saving, setSaving] = useState(false);
  const [showPasswordModal, setShowPasswordModal] = useState(false);

  // Password Modal State
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState({ type: '', text: '' });

  // Preferences State
  const [language, setLanguage] = useState('English');
  const [timeZone, setTimeZone] = useState('India Standard Time (UTC+05:30)');

  // Notification Toggles
  const [emailNotifs, setEmailNotifs] = useState(true);
  const [approvalNotifs, setApprovalNotifs] = useState(true);
  const [dailySummary, setDailySummary] = useState(true);
  const [weeklyDigest, setWeeklyDigest] = useState(false);
  const [notifEmail, setNotifEmail] = useState(user?.email || '');

  // Attendance Preferences
  const [attendanceReminder, setAttendanceReminder] = useState(true);
  const [reminderTime, setReminderTime] = useState('09:15');
  const [lowAttendanceThreshold, setLowAttendanceThreshold] = useState('75%');
  const [requireRemarks, setRequireRemarks] = useState(true);
  const [confirmBeforeSave, setConfirmBeforeSave] = useState(true);
  const [reportFormat, setReportFormat] = useState('PDF document');

  // Change Password Action
  const handleChangePassword = async (e) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      setPasswordMsg({ type: 'error', text: 'New passwords do not match.' });
      return;
    }

    try {
      setPasswordLoading(true);
      setPasswordMsg({ type: '', text: '' });
      await apiClient.post('/auth/change-password/', {
        old_password: oldPassword,
        new_password: newPassword
      });
      setPasswordMsg({ type: 'success', text: 'Password changed successfully!' });
      setTimeout(() => {
        setShowPasswordModal(false);
        setOldPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setPasswordMsg({ type: '', text: '' });
      }, 1500);
    } catch (err) {
      setPasswordMsg({
        type: 'error',
        text: err?.response?.data?.detail || err?.response?.data?.old_password?.[0] || 'Failed to update password.'
      });
    } finally {
      setPasswordLoading(false);
    }
  };

  const handleSavePreferences = () => {
    setSaving(true);
    setTimeout(() => {
      setSaving(false);
      alert('Preferences saved successfully!');
    }, 400);
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16 font-sans">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">Settings</h1>
          <p className="text-xs text-slate-500 mt-1">
            Manage your account, notifications and class attendance preferences
          </p>
        </div>

        <button
          onClick={handleSavePreferences}
          disabled={saving}
          className="px-4 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-sm flex items-center gap-2 self-start sm:self-auto"
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
          <span>Save preferences</span>
        </button>
      </div>

      {/* Account & Security Card */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
        <div>
          <h2 className="text-sm font-black text-slate-900">Account & security</h2>
          <p className="text-[11px] text-slate-400 mt-0.5">{user?.full_name || user?.username || 'Faculty Account'}</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div>
            <label className="font-bold text-slate-700 block mb-1">Account email</label>
            <div className="relative">
              <input
                type="email"
                value={user?.email || ''}
                disabled
                className="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-xl font-medium text-slate-500 pr-8 cursor-not-allowed"
              />
              <Lock className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            </div>
          </div>

          <div>
            <label className="font-bold text-slate-700 block mb-1">Language</label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-medium outline-none"
            >
              <option>English</option>
              <option>Malayalam</option>
            </select>
          </div>

          <div>
            <label className="font-bold text-slate-700 block mb-1">Time zone</label>
            <select
              value={timeZone}
              onChange={(e) => setTimeZone(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-medium outline-none"
            >
              <option>India Standard Time (UTC+05:30)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div>
            <span className="font-bold text-slate-800 text-xs block">Password</span>
            <span className="text-[11px] text-slate-400">Last changed 15 Sep 2026 · Use a unique, secure password.</span>
          </div>
          <button
            type="button"
            onClick={() => setShowPasswordModal(true)}
            className="px-3.5 py-1.5 border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition self-start sm:self-auto"
          >
            <Key className="w-3.5 h-3.5 text-slate-500" />
            <span>Change password</span>
          </button>
        </div>
      </div>

      {/* Two Column Grid: Notifications & Attendance */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Notifications Card */}
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
          <div>
            <h2 className="text-sm font-black text-slate-900">Notifications</h2>
            <p className="text-[11px] text-slate-400 mt-0.5">Choose how you receive academic updates</p>
          </div>

          <div className="space-y-3.5 text-xs">
            <div className="flex items-center justify-between py-1">
              <div>
                <span className="font-bold text-slate-800 block">Email notifications</span>
                <span className="text-[11px] text-slate-400">Receive notices and important college updates by email.</span>
              </div>
              <input
                type="checkbox"
                checked={emailNotifs}
                onChange={(e) => setEmailNotifs(e.target.checked)}
                className="w-4 h-4 rounded text-teal-800"
              />
            </div>

            <div className="flex items-center justify-between py-1">
              <div>
                <span className="font-bold text-slate-800 block">New approval requests</span>
                <span className="text-[11px] text-slate-400">Notify me when a student submits a request.</span>
              </div>
              <input
                type="checkbox"
                checked={approvalNotifs}
                onChange={(e) => setApprovalNotifs(e.target.checked)}
                className="w-4 h-4 rounded text-teal-800"
              />
            </div>

            <div className="flex items-center justify-between py-1">
              <div>
                <span className="font-bold text-slate-800 block">Daily class summary</span>
                <span className="text-[11px] text-slate-400">Send an attendance and task summary at 5:00 PM.</span>
              </div>
              <input
                type="checkbox"
                checked={dailySummary}
                onChange={(e) => setDailySummary(e.target.checked)}
                className="w-4 h-4 rounded text-teal-800"
              />
            </div>

            <div className="flex items-center justify-between py-1">
              <div>
                <span className="font-bold text-slate-800 block">Weekly digest</span>
                <span className="text-[11px] text-slate-400">Receive a Monday overview of class activity.</span>
              </div>
              <input
                type="checkbox"
                checked={weeklyDigest}
                onChange={(e) => setWeeklyDigest(e.target.checked)}
                className="w-4 h-4 rounded text-teal-800"
              />
            </div>

            <div className="pt-2">
              <label className="font-bold text-slate-700 block mb-1">Notification email</label>
              <div className="relative">
                <input
                  type="email"
                  value={notifEmail}
                  onChange={(e) => setNotifEmail(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none font-medium pr-8"
                />
                <Mail className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              </div>
            </div>
          </div>
        </div>

        {/* Attendance Preferences Card */}
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
          <div>
            <h2 className="text-sm font-black text-slate-900">Attendance preferences</h2>
            <p className="text-[11px] text-slate-400 mt-0.5">Applies to BCA Semester 5 - Section A</p>
          </div>

          <div className="space-y-3.5 text-xs">
            <div className="flex items-center justify-between py-1">
              <div>
                <span className="font-bold text-slate-800 block">Attendance reminder</span>
                <span className="text-[11px] text-slate-400">Remind me to record attendance on teaching days.</span>
              </div>
              <input
                type="checkbox"
                checked={attendanceReminder}
                onChange={(e) => setAttendanceReminder(e.target.checked)}
                className="w-4 h-4 rounded text-teal-800"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Reminder time</label>
                <div className="relative">
                  <input
                    type="time"
                    value={reminderTime}
                    onChange={(e) => setReminderTime(e.target.value)}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-medium outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Low attendance threshold</label>
                <select
                  value={lowAttendanceThreshold}
                  onChange={(e) => setLowAttendanceThreshold(e.target.value)}
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-medium outline-none"
                >
                  <option>75%</option>
                  <option>80%</option>
                  <option>85%</option>
                </select>
              </div>
            </div>

            <div className="flex items-center justify-between py-1">
              <div>
                <span className="font-bold text-slate-800 block">Require absence remarks</span>
                <span className="text-[11px] text-slate-400">Ask for a remark when marking a student absent.</span>
              </div>
              <input
                type="checkbox"
                checked={requireRemarks}
                onChange={(e) => setRequireRemarks(e.target.checked)}
                className="w-4 h-4 rounded text-teal-800"
              />
            </div>

            <div className="flex items-center justify-between py-1">
              <div>
                <span className="font-bold text-slate-800 block">Confirm before saving</span>
                <span className="text-[11px] text-slate-400">Show a summary before saving attendance records.</span>
              </div>
              <input
                type="checkbox"
                checked={confirmBeforeSave}
                onChange={(e) => setConfirmBeforeSave(e.target.checked)}
                className="w-4 h-4 rounded text-teal-800"
              />
            </div>

            <div className="pt-1">
              <label className="font-bold text-slate-700 block mb-1">Default report format</label>
              <select
                value={reportFormat}
                onChange={(e) => setReportFormat(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-medium outline-none"
              >
                <option>PDF document</option>
                <option>Excel spreadsheet</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Shield Information */}
      <div className="p-4 bg-teal-50/50 border border-teal-200 rounded-2xl flex items-start gap-3">
        <Shield className="w-5 h-5 text-teal-800 shrink-0 mt-0.5" />
        <div className="text-xs">
          <span className="font-bold text-slate-800 block">Preferences are personal to your account</span>
          <span className="text-slate-500">
            Academic policies, teaching days and class allocations are managed by the college administration. These settings do not change student records.
          </span>
        </div>
      </div>

      {/* Change Password Modal */}
      {showPasswordModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-2xl border border-slate-200 shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
                <Key className="w-4 h-4 text-teal-800" /> Change Password
              </h2>
              <button
                onClick={() => setShowPasswordModal(false)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {passwordMsg.text && (
              <div
                className={`p-3 rounded-xl text-xs font-bold ${
                  passwordMsg.type === 'error' ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'
                }`}
              >
                {passwordMsg.text}
              </div>
            )}

            <form onSubmit={handleChangePassword} className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Current Password</label>
                <input
                  type="password"
                  required
                  value={oldPassword}
                  onChange={(e) => setOldPassword(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">New Password</label>
                <input
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Confirm New Password</label>
                <input
                  type="password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPasswordModal(false)}
                  className="px-4 py-2 border border-slate-200 rounded-xl font-bold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={passwordLoading}
                  className="px-4 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl font-bold transition shadow-sm flex items-center gap-1.5"
                >
                  {passwordLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Update Password</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
