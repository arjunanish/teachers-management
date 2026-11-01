import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Search,
  Pin,
  Edit2,
  Trash2,
  Plus,
  Send,
  Calendar,
  Clock,
  ArrowUpDown,
  Check,
  X,
  ChevronDown,
  Users,
  Loader2,
  Building2,
  Shield,
  GraduationCap
} from 'lucide-react';
import apiClient from '../../api/client';

export default function TeacherNotices() {
  const [notices, setNotices] = useState([]);
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);

  // Filter & Search State
  const [activeTab, setActiveTab] = useState('ALL'); // ALL | PUBLISHED | DRAFT | PINNED
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('NEWEST'); // NEWEST | OLDEST

  // Form State
  const [editingNoticeId, setEditingNoticeId] = useState(null);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [targetAudience, setTargetAudience] = useState('ENTIRE_CLASS');
  const [selectedStudentIds, setSelectedStudentIds] = useState([]);
  const [showStudentDropdown, setShowStudentDropdown] = useState(false);
  const [studentSearch, setStudentSearch] = useState('');
  const [publishDateTime, setPublishDateTime] = useState('2026-10-06T09:00');
  const [isPinned, setIsPinned] = useState(false);

  const formRef = useRef(null);

  // 1. Fetch Current User, Managed Notices, and Class Roster
  const loadNoticesData = async () => {
    try {
      setLoading(true);
      const [userRes, noticesRes, studentsRes] = await Promise.all([
        apiClient.get('/auth/users/me/').catch(() => ({ data: null })),
        apiClient.get('/notifications/?scope=manage'), // 🔥 സ്വന്തം നോട്ടീസുകൾ മാത്രം മാനേജ് ചെയ്യാനുള്ള കോൾ
        apiClient.get('/notifications/class-students/')
      ]);

      if (userRes?.data) {
        setCurrentUser(userRes.data);
      }

      const nData = Array.isArray(noticesRes.data)
        ? noticesRes.data
        : (noticesRes.data?.results || []);
      setNotices(nData);

      const sData = Array.isArray(studentsRes.data)
        ? studentsRes.data
        : (studentsRes.data?.results || []);
      setStudents(sData);
    } catch (err) {
      console.error('Failed to load notices or class roster:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadNoticesData();
  }, []);

  // 2. Tab Counts Calculation
  const counts = useMemo(() => {
    return {
      all: notices.length,
      published: notices.filter((n) => n.status === 'PUBLISHED').length,
      drafts: notices.filter((n) => n.status === 'DRAFT').length,
      pinned: notices.filter((n) => Boolean(n.is_pinned)).length
    };
  }, [notices]);

  // 3. Filtered & Sorted Notices List
  const filteredNotices = useMemo(() => {
    let list = notices.filter((n) => {
      if (activeTab === 'PUBLISHED' && n.status !== 'PUBLISHED') return false;
      if (activeTab === 'DRAFT' && n.status !== 'DRAFT') return false;
      if (activeTab === 'PINNED' && !n.is_pinned) return false;

      const q = searchQuery.toLowerCase().trim();
      if (q) {
        const matchTitle = (n.title || '').toLowerCase().includes(q);
        const matchMsg = (n.message || '').toLowerCase().includes(q);
        const matchSummary = (n.target_summary || '').toLowerCase().includes(q);
        if (!matchTitle && !matchMsg && !matchSummary) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      const dateA = new Date(a.created_at || a.publish_date || 0).getTime();
      const dateB = new Date(b.created_at || b.publish_date || 0).getTime();
      return sortBy === 'NEWEST' ? dateB - dateA : dateA - dateB;
    });

    return list;
  }, [notices, activeTab, searchQuery, sortBy]);

  // 4. Form Submit: Publish or Draft
  const handleSaveNotice = async (statusType) => {
    if (!title.trim() || !message.trim()) {
      alert('Please fill in both the notice title and message.');
      return;
    }

    try {
      setSubmitting(true);

      // Build target audience summary text
      let targetSummaryText = 'All 48 students · Class Teacher';
      if (targetAudience === 'SELECTED_STUDENTS') {
        targetSummaryText = `${selectedStudentIds.length} selected students · Class Teacher`;
      } else if (targetAudience === 'HOD_ONLY') {
        targetSummaryText = 'Head of Department (BCA)';
      } else if (targetAudience === 'DEPT_FACULTY') {
        targetSummaryText = 'All Department Faculty · BCA';
      } else if (targetAudience === 'PRINCIPAL') {
        targetSummaryText = 'Principal & Academic Office';
      } else if (targetAudience === 'COLLEGE_ALL') {
        targetSummaryText = 'College-Wide · All Faculty & Students';
      }

      const payload = {
        title: title.trim(),
        message: message.trim(),
        status: statusType,
        is_pinned: isPinned,
        target_audience: targetAudience,
        target_summary: targetSummaryText,
        selected_student_ids: targetAudience === 'SELECTED_STUDENTS' ? selectedStudentIds : [],
        scheduled_at: publishDateTime ? new Date(publishDateTime).toISOString() : null
      };

      if (editingNoticeId) {
        const res = await apiClient.patch(`/notifications/${editingNoticeId}/`, payload);
        setNotices((prev) => prev.map((n) => (n.id === editingNoticeId ? res.data : n)));
        setEditingNoticeId(null);
      } else {
        const res = await apiClient.post('/notifications/create-notice/', payload);
        setNotices((prev) => [res.data, ...prev]);
      }

      // Reset form
      setTitle('');
      setMessage('');
      setTargetAudience('ENTIRE_CLASS');
      setSelectedStudentIds([]);
      setIsPinned(false);
    } catch (err) {
      console.error('Failed to save notice:', err);
      alert('Failed to save notice. Please check your backend connection.');
    } finally {
      setSubmitting(false);
    }
  };

  // 5. Pin / Unpin Toggle
  const handleTogglePin = async (noticeId) => {
    try {
      const res = await apiClient.patch(`/notifications/${noticeId}/toggle-pin/`);
      setNotices((prev) =>
        prev.map((n) => (n.id === noticeId ? { ...n, is_pinned: res.data.is_pinned } : n))
      );
    } catch (err) {
      console.error('Failed to toggle pin:', err);
    }
  };

  // 6. Delete Notice
  const handleDeleteNotice = async (noticeId) => {
    if (!window.confirm('Are you sure you want to delete this notice?')) return;
    try {
      await apiClient.delete(`/notifications/${noticeId}/`);
      setNotices((prev) => prev.filter((n) => n.id !== noticeId));
    } catch (err) {
      console.error('Failed to delete notice:', err);
      if (err.response?.status === 403) {
        alert('Permission Denied: You can only delete notices created by you.');
      } else {
        alert('Failed to delete notice.');
      }
    }
  };

  // 7. Populate Form for Editing
  const handleStartEdit = (n) => {
    setEditingNoticeId(n.id);
    setTitle(n.title || '');
    setMessage(n.message || '');
    setTargetAudience(n.target_audience || 'ENTIRE_CLASS');
    setSelectedStudentIds(n.selected_student_ids || []);
    setIsPinned(Boolean(n.is_pinned));
    formRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16 font-sans text-slate-800">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">Notices</h1>
          <p className="text-xs text-slate-500 mt-1">
            Publish class updates, choose recipients and manage your notice board.
          </p>
        </div>

        <button
          onClick={() => {
            setEditingNoticeId(null);
            setTitle('');
            setMessage('');
            setTargetAudience('ENTIRE_CLASS');
            setSelectedStudentIds([]);
            setIsPinned(false);
            formRef.current?.scrollIntoView({ behavior: 'smooth' });
            document.getElementById('notice-title-input')?.focus();
          }}
          className="px-4 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-sm flex items-center justify-center gap-2 self-start sm:self-auto cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Create notice</span>
        </button>
      </div>

      {/* Main Grid: Left Notices List + Right Create Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Notices Stream (col-span-7) */}
        <div className="lg:col-span-7 space-y-4">
          {/* Tabs */}
          <div className="flex items-center gap-1 border-b border-slate-200 pb-1 overflow-x-auto">
            {[
              { id: 'ALL', label: `All notices (${counts.all})` },
              { id: 'PUBLISHED', label: `Published (${counts.published})` },
              { id: 'DRAFT', label: `Drafts (${counts.drafts})` },
              { id: 'PINNED', label: `Pinned (${counts.pinned})` }
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-2 text-xs font-bold whitespace-nowrap transition cursor-pointer relative ${
                  activeTab === tab.id
                    ? 'text-teal-900 border-b-2 border-teal-800'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Search & Sort Controls */}
          <div className="flex items-center justify-between gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search notices"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-teal-700 shadow-xs"
              />
            </div>

            <div className="relative">
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="appearance-none pl-3 pr-8 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none cursor-pointer shadow-xs focus:border-teal-700"
              >
                <option value="NEWEST">Newest first</option>
                <option value="OLDEST">Oldest first</option>
              </select>
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>
          </div>

          {/* Notice Cards List */}
          {loading ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-16 flex flex-col items-center justify-center space-y-2">
              <Loader2 className="w-6 h-6 text-teal-800 animate-spin" />
              <span className="text-xs font-bold text-slate-500">Loading notices...</span>
            </div>
          ) : filteredNotices.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-16 text-center space-y-2">
              <p className="text-xs font-bold text-slate-600">No notices found</p>
              <p className="text-[11px] text-slate-400">Select another tab or post a new announcement.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredNotices.map((n) => {
                const isDraft = n.status === 'DRAFT';
                const isPinnedNotice = Boolean(n.is_pinned);

                // 🔥 ലോഗിൻ ചെയ്ത യൂസർ ആണോ ഈ നോട്ടീസ് ഉണ്ടാക്കിയത് എന്ന് സുരക്ഷിതമായി പരിശോധിക്കുന്നു
                const isOwner = currentUser
                  ? String(n.sender_id || n.sender?.id || n.sender) === String(currentUser.id)
                  : true;

                return (
                  <div
                    key={n.id}
                    className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-xs hover:border-slate-300 transition space-y-3"
                  >
                    {/* Header: Title + Status Badge */}
                    <div className="flex items-start justify-between gap-3">
                      <h3 className="text-sm font-bold text-slate-900 leading-snug">{n.title}</h3>

                      <div>
                        {isPinnedNotice ? (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                            Pinned
                          </span>
                        ) : isDraft ? (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                            Draft
                          </span>
                        ) : (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                            Published
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Message Body */}
                    <p className="text-xs text-slate-600 leading-relaxed font-normal">{n.message}</p>

                    {/* Footer: Metadata & Actions */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100 text-[11px]">
                      <div className="text-slate-400 font-mono text-[10px] flex items-center gap-1.5 flex-wrap">
                        <span>
                          {isDraft
                            ? `Not published · Saved ${n.created_at ? new Date(n.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : 'Recently'}`
                            : n.created_at
                            ? new Date(n.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
                            : '05 Oct 2026 · 09:15'}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="text-teal-800 font-medium font-sans">
                          {n.target_summary || 'All 48 students · Class Teacher'}
                        </span>
                      </div>

                      {/* Action Buttons: സ്വന്തം നോട്ടീസുകൾക്ക് മാത്രം Edit/Delete */}
                      <div className="flex items-center gap-1.5 self-end sm:self-auto">
                        {isOwner ? (
                          <>
                            <button
                              onClick={() => handleTogglePin(n.id)}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-bold flex items-center gap-1 transition cursor-pointer"
                            >
                              <Pin className={`w-3.5 h-3.5 ${isPinnedNotice ? 'fill-slate-700' : ''}`} />
                              <span>{isPinnedNotice ? 'Unpin' : 'Pin'}</span>
                            </button>

                            <button
                              onClick={() => handleStartEdit(n)}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-bold flex items-center gap-1 transition cursor-pointer"
                            >
                              <Edit2 className="w-3.5 h-3.5 text-slate-500" />
                              <span>Edit</span>
                            </button>

                            <button
                              onClick={() => handleDeleteNotice(n.id)}
                              className="px-2.5 py-1 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-700 text-[11px] font-bold flex items-center gap-1 transition cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete</span>
                            </button>
                          </>
                        ) : (
                          <span className="text-[10px] font-bold text-slate-400 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded-md">
                            Read Only
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Panel: Create / Edit Notice (col-span-5) */}
        <div ref={formRef} className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4">
          <div>
            <h2 className="text-sm font-black text-slate-900">
              {editingNoticeId ? 'Edit notice' : 'Create a notice'}
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">Compose a new class announcement</p>
          </div>

          <div className="space-y-4 text-xs">
            {/* Title */}
            <div>
              <label className="font-bold text-slate-700 block mb-1">Notice title</label>
              <input
                id="notice-title-input"
                type="text"
                placeholder="Internal assessment reminder"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium"
              />
            </div>

            {/* Message */}
            <div>
              <label className="font-bold text-slate-700 block mb-1">Message</label>
              <textarea
                rows={4}
                placeholder="Bring your college ID and arrive 15 minutes before the internal assessment."
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium resize-none"
              />
            </div>

            {/* Target Audience Selector */}
            <div>
              <label className="font-bold text-slate-700 block mb-1.5">Target audience</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setTargetAudience('ENTIRE_CLASS')}
                  className={`py-2 px-3 rounded-xl font-bold border transition text-center cursor-pointer ${
                    targetAudience === 'ENTIRE_CLASS'
                      ? 'bg-[#085447] text-white border-[#085447]'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Entire class
                </button>

                <button
                  type="button"
                  onClick={() => setTargetAudience('SELECTED_STUDENTS')}
                  className={`py-2 px-3 rounded-xl font-bold border transition text-center cursor-pointer ${
                    targetAudience === 'SELECTED_STUDENTS'
                      ? 'bg-[#085447] text-white border-[#085447]'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Selected students
                </button>
              </div>

              {/* Advanced Authority Scope */}
              <div className="mt-2 pt-2 border-t border-slate-100">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1.5">
                  Or target faculty & administration
                </span>
                <select
                  value={targetAudience.startsWith('CLASS') || targetAudience === 'ENTIRE_CLASS' || targetAudience === 'SELECTED_STUDENTS' ? '' : targetAudience}
                  onChange={(e) => {
                    if (e.target.value) setTargetAudience(e.target.value);
                  }}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-medium outline-none text-xs text-slate-700 cursor-pointer focus:border-teal-700"
                >
                  <option value="">Choose academic authority level...</option>
                  <option value="HOD_ONLY">Head of Department (HOD) Only</option>
                  <option value="DEPT_FACULTY">All Department Faculty & Subject Teachers</option>
                  <option value="PRINCIPAL">Principal & Academic Office</option>
                  <option value="COLLEGE_ALL">Entire College (Admin, HOD, All Faculty & Students)</option>
                </select>
              </div>
            </div>

            {/* Selected Students Dropdown */}
            {targetAudience === 'SELECTED_STUDENTS' && (
              <div className="space-y-2">
                <label className="font-bold text-slate-700 block">Select students</label>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowStudentDropdown(!showStudentDropdown)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-left flex items-center justify-between text-xs font-medium cursor-pointer"
                  >
                    <span>
                      {selectedStudentIds.length === 0
                        ? 'Select students...'
                        : `${selectedStudentIds.length} students selected`}
                    </span>
                    <ChevronDown className="w-4 h-4 text-slate-400" />
                  </button>

                  {showStudentDropdown && (
                    <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl p-2 max-h-52 overflow-y-auto space-y-1">
                      <input
                        type="text"
                        placeholder="Search student by name or roll..."
                        value={studentSearch}
                        onChange={(e) => setStudentSearch(e.target.value)}
                        className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs outline-none mb-1"
                      />
                      {students
                        .filter((s) => (s.name || '').toLowerCase().includes(studentSearch.toLowerCase()))
                        .map((s) => {
                          const isSel = selectedStudentIds.includes(s.id);
                          return (
                            <div
                              key={s.id}
                              onClick={() => {
                                if (isSel) {
                                  setSelectedStudentIds(selectedStudentIds.filter((id) => id !== s.id));
                                } else {
                                  setSelectedStudentIds([...selectedStudentIds, s.id]);
                                }
                              }}
                              className={`p-1.5 rounded-lg text-xs flex items-center justify-between cursor-pointer ${
                                isSel ? 'bg-teal-50 text-teal-900 font-bold' : 'hover:bg-slate-50 text-slate-700'
                              }`}
                            >
                              <span>{s.name} ({s.admission_number || s.roll_number || 'BCA'})</span>
                              {isSel && <Check className="w-3.5 h-3.5 text-teal-700" />}
                            </div>
                          );
                        })}
                    </div>
                  )}
                </div>

                {selectedStudentIds.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {selectedStudentIds.map((id) => {
                      const student = students.find((s) => s.id === id);
                      return (
                        <span
                          key={id}
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200"
                        >
                          {student?.name || 'Student'}
                          <X
                            className="w-3 h-3 cursor-pointer hover:text-rose-600"
                            onClick={() =>
                              setSelectedStudentIds(selectedStudentIds.filter((sid) => sid !== id))
                            }
                          />
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Publish Date & Time */}
            <div>
              <label className="font-bold text-slate-700 block mb-1">Publish date & time</label>
              <input
                type="datetime-local"
                value={publishDateTime}
                onChange={(e) => setPublishDateTime(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium text-xs text-slate-700"
              />
            </div>

            {/* Pin to Notice Board Checkbox */}
            <label className="flex items-center gap-2.5 p-2 rounded-xl cursor-pointer">
              <input
                type="checkbox"
                checked={isPinned}
                onChange={(e) => setIsPinned(e.target.checked)}
                className="w-4 h-4 rounded text-teal-800 border-slate-300 focus:ring-teal-700 cursor-pointer"
              />
              <span className="font-bold text-slate-700 text-xs">Pin to notice board</span>
            </label>

            {/* Action Buttons */}
            <div className="flex items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={() => handleSaveNotice('DRAFT')}
                disabled={submitting}
                className="w-1/2 py-2 border border-slate-200 rounded-xl font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer text-xs"
              >
                Save draft
              </button>

              <button
                type="button"
                onClick={() => handleSaveNotice('PUBLISHED')}
                disabled={submitting}
                className="w-1/2 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl font-bold transition shadow-sm flex items-center justify-center gap-2 cursor-pointer text-xs"
              >
                {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                <span>Publish notice</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}