import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Building2,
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
  Eye,
} from 'lucide-react';
import apiClient from '../../api/client';

const normalizeList = (data) => (Array.isArray(data) ? data : data?.results || []);

const PG_DEPT_CODES = new Set(['MCA', 'MBA', 'MSW', 'MCOM', 'MA']);

const normalizeLevel = (val) => {
  const s = String(val || '').trim().toUpperCase();
  if (s === 'PG' || s === 'POSTGRADUATE' || s === 'MASTER') return 'PG';
  if (s === 'UG' || s === 'UNDERGRADUATE' || s === 'FYUGP') return 'UG';
  return null;
};

const inferDeptLevel = (dept) => {
  const explicit = normalizeLevel(
    dept?.academic_level || dept?.level || dept?.track || dept?.programme_level
  );
  if (explicit) return explicit;
  const code = String(dept?.code || dept?.department_code || '').trim().toUpperCase();
  if (PG_DEPT_CODES.has(code) || [...PG_DEPT_CODES].some((p) => code.startsWith(p))) {
    return 'PG';
  }
  return 'UG';
};

const PRIORITY_STYLES = {
  URGENT: 'bg-rose-50 text-rose-700 border-rose-200',
  EVENT: 'bg-amber-50 text-amber-800 border-amber-200',
  NORMAL: 'bg-slate-100 text-slate-700 border-slate-200',
};

const TARGET_GROUP_LABELS = {
  COLLEGE_ALL: 'College-Wide (All Users)',
  FULL_DEPARTMENT: 'Full Department (Students, Faculty & HOD)',
  ALL_FACULTY: 'All Faculty (Institution-Wide)',
  DEPT_FACULTY: 'Department-Specific Faculty',
  ALL_HODS: 'All HODs',
  HOD_ONLY: 'Department HOD',
  CLASS_TEACHER: 'Department Class Teachers',
  DEPT_STUDENTS: 'Department Students (Year/Semester Filtered)',
  SPECIFIC_CLASS: 'Specific Class / Batch Students',
  SELECTED_STUDENTS: 'Specified Student(s)',
};

const QUICK_PRESETS = [
  {
    key: 'college',
    label: 'College-wide',
    groups: ['COLLEGE_ALL'],
    needsDept: false,
  },
  {
    key: 'full_dept',
    label: 'Full Department',
    groups: ['FULL_DEPARTMENT'],
    needsDept: true,
  },
  {
    key: 'all_faculty',
    label: 'All Faculty',
    groups: ['ALL_FACULTY'],
    needsDept: false,
  },
  {
    key: 'dept_faculty',
    label: 'Dept Faculty',
    groups: ['DEPT_FACULTY'],
    needsDept: true,
  },
  {
    key: 'ct_and_students',
    label: 'Class Teachers & Students',
    groups: ['CLASS_TEACHER', 'DEPT_STUDENTS'],
    needsDept: true,
  },
  {
    key: 'ct_hod_selected',
    label: 'Class Teachers + HODs + Specified Students',
    groups: ['CLASS_TEACHER', 'HOD_ONLY', 'SELECTED_STUDENTS'],
    needsDept: true,
  },
];

const EMPTY_FORM = {
  title: '',
  message: '',
  priority: 'NORMAL',
  due_date: '',
  is_pinned: false,
  academic_level: 'UG',
  department_id: '',
  year_number: '',
  semester_number: '',
  academic_class_id: '',
  recipient_groups: ['COLLEGE_ALL'],
  selected_student_ids: [],
};

