import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  BookOpen,
  Calendar,
  Clock,
  Edit3,
  Save,
  X,
  Search,
  Loader2,
  UserCheck,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Filter,
} from 'lucide-react';
import { logbookService } from '../../api/logbookService';

const ROLE_CONFIG = {
  SUBJECT_TEACHER: {
    defaultScope: 'SUBJECT_TEACHER',
    title: 'Your Log Book',
    subtitle: 'Auto-synced with your period attendance sessions. Record the topics covered in each class.',
    showFacultyFilter: false,
    showDepartmentFilter: false,
    showScopeSwitcher: false,
  },
  CLASS_TEACHER: {
    defaultScope: 'CLASS_TEACHER',
    title: 'Class Log Book',
    subtitle: 'Monitor all topics covered across subjects, faculty, dates, and periods for your class.',
    showFacultyFilter: true,
    showDepartmentFilter: false,
    showScopeSwitcher: true,
    secondaryScope: 'SUBJECT_TEACHER',
    primaryLabel: 'Class Log Book',
    secondaryLabel: 'My Teaching Log Book',
  },
  HOD: {
    defaultScope: 'HOD',
    title: 'Department Digital Log Book',
    subtitle: 'Review faculty teaching logs and substitution coverage across your department.',
    showFacultyFilter: true,
    showDepartmentFilter: false,
    showScopeSwitcher: true,
    secondaryScope: 'SUBJECT_TEACHER',
    primaryLabel: 'Department Faculty Logs',
    secondaryLabel: 'My Teaching Entries',
  },
  STUDENT: {
    defaultScope: 'STUDENT',
    title: 'Topics & Portions Covered',
    subtitle: 'Track topics taught by faculty across your enrolled class and registered subjects.',
    showFacultyFilter: false,
    showDepartmentFilter: false,
    showScopeSwitcher: false,
  },
  PRINCIPAL: {
    defaultScope: 'PRINCIPAL',
    title: 'Institution Digital Log Book',
    subtitle: 'Institution-wide academic topic coverage and substitution log oversight.',
    showFacultyFilter: true,
    showDepartmentFilter: true,
    showScopeSwitcher: false,
  },
};

