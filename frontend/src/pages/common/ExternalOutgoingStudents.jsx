import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Search,
  RotateCcw,
  Download,
  X,
  Loader2,
  Building2,
  Users,
  AlertCircle,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  Lock,
  Unlock,
  Eye,
  ExternalLink,
  Award,
  Layers,
} from 'lucide-react';
import apiClient from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useHodStream } from '../../context/HodStreamContext';
import { isMbaPgContext } from '../pg/shared/isMbaPgScope';
import MbaTrackMinorRoster from '../pg/mba/hod/MbaTrackMinorRoster';

const CATEGORY_TABS = [
  { id: 'ALL', label: 'All' },
  { id: 'LANGUAGE', label: 'Language' },
  { id: 'MDC', label: 'MDC' },
  { id: 'MINOR_1', label: 'Minor 1' },
  { id: 'MINOR_2', label: 'Minor 2' },
];

const getLocalTodayIso = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const getCategoryBadgeClass = (category) => {
  switch (category) {
    case 'LANGUAGE':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    case 'MDC':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'MINOR_1':
      return 'bg-teal-50 text-teal-800 border-teal-200';
    case 'MINOR_2':
      return 'bg-sky-50 text-sky-700 border-sky-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
};

const getAttendanceStatusPill = (statusVal) => {
  if (statusVal === 'PRESENT') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (statusVal === 'LATE') return 'bg-amber-50 text-amber-700 border-amber-200';
  if (statusVal === 'ABSENT') return 'bg-rose-50 text-rose-700 border-rose-200';
  if (statusVal === 'EXCUSED') return 'bg-sky-50 text-sky-700 border-sky-200';
  return 'bg-slate-100 text-slate-600 border-slate-200';
};

export default function ExternalOutgoingStudents({ role = 'HOD' }) {
  const { user } = useAuth();
  const hodStream = useHodStream();
  const isEnglishDept = Boolean(hodStream?.isEnglishDept);
  const activeCourseId = hodStream?.activeCourse?.id || null;
  const activeStream = hodStream?.activeStream || '';
  const todayIso = useMemo(() => getLocalTodayIso(), []);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [actionMsg, setActionMsg] = useState(null);
  const [unlockingId, setUnlockingId] = useState(null);

  const [payload, setPayload] = useState(null);

  // Filters
  const [selectedBatch, setSelectedBatch] = useState('ALL');
  const [selectedSemester, setSelectedSemester] = useState('ALL');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [selectedSubjectId, setSelectedSubjectId] = useState('ALL');
  const [selectedHomeDept, setSelectedHomeDept] = useState('ALL');
  const [selectedDate, setSelectedDate] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // View Tab & Detail Modal
  const [activeTab, setActiveTab] = useState('students'); // 'students' | 'sessions'
  const [detailRow, setDetailRow] = useState(null);

  const isMbaPg = useMemo(
    () =>
      isMbaPgContext({
        user,
        stream: hodStream,
        contextData: payload?.department
          ? {
              academic_level: payload.department.academic_level,
              department_code: payload.department.code,
              department_name: payload.department.name,
            }
          : undefined,
      }),
    [user, hodStream, payload]
  );

  const fetchExternalData = useCallback(
    async (background = false) => {
      if (isMbaPg) {
        setLoading(false);
        return;
      }
      try {
        if (background) setRefreshing(true);
        else setLoading(true);
        setError('');

        const params = {};
        if (selectedBatch && selectedBatch !== 'ALL') params.batch = selectedBatch;
        if (selectedSemester && selectedSemester !== 'ALL') params.semester = selectedSemester;
        if (selectedCategory && selectedCategory !== 'ALL') params.category = selectedCategory;
        if (selectedSubjectId && selectedSubjectId !== 'ALL') params.subject_id = selectedSubjectId;
        if (selectedHomeDept && selectedHomeDept !== 'ALL') params.home_dept = selectedHomeDept;
        if (selectedDate) params.date = selectedDate;
        if (searchQuery.trim()) params.search = searchQuery.trim();
        if (role === 'HOD' && isEnglishDept && activeCourseId) params.course_id = activeCourseId;
        if (role === 'HOD' && isEnglishDept && activeStream) params.stream = activeStream;

        const res = await apiClient.get('/students/external-outgoing/', { params });
        setPayload(res.data || null);
      } catch (err) {
        console.error('Failed to load External outgoing data:', err);
        setError(err?.response?.data?.detail || 'Failed to load External outgoing student records.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [
      isMbaPg,
      selectedBatch,
      selectedSemester,
      selectedCategory,
      selectedSubjectId,
      selectedHomeDept,
      selectedDate,
      searchQuery,
      role,
      isEnglishDept,
      activeCourseId,
      activeStream,
    ]
  );

  useEffect(() => {
    Promise.resolve().then(() => {
      fetchExternalData(false);
    });
  }, [fetchExternalData]);

  const filterOptions = useMemo(
    () =>
      payload?.filter_options || {
        batches: [],
        semesters: [],
        categories: [],
        subjects: [],
        home_departments: [],
        teaching_departments: [],
      },
    [payload]
  );

  const students = useMemo(() => (Array.isArray(payload?.students) ? payload.students : []), [payload]);
  const sessions = useMemo(() => (Array.isArray(payload?.sessions) ? payload.sessions : []), [payload]);
  const metrics = payload?.metrics || {
    total_outgoing_students: 0,
    total_enrollments: 0,
    total_subjects: 0,
    total_sessions: 0,
  };

  const categoryCountMap = useMemo(() => {
    const map = {};
    (filterOptions.categories || []).forEach((c) => {
      map[c.id] = c.count ?? 0;
    });
    return map;
  }, [filterOptions.categories]);

  // Reset subject selection cleanly if current subject no longer exists in live dropdown
  useEffect(() => {
    if (selectedSubjectId !== 'ALL' && Array.isArray(filterOptions.subjects)) {
      const stillPresent = filterOptions.subjects.some(
        (s) => String(s.subject_id) === String(selectedSubjectId)
      );
      if (!stillPresent) {
        Promise.resolve().then(() => {
          setSelectedSubjectId('ALL');
        });
      }
    }
  }, [filterOptions.subjects, selectedSubjectId]);

  const handleCategoryChange = (catId) => {
    setSelectedCategory(catId);
    setSelectedSubjectId('ALL');
  };

  const handleUnlockSession = async (sess) => {
    if (!sess?.id || !sess.can_unlock) return;
    try {
      setUnlockingId(sess.id);
      setActionMsg(null);
      const res = await apiClient.post(`/attendance/sessions/${sess.id}/unlock/`);
      setActionMsg({
        type: 'success',
        text: res?.data?.message || `Unlocked ${sess.subject_code} (${sess.session_date}) for 24h editing.`,
      });
      await fetchExternalData(true);
    } catch (err) {
      setActionMsg({
        type: 'error',
        text: err?.response?.data?.detail || 'Unable to unlock attendance session.',
      });
    } finally {
      setUnlockingId(null);
    }
  };

  const handleExportCSV = () => {
    if (students.length === 0) return;
    const headers = [
      'Student Name',
      'Roll No',
      'Register No',
      'Home Dept',
      'Batch & Sem',
      'Category',
      'Subject Code',
      'Subject Name',
      'Teaching Dept',
      'Faculty',
      'Attendance',
      'Marks',
    ];
    const rows = students.map((s) => [
      `"${(s.student_name || '').replace(/"/g, '""')}"`,
      `"${s.roll_number || ''}"`,
      `"${s.register_number || ''}"`,
      `"${s.home_dept_code || s.home_dept_name || ''}"`,
      `"${s.batch_sem_display || ''}"`,
      `"${s.category_label || ''}"`,
      `"${s.subject_code || ''}"`,
      `"${(s.subject_name || '').replace(/"/g, '""')}"`,
      `"${s.teaching_dept_name || ''}"`,
      `"${(s.faculty_name || '').replace(/"/g, '""')}"`,
      `"${s.attendance_display || ''}"`,
      `"${s.marks_display || ''}"`,
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `external-outgoing-students-${selectedCategory.toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const scopeLabel = useMemo(() => {
    if (role === 'PRINCIPAL' || user?.role === 'PRINCIPAL') {
      return 'Institution-Wide · Outgoing Students Across Language, MDC, Minor 1 & Minor 2';
    }
    if (role === 'CLASS_TEACHER') {
      return `${payload?.class_name || 'Assigned Cohort'} · Class Students Attending External Language, MDC, Minor 1 & Minor 2 Courses`;
    }
    const dName = payload?.department?.name || user?.department_name || 'Department';
    return `${dName} · Outgoing Students Enrolled in External Language, MDC, Minor 1 & Minor 2 Offerings`;
  }, [role, user, payload]);

  if (isMbaPg) {
    return <MbaTrackMinorRoster isClassTeacher={role === 'CLASS_TEACHER'} />;
  }

  return (
    <div className="w-full max-w-[1600px] mx-auto animate-fadeIn flex flex-col gap-5 pb-16 font-sans">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <p className="text-[11px] font-bold text-[#0F4C3A] uppercase tracking-wider flex items-center gap-1.5">
            <ExternalLink className="w-3.5 h-3.5" />
            <span>External Outgoing Courses · Read-Only Monitoring</span>
          </p>
          <h1 className="text-2xl sm:text-[28px] font-bold text-slate-900 tracking-tight leading-tight">
            External Course Monitor
          </h1>
          <p className="text-xs text-slate-500 font-normal">{scopeLabel}</p>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-center">
          <button
            type="button"
            onClick={() => fetchExternalData(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 transition shadow-2xs disabled:opacity-60 cursor-pointer"
          >
            <RotateCcw className={`w-3.5 h-3.5 text-slate-500 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={handleExportCSV}
            disabled={students.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0F4C3A] bg-[#0F4C3A]/10 border border-[#0F4C3A]/20 rounded-xl hover:bg-[#0F4C3A]/20 transition shadow-2xs disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* Category Tabs: Language, MDC, Minor 1, Minor 2 (Excludes Elective) */}
      <div className="flex flex-wrap items-center gap-2">
        {CATEGORY_TABS.map((tab) => {
          const isActive = selectedCategory === tab.id;
          const cnt = categoryCountMap[tab.id];
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleCategoryChange(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-bold border transition cursor-pointer ${
                isActive
                  ? 'bg-[#085447] text-white border-[#085447] shadow-sm'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-[#085447]/40 hover:bg-emerald-50/40'
              }`}
            >
              <span>{tab.label}</span>
              {cnt !== undefined && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                    isActive ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {cnt}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Cascading Filter Bar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
        {/* Dynamic Subject Dropdown populated from enrolled offerings */}
        <div className="flex flex-col gap-1 lg:col-span-2">
          <label className="text-[11px] font-semibold text-slate-500">
            Subject ({filterOptions.subjects?.length || 0} available)
          </label>
          <select
            value={selectedSubjectId}
            onChange={(e) => setSelectedSubjectId(e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#085447]"
          >
            <option value="ALL">All Enrolled Subjects</option>
            {(filterOptions.subjects || []).map((sub) => (
              <option key={`${sub.category}-${sub.subject_id}`} value={String(sub.subject_id)}>
                {sub.subject_code} — {sub.subject_name} ({sub.teaching_department_code || sub.category_label} · {sub.student_count})
              </option>
            ))}
          </select>
        </div>

        {/* Batch */}
        <div className="flex flex-col gap-1">
          <label className="text-[11px] font-semibold text-slate-500">Batch</label>
          <select
            value={selectedBatch}
            onChange={(e) => {
              setSelectedBatch(e.target.value);
              setSelectedSemester('ALL');
              setSelectedSubjectId('ALL');
            }}
            className="w-full bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#085447]"
          >
            <option value="ALL">All Batches</option>
            {(filterOptions.batches || []).map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </div>

        {/* Semester */}
        <div className="flex flex-col gap-1">
          <label className="text-[11px] font-semibold text-slate-500">Semester</label>
          <select
            value={selectedSemester}
            onChange={(e) => {
              setSelectedSemester(e.target.value);
              setSelectedSubjectId('ALL');
            }}
            className="w-full bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#085447]"
          >
            <option value="ALL">All Active Semesters</option>
            {(filterOptions.semesters || []).map((s) => (
              <option key={s} value={String(s)}>
                Semester {s}
              </option>
            ))}
          </select>
        </div>

        {/* Date Filter */}
        <div className="flex flex-col gap-1">
          <label className="text-[11px] font-semibold text-slate-500 flex items-center justify-between">
            <span>Session Date</span>
            {selectedDate && (
              <button
                type="button"
                onClick={() => setSelectedDate('')}
                className="text-[10px] text-rose-600 font-bold hover:underline cursor-pointer"
              >
                Clear
              </button>
            )}
          </label>
          <input
            type="date"
            max={todayIso}
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value <= todayIso ? e.target.value : todayIso)}
            className="w-full bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 rounded-xl px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-[#085447]"
          />
        </div>

        {/* Search or Principal Home Department Filter */}
        <div className="flex flex-col gap-1">
          <label className="text-[11px] font-semibold text-slate-500">
            {role === 'PRINCIPAL' && (filterOptions.home_departments || []).length > 1
              ? 'Home Dept / Search'
              : 'Search Student / Code'}
          </label>
          {role === 'PRINCIPAL' && (filterOptions.home_departments || []).length > 1 ? (
            <select
              value={selectedHomeDept}
              onChange={(e) => {
                setSelectedHomeDept(e.target.value);
                setSelectedSubjectId('ALL');
              }}
              className="w-full bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#085447]"
            >
              <option value="ALL">All Departments</option>
              {filterOptions.home_departments.map((d) => (
                <option key={d.id} value={String(d.id)}>
                  {d.name} ({d.code})
                </option>
              ))}
            </select>
          ) : (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Name, Roll, Subject..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 outline-none focus:ring-2 focus:ring-[#085447]"
              />
            </div>
          )}
        </div>
      </div>

      {/* Principal extra search bar when Home Dept select occupies slot 6 */}
      {role === 'PRINCIPAL' && (filterOptions.home_departments || []).length > 1 && (
        <div className="relative max-w-sm">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search student name, roll no, or subject..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-8 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-800 outline-none focus:ring-2 focus:ring-[#085447]"
          />
        </div>
      )}

      {/* Feedback / Error Banners */}
      {error && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl flex items-center justify-between text-xs text-rose-800">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => fetchExternalData(false)} className="font-bold underline cursor-pointer">
            Retry
          </button>
        </div>
      )}

      {actionMsg && (
        <div
          className={`p-3 rounded-2xl border text-xs font-semibold flex items-center justify-between ${
            actionMsg.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{actionMsg.text}</span>
          <button type="button" onClick={() => setActionMsg(null)} className="p-1 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* KPI Metrics Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-[11px] font-semibold text-slate-500">Outgoing Students</p>
            <p className="text-2xl font-black text-slate-900 mt-0.5">{metrics.total_outgoing_students}</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-teal-50 text-[#085447] flex items-center justify-center">
            <Users className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-[11px] font-semibold text-slate-500">Course Enrollments</p>
            <p className="text-2xl font-black text-slate-900 mt-0.5">{metrics.total_enrollments}</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center">
            <Layers className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-[11px] font-semibold text-slate-500">Enrolled Subjects</p>
            <p className="text-2xl font-black text-slate-900 mt-0.5">{metrics.total_subjects}</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
            <BookOpen className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-[11px] font-semibold text-slate-500">Sessions Conducted</p>
            <p className="text-2xl font-black text-slate-900 mt-0.5">{metrics.total_sessions}</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
            <Calendar className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* View Mode Switch: Student Roster & Marks vs Session Attendance & Unlock Control */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('students')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
            activeTab === 'students'
              ? 'bg-[#085447] text-white shadow-xs'
              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          Students Attendance &amp; Marks ({students.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('sessions')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
            activeTab === 'sessions'
              ? 'bg-[#085447] text-white shadow-xs'
              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          Date-Wise Lecture Sessions ({sessions.length})
        </button>
      </div>

      {/* Main Content */}
      {loading ? (
        <div className="bg-white rounded-2xl p-12 border border-slate-200 flex items-center justify-center gap-2.5 text-xs font-semibold text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-[#085447]" />
          <span>Loading external outgoing student records from PostgreSQL...</span>
        </div>
      ) : activeTab === 'students' ? (
        students.length === 0 ? (
          <div className="bg-white rounded-2xl p-12 border border-slate-200 text-center space-y-2">
            <BookOpen className="w-9 h-9 text-slate-300 mx-auto" />
            <h3 className="text-sm font-bold text-slate-800">No External Outgoing Enrollments Found</h3>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              No students match the selected category ({selectedCategory}), subject, batch, or semester across Language, MDC, Minor 1, and Minor 2 offerings.
            </p>
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50/90 border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    <th className="py-3 px-4">Student Details</th>
                    <th className="py-3 px-4">Home Dept &amp; Cohort</th>
                    <th className="py-3 px-4">Category &amp; Subject</th>
                    <th className="py-3 px-4">Teaching Dept &amp; Faculty</th>
                    <th className="py-3 px-4">Attendance</th>
                    <th className="py-3 px-4">CCA / ESE Marks</th>
                    <th className="py-3 px-4 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {students.map((row) => (
                    <tr key={`${row.registration_id}-${row.subject_id}`} className="hover:bg-slate-50/70 transition">
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900">{row.student_name}</div>
                        <div className="text-[11px] text-slate-500">
                          Roll: {row.roll_number || '—'} · Reg: {row.register_number || '—'}
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-bold text-[10.5px]">
                          {row.home_dept_code || row.home_dept_name || 'Dept'}
                        </span>
                        <div className="text-[11px] text-slate-500 mt-1">{row.batch_sem_display}</div>
                      </td>

                      <td className="py-3 px-4">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold border ${getCategoryBadgeClass(
                            row.category
                          )}`}
                        >
                          {row.category_label}
                        </span>
                        <div className="font-bold text-slate-800 mt-1">
                          {row.subject_code} · {row.subject_name}
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800 flex items-center gap-1">
                          <Building2 className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                          <span>{row.teaching_dept_name || row.teaching_dept_code || 'External Dept'}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{row.faculty_name}</div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="flex flex-col gap-1">
                          <span
                            className={`inline-flex items-center gap-1 w-fit px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                              row.attendance_status === 'good'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : row.attendance_status === 'warning'
                                ? 'bg-amber-50 text-amber-700 border-amber-200'
                                : row.attendance_status === 'critical'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                          >
                            {row.attendance_display}
                          </span>
                          {selectedDate && row.selected_date_status && (
                            <span
                              className={`inline-block w-fit px-2 py-0.5 rounded-md text-[10px] font-bold border ${getAttendanceStatusPill(
                                row.selected_date_status
                              )}`}
                            >
                              {selectedDate}: {row.selected_date_status.replace('_', ' ')}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800">{row.marks_display}</div>
                        {row.marks?.grade && (
                          <div className="text-[10.5px] font-bold text-[#085447] mt-0.5">
                            Grade: {row.marks.grade}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => setDetailRow(row)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-teal-50 hover:bg-teal-100 text-[#085447] border border-teal-200 text-[11px] font-bold transition cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>View</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : sessions.length === 0 ? (
        <div className="bg-white rounded-2xl p-12 border border-slate-200 text-center space-y-2">
          <Calendar className="w-9 h-9 text-slate-300 mx-auto" />
          <h3 className="text-sm font-bold text-slate-800">No External Subject Sessions Recorded</h3>
          <p className="text-xs text-slate-500">
            No attendance sessions were found for the filtered outgoing subjects and date.
          </p>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  <th className="py-3 px-4">Date &amp; Period</th>
                  <th className="py-3 px-4">Subject</th>
                  <th className="py-3 px-4">Teaching Dept &amp; Faculty</th>
                  <th className="py-3 px-4">Counts</th>
                  <th className="py-3 px-4">Lock / Unlock Governance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {sessions.map((sess) => (
                  <tr key={sess.id} className="hover:bg-slate-50/70 transition">
                    <td className="py-3 px-4">
                      <div className="font-bold text-slate-900">{sess.session_date}</div>
                      <div className="text-[11px] text-slate-500">
                        Period {sess.period_number}
                        {sess.period_timing ? ` · ${sess.period_timing}` : ''}
                      </div>
                    </td>

                    <td className="py-3 px-4">
                      <div className="font-bold text-slate-900">
                        {sess.subject_code} · {sess.subject_name}
                      </div>
                    </td>

                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-800">
                        {sess.teaching_department_name || sess.teaching_department_code || 'External Dept'}
                      </div>
                      <div className="text-[11px] text-slate-500">{sess.faculty_name}</div>
                    </td>

                    <td className="py-3 px-4">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                        <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700">
                          P: {sess.present_count}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-700">
                          L: {sess.late_count}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700">
                          A: {sess.absent_count}
                        </span>
                      </div>
                    </td>

                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        {sess.is_locked ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-bold">
                            <Lock className="w-3 h-3" />
                            <span>{sess.expired_24h ? 'Locked (24h)' : 'Locked'}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>
                              {sess.unlocked_at
                                ? `Unlocked${sess.unlocked_by_name ? ` by ${sess.unlocked_by_name}` : ''}`
                                : 'Editable (24h)'}
                            </span>
                          </span>
                        )}

                        {sess.is_locked && sess.can_unlock && (
                          <button
                            type="button"
                            disabled={unlockingId === sess.id}
                            onClick={() => handleUnlockSession(sess)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#085447] hover:bg-[#064237] text-white text-[11px] font-bold transition disabled:opacity-50 cursor-pointer"
                          >
                            {unlockingId === sess.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Unlock className="w-3 h-3" />
                            )}
                            <span>Unlock (24h)</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Read-Only Student Attendance & Marks Modal */}
      {detailRow && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full max-h-[88vh] flex flex-col shadow-2xl overflow-hidden border border-slate-200">
            <div className="px-6 py-4 bg-[#085447] text-white flex items-center justify-between">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-200">
                  {detailRow.category_label} · Read-Only External Record
                </p>
                <h3 className="text-base font-bold">{detailRow.student_name}</h3>
                <p className="text-xs text-emerald-100/80">
                  {detailRow.home_dept_name || detailRow.home_dept_code} · {detailRow.batch_sem_display} · Roll {detailRow.roll_number || '—'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailRow(null)}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80">
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400">External Course</span>
                  <div className="font-bold text-slate-900 mt-0.5">
                    {detailRow.subject_code} · {detailRow.subject_name}
                  </div>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400">Teaching Department &amp; Faculty</span>
                  <div className="font-bold text-slate-900 mt-0.5">
                    {detailRow.teaching_dept_name || 'External Dept'} · {detailRow.faculty_name}
                  </div>
                </div>
              </div>

              {/* Marks Summary */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <Award className="w-4 h-4 text-[#085447]" />
                  <span>Marks Summary (CCA / ESE / Internals)</span>
                </h4>
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="p-3 rounded-xl border border-slate-200 bg-white">
                    <span className="text-[10px] text-slate-400 font-bold uppercase">CCA / Internal</span>
                    <div className="text-sm font-black text-slate-900 mt-0.5">
                      {detailRow.marks?.cca_obtained !== null && detailRow.marks?.cca_obtained !== undefined
                        ? `${detailRow.marks.cca_obtained} / ${detailRow.marks.cca_max ?? '—'}`
                        : detailRow.marks?.internal_obtained !== null && detailRow.marks?.internal_obtained !== undefined
                        ? `${detailRow.marks.internal_obtained} / ${detailRow.marks.internal_max ?? '—'}`
                        : '—'}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl border border-slate-200 bg-white">
                    <span className="text-[10px] text-slate-400 font-bold uppercase">ESE</span>
                    <div className="text-sm font-black text-slate-900 mt-0.5">
                      {detailRow.marks?.ese_obtained !== null && detailRow.marks?.ese_obtained !== undefined
                        ? `${detailRow.marks.ese_obtained} / ${detailRow.marks.ese_max ?? '—'}`
                        : '—'}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl border border-slate-200 bg-white">
                    <span className="text-[10px] text-slate-400 font-bold uppercase">Total / Grade</span>
                    <div className="text-sm font-black text-[#085447] mt-0.5">
                      {detailRow.marks?.total_obtained !== null && detailRow.marks?.total_obtained !== undefined
                        ? `${detailRow.marks.total_obtained} / ${detailRow.marks.total_max ?? '—'}${
                            detailRow.marks?.grade ? ` (${detailRow.marks.grade})` : ''
                          }`
                        : 'Pending'}
                    </div>
                  </div>
                </div>
                {Array.isArray(detailRow.marks?.assessments) && detailRow.marks.assessments.length > 0 && (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden mt-2">
                    {detailRow.marks.assessments.map((as, idx) => (
                      <div key={`${as.assessment_id || idx}`} className="px-3 py-2 flex items-center justify-between bg-white">
                        <div>
                          <span className="font-semibold text-slate-800">{as.title}</span>
                          <span className="ml-2 text-[10px] text-slate-400 uppercase">{as.assessment_type}</span>
                        </div>
                        <span className="font-bold text-slate-900">
                          {as.is_absent ? 'Absent' : as.marks_obtained !== null ? `${as.marks_obtained} / ${as.max_marks}` : '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Date-Sorted Session Attendance Log */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-[#085447]" />
                  <span>Session Attendance History ({detailRow.attendance_display})</span>
                </h4>
                {Array.isArray(detailRow.session_history) && detailRow.session_history.length > 0 ? (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden max-h-60 overflow-y-auto">
                    {detailRow.session_history.map((sh) => (
                      <div key={sh.session_id} className="px-3 py-2 flex items-center justify-between bg-white">
                        <div>
                          <span className="font-bold text-slate-800">{sh.date}</span>
                          <span className="ml-2 text-slate-500">Period {sh.period_number}</span>
                          {sh.remarks && <span className="ml-2 text-[11px] text-slate-400">· {sh.remarks}</span>}
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${getAttendanceStatusPill(
                            sh.status
                          )}`}
                        >
                          {sh.status}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 italic">No individual session logs recorded yet.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
