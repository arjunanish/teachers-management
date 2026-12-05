import React, { useState, useEffect, useCallback } from 'react';
import { BellRing, CheckCircle2, X, Calendar } from 'lucide-react';
import apiClient from '../api/client';
import { useAuth } from '../context/AuthContext';

const isAdminSemesterNotice = (n) => {
  if (!n || n.is_read) return false;
  if (n.target_audience === 'ADMIN_SEMESTER_ENABLE') return true;
  if (n.notification_type !== 'SYSTEM') return false;
  const title = String(n.title || '');
  return /Semester\s+\d+\s+Enabled|New Academic Batch Activated/i.test(title);
};

export default function AdminSemesterPopup() {
  const { user } = useAuth();
  const [notices, setNotices] = useState([]);
  const [dismissing, setDismissing] = useState(false);

  const loadUnreadSemesterNotices = useCallback(async () => {
    const token = sessionStorage.getItem('access_token') || localStorage.getItem('access_token');
    if (!user?.id || !token) {
      setNotices([]);
      return;
    }
    try {
      const res = await apiClient.get('/notifications/', {
        params: { type: 'SYSTEM', unread_only: 'true' },
      });
      const list = Array.isArray(res.data) ? res.data : res.data?.results || [];
      setNotices(list.filter(isAdminSemesterNotice));
    } catch {
      // Non-blocking background notification lookup
    }
  }, [user?.id]);

  useEffect(() => {
    loadUnreadSemesterNotices();
  }, [loadUnreadSemesterNotices]);

  const handleDismiss = async () => {
    if (dismissing || notices.length === 0) return;
    const toMark = [...notices];
    setDismissing(true);
    setNotices([]);
    try {
      await Promise.all(
        toMark.map((n) =>
          apiClient.post(`/notifications/${n.id}/mark-read/`).catch(() => null)
        )
      );
      window.dispatchEvent(new CustomEvent('notifications-updated'));
    } finally {
      setDismissing(false);
    }
  };

  if (!notices.length) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Admin Semester Activation Notification"
      className="fixed inset-0 z-[70] bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden animate-fadeIn">
        <div className="px-5 py-4 bg-[#085447] text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <BellRing className="w-4 h-4 text-emerald-200" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-200">
                System Admin Update
              </p>
              <h3 className="text-sm font-extrabold truncate">
                {notices.length === 1
                  ? 'New Academic Semester Enabled'
                  : `${notices.length} New Semester Updates`}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss notification"
            className="p-1.5 rounded-lg text-emerald-100 hover:text-white hover:bg-white/10 transition cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 max-h-80 overflow-y-auto">
          {notices.map((n) => (
            <div
              key={n.id}
              className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200/80 space-y-1.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900">
                  <Calendar className="w-3.5 h-3.5 text-[#085447] shrink-0" />
                  <span>{n.title}</span>
                </div>
                {n.semester_number && (
                  <span className="px-2 py-0.5 rounded-md bg-white border border-emerald-200 text-[10px] font-black text-[#085447] shrink-0">
                    Sem {n.semester_number}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-700 leading-relaxed">{n.message}</p>
              {n.created_at && (
                <p className="text-[10px] text-slate-400 font-medium">
                  {new Date(n.created_at).toLocaleString([], {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </p>
              )}
            </div>
          ))}
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-end">
          <button
            type="button"
            onClick={handleDismiss}
            disabled={dismissing}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold transition cursor-pointer disabled:opacity-50"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Got it</span>
          </button>
        </div>
      </div>
    </div>
  );
}
