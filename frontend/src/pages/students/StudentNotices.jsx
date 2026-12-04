import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Calendar,
  CheckCheck,
  CheckCircle2,
  Loader2,
  Pin,
  Search,
} from 'lucide-react';
import studentService from '../../api/studentService';

const PRIORITY_STYLES = {
  URGENT: 'bg-rose-50 text-rose-700 border-rose-200',
  EVENT: 'bg-amber-50 text-amber-800 border-amber-200',
  NORMAL: 'bg-slate-100 text-slate-700 border-slate-200',
};

export default function StudentNotices() {
  const [notices, setNotices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState('all'); // 'all' | 'unread' | 'official' | 'pinned'

  const loadNotices = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const data = await studentService.getNotices();
      setNotices(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to load notices.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadNotices();
  }, [loadNotices]);

  const handleMarkRead = async (id) => {
    try {
      await studentService.markNoticeRead(id);
      setNotices((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
    } catch {
      // Ignore silent read error
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await studentService.markAllNoticesRead();
      setNotices((prev) => prev.map((n) => ({ ...n, is_read: true })));
    } catch {
      // Ignore silent read error
    }
  };

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return notices.filter((n) => {
      if (filterMode === 'unread' && n.is_read) return false;
      if (filterMode === 'pinned' && !n.is_pinned) return false;
      if (filterMode === 'official' && n.target_audience !== 'COLLEGE_ALL') return false;
      if (q) {
        const hay = `${n.title || ''} ${n.message || ''} ${n.sender_name || ''} ${n.target_summary || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [notices, searchQuery, filterMode]);

  const unreadCount = useMemo(() => notices.filter((n) => !n.is_read).length, [notices]);

  return (
    <div className="space-y-4 text-slate-800 max-w-5xl mx-auto">
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Bell className="w-5 h-5 text-[#085447]" />
            Notices & Announcements
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Official institutional circulars, department announcements, and subject/class updates addressed to you.
          </p>
        </div>

        {unreadCount > 0 && (
          <button
            type="button"
            onClick={handleMarkAllRead}
            className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
          >
            <CheckCheck className="w-4 h-4 text-[#085447]" />
            Mark All Read ({unreadCount})
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
          {[
            { id: 'all', label: `All (${notices.length})` },
            { id: 'unread', label: `Unread (${unreadCount})` },
            { id: 'official', label: 'Principal / Official' },
            { id: 'pinned', label: 'Pinned' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterMode(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                filterMode === tab.id
                  ? 'bg-white text-[#085447] shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search notices..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-[#085447]/25"
          />
        </div>
      </div>

      {/* List */}
      {loading ? (
        <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
          <span className="text-xs font-semibold">Loading your notices...</span>
        </div>
      ) : error ? (
        <div className="bg-white rounded-xl border border-rose-200 p-6 text-center text-xs font-semibold text-rose-700">
          {error}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-200 py-14 text-center space-y-2">
          <Bell className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-xs font-semibold text-slate-500">No notices match this filter.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((n) => {
            const pStyle = PRIORITY_STYLES[n.priority] || PRIORITY_STYLES.NORMAL;
            return (
              <div
                key={n.id}
                className={`bg-white rounded-2xl border p-4 shadow-2xs ${
                  !n.is_read ? 'border-[#085447]/40 ring-1 ring-[#085447]/10' : 'border-slate-200/90'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {n.is_pinned && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-bold">
                          <Pin className="w-2.5 h-2.5" /> Pinned
                        </span>
                      )}
                      {!n.is_read && (
                        <span className="px-2 py-0.5 rounded-full bg-[#085447] text-white text-[10px] font-bold">
                          Unread
                        </span>
                      )}
                      <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${pStyle}`}>
                        {n.priority || 'NORMAL'}
                      </span>
                      {n.sender_role && (
                        <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold">
                          {n.sender_role}
                        </span>
                      )}
                      {n.target_audience === 'COLLEGE_ALL' && (
                        <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200 text-[10px] font-bold">
                          College Notice
                        </span>
                      )}
                    </div>

                    <h3 className="text-sm font-bold text-slate-900">{n.title}</h3>
                    <p className="text-xs text-slate-700 whitespace-pre-line leading-relaxed">
                      {n.message}
                    </p>
                  </div>

                  <div className="flex sm:flex-col items-end justify-between gap-2 shrink-0 text-[11px] text-slate-500">
                    <span>{n.created_at_formatted || n.created_at?.slice(0, 10)}</span>
                    {!n.is_read && (
                      <button
                        type="button"
                        onClick={() => handleMarkRead(n.id)}
                        className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3 h-3" /> Mark Read
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                  {n.sender_name && (
                    <span>
                      From: <strong className="text-slate-700">{n.sender_name}</strong>
                    </span>
                  )}
                  {n.academic_class_name && (
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                      {n.academic_class_name}
                    </span>
                  )}
                  {n.semester_number && (
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                      Semester {n.semester_number}
                    </span>
                  )}
                  {n.due_date && (
                    <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 font-semibold inline-flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      Due: {String(n.due_date).replace('T', ' ').slice(0, 16)}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
