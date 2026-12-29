import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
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
  Plus,
  Eye,
} from 'lucide-react';
import { logbookService } from '../../api/logbookService';
import { useResolvedReadOnly } from '../../context/HodStreamContext';

const PG_DEPT_CODES = new Set(['MCA', 'MBA', 'MSW', 'MCOM', 'MA']);

function normalizeLevel(val) {
  const s = String(val || '').trim().toUpperCase();
  if (s === 'PG' || s === 'POSTGRADUATE' || s === 'MASTER') return 'PG';
  if (s === 'UG' || s === 'UNDERGRADUATE' || s === 'FYUGP') return 'UG';
  return null;
}

function inferDeptLevel(dept) {
  const explicit = normalizeLevel(
    dept?.academic_level || dept?.level || dept?.track || dept?.programme_level
  );
  if (explicit) return explicit;
  const code = String(dept?.code || dept?.department_code || '').trim().toUpperCase();
  if (PG_DEPT_CODES.has(code) || [...PG_DEPT_CODES].some((p) => code.startsWith(p))) {
    return 'PG';
  }
  return 'UG';
}

const ROLE_CONFIG = {
  SUBJECT_TEACHER: {
    defaultScope: 'SUBJECT_TEACHER',
    title: 'Your Log Book',
    subtitle: 'Auto-synced with your period attendance sessions. Record the topics covered in each class.',
    showFacultyFilter: false,
    showDepartmentFilter: false,
    showScopeSwitcher: false,
    allowEdit: true,
  },
  CLASS_TEACHER: {
    defaultScope: 'CLASS_TEACHER',
    title: 'Class Log Book',
    subtitle: 'View topics covered across subjects, faculty, dates, and periods for your class.',
    showFacultyFilter: true,
    showDepartmentFilter: false,
    showScopeSwitcher: false,
    allowEdit: false,
  },
  HOD: {
    defaultScope: 'HOD',
    title: 'Department Digital Log Book',
    subtitle: 'View faculty teaching logs and substitution coverage across your department.',
    showFacultyFilter: true,
    showDepartmentFilter: false,
    showScopeSwitcher: false,
    allowEdit: false,
  },
  STUDENT: {
    defaultScope: 'STUDENT',
    title: 'Topics & Portions Covered',
    subtitle: 'Track topics taught by faculty across your enrolled class and registered subjects.',
    showFacultyFilter: false,
    showDepartmentFilter: false,
    showScopeSwitcher: false,
    allowEdit: false,
  },
  PRINCIPAL: {
    defaultScope: 'PRINCIPAL',
    title: 'Log Book',
    subtitle: 'View institution-wide academic topic coverage and substitution logs.',
    showFacultyFilter: true,
    showDepartmentFilter: true,
    showScopeSwitcher: false,
    allowEdit: false,
  },
};

const DELIVERY_MODES = ['Lecture', 'Lab', 'Interactive'];