export default function PrincipalNotices() {
  const [academicLevel, setAcademicLevel] = useState('UG'); // 'UG' | 'PG'
  const [activeTab, setActiveTab] = useState('sent'); // 'sent' | 'inbox'
  const [sentNotices, setSentNotices] = useState([]);
  const [inboxNotices, setInboxNotices] = useState([]);
  const [targetingOptions, setTargetingOptions] = useState(null);
  const [loadingTargets, setLoadingTargets] = useState(false);

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState({ type: '', text: '' });

  const [searchQuery, setSearchQuery] = useState('');
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingNotice, setEditingNotice] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [studentSearch, setStudentSearch] = useState('');

  const targetSeqRef = useRef(0);

  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(
      () => setToast((prev) => (prev.text === text ? { type: '', text: '' } : prev)),
      4000
    );
  };

  const loadNotices = useCallback(async (level = academicLevel) => {
    try {
      setLoading(true);
      setError('');
      const paramsBase = { academic_level: level };
      const [sentRes, inboxRes, optRes] = await Promise.all([
        apiClient.get('/notifications/', { params: { scope: 'manage', ...paramsBase } }),
        apiClient.get('/notifications/', { params: { scope: 'inbox', ...paramsBase } }),
        apiClient
          .get('/notifications/targeting-options/', { params: paramsBase })
          .catch(() => ({ data: null })),
      ]);
      setSentNotices(normalizeList(sentRes.data));
      setInboxNotices(normalizeList(inboxRes.data));
      setTargetingOptions(optRes.data);
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to load announcements and notices.');
    } finally {
      setLoading(false);
    }
  }, [academicLevel]);

  useEffect(() => {
    loadNotices(academicLevel);
  }, [loadNotices, academicLevel]);

  const fetchScopedTargetingOptions = useCallback(async (deptId, level = academicLevel) => {
    const seq = ++targetSeqRef.current;
    try {
      setLoadingTargets(true);
      const params = { academic_level: level };
      if (deptId) params.department_id = deptId;
      const res = await apiClient.get('/notifications/targeting-options/', { params });
      if (seq !== targetSeqRef.current) return;
      setTargetingOptions({
        ...res.data,
        departments: Array.isArray(res.data?.departments) ? res.data.departments : [],
      });
    } catch {
      // Keep prior targeting options cleanly
    } finally {
      if (seq === targetSeqRef.current) setLoadingTargets(false);
    }
  }, [academicLevel]);

  const departments = useMemo(() => {
    const raw = Array.isArray(targetingOptions?.departments) ? targetingOptions.departments : [];
    const targetLvl = composerOpen ? form.academic_level || academicLevel : academicLevel;
    return raw.filter((d) => inferDeptLevel(d) === targetLvl);
  }, [targetingOptions, composerOpen, form.academic_level, academicLevel]);

  const availableYears = useMemo(
    () => (Array.isArray(targetingOptions?.years) ? targetingOptions.years : []),
    [targetingOptions]
  );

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
        const sems =
          Array.isArray(c.semesters) && c.semesters.length > 0
            ? c.semesters
            : [c.semester_number];
        if (!sems.map(Number).includes(Number(form.semester_number))) return false;
      }
      return true;
    });
  }, [targetingOptions, form.year_number, form.semester_number]);

  const filteredStudents = useMemo(() => {
    const list = Array.isArray(targetingOptions?.students) ? targetingOptions.students : [];
    const q = studentSearch.trim().toLowerCase();
    return list.filter((st) => {
      if (form.year_number && Number(st.year_number) !== Number(form.year_number)) return false;
      if (form.semester_number && Number(st.semester_number) !== Number(form.semester_number)) {
        return false;
      }
      if (
        form.academic_class_id &&
        String(st.academic_class_id) !== String(form.academic_class_id)
      ) {
        return false;
      }
      if (q) {
        const hay = `${st.name || ''} ${st.admission_number || ''} ${st.roll_number || ''} ${
          st.class_name || ''
        }`;
        if (!hay.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [
    targetingOptions,
    form.year_number,
    form.semester_number,
    form.academic_class_id,
    studentSearch,
  ]);

  const openCreateModal = () => {
    setEditingNotice(null);
    setForm({ ...EMPTY_FORM, academic_level: academicLevel });
    setStudentSearch('');
    fetchScopedTargetingOptions('', academicLevel);
    setComposerOpen(true);
  };

  const openEditModal = (notice) => {
    setEditingNotice(notice);
    setForm({
      ...EMPTY_FORM,
      academic_level: normalizeLevel(notice.academic_level) || academicLevel,
      title: notice.title || '',
      message: notice.message || '',
      priority: notice.priority || 'NORMAL',
      due_date: notice.due_date ? String(notice.due_date).slice(0, 10) : '',
      is_pinned: Boolean(notice.is_pinned),
    });
    setComposerOpen(true);
  };

  const handleDeptChangeInForm = (deptId) => {
    setForm((prev) => ({
      ...prev,
      department_id: deptId,
      year_number: '',
      semester_number: '',
      academic_class_id: '',
      selected_student_ids: [],
    }));
    fetchScopedTargetingOptions(deptId, form.academic_level || academicLevel);
  };

  const applyPreset = (preset) => {
    let nextDept = form.department_id;
    if (preset.needsDept && !nextDept && departments.length > 0) {
      const defDept = departments.find((d) => !d.is_language_department) || departments[0];
      nextDept = String(defDept.id);
      fetchScopedTargetingOptions(nextDept, form.academic_level || academicLevel);
    }
    setForm((prev) => ({
      ...prev,
      department_id: preset.needsDept ? nextDept : prev.department_id,
      recipient_groups: [...preset.groups],
    }));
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
        showToast('success', 'Announcement updated cleanly.');
      } else {
        if (form.recipient_groups.length === 0) {
          showToast('error', 'Select at least one target audience.');
          setSubmitting(false);
          return;
        }
        const requiresDept = form.recipient_groups.some((g) =>
          ['FULL_DEPARTMENT', 'DEPT_FACULTY', 'DEPT_STUDENTS'].includes(g)
        );
        if (requiresDept && !form.department_id) {
          showToast('error', 'Please select a Department for the chosen target audience.');
          setSubmitting(false);
          return;
        }
        if (
          form.recipient_groups.includes('SELECTED_STUDENTS') &&
          form.selected_student_ids.length === 0
        ) {
          showToast('error', 'Select at least one specific student.');
          setSubmitting(false);
          return;
        }

        const res = await apiClient.post('/notifications/create-notice/', {
          title: form.title.trim(),
          message: form.message.trim(),
          priority: form.priority,
          due_date: form.due_date || null,
          is_pinned: form.is_pinned,
          academic_level: form.academic_level || academicLevel,
          department_id: form.department_id ? Number(form.department_id) : null,
          year_number: form.year_number ? Number(form.year_number) : null,
          semester_number: form.semester_number ? Number(form.semester_number) : null,
          academic_class_id: form.academic_class_id ? Number(form.academic_class_id) : null,
          recipient_groups: form.recipient_groups,
          selected_student_ids: form.selected_student_ids,
          status: 'PUBLISHED',
        });
        const count = res?.data?.recipients_count;
        showToast(
          'success',
          count !== undefined
            ? `Announcement published to ${count} recipient(s).`
            : 'Announcement published cleanly.'
        );
        setActiveTab('sent');
      }
      setComposerOpen(false);
      await loadNotices(academicLevel);
    } catch (err) {
      showToast('error', err?.response?.data?.detail || 'Failed to publish announcement.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTogglePin = async (id) => {
    try {
      await apiClient.patch(`/notifications/${id}/toggle-pin/`);
      await loadNotices(academicLevel);
    } catch {
      showToast('error', 'Could not update pin state.');
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this announcement?')) return;
    try {
      await apiClient.delete(`/notifications/${id}/`);
      showToast('success', 'Announcement deleted.');
      await loadNotices(academicLevel);
    } catch {
      showToast('error', 'Could not delete announcement.');
    }
  };

  const handleMarkRead = async (id) => {
    try {
      await apiClient.post(`/notifications/${id}/mark-read/`);
      setInboxNotices((prev) =>
        prev.map((n) => (n.id === id ? { ...n, is_read: true } : n))
      );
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

  const visibleList = useMemo(() => {
    const source = activeTab === 'sent' ? sentNotices : inboxNotices;
    const q = searchQuery.trim().toLowerCase();
    return source.filter((n) => {
      const noticeLvl = normalizeLevel(n.academic_level);
      if (noticeLvl && noticeLvl !== academicLevel) return false;
      if (!q) return true;
      return `${n.title || ''} ${n.message || ''} ${n.target_summary || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [activeTab, sentNotices, inboxNotices, academicLevel, searchQuery]);

  const unreadInboxCount = inboxNotices.filter((n) => !n.is_read).length;

  return (
    <div className="max-w-[1600px] mx-auto space-y-4 pb-10 animate-fadeIn">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-[10.5px] font-bold text-[#085447] uppercase tracking-wider flex items-center gap-1.5">
              <Megaphone className="w-3.5 h-3.5" />
              <span>Institutional &amp; Targeted Communications</span>
            </p>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-teal-50 border border-teal-200 text-[10px] font-extrabold uppercase tracking-wider text-[#085447]">
              <Eye className="w-3 h-3" />
              Principal View-Only
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight mt-0.5">
            Announcements
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {academicLevel === 'PG'
              ? 'Postgraduate (PG) Announcements & Campus-wide Broadcasts · MCA, MBA, MSW, MCom'
              : 'Undergraduate (UG · FYUGP) Announcements & Campus-wide Broadcasts'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start lg:self-center shrink-0">
          {/* UG / PG Switcher */}
          <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200">
            {[
              { id: 'UG', label: 'UG (FYUGP)' },
              { id: 'PG', label: 'PG (Postgraduate)' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setAcademicLevel(tab.id)}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                  academicLevel === tab.id
                    ? 'bg-[#085447] text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold shadow-xs transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>New {academicLevel} Announcement</span>
          </button>
        </div>
      </div>

      {toast.text && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-bold flex items-center justify-between ${
            toast.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{toast.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setToast({ type: '', text: '' })}
            className="p-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">
          {error}
        </div>
      )}

      {/* Tabs & Search */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('sent')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
              activeTab === 'sent'
                ? 'bg-[#085447] text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
            }`}
          >
            <Send className="w-3.5 h-3.5" />
            <span>Published Announcements ({visibleList.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('inbox')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
              activeTab === 'inbox'
                ? 'bg-[#085447] text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
            }`}
          >
            <Inbox className="w-3.5 h-3.5" />
            <span>Inbox ({inboxNotices.length})</span>
            {unreadInboxCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-slate-900 text-[10px] font-black">
                {unreadInboxCount}
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-2">
          {activeTab === 'inbox' && unreadInboxCount > 0 && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              <span>Mark All Read</span>
            </button>
          )}
          <div className="relative min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search ${academicLevel} announcements...`}
              className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium text-slate-800 outline-none focus:border-[#085447]"
            />
          </div>
        </div>
      </div>

      {/* Notices Feed */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 flex flex-col items-center justify-center gap-2 text-xs font-semibold text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
          <span>Loading {academicLevel} announcements...</span>
        </div>
      ) : visibleList.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-2">
          <Bell className="w-9 h-9 text-slate-300 mx-auto" />
          <h3 className="text-sm font-bold text-slate-800">
            {activeTab === 'sent'
              ? `No Published ${academicLevel} Announcements Yet`
              : 'Your Inbox Is Empty'}
          </h3>
          <p className="text-xs text-slate-500">
            Click &ldquo;New {academicLevel} Announcement&rdquo; to send a notice college-wide or to
            specific departments, faculty, or students.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {visibleList.map((notice) => (
            <div
              key={notice.id}
              onClick={() => {
                if (activeTab === 'inbox' && !notice.is_read) handleMarkRead(notice.id);
              }}
              className={`bg-white rounded-2xl border p-4 sm:p-5 shadow-2xs space-y-2.5 ${
                notice.is_pinned
                  ? 'border-teal-300 ring-1 ring-teal-500/20'
                  : 'border-slate-200/80'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2.5">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                        PRIORITY_STYLES[notice.priority] || PRIORITY_STYLES.NORMAL
                      }`}
                    >
                      {notice.priority || 'NORMAL'}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-extrabold">
                      {normalizeLevel(notice.academic_level) || academicLevel}
                    </span>
                    {notice.is_pinned && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-teal-50 text-[#085447] border border-teal-200 text-[10px] font-bold">
                        <Pin className="w-3 h-3" /> Pinned
                      </span>
                    )}
                    {notice.target_summary && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-[10.5px] font-bold">
                        <Users className="w-3 h-3" />
                        <span>{notice.target_summary}</span>
                      </span>
                    )}
                    {activeTab === 'inbox' && !notice.is_read && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-black">
                        Unread
                      </span>
                    )}
                  </div>
                  <h3 className="text-base font-black text-slate-900">{notice.title}</h3>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {notice.created_at && (
                    <span className="text-[11px] font-semibold text-slate-400 mr-1 flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      {new Date(notice.created_at).toLocaleDateString('en-US', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </span>
                  )}
                  {activeTab === 'sent' && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleTogglePin(notice.id)}
                        title={notice.is_pinned ? 'Unpin' : 'Pin'}
                        className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 cursor-pointer"
                      >
                        <Pin className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(notice)}
                        title="Edit announcement"
                        className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(notice.id)}
                        title="Delete announcement"
                        className="p-1.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              <p className="text-xs text-slate-700 whitespace-pre-line leading-relaxed">
                {notice.message}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Announcement Composer Modal */}
      {composerOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSubmit}
            className="bg-white rounded-3xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden my-auto"
          >
            <div className="px-6 py-4 bg-[#085447] text-white flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold">
                  {editingNotice
                    ? 'Edit Announcement'
                    : `Create ${form.academic_level} Announcement`}
                </h2>
                <p className="text-xs text-emerald-100/80">
                  Target college-wide, full department, faculty, class teachers, HODs, or specified
                  students.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-4 text-xs max-h-[80vh] overflow-y-auto">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Announcement Title *
                </label>
                <input
                  type="text"
                  required
                  value={form.title}
                  onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                  placeholder={
                    form.academic_level === 'PG'
                      ? 'e.g., PG Semester 1 Internal Mark Entry Deadline Extended'
                      : 'e.g., Semester 6 Examination Schedule Notice'
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-semibold text-slate-800 outline-none focus:border-[#085447]"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Message *</label>
                <textarea
                  rows={3}
                  required
                  value={form.message}
                  onChange={(e) => setForm((p) => ({ ...p, message: e.target.value }))}
                  placeholder="Write the official announcement details..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-medium text-slate-800 outline-none focus:border-[#085447]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Academic Track</label>
                  <select
                    value={form.academic_level}
                    onChange={(e) => {
                      const nextLvl = e.target.value;
                      setForm((p) => ({
                        ...p,
                        academic_level: nextLvl,
                        department_id: '',
                        year_number: '',
                        semester_number: '',
                        academic_class_id: '',
                        selected_student_ids: [],
                      }));
                      fetchScopedTargetingOptions('', nextLvl);
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold text-slate-800 outline-none"
                  >
                    <option value="UG">UG (FYUGP)</option>
                    <option value="PG">PG (Postgraduate)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Priority</label>
                  <select
                    value={form.priority}
                    onChange={(e) => setForm((p) => ({ ...p, priority: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold text-slate-800 outline-none"
                  >
                    <option value="NORMAL">Normal</option>
                    <option value="URGENT">Urgent</option>
                    <option value="EVENT">Event</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Due Date (Optional)
                  </label>
                  <input
                    type="date"
                    value={form.due_date}
                    onChange={(e) => setForm((p) => ({ ...p, due_date: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-semibold text-slate-800 outline-none"
                  />
                </div>
                <div className="flex items-end pb-2">
                  <label className="inline-flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.is_pinned}
                      onChange={(e) => setForm((p) => ({ ...p, is_pinned: e.target.checked }))}
                      className="rounded border-slate-300 text-[#085447]"
                    />
                    <span>Pin notice</span>
                  </label>
                </div>
              </div>

              {!editingNotice && (
                <div className="space-y-3 pt-2 border-t border-slate-200">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1.5">
                      Quick Target Presets
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {QUICK_PRESETS.map((preset) => (
                        <button
                          key={preset.key}
                          type="button"
                          onClick={() => applyPreset(preset)}
                          className="px-2.5 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 text-[#085447] border border-teal-200 text-[11px] font-bold transition cursor-pointer"
                        >
                          {preset.key === 'all_faculty'
                            ? `All ${form.academic_level} Faculty`
                            : preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1.5">
                      Recipient Groups (Combine Multiple If Needed) *
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {Object.entries(TARGET_GROUP_LABELS).map(([key, label]) => {
                        const checked = form.recipient_groups.includes(key);
                        return (
                          <label
                            key={key}
                            className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl border cursor-pointer text-[11px] font-bold transition ${
                              checked
                                ? 'bg-teal-50 border-teal-400 text-[#085447]'
                                : 'bg-slate-50 border-slate-200 text-slate-600'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleGroup(key)}
                              className="rounded text-[#085447]"
                            />
                            <span>{label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 bg-slate-50 p-3 rounded-2xl border border-slate-200">
                    <div>
                      <label className="flex items-center gap-1 text-[10px] font-bold uppercase text-slate-500 mb-1">
                        <Building2 className="w-3 h-3 text-[#085447]" />
                        <span>{form.academic_level} Department</span>
                      </label>
                      <select
                        value={form.department_id}
                        onChange={(e) => handleDeptChangeInForm(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-800"
                      >
                        <option value="">All / Institution</option>
                        {departments.map((d) => (
                          <option key={d.id} value={String(d.id)}>
                            {d.name} ({d.code})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                        Year
                      </label>
                      <select
                        value={form.year_number}
                        disabled={loadingTargets}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            year_number: e.target.value,
                            semester_number: '',
                            academic_class_id: '',
                          }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-800"
                      >
                        <option value="">All Years</option>
                        {availableYears.map((y) => (
                          <option key={y.year_number} value={String(y.year_number)}>
                            {y.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                        Semester
                      </label>
                      <select
                        value={form.semester_number}
                        disabled={loadingTargets}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            semester_number: e.target.value,
                            academic_class_id: '',
                          }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-800"
                      >
                        <option value="">All Semesters</option>
                        {availableSemesters.map((s) => (
                          <option key={s} value={String(s)}>
                            Semester {s}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                        Class / Batch
                      </label>
                      <select
                        value={form.academic_class_id}
                        disabled={loadingTargets}
                        onChange={(e) =>
                          setForm((p) => ({ ...p, academic_class_id: e.target.value }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-800"
                      >
                        <option value="">All Matching Classes</option>
                        {availableClasses.map((c) => (
                          <option key={c.id} value={String(c.id)}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {form.recipient_groups.includes('SELECTED_STUDENTS') && (
                    <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="font-bold text-slate-700 text-xs">
                          Select Specific Students ({form.selected_student_ids.length} selected)
                        </label>
                        <input
                          type="text"
                          value={studentSearch}
                          onChange={(e) => setStudentSearch(e.target.value)}
                          placeholder="Search student name or roll no..."
                          className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs font-medium outline-none"
                        />
                      </div>
                      <div className="max-h-36 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {filteredStudents.length === 0 ? (
                          <p className="text-[11px] text-slate-500 col-span-2 py-2">
                            No students match the chosen Department/Year/Semester filters.
                          </p>
                        ) : (
                          filteredStudents.slice(0, 60).map((st) => {
                            const checked = form.selected_student_ids.includes(String(st.id));
                            return (
                              <label
                                key={`${st.id}-${st.academic_class_id}`}
                                className={`flex items-center gap-2 px-2 py-1 rounded-lg border text-[11px] cursor-pointer ${
                                  checked
                                    ? 'bg-teal-50 border-teal-400 text-[#085447] font-bold'
                                    : 'bg-white border-slate-200 text-slate-700'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleStudent(st.id)}
                                  className="rounded text-[#085447]"
                                />
                                <span className="truncate">
                                  {st.name} (
                                  {st.roll_number || st.admission_number || st.class_name})
                                </span>
                              </label>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setComposerOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-slate-600 text-xs font-bold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064237] text-white text-xs font-bold shadow-xs cursor-pointer disabled:opacity-50"
                >
                  {submitting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>{editingNotice ? 'Save Changes' : 'Publish Announcement'}</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}