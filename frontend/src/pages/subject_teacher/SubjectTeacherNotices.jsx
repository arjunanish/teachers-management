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
import subjectTeacherService from '../../api/subjectTeacher';

const PRIORITY_STYLES = {
  URGENT: 'bg-rose-50 text-rose-700 border-rose-200',
  EVENT: 'bg-amber-50 text-amber-800 border-amber-200',
  NORMAL: 'bg-slate-100 text-slate-700 border-slate-200',
};

const TARGET_OPTION_LABELS = {
  CLASS_STUDENTS: 'All Students in Class',
  ENTIRE_CLASS: 'All Students in Class',
  SPECIFIC_CLASS: 'Class / Batch Students',
  SELECTED_STUDENTS: 'Specific Student(s)',
  CLASS_TEACHER: 'Class Teacher(s)',
  HOD_ONLY: 'Head of Department (HOD)',
  DEPT_FACULTY: 'Department Faculty',
  DEPT_STUDENTS: 'All Department Students',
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
  recipient_groups: ['CLASS_STUDENTS'],
  selected_student_ids: [],
};

export default function SubjectTeacherNotices() {
  const [activeTab, setActiveTab] = useState('inbox'); // 'inbox' | 'sent'
  const [inboxNotices, setInboxNotices] = useState([]);
  const [sentNotices, setSentNotices] = useState([]);
  const [targetingOptions, setTargetingOptions] = useState(null);
  const [classStudents, setClassStudents] = useState([]);
  const [loadingStudents, setLoadingStudents] = useState(false);

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState({ type: '', text: '' });

  // Search / filters
  const [searchQuery, setSearchQuery] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);

  // Composer modal state
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingNotice, setEditingNotice] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [studentSearch, setStudentSearch] = useState('');

  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast((prev) => (prev.text === text ? { type: '', text: '' } : prev)), 4000);
  };

  const loadAll = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const [inboxRes, sentRes, optRes] = await Promise.all([
        subjectTeacherService.getNotices({ scope: 'inbox' }),
        subjectTeacherService.getNotices({ scope: 'manage' }),
        subjectTeacherService.getNoticeTargetingOptions().catch(() => null),
      ]);
      setInboxNotices(Array.isArray(inboxRes) ? inboxRes : []);
      setSentNotices(Array.isArray(sentRes) ? sentRes : []);
      setTargetingOptions(optRes);
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to load notices.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Available classes filtered by Year & Semester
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

  const availableSemesters = useMemo(() => {
    const raw = Array.isArray(targetingOptions?.semesters) ? targetingOptions.semesters : [];
    if (!form.year_number) return raw;
    const yr = Number(form.year_number);
    return raw.filter((s) => Number(s) === yr * 2 - 1 || Number(s) === yr * 2);
  }, [targetingOptions, form.year_number]);

  // Fetch students when academic_class_id or semester_number changes while composer is open
  useEffect(() => {
    if (!composerOpen) return;
    if (!form.academic_class_id) {
      // Fall back to preloaded authorized students filtered by year/semester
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
        const res = await subjectTeacherService.getNoticeClassStudents(
          form.academic_class_id,
          form.semester_number
        );
        if (!cancelled) {
          const list = Array.isArray(res) ? res : Array.isArray(res?.students) ? res.students : [];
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
    const defaultClass = targetingOptions?.classes?.[0];
    setEditingNotice(null);
    setForm({
      ...EMPTY_FORM,
      year_number: defaultClass?.year_number ? String(defaultClass.year_number) : '',
      semester_number: defaultClass?.semester_number ? String(defaultClass.semester_number) : '',
      academic_class_id: defaultClass?.id ? String(defaultClass.id) : '',
      recipient_groups: ['CLASS_STUDENTS'],
      selected_student_ids: [],
    });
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
      year_number: notice.year_number ? String(notice.year_number) : '',
      semester_number: notice.semester_number ? String(notice.semester_number) : '',
      academic_class_id: notice.academic_class ? String(notice.academic_class) : '',
    });
    setComposerOpen(true);
  };

  const toggleRecipientGroup = (groupKey) => {
    setForm((prev) => {
      const exists = prev.recipient_groups.includes(groupKey);
      const next = exists
        ? prev.recipient_groups.filter((g) => g !== groupKey)
        : [...prev.recipient_groups, groupKey];
      return { ...prev, recipient_groups: next };
    });
  };

  const toggleStudentSelection = (studentId) => {
    setForm((prev) => {
      const idStr = String(studentId);
      const exists = prev.selected_student_ids.includes(idStr);
      return {
        ...prev,
        selected_student_ids: exists
          ? prev.selected_student_ids.filter((id) => id !== idStr)
          : [...prev.selected_student_ids, idStr],
      };
    });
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
        await subjectTeacherService.updateNotice(editingNotice.id, {
          title: form.title.trim(),
          message: form.message.trim(),
          priority: form.priority,
          due_date: form.due_date || null,
          is_pinned: form.is_pinned,
        });
        showToast('success', 'Announcement updated.');
      } else {
        if (form.recipient_groups.length === 0) {
          showToast('error', 'Select at least one target recipient group.');
          setSubmitting(false);
          return;
        }
        if (
          form.recipient_groups.includes('SELECTED_STUDENTS') &&
          form.selected_student_ids.length === 0
        ) {
          showToast('error', 'Select at least one student for Specific Students.');
          setSubmitting(false);
          return;
        }
        await subjectTeacherService.createNotice({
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
        showToast('success', 'Announcement sent to selected recipients.');
        setActiveTab('sent');
      }
      setComposerOpen(false);
      await loadAll();
    } catch (err) {
      showToast('error', err?.response?.data?.detail || 'Failed to save announcement.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleMarkRead = async (id) => {
    try {
      await subjectTeacherService.markNoticeRead(id);
      setInboxNotices((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
    } catch {
      // Ignore silent read failure
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await subjectTeacherService.markAllNoticesRead();
      setInboxNotices((prev) => prev.map((n) => ({ ...n, is_read: true })));
      showToast('success', 'All notices marked as read.');
    } catch {
      showToast('error', 'Failed to mark notices as read.');
    }
  };

  const handleTogglePin = async (id) => {
    try {
      await subjectTeacherService.togglePinNotice(id);
      await loadAll();
    } catch {
      showToast('error', 'Failed to toggle pin.');
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this announcement permanently?')) return;
    try {
      await subjectTeacherService.deleteNotice(id);
      showToast('success', 'Announcement deleted.');
      await loadAll();
    } catch (err) {
      showToast('error', err?.response?.data?.detail || 'Failed to delete announcement.');
    }
  };

  const displayedList = useMemo(() => {
    const source = activeTab === 'inbox' ? inboxNotices : sentNotices;
    const q = searchQuery.trim().toLowerCase();
    return source.filter((item) => {
      if (activeTab === 'inbox' && unreadOnly && item.is_read) return false;
      if (q) {
        const hay = `${item.title || ''} ${item.message || ''} ${item.sender_name || ''} ${item.target_summary || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeTab, inboxNotices, sentNotices, searchQuery, unreadOnly]);

  const unreadCount = useMemo(() => inboxNotices.filter((n) => !n.is_read).length, [inboxNotices]);
  const targetOptions = Array.isArray(targetingOptions?.target_options) ? targetingOptions.target_options : [];

  return (
    <div className="space-y-4 text-slate-800 max-w-6xl mx-auto">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Megaphone className="w-5 h-5 text-[#085447]" />
            Notices & Announcements
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            View Principal and department notices, or publish targeted announcements by Year, Semester, Batch, and Recipients.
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
            className="px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer"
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

      {/* Tabs & Filters */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl self-start">
          <button
            type="button"
            onClick={() => setActiveTab('inbox')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'inbox'
                ? 'bg-white text-[#085447] shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Inbox className="w-3.5 h-3.5" />
            Official & Received ({inboxNotices.length})
            {unreadCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-[#085447] text-white text-[10px]">
                {unreadCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('sent')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'sent'
                ? 'bg-white text-[#085447] shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Send className="w-3.5 h-3.5" />
            My Announcements ({sentNotices.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[210px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title, sender, or message..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-[#085447]/25"
            />
          </div>
          {activeTab === 'inbox' && (
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={unreadOnly}
                onChange={(e) => setUnreadOnly(e.target.checked)}
                className="rounded border-slate-300 text-[#085447]"
              />
              Unread only
            </label>
          )}
        </div>
      </div>

      {/* Notices Feed */}
      {loading ? (
        <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin text-[#085447]" />
          <span className="text-xs font-semibold">Loading notices...</span>
        </div>
      ) : error ? (
        <div className="bg-white rounded-xl border border-rose-200 p-6 text-center text-xs font-semibold text-rose-700">
          {error}
        </div>
      ) : displayedList.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-200 py-14 text-center space-y-2">
          <Bell className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-xs font-semibold text-slate-500">
            {activeTab === 'inbox'
              ? 'No official notices or announcements in your inbox.'
              : 'You have not published any announcements yet.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {displayedList.map((notice) => {
            const pStyle = PRIORITY_STYLES[notice.priority] || PRIORITY_STYLES.NORMAL;
            const isInboxUnread = activeTab === 'inbox' && !notice.is_read;
            return (
              <div
                key={notice.id}
                className={`bg-white rounded-2xl border p-4 shadow-2xs transition ${
                  isInboxUnread
                    ? 'border-[#085447]/40 ring-1 ring-[#085447]/10'
                    : 'border-slate-200/90'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {notice.is_pinned && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-bold">
                          <Pin className="w-2.5 h-2.5" /> Pinned
                        </span>
                      )}
                      {isInboxUnread && (
                        <span className="px-2 py-0.5 rounded-full bg-[#085447] text-white text-[10px] font-bold">
                          New
                        </span>
                      )}
                      <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${pStyle}`}>
                        {notice.priority || 'NORMAL'}
                      </span>
                      {notice.sender_role && (
                        <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold">
                          From {notice.sender_role}
                        </span>
                      )}
                      {notice.target_audience === 'COLLEGE_ALL' && (
                        <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200 text-[10px] font-bold">
                          Official College Notice
                        </span>
                      )}
                    </div>

                    <h3 className="text-sm font-bold text-slate-900">{notice.title}</h3>
                    <p className="text-xs text-slate-700 whitespace-pre-line leading-relaxed">
                      {notice.message}
                    </p>
                  </div>

                  <div className="flex sm:flex-col items-end justify-between gap-2 shrink-0 text-[11px] text-slate-500">
                    <span>{notice.created_at_formatted || notice.created_at?.slice(0, 10)}</span>
                    <div className="flex items-center gap-1.5">
                      {isInboxUnread && (
                        <button
                          type="button"
                          onClick={() => handleMarkRead(notice.id)}
                          className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3 h-3" /> Mark Read
                        </button>
                      )}
                      {activeTab === 'sent' && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleTogglePin(notice.id)}
                            title={notice.is_pinned ? 'Unpin' : 'Pin'}
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                          >
                            <Pin className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(notice)}
                            title="Edit"
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(notice.id)}
                            title="Delete"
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
                  {notice.sender_name && (
                    <span>
                      Sender: <strong className="text-slate-700">{notice.sender_name}</strong>
                    </span>
                  )}
                  {notice.target_summary && (
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                      Audience: {notice.target_summary}
                    </span>
                  )}
                  {notice.year_number && (
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                      Year {notice.year_number}
                    </span>
                  )}
                  {notice.semester_number && (
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                      Semester {notice.semester_number}
                    </span>
                  )}
                  {notice.academic_class_name && (
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                      {notice.academic_class_name}
                    </span>
                  )}
                  {notice.due_date && (
                    <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 font-semibold inline-flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      Due: {String(notice.due_date).replace('T', ' ').slice(0, 16)}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Announcement Modal */}
      {composerOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl max-h-[92vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {editingNotice ? 'Edit Announcement' : 'Create Targeted Announcement'}
                </h2>
                <p className="text-[11px] text-slate-500">
                  {editingNotice
                    ? 'Update notice title, content, priority, or due date.'
                    : 'Target students, class teachers, HOD, or faculty with Year, Semester, and Batch filters.'}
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
                  placeholder="e.g. Assignment 2 Submission Deadline"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#085447]/30"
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
                  placeholder="Write the full announcement details..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#085447]/30"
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
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Due / Target Date
                  </label>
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
                    Pin to top
                  </label>
                </div>
              </div>

              {!editingNotice && (
                <>
                  {/* Academic Context: Year -> Semester -> Class */}
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-3">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                      Academic Targeting (Year / Semester / Batch)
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
                          <option value="">All Authorized Years</option>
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
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Batch / Class
                        </label>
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

                    {/* Target Recipient Multi-Select */}
                    <div className="space-y-2 pt-1">
                      <p className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-[#085447]" />
                        Target Recipients (Select one or more)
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
                              onClick={() => toggleRecipientGroup(optVal)}
                              className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition cursor-pointer ${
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

                    {/* Specific Student Selector */}
                    {form.recipient_groups.includes('SELECTED_STUDENTS') && (
                      <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-slate-700">
                            Select Specific Students ({form.selected_student_ids.length} selected)
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setForm((f) => ({
                                  ...f,
                                  selected_student_ids: filteredModalStudents.map((s) => String(s.id)),
                                }))
                              }
                              className="text-[11px] font-bold text-[#085447] hover:underline cursor-pointer"
                            >
                              Select Visible
                            </button>
                            <button
                              type="button"
                              onClick={() => setForm((f) => ({ ...f, selected_student_ids: [] }))}
                              className="text-[11px] font-bold text-slate-500 hover:underline cursor-pointer"
                            >
                              Clear
                            </button>
                          </div>
                        </div>

                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={studentSearch}
                            onChange={(e) => setStudentSearch(e.target.value)}
                            placeholder="Search student name or admission no..."
                            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                          />
                        </div>

                        {loadingStudents ? (
                          <div className="py-4 text-center text-xs text-slate-400">
                            Loading authorized students...
                          </div>
                        ) : filteredModalStudents.length === 0 ? (
                          <div className="py-4 text-center text-xs text-slate-400">
                            No students found for the selected class/semester.
                          </div>
                        ) : (
                          <div className="max-h-44 overflow-y-auto divide-y divide-slate-100">
                            {filteredModalStudents.map((st) => {
                              const checked = form.selected_student_ids.includes(String(st.id));
                              return (
                                <label
                                  key={st.id}
                                  className="flex items-center justify-between gap-2 py-1.5 px-1.5 hover:bg-slate-50 rounded cursor-pointer text-xs"
                                >
                                  <span className="flex items-center gap-2 min-w-0">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => toggleStudentSelection(st.id)}
                                      className="rounded border-slate-300 text-[#085447]"
                                    />
                                    <span className="font-semibold text-slate-800 truncate">{st.name}</span>
                                  </span>
                                  <span className="text-[10px] font-mono text-slate-500 shrink-0">
                                    {st.admission_number || st.roll_number}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setComposerOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  {editingNotice ? 'Update Notice' : 'Publish Announcement'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
