import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  Megaphone, 
  Search, 
  Download, 
  Send, 
  Info, 
  MoreVertical, 
  ChevronDown, 
  Loader2, 
  Pencil, 
  Trash2, 
  X,
  Layers,
  GraduationCap,
  Users
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { hodService } from '../../api/hodService';

export default function HodAnnouncements() {
  const { user } = useAuth();

  const deptCode = user?.department_code || user?.department?.code || 'DEPT';
  const deptName = user?.department_name || user?.department?.name || 'Department';

  // Local storage isolated per department
  const storageKey = useMemo(() => {
    return `hod_announcements_${deptCode.toLowerCase()}`;
  }, [deptCode]);

  const [announcements, setAnnouncements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState('');
  const [selectedAudienceFilter, setSelectedAudienceFilter] = useState('ALL');

  // Form states
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [targetCategory, setTargetCategory] = useState('DEPT_FACULTY'); // DEPT_FACULTY, SPECIFIC_CLASS, DEPT_STUDENTS, PARENTS, PRINCIPAL
  const [selectedClass, setSelectedClass] = useState('S1');
  const [priority, setPriority] = useState('NORMAL');
  const [publishDate, setPublishDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [publishTime, setPublishTime] = useState('Now');
  const [sendEmail, setSendEmail] = useState(true);
  const [feedback, setFeedback] = useState(null);

  // Edit & menu states
  const [editingId, setEditingId] = useState(null);
  const [menuOpenId, setMenuOpenId] = useState(null);
  const menuRef = useRef(null);

  // Semesters / Classes dynamically mapped to this department
  const departmentClasses = [
    { code: 'S1', label: `Semester 1 (${deptCode} - Batch A)` },
    { code: 'S2', label: `Semester 2 (${deptCode} - Batch A)` },
    { code: 'S3', label: `Semester 3 (${deptCode} - Batch A)` },
    { code: 'S4', label: `Semester 4 (${deptCode} - Batch A)` },
    { code: 'S5', label: `Semester 5 (${deptCode} - Batch A)` },
    { code: 'S6', label: `Semester 6 (${deptCode} - Batch A)` },
  ];

  // Target audience definitions
  const audienceOptions = [
    { 
      id: 'DEPT_FACULTY', 
      label: 'All Department Faculty', 
      desc: `All teachers under ${deptName} (${deptCode})`,
      badge: 'Faculty Notice' 
    },
    { 
      id: 'SPECIFIC_CLASS', 
      label: 'Specific Class / Semester', 
      desc: 'Target one semester batch only',
      badge: 'Class Notice' 
    },
    { 
      id: 'DEPT_STUDENTS', 
      label: 'All Department Students', 
      desc: `All enrolled students across S1–S6 in ${deptCode}`,
      badge: 'All Students' 
    },
    { 
      id: 'PARENTS', 
      label: 'Parents / Guardians', 
      desc: `Parent communication for ${deptCode}`,
      badge: 'Parent Dispatch' 
    },
    { 
      id: 'PRINCIPAL', 
      label: 'Principal & Administration', 
      desc: 'Escalate or submit official report upward',
      badge: 'Admin Memo' 
    },
  ];

  // Close popup menu on outside click
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpenId(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const loadAnnouncements = () => {
    try {
      setLoading(true);
      const raw = localStorage.getItem(storageKey);
      setAnnouncements(raw ? JSON.parse(raw) : []);
    } catch (err) {
      setError('Unable to load department dispatches.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAnnouncements();
  }, [storageKey]);

  // Resolve human-readable audience string for display
  const resolveAudienceDisplay = (category, classCode) => {
    if (category === 'SPECIFIC_CLASS') {
      return `Class ${classCode} (${deptCode})`;
    }
    const matched = audienceOptions.find((a) => a.id === category);
    return matched ? matched.label : category;
  };

  const handlePublishOrUpdate = (e) => {
    e.preventDefault();
    if (!title.trim() || !message.trim()) return;

    setSubmitting(true);
    setFeedback(null);

    const audienceLabel = resolveAudienceDisplay(targetCategory, selectedClass);

    if (editingId) {
      const raw = localStorage.getItem(storageKey);
      const current = raw ? JSON.parse(raw) : [];

      const updated = current.map((item) => {
        if (item.id === editingId) {
          return {
            ...item,
            title: title.trim(),
            message: message.trim(),
            target_category: targetCategory,
            target_class: targetCategory === 'SPECIFIC_CLASS' ? selectedClass : null,
            target_audience: audienceLabel,
            priority,
            publish_date: publishDate,
            publish_time: publishTime,
            updated_at: new Date().toISOString(),
          };
        }
        return item;
      });

      localStorage.setItem(storageKey, JSON.stringify(updated));
      setAnnouncements(updated);
      setFeedback({ type: 'success', text: 'Announcement updated successfully.' });
      cancelEdit();
    } else {
      const newEntry = {
        id: `ann-${deptCode.toLowerCase()}-${Date.now()}`,
        department_code: deptCode,
        department_name: deptName,
        sender_name: user?.first_name ? `${user.first_name} ${user.last_name || ''}`.trim() : (user?.username || 'HOD'),
        sender_role: 'HOD',
        title: title.trim(),
        message: message.trim(),
        target_category: targetCategory,
        target_class: targetCategory === 'SPECIFIC_CLASS' ? selectedClass : null,
        target_audience: audienceLabel,
        priority,
        publish_date: publishDate,
        publish_time: publishTime,
        created_at: new Date().toISOString(),
        email_dispatched: sendEmail,
      };

      const raw = localStorage.getItem(storageKey);
      const current = raw ? JSON.parse(raw) : [];
      const updated = [newEntry, ...current];

      localStorage.setItem(storageKey, JSON.stringify(updated));
      setAnnouncements(updated);

      setTitle('');
      setMessage('');
      setFeedback({ type: 'success', text: `Dispatched to ${audienceLabel} successfully!` });
    }

    setSubmitting(false);
    setTimeout(() => setFeedback(null), 4000);
  };

  const handleStartEdit = (item) => {
    setEditingId(item.id);
    setTitle(item.title || '');
    setMessage(item.message || '');
    setTargetCategory(item.target_category || 'DEPT_FACULTY');
    setSelectedClass(item.target_class || 'S1');
    setPriority(item.priority || 'NORMAL');
    setMenuOpenId(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setTitle('');
    setMessage('');
    setTargetCategory('DEPT_FACULTY');
    setSelectedClass('S1');
    setPriority('NORMAL');
  };

  const handleDelete = (item) => {
    setMenuOpenId(null);
    if (!window.confirm(`Delete announcement "${item.title}"?`)) return;

    const raw = localStorage.getItem(storageKey);
    const current = raw ? JSON.parse(raw) : [];
    const filtered = current.filter((a) => a.id !== item.id);

    localStorage.setItem(storageKey, JSON.stringify(filtered));
    setAnnouncements(filtered);

    if (editingId === item.id) cancelEdit();
    setFeedback({ type: 'success', text: 'Announcement removed.' });
    setTimeout(() => setFeedback(null), 3000);
  };

  const filteredList = useMemo(() => {
    return announcements.filter((a) => {
      const matchSearch =
        (a.title || '').toLowerCase().includes(search.toLowerCase()) ||
        (a.message || '').toLowerCase().includes(search.toLowerCase());

      const matchAudience =
        selectedAudienceFilter === 'ALL' ||
        a.target_category === selectedAudienceFilter;

      return matchSearch && matchAudience;
    });
  }, [announcements, search, selectedAudienceFilter]);

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-4 pb-16 animate-fadeIn">
      {/* Header with Active Department Scope Tag */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <p className="text-[10px] font-bold text-teal-800 uppercase tracking-wider">
              DEPARTMENT DISPATCH CENTER
            </p>
            <span className="px-2 py-0.5 rounded-full text-[9px] font-mono font-bold bg-teal-50 border border-teal-200 text-teal-800">
              Department: {deptName} ({deptCode})
            </span>
          </div>
          <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Announcements & Internal Memos
          </h2>
        </div>
      </div>

      {feedback && (
        <div className={`p-3 rounded-xl text-xs font-bold border transition-all ${
          feedback.type === 'success' 
            ? 'bg-emerald-50 text-emerald-800 border-emerald-200' 
            : 'bg-rose-50 text-rose-800 border-rose-200'
        }`}>
          {feedback.text}
        </div>
      )}

      {/* 2-Column Responsive Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        
        {/* COMPOSE / TARGET FORM */}
        <div className="lg:col-span-5 bg-white rounded-2xl p-5 sm:p-6 border border-slate-100 shadow-2xs space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {editingId ? 'Edit Announcement' : 'Compose Message'}
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Target your faculty, single classrooms, or full department
              </p>
            </div>
            {editingId && (
              <button
                type="button"
                onClick={cancelEdit}
                className="flex items-center gap-1 text-[11px] font-semibold text-rose-600 hover:text-rose-700 bg-rose-50 px-2 py-1 rounded-lg"
              >
                <X className="w-3 h-3" /> Cancel
              </button>
            )}
          </div>

          <form onSubmit={handlePublishOrUpdate} className="space-y-3.5">
            {/* Title */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Announcement Subject *
              </label>
              <input
                type="text"
                required
                placeholder="e.g. S3 Lab Exam Reschedule / Faculty Meeting"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 outline-none focus:border-teal-700 focus:bg-white"
              />
            </div>

            {/* Target Group Selector */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Target Group *
              </label>
              <div className="relative">
                <select
                  value={targetCategory}
                  onChange={(e) => setTargetCategory(e.target.value)}
                  className="appearance-none w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none cursor-pointer"
                >
                  {audienceOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label} — ({opt.desc})
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-2.5 pointer-events-none" />
              </div>

              {/* Quick-Pick Tags */}
              <div className="flex flex-wrap gap-1.5 mt-2">
                {audienceOptions.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTargetCategory(opt.id)}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border transition ${
                      targetCategory === opt.id
                        ? 'bg-[#093c37] text-white border-[#093c37]'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* SPECIFIC CLASS PICKER (Only shows when 'Specific Class / Semester' is active) */}
            {targetCategory === 'SPECIFIC_CLASS' && (
              <div className="p-3 bg-teal-50/70 border border-teal-200/80 rounded-xl space-y-1.5 animate-fadeIn">
                <div className="flex items-center gap-1.5 text-teal-900 text-xs font-bold">
                  <GraduationCap className="w-4 h-4 text-teal-700" />
                  <span>Choose Target Semester / Class:</span>
                </div>
                <div className="relative">
                  <select
                    value={selectedClass}
                    onChange={(e) => setSelectedClass(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-teal-300 rounded-lg text-xs font-bold text-slate-800 outline-none"
                  >
                    {departmentClasses.map((cls) => (
                      <option key={cls.code} value={cls.code}>
                        {cls.label}
                      </option>
                    ))}
                  </select>
                </div>
                <p className="text-[10px] text-teal-700 leading-tight">
                  Only teachers, students, and tutors of this specific class will receive this dispatch.
                </p>
              </div>
            )}

            {/* Message Body */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Message Body *
              </label>
              <textarea
                required
                rows={4}
                placeholder="Draft your announcement message..."
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 outline-none focus:border-teal-700 focus:bg-white resize-none"
              />
            </div>

            {/* Priority & Date */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Dispatch Date
                </label>
                <input
                  type="date"
                  value={publishDate}
                  onChange={(e) => setPublishDate(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Urgency / Priority
                </label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none"
                >
                  <option value="NORMAL">Standard Notice</option>
                  <option value="URGENT">High Priority / Urgent</option>
                  <option value="EVENT">Event / Academic Schedule</option>
                </select>
              </div>
            </div>

            <div className="pt-1">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={sendEmail}
                  onChange={(e) => setSendEmail(e.target.checked)}
                  className="w-3.5 h-3.5 accent-[#0f766e] rounded"
                />
                <span className="text-[11px] font-medium text-slate-700">
                  Broadcast notification to target device inboxes
                </span>
              </label>
            </div>

            {/* Submit */}
            <button
              type="submit"
              disabled={submitting}
              className="w-full flex items-center justify-center gap-2 py-2.5 bg-[#0f766e] hover:bg-[#0d655e] text-white rounded-xl text-xs font-bold shadow-xs transition disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : editingId ? (
                <Pencil className="w-3.5 h-3.5" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              {submitting
                ? 'Processing...'
                : editingId
                ? 'Update Dispatch'
                : 'Publish Announcement'}
            </button>
          </form>
        </div>

        {/* FEED / DISPATCH HISTORY */}
        <div className="lg:col-span-7 bg-white rounded-2xl p-5 sm:p-6 border border-slate-100 shadow-2xs space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Active Dispatches ({filteredList.length})
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Sent messages for {deptName} ({deptCode})
              </p>
            </div>

            {/* Filter by Target Group */}
            <select
              value={selectedAudienceFilter}
              onChange={(e) => setSelectedAudienceFilter(e.target.value)}
              className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none"
            >
              <option value="ALL">All Groups</option>
              <option value="DEPT_FACULTY">Faculty Only</option>
              <option value="SPECIFIC_CLASS">Specific Classes</option>
              <option value="DEPT_STUDENTS">All Students</option>
              <option value="PARENTS">Parents</option>
              <option value="PRINCIPAL">Principal</option>
            </select>
          </div>

          <div className="space-y-3 pt-1">
            {loading ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
                <Loader2 className="w-5 h-5 animate-spin text-teal-700" />
                Loading department announcements...
              </div>
            ) : filteredList.length > 0 ? (
              filteredList.map((item) => (
                <div
                  key={item.id}
                  className="p-4 rounded-xl border border-slate-100 hover:border-slate-200 bg-white transition hover:shadow-2xs flex items-start gap-3.5 relative"
                >
                  <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                    item.priority === 'URGENT'
                      ? 'bg-rose-50 text-rose-700'
                      : item.target_category === 'SPECIFIC_CLASS'
                      ? 'bg-sky-50 text-sky-700'
                      : 'bg-teal-50 text-teal-700'
                  }`}>
                    {item.target_category === 'SPECIFIC_CLASS' ? (
                      <GraduationCap className="w-4 h-4 stroke-[2]" />
                    ) : item.target_category === 'DEPT_FACULTY' ? (
                      <Users className="w-4 h-4 stroke-[2]" />
                    ) : (
                      <Megaphone className="w-4 h-4 stroke-[2]" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 truncate">
                        <h4 className="text-xs sm:text-[13px] font-bold text-slate-900 truncate">
                          {item.title}
                        </h4>
                        {item.priority === 'URGENT' && (
                          <span className="px-1.5 py-0.2 rounded-md text-[9px] font-black bg-rose-100 text-rose-800 uppercase">
                            Urgent
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {/* Target Tag Badge */}
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                          {item.target_audience}
                        </span>

                        {/* Options Dropdown */}
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => setMenuOpenId(menuOpenId === item.id ? null : item.id)}
                            className="text-slate-400 hover:text-slate-700 p-1 rounded-md hover:bg-slate-100"
                          >
                            <MoreVertical className="w-3.5 h-3.5" />
                          </button>

                          {menuOpenId === item.id && (
                            <div
                              ref={menuRef}
                              className="absolute right-0 top-full mt-1 w-32 bg-white rounded-xl shadow-xl border border-slate-100 py-1 z-30 text-xs font-semibold"
                            >
                              <button
                                type="button"
                                onClick={() => handleStartEdit(item)}
                                className="w-full px-3 py-1.5 text-left text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                              >
                                <Pencil className="w-3.5 h-3.5 text-slate-400" /> Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDelete(item)}
                                className="w-full px-3 py-1.5 text-left text-rose-600 hover:bg-rose-50 flex items-center gap-2"
                              >
                                <Trash2 className="w-3.5 h-3.5 text-rose-500" /> Delete
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    <p className="text-[11.5px] text-slate-600 leading-relaxed mt-1">
                      {item.message}
                    </p>

                    <div className="flex flex-wrap items-center gap-y-1 gap-x-3 mt-2.5 pt-2 border-t border-slate-50 text-[10px]">
                      <span className="text-slate-400">
                        {new Date(item.created_at).toLocaleDateString()} at {new Date(item.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      <span className="text-slate-400 ml-auto font-mono">
                        By {item.sender_name} (HOD - {item.department_code})
                      </span>
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <div className="py-12 text-center text-slate-400 text-xs">
                No dispatches found for {deptName}.
              </div>
            )}
          </div>
        </div>

      </div>
    </div>
  );
}