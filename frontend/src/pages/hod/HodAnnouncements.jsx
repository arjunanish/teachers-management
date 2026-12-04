import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Calendar,
  CheckCheck,
  CheckCircle2,
  Edit3,
  Inbox,
  Loader2,
  Megaphone,
  Pin,
  Plus,
  Search,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import apiClient from '../../api/client';

const normalizeList = (data) => (Array.isArray(data) ? data : data?.results || []);

const PRIORITY_STYLES = {
  URGENT: 'bg-rose-50 text-rose-700 border-rose-200',
  EVENT: 'bg-amber-50 text-amber-800 border-amber-200',
  NORMAL: 'bg-slate-100 text-slate-700 border-slate-200',
};

const TARGET_OPTION_LABELS = {
  DEPT_FACULTY: 'Department Faculty',
  SPECIFIC_CLASS: 'Selected Class / Batch',
  DEPT_STUDENTS: 'All Department Students',
  CLASS_TEACHER: 'Class Teacher(s)',
  SELECTED_STUDENTS: 'Specific Student(s)',
  PRINCIPAL: 'Principal',
};

const EMPTY_FORM = {
  title: '',
  message: '',
  priority: 'NORMAL',
  due_date: '',
  is_pinned: false,
  year_number: '',
  semester_number: '',
  academic_class_id: '',
  recipient_groups: ['SPECIFIC_CLASS', 'DEPT_FACULTY'],
  selected_student_ids: [],
};

