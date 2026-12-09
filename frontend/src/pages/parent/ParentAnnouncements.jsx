import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  Search,
  RefreshCw,
  AlertTriangle,
  CheckCheck,
  Pin,
  FileText,
  Download,
} from 'lucide-react';
import { parentService } from '../../api/parentService';

export default function ParentAnnouncements() {
  const outletCtx = useOutletContext() || {};
  const activeChildId = outletCtx?.activeChild?.id || null;
  const academicYear = outletCtx?.academicYear || '';

  const [announcements, setAnnouncements] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [categoryTab, setCategoryTab] = useState('ALL'); // 'ALL' | 'COLLEGE' | 'DEPARTMENT' | 'UNREAD'
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [markingRead, setMarkingRead] = useState(false);
  const [error, setError] = useState('');

  const fetchAnnouncements = useCallback(async () => {
    if (!activeChildId) {
      setLoading(false);
      setAnnouncements([]);
      return;
    }
    try {
      setLoading(true);
      setError('');

      const params = { student_id: activeChildId };
      if (academicYear) params.academic_year = academicYear;

      const res = await parentService.getAnnouncements(params);
      const list = Array.isArray(res)
        ? res
        : Array.isArray(res?.results)
        ? res.results
        : Array.isArray(res?.announcements)
        ? res.announcements
        : [];

      setAnnouncements(list);
      if (list.length > 0) {
        setSelectedId((prev) => prev ?? list[0].id);
      }
    } catch (err) {
      setError(
        err?.response?.data?.detail || err?.message || 'Unable to load announcements.'
      );
      setAnnouncements([]);
    } finally {
      setLoading(false);
    }
  }, [activeChildId, academicYear]);

  useEffect(() => {
    fetchAnnouncements();
  }, [fetchAnnouncements]);

  const unreadCount = useMemo(
    () => announcements.filter((a) => a.is_read === false || a.unread === true).length,
    [announcements]
  );

  const filteredAnnouncements = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return announcements.filter((item) => {
      const scope = String(item.scope || item.category || '').toUpperCase();
      const isUnread = item.is_read === false || item.unread === true;

      if (categoryTab === 'COLLEGE' && !scope.includes('COLLEGE')) return false;
      if (
        categoryTab === 'DEPARTMENT' &&
        !scope.includes('DEPARTMENT') &&
        !scope.includes('CLASS') &&
        !scope.includes('ASSIGNMENT')
      ) {
        return false;
      }
      if (categoryTab === 'UNREAD' && !isUnread) return false;

      if (!q) return true;
      const hay = `${item.title || ''} ${item.summary || ''} ${item.body || ''} ${
        item.author_name || item.posted_by || ''
      }`.toLowerCase();
      return hay.includes(q);
    });
  }, [announcements, categoryTab, searchQuery]);

  const activeNotice = useMemo(() => {
    if (filteredAnnouncements.length === 0) return null;
    return (
      filteredAnnouncements.find((item) => item.id === selectedId) || filteredAnnouncements[0]
    );
  }, [filteredAnnouncements, selectedId]);

  const handleSelectNotice = async (notice) => {
    setSelectedId(notice.id);
    if ((notice.is_read === false || notice.unread === true) && parentService.markAnnouncementRead) {
      try {
        await parentService.markAnnouncementRead(notice.id, { student_id: activeChildId });
        setAnnouncements((prev) =>
          prev.map((a) => (a.id === notice.id ? { ...a, is_read: true, unread: false } : a))
        );
      } catch {
        // Ignore non-blocking read-receipt error
      }
    }
  };

  const handleMarkAllRead = async () => {
    try {
      setMarkingRead(true);
      if (parentService.markAllAnnouncementsRead) {
        await parentService.markAllAnnouncementsRead({ student_id: activeChildId });
      }
      setAnnouncements((prev) => prev.map((a) => ({ ...a, is_read: true, unread: false })));
    } finally {
      setMarkingRead(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[380px] gap-2.5 text-xs text-slate-500">
        <RefreshCw className="w-6 h-6 animate-spin text-[#085447]" />
        <span>Loading announcements...</span>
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
          onClick={fetchAnnouncements}
          className="px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-10">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#085447]">
            COLLEGE UPDATES
          </p>
          <h1 className="text-2xl sm:text-[28px] font-extrabold text-slate-900 tracking-tight mt-0.5">
            The latest, without the noise
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Important announcements from the principal, teachers, and your child&apos;s department.
          </p>
        </div>

        <button
          type="button"
          disabled={markingRead || unreadCount === 0}
          onClick={handleMarkAllRead}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 disabled:opacity-50 border border-slate-200 text-xs font-bold text-slate-800 shadow-2xs self-start sm:self-auto cursor-pointer"
        >
          <CheckCheck className="w-3.5 h-3.5 text-[#085447]" />
          <span>Mark all as read</span>
        </button>
      </div>

      {/* Filter Tabs + Search Input */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
          {[
            { id: 'ALL', label: 'All notices' },
            { id: 'COLLEGE', label: 'College' },
            { id: 'DEPARTMENT', label: 'Department' },
            { id: 'UNREAD', label: `Unread · ${unreadCount}` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategoryTab(tab.id)}
              className={`px-3.5 py-1.5 rounded-lg transition cursor-pointer ${
                categoryTab === tab.id
                  ? 'bg-[#E6F2EF] text-[#085447]'
                  : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search announcements"
            className="w-full pl-9 pr-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-800 outline-none focus:border-[#085447]"
          />
        </div>
      </div>

      {/* Split Layout: Notice Board List (Left) & Detail Reader (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Notice List */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Your notice board</h2>
            <span className="text-[11px] text-slate-400">
              {filteredAnnouncements.length} notices · newest first
            </span>
          </div>

          {filteredAnnouncements.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              No announcements match the selected filter.
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredAnnouncements.map((item) => {
                const isSelected = activeNotice?.id === item.id;
                const isUnread = item.is_read === false || item.unread === true;
                const badgeText =
                  item.badge_label ||
                  (item.is_pinned ? 'PINNED' : item.category || item.scope || 'NOTICE');

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectNotice(item)}
                    className={`w-full text-left p-3.5 rounded-xl border transition cursor-pointer space-y-1 ${
                      isSelected
                        ? 'bg-[#EAF6F2] border-emerald-200/80'
                        : 'bg-white border-slate-100 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[9.5px] font-extrabold uppercase tracking-wider text-[#085447]">
                        {badgeText}
                      </span>
                      {isUnread && (
                        <span className="w-2 h-2 rounded-full bg-emerald-600 shrink-0" />
                      )}
                    </div>

                    <p className="text-xs sm:text-sm font-bold text-slate-900 leading-snug">
                      {item.title}
                    </p>

                    {(item.posted_by || item.author_name || item.date_label) && (
                      <p className="text-[11px] text-slate-400">
                        {[item.posted_by || item.author_name, item.date_label]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}

                    {(item.summary || item.excerpt) && (
                      <p className="text-xs text-slate-500 line-clamp-2 pt-0.5">
                        {item.summary || item.excerpt}
                      </p>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Full Notice Reader */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-7 space-y-5">
          {!activeNotice ? (
            <div className="py-12 text-center text-xs text-slate-400">
              Select an announcement to view full details.
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {activeNotice.is_pinned && (
                    <span className="px-2.5 py-0.5 rounded-md bg-[#EAF6F2] text-[#085447] text-[10px] font-extrabold uppercase">
                      PINNED
                    </span>
                  )}
                  {(activeNotice.category || activeNotice.scope) && (
                    <span className="px-2.5 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-bold">
                      {activeNotice.category || activeNotice.scope}
                    </span>
                  )}
                </div>

                {activeNotice.is_pinned && (
                  <Pin className="w-4 h-4 text-slate-500 shrink-0" />
                )}
              </div>

              <div className="border-b border-slate-100 pb-4 space-y-1.5">
                <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
                  {activeNotice.title}
                </h2>
                <p className="text-xs text-slate-400">
                  {[
                    activeNotice.posted_by || activeNotice.author_name,
                    activeNotice.published_at_label || activeNotice.date_label,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>

              <div className="space-y-3 text-xs sm:text-sm text-slate-600 leading-relaxed whitespace-pre-line">
                {activeNotice.body || activeNotice.content || activeNotice.summary || ''}
              </div>

              {activeNotice.note_box && (
                <div className="rounded-xl bg-[#F4F8F6] border border-emerald-200/60 p-4 space-y-1 text-xs">
                  <p className="font-bold text-[#085447]">Please note</p>
                  <p className="text-slate-600 whitespace-pre-line">{activeNotice.note_box}</p>
                </div>
              )}

              {activeNotice.attachment_url && (
                <a
                  href={activeNotice.attachment_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  download
                  className="rounded-xl bg-[#F8FAF9] hover:bg-[#EAF6F2] border border-slate-200/80 p-3.5 flex items-center justify-between gap-3 transition"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-[#EAF6F2] text-[#085447] flex items-center justify-center shrink-0">
                      <FileText className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 truncate">
                        {activeNotice.attachment_name || 'Schedule / Attachment.pdf'}
                      </p>
                      {activeNotice.attachment_meta && (
                        <p className="text-[11px] text-slate-400 truncate">
                          {activeNotice.attachment_meta}
                        </p>
                      )}
                    </div>
                  </div>

                  <span className="inline-flex items-center gap-1 text-xs font-bold text-[#085447] shrink-0">
                    <span>Download</span>
                    <Download className="w-3.5 h-3.5" />
                  </span>
                </a>
              )}

              {activeNotice.audience_label && (
                <p className="text-[11px] text-slate-400 pt-2 border-t border-slate-100">
                  Audience: {activeNotice.audience_label}
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}