export default function DigitalLogBookView({ role = 'SUBJECT_TEACHER' }) {
  const cfg = ROLE_CONFIG[role] || ROLE_CONFIG.SUBJECT_TEACHER;

  const [activeScope, setActiveScope] = useState(cfg.defaultScope);
  const [loading, setLoading] = useState(true);
  const [entries, setEntries] = useState([]);
  const [filtersMeta, setFiltersMeta] = useState({
    enabled_year_semesters: [],
    classes: [],
    faculty_options: [],
    subjects: [],
    departments: [],
  });
  const [leaveNotices, setLeaveNotices] = useState([]);
  const [error, setError] = useState('');

  // Query filters
  const [datePreset, setDatePreset] = useState('all'); // 'all' | 'today' | 'yesterday' | 'custom'
  const [customDate, setCustomDate] = useState('');
  const [selectedFacultyId, setSelectedFacultyId] = useState('');
  const [selectedYearSem, setSelectedYearSem] = useState(''); // "<year>-<sem>"
  const [selectedSubjectId, setSelectedSubjectId] = useState('');
  const [selectedDepartmentId, setSelectedDepartmentId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // Inline editor state
  const [editingId, setEditingId] = useState(null);
  const [draftTopics, setDraftTopics] = useState('');
  const [draftRemarks, setDraftRemarks] = useState('');
  const [savingId, setSavingId] = useState(null);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    setActiveScope(cfg.defaultScope);
  }, [cfg.defaultScope]);

  const fetchEntries = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const params = { scope: activeScope };

      if (datePreset === 'today' || datePreset === 'yesterday') {
        params.date_preset = datePreset;
      } else if (datePreset === 'custom' && customDate) {
        params.date = customDate;
      } else {
        params.date_preset = 'all';
      }

      if (selectedFacultyId) params.faculty_id = selectedFacultyId;
      if (selectedSubjectId) params.subject_id = selectedSubjectId;
      if (selectedDepartmentId) params.department_id = selectedDepartmentId;
      if (selectedYearSem && selectedYearSem.includes('-')) {
        const [yr, sem] = selectedYearSem.split('-');
        if (yr) params.year_number = yr;
        if (sem) params.semester_number = sem;
      }
      if (searchQuery.trim()) params.search = searchQuery.trim();

      const data = await logbookService.getLogBookEntries(params);
      setEntries(Array.isArray(data?.results) ? data.results : []);
      if (data?.filters) {
        setFiltersMeta({
          enabled_year_semesters: data.filters.enabled_year_semesters || [],
          classes: data.filters.classes || [],
          faculty_options: data.filters.faculty_options || [],
          subjects: data.filters.subjects || [],
          departments: data.filters.departments || [],
        });
      }
      setLeaveNotices(Array.isArray(data?.leave_notices) ? data.leave_notices : []);
    } catch (err) {
      console.error('Failed to load log book entries:', err);
      setError(err?.response?.data?.detail || err?.message || 'Unable to load log book entries.');
      setEntries([]);
    } finally {
      setLoading(false);
    }
  }, [
    activeScope,
    datePreset,
    customDate,
    selectedFacultyId,
    selectedSubjectId,
    selectedDepartmentId,
    selectedYearSem,
    searchQuery,
  ]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchEntries();
    }, 150);
    return () => clearTimeout(timer);
  }, [fetchEntries]);

  const startEdit = (entry) => {
    setEditingId(entry.id);
    setDraftTopics(entry.topics_taught || '');
    setDraftRemarks(entry.remarks || '');
    setFeedback(null);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setDraftTopics('');
    setDraftRemarks('');
  };

  const handleSaveEntry = async (entryId) => {
    try {
      setSavingId(entryId);
      setFeedback(null);
      const updated = await logbookService.updateLogBookEntry(entryId, {
        topics_taught: draftTopics,
        remarks: draftRemarks,
      });
      setEntries((prev) => prev.map((item) => (item.id === entryId ? { ...item, ...updated } : item)));
      setEditingId(null);
      setFeedback({ type: 'success', message: 'Log book entry updated successfully.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err?.response?.data?.detail || err?.message || 'Failed to update log book entry.',
      });
    } finally {
      setSavingId(null);
    }
  };

  const stats = useMemo(() => {
    const total = entries.length;
    const completed = entries.filter((e) => (e.topics_taught || '').trim().length > 0).length;
    const substituted = entries.filter((e) => e.is_substitution).length;
    return { total, completed, pending: total - completed, substituted };
  }, [entries]);

  return (
    <div className="space-y-4 text-slate-800 max-w-7xl mx-auto pb-10">
      {/* Header Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold text-[#085447] uppercase tracking-wider mb-0.5">
              DIGITAL LOG BOOK
            </p>
            <h1 className="text-xl font-bold text-slate-900">{cfg.title}</h1>
            <p className="text-xs text-slate-500 mt-0.5">{cfg.subtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {cfg.showScopeSwitcher && (
              <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200/80">
                <button
                  type="button"
                  onClick={() => {
                    setActiveScope(cfg.defaultScope);
                    setEditingId(null);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    activeScope === cfg.defaultScope
                      ? 'bg-[#085447] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {cfg.primaryLabel}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveScope(cfg.secondaryScope);
                    setSelectedFacultyId('');
                    setEditingId(null);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    activeScope === cfg.secondaryScope
                      ? 'bg-[#085447] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {cfg.secondaryLabel}
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={fetchEntries}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Quick Summary Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-slate-100">
          <div className="rounded-xl bg-slate-50 border border-slate-200/70 px-3 py-2">
            <div className="text-[10px] font-bold uppercase text-slate-400">Logged Sessions</div>
            <div className="text-lg font-extrabold text-slate-900">{stats.total}</div>
          </div>
          <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/70 px-3 py-2">
            <div className="text-[10px] font-bold uppercase text-emerald-700">Topics Recorded</div>
            <div className="text-lg font-extrabold text-emerald-800">{stats.completed}</div>
          </div>
          {role !== 'STUDENT' && (
            <div className="rounded-xl bg-amber-50/70 border border-amber-200/70 px-3 py-2">
              <div className="text-[10px] font-bold uppercase text-amber-700">Pending Topics</div>
              <div className="text-lg font-extrabold text-amber-800">{stats.pending}</div>
            </div>
          )}
          <div className="rounded-xl bg-teal-50/70 border border-teal-200/70 px-3 py-2">
            <div className="text-[10px] font-bold uppercase text-teal-700">Substituted Periods</div>
            <div className="text-lg font-extrabold text-teal-900">{stats.substituted}</div>
          </div>
        </div>

        {/* Filters */}
        <div className="pt-2 border-t border-slate-100 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 mr-1">
              <Filter className="w-3.5 h-3.5" /> Date:
            </span>
            {[
              { id: 'all', label: 'All' },
              { id: 'today', label: 'Today' },
              { id: 'yesterday', label: 'Yesterday' },
            ].map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  setDatePreset(preset.id);
                  setCustomDate('');
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                  datePreset === preset.id
                    ? 'bg-[#085447] text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                {preset.label}
              </button>
            ))}

            <input
              type="date"
              value={customDate}
              onChange={(e) => {
                const val = e.target.value;
                setCustomDate(val);
                setDatePreset(val ? 'custom' : 'all');
              }}
              aria-label="Custom date filter"
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search topics, subject, faculty..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-800 focus:outline-none focus:border-[#085447]"
              />
            </div>

            <select
              value={selectedYearSem}
              onChange={(e) => setSelectedYearSem(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
            >
              <option value="">All Admin-Enabled Years &amp; Semesters</option>
              {filtersMeta.enabled_year_semesters.map((ys) => (
                <option
                  key={`${ys.year_number}-${ys.semester_number}`}
                  value={`${ys.year_number}-${ys.semester_number}`}
                >
                  {ys.label}
                </option>
              ))}
            </select>

            {cfg.showFacultyFilter && activeScope !== 'SUBJECT_TEACHER' && (
              <select
                value={selectedFacultyId}
                onChange={(e) => setSelectedFacultyId(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
              >
                <option value="">All Faculty</option>
                {filtersMeta.faculty_options.map((f) => (
                  <option key={f.id} value={String(f.id)}>
                    {f.name} ({f.employee_id})
                  </option>
                ))}
              </select>
            )}

            <select
              value={selectedSubjectId}
              onChange={(e) => setSelectedSubjectId(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
            >
              <option value="">All Subjects</option>
              {filtersMeta.subjects.map((s) => (
                <option key={s.id} value={String(s.id)}>
                  {s.code ? `${s.code} · ` : ''}{s.name}
                </option>
              ))}
            </select>

            {cfg.showDepartmentFilter && filtersMeta.departments.length > 0 && (
              <select
                value={selectedDepartmentId}
                onChange={(e) => setSelectedDepartmentId(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
              >
                <option value="">All Departments</option>
                {filtersMeta.departments.map((d) => (
                  <option key={d.id} value={String(d.id)}>
                    {d.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      </div>

      {/* Approved Leave Notices (Visibility when Faculty is on Leave) */}
      {role !== 'STUDENT' && leaveNotices.length > 0 && (
        <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-3.5 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>Approved Faculty Leave Status</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {leaveNotices.slice(0, 6).map((ln) => (
              <div
                key={ln.leave_id}
                className="px-3 py-1.5 rounded-xl bg-white border border-amber-200 text-[11px] text-slate-700 flex flex-wrap items-center gap-1.5"
              >
                <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-bold text-[10px]">
                  Leave
                </span>
                <span className="font-bold text-slate-900">{ln.faculty_name}</span>
                <span className="text-slate-500">
                  ({ln.from_date === ln.to_date ? ln.from_date : `${ln.from_date} to ${ln.to_date}`})
                </span>
                {ln.substitutions?.length > 0 && (
                  <span className="text-teal-800 font-semibold">
                    · Covered by {ln.substitutions.map((s) => `${s.substitute_teacher} (P${s.period})`).join(', ')}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Feedback & Errors */}
      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 ${
            feedback.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {feedback.message}
          </span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer p-1">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Log Entries List */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200/80 py-14 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin text-[#085447]" />
          <span>Loading digital log book entries...</span>
        </div>
      ) : entries.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200/80 py-14 px-4 text-center space-y-1.5">
          <BookOpen className="w-7 h-7 text-slate-300 mx-auto" />
          <p className="text-sm font-bold text-slate-700">No log book entries found</p>
          <p className="text-xs text-slate-500">
            {role === 'STUDENT'
              ? 'No covered topics have been published yet for your registered subjects and enabled semesters.'
              : 'Log book entries are created automatically whenever subject lecture attendance is saved.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {entries.map((entry) => {
            const isEditing = editingId === entry.id;
            const hasTopics = Boolean((entry.topics_taught || '').trim());

            return (
              <div
                key={entry.id}
                className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-3 hover:border-teal-200 transition"
              >
                {/* Top Metadata Row */}
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded-lg bg-[#085447] text-white text-[10px] font-bold tracking-wide">
                        {entry.log_number}
                      </span>
                      <span className="text-xs font-extrabold text-slate-900">
                        {entry.subject_code ? `${entry.subject_code} · ` : ''}
                        {entry.subject_name}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700">
                        {entry.class_name} · {entry.year_semester_label}
                      </span>
                      {entry.is_substitution && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200">
                          <UserCheck className="w-3 h-3" />
                          {entry.leave_status === 'Leave'
                            ? `Leave · Covered by ${entry.faculty_name}`
                            : `Substitution · For ${entry.absent_faculty_name || 'Faculty'} (Leave)`}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 font-medium">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5 text-slate-400" />
                        <strong className="text-slate-700">{entry.log_date}</strong>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-slate-400" />
                        Period {entry.period_number}
                        {entry.period_timing ? ` (${entry.period_timing})` : ''}
                      </span>
                      <span>
                        Faculty: <strong className="text-slate-700">{entry.faculty_name}</strong>
                      </span>
                      {role !== 'STUDENT' && entry.total_students > 0 && (
                        <span>
                          Attendance:{' '}
                          <strong className="text-emerald-700">{entry.present_count}P</strong> /{' '}
                          <strong className="text-rose-600">{entry.absent_count}A</strong> /{' '}
                          <strong className="text-amber-600">{entry.late_count}L</strong>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 self-start">
                    <span className="text-[10px] font-semibold text-slate-400">
                      Logged: {entry.logged_at_display}
                    </span>
                    {entry.can_edit && !isEditing && (
                      <button
                        type="button"
                        onClick={() => startEdit(entry)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-800 text-[11px] font-bold cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>{hasTopics ? 'Edit Topics' : 'Add Topics'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Topics Covered / Inline Editor */}
                {isEditing ? (
                  <div className="rounded-xl bg-slate-50 border border-teal-200 p-3 space-y-2.5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Topics Taught / Portions Covered
                      </label>
                      <textarea
                        rows={3}
                        value={draftTopics}
                        onChange={(e) => setDraftTopics(e.target.value)}
                        placeholder="Describe the unit, concepts, examples, or lab exercises covered in this period..."
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:border-[#085447]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Remarks (Optional)
                      </label>
                      <input
                        type="text"
                        value={draftRemarks}
                        onChange={(e) => setDraftRemarks(e.target.value)}
                        placeholder="Assignment given, quiz announced, etc."
                        className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:border-[#085447]"
                      />
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={cancelEdit}
                        className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-600 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={savingId === entry.id}
                        onClick={() => handleSaveEntry(entry.id)}
                        className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        {savingId === entry.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Save className="w-3.5 h-3.5" />
                        )}
                        <span>{savingId === entry.id ? 'Saving...' : 'Save Log Book'}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    className={`rounded-xl px-3.5 py-2.5 text-xs border ${
                      hasTopics
                        ? 'bg-emerald-50/40 border-emerald-200/60 text-slate-800'
                        : 'bg-slate-50 border-slate-200/70 text-slate-400 italic'
                    }`}
                  >
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-0.5 not-italic">
                      Topics Covered
                    </div>
                    <p className="whitespace-pre-line leading-relaxed">
                      {hasTopics
                        ? entry.topics_taught
                        : 'No topics entered yet. Click "Add Topics" to update this period log.'}
                    </p>
                    {entry.remarks && (
                      <p className="mt-1.5 text-[11px] text-slate-500 not-italic">
                        <strong>Remarks:</strong> {entry.remarks}
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