export default function HodAnnouncements() {
  const [activeTab, setActiveTab] = useState('sent'); // 'sent' | 'inbox'
  const [sentNotices, setSentNotices] = useState([]);
  const [inboxNotices, setInboxNotices] = useState([]);
  const [targetingOptions, setTargetingOptions] = useState(null);
  const [classStudents, setClassStudents] = useState([]);
  const [loadingStudents, setLoadingStudents] = useState(false);

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState({ type: '', text: '' });

  const [searchQuery, setSearchQuery] = useState('');
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingNotice, setEditingNotice] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [studentSearch, setStudentSearch] = useState('');

  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast((prev) => (prev.text === text ? { type: '', text: '' } : prev)), 4000);
  };

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const [sentRes, inboxRes, optRes] = await Promise.all([
        apiClient.get('/notifications/', { params: { scope: 'manage' } }),
        apiClient.get('/notifications/', { params: { scope: 'inbox' } }),
        apiClient.get('/notifications/targeting-options/').catch(() => ({ data: null })),
      ]);
      setSentNotices(normalizeList(sentRes.data));
      setInboxNotices(normalizeList(inboxRes.data));
      setTargetingOptions(optRes.data);
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to load department announcements.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const availableSemesters = useMemo(() => {
    const raw = Array.isArray(targetingOptions?.semesters) ? targetingOptions.semesters : [];
    if (!form.year_number) return raw;
    const yr = Number(form.year_number);
    return raw.filter((s) => Number(s) === yr * 2 - 1 || Number(s) === yr * 2);
  }, [targetingOptions, form.year_number]);

  const availableClasses = useMemo(() => {
    const list = Array.isArray(targetingOptions?.classes) ? targetingOptions.classes : [];
    return list.filter((c) => {
      if (form.year_number && Number(c.year_number) !== Number(form.year_number)) return false;
      if (form.semester_number) {
        const sems = Array.isArray(c.semesters) && c.semesters.length > 0 ? c.semesters : [c.semester_number];
        if (!sems.map(Number).includes(Number(form.semester_number))) return false;
      }
      return true;
    });
  }, [targetingOptions, form.year_number, form.semester_number]);

  useEffect(() => {
    if (!composerOpen) return;
    if (!form.academic_class_id) {
      const base = Array.isArray(targetingOptions?.students) ? targetingOptions.students : [];
      setClassStudents(
        base.filter((st) => {
          if (form.year_number && Number(st.year_number) !== Number(form.year_number)) return false;
          if (form.semester_number && Number(st.semester_number) !== Number(form.semester_number)) return false;
          return true;
        })
      );
      return;
    }

    let cancelled = false;
    const fetchStudents = async () => {
      try {
        setLoadingStudents(true);
        const params = { class_id: form.academic_class_id };
        if (form.semester_number) params.semester_number = form.semester_number;
        const res = await apiClient.get('/notifications/class-students/', { params });
        if (!cancelled) {
          const list = Array.isArray(res.data)
            ? res.data
            : Array.isArray(res.data?.students)
            ? res.data.students
            : [];
          setClassStudents(list);
        }
      } catch {
        if (!cancelled) setClassStudents([]);
      } finally {
        if (!cancelled) setLoadingStudents(false);
      }
    };
    fetchStudents();
    return () => {
      cancelled = true;
    };
  }, [composerOpen, form.academic_class_id, form.semester_number, form.year_number, targetingOptions]);

  const filteredModalStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    return classStudents.filter((st) => {
      if (!q) return true;
      return `${st.name || ''} ${st.admission_number || ''} ${st.roll_number || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [classStudents, studentSearch]);

  const openCreateModal = () => {
    setEditingNotice(null);
    setForm(EMPTY_FORM);
    setStudentSearch('');
    setComposerOpen(true);
  };

  const openEditModal = (notice) => {
    setEditingNotice(notice);
    setForm({
      ...EMPTY_FORM,
      title: notice.title || '',
      message: notice.message || '',
      priority: notice.priority || 'NORMAL',
      due_date: notice.due_date ? String(notice.due_date).slice(0, 16) : '',
      is_pinned: Boolean(notice.is_pinned),
    });
    setComposerOpen(true);
  };

  const toggleGroup = (key) => {
    setForm((prev) => ({
      ...prev,
      recipient_groups: prev.recipient_groups.includes(key)
        ? prev.recipient_groups.filter((g) => g !== key)
        : [...prev.recipient_groups, key],
    }));
  };

  const toggleStudent = (id) => {
    const idStr = String(id);
    setForm((prev) => ({
      ...prev,
      selected_student_ids: prev.selected_student_ids.includes(idStr)
        ? prev.selected_student_ids.filter((x) => x !== idStr)
        : [...prev.selected_student_ids, idStr],
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.title.trim() || !form.message.trim()) {
      showToast('error', 'Title and message are required.');
      return;
    }

    try {
      setSubmitting(true);
      if (editingNotice) {
        await apiClient.patch(`/notifications/${editingNotice.id}/`, {
          title: form.title.trim(),
          message: form.message.trim(),
          priority: form.priority,
          due_date: form.due_date || null,
          is_pinned: form.is_pinned,
        });
        showToast('success', 'Announcement updated.');
      } else {
        if (form.recipient_groups.length === 0) {
          showToast('error', 'Select at least one recipient group.');
          setSubmitting(false);
          return;
        }
        await apiClient.post('/notifications/create-notice/', {
          title: form.title.trim(),
          message: form.message.trim(),
          priority: form.priority,
          due_date: form.due_date || null,
          is_pinned: form.is_pinned,
          year_number: form.year_number ? Number(form.year_number) : null,
          semester_number: form.semester_number ? Number(form.semester_number) : null,
          academic_class_id: form.academic_class_id ? Number(form.academic_class_id) : null,
          recipient_groups: form.recipient_groups,
          selected_student_ids: form.selected_student_ids,
          status: 'PUBLISHED',
        });
        showToast('success', 'Department announcement published.');
        setActiveTab('sent');
      }
      setComposerOpen(false);
      await loadData();
    } catch (err) {
      showToast('error', err?.response?.data?.detail || 'Failed to save announcement.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTogglePin = async (id) => {
    try {
      await apiClient.patch(`/notifications/${id}/toggle-pin/`);
      await loadData();
    } catch {
      showToast('error', 'Failed to toggle pin.');
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this department announcement?')) return;
    try {
      await apiClient.delete(`/notifications/${id}/`);
      showToast('success', 'Announcement deleted.');
      await loadData();
    } catch {
      showToast('error', 'Failed to delete announcement.');
    }
  };

  const handleMarkRead = async (id) => {
    try {
      await apiClient.post(`/notifications/${id}/mark-read/`);
      setInboxNotices((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
    } catch {
      // Ignore silent read error
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await apiClient.post('/notifications/mark-all-read/');
      setInboxNotices((prev) => prev.map((n) => ({ ...n, is_read: true })));
    } catch {
      showToast('error', 'Failed to mark notices read.');
    }
  };

  const displayedList = useMemo(() => {
    const src = activeTab === 'sent' ? sentNotices : inboxNotices;
    const q = searchQuery.trim().toLowerCase();
    return src.filter((n) => {
      if (!q) return true;
      return `${n.title || ''} ${n.message || ''} ${n.sender_name || ''} ${n.target_summary || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [activeTab, sentNotices, inboxNotices, searchQuery]);

  const unreadCount = useMemo(() => inboxNotices.filter((n) => !n.is_read).length, [inboxNotices]);
  const targetOptions = Array.isArray(targetingOptions?.target_options) ? targetingOptions.target_options : [];

  return (
    <div className="space-y-4 text-slate-800 max-w-6xl mx-auto">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Megaphone className="w-5 h-5 text-[#085447]" />
            Department Announcements
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {targetingOptions?.department?.name
              ? `${targetingOptions.department.name} · Publish circulars to faculty, class teachers, batches, or specific students.`
              : 'Publish announcements across department faculty and students, and view incoming notices.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeTab === 'inbox' && unreadCount > 0 && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <CheckCheck className="w-3.5 h-3.5 text-[#085447]" />
              Mark All Read
            </button>
          )}
          <button
            type="button"
            onClick={openCreateModal}
            className="px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            New Announcement
          </button>
        </div>
      </div>

      {toast.text && (
        <div
          className={`px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between border ${
            toast.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-rose-50 text-rose-800 border-rose-200'
          }`}
        >
          <span>{toast.text}</span>
          <button type="button" onClick={() => setToast({ type: '', text: '' })} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Tabs + Search */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl self-start">
          <button
            type="button"
            onClick={() => setActiveTab('sent')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'sent' ? 'bg-white text-[#085447] shadow-2xs' : 'text-slate-600'
            }`}
          >
            <Send className="w-3.5 h-3.5" />
            Published ({sentNotices.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('inbox')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'inbox' ? 'bg-white text-[#085447] shadow-2xs' : 'text-slate-600'
            }`}
          >
            <Inbox className="w-3.5 h-3.5" />
            Inbox / Official ({inboxNotices.length})
            {unreadCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-[#085447] text-white text-[10px]">
                {unreadCount}
              </span>
            )}
          </button>
        </div>

        <div className="relative min-w-[240px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search announcements..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-[#085447]/25"
          />
        </div>
      </div>

      {/* Feed */}
      {loading ? (
        <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
          <span className="text-xs font-semibold">Loading announcements...</span>
        </div>
      ) : error ? (
        <div className="bg-white rounded-xl border border-rose-200 p-6 text-center text-xs font-semibold text-rose-700">
          {error}
        </div>
      ) : displayedList.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-200 py-14 text-center space-y-2">
          <Bell className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-xs font-semibold text-slate-500">
            {activeTab === 'sent'
              ? 'No department announcements published yet.'
              : 'No incoming notices found in your inbox.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {displayedList.map((n) => {
            const pStyle = PRIORITY_STYLES[n.priority] || PRIORITY_STYLES.NORMAL;
            return (
              <div
                key={n.id}
                className={`bg-white rounded-2xl border p-4 shadow-2xs ${
                  activeTab === 'inbox' && !n.is_read
                    ? 'border-[#085447]/40 ring-1 ring-[#085447]/10'
                    : 'border-slate-200/90'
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
                      <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${pStyle}`}>
                        {n.priority || 'NORMAL'}
                      </span>
                      {n.sender_role && (
                        <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold">
                          {n.sender_role}
                        </span>
                      )}
                    </div>
                    <h3 className="text-sm font-bold text-slate-900">{n.title}</h3>
                    <p className="text-xs text-slate-700 whitespace-pre-line leading-relaxed">{n.message}</p>
                  </div>

                  <div className="flex sm:flex-col items-end justify-between gap-2 shrink-0 text-[11px] text-slate-500">
                    <span>{n.created_at_formatted || n.created_at?.slice(0, 10)}</span>
                    <div className="flex items-center gap-1.5">
                      {activeTab === 'inbox' && !n.is_read && (
                        <button
                          type="button"
                          onClick={() => handleMarkRead(n.id)}
                          className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3 h-3" /> Mark Read
                        </button>
                      )}
                      {activeTab === 'sent' && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleTogglePin(n.id)}
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                          >
                            <Pin className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(n)}
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(n.id)}
                            className="p-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                  {n.sender_name && (
                    <span>
                      Sender: <strong className="text-slate-700">{n.sender_name}</strong>
                    </span>
                  )}
                  {n.target_summary && (
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                      Audience: {n.target_summary}
                    </span>
                  )}
                  {n.year_number && (
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                      Year {n.year_number}
                    </span>
                  )}
                  {n.semester_number && (
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                      Semester {n.semester_number}
                    </span>
                  )}
                  {n.academic_class_name && (
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                      {n.academic_class_name}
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

      {/* Composer Modal */}
      {composerOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl max-h-[92vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {editingNotice ? 'Edit Department Announcement' : 'New Department Announcement'}
                </h2>
                <p className="text-[11px] text-slate-500">
                  Saved directly to PostgreSQL and delivered immediately to selected recipients.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Title <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={form.title}
                  onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Message <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={4}
                  required
                  value={form.message}
                  onChange={(e) => setForm((f) => ({ ...f, message: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Priority</label>
                  <select
                    value={form.priority}
                    onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="NORMAL">Normal</option>
                    <option value="URGENT">Urgent</option>
                    <option value="EVENT">Event / Deadline</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Due / Target Date</label>
                  <input
                    type="date"
                    value={form.due_date ? String(form.due_date).slice(0, 10) : ''}
                    onChange={(e) => setForm((f) => ({ ...f, due_date: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>

                <div className="flex items-end pb-2">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.is_pinned}
                      onChange={(e) => setForm((f) => ({ ...f, is_pinned: e.target.checked }))}
                      className="rounded border-slate-300 text-[#085447]"
                    />
                    Pin notice
                  </label>
                </div>
              </div>

              {!editingNotice && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-3">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    Year / Semester / Batch & Recipients
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Year</label>
                      <select
                        value={form.year_number}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            year_number: e.target.value,
                            semester_number: '',
                            academic_class_id: '',
                            selected_student_ids: [],
                          }))
                        }
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                      >
                        <option value="">All Department Years</option>
                        {(targetingOptions?.years || []).map((y) => (
                          <option key={y.year_number} value={y.year_number}>
                            {y.label || `Year ${y.year_number}`}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Semester</label>
                      <select
                        value={form.semester_number}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            semester_number: e.target.value,
                            academic_class_id: '',
                            selected_student_ids: [],
                          }))
                        }
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                      >
                        <option value="">All Semesters</option>
                        {availableSemesters.map((sem) => (
                          <option key={sem} value={sem}>
                            Semester {sem}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Batch / Class</label>
                      <select
                        value={form.academic_class_id}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            academic_class_id: e.target.value,
                            selected_student_ids: [],
                          }))
                        }
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                      >
                        <option value="">All Matching Classes</option>
                        {availableClasses.map((cls) => (
                          <option key={cls.id} value={cls.id}>
                            {cls.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <p className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-[#085447]" />
                      Target Recipients
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {targetOptions.map((opt) => {
                        const optVal = typeof opt === 'string' ? opt : opt.value;
                        const optLabel =
                          typeof opt === 'string'
                            ? TARGET_OPTION_LABELS[opt] || opt
                            : opt.label || TARGET_OPTION_LABELS[optVal] || optVal;
                        const selected = form.recipient_groups.includes(optVal);
                        return (
                          <button
                            key={optVal}
                            type="button"
                            onClick={() => toggleGroup(optVal)}
                            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                              selected
                                ? 'bg-[#085447] text-white border-[#085447]'
                                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                            }`}
                          >
                            {optLabel}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {form.recipient_groups.includes('SELECTED_STUDENTS') && (
                    <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={studentSearch}
                          onChange={(e) => setStudentSearch(e.target.value)}
                          placeholder="Search student..."
                          className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                        />
                      </div>
                      {loadingStudents ? (
                        <div className="py-3 text-center text-xs text-slate-400">Loading students...</div>
                      ) : (
                        <div className="max-h-40 overflow-y-auto divide-y divide-slate-100">
                          {filteredModalStudents.map((st) => (
                            <label
                              key={st.id}
                              className="flex items-center justify-between gap-2 py-1.5 px-1 text-xs cursor-pointer"
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={form.selected_student_ids.includes(String(st.id))}
                                  onChange={() => toggleStudent(st.id)}
                                  className="rounded border-slate-300 text-[#085447]"
                                />
                                <span className="font-semibold text-slate-800 truncate">{st.name}</span>
                              </span>
                              <span className="text-[10px] font-mono text-slate-500">
                                {st.admission_number || st.roll_number}
                              </span>
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setComposerOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  {editingNotice ? 'Update' : 'Publish'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