function parseTopicsList(rawTopics) {
  if (!rawTopics) return [];
  if (Array.isArray(rawTopics)) return rawTopics.filter(Boolean);
  return String(rawTopics)
    .split(/[\n,]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

export default function DigitalLogBookView({
  role = 'SUBJECT_TEACHER',
  isPrincipalView = false,
  isPrincipalReadOnly = false,
  readOnly = false,
  canEdit,
}) {
  const effectiveRole = ROLE_CONFIG[role] ? role : 'SUBJECT_TEACHER';
  const cfg = ROLE_CONFIG[effectiveRole];

  // UG/PG switcher strictly for Principal only
  const isPrincipalMode =
    effectiveRole === 'PRINCIPAL' || Boolean(isPrincipalView || isPrincipalReadOnly);

  const isRoleViewOnly = effectiveRole !== 'SUBJECT_TEACHER';
  const contextOrPropReadOnly = useResolvedReadOnly({
    readOnly,
    isPrincipalReadOnly,
    isPrincipalView,
    canEdit: canEdit ?? true,
  });
  const canSubjectTeacherEdit =
    !isRoleViewOnly &&
    !contextOrPropReadOnly &&
    (typeof canEdit === 'boolean' ? canEdit : cfg.allowEdit);

  const activeScope = cfg.defaultScope;
  const [principalLevel, setPrincipalLevel] = useState('UG');
  const [loading, setLoading] = useState(true);
  const [entries, setEntries] = useState([]);
  const [filtersMeta, setFiltersMeta] = useState({
    enabled_year_semesters: [],
    years: [],
    semesters: [],
    classes: [],
    faculty_options: [],
    subjects: [],
    departments: [],
  });
  const [leaveNotices, setLeaveNotices] = useState([]);
  const [error, setError] = useState('');

  const deptLevelMapRef = useRef(new Map());

  // Query filters
  const [datePreset, setDatePreset] = useState('all');
  const [customDate, setCustomDate] = useState('');
  const [selectedFacultyId, setSelectedFacultyId] = useState('');
  const [selectedYear, setSelectedYear] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');
  const [selectedSubjectId, setSelectedSubjectId] = useState('');
  const [selectedDepartmentId, setSelectedDepartmentId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // Modal state for Subject Teacher "Record Topics Covered"
  const [modalEntry, setModalEntry] = useState(null);
  const [moduleUnit, setModuleUnit] = useState('');
  const [topicInput, setTopicInput] = useState('');
  const [topicsList, setTopicsList] = useState([]);
  const [selectedChecklist, setSelectedChecklist] = useState([]);
  const [deliveryMode, setDeliveryMode] = useState('Lecture');
  const [draftRemarks, setDraftRemarks] = useState('');
  const [savingId, setSavingId] = useState(null);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    setSelectedFacultyId('');
    setSelectedSubjectId('');
    setSelectedDepartmentId('');
    setSelectedYear('');
    setSelectedSemester('');
    setSearchQuery('');
    setModalEntry(null);
  }, [effectiveRole]);

  const fetchEntries = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const params = { scope: activeScope };

      if (isPrincipalMode) {
        params.academic_level = principalLevel;
      }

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
      if (selectedYear) params.year_number = selectedYear;
      if (selectedSemester) params.semester_number = selectedSemester;
      if (searchQuery.trim()) params.search = searchQuery.trim();

      const data = await logbookService.getLogBookEntries(params);
      const rawResults = Array.isArray(data?.results) ? data.results : [];

      if (data?.filters) {
        const depts = Array.isArray(data.filters.departments) ? data.filters.departments : [];
        const nextMap = new Map();
        depts.forEach((d) => {
          if (d?.id !== undefined && d?.id !== null) {
            nextMap.set(String(d.id), inferDeptLevel(d));
          }
        });
        deptLevelMapRef.current = nextMap;

        setFiltersMeta({
          enabled_year_semesters: data.filters.enabled_year_semesters || [],
          years: data.filters.years || [],
          semesters: data.filters.semesters || [],
          classes: data.filters.classes || [],
          faculty_options: data.filters.faculty_options || [],
          subjects: data.filters.subjects || [],
          departments: depts,
        });
      }

      const finalResults = isPrincipalMode
        ? rawResults.filter((row) => {
            const rowLvl =
              normalizeLevel(row?.academic_level || row?.level || row?.programme_level) ||
              (row?.department_id
                ? deptLevelMapRef.current.get(String(row.department_id))
                : null);
            return !rowLvl || rowLvl === principalLevel;
          })
        : rawResults;

      setEntries(finalResults);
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
    isPrincipalMode,
    principalLevel,
    datePreset,
    customDate,
    selectedFacultyId,
    selectedSubjectId,
    selectedDepartmentId,
    selectedYear,
    selectedSemester,
    searchQuery,
  ]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchEntries();
    }, 150);
    return () => clearTimeout(timer);
  }, [fetchEntries]);

  const scopedDepartments = useMemo(() => {
    if (!isPrincipalMode) return filtersMeta.departments || [];
    return (filtersMeta.departments || []).filter(
      (d) => inferDeptLevel(d) === principalLevel
    );
  }, [isPrincipalMode, filtersMeta.departments, principalLevel]);

  const checklistOptions = useMemo(() => {
    const rawOptions =
      modalEntry?.syllabus_checklist ||
      modalEntry?.module_topics ||
      modalEntry?.checklist_items ||
      [];
    if (Array.isArray(rawOptions) && rawOptions.length > 0) {
      return rawOptions.map((item) =>
        typeof item === 'string' ? item : item?.title || item?.name || String(item)
      );
    }
    return topicsList;
  }, [modalEntry, topicsList]);

  const openTopicsModal = (entry) => {
    if (!canSubjectTeacherEdit) return;
    const initialTopics = parseTopicsList(entry.topics_taught);
    setModalEntry(entry);
    setModuleUnit(entry.module_unit || entry.unit_name || entry.module || '');
    setTopicsList(initialTopics);
    setTopicInput('');
    setSelectedChecklist(
      Array.isArray(entry.selected_checklist) ? entry.selected_checklist : initialTopics
    );
    setDeliveryMode(
      DELIVERY_MODES.includes(entry.delivery_mode) ? entry.delivery_mode : 'Lecture'
    );
    setDraftRemarks(entry.remarks || entry.homework || '');
    setFeedback(null);
  };

  const closeTopicsModal = () => {
    setModalEntry(null);
    setModuleUnit('');
    setTopicInput('');
    setTopicsList([]);
    setSelectedChecklist([]);
    setDeliveryMode('Lecture');
    setDraftRemarks('');
  };

  const handleAddTopicChip = (valueToAdd) => {
    const clean = String(valueToAdd || '').trim();
    if (!clean) return;
    setTopicsList((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    setTopicInput('');
  };

  const handleTopicKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      handleAddTopicChip(topicInput);
    }
  };

  const handleRemoveTopicChip = (topicToRemove) => {
    setTopicsList((prev) => prev.filter((item) => item !== topicToRemove));
  };

  const handleToggleChecklistItem = (itemLabel) => {
    setSelectedChecklist((prev) => {
      const exists = prev.includes(itemLabel);
      const next = exists ? prev.filter((i) => i !== itemLabel) : [...prev, itemLabel];
      if (!exists) {
        setTopicsList((tPrev) => (tPrev.includes(itemLabel) ? tPrev : [...tPrev, itemLabel]));
      }
      return next;
    });
  };

  const handleSaveModalTopics = async (e) => {
    e.preventDefault();
    if (!modalEntry) return;

    const finalTopics = [...topicsList];
    if (topicInput.trim()) {
      const pending = topicInput.trim();
      if (!finalTopics.includes(pending)) finalTopics.push(pending);
    }

    const combinedTopicsText = finalTopics.join(', ');

    try {
      setSavingId(modalEntry.id);
      setFeedback(null);

      const payload = {
        topics_taught: combinedTopicsText,
        module_unit: moduleUnit.trim(),
        delivery_mode: deliveryMode,
        selected_checklist: selectedChecklist,
        remarks: draftRemarks.trim(),
      };

      const updated = await logbookService.updateLogBookEntry(modalEntry.id, payload, {
        scope: activeScope,
      });
      setEntries((prev) =>
        prev.map((item) =>
          item.id === modalEntry.id
            ? {
                ...item,
                ...payload,
                ...updated,
                topics_taught: updated?.topics_taught ?? combinedTopicsText,
              }
            : item
        )
      );
      setFeedback({ type: 'success', message: 'Topics covered saved to log book.' });
      closeTopicsModal();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err?.response?.data?.detail || err?.message || 'Failed to save log book topics.',
      });
    } finally {
      setSavingId(null);
    }
  };

  const availableYears = useMemo(() => {
    if (Array.isArray(filtersMeta.years) && filtersMeta.years.length > 0) {
      return filtersMeta.years;
    }
    return Array.from(
      new Set((filtersMeta.enabled_year_semesters || []).map((ys) => ys.year_number).filter(Boolean))
    ).sort((a, b) => a - b);
  }, [filtersMeta.years, filtersMeta.enabled_year_semesters]);

  const availableSemesters = useMemo(() => {
    const sems =
      Array.isArray(filtersMeta.semesters) && filtersMeta.semesters.length > 0
        ? filtersMeta.semesters
        : Array.from(
            new Set(
              (filtersMeta.enabled_year_semesters || [])
                .map((ys) => ys.semester_number)
                .filter(Boolean)
            )
          ).sort((a, b) => a - b);
    if (!selectedYear) return sems;
    const yr = Number(selectedYear);
    return sems.filter((s) => Number(s) === yr * 2 - 1 || Number(s) === yr * 2);
  }, [filtersMeta.semesters, filtersMeta.enabled_year_semesters, selectedYear]);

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
            <div className="flex items-center gap-2 flex-wrap mb-0.5">
              <p className="text-[10px] font-bold text-[#085447] uppercase tracking-wider">
                DIGITAL LOG BOOK
              </p>
              {isPrincipalMode && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-teal-50 text-[#085447] border border-teal-200 text-[10px] font-extrabold uppercase tracking-wider">
                  <Eye className="w-3 h-3" />
                  Principal View-Only
                </span>
              )}
            </div>
            <h1 className="text-xl font-bold text-slate-900">{cfg.title}</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {isPrincipalMode
                ? principalLevel === 'PG'
                  ? 'Auto-updated from daily attendance registers · 6 Periods/Day (PG Scheme)'
                  : 'Auto-updated from daily attendance registers · 5 Periods/Day (FYUGP Scheme)'
                : cfg.subtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* UG / PG Switcher — Strictly Principal only */}
            {isPrincipalMode && (
              <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200">
                {[
                  { id: 'UG', label: 'UG (FYUGP)' },
                  { id: 'PG', label: 'PG (Postgraduate)' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setPrincipalLevel(tab.id);
                      setSelectedDepartmentId('');
                      setSelectedFacultyId('');
                      setSelectedSubjectId('');
                    }}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                      principalLevel === tab.id
                        ? 'bg-[#085447] text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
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

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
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

            {cfg.showDepartmentFilter && scopedDepartments.length > 0 && (
              <select
                value={selectedDepartmentId}
                onChange={(e) => {
                  setSelectedDepartmentId(e.target.value);
                  setSelectedFacultyId('');
                  setSelectedSubjectId('');
                }}
                aria-label="Filter by Department"
                className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
              >
                <option value="">
                  All {isPrincipalMode ? `${principalLevel} ` : ''}Departments
                </option>
                {scopedDepartments.map((d) => (
                  <option key={d.id} value={String(d.id)}>
                    {d.name} ({d.code})
                  </option>
                ))}
              </select>
            )}

            <select
              value={selectedYear}
              onChange={(e) => {
                setSelectedYear(e.target.value);
                setSelectedSemester('');
              }}
              aria-label="Filter by Year"
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
            >
              <option value="">All Years</option>
              {availableYears.map((yr) => (
                <option key={yr} value={String(yr)}>
                  Year {yr}
                </option>
              ))}
            </select>

            <select
              value={selectedSemester}
              onChange={(e) => setSelectedSemester(e.target.value)}
              aria-label="Filter by Semester"
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
            >
              <option value="">All Semesters</option>
              {availableSemesters.map((sem) => (
                <option key={sem} value={String(sem)}>
                  Semester {sem}
                </option>
              ))}
            </select>

            {cfg.showFacultyFilter && (
              <select
                value={selectedFacultyId}
                onChange={(e) => setSelectedFacultyId(e.target.value)}
                aria-label="Filter by Faculty"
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
              aria-label="Filter by Subject"
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#085447]"
            >
              <option value="">All Subjects</option>
              {filtersMeta.subjects.map((s) => (
                <option key={s.id} value={String(s.id)}>
                  {s.code ? `${s.code} · ` : ''}
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Approved Leave Notices */}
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
                  (
                  {ln.from_date === ln.to_date
                    ? ln.from_date
                    : `${ln.from_date} to ${ln.to_date}`}
                  )
                </span>
                {ln.substitutions?.length > 0 && (
                  <span className="text-teal-800 font-semibold">
                    · Covered by{' '}
                    {ln.substitutions
                      .map((s) => `${s.substitute_teacher} (P${s.period})`)
                      .join(', ')}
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
              : isPrincipalMode
              ? `No ${principalLevel} log book entries found for the selected filters.`
              : 'Log book entries are created automatically whenever subject lecture attendance is saved.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {entries.map((entry) => {
            const hasTopics = Boolean((entry.topics_taught || '').trim());
            const showEditAction = canSubjectTeacherEdit && entry.can_edit !== false;

            return (
              <div
                key={entry.id}
                className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-3 hover:border-teal-200 transition"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded-lg bg-[#085447] text-white text-[10px] font-bold tracking-wide">
                        {entry.log_number}
                      </span>
                      {entry.department_name && entry.department_name !== '—' && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-50 text-[#085447] border border-teal-200">
                          {entry.department_name}
                          {entry.department_code ? ` (${entry.department_code})` : ''}
                        </span>
                      )}
                      <span className="text-xs font-extrabold text-slate-900">
                        {entry.subject_code ? `${entry.subject_code} · ` : ''}
                        {entry.subject_name}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700">
                        {entry.class_name} · {entry.year_semester_label}
                      </span>
                      {entry.delivery_mode && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                          {entry.delivery_mode}
                        </span>
                      )}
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
                    {showEditAction && (
                      <button
                        type="button"
                        onClick={() => openTopicsModal(entry)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-[11px] font-bold cursor-pointer shadow-2xs"
                      >
                        {hasTopics ? (
                          <>
                            <Edit3 className="w-3 h-3 text-[#085447]" />
                            <span>Edit Topics</span>
                          </>
                        ) : (
                          <>
                            <Plus className="w-3.5 h-3.5 text-[#085447]" />
                            <span>Add Topics</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>

                <div
                  className={`rounded-xl px-3.5 py-2.5 text-xs border ${
                    hasTopics
                      ? 'bg-emerald-50/40 border-emerald-200/60 text-slate-800'
                      : 'bg-slate-50 border-slate-200/70 text-slate-400 italic'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-0.5 not-italic">
                    <span>Topics Covered</span>
                    {entry.module_unit && (
                      <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700 normal-case font-semibold">
                        {entry.module_unit}
                      </span>
                    )}
                  </div>
                  <p className="whitespace-pre-line leading-relaxed">
                    {hasTopics
                      ? entry.topics_taught
                      : canSubjectTeacherEdit
                      ? 'No topics entered yet. Click "Add Topics" to record this period log.'
                      : 'No topics recorded for this period yet.'}
                  </p>
                  {entry.remarks && (
                    <p className="mt-1.5 text-[11px] text-slate-500 not-italic">
                      <strong>Remarks:</strong> {entry.remarks}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Subject Teacher Modal: Record Topics Covered */}
      {modalEntry && canSubjectTeacherEdit && (
        <div className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-xl overflow-hidden my-auto">
            <div className="flex items-start justify-between gap-3 px-6 pt-5 pb-3">
              <div>
                <h2 className="text-lg font-extrabold text-slate-900">
                  Record Topics Covered —{' '}
                  {modalEntry.subject_code ? `${modalEntry.subject_code} · ` : ''}
                  {modalEntry.subject_name}
                </h2>
              </div>
              <button
                type="button"
                onClick={closeTopicsModal}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveModalTopics} className="px-6 pb-5 space-y-4">
              <div className="rounded-xl bg-slate-100/90 px-3.5 py-2.5 text-[11px] font-medium text-slate-700 flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>
                  Date: <strong className="text-slate-900">{modalEntry.log_date}</strong>
                </span>
                <span className="text-slate-300">|</span>
                <span>
                  Period{' '}
                  <strong className="text-slate-900">
                    {modalEntry.period_number}
                    {modalEntry.period_timing ? ` (${modalEntry.period_timing})` : ''}
                  </strong>
                </span>
                <span className="text-slate-300">|</span>
                <span>
                  Batch: <strong className="text-slate-900">{modalEntry.class_name}</strong>
                  {modalEntry.year_semester_label ? ` ${modalEntry.year_semester_label}` : ''}
                </span>
                {modalEntry.total_students > 0 && (
                  <>
                    <span className="text-slate-300">|</span>
                    <span>
                      Attendance:{' '}
                      <strong className="text-slate-900">
                        {modalEntry.present_count}P / {modalEntry.absent_count}A /{' '}
                        {modalEntry.late_count}L
                      </strong>
                    </span>
                  </>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-800 mb-1.5">
                  Module / Unit
                </label>
                <input
                  type="text"
                  value={moduleUnit}
                  onChange={(e) => setModuleUnit(e.target.value)}
                  placeholder="Enter Module / Unit (e.g., Module 1: Introduction to Cloud)"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:border-[#085447]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-800 mb-1.5">
                  Topics Covered
                </label>
                <div className="min-h-[44px] w-full px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white focus-within:border-[#085447] flex flex-wrap items-center gap-1.5">
                  {topicsList.map((topic) => (
                    <span
                      key={topic}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200/80 text-xs font-semibold text-slate-800"
                    >
                      <span>{topic}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveTopicChip(topic)}
                        aria-label={`Remove ${topic}`}
                        className="text-slate-500 hover:text-rose-600 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                  <input
                    type="text"
                    value={topicInput}
                    onChange={(e) => setTopicInput(e.target.value)}
                    onKeyDown={handleTopicKeyDown}
                    placeholder={
                      topicsList.length === 0 ? 'Type topic and press Enter...' : ''
                    }
                    className="flex-1 min-w-[140px] py-1 px-1 text-xs font-medium text-slate-800 bg-transparent focus:outline-none"
                  />
                  {topicInput.trim() && (
                    <button
                      type="button"
                      onClick={() => handleAddTopicChip(topicInput)}
                      className="px-2 py-1 rounded-lg bg-emerald-50 text-[#085447] text-[11px] font-bold hover:bg-emerald-100 cursor-pointer"
                    >
                      Add
                    </button>
                  )}
                </div>
              </div>

              {checklistOptions.length > 0 && (
                <div>
                  <div className="text-[11px] font-semibold text-slate-500 mb-2">
                    Syllabus Checklist Selection
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {checklistOptions.map((item) => {
                      const checked = selectedChecklist.includes(item);
                      return (
                        <button
                          key={item}
                          type="button"
                          onClick={() => handleToggleChecklistItem(item)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold transition cursor-pointer ${
                            checked
                              ? 'bg-slate-100 border-slate-300 text-slate-900'
                              : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          <span
                            className={`w-3.5 h-3.5 rounded flex items-center justify-center text-[10px] font-extrabold ${
                              checked
                                ? 'bg-slate-900 text-white'
                                : 'border border-slate-300 text-transparent'
                            }`}
                          >
                            ✓
                          </span>
                          <span>{item}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <div className="text-xs font-bold text-slate-800 mb-2">Delivery Mode</div>
                <div className="flex flex-wrap items-center gap-2">
                  {DELIVERY_MODES.map((mode) => {
                    const active = deliveryMode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setDeliveryMode(mode)}
                        className={`px-4 py-1.5 rounded-full text-xs font-bold transition cursor-pointer ${
                          active
                            ? 'bg-[#085447] text-white shadow-2xs'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
                        }`}
                      >
                        {mode}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-800 mb-1.5">
                  Homework / Remarks (Optional)
                </label>
                <textarea
                  rows={3}
                  value={draftRemarks}
                  onChange={(e) => setDraftRemarks(e.target.value)}
                  placeholder="Optional: Add assignments, homework, or special remarks regarding this session..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:border-[#085447]"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={closeTopicsModal}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingId === modalEntry.id}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#085447] hover:bg-[#064238] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {savingId === modalEntry.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>{savingId === modalEntry.id ? 'Saving...' : 'Save Topics'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